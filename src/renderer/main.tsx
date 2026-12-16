import {promptLimit,videoPrompt} from '../video-copy';
import {CreditPreview} from './credit-preview';
import workbenchIcon from './art/workbench.png';
import { Choice, Combo } from './combo';
import { NewEpisode } from './new-episode';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Toaster, toast } from 'sonner';
import { resolvedSkin, skinStyle } from './theme-style';
import type { Skin, ThemeLibrary } from '../theme';
import { NetworkBadge } from './network-badge';
import { AntigravityAuth } from './antigravity-auth';
import { StudioPanels } from './studio-panels';
import { checkVideoChoice } from './video-catalog';
import { CanvasDialog } from './workflow';
import { QuotaBadge, ViewSwitch, WorkspaceDock, type Module } from './workspace-chrome';
import { Boxes, Cable, CircleHelp, Clapperboard, FileText, Film, FolderOpen, History, Globe2, ListChecks, Maximize2, Plus, RefreshCw, Settings2, Sparkles } from 'lucide-react';
import { WorkbenchGuide } from './guide-modal';
import { defaultConfig, type CanvasPermissionReport, type Config, type EpisodeInfo, type InstallLog, type Job, type Project, type Result, type Segment, type Appearance, type VideoGenOptions, type WorkSpec } from '../shared';
import { invoke, message } from './client';
import type { SettingTab } from './settings';
import { AssetLibrary, BindProject, EditMapping, type PermCheckNote } from './project-ui';
import { blankScan, Field, Modal, routeOptions } from './ui';
import { JobDrawer, Preview, Storyboard, segmentLabel, type PreviewFocus, type Start } from './production-ui';
import type { RemoteRow } from '../remote';
import './styles.css';
import './studio.css';

const Settings = lazy(() => import('./settings').then(module => ({ default: module.Settings })));

const AgentPane=lazy(()=>import('./agent-pane').then(entry=>({default:entry.AgentPane})));
const RemoteHistory=lazy(()=>import('./remote-history').then(entry=>({default:entry.RemoteHistory})));
const ScriptImport=lazy(()=>import('./script-review').then(entry=>({default:entry.ScriptImport})));

