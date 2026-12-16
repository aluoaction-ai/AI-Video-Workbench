import { Choice, Combo } from './combo';
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { MediaViewer } from './media-viewer';
import { Film, ArrowLeftRight, CheckSquare, Cloud, CloudUpload, Eye, FileUp, Headphones, LoaderCircle, Lock, ShieldCheck, Square, Unlock, Upload, Boxes, ChevronDown, FileText, FolderOpen, Image, Plus, RefreshCw, Search, Sparkles, Trash2, X, ZoomIn } from 'lucide-react';
import { roles, type Asset, type AssetRole, type CanvasAccess, type EpisodeInfo, type Mapping, type Project } from '../shared';
import { invoke, message } from './client';
import { Field, Modal, type Notify } from './ui';
import { HelpTip } from './guide-modal';

export function BindProject({ onBind, onClose, notify }: { onBind: (value: Project) => void; onClose: () => void; notify: Notify }) {
  const [path, setPath] = useState('');
  const [busy, setBusy] = useState(false);
  const action = async (browse: boolean) => {
    setBusy(true);
    try {
      const folder = browse ? await invoke<string>('projects:choose') : path;
      if (!folder) return;
      onBind(await invoke<Project>('projects:bind', folder));
      onClose();
    } catch (error) { notify(message(error), true); } finally { setBusy(false); }
  };
  return <Modal title="手动绑定本地工程文件夹" onClose={onClose}>
    <form className="dialog-body stack" onSubmit={event => { event.preventDefault(); void action(false); }}>
      <Field label="工程根目录" hint="选择包含各集素材与导出文件的工程文件夹，绑定后可按集指定统一资产路径并一次性上传整剧剧本。">
        <input autoFocus value={path} onChange={e => setPath(e.target.value)} placeholder="点击下方浏览或粘贴完整路径"/>
      </Field>
      <div className="actions end"><button type="button" disabled={busy} onClick={() => void action(true)}><FolderOpen size={15}/>浏览文件夹</button>
        <button className="primary" type="submit" disabled={!path.trim() || busy}>绑定工程</button></div>
    </form>
  </Modal>;
}

const emptyAssets = () => ({ character: [], scene: [], prop: [], blocking: [], keyframe: [], voice: [],video:[] });
const episodeAssetLabel = (project?: Project, episode?: string) => {
  const current = project?.mapping.episodes.find(item => item.id === episode);
  if (!current) return '';
  if (current.assetDir) return current.assetDir;
  const legacy = [...Object.values(current.assets).flat(), ...(project?.mapping.assetDir ? [project.mapping.assetDir] : [])].filter(Boolean);
  return legacy[0] ?? '';
};

