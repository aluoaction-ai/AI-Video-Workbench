import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Globe2, RefreshCw, ShieldCheck } from 'lucide-react';
import { maskIp, type MultiNetworkReport, type ToolEgressEntry } from '../network';
import { invoke } from './client';

const names = new Intl.DisplayNames(['zh-CN'], { type: 'region', fallback: 'code' });
const flag = (country?: string) => country && /^[A-Z]{2}$/.test(country) && country !== 'XX'
  ? String.fromCodePoint(...[...country].map(character => 127397 + character.charCodeAt(0)))
  : '';
const regionName = (country?: string) => country && /^[A-Z]{2}$/.test(country) ? (names.of(country) ?? country) : '未知';

export function NetworkBadge({ proxy, onSyncProxy }: { proxy: string; onSyncProxy?: (nextProxy: string) => void }) {
  const [masked, setMasked] = useState(localStorage.getItem('mask-egress-ip') !== 'false');
  const [refresh, trigger] = useState(0);
  const [pending, setPending] = useState(true);
  const [report, setReport] = useState<MultiNetworkReport>();
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const hoverTimer = useRef<number>(0);

  useEffect(() => {
    let current = true;
    let first = true;
    async function request() {
      if (document.hidden) return;
      if (first) setPending(true);
      try {
        const value = await invoke<MultiNetworkReport>('network:details', first && refresh > 0);
        if (current) setReport(value);
      } catch {
        if (current) setReport(undefined);
      } finally {
        first = false;
        if (current) setPending(false);
      }
    }
    const kickoff = window.setTimeout(() => void request(), refresh ? 0 : 350);
    const visible = () => { if (!document.hidden) void request(); };
    document.addEventListener('visibilitychange', visible);
    const interval = window.setInterval(() => void request(), 60000);
    return () => {
      current = false;
      window.clearTimeout(kickoff);
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [proxy, refresh]);

  useEffect(() => {
    if (!pinned&&!hovered) return;
    const onDocDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setPinned(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') {setPinned(false);setHovered(false);} };
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [pinned,hovered]);

  function toggleMask(e: React.MouseEvent) {
    e.stopPropagation();
    const next = !masked;
    setMasked(next);
    localStorage.setItem('mask-egress-ip', String(next));
  }

  const open = pinned || hovered;
  const pair=report?.tools.filter(t=>t.id==='codex'||t.id==='antigravity')??[];
  const primary = report?.primary;
  const distinctCountries = report
    ? [...new Set(pair.filter(t => t.phase === 'ready' && t.country).map(t => t.country!))]
    : [];

  const renderEntry = (item: ToolEgressEntry) => {
    const ok = item.phase === 'ready';
    const ipText = item.ip ? (masked ? maskIp(item.ip) : item.ip) : '';
    return <div className={'egress-row ' + (ok ? 'is-ok' : 'is-err')} key={item.id}>
      <div className="egress-row-left">
        <span className={'egress-dot ' + (ok ? 'ok' : 'err')}/>
        <div className="egress-tool">
          <strong>{item.label}</strong>
          <small>{item.targetHint}</small>
        </div>
      </div>
      <div className="egress-row-right">
        {ok ? <>
          <span className="egress-region">
            {flag(item.country)} {regionName(item.country)} {item.country ?? ''}
            {typeof item.latencyMs === 'number' && <em className="egress-ms">{item.latencyMs}ms</em>}
          </span>
          <span className="egress-meta-line">
            {ipText && <code className="egress-ip">{ipText}</code>}
            {item.nodeName && <small className="egress-node-name" title={item.nodeName}>{item.nodeName}</small>}
            {item.proxyUsed && <small className="egress-node-name">{item.proxyUsed}</small>}
          </span>
        </> : <span className="egress-err-text">{item.phase === 'timeout' ? '连接超时' : '不可达 / 离线'} · {item.proxyUsed}</span>}
      </div>
    </div>;
  };

  return <div
    className="network-badge-wrap"
    ref={wrapRef}
    onMouseEnter={() => { clearTimeout(hoverTimer.current); hoverTimer.current=window.setTimeout(()=>setHovered(true),350); }}
    onMouseLeave={() => { clearTimeout(hoverTimer.current);hoverTimer.current = window.setTimeout(() => setHovered(false), 180); }}
  >
    <div className="network-badge" aria-label="多工具网络出口节点">
      <button
        type="button"
        aria-expanded={open}
        title="点击查看 Codex 与 Antigravity 出口"
        onClick={() => {clearTimeout(hoverTimer.current); setHovered(false);setPinned(v => !v);}}
      >
        {report?.splitDetected && distinctCountries.length >= 2 ? (
          <>
            <span>{distinctCountries.slice(0, 3).map(c => flag(c) + ' ' + c).join(' · ')}</span>
            <span className="egress-split-tag">分流</span>
          </>
        ) : primary?.phase === 'ready' ? (
          <>
            <span>{flag(primary.country)} {regionName(primary.country)} {primary.country}</span>
            <span className="egress-ip">{masked ? maskIp(primary.ip) : primary.ip}</span>
          </>
        ) : (
          <><Globe2 size={13}/>{pending ? '检测出口…' : primary?.phase === 'timeout' ? '出口超时' : '出口离线'}</>
        )}
      </button>
      <button type="button" className="icon-button" aria-label={masked ? '显示完整出口 IP' : '脱敏隐藏出口 IP'} title={masked ? '显示完整出口 IP' : '隐藏完整出口 IP'} onClick={toggleMask}>
        {masked ? <EyeOff size={12}/> : <Eye size={12}/>}
      </button>
      <button type="button" className="icon-button" aria-label="刷新多工具网络出口" title="刷新多工具网络出口" disabled={pending} onClick={e => { e.stopPropagation(); trigger(refresh + 1); }}>
        <RefreshCw size={12} className={pending ? 'spin' : ''}/>
      </button>
    </div>

    {open && <div className="egress-popover" role="dialog" aria-label="各工具网络出口详情">
      <div className="egress-pop-head">
        <div className="egress-pop-title">
          <Globe2 size={14}/>
          <strong>CLI 出口</strong>
          {report?.stabilizerActive && <span className="egress-stab-pill" title="已自动联动本机 IP 出口稳定器读取固定节点"><ShieldCheck size={11}/>出口稳定器</span>}
          {report?.splitDetected && <span className="egress-split-tag">多地区分流</span>}
        </div>
        <div className="actions">
          <button type="button" className="icon-button" title={masked ? '显示完整 IP' : '脱敏 IP'} onClick={toggleMask}>{masked ? <EyeOff size={12}/> : <Eye size={12}/>}</button>
          <button type="button" className="icon-button" title="立即重新探测各工具出口" disabled={pending} onClick={() => trigger(refresh + 1)}><RefreshCw size={12} className={pending ? 'spin' : ''}/></button>
        </div>
      </div>
      <div className="egress-pop-list">
        {report?.tools.length ? pair.map(renderEntry) : <div className="egress-loading">{pending ? '正在探测各工具出口…' : '暂无出口数据'}</div>}
      </div>
      {report && <div className="egress-pop-foot">
         <span>仅显示实测地址，节点地区供参考</span>

        {onSyncProxy && report.stabilizerActive && report.stabilizerPort && /^(?:https?:\/\/)?127\.0\.0\.1:\d{1,5}$/.test(report.stabilizerPort) && report.workbenchProxy.replace(/^https?:\/\//, '') !== report.stabilizerPort.replace(/^https?:\/\//, '') && (
          <button type="button" className="text-button egress-sync-btn" onClick={() => {
            const target = /^https?:\/\//i.test(report.stabilizerPort!) ? report.stabilizerPort! : 'http://' + report.stabilizerPort!;
            onSyncProxy(target);
            setTimeout(() => trigger(r => r + 1), 350);
          }}>同步工作台代理到 {report.stabilizerPort}</button>
        )}
      </div>}
    </div>}
  </div>;
}
