import { observeTools, variants, uniqueChoices } from './mcp-catalog';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { nativeImage } from 'electron';
import type { CanvasAccess, CanvasLink, CanvasPermissionReport, CanvasReference, McpServer, McpTool, McpVideoModel, Project, VideoInputMode } from '../shared';
import { getConfig } from './config';
import { callMcp, listMcp, withMcp } from './mcp';
import { parseOutput } from './engines';
import { emit, objectPayload, textPayload, type Handler } from './bridge';
import { episodeInfo, episodeOf, projectGet, projectUpdate, rootOf } from './projects';
import { projectAssetPath } from './project-paths';
import { mimeOf } from './assets';

export function isDramaTvTools(tools: McpTool[]) {
  const names = new Set(tools.map(t => t.name));
  return names.has('list_projects') && names.has('search_nodes') && (names.has('generate_video') || names.has('list_models'));
}

export function decodeToolResult(value: unknown): any {
  if (!value || typeof value !== 'object') return value;
  const response = value as { structuredContent?: unknown; content?: { type?: string; text?: string }[] };
  if (response.structuredContent) return response.structuredContent;
  const text = response.content?.find(item => item.type === 'text' && item.text)?.text?.trim();
  if (!text) return value;
  try { return parseOutput(text); } catch { return text; }
}

function arrayFrom(raw: unknown, keys: string[], depth = 0): Record<string, any>[] {
  if (Array.isArray(raw)) return raw.filter((item): item is Record<string, any> => !!item && typeof item === 'object');
  if (!raw || typeof raw !== 'object' || depth > 4) return [];
  const obj = raw as Record<string, unknown>;
  for (const key of [...keys, 'list', 'items', 'records', 'rows', 'data', 'result']) {
    if (obj[key] !== undefined) {
      const found = arrayFrom(obj[key], keys, depth + 1);
      if (Array.isArray(obj[key]) || found.length) return found;
    }
  }
  return [];
}

export function isPermissionDeniedText(text: string): boolean {
  return /\b(?:403|forbidden|permission[_ ]?denied|no[_ ]?(?:write[_ ]?|edit[_ ]?)?permission|read[_ ]?only|view[_ ]?only|observer[_ ]?only|insufficient[_ ]?permission)\b|无权限|没有.{0,8}权限|权限不足|无操控|无操作|无编辑|仅.{0,4}(?:查看|观察|浏览|只读)|只读画布|不可编辑|禁止修改/i.test(text);
}

export function isPermissionDeniedError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return isPermissionDeniedText(msg);
}

export function extractAccessFromMetadata(raw: unknown, depth = 0): { access: CanvasAccess; roleLabel?: string; reason?: string } {
  if (!raw || typeof raw !== 'object' || depth > 5) return { access: 'unknown' };
  if (Array.isArray(raw)) {
    let fallback: { access: CanvasAccess; roleLabel?: string; reason?: string } = { access: 'unknown' };
    for (const item of raw) {
      const hit = extractAccessFromMetadata(item, depth + 1);
      if (hit.access === 'readonly') return hit;
      if (hit.access !== 'unknown' && fallback.access === 'unknown') fallback = hit;
    }
    return fallback;
  }
  const obj = raw as Record<string, unknown>;
  // 1. Observer / read-only signals ALWAYS take precedence over generic readOnly:false flags!
  if (obj.readOnly === true || obj.readonly === true || obj.isReadOnly === true || obj.viewOnly === true || obj.observerOnly === true || obj.isObserver === true) {
    return { access: 'readonly', roleLabel: '观察者', reason: '远端画布标记为只读/仅观察' };
  }
  if (obj.canEdit === false || obj.editable === false || obj.writable === false || obj.canWrite === false || obj.canOperate === false || obj.hasWritePermission === false) {
    return { access: 'readonly', roleLabel: '仅观察', reason: '远端返回无编辑/操控权限' };
  }
  const roleFields = [obj.permission, obj.canvasPermission, obj.projectPermission, obj.accessLevel, obj.access, obj.memberRole, obj.userRole, obj.role, obj.roleName, obj.permissionType];
  let explicitWriteRole: { access: CanvasAccess; roleLabel?: string; reason?: string } | undefined;
  for (const field of roleFields) {
    if (typeof field === 'string' && field.trim()) {
      const val = field.trim();
      if (/^(?:read|readonly|read_only|view|viewer|view_only|observer|guest|watch)$/i.test(val) || /只读|仅查看|观察|访客|浏览/.test(val)) {
        return { access: 'readonly', roleLabel: val, reason: '远端权限角色为「' + val + '」（仅观察，无操控权限）' };
      }
      if (!explicitWriteRole && (/^(?:write|edit|editor|owner|admin|creator|maintainer|read_write|readwrite|full|manage|manager)$/i.test(val) || /编辑|操控|管理|创建|拥有|读写/.test(val))) {
        explicitWriteRole = { access: 'write', roleLabel: val, reason: '远端权限角色为「' + val + '」（可操控）' };
      }
    }
  }
  for (const key of ['permissions', 'scopes', 'actions']) {
    const arr = obj[key];
    if (Array.isArray(arr) && arr.length) {
      const strs = arr.map(x => String(x).toLowerCase());
      const hasWrite = strs.some(s => /write|edit|create|generate|upload|manage|all|\*/.test(s));
      const hasReadOnly = strs.every(s => /read|view|list|inspect|get|search/.test(s));
      if (hasReadOnly) return { access: 'readonly', roleLabel: '只读', reason: '当前权限列表仅包含只读能力' };
      if (hasWrite && !explicitWriteRole) explicitWriteRole = { access: 'write', reason: '当前令牌/角色具备写入操控权限' };
    }
  }
  // Check nested objects for any readonly signal before accepting positive write booleans
  let nestedWrite: { access: CanvasAccess; roleLabel?: string; reason?: string } | undefined;
  for (const key of ['data', 'result', 'canvas', 'project', 'meta', 'overview', 'user']) {
    if (obj[key] && typeof obj[key] === 'object') {
      const hit = extractAccessFromMetadata(obj[key], depth + 1);
      if (hit.access === 'readonly') return hit;
      if (hit.access === 'write' && !nestedWrite) nestedWrite = hit;
    }
  }
  if (explicitWriteRole) return explicitWriteRole;
  if (nestedWrite) return nestedWrite;
  if (obj.canEdit === true || obj.editable === true || obj.writable === true || obj.canWrite === true || obj.canOperate === true || obj.hasWritePermission === true || obj.readOnly === false || obj.isReadOnly === false) {
    return { access: 'write', roleLabel: '可操控', reason: '远端返回允许编辑与操控画布' };
  }
  return { access: 'unknown' };
}

export function recordCanvasAccess(
  projectId: string,
  episodeId: string,
  access: CanvasAccess,
  reason?: string,
  roleLabel?: string,
  expectedTarget?: { serverId: string; projectId: number; canvasId: number },
): Project | undefined {
  try {
    let changed = false;
    const updated = projectUpdate(projectId, record => {
      const ep = episodeOf(record, episodeId).id;
      const current = record.canvasLinks?.[ep];
      if (!current) return;
      // Guard against stale async writeback after the episode was rebound to another canvas!
      if (expectedTarget && (current.serverId !== expectedTarget.serverId || current.projectId !== expectedTarget.projectId || current.canvasId !== expectedTarget.canvasId)) {
        return;
      }
      current.access = access;
      current.accessCheckedAt = Date.now();
      if (reason !== undefined) current.accessReason = reason.slice(0, 260);
      if (roleLabel !== undefined) current.roleLabel = roleLabel.slice(0, 80);
      changed = true;
    });
    if (changed) emit('projectChanged', { projectId, episode: episodeId, project: updated });
    return changed ? updated : undefined;
  } catch {
    return undefined;
  }
}

export async function checkDramaTvCanvasPermission(
  server: McpServer,
  target: { projectId: number; canvasId: number; category?: 'personal' | 'team'; priorAccess?: CanvasAccess; priorReason?: string; priorRole?: string; forceRecheck?: boolean },
  signal?: AbortSignal,
): Promise<CanvasPermissionReport> {
  return withMcp(server, async client => {
    const tools = await listMcp(client, signal);
    const hasTool = (name: string) => tools.some(t => t.name === name);
    const canImport = hasTool('import_media');
    const canGenerate = hasTool('generate_video');
    const canConnect = hasTool('batch_connect_nodes') || hasTool('connect_nodes');
    const allToolsReadOnly = tools.length > 0 && tools.every(t => t.annotations?.readOnlyHint === true);

    if (allToolsReadOnly || (!canImport && !canGenerate)) {
      return {
        access: 'readonly',
        label: '仅观察权限（只读）',
        reason: '当前 MCP 服务仅开放只读查询接口，未开放素材导入与视频生成操控工具。',
        roleLabel: '只读 MCP',
        canImport, canGenerate, canConnect,
        checkedAt: Date.now(),
      };
    }

    let access: CanvasAccess = 'unknown';
    let roleLabel: string | undefined;
    let reason = '';
    const stats: NonNullable<CanvasPermissionReport['stats']> = {};

    if (hasTool('list_canvases')) {
      try {
        const cRaw = decodeToolResult(await callMcp(client, tools, 'list_canvases', {
          projectId: target.projectId, includeEpisodes: true, page: 1, size: 50,
        }, signal));
        const rows = arrayFrom(cRaw, ['canvases']);
        const hitRow = rows.find(r => Number(r.canvasId ?? r.id) === target.canvasId);
        if (hitRow) {
          const meta = extractAccessFromMetadata(hitRow);
          if (meta.access !== 'unknown') { access = meta.access; roleLabel = meta.roleLabel; reason = meta.reason ?? ''; }
        }
      } catch { /* ignore */ }
    }

    if (hasTool('inspect_canvas')) {
      try {
        const ovRaw = decodeToolResult(await callMcp(client, tools, 'inspect_canvas', {
          projectId: target.projectId, canvasId: target.canvasId,
        }, signal));
        if (ovRaw && typeof ovRaw === 'object' && ovRaw.ok === false) {
          const errMsg = String(ovRaw.error?.message ?? ovRaw.message ?? '');
          if (isPermissionDeniedText(errMsg)) {
            return {
              access: 'readonly',
              label: '仅观察 / 权限受限',
              reason: errMsg || '画布拒绝操作访问',
              canImport, canGenerate, canConnect,
              checkedAt: Date.now(),
            };
          }
        }
        const ovData = (ovRaw?.data ?? ovRaw?.result ?? ovRaw ?? {}) as Record<string, any>;
        const meta = extractAccessFromMetadata(ovRaw);
        if (meta.access !== 'unknown') { access = meta.access; roleLabel = meta.roleLabel ?? roleLabel; reason = meta.reason ?? reason; }
        if (typeof ovData.nodeCount === 'number') stats.nodeCount = ovData.nodeCount;
        if (typeof ovData.edgeCount === 'number') stats.edgeCount = ovData.edgeCount;
        if (typeof ovData.groupCount === 'number') stats.groupCount = ovData.groupCount;
        if (Array.isArray(ovData.groups)) {
          stats.groupCount ??= ovData.groups.length;
          stats.lockedGroupCount = ovData.groups.filter((g: any) => g?.locked === true || g?.isLocked === true).length;
        }
        const byType = (ovData.nodesByType ?? ovData.typeCounts ?? ovData.byType ?? {}) as Record<string, unknown>;
        if (typeof byType.videoGenerator === 'number') stats.videoCount = byType.videoGenerator;
        if (typeof byType.imageGenerator === 'number') stats.imageCount = byType.imageGenerator;
      } catch (err) {
        if (isPermissionDeniedError(err)) {
          return {
            access: 'readonly',
            label: '仅观察 / 权限受限',
            reason: err instanceof Error ? err.message : String(err),
            canImport, canGenerate, canConnect,
            checkedAt: Date.now(),
          };
        }
      }
    }

    if (access === 'unknown' && hasTool('list_models')) {
      try {
        const mRaw = decodeToolResult(await callMcp(client, tools, 'list_models', {
          projectId: target.projectId, canvasId: target.canvasId, sceneCode: 'multimodal_to_video',
        }, signal));
        if (mRaw && typeof mRaw === 'object' && mRaw.ok === false) {
          const errMsg = String(mRaw.error?.message ?? mRaw.message ?? '');
          if (isPermissionDeniedText(errMsg)) {
            access = 'readonly';
            roleLabel = '仅观察';
            reason = '生视频模型接口返回权限受限：' + errMsg;
          }
        } else {
          const meta = extractAccessFromMetadata(mRaw);
          if (meta.access !== 'unknown') { access = meta.access; roleLabel = meta.roleLabel ?? roleLabel; reason = meta.reason ?? reason; }
        }
      } catch (err) {
        if (isPermissionDeniedError(err)) {
          access = 'readonly';
          roleLabel = '仅观察';
          reason = '该画布无操控/生视频权限：' + (err instanceof Error ? err.message : String(err));
        }
      }
    }

    // On explicit forceRecheck, do NOT recycle stale prior 'readonly' if server metadata does not assert readonly — allows recovering after admin grants write access!
    if (access === 'unknown' && !target.forceRecheck && target.priorAccess && target.priorAccess !== 'unknown') {
      access = target.priorAccess;
      roleLabel = roleLabel ?? target.priorRole;
      reason = target.priorReason || (access === 'write' ? '已通过实际画布写入核验（可操控）' : '上次写入时服务端返回仅观察权限（若管理员已开通权限，请点击刷新权限重新核验）');
    }

    const label = access === 'write'
      ? '可操控（读写权限）'
      : access === 'readonly'
        ? '仅观察权限（只读，不可操控）'
        : '已连通（可观察 · 操控权限待写入核验）';
    if (!reason) {
      reason = access === 'write'
        ? '支持在本集画布导入素材、连线新建视频窗口并提交生成。'
        : access === 'readonly'
          ? '仅可浏览/播放本集画布内容，无法上传素材或创建视频窗口。'
          : '画布可正常读取与观看；该平台未在只读接口中明示编辑角色，首次导入素材或新建窗口时会自动核验并记录是否具备操控权限。';
    }
    return {
      access,
      label,
      reason,
      roleLabel,
      canImport: access === 'readonly' ? false : canImport,
      canGenerate: access === 'readonly' ? false : canGenerate,
      canConnect: access === 'readonly' ? false : canConnect,
      stats: Object.keys(stats).length ? stats : undefined,
      checkedAt: Date.now(),
    };
  }, signal ? { signal } : undefined);
}

