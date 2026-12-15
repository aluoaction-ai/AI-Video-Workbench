import { useState } from 'react';
import { FolderOpen, RefreshCw, Sparkles } from 'lucide-react';
import { Choice, Combo } from './combo';
import { invoke, message } from './client';
import { Modal, routeOptions, type Notify } from './ui';
import type { Project, Result, Config, Scan } from '../shared';

export type ClipListing={dir:string;reason:string;options:{dir:string;count:number;reason:string}[];clips:Result[]};
export function ClipPicker({project,episode,listing,config,scan,onProject,refresh,notify}:{
 project:Project;episode:string;listing?:ClipListing;config:Config;scan:Scan;
 onProject(value:Project):void;refresh():void;notify:Notify
}){
  const [open,setOpen]=useState(false);
  const [learn,setLearn]=useState(true);
  const [busy,wait]=useState(false);
  const [suggestion,suggest]=useState('');
  const options=routeOptions(config,scan,'prompt');
  const [override,setRoute]=useState('');
  const route=override||options.find(opt=>opt.id===config.routes.identify)?.id||options[0]?.id;
  async function bind(choice:string){
    wait(true);
    try{
      const next=await invoke<Project|null>('clips:bind',project.id,episode,choice,learn);
      if(next){onProject(next);refresh();setOpen(false);notify(!choice||choice==='reset'?'已恢复自动识别':next.clipPattern&&learn?'已绑定并学习同工程目录规律':'已绑定本集目录');}
    }catch(e){notify(message(e),true);}finally{wait(false);}
  }
  return <>
    <div className="clip-binding">
      <button title={listing?.dir||listing?.reason} onClick={()=>{suggest('');setOpen(true);}}>
        <FolderOpen size={14}/><span>{listing?.dir?listing.reason+' · '+listing.dir.split(/[\\/]/).at(-1):'绑定本地片段'}</span>
      </button>
      <button aria-label="刷新本地片段" title="重新扫描本集目录" onClick={refresh}><RefreshCw size={13}/></button>
    </div>
    {open&&<Modal title={'本地片段 · '+episode} onClose={()=>setOpen(false)}>
      <div className="dialog-body stack">
        <small className="break-all">{listing?.reason} · {listing?.dir||'请选择本集视频所在文件夹'}</small>
        <label className="check"><input type="checkbox" checked={learn} onChange={e=>setLearn(e.target.checked)}/>按集号为本工程沿用目录规律，保留逐集指定</label>
        <div className="actions wrap">
          <button className="primary" disabled={busy} onClick={()=>void bind('browse')}>选择文件夹</button>
          <button disabled={busy} onClick={()=>void bind('reset')}>{learn?'清除本集绑定与工程规律':'仅清除本集绑定'}</button>
        </div>
        <div className="actions wrap">
          <Combo value={route??''} onValueChange={setRoute}>{options.map(item=><Choice value={item.id} key={item.id}>{item.name}</Choice>)}</Combo>
          <button disabled={busy||!route} onClick={async()=>{
            wait(true);
            try {suggest(await invoke<string>('clips:suggest',project.id,episode,route));}
            catch(e){notify(message(e),true);}finally{wait(false);}
          }}><Sparkles size={14}/>{busy?'正在处理…':'辅助识别'}</button>
        </div>
        <small>先在本机筛选。仅多选项时才交给引擎比较目录名与视频数量，不发送视频。点击候选目录确认。</small>
        {listing?.options.map(item=><button className={'clip-option '+(item.dir===suggestion?'primary':'')} key={item.dir} disabled={busy} onClick={()=>void bind(item.dir)}>
          {item.dir===suggestion?'推荐 · ':''}{item.dir} · {item.count} 条</button>)}
      </div>
    </Modal>}
  </>;
}
