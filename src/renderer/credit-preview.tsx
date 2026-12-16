import * as Popover from '@radix-ui/react-popover';
import {Coins,ExternalLink,RefreshCw} from 'lucide-react';
import {useState,useEffect,useSyncExternalStore} from 'react';
import {toast} from 'sonner';
import {invoke,message} from './client';
import type {Project,CanvasLink,DramaPage} from '../shared';

type State={page?:DramaPage;busy?:boolean;error?:string;last?:number};
const empty:State={};
const pages=new Map<string,State>();
const listeners=new Set<()=>void>();
function publish(key:string,state:State){
  pages.set(key,state);
  if(pages.size>16)pages.delete(pages.keys().next().value!);
  listeners.forEach(fn=>fn());
}
function subscribe(refresh:()=>void){
  listeners.add(refresh);
  return ()=>{listeners.delete(refresh);};
}
export function useWebPage(local?:string,ep?:string,link?:CanvasLink){
  const key=local&&link&&ep?JSON.stringify([local,ep,link.serverId,link.projectId,link.canvasId]):'';
  const state=useSyncExternalStore(subscribe,()=>pages.get(key)??empty);
  async function sync(age=0){
    if(!key||document.hidden)return;
    const prior=pages.get(key);
    if(prior?.busy||Date.now()-(prior?.last??0)<age)return;
    const pending={...prior,busy:true};
    publish(key,pending);
    try{
      const page=await invoke<DramaPage>('dramatv:webPage',...JSON.parse(key));
      if(pages.get(key)===pending)publish(key,{page,last:Date.now()});
    }catch(e){
      if(pages.get(key)===pending)publish(key,{error:message(e),last:Date.now()});
    }
  }
  return {...state,sync,key};
}
const fmt=(v:number)=>v.toLocaleString('zh-CN',{maximumFractionDigits:5});
export function CreditPreview({project,episode,forShot=false,webUrl,snapshot,requested}:{
  snapshot?:DramaPage;requested?:string;
  project:Project;episode:string;forShot?:boolean;webUrl?:string
}){
  const link=project.canvasLinks?.[episode];
  const {key,page,busy,error,sync}=useWebPage(project.id,episode,link);
  const [open,show]=useState(false);
  useEffect(()=>{show(false);},[key]);
  useEffect(()=>{
    if(!key||forShot)return;
    const onFocus=()=>void sync(3500);
    onFocus();
    const id=setInterval(()=>void sync(45000),60000);
    window.addEventListener('focus',onFocus);
    document.addEventListener('visibilitychange',onFocus);
    return ()=>{clearInterval(id);window.removeEventListener('focus',onFocus);document.removeEventListener('visibilitychange',onFocus);};
  },[key,forShot]);
  useEffect(()=>{
    if(!open)return;
    void sync(1000);
    const id=setInterval(()=>void sync(9000),12000);
    return ()=>clearInterval(id);
  },[open,key]);
  if(!link)return null;
  const balance=page?.balance!=null?fmt(page.balance):'—';
  const q=page?.quote;
  const cost=q?fmt(q.min)+(q.max!==q.min?' – '+fmt(q.max):''):'—';
  const label=forShot?'积分预览':'项目余额';
  const caption=page?.time?new Date(page.time).toLocaleTimeString('zh-CN'):'';
  const preset=[page?.model,page?.region,page?.settings].filter(Boolean).join(' · ');
  const url=webUrl&&/^https:\/\/(www\.)?dramaly\.(com|cn)(\/|$)/i.test(webUrl)
    ?new URL('/canvas/create?projectId='+link.projectId+'&canvasId='+link.canvasId+(link.category?'&fromCategory='+link.category:''),webUrl).href:'';
  const saved=snapshot?.quote;
  const fromShot=saved&&(!requested||snapshot.region===requested);
  const mismatch=!!requested&&requested!==page?.region&&!fromShot;
  const preview=fromShot?saved:mismatch?undefined:q;
  const simple=preview?fmt(preview.min)+(preview.max!==preview.min?'–'+fmt(preview.max):''):mismatch?'待同步':'报价';
  const region=fromShot?snapshot?.region:mismatch?requested:page?.region;
  const origin=fromShot?'上次建框':'网页';
  const stamp=fromShot?new Date(snapshot.time).toLocaleTimeString('zh-CN'):caption;
  return <Popover.Root open={open} onOpenChange={show}>
    <Popover.Trigger asChild><button className="credit-chip" aria-label={label} title={forShot?[origin,region,simple+' 积分',stamp].filter(Boolean).join(' · '):'项目余额 · '+balance+' '+caption} aria-busy={busy}>
      <Coins size={13}/>{forShot?<><span>{region??origin}</span><b>{simple}</b></>:<><span>余额</span>{balance}</>}
    </button></Popover.Trigger>
    <Popover.Portal container={document.querySelector<HTMLElement>('#studio-portals')??undefined}>
      <Popover.Content className="credit-card" sideOffset={7} collisionPadding={10} align="end">
        <header><b>网页积分 · {episode}</b><button className="icon-button" aria-label="同步网页积分" disabled={busy} onClick={()=>void sync()}><RefreshCw size={14} className={busy?'animate-spin':''}/></button></header>
        <header>项目剩余<strong>{balance}</strong></header>
        {saved&&<header className="ledger">上次建框 · {snapshot.model} {snapshot.region} · {new Date(snapshot.time).toLocaleTimeString()}<strong>{fmt(saved.min)}{saved.max!==saved.min?' – '+fmt(saved.max):''}</strong></header>}
        <header className="ledger">网页所选节点预计消耗<strong>{cost}</strong></header>
        {preset&&<b>{preset}</b>}
        <small role="status">{busy?'正在读取本集网页…':error||(q?'网页报价随选中节点变化，请核对模型和地区。':'请在本集网页点选视频节点，等估价显示后刷新。无需点击生成。')}</small>
        <header><small>{caption?'网页快照 · '+caption:'Chrome / Edge'}</small>
          {url&&<button onClick={()=>void invoke('shell:openWeb',url).catch(e=>toast.error(message(e)))}><ExternalLink size={12}/>打开本集</button>}</header>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