export function EditMapping({ project, episode, onSave, onClose, notify }: {
  project: Project; episode: string; onSave: (project: Project) => void; onClose: () => void; notify: Notify;
}) {
  const [draft, setDraft] = useState<Mapping>(() => structuredClone(project.mapping));
  const [originIds, setOriginIds] = useState<string[]>(() => project.mapping.episodes.map(e => e.id));
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  async function pick(absolute: boolean, onPick: (file: string) => void) {
    try {
      const file = await invoke<string>('projects:pick', project.id, 'dir', absolute);
      if (file) onPick(file);
    } catch (error) { notify(message(error), true); }
  }
  async function autoRefreshMapping() {
    setRefreshing(true);
    try {
      const res = await invoke<{ project: Project; addedEpisodes: string[]; boundDirs?: string[]; removedClips?: string[]; renamedCount?: number }>('projects:refresh', project.id);
      setDraft(structuredClone(res.project.mapping));
      setOriginIds(res.project.mapping.episodes.map(e => e.id));
      onSave(res.project);
      const notes = [
        res.addedEpisodes.length ? '新增 ' + res.addedEpisodes.length + ' 集' : '',
        res.boundDirs?.length ? '自动识别绑定 ' + res.boundDirs.length + ' 个分集资产目录' : '',
        res.removedClips?.length ? '过滤剪辑素材 ' + res.removedClips.length + ' 项' : '',
        res.renamedCount ? '规范集数格式 ' + res.renamedCount + ' 集' : '',
      ].filter(Boolean);
      notify(notes.length ? '自动刷新完成 · ' + notes.join(' · ') : '已扫描工程目录（0 额度，当前绑定已是最新）');
    } catch (error) { notify(message(error), true); }
    finally { setRefreshing(false); }
  }
  function episodeChange(index: number, patch: Partial<Mapping['episodes'][number]>) {
    setDraft(previous => ({
      ...previous,
      episodes: previous.episodes.map((item, number) => index === number ? { ...item, ...patch } : item),
    }));
  }
  async function save() {
    setBusy(true);
    try {
      const cleaned: Mapping = {
        ...draft,
        episodes: draft.episodes.map(item => ({
          ...item,
          assets: item.assetDir?.trim() ? emptyAssets() : item.assets,
        })),
      };
      const explicitRenames: Record<string, string> = {};
      draft.episodes.forEach((item, idx) => {
        const orig = originIds[idx];
        if (orig && item.id && orig !== item.id) explicitRenames[orig] = item.id;
      });
      onSave(await invoke<Project>('projects:saveMapping', project.id, cleaned, project.revision ?? 0, undefined, undefined, explicitRenames));
      onClose(); notify('工程目录与资产路径已保存');
    } catch (error) { notify(message(error), true); } finally { setBusy(false); }
  }
  return <Modal title="工程目录与分集资产绑定" onClose={onClose}>
    <div className="dialog-body stack">
      <div className="feedback break-all">工程目录：{project.root}</div>
      <div className="settings-card stack">
        <h3>全局设置（可选）</h3>
        <div className="mapping-line">
          <Field label="公共资产目录（跨集共用，可选）" hint="各集共用的角色/场景/道具/音色可放这里；留空则仅读取每集自己的统一资产路径。">
            <input value={draft.assetDir ?? ''} placeholder="留空表示不单独指定公共资产目录" onChange={e => setDraft({ ...draft, assetDir: e.target.value })}/>
          </Field>
          <button onClick={() => void pick(false, file => setDraft(previous => ({ ...previous, assetDir: file })))}><FolderOpen size={15}/>点选</button>
          {draft.assetDir && <button type="button" title="清空公共资产目录" onClick={() => setDraft(previous => ({ ...previous, assetDir: '' }))}><X size={14}/>清空</button>}
        </div>
        <div className="mapping-line">
          <Field label="默认输出目录"><input value={draft.output} placeholder="默认使用工程内 outputs" onChange={e => setDraft({ ...draft, output: e.target.value })}/></Field>
          <button onClick={() => void pick(true, file => setDraft(previous => ({ ...previous, output: file })))}><FolderOpen size={15}/>点选</button>
          {draft.output && <button type="button" title="重置默认输出目录" onClick={() => setDraft(previous => ({ ...previous, output: '' }))}><X size={14}/>清空</button>}
        </div>
      </div>
      <div className="section-heading">
        <div>
          <h3>分集统一资产路径</h3>
          <small>每集只需绑定 1 个资产文件夹（自动识别 EPXX/资产），点击右侧「自动刷新识别」可零额度一键补全全部分集路径。</small>
        </div>
        <div className="actions">
          <button disabled={refreshing || busy} onClick={() => void autoRefreshMapping()}><RefreshCw size={14}/>{refreshing ? '识别中…' : '自动刷新识别'}</button>
          <button onClick={() => { setDraft({ ...draft, episodes: [...draft.episodes, { id: '', scripts: [], assets: emptyAssets(), assetDir: '', output: '' }] }); setOriginIds(prev => [...prev, '']); }}><Plus size={15}/>添加集数</button>
        </div>
      </div>
      {draft.episodes.map((item, index) => <details key={index} className="mapping-episode" open={draft.episodes.length === 1 || item.id === episode || undefined}>
        <summary><ChevronDown size={14}/>{item.id || '新集数'}{item.assetDir ? ' · ' + item.assetDir : ''}</summary>
        <div className="stack map-episode-body">
          <div className="mapping-line">
            <Field label="集数标识"><input value={item.id} placeholder="EP01 / 第1集" onChange={e => episodeChange(index, { id: e.target.value })}/></Field>
            <button title="移除集数" disabled={draft.episodes.length === 1} onClick={() => { setDraft({ ...draft, episodes: draft.episodes.filter((_, n) => n !== index) }); setOriginIds(prev => prev.filter((_, n) => n !== index)); }}><Trash2 size={15}/>移除</button>
          </div>
          <div className="mapping-line">
            <Field label="本集统一资产目录（角色 / 场景 / 道具 / 站位 / 关键帧 / 音色）">
              <input value={item.assetDir ?? ''} placeholder="点击右侧选择该集的统一资产文件夹" onChange={e => episodeChange(index, { assetDir: e.target.value })}/>
            </Field>
            <button onClick={() => void pick(false, file => episodeChange(index, { assetDir: file }))}><FolderOpen size={15}/>点选</button>
            {item.assetDir && <button type="button" title="清空本集资产目录绑定" onClick={() => episodeChange(index, { assetDir: '' })}><X size={14}/>清空</button>}
          </div>
          <div className="mapping-line">
            <Field label="本集输出目录（可选）"><input value={item.output} placeholder="跟随默认输出目录" onChange={e => episodeChange(index, { output: e.target.value })}/></Field>
            <button onClick={() => void pick(true, file => episodeChange(index, { output: file }))}><FolderOpen size={15}/>点选</button>
            {item.output && <button type="button" title="清空本集输出目录" onClick={() => episodeChange(index, { output: '' })}><X size={14}/>清空</button>}
          </div>
        </div>
      </details>)}
      <div className="actions end"><button className="primary" disabled={busy} onClick={() => void save()}>保存绑定</button></div>
    </div>
  </Modal>;
}

