import {useRef,useState} from 'react';
import {Copy,Scissors} from 'lucide-react';
import {toast} from 'sonner';
import type {Asset,Segment,VideoInputMode,Config,Scan} from '../shared';
import {compactCopy,promptLimit,videoPrompt} from '../video-copy';
import {invoke,message} from './client';
import {Combo,Choice} from './combo';
import {Modal,routeOptions} from './ui';

export function CopyEditor({segment,assets,mode,config,scan,copy,apply}:{
  segment:Segment;assets:Asset[];mode:VideoInputMode;config:Config;scan:Scan;copy?:string;apply:(s?:string)=>void
}){
  const [draft,edit]=useState<string>();
  const request=useRef(0);
  const [loading,wait]=useState(false);
  const routes=routeOptions(config,scan,'prompt');
  const [engine,choose]=useState(()=>routes.find(r=>r.id===config.routes.prompt)?.id??routes[0]?.id??'');
  const sources=segment.assets.flatMap(path=>{
    const a=assets.find(item=>item.path===path);
    return !a||a.kind==='note'?[]:[{label:a.name,mediaType:a.kind}];
  });
  let warning='',outgoing=draft??copy??segment.prompt;
  try{outgoing=videoPrompt(outgoing,sources,mode);}catch(error){warning=message(error);}
  const excess=outgoing.length-promptLimit;
  async function shorten(){
    const id=++request.current;
    wait(true);
    try{const next=await invoke<string>('canvas:shorten',engine,outgoing);if(id===request.current)edit(next);}
    catch(error){if(id===request.current)toast.error(message(error));}finally{if(id===request.current)wait(false);}
  }
  function close(){request.current++;edit(undefined);wait(false);}
  return <>
    <div className="video-copy-line" data-excess={excess>0||!!warning}>
      <span>{warning|| (copy?'已用副本':'发送')} {outgoing.length.toLocaleString('en-US')} / 10,000 字{excess>0?' · 超出 '+excess+' 字':''}</span>
      <button className="text-button" onClick={()=>edit(outgoing)}><Scissors size={12}/>{excess>0?'精简副本':'编辑副本'}</button>
      {copy&&<button className="text-button" onClick={()=>apply()}>恢复原稿</button>}
    </div>
    {draft!==undefined&&<Modal title="编辑发送副本" wide onClose={close}>
      <div className="dialog-body stack">
        <small>仅用于本段快捷建框和生成。原稿留在镜头中，修改原稿、素材或切集后副本失效。请核对所有对白、时间点与素材编号。</small>
        <div className="actions wrap">
          <button disabled={loading} onClick={()=>edit(compactCopy(outgoing))}>本地合并重复描述</button>
          {routes.length>0&&<><Combo value={engine} onValueChange={choose} aria-label="精简引擎">{routes.map(r=><Choice key={r.id} value={r.id}>{r.name}</Choice>)}</Combo>
          <button disabled={loading||!draft.trim()||!!warning} onClick={()=>void shorten()}>{loading?'正在精简…':'AI 精简一次'}</button></>}
        </div>
        <textarea className="prompt-text copy-editor" aria-label="发送副本" disabled={loading} value={draft} onChange={e=>edit(e.target.value)} maxLength={40000}/>
        <div className="video-copy-line" data-excess={excess>0||!!warning}>
          <span>{warning||('含素材编号 '+outgoing.length+' 字'+(excess>0?' · 还需精简 '+excess+' 字':''))}</span>
          <button className="text-button" onClick={()=>void navigator.clipboard.writeText(outgoing).then(()=>toast.success('已复制')).catch(()=>toast.error('剪贴板不可用'))}><Copy size={13}/>复制</button>
        </div>
        <small>本地合并不花额度。AI 精简只向所选引擎发送文字，不传文件，不操作画布。</small>
        <div className="actions end"><button onClick={close}>取消</button>
          <button className="primary" disabled={loading||excess>0||!!warning||!draft.trim()} onClick={()=>{apply(outgoing);edit(undefined);}}>使用此副本</button></div>
      </div>
    </Modal>}
  </>;
}
