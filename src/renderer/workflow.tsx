import { Choice, Combo } from './combo';
import { useEffect, useRef, useState } from 'react';
import { Cable, Check, Eye, Link2, Plus, RefreshCw, ShieldAlert, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import type { CanvasLink, CanvasPermissionReport, CanvasReference, EpisodeInfo, McpVideoModel, Project, Segment, Skill, VideoGenOptions, VideoInputMode, WorkSpec } from '../shared';
import { invoke, message } from './client';
import { Field, Modal, type Notify } from './ui';
import { segmentLabel } from './production-ui';

type SkillItem = Omit<Skill, 'text'>;
type CanvasNode = Omit<CanvasReference, 'assetPath'>;
type CanvasPlan = { references: CanvasReference[]; unmatched: string[]; nodes: CanvasNode[] };

type ModelCatalog = { models: string[]; items?: { id: string; label: string }[]; source: string };
const catalogCache = new Map<string, ModelCatalog>();
const loadedAt = new Map<string,number>();
const catalogRequests = new Map<string,Promise<ModelCatalog>>();
function cliCatalog(route:string){
  const active=catalogRequests.get(route);
  if(active)return active;
  const request=invoke<ModelCatalog>('models:list',route).then(result=>{
    if(catalogRequests.get(route)===request){
      const last=catalogCache.get(route);
      if(last && !last.source.includes('回退') && result.source.includes('回退'))
        result={...last,source:'上次成功目录 · 暂时离线'};
      catalogCache.set(route,result);
      loadedAt.set(route,Date.now());
      window.dispatchEvent(new CustomEvent('catalog-loaded',{detail:route}));
    }
    return result;
  }).finally(()=>{if(catalogRequests.get(route)===request)catalogRequests.delete(route);});
  catalogRequests.set(route,request);
  return request;
}
window.addEventListener('cli-version',ev=>{
  const route=(ev as CustomEvent<string>).detail;
  catalogRequests.delete(route);
  catalogCache.delete(route);
  loadedAt.delete(route);
  window.dispatchEvent(new CustomEvent('catalog-expired',{detail:route}));
});
const CUSTOM_MODEL = '__custom__';

export function ModelChooser({ route, model, setModel, engine, label = '模型' }: {
  route: string; model: string; setModel(value: string): void; engine?: import('../shared').Engine; label?: string;
}) {
  const [catalog, setCatalog] = useState<ModelCatalog | undefined>(() => route ? catalogCache.get(route) : undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [customMode, setCustomMode] = useState(false);

  const serial=useRef(0);
  const timer=useRef<number|undefined>(undefined);
  async function get(force = false) {
    if (!route) return;
    window.clearTimeout(timer.current);
    const token=++serial.current;
    if (!force && !engine && catalogCache.has(route)&&Date.now()-(loadedAt.get(route)??0)<300000) {
      setCatalog(catalogCache.get(route));
      return;
    }
    setBusy(true); setError('');
    try {
      const result = await (engine?invoke<ModelCatalog>('models:list', route, engine):cliCatalog(route));
      if(token!==serial.current)return;
      setCatalog(result);
      window.dispatchEvent(new Event('model-budget-discovered'));
    } catch (cause) { if(token===serial.current)setError(message(cause)); }
    finally { if(token===serial.current)setBusy(false); }
  }

  useEffect(()=>{
    if(engine||!route)return;
    const loaded=(e:Event)=>{if((e as CustomEvent).detail===route)setCatalog(catalogCache.get(route));};
    const reload=(e:Event)=>{if((e as CustomEvent).detail===route){setCatalog(undefined);void get(true);}};
    const focus=()=>{if((route==='codex'||route==='antigravity')&&Date.now()-(loadedAt.get(route)??0)>2000)void get(true);};
    window.addEventListener('catalog-loaded',loaded);
    window.addEventListener('catalog-expired',reload);
    window.addEventListener('focus',focus);
    return ()=>{window.removeEventListener('catalog-loaded',loaded);window.removeEventListener('catalog-expired',reload);window.removeEventListener('focus',focus);};
  },[route,!!engine]);
  useEffect(() => {
    serial.current++;
    setBusy(false);
    setCatalog(engine?undefined:catalogCache.get(route));
    setError('');
    if (!route) { setCatalog(undefined); return; }
    // A picker opened after a CLI upgrade must not reuse a stale directory.
    if (engine) {
      const presets = engine.presetModels ?? [];
      const isLocal = /^https?:\/\/(?:127\.|localhost|\[::1\])/i.test(engine.baseUrl.trim());
      if (!engine.key.trim() && !isLocal) {
        setCatalog(presets.length ? {
          models: presets,
          items: presets.map(id => ({ id, label: id })),
          source: `推荐模型预设 · ${presets.length} 个（填入 API Key 后自动读取目录）`,
        } : undefined);
        return;
      }
      if (engine.baseUrl.trim())timer.current=window.setTimeout(()=>void get(false),850);
      return ()=>{serial.current++;window.clearTimeout(timer.current);};
    }
    void get(false);
  }, [route, engine?.providerId, engine?.protocol,engine?.baseUrl,engine?.key,engine?.network]);

  const items = catalog?.items ?? (catalog?.models ?? []).map(id => ({ id, label: id }));
  const listed = !model || items.some(item => item.id === model);
  const comboValue = customMode ? CUSTOM_MODEL : model;

  return <div className="stack model-picker">
    <Field label={label} hint={catalog?.source ?? (busy ? '正在读取可用模型…' : '自动读取该 CLI / API 的全部可选模型')}>
      <div className="field-inline">
        <Combo aria-label={label} value={comboValue} onValueChange={value => {
          if (value === CUSTOM_MODEL) { setCustomMode(true); return; }
          setCustomMode(false);
          setModel(value);
        }}>
          <Choice value="">引擎默认模型</Choice>
          {!listed && model && <Choice value={model}>{model}（当前配置）</Choice>}
          {items.map(item => <Choice value={item.id} key={item.id}>{item.label === item.id ? item.id : item.label + ' · ' + item.id}</Choice>)}
          <Choice value={CUSTOM_MODEL}>手动输入其他模型名…</Choice>
        </Combo>
        <button type="button" disabled={!route || busy} onClick={() => void get(true)}><RefreshCw size={14}/>{busy ? '读取中' : '刷新模型'}</button>
      </div>
    </Field>
    {(customMode || (!items.length && !busy)) && <input maxLength={160} value={model} onChange={e => setModel(e.target.value)} placeholder="手动输入模型 ID（留空则使用默认）"/>}
    {error && <small role="status">{error}</small>}
  </div>;
}

export function SkillManager({ projectId, close, notify, onChange }: { projectId?: string; close(): void; notify: Notify; onChange(values: SkillItem[]): void }) {
  const [items, setItems] = useState<SkillItem[]>([]);
  const task = (channel: string, ...args: unknown[]) => {
    void invoke<SkillItem[]>(channel, ...args).then(values => { setItems(values); onChange(values); })
      .catch(error => notify(message(error), true));
  };
  useEffect(() => task('skills:list', projectId), [projectId]);
  return <Modal title="本地 Skill 管理" onClose={close}><div className="dialog-body stack">
    <div className="actions wrap"><button className="primary" onClick={() => task('skills:import', projectId)}><Plus size={15}/>导入规则文件</button>
      {projectId && <button onClick={() => task('skills:syncProject', projectId)}>同步工程内 Skill</button>}</div>
    {items.map(skill => <div className="settings-card section-heading" key={skill.id}>
      <label className="check"><input type="checkbox" checked={skill.enabled} onChange={e => task('skills:set', skill.id, e.target.checked, projectId)}/>{skill.name}{skill.source && <small title={skill.source}>工程</small>}</label>
      <button aria-label={'移除 Skill ' + skill.name} className="icon-button" onClick={() => task('skills:remove', skill.id, projectId)}><Trash2 size={14}/></button>
    </div>)}
    {!items.length && <p className="muted">可导入 Markdown 或纯文本制作规则。</p>}
  </div></Modal>;
}

const inputModes: { id: VideoInputMode; label: string }[] = [
  { id: 'multimodal', label: '多模态参考（Seedance 2.5 推荐）' },
  { id: 'reference', label: '参考图生视频' },
  { id: 'first_frame', label: '首帧图生视频' },
  { id: 'first_last', label: '首尾帧生视频' },
  { id: 'text', label: '纯文生视频' },
];

const formatDuration = (value: string) => value === '-1' ? '智能时长（自动）' : value + ' 秒';
const formatAspect = (value: string) => value === 'adaptive' ? '自适应（adaptive）' : value;

function loadSavedPrefs(project: Project): VideoGenOptions {
  if (project.videoPrefs && Object.keys(project.videoPrefs).length) return project.videoPrefs;
  for (const key of ['videoPrefs:' + project.id, 'videoPrefs:global']) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) return JSON.parse(raw) as VideoGenOptions;
    } catch { /* ignore */ }
  }
  return {};
}