export interface PermCheckNote {
  state: 'checking' | 'write' | 'readonly' | 'unknown' | 'error';
  summary: string;
  detail?: string;
  checkedAt: number;
}

export const AssetLibrary = memo(function AssetLibrary({ project, episode, view, onView, info, selection, onAsset, onAssetsToggle, onLock, onClassify, onReplace, onNote,
  onReset, onImport, onProject, onRefresh, onClassifyNew, onLinkCanvas, onCheckPermission, canvasAccess, canvasAccessReason, canvasAccessCheckedAt, permNote, videoHighlight, onClearVideoHighlight, promptFocused, autoUpload, onAutoUpload, onBatchUpload, uploadedPaths, uploadingPaths, canvasLinked, notify, minimize }: {
  project?: Project; episode: string; view: 'assets' | 'script'; onView(value: 'assets' | 'script'): void; info?: EpisodeInfo;
  selection: string[]; onAsset?: (path: string) => void; onAssetsToggle?: (paths: string[], select: boolean) => void; onLock(file: string, value: boolean): void;
  onClassify(file: string, role: AssetRole): void; onReplace(before: string, after: string): void;
  onNote(file: string, note: string): void; onReset?: () => void; onImport(file?: string): void; minimize(): void;
  onProject(project: Project): void; onRefresh?: () => void; onClassifyNew?: () => void; onLinkCanvas?: () => void;
  onCheckPermission?: () => void; canvasAccess?: CanvasAccess; canvasAccessReason?: string; canvasAccessCheckedAt?: number; permNote?: PermCheckNote;
  videoHighlight?: { title: string; count: number; loading?: boolean }; onClearVideoHighlight?: () => void; promptFocused?: boolean;
  autoUpload?: boolean; onAutoUpload?: (enabled: boolean) => void; onBatchUpload?: () => void; uploadedPaths?: Set<string>; uploadingPaths?: Set<string>; canvasLinked?: string;
  notify: Notify;
}) {
  const [filter, setFilter] = useState<AssetRole | 'all'>('all');
  const [query, setQuery] = useState('');
  useEffect(() => { setHistory(undefined); setPlaying(''); }, [project?.id, episode]);
  const [history, setHistory] = useState<{ id: string; text: string }>();
  const [replacePath, setReplacePath] = useState('');
  const [replacement, setReplacement] = useState('');
  const [noteEditor, setNoteEditor] = useState<{file: string; text: string}>();
  const [playing, setPlaying] = useState('');
  const [zoomAsset, setZoomAsset] = useState<Asset>();
  const [bindingDir, setBindingDir] = useState(false);
  const [overridingScript, setOverridingScript] = useState(false);
  const warnDismissKey = project && episode ? 'dismissScriptWarn:' + project.id + ':' + episode : '';
  const [warnDismissed, setWarnDismissed] = useState(false);
  useEffect(() => {
    if (!warnDismissKey) { setWarnDismissed(false); return; }
    try { setWarnDismissed(localStorage.getItem(warnDismissKey) === '1'); } catch { setWarnDismissed(false); }
  }, [warnDismissKey]);
  async function overrideEpisodeScript() {
    if (!project || !episode || overridingScript) return;
    setOverridingScript(true);
    try {
      const res = await invoke<{ project: Project; episode: string; name: string; chars: number; sliced: boolean } | null>('script:overrideEpisode', project.id, episode);
      if (res) {
        onProject(res.project);
        notify('已用子剧本「' + res.name + '」覆盖 ' + res.episode + '（' + res.chars + ' 字' + (res.sliced ? ' · 已自动截取对应集数' : '') + '，原版已自动备份）');
      }
    } catch (error) { notify('覆盖子剧本失败：' + message(error), true); }
    finally { setOverridingScript(false); }
  }
  const scroller = useRef<HTMLDivElement>(null);
  const delayedQuery = useDeferredValue(query.trim().toLowerCase());
  const [columns, setColumns] = useState(2);
  useEffect(() => {
    const element = scroller.current;
    if (!element || view !== 'assets') return;
    const observer = new ResizeObserver(() => setColumns(element.clientWidth >= 580 ? 4 : element.clientWidth >= 395 ? 3 : 2));
    observer.observe(element); return () => observer.disconnect();
  }, [view]);
  const locked = info?.locked ?? [];
  const selectionSet = useMemo(() => new Set(selection), [selection]);
  const assets = useMemo(() => {
    const byInitial = (a: Asset, b: Asset) => a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });
    return (info?.assets ?? [])
      .filter(asset => (filter === 'all' || asset.role === filter) && (asset.name + ' ' + (asset.note ?? '')).toLowerCase().includes(delayedQuery))
      .sort((a, b) => Number(selectionSet.has(b.path)) - Number(selectionSet.has(a.path)) || byInitial(a, b));
  }, [info?.assets, filter, delayedQuery, selectionSet]);
  const rows = useMemo(() => {
    const result: {key: string; assets: Asset[]}[] = [];
    const lockedPaths = new Set(info?.locked);
    if (lockedPaths.size) result.push({ key: 'locked', assets: [] });
    for (const group of [assets.filter(asset => lockedPaths.has(asset.path)), assets.filter(asset => !lockedPaths.has(asset.path))]) {
      for (let offset = 0; offset < group.length; offset += columns) result.push({ key: group[offset].path, assets: group.slice(offset, offset + columns) });
    }
    return result;
  }, [assets, info?.locked, columns]);
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, overscan: 4,
    getItemKey: index => rows[index].key, estimateSize: index => rows[index].key === 'locked' ? 30 : 148 });
  useEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [delayedQuery, filter, episode]);
  const replaceAsset = info?.assets.find(asset => asset.path === replacePath);
  const alternatives = info?.assets.filter(asset => asset.path !== replacePath && asset.role === replaceAsset?.role) ?? [];
  const replace = useCallback((file: string) => { setReplacePath(file); setReplacement(''); }, []);
  const currentAssetDir = episodeAssetLabel(project, episode);
  const visiblePaths = useMemo(() => assets.map(a => a.path), [assets]);
  const selectedInView = useMemo(() => visiblePaths.filter(p => selection.includes(p)).length, [visiblePaths, selection]);
  const allInViewSelected = visiblePaths.length > 0 && selectedInView === visiblePaths.length;
  async function bindEpisodeAssetDir() {
    if (!project || !episode) return;
    setBindingDir(true);
    try {
      const updated = await invoke<Project | null>('projects:setEpisodeAssetDir', project.id, episode);
      if (updated) { onProject(updated); notify('已绑定 ' + episode + ' 统一资产目录'); }
    } catch (error) { notify(message(error), true); }
    finally { setBindingDir(false); }
  }
  async function clearEpisodeAssetDir() {
    if (!project || !episode || bindingDir) return;
    setBindingDir(true);
    try {
      const updated = await invoke<Project | null>('projects:setEpisodeAssetDir', project.id, episode, '');
      if (updated) { onProject(updated); notify('已清空 ' + episode + ' 资产目录绑定（仅重置绑定，未删除本地文件）'); }
    } catch (error) { notify(message(error), true); }
    finally { setBindingDir(false); }
  }
  const effectivePermNote: PermCheckNote | undefined = permNote ?? (canvasLinked && (canvasAccessCheckedAt || canvasAccess) ? {
    state: canvasAccess === 'write' ? 'write' : canvasAccess === 'readonly' ? 'readonly' : 'unknown',
    summary: canvasAccess === 'write' ? '可操控（读写权限）' : canvasAccess === 'readonly' ? '仅观察权限（只读，不可操控）' : '已连通（可观察 · 操控权限待首次写入核验）',
    detail: canvasAccessReason,
    checkedAt: canvasAccessCheckedAt ?? 0,
  } : undefined);
  const card = (asset: Asset) => <AssetTile key={asset.path} asset={asset} selected={selection.includes(asset.path)} fixed={locked.includes(asset.path)}
    uploaded={!!uploadedPaths?.has(asset.path)} uploading={!!uploadingPaths?.has(asset.path)}
    playing={playing === asset.path} activate={onAsset} zoom={setZoomAsset} lock={onLock} classify={onClassify} play={setPlaying} note={setNoteEditor} replace={replace}/>;
  return <section className="pane assets-pane" data-prompt-focus={promptFocused ? 'true' : undefined} aria-label={view === 'assets' ? '资产库' : '本集剧本'}>
    <div className="pane-head left-pane-head"><div className="window-tabs">
      <button aria-pressed={view === 'assets'} className={view === 'assets' ? 'current' : ''} onClick={() => onView('assets')}><Boxes size={15}/>资产库</button>
      <button aria-pressed={view === 'script'} className={view === 'script' ? 'current' : ''} onClick={() => onView('script')}><FileText size={15}/>本集剧本</button>
    </div><div className="actions">
      <HelpTip text="只识别 EPXX/资产 目录（自动忽略工程、剪辑素材及 EP05-S1-xxx）；拖入新素材自动刷新归类；点「本集剧本」可一次上传整剧剧本自动分集（0 额度）。"/>
      <button className="icon-button" aria-label="最小化工程资产" onClick={minimize}><ChevronDown size={16}/></button>
    </div></div>
    {view === 'assets' ? <>
      <div className="asset-controls">
        {project && episode && <div className="section-heading">
          <small className="asset-directory-label" title={currentAssetDir ? '已实时监听此目录，拖入新文件将自动刷新归类：' + currentAssetDir : '尚未绑定本集统一资产文件夹'}>
            {currentAssetDir ? currentAssetDir : '未绑定本集资产目录'}
          </small>
          <div className="actions">
            {onRefresh && <button className="icon-button" title="零额度快速刷新目录与新增资产" aria-label="刷新资产目录" onClick={onRefresh}><RefreshCw size={13}/></button>}
            {onClassifyNew && <button className="icon-button" title="仅用 CLI 分类未能按目录/文件名自动归类的新增图片（省额度）" aria-label="分类新增未归类图片" onClick={onClassifyNew}><Sparkles size={13}/></button>}
            <button className="text-button" disabled={bindingDir} onClick={() => void bindEpisodeAssetDir()}>
              <FolderOpen size={13}/>{currentAssetDir ? '更换' : '绑定目录'}
            </button>
            {currentAssetDir && <button type="button" className="text-button danger-text" disabled={bindingDir} title="重置清空本集已选资产目录（不删硬盘文件）" onClick={() => void clearEpisodeAssetDir()}>
              <X size={13}/>清空
            </button>}
          </div>
        </div>}
        {project && episode && onAutoUpload && <div className="asset-canvas-row">
          <label className="check" title={canvasAccess === 'readonly' ? '当前画布仅有观察权限：' + (canvasAccessReason || '无法导入素材') : canvasLinked ? '勾选后，点击选中任意素材将自动导入画布：' + canvasLinked : '需先关联本集画布'}>
            <input type="checkbox" checked={!!autoUpload && canvasAccess !== 'readonly'} disabled={canvasAccess === 'readonly'} onChange={e => onAutoUpload(e.target.checked)}/>
            <CloudUpload size={13}/>选中自动传画布{canvasLinked ? ' · ' + canvasLinked : ''}
          </label>
          {effectivePermNote && <span className={'perm-mini-pill ' + effectivePermNote.state} tabIndex={0}>
            {effectivePermNote.state === 'checking' && <LoaderCircle size={11} className="spin"/>}
            {effectivePermNote.state === 'write' && <ShieldCheck size={11}/>}
            {effectivePermNote.state === 'readonly' && <Eye size={11}/>}
            <span className="pill-short">
              {effectivePermNote.state === 'checking' ? '检测中…' : effectivePermNote.state === 'write' ? '可操控' : effectivePermNote.state === 'readonly' ? '仅观察' : effectivePermNote.state === 'error' ? '检测失败' : '待核验'}
            </span>
            <span className="hover-detail-tip" role="tooltip">
              <strong>
                {effectivePermNote.summary}
                {effectivePermNote.checkedAt > 0 ? ' · ' + new Date(effectivePermNote.checkedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : ''}
              </strong>
              {effectivePermNote.detail && <small>{effectivePermNote.detail}</small>}
            </span>
          </span>}
          {videoHighlight && <span className="video-mini-pill" tabIndex={0}>
            {videoHighlight.loading ? <LoaderCircle size={11} className="spin"/> : <CheckSquare size={11}/>}
            <span className="pill-short">
              {videoHighlight.loading ? videoHighlight.title + ' · 读取中' : videoHighlight.title + ' · ' + videoHighlight.count + '项'}
            </span>
            {onClearVideoHighlight && <button type="button" className="mini-pill-close" title="退出联动高亮" aria-label="退出联动高亮" onClick={onClearVideoHighlight}><X size={11}/></button>}
            <span className="hover-detail-tip" role="tooltip">
              <strong>{videoHighlight.loading ? '正在读取「' + videoHighlight.title + '」已选资产…' : '「' + videoHighlight.title + '」已选资产 · 已勾选 ' + videoHighlight.count + ' 项'}</strong>
              <small>点右侧其他视频可切换查看，点「×」或手动点选资产退出联动</small>
            </span>
          </span>}
          <div className="actions canvas-row-end">
            {canvasLinked && onBatchUpload && selection.filter(p => !uploadedPaths?.has(p)).length >= 1 && <button className="text-button" title="一次打包批量防重上传全部已选未上传资产（最多 20 项/批）" onClick={onBatchUpload}>批量传 ({selection.filter(p => !uploadedPaths?.has(p)).length})</button>}
            {canvasLinked && onCheckPermission && <button className="text-button" disabled={effectivePermNote?.state === 'checking'} title="检测当前集画布是可操控还是仅观察权限（0 积分）" onClick={onCheckPermission}>{effectivePermNote?.state === 'checking' ? '检测中…' : '查权限'}</button>}
            {!canvasLinked && onLinkCanvas && <button className="text-button" onClick={onLinkCanvas}>关联画布</button>}
          </div>
        </div>}
        <label className="asset-search"><Search size={15}/><input aria-label="搜索资产" value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索名称或音色备注"/></label>
        <div className="asset-filter-row">
          <div className="asset-filters" aria-label="筛选资产">{[['all', '全部'], ...Object.entries(roles)].map(([key, label]) =>
            <button className={filter === key ? 'active' : ''} aria-pressed={filter === key} key={key}
              onClick={() => setFilter(key as AssetRole | 'all')}>{label}</button>)}</div>
          {onAssetsToggle && visiblePaths.length > 0 && <button type="button" className="text-button select-all-cat"
            title={allInViewSelected ? '取消选中当前栏目的全部资产' : '一键选中当前栏目的全部 ' + visiblePaths.length + ' 项资产'}
            onClick={() => onAssetsToggle(visiblePaths, !allInViewSelected)}>
            {allInViewSelected ? <><CheckSquare size={12}/>取消</> : <><Square size={12}/>全选</>}
          </button>}
        </div>
      </div>
      <div className="pane-scroll asset-body" ref={scroller} data-asset-count={assets.length}>
        <div className="virtual-asset-list" style={{ height: virtual.getTotalSize() }}>
          {virtual.getVirtualItems().map(row => <div className="virtual-asset-row" key={row.key} data-index={row.index}
            ref={virtual.measureElement} style={{ transform: 'translateY(' + row.start + 'px)' }}>
            {rows[row.index].key === 'locked' ?
              <div className="section-heading pinned-assets"><h3><Lock size={13}/>已锁定</h3>{onReset && <button className="text-button" onClick={onReset}>重置为锁定资产 · {locked.length}</button>}</div> :
              <div className="asset-grid" style={{ gridTemplateColumns: 'repeat(' + columns + ',minmax(0,1fr))' }}>{rows[row.index].assets.map(card)}</div>}
          </div>)}
        </div>
        {!assets.length && <div className="asset-placeholder"><Image size={21}/>
          <span>{project ? (currentAssetDir ? '当前目录下没有匹配的资产文件' : '请为本集绑定 1 个统一资产目录（含人物/场景/道具/站位/关键帧/音色）') : '手动绑定本地工程后可查看参考资产'}</span>
          {project && episode && <button disabled={bindingDir} onClick={() => void bindEpisodeAssetDir()}><FolderOpen size={14}/>绑定本集资产文件夹</button>}
        </div>}
      </div>
    </> : <div className="pane-scroll script-reader">
      <div className="script-box" onDragOver={e => { if (project) e.preventDefault(); }} onDrop={e => {
        e.preventDefault();
        const file = e.dataTransfer.files[0];
        if (project && file) onImport(window.workbench.droppedFile(file) || undefined);
      }}>
        <div className="actions wrap">
          {project && <button className="primary" title="为当前整个工程项目一次性上传整剧剧本，自动切分并绑定全部分集" onClick={() => onImport()}><Upload size={14}/>上传整剧剧本</button>}
          {project && episode && <button disabled={overridingScript} title="选取单个子剧本文件覆盖本集剧情（原剧本自动留备份，不影响其他集）" onClick={() => void overrideEpisodeScript()}><FileUp size={14}/>{overridingScript ? '覆盖中…' : '覆盖本集子剧本'}</button>}
        </div>
        {!!info?.history.length && <Field label="剧本版本"><Combo aria-label="剧本版本" value={history?.id ?? ''} onValueChange={value => {
          const id = value;
          if (!id) setHistory(undefined);
          else if (project) void invoke<string>('script:version', project.id, episode, id).then(text => setHistory({ id, text })).catch(() => setHistory(undefined));
        }}><Choice value="">当前生效剧本</Choice>{info.history.map(version => <Choice value={version.id} key={version.id}>
          {version.backup ? '备份 · ' : '历史 · '}{version.name} · {new Date(version.time).toLocaleString('zh-CN')}</Choice>)}</Combo></Field>}
        {!!info?.scriptWarnings?.length && !warnDismissed && <div className="script-warning-bar feedback">
          <details>
            <summary>有 {info.scriptWarnings.length} 个剧本文件未读入</summary>
            <ul>{info.scriptWarnings.map(warning => <li key={warning}>
              <span>{warning}</span>
              <button type="button" className="text-button" onClick={() => void overrideEpisodeScript()}>选子剧本覆盖本集</button>
            </li>)}</ul>
          </details>
          <button type="button" className="icon-button" title="关闭并忽略此提示" aria-label="关闭未读入提示" onClick={() => {
            setWarnDismissed(true);
            if (warnDismissKey) { try { localStorage.setItem(warnDismissKey, '1'); } catch { /* ignore */ } }
          }}><X size={13}/></button>
        </div>}
        {info?.prevBridge && !history && <details className="script-bridge">
          <summary>承接上一集 · {info.prevBridge.episode} 尾声（点击展开衔接剧情）</summary>
          <p>{info.prevBridge.excerpt}</p>
        </details>}
        <article className="script-full">{(history?.text ?? info?.script) || '暂未上传剧本。点击上方「上传整剧剧本」为本工程一次性自动切分全集，或点「覆盖本集子剧本」单独导入本集。'}</article>
        {info?.nextBridge && !history && <details className="script-bridge">
          <summary>衔接下一集 · {info.nextBridge.episode} 开场（点击展开后续剧情）</summary>
          <p>{info.nextBridge.excerpt}</p>
        </details>}
      </div>
    </div>}
    {zoomAsset && <MediaViewer image={zoomAsset.kind==='image'} title={roles[zoomAsset.role]+' · '+zoomAsset.name} onDismiss={()=>setZoomAsset(undefined)}>
      {zoomAsset.kind==='video'?<video controls autoPlay playsInline src={zoomAsset.url}/>:<img src={zoomAsset.url} alt={zoomAsset.name} title={zoomAsset.path}/>}
    </MediaViewer>}
    {noteEditor && <Modal title="编辑音色说明" onClose={() => setNoteEditor(undefined)}><div className="dialog-body stack">
      <Field label="音色备注"><textarea rows={5} maxLength={1800} value={noteEditor.text} onChange={e => setNoteEditor({ ...noteEditor, text: e.target.value })}/></Field>
      <button className="primary" onClick={() => { onNote(noteEditor.file, noteEditor.text); setNoteEditor(undefined); }}>保存音色说明</button>
    </div></Modal>}
    {replaceAsset && <Modal title="更换同类资产" onClose={() => setReplacePath('')}><div className="dialog-body stack">
      <Field label="选择替代资产"><Combo value={replacement} onValueChange={value => setReplacement(value)}>
        <Choice value="">选择一项</Choice>{alternatives.map(asset => <Choice value={asset.path} key={asset.path}>{asset.name}</Choice>)}
      </Combo></Field><button className="primary" disabled={!replacement} onClick={() => { onReplace(replacePath, replacement); setReplacePath(''); }}>确认更换</button>
    </div></Modal>}
  </section>;
});

