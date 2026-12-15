import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { safeStorage } from 'electron';
import { engineModes, validateApiBaseUrl } from '../api-presets';
import { skinNames } from '../theme';
import { defaultConfig, efforts, hydrogenHigh, type CliControl, type Config, type Engine, type McpServer, type ModelEffort } from '../shared';
import { data, managed, readJson, writeJson } from './portable';

const ENC_PREFIX = 'enc:v1:';
function sealSecret(value: string): string {
  const plain = typeof value === 'string' ? value : '';
  if (!plain || plain.startsWith(ENC_PREFIX)) return plain;
  try {
    if (safeStorage?.isEncryptionAvailable?.()) {
      return ENC_PREFIX + safeStorage.encryptString(plain).toString('base64');
    }
  } catch { /* fallback in headless test environments */ }
  return plain;
}
function unsealSecret(value: unknown): string {
  if (typeof value !== 'string' || !value) return '';
  if (!value.startsWith(ENC_PREFIX)) return value;
  try {
    if (safeStorage?.isEncryptionAvailable?.()) {
      return safeStorage.decryptString(Buffer.from(value.slice(ENC_PREFIX.length), 'base64'));
    }
  } catch { /* encrypted under another Windows user profile */ }
  return '';
}
function cleanEngine(entry: Partial<Engine>): Engine {
  const protocol = engineModes.includes(entry.protocol as Engine['protocol']) ? entry.protocol! : 'openai';
  const network = entry.network === 'direct' ? 'direct' : entry.network === 'proxy' ? 'proxy' : undefined;
  const presetModels = Array.isArray(entry.presetModels)
    ? [...new Set(entry.presetModels.filter((m): m is string => typeof m === 'string' && !!m.trim()).map(m => m.trim().slice(0, 160)))].slice(0, 80)
    : undefined;
  const customHeaders = strings(entry.customHeaders);
  return {
    id: typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : randomUUID(),
    name: typeof entry.name === 'string' ? entry.name.trim().slice(0, 120) : '',
    enabled: entry.enabled !== false,
    protocol,
    baseUrl: typeof entry.baseUrl === 'string' ? entry.baseUrl.trim() : '',
    key: unsealSecret(entry.key),
    textModel: modelName(entry.textModel),
    agentTools: Array.isArray(entry.agentTools) ? entry.agentTools.filter((item): item is string => typeof item === 'string') : [],
    ...(typeof entry.providerId === 'string' && entry.providerId.trim() ? { providerId: entry.providerId.trim().slice(0, 64) } : {}),
    ...(network ? { network } : {}),
    ...(presetModels?.length ? { presetModels } : {}),
    ...(Object.keys(customHeaders).length ? { customHeaders } : {}),
  };
}

