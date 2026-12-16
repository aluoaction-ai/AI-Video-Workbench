import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { app, shell } from 'electron';
import type { HistoryAction, McpServer } from '../shared';
import type { PreviewKind, RemotePage, RemoteRow } from '../remote';
import { getConfig } from './config';
import { objectPayload, openDialog, textPayload, type Handler } from './bridge';
import { callMcp, fillTemplate, listMcp, withMcp } from './mcp';
import { archivedProjectQueryArgs, extractAccessFromMetadata, isDramaTvTools } from './dramatv-mcp';
import { projectUpdate } from './projects';
import { fetchRemoteMediaStream, previewMetrics, registerPreview, releasePreview, sameThumbnail } from './remote-preview';

const maxMemory = 1_250_000, historyBytes = 4 * 1024 * 1024;
type Links = { video?:string; image?:string; title?:string };
type View = { server:string; touched:number; controller:AbortController; selection:string; links:Map<string,Links>; preview:string; thumbTokens:Map<string,{id:string;url:string}>; request?:AbortController };
const views = new Map<string,View>();
const cache = new Map<string,{ value:RemotePage; bytes:number; expires:number }>();
let memory = 0;
function evict(key: string) { memory -= cache.get(key)?.bytes ?? 0; cache.delete(key); }
function clearThumbs(view: View) {
  for (const t of view.thumbTokens.values()) releasePreview(t.id);
  view.thumbTokens.clear();
}
function close(id: string) {
  const view = views.get(id);
  if (!view) return;
  releasePreview(view.preview); clearThumbs(view); view.controller.abort(); views.delete(id);
}
function sweep() {
  const now = Date.now();
  for (const [id,view] of views) if (now - view.touched > 15*60000) close(id);
  for (const [key,value] of cache) if (value.expires < now) evict(key);
}
import { isApprovedReadOnlyHistoryTool } from './read-only-tools';
export { isApprovedReadOnlyHistoryTool };
function serverFor(id: string) {
  const server = getConfig().servers.find(item => item.id === id && item.enabled && (item.mappings.history || item.transport !== 'stdio'));
  if (!server) throw new Error('请选择已启用的画布 MCP 服务器');
  return server;
}
function touch(id: unknown) {
  sweep();
  const view = views.get(textPayload(id));
  if (!view) throw new Error('历史视图已释放，请重新打开');
  view.touched = Date.now();
  return view;
}
const limitText = (input:unknown,max:number) =>
  typeof input === 'string' ? input.trim().slice(0,max) : typeof input === 'number' ? String(input) : '';
