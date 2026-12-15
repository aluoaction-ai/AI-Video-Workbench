import { useEffect, useRef, useState } from 'react';
import { MediaViewer } from './media-viewer';
import { Clipboard, Eye, Image, Link, Play, Plus, RefreshCw, Search, ShieldCheck, Trash2 } from 'lucide-react';
import type { CanvasPermissionReport, Config, HistoryAction, Project } from '../shared';
import type { PreviewKind, RemotePage, RemoteRow } from '../remote';
import { invoke,message } from './client';
import { Choice,Combo } from './combo';
import { Modal,type Notify } from './ui';

const blank: RemotePage = {rows:[],next:''};
function extractRemoteProjectId(input: string): string {
  const trimmed = input.trim();
  if (/^\d+$/.test(trimmed)) return trimmed;
  const queryMatch = trimmed.match(/[?&](?:projectId|project_id|pid)=(\d+)/i);
  if (queryMatch) return queryMatch[1];
  const pathMatch = trimmed.match(/\/(?:projects?|canvas|workspace|drama)\/(\d+)/i);
  if (pathMatch) return pathMatch[1];
  const fallback = trimmed.match(/\b(\d{4,10})\b/);
  return fallback ? fallback[1] : '';
}
function loadPinnedProjects(serverId: string): RemoteRow[] {
  if (!serverId) return [];
  try {
    const raw = localStorage.getItem('pinnedRemoteProjects:' + serverId);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is RemoteRow => x && typeof x.id === 'string' && typeof x.title === 'string') : [];
  } catch { return []; }
}
export function RemoteHistory({ config,local,localEpisode,updated,close,configure,notify }: {
  config:Config; local?:Project; localEpisode?:string; updated(value:Project):void; close():void; configure():void; notify:Notify;
}) {
  const servers = config.servers.filter(server => server.enabled && (server.mappings.history || server.transport !== 'stdio'));
  const [route,setRoute] = useState(servers.find(server => local?.historyLinks?.[server.id])?.id ?? servers[0]?.id ?? '');
  const server = servers.find(item => item.id === route);
  const [restart,reopen]=useState(0);
  const [ready,setReady] = useState('');
  const [project,setProject] = useState('');
  const [episode,setEpisode] = useState('');
  const [projects,setProjects] = useState(blank);
  const [episodes,setEpisodes] = useState(blank);
  const [takes,setTakes] = useState(blank);
  const [statuses,setStatuses] = useState<Record<string,string>>({});
  const [cursor,setCursor] = useState('');
  const [asset,setAsset] = useState<{url:string; kind:PreviewKind; row:string}>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [keyword, setKeyword] = useState('');
  const [manualInput, setManualInput] = useState('');
  const [manualLabel, setManualLabel] = useState('');
  const [pinnedProjects, setPinnedProjects] = useState<RemoteRow[]>(() => loadPinnedProjects(route));
  const [permReport, setPermReport] = useState<CanvasPermissionReport>();
  const [checkingPerm, setCheckingPerm] = useState(false);
  const live = useRef({ready,project,episode,cursor,busy}); live.current = {ready,project,episode,cursor,busy};
  const video = useRef<HTMLVideoElement>(null);
  const mediaRevision = useRef(0);
  const openGeneration = useRef(0);

  function detach() {
    const element = video.current;
    if (element) { element.pause(); element.removeAttribute('src'); element.load(); }
    mediaRevision.current++;
    setAsset(undefined);
  }
  function release() {
    detach();
    if (live.current.ready) void invoke('history:release',live.current.ready).catch(() => {});
  }
  function page(id:string,action:HistoryAction,p='',e='',pageCursor='',force=false,search='') {
    return invoke<RemotePage>('history:read',id,{action,projectId:p,episodeId:e,cursor:pageCursor,keyword:search || undefined,force});
  }
  useEffect(() => {
    setPinnedProjects(loadPinnedProjects(route));
  }, [route]);
  function savePinned(next: RemoteRow[]) {
    setPinnedProjects(next);
    if (route) {
      try { localStorage.setItem('pinnedRemoteProjects:' + route, JSON.stringify(next.slice(0, 40))); } catch { /* ignore */ }
    }
  }
  async function openManualProject() {
    if (!ready || busy) return;
    const pid = extractRemoteProjectId(manualInput);
    if (!pid) { notify('请输入数字项目 ID，或粘贴包含项目 ID 的 DramaTV 网页链接', true); return; }
    const label = manualLabel.trim() || ('远端项目 #' + pid);
    const row: RemoteRow = { id: pid, title: label, state: '手动直连 / 归档' };
    savePinned([row, ...pinnedProjects.filter(item => item.id !== pid)]);
    setManualInput(''); setManualLabel('');
    await change('episodes', pid);
  }
  useEffect(() => {
    setReady(''); setProject(''); setEpisode(''); setCursor(''); setProjects(blank); setEpisodes(blank); setTakes(blank); setStatuses({}); detach();
    if (!server) return;
    let id = '';
    const generation = ++openGeneration.current;
    const bookmark = local?.historyLinks?.[server.id];
    setBusy(true); setError('');
    void (async () => {
      id = await invoke<string>('history:open',server.id);
      if (generation !== openGeneration.current) { void invoke('history:close',id).catch(() => {}); return; }
      setReady(id);
      const first = await page(id,'history','','','',restart>0);
      if (generation !== openGeneration.current) return;
      setProjects(first);
      if (bookmark?.projectId) {
        setProject(bookmark.projectId);
        const listed = await page(id,'episodes',bookmark.projectId);
        if (generation !== openGeneration.current) return;
        setEpisodes(listed);
        if (bookmark.episodeId) {
          setEpisode(bookmark.episodeId);
          const items = await page(id,'takes',bookmark.projectId,bookmark.episodeId);
          if (generation === openGeneration.current) setTakes(items);
        }
      }
    })().catch(reason => { if (generation === openGeneration.current) setError(message(reason)); })
      .finally(() => { if (generation === openGeneration.current) setBusy(false); });
    return () => {
      if (generation === openGeneration.current) openGeneration.current++;
      const element = video.current;
      if (element) { element.pause(); element.removeAttribute('src'); element.load(); }
      if (id) void invoke('history:close',id).catch(() => {});
    };
  },[server?.id,local?.id,restart]);

  useEffect(() => {
    if (!ready || !episode) return;
    let active = true, polling = false;
    const heartbeat = async () => {
      if (document.hidden || live.current.busy || polling) return;
      polling = true;
      const action = server?.mappings.status ? 'status' : 'takes';
      try {
        const result = await page(ready,action,project,episode,cursor,true);
        if (active) {
          setStatuses(Object.fromEntries(result.rows.filter(row => row.state).map(row => [row.id,row.state])));
          if (action === 'takes') setTakes(result);
        }
      } catch { /* a transient status error keeps the last displayed result */ }
      finally { polling = false; }
    };
    const timer = setInterval(() => void heartbeat(),6500);
    return () => { active = false; clearInterval(timer); };
  },[ready,project,episode,cursor,server]);
  async function change(action:HistoryAction,next='',pageCursor='',search=keyword) {
    if (!ready || busy) return;
    const id = ready;
    setBusy(true); setError('');
    const generation = openGeneration.current;
    try {
      if (action === 'episodes' && next) {
        detach();
        await invoke('history:stop',id);
        setProject(next); setEpisode(''); setCursor(''); setTakes(blank); setStatuses({}); setPermReport(undefined);
      }
      if (action === 'takes') {
        detach();
        await invoke('history:stop',id);
        setEpisode(next || episode); setCursor(pageCursor); setStatuses({}); setPermReport(undefined);
      }
      const result = await page(id,action,next && action === 'episodes' ? next : project,next && action === 'takes' ? next : episode,pageCursor,true,action === 'history' ? search : '');
      if (generation !== openGeneration.current) return;
      if (action === 'history') setProjects(result);
      if (action === 'episodes') setEpisodes(result);
      if (action === 'takes') setTakes(result);
    } catch (reason) { if (generation === openGeneration.current) setError(message(reason)); }
    finally { if (generation === openGeneration.current) setBusy(false); }
  }
  async function play(row:RemoteRow,kind:PreviewKind) {
    detach();
    const request = mediaRevision.current, id = ready;
    try {
      const url = await invoke<string>('history:media',id,row.id,kind);
      if (request === mediaRevision.current && id === live.current.ready) setAsset({url,kind,row:row.id});
    } catch (reason) { if (request === mediaRevision.current) notify(message(reason),true); }
  }
  async function associate() {
    if (!local || !server) return;
    try {
      let latest = await invoke<Project>('history:associate', ready, local.id, project, episode);
      const pRow = projects.rows.find(r => r.id === project);
      const eRow = episodes.rows.find(r => r.id === episode);
      const localEp = localEpisode || local.mapping.episodes[0]?.id;
      if (localEp && /^\d+$/.test(project) && /^\d+$/.test(episode)) {
        latest = await invoke<Project>('dramatv:linkCanvas', local.id, localEp, {
          serverId: server.id, projectId: Number(project), projectTitle: pRow?.title ?? project,
          canvasId: Number(episode), canvasTitle: eRow?.title ?? episode,
          category: pRow?.state === '团队项目' ? 'team' : 'personal',
        }).catch(() => latest);
      }
      updated(latest); notify('已关联当前本地工程与画布');
    } catch (reason) { notify(message(reason), true); }
  }
  async function autoLinkAll() {
    if (!local || !server || !project || !/^\d+$/.test(project)) return;
    setBusy(true);
    try {
      const pRow = projects.rows.find(r => r.id === project);
      const res = await invoke<{ project: Project; matched: number; totalRemote: number }>(
        'dramatv:autoLinkProject', local.id, server.id, Number(project), pRow?.title ?? project, pRow?.state === '团队项目' ? 'team' : 'personal'
      );
      updated(res.project);
      notify('已自动匹配并关联 ' + res.matched + ' 个分集画布（远端共 ' + res.totalRemote + ' 个）');
    } catch (reason) { notify(message(reason), true); }
    finally { setBusy(false); }
  }
  async function checkSelectedPermission() {
    if (!server || !/^\d+$/.test(project) || !/^\d+$/.test(episode)) return;
    setCheckingPerm(true);
    try {
      const pRow = projects.rows.find(r => r.id === project);
      const report = await invoke<CanvasPermissionReport>('dramatv:checkPermission', server.id, {
        projectId: Number(project),
        canvasId: Number(episode),
        category: pRow?.state.includes('团队') ? 'team' : 'personal',
      });
      setPermReport(report);
      notify(report.label, report.access === 'readonly');
    } catch (reason) { notify(message(reason), true); }
    finally { setCheckingPerm(false); }
  }
  return <Modal title="MCP 历史画布与只读浏览" onClose={close} wide>
    <div className="history-toolbar actions wrap">
      {servers.length ? <Combo aria-label="历史画布 MCP" value={route} onValueChange={setRoute}>
        {servers.map(item => <Choice key={item.id} value={item.id}>{item.name}</Choice>)}
      </Combo> : <button onClick={configure}>配置 MCP 历史工具</button>}
      <button disabled={!server || busy} onClick={() => !ready||error?reopen(i=>i+1):void change(episode ? 'takes' : project ? 'episodes' : 'history','',cursor)}><RefreshCw size={13}/>刷新</button>
      {server && /^\d+$/.test(project) && /^\d+$/.test(episode) && <button disabled={checkingPerm || busy} onClick={() => void checkSelectedPermission()}>
        {permReport?.access === 'readonly' ? <Eye size={13}/> : <ShieldCheck size={13}/>}{checkingPerm ? '检测权限中…' : '查看当前画布权限'}
      </button>}
      {local && project && /^\d+$/.test(project) && <button className="primary" disabled={!ready || busy} onClick={() => void autoLinkAll()}><Link size={13}/>一键自动匹配全部分集画布</button>}
      {local && project && episode && <button disabled={!ready || busy} onClick={() => void associate()}><Link size={13}/>仅关联当前集 ({localEpisode || '首集'})</button>}
      {busy && <small role="status">正在读取远端数据…</small>}{error && <small role="alert">{error} <button onClick={configure}>连接与授权</button></small>}
    </div>
    <div className="history-modal">
      <section className="history-column"><div className="header-strip">历史项目</div>
        <div className="field-inline" style={{ padding: '6px 8px 0' }}>
          <input value={keyword} placeholder="搜索项目关键词" onChange={e => setKeyword(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void change('history', '', '', keyword); }}/>
          <button disabled={!ready || busy} title="按关键词搜索远端项目" onClick={() => void change('history', '', '', keyword)}><Search size={13}/></button>
        </div>
        {[...projects.rows, ...pinnedProjects.filter(p => !projects.rows.some(r => r.id === p.id))].map(row => {
          const isPinned = pinnedProjects.some(p => p.id === row.id) && !projects.rows.some(r => r.id === row.id);
          return <div className="field-inline" key={row.id} style={{ gap: 2 }}>
            <button className="history-row" style={{ flex: 1 }} disabled={busy} aria-pressed={project === row.id}
              onClick={() => void change('episodes',row.id)}><span>{row.title}</span>{row.state && <small>{row.state}</small>}</button>
            {isPinned && <button className="icon-button" title="移除手动添加的历史项目" onClick={() => savePinned(pinnedProjects.filter(p => p.id !== row.id))}><Trash2 size={12}/></button>}
          </div>;
        })}
        {projects.next && <button disabled={busy} onClick={() => void change('history','',projects.next)}>下一页项目</button>}
        <details style={{ padding: '8px', borderTop: '1px solid var(--border)' }}>
          <summary style={{ cursor: 'pointer', fontSize: 12 }}>未看到已归档项目？按 ID / 网页链接直连</summary>
          <div className="stack" style={{ marginTop: 6 }}>
            <small className="muted">DramaTV MCP 的 list_projects 默认仅返回进行中项目；粘贴已归档项目的网页链接或数字项目 ID 可尝试直连其分集画布。</small>
            <input value={manualInput} placeholder="粘贴项目网页链接或项目 ID（如 10001）" onChange={e => setManualInput(e.target.value)}/>
            <input value={manualLabel} placeholder="自定义显示名称（选填，如：示例短剧项目）" onChange={e => setManualLabel(e.target.value)}/>
            <button disabled={!ready || busy || !manualInput.trim()} onClick={() => void openManualProject()}><Plus size={13}/>直连并加入历史项目</button>
          </div>
        </details>
      </section>
      <section className="history-column"><div className="header-strip">只读集数</div>
        {episodes.rows.map(row => <button className="history-row" key={row.id} disabled={busy} aria-pressed={episode === row.id}
          onClick={() => void change('takes',row.id)}><span>{row.title}</span>{row.state && <small>{row.state}</small>}</button>)}
        {episodes.next && <button disabled={busy} onClick={() => void change('episodes','',episodes.next)}>下一页集数</button>}
      </section>
      <section className="history-column"><div className="header-strip">历史镜头与成片</div>
        {permReport && <div className="settings-card stack">
          <div className="section-heading">
            <strong>{permReport.access === 'readonly' ? <Eye size={13}/> : <ShieldCheck size={13}/>} {permReport.label}</strong>
            {permReport.roleLabel && <small>{permReport.roleLabel}</small>}
          </div>
          <small className="muted">{permReport.reason}</small>
          {permReport.stats && <small className="muted">
            画布概览：{permReport.stats.nodeCount ?? 0} 节点
            {typeof permReport.stats.videoCount === 'number' ? ' · ' + permReport.stats.videoCount + ' 视频' : ''}
            {typeof permReport.stats.groupCount === 'number' ? ' · ' + permReport.stats.groupCount + ' 分组' : ''}
            {permReport.stats.lockedGroupCount ? '（含 ' + permReport.stats.lockedGroupCount + ' 个锁定分组）' : ''}
          </small>}
        </div>}
        {asset && <section className="history-player stack settings-card">
          <button onClick={release}>关闭预览</button>
          <MediaViewer title="历史素材" image={asset.kind==='image'} key={asset.url}>{asset.kind === 'video' ? <video key={asset.url} ref={video} src={asset.url} controls preload="metadata"/> :
            <img key={asset.url} src={asset.url} alt="远端资产预览"/>}</MediaViewer>
        </section>}
        {takes.rows.map(row => <article className="history-take settings-card stack" key={row.id}>
          <div className="section-heading"><strong>{row.title}</strong><small>{statuses[row.id] || row.state}</small></div>
          {row.prompt && <p className="prompt-text">{row.prompt}</p>}
          <div className="actions wrap">
            {row.prompt && <button onClick={() => void invoke('clipboard:write',row.prompt).then(() => notify('已复制历史提示词')).catch(error => notify(message(error),true))}><Clipboard size={13}/>复制提示词</button>}
            {row.video && <button onClick={() => void play(row,'video')}><Play size={13}/>播放成片</button>}
            {row.image && <button onClick={() => void play(row,'image')}><Image size={13}/>预览远端图片</button>}
          </div>
        </article>)}
        {!!episode && !takes.rows.length && !busy && <small>本集暂无可浏览的远端片段。</small>}
        {takes.next && <button disabled={busy} onClick={() => void change('takes','',takes.next)}>下一页镜头</button>}
      </section>
    </div>
  </Modal>;
}