const configFile = managed(data, 'config.json');
function agyExists(linked:string) {
  const systemLocal=process.env.LOCALAPPDATA;
  const candidates=[linked,managed(data,'tools','cli','agy','agy.exe'),
    systemLocal?path.join(systemLocal,'agy','bin','agy.exe'):'',
    ...(process.env.PATH??'').split(path.delimiter).map(dir=>dir.trim().replace(/^"|"$/g,'')).filter(path.isAbsolute).map(dir=>path.join(dir,'agy.exe'))];
  return candidates.some(file=>file&&fs.statSync(file,{throwIfNoEntry:false})?.isFile());
}
export function normalizeRoute(value:string,linked?:string) {
  if(value==='codex-cli')return 'codex';
  if(value==='antigravity-cli'||value==='agy')return 'antigravity';
  if(value==='gemini-cli'||value==='gemini'){
    const recorded=linked??readJson(configFile,defaultConfig).tools?.antigravity??'';
    return agyExists(recorded)?'antigravity':'codex';
  }
  return value;
}
function cleanBank<T extends object>(defaults:T,value:Partial<T>|undefined):T {
  return Object.fromEntries(Object.entries(defaults).map(([key,initial])=>[key,value?.[key as keyof T]??initial])) as T;
}
const modelName = (value: unknown) => typeof value === 'string' ? value.trim().replace(/[\r\n\0]/g,'').slice(0,160) : '';
const modelEffort = (value: unknown): ModelEffort => efforts.includes(value as typeof efforts[number]) ? value as ModelEffort : '';
const closeBehavior = (value: unknown): Config['closeBehavior'] => value==='tray'||value==='exit'?value:'ask';
const quotaRefreshMinutes = (value: unknown) => typeof value==='number'&&Number.isInteger(value)&&value>=5&&value<=60&&value!==7?value:0;
function cleanControl(value: Config['cliControl'] | undefined): Config['cliControl'] {
  const normalize = (entry: Partial<CliControl> | undefined, fallback: string): CliControl => ({
    linked: entry?.linked !== false, model: modelName(entry?.model) || fallback, effort: modelEffort(entry?.effort),
  });
  return { antigravity: normalize(value?.antigravity,hydrogenHigh), codex: normalize(value?.codex,'') };
}
function cleanCliModels(value: Config['cliModels'] | undefined): Config['cliModels'] {
  return { antigravity: modelName(value?.antigravity) || hydrogenHigh, codex: modelName(value?.codex) };
}
export function getConfig(): Config {
  const saved = readJson(configFile, defaultConfig);
  const { codexFallback: _fallback, guideDismissed, ...current } = saved as Config & { codexFallback?: unknown; guideDismissed?: boolean };
  const { image: _image, ...rawRoutes } = (saved.routes ?? {}) as Config['routes'] & { image?: unknown };
  const tools=cleanBank(defaultConfig.tools,saved.tools);
  const routes=Object.fromEntries(Object.entries(rawRoutes).map(([key,value])=>[key,key==='canvas'?value:normalizeRoute(value,tools.antigravity)]));
  const context=cleanContext(saved.context);
  for(const key of Object.keys(context.limits)) {
    const pivot=key.indexOf(':');
    const route=pivot===-1?key:key.slice(0,pivot);
    const id=normalizeRoute(route,tools.antigravity)+(pivot===-1?'':key.slice(pivot));
    if(id!==key){context.limits[id]??=context.limits[key];delete context.limits[key];}
  }
  return {
    ...structuredClone(defaultConfig), ...current,
    hasCompletedOnboarding: saved.hasCompletedOnboarding ?? (guideDismissed === true || saved !== defaultConfig),
    appearance: cleanAppearance(saved.appearance),
    context,
    confirmVideo:saved.confirmVideo!==false,
    closeBehavior:closeBehavior(saved.closeBehavior),
    quotaRefreshMinutes:quotaRefreshMinutes(saved.quotaRefreshMinutes),
    usageLimits: cleanBank(defaultConfig.usageLimits,saved.usageLimits),
    engines: (saved.engines ?? []).map(cleanEngine),
    tools,
    cliKeys: {
      antigravity: unsealSecret(saved.cliKeys?.antigravity),
      codex: unsealSecret(saved.cliKeys?.codex),
    },
    cliModels: cleanCliModels(saved.cliModels),
    cliEfforts: {antigravity:modelEffort(saved.cliEfforts?.antigravity),codex:modelEffort(saved.cliEfforts?.codex)},
    cliControl: cleanControl(saved.cliControl),
    cliMcp: cleanBank(defaultConfig.cliMcp,saved.cliMcp),
    routes: { ...defaultConfig.routes, ...routes },
  };
}
function cleanAppearance(value: Config['appearance'] | undefined): Config['appearance'] {
  const appearance = { ...defaultConfig.appearance, ...value };
  const bounded = (number: number, minimum: number, maximum: number, fallback: number) =>
    Number.isFinite(number) ? Math.min(maximum, Math.max(minimum, number)) : fallback;
  const oldSkin = String(appearance.skin);
  if (!Object.hasOwn(skinNames,oldSkin) && !['base','custom'].includes(oldSkin)) {
    appearance.skin = oldSkin==='paper'?'sand':oldSkin==='matcha'?'forest':'dawn';
    appearance.theme = ['obsidian','mocha','tokyo','rose'].includes(oldSkin)?'dark':'light';
  }
  appearance.fps=appearance.fps===120?120:60;
  if (!['arcs','spark','bars','badge','dial'].includes(appearance.quotaIcon)) appearance.quotaIcon = 'spark';
  appearance.wallpaperOpacity = bounded(appearance.wallpaperOpacity,0,60,24);
  appearance.wallpaperBlur = bounded(appearance.wallpaperBlur,0,30,6);
  appearance.panelsOpacity = bounded(appearance.panelsOpacity,88,100,92);
  if (!/^[a-f0-9-]{36}\.(?:png|jpg|webp|gif)$/.test(appearance.wallpaper)) appearance.wallpaper = '';
  if (!/^[a-f0-9-]{36}$/.test(appearance.customSkin)) appearance.customSkin = '';
  return appearance;
}
function cleanContext(value: Config['context'] | undefined): Config['context'] {
  const compression = Number(value?.compression);
  const limits = Object.fromEntries(Object.entries(value?.limits ?? {}).slice(0, 250).filter(([key, tokens]) =>
    key.length < 260 && !Object.hasOwn(Object.prototype, key) && Number.isInteger(tokens) && tokens >= 16000 && tokens <= 2000000));
  return { compression: Number.isFinite(compression) ? Math.max(40, Math.min(95, Math.round(compression))) : 70, limits };
}
export function updateConfig(patch: Partial<Config>) {
  const before=getConfig();
  const next = { ...before, ...patch, routes:{...before.routes,...patch.routes}, tools:{...before.tools,...patch.tools},
    cliKeys:{...before.cliKeys,...patch.cliKeys}, cliModels:cleanCliModels({...before.cliModels,...patch.cliModels}),
    cliEfforts:{...before.cliEfforts,...patch.cliEfforts}, cliControl:cleanControl({...before.cliControl,...patch.cliControl}),cliMcp:{...before.cliMcp,...patch.cliMcp} };
  next.cliEfforts = {antigravity:modelEffort(next.cliEfforts.antigravity),codex:modelEffort(next.cliEfforts.codex)};
  for(const key of ['identify','split','prompt'] as const)next.routes[key]=normalizeRoute(next.routes[key],next.tools.antigravity);
  next.context = cleanContext(next.context);
  next.appearance = cleanAppearance(next.appearance);
  next.confirmVideo=next.confirmVideo!==false;
  next.closeBehavior=closeBehavior(next.closeBehavior);
  next.quotaRefreshMinutes=quotaRefreshMinutes(next.quotaRefreshMinutes);
  next.engines = next.engines.map(cleanEngine);
  for (const server of next.servers) validateServer(server);
  for (const engine of next.engines) {
    validateApiBaseUrl(engine.baseUrl);
    if (!engineModes.includes(engine.protocol) || !engine.name.trim()) throw new Error('API 配置无效：请填写配置名称并选择有效协议');
  }
  if (next.source === 'custom') {
    httpUrl(next.nodeUrl);
    httpUrl(next.npmUrl);
  }
  if (next.updateRepo && !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(next.updateRepo)) throw new Error('更新源格式应为 GitHub owner/repository');
  if (next.proxy) httpUrl(next.proxy, true);
  if(next.cliPorts)for(const port of Object.values(next.cliPorts)){
    if(port&&(!/^\d{1,5}$/.test(port)||Number(port)<1||Number(port)>65535))throw Error('本机端口应为 1 到 65535 的整数');
  }
  const persisted: Config = {
    ...next,
    cliKeys: {
      antigravity: sealSecret(next.cliKeys.antigravity),
      codex: sealSecret(next.cliKeys.codex),
    },
    engines: next.engines.map(engine => ({ ...engine, key: sealSecret(engine.key) })),
  };
  writeJson(configFile, persisted);
  return next;
}
export function httpUrl(value: string, allowCredentials = false) {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('请输入有效的 HTTP / HTTPS 地址'); }
  if (!['http:', 'https:'].includes(url.protocol) ||
      (!allowCredentials && (url.username || url.password))) throw new Error('HTTP / HTTPS 地址不符合要求');
  return url;
}
export function errorText(error: unknown) {
  return (error instanceof Error ? error.message : String(error || '未知错误'))
    .replace(/https?:\/\/[^\s"'<>]+/g, match => {
      try { const u = new URL(match); return u.origin + u.pathname; } catch { return '[URL]'; }
    }).slice(0, 900);
}
function strings(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((pair): pair is [string, string] => typeof pair[1] === 'string'));
}
function validateServer(server: McpServer) {
  if (!server.name.trim()) throw new Error('请填写 MCP 名称');
  if (server.transport === 'stdio') {
    if (!server.command.trim()) throw new Error('请填写 Stdio 启动命令');
  } else if (server.transport === 'sse' || server.transport === 'streamable') {
    httpUrl(server.url);
    if (server.webUrl && server.webUrl.trim()) httpUrl(server.webUrl.trim());
    if(server.network&&!['proxy','direct'].includes(server.network))throw new Error('MCP 网络选项无效');
    if(server.oauth?.clientId&&(!/^[\x21-\x7e]{1,300}$/.test(server.oauth.clientId)))throw new Error('OAuth Client ID 无效');
  }
  else throw new Error('MCP 传输类型无效');
}
export function importServers(json: unknown) {
  const incoming: McpServer[] = [];
  if (!json || typeof json !== 'object') throw new Error('MCP 配置格式无效');
  const doc = json as { servers?: unknown[]; mcpServers?: Record<string, unknown> };
  const entries = doc.servers ?? Object.entries(doc.mcpServers ?? {}).map(([name, value]) => ({ ...value as object, name }));
  if (!Array.isArray(entries) || !entries.length || entries.length > 100) throw new Error('没有可导入的 MCP 服务器');
  for (const item of entries) {
    const input = item as Partial<McpServer> & { type?: string };
    const transport = input.transport ?? (input.command ? 'stdio' : input.type === 'sse' ? 'sse' : 'streamable');
    const mappings: McpServer['mappings'] = {};
    for (const key of ['asset', 'generate', 'result', 'list', 'history', 'episodes', 'takes', 'status'] as const) {
      const mapping = input.mappings?.[key];
      if (typeof mapping?.tool === 'string' && mapping.template && typeof mapping.template === 'object') mappings[key] = mapping;
    }
    const server: McpServer = {
      id: randomUUID(), name: String(input.name || 'MCP').slice(0, 100), enabled: false, transport,
      url: String(input.url ?? ''), headers: strings(input.headers), network:input.network==='direct'?'direct':'proxy',
      oauth:input.oauth?.enabled?{enabled:true,clientId:typeof input.oauth.clientId==='string'?input.oauth.clientId.trim():undefined}:undefined, command: String(input.command ?? ''),
      args: Array.isArray(input.args) && input.args.every(a => typeof a === 'string') ? input.args : [],
      env: strings(input.env), mappings, pollInterval: Math.max(2, Number(input.pollInterval) || 5),
      pollAttempts: Math.min(120, Math.max(1, Number(input.pollAttempts) || 1)),
    };
    validateServer(server);
    incoming.push(server);
  }
  return updateConfig({ servers: [...getConfig().servers, ...incoming] });
}
export function exportServers(config: Config) {
  const sensitive = /token|key|pass|secret|auth|cookie|cred|sig/i;
  const cleanUrl = (value: string) => {
    try {
      const url = new URL(value);
      if (!['https:', 'http:'].includes(url.protocol)) return value;
      url.username = url.password = url.search = url.hash = '';
      url.pathname = url.pathname.split('/').map(part =>
        /(?:[A-Za-z0-9_-]{24,}|%[0-9a-f]{2})/i.test(part) ? 'REDACTED' : part).join('/');
      return url.toString();
    } catch { return value; }
  };
  const clean = (value: unknown): unknown => {
    if (typeof value === 'string') return cleanUrl(value);
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sensitive.test(key) ? '' : clean(item)]));
    }
    return value;
  };
  return {
    servers: config.servers.map(server => ({
      ...server, enabled: false, url: cleanUrl(server.url), headers: {}, env: {},
      args: server.args.map((arg, i, all) => {
        if (i > 0 && /^--?/u.test(all[i - 1]) && sensitive.test(all[i - 1])) return 'REDACTED';
        if (arg.startsWith('-') && arg.includes('=') && sensitive.test(arg.split('=')[0])) return arg.split('=')[0] + '=REDACTED';
        if (/^(?:bearer\s|sk-|eyJ)/i.test(arg) || /^[A-Za-z0-9_+/=.-]{32,}$/.test(arg)) return 'REDACTED';
        return cleanUrl(arg);
      }),
      mappings: clean(server.mappings),
    })),
  };
}
