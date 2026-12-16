import { CopyEditor } from './prompt-copy';
import { MediaViewer } from './media-viewer';
import { ClipPicker, type ClipListing } from './clip-picker';
import { Choice, Combo } from './combo';
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import { ArrowDownToLine, Cable, CheckSquare, ClipboardPaste, Check, Clapperboard, Clock3, Copy, Crosshair, ChevronDown, Download, ExternalLink, Eye, EyeOff, Film, FolderKanban, FolderOpen, Globe2, Headphones, Image as ImageIcon, LayoutGrid, Link2, ListChecks, Pencil, Play, Star, Layers3, List, LoaderCircle, Plus, RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import type { Asset, CanvasPermissionReport, Config, Job, Project, Result, Route, Scan, Segment, VideoGenOptions, WorkSpec } from '../shared';
import type { RemotePage, RemoteRow } from '../remote';
import { invoke, message } from './client';
import { Modal, routeOptions, type Notify } from './ui';
import { HelpTip } from './guide-modal';
import { loadSavedVideoPrefs, VideoPresetBar } from './video-preset-bar';
import { extractMentionedAssets, hasAssetMentions, PromptRichView } from './prompt-mentions';

export type Start = (action: WorkSpec['action'], route: string, segment?: Segment) => void;
const number = (value: number) => String(value).padStart(2, '0');
export const segmentLabel = (segment: { shot: number; part: number }) => '镜' + number(segment.shot) + '_第' + number(segment.part) + '段';
const labels: Record<Job['spec']['action'], string> = { identify: '识别结构', split: '拆分剧本', prompt: '智能体出词',
  canvas: '推送画布', batchCanvas: '批量并发生成', result: '拉取画布结果', correct: '对话纠偏', entities: '剧本实体提取', scriptReview: '剧本分集识别', mcpParse: 'MCP 配置解析', learnEpisode: '学习集数目录' };
const time = (timestamp: number) => new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' }).format(timestamp);

export function RouteButton({ config, scan, route, onRun, text, shortText, icon, primary, disabled, mode }: {
  config: Config; scan: Scan; route: Route; onRun: (engine: string) => void; text: string; shortText?: string;
  icon: React.ReactNode; primary?: boolean; disabled?: boolean; mode?: 'result';
}) {
  const [manual, setManual] = useState('');
  const options = routeOptions(config, scan, route);
  const chosen = [manual, config.routes[route]].find(id => options.some(option => option.id === id)) || options[0]?.id || '';
  return <div className={'route-control ' + (primary ? 'route-primary' : '')}>
    <button title={chosen ? text : '配置可用引擎'} aria-label={shortText ? text : undefined} className={primary ? 'primary' : ''} disabled={disabled}
      onClick={() => onRun(chosen)}>{icon}<span>{shortText ?? text}</span></button>
    {options.length > 0 && <Combo className="route-choice" aria-label={(mode === 'result' ? '拉取结果' : text) + '引擎'} value={chosen}
        disabled={disabled} triggerText={options.find(option => option.id === chosen)?.name.replace(/ CLI$/, '')} onValueChange={setManual}>
        {options.map(option => <Choice key={option.id} value={option.id}>{option.name}</Choice>)}</Combo>}
  </div>;
}

function AutoTextarea({ value, minHeight = 56, maxHeight = 420, className, readOnly, placeholder, maxLength, autoFocus, textareaRef, onFocus, onBlur, onKeyDown, onClick, onSelect, onChange }: {
  value: string; minHeight?: number; maxHeight?: number; className?: string; readOnly?: boolean;
  placeholder?: string; maxLength?: number; autoFocus?: boolean; textareaRef?: React.RefObject<HTMLTextAreaElement | null>;
  onFocus?: () => void; onBlur?: () => void; onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onClick?: (e: React.MouseEvent<HTMLTextAreaElement>) => void; onSelect?: (e: React.SyntheticEvent<HTMLTextAreaElement>) => void;
  onChange?: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
}) {
  const internalRef = useRef<HTMLTextAreaElement>(null);
  const ref = textareaRef ?? internalRef;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const resize = () => {
      el.style.height = '0px';
      const next = Math.max(minHeight, Math.min(maxHeight, el.scrollHeight + 4));
      el.style.height = next + 'px';
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [value, minHeight, maxHeight, ref]);
  return <textarea ref={ref} autoFocus={autoFocus} className={className} value={value} readOnly={readOnly} placeholder={placeholder} maxLength={maxLength}
    onFocus={onFocus} onBlur={onBlur} onKeyDown={onKeyDown} onClick={onClick} onSelect={onSelect} onChange={onChange}/>;
}

function MentionPromptEditor({
  segment,
  assets,
  editing,
  onEditingChange,
  onFocusChange,
  onChange,
}: {
  segment: Segment;
  assets?: Asset[];
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  onFocusChange?: (focused: boolean) => void;
  onChange: (prompt: string) => void;
}) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const blurTimer = useRef<number>(0);
  const [mentionCtx, setMentionCtx] = useState<{ start: number; end: number; query: string } | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);

  // Only list assets already selected in the left AssetLibrary for this segment (secondary verification of canvas connections!), sorted by initial letter
  const selectedCandidates = (() => {
    const pickedSet = new Set(segment.assets);
    const byInitial = (a: Asset, b: Asset) => a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });
    return (assets ?? []).filter(a => pickedSet.has(a.path) && a.kind !== 'note').sort(byInitial);
  })();

  const filteredCandidates = mentionCtx
    ? selectedCandidates.filter(a => !mentionCtx.query || a.name.toLowerCase().includes(mentionCtx.query.toLowerCase()))
    : [];

  useEffect(() => { setActiveIdx(0); }, [mentionCtx?.query, filteredCandidates.length]);
  useEffect(() => () => { clearTimeout(blurTimer.current); }, []);

  function syncMentionFromCursor(val: string, caret: number) {
    const before = val.slice(0, caret);
    const m = /(?:^|[\s,，。；;：:(\[（【`])@([^\s@\[\]\r\n]{0,40})$/.exec(before);
    if (m) {
      const query = m[1];
      const atPos = caret - query.length - 1;
      setMentionCtx({ start: atPos, end: caret, query });
    } else {
      setMentionCtx(null);
    }
  }

  function insertAsset(asset: Asset) {
    if (!mentionCtx) return;
    const prefix = segment.prompt.slice(0, mentionCtx.start);
    const suffix = segment.prompt.slice(mentionCtx.end);
    const inserted = '@[' + asset.name + '] ';
    const nextText = prefix + inserted + suffix;
    const nextCaret = prefix.length + inserted.length;
    onChange(nextText);
    setMentionCtx(null);
    window.requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      }
    });
  }

  const hasMentions = hasAssetMentions(segment.prompt, assets);
  const showRich = hasMentions && !editing;
  const liveMentions = editing && hasMentions ? extractMentionedAssets(segment.prompt, assets, segment.assets) : [];

  return <div className="field mention-editor-wrap">
    <div className="prompt-field-head">
      <span>分镜提示词</span>
      {hasMentions && <button type="button" className="text-button"
        onMouseDown={e => e.preventDefault()}
        onClick={() => onEditingChange(!editing)}>
        {editing ? <><Eye size={12}/>卡片视图</> : <><Pencil size={12}/>编辑原文</>}
      </button>}
    </div>
    {showRich ? (
      <PromptRichView className="segment-prompt-rich" text={segment.prompt} assets={assets} selectedPaths={segment.assets}
        title="点击进入编辑模式（输入 @ 可快捷选择已选资产）" onClick={() => onEditingChange(true)}/>
    ) : (
      <div className="mention-textarea-box">
        <AutoTextarea textareaRef={inputRef} className="prompt-text" maxLength={30000} value={segment.prompt}
          autoFocus={editing}
          minHeight={54} maxHeight={420}
          placeholder="输入 @ 可快捷选择左侧已选资产，或从右侧智能体出词窗口粘贴提示词。"
          onFocus={() => {
            clearTimeout(blurTimer.current);
            if (!editing) onEditingChange(true);
            onFocusChange?.(true);
            const el = inputRef.current;
            if (el) syncMentionFromCursor(el.value, el.selectionStart ?? el.value.length);
          }}
          onBlur={() => {
            blurTimer.current = window.setTimeout(() => {
              setMentionCtx(null);
              onFocusChange?.(false);
              onEditingChange(false);
            }, 140);
          }}
          onClick={e => syncMentionFromCursor(e.currentTarget.value, e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
          onSelect={e => syncMentionFromCursor(e.currentTarget.value, e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
          onKeyDown={e => {
            if (!mentionCtx) return;
            if (e.key === 'Escape') { e.preventDefault(); setMentionCtx(null); return; }
            if (!filteredCandidates.length) return;
            if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIdx(i => (i + 1) % filteredCandidates.length); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIdx(i => (i - 1 + filteredCandidates.length) % filteredCandidates.length); }
            else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); insertAsset(filteredCandidates[Math.min(activeIdx, filteredCandidates.length - 1)]); }
          }}
          onChange={e => {
            const val = e.target.value;
            const caret = e.target.selectionStart ?? val.length;
            onChange(val);
            syncMentionFromCursor(val, caret);
          }}/>
        {mentionCtx && <div className="mention-picker" role="listbox" aria-label="快捷选择已选资产" onMouseDown={e => e.preventDefault()}>
          <div className="mention-picker-list">
            {filteredCandidates.length ? filteredCandidates.map((asset, idx) => (
              <button type="button" role="option" aria-selected={idx === activeIdx}
                key={asset.path}
                className={'mention-option ' + (idx === activeIdx ? 'active' : '')}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => insertAsset(asset)}>
                <span className={'mention-opt-thumb ' + (asset.kind === 'audio' ? 'is-audio' : '')}>
                  {asset.kind === 'image' && (asset.thumb || asset.url)
                    ? <img src={asset.thumb ?? asset.url} alt=""/>
                    : asset.kind === 'audio' ? <Headphones size={16}/> : <ImageIcon size={16}/>}
                </span>
                <span className="mention-opt-text">
                  <strong>{asset.name}</strong>
                  <small>{asset.kind === 'audio' ? '音频' : '图片'}</small>
                </span>
              </button>
            )) : <div className="mention-empty">
              {selectedCandidates.length ? '未在已选资产中匹配到「' + mentionCtx.query + '」' : '本段尚未在左侧资产库勾选资产（请先勾选再 @ 引用）'}
            </div>}
          </div>
          <div className="mention-picker-foot">
            <span>↑↓ 导航</span>
            <span>↵ 选择</span>
            <span>Esc 关闭</span>
          </div>
        </div>}
      </div>
    )}
    {liveMentions.length > 0 && <div className="prompt-live-chips" aria-label="已自动识别的引用资产">
      {liveMentions.map(item => (
        <span key={item.asset?.path ?? item.label} className={'inline-asset-chip ' + (item.asset ? (item.isAudio ? 'is-audio' : 'is-image') : 'is-missing')}>
          {item.asset && item.asset.kind === 'image' && (item.asset.thumb || item.asset.url)
            ? <img className="inline-chip-thumb" src={item.asset.thumb ?? item.asset.url} alt=""/>
            : item.asset?.kind==='video' ? <span className="inline-chip-glyph"><Film size={12}/></span> : item.isAudio ? <span className="inline-chip-glyph"><Headphones size={12}/></span> : <span className="inline-chip-glyph"><ImageIcon size={12}/></span>}
          <span className="inline-chip-name">{item.label}</span>
        </span>
      ))}
    </div>}
  </div>;
}

export interface PreviewFocus {
  kind: 'remote' | 'local';
  videoId: string;
  title: string;
  prompt: string;
  assetPaths: string[];
  unmatchedAssets?: string[];
  loading?: boolean;
  matchedSegmentId?: string;
}

export const Storyboard = memo(function Storyboard({ segments, selection, project, projectObj, episode, assets, config, scan, jobs, drafts, onSelect, onDraft, onEdit, onAdd,
  onDelete, onBind, onRun, onProject, onQuickGenerate, onBatchGenerate, previewFocus, onClearPreviewFocus, onImportPreviewFocus, onPromptFocusChange, minimize, notify }: {
  segments: Segment[]; selection: string; project: boolean; projectObj?: Project; episode?: string; assets?: Asset[]; config: Config; scan: Scan; jobs: Job[];
  drafts: Record<string, Segment>; onSelect: (id: string) => void; onDraft: (value: Segment) => void;
  onEdit: (id: string) => void; onAdd: (shot?: number) => void; onDelete: (id: string) => void; onBind: () => void; onRun: Start;
  onProject?: (value: Project) => void; onQuickGenerate?: (segment: Segment, route: string, videoOptions: VideoGenOptions) => void;
  onBatchGenerate?: (segments: Segment[], route: string, videoOptions: VideoGenOptions) => void;
  previewFocus?: PreviewFocus; onClearPreviewFocus?: () => void; onImportPreviewFocus?: (focus: PreviewFocus) => void;
  onPromptFocusChange?: (focused: boolean) => void;
  minimize(): void; notify: Notify;
}) {
  const [removing, setRemoving] = useState('');
  const [editingPromptId, setEditingPromptId] = useState('');
  const [batchMode, setBatchMode] = useState(false);
  const [batchIds, setBatchIds] = useState<string[]>([]);
  const [shots] = useAutoAnimate<HTMLDivElement>();
  const [sentCopy,setSentCopy]=useState<{key:string;text:string}>();
  const [inputMode,setMode]=useState(loadSavedVideoPrefs(projectObj).inputMode);
  useEffect(()=>{setSentCopy(undefined);},[projectObj?.id,episode,selection,inputMode]);
  const [resuming,resume]=useState(false);
  const [webChoice,setWebChoice]=useState(loadSavedVideoPrefs(projectObj).model?.startsWith('@web:')??false);
  const livePresetRef = useRef<VideoGenOptions>(loadSavedVideoPrefs(projectObj));
  useEffect(() => { livePresetRef.current = loadSavedVideoPrefs(projectObj);setMode(livePresetRef.current.inputMode);setWebChoice(!!livePresetRef.current.model?.startsWith('@web:')); }, [projectObj?.id, JSON.stringify(projectObj?.videoPrefs ?? {})]);
  useEffect(() => { setBatchIds([]); setBatchMode(false); }, [projectObj?.id, episode]);
  useEffect(() => {
    if (!selection) return;
    const el = document.querySelector<HTMLElement>('[data-segment-id="' + selection + '"]');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [selection]);
  const canvasOptions = routeOptions(config, scan, 'canvas');
  const activeCanvasRoute = [episode && projectObj?.canvasLinks?.[episode]?.serverId, config.routes.canvas, canvasOptions[0]?.id]
    .find((id): id is string => Boolean(id) && canvasOptions.some(o => o.id === id)) ?? canvasOptions[0]?.id ?? '';
  const resolvedSegments = segments.map(record => drafts[record.id] ?? record);
  const readySegments = resolvedSegments.filter(seg => seg.prompt.trim().length > 0);
  const pickedBatch = resolvedSegments.filter(seg => batchIds.includes(seg.id));
  const batchJobs = jobs.filter(job => job.spec.action === 'batchCanvas' && job.spec.projectId === projectObj?.id && job.spec.episode === episode && (job.state === 'running' || job.state === 'queued'));
  function toggleBatchId(id: string) {
    setBatchIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : (prev.length >= 20 ? (notify('单次批量并发最多选择 20 段分镜'), prev) : [...prev, id]));
  }
  return <section className="pane storyboard-pane" aria-label="镜头分段">
    <div className="pane-head"><div><Clapperboard size={17}/><h2>镜头分段</h2><span className="count">{segments.length}</span></div>
      <div className="pane-actions">
        {project && segments.length > 0 && onBatchGenerate && <button className={batchMode ? 'current' : ''} onClick={() => { setBatchMode(v => !v); if (batchMode) setBatchIds([]); }} title="勾选多段分镜一次性并发提交生成（最多 20 段）"><ListChecks size={14}/>{batchMode ? '退出批量' : '批量并发'}</button>}
        {project && <button onClick={() => onAdd()} title="手动添加镜头"><Plus size={14}/>添加镜头</button>}
        <HelpTip text="支持无阻塞逐段提交：填完下一段点「确认生成视频」立即并发发到画布（最高 20 并发不排队）；也可点「批量并发」一次勾选多段齐发（全部新开窗口，绝不篡改旧窗口）。"/>
        <button className="icon-button" aria-label="最小化剧本与镜头" onClick={minimize}><ChevronDown size={16}/></button></div></div>
    {batchMode && <div className="settings-card stack" style={{ margin: '6px 10px', padding: '8px 10px' }}>
      <div className="section-heading">
        <small>已选 <strong>{pickedBatch.length}</strong> / 20 段（有词分段 {readySegments.length} 段）</small>
        <div className="actions">
          <button type="button" className="text-button" onClick={() => setBatchIds(readySegments.slice(0, 20).map(s => s.id))}>全选有词分段</button>
          <button type="button" className="text-button" onClick={() => setBatchIds([])}>清空</button>
          <button type="button" data-video-action="submit" className="primary" disabled={!pickedBatch.length||webChoice} onClick={event => {
            if(!event.isTrusted)return;
            const invalid = pickedBatch.find(s => !s.prompt.trim());
            if (invalid) { notify(segmentLabel(invalid) + ' 尚未填写提示词', true); return; }
            onBatchGenerate?.(pickedBatch, activeCanvasRoute, { ...livePresetRef.current });
            setBatchMode(false);
            setBatchIds([]);
          }}><Play size={13}/>一键并发生成 ({pickedBatch.length}段)</button>
        </div>
      </div>
      <small className="muted">按当前生视频预设一次性提交到本集画布（全部新开窗口 + 批量防重传资产），失败节点保留原位不覆盖。</small>
    </div>}
    {batchJobs.map(job => <div className="feedback" key={job.id} role="status" style={{ margin: '4px 10px' }}><LoaderCircle size={13}/> {job.detail}</div>)}
    {!segments.length && !previewFocus && <div className="pane-empty storyboard-empty"><div className="empty-icon"><Clapperboard size={27}/></div>
      <h3>暂无手动分段</h3><p>{project ? '请直接在右侧「智能体出词」生成提示词并自主复制；如需归档或推送 MCP，可点击下方手动添加镜头。' : '绑定本地工程后即可开始制作。'}</p>
      <button onClick={project ? () => onAdd() : onBind}><Plus size={15}/>{project ? '手动添加镜头' : '绑定工程'}</button></div>}
    <div className="pane-scroll shot-list" ref={shots}>
      {previewFocus && <div className={'preview-focus-card ' + (previewFocus.prompt.trim().length > 100 ? 'is-long' : 'is-compact')} role="region" aria-label="当前预览视频提示词与关联资产">
        <div className="preview-focus-head">
          <div className="preview-focus-title">
            <Film size={13}/>
            <strong>{previewFocus.title}</strong>
            <span className="preview-focus-pill">{previewFocus.kind === 'remote' ? '画布视频' : '本地视频'}</span>
            {!previewFocus.loading && <small className="preview-focus-count">· {previewFocus.assetPaths.length} 项资产</small>}
          </div>
          <div className="actions">
            {previewFocus.prompt && <button type="button" className="text-button" title="复制该视频的提示词" onClick={() => { void navigator.clipboard.writeText(previewFocus.prompt).then(() => notify('已复制视频提示词')).catch(() => notify('复制失败', true)); }}><Copy size={12}/>复制</button>}
            {!previewFocus.matchedSegmentId && onImportPreviewFocus && project && !previewFocus.loading && <button type="button" className="text-button" title="将此视频的提示词与关联资产导入为一个新镜头分段" onClick={() => onImportPreviewFocus(previewFocus)}><Plus size={12}/>转为分段</button>}
            {onClearPreviewFocus && <button type="button" className="icon-button" title="关闭视频提示词联动视图" aria-label="关闭联动视图" onClick={onClearPreviewFocus}><X size={13}/></button>}
          </div>
        </div>
        {(previewFocus.loading || (previewFocus.unmatchedAssets && previewFocus.unmatchedAssets.length > 0)) && <div className="preview-focus-meta">
          {previewFocus.loading
            ? <span><LoaderCircle size={11} className="spin"/> 正在读取画布节点的提示词与关联资产…</span>
            : <span>仅画布资产：{previewFocus.unmatchedAssets!.slice(0, 4).join('、') + (previewFocus.unmatchedAssets!.length > 4 ? '…' : '')}</span>}
        </div>}
        {!previewFocus.loading && (previewFocus.prompt
          ? (hasAssetMentions(previewFocus.prompt, assets)
            ? <PromptRichView className="preview-focus-prompt" text={previewFocus.prompt} assets={assets} selectedPaths={previewFocus.assetPaths}/>
            : <AutoTextarea className="prompt-text preview-focus-prompt" readOnly value={previewFocus.prompt} minHeight={52} maxHeight={440}/>)
          : <small className="muted">该视频节点未记录文字提示词（可能是纯图生视频或旧版节点）。</small>)}
      </div>}
      {segments.map((record, index) => {
        const segment = drafts[record.id] ?? record;
        const active = record.id === selection;
        const copyKey=active?JSON.stringify([projectObj?.id,episode,record.id,segment.prompt,segment.assets,inputMode]):'';
        const copy=sentCopy?.key===copyKey?sentCopy.text:undefined;
        const link=episode?projectObj?.canvasLinks?.[episode]:undefined;
        const last=active&&link&&link.serverId===activeCanvasRoute?Object.values(projectObj?.canvasRuns??{})
          .filter(x=>x.segmentId===record.id&&x.episode===episode&&x.serverId===activeCanvasRoute&&x.projectId===link.projectId&&x.canvasId===link.canvasId)
          .sort((a,b)=>b.createdAt-a.createdAt)[0]:undefined;
        const page=last?.webPrice;
        const webOnly=webChoice||(copy??segment.prompt).length>10000;
        const outgoing=copy?{...segment,prompt:copy}:segment;
        const first = index === 0 || segments[index - 1].shot !== record.shot;
        const activeJobs = jobs.filter(job => job.spec.segment?.id === record.id && (job.state === 'running' || job.state === 'queued'));
        const running = activeJobs.length;
        const canvasJob = activeJobs.find(job => job.spec.action === 'canvas' || job.spec.action === 'result');
        return <div key={record.id}>
          {first && <div className="shot-group"><span><Layers3 size={13}/>镜头 {number(record.shot)}</span><button className="text-button" onClick={() => onAdd(record.shot)}><Plus size={13}/>添加段</button></div>}
          <article className={'segment-card ' + (active ? 'active' : '')} data-segment-id={record.id}>
            <div className="segment-head">
              {batchMode && <input type="checkbox" aria-label={'选择批量生成 ' + segmentLabel(record)} checked={batchIds.includes(record.id)} onChange={() => toggleBatchId(record.id)} style={{ marginRight: 4 }}/>}
              <button className="segment-select" onClick={() => onSelect(record.id)} aria-expanded={active}><span>{segmentLabel(record)}</span>
                {segment.title && <small>{segment.title}</small>}</button>
              {running > 0 && <span className="count running" title={canvasJob?.detail || '任务运行中'}><LoaderCircle size={12}/>{canvasJob ? ('videoOptions' in canvasJob.spec&&canvasJob.spec.videoOptions?.submit===false?'建框中':canvasJob.spec.action==='result'?'拉取中':'生成中') : running}</span>}
              <button className="icon-button" title="从剪贴板一键填入" aria-label="从剪贴板一键填入" onClick={() => void invoke<string>('clipboard:readPrompt').then(prompt => { if (!prompt) { notify('剪贴板没有文字'); return; } onSelect(record.id); onDraft({ ...segment, prompt }); }).catch(error => notify(message(error), true))}><ClipboardPaste size={15}/></button>
              <button className="icon-button" title="编辑镜头编号和标题" onClick={() => onEdit(record.id)}><List size={15}/></button>
              <button className="icon-button delete" title="删除分段" onClick={() => setRemoving(removing === record.id ? '' : record.id)}><Trash2 size={14}/></button>
            </div>
            {removing === record.id && <div className="confirm-row"><span>删除此分段？已生成素材会保留。</span>
              <button onClick={() => setRemoving('')}>取消</button><button className="danger" onClick={() => { setRemoving(''); onDelete(record.id); }}>删除</button></div>}
            {active && <div className={'segment-content ' + (segment.prompt.trim().length > 100 ? 'is-long' : 'is-compact')}>
              <MentionPromptEditor
                segment={segment}
                assets={assets}
                editing={editingPromptId === segment.id}
                onEditingChange={ed => setEditingPromptId(ed ? segment.id : '')}
                onFocusChange={onPromptFocusChange}
                onChange={prompt => onDraft({ ...segment, prompt })}
              />
              <small>{segment.assets.length} 项已选资产{episode && projectObj?.canvasLinks?.[episode] ? ' · 目标画布：' + projectObj.canvasLinks[episode].canvasTitle : ''}</small>
              {canvasJob && <div className="feedback" role="status"><LoaderCircle size={13}/> {canvasJob.detail}</div>}
              <CopyEditor segment={segment} assets={assets??[]} mode={inputMode??'multimodal'} config={config} scan={scan} copy={copy} apply={text=>setSentCopy(text?{key:copyKey,text}:undefined)}/>
              <VideoPresetBar project={projectObj} episode={episode ?? ''} serverId={activeCanvasRoute} onProject={onProject} onChange={next => { livePresetRef.current = next; setMode(next.inputMode);setWebChoice(!!next.model?.startsWith('@web:')); }}/>
              {webOnly&&<small>在 Chrome 或 Edge 打开本集画布，建框后自动同步。生成由你在网页确认。</small>}
              {page?.quote&&<div className="feedback" role="status"><b>本段草稿预计 {page.quote.min}{page.quote.max!==page.quote.min?' – '+page.quote.max:''} 积分</b> · {page.model} {page.region} · {page.settings} · {new Date(page.time).toLocaleTimeString()}</div>}
              {last?.webDraft&&!canvasJob&&<div className="video-copy-line" role="status">
                <small>{last.error||'上次草稿待同步'}</small>
                <button type="button" onClick={()=>void navigator.clipboard.writeText(last.webDraft!.body).then(()=>notify('已复制含素材标签的原稿')).catch(()=>notify('无法写入剪贴板',true))}>复制原稿</button>
                <button type="button" data-video-action="resume" disabled={resuming} onClick={async event=>{
                  if(!event.isTrusted||!projectObj||resuming)return;
                  resume(true);
                  try{await invoke('canvas:resumeWeb',projectObj.id,last.id);notify('已同步原草稿与积分');}
                  catch(e){notify(message(e),true);}finally{resume(false);}
                }}>{resuming?'正在同步…':'继续同步原稿'}</button>
              </div>}
              <div className="segment-compact-actions">
                <button className="primary" data-video-action="submit" type="button" disabled={webOnly||!!canvasJob||resuming} title={webOnly?'此线路只建框，由你在网页确认生成':'按当前预设新开窗口并同步生成'}
                  onClick={event => {
                    if(!event.isTrusted)return;
                    const snapshot = { ...livePresetRef.current,submit:true };
                    if (onQuickGenerate) onQuickGenerate(outgoing, activeCanvasRoute, snapshot);
                    else onRun('canvas', activeCanvasRoute, segment);
                  }}>
                  <Play size={14}/>确认生成视频
                </button>
                <button type="button" data-video-action="draft" disabled={!!canvasJob||resuming} title="按当前提示词、模型参数和已选素材创建视频草稿并连线，不提交生成"
                  onClick={event=>{
                    if(!event.isTrusted)return;
                    if(!onQuickGenerate||!episode||projectObj?.canvasLinks?.[episode]?.serverId!==activeCanvasRoute){
                      notify('请先在画布设置中关联本集画布');
                      onRun('canvas',activeCanvasRoute,segment);return;
                    }
                    onQuickGenerate(outgoing,activeCanvasRoute,{...livePresetRef.current,submit:false});
                  }}><Cable size={14}/>建框连线</button>
                <button type="button" title="查看画布资产连线、选择画布已有素材或切换绑定画布" onClick={() => onRun('canvas', activeCanvasRoute, segment)}>
                  <Cable size={14}/>画布设置
                </button>
                <button type="button" className="icon-button" title="拉取并下载该分段的画布生成结果" aria-label="拉取并下载画布结果"
                  onClick={() => onRun('result', activeCanvasRoute, segment)}>
                  <Download size={15}/>
                </button>
              </div>
            </div>}
          </article>
        </div>;
      })}
    </div>
  </section>;
});
// Keep the cover mounted across width changes. A failed URL is retried only if it changes.
function ClipCover({src,live,playable}:{src?:string;live:boolean;playable:boolean}){
  const [failed,fail]=useState('');
  return <span className="remote-clip-cover">
    {src&&failed!==src?<img key={src} src={src} alt="" loading="lazy" decoding="async" onError={()=>fail(src)}/>:
      live?<LoaderCircle size={16} className="spin"/>:<Film size={16}/>}
    {playable&&<i className="clip-play-dot"><Play size={10} fill="currentColor"/></i>}
  </span>;
}
function RefreshResult() { return <ArrowDownToLine size={13}/>; }

function Media({ result, rate, loop, onAspect, deferred }: { deferred?:boolean; result: Result; rate: number; loop: boolean; onAspect?: (mode: 'portrait' | 'landscape' | 'square') => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => { if (ref.current) ref.current.playbackRate = rate; }, [rate, result.id]);
  if (!result.url) return <div className="missing-result">缓存文件不可用</div>;
  return <MediaViewer title={result.localSource?.split(/[\\/]/).at(-1) || segmentLabel(result)}><video ref={ref} key={result.id} controls loop={loop} preload={deferred?'none':'metadata'} src={result.url}
    onLoadedMetadata={e => {
      e.currentTarget.playbackRate = rate;
      const w = e.currentTarget.videoWidth, h = e.currentTarget.videoHeight;
      if (w && h && onAspect) onAspect(h > w * 1.1 ? 'portrait' : Math.abs(w - h) / Math.max(w, h) <= 0.1 ? 'square' : 'landscape');
    }}/></MediaViewer>;
}

function defaultWebUrl(config: Config, project?: Project, episode?: string) {
  const custom = episode && project?.webUrls?.[episode];
  if (custom) return custom;
  const preferred = config.servers.find(server => server.id === config.routes.canvas && server.enabled) ??
    config.servers.find(server => server.enabled && server.transport !== 'stdio') ??
    config.servers.find(server => server.transport !== 'stdio');
  if (!preferred) return '';
  if (preferred.webUrl) return preferred.webUrl;
  try { return new URL(preferred.url).origin; } catch { return ''; }
}

export function Preview({ accessTick, scan, onMcp, config, project, episode, results, jobs, refreshTick, selected, onSelect, all, onAll, onSave, onPick, onReveal, output, busy, minimize, onFlag, onProject, onOpenHistory, onSelectRemoteVideo, onSelectLocalVideo, onPermReport, notify }: {
  accessTick:number; scan:Scan; onMcp():void;
  config: Config; project?: Project; episode: string; results: Result[]; jobs?: Job[]; refreshTick?: number; selected: string; onSelect: (id: string) => void; all: boolean; onAll: (value: boolean) => void;
  onSave: (video: Result) => void; onPick: () => void; onReveal: (id: string) => void; output: string; busy: boolean;
  minimize(): void; onFlag(id: string, action: 'favorite' | 'delete', value?: boolean): void;
  onProject(project: Project): void; onOpenHistory(): void;
  onSelectRemoteVideo?: (row: RemoteRow) => void; onSelectLocalVideo?: (item: Result) => void; onPermReport?: (report: CanvasPermissionReport) => void;
  notify: Notify;
}) {
  const epLink = project?.canvasLinks?.[episode];
  const anyCanvasLink = Object.values(project?.canvasLinks ?? {})[0];
  const historyServer = config.servers.find(server => server.enabled && server.id === (epLink?.serverId ?? anyCanvasLink?.serverId)) ??
    config.servers.find(server => server.enabled && (server.mappings.history || server.transport !== 'stdio') && project?.historyLinks?.[server.id]) ??
    config.servers.find(server => server.enabled && (server.mappings.history || server.transport !== 'stdio'));
  // Strictly bind Preview to THIS episode's canvasLink; never silently show Episode 1 when viewing another episode!
  const linked = epLink && historyServer?.id === epLink.serverId
    ? { projectId: String(epLink.projectId), episodeId: String(epLink.canvasId), title: epLink.canvasTitle }
    : (!anyCanvasLink && historyServer && project?.historyLinks?.[historyServer.id] && project.mapping.episodes.length <= 1
      ? { ...project.historyLinks[historyServer.id], title: '' }
      : undefined);
  const [source, setSource] = useState<'remote' | 'local'>(() => (linked || anyCanvasLink) ? 'remote' : 'local');
  const [reload,reopen]=useState(0);
  const [localTick,scanAgain]=useState(0);
  const [local,setLocal]=useState<ClipListing>();
  const localLoaded=useRef(false);
  useEffect(()=>{
    if(!project||!episode||source!=='local'&&localLoaded.current)return;
    let live=true;
    void invoke<ClipListing>('clips:list',project.id,episode).then(r=>{if(live){localLoaded.current=true;setLocal(r);}})
      .catch(e=>{if(live){setLocal(undefined);notify(message(e),true);}});
    return ()=>{live=false;};
  },[project?.id,episode,localTick,refreshTick,source]);
  const [compare, setCompare] = useState('');
  const [showCompare, setShowCompare] = useState(false);
  const [favorite, setFavorite] = useState(false);
  const [rate, setRate] = useState(1);
  const [loop, setLoop] = useState(false);
  const [takes] = useAutoAnimate<HTMLDivElement>();
  const [editingUrl, setEditingUrl] = useState(false);
  const [urlDraft, setUrlDraft] = useState('');
  const [remoteReady, setRemoteReady] = useState('');
  const [remoteRows, setRemoteRows] = useState<RemoteRow[]>([]);
  const [remoteBusy, setRemoteBusy] = useState(false);
  const [remoteError, setRemoteError] = useState('');
  const [remoteMedia, setRemoteMedia] = useState<{ id: string; url: string }>();
  const [videoAspect, setVideoAspect] = useState<'landscape' | 'portrait' | 'square'>('landscape');
  const [listLayout, setListLayout] = useState<'list' | 'grid'>(() => localStorage.getItem('previewListLayout') === 'grid' ? 'grid' : 'list');
  const setLayoutMode = (next: 'list' | 'grid') => { setListLayout(next); try { localStorage.setItem('previewListLayout', next); } catch { /* ignore */ } };
  const [pickDownloadMode, setPickDownloadMode] = useState(false);
  const [pickedRemoteDownloadIds, setPickedRemoteDownloadIds] = useState<string[]>([]);
  const [pickedLocalDownloadIds, setPickedLocalDownloadIds] = useState<string[]>([]);
  const [downloadingBatch, setDownloadingBatch] = useState(false);
  useEffect(() => { setPickedRemoteDownloadIds([]); setPickedLocalDownloadIds([]); setPickDownloadMode(false); }, [project?.id, episode, source]);
  async function downloadSelectedRemote(targetMode: 'desktop' | 'pick') {
    if (!remoteReady || !pickedRemoteDownloadIds.length || downloadingBatch) return;
    setDownloadingBatch(true);
    const toastId = 'dl-remote-' + Date.now();
    toast.loading('正在下载 ' + pickedRemoteDownloadIds.length + ' 条视频' + (targetMode === 'desktop' ? '到桌面…' : '…'), { id: toastId });
    try {
      const res = await invoke<{ saved: string[]; failed: string[]; folder: string } | null>('history:downloadMany', remoteReady, pickedRemoteDownloadIds, targetMode, episode || linked?.title || '');
      if (!res) { toast.dismiss(toastId); return; }
      const msg = '已下载 ' + res.saved.length + ' 条视频到：' + res.folder + (res.failed.length ? '（失败 ' + res.failed.length + ' 条）' : '');
      if (res.saved.length) {
        toast.success(msg, { id: toastId, duration: 7000, action: { label: '打开文件夹', onClick: () => void invoke('history:openFolder', res.folder) } });
        setPickDownloadMode(false);
        setPickedRemoteDownloadIds([]);
      } else {
        toast.error('下载失败：' + res.failed.join('；'), { id: toastId, duration: 7000 });
      }
    } catch (error) { toast.error('下载视频失败：' + message(error), { id: toastId }); }
    finally { setDownloadingBatch(false); }
  }
  async function downloadSelectedLocal(targetMode: 'desktop' | 'pick') {
    if (!project || !pickedLocalDownloadIds.length || downloadingBatch) return;
    setDownloadingBatch(true);
    const toastId = 'dl-local-' + Date.now();
    toast.loading('正在导出 ' + pickedLocalDownloadIds.length + ' 条本地视频…', { id: toastId });
    try {
      const res = await invoke<{ saved: string[]; failed: string[]; folder: string } | null>('result:exportMany', project.id, pickedLocalDownloadIds, targetMode, episode);
      if (!res) { toast.dismiss(toastId); return; }
      if (res.saved.length) {
        toast.success('已保存 ' + res.saved.length + ' 条视频到：' + res.folder + (res.failed.length ? '（失败 ' + res.failed.length + ' 条）' : ''), {
          id: toastId, duration: 7000, action: { label: '打开文件夹', onClick: () => void invoke('history:openFolder', res.folder) },
        });
        setPickDownloadMode(false);
        setPickedLocalDownloadIds([]);
      } else {
        toast.error('导出失败：' + res.failed.join('；'), { id: toastId });
      }
    } catch (error) { toast.error('导出失败：' + message(error), { id: toastId }); }
    finally { setDownloadingBatch(false); }
  }
  const [checkingPerm, setCheckingPerm] = useState(false);
  const [organizing, setOrganizing] = useState<'' | 'arrange' | 'group'>('');
  const [deletingRemote, setDeletingRemote] = useState('');
  const [lastSyncedAt, setLastSyncedAt] = useState<number>(0);
  const [confirmRemoteDel, setConfirmRemoteDel] = useState<{
    serverId: string; serverName: string; projectId: number; canvasId: number; nodeId: string; title: string;
    verifyLocal?: { localProjectId: string; resultId: string };
  }>();
  const refreshInFlight = useRef(false);
  const pendingRefresh = useRef(false);
  const syncSeq = useRef(0);
  const hiddenStorageKey = linked ? 'hiddenRemote:' + linked.projectId + ':' + linked.episodeId : '';
  const [hiddenRemote, setHiddenRemote] = useState<string[]>(() => {
    if (!hiddenStorageKey) return [];
    try { const raw = localStorage.getItem(hiddenStorageKey); return raw ? JSON.parse(raw) : []; } catch { return []; }
  });
  useEffect(() => {
    if (!hiddenStorageKey) { setHiddenRemote([]); return; }
    try { const raw = localStorage.getItem(hiddenStorageKey); setHiddenRemote(raw ? JSON.parse(raw) : []); } catch { setHiddenRemote([]); }
  }, [hiddenStorageKey]);
  const remoteVideo = useRef<HTMLVideoElement>(null);
  function hideRemoteLocally(row: RemoteRow) {
    const nextHidden = [...new Set([...hiddenRemote, row.id])];
    setHiddenRemote(nextHidden);
    if (hiddenStorageKey) { try { localStorage.setItem(hiddenStorageKey, JSON.stringify(nextHidden)); } catch { /* ignore */ } }
    if (remoteMedia?.id === row.id) setRemoteMedia(undefined);
    notify('已从工作台隐藏「' + row.title + '」（未改动远端画布，随时可恢复）');
  }
  async function executeRemoteDelete() {
    if (!confirmRemoteDel || deletingRemote) return;
    const target = confirmRemoteDel;
    setDeletingRemote(target.nodeId);
    try {
      const res = await invoke<{ deletedRemote: boolean; supported: boolean; reason: string }>(
        'dramatv:deleteNode', target.serverId, target.projectId, target.canvasId, target.nodeId, target.verifyLocal
      );
      setConfirmRemoteDel(undefined);
      if (res.deletedRemote) {
        setRemoteRows(prev => prev.filter(item => item.id !== target.nodeId));
        if (remoteMedia?.id === target.nodeId) setRemoteMedia(undefined);
        notify('已同步删除远端画布节点：' + target.title);
      } else {
        toast.error(res.reason, {
          action: { label: '去网页画布删除', onClick: () => void openWeb() },
          duration: 7000,
        });
      }
    } catch (error) {
      setConfirmRemoteDel(undefined);
      notify('删除远端节点失败：' + message(error), true);
    } finally {
      setDeletingRemote('');
    }
  }
  async function checkPerm() {
    if (!project || !episode || !historyServer || checkingPerm) return;
    setCheckingPerm(true);
    try {
      const report = await invoke<CanvasPermissionReport>('dramatv:checkPermission', historyServer.id, project.id, episode, true);
      if (report.project) onProject(report.project);
      onPermReport?.(report);
      notify(report.label + ' · ' + report.reason, report.access === 'readonly');
    } catch (error) { notify(message(error), true); }
    finally { setCheckingPerm(false); }
  }
  async function arrangeCanvasNow() {
    if (!project || !episode || !historyServer || organizing) return;
    setOrganizing('arrange');
    try {
      const res = await invoke<{ ok: boolean; canvasTitle: string; project?: Project }>('dramatv:arrangeCanvas', project.id, episode, historyServer.id, 'topological');
      if (res.project) onProject(res.project);
      notify('已自动按连线拓扑整理「' + res.canvasTitle + '」画布排版');
    } catch (error) { notify('整理画布失败：' + message(error), true); }
    finally { setOrganizing(''); }
  }
  async function groupShotsNow() {
    if (!project || !episode || !historyServer || organizing) return;
    setOrganizing('group');
    try {
      const res = await invoke<{ createdGroups: number; updatedGroups: number; groupedNodes: number; alreadyGrouped: number; canvasTitle: string; project?: Project }>('dramatv:groupByShot', project.id, episode, historyServer.id);
      if (res.project) onProject(res.project);
      if (res.groupedNodes > 0) {
        notify('「' + res.canvasTitle + '」已按镜号归组 ' + res.groupedNodes + ' 个视频节点（新建 ' + res.createdGroups + ' 组，追加 ' + res.updatedGroups + ' 组）');
      } else {
        notify('「' + res.canvasTitle + '」暂无需要新归组的未分组镜头视频' + (res.alreadyGrouped ? '（已有 ' + res.alreadyGrouped + ' 个在组内）' : ''));
      }
    } catch (error) { notify('按镜分组失败：' + message(error), true); }
    finally { setOrganizing(''); }
  }
  const episodeCanvasJobs = (jobs ?? []).filter(job =>
    (job.spec.action === 'canvas' || job.spec.action === 'batchCanvas' || job.spec.action === 'result') &&
    job.spec.projectId === project?.id &&
    job.spec.episode === episode &&
    (job.state === 'running' || job.state === 'queued')
  );
  const generatingCount = remoteRows.filter(row => row.state === '生成中' || row.state === '排队中').length;

  // Auto-resolve this exact episode's canvas if the project is already linked to DramaTV on another episode
  useEffect(() => {
    if (epLink || !project || !episode || !historyServer || source !== 'remote') return;
    if (!anyCanvasLink && !project.historyLinks?.[historyServer.id])return;
    setRemoteBusy(true);setRemoteError('');
    let active = true;
    void invoke<{ link: unknown; project: Project; ambiguous?: string }>('dramatv:resolveEpisode', project.id, episode, historyServer.id)
      .then(res => {
        if (!active) return;
        if (res.link) onProject(res.project);
        else if (res.ambiguous) setRemoteError(res.ambiguous);
      })
      .catch(error => { if (active) setRemoteError('自动定位分集画布失败：' + message(error)); }).finally(()=>{if(active)setRemoteBusy(false);});
    return () => { active = false; };
  }, [project?.id, episode, historyServer?.id, Boolean(epLink), source, reload, historyServer?.url,historyServer?.network,accessTick]);

  const webTarget = defaultWebUrl(config, project, episode);
  useEffect(() => {
    if (!linked || !historyServer || source !== 'remote') return;
    let active = true;
    let viewId = '';
    const seq = ++syncSeq.current;
    refreshInFlight.current = true;
    pendingRefresh.current = false;
    setRemoteBusy(true); setRemoteError(''); setRemoteRows([]); setRemoteMedia(undefined); setLastSyncedAt(0);
    void (async () => {
      viewId = await invoke<string>('history:open', historyServer.id);
      if (!active || seq !== syncSeq.current) { void invoke('history:close', viewId).catch(() => {}); return; }
      setRemoteReady(viewId);
      const page = await invoke<RemotePage>('history:read', viewId, {
        action: 'takes', projectId: linked.projectId, episodeId: linked.episodeId, force: true,
      });
      if (!active || seq !== syncSeq.current) return;
      setRemoteRows(page.rows);
      setLastSyncedAt(Date.now());
      const firstVideo = page.rows.find(row=>row.video&&row.id===remoteMedia?.id&&!hiddenRemote.includes(row.id));
      if (firstVideo) {
        try {
          const url = await invoke<string>('history:media', viewId, firstVideo.id, 'video');
          if (active && seq === syncSeq.current && url) setRemoteMedia({ id: firstVideo.id, url });
        } catch (err) {
          if (active && seq === syncSeq.current) setRemoteError('首条视频预览加载失败：' + message(err));
        }
      }
    })().catch(error => { if (active && seq === syncSeq.current) setRemoteError(message(error)); })
      .finally(() => {
        if (seq === syncSeq.current) { refreshInFlight.current = false; setRemoteBusy(false); }
      });
    return () => {
      active = false;
      syncSeq.current++;
      refreshInFlight.current = false;
      pendingRefresh.current = false;
      setRemoteReady('');
      if (viewId) void invoke('history:close', viewId).catch(() => {});
    };
  }, [historyServer?.id, linked?.projectId, linked?.episodeId, source,reload,historyServer?.url,historyServer?.network,accessTick]);

  // Coalesced refresh helper: prevents overlapping history:read conflicts & stale episode overwrite (#10)
  async function syncRemote(showSpinner = false) {
    if (!remoteReady || !linked || source !== 'remote') return;
    if (refreshInFlight.current) { pendingRefresh.current = true; return; }
    const seq = syncSeq.current;
    refreshInFlight.current = true;
    if (showSpinner) setRemoteBusy(true);
    try {
      const page = await invoke<RemotePage>('history:read', remoteReady, {
        action: 'takes', projectId: linked.projectId, episodeId: linked.episodeId, force: true,
      });
      if (seq !== syncSeq.current) return;
      setRemoteRows(page.rows);
      setRemoteError('');
      setLastSyncedAt(Date.now());
    } catch (error) {
      if (seq === syncSeq.current) setRemoteError('后台刷新失败：' + message(error));
    } finally {
      if (seq === syncSeq.current) {
        refreshInFlight.current = false;
        if (showSpinner) setRemoteBusy(false);
        if (pendingRefresh.current) {
          pendingRefresh.current = false;
          void syncRemote(false);
        }
      }
    }
  }

  // Auto-refresh remote video statuses whenever something is generating in this episode
  useEffect(() => {
    if (!remoteReady || !linked || source !== 'remote') return;
    const needsPoll = generatingCount > 0 || episodeCanvasJobs.length > 0;
    if (!needsPoll) return;
    const id = window.setInterval(() => {
      if (!document.hidden) void syncRemote(false);
    }, 8000);
    return () => window.clearInterval(id);
  }, [remoteReady, linked?.projectId, linked?.episodeId, source, generatingCount, episodeCanvasJobs.length]);

  useEffect(() => {
    if (!remoteReady || !linked || source !== 'remote' || !refreshTick) return;
    void syncRemote(false);
  }, [refreshTick]);

  useEffect(() => {
    if (remoteVideo.current) remoteVideo.current.playbackRate = rate;
  }, [rate, remoteMedia?.url]);

  async function refreshRemote() {
    if(!historyServer){onMcp();return;}
    if(!linked&&!anyCanvasLink&&!project?.historyLinks?.[historyServer.id]){onOpenHistory();return;}
    reopen(i=>i+1);
  }
  async function playRemote(row: RemoteRow) {
    onSelectRemoteVideo?.(row);
    if (!remoteReady || !row.video) return;
    try {
      const seq=syncSeq.current;
      const url = await invoke<string>('history:media', remoteReady, row.id, 'video');
      if(seq!==syncSeq.current)return;
      setRemoteError('');
      setRemoteMedia({ id: row.id, url });
    } catch (error) { notify(message(error), true); }
  }
  async function openWeb() {
    if (!webTarget) { setUrlDraft(''); setEditingUrl(true); notify('请先填写或保存网页端地址', true); return; }
    try { await invoke('shell:openWeb', webTarget); }
    catch (error) { notify(message(error), true); }
  }
  async function saveWebUrl() {
    if (!project || !episode) return;
    try {
      onProject(await invoke<Project>('projects:setEpisodeWebUrl', project.id, episode, urlDraft));
      setEditingUrl(false);
      notify(urlDraft.trim() ? '已保存本集网页端地址' : '已清除本集自定义网页地址');
    } catch (error) { notify(message(error), true); }
  }

  const combined=new Map(results.map(r=>[r.id,r]));
  for(const item of local?.clips??[])combined.set(item.id,item);
  const visible = [...combined.values()].filter(item => !item.deletedAt && (!favorite || item.favorite))
    .sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) || b.time - a.time);
  const result = visible.find(item => item.id === selected) ?? visible[0];
  const prior = visible.find(item => item.id === compare && item.id !== result?.id) ?? visible.find(item => item.id !== result?.id);
  const label = (item: Result) => item.localSource?.split('/').at(-1) ?? segmentLabel(item);

  return <section className="pane preview-pane" aria-label="视频预览">
    <div className="pane-head">
      <div><Crosshair size={16}/><h2>视频预览</h2><span className="count">{source === 'remote' ? remoteRows.length : visible.length}</span>
        {epLink && <button type="button" className={'perm-dot ' + (epLink.access === 'readonly' ? 'readonly' : epLink.access === 'write' ? 'write' : 'unknown')}
          disabled={checkingPerm} title={(epLink.accessReason || '当前画布权限') + '（点击可重新检测）'} onClick={() => void checkPerm()}>
          {epLink.access === 'readonly' ? <><Eye size={11}/>仅观察</> : epLink.access === 'write' ? <><ShieldCheck size={11}/>可操控</> : '待核验'}
        </button>}
      </div>
      <div className="actions">
        <button className="text-button" title={webTarget ? '在浏览器打开网页画布：' + webTarget : '设置并打开网页端'} onClick={() => void openWeb()}>
          <ExternalLink size={13}/>网页端
        </button>
        {project && episode && <button className="icon-button" title="自定义本集网页端地址" aria-label="设置本集网页端链接" onClick={() => { setUrlDraft(project.webUrls?.[episode] ?? webTarget); setEditingUrl(!editingUrl); }}>
          <Link2 size={13}/>
        </button>}
        <HelpTip text="「网站片段」零额度实时同步本集画布成片（每 8 秒自动刷新），仅观察画布也可看片；上方「网页端」可一键跳转浏览器。"/>
        <button className="icon-button" aria-label="最小化视频预览" onClick={minimize}><ChevronDown size={15}/></button>
      </div>
    </div>
    <div className="preview-body-flex">
      <div className="preview-top-fixed">
        <div className="preview-bar">
          <div className="window-tabs preview-source-tabs">
            <button aria-pressed={source === 'remote'} className={source === 'remote' ? 'current' : ''} onClick={() => setSource('remote')}><Globe2 size={12}/>网站片段</button>
            <button aria-pressed={source === 'local'} className={source === 'local' ? 'current' : ''} onClick={() => setSource('local')}><Film size={12}/>本地({visible.length})</button>
          </div>
          {source==='remote'&&!linked&&<button disabled={remoteBusy} aria-label="刷新网站片段" onClick={()=>void refreshRemote()}><RefreshCw size={13} className={remoteBusy?'spin':''}/>刷新</button>}
          {source === 'remote' && linked && historyServer && <div className="preview-bar-tools">
            <button type="button" className="preview-canvas-pill" title="点击切换当前集关联的 DramaTV 画布" onClick={onOpenHistory}>
              <Link2 size={11}/><span>{linked.title || '切换画布'}</span>
            </button>
            <button type="button" className="icon-button" disabled={remoteBusy} title="刷新本集网站片段" aria-label="刷新网站片段" onClick={() => void refreshRemote()}>
              <RefreshCw size={13} className={remoteBusy ? 'spin' : ''}/>
            </button>
            {epLink && epLink.access !== 'readonly' && <>
              <button type="button" className="icon-button" disabled={!!organizing} title="按连线关系自动整理当前集画布排版（不删节点）" aria-label="整理画布" onClick={() => void arrangeCanvasNow()}>
                <LayoutGrid size={13}/>
              </button>
              <button type="button" className="icon-button" disabled={!!organizing} title="将画布上未分组的同镜号视频节点（如 镜01）自动归组" aria-label="按镜分组" onClick={() => void groupShotsNow()}>
                <FolderKanban size={13}/>
              </button>
            </>}
          </div>}
        </div>
        {editingUrl && project && episode && <div className="settings-card stack">
          <label className="field"><span>{episode} 网页端观看地址</span>
            <input value={urlDraft} placeholder="粘贴该集在网页端的链接，例如 https://www.dramaly.cn/..." onChange={e => setUrlDraft(e.target.value)}/>
          </label>
          <div className="actions end">
            <button onClick={() => setEditingUrl(false)}>取消</button>
            <button className="primary" onClick={() => void saveWebUrl()}>保存网址</button>
          </div>
        </div>}
      </div>

      {source === 'remote' ? <div className="preview-remote-col">
        {episodeCanvasJobs.map(job => <div className="feedback" key={job.id} role="status">
          <LoaderCircle size={13}/> <strong>{job.spec.segment ? segmentLabel(job.spec.segment) : episode}</strong> · {job.detail}
        </div>)}
        {remoteError && <div className="feedback" role="alert">{remoteError} <button disabled={remoteBusy} onClick={()=>void refreshRemote()}>刷新片段</button>{/401|授权|认证|登录/.test(remoteError)&&<button onClick={onMcp}>连接与授权</button>}</div>}
        {linked && historyServer ? <>
          {epLink?.access === 'readonly' && <small className="muted" style={{ color: '#c46a1d' }}><Eye size={11}/> 仅观察权限：可零额度看片，不可导入素材或新建窗口</small>}
          {generatingCount > 0 && <small className="muted"><LoaderCircle size={11}/> {generatingCount} 个视频生成中（每 8 秒自动同步，0 CLI 额度）</small>}

          <div className={'viewfinder adaptive ' + (remoteMedia ? 'has-result ' + videoAspect : 'is-empty')}>
            {remoteMedia ? <div className="media-slot"><MediaViewer title={remoteRows.find(r=>r.id===remoteMedia.id)?.title || episode}><video ref={remoteVideo} onError={e=>{if(e.currentTarget.error?.code!==1)setRemoteError(e.currentTarget.error?.code===3?'视频解码失败，请尝试下载后播放。':'视频读取失败，请刷新片段后重试。')}} key={remoteMedia.url} src={remoteMedia.url} controls loop={loop} preload="metadata"
              onLoadedMetadata={e => {
                e.currentTarget.playbackRate = rate;
                const w = e.currentTarget.videoWidth, h = e.currentTarget.videoHeight;
                if (w && h) setVideoAspect(h > w * 1.1 ? 'portrait' : Math.abs(w - h) / Math.max(w, h) <= 0.1 ? 'square' : 'landscape');
              }}/></MediaViewer></div> : <span className="viewfinder-placeholder"><Crosshair size={18}/><small>{remoteRows.length ? '点选下方视频播放' : '本集画布暂无视频'}</small></span>}
          </div>
          <div className="preview-tools">
            <Combo aria-label="视频播放倍速" value={rate} onValueChange={value => setRate(Number(value))}>
              {[0.5, 0.75, 1, 1.25, 1.5, 2].map(value => <Choice key={value} value={value}>{value}×</Choice>)}</Combo>
            <label className="check"><input type="checkbox" checked={loop} onChange={e => setLoop(e.target.checked)}/>循环</label>
            <div className="preview-layout-switch" role="group" aria-label="片段列表样式">
              <button type="button" className="icon-button" aria-pressed={listLayout === 'list'} title="竖排列表视图" onClick={() => setLayoutMode('list')}><List size={13}/></button>
              <button type="button" className="icon-button" aria-pressed={listLayout === 'grid'} title="卡片网格视图" onClick={() => setLayoutMode('grid')}><LayoutGrid size={13}/></button>
            </div>
            {remoteRows.some(r => r.video && !hiddenRemote.includes(r.id)) && <button type="button" className={'text-button ' + (pickDownloadMode ? 'current' : '')}
              title="多选视频片段批量下载到桌面或指定文件夹" onClick={() => { setPickDownloadMode(v => !v); if (pickDownloadMode) setPickedRemoteDownloadIds([]); }}>
              <CheckSquare size={12}/>{pickDownloadMode ? '完成选择' : '多选下载'}
            </button>}
            {lastSyncedAt > 0 && <small className="muted preview-sync-time">{new Date(lastSyncedAt).toLocaleTimeString('zh-CN')}</small>}
          </div>
          {pickDownloadMode && <div className="preview-download-bar">
            <span>已选 <strong>{pickedRemoteDownloadIds.length}</strong> 条</span>
            <div className="actions">
              <button type="button" onClick={() => {
                const allIds = remoteRows.filter(r => r.video && !hiddenRemote.includes(r.id)).map(r => r.id);
                setPickedRemoteDownloadIds(pickedRemoteDownloadIds.length === allIds.length ? [] : allIds);
              }}>{pickedRemoteDownloadIds.length === remoteRows.filter(r => r.video && !hiddenRemote.includes(r.id)).length ? '清空' : '全选'}</button>
              <button type="button" className="primary" disabled={!pickedRemoteDownloadIds.length || downloadingBatch} onClick={() => void downloadSelectedRemote('desktop')}>
                <Download size={12}/>下载到桌面
              </button>
              <button type="button" disabled={!pickedRemoteDownloadIds.length || downloadingBatch} onClick={() => void downloadSelectedRemote('pick')}>
                <FolderOpen size={12}/>选文件夹
              </button>
            </div>
          </div>}
          <div className={'preview-takes-scroll website-clips layout-'+listLayout} aria-label="网站本集全部片段">
            {remoteRows.filter(row => !hiddenRemote.includes(row.id)).map(row => {
              const liveGen = row.state === '生成中' || row.state === '排队中';
              const failed = row.state === '生成失败';
              const checked = pickedRemoteDownloadIds.includes(row.id);
              const togglePick = () => setPickedRemoteDownloadIds(prev => prev.includes(row.id) ? prev.filter(x => x !== row.id) : [...prev, row.id]);
              return <article className={'remote-clip-item ' + (listLayout === 'grid' ? 'as-card ' : 'as-row ') + (remoteMedia?.id === row.id ? 'picked' : '')} key={row.id}>
                {pickDownloadMode && row.video && <input type="checkbox" className="clip-pick-check" aria-label={'选择下载 ' + row.title} checked={checked} onChange={togglePick}/>}
                <button className="remote-clip-main" onClick={() => pickDownloadMode ? (row.video && togglePick()) : void playRemote(row)} title={row.prompt || row.title}>
                  <ClipCover src={row.thumbUrl} live={liveGen} playable={!!row.video}/>
                  <span className="remote-clip-info">
                    <strong>{row.title}</strong>
                    {row.state && <em className={liveGen ? 'is-live' : failed ? 'is-fail' : 'is-done'}>{row.state}</em>}
                  </span>
                </button>
                <div className="remote-clip-actions">
                  <button className="icon-button" title="仅从工作台隐藏（不改动远端画布，随时可恢复）" aria-label="从工作台隐藏"
                    onClick={() => hideRemoteLocally(row)}><EyeOff size={12}/></button>
                  <button className="icon-button delete" disabled={deletingRemote === row.id} title="删除远端画布节点（需二次确认）" aria-label="删除远端节点"
                    onClick={() => setConfirmRemoteDel({
                      serverId: historyServer.id, serverName: historyServer.name,
                      projectId: Number(linked.projectId), canvasId: Number(linked.episodeId),
                      nodeId: row.id, title: row.title,
                    })}><Trash2 size={12}/></button>
                </div>
              </article>;
            })}
            {hiddenRemote.length > 0 && <button className="text-button" onClick={() => {
              setHiddenRemote([]);
              if (hiddenStorageKey) { try { localStorage.removeItem(hiddenStorageKey); } catch { /* ignore */ } }
            }}>恢复工作台已隐藏的 {hiddenRemote.length} 个片段</button>}
            {!remoteRows.filter(row => !hiddenRemote.includes(row.id)).length && !remoteBusy && <div className="preview-empty-hint">
              <small className="muted">「{linked.title || episode}」画布目前还没有已生成的视频节点。提交生成或切换到已有视频的集数（如 EP01）即可直接播放。</small>
            </div>}
          </div>
        </> : <div className="preview-empty stack">
          <h3>{historyServer ? '尚未关联该集的网站历史记录' : '当前 MCP 未配置只读片段接口'}</h3>
          <small>{historyServer ? '关联后即可在工作台直接零额度播放该集全部已生成片段，或一键切回网页端观看。' : '无法通过当前 MCP 直接拉取网站片段时，点击下方按钮即可直接切回网页端观看。'}</small>
          <div className="actions wrap">
            {historyServer && <button onClick={onOpenHistory}><Link2 size={14}/>关联网站集数</button>}
            <button className="primary" onClick={() => void openWeb()}><ExternalLink size={14}/>切回网页端观看</button>
          </div>
        </div>}
      </div> : <div className="preview-remote-col">
        {project&&<ClipPicker {...{project,episode,listing:local,config,scan,onProject,notify}} refresh={()=>scanAgain(x=>x+1)}/>}
        <div className="preview-tools">
          <button className="text-button" onClick={() => onAll(!all)}>{all ? '显示：本集全部' : '显示：当前分段'}</button>
          <label className="check"><input type="checkbox" checked={favorite} onChange={e => setFavorite(e.target.checked)}/>只看收藏</label>
        </div>
        <div className={'viewfinder adaptive ' + (result ? 'has-result ' + videoAspect : 'is-empty') + (showCompare && prior ? ' compare' : '')}>
          {result ? <><div className="media-slot"><Media result={result} deferred={!!result.localSource&&selected!==result.id&&!showCompare} rate={rate} loop={loop} onAspect={setVideoAspect}/></div>
            {showCompare && prior && <div className="media-slot"><Media result={prior} rate={rate} loop={loop}/></div>}</>
            : <span className="viewfinder-placeholder"><Crosshair size={18}/><small>{favorite ? '暂无收藏视频' : '暂无本地或已拉取视频'}</small></span>}
        </div>
        {!result ? <div className="preview-empty stack" style={{ paddingTop: 6 }}>
          <button className="primary" onClick={() => void openWeb()}><ExternalLink size={14}/>切回网页端观看</button>
        </div> : <>
          <div className="preview-tools">
            <Combo aria-label="视频播放倍速" value={rate} onValueChange={value => setRate(Number(value))}>
              {[0.5, 0.75, 1, 1.25, 1.5, 2].map(value => <Choice key={value} value={value}>{value}×</Choice>)}</Combo>
            <label className="check"><input type="checkbox" checked={loop} onChange={e => setLoop(e.target.checked)}/>循环</label>
            <button aria-pressed={showCompare} disabled={!prior} onClick={() => setShowCompare(!showCompare)}>对比</button>
            <button type="button" className={'text-button ' + (pickDownloadMode ? 'current' : '')} onClick={() => { setPickDownloadMode(v => !v); if (pickDownloadMode) setPickedLocalDownloadIds([]); }}>
              <CheckSquare size={12}/>{pickDownloadMode ? '完成选择' : '多选下载'}
            </button>
            {showCompare && prior && <Combo aria-label="选择对比素材" value={prior.id} onValueChange={value => setCompare(value)}>
              {visible.filter(item => item.id !== result.id).map(item => <Choice key={item.id} value={item.id}>{label(item)} · {time(item.time)}</Choice>)}
            </Combo>}
          </div>
          {pickDownloadMode && <div className="preview-download-bar">
            <span>已选 <strong>{pickedLocalDownloadIds.length}</strong> 条</span>
            <div className="actions">
              <button type="button" onClick={() => {
                const allIds = visible.map(i => i.id);
                setPickedLocalDownloadIds(pickedLocalDownloadIds.length === allIds.length ? [] : allIds);
              }}>{pickedLocalDownloadIds.length === visible.length ? '清空' : '全选'}</button>
              <button type="button" className="primary" disabled={!pickedLocalDownloadIds.length || downloadingBatch} onClick={() => void downloadSelectedLocal('desktop')}>
                <Download size={12}/>下载到桌面
              </button>
              <button type="button" disabled={!pickedLocalDownloadIds.length || downloadingBatch} onClick={() => void downloadSelectedLocal('pick')}>
                <FolderOpen size={12}/>选文件夹
              </button>
            </div>
          </div>}
          <div className="take-meta"><div className="source-tag"><Film size={13}/>{result.source}</div><span><Clock3 size={12}/>{time(result.time)}</span></div>
          <div className="preview-takes-scroll layout-list" aria-label="视频片段与生成版本" ref={takes}>
            {visible.map(item => {
              const checked = pickedLocalDownloadIds.includes(item.id);
              const togglePick = () => setPickedLocalDownloadIds(prev => prev.includes(item.id) ? prev.filter(x => x !== item.id) : [...prev, item.id]);
              return <article className={'video-take ' + (item.id === result.id ? 'picked' : '')} key={item.id}>
                {pickDownloadMode && <input type="checkbox" className="clip-pick-check" aria-label={'选择导出 ' + label(item)} checked={checked} onChange={togglePick}/>}
                <button onClick={() => { if (pickDownloadMode) togglePick(); else { onSelect(item.id); onSelectLocalVideo?.(item); } }} title={item.localSource ?? time(item.time)}><Film size={15}/>{label(item)}{item.saved && <Check size={13}/>}</button>
                <div className="actions">{!item.localSource && <button className={'icon-button ' + (item.favorite ? 'starred' : '')} aria-label={item.favorite ? '取消收藏' : '收藏视频'}
                  onClick={() => onFlag(item.id, 'favorite', !item.favorite)}><Star size={14} fill={item.favorite ? 'currentColor' : 'none'}/></button>}
                  {!item.localSource && <button className="icon-button delete" title="从工作台移除候选（可撤销，不改动远端画布）" aria-label="移除本地视频候选" onClick={() => onFlag(item.id, 'delete')}><Trash2 size={14}/></button>}
                </div>
              </article>;
            })}
          </div>
          {!result.localSource && result.remoteServerId && result.remoteNodeId && result.remoteProjectId && result.remoteCanvasId && project && <div className="actions wrap">
            <button type="button" className="danger" onClick={() => {
              const srv = config.servers.find(s => s.id === result.remoteServerId);
              setConfirmRemoteDel({
                serverId: result.remoteServerId!, serverName: srv?.name ?? result.remoteServerId!,
                projectId: result.remoteProjectId!, canvasId: result.remoteCanvasId!,
                nodeId: result.remoteNodeId!, title: label(result),
                verifyLocal: { localProjectId: project.id, resultId: result.id },
              });
            }}><Trash2 size={13}/>删除远端画布节点…</button>
          </div>}
          {!result.localSource && <div className="save-box stack">
            <div className="section-heading"><h3>输出目录</h3><button className="text-button" onClick={onPick}><FolderOpen size={13}/>选择</button></div>
            <p title={output}>{output || '跟随工程映射'}</p>
            <button className="primary" disabled={busy || !result.url} onClick={() => onSave(result)}><ArrowDownToLine size={15}/>确认并保存</button>
            {result.saved && <button title={result.saved} onClick={() => onReveal(result.id)}><FolderOpen size={15}/>定位文件</button>}
          </div>}
        </>}
      </div>}
    </div>
    {confirmRemoteDel && <Modal title="确认删除远端画布节点？" onClose={() => setConfirmRemoteDel(undefined)}><div className="dialog-body stack">
      <p>此操作将向以下远端服务器发起删除画布节点请求（不可撤销）：</p>
      <div className="settings-card stack">
        <small><strong>来源服务器：</strong>{confirmRemoteDel.serverName}</small>
        <small><strong>远端项目 ID：</strong>#{confirmRemoteDel.projectId}</small>
        <small><strong>目标画布 ID：</strong>#{confirmRemoteDel.canvasId}</small>
        <small><strong>视频节点 ID：</strong>{confirmRemoteDel.nodeId}（{confirmRemoteDel.title}）</small>
      </div>
      <div className="actions end">
        <button autoFocus onClick={() => setConfirmRemoteDel(undefined)}>取消</button>
        <button className="danger" disabled={!!deletingRemote} onClick={() => void executeRemoteDelete()}>
          {deletingRemote ? '请求删除中…' : '确认删除远端节点'}
        </button>
      </div>
    </div></Modal>}
  </section>;
}

export function JobDrawer({ jobs, onClose, notify, onReview, onClearDone }: {
  jobs: Job[]; onClose: () => void; notify: Notify; onReview(id: string): void; onClearDone?(): void;
}) {
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState('');
  const activeJobs = jobs.filter(job => ['queued', 'running', 'review'].includes(job.state)).sort((a, b) => b.time - a.time);
  const finishedJobs = jobs.filter(job => !['queued', 'running', 'review'].includes(job.state)).sort((a, b) => b.time - a.time);
  const [view, setView] = useState<'active' | 'done'>(() => activeJobs.length ? 'active' : 'done');
  const running = jobs.some(job => job.state === 'running');
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running]);
  async function dispatch(action: 'stop' | 'retry', id: string) {
    setBusy(id);
    try { await invoke('jobs:' + action, id); }
    catch (error) { notify(message(error), true); }
    finally { setBusy(''); }
  }
  const states = { queued: '排队中', running: '运行中', review: '待确认结果', done: '已完成', error: '失败', cancelled: '已停止' };
  const list = view === 'active' ? activeJobs : finishedJobs;
  return <Modal title="任务队列" onClose={onClose}><div className="dialog-body stack">
    <div className="section-heading">
      <div className="window-tabs">
        <button aria-pressed={view === 'active'} className={view === 'active' ? 'current' : ''} onClick={() => setView('active')}>运行中 ({activeJobs.length})</button>
        <button aria-pressed={view === 'done'} className={view === 'done' ? 'current' : ''} onClick={() => setView('done')}>已完成 ({finishedJobs.length})</button>
      </div>
      {view === 'done' && finishedJobs.length > 0 && onClearDone && <button className="text-button" onClick={onClearDone}>清空已完成</button>}
    </div>
    {list.length ? list.map(job => <article className="settings-card stack" key={job.id} data-job-id={job.id}>
      <div className="section-heading"><h3>{job.spec.action==='canvas'&&'videoOptions' in job.spec&&job.spec.videoOptions?.submit===false?'建框连线':labels[job.spec.action]}{job.spec.segment ? ' · ' + segmentLabel(job.spec.segment) : ''}</h3>
        <span className={'status ' + (job.state === 'done' ? 'ready' : '')}>{states[job.state]}</span></div>
      {job.engine && <div className="section-heading break-all"><small>{job.engine.name} · {job.engine.model} · 思考 {job.engine.effort || '默认'}</small>
        {job.startedAt && <small className="job-elapsed">{job.endedAt ? '耗时' : '已运行'} {Math.max(0, Math.floor(((job.endedAt ?? now) - job.startedAt) / 1000))}s</small>}</div>}
      <p className={job.state === 'error' ? 'job-error break-all' : 'muted break-all'}>{job.detail}</p>
      {(job.state === 'error' || job.preview?.text || job.preview?.thought || job.preview?.stderr) && <details>
        <summary>{job.state === 'error' ? '展开原始返回' : '实时输出 / 思考预览'}</summary>
        {job.preview?.text && <><small>正文</small><pre className="terminal-log" style={{ whiteSpace: 'pre-wrap' }}>{job.preview.text}</pre></>}
        {job.preview?.thought && <><small>思考</small><pre className="terminal-log" style={{ whiteSpace: 'pre-wrap' }}>{job.preview.thought}</pre></>}
        {job.preview?.stderr && <><small>stderr / 诊断摘要</small><pre className="terminal-log" style={{ whiteSpace: 'pre-wrap' }}>{job.preview.stderr}</pre></>}
        {!job.preview?.text && !job.preview?.thought && !job.preview?.stderr && <small>引擎尚未返回正文或诊断输出。</small>}
      </details>}
      <div className="actions end">
        {job.state === 'review' && <button className="primary" onClick={() => onReview(job.id)}>查看并应用</button>}
        {['queued', 'running'].includes(job.state) && <button disabled={busy === job.id || job.detail.includes('正在停止')} onClick={() => void dispatch('stop', job.id)}>停止任务</button>}
        {['error', 'cancelled'].includes(job.state) && job.retryable !== false && <button disabled={busy === job.id} onClick={() => void dispatch('retry', job.id)}>重试</button>}
      </div>
    </article>) : <p className="muted">{view === 'active' ? '当前没有运行中的任务。' : '暂无已完成的任务记录。'}</p>}
  </div></Modal>;
}
