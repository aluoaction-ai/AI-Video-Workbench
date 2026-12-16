export const mirrorSources = {
  mirror: { nodeUrl: 'https://npmmirror.com/mirrors/node/', npmUrl: 'https://registry.npmmirror.com' },
  official: { nodeUrl: 'https://nodejs.org/dist/', npmUrl: 'https://registry.npmjs.org' },
};
export type Cli = 'antigravity' | 'codex';
export interface CliAccount {
  id:string; cli:Cli; name:string; label:string; kind:'shared'|'file'; ready:boolean; hasKey?:boolean; needsLogin?:boolean;
}
export interface AccountList { accounts:CliAccount[]; active:Partial<Record<Cli,string|null>> }
export const hydrogenHigh = 'gemini-4-hydrogen-high';
export const efforts = ['fast','low','medium','high','xhigh'] as const;
export type Effort = typeof efforts[number];
export type ModelEffort = Effort | '';
export interface CliControl { linked: boolean; model: string; effort: ModelEffort }
export type Component = 'node' | 'chrome' | Cli;
export type Route = 'identify' | 'split' | 'prompt' | 'canvas';
export type EngineMode = 'openai' | 'openai-responses' | 'anthropic' | 'gemini';
export type HistoryAction = 'history' | 'episodes' | 'takes' | 'status';
export type CanvasAction = 'asset' | 'generate' | 'result' | 'list' | HistoryAction;
export interface Engine {
  id: string;
  name: string;
  enabled: boolean;
  protocol: EngineMode;
  baseUrl: string;
  key: string;
  textModel: string;
  agentTools: string[];
  providerId?: string;
  network?: 'proxy' | 'direct';
  presetModels?: string[];
  customHeaders?: Record<string, string>;
}
export interface ToolBinding {
  tool: string;
  template: Record<string, unknown>;
}
export interface McpServer {
  id: string;
  name: string;
  enabled: boolean;
  transport: 'streamable' | 'sse' | 'stdio';
  network?: 'proxy' | 'direct';
  oauth?: { enabled: boolean; clientId?: string };
  url: string;
  webUrl?: string;
  headers: Record<string, string>;
  command: string;
  args: string[];
  env: Record<string, string>;
  mappings: Partial<Record<CanvasAction, ToolBinding>>;
  pollInterval: number;
  pollAttempts: number;
}
import type { SkinId } from './theme';
export type QuotaIconId = 'arcs' | 'spark' | 'bars' | 'badge' | 'dial';
export type Appearance = { fps?:60|120; skin: SkinId | 'base' | 'custom'; customSkin: string; wallpaper: string; wallpaperBlur: number; wallpaperOpacity: number; panelsOpacity: number; quotaIcon: QuotaIconId; theme: 'system' | 'light' | 'dark'; accent: 'mono' | 'blue' | 'orange' | 'green'; surface: 'flat' | 'glass' | 'contrast'; font: 'system' | 'yahei' | 'heiti' | 'source-han-serif'; density: 'compact' | 'normal' | 'comfort'; mono: boolean };
export interface UsageWindow { remaining: number | null; used?: number; reset?: number; minutes?: number; limit?: number }
export interface Quota { cli: Cli; source: 'official' | 'local'; short?: UsageWindow; week?: UsageWindow; groups?: {name:string;short?:UsageWindow;week?:UsageWindow}[]; account?:CliAccount; plan?:string; checkedAt?:number; online?:boolean; stale?:boolean }
export type UpdateStatus = { manualTag?:string; checkedAt?:number; phase: 'idle' | 'unconfigured' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'error'; message: string; version: string; target?: string; percent?: number; source?: string };
export type ContextSettings = { compression: number; limits: Record<string, number> };
export interface Config {
  cliPorts?: Partial<Record<Cli|'update',string>>;
  source: 'mirror' | 'official' | 'custom';
  nodeUrl: string;
  npmUrl: string;
  proxy: string;
  chromeDefaultProfile: boolean;
  tools: Record<Component, string>;
  cliKeys: Record<Cli, string>;
  cliModels: Record<Cli, string>;
  cliEfforts: Record<Cli, ModelEffort>;
  cliControl: Record<Cli, CliControl>;
  cliMcp: Record<Cli, string[]>;
  engines: Engine[];
  servers: McpServer[];
  routes: Record<Route, string>;
  hasCompletedOnboarding: boolean;
  appearance: Appearance;
  updateRepo: string;
  autoDownloadUpdates?: boolean;
  context: ContextSettings;
  usageLimits: Record<Cli, { day: number; week: number }>;
  confirmVideo:boolean;
  quotaRefreshMinutes: number;
  closeBehavior: 'ask' | 'tray' | 'exit';

}
export const defaultConfig: Config = {
  source: 'mirror', ...mirrorSources.mirror, proxy: '', chromeDefaultProfile: false,
  tools: { node: '', chrome: '', antigravity: '', codex: '' }, cliKeys: { antigravity: '', codex: '' },
  cliModels: { antigravity: hydrogenHigh, codex: '' }, cliEfforts: { antigravity: '', codex: '' },
  cliControl: { antigravity: {linked:true,model:hydrogenHigh,effort:''}, codex:{linked:true,model:'',effort:''} },
  cliMcp: { antigravity: [], codex: [] },
  engines: [], servers: [], routes: { identify: '', split: '', prompt: '', canvas: '' },
  hasCompletedOnboarding: false,
  appearance: { fps:60, skin: 'dawn', customSkin: '', wallpaper: '', wallpaperBlur: 6, wallpaperOpacity: 24, panelsOpacity: 96, quotaIcon: 'spark', theme: 'system', accent: 'green', surface: 'flat', font: 'system', density: 'normal', mono: false },
  updateRepo: '', autoDownloadUpdates:true, context: { compression: 70, limits: {} }, usageLimits: { codex: { day: 0, week: 0 }, antigravity: { day: 0, week: 0 } },
  confirmVideo:true, quotaRefreshMinutes: 0, closeBehavior: 'ask',
};
export const sources = (config: Config) => config.source === 'custom' ? config : mirrorSources[config.source];
export interface ToolInfo { path: string; version: string; builtin: boolean; ready: boolean; npm?: string; fallback?: boolean }
export type Scan = Record<Component, ToolInfo | null>;
export interface InstallLog { group: string; text: string; percent?: number; link?: string }
export interface McpCatalogSummary {
  names:string[]; added:string[]; removed:string[]; changed:string[]; checkedAt:number;
}
export interface McpTool { name: string; description?: string; inputSchema: Record<string, unknown>; annotations?: { readOnlyHint?: boolean } }
export const roles = { character: '角色', scene: '场景', prop: '道具', blocking: '站位图', keyframe: '关键帧', voice: '音色', video:'视频' } as const;
export type AssetRole = keyof typeof roles;
export type AssetDirs = Partial<Record<AssetRole, string[]>>;
export type AssetKind = 'image' | 'audio' | 'video' | 'note';
export interface EpisodeAssets { locked: string[]; roles: Record<string, AssetRole>; notes?: Record<string, string> }
export interface ScriptVersion { id: string; name: string; time: number; text: string; backup?: boolean; source?: string; sourceMtime?: number }
export const projectFileKinds = ['official_assets', 'skills', 'script_zh', 'script_bilingual', 'script_revised', 'exported_clips', 'reference_drafts', 'pr_projects_and_logs', 'ignored'] as const;
export type ProjectFileKind = typeof projectFileKinds[number];
export type ScriptVariant = 'active' | 'zh' | 'bilingual' | 'revised';
export interface ProjectFile { path: string; kind: ProjectFileKind; episodes: string[]; mtime: number; priority: number; reason: string; recoverable?: boolean }
export interface RuleDocument { text: string; revision: string }
export interface ScriptReview { token: string; mode?: 'local' | 'ai'; episodes: { episode: string; exists: boolean; summary: string }[] }
export type ScriptChoice = 'overwrite' | 'skip' | 'backup';
export interface AgentFile {id:string; name:string; kind:'image'|'document'; mime:string; bytes:number; url?:string}
export interface AgentDelta { id:string; text?:string; thought?:string; elapsed:number }
export interface PromptInputs { assets: string[]; script: 'series' | 'episode' | 'full' | 'excerpt' | 'none'; scriptVariant?: ScriptVariant; excerpt: string; voice: boolean; skillIds: string[]; instructions: string; model?: string; resendImages?: boolean; effort?:Effort; files?:string[] }