export function episodeNumberOf(label: string): number | null {
  const cleaned = label.trim();
  let match = cleaned.match(/^(?:ep(?:isode)?\s*0*(\d+)|e0*(\d+)|0*(\d+))(?=$|[\s_\-—–.·:：/（(\[【])/i);
  if (match) return Number(match[1] ?? match[2] ?? match[3]);
  match = cleaned.match(/第\s*([一二三四五六七八九十百千零两\d]+)\s*集/);
  if (!match) return null;
  const raw = match[1];
  if (/^\d+$/.test(raw)) return Number(raw);
  const digits = '零一二三四五六七八九';
  let total = 0, cur = 0;
  for (const ch of raw.replace(/两/g, '二')) {
    if (ch === '十' || ch === '百' || ch === '千') {
      total += (cur || 1) * (ch === '十' ? 10 : ch === '百' ? 100 : 1000);
      cur = 0;
    } else {
      const idx = digits.indexOf(ch);
      if (idx >= 0) cur = idx;
    }
  }
  return total + cur;
}

export function cleanCanvasAssetTitle(name: string): string {
  const base = path.basename(name.replaceAll('\\', '/')).trim();
  const stripped = base.replace(/\.(?:png|jpe?g|webp|gif|bmp|avif|wav|mp3|aac|m4a|ogg|flac|mp4|m4v|mov|webm|mkv|ogv|txt|md|json|docx)$/i, '').trim();
  return stripped || base;
}

export function normalizeAssetName(name: string): string {
  return cleanCanvasAssetTitle(name).normalize('NFKC').trim().toLowerCase();
}

export function looseAssetName(name: string): string {
  return normalizeAssetName(name).replace(/[·•・.\-_\s/\\()（）【】\[\]]+/g, '');
}

function getEnabledServer(serverId: string): McpServer {
  const server = getConfig().servers.find(entry => entry.id === serverId && entry.enabled);
  if (!server) throw new Error('请先启用 MCP 服务器');
  return server;
}

export const sceneCodeForMode: Record<VideoInputMode, string> = {
  text: 'text_to_video',
  first_frame: 'firstframe_to_video',
  first_last: 'bothframes_to_video',
  reference: 'reference_to_video',
  multimodal: 'multimodal_to_video',
};

function parseValues(field: any): string[] {
  if (!field) return [];
  if (Array.isArray(field)) return field.map(item => typeof item === 'object' && item ? String(item.value ?? item.code ?? item.label ?? '') : String(item)).filter(Boolean);
  if (typeof field === 'object') {
    const list = field.options ?? field.values ?? field.allowed ?? field.enum ?? field.choices;
    if (Array.isArray(list)) return parseValues(list);
  }
  return [];
}

function parseDefault(field: any): string | undefined {
  if (!field || typeof field !== 'object') return undefined;
  const value = field.default ?? field.defaultValue ?? field.initial;
  return value !== undefined && value !== null && String(value) !== '' ? String(value) : undefined;
}

function expandDurationRange(range: string | undefined, includeAuto: boolean): string[] {
  if (!range) return [];
  const m = range.trim().match(/^(\d+)\s*[-~–]\s*(\d+)$/);
  if (!m) return [];
  const min = Math.max(1, Number(m[1]));
  const max = Math.min(120, Number(m[2]));
  if (max < min) return [];
  const list: string[] = includeAuto ? ['-1'] : [];
  for (let s = min; s <= max; s++) list.push(String(s));
  return list;
}

export function parseMcpModels(raw: unknown,tools:McpTool[]=[]): McpVideoModel[] {
  const rows = arrayFrom(raw, ['models', 'modelList']);
  const result: McpVideoModel[] = [];
  for (const row of rows) {
    const modelCode = String(row.modelCode ?? row.code ?? row.id ?? row.model ?? '').trim();
    if (!modelCode) continue;
    const name = String(row.modelName ?? row.name ?? row.displayName ?? row.title ?? modelCode).trim();
    const params = (row.parameters ?? row.params ?? row.config ?? row) as Record<string, any>;
    const constraints = (row.inputConstraints ?? row.constraints ?? {}) as Record<string, any>;
    const aspectField = params.aspectRatio ?? params.aspectRatios ?? params.ratio;
    const resField = params.resolution ?? params.resolutions;
    const durField = params.duration ?? params.durations;
    const durationRange = typeof constraints.durationRanges === 'string'
      ? constraints.durationRanges.trim()
      : typeof constraints.durationRange === 'string'
        ? constraints.durationRange.trim()
        : undefined;
    const isHappyWan = /happywan/i.test(modelCode + ' ' + name);
    const isWanOrSeedance = /seedance|wan|happywan/i.test(modelCode + ' ' + name);
    let aspectRatios = [...new Set(parseValues(aspectField))];
    let resolutions = [...new Set(parseValues(resField))];
    let durations = [...new Set(parseValues(durField))];
    if (!durations.length && durationRange) {
      durations = expandDurationRange(durationRange, isWanOrSeedance);
    }
    if (!aspectRatios.length && isHappyWan) {
      aspectRatios = ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'];
    }
    if (!resolutions.length && isHappyWan) {
      resolutions = ['480p', '720p', '1080p'];
    }
    const limit=(input:unknown)=>typeof input==='number'&&input>=0?input:typeof input==='string'&&/^\d+$/.test(input)?Number(input):undefined;
    const maxAudios = limit(constraints.audioMax ?? constraints.maxAudios);
    const supportsAudio = typeof params.generateAudio === 'object' || typeof row.supportsAudio === 'boolean'
      ? Boolean(row.supportsAudio ?? true)
      : /seedance[-_ ]?2(?:[.-][05])?|(?:^|[ _-])wan[-_ ]?3/i.test(modelCode + ' ' + name);
    result.push(...variants({
      modelCode,
      name,
      aspectRatios,
      resolutions,
      durations,
      durationRange,
      defaultAspectRatio: parseDefault(aspectField) ?? (isHappyWan ? '16:9' : aspectRatios[0]),
      defaultResolution: parseDefault(resField) ?? (resolutions.includes('720p') ? '720p' : resolutions[0]),
      defaultDuration: parseDefault(durField) ?? (durations.includes('10') && isHappyWan ? '10' : durations.find(d => d !== '-1') ?? durations[0]),
      supportsAudio,
      maxImages: limit(constraints.imageMax ?? constraints.maxImages),
      maxVideos: limit(constraints.videoMax ?? constraints.maxVideos),
      maxAudios,
      maxSources:[limit(params.sourceCount?.max),limit(constraints.totalMax)].filter((n):n is number=>n!==undefined).sort((a,b)=>a-b)[0],
    },row,tools));
  }
  return uniqueChoices(result);
}

export function extractNodeId(raw: unknown): { nodeId: string; mediaUrl: string } {
  const visit = (value: unknown, depth = 0): { nodeId: string; mediaUrl: string } | null => {
    if (!value || typeof value !== 'object' || depth > 6) return null;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === 'string' && item.trim()) return { nodeId: item.trim(), mediaUrl: '' };
        const hit = visit(item, depth + 1);
        if (hit) return hit;
      }
      return null;
    }
    const obj = value as Record<string, unknown>;
    const id = obj.canvasNodeId ?? obj.nodeId ?? obj.entityId ?? obj.id;
    if ((typeof id === 'string' || typeof id === 'number') && String(id).trim()) {
      const mediaUrl = typeof obj.mediaUrl === 'string' ? obj.mediaUrl : typeof obj.url === 'string' ? obj.url : '';
      return { nodeId: String(id).trim(), mediaUrl: mediaUrl.trim() };
    }
    for (const key of ['data', 'result', 'node', 'item', 'createdNodes', 'affectedNodeIds', 'items', 'nodes', 'results']) {
      if (obj[key] !== undefined) {
        const hit = visit(obj[key], depth + 1);
        if (hit) return hit;
      }
    }
    return null;
  };
  return visit(raw) ?? { nodeId: '', mediaUrl: '' };
}

const SAFE_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024; // Keep single base64 JSON well below DramaTV /canvas-agent/mcp HTTP 413 limit

export function hashLocalAsset(filePath: string, kind: 'image' | 'audio' | 'video' | 'note'): { contentHash: string; data: Buffer; mime: string } {
  if (kind === 'note') throw new Error('文本备注不能直接作为媒体节点上传');
  const stat = fs.statSync(filePath);
  if(kind==='video'&&stat.size>110*1024*1024)throw Error('本地参考视频超过 110 MiB，Base64 编码会超过 MCP 150 MiB 请求限制，请在网页上传并从画布选用');
  const maxBytes = kind==='video'?110*1024*1024:kind === 'audio' ? 100 * 1024 * 1024 : 50 * 1024 * 1024;
  if (!stat.isFile() || stat.size > maxBytes) throw new Error('素材文件无效或超出平台上传大小限制');
  const raw = fs.readFileSync(filePath);
  const contentHash = createHash('sha256').update(raw).digest('hex');
  let data: Buffer = raw;
  let mime = mimeOf(filePath) || (kind==='video'?'video/mp4':kind === 'audio' ? 'audio/wav' : 'image/png');
  // In-memory high-quality JPEG transcode for oversized PNGs (>5MB) to avoid HTTP 413 Payload Too Large on MCP gateway (never touches disk file!)
  if (kind === 'image' && data.length > SAFE_IMAGE_UPLOAD_BYTES && typeof nativeImage?.createFromBuffer === 'function') {
    try {
      let img = nativeImage.createFromBuffer(data);
      if (!img.isEmpty()) {
        const size = img.getSize();
        if (Math.max(size.width, size.height) > 2560) {
          const scale = 2560 / Math.max(size.width, size.height);
          img = img.resize({ width: Math.round(size.width * scale), height: Math.round(size.height * scale), quality: 'best' });
        }
        let compressed = img.toJPEG(92);
        if (compressed.length > SAFE_IMAGE_UPLOAD_BYTES) compressed = img.toJPEG(82);
        if (compressed.length > 0 && compressed.length < data.length) {
          data = compressed;
          mime = 'image/jpeg';
        }
      }
    } catch { /* fallback to original buffer */ }
  }
  return { contentHash, data, mime };
}

export async function uploadAssetToDramaTv(
  server: McpServer,
  link: CanvasLink,
  filePath: string,
  assetPath: string,
  assetName: string,
  kind: 'image' | 'audio' | 'video' | 'note',
  signal?: AbortSignal,
  existingSession?: { client: any; tools: McpTool[] },
  precomputed?: { contentHash: string; data: Buffer; mime: string },
): Promise<CanvasReference> {
  if(kind==='note')throw Error('文本不能上传为媒体');
  const { contentHash, data, mime } = precomputed ?? hashLocalAsset(filePath, kind);
  const cleanTitle = cleanCanvasAssetTitle(assetName);
  const sourceData = 'data:' + mime + ';base64,' + data.toString('base64');
  // Content-based idempotencyKey so moving/renaming/retrying the exact same media on the same canvas never creates a duplicate!
  const digest = createHash('sha256').update(link.projectId + ':' + link.canvasId + ':' + contentHash).digest('hex').slice(0, 32);
  const runImport = async (client: any, tools: McpTool[]) => {
    if (!tools.some(t => t.name === 'import_media')) throw new Error('当前 MCP 不支持 import_media 上传素材');
    const res = await callMcp(client, tools, 'import_media', {
      projectId: link.projectId,
      canvasId: link.canvasId,
      mediaType: kind,
      sourceData,
      title: cleanTitle,
      idempotencyKey: 'wb-' + digest,
    }, signal);
    return decodeToolResult(res);
  };
  const uploaded = existingSession
    ? await runImport(existingSession.client, existingSession.tools)
    : await withMcp(server, async client => runImport(client, await listMcp(client, signal)), signal ? { signal } : undefined);
  if (uploaded && typeof uploaded === 'object' && uploaded.ok === false) {
    throw new Error(String(uploaded.error?.message ?? uploaded.message ?? '画布拒绝导入该素材'));
  }
  const { nodeId, mediaUrl } = extractNodeId(uploaded);
  if (!nodeId) throw new Error('画布上传成功但未返回节点 ID：' + JSON.stringify(uploaded).slice(0, 200));
  return { assetPath, id: nodeId, name: cleanTitle, link: mediaUrl || nodeId, canvasId: link.canvasId, mediaType: kind, contentHash };
}

