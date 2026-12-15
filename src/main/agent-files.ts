import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { BrowserWindow, dialog } from 'electron';
import type { AgentFile } from '../shared';
import type { InputImage } from './engines';
import { appDataPath, managed } from './portable';
import { checkedAbsolutePath } from './project-paths';
import { textPayload, type Handler } from './bridge';
import { mediaUrl, mimeOf, releaseMediaUrl, thumbnailUrl } from './assets';
import { readScript } from './projects';

const root = () => appDataPath('tmp', 'agent-media');
const entries = new Map<string, Entry>();
const textTypes = /\.(?:txt|md|markdown|json|csv|tsv|srt|vtt|py|tsx?|jsx?|css|scss|html?|xml|ya?ml|toml|ini|conf|logs?|rs|go|java|cs|c|cpp|h|sh|sql)$/i;
const allowedImage = /^image\/(?:png|jpeg|webp|gif)$/;
type Entry = { meta: AgentFile; file: string; owned?: boolean; touched: number; pins: number; mtime: number };

function safeImage(bytes: Uint8Array, cap: number) {
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > cap) throw new Error('图像数据超过允许范围');
  return bytes;
}
function remove(id: string) {
  const entry = entries.get(id);
  if (!entry || entry.pins) return;
  if (entry.meta.url) releaseMediaUrl(entry.meta.url);
  if (entry.owned) void fs.promises.rm(managed(root(), entry.file), { force: true }).catch(() => {});
  entries.delete(id);
}
function sweep() {
  for (const [id, item] of entries) if (Date.now() - item.touched > 40 * 60000) remove(id);
  while (entries.size >= 64) {
    const first = [...entries].find(([, item]) => !item.pins);
    if (!first) throw new Error('附件工作区满，请等待运行任务');
    remove(first[0]);
  }
}
function add(file: string, owned = false, name?: string) {
  sweep();
  const source = checkedAbsolutePath(file);
  const fileStat = fs.statSync(source);
  if (!fileStat.isFile() || !fileStat.size) throw new Error('未找到可读取的附件文件');
  const mime = mimeOf(source);
  const kind = allowedImage.test(mime) ? 'image' : /\.(?:pdf|docx)$/i.test(source) || textTypes.test(source) ? 'document' : null;
  if (!kind) throw new Error('仅支持图片或文档附件：' + path.basename(source));
  const cap = kind === 'document' ? 18 : 15;
  if (fileStat.size > cap * 1024 * 1024) throw new Error('附件超过 ' + cap + ' MiB：' + path.basename(source));
  const url = kind === 'document' ? undefined : mediaUrl(source, path.dirname(source), true);
  const meta: AgentFile = { id: randomUUID(), name: (name || path.basename(source)).slice(0, 160), kind, mime, bytes: fileStat.size, url };
  entries.set(meta.id, { meta, file: source, owned, touched: Date.now(), pins: 0, mtime: fileStat.mtimeMs });
  return { ...meta, url: kind === 'image' && url ? thumbnailUrl(url) : url };
}
function entryFor(value: unknown) {
  const entry = entries.get(textPayload(value));
  if (!entry) throw new Error('附件已释放，请重新添加');
  entry.touched = Date.now();
  return entry;
}
function attachPaths(values: unknown) {
  if (!Array.isArray(values) || values.length > 12) throw new Error('单次可添加最多 12 个文件');
  const added: AgentFile[] = [], errors: string[] = [];
  for (const file of [...new Set(values)]) {
    try { added.push(add(textPayload(file))); }
    catch (error) { errors.push(error instanceof Error ? error.message : String(error)); }
  }
  return { added, errors };
}
const invalidText = /[\x00-\x08\x0b\x0c\x0e-\x1f]/g;
async function extract(file: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (/\.pdf$/i.test(file)) {
    const engine = require(path.join(__dirname, 'pdf-extract.cjs')) as typeof import('./pdf-extract');
    return engine.extractPdf(file, signal);
  }
  return (await readScript(file, 55000)).replace(invalidText, '').slice(0, 55000);
}
export function retainAgentFiles(ids: string[] = []) {
  const list = [...new Set(ids)].map(id => [id, entryFor(id)] as const);
  list.forEach(([, entry]) => entry.pins++);
  return () => {
    for (const [, entry] of list) entry.pins--;
  };
}
export async function agentReferences(ids: string[], signal: AbortSignal) {
  const list = [...new Set(ids)].map(entryFor);
  const images: InputImage[] = [], notes: string[] = [];
  let documentBudget = 125000;
  for (const entry of list) {
    signal.throwIfAborted();
    const { meta, file } = entry;
    checkedAbsolutePath(file);
    const stamp = await fs.promises.stat(file);
    if (stamp.size !== meta.bytes || stamp.mtimeMs !== entry.mtime) throw new Error('附件在添加后发生变化，请重新选择 ' + meta.name);
    if (meta.kind === 'image') images.push({ file, name: meta.name, mime: meta.mime });
    if (meta.kind === 'document') {
      let text = '';
      if (documentBudget > 0) {
        try { text = (await extract(file, signal)).slice(0, documentBudget); }
        catch (error) { signal.throwIfAborted(); notes.push('【文档 ' + meta.name + '】无法提取文本：' + (error instanceof Error ? error.message : '未知解析错误')); continue; }
      }
      documentBudget -= text.length;
      notes.push('【文档 ' + meta.name + '】\n' + (text || '无可提取文本或已达到本轮文档上限。'));
    }
  }
  return { images, notes };
}
export const attachmentHandlers: Record<string, Handler> = {
  'agent:choose': async () => {
    const window = BrowserWindow.getFocusedWindow();
    const options: Electron.OpenDialogOptions = { title: '添加图片或文档', properties: ['openFile', 'multiSelections'] };
    const result = await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options));
    return { ...attachPaths(result.filePaths.slice(0, 12)), overflow: result.filePaths.length > 12 };
  },
  'agent:files': attachPaths,
  'agent:clipboard': (name, input) => {
    const bytes = safeImage(input as Uint8Array, 8 * 1024 * 1024);
    const header = Buffer.from(bytes.subarray(0, 12));
    const suffix = header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'png' :
      header[0] === 255 && header[1] === 216 ? 'jpg' : header.toString('ascii', 0, 3) === 'GIF' ? 'gif' :
      header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP' ? 'webp' : '';
    if (!suffix) throw new Error('剪贴板支持 PNG、JPEG、GIF 和 WebP 图片');
    fs.mkdirSync(root(), { recursive: true });
    const dest = managed(root(), 'paste-' + randomUUID() + '.' + suffix);
    fs.writeFileSync(dest, bytes, { flag: 'wx' });
    try { return add(dest, true, typeof name === 'string' && name.trim() ? name : '剪贴板图片.' + suffix); }
    catch (error) { fs.rmSync(dest, { force: true }); throw error; }
  },
  'agent:remove': value => remove(textPayload(value)),
  'agent:mediaStats': () => ({ references: entries.size }),
};