type Draft = { project: string; episode: string; value: Segment };
const settingFor = { identify: 'engines', split: 'engines', prompt: 'engines', canvas: 'mcp', batchCanvas: 'mcp', result: 'mcp' } as const;
function VideoReview({value,onRemember}:{value:import('../shared').VideoConfirm;onRemember:()=>void}){
  const [remember,setRemember]=useState(false);
  const [pending,setPending]=useState(false);
  async function answer(yes:boolean){
    if(pending)return;
    setPending(true);
    try{
      await invoke('video:answer',value.id,yes,remember);
      if(yes&&remember)onRemember();
    }catch(error){setPending(false);toast.error(message(error));}
  }
  let model=value.model;
  if(model.startsWith('@route:'))try{
    const [code,,region]=JSON.parse(model.slice(7)); model=code+' · '+region;
  }catch{/* display the original selection */}
  return <Modal title="确认生成视频" onClose={()=>void answer(false)}>
    <div className="dialog-body video-review">
      <div className="video-review-title"><span><Clapperboard size={21}/></span><div><h3>{value.episode} · {value.count} 段视频</h3><small>{value.canvas}</small></div></div>
      <div className="video-review-sheet"><strong>{model}</strong><span>{value.settings}</span><small>{value.segments.join('　')}</small></div>
      {/^seedance-2\.(?:5|0-fast)(?:-flash)?$/i.test(value.model)&&<small>当前为 MCP 默认线路，网页所选地区与报价仅供参考。如需指定地区，请取消后选择国内或海外，再点「建框连线」。</small>}
      <p>将新建视频窗口并提交生成，可能消耗平台额度。只想准备提示词和素材，请取消并选择「建框连线」。</p>
      <label className="check"><input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}/>下次不再弹出二次确认</label>
      <small>可在「设置中心 → 默认任务分工」重新开启。</small>
      <div className="actions end">
        <button autoFocus disabled={pending} onClick={()=>void answer(false)}>取消</button>
        <button className="primary" disabled={pending} data-video-action="approve" onClick={e=>{if(e.isTrusted)void answer(true);}}>确认生成视频</button>
      </div>
    </div>
  </Modal>;
}
function App() {
  const [videoReview,setVideoReview]=useState<import('../shared').VideoConfirm|null>(null);
  useEffect(()=>window.workbench.on('videoConfirm',setVideoReview),[]);
  const [config, setConfig] = useState(defaultConfig);
  const [library, setLibrary] = useState<ThemeLibrary>({ skins: [], wallpapers: [] });
  const [previewSkin, setPreviewSkin] = useState<Skin>();
  const [,systemChanged]=useState(false);
  useEffect(()=>{const mq=matchMedia('(prefers-color-scheme: dark)');const listen=()=>systemChanged(v=>!v);mq.addEventListener('change',listen);return()=>mq.removeEventListener('change',listen);},[]);
  const skin = previewSkin ?? resolvedSkin(config.appearance, library);
  const wallpaper = library.wallpapers.find(item => item.id === config.appearance.wallpaper);
  const [scan, setScan] = useState(blankScan);
  const [logs, setLogs] = useState<InstallLog[]>([]);
  const [tab, setTab] = useState<SettingTab | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const [minimized, setMinimized] = useState<Module[]>([]);
  const [focus, setFocus] = useState<'preview' | 'agent'>('preview');
  const [splitView, setSplitView] = useState(false);
  const [agentRoute, setAgentRoute] = useState('');
  const appearanceDraft=useRef<Appearance|undefined>(undefined);
  const appearanceTimer=useRef<number>(0);
  const [canvasPrompt, setCanvasPrompt] = useState<{ route: string; segment: Segment }>();
  const [importScript, setImportScript] = useState(false);
  const [importFile, setImportFile] = useState<string>();
  const [leftView, setLeftView] = useState<'assets' | 'script'>('assets');
  useEffect(() => {
    const system = matchMedia('(prefers-color-scheme: dark)');
    const sync = () => void invoke('window:theme', skin ? skin.tone === 'dark' : config.appearance.theme === 'system' ? system.matches : config.appearance.theme === 'dark',skin?.palette.shell).catch(() => {});
    sync(); system.addEventListener('change', sync);
    return () => system.removeEventListener('change', sync);
  }, [config.appearance.theme, skin?.tone, skin?.palette.shell]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState(localStorage.getItem('activeProject') ?? '');
  const [episode, setEpisode] = useState('');
  const [episodeData, setInfo] = useState<{key:string;value:EpisodeInfo}>();
  const info=episodeData?.key===projectId+'|'+episode?episodeData.value:undefined;
  const [bind, setBind] = useState(false);
  const [newEpisode, setNewEpisode] = useState(false);
  const [mapping, setMapping] = useState(false);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [queue, setQueue] = useState(false);
  useEffect(()=>{
    const close=(event:KeyboardEvent)=>{
      if((event.ctrlKey||event.metaKey)&&event.shiftKey&&event.code==='KeyW') {
        event.preventDefault();
        void invoke('window:requestClose').catch(()=>{});
      }
    };
    window.addEventListener('keydown',close);
    return()=>window.removeEventListener('keydown',close);
  },[]);
  const [history, setHistory] = useState(false);
  const [selected, setSelected] = useState('');
  const [selectedResult, setSelectedResult] = useState('');
  const [allResults, setAllResults] = useState(false);
  const [editing, setEditing] = useState<Segment>();
  const [saving, setSaving] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [autoUploadCanvas, setAutoUploadCanvas] = useState(() => localStorage.getItem('autoUploadCanvas') === '1');
  const [uploadingPaths, setUploadingPaths] = useState<Set<string>>(() => new Set());
  const uploadingRef = useRef<Set<string>>(new Set());
  const [episodePicked, setEpisodePicked] = useState<Record<string, string[]>>({});
  const [permNotes, setPermNotes] = useState<Record<string, PermCheckNote>>({});
  const [previewFocus, setPreviewFocus] = useState<PreviewFocus>();
  const [promptFocused, setPromptFocused] = useState(false);
  const videoDetailCache = useRef(new Map<string, { title: string; prompt: string; matchedAssetPaths: string[]; unmatchedAssets: string[] }>());
  const focusReqSeq = useRef(0);
  const [output, setOutput] = useState('');
  const [drafts, setDrafts] = useState<Record<string, Segment>>({});
  const pending = useRef(new Map<string, Draft>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const project = projects.find(entry => entry.id === projectId);
  const activeContext = useRef({ projectId, episode });
  activeContext.current = { projectId, episode };
  const segments = project?.segments[episode] ?? [];
  const current = selected === '__none__' ? undefined : (segments.find(entry => entry.id === selected) ?? segments[0]);
  const activeSegment = current && (drafts[current.id] ?? current);
  const results = [...(project?.results ?? []).filter(entry => entry.episode === episode &&
    (allResults || !activeSegment || entry.segmentId === activeSegment.id)), ...(info?.clips ?? []).filter(item=>item.episode===episode)];
  const notify = (text: string, fail = false) => { if (text) (fail ? toast.error : toast.success)(text); };
  const restore = (module: Module) => setMinimized(current => current.filter(value => value !== module));
  const minimize = (module: Module) => setMinimized(current => [...new Set([...current, module])]);

  function update(value: Project) {
    setProjects(previous => {
      const current = previous.find(entry => entry.id === value.id);
      if ((current?.revision ?? 0) > (value.revision ?? 0)) return previous;
      if (current) {
        if (JSON.stringify(current.mapping) === JSON.stringify(value.mapping)) value = { ...value, mapping: current.mapping };
        if (JSON.stringify(current.assetSettings) === JSON.stringify(value.assetSettings)) value = { ...value, assetSettings: current.assetSettings };
        if (JSON.stringify(current.assetRoleMemory) === JSON.stringify(value.assetRoleMemory)) value = { ...value, assetRoleMemory: current.assetRoleMemory };
        if (JSON.stringify(current.scripts) === JSON.stringify(value.scripts)) value = { ...value, scripts: current.scripts };
      }
      return [...previous.filter(entry => entry.id !== value.id), value].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    });
  }
  useEffect(()=>{
    let last:import('../shared').AccountList|undefined;
    void invoke<import('../shared').AccountList>('accounts:list').then(list=>{last??=list;}).catch(()=>{});
    return window.workbench.on('accounts',list=>{
      for(const cli of ['antigravity','codex'] as const)
        if(last?.active[cli]!==list.active[cli])window.dispatchEvent(new CustomEvent('cli-version',{detail:cli}));
      last=list;
    });
  },[]);
  const versions=useRef<Record<string,string>>({});
  const [accessTick,setAccessTick]=useState(0);
  useEffect(()=>{const fn=()=>setAccessTick(x=>x+1);window.addEventListener('mcp-connected',fn);return()=>window.removeEventListener('mcp-connected',fn);},[]);
  const [accessProblem,setAccessProblem]=useState('');
  useEffect(()=>{
    for(const cli of ['antigravity','codex'] as const){
      const tool=scan[cli];
      const stamp=tool?.path+'@'+tool?.version;
      if(versions.current[cli] && versions.current[cli]!==stamp)
        window.dispatchEvent(new CustomEvent('cli-version',{detail:cli}));
      versions.current[cli]=stamp;
    }
  },[scan]);
  useEffect(()=>{
    let active=true;
    const timer=setTimeout(async()=>{
      const failures:string[]=[];
      for(const server of config.servers.filter(s=>s.enabled&&s.transport!=='stdio')){
        if(!active)return;
        try{await invoke('mcp:health',server.id);}
        catch(e){failures.push(server.name+' · '+message(e));}
      }
      if(active)setAccessProblem(failures.join(' / '));
    },1800);
    return ()=>{active=false;clearTimeout(timer);};
  },[JSON.stringify(config.servers),config.proxy,accessTick]);
  const notifiedUpdateRef = useRef('');
  useEffect(() => {
    const offScan = window.workbench.on('scan', setScan);
    const offUpdate = window.workbench.on('update', raw => {
      const next = raw as { phase?: string; target?: string; manualTag?: string };
      if (next?.phase === 'available' && next.target && notifiedUpdateRef.current !== next.target) {
        notifiedUpdateRef.current = next.target;
        toast.info('发现新版本 v' + next.target, {
          description: next.manualTag?'手动热更新可在「软件更新」中查看发行说明。':'可前往「设置中心 → 软件更新」一键下载并重启安装。',
          duration: 9000,
          action: { label: '去更新', onClick: () => setTab('updates') },
        });
      }
    });
    const offWatch = window.workbench.on('projectChanged', event => {
      if (event.project) update(event.project);
      if (event.projectId === activeContext.current.projectId) setRefreshTick(tick => tick + 1);
    });
    void invoke<ThemeLibrary>('theme:library').then(setLibrary).catch(() => {});
    void invoke<typeof blankScan>('tools:scan').then(setScan).catch(error => notify(message(error), true));
    const offLog = window.workbench.on('log', entry => setLogs(previous => [...previous.slice(-399), entry]));
    const offJob = window.workbench.on('job', incoming => {
      const { project, ...job } = incoming;
      setJobs(previous => {
        const others=previous.filter(entry=>entry.id!==job.id);
        const keep=(entry:Job)=>['queued','running','review'].includes(entry.state);
        return [...others.filter(keep),...others.filter(entry=>!keep(entry)).slice(-280),job];
      });
      if (project) {
        update(project);
        if (job.spec.projectId === activeContext.current.projectId) {
          if (['canvas', 'result'].includes(job.spec.action) && job.spec.episode === activeContext.current.episode) {
            const matched = project.results.find(item => item.episode === job.spec.episode && (!job.spec.segment || item.segmentId === job.spec.segment.id));
            if (matched) setSelectedResult(matched.id);
          }
        }
      }
      if (job.state === 'error') notify(job.detail, true);
      if (job.state === 'done') notify(job.detail);
    });
    void invoke<Config>('config:get').then(value => {
      setConfig(value);
      if (!value.hasCompletedOnboarding) {
        setShowGuide(true);
        return invoke<Config>('config:save', { hasCompletedOnboarding: true }).then(setConfig);
      }
    }).catch(error => notify(message(error), true));
    void invoke<Project[]>('projects:list').then(items => {
      setProjects(items);
      setProjectId(current => items.some(item => item.id === current) ? current : items[0]?.id ?? '');
    }).catch(error => notify(message(error), true));
    void invoke<Job[]>('jobs:list').then(items => setJobs(previous => [...items.filter(item => !previous.some(job => job.id === item.id)), ...previous]));
    return () => { offScan(); offUpdate(); offWatch(); offLog(); offJob(); };
  }, []);
  useEffect(() => {
    if (projectId) localStorage.setItem('activeProject', projectId);
    setOutput(projectId ? localStorage.getItem('output:' + projectId) ?? '' : '');
    setSelected(''); setSelectedResult('');
  }, [projectId]);
  useEffect(() => {
    setEpisode(current => project?.mapping.episodes.some(entry => entry.id === current) ? current : project?.mapping.episodes[0]?.id ?? '');
  }, [projectId, project?.mapping]);
  useEffect(() => {
    let valid = true;
    if (!projectId || !episode || !project?.mapping.episodes.some(item => item.id === episode)) {
      setInfo(undefined);
      return;
    }
    void invoke<EpisodeInfo>('projects:episode', projectId, episode).then(value => { if (valid) setInfo({key:projectId+'|'+episode,value}); })
      .catch(error => { if (valid) notify(message(error), true); });
    return () => { valid = false; };
  }, [projectId, episode, project?.mapping, project?.assetSettings, project?.assetRoleMemory, project?.scripts, project?.classifiedAssets, refreshTick]);
  useEffect(() => {
    void invoke('projects:watch', projectId, episode).catch(() => {});
  }, [projectId, episode, project?.mapping]);
  useEffect(() => {
    const listener = (event: BeforeUnloadEvent) => {
      if (pending.current.size || appearanceDraft.current) {
        event.returnValue = false;
        void Promise.all([...([...pending.current.keys()].map(id => flush(id))),persistAppearance()]).then(() => window.close()).catch(error => notify(message(error), true));
      }
    };
    window.addEventListener('beforeunload', listener);
    return () => window.removeEventListener('beforeunload', listener);
  }, []);
  async function save(patch: Partial<Config>) {
    setConfig(await (Object.keys(patch).length ? invoke<Config>('config:save', patch) : invoke<Config>('config:get')));
  }
  async function persistAppearance() {
    clearTimeout(appearanceTimer.current);
    const appearance=appearanceDraft.current;
    if(!appearance)return;
    await invoke<Config>('config:save',{appearance});
    if(appearanceDraft.current===appearance)appearanceDraft.current=undefined;
  }
  function applyAppearance(patch:Partial<Appearance>) {
    const appearance={...(appearanceDraft.current??config.appearance),...patch};
    appearanceDraft.current=appearance;
    setConfig(previous=>({...previous,appearance}));
    clearTimeout(appearanceTimer.current);
    appearanceTimer.current=window.setTimeout(()=>void persistAppearance().catch(error=>notify(message(error),true)),220);
  }
  async function flush(id: string) {
    const timer = timers.current.get(id);
    if (timer) { clearTimeout(timer); timers.current.delete(id); }
    const draft = pending.current.get(id);
    if (!draft) return;
    const value = await invoke<Project>('segment:save', draft.project, draft.episode, draft.value);
    update(value);
    if (pending.current.get(id) === draft) {
      pending.current.delete(id);
      setDrafts(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => key !== id)));
    }
  }
  function changeDraft(value: Segment) {
    pending.current.set(value.id, { project: projectId, episode, value });
    setDrafts(previous => ({ ...previous, [value.id]: value }));
    const timer = timers.current.get(value.id);
    if (timer) clearTimeout(timer);
    timers.current.set(value.id, setTimeout(() => void flush(value.id).catch(error => notify(message(error), true)), 450));
  }
  async function enqueue(action: WorkSpec['action'], route: string, segment?: Segment, extra?: Partial<WorkSpec>) {
    if (!project) throw new Error('请先绑定工程');
    if (segment) await flush(segment.id);
    return invoke<Job>('jobs:add', { action, route, segment, projectId: project.id, episode: action === 'identify' ? undefined : episode, ...extra });
  }
  const start: Start = (action, route, segment) => {
    if (!project) return;
    if (!route) { setTab(settingFor[action]); return; }
    if (action === 'prompt') { if (segment) setSelected(segment.id); setAgentRoute(route); setFocus('agent'); restore('agent'); return; }
    if (action === 'canvas' && segment) { setCanvasPrompt({ route, segment }); return; }
    void enqueue(action, route, segment).catch(error => notify(message(error), true));
  };
  async function add(shot?: number) {
    try {
      await Promise.all([...pending.current.keys()].map(id => flush(id)));
      const value = await invoke<Project>('segment:new', projectId, episode, shot);
      const created = value.segments[episode].find(entry => !segments.some(segment => segment.id === entry.id));
      if (created) {
        setSelected(created.id);
        if (created.assets.length) notify(segments.some(item => item.shot <= created.shot) ? '已顺延上一段资产' : '已带入本集锁定资产');
      }
      update(value);
    } catch (error) { notify(message(error), true); }
  }
  async function remove(id: string) {
    try {
      await flush(id);
      update(await invoke<Project>('segment:delete', projectId, episode, id));
      if (selected === id) setSelected('');
    } catch (error) { notify(message(error), true); }
  }
  async function setDestination() {
    try {
      const chosen = await invoke<string>('projects:pick', projectId, 'dir', true);
      if (chosen) { setOutput(chosen); localStorage.setItem('output:' + projectId, chosen); }
    } catch (error) { notify(message(error), true); }
  }
  async function confirmResult(value: Result) {
    setSaving(true);
    try {
      const updated = await invoke<Project>('result:save', projectId, value.id, output);
      update(updated);
      notify('已保存 ' + (updated.results.find(item => item.id === value.id)?.saved?.split(/[\\/]/).pop() ?? '素材'));
    } catch (error) { notify(message(error), true); } finally { setSaving(false); }
  }
  async function refreshProject() {
    if (!projectId || refreshing) return;
    setRefreshing(true);
    try {
      const result = await invoke<{ project: Project; addedEpisodes: string[]; boundDirs?: string[]; removedClips?: string[]; renamedCount?: number }>('projects:refresh', projectId);
      update(result.project);
      setRefreshTick(tick => tick + 1);
      const notes = [
        result.addedEpisodes.length ? '新增集数：' + result.addedEpisodes.join('、') : '',
        result.boundDirs?.length ? '对齐资产目录：' + result.boundDirs.length + ' 集' : '',
        result.removedClips?.length ? '已过滤剪辑素材目录：' + result.removedClips.length + ' 项' : '',
        result.renamedCount ? '已统一规范集数格式：' + result.renamedCount + ' 集' : '',
      ].filter(Boolean);
      notify(notes.length ? '已刷新目录 · ' + notes.join(' · ') : '目录与资产已刷新（0 额度消耗）');
    } catch (error) { notify(message(error), true); }
    finally { setRefreshing(false); }
  }
  const anyCanvasLink = Object.values(project?.canvasLinks ?? {})[0];
  const activeCanvasServer = config.servers.find(server => server.enabled && server.id === (project?.canvasLinks?.[episode]?.serverId || anyCanvasLink?.serverId || config.routes.canvas)) ??
    config.servers.find(server => server.enabled && server.transport !== 'stdio');
  const currentCanvasLink = project?.canvasLinks?.[episode];
  const uploadedPaths = new Set((activeCanvasServer && project?.bindings?.[activeCanvasServer.id + ':' + episode] || [])
    .filter(item => !item.canvasId || !currentCanvasLink?.canvasId || item.canvasId === currentCanvasLink.canvasId)
    .map(item => item.assetPath));
  const canvasLinkLabel = currentCanvasLink?.canvasTitle;
  const openCanvasWeb = () => {
    const target = (episode && project?.webUrls?.[episode]) || activeCanvasServer?.webUrl || (() => { try { return activeCanvasServer?.url ? new URL(activeCanvasServer.url).origin : ''; } catch { return ''; } })();
    if (target) void invoke('shell:openWeb', target).catch(error => notify(message(error), true));
  };
  function recordPermNote(epKey: string, report: CanvasPermissionReport) {
    const statParts = [
      typeof report.stats?.nodeCount === 'number' ? report.stats.nodeCount + ' 节点' : '',
      typeof report.stats?.videoCount === 'number' ? report.stats.videoCount + ' 视频' : '',
      typeof report.stats?.lockedGroupCount === 'number' && report.stats.lockedGroupCount > 0 ? report.stats.lockedGroupCount + ' 锁定分组' : '',
    ].filter(Boolean).join(' · ');
    setPermNotes(prev => ({
      ...prev,
      [epKey]: {
        state: report.access === 'write' ? 'write' : report.access === 'readonly' ? 'readonly' : 'unknown',
        summary: report.label + (statParts ? ' · ' + statParts : ''),
        detail: report.reason,
        checkedAt: report.checkedAt || Date.now(),
      },
    }));
    return statParts;
  }
  async function checkCanvasPermission() {
    if (!project || !episode || !activeCanvasServer) {
      notify('请先启用画布 MCP 并关联分集画布', true);
      return;
    }
    const epKey = project.id + ':' + episode;
    const toastId = 'perm-' + epKey;
    setPermNotes(prev => ({
      ...prev,
      [epKey]: { state: 'checking', summary: '正在检测「' + (currentCanvasLink?.canvasTitle ?? episode) + '」画布权限…', checkedAt: Date.now() },
    }));
    toast.loading('正在检测「' + (currentCanvasLink?.canvasTitle ?? episode) + '」画布权限…', { id: toastId });
    try {
      const report = await invoke<CanvasPermissionReport>('dramatv:checkPermission', activeCanvasServer.id, project.id, episode, true);
      if (report.project) update(report.project);
      const statParts = recordPermNote(epKey, report);
      const detail = report.label + (statParts ? '（' + statParts + '）' : '') + ' · ' + report.reason;
      if (report.access === 'readonly') toast.error(detail, { id: toastId, duration: 7000 });
      else toast.success(detail, { id: toastId, duration: 5500 });
    } catch (error) {
      const errText = message(error);
      setPermNotes(prev => ({
        ...prev,
        [epKey]: { state: 'error', summary: '权限检测失败', detail: errText, checkedAt: Date.now() },
      }));
      toast.error('检测画布权限失败：' + errText, { id: toastId });
    }
  }
  function triggerAutoUpload(file: string) {
    if (!autoUploadCanvas || !project || !episode || !activeCanvasServer) return;
    const link = project.canvasLinks?.[episode];
    if (link?.access === 'readonly') {
      notify('「' + link.canvasTitle + '」仅有观察权限，无法导入素材（若已开通编辑权限请点「查权限」刷新）', true);
      return;
    }
    const canAutoResolve = !!(anyCanvasLink?.serverId === activeCanvasServer.id || project.historyLinks?.[activeCanvasServer.id]?.projectId);
    if ((!link || link.serverId !== activeCanvasServer.id) && !canAutoResolve) {
      notify('尚未关联画布：点「关联画布」或打开「MCP 历史画布」一键匹配全部分集后即可自动导入对应分集画布', true);
      return;
    }
    const uploadKey = episode + ':' + file;
    if (uploadingRef.current.has(uploadKey) || uploadingPaths.has(file)) return;
    uploadingRef.current.add(uploadKey);
    const assetName = info?.assets.find(item => item.path === file)?.name ?? (file.split('/').at(-1) ?? file).replace(/\.[^.]+$/, '');
    const targetEpisode = episode;
    setUploadingPaths(prev => new Set(prev).add(file));
    const toastId = 'upload-' + targetEpisode + ':' + file;
    toast.loading('正在导入「' + assetName + '」到「' + (link?.canvasTitle ?? targetEpisode) + '」画布…', { id: toastId });
    void invoke<{ project: Project; cached: boolean; canvasTitle?: string; canvasId?: number }>('dramatv:uploadAsset', project.id, targetEpisode, activeCanvasServer.id, file)
      .then(res => {
        update(res.project);
        const label = (res.canvasTitle || link?.canvasTitle || targetEpisode) + (res.canvasId ? ' (#' + res.canvasId + ')' : '');
        toast.success(res.cached ? '「' + assetName + '」已在「' + label + '」画布中（未重复上传，网页可见）' : '已导入「' + assetName + '」到「' + label + '」画布（网页实时可见）', {
          id: toastId,
          action: { label: '去网页画布查看', onClick: openCanvasWeb },
        });
      })
      .catch(error => toast.error('导入画布失败：' + message(error), { id: toastId }))
      .finally(() => {
        uploadingRef.current.delete(uploadKey);
        setUploadingPaths(prev => { const next = new Set(prev); next.delete(file); return next; });
      });
  }
  const epPickKey = projectId + ':' + episode;
  useEffect(() => { setPreviewFocus(undefined); }, [projectId, episode]);
  useEffect(() => {
    if (!autoUploadCanvas || !projectId || !episode || !activeCanvasServer?.id || !currentCanvasLink?.canvasId) return;
    let alive = true;
    void invoke<{ linked: boolean; synced: number; totalMatched: number; project?: Project }>(
      'dramatv:syncCanvasBindings', projectId, episode, activeCanvasServer.id
    ).then(res => {
      if (alive && res?.project) update(res.project);
    }).catch(() => { /* silent read-only cloud status sync */ });
    return () => { alive = false; };
  }, [autoUploadCanvas, projectId, episode, activeCanvasServer?.id, currentCanvasLink?.canvasId, refreshTick]);
  const activeSelection = previewFocus
    ? (previewFocus.assetPaths.length || !previewFocus.matchedSegmentId
      ? previewFocus.assetPaths
      : (activeSegment ? activeSegment.assets : []))
    : (activeSegment ? activeSegment.assets : (episodePicked[epPickKey] ?? info?.locked ?? []));

  function handleSelectLocalVideo(item: Result) {
    if (item.segmentId) {
      const seg = segments.find(s => s.id === item.segmentId);
      if (seg) {
        const resolvedSeg = drafts[seg.id] ?? seg;
        setSelected(seg.id);
        setPreviewFocus({
          kind: 'local',
          videoId: item.id,
          title: segmentLabel(resolvedSeg) + (resolvedSeg.title ? ' · ' + resolvedSeg.title : ''),
          prompt: resolvedSeg.prompt,
          assetPaths: resolvedSeg.assets,
          matchedSegmentId: seg.id,
        });
        restore('storyboard');
        restore('assets');
        return;
      }
    }
    setPreviewFocus({
      kind: 'local',
      videoId: item.id,
      title: item.localSource?.split('/').at(-1)?.replace(/\.[^.]+$/, '') || segmentLabel(item),
      prompt: '',
      assetPaths: [],
    });
  }

  function handleSelectRemoteVideo(row: RemoteRow) {
    if (!project || !episode) return;
    // Match an existing local segment by canvasRuns, results.remoteNodeId, or segment title
    const runMatch = Object.values(project.canvasRuns ?? {}).find(run => run.episode === episode && run.nodeId === row.id);
    const resMatch = project.results.find(r => r.episode === episode && r.remoteNodeId === row.id);
    const titleMatch = segments.find(s => {
      const lbl = segmentLabel(s);
      return row.title === lbl || row.title.startsWith(lbl + ' ') || row.title.startsWith(lbl + '·') || row.title.startsWith(lbl + '-');
    });
    const matchedSegId = [runMatch?.segmentId, resMatch?.segmentId, titleMatch?.id].find(id => id && segments.some(s => s.id === id));
    const matchedSeg = matchedSegId ? (drafts[matchedSegId] ?? segments.find(s => s.id === matchedSegId)) : undefined;
    if (matchedSeg) setSelected(matchedSeg.id);
    restore('storyboard');
    restore('assets');

    const initialAssets = matchedSeg?.assets ?? [];
    const initialPrompt = row.prompt || matchedSeg?.prompt || '';
    const cacheKey = (activeCanvasServer?.id ?? '') + ':' + (currentCanvasLink?.canvasId ?? '') + ':' + row.id;
    const cached = videoDetailCache.current.get(cacheKey);
    if (cached) {
      setPreviewFocus({
        kind: 'remote',
        videoId: row.id,
        title: row.title || cached.title,
        prompt: cached.prompt || initialPrompt,
        assetPaths: cached.matchedAssetPaths.length ? cached.matchedAssetPaths : initialAssets,
        unmatchedAssets: cached.unmatchedAssets,
        matchedSegmentId: matchedSeg?.id,
      });
      return;
    }

    const reqId = ++focusReqSeq.current;
    setPreviewFocus({
      kind: 'remote',
      videoId: row.id,
      title: row.title,
      prompt: initialPrompt,
      assetPaths: initialAssets,
      loading: Boolean(activeCanvasServer),
      matchedSegmentId: matchedSeg?.id,
    });
    if (!activeCanvasServer) return;
    void invoke<{ nodeId: string; title: string; prompt: string; matchedAssetPaths: string[]; unmatchedAssets: string[] }>(
      'dramatv:videoDetail', project.id, episode, activeCanvasServer.id, row.id
    ).then(detail => {
      videoDetailCache.current.set(cacheKey, detail);
      if (focusReqSeq.current !== reqId) return;
      setPreviewFocus({
        kind: 'remote',
        videoId: row.id,
        title: row.title || detail.title,
        prompt: detail.prompt || initialPrompt,
        assetPaths: detail.matchedAssetPaths.length ? detail.matchedAssetPaths : initialAssets,
        unmatchedAssets: detail.unmatchedAssets,
        loading: false,
        matchedSegmentId: matchedSeg?.id,
      });
    }).catch(() => {
      if (focusReqSeq.current !== reqId) return;
      setPreviewFocus(prev => prev && prev.videoId === row.id ? { ...prev, loading: false } : prev);
    });
  }

  async function importPreviewFocusAsSegment(focusItem: PreviewFocus) {
    if (!project || !episode) return;
    try {
      await Promise.all([...pending.current.keys()].map(id => flush(id)));
      const value = await invoke<Project>('segment:new', projectId, episode);
      const created = value.segments[episode].find(entry => !segments.some(segment => segment.id === entry.id));
      if (created) {
        const populated: Segment = {
          ...created,
          title: focusItem.title.slice(0, 120),
          prompt: focusItem.prompt,
          assets: focusItem.assetPaths.length ? focusItem.assetPaths : created.assets,
        };
        const saved = await invoke<Project>('segment:save', projectId, episode, populated);
        update(saved);
        setSelected(populated.id);
        setPreviewFocus(undefined);
        notify('已导入为新分段：' + segmentLabel(populated) + '（含提示词与 ' + populated.assets.length + ' 项资产）');
      } else {
        update(value);
      }
    } catch (error) { notify(message(error), true); }
  }
  async function classifyNewFiles() {
    if (!projectId || !episode) return;
    if (!importsCli) { setTab('engines'); notify('请先配置可用的 CLI 或文本引擎', true); return; }
    try {
      const updated = await invoke<Project>('projects:classifyNew', projectId, episode, importsCli);
      update(updated);
      setRefreshTick(tick => tick + 1);
      notify('新增文件分类完成');
    } catch (error) { notify(message(error), true); }
  }
  async function mutateAsset(channel: string, file: string, value: unknown) {
    try { update(await invoke<Project>(channel, projectId, episode, file, value)); } catch (error) { notify(message(error), true); }
  }
  async function quickGenerate(segment: Segment, route: string, videoOptions: VideoGenOptions) {
    if (!project) return;
    if (!route) { setTab('mcp'); notify('请先启用画布 MCP 服务器', true); return; }
    if (videoOptions.submit!==false&&!segment.prompt.trim()) { notify('请先填写分镜提示词', true); return; }
    const link = project.canvasLinks?.[episode];
    const hasRemoteProject = !!(link?.serverId === route || Object.values(project.canvasLinks ?? {}).some(item => item.serverId === route) || project.historyLinks?.[route]?.projectId);
    if (!hasRemoteProject) {
      setCanvasPrompt({ route, segment });
      notify('首次推送请先选择并一键匹配 DramaTV 分集画布');
      return;
    }
    if (link?.access === 'readonly') {
      notify('「' + link.canvasTitle + '」仅有观察权限，无法新建视频窗口（如已开通编辑权请点「查权限」刷新）', true);
      return;
    }
    try {
      if(videoOptions.submit!==false||segment.prompt.trim())checkVideoChoice(project,episode,route,videoOptions);
      if(link?.serverId===route){
        const sources=segment.assets.flatMap(path=>{
          const a=info?.assets.find(item=>item.path===path);
          return !a||a.kind==='note'?[]:[{label:a.name,mediaType:a.kind}];
        });
        const size=videoOptions.submit===false?segment.prompt.length:videoPrompt(segment.prompt,sources,videoOptions.inputMode??'multimodal').length;
        if(size>promptLimit&&videoOptions.submit!==false)throw Error('长稿请点「建框连线」同步网页，或使用精简副本。');
      }
      await enqueue('canvas', route, segment, { videoOptions: { ...videoOptions, submit: videoOptions.submit!==false } });
      notify((videoOptions.submit===false?'已加入建框连线队列 · ':'已加入生成队列 · ') + (link?.canvasTitle ?? episode));
    } catch (error) { notify(message(error), true); }
  }
  async function batchGenerate(batchSegs: Segment[], route: string, videoOptions: VideoGenOptions) {
    if (!project) return;
    if (!route) { setTab('mcp'); notify('请先启用画布 MCP 服务器', true); return; }
    if (!batchSegs.length) { notify('请至少勾选 1 段分镜', true); return; }
    const link = project.canvasLinks?.[episode];
    const hasRemoteProject = !!(link?.serverId === route || Object.values(project.canvasLinks ?? {}).some(item => item.serverId === route) || project.historyLinks?.[route]?.projectId);
    if (!hasRemoteProject) {
      setCanvasPrompt({ route, segment: batchSegs[0] });
      notify('首次批量推送请先选择并一键匹配 DramaTV 分集画布');
      return;
    }
    if (link?.access === 'readonly') {
      notify('「' + link.canvasTitle + '」仅有观察权限，无法批量提交视频（如已开通编辑权请点「查权限」刷新）', true);
      return;
    }
    try {
      checkVideoChoice(project,episode,route,videoOptions);
      await Promise.all(batchSegs.map(seg => flush(seg.id)));
      const job = await invoke<Job>('jobs:add', {
        action: 'batchCanvas',
        projectId: project.id,
        episode,
        segments: batchSegs,
        route,
        videoOptions: { ...videoOptions, submit: true },
      });
      setJobs(prev => [job, ...prev.filter(item => item.id !== job.id)]);
      notify(batchSegs.length + ' 段视频已加入生成队列 · ' + (link?.canvasTitle ?? episode));
    } catch (error) { notify(message(error), true); }
  }
  async function uploadSelectedAssetsBatch() {
    if (!project || !episode || !activeCanvasServer) return;
    const missing = activeSelection.filter(p => !uploadedPaths.has(p));
    if (!missing.length) { notify('当前已选资产均已在本集画布中（无需重复上传）'); return; }
    const toastId = 'batch-up-' + project.id + ':' + episode;
    toast.loading('正在批量防重上传 ' + missing.length + ' 项资产到画布…', { id: toastId });
    try {
      const res = await invoke<{ project: Project; uploadedCount: number; reusedCount: number; canvasTitle: string }>('dramatv:uploadAssetsBatch', project.id, episode, activeCanvasServer.id, missing);
      update(res.project);
      toast.success('「' + res.canvasTitle + '」批量完成：新传 ' + res.uploadedCount + ' 项，复用已有 ' + res.reusedCount + ' 项（0 重复）', {
        id: toastId, action: { label: '去网页画布查看', onClick: openCanvasWeb },
      });
    } catch (error) { toast.error('批量上传失败：' + message(error), { id: toastId }); }
  }
  async function flagVideo(id: string, action: 'favorite' | 'delete', value?: boolean) {
    // Strictly local operation: ZERO remote MCP calls, ALWAYS undoable (#01)!
    const owner = projectId;
    try {
      update(await invoke<Project>('result:flag', owner, id, action, value));
      if (action === 'delete') {
        toast('已从工作台移除视频候选（未改动远端画布）', { action: { label: '撤销', onClick: () => {
          void invoke<Project>('result:flag', owner, id, 'restore').then(update).catch(error => notify(message(error), true));
        } } });
      }
    } catch (error) { notify(message(error), true); }
  }
  const count = jobs.filter(job => job.state === 'queued' || job.state === 'running').length;
  const importOptions=routeOptions(config,scan,'split');
  const importsCli=[project?.routes?.split,config.routes.split,config.routes.prompt].find(id=>importOptions.some(item=>item.id===id))??importOptions[0]?.id??'';
  const [companion,setCompanion]=useState(false);
  async function callCompanion(action:'open'|'restore') {
    try {await invoke('companion:'+action);setCompanion(action==='open');}
    catch(error){notify(message(error),true);}
  }
  const visiblePreview = !minimized.includes('preview') && (splitView || focus === 'preview');
  const visibleAgent = !minimized.includes('agent') && (splitView || focus === 'agent');
  function jumpLeft(view: 'assets' | 'script') { setLeftView(view); restore('assets'); }
  function jumpRight(view: 'agent' | 'preview') { setFocus(view); restore(view); }
  return <div className="app-shell studio-shell" style={skinStyle(skin, config.appearance)} data-skin={previewSkin ? 'custom' : skin ? config.appearance.skin : undefined} data-wallpaper={!!wallpaper} data-theme={skin?.tone ?? config.appearance.theme} data-accent={config.appearance.accent}
    data-fps={config.appearance.fps??60} data-surface={config.appearance.surface} data-ui-font={config.appearance.font} data-density={config.appearance.density} data-mono={config.appearance.mono}>
    {wallpaper && <div className="studio-wallpaper" aria-hidden="true" style={{ backgroundImage: 'url("' + wallpaper.url + '")' }}/>}
    <header className="topbar">
      <div className="brand"><img className="brand-icon" src={workbenchIcon} width={26} height={26} alt=""/><strong>AI 视频工作台</strong></div>
      <span className="top-divider"/>
      <div className="top-project" title={project?.root}><FolderOpen size={15}/><Combo aria-label="切换工程" value={projectId} onValueChange={value => setProjectId(value)}>
        {!project && <Choice value="">未绑定工程</Choice>}{projects.map(value => <Choice key={value.id} value={value.id}>{value.name}</Choice>)}</Combo></div>
      <button className={project ? 'icon-button' : 'primary'} aria-label="绑定本地工程" title="绑定本地工程" onClick={() => setBind(true)}><Plus size={15}/>{!project && '绑定本地工程'}</button>
      {project && <><Combo className="episode-switch" aria-label="当前集数" value={episode} onValueChange={value => {
        setEpisode(value); setSelected(''); setSelectedResult('');
      }}>{project.mapping.episodes.map(value => <Choice key={value.id} value={value.id}>{value.id}</Choice>)}</Combo>
      <button className="icon-button" title="新建集数文件夹" aria-label="新建集数文件夹" onClick={() => setNewEpisode(true)}><Plus size={15}/></button>
      <span className="top-divider"/>
      <button className="toolbar-button" disabled={refreshing} title="零额度刷新本地文件夹结构与新增素材" onClick={() => void refreshProject()}><RefreshCw size={15}/>刷新目录</button>
      <button className="toolbar-button" onClick={() => setMapping(true)}><FolderOpen size={15}/>工程与资产绑定</button></>}
      <div className="top-spacer"/>
      {project&&currentCanvasLink&&<CreditPreview key={project.id+':'+episode} project={project} episode={episode} webUrl={project.webUrls?.[episode]||activeCanvasServer?.webUrl}/>}
      <button className="icon-button" title="工作台使用指南与目录规范（？）" aria-label="工作台使用指南" onClick={() => setShowGuide(true)}><CircleHelp size={17}/></button>
      <button className="icon-button global-queue-trigger" data-running={count>0} title="查看全局任务队列" aria-label="查看全局任务队列" onClick={()=>setQueue(true)}><ListChecks size={16}/>{count>0&&<i className="rail-count" title={count+' 项运行中'}>{count}</i>}</button>
      <button className="toolbar-button" onClick={() => setTab('environment')}><Settings2 size={16}/>设置中心</button>
    </header>
    <div className="studio-body">
      <nav className="left-rail" aria-label="工作台工具">
        <button className="icon-button" aria-label="打开资产库" title="资产库" aria-pressed={!minimized.includes('assets') && leftView === 'assets'} onClick={() => jumpLeft('assets')}><Boxes size={19}/></button>
        <button className="icon-button" aria-label="打开本集剧本" title="本集剧本" aria-pressed={!minimized.includes('assets') && leftView === 'script'} onClick={() => jumpLeft('script')}><FileText size={18}/></button>
        <button className="icon-button" aria-label="打开镜头分段" title="镜头分段" aria-pressed={!minimized.includes('storyboard')} onClick={() => restore('storyboard')}><Clapperboard size={18}/></button>
        <span className="rail-rule"/>
        <button className="icon-button" aria-label="打开视频预览" title="视频预览" aria-pressed={visiblePreview} onClick={() => jumpRight('preview')}><Film size={18}/></button>
        <button className="icon-button" aria-label="打开智能体出词" title="智能体出词" aria-pressed={visibleAgent} onClick={() => jumpRight('agent')}><Sparkles size={18}/></button>
        <button className="icon-button" aria-label="任务队列" title="任务队列" onClick={() => setQueue(true)}><ListChecks size={18}/>{!!count && <i className="rail-count">{count}</i>}</button>
        <button className="icon-button" aria-label="MCP 历史画布" title="MCP 历史画布与只读浏览" aria-pressed={history} onClick={() => setHistory(true)}><History size={18}/></button>
        <div className="rail-spacer"/>
        <QuotaBadge icon={config.appearance.quotaIcon} refreshKey={jobs.filter(job => job.state === 'done').length} scan={scan} onAccount={() => setTab('engines')}/>
      </nav>
      <main className="studio-main">
        <StudioPanels
          left={minimized.includes('assets') ? undefined : <AssetLibrary project={project} episode={episode} view={leftView} onView={setLeftView} info={info}
          onProject={update} onRefresh={() => void refreshProject()} onClassifyNew={() => void classifyNewFiles()} onLinkCanvas={() => setHistory(true)}
          onCheckPermission={() => void checkCanvasPermission()} canvasAccess={currentCanvasLink?.access} canvasAccessReason={currentCanvasLink?.accessReason}
          canvasAccessCheckedAt={currentCanvasLink?.accessCheckedAt} permNote={permNotes[epPickKey]}
          videoHighlight={previewFocus ? { title: previewFocus.title, count: activeSelection.length, loading: previewFocus.loading } : undefined}
          onClearVideoHighlight={previewFocus ? () => setPreviewFocus(undefined) : undefined}
          promptFocused={promptFocused}
          autoUpload={autoUploadCanvas} onAutoUpload={enabled => { setAutoUploadCanvas(enabled); localStorage.setItem('autoUploadCanvas', enabled ? '1' : '0'); }}
          onBatchUpload={currentCanvasLink && currentCanvasLink.access !== 'readonly' ? () => void uploadSelectedAssetsBatch() : undefined}
          uploadedPaths={uploadedPaths} uploadingPaths={uploadingPaths} canvasLinked={canvasLinkLabel} notify={notify}
          selection={activeSelection} onAsset={project && episode ? file => {
            if (previewFocus) setPreviewFocus(undefined);
            if (activeSegment) {
              const adding = !activeSegment.assets.includes(file);
              changeDraft({ ...activeSegment, assets: adding ? [...activeSegment.assets, file] : activeSegment.assets.filter(item => item !== file) });
              if (adding) triggerAutoUpload(file);
            } else {
              const adding = !activeSelection.includes(file);
              setEpisodePicked(prev => ({ ...prev, [epPickKey]: adding ? [...activeSelection, file] : activeSelection.filter(item => item !== file) }));
              if (adding) triggerAutoUpload(file);
            }
          } : undefined}
          onAssetsToggle={project && episode ? (files, select) => {
            if (previewFocus) setPreviewFocus(undefined);
            const set = new Set(files);
            const nextList = select
              ? [...new Set([...activeSelection, ...files])]
              : activeSelection.filter(item => !set.has(item));
            if (activeSegment) changeDraft({ ...activeSegment, assets: nextList });
            else setEpisodePicked(prev => ({ ...prev, [epPickKey]: nextList }));
            if (select && autoUploadCanvas && activeCanvasServer && currentCanvasLink?.access !== 'readonly') {
              const toUpload = files.filter(f => !uploadedPaths.has(f));
              if (toUpload.length >= 2) {
                const toastId = 'batch-sel-' + project.id + ':' + episode;
                toast.loading('正在批量防重上传 ' + toUpload.length + ' 项资产到画布…', { id: toastId });
                void invoke<{ project: Project; uploadedCount: number; reusedCount: number; canvasTitle: string }>('dramatv:uploadAssetsBatch', project.id, episode, activeCanvasServer.id, toUpload)
                  .then(res => {
                    update(res.project);
                    toast.success('「' + res.canvasTitle + '」已同步：新传 ' + res.uploadedCount + ' 项，复用 ' + res.reusedCount + ' 项', {
                      id: toastId, action: { label: '去网页画布查看', onClick: openCanvasWeb },
                    });
                  })
                  .catch(err => toast.error('批量上传失败：' + message(err), { id: toastId }));
              } else if (toUpload.length === 1) {
                triggerAutoUpload(toUpload[0]);
              }
            }
          } : undefined}
          onLock={(file, locked) => void mutateAsset('asset:lock', file, locked)}
          onNote={(file, note) => void mutateAsset('asset:note', file, note)}
          onClassify={(file, role) => void mutateAsset('asset:classify', file, role)}
          onReplace={(before, after) => { if (activeSegment) changeDraft({ ...activeSegment,
            assets: [...new Set(activeSegment.assets.map(file => file === before ? after : file))] }); }}
          onReset={activeSegment ? () => changeDraft({ ...activeSegment, assets: [...(info?.locked ?? [])] }) : undefined}
          onImport={file => { setImportFile(file); setImportScript(true); }} minimize={() => minimize('assets')}/>}
          board={minimized.includes('storyboard') ? undefined : <Storyboard segments={segments} selection={activeSegment?.id ?? ''} project={!!project} projectObj={project} episode={episode} assets={info?.assets} config={config} scan={scan}
          jobs={jobs} drafts={drafts} onSelect={id => { setSelected(id); setSelectedResult(''); setPreviewFocus(undefined); }} onDraft={changeDraft}
          onEdit={id => { const found = drafts[id] ?? segments.find(segment => segment.id === id); if (found) setEditing(found); }}
          notify={notify} onAdd={shot => void add(shot)} onDelete={id => void remove(id)} onBind={() => setBind(true)} onRun={start}
          onProject={update} onQuickGenerate={(seg, route, opts) => void quickGenerate(seg, route, opts)}
          onBatchGenerate={(segs, route, opts) => void batchGenerate(segs, route, opts)}
          previewFocus={previewFocus} onClearPreviewFocus={() => setPreviewFocus(undefined)}
          onImportPreviewFocus={item => void importPreviewFocusAsSegment(item)}
          onPromptFocusChange={setPromptFocused} minimize={() => minimize('storyboard')}/>}
          controls={<ViewSwitch active={focus} split={splitView} change={jumpRight}
            setSplit={value => { setSplitView(value); if (value) { restore('agent'); restore('preview'); } }}>
            <div className="companion-actions" role="group" aria-label="伴生窗与素材" data-connected={Boolean(companion)}>
              <button className="toolbar-button" title={companion ? '重新贴合排版' : '呼出 Gemini 伴生窗'}
                aria-label={companion ? '重新贴合排版' : '呼出 Gemini 伴生窗'} onClick={()=>void callCompanion('open')}>
                <Globe2 size={14}/><span>{companion ? '重新贴合' : 'Gemini'}</span>
              </button>
              {project&&<button className="toolbar-button" title="打开本集资产文件夹" aria-label="打开本集资产文件夹"
                onClick={()=>void invoke('projects:openAssets',projectId,episode).catch(error=>notify(message(error),true))}>
                <FolderOpen size={14}/><span>本集资产</span>
              </button>}
              {companion&&<button className="toolbar-button" title="收起伴生窗并恢复全宽" aria-label="收起伴生窗并恢复全宽"
                onClick={()=>void callCompanion('restore')}>
                <Maximize2 size={14}/><span>恢复全宽</span>
              </button>}
            </div>
          </ViewSwitch>}
          preview={visiblePreview ? <Preview accessTick={accessTick} scan={scan} onMcp={()=>setTab('mcp')} key={projectId + ':' + episode} config={config} project={project} episode={episode} results={results} jobs={jobs} refreshTick={refreshTick} selected={selectedResult} onSelect={setSelectedResult} all={allResults} onAll={setAllResults}
          onSave={value => void confirmResult(value)} onPick={() => void setDestination()}
          onReveal={id => void invoke('result:reveal', projectId, id).catch(error => notify(message(error), true))}
          output={output || project?.mapping.episodes.find(item => item.id === episode)?.output || project?.mapping.output || ''}
          busy={saving} minimize={() => minimize('preview')} onFlag={(id, action, value) => void flagVideo(id, action, value)}
          onProject={update} onOpenHistory={() => setHistory(true)}
          onSelectRemoteVideo={handleSelectRemoteVideo} onSelectLocalVideo={handleSelectLocalVideo}
          onPermReport={report => { if (project && episode) recordPermNote(project.id + ':' + episode, report); }} notify={notify}/> : undefined}
          agent={visibleAgent ? <Suspense fallback={null}><AgentPane key={projectId + ':' + episode} config={config} scan={scan} info={info} active={activeSegment} segments={segments}
          jobs={jobs} episode={episode} projectId={projectId} initialRoute={agentRoute} minimize={() => minimize('agent')} notify={notify}
          onSegment={id => { setSelected(id || '__none__'); setSelectedResult(''); }}
          onRun={(route, segment, promptInputs) => enqueue('prompt', route, segment, { promptInputs })}
          onOpenGeminiWeb={() => void callCompanion('open')}
          onFill={(id, text) => {
            const segment = drafts[id] ?? segments.find(item => item.id === id);
            if (!segment) { notify('目标分段已不存在', true); return; }
            changeDraft({ ...segment, prompt: text }); setSelected(id); restore('storyboard'); notify('已填入镜头输入框');
          }}/></Suspense> : undefined}
        />
      </main>
    </div>
    <footer className="statusbar studio-status">
      <div className="status-left"><span><i/>本地工作区</span><span title="已启用的 API"><Cable size={13}/>{config.engines.filter(engine => engine.enabled).length} API</span>
        <button className="text-button" title={accessProblem||'检查 MCP 连接'} onClick={()=>setTab('mcp')}><Boxes size={13}/>{accessProblem?'MCP 待连接':config.servers.filter(server => server.enabled).length+' MCP'}</button></div>
      <div className="dock-slot"><WorkspaceDock hidden={minimized} active={[]} restore={module => {
        if (module === 'preview' || module === 'agent') jumpRight(module); else restore(module);
      }} status={{ storyboard: jobs.filter(job => job.state === 'running' && job.spec.action === 'split').length,
        agent: jobs.filter(job => job.state === 'running' && job.spec.action === 'prompt').length,
        preview: jobs.filter(job => job.state === 'running' && ['canvas', 'result'].includes(job.spec.action)).length }}/></div>
      <div className="footer-end"><button className="text-button footer-queue" onClick={() => setQueue(true)}>{count ? count + ' 个任务进行中' : '任务队列空闲'}</button><NetworkBadge proxy={config.proxy+JSON.stringify(config.cliPorts)} onSyncProxy={next => { void save({ proxy: next }).then(() => notify('已将工作台代理同步为 ' + next)).catch(error => notify(message(error), true)); }}/></div>
    </footer>
    <div id="studio-portals"/>
    <Toaster position="bottom-right" theme={skin?.tone ?? config.appearance.theme} richColors closeButton/>
    {tab && <Suspense fallback={null}><Settings tab={tab} onTab={setTab} onClose={() => setTab(null)} config={config} save={save}
      scan={scan} onScan={setScan} logs={logs} notify={notify} library={library} setLibrary={setLibrary} previewSkin={setPreviewSkin} appearance={applyAppearance} onGuide={() => {setTab(null);setShowGuide(true);}}/></Suspense>}
    {bind && <BindProject onBind={value => { update(value); setProjectId(value.id); }} onClose={() => setBind(false)} notify={notify}/>}
    {newEpisode && project && <NewEpisode key={project.id} project={project} config={config} scan={scan} notify={notify} close={() => setNewEpisode(false)} created={(value,id) => { update(value); setEpisode(id); setSelected(''); setSelectedResult(''); }}/>}
    {mapping && project && <EditMapping project={project} episode={episode} key={project.id} onSave={update} onClose={() => setMapping(false)} notify={notify}/>}

    {showGuide && <WorkbenchGuide
      onClose={() => setShowGuide(false)}
      onSettings={() => { setShowGuide(false); setTab('environment'); }}
      onMcp={() => { setShowGuide(false); setTab('mcp'); }}
      onBind={() => { setShowGuide(false); setBind(true); }}
      onHistory={() => { setShowGuide(false); setHistory(true); }}
    />}
    {importScript && project && <Suspense fallback={null}><ScriptImport id={project.id} cli={importsCli} options={importOptions} file={importFile} onClose={() => setImportScript(false)} onApplied={value => {
        update(value);
      }} notify={notify}/></Suspense>}
    {canvasPrompt && project && <CanvasDialog segment={canvasPrompt.segment} route={canvasPrompt.route} project={project}
      episode={episode} info={info} close={() => setCanvasPrompt(undefined)} notify={notify} onProject={update}
      confirm={async (segment, options) => {
        if (segment.prompt !== canvasPrompt.segment.prompt || JSON.stringify(segment.assets) !== JSON.stringify(canvasPrompt.segment.assets)) {
          pending.current.set(segment.id, { project: project.id, episode, value: segment });
          setDrafts(previous => ({ ...previous, [segment.id]: segment }));
          await flush(segment.id);
        }
        await enqueue('canvas', canvasPrompt.route, segment, options);
      }}/>}
    {history && <Suspense fallback={null}><RemoteHistory config={config} local={project} localEpisode={episode} updated={update} close={() => setHistory(false)} configure={() => {setHistory(false);setTab('mcp');}} notify={notify}/></Suspense>}
    {queue && <JobDrawer jobs={jobs} notify={notify} onClose={() => setQueue(false)} onReview={() => {}}
      onClearDone={() => void invoke<Job[]>('jobs:clearDone').then(setJobs).catch(error => notify(message(error), true))}/>}
    {editing && <Modal title="编辑镜头段号" onClose={() => setEditing(undefined)}><form className="dialog-body stack" onSubmit={event => {
      event.preventDefault();
      const value = editing;
      const timer = timers.current.get(value.id);
      if (timer) clearTimeout(timer);
      pending.current.set(value.id, { project: projectId, episode, value });
      void flush(value.id).then(() => setEditing(undefined)).catch(error => {
        pending.current.delete(value.id);
        notify(message(error), true);
      });
    }}><div className="form-grid">
      <Field label="镜头号"><input type="number" min={1} max={9999} required value={editing.shot}
        onChange={event => setEditing({ ...editing, shot: Number(event.target.value) })}/></Field>
      <Field label="分段号"><input type="number" min={1} max={9999} required value={editing.part}
        onChange={event => setEditing({ ...editing, part: Number(event.target.value) })}/></Field>
    </div><Field label="标题"><input maxLength={200} value={editing.title} onChange={event => setEditing({ ...editing, title: event.target.value })}/></Field>
      <div className="actions end"><button type="submit" className="primary">保存</button></div></form></Modal>}
    <AntigravityAuth/>
    {videoReview&&<VideoReview key={videoReview.id} value={videoReview} onRemember={()=>setConfig(previous=>({...previous,confirmVideo:false}))}/>}
  </div>;
}
createRoot(document.getElementById('root')!).render(<App/>);
