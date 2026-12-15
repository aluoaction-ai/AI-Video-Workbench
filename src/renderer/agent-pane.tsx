import { Choice, Combo } from './combo';
import * as Popover from '@radix-ui/react-popover';
import { useCallback,useEffect,useMemo,useRef,useState,type ClipboardEvent,type FormEvent } from 'react';
import { BookOpen, ChevronDown, Cpu, ExternalLink, Globe2, Headphones, Image, Lock, Plus, RefreshCw, Send, SlidersHorizontal, Sparkles, Square } from 'lucide-react';
import { contextBudget, estimateTokens, type ContextBudget, type AgentFile,type Effort,type Asset, type Config, type EpisodeInfo, type EpisodeSession, type Job, type MemorySummary, type PromptInputs, type Scan, type Segment, type Skill } from '../shared';
import { invoke, message } from './client';
import { segmentLabel } from './production-ui';
import { Field, Modal, routeOptions, type Notify } from './ui';
import { FileBar } from './agent-file-bar';
import { LiveChat,StoppedChat,TurnCard } from './rich-chat';
import { ModelChooser, SkillManager } from './workflow';
import { HelpTip } from './guide-modal';

const sections: Record<keyof MemorySummary, string> = {
  style: '本集已定风格', characters: '角色与资产细节', revisions: '历史修改', openQuestions: '待确认事项',
};
type SkillItem = Omit<Skill, 'text'>;
type Mode = 'inputs' | 'assets' | 'memory' | 'clear' | 'skills';
let lastEpisodeScope = '';
const formatTokens = (n: number) => n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(n);

function Thumbnail({ asset, locked }: { asset: Asset; locked?: boolean }) {
  return <>{asset.kind === 'image' ? <img className="chip-thumb" src={asset.thumb??asset.url} alt="" loading="lazy" decoding="async"/> :
    <span className="chip-thumb chip-glyph"><Headphones size={13}/></span>}<span>{asset.name}</span>{locked && <Lock size={11}/>}</>;
}

