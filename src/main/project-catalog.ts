import path from 'node:path';
import { projectFileKinds, type Mapping, type ProjectFile, type ProjectFileKind, type ScriptVariant } from '../shared';
import { mimeOf } from './assets';

export type TreeItem = { file: string; dir: boolean; size?: number; mtime?: number; head?: string; unsafeText?: boolean };
export const samplePattern = /\.(txt|md|docx)$/i;
export const scriptPattern = /\.(txt|md|markdown|fountain|srt|vtt|docx|json|csv|ass)$/i;
export const insideRelative = (directory: string, child: string) => {
  const name = directory.replaceAll('\\', '/').replace(/\/$/, '').toLowerCase();
  const file = child.replaceAll('\\', '/').toLowerCase();
  return name === '.' || name === file || file.startsWith(name + '/');
};
export const referenceFolder = /^(?:\d+[-_. ]*)?(?:参考|参考素材|参考图|找图参考|风格参考|收集|废片|废图|草稿|备份|refs?|references?|collect(?:ion)?|discard|backups?|drafts?)$/i;
export const premiereFolder = /^(?:Adobe Premiere Pro (?:Audio|Video) Previews|Premiere(?: Pro)? Auto[- ]?Save|Auto[- ]?Save|Peak(?: Files)?|(?:Media )?Cache(?: Files)?|PR自动保存|剪辑缓存)$/i;
export const exportFolder = /^(?:\d+[-_. ]*)?(?:(?:导出|输出)(?:视频|片段)?|片段|视频片段|成片|分镜视频|exports?|outputs?|deliverables?|renders?|clips?)$/i;
const voiceCard = /音色|配音|声线|voice|audio/i;
const ignoredFile = /^(?:~\$|\.|thumbs\.db$|desktop\.ini$|agents\.md$|workbench_agents\.md$)|\.(?:zip|7z|rar|bak|tmp|lock)$/i;
const editorialLog = /(?:剪辑转换|转换(?:报告|日志)|Premiere.*(?:logs?|report)|(?:conversion|transcod(?:e|ing)).*(?:logs?|report)|日志|\.log$)/i;
const editorialHead = /(?:轨道\s*[\d一二三四五六七八九十]+\s*[:：][\s\S]{0,155}(?:剪辑|未转换))|(?:未转换|转换失败).{0,30}(?:剪辑|轨道)|(?:Premiere\s+Pro|Adobe).{0,70}(?:报告|转换|logs?|transcode)/i;
const revisionMark = /改稿|修订|终稿|定稿|修正版|revis(?:ed|ion)|final|(?:^|[\s_.-])v(?:[2-9]|\d{2,})(?=$|[\s_.-])/i;
const dateMark = /(?:20\d{2}[-_.年]\d{1,2}[-_.月]\d{1,2}(?:日)?|20\d{6})/;
export const scriptVariant = (value: unknown): ScriptVariant =>
  value === 'zh' || value === 'bilingual' || value === 'revised' ? value : 'active';
export const isMappedExclusion = (mapping: Mapping, file: string) => !mapping.fileOverrides?.[file] &&
  !!mapping.excludedDirs?.some(dir=>insideRelative(dir,file));

export function fixedExclusion(file: string, head = ''): ProjectFileKind | undefined {
  const base = path.posix.basename(file);
  const folders = file.split('/');
  if (folders.some(part => premiereFolder.test(part)) || /\.(?:prproj|pek|cfa)$/i.test(base) || editorialLog.test(base) || editorialHead.test(head)) return 'pr_projects_and_logs';
  if (ignoredFile.test(base)) return 'ignored';
  if (folders.some(part => referenceFolder.test(part))) return 'reference_drafts';
}

export function canMount(kind: ProjectFileKind, file: string) {
  const mime = mimeOf(file);
  if (kind === 'official_assets') return /^(?:audio|image|video)\//.test(mime) || (/\.(txt|md|docx|json)$/i.test(file) && voiceCard.test(file));
  if (kind === 'exported_clips') return mime.startsWith('video/');
  if (kind === 'skills') return /\.(md|txt)$/i.test(file);
  if (kind.startsWith('script_')) return scriptPattern.test(file);
  return true;
}

