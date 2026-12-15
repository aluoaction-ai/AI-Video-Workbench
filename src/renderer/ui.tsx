import { useEffect, useRef, useState, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { X } from 'lucide-react';
import type { Config, Route, Scan } from '../shared';

export const routeLabels: Record<Route, string> = {
  identify: '工程结构识别', split: '剧本上传分集识别', prompt: '智能体出词', canvas: 'MCP 画布',
};
export const blankScan: Scan = { node: null, chrome: null, antigravity: null, codex: null };
export type Notify = (text: string, failed?: boolean) => void;
export function routeOptions(config: Config, scan: Scan, route: Route) {
  if (route === 'canvas') return config.servers.filter(server => server.enabled).map(server => ({ id: server.id, name: server.name }));
  const options = config.engines.filter(engine => engine.enabled && engine.textModel)
    .map(engine => ({ id: engine.id, name: engine.name }));
  if (scan.codex?.ready) options.push({ id: 'codex', name: 'Codex CLI' });
  if (scan.antigravity?.ready) options.push({ id: 'antigravity', name: 'Antigravity CLI' });
  return options;
}
export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}
export function Modal({ title, onClose, children, wide, dismissOnBackdrop = true, busy, busyMessage, onBackground, onCancelBusy }: {
  title: string; children: ReactNode; onClose: () => void; wide?: boolean; dismissOnBackdrop?: boolean;
  busy?: boolean; busyMessage?: string; onBackground?: () => void; onCancelBusy?: () => void;
}) {
  const reduced = useReducedMotion();
  const overlay = useRef<HTMLDivElement>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const busyRef = useRef(busy); busyRef.current = busy;
  const close = useRef(onClose); close.current = onClose;
  const requestClose = () => {
    if (busyRef.current) { setConfirmClose(true); return; }
    close.current();
  };
  useEffect(() => { if (!busy) setConfirmClose(false); }, [busy]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const getFocus = () => [...(overlay.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]') ?? [])].filter(element => element.getClientRects().length);
    if (!overlay.current?.contains(document.activeElement)) getFocus()[0]?.focus();
    const listener = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('.media-stage:modal, [data-combo-menu]') || [...document.querySelectorAll('.overlay')].at(-1) !== overlay.current) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); requestClose(); return; }
      if (event.key !== 'Tab') return;
      const candidates = getFocus();
      if (!candidates.length) return;
      const index = candidates.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey && index <= 0) { event.preventDefault(); candidates.at(-1)?.focus(); }
      if (!event.shiftKey && (index < 0 || index === candidates.length - 1)) { event.preventDefault(); candidates[0].focus(); }
    };
    window.addEventListener('keydown', listener);
    return () => { window.removeEventListener('keydown', listener); if (previous?.isConnected) previous.focus(); };
  }, []);
  return <div ref={overlay} className="overlay" onMouseDown={event => { if (dismissOnBackdrop && event.target === event.currentTarget) requestClose(); }}>
    <motion.section initial={reduced ? false : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 350, damping: 28 }} className={'dialog ' + (wide ? 'dialog-wide' : '')} role="dialog" aria-modal="true" aria-label={title}>
      <header className="dialog-head"><h2>{title}</h2><button className="icon-button" title="关闭" onClick={requestClose}><X size={18}/></button></header>
      {confirmClose && busy && <div className="feedback stack" role="alert">
        <strong>{busyMessage || '当前操作仍在运行中，关闭窗口前请选择处理方式：'}</strong>
        <div className="actions wrap">
          <button className="primary" onClick={() => { setConfirmClose(false); (onBackground ?? onClose)(); }}>挂在后台继续运行</button>
          {onCancelBusy && <button className="danger" onClick={() => { setConfirmClose(false); onCancelBusy(); onClose(); }}>取消当前操作</button>}
          <button onClick={() => setConfirmClose(false)}>留在此窗口</button>
        </div>
      </div>}
      {children}
    </motion.section>
  </div>;
}