function decoded(result:unknown): unknown {
  const object = result as {structuredContent?:unknown; content?:{type?:string;text?:string}[]};
  if (object?.structuredContent) return object.structuredContent;
  const entry = object?.content?.find(item => item.type === 'text' && item.text);
  if (!entry) return result;
  try { return JSON.parse(entry.text!); } catch { return result; }
}
function rowsOf(raw:unknown, keys:string[], depth=0): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== 'object' || depth > 4) return [];
  const row = raw as Record<string,unknown>;
  for (const key of [...keys,'items','results','rows','data','result']) {
    if (row[key]) {
      const found = rowsOf(row[key],keys,depth+1);
      if (Array.isArray(row[key]) || found.length) return found;
    }
  }
  if (raw && typeof raw === 'object' && ('id' in raw || 'taskId' in raw)) return [raw];
  return [];
}
function cursorOf(raw:unknown,depth=0): string {
  if (!raw || typeof raw !== 'object' || depth > 3) return '';
  const row = raw as Record<string,unknown>;
  return limitText(row.nextCursor ?? row.next_cursor ?? row.nextPageToken ?? row.next,220) ||
    cursorOf(row.pageInfo ?? row.data ?? row.result,depth+1);
}
function parsedPage(raw:unknown,action:HistoryAction,server:McpServer) {
  const links = new Map<string,Links>();
  const rows: RemoteRow[] = [];
  const keys = {history:['projects','canvases','boards','list'],episodes:['episodes','canvases','chapters','list'],takes:['nodes','takes','shots','segments','videos','list'],status:['nodes','tasks','jobs','statuses','list']}[action];
  function link(value:unknown) {
    if (value && typeof value === 'object') {
      const row = value as Record<string,unknown>; value = row.url ?? row.uri ?? row.src;
    }
    if (typeof value !== 'string' || !value || value.length > 5000) return undefined;
    try {
      const address = new URL(value,server.url || undefined);
      if (!address.username && !address.password && ['https:','http:'].includes(address.protocol)) return address.href;
    } catch { /* a non-URL asset reference stays text metadata */ }
  }
  for (const row of rowsOf(raw,keys).slice(0,100)) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    const v = row as Record<string,unknown>;
    const id = limitText(action === 'episodes' ? (v.canvasId ?? v.mainCanvasId ?? v.id ?? v.episodeId ?? v.episode_id) : (v.id ?? v.projectId ?? v.project_id ?? v.canvasId ?? v.episodeId ?? v.episode_id ?? v.segmentId ?? v.shotId ?? v.taskId ?? v.task_id ?? v.handle), 220);
    if (!id || rows.some(item => item.id === id)) continue;
    const output = (typeof v.output === 'object' && v.output ? v.output : {}) as Record<string,unknown>;
    const rawState = limitText(v.state ?? v.status ?? v.phase ?? v.generationStatus ?? (v.category === 'team' ? '团队项目' : v.category === 'personal' ? '个人项目' : ''), 80);
    const stateMap: Record<string, string> = {
      GENERATING: '生成中', PROCESSING: '生成中', RUNNING: '生成中',
      QUEUED: '排队中', PENDING: '排队中', WAITING: '排队中',
      SUCCESS: '已完成', SUCCEEDED: '已完成', DONE: '已完成', COMPLETED: '已完成',
      FAILED: '生成失败', ERROR: '生成失败', IDLE: '未提交', DRAFT: '未提交',
    };
    const perm = action === 'history' || action === 'episodes' ? extractAccessFromMetadata(v) : { access: 'unknown' as const };
    const permTag = perm.access === 'readonly' ? '仅观察' : perm.access === 'write' ? '可操控' : (perm.roleLabel || '');
    const archivedTag = v.archived === true || v.isArchived === true || /archiv/i.test(String(v.status ?? '')) ? '已归档' : '';
    const baseState = stateMap[rawState.toUpperCase()] ?? rawState;
    const state = [...new Set([baseState, archivedTag, permTag].filter(Boolean))].join(' · ');
    const epNum = typeof v.episodeNumber === 'number' ? 'EP' + String(v.episodeNumber).padStart(2, '0') + ' ' : '';
    const title = limitText(epNum + String(v.title ?? v.name ?? v.projectName ?? v.label ?? v.episode ?? v.shot ?? v.caption ?? ''), 130) || id;
    const prompt = action === 'takes' ? limitText(v.prompt ?? v.videoPrompt ?? v.video_prompt ?? v.promptText ?? v.instructions, 8000) : undefined;
    if (action === 'takes') {
      const video = link(v.mediaUrl ?? v.media_url ?? v.videoUrl ?? v.video_url ?? v.video ?? output.mediaUrl ?? output.videoUrl ?? output.url ?? v.url);
      const image = link(v.thumbnailUrl ?? v.thumbnail_url ?? v.poster ?? v.thumbnail ?? output.poster);
      rows.push({id,title,state,prompt,video:!!video,image:!!image});
      if (video || image) links.set(id,{video,image,title});
    } else rows.push({id,title,state});
  }
  if (action === 'takes') {
    const rank = (s: string) => s === '生成中' ? 0 : s === '排队中' ? 1 : s === '生成失败' ? 2 : s === '未提交' ? 3 : 4;
    rows.sort((a, b) => rank(a.state) - rank(b.state));
  }
  return { page:{rows,next:cursorOf(raw)} satisfies RemotePage,links };
}
async function read(view: View, request: unknown) {
  const payload = objectPayload<{ action:HistoryAction; projectId?:string; episodeId?:string; cursor?:string; keyword?:string; force?:boolean }>(request);
  if (!['history','episodes','takes','status'].includes(payload.action)) throw new Error('无效的只读动作');
  const server = serverFor(view.server);
  const mapping = server.mappings[payload.action];
  const projectId = limitText(payload.projectId,220), episodeId = limitText(payload.episodeId,220), cursor = limitText(payload.cursor,220), keyword = limitText(payload.keyword, 100);
  if (payload.action !== 'history' && !projectId) throw new Error('请先选择远端项目');
  if (['takes','status'].includes(payload.action) && !episodeId) throw new Error('请先选择远端集数/画布');
  const selected = [projectId,episodeId,cursor].join('\n');
  if (payload.action === 'takes' && view.selection !== selected) {
    view.request?.abort(); view.links.clear(); releasePreview(view.preview); view.preview=''; clearThumbs(view); view.selection=selected;
  }
  if (view.request && !view.request.signal.aborted) throw new Error('上一项历史读取仍在进行');
  const key = JSON.stringify([server.id,payload.action,projectId,episodeId,cursor,keyword]);
  const cached = cache.get(key);
  if (cached && !payload.force && !['takes','status'].includes(payload.action)) {
    cache.delete(key); cache.set(key,cached); return cached.value;
  }
  const controller = new AbortController(); view.request = controller;
  const signal = AbortSignal.any([controller.signal,view.controller.signal,AbortSignal.timeout(20000)]);
  try {
    const result = await withMcp(server, async client => {
      const tools = await listMcp(client,signal);
      if (mapping) {
        const matchedTool = tools.find(tool => tool.name === mapping.tool);
        if (!isApprovedReadOnlyHistoryTool(matchedTool, server)) {
          throw new Error('历史视图只能关联已核准的只读工具（已拒绝潜在写工具：' + mapping.tool + '）');
        }
        return decoded(await callMcp(client,tools,mapping.tool,
          fillTemplate(mapping.template,{projectId,episodeId,cursor,limit:24,episode:episodeId}) as Record<string,unknown>,signal));
      }
      if (!isDramaTvTools(tools)) throw Error('该 MCP 未提供兼容的历史工具，请在连接设置映射只读接口');
      const failures:unknown[]=[];
      const failed=(error:unknown)=>{failures.push(error);return [];};
      const pageNum = Math.max(1, Number(cursor) || 1);
      if (payload.action === 'history') {
        const base = { page: pageNum, size: 50, ...(keyword ? { keyword } : {}) };
        const archivedExtra = archivedProjectQueryArgs(tools);
        const tag = (raw: unknown, cat: string, archived = false) => rowsOf(raw, ['projects', 'list']).map(item =>
          item && typeof item === 'object' ? { ...(item as object), category: cat, ...(archived ? { archived: true } : {}) } : item);
        const [team, personal, archivedTeam, archivedPersonal] = await Promise.all([
          callMcp(client, tools, 'list_projects', { ...base, category: 'team' }, signal).then(decoded).catch(failed),
          callMcp(client, tools, 'list_projects', { ...base, category: 'personal' }, signal).then(decoded).catch(failed),
          archivedExtra ? callMcp(client, tools, 'list_projects', { ...base, category: 'team', ...archivedExtra }, signal).then(decoded).catch(failed) : Promise.resolve([]),
          archivedExtra ? callMcp(client, tools, 'list_projects', { ...base, category: 'personal', ...archivedExtra }, signal).then(decoded).catch(failed) : Promise.resolve([]),
        ]);
        if(failures.length && ![team,personal,archivedTeam,archivedPersonal].some(v=>rowsOf(v,['projects','list']).length))throw failures[0];
        return { projects: [...tag(team, 'team'), ...tag(personal, 'personal'), ...tag(archivedTeam, 'team', true), ...tag(archivedPersonal, 'personal', true)] };
      }
      const numericProject = Number(projectId);
      if (payload.action === 'episodes') {
        const eps = tools.some(t => t.name === 'list_episodes')
          ? await callMcp(client, tools, 'list_episodes', { projectId: numericProject, page: pageNum, size: 100 }, signal).then(decoded).catch(failed)
          : [];
        const canvases = tools.some(t => t.name === 'list_canvases')
          ? await callMcp(client, tools, 'list_canvases', { projectId: numericProject, includeEpisodes: true, page: pageNum, size: 50 }, signal).then(decoded).catch(failed)
          : [];
        if(failures.length&&!rowsOf(eps,['episodes','list']).length&&!rowsOf(canvases,['canvases','list']).length)throw failures[0];
        return { episodes: [...rowsOf(eps, ['episodes', 'list']), ...rowsOf(canvases, ['canvases', 'list'])] };
      }
      const numericCanvas = Number(episodeId);
      const first = decoded(await callMcp(client, tools, 'search_nodes', {
        projectId: numericProject,
        canvasId: numericCanvas,
        types: ['videoGenerator'],
        page: pageNum,
        size: 50,
      }, signal));
      const items = [...rowsOf(first, ['nodes', 'items'])];
      if (pageNum === 1 && items.length >= 50 && Boolean((first as any)?.data?.hasMore ?? (first as any)?.hasMore)) {
        const second = await callMcp(client, tools, 'search_nodes', {
          projectId: numericProject, canvasId: numericCanvas, types: ['videoGenerator'], page: 2, size: 50,
        }, signal).then(decoded).catch(() => null);
        if (second) items.push(...rowsOf(second, ['nodes', 'items']));
      }
      return { items };
    },{bytes:historyBytes,signal},{interactive:false});
    const {page,links} = parsedPage(result,payload.action,server);
    if (signal.aborted) throw new Error('历史读取已取消');
    if (payload.action === 'takes' && view.selection === selected) {
      view.links = links;
      const visible=page.rows.slice(0,48);
      const images=new Map(visible.map(row=>[row.id,links.get(row.id)?.image]));
      for(const [id,token] of view.thumbTokens){
        const url=images.get(id);
        if(!url||!sameThumbnail(token.id,url,server)){
          releasePreview(token.id);
          view.thumbTokens.delete(id);
        }
      }
      for (const row of visible) {
        const imgUrl = links.get(row.id)?.image;
        if (!imgUrl) continue;
        try {
          const tok = view.thumbTokens.get(row.id)??registerPreview(imgUrl, 'image', server);
          view.thumbTokens.set(row.id,tok);
          row.thumbUrl = tok.url;
        } catch { /* ignore invalid thumbnail URL */ }
      }
    }
    const bytes = Buffer.byteLength(JSON.stringify(page));
    if (payload.action !== 'status' && bytes <= maxMemory) {
      evict(key); cache.set(key,{value:page,bytes,expires:Date.now()+30000}); memory += bytes;
      while (cache.size > 24 || memory > maxMemory) evict(cache.keys().next().value!);
    }
    return page;
  } finally { if (view.request === controller) view.request = undefined; }
}
export const historyHandlers: Record<string, Handler> = {
  'history:open': serverId => {
    const server = serverFor(textPayload(serverId));
    sweep(); while (views.size >= 4) close(views.keys().next().value!);
    const id = randomUUID();
    views.set(id,{server:server.id,touched:Date.now(),controller:new AbortController(),selection:'',links:new Map(),preview:'',thumbTokens:new Map()});
    return id;
  },
  'history:read': (id,payload) => read(touch(id),payload),
  'history:stop': id => {
    const view = touch(id);
    view.request?.abort(); view.links.clear(); view.selection=''; releasePreview(view.preview); view.preview='';
  },
  'history:media': (id,row,kind) => {
    const view = touch(id);
    if (!['video','image'].includes(String(kind))) throw new Error('无效的历史媒体类型');
    const url = view.links.get(textPayload(row))?.[kind as PreviewKind];
    if (!url) throw new Error('这条历史素材暂时没有可预览地址');
    const server = serverFor(view.server);
    releasePreview(view.preview);
    const token = registerPreview(url,kind as PreviewKind,server);
    view.preview = token.id;
    return token.url;
  },
  'history:release': id => {
    const view = views.get(textPayload(id));
    if (view) { releasePreview(view.preview); view.preview=''; }
  },
  'history:close': id => close(textPayload(id)),
  'history:downloadMany': async (id, rowIdsRaw, targetModeRaw, episodeLabelRaw) => {
    const view = touch(id);
    const server = serverFor(view.server);
    const rowIds = Array.isArray(rowIdsRaw) ? [...new Set(rowIdsRaw.map(v => textPayload(v)).filter(Boolean))].slice(0, 40) : [];
    if (!rowIds.length) throw new Error('请先勾选要下载的视频片段');
    const targetMode = targetModeRaw === 'desktop' ? 'desktop' : 'pick';
    let folder = '';
    if (targetMode === 'desktop') {
      folder = app.getPath('desktop');
    } else {
      const picked = await openDialog({ title: '选择视频下载保存文件夹', properties: ['openDirectory', 'createDirectory'] });
      if (!picked) return null;
      folder = picked;
    }
    fs.mkdirSync(folder, { recursive: true });
    const epPrefix = typeof episodeLabelRaw === 'string' && episodeLabelRaw.trim()
      ? episodeLabelRaw.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') + '_'
      : '';
    const saved: string[] = [];
    const failed: string[] = [];
    for (const rowId of rowIds) {
      const item = view.links.get(rowId);
      if (!item?.video) { failed.push((item?.title || rowId) + '（暂无可下载视频地址）'); continue; }
      const rawTitle = (item.title || rowId).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[ .]+$/, '').slice(0, 80) || rowId;
      let ext = '.mp4';
      try {
        const pathname = new URL(item.video).pathname.toLowerCase();
        if (pathname.endsWith('.webm')) ext = '.webm';
        else if (pathname.endsWith('.mov')) ext = '.mov';
      } catch { /* default .mp4 */ }
      let dest = path.join(folder, epPrefix + rawTitle + ext);
      for (let idx = 2; idx < 1000 && fs.existsSync(dest); idx++) {
        dest = path.join(folder, epPrefix + rawTitle + '_' + idx + ext);
      }
      const partFile = dest + '.part';
      let disp: { destroy?: () => Promise<void> | void } | undefined;
      try {
        const { response, dispatcher } = await fetchRemoteMediaStream(item.video, server, AbortSignal.timeout(180_000));
        disp = dispatcher;
        await pipeline(Readable.fromWeb(response.body as any), fs.createWriteStream(partFile));
        fs.renameSync(partFile, dest);
        saved.push(dest);
      } catch (err) {
        try { if (fs.existsSync(partFile)) fs.unlinkSync(partFile); } catch { /* ignore */ }
        failed.push(rawTitle + '（' + (err instanceof Error ? err.message : String(err)) + '）');
      } finally {
        try { await disp?.destroy?.(); } catch { /* ignore */ }
      }
    }
    return { saved, failed, folder };
  },
  'history:openFolder': async folderPath => {
    const p = textPayload(folderPath);
    if (p && fs.existsSync(p)) await shell.openPath(p);
  },
  'history:stats': () => { sweep(); return {views:views.size,pages:cache.size,bytes:memory,...previewMetrics()}; },
  'history:associate': (id,local,remote,episode) => {
    const view = touch(id), server = serverFor(view.server);
    const projectId = textPayload(remote).slice(0,220), episodeId = limitText(episode,220);
    return projectUpdate(textPayload(local), project => {
      project.historyLinks ??= {};
      Object.defineProperty(project.historyLinks,server.id,{value:{projectId,episodeId},enumerable:true,configurable:true,writable:true});
    });
  },
};