function classify(item: TreeItem, mapping: Mapping): {kind: ProjectFileKind; reason: string; fixed: boolean} {
  const {file, head = ''} = item;
  const hard = fixedExclusion(file, head);
  if (hard) return { kind: hard, reason: hard === 'pr_projects_and_logs' ? 'Premiere 工程、缓存或剪辑日志' : hard === 'reference_drafts' ? '参考或草稿目录' : '系统、锁定、规范或备份文件', fixed: true };
  if (mapping.excludedDirs?.some(dir => insideRelative(dir, file))) return {kind: 'ignored', reason: '工程排除目录', fixed: true};
  if (item.unsafeText) return {kind: 'ignored', reason: '二进制、无法读取或超出采样范围', fixed: true};
  const formal = mapping.assetRoots?.some(dir => insideRelative(dir, file));
  if (formal && canMount('exported_clips', file) && file.split('/').slice(0,-1).some(part=>exportFolder.test(part))) return {kind:'exported_clips',reason:'导出或片段目录',fixed:true};
  if (formal && canMount('official_assets', file)) return {kind: 'official_assets', reason: '正式资产目录', fixed: true};
  const basename = path.posix.basename(file);
  if (canMount('exported_clips', file) && file.split('/').slice(0, -1).some(part => exportFolder.test(part))) return {kind: 'exported_clips', reason: '导出或片段目录', fixed: true};
  if (canMount('skills', file) && (/(?:\bskills?\b|提示词规范|出词约束|镜头风格|规则)/i.test(file) || /(?:出词|镜头|提示词).{0,24}(?:必须|规范|规则|约束)/.test(head))) return {kind: 'skills', reason: 'Skill 命名或规则内容', fixed: true};
  if (canMount('script_zh', file) && (/剧本|分场|台词|screenplay|script|双语|bilingual/i.test(basename) ||
      /剧本|场景\s*[：:]|人物\s*[：:]|(?:^|\n)\s*(?:INT\.|EXT\.)|第\s*[一二三四五六七八九十百零\d]+\s*集|^EP\s*\d+/im.test(head) ||
      /(?:^|\n)\s*[\u3400-\u9fff]{1,8}\s*[：:]/.test(head))) {
    if (revisionMark.test(basename) || dateMark.test(basename)) return {kind: 'script_revised', reason: '剧本带改稿、版本或日期标记', fixed: true};
    if (/双语|中英|bilingual|zh[-_+ ]?en|\bcn[-_+ ]?en\b/i.test(file + '\n' + head) ||
        (/[\u3400-\u9fff]/.test(head) && (head.match(/\b[a-z]{2,}\b/gi)?.length ?? 0) >= 7)) return {kind: 'script_bilingual', reason: '双语标记或中英并列内容', fixed: true};
    return {kind: 'script_zh', reason: '剧本文件名或台词内容', fixed: /[\u3400-\u9fff]/.test(head)};
  }
  return {kind: 'ignored', reason: item.dir ? '忽略目录' : '未识别为制作文件', fixed: false};
}

export function catalogFiles(items: TreeItem[], mapping: Mapping, keyFor: (value: string) => string, modelFiles?: unknown): ProjectFile[] {
  const hints = new Map<string, Partial<ProjectFile>>();
  if (Array.isArray(modelFiles)) for (const item of modelFiles.slice(0, 2400)) {
    if (item && typeof item.path === 'string' && !hints.has(item.path)) hints.set(item.path, item);
  }
  const ids = mapping.episodes.map(episode => episode.id);
  return items.flatMap(item => {
    const local = classify(item, mapping);
    if (item.dir && !fixedExclusion(item.file) && !mapping.excludedDirs?.includes(item.file)) return [];
    const {file, mtime = 0} = item;
    const hint = hints.get(file);
    const override = mapping.fileOverrides && Object.hasOwn(mapping.fileOverrides, file) ? mapping.fileOverrides[file] : undefined;
    const hard = fixedExclusion(file, item.head);
    const permitted = (kind: unknown): kind is ProjectFileKind =>
      typeof kind === 'string' && projectFileKinds.includes(kind as ProjectFileKind) && canMount(kind as ProjectFileKind, file);
    const recovered = !!override && !item.dir && !item.unsafeText && (!hard || hard === 'reference_drafts') && permitted(override.kind);
    const ai = !item.dir && !local.fixed && permitted(hint?.kind) &&
      (hint?.kind !== 'official_assets' || !!mapping.assetRoots?.some(dir=>insideRelative(dir,file)));
    const kind = recovered ? override.kind : ai ? hint!.kind! : local.kind;
    const sections = file.split('/');
    const key = sections.map(part => keyFor(path.posix.basename(part, path.posix.extname(part)))).find(Boolean);
    const direct = ids.filter(id => sections.includes(id) || (key && keyFor(id) === key));
    const proposed = Array.isArray(hint?.episodes) ? ids.filter(id => hint.episodes!.includes(id)) : [];
    const headIds = new Set((item.head ?? '').split('\n').map(keyFor).filter(Boolean));
    const recognized = ids.filter(id => headIds.has(keyFor(id)));
    const episodes = recovered && override.episode && ids.includes(override.episode) ? [override.episode] :
      direct.length ? direct : proposed.length ? proposed : kind === 'script_revised' && recognized.length ? recognized :
      kind === 'script_revised' || kind === 'exported_clips' ? (ids.length === 1 ? ids : []) :
      kind.startsWith('script_') ? ids : [];
    const priority = kind === 'script_revised' ?
      (typeof hint?.priority === 'number' && Number.isFinite(hint.priority) ? Math.max(0, Math.min(100, Math.round(hint.priority))) :
      /终稿|定稿|final/i.test(file) ? 95 : revisionMark.test(file) ? 80 : 60) : 0;
    const reason = recovered ? '用户确认恢复' : ai && typeof hint?.reason === 'string' ? hint.reason.slice(0, 180) : local.reason;
    const recoverable = !item.dir && !item.unsafeText && (!hard || hard === 'reference_drafts') &&
      ['script_zh', 'script_bilingual', 'script_revised', 'skills', 'exported_clips', 'official_assets'].some(value => permitted(value));
    return [{ path: file, kind, episodes, mtime, priority, reason, recoverable }];
  });
}