export type MemorySummary = { style: string; characters: string; revisions: string; openQuestions: string };
export interface SessionTurn {
  id: string; time: number; route: string; model?: string; segmentId: string; shot: string; user: string; reply: string; thinking?:string; elapsed?:number;
  prompts: { title: string; text: string }[]; references: string[];
}
export interface EpisodeSession {
  episode: string; total: number; compressed: number; tokens: number; updated: number; summary: MemorySummary; turns: SessionTurn[];
  contextResetAt?: number;
  prefs?: Omit<PromptInputs, 'instructions' | 'resendImages'>;
}
export type ContextBudget = { tokens: number; compression: number; source: 'custom' | 'detected' | 'preset'; model: string };
export function contextBudget(config: Pick<Config, 'context' | 'cliModels' | 'engines'>, engine: string, model = '', discovered?: number): ContextBudget {
  const api = config.engines.find(entry => entry.id === engine);
  const resolved = (model || (engine === 'codex' || engine === 'antigravity' ? config.cliModels[engine] : api?.textModel) || '').trim();
  const limits = config.context.limits;
  const override = limits[engine + ':' + resolved] || limits[engine];
  const recommendedDefault = 64_000;
  return { tokens: override || Math.min(discovered || recommendedDefault, recommendedDefault), compression: config.context.compression,
    source: override ? 'custom' : discovered ? 'detected' : 'preset', model: resolved };
}
export function estimateTokens(text: string) {
  let ascii = 0;
  for (let index = 0; index < text.length; index++) if (text.charCodeAt(index) < 128) ascii++;
  return Math.ceil(ascii / 3.6 + (text.length - ascii) * 1.18);
}