export interface DramaTvCanvasAsset {
  id: string;
  title: string;
  type: string;
  uploaded?: boolean;
  mediaType: 'image' | 'audio' | 'video';
  status: string;
  mediaUrl: string;
  thumbnailUrl: string;
}

function parseCanvasAssetRows(rows: Record<string, any>[]): DramaTvCanvasAsset[] {
  const out: DramaTvCanvasAsset[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const id = String(row.id ?? row.canvasNodeId ?? row.nodeId ?? '').trim();
    if (!id || seen.has(id)) continue;
    const type = String(row.type ?? row.nodeType ?? '');
    if (type === 'promptInput' || (type === 'videoGenerator' && !row.isUploaded && !row.mediaUrl && !row.url)) continue;
    const mediaUrl = String(row.mediaUrl ?? row.url ?? '').trim();
    const status = String(row.status ?? '').trim();
    if (status && /^(FAILED|GENERATING|QUEUED|IDLE)$/i.test(status) && !mediaUrl) continue;
    const mediaType: 'image' | 'audio' | 'video' =
      type.toLowerCase().includes('audio') ||
      String(row.mediaType ?? '').toLowerCase() === 'audio' ||
      String(row.mimeType ?? '').toLowerCase().startsWith('audio/') ||
      /\.(wav|mp3|aac|m4a|ogg|flac)(?:$|[?#])/i.test(mediaUrl)
        ? 'audio'
        : (type === 'videoGenerator' || String(row.mediaType ?? '').toLowerCase() === 'video' ? 'video' : 'image');
    seen.add(id);
    out.push({
      id,
      title: String(row.title ?? row.name ?? id).trim(),
      type,
      mediaType, uploaded:row.isUploaded===true,
      status,
      mediaUrl,
      thumbnailUrl: String(row.thumbnailUrl ?? row.poster ?? '').trim(),
    });
  }
  return out;
}

export async function findDramaTvCanvasAssetsByName(
  client: any,
  tools: McpTool[],
  link: CanvasLink,
  assetName: string,
  kind: 'image' | 'audio' | 'video',
  signal?: AbortSignal,
): Promise<DramaTvCanvasAsset[]> {
  if (!tools.some(t => t.name === 'search_nodes')) return [];
  const targetNorm = normalizeAssetName(assetName);
  const targetLoose = looseAssetName(assetName);
  const queryText = cleanCanvasAssetTitle(assetName) || assetName.trim();
  const looseQuery = queryText.replace(/[·•・.\-_\s/\\()（）【】\[\]]+/g, '');
  const seen = new Map<string, DramaTvCanvasAsset>();
  const queryWith = async (q: string, extra: Record<string, unknown>) => {
    const raw = decodeToolResult(await callMcp(client, tools, 'search_nodes', {
      projectId: link.projectId,
      canvasId: link.canvasId,
      query: q,
      page: 1,
      size: 50,
      ...extra,
    }, signal));
    if (raw && typeof raw === 'object' && raw.ok === false) {
      throw new Error(String(raw.error?.message ?? raw.message ?? '查询画布已有素材失败'));
    }
    for (const item of parseCanvasAssetRows(arrayFrom(raw, ['nodes']))) {
      const sameKind = kind===item.mediaType && (kind!=='video'||item.uploaded);
      const titleMatch = normalizeAssetName(item.title) === targetNorm || (targetLoose.length >= 2 && looseAssetName(item.title) === targetLoose);
      if (sameKind && titleMatch) {
        if (!seen.has(item.id)) seen.set(item.id, item);
      }
    }
  };
  await queryWith(queryText, { isUploaded: true });
  if (!seen.size) await queryWith(queryText, { hasMedia: true });
  if (!seen.size && looseQuery && looseQuery !== queryText) {
    await queryWith(looseQuery, { isUploaded: true });
    if (!seen.size) await queryWith(looseQuery, { hasMedia: true });
  }
  return [...seen.values()].sort((a, b) => Number(Boolean(b.mediaUrl)) - Number(Boolean(a.mediaUrl)));
}

const inFlightCanvasUploads = new Map<string, Promise<{ project: Project; reference: CanvasReference; cached: boolean; canvasTitle: string; canvasId: number }>>();

export async function ensureDramaTvAssetUploaded(opts: {
  server: McpServer;
  projectId: string;
  episode: string;
  link: CanvasLink;
  filePath: string;
  assetPath: string;
  assetName: string;
  kind: 'image' | 'audio' | 'video';
  forceReupload?: boolean;
  excludeNodeIds?: Set<string>;
  signal?: AbortSignal;
  session?: { client: any; tools: McpTool[] };
}): Promise<{ project: Project; reference: CanvasReference; cached: boolean; canvasTitle: string; canvasId: number }> {
  const { server, projectId, episode, link, filePath, assetPath, assetName, kind, forceReupload, excludeNodeIds, signal, session } = opts;
  const precomputed = hashLocalAsset(filePath, kind);
  const hashKey = `${server.id}:${link.projectId}:${link.canvasId}:sha256:${precomputed.contentHash}`;
  const pathKey = `${server.id}:${link.projectId}:${link.canvasId}:path:${assetPath}`;

  // Layer 0: Main-process single-flight lock prevents concurrent auto-upload + generate_video / double-click duplicate uploads!
  const existingFlight = !forceReupload ? (inFlightCanvasUploads.get(hashKey) ?? inFlightCanvasUploads.get(pathKey)) : undefined;
  if (existingFlight) {
    const joined = await existingFlight;
    // If matched by contentHash under a different assetPath, also bind this assetPath locally
    if (joined.reference.assetPath !== assetPath) {
      const aliased: CanvasReference = { ...joined.reference, assetPath };
      const bindingKey = server.id + ':' + episode;
      const updated = projectUpdate(projectId, record => {
        record.bindings ??= {};
        record.bindings[bindingKey] = [...(record.bindings[bindingKey] ?? []).filter(item => item.assetPath !== assetPath), aliased].slice(-500);
      });
      return { ...joined, project: updated, reference: aliased, cached: true };
    }
    return { ...joined, cached: true };
  }

  const run = async (): Promise<{ project: Project; reference: CanvasReference; cached: boolean; canvasTitle: string; canvasId: number }> => {
    const withSession = async <T>(fn: (client: any, tools: McpTool[]) => Promise<T>): Promise<T> => {
      if (session) return fn(session.client, session.tools);
      return withMcp(server, async client => fn(client, await listMcp(client, signal)), signal ? { signal } : undefined);
    };

    const bindingKey = server.id + ':' + episode;
    const latestProject = projectGet(projectId);
    const sameCanvasBindings = (latestProject.bindings?.[bindingKey] ?? []).filter(item => !item.canvasId || item.canvasId === link.canvasId);

    return withSession(async (client, tools) => {
      // Layer 1: Local binding match by assetPath OR contentHash (survives folder moves / renames) + live node verification
      if (!forceReupload) {
        const candidates = [
          sameCanvasBindings.find(item => item.assetPath === assetPath),
          sameCanvasBindings.find(item => item.contentHash && item.contentHash === precomputed.contentHash),
        ].filter((item): item is CanvasReference => Boolean(item?.id) && !(excludeNodeIds?.has(item!.id)));
        const uniqueCandidates = [...new Map(candidates.map(c => [c.id, c])).values()];
        if (uniqueCandidates.length) {
          const check = await verifyDramaTvNodes(client, tools, link, uniqueCandidates.map(c => c.id), signal);
          if (!check.verified) {
            throw new Error('暂时无法连接画布核验已有素材状态（为防止重复上传已中止，请稍后重试）');
          }
          const aliveHit = uniqueCandidates.find(c => check.alive.has(c.id));
          if (aliveHit) {
            const normalizedRef: CanvasReference = {
              ...aliveHit,
              assetPath,
              canvasId: link.canvasId,
              mediaType: aliveHit.mediaType ?? kind,
              contentHash: aliveHit.contentHash ?? precomputed.contentHash,
            };
            const needsSave = aliveHit.assetPath !== assetPath || aliveHit.contentHash !== precomputed.contentHash || aliveHit.canvasId !== link.canvasId;
            const savedProj = needsSave
              ? projectUpdate(projectId, record => {
                record.bindings ??= {};
                record.bindings[bindingKey] = [...(record.bindings[bindingKey] ?? []).filter(item => item.assetPath !== assetPath), normalizedRef].slice(-500);
              })
              : latestProject;
            return { project: savedProj, reference: normalizedRef, cached: true, canvasTitle: link.canvasTitle, canvasId: link.canvasId };
          }
        }

        // Layer 2: Server-side targeted search_nodes(query) check (works even on canvases with 1,000+ nodes, never swallows errors, never snowballs when >=2 copies already exist!)
        const remoteHits = await findDramaTvCanvasAssetsByName(client, tools, link, assetName, kind, signal);
        const usableHit = remoteHits.find(item => !(excludeNodeIds?.has(item.id))) ?? remoteHits[0];
        if (usableHit) {
          const reference: CanvasReference = {
            assetPath,
            id: usableHit.id,
            name: cleanCanvasAssetTitle(usableHit.title || assetName),
            link: usableHit.mediaUrl || usableHit.id,
            canvasId: link.canvasId,
            mediaType: usableHit.mediaType,
            contentHash: precomputed.contentHash,
          };
          const updated = projectUpdate(projectId, record => {
            record.bindings ??= {};
            record.bindings[bindingKey] = [...(record.bindings[bindingKey] ?? []).filter(item => item.assetPath !== assetPath), reference].slice(-500);
          });
          return { project: updated, reference, cached: true, canvasTitle: link.canvasTitle, canvasId: link.canvasId };
        }
      }

      // Layer 3: Permission guard + actual import_media with content-based idempotencyKey
      if (link.access === 'readonly') {
        throw new Error('当前画布「' + link.canvasTitle + '」已标记为仅观察权限，无法导入素材（若管理员已开通写权限，请先点击「查权限」刷新）');
      }
      let reference: CanvasReference;
      try {
        reference = await uploadAssetToDramaTv(server, link, filePath, assetPath, assetName, kind, signal, { client, tools }, precomputed);
      } catch (err) {
        if (isPermissionDeniedError(err)) {
          const msg = err instanceof Error ? err.message : String(err);
          recordCanvasAccess(projectId, episode, 'readonly', msg, '仅观察', { serverId: link.serverId, projectId: link.projectId, canvasId: link.canvasId });
          throw new Error('当前画布「' + link.canvasTitle + '」仅有观察权限，无法导入素材：' + msg);
        }
        throw err;
      }
      const updated = projectUpdate(projectId, record => {
        record.bindings ??= {};
        record.bindings[bindingKey] = [
          ...(record.bindings[bindingKey] ?? []).filter(item => item.assetPath !== assetPath),
          reference,
        ].slice(-500);
        if (record.canvasLinks?.[episode]) {
          record.canvasLinks[episode].access = 'write';
          record.canvasLinks[episode].accessReason = '已通过素材导入核验（可操控）';
          record.canvasLinks[episode].accessCheckedAt = Date.now();
        }
      });
      return { project: updated, reference, cached: false, canvasTitle: link.canvasTitle, canvasId: link.canvasId };
    });
  };

  const promise = run();
  if (!forceReupload) {
    inFlightCanvasUploads.set(hashKey, promise);
    inFlightCanvasUploads.set(pathKey, promise);
  }
  try {
    return await promise;
  } finally {
    if (inFlightCanvasUploads.get(hashKey) === promise) inFlightCanvasUploads.delete(hashKey);
    if (inFlightCanvasUploads.get(pathKey) === promise) inFlightCanvasUploads.delete(pathKey);
  }
}

export function extractBatchNodeIds(raw: unknown): { nodeIds: string[]; errors: string[] } {
  const nodeIds: string[] = [];
  const errors: string[] = [];
  const data = (raw && typeof raw === 'object' ? ((raw as any).data ?? (raw as any).result ?? raw) : {}) as Record<string, any>;
  for (const key of ['canvasNodeIds', 'nodeIds', 'affectedNodeIds']) {
    if (Array.isArray(data[key])) {
      for (const item of data[key]) {
        if (typeof item === 'string' && item.trim() && !nodeIds.includes(item.trim())) nodeIds.push(item.trim());
      }
    }
  }
  if (!nodeIds.length && Array.isArray(data.createdNodes)) {
    for (const item of data.createdNodes) {
      const id = String(item?.entityId ?? item?.canvasNodeId ?? item?.nodeId ?? item?.id ?? '').trim();
      if (id && !nodeIds.includes(id)) nodeIds.push(id);
    }
  }
  for (const key of ['results', 'items', 'nodes']) {
    if (!Array.isArray(data[key])) continue;
    for (const item of data[key]) {
      if (!item || typeof item !== 'object') continue;
      if (item.ok === false || item.success === false || item.error) {
        errors.push(String(item.error?.message ?? item.message ?? '子项执行失败'));
        continue;
      }
      const hit = extractNodeId(item).nodeId;
      if (hit && !nodeIds.includes(hit)) nodeIds.push(hit);
    }
  }
  return { nodeIds, errors };
}

export async function ensureDramaTvAssetsBatchUploaded(opts: {
  server: McpServer;
  projectId: string;
  episode: string;
  link: CanvasLink;
  assets: { filePath: string; assetPath: string; assetName: string; kind: 'image' | 'audio' | 'video' }[];
  signal?: AbortSignal;
  session?: { client: any; tools: McpTool[] };
}): Promise<{ project: Project; references: Map<string, CanvasReference>; uploadedCount: number; reusedCount: number }> {
  const { server, projectId, episode, link, assets, signal, session } = opts;
  const references = new Map<string, CanvasReference>();
  let uploadedCount = 0;
  let reusedCount = 0;
  if (!assets.length) return { project: projectGet(projectId), references, uploadedCount, reusedCount };
  // Keep at most one video buffer live. Never build a multi-video base64 batch.
  if(assets.length>1&&assets.some(a=>a.kind==='video')){
    const other=assets.filter(a=>a.kind!=='video');
    const combined=await ensureDramaTvAssetsBatchUploaded({...opts,assets:other});
    for(const item of assets.filter(a=>a.kind==='video')){
      if(combined.references.has(item.assetPath))continue;
      signal?.throwIfAborted();
      const result=await ensureDramaTvAssetUploaded({...opts,...item});
      combined.project=result.project;
      combined.references.set(item.assetPath,result.reference);
      if(result.cached)combined.reusedCount++;else combined.uploadedCount++;
    }
    return combined;
  }
  if (assets.length === 1) {
    const one = await ensureDramaTvAssetUploaded({ ...opts, ...assets[0] });
    references.set(assets[0].assetPath, one.reference);
    return { project: one.project, references, uploadedCount: one.cached ? 0 : 1, reusedCount: one.cached ? 1 : 0 };
  }

  const withSession = async <T>(fn: (client: any, tools: McpTool[]) => Promise<T>): Promise<T> => {
    if (session) return fn(session.client, session.tools);
    return withMcp(server, async client => fn(client, await listMcp(client, signal)), signal ? { signal } : undefined);
  };

  type Prepared = {
    filePath: string;
    assetPath: string;
    assetName: string;
    kind: 'image' | 'audio' | 'video';
    precomputed: { contentHash: string; data: Buffer; mime: string };
    hashKey: string;
    pathKey: string;
  };
  const prepared: Prepared[] = [];
  const seenAssetPaths = new Set<string>();
  for (const item of assets) {
    if (seenAssetPaths.has(item.assetPath)) continue;
    seenAssetPaths.add(item.assetPath);
    const precomputed = hashLocalAsset(item.filePath, item.kind);
    prepared.push({
      ...item,
      precomputed,
      hashKey: `${server.id}:${link.projectId}:${link.canvasId}:sha256:${precomputed.contentHash}`,
      pathKey: `${server.id}:${link.projectId}:${link.canvasId}:path:${item.assetPath}`,
    });
  }

  const bindingKey = server.id + ':' + episode;
  const needResolve: Prepared[] = [];

  // Wait on any already in-flight uploads first
  for (const item of prepared) {
    const flight = inFlightCanvasUploads.get(item.hashKey) ?? inFlightCanvasUploads.get(item.pathKey);
    if (flight) {
      const joined = await flight;
      references.set(item.assetPath, { ...joined.reference, assetPath: item.assetPath });
      reusedCount++;
    } else {
      needResolve.push(item);
    }
  }
  if (!needResolve.length) {
    return { project: projectGet(projectId), references, uploadedCount, reusedCount };
  }

  return withSession(async (client, tools) => {
    const latestProject = projectGet(projectId);
    const sameCanvasBindings = (latestProject.bindings?.[bindingKey] ?? []).filter(item => !item.canvasId || item.canvasId === link.canvasId);

    // Layer 1: Batch-verify all locally bound candidate node IDs in ONE search_nodes call
    const localMatchMap = new Map<string, CanvasReference>();
    const candidateIds: string[] = [];
    for (const item of needResolve) {
      const hit = sameCanvasBindings.find(b => b.assetPath === item.assetPath)
        ?? sameCanvasBindings.find(b => b.contentHash && b.contentHash === item.precomputed.contentHash);
      if (hit?.id) {
        localMatchMap.set(item.assetPath, hit);
        candidateIds.push(hit.id);
      }
    }
    let aliveIds = new Set<string>();
    if (candidateIds.length) {
      const check = await verifyDramaTvNodes(client, tools, link, candidateIds, signal);
      if (!check.verified) {
        throw new Error('暂时无法连接画布核验已有素材状态（为防止重复上传已中止，请稍后重试）');
      }
      aliveIds = check.alive;
    }

    const toSaveBindings: CanvasReference[] = [];
    const needRemoteLookup: Prepared[] = [];
    for (const item of needResolve) {
      const hit = localMatchMap.get(item.assetPath);
      if (hit?.id && aliveIds.has(hit.id)) {
        const ref: CanvasReference = {
          ...hit,
          assetPath: item.assetPath,
          canvasId: link.canvasId,
          mediaType: hit.mediaType ?? item.kind,
          contentHash: hit.contentHash ?? item.precomputed.contentHash,
        };
        references.set(item.assetPath, ref);
        if (hit.assetPath !== item.assetPath || hit.contentHash !== item.precomputed.contentHash || hit.canvasId !== link.canvasId) {
          toSaveBindings.push(ref);
        }
        reusedCount++;
      } else {
        needRemoteLookup.push(item);
      }
    }

    // Layer 2: Targeted search_nodes(query) check for each un-bound asset
    const needUploadUniqueByHash = new Map<string, Prepared[]>();
    for (const item of needRemoteLookup) {
      const existingByHash = [...references.values()].find(r => r.contentHash === item.precomputed.contentHash);
      if (existingByHash) {
        const aliased: CanvasReference = { ...existingByHash, assetPath: item.assetPath };
        references.set(item.assetPath, aliased);
        toSaveBindings.push(aliased);
        reusedCount++;
        continue;
      }
      const remoteHits = await findDramaTvCanvasAssetsByName(client, tools, link, item.assetName, item.kind, signal);
      if (remoteHits.length >= 1) {
        const hit = remoteHits[0];
        const ref: CanvasReference = {
          assetPath: item.assetPath,
          id: hit.id,
          name: cleanCanvasAssetTitle(hit.title || item.assetName),
          link: hit.mediaUrl || hit.id,
          canvasId: link.canvasId,
          mediaType: hit.mediaType,
          contentHash: item.precomputed.contentHash,
        };
        references.set(item.assetPath, ref);
        toSaveBindings.push(ref);
        reusedCount++;
      } else {
        const list = needUploadUniqueByHash.get(item.precomputed.contentHash) ?? [];
        list.push(item);
        needUploadUniqueByHash.set(item.precomputed.contentHash, list);
      }
    }

    // Layer 3: Batch import_media(items) for all truly missing unique assets (up to 20 items & <= 120MB per call)
    const uniqueMissing = [...needUploadUniqueByHash.values()];
    if (uniqueMissing.length) {
      if (link.access === 'readonly') {
        throw new Error('当前画布「' + link.canvasTitle + '」已标记为仅观察权限，无法导入素材（若管理员已开通写权限，请先点击「查权限」刷新）');
      }
      if (!tools.some(t => t.name === 'import_media')) throw new Error('当前 MCP 不支持 import_media 上传素材');

      const importProps = (tools.find(t => t.name === 'import_media')?.inputSchema?.properties ?? {}) as Record<string, unknown>;
      const supportsBatchItems = 'items' in importProps && uniqueMissing.length >= 2;

      if (!supportsBatchItems) {
        for (const group of uniqueMissing) {
          const primary = group[0];
          const ensured = await ensureDramaTvAssetUploaded({
            server, projectId, episode, link,
            filePath: primary.filePath, assetPath: primary.assetPath, assetName: primary.assetName, kind: primary.kind,
            signal, session: { client, tools },
          });
          for (const member of group) {
            const ref = { ...ensured.reference, assetPath: member.assetPath };
            references.set(member.assetPath, ref);
            if (member.assetPath !== primary.assetPath) toSaveBindings.push(ref);
          }
          if (ensured.cached) reusedCount++; else uploadedCount++;
        }
      } else {
        // Chunk by count <= 4 and estimated base64 size <= 6MB so no single HTTP POST hits DramaTV gateway 413 Payload Too Large;
        // any single file > 6MB base64 goes solo, and any batch failure falls back cleanly to per-item dedup upload!
        const chunks: Prepared[][][] = [];
        let curChunk: Prepared[][] = [];
        let curBytes = 0;
        const maxChunkB64 = 6 * 1024 * 1024;
        for (const group of uniqueMissing) {
          const b64Bytes = Math.ceil(group[0].precomputed.data.length * 1.35) + 64;
          if (b64Bytes > maxChunkB64) {
            if (curChunk.length) { chunks.push(curChunk); curChunk = []; curBytes = 0; }
            chunks.push([group]);
            continue;
          }
          if (curChunk.length >= 4 || (curChunk.length > 0 && curBytes + b64Bytes > maxChunkB64)) {
            chunks.push(curChunk);
            curChunk = [];
            curBytes = 0;
          }
          curChunk.push(group);
          curBytes += b64Bytes;
        }
        if (curChunk.length) chunks.push(curChunk);

        for (const chunk of chunks) {
          if (chunk.length === 1) {
            const primary = chunk[0][0];
            const ensured = await ensureDramaTvAssetUploaded({
              server, projectId, episode, link,
              filePath: primary.filePath, assetPath: primary.assetPath, assetName: primary.assetName, kind: primary.kind,
              signal, session: { client, tools },
            });
            for (const member of chunk[0]) {
              const ref = { ...ensured.reference, assetPath: member.assetPath };
              references.set(member.assetPath, ref);
              if (member.assetPath !== primary.assetPath) toSaveBindings.push(ref);
            }
            if (ensured.cached) reusedCount++; else uploadedCount++;
            continue;
          }
          const deferreds = new Map<string, { resolve: (v: { project: Project; reference: CanvasReference; cached: boolean; canvasTitle: string; canvasId: number }) => void; reject: (e: Error) => void; promise: Promise<{ project: Project; reference: CanvasReference; cached: boolean; canvasTitle: string; canvasId: number }> }>();
          for (const group of chunk) {
            for (const m of group) {
              let resolve!: (v: any) => void, reject!: (e: Error) => void;
              const promise = new Promise<any>((res, rej) => { resolve = res; reject = rej; });
              void promise.catch(() => {});
              deferreds.set(m.assetPath, { resolve, reject, promise });
              inFlightCanvasUploads.set(m.hashKey, promise);
              inFlightCanvasUploads.set(m.pathKey, promise);
            }
          }
          let batchSucceeded = false;
          try {
            const prefixDigest = createHash('sha256').update(link.projectId + ':' + link.canvasId + ':' + chunk.map(g => g[0].precomputed.contentHash).join(',')).digest('hex').slice(0, 28);
            const rawBatch = decodeToolResult(await callMcp(client, tools, 'import_media', {
              projectId: link.projectId,
              canvasId: link.canvasId,
              idempotencyKeyPrefix: 'wbb-' + prefixDigest,
              items: chunk.map(g => {
                const p = g[0];
                return {
                  mediaType: p.kind,
                  sourceData: 'data:' + p.precomputed.mime + ';base64,' + p.precomputed.data.toString('base64'),
                  title: cleanCanvasAssetTitle(p.assetName),
                };
              }),
            }, signal));
            if (rawBatch && typeof rawBatch === 'object' && rawBatch.ok === false) {
              throw new Error(String(rawBatch.error?.message ?? rawBatch.message ?? '批量导入素材失败'));
            }
            const parsed = extractBatchNodeIds(rawBatch);
            if (parsed.nodeIds.length !== chunk.length) {
              throw new Error('批量导入返回节点数不匹配（预期 ' + chunk.length + '，实际 ' + parsed.nodeIds.length + '）' + (parsed.errors.length ? '：' + parsed.errors.join('；') : ''));
            }
            chunk.forEach((group, idx) => {
              const nodeId = parsed.nodeIds[idx];
              for (const member of group) {
                const ref: CanvasReference = {
                  assetPath: member.assetPath,
                  id: nodeId,
                  name: cleanCanvasAssetTitle(member.assetName),
                  link: nodeId,
                  canvasId: link.canvasId,
                  mediaType: member.kind,
                  contentHash: member.precomputed.contentHash,
                };
                references.set(member.assetPath, ref);
                toSaveBindings.push(ref);
              }
              uploadedCount++;
            });
            const updatedNow = projectUpdate(projectId, record => {
              record.bindings ??= {};
              const savedPaths = new Set(toSaveBindings.map(r => r.assetPath));
              record.bindings[bindingKey] = [
                ...(record.bindings[bindingKey] ?? []).filter(r => !savedPaths.has(r.assetPath)),
                ...toSaveBindings,
              ].slice(-500);
              if (record.canvasLinks?.[episode]) {
                record.canvasLinks[episode].access = 'write';
                record.canvasLinks[episode].accessReason = '已通过批量素材导入核验（可操控）';
                record.canvasLinks[episode].accessCheckedAt = Date.now();
              }
            });
            for (const group of chunk) {
              for (const member of group) {
                const ref = references.get(member.assetPath)!;
                deferreds.get(member.assetPath)?.resolve({ project: updatedNow, reference: ref, cached: false, canvasTitle: link.canvasTitle, canvasId: link.canvasId });
              }
            }
            batchSucceeded = true;
          } catch (err) {
            const errorObj = err instanceof Error ? err : new Error(String(err));
            if (isPermissionDeniedError(errorObj)) {
              recordCanvasAccess(projectId, episode, 'readonly', errorObj.message, '仅观察', { serverId: link.serverId, projectId: link.projectId, canvasId: link.canvasId });
              for (const def of deferreds.values()) def.reject(errorObj);
              throw errorObj;
            }
            // Cleanly release batch in-flight locks before falling back to per-item dedup upload!
            for (const group of chunk) {
              for (const m of group) {
                const p = deferreds.get(m.assetPath)?.promise;
                if (inFlightCanvasUploads.get(m.hashKey) === p) inFlightCanvasUploads.delete(m.hashKey);
                if (inFlightCanvasUploads.get(m.pathKey) === p) inFlightCanvasUploads.delete(m.pathKey);
              }
            }
            // Fallback: upload each item in this chunk individually (with 4-layer dedup, so any item that already landed is reused!)
            for (const group of chunk) {
              const primary = group[0];
              try {
                const ensured = await ensureDramaTvAssetUploaded({
                  server, projectId, episode, link,
                  filePath: primary.filePath, assetPath: primary.assetPath, assetName: primary.assetName, kind: primary.kind,
                  signal, session: { client, tools },
                });
                for (const member of group) {
                  const ref = { ...ensured.reference, assetPath: member.assetPath };
                  references.set(member.assetPath, ref);
                  if (member.assetPath !== primary.assetPath) toSaveBindings.push(ref);
                  deferreds.get(member.assetPath)?.resolve({ project: ensured.project, reference: ref, cached: ensured.cached, canvasTitle: link.canvasTitle, canvasId: link.canvasId });
                }
                if (ensured.cached) reusedCount++; else uploadedCount++;
              } catch (itemErr) {
                const itemErrObj = itemErr instanceof Error ? itemErr : new Error(String(itemErr));
                for (const member of group) deferreds.get(member.assetPath)?.reject(itemErrObj);
                throw itemErrObj;
              }
            }
            batchSucceeded = true;
          } finally {
            if (batchSucceeded) {
              for (const group of chunk) {
                for (const m of group) {
                  const p = deferreds.get(m.assetPath)?.promise;
                  if (inFlightCanvasUploads.get(m.hashKey) === p) inFlightCanvasUploads.delete(m.hashKey);
                  if (inFlightCanvasUploads.get(m.pathKey) === p) inFlightCanvasUploads.delete(m.pathKey);
                }
              }
            }
          }
        }
      }
    }

    const finalProject = toSaveBindings.length
      ? projectUpdate(projectId, record => {
        record.bindings ??= {};
        const savedPaths = new Set(toSaveBindings.map(r => r.assetPath));
        record.bindings[bindingKey] = [
          ...(record.bindings[bindingKey] ?? []).filter(r => !savedPaths.has(r.assetPath)),
          ...toSaveBindings,
        ].slice(-500);
      })
      : projectGet(projectId);

    return { project: finalProject, references, uploadedCount, reusedCount };
  });
}

export async function listDramaTvCanvasAssets(client: any, tools: McpTool[], link: CanvasLink, signal?: AbortSignal): Promise<DramaTvCanvasAsset[]> {
  if (!tools.some(t => t.name === 'search_nodes')) return [];
  const seen = new Map<string, DramaTvCanvasAsset>();
  const collect = async (params: Record<string, unknown>) => {
    for (let page = 1; page <= 4; page++) {
      const raw = decodeToolResult(await callMcp(client, tools, 'search_nodes', {
        projectId: link.projectId,
        canvasId: link.canvasId,
        page,
        size: 50,
        ...params,
      }, signal));
      const rows = arrayFrom(raw, ['nodes']);
      for (const item of parseCanvasAssetRows(rows)) {
        if (!seen.has(item.id)) seen.set(item.id, item);
      }
      const hasMore = Boolean(raw?.data?.hasMore ?? raw?.hasMore);
      if (!hasMore || rows.length < 50) break;
    }
  };
  await collect({ isUploaded: true }).catch(() => {});
  await collect({ types: ['imageGenerator', 'audioGenerator'], hasMedia: true }).catch(() => {});
  await collect({ hasMedia: true }).catch(() => {});
  return [...seen.values()];
}

export async function ensureDramaTvConnections(client: any, tools: McpTool[], link: CanvasLink, sourceNodeIds: string[], targetNodeId: string, signal?: AbortSignal): Promise<{ added: number; failed: string[]; verified: boolean }> {
  const uniqueSources = [...new Set(sourceNodeIds.filter(id => id && id !== targetNodeId))];
  if (!uniqueSources.length || !targetNodeId) return { added: 0, failed: [], verified: true };
  const connected = new Set<string>();
  let verified = false;
  if (tools.some(t => t.name === 'get_node_detail')) {
    try {
      const detail = decodeToolResult(await callMcp(client, tools, 'get_node_detail', {
        projectId: link.projectId,
        canvasId: link.canvasId,
        nodeIds: [targetNodeId],
      }, signal));
      const scan = (val: unknown, depth = 0) => {
        if (!val || typeof val !== 'object' || depth > 5) return;
        if (Array.isArray(val)) { for (const x of val) scan(x, depth + 1); return; }
        const obj = val as Record<string, unknown>;
        for (const k of ['upstreamNodeIds', 'inputNodeIds', 'upstreamIds', 'sourceNodeIds', 'inputs', 'upstream']) {
          const arr = obj[k];
          if (Array.isArray(arr)) {
            for (const item of arr) {
              if (typeof item === 'string') connected.add(item);
              else if (item && typeof item === 'object') {
                const nid = (item as any).id ?? (item as any).nodeId ?? (item as any).sourceNodeId;
                if (nid) connected.add(String(nid));
              }
            }
          }
        }
        for (const k of ['data', 'items', 'nodes', 'result']) if (obj[k]) scan(obj[k], depth + 1);
      };
      scan(detail);
      verified = true;
    } catch { /* fallback to connecting */ }
  }
  const missing = uniqueSources.filter(id => !connected.has(id));
  if (!missing.length) return { added: 0, failed: [], verified };
  let batchFailed = false;
  if (tools.some(t => t.name === 'batch_connect_nodes')) {
    try {
      const batchRes = decodeToolResult(await callMcp(client, tools, 'batch_connect_nodes', {
        projectId: link.projectId,
        canvasId: link.canvasId,
        idempotencyKeyPrefix: 'wb-conn-' + targetNodeId.slice(0, 24),
        items: missing.map(sourceNodeId => ({ sourceNodeId, targetNodeId })),
      }, signal));
      if (batchRes && typeof batchRes === 'object' && batchRes.ok === false) {
        batchFailed = true;
      } else {
        const failedItems = arrayFrom(batchRes, ['results', 'items'])
          .filter(r => r.ok === false || r.success === false || r.error)
          .map(r => String(r.sourceNodeId ?? r.error?.message ?? r.message ?? 'unknown'));
        return { added: Math.max(0, missing.length - failedItems.length), failed: failedItems, verified: true };
      }
    } catch { batchFailed = true; }
  }
  if ((batchFailed || !tools.some(t => t.name === 'batch_connect_nodes')) && tools.some(t => t.name === 'connect_nodes')) {
    let added = 0;
    const failed: string[] = [];
    for (const sourceNodeId of missing) {
      try {
        const res = decodeToolResult(await callMcp(client, tools, 'connect_nodes', {
          projectId: link.projectId,
          canvasId: link.canvasId,
          sourceNodeId,
          targetNodeId,
          idempotencyKey: 'wb-c-' + createHash('sha256').update(sourceNodeId + '->' + targetNodeId).digest('hex').slice(0, 24),
        }, signal));
        if (res && typeof res === 'object' && res.ok === false) failed.push(sourceNodeId);
        else added++;
      } catch (err) {
        if (isPermissionDeniedError(err)) throw err;
        failed.push(sourceNodeId);
      }
    }
    return { added, failed, verified: true };
  }
  return { added: 0, failed: missing, verified: false };
}

export async function verifyDramaTvNodes(client: any, tools: McpTool[], link: CanvasLink, nodeIds: string[], signal?: AbortSignal): Promise<{ alive: Set<string>; verified: boolean }> {
  const unique = [...new Set(nodeIds.filter(Boolean))];
  if (!unique.length) return { alive: new Set(), verified: true };
  if (!tools.some(t => t.name === 'search_nodes')) return { alive: new Set(), verified: false };
  try {
    const raw = decodeToolResult(await callMcp(client, tools, 'search_nodes', {
      projectId: link.projectId,
      canvasId: link.canvasId,
      nodeIds: unique.slice(0, 50),
      size: 50,
      page: 1,
    }, signal));
    if (raw && typeof raw === 'object' && raw.ok === false) return { alive: new Set(), verified: false };
    const found = arrayFrom(raw, ['nodes']).map(row => String(row.id ?? row.canvasNodeId ?? row.nodeId ?? '').trim()).filter(Boolean);
    return { alive: new Set(found), verified: true };
  } catch {
    return { alive: new Set(), verified: false };
  }
}

async function fetchCanvasesWithClient(client: any, tools: McpTool[], projectId: number, signal?: AbortSignal) {
  const seen = new Set<number>();
  const out: { canvasId: number; episodeId?: number; episodeNumber?: number; title: string; access?: CanvasAccess; roleLabel?: string; accessReason?: string }[] = [];
  if (tools.some(t => t.name === 'list_episodes')) {
    for (let page = 1; page <= 4; page++) {
      const raw = await callMcp(client, tools, 'list_episodes', { projectId, page, size: 100 }, signal).then(decodeToolResult).catch(() => null);
      const rows = arrayFrom(raw, ['episodes']);
      for (const row of rows) {
        const canvasId = Number(row.canvasId ?? row.mainCanvasId);
        if (!Number.isFinite(canvasId) || canvasId <= 0 || seen.has(canvasId)) continue;
        seen.add(canvasId);
        const epNum = Number(row.episodeNumber ?? row.number);
        const epTitle = String(row.title ?? row.name ?? (Number.isFinite(epNum) ? '第' + epNum + '集' : '画布 ' + canvasId));
        const perm = extractAccessFromMetadata(row);
        out.push({ canvasId, episodeId: Number(row.episodeId ?? row.id) || undefined, episodeNumber: Number.isFinite(epNum) ? epNum : undefined, title: epTitle, access: perm.access, roleLabel: perm.roleLabel, accessReason: perm.reason });
      }
      const hasMore = Boolean(raw?.data?.hasMore ?? raw?.hasMore);
      if (!hasMore || rows.length < 100) break;
    }
  }
  if (tools.some(t => t.name === 'list_canvases')) {
    const canvasesRaw = await callMcp(client, tools, 'list_canvases', { projectId, includeEpisodes: true, page: 1, size: 50 }, signal).then(decodeToolResult).catch(() => []);
    for (const row of arrayFrom(canvasesRaw, ['canvases'])) {
      const canvasId = Number(row.canvasId ?? row.id);
      if (!Number.isFinite(canvasId) || canvasId <= 0 || seen.has(canvasId)) continue;
      seen.add(canvasId);
      const title = String(row.title ?? row.name ?? ('画布 ' + canvasId));
      const perm = extractAccessFromMetadata(row);
      out.push({ canvasId, episodeNumber: episodeNumberOf(title) ?? undefined, title, access: perm.access, roleLabel: perm.roleLabel, accessReason: perm.reason });
    }
  }
  return out;
}

async function fetchAllProjectCanvases(server: McpServer, projectId: number) {
  return withMcp(server, async client => fetchCanvasesWithClient(client, await listMcp(client), projectId));
}

export async function resolveEpisodeCanvasLink(
  server: McpServer,
  project: Project,
  episodeId: string,
  client?: any,
  tools?: McpTool[],
  signal?: AbortSignal,
): Promise<{ link: CanvasLink | null; project: Project; ambiguous?: string; candidates?: { canvasId: number; title: string }[] }> {
  const ep = episodeOf(project, episodeId).id;
  const existing = project.canvasLinks?.[ep];
  if (existing && existing.serverId === server.id) return { link: existing, project };
  const siblingLinks = Object.values(project.canvasLinks ?? {}).filter(item => item.serverId === server.id);
  const distinctProjects = [...new Set(siblingLinks.map(item => item.projectId))];
  if (distinctProjects.length > 1) {
    return { link: null, project, ambiguous: '本工程绑定了多个远端项目，无法自动推断「' + ep + '」所属画布，请手动选择画布' };
  }
  const sibling = siblingLinks[0];
  const remoteProjectId = sibling?.projectId ?? (project.historyLinks?.[server.id]?.projectId && /^\d+$/.test(project.historyLinks[server.id].projectId) ? Number(project.historyLinks[server.id].projectId) : 0);
  if (!remoteProjectId) return { link: null, project };
  const targetNum = episodeNumberOf(ep);
  if (targetNum === null) return { link: null, project };
  const canvases = client && tools
    ? await fetchCanvasesWithClient(client, tools, remoteProjectId, signal)
    : await fetchAllProjectCanvases(server, remoteProjectId);
  const matches = canvases.filter(c => (c.episodeNumber ?? episodeNumberOf(c.title)) === targetNum);
  const exactTitle = canvases.filter(c => c.title.toLowerCase() === ep.toLowerCase());
  const candidates = matches.length ? matches : exactTitle;
  if (candidates.length > 1) {
    return {
      link: null,
      project,
      ambiguous: '远端存在 ' + candidates.length + ' 个与「' + ep + '」同集号的画布，请手动指定以避免错传',
      candidates: candidates.map(c => ({ canvasId: c.canvasId, title: c.title })),
    };
  }
  const matched = candidates[0];
  if (!matched) return { link: null, project };
  const link: CanvasLink = {
    serverId: server.id,
    projectId: remoteProjectId,
    projectTitle: sibling?.projectTitle ?? ('项目 ' + remoteProjectId),
    canvasId: matched.canvasId,
    canvasTitle: matched.title,
    category: sibling?.category ?? 'team',
    ...(matched.access && matched.access !== 'unknown' ? { access: matched.access, accessReason: matched.accessReason, roleLabel: matched.roleLabel, accessCheckedAt: Date.now() } : {}),
  };
  const updated = projectUpdate(project.id, record => {
    record.canvasLinks ??= {};
    record.canvasLinks[ep] = link;
  });
  return { link, project: updated };
}

export function archivedProjectQueryArgs(tools: McpTool[]): Record<string, unknown> | null {
  const props = (tools.find(t => t.name === 'list_projects')?.inputSchema?.properties ?? {}) as Record<string, { type?: string; enum?: unknown[] }>;
  if (props.includeArchived) return { includeArchived: true };
  if (props.archived) return { archived: true };
  if (props.isArchived) return { isArchived: true };
  if (props.status) {
    const allowed = Array.isArray(props.status.enum) ? props.status.enum.map(String) : [];
    const hit = allowed.find(v => /archiv|history|done|closed|已归档/i.test(v)) ?? 'archived';
    return { status: hit };
  }
  return null;
}

export const dramaTvHandlers: Record<string, Handler> = {
  'dramatv:status': async serverId => {
    const server = getEnabledServer(textPayload(serverId));
    return withMcp(server, async client => {
      const tools = await listMcp(client);
      const native = isDramaTvTools(tools);
      let user: unknown = null;
      if (tools.some(t => t.name === 'whoami')) {
        try { user = decodeToolResult(await callMcp(client, tools, 'whoami', {})); } catch { /* ignore */ }
      }
      return {
        connected: true,
        native,
        toolCount: tools.length,
        user,
        tools: tools.map(t => t.name),
      };
    });
  },
  'dramatv:projects': async (serverId, keywordRaw) => {
    const server = getEnabledServer(textPayload(serverId));
    const keyword = typeof keywordRaw === 'string' && keywordRaw.trim() ? keywordRaw.trim().slice(0, 100) : undefined;
    return withMcp(server, async client => {
      const tools = await listMcp(client);
      if (!tools.some(t => t.name === 'list_projects')) throw new Error('该 MCP 未提供 list_projects 接口');
      const base = { page: 1, size: 50, ...(keyword ? { keyword } : {}) };
      const archivedExtra = archivedProjectQueryArgs(tools);
      const calls: Promise<{ raw: unknown; category: 'personal' | 'team'; archived: boolean }>[] = [
        callMcp(client, tools, 'list_projects', { ...base, category: 'team' }).then(decodeToolResult).catch(() => []).then(raw => ({ raw, category: 'team' as const, archived: false })),
        callMcp(client, tools, 'list_projects', { ...base, category: 'personal' }).then(decodeToolResult).catch(() => []).then(raw => ({ raw, category: 'personal' as const, archived: false })),
      ];
      if (archivedExtra) {
        calls.push(
          callMcp(client, tools, 'list_projects', { ...base, category: 'team', ...archivedExtra }).then(decodeToolResult).catch(() => []).then(raw => ({ raw, category: 'team' as const, archived: true })),
          callMcp(client, tools, 'list_projects', { ...base, category: 'personal', ...archivedExtra }).then(decodeToolResult).catch(() => []).then(raw => ({ raw, category: 'personal' as const, archived: true })),
        );
      }
      const batches = await Promise.all(calls);
      const mapRow = (row: Record<string, any>, category: 'personal' | 'team', archived: boolean) => {
        const id = Number(row.projectId ?? row.id);
        if (!Number.isFinite(id)) return null;
        const perm = extractAccessFromMetadata(row);
        const isArchived = archived || row.archived === true || row.isArchived === true || /archiv/i.test(String(row.status ?? ''));
        return {
          projectId: id,
          title: String(row.title ?? row.name ?? row.projectName ?? ('项目 ' + id)) + (isArchived ? ' [已归档]' : ''),
          category,
          archived: isArchived,
          access: perm.access,
          roleLabel: perm.roleLabel,
        };
      };
      const seen = new Set<string>();
      return batches.flatMap(b => arrayFrom(b.raw, ['projects']).map(r => mapRow(r, b.category, b.archived)))
        .filter((item): item is NonNullable<typeof item> => {
          if (!item) return false;
          const key = item.category + ':' + item.projectId;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
    });
  },
  'dramatv:canvases': async (serverId, projectIdRaw) => {
    const server = getEnabledServer(textPayload(serverId));
    const projectId = Number(projectIdRaw);
    if (!Number.isInteger(projectId) || projectId <= 0) throw new Error('远端项目 ID 无效');
    return fetchAllProjectCanvases(server, projectId);
  },
  'dramatv:autoLinkProject': async (localProjectId, serverId, remoteProjectIdRaw, remoteProjectTitleRaw, categoryRaw, overwriteExistingRaw) => {
    const server = getEnabledServer(textPayload(serverId));
    const localProject = projectGet(textPayload(localProjectId));
    const remoteProjectId = Number(remoteProjectIdRaw);
    if (!Number.isInteger(remoteProjectId) || remoteProjectId <= 0) throw new Error('远端项目 ID 无效');
    const remoteProjectTitle = String(remoteProjectTitleRaw ?? ('项目 ' + remoteProjectId)).slice(0, 160);
    const category = categoryRaw === 'team' ? 'team' : 'personal';
    const overwriteExisting = overwriteExistingRaw === true;
    const canvases = await fetchAllProjectCanvases(server, remoteProjectId);
    const byNumber = new Map<number, typeof canvases>();
    for (const canvas of canvases) {
      const num = canvas.episodeNumber ?? episodeNumberOf(canvas.title);
      if (num !== null) byNumber.set(num, [...(byNumber.get(num) ?? []), canvas]);
    }
    let matchedCount = 0;
    let skippedManual = 0;
    let ambiguousCount = 0;
    const updated = projectUpdate(localProject.id, project => {
      project.canvasLinks ??= {};
      project.historyLinks ??= {};
      for (const ep of project.mapping.episodes) {
        const prev = project.canvasLinks[ep.id];
        if (prev && !overwriteExisting) { skippedManual++; continue; }
        const num = episodeNumberOf(ep.id);
        const candidates = num !== null ? (byNumber.get(num) ?? []) : [];
        if (candidates.length > 1) { ambiguousCount++; continue; }
        const match = candidates[0] ?? canvases.find(c => c.title.toLowerCase() === ep.id.toLowerCase());
        if (!match) continue;
        if (prev && prev.canvasId !== match.canvasId && project.bindings?.[server.id + ':' + ep.id]) {
          delete project.bindings[server.id + ':' + ep.id];
        }
        project.canvasLinks[ep.id] = {
          serverId: server.id,
          projectId: remoteProjectId,
          projectTitle: remoteProjectTitle,
          canvasId: match.canvasId,
          canvasTitle: match.title,
          category,
          ...(match.access && match.access !== 'unknown' ? { access: match.access, accessReason: match.accessReason, roleLabel: match.roleLabel, accessCheckedAt: Date.now() } : (prev?.canvasId === match.canvasId ? { access: prev.access, accessReason: prev.accessReason, roleLabel: prev.roleLabel, accessCheckedAt: prev.accessCheckedAt } : {})),
        };
        matchedCount++;
      }
      if (canvases[0] && !project.historyLinks[server.id]) {
        project.historyLinks[server.id] = { projectId: String(remoteProjectId), episodeId: String(canvases[0].canvasId) };
      }
    });
    return { project: updated, matched: matchedCount, skippedManual, ambiguousCount, totalRemote: canvases.length };
  },
  'dramatv:linkCanvas': (localProjectId, episodeId, rawLink) => {
    const link = objectPayload<CanvasLink>(rawLink);
    if (!link.serverId || !Number.isInteger(link.projectId) || !Number.isInteger(link.canvasId)) throw new Error('画布绑定参数无效');
    return projectUpdate(textPayload(localProjectId), project => {
      const ep = episodeOf(project, textPayload(episodeId)).id;
      project.canvasLinks ??= {};
      const prev = project.canvasLinks[ep];
      if (prev && prev.canvasId !== link.canvasId && project.bindings?.[link.serverId + ':' + ep]) {
        delete project.bindings[link.serverId + ':' + ep];
      }
      project.canvasLinks[ep] = {
        serverId: link.serverId,
        projectId: link.projectId,
        projectTitle: String(link.projectTitle ?? '').slice(0, 160),
        canvasId: link.canvasId,
        canvasTitle: String(link.canvasTitle ?? '').slice(0, 160),
        category: link.category === 'team' ? 'team' : 'personal',
        ...(link.access ? { access: link.access, accessReason: link.accessReason, roleLabel: link.roleLabel, accessCheckedAt: link.accessCheckedAt ?? Date.now() } : (prev?.canvasId === link.canvasId ? { access: prev.access, accessReason: prev.accessReason, roleLabel: prev.roleLabel, accessCheckedAt: prev.accessCheckedAt } : {})),
      };
      project.historyLinks ??= {};
      project.historyLinks[link.serverId] = { projectId: String(link.projectId), episodeId: String(link.canvasId) };
    });
  },
  'dramatv:checkPermission': async (serverId, localProjectIdOrPayload, episodeIdRaw, forceRecheckRaw) => {
    const server = getEnabledServer(textPayload(serverId));
    if (localProjectIdOrPayload && typeof localProjectIdOrPayload === 'object') {
      const target = objectPayload<{ projectId: number; canvasId: number; category?: 'personal' | 'team'; forceRecheck?: boolean }>(localProjectIdOrPayload);
      if (!Number.isInteger(target.projectId) || !Number.isInteger(target.canvasId)) throw new Error('画布参数无效');
      return checkDramaTvCanvasPermission(server, target);
    }
    const localProjectId = textPayload(localProjectIdOrPayload);
    const episodeId = textPayload(episodeIdRaw);
    const project = projectGet(localProjectId);
    const resolved = await resolveEpisodeCanvasLink(server, project, episodeId);
    if (!resolved.link) throw new Error(resolved.ambiguous ?? '当前集尚未关联远端画布');
    const link = resolved.link;
    const report = await checkDramaTvCanvasPermission(server, {
      projectId: link.projectId,
      canvasId: link.canvasId,
      category: link.category,
      priorAccess: link.access,
      priorReason: link.accessReason,
      priorRole: link.roleLabel,
      forceRecheck: forceRecheckRaw === true,
    });
    const updated = recordCanvasAccess(localProjectId, episodeId, report.access, report.reason, report.roleLabel, {
      serverId: link.serverId, projectId: link.projectId, canvasId: link.canvasId,
    });
    return { ...report, project: updated ?? resolved.project };
  },
  'dramatv:resolveEpisode': async (localProjectId, episodeId, serverId) => {
    const project = projectGet(textPayload(localProjectId));
    const server = getEnabledServer(textPayload(serverId));
    const resolved = await resolveEpisodeCanvasLink(server, project, textPayload(episodeId));
    return resolved;
  },
  'dramatv:canvasAssets': async (localProjectId, episodeId, serverId) => {
    const project = projectGet(textPayload(localProjectId));
    const server = getEnabledServer(textPayload(serverId));
    const resolved = await resolveEpisodeCanvasLink(server, project, textPayload(episodeId));
    if (!resolved.link) return { linked: false, link: null, assets: [] as DramaTvCanvasAsset[], project: resolved.project };
    const assets = await withMcp(server, async client => listDramaTvCanvasAssets(client, await listMcp(client), resolved.link!));
    return { linked: true, link: resolved.link, assets, project: resolved.project };
  },
  'dramatv:syncCanvasBindings': async (localProjectId, episodeId, serverId) => {
    const project = projectGet(textPayload(localProjectId));
    const ep = episodeOf(project, textPayload(episodeId)).id;
    const server = getEnabledServer(textPayload(serverId));
    const resolved = await resolveEpisodeCanvasLink(server, project, ep);
    if (!resolved.link) return { linked: false, synced: 0, totalMatched: 0, remoteCount: 0, project: resolved.project };
    const link = resolved.link;
    const [info, remoteAssets] = await Promise.all([
      episodeInfo(resolved.project, ep, true, false),
      withMcp(server, async client => listDramaTvCanvasAssets(client, await listMcp(client), link)),
    ]);
    const remoteById = new Map(remoteAssets.map(item => [item.id, item]));
    const byStrict = new Map<string, DramaTvCanvasAsset>();
    const byLoose = new Map<string, DramaTvCanvasAsset>();
    for (const item of remoteAssets) {
      if (item.mediaType==='video'&&!item.uploaded)continue;
      const sk = item.mediaType + ':' + normalizeAssetName(item.title);
      const lk = item.mediaType + ':' + looseAssetName(item.title);
      if (sk && !byStrict.has(sk)) byStrict.set(sk, item);
      if (lk && !byLoose.has(lk)) byLoose.set(lk, item);
    }
    const bindingKey = server.id + ':' + ep;
    const existing = (resolved.project.bindings?.[bindingKey] ?? []).filter(b => !b.canvasId || b.canvasId === link.canvasId);
    const existingByPath = new Map(existing.map(b => [b.assetPath, b]));
    const nextRefs: CanvasReference[] = [];
    let synced = 0;
    for (const local of info.assets) {
      if (local.kind === 'note') continue;
      const prev = existingByPath.get(local.path);
      if (prev && (!remoteAssets.length || remoteById.has(prev.id))) {
        nextRefs.push({ ...prev, canvasId: link.canvasId, name: cleanCanvasAssetTitle(prev.name || local.name), mediaType: prev.mediaType ?? local.kind });
        continue;
      }
      const sk = local.kind + ':' + normalizeAssetName(local.name);
      const lk = local.kind + ':' + looseAssetName(local.name);
      const hit = byStrict.get(sk) ?? (looseAssetName(local.name).length >= 2 ? byLoose.get(lk) : undefined);
      if (hit) {
        nextRefs.push({
          assetPath: local.path,
          id: hit.id,
          name: cleanCanvasAssetTitle(hit.title || local.name),
          link: hit.mediaUrl || hit.id,
          canvasId: link.canvasId,
          mediaType: hit.mediaType,
        });
        synced++;
      }
    }
    const changed = synced > 0 || nextRefs.length !== existing.length;
    const updated = changed
      ? projectUpdate(project.id, record => {
        record.bindings ??= {};
        const otherCanvas = (record.bindings[bindingKey] ?? []).filter(b => b.canvasId && b.canvasId !== link.canvasId);
        record.bindings[bindingKey] = [...otherCanvas, ...nextRefs].slice(-500);
      })
      : resolved.project;
    return {
      linked: true,
      synced,
      totalMatched: nextRefs.length,
      remoteCount: remoteAssets.length,
      project: updated,
    };
  },
  'dramatv:credits':async(local,episode,expectedServer,expectedProject)=>{
    const p=projectGet(textPayload(local)), ep=episodeOf(p,textPayload(episode)).id;
    const link=p.canvasLinks?.[ep];
    if(!link||link.serverId!==expectedServer||link.projectId!==expectedProject)throw Error('请重新关联本集画布');
    const server=getEnabledServer(link.serverId);
    const signal=AbortSignal.timeout(12000);
    return withMcp(server,async client=>{
      const tools=await listMcp(client,signal);
      if(!isDramaTvTools(tools)||!tools.some(t=>t.name==='inspect_canvas'))return null;
      const result=decodeToolResult(await callMcp(client,tools,'inspect_canvas',{projectId:link.projectId,canvasId:link.canvasId},signal));
      const project=result?.data?.project;
      if(String(project?.id??project?.projectId)!==String(link.projectId))return null;
      const balance=project.remainingCredits??project.creditBalance??project.remainingPoints??project.pointsBalance;
      return typeof balance==='number'&&Number.isFinite(balance)?balance:null;
    },{signal,bytes:1500000});
  },
  'dramatv:models': async (serverId, localProjectId, episodeId, modeRaw) => {
    const server = getEnabledServer(textPayload(serverId));
    const project = projectGet(textPayload(localProjectId));
    const ep = episodeOf(project, textPayload(episodeId)).id;
    const resolved = await resolveEpisodeCanvasLink(server, project, ep);
    const link = resolved.link;
    const mode = (['text', 'first_frame', 'first_last', 'reference', 'multimodal'].includes(String(modeRaw)) ? String(modeRaw) : 'multimodal') as VideoInputMode;
    if (!link || link.serverId !== server.id) return { linked: false, models: [] as McpVideoModel[] };
    const signal=AbortSignal.timeout(20000);
    return withMcp(server, async client => {
      const tools = await listMcp(client,signal);
      const summary=observeTools(server,tools);
      if(!summary.names.includes('list_models'))throw Error('该 MCP 未提供模型目录，请检查连接或前往网页');
      const raw=decodeToolResult(await callMcp(client, tools, 'list_models', {
        projectId: link.projectId, canvasId: link.canvasId, sceneCode: sceneCodeForMode[mode],
      },signal));
      const models=parseMcpModels(raw,tools);
      if(!models.length)throw Error('当前模式未返回可用视频模型，请切换模式或重新同步');
      return {linked:true,link,models,summary,webUrl:project.webUrls?.[ep]||server.webUrl||
        (server.transport!=='stdio'?new URL(server.url).origin:'')};
    },{signal,bytes:3000000});
  },
  'dramatv:uploadAsset': async (localProjectId, episodeId, serverId, assetRelPath, forceReupload) => {
    let project = projectGet(textPayload(localProjectId));
    const ep = episodeOf(project, textPayload(episodeId)).id;
    const server = getEnabledServer(textPayload(serverId));
    const resolved = await resolveEpisodeCanvasLink(server, project, ep);
    project = resolved.project;
    const link = resolved.link;
    if (!link || link.serverId !== server.id) throw new Error('尚未找到「' + ep + '」对应的画布，请先在「MCP 历史画布」或「视频输入框」关联该集画布');
    const rel = textPayload(assetRelPath);
    const info = await episodeInfo(project, ep, true, false);
    const asset = info.assets.find(item => item.path === rel);
    if (!asset) throw new Error('找不到该本地资产：' + rel);
    if (asset.kind === 'note') return { project, reference: null, cached: false, canvasTitle: link.canvasTitle, canvasId: link.canvasId };

    const fullPath = projectAssetPath(rootOf(project), rel);
    return ensureDramaTvAssetUploaded({
      server,
      projectId: project.id,
      episode: ep,
      link,
      filePath: fullPath,
      assetPath: rel,
      assetName: asset.name,
      kind: asset.kind,
      forceReupload: forceReupload === true,
    });
  },
  'dramatv:uploadAssetsBatch': async (localProjectId, episodeId, serverId, assetRelPathsRaw) => {
    let project = projectGet(textPayload(localProjectId));
    const ep = episodeOf(project, textPayload(episodeId)).id;
    const server = getEnabledServer(textPayload(serverId));
    const resolved = await resolveEpisodeCanvasLink(server, project, ep);
    project = resolved.project;
    const link = resolved.link;
    if (!link || link.serverId !== server.id) throw new Error('尚未找到「' + ep + '」对应的画布，请先关联该集画布');
    const relPaths = Array.isArray(assetRelPathsRaw) ? assetRelPathsRaw.map(v => textPayload(v)).slice(0, 60) : [];
    const info = await episodeInfo(project, ep, true, false);
    const items = relPaths.flatMap(rel => {
      const asset = info.assets.find(a => a.path === rel);
      if (!asset || asset.kind === 'note') return [];
      return [{ filePath: projectAssetPath(rootOf(project), rel), assetPath: rel, assetName: asset.name, kind: asset.kind as 'image' | 'audio' | 'video' }];
    });
    const res = await ensureDramaTvAssetsBatchUploaded({ server, projectId: project.id, episode: ep, link, assets: items });
    return {
      project: res.project,
      uploadedCount: res.uploadedCount,
      reusedCount: res.reusedCount,
      canvasTitle: link.canvasTitle,
      canvasId: link.canvasId,
    };
  },
  'dramatv:arrangeCanvas': async (localProjectId, episodeId, serverId, directionRaw) => {
    let project = projectGet(textPayload(localProjectId));
    const ep = episodeOf(project, textPayload(episodeId)).id;
    const server = getEnabledServer(textPayload(serverId));
    const resolved = await resolveEpisodeCanvasLink(server, project, ep);
    project = resolved.project;
    const link = resolved.link;
    if (!link || link.serverId !== server.id) throw new Error('尚未找到「' + ep + '」对应的画布，请先关联该集画布');
    if (link.access === 'readonly') throw new Error('「' + link.canvasTitle + '」仅有观察权限，无法整理画布排版');
    const direction = directionRaw === 'left_to_right' || directionRaw === 'top_to_bottom' ? directionRaw : 'topological';
    return withMcp(server, async client => {
      const tools = await listMcp(client);
      if (!tools.some(t => t.name === 'arrange_canvas')) throw new Error('当前 MCP 未提供 arrange_canvas 自动整理接口');
      try {
        const res = decodeToolResult(await callMcp(client, tools, 'arrange_canvas', {
          projectId: link.projectId,
          canvasId: link.canvasId,
          direction,
          idempotencyKey: 'wb-arr-' + randomUUID(),
        }));
        if (res && typeof res === 'object' && res.ok === false) {
          throw new Error(String(res.error?.message ?? res.message ?? '整理画布失败'));
        }
        const updated = recordCanvasAccess(project.id, ep, 'write', '已通过整理画布核验（可操控）', undefined, { serverId: link.serverId, projectId: link.projectId, canvasId: link.canvasId });
        return { ok: true, canvasTitle: link.canvasTitle, direction, project: updated ?? project };
      } catch (err) {
        if (isPermissionDeniedError(err)) {
          const msg = err instanceof Error ? err.message : String(err);
          recordCanvasAccess(project.id, ep, 'readonly', msg, '仅观察', { serverId: link.serverId, projectId: link.projectId, canvasId: link.canvasId });
          throw new Error('「' + link.canvasTitle + '」仅有观察权限，无法整理画布：' + msg);
        }
        throw err;
      }
    });
  },
  'dramatv:groupByShot': async (localProjectId, episodeId, serverId) => {
    let project = projectGet(textPayload(localProjectId));
    const ep = episodeOf(project, textPayload(episodeId)).id;
    const server = getEnabledServer(textPayload(serverId));
    const resolved = await resolveEpisodeCanvasLink(server, project, ep);
    project = resolved.project;
    const link = resolved.link;
    if (!link || link.serverId !== server.id) throw new Error('尚未找到「' + ep + '」对应的画布，请先关联该集画布');
    if (link.access === 'readonly') throw new Error('「' + link.canvasTitle + '」仅有观察权限，无法创建分组');
    return withMcp(server, async client => {
      const tools = await listMcp(client);
      if (!tools.some(t => t.name === 'create_group') || !tools.some(t => t.name === 'search_nodes')) {
        throw new Error('当前 MCP 未提供 create_group / search_nodes 分组接口');
      }
      // Read existing groups via inspect_canvas so we can append to existing shot groups instead of duplicating groups
      const existingGroups = new Map<string, string>();
      if (tools.some(t => t.name === 'inspect_canvas')) {
        const meta = decodeToolResult(await callMcp(client, tools, 'inspect_canvas', { projectId: link.projectId, canvasId: link.canvasId }).catch(() => null));
        for (const g of arrayFrom(meta, ['groups'])) {
          const gid = String(g.id ?? g.groupId ?? '').trim();
          const gTitle = String(g.title ?? g.name ?? '').trim();
          if (gid && gTitle) existingGroups.set(gTitle.toLowerCase(), gid);
        }
      }
      // Fetch all videoGenerator nodes across pages
      const byShot = new Map<string, string[]>();
      let alreadyGrouped = 0;
      for (let page = 1; page <= 4; page++) {
        const raw = decodeToolResult(await callMcp(client, tools, 'search_nodes', {
          projectId: link.projectId, canvasId: link.canvasId, types: ['videoGenerator'], page, size: 50,
        }));
        const rows = arrayFrom(raw, ['nodes']);
        for (const row of rows) {
          const nid = String(row.id ?? row.canvasNodeId ?? row.nodeId ?? '').trim();
          if (!nid) continue;
          if (row.groupId) { alreadyGrouped++; continue; }
          const title = String(row.title ?? row.name ?? '').trim();
          const m = title.match(/^(?:镜\s*0*(\d+)|S0*(\d+)|Shot\s*0*(\d+))/i);
          if (!m) continue;
          const shotNum = String(Number(m[1] ?? m[2] ?? m[3])).padStart(2, '0');
          const groupTitle = '镜' + shotNum;
          const list = byShot.get(groupTitle) ?? [];
          if (!list.includes(nid)) list.push(nid);
          byShot.set(groupTitle, list);
        }
        const hasMore = Boolean(raw?.data?.hasMore ?? raw?.hasMore);
        if (!hasMore || rows.length < 50) break;
      }
      if (!byShot.size) {
        return { createdGroups: 0, updatedGroups: 0, groupedNodes: 0, alreadyGrouped, canvasTitle: link.canvasTitle, project };
      }
      let createdGroups = 0;
      let updatedGroups = 0;
      let groupedNodes = 0;
      const canUpdateGroup = tools.some(t => t.name === 'update_group');
      for (const [groupTitle, nodeIds] of [...byShot.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        try {
          const existingId = existingGroups.get(groupTitle.toLowerCase());
          if (existingId && canUpdateGroup) {
            const res = decodeToolResult(await callMcp(client, tools, 'update_group', {
              projectId: link.projectId, canvasId: link.canvasId, groupId: existingId, addNodeIds: nodeIds.slice(0, 200),
              idempotencyKey: 'wb-ugrp-' + createHash('sha256').update(existingId + ':' + nodeIds.join(',')).digest('hex').slice(0, 24),
            }));
            if (res && typeof res === 'object' && res.ok === false) throw new Error(String(res.error?.message ?? res.message ?? '更新分组失败'));
            updatedGroups++;
            groupedNodes += nodeIds.length;
          } else {
            const res = decodeToolResult(await callMcp(client, tools, 'create_group', {
              projectId: link.projectId, canvasId: link.canvasId, title: groupTitle, nodeIds: nodeIds.slice(0, 200),
              idempotencyKey: 'wb-grp-' + createHash('sha256').update(link.canvasId + ':' + groupTitle + ':' + nodeIds.join(',')).digest('hex').slice(0, 24),
            }));
            if (res && typeof res === 'object' && res.ok === false) throw new Error(String(res.error?.message ?? res.message ?? '创建分组失败'));
            createdGroups++;
            groupedNodes += nodeIds.length;
          }
        } catch (err) {
          if (isPermissionDeniedError(err)) {
            const msg = err instanceof Error ? err.message : String(err);
            recordCanvasAccess(project.id, ep, 'readonly', msg, '仅观察', { serverId: link.serverId, projectId: link.projectId, canvasId: link.canvasId });
            throw new Error('「' + link.canvasTitle + '」仅有观察权限，无法创建分组：' + msg);
          }
          throw err;
        }
      }
      const updated = recordCanvasAccess(project.id, ep, 'write', '已通过按镜分组核验（可操控）', undefined, { serverId: link.serverId, projectId: link.projectId, canvasId: link.canvasId });
      return { createdGroups, updatedGroups, groupedNodes, alreadyGrouped, canvasTitle: link.canvasTitle, project: updated ?? project };
    });
  },
  'dramatv:deleteNode': async (serverId, remoteProjectIdRaw, remoteCanvasIdRaw, nodeIdRaw, verifyLocalRaw) => {
    const sid = textPayload(serverId);
    const server = getEnabledServer(sid);
    const projectId = Number(remoteProjectIdRaw);
    const canvasId = Number(remoteCanvasIdRaw);
    const nodeId = textPayload(nodeIdRaw);
    if (!Number.isInteger(projectId) || !Number.isInteger(canvasId) || !nodeId) {
      throw new Error('删除画布节点参数无效');
    }
    if (verifyLocalRaw && typeof verifyLocalRaw === 'object') {
      const check = objectPayload<{ localProjectId?: string; resultId?: string }>(verifyLocalRaw);
      if (check.localProjectId && check.resultId) {
        const localProj = projectGet(check.localProjectId);
        const res = localProj.results.find(item => item.id === check.resultId);
        if (!res) throw new Error('找不到对应的本地结果记录，已中止远端删除');
        if (!res.remoteServerId) throw new Error('该旧记录缺少来源服务器标识，为防止误删已禁用远端删除');
        if (res.remoteServerId !== sid || res.remoteProjectId !== projectId || res.remoteCanvasId !== canvasId || res.remoteNodeId !== nodeId) {
          throw new Error('目标画布/节点与该结果原始来源不一致，已拒绝远端删除');
        }
      }
    }
    return withMcp(server, async client => {
      const tools = await listMcp(client);
      const deleteTool = tools.find(t => /^(?:delete_node|delete_nodes|remove_node|remove_nodes)$/i.test(t.name));
      if (!deleteTool) {
        return {
          deletedRemote: false,
          supported: false,
          reason: '当前 DramaTV MCP 服务端未开放删除画布节点接口（31 个官方工具均无 delete_node），已从工作台移除/隐藏；如需从网页画布彻底删除请点「去网页端删除」。',
        };
      }
      const props = (deleteTool.inputSchema?.properties ?? {}) as Record<string, unknown>;
      const args: Record<string, unknown> = { projectId, canvasId };
      if ('canvasNodeIds' in props) args.canvasNodeIds = [nodeId];
      else if ('nodeIds' in props) args.nodeIds = [nodeId];
      else if ('canvasNodeId' in props) args.canvasNodeId = nodeId;
      else args.nodeId = nodeId;
      const res = decodeToolResult(await callMcp(client, tools, deleteTool.name, args));
      if (res && typeof res === 'object' && res.ok === false) {
        throw new Error(String(res.error?.message ?? res.message ?? '画布拒绝删除该节点'));
      }
      return { deletedRemote: true, supported: true, reason: '已同步删除画布中的视频节点' };
    });
  },
  'dramatv:nodes': async (localProjectId, episodeId, serverId) => {
    const project = projectGet(textPayload(localProjectId));
    const ep = episodeOf(project, textPayload(episodeId)).id;
    const server = getEnabledServer(textPayload(serverId));
    const resolved = await resolveEpisodeCanvasLink(server, project, ep);
    const link = resolved.link;
    if (!link || link.serverId !== server.id) return [];
    const raw = await withMcp(server, async client => {
      const tools = await listMcp(client);
      if (!tools.some(t => t.name === 'search_nodes')) return [];
      return decodeToolResult(await callMcp(client, tools, 'search_nodes', {
        projectId: link.projectId,
        canvasId: link.canvasId,
        types: ['videoGenerator'],
        size: 50,
        page: 1,
      }));
    });
    return arrayFrom(raw, ['nodes']).map(row => ({
      id: String(row.id ?? row.nodeId ?? randomUUID()),
      title: String(row.title ?? row.name ?? '视频片段'),
      status: String(row.status ?? ''),
      mediaUrl: String(row.mediaUrl ?? row.videoUrl ?? row.url ?? ''),
      thumbnailUrl: String(row.thumbnailUrl ?? row.poster ?? ''),
    }));
  },
  'dramatv:videoDetail': async (localProjectId, episodeId, serverId, nodeIdRaw) => {
    const project = projectGet(textPayload(localProjectId));
    const ep = episodeOf(project, textPayload(episodeId)).id;
    const server = getEnabledServer(textPayload(serverId));
    const nodeId = textPayload(nodeIdRaw);
    const resolved = await resolveEpisodeCanvasLink(server, project, ep);
    const link = resolved.link;
    if (!link || link.serverId !== server.id) throw new Error('尚未关联本集远端画布');
    const [info, detail] = await Promise.all([
      episodeInfo(project, ep, true, false),
      withMcp(server, async client => {
        const tools = await listMcp(client);
        let rawDetail: unknown = null;
        if (tools.some(t => t.name === 'get_node_detail')) {
          rawDetail = decodeToolResult(await callMcp(client, tools, 'get_node_detail', {
            projectId: link.projectId,
            canvasId: link.canvasId,
            nodeIds: [nodeId],
          }));
        } else if (tools.some(t => t.name === 'search_nodes')) {
          rawDetail = decodeToolResult(await callMcp(client, tools, 'search_nodes', {
            projectId: link.projectId,
            canvasId: link.canvasId,
            nodeIds: [nodeId],
            page: 1,
            size: 5,
          }));
        }
        let title = '';
        let prompt = '';
        const upstreamIds = new Set<string>();
        const upstreamTitles = new Map<string, string>();
        const scan = (val: unknown, depth = 0) => {
          if (!val || typeof val !== 'object' || depth > 6) return;
          if (Array.isArray(val)) { for (const x of val) scan(x, depth + 1); return; }
          const obj = val as Record<string, unknown>;
          const idHere = String(obj.canvasNodeId ?? obj.nodeId ?? obj.id ?? '');
          const isTarget = !idHere || idHere === nodeId;
          if (isTarget) {
            if (!title && typeof (obj.title ?? obj.name) === 'string' && String(obj.title ?? obj.name).trim()) {
              title = String(obj.title ?? obj.name).trim();
            }
            for (const pk of ['prompt', 'videoPrompt', 'video_prompt', 'promptText', 'textPrompt', 'instructions']) {
              if (!prompt && typeof obj[pk] === 'string' && String(obj[pk]).trim()) {
                prompt = String(obj[pk]).trim();
              }
            }
          }
          for (const uk of ['upstreamNodeIds', 'inputNodeIds', 'upstreamIds', 'sourceNodeIds', 'inputs', 'upstream', 'upstreamNodes', 'sourceNodes', 'connectedNodes']) {
            const arr = obj[uk];
            if (Array.isArray(arr)) {
              for (const item of arr) {
                if (typeof item === 'string' && item.trim() && item !== nodeId) {
                  upstreamIds.add(item.trim());
                } else if (item && typeof item === 'object') {
                  const u = item as Record<string, unknown>;
                  const uid = String(u.canvasNodeId ?? u.nodeId ?? u.sourceNodeId ?? u.id ?? '').trim();
                  const utitle = String(u.title ?? u.name ?? u.label ?? '').trim();
                  if (uid && uid !== nodeId) {
                    upstreamIds.add(uid);
                    if (utitle) upstreamTitles.set(uid, utitle);
                  }
                }
              }
            }
          }
          if (Array.isArray(obj.edges)) {
            for (const edge of obj.edges) {
              if (!edge || typeof edge !== 'object') continue;
              const e = edge as Record<string, unknown>;
              const src = String(e.source ?? e.sourceNodeId ?? e.from ?? '').trim();
              const dst = String(e.target ?? e.targetNodeId ?? e.to ?? '').trim();
              if (src && src !== nodeId && (!dst || dst === nodeId)) upstreamIds.add(src);
            }
          }
          for (const nk of ['data', 'result', 'node', 'items', 'nodes', 'config', 'params', 'parameters', 'payload', 'input']) {
            if (obj[nk] && typeof obj[nk] === 'object') scan(obj[nk], depth + 1);
          }
        };
        scan(rawDetail);

        // If some upstream node IDs lack titles, resolve them in one batch search_nodes call
        const missingTitleIds = [...upstreamIds].filter(id => !upstreamTitles.has(id)).slice(0, 50);
        if (missingTitleIds.length && tools.some(t => t.name === 'search_nodes')) {
          try {
            const uRaw = decodeToolResult(await callMcp(client, tools, 'search_nodes', {
              projectId: link.projectId,
              canvasId: link.canvasId,
              nodeIds: missingTitleIds,
              page: 1,
              size: 50,
            }));
            for (const row of arrayFrom(uRaw, ['nodes'])) {
              const uid = String(row.id ?? row.canvasNodeId ?? row.nodeId ?? '').trim();
              const utitle = String(row.title ?? row.name ?? '').trim();
              if (uid && utitle) upstreamTitles.set(uid, utitle);
            }
          } catch { /* ignore upstream title lookup failure */ }
        }
        return {
          title,
          prompt,
          upstream: [...upstreamIds].map(id => ({ id, title: cleanCanvasAssetTitle(upstreamTitles.get(id) ?? '') })),
        };
      }),
    ]);

    const bindingKey = server.id + ':' + ep;
    const sameCanvasBindings = (project.bindings?.[bindingKey] ?? []).filter(b => !b.canvasId || b.canvasId === link.canvasId);
    const localByNorm = new Map<string, string>();
    for (const a of info.assets) {
      const norm = normalizeAssetName(a.name);
      if (norm && !localByNorm.has(norm)) localByNorm.set(norm, a.path);
    }
    const matchedAssetPaths: string[] = [];
    const unmatchedAssets: string[] = [];
    for (const up of detail.upstream) {
      const byBinding = sameCanvasBindings.find(b => b.id === up.id && info.assets.some(a => a.path === b.assetPath));
      if (byBinding) {
        if (!matchedAssetPaths.includes(byBinding.assetPath)) matchedAssetPaths.push(byBinding.assetPath);
        continue;
      }
      const norm = up.title ? normalizeAssetName(up.title) : '';
      const byName = norm ? localByNorm.get(norm) : undefined;
      if (byName) {
        if (!matchedAssetPaths.includes(byName)) matchedAssetPaths.push(byName);
      } else if (up.title) {
        unmatchedAssets.push(up.title);
      }
    }
    return {
      nodeId,
      title: detail.title || nodeId,
      prompt: detail.prompt,
      matchedAssetPaths,
      unmatchedAssets,
      totalUpstream: detail.upstream.length,
    };
  },
};
