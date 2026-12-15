import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Expand, Maximize2, Minimize2, Shrink, X, ZoomIn, ZoomOut } from 'lucide-react';
import { toast } from 'sonner';
import './media-viewer.css';

// Moving the same dialog into the top layer preserves the decoder, position and signed URL.
export function MediaViewer({ children, title, image, onDismiss }: {
  children: ReactNode; title: string; image?: boolean; onDismiss?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [center, setCenter] = useState(!!onDismiss);
  const [full, setFull] = useState(false);
  const [zoom, setZoom] = useState(1);
  useLayoutEffect(() => {
    const node = dialog.current!;
    if (onDismiss) node.showModal();
    else node.open = true;
    const sync = () => setFull(document.fullscreenElement === frame.current);
    document.addEventListener('fullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      node.close();
    };
  }, []);
  function toggleCenter() {
    const node = dialog.current!;
    if (onDismiss) { onDismiss(); return; }
    node.close();
    if (center) node.open = true;
    else node.showModal();
    setCenter(!center);
  }
  async function toggleFull() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await frame.current!.requestFullscreen();
    } catch { toast.error('无法进入全屏，请先退出其他全屏窗口'); }
  }
  return <dialog ref={dialog} aria-label={title} className="media-stage"
    onCancel={event => { event.preventDefault(); if (center) toggleCenter(); }}
    onClick={event => { if (center && event.target === dialog.current) toggleCenter(); }}>
    <div className="stage-frame" ref={frame}>
      <div className="stage-actions">
        {(center || full) && <span title={title}>{title}</span>}
        {image && (center || full) && <>
          <button title="缩小" disabled={zoom<=1} onClick={()=>setZoom(z=>z-.5)}><ZoomOut size={15}/></button>
          <button title="恢复适应窗口" onClick={()=>setZoom(1)}>{zoom*100}%</button>
          <button title="放大" disabled={zoom>=4} onClick={()=>setZoom(z=>z+.5)}><ZoomIn size={15}/></button>
        </>}
        {!full && !onDismiss && <button title={center?'返回侧栏':'居中弹窗'} onClick={toggleCenter}>
          {center?<Minimize2 size={14}/>:<Maximize2 size={14}/>}<b>{center?'收起':'弹窗'}</b>
        </button>}
        <button title={full?'退出全屏':'全屏观看'} onClick={()=>void toggleFull()}>
          {full?<Shrink size={14}/>:<Expand size={14}/>}<b>{full?'退出':'全屏'}</b>
        </button>
        {!full && onDismiss && <button title="关闭预览" onClick={onDismiss}><X size={16}/></button>}
      </div>
      <div className="stage-scroll">
        <div className="stage-content" style={{width: zoom*100+'%',height:zoom*100+'%'}}>{children}</div>
      </div>
    </div>
  </dialog>;
}