export function AgentPane({ config, scan, info, segments, active, jobs, projectId, episode, initialRoute, minimize, notify, onRun, onFill, onSegment, onOpenGeminiWeb }: {
  config: Config; scan: Scan; info?: EpisodeInfo; segments: Segment[]; active?: Segment; jobs: Job[];
  projectId: string; episode: string; initialRoute: string; minimize(): void; notify: Notify;
  onRun(route: string, segment: Segment | undefined, options: PromptInputs): Promise<Job>;
  onFill(id: string, text: string): void; onSegment(id: string): void; onOpenGeminiWeb?: () => void;
}) {
  const [session, setSession] = useState<EpisodeSession>();
  const [route, setRoute] = useState(initialRoute);
  const [model, setModel] = useState('');
  const [effort,setEffort]=useState<Effort|''>('');
  const [dragging,setDragging]=useState(false);
  const [attachments, setAttachments] = useState<string[]>();
  const [script, setScript] = useState<PromptInputs['script']>('episode');
  const [autoResetEpisode, setAutoResetEpisode] = useState(() => localStorage.getItem('autoResetEpisodeContext') !== '0');
  const [excerpt, setExcerpt] = useState('');
  const draftKey = 'agent-draft:' + projectId + ':' + episode;
  const [instructions, setInstructions] = useState(() => sessionStorage.getItem(draftKey) ?? '');
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [skillIds, setSkillIds] = useState<string[]>([]);
  const [usage, setUsage] = useState<{key:string; tokens:number; budget:ContextBudget; unavailable?:boolean}>();
  const [modelRefresh, refreshModel] = useState(0);
  const [resendImages, setResendImages] = useState(false);
  const [mode, setMode] = useState<Mode>();
  const [summary, setSummary] = useState<MemorySummary>();
  const [assetQuery, setAssetQuery] = useState('');
  const [busy, setBusy] = useState<'send' | 'compress' | 'write'>();
  const attachmentKey='agent-files:'+projectId+':'+episode;
  const [extra,setExtra]=useState<AgentFile[]>(()=>{
    try{return JSON.parse(sessionStorage.getItem(attachmentKey)??'[]');}catch{return [];}
  });
  const draftTimer=useRef<number>(0);
  const draftRef=useRef('');
  const preparation=useRef<AbortController|undefined>(undefined);
  const liveJob=useRef('');
  const [live,setLive]=useState({id:'',text:'',thought:'',elapsed:0});
  const [older,setOlder]=useState(5);
  const thread = useRef<HTMLDivElement>(null);
  const options=useMemo(()=>routeOptions(config,scan,'prompt'),[config.engines,scan]);
  const isGeminiWeb = route === 'gemini-web';
  const chosen = isGeminiWeb ? 'gemini-web' : ([route, config.routes.prompt].find(id => options.some(option => option.id === id)) ?? options[0]?.id ?? '');
  const relevantJobs = jobs.filter(job => job.spec.action === 'prompt' && job.spec.projectId === projectId &&
    job.spec.episode === episode && job.spec.promptInputs).sort((first,second)=>first.time-second.time);
  const latest = relevantJobs.at(-1);
  liveJob.current=latest?.id??'';
  const sending = busy === 'send' || relevantJobs.some(job => job.state === 'running' || job.state === 'queued');
  const assets = (info?.assets ?? []).filter(asset => asset.kind === 'image' || asset.role === 'voice');
  const locked = info?.locked ?? [];
  const selected = attachments ?? assets.filter(asset => [...(active?.assets ?? []), ...locked].includes(asset.path)).map(asset => asset.path);
  const visibleAssets = assets.filter(asset => selected.includes(asset.path));
  const imageCount = visibleAssets.filter(asset => asset.kind === 'image').length;
  const hasScript = !!(script === 'excerpt' ? excerpt.trim() : info?.script);
  const estimateKey = JSON.stringify([projectId,episode,chosen,model,script,excerpt,skillIds,session?.updated,modelRefresh,config.context]);
  const resolvedUsage = usage?.key === estimateKey ? usage : undefined;
  const budget = resolvedUsage?.budget ?? contextBudget(config, chosen, model);
  const tokens = (resolvedUsage?.tokens ?? 0) + imageCount * 1400 + Math.min(125000,extra.filter(file=>file.kind==='document').reduce((total,file)=>total+Math.round(file.bytes/3),0)) + estimateTokens(instructions);
  const estimate = Math.round(100 * tokens / budget.tokens);
  const submitEnabled = !!projectId && !!episode && !!chosen && !!session && !sending && !busy && (script !== 'excerpt' || !!excerpt.trim()) && imageCount <= 20;
  const update = (value: EpisodeSession) => setSession(previous => (previous?.updated ?? -1) > value.updated ? previous : value);

  useEffect(() => {
    if (!projectId || !episode || isGeminiWeb) return;
    let current = true;
    const scope = projectId + ':' + episode;
    const switchedEpisode = Boolean(lastEpisodeScope && lastEpisodeScope !== scope);
    lastEpisodeScope = scope;
    void Promise.all([invoke<EpisodeSession>('session:get', projectId, episode), invoke<SkillItem[]>('skills:list',projectId)]).then(async ([loaded, stored]) => {
      if (!current) return;
      let value = loaded;
      const hasActiveContext = value.turns.some(t => t.time > (value.contextResetAt ?? 0)) || Object.values(value.summary).some(Boolean);
      if (switchedEpisode && autoResetEpisode && hasActiveContext) {
        value = await invoke<EpisodeSession>('session:resetContext', projectId, episode).catch(() => loaded);
        if (!current) return;
      }
      update(value); setSkills(stored);
      setSkillIds(value.prefs?.skillIds ?? stored.filter(item => item.enabled && !item.source).map(item => item.id));
      if (value.prefs) {
        // Default to 'episode' on episode switch so only current episode script + assets + skills are carried
        const nextScript = autoResetEpisode
          ? (value.prefs.script === 'excerpt' ? 'excerpt' : 'episode')
          : (value.prefs.script === 'none' || value.prefs.script === 'full' ? 'episode' : value.prefs.script);
        setScript(nextScript); setExcerpt(value.prefs.excerpt); setEffort(value.prefs.effort ?? '');
        if (!initialRoute && value.turns.at(-1)) {
          setRoute(value.turns.at(-1)!.route); setModel(value.prefs.model ?? '');
        }
      } else {
        setScript('episode');
      }
    }).catch(error => { if (current) notify(message(error), true); });
    return () => { current = false; };
  }, [projectId, episode]);
  useEffect(() => { if (initialRoute) { setRoute(initialRoute); setModel(''); } }, [initialRoute]);
  useEffect(() => {
    if (latest?.state !== 'done' || !latest.sessionUpdated) return;
    let current = true;
    void invoke<EpisodeSession>('session:get', projectId, episode).then(value => { if (current) update(value); })
      .catch(error => { if (current) notify(message(error), true); });
    return () => { current = false; };
  }, [latest?.sessionUpdated, latest?.state, projectId, episode]);
  useEffect(()=>window.workbench.on('agent',delta=>{
    if(delta.id!==liveJob.current)return;
    setLive(previous=>({id:delta.id,text:(previous.id===delta.id?previous.text:'')+(delta.text??''),
      thought:(previous.id===delta.id?previous.thought:'')+(delta.thought??''),elapsed:delta.elapsed}));
  }),[]);
  useEffect(()=>{sessionStorage.setItem(attachmentKey,JSON.stringify(extra));},[attachmentKey,extra]);
  useEffect(()=>{
    draftRef.current=sessionStorage.getItem(draftKey)??'';
    return()=>{clearTimeout(draftTimer.current);persistDraft(draftRef.current);preparation.current?.abort();};
  },[draftKey]);
  useEffect(() => { setAttachments(undefined); setResendImages(false); }, [active?.id, active?.assets.join('\0'), info?.locked.join('\0')]);
  useEffect(() => {
    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [session?.total, sending]);
  useEffect(()=>{const area=thread.current;if(area&&sending&&area.scrollHeight-area.scrollTop-area.clientHeight<140)area.scrollTop=area.scrollHeight;},[live.text,live.thought,sending]);
  useEffect(() => {
    const updateModel = () => refreshModel(value => value + 1);
    window.addEventListener('model-budget-discovered', updateModel);
    return () => window.removeEventListener('model-budget-discovered', updateModel);
  }, []);
  useEffect(() => {
    if (!projectId || !episode || isGeminiWeb) return;
    let current = true;
    const timer = window.setTimeout(() => {
      void invoke<{tokens: number; budget: ContextBudget; episodes: number}>('session:estimate',
        projectId, episode, chosen, model, script, excerpt, skillIds, 'active').then(value => { if (current) setUsage({ ...value,key:estimateKey }); })
        .catch(() => { if (current) setUsage({key:estimateKey,tokens:0,budget:contextBudget(config,chosen,model),unavailable:true}); });
    }, 220);
    return () => { current = false; window.clearTimeout(timer); };
  }, [projectId, episode, chosen, model, modelRefresh, script, excerpt, skillIds.join(','), session?.updated, info?.script, config.context]);
  function persistDraft(value:string) {
    if(value)sessionStorage.setItem(draftKey,value);
    else sessionStorage.removeItem(draftKey);
  }
  function changeDraft(value:string) {
    setInstructions(value);draftRef.current=value;clearTimeout(draftTimer.current);
    draftTimer.current=window.setTimeout(()=>persistDraft(value),200);
  }
  function appendFiles(files:AgentFile[]) {
    setExtra(previous=>[...previous,...files].slice(0,12));
  }
  async function addPaths(paths?:string[]) {
    if(sending||!projectId||!episode)return;
    try{
      const value=await invoke<{added:AgentFile[];errors:string[];overflow?:boolean}>(paths?'agent:files':'agent:choose',paths?.slice(0,12));
      appendFiles(value.added);
      if(value.errors.length||value.overflow)notify(value.errors[0]??'每轮最多 12 个附件',true);
    }catch(error){notify(message(error),true);}
  }
  const removeFile=useCallback((id:string)=>{
    setExtra(current=>current.filter(file=>file.id!==id));void invoke('agent:remove',id).catch(()=>{});
  },[]);
  async function paste(event:ClipboardEvent) {
    const files=Array.from(event.clipboardData.files);
    if(!files.length||sending)return;
    event.preventDefault();
    const paths:string[]=[];
    for(const file of files.slice(0,12)) {
      const filepath=window.workbench.droppedFile(file);
      if(filepath)paths.push(filepath);
      else if(file.type.startsWith('image/')&&file.size<=8*1024*1024){
        try{appendFiles([await invoke<AgentFile>('agent:clipboard',file.name,new Uint8Array(await file.arrayBuffer()))]);}
        catch(error){notify(message(error),true);}
      }
    }
    if(paths.length)await addPaths(paths);
  }
  async function stop() {
    if(preparation.current){preparation.current.abort();return;}
    if(latest&&(latest.state==='queued'||latest.state==='running'))await invoke('jobs:stop',latest.id).catch(error=>notify(message(error),true));
  }
  async function openGeminiWebNow() {
    if (onOpenGeminiWeb) { onOpenGeminiWeb(); return; }
    try { await invoke('companion:open'); }
    catch (error) { notify(message(error), true); }
  }
  async function submit(event?:FormEvent) {
    event?.preventDefault();
    if (isGeminiWeb) {
      if (projectId && episode) {
        try {
          await invoke('companion:copy', projectId, episode, { segment: active, instructions: instructions.trim(), assets: selected, skillIds, script, scriptVariant: 'active', excerpt });
          notify('已复制本集投喂包并呼出安全 Gemini 网页，直接 Ctrl+V 粘贴即可');
        } catch (error) { notify(message(error), true); }
      }
      await openGeminiWebNow();
      return;
    }
    if(!submitEnabled||preparation.current)return;
    const controller=new AbortController();preparation.current=controller;
    setBusy('send');setLive({id:'',text:'',thought:'',elapsed:0});
    try {
      const job=await onRun(chosen,active,{assets:selected,voice:true,script,scriptVariant:'active',excerpt,skillIds,instructions:instructions.trim(),
        model:model.trim()||undefined,resendImages,effort:effort||undefined,files:extra.map(file=>file.id)});
      if(controller.signal.aborted)await invoke('jobs:stop',job.id);
      changeDraft('');setResendImages(false);
    }catch(error) {
      if(!controller.signal.aborted)notify(message(error),true);
    }finally{preparation.current=undefined;setBusy(undefined);}
  }
  async function revise(action: 'compress' | 'summary' | 'clear' | 'resetContext') {
    if (!session) return;
    setBusy(action === 'compress' ? 'compress' : 'write');
    const args = action === 'compress' ? ['local', ''] : action === 'summary' ? [summary, session.updated] : action === 'clear' ? [session.updated] : [];
    try {
      const value = await invoke<EpisodeSession>('session:' + action, projectId, episode, ...args);
      update(value); setMode(undefined);
      if (action === 'compress') notify(value.compressed > session.compressed ? '已本地整理较早对话（0 CLI 额度）' : '当前活跃对话不足 4 轮，无需整理');
      if (action === 'resetContext') {
        setExtra([]);
        setScript('episode');
        notify('已刷新上下文：后续出词仅保留本集剧本、资产与 Skill（历史卡片仍可复制）');
      }
      if (action === 'clear') notify('已清空本集对话');
    } catch (error) { notify(message(error), true); }
    finally { setBusy(undefined); }
  }
  function toggleAsset(asset: Asset) {
    setAttachments(selected.includes(asset.path) ? selected.filter(file => file !== asset.path) : [...selected, asset.path]);
  }
  return <section className="pane agent-pane" aria-label="智能体出词" data-dragging={dragging}
    onDragOver={event=>{if(event.dataTransfer.types.includes('Files')&&!sending){event.preventDefault();setDragging(true);}}}
    onDragLeave={()=>setDragging(false)}
    onDrop={event=>{event.preventDefault();setDragging(false);void addPaths(Array.from(event.dataTransfer.files).map(file=>window.workbench.droppedFile(file)).filter(Boolean));}}>
    <div className="pane-head"><div><Sparkles size={16}/><h2>智能体出词</h2>{episode && <span className="count">{episode}</span>}</div>
      <div className="actions">
        <HelpTip text="默认仅发送「本集剧本 + 资产 + Skill」（推荐 64k 上限省额度）；切换集数自动刷新上下文，生成后由你自主选择复制或填入镜头。"/>
        <button className="icon-button" aria-label="最小化智能体出词" onClick={minimize}><ChevronDown size={16}/></button>
      </div></div>
    <div className="agent-context">
      <div className="agent-selects">
        <Field label="出词引擎"><Combo aria-label="出词引擎" value={chosen} onValueChange={value => {
          setRoute(value); setModel('');
          if (value === 'gemini-web') void openGeminiWebNow();
        }}>
          {!chosen && <Choice value="">暂无可用引擎</Choice>}
          {options.map(option => <Choice key={option.id} value={option.id}>{option.name}</Choice>)}
          <Choice value="gemini-web">Gemini（安全谷歌网页）</Choice>
        </Combo></Field>
        <Field label="关联分段（可选）"><Combo aria-label="关联分段（可选）" value={active?.id ?? ''} onValueChange={value => onSegment(value)}>
          <Choice value="">不绑定分段（自由出词）</Choice>{segments.map(segment => <Choice key={segment.id} value={segment.id}>{segmentLabel(segment)}</Choice>)}
        </Combo></Field>
        <button className="icon-button agent-setup" title="剧本与 Skill 设置" aria-label="剧本与 Skill 设置" onClick={() => setMode('inputs')}><SlidersHorizontal size={16}/></button>
      </div>
      <div className="memory-bar"><span className="memory-count" title={tokens.toLocaleString() + ' / ' + budget.tokens.toLocaleString() + ' Token · ' + (budget.source === 'preset' ? '推荐预算' : budget.source === 'detected' ? '模型探测' : '手动配置')}>
        <i style={{ '--used': Math.min(100, estimate) + '%' } as React.CSSProperties}/>活跃 {session ? session.turns.filter(t => t.time > (session.contextResetAt ?? 0)).length : 0} 轮 · {resolvedUsage ? resolvedUsage.unavailable ? '估算暂不可用' : formatTokens(tokens) + ' / ' + formatTokens(budget.tokens) + ' (' + estimate + '%)' : '估算中'}
      </span>
        <button className="text-button" title="重置发送给智能体的对话记忆，仅保留本集剧本、资产与 Skill（保留上方历史卡片便于复制，0 额度）" disabled={!session || sending || !!busy} onClick={() => void revise('resetContext')}><RefreshCw size={12}/>刷新上下文</button>
        <button className="text-button" disabled={!session} onClick={() => { setSummary(session?.summary); setMode('memory'); }}>记忆摘要</button>
        <button className="text-button" disabled={!session || sending || !!busy} onClick={() => setMode('clear')}>清空本集</button>
      </div>
    </div>
    <div className="agent-thread pane-scroll" ref={thread} aria-label="本集对话记录" aria-live="polite">
      {!!session?.compressed && <div className="memory-event"><BookOpen size={13}/>较早的 {session.compressed} 轮已本地折叠（0 额度）</div>}
      {(session?.turns.length??0)>older&&<button className="text-button" onClick={()=>setOlder(count=>count+5)}>加载更早对话</button>}
      {(() => {
        const visibleTurns = session?.turns.slice(-older) ?? [];
        const resetAt = session?.contextResetAt ?? 0;
        let dividerShown = false;
        return <>
          {visibleTurns.map((turn, idx) => {
            const isFresh = resetAt > 0 && turn.time > resetAt && (idx === 0 || visibleTurns[idx - 1].time <= resetAt);
            if (isFresh) dividerShown = true;
            return <div key={turn.id}>
              {isFresh && <div className="memory-event"><RefreshCw size={12}/>已刷新上下文 · 以下出词仅携带本集剧本、资产与 Skill</div>}
              <TurnCard turn={turn} segments={segments} active={active?.id}
                routeName={options.find(item=>item.id===turn.route)?.name??turn.route} notify={notify} onFill={onFill}/>
            </div>;
          })}
          {resetAt > 0 && !dividerShown && visibleTurns.length > 0 && visibleTurns[visibleTurns.length - 1].time <= resetAt &&
            <div className="memory-event"><RefreshCw size={12}/>已刷新上下文 · 下一轮仅携带本集剧本、资产与 Skill（上方历史保留供复制）</div>}
        </>;
      })()}
      {sending&&live.id===latest?.id&&(live.thought||live.text)&&<LiveChat text={live.text} thought={live.thought} elapsed={live.elapsed}/>}
      {relevantJobs.filter(job=>job.state==='cancelled'&&job.partial).map(job=><StoppedChat key={job.id} job={job} segments={segments} active={active?.id} onFill={onFill} notify={notify}/>)}
      {latest?.state==='cancelled'&&!latest.partial&&<div className="memory-event">已停止生成</div>}
      {!session?.total && !sending && <div className="chat-empty"><Sparkles size={22}/><strong>{projectId && episode ? '开始本集出词对话' : '先绑定工程与集数'}</strong>
        {projectId && episode && <small>在此直接生成提示词，生成后由你自主选择是否复制或填入镜头，不会自动改写左侧分段。</small>}</div>}
      {sending && <p className="memory-event" role="status"><Sparkles size={13}/>{latest?.detail || '正在提交…'}</p>}
    </div>
    <form className="agent-composer" onSubmit={event=>void submit(event)} onPaste={event=>void paste(event)}>
      <FileBar files={extra} disabled={sending||!projectId} pick={()=>void addPaths()} remove={removeFile}/>
      <div className="reference-line"><button type="button" className="text-button" disabled={!projectId||!episode} title="一键复制本集完整投喂包" onClick={()=>void invoke('companion:copy',projectId,episode,{segment:active,instructions,assets:selected,skillIds,script,scriptVariant:'active',excerpt}).then(()=>notify('已复制本集投喂包')).catch(error=>notify(message(error),true))}>复制投喂包</button><button type="button" className="text-button" onClick={() => setMode('assets')}><Plus size={14}/>选用资产</button>
        <div className="reference-chips" aria-label="本轮参考资产">{visibleAssets.map(asset =>
          <button type="button" className="asset-chip" key={asset.path} title={asset.note || asset.name} aria-label={'移除本轮资产 ' + asset.name} onClick={() => toggleAsset(asset)}>
            <Thumbnail asset={asset} locked={locked.includes(asset.path)}/>
          </button>)}</div></div>
      <textarea aria-label="本轮要求" rows={2} maxLength={6000} placeholder="输入出词要求（生成后在此窗口自行选择是否复制）" value={instructions}
        onChange={e => changeDraft(e.target.value)} onKeyDown={e => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit(); }
        }}/>
      {isGeminiWeb ? (
        <div className="gemini-web-bar">
          <small className="muted"><Globe2 size={12}/> 已切换至安全谷歌网页版 Gemini（独立隔离配置，0 CLI 额度）</small>
          <button type="button" className="text-button" onClick={() => void openGeminiWebNow()}><ExternalLink size={12}/>呼出 / 重新贴合 Gemini</button>
        </div>
      ) : (
      <div className="composer-models">
        <Popover.Root>
          <Popover.Trigger asChild><button type="button" className="combo-trigger" aria-label="选择智能体模型"><Cpu size={13}/><span>{model||budget.model||'引擎默认模型'}</span></button></Popover.Trigger>
          <Popover.Portal container={document.getElementById('studio-portals')??undefined}>
            <Popover.Content className="model-popover" side="top" align="start" sideOffset={5} collisionPadding={9}>
              <ModelChooser route={chosen} model={model} setModel={setModel}/>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        <Combo aria-label="思考强度" value={effort} onValueChange={value=>setEffort(value as Effort|'')}>
          <Choice value="">默认思考强度</Choice><Choice value="fast">{chosen==='antigravity'?'快速 · Low':'关闭 / 快速'}</Choice><Choice value="low">低 · Low</Choice>
          <Choice value="medium">中 · Medium</Choice><Choice value="high">高 · High</Choice><Choice value="xhigh">极高 · XHigh</Choice>
        </Combo>
      </div>
      )}
      <div className="composer-foot"><small>{hasScript ? (script === 'excerpt' ? '剧本片段' : script === 'series' ? '全剧＋本集' : '本集剧本') : '暂无剧本'} · {skillIds.length} 项 Skill
        {imageCount > 20 && ' · 单轮最多选择 20 张图'}</small>
        {sending?<button type="button" className="primary" onClick={()=>void stop()}><Square size={13}/>停止生成</button>:
          <button type="submit" className="primary" disabled={!isGeminiWeb && !submitEnabled}><Send size={14}/>{isGeminiWeb ? '复制投喂并打开 Gemini' : '发送'}</button>}</div>
    </form>
    {mode === 'assets' && <Modal title="选用本轮参考资产" onClose={() => { setMode(undefined); setAssetQuery(''); }}><div className="dialog-body stack">
      <input aria-label="查找本轮资产" placeholder="按资产名称搜索" value={assetQuery} onChange={e => setAssetQuery(e.target.value)}/>
      <div className="modal-asset-grid">{assets.filter(asset => asset.name.toLowerCase().includes(assetQuery.trim().toLowerCase())).map(asset =>
        <button className="asset-chip" aria-pressed={selected.includes(asset.path)} key={asset.path} onClick={() => toggleAsset(asset)}>
          <Thumbnail asset={asset} locked={locked.includes(asset.path)}/></button>)}</div>
      {!assets.length && <p className="muted"><Image size={15}/>本集暂时没有参考图或音色。</p>}
      <label className="check"><input type="checkbox" checked={resendImages} onChange={e => setResendImages(e.target.checked)}/>本轮重新附上已发送过的参考图</label>
      <div className="actions end"><button className="primary" onClick={() => setMode(undefined)}>完成</button></div>
    </div></Modal>}
    {mode === 'inputs' && <Modal title="本集上下文设置" onClose={() => setMode(undefined)}><div className="dialog-body stack">
      <Field label="剧本范围" hint="推荐「仅本集剧本」：相比全剧剧本可节省 80%+ CLI 额度，并避免跨集串戏。"><Combo value={script} onValueChange={value => setScript(value as PromptInputs['script'])}>
        <Choice value="episode">仅本集剧本（推荐 · 省额度）</Choice><Choice value="excerpt">指定剧本片段</Choice><Choice value="series">全剧剧本 + 当前集精焦（耗额较高）</Choice>
      </Combo></Field>
      <label className="check"><input type="checkbox" checked={autoResetEpisode} onChange={e => {
        const next = e.target.checked;
        setAutoResetEpisode(next);
        localStorage.setItem('autoResetEpisodeContext', next ? '1' : '0');
      }}/>切换不同集数时自动刷新上下文（仅保留该集剧本、资产与 Skill，历史卡片仍保留可复制）</label>
      {script === 'excerpt' && <Field label="剧本片段"><textarea rows={5} maxLength={150000} value={excerpt} onChange={e => setExcerpt(e.target.value)}/></Field>}
      <div className="section-heading"><h3>每轮附带的 Skill 规则</h3><button onClick={() => setMode('skills')}>管理 Skill</button></div>
      <div className="stack">{skills.filter(skill => skill.enabled).map(skill => <label className="check" key={skill.id}>
        <input type="checkbox" checked={skillIds.includes(skill.id)} onChange={e => setSkillIds(e.target.checked ? [...skillIds, skill.id] : skillIds.filter(id => id !== skill.id))}/>{skill.name}</label>)}</div>
      <div className="actions end"><button className="primary" onClick={() => setMode(undefined)}>完成</button></div>
    </div></Modal>}
    {mode === 'skills' && <SkillManager projectId={projectId} close={() => setMode('inputs')} notify={notify} onChange={setSkills}/>}
    {mode === 'memory' && summary && <Modal title={episode + ' 记忆摘要'} onClose={() => setMode(undefined)}><div className="dialog-body stack">
      {(Object.keys(sections) as (keyof MemorySummary)[]).map(key => <Field key={key} label={sections[key]}>
        <textarea rows={3} maxLength={2400} value={summary[key]} onChange={e => setSummary({ ...summary, [key]: e.target.value })}/>
      </Field>)}
      <div className="actions end"><button className="primary" disabled={sending || !!busy} onClick={() => void revise('summary')}>保存记忆摘要</button></div>
    </div></Modal>}
    {mode === 'clear' && <Modal title={'清空 ' + episode + ' 的对话？'} onClose={() => setMode(undefined)}><div className="dialog-body stack">
      <p>本集历史对话、摘要和参考图发送记录将被清空。</p><div className="actions end"><button onClick={() => setMode(undefined)}>取消</button>
        <button className="danger" disabled={sending || !!busy} onClick={() => void revise('clear')}>确认清空</button></div>
    </div></Modal>}
  </section>;
}