export interface Skill { id: string; name: string; text: string; enabled: boolean; projectId?: string; source?: string }
export interface CanvasReference { assetPath: string; id: string; name: string; link: string; canvasId?: number; mediaType?: 'image' | 'audio' | 'video'; contentHash?: string }
export interface CanvasDraft { references: CanvasReference[]; unmatched: string[] }
export interface EpisodePlan { name: string; parent: string; directories: string[]; examples: string[]; revision: number; source: string }
export interface Episode { id: string; scripts: string[]; assets: AssetDirs; assetDir?: string; output: string }
export type EntityTerm={name:string; aliases:string[]};
export type ScriptEntities={characters:EntityTerm[]; scenes:EntityTerm[]; props:EntityTerm[]};
export interface Mapping { assets: AssetDirs; assetDir?: string; episodes: Episode[]; output: string; assetRoots?:string[]; excludedDirs?:string[]; userCorrectionRules?:string[]; files?: ProjectFile[]; fileOverrides?: Record<string, { kind: ProjectFileKind; episode?: string }> }
export interface MappingCorrection {mapping:Mapping; added:string[]; removed:string[]; excluded:string[]; summary:string; revision:number; token:string; projectRule:string; scriptEntities?:ScriptEntities}
export interface Segment { id: string; shot: number; part: number; title: string; prompt: string; assets: string[] }
export type CanvasAccess = 'write' | 'readonly' | 'unknown';
export interface DramaPage {
  time:number; balance?:number; quote?:{min:number;max:number};
  model?:string; region?:string; settings?:string; routes:{name:string;region:string}[];
}
export interface CanvasLink {
  serverId: string;
  projectId: number;
  projectTitle: string;
  canvasId: number;
  canvasTitle: string;
  category?: 'personal' | 'team';
  access?: CanvasAccess;
  accessReason?: string;
  accessCheckedAt?: number;
  roleLabel?: string;
}
export interface CanvasPermissionReport {
  access: CanvasAccess;
  label: string;
  reason: string;
  roleLabel?: string;
  canImport: boolean;
  canGenerate: boolean;
  canConnect: boolean;
  stats?: {
    nodeCount?: number;
    edgeCount?: number;
    groupCount?: number;
    lockedGroupCount?: number;
    videoCount?: number;
    imageCount?: number;
  };
  checkedAt: number;
  project?: Project;
}
export type VideoInputMode = 'text' | 'first_frame' | 'first_last' | 'reference' | 'multimodal';
export interface VideoGenOptions {
  model?: string;
  inputMode?: VideoInputMode;
  aspectRatio?: string;
  resolution?: string;
  duration?: string;
  negativePrompt?: string;
  generateAudio?: boolean;
  submit?: boolean;
}
export interface McpVideoModel {
  modelCode: string;
  choiceId?: string;
  region?: string;
  routeParam?: 'region'|'regionCode'|'modelRegion'|'serviceRegion';
  routeValue?: string;
  unavailable?: string;
  name: string;
  aspectRatios: string[];
  resolutions: string[];
  durations: string[];
  durationRange?: string;
  defaultAspectRatio?: string;
  defaultResolution?: string;
  defaultDuration?: string;
  supportsAudio?: boolean;
  maxImages?: number;
  maxVideos?: number;
  maxAudios?: number;
  maxSources?: number;
}
export interface CanvasRun {
  id: string;
  serverId: string;
  projectId: number;
  canvasId: number;
  canvasTitle?: string;
  episode: string;
  segmentId: string;
  webDraft?:import('./web-draft').WebDraft;
  webPrice?:DramaPage;
  nodeId?: string;
  idempotencyKey: string;
  title: string;
  state: 'submitting' | 'submitted' | 'draft' | 'failed' | 'timeout' | 'done';
  createdAt: number;
  updatedAt: number;
  error?: string;
}
export interface Project {
  clipFolders?: Record<string,string>; clipPattern?:string;
  id: string; name: string; root: string; mapping: Mapping; revision?: number;
  segments: Record<string, Segment[]>;
  results: Result[];
  assetSettings?: Record<string, EpisodeAssets>;
  assetRoleMemory?: Record<string, AssetRole>;
  scripts?: Record<string, { active: ScriptVersion; history: ScriptVersion[] }>;
  scriptEntities?:ScriptEntities;
  classifiedAssets?:Record<string,Record<string,AssetRole>>;
  routes?:Partial<Record<Route,string>>;
  defaultEngine?:string;
  bindings?: Record<string, CanvasReference[]>;
  historyLinks?: Record<string, {projectId:string; episodeId:string}>;
  canvasLinks?: Record<string, CanvasLink>;
  canvasRuns?: Record<string, CanvasRun>;
  videoPrefs?: VideoGenOptions;
  webUrls?: Record<string, string>;
}
export interface Asset { path: string; name: string; role: AssetRole; kind: AssetKind; url?: string; thumb?:string; note?: string }
export interface EpisodeInfo { script: string; scriptWarnings?: string[]; assets: Asset[]; locked: string[]; history: Omit<ScriptVersion, 'text'>[]; scriptFiles?: ProjectFile[]; activeScriptSource?: string; activeScriptSourceMtime?: number; clips?: Result[]; prevBridge?: { episode: string; excerpt: string }; nextBridge?: { episode: string; excerpt: string } }
export interface Result {
  id: string; episode: string; segmentId: string; shot: number; part: number; source: string; time: number;
  extension: string; kind: 'image' | 'video'; saved?: string; url?: string; favorite?: boolean; deletedAt?: number; origin?: string; localSource?: string;
  remoteServerId?: string; remoteNodeId?: string; remoteCanvasId?: number; remoteProjectId?: number;
}
export interface WorkSpec {
  action: Route | 'result' | 'batchCanvas'; projectId: string; episode?: string; segment?: Segment; segments?: Segment[]; route: string; promptInputs?: PromptInputs; references?: CanvasReference[]; videoOptions?: VideoGenOptions; canvasRunId?: string;
}
export type BackgroundAction = 'correct' | 'entities' | 'scriptReview' | 'mcpParse' | 'learnEpisode';
export type JobSpec = Omit<WorkSpec, 'action'> & { action: WorkSpec['action'] | BackgroundAction };
export interface JobEngine { name: string; model: string; effort?: string }
export interface JobPreview { text: string; thought: string; stderr?: string }
export interface Job {
  id: string; spec: JobSpec; state: 'queued' | 'running' | 'review' | 'done' | 'error' | 'cancelled';
  detail: string; time: number; project?: Project; output?: string; sessionUpdated?: number;
  startedAt?: number; endedAt?: number; engine?: JobEngine; preview?: JobPreview; retryable?: boolean; retryOf?: string;
  partial?: {text:string; thought:string; elapsed:number};
}
export interface IdentificationReview {
  jobId: string; projectId: string; mapping: Mapping; base: string; entities?: ScriptEntities;
  addedEpisodes: string[]; removedEpisodes: string[]; addedRoots: string[]; removedRoots: string[];
  changedFiles: number;
}
export type AntigravityPrompt = { id: string; phase: 'code' | 'verifying'; browser: 'waiting' | 'opening' | 'opened' | 'failed'; browserError?: string };
export interface VideoConfirm { id:string; episode:string; canvas:string; count:number; model:string; settings:string; segments:string[] }
export type Events = { videoConfirm:VideoConfirm|null; log: InstallLog; job: Job; scan: Scan; update: UpdateStatus; agent:AgentDelta; antigravityAuth: AntigravityPrompt | null; accounts:AccountList; quotas:Quota[]; projectChanged: { projectId: string; episode: string; project?: Project } };