const AssetTile = memo(function AssetTile({ asset, selected, fixed, uploaded, uploading, playing, activate, zoom, lock, classify, play, note, replace }: {
  asset: Asset; selected: boolean; fixed: boolean; uploaded?: boolean; uploading?: boolean; playing: boolean; activate?: (file: string) => void;
  zoom(asset: Asset): void; lock(file: string, locked: boolean): void; classify(file: string, role: AssetRole): void;
  play(file: string): void; note(value: {file: string; text: string}): void; replace(file: string): void;
}) {
  const [error, setError] = useState(false);
  useEffect(() => setError(false), [asset.thumb]);
  return <article className={'asset-item ' + (selected ? 'selected' : '') + (fixed ? ' locked' : '')}>
    <div className="asset-thumb-wrap">
      <button className="asset-card" disabled={!activate} aria-pressed={selected} title={asset.path} onClick={() => activate?.(asset.path)}>
        {asset.kind === 'image' && !error ? <img src={asset.thumb ?? asset.url} alt="" loading="lazy" decoding="async"
          onError={() => setError(true)}/> :
          <div className="asset-glyph">
            {asset.kind==='video'?<Film size={23}/>:asset.kind === 'audio' ? <Headphones size={20}/> : asset.kind === 'image' ? <Image size={20}/> : <FileText size={20}/>}</div>}
        <span>{asset.name}</span><i>{selected ? '✓' : ''}</i>
      </button>
      {(uploading || uploaded) && <span className={'asset-upload-chip ' + (uploading ? 'busy' : 'done')} title={uploading ? '正在上传到本集画布…' : '已上传到本集画布（无需重复上传）'}>
        {uploading ? <LoaderCircle size={11} className="spin"/> : <Cloud size={11}/>}
      </span>}
      {asset.kind==='video' && <button className="asset-zoom-btn" title="播放参考视频" aria-label={'播放参考视频 '+asset.name} onClick={()=>zoom(asset)}><Film size={14}/></button>}
      {asset.kind === 'image' && !error && <button type="button" className="asset-zoom-btn" title="放大查看原图" aria-label={'放大查看 ' + asset.name}
        onClick={e => { e.stopPropagation(); zoom(asset); }}><ZoomIn size={13}/></button>}
    </div>
    {asset.kind === 'audio' && (playing ? <audio controls autoPlay preload="metadata" aria-label={'试听 ' + asset.name} src={asset.url}/> :
      <button className="text-button" aria-label={'试听 ' + asset.name} onClick={() => play(asset.path)}><Headphones size={12}/>试听</button>)}
    {asset.note && <p className="asset-note">{asset.note}</p>}
    {asset.role === 'voice' && <button className="text-button" onClick={() => note({ file: asset.path, text: asset.note ?? '' })}>音色说明</button>}
    <div className="asset-actions">
      <button aria-label={(fixed ? '解锁 ' : '锁定 ') + asset.name} title={fixed ? '解锁' : '锁定'} className="icon-button" onClick={() => lock(asset.path, !fixed)}>{fixed ? <Lock size={12}/> : <Unlock size={12}/>}</button>
      {selected && <button className="icon-button" title="更换" aria-label={'更换 ' + asset.name} onClick={() => replace(asset.path)}><ArrowLeftRight size={12}/></button>}
      <Combo disabled={asset.kind==='video'} aria-label={'归类 ' + asset.name} value={asset.role} onValueChange={value => classify(asset.path, value as AssetRole)}>
        {Object.entries(roles).filter(([key])=>key!=='video'||asset.kind==='video').map(([key, label]) => <Choice value={key} key={key}>{label}</Choice>)}
      </Combo>
    </div>
  </article>;
});
