import * as Popover from '@radix-ui/react-popover';
import {Coins,ExternalLink,RefreshCw} from 'lucide-react';
import {useState,useEffect} from 'react';
import {toast} from 'sonner';
import {invoke,message} from './client';
import type {Project,VideoGenOptions} from '../shared';

type RecordValue={value:number;time:number;live:boolean};
const read=(key:string):RecordValue|undefined=>{
  try{
    const row=JSON.parse(localStorage.getItem(key)??'null');
    if(Number.isFinite(row?.value))return row;
  }catch{/* invalid note */}
};
const compact=(v?:number)=>v==null?'—':v.toLocaleString('zh-CN',{maximumFractionDigits:3});
export function CreditPreview({project,episode,options,webUrl,modelLabel,videoCount=0}:{
  project:Project;episode:string;options?:VideoGenOptions;modelLabel?:string;webUrl?:string;videoCount?:number
}){
  const link=project.canvasLinks?.[episode];
  const base='credits:'+JSON.stringify([project.id,link?.serverId,link?.projectId]);
  const price=base+':quote:'+JSON.stringify([options?.model,options?.inputMode,options?.duration,options?.resolution,options?.aspectRatio,options?.generateAudio,videoCount]);
  const [open,show]=useState(false);
  const [busy,wait]=useState(false);
  const [note,status]=useState('');
  const [,refresh]=useState(0);
  const [balance,setBalance]=useState('');
  const [quoted,setQuote]=useState('');
  useEffect(()=>{
    const sync=()=>refresh(x=>x+1);
    window.addEventListener('credit-change',sync);
    return ()=>window.removeEventListener('credit-change',sync);
  },[]);
  useEffect(()=>{show(false);status('');},[price,episode]);
  if(!link)return null;
  const current=read(base),quote=read(price);
  function set(key:string,n:number|null,live=false){
    if(n===null)localStorage.removeItem(key);
    else localStorage.setItem(key,JSON.stringify({value:n,time:Date.now(),live}));
    window.dispatchEvent(new Event('credit-change'));
  }
  async function query(){
    if(!link||busy)return;
    wait(true);
    try{
      const n=await invoke<number|null>('dramatv:credits',project.id,episode,link.serverId,link.projectId);
      if(n===null)status('平台未返回项目余额，可按网页数值手动记录。');
      else{set(base,n,true);setBalance(String(n));status('已读取项目余额');}
    }catch(e){status(message(e));}finally{wait(false);}
  }
  function save(){
    const entries=[{key:base,text:balance,prev:current}];
    if(options)entries.push({key:price,text:quoted,prev:quote});
    if(entries.some(e=>e.text&&!/^\d{1,10}(\.\d{1,3})?$/.test(e.text.trim()))){status('请填写非负积分，最多三位小数');return;}
    for(const {key,text,prev} of entries)if(text!==String(prev?.value??''))set(key,text?Number(text):null);
    show(false);
  }
  const label=options?'积分预览':'项目余额';
  const display=options?quote:current;
  return <Popover.Root open={open} onOpenChange={v=>{
    show(v);status('');setBalance(String(current?.value??''));setQuote(String(quote?.value??''));
  }}>
    <Popover.Trigger asChild><button className="credit-chip" aria-label={label} title={label+' · '+(display?(display.live?'上次读取':'手动记录'):'暂无报价')}>
      <Coins size={13}/><span>{options?(display?'预估':''):'余额'}</span>{display?(display.live?'':'约 ')+compact(display.value):options?'积分预览':'—'}
    </button></Popover.Trigger>
    <Popover.Portal container={document.querySelector<HTMLElement>('#studio-portals')??undefined}>
      <Popover.Content className="credit-card" sideOffset={7} collisionPadding={10} align="end">
        <header><b>{label}</b><button className="icon-button" aria-label="读取项目积分" disabled={busy} onClick={()=>void query()}><RefreshCw size={14} className={busy?'animate-spin':''}/></button></header>
        <small>{episode} · {link.canvasTitle}{options?' · '+[modelLabel||'当前模型',options.resolution,!options.duration||options.duration==='-1'?'智能时长':options.duration+' 秒',videoCount+' 段视频参考'].join(' · '):''}</small>
        <header><strong>{compact(display?.value)} 分</strong><small>{display?(display.live?'平台快照':'手动记录')+' · '+new Date(display.time).toLocaleString('zh-CN'):'尚无数据'}</small></header>
        <label className="ledger">项目剩余积分<input inputMode="decimal" value={balance} disabled={busy} placeholder="按网页填写" onChange={e=>setBalance(e.target.value)}/></label>
        {options&&<label>同参数单条消耗<input inputMode="decimal" value={quoted} placeholder="按网页报价" onChange={e=>setQuote(e.target.value)}/></label>}
        {options&&balance&&quoted&&Number.isFinite(Number(balance)-Number(quoted))&&<header>预计生成后剩余<b>{compact(Number(balance)-Number(quoted))} 分</b></header>}
        <small>{note||(options?'MCP 未提供逐条报价。单价按项目、模型、参数及参考视频数记录。视频时长和优惠会影响费用，不能凭价格确定线路。':'点刷新读取平台余额。手动记录不会随生成自动扣减，以网页为准。')}</small>
        <div className="actions end">{webUrl&&<button onClick={()=>void invoke('shell:openWeb',webUrl).catch(e=>toast.error(message(e)))}><ExternalLink size={12}/>网页核对</button>}
          <button className="primary" disabled={busy} onClick={save}>保存记录</button></div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