export function CanvasDialog({ segment, route, project, episode, info, close, notify, onProject, confirm }: {
  segment: Segment; route: string; project: Project; episode: string; info?: EpisodeInfo; close(): void; notify: Notify;
  onProject(project: Project): void;
  confirm(segment: Segment, options: Pick<WorkSpec, 'references' | 'videoOptions'>): Promise<void>;
}) {
  const initial = segment.assets;
  const savedBindings = project.bindings?.[route + ':' + episode] ?? [];
  const savedPrefs = loadSavedPrefs(project);
  const [plan, setPlan] = useState<CanvasPlan>();
  const [prompt, setPrompt] = useState(segment.prompt);
  const [refs, setRefs] = useState<CanvasReference[]>(savedBindings);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  // DramaTV native MCP state
  const [mcpStatus, setMcpStatus] = useState<{ connected: boolean; native: boolean; toolCount: number }>();
  const [remoteProjects, setRemoteProjects] = useState<{ projectId: number; title: string; category: 'personal' | 'team' }[]>([]);
  const [remoteCanvases, setRemoteCanvases] = useState<{ canvasId: number; title: string }[]>([]);
  const [canvasAssets, setCanvasAssets] = useState<{ id: string; title: string; type: string; mediaType: 'image' | 'audio' | 'video'; status: string; mediaUrl: string; thumbnailUrl: string }[]>([]);
  const [pickedRemoteIds, setPickedRemoteIds] = useState<string[]>([]);
  const [loadingAssets, setLoadingAssets] = useState(false);
  const [permission, setPermission] = useState<CanvasPermissionReport>();
  const [checkingPerm, setCheckingPerm] = useState(false);
  const [pickProjectId, setPickProjectId] = useState<string>('');
  const [pickCanvasId, setPickCanvasId] = useState<string>('');
  const [pickingCanvas, setPickingCanvas] = useState(false);

  const link = project.canvasLinks?.[episode];
  const isLinked = !!link && link.serverId === route;
  const [inputMode, setInputMode] = useState<VideoInputMode>(() => savedPrefs.inputMode ?? (initial.length ? 'multimodal' : 'text'));
  const [models, setModels] = useState<McpVideoModel[]>([]);
  const [modelCode, setModelCode] = useState(() => savedPrefs.model ?? '');
  const [aspectRatio, setAspectRatio] = useState(() => savedPrefs.aspectRatio ?? '');
  const [resolution, setResolution] = useState(() => savedPrefs.resolution ?? '');
  const [duration, setDuration] = useState(() => savedPrefs.duration ?? '');
  const [negativePrompt, setNegativePrompt] = useState(() => savedPrefs.negativePrompt ?? '');
  const [generateAudio, setGenerateAudio] = useState(() => savedPrefs.generateAudio ?? true);
  const [submitNow, setSubmitNow] = useState(() => savedPrefs.submit ?? true);
  const [loadingModels, setLoadingModels] = useState(false);
  const saveTimer = useRef<number>(0);

  function persistPrefs(next: VideoGenOptions) {
    try {
      localStorage.setItem('videoPrefs:' + project.id, JSON.stringify(next));
      localStorage.setItem('videoPrefs:global', JSON.stringify(next));
    } catch { /* ignore */ }
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      void invoke<Project>('projects:saveVideoPrefs', project.id, next).then(onProject).catch(() => {});
    }, 350);
  }
  useEffect(() => () => window.clearTimeout(saveTimer.current), []);

  function updatePref(patch: Partial<VideoGenOptions>) {
    const next: VideoGenOptions = {
      model: patch.model ?? modelCode,
      inputMode: patch.inputMode ?? inputMode,
      aspectRatio: patch.aspectRatio ?? aspectRatio,
      resolution: patch.resolution ?? resolution,
      duration: patch.duration ?? duration,
      negativePrompt: patch.negativePrompt ?? negativePrompt,
      generateAudio: patch.generateAudio ?? generateAudio,
      submit: patch.submit ?? submitNow,
    };
    if (patch.model !== undefined) setModelCode(patch.model);
    if (patch.inputMode !== undefined) setInputMode(patch.inputMode);
    if (patch.aspectRatio !== undefined) setAspectRatio(patch.aspectRatio);
    if (patch.resolution !== undefined) setResolution(patch.resolution);
    if (patch.duration !== undefined) setDuration(patch.duration);
    if (patch.negativePrompt !== undefined) setNegativePrompt(patch.negativePrompt);
    if (patch.generateAudio !== undefined) setGenerateAudio(patch.generateAudio);
    if (patch.submit !== undefined) setSubmitNow(patch.submit);
    persistPrefs(next);
  }

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const status = await invoke<{ connected: boolean; native: boolean; toolCount: number }>('dramatv:status', route);
        if (!live) return;
        setMcpStatus(status);
        if (status.native) {
          if (!isLinked) {
            const resolved = await invoke<{ link: CanvasLink | null; project: Project }>('dramatv:resolveEpisode', project.id, episode, route).catch(() => null);
            if (live && resolved?.link) onProject(resolved.project);
          }
        } else {
          const value = await invoke<CanvasPlan>('canvas:draft', project.id, episode, route, { ...segment, assets: initial });
          if (live) { setPlan(value); setRefs(value.references); }
        }
      } catch (cause) { if (live) setError(message(cause)); }
      finally { if (live) setBusy(false); }
    })();
    return () => { live = false; };
  }, [route, project.id, episode]);

  useEffect(() => {
    if (!mcpStatus?.native || !isLinked) return;
    let live = true;
    setLoadingModels(true);
    invoke<{ linked: boolean; models: McpVideoModel[] }>('dramatv:models', route, project.id, episode, inputMode)
      .then(result => {
        if (!live) return;
        setModels(result.models);
        const selected = result.models.find(m => m.modelCode === modelCode) ?? result.models[0];
        if (selected) {
          const nextAspect = aspectRatio && selected.aspectRatios.includes(aspectRatio) ? aspectRatio : (selected.defaultAspectRatio ?? selected.aspectRatios[0] ?? '');
          const nextRes = resolution && selected.resolutions.includes(resolution) ? resolution : (selected.defaultResolution ?? selected.resolutions[0] ?? '');
          const nextDur = duration && selected.durations.includes(duration) ? duration : (selected.defaultDuration ?? selected.durations[0] ?? '');
          setModelCode(selected.modelCode);
          setAspectRatio(nextAspect);
          setResolution(nextRes);
          setDuration(nextDur);
        }
      })
      .catch(cause => { if (live) setError(message(cause)); })
      .finally(() => { if (live) setLoadingModels(false); });
    return () => { live = false; };
  }, [mcpStatus?.native, isLinked, link?.canvasId, inputMode, route]);

  useEffect(() => {
    if (!mcpStatus?.native || !isLinked) { setCanvasAssets([]); return; }
    let live = true;
    setLoadingAssets(true);
    invoke<{ linked: boolean; assets: typeof canvasAssets; project: Project }>('dramatv:canvasAssets', project.id, episode, route)
      .then(res => {
        if (!live) return;
        setCanvasAssets(res.assets);
        const norm = (s: string) => s.replaceAll('\\', '/').split('/').pop()!.normalize('NFKC').trim().toLowerCase().replace(/\.(png|jpe?g|webp|gif|bmp|avif|wav|mp3|aac|m4a|flac|mp4|mov|webm)$/i, '').trim();
        setRefs(prev => {
          const next = [...prev.filter(item => !item.canvasId || item.canvasId === link?.canvasId)];
          for (const file of initial) {
            if (next.some(item => item.assetPath === file && res.assets.some(a => a.id === item.id))) continue;
            const local = info?.assets.find(item => item.path === file);
            if (!local || local.kind === 'note') continue;
            const target = norm(local.name);
            const hits = res.assets.filter(a => (local.kind === 'audio' ? a.mediaType === 'audio' : a.mediaType === 'image') && norm(a.title) === target);
            if (hits.length >= 1) {
              const hit = hits.find(a => a.mediaUrl) ?? hits[0];
              const idx = next.findIndex(item => item.assetPath === file);
              const bound: CanvasReference = { assetPath: file, id: hit.id, name: hit.title || local.name, link: hit.mediaUrl || hit.id, canvasId: link?.canvasId, mediaType: hit.mediaType };
              if (idx >= 0) next[idx] = bound; else next.push(bound);
            }
          }
          return next;
        });
      })
      .catch(() => {})
      .finally(() => { if (live) setLoadingAssets(false); });
    return () => { live = false; };
  }, [mcpStatus?.native, isLinked, link?.canvasId, route, project.id, episode]);

  useEffect(() => {
    if (!mcpStatus?.native || !isLinked) { setPermission(undefined); return; }
    let live = true;
    setCheckingPerm(true);
    invoke<CanvasPermissionReport>('dramatv:checkPermission', route, project.id, episode)
      .then(report => {
        if (!live) return;
        setPermission(report);
        if (report.project) onProject(report.project);
      })
      .catch(() => {})
      .finally(() => { if (live) setCheckingPerm(false); });
    return () => { live = false; };
  }, [mcpStatus?.native, isLinked, link?.canvasId, route, project.id, episode]);

  async function recheckPermission() {
    if (!mcpStatus?.native || !isLinked) return;
    setCheckingPerm(true);
    try {
      const report = await invoke<CanvasPermissionReport>('dramatv:checkPermission', route, project.id, episode, true);
      setPermission(report);
      if (report.project) onProject(report.project);
      notify(report.label, report.access === 'readonly');
    } catch (cause) { setError(message(cause)); }
    finally { setCheckingPerm(false); }
  }

  const effectiveAccess = permission?.access ?? link?.access ?? 'unknown';
  const isReadOnlyCanvas = mcpStatus?.native && effectiveAccess === 'readonly';

  const currentModel = models.find(m => m.modelCode === modelCode);
  function changeModel(code: string) {
    const chosen = models.find(m => m.modelCode === code);
    if (!chosen) { updatePref({ model: code }); return; }
    updatePref({
      model: code,
      aspectRatio: aspectRatio && chosen.aspectRatios.includes(aspectRatio) ? aspectRatio : (chosen.defaultAspectRatio ?? chosen.aspectRatios[0] ?? ''),
      resolution: resolution && chosen.resolutions.includes(resolution) ? resolution : (chosen.defaultResolution ?? chosen.resolutions[0] ?? ''),
      duration: duration && chosen.durations.includes(duration) ? duration : (chosen.defaultDuration ?? chosen.durations[0] ?? ''),
    });
  }

  async function loadRemoteProjects() {
    setPickingCanvas(true); setError('');
    try {
      const list = await invoke<{ projectId: number; title: string; category: 'personal' | 'team' }[]>('dramatv:projects', route);
      setRemoteProjects(list);
      if (list[0]) {
        const firstId = String(list[0].projectId);
        setPickProjectId(firstId);
        const canvases = await invoke<{ canvasId: number; title: string }[]>('dramatv:canvases', route, list[0].projectId);
        setRemoteCanvases(canvases);
        setPickCanvasId(canvases[0] ? String(canvases[0].canvasId) : '');
      }
    } catch (cause) { setError(message(cause)); }
  }
  async function selectRemoteProject(pid: string) {
    setPickProjectId(pid); setPickCanvasId(''); setRemoteCanvases([]);
    if (!pid) return;
    try {
      const canvases = await invoke<{ canvasId: number; title: string }[]>('dramatv:canvases', route, Number(pid));
      setRemoteCanvases(canvases);
      setPickCanvasId(canvases[0] ? String(canvases[0].canvasId) : '');
    } catch (cause) { setError(message(cause)); }
  }
  async function bindCanvas() {
    const p = remoteProjects.find(item => String(item.projectId) === pickProjectId);
    const c = remoteCanvases.find(item => String(item.canvasId) === pickCanvasId);
    if (!p || !c) return;
    setBusy(true);
    try {
      const payload: CanvasLink = { serverId: route, projectId: p.projectId, projectTitle: p.title, canvasId: c.canvasId, canvasTitle: c.title, category: p.category };
      onProject(await invoke<Project>('dramatv:linkCanvas', project.id, episode, payload));
      setPickingCanvas(false);
      notify('已为 ' + episode + ' 关联画布：' + c.title);
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }
  async function autoLinkAllEpisodes() {
    const p = remoteProjects.find(item => String(item.projectId) === pickProjectId);
    if (!p) return;
    setBusy(true);
    try {
      const res = await invoke<{ project: Project; matched: number; skippedManual?: number; ambiguousCount?: number; totalRemote: number }>('dramatv:autoLinkProject', project.id, route, p.projectId, p.title, p.category, false);
      onProject(res.project);
      setPickingCanvas(false);
      const extras = [
        res.skippedManual ? '保留已有手工绑定 ' + res.skippedManual + ' 集' : '',
        res.ambiguousCount ? '跳过重复集号歧义 ' + res.ambiguousCount + ' 集' : '',
      ].filter(Boolean).join(' · ');
      notify('已自动匹配 ' + res.matched + ' 个分集画布' + (extras ? '（' + extras + '）' : ''));
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }

  // Compute DramaTV multimodal @[图片N] / @[音频N] labels in exact sourceNodeIds order and detect duplicate node collisions (#05)
  const mentionLabels = new Map<string, string>();
  const remoteMentionLabels = new Map<string, string>();
  const matchedNodeIds = new Set<string>();
  const duplicateNodeWarnings: string[] = [];
  let imgIdx = 0, audIdx = 0;
  for (const file of initial) {
    const asset = info?.assets.find(item => item.path === file);
    if (!asset || asset.kind === 'note') continue;
    const matchedRef = refs.find(item => item.assetPath === file);
    if (matchedRef?.id) {
      if (matchedNodeIds.has(matchedRef.id)) duplicateNodeWarnings.push(asset.name);
      matchedNodeIds.add(matchedRef.id);
    }
    if (asset.kind === 'audio') mentionLabels.set(file, '@[音频' + (++audIdx) + ']');
    else mentionLabels.set(file, '@[图片' + (++imgIdx) + ']');
  }
  const extraCanvasAssets = canvasAssets.filter(item => !matchedNodeIds.has(item.id));
  for (const rid of pickedRemoteIds) {
    const asset = extraCanvasAssets.find(item => item.id === rid);
    if (!asset) continue;
    if (asset.mediaType === 'audio') remoteMentionLabels.set(rid, '@[音频' + (++audIdx) + ']');
    else remoteMentionLabels.set(rid, '@[图片' + (++imgIdx) + ']');
  }

  async function generate() {
    setBusy(true);
    try {
      if (refs.length && !mcpStatus?.native) await invoke('canvas:bindings', project.id, episode, route, refs);
      const remoteRefs: CanvasReference[] = pickedRemoteIds.flatMap(rid => {
        const item = extraCanvasAssets.find(a => a.id === rid);
        if (!item) return [];
        return [{ assetPath: 'remote:' + item.id, id: item.id, name: item.title, link: item.mediaUrl || item.id, canvasId: link?.canvasId, mediaType: item.mediaType }];
      });
      const activeLocalRefs = refs.filter(r => initial.includes(r.assetPath));
      const finalRefs = [...activeLocalRefs, ...remoteRefs];
      const videoOptions: VideoGenOptions | undefined = mcpStatus?.native ? {
        model: modelCode || undefined,
        inputMode,
        aspectRatio: aspectRatio || undefined,
        resolution: resolution || undefined,
        duration: duration || undefined,
        negativePrompt: negativePrompt.trim() || undefined,
        generateAudio: currentModel?.supportsAudio ? generateAudio : undefined,
        submit: submitNow,
      } : undefined;
      if (videoOptions) persistPrefs(videoOptions);
      await confirm({ ...segment, prompt, assets: initial }, { references: finalRefs, videoOptions });
      close(); notify(submitNow ? '已加入生成队列' : '已加入草稿创建队列');
    } catch (cause) { setError(message(cause)); } finally { setBusy(false); }
  }

  return <Modal title={segmentLabel(segment) + ' · 视频输入框'} onClose={close} wide
    busy={busy} busyMessage="正在与画布 MCP 通信或提交生成任务"
    onBackground={() => { notify('任务仍在后台执行，可在任务队列查看进度'); close(); }}>
    <div className="dialog-body stack">
      <div className="section-heading">
        <span className={'status ' + (mcpStatus?.connected ? 'ready' : '')}>
          {mcpStatus?.connected ? ('MCP 已连通 · ' + mcpStatus.toolCount + ' 个工具就绪' + (mcpStatus.native ? '（原生适配）' : '')) : (busy ? '正在检测 MCP 连通状态…' : 'MCP 未连通')}
        </span>
        {mcpStatus?.native && <button type="button" onClick={() => void loadRemoteProjects()}><Link2 size={13}/>{isLinked ? '更换 / 自动匹配画布' : '关联本集画布'}</button>}
      </div>

      {mcpStatus?.native && isLinked && <div className="settings-card stack">
        <div className="section-heading">
          <span>当前画布：<strong>{link.projectTitle}</strong> → <strong>{link.canvasTitle}</strong>（Canvas #{link.canvasId}）</span>
          <div className="actions">
            <span className={'status ' + (effectiveAccess === 'write' ? 'ready' : '')}
              style={effectiveAccess === 'readonly' ? { color: '#e67e22', borderColor: '#e67e22' } : undefined}>
              {checkingPerm ? '检测权限中…'
                : effectiveAccess === 'write' ? <><ShieldCheck size={12}/> 可操控</>
                : effectiveAccess === 'readonly' ? <><Eye size={12}/> 仅观察（只读）</>
                : '可观察 · 待核验操控权'}
            </span>
            <button type="button" className="text-button" disabled={checkingPerm} onClick={() => void recheckPermission()}>
              <RefreshCw size={12}/>刷新权限
            </button>
          </div>
        </div>
        {(permission?.reason || link.accessReason) && <small className="muted">
          {permission?.reason ?? link.accessReason}
          {permission?.stats && <> · 画布概览：{permission.stats.nodeCount ?? 0} 节点{typeof permission.stats.videoCount === 'number' ? ' / ' + permission.stats.videoCount + ' 视频' : ''}{typeof permission.stats.groupCount === 'number' ? ' / ' + permission.stats.groupCount + ' 分组' : ''}{permission.stats.lockedGroupCount ? '（含 ' + permission.stats.lockedGroupCount + ' 个锁定分组）' : ''}</>}
        </small>}
        {isReadOnlyCanvas && <p className="feedback" role="alert">
          <ShieldAlert size={14}/> 当前账号对该画布仅有观察权限，无法上传素材或创建视频窗口。你仍可在右侧「视频预览 → 网站本集片段」免费观看成片；若管理员已开通编辑权限，请点击上方「刷新权限」。
        </p>}
      </div>}

      {mcpStatus?.native && (pickingCanvas || !isLinked) && <div className="settings-card stack">
        <h4>为 {episode} 选择 DramaTV 项目与分集画布</h4>
        {!remoteProjects.length ? <button className="primary" onClick={() => void loadRemoteProjects()}>拉取我的个人与团队项目</button> : <>
          <div className="form-grid">
            <Field label="远端项目"><Combo value={pickProjectId} onValueChange={v => void selectRemoteProject(v)}>
              {remoteProjects.map(p => <Choice key={p.category + ':' + p.projectId} value={String(p.projectId)}>[{p.category === 'team' ? '团队' : '个人'}] {p.title}</Choice>)}
            </Combo></Field>
            <Field label="分集 / 画布"><Combo value={pickCanvasId} onValueChange={setPickCanvasId}>
              {remoteCanvases.map(c => <Choice key={c.canvasId} value={String(c.canvasId)}>{c.title} (#{c.canvasId})</Choice>)}
            </Combo></Field>
          </div>
          <div className="actions wrap end">
            <button type="button" disabled={!pickProjectId || busy} onClick={() => void autoLinkAllEpisodes()}><Sparkles size={13}/>一键自动匹配全部分集画布</button>
            <button className="primary" disabled={!pickCanvasId || busy} onClick={() => void bindCanvas()}>仅关联到 {episode}</button>
          </div>
        </>}
      </div>}

      <Field label="视频提示词"><textarea rows={5} className="prompt-text" maxLength={30000} value={prompt} onChange={e => setPrompt(e.target.value)}/></Field>

      {mcpStatus?.native && isLinked && <div className="settings-card stack">
        <div className="section-heading">
          <h3>生视频参数（自动记住为本项目默认）</h3>
          <small>{loadingModels ? '读取模型合同中…' : '✓ 修改后自动保存，下次打开直接复用'}</small>
        </div>
        <div className="form-grid">
          <Field label="输入模式"><Combo value={inputMode} onValueChange={v => updatePref({ inputMode: v as VideoInputMode })}>
            {inputModes.map(m => <Choice key={m.id} value={m.id}>{m.label}</Choice>)}
          </Combo></Field>
          <Field label="生视频模型"><Combo value={modelCode} onValueChange={changeModel}>
            {!models.length && <Choice value="">{loadingModels ? '加载中…' : '暂无可用模型'}</Choice>}
            {models.map(m => <Choice key={m.modelCode} value={m.modelCode}>{m.name}{m.durationRange ? ' (' + m.durationRange + 's)' : ''}</Choice>)}
          </Combo></Field>
        </div>
        <div className="form-grid">
          {!!currentModel?.aspectRatios.length && <Field label="画幅比例"><Combo value={aspectRatio} onValueChange={v => updatePref({ aspectRatio: v })}>
            {currentModel.aspectRatios.map(r => <Choice key={r} value={r}>{formatAspect(r)}</Choice>)}
          </Combo></Field>}
          {!!currentModel?.durations.length && <Field label="视频时长"><Combo value={duration} onValueChange={v => updatePref({ duration: v })}>
            {currentModel.durations.map(d => <Choice key={d} value={d}>{formatDuration(d)}</Choice>)}
          </Combo></Field>}
          {!!currentModel?.resolutions.length && <Field label="分辨率"><Combo value={resolution} onValueChange={v => updatePref({ resolution: v })}>
            {currentModel.resolutions.map(r => <Choice key={r} value={r}>{r}</Choice>)}
          </Combo></Field>}
        </div>
        <Field label="负向提示词（可选，自动记住）"><input value={negativePrompt} placeholder="扭曲五官、畸形肢体、画面闪烁、水印等" onChange={e => updatePref({ negativePrompt: e.target.value })}/></Field>
        <div className="actions wrap">
          {currentModel?.supportsAudio && <label className="check"><input type="checkbox" checked={generateAudio} onChange={e => updatePref({ generateAudio: e.target.checked })}/>生成伴音 / 音轨</label>}
          <label className="check"><input type="checkbox" checked={submitNow} onChange={e => updatePref({ submit: e.target.checked })}/>立即提交生成（取消勾选则仅在画布建节点不扣费）</label>
        </div>
      </div>}

      <div className="section-heading">
        <h3><Cable size={15}/>连线到新视频窗口的资产（本地 {initial.length} + 画布已有 {pickedRemoteIds.length}）</h3>
        {mcpStatus?.native && isLinked && <small>{loadingAssets ? '正在拉取本集画布已有资产…' : '每次提交都会在「' + link.canvasTitle + '」新建视频窗口并连线'}</small>}
      </div>
      {error && <p className="feedback" role="alert">{error}</p>}
      {duplicateNodeWarnings.length > 0 && <p className="feedback" role="alert">警告：多个本地素材绑定了同一个画布节点（{duplicateNodeWarnings.join('、')}），提交将被拦截以防 @ 编号错位。</p>}
      {initial.map(file => {
        const ref = refs.find(item => item.assetPath === file);
        const asset = info?.assets.find(item => item.path === file);
        const mention = inputMode === 'multimodal' ? mentionLabels.get(file) : undefined;
        return <div className="settings-card section-heading" key={file}>
          <span>{mention && <strong style={{ marginRight: 6 }}>{mention}</strong>}{asset?.name ?? file}</span>
          <div className="actions">
            {mention && <button type="button" className="text-button" onClick={() => setPrompt(prev => (prev ? prev + ' ' : '') + mention)}>插入 {mention}</button>}
            {mcpStatus?.native ? <small>{ref ? <><Check size={12}/> 已在本集画布 · 直接连线</> : '将自动导入本集画布并连线'}</small>
              : plan?.nodes.length ? <Combo aria-label={'匹配画布资产 ' + (asset?.name ?? file)} value={ref?.id ?? ''} onValueChange={value => {
                const node = plan.nodes.find(item => item.id === value);
                setRefs([...refs.filter(item => item.assetPath !== file), ...(node ? [{ ...node, assetPath: file }] : [])]);
              }}><Choice value="">上传本地资产</Choice>{plan.nodes.map(node => <Choice key={node.id} value={node.id}>{node.name}</Choice>)}</Combo>
              : <small>{ref ? ref.name : '使用本地资产'}</small>}
          </div>
        </div>;
      })}
      {mcpStatus?.native && isLinked && extraCanvasAssets.length > 0 && <div className="settings-card stack">
        <div className="section-heading">
          <h4>本集画布已上传的其他素材（{extraCanvasAssets.length} 项）</h4>
          <small>勾选后直接连线到新视频窗口，无需重复上传</small>
        </div>
        <div className="stack" style={{ maxHeight: 160, overflowY: 'auto' }}>
          {extraCanvasAssets.map(item => {
            const checked = pickedRemoteIds.includes(item.id);
            const mention = inputMode === 'multimodal' ? remoteMentionLabels.get(item.id) : undefined;
            return <div className="section-heading" key={item.id}>
              <label className="check">
                <input type="checkbox" checked={checked} onChange={e => setPickedRemoteIds(prev => e.target.checked ? [...prev, item.id] : prev.filter(id => id !== item.id))}/>
                {mention && <strong style={{ marginRight: 4 }}>{mention}</strong>}
                <span>[{item.mediaType === 'audio' ? '音频' : '图片'}] {item.title}</span>
              </label>
              {mention && <button type="button" className="text-button" onClick={() => setPrompt(prev => (prev ? prev + ' ' : '') + mention)}>插入 {mention}</button>}
            </div>;
          })}
        </div>
      </div>}
      <div className="actions end"><button onClick={close}>取消</button>
        <button className="primary" disabled={busy || !prompt.trim() || (mcpStatus?.native && (!isLinked || isReadOnlyCanvas))} onClick={event => {if(event.isTrusted)void generate();}}>
          {isReadOnlyCanvas ? '仅观察权限（不可提交）' : submitNow ? '新建视频窗口并生成' : '新建视频窗口并连线（不扣费）'}
        </button></div>
    </div>
  </Modal>;
}
