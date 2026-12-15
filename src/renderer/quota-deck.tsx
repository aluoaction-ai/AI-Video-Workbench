import { useEffect, useState } from 'react';
import { RotateCw } from 'lucide-react';
import type { AccountList, Cli, Quota, UsageWindow } from '../shared';
import { quotaRemaining, quotaWindowLabel } from '../quota-window';
import './quota-deck.css';

const platforms:Cli[]=['antigravity','codex'];
const title:Record<Cli,string>={antigravity:'Antigravity CLI',codex:'Codex CLI'};
const percent=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2});
function Meter({ label,value,now }: { label:string;value?:UsageWindow;now:number }) {
  const remaining=quotaRemaining(value,now);
  const expired=!!value?.reset&&value.reset<=now;
  const health=remaining===null?'unknown':remaining===0?'empty':remaining<=25?'low':'good';
  return <div className="quota-meter" data-health={health}>
    <div><span>{label}</span><strong>{remaining!==null?percent.format(remaining)+'%':expired?'—':value?.used!=null?value.used+' 次':'未公开'}</strong></div>
    <progress aria-label={label} max={100} value={remaining??0}/>
    <small>{quotaWindowLabel(value,now)}</small>
  </div>;
}

export function QuotaWindows({quota,now=Date.now()}:{quota?:Quota;now?:number}) {
  const groups=quota?.groups?.length?[...quota.groups].sort((a,b)=>{
    const score=(item:typeof a)=>Math.min(quotaRemaining(item.week,now)??101,quotaRemaining(item.short,now)??101);
    return score(a)-score(b);
  }):[{name:'',short:quota?.short,week:quota?.week}];
  return <>{groups.map(group=><div key={group.name||'default'} className="quota-group">
          {group.name&&<h4>{group.name}</h4>}
          <div className="quota-periods">
            <Meter label={group.short?.used!==undefined?'日估算':group.short?.minutes&&group.short.minutes!==300?group.short.minutes+' 分钟':'5 小时'} value={group.short} now={now}/>
            <Meter label={group.week?.used!==undefined?'周估算':'每周'} value={group.week} now={now}/>
          </div>
        </div>)}</>;
}

export function QuotaDeck({items,accounts,refresh,activate}: {
  items:Quota[]; accounts:AccountList; refresh(cli:Cli):Promise<void>; activate(cli:Cli,id:string):Promise<void>;
}) {
  const [tab,setTab]=useState<Cli|'overview'>('overview');
  const [now,setNow]=useState(Date.now);
  const [busy,setBusy]=useState<Partial<Record<Cli,boolean>>>({});
  const [error,setError]=useState('');
  useEffect(()=>{
    const timer=window.setInterval(()=>setNow(Date.now()),1000);
    return()=>window.clearInterval(timer);
  },[]);
  async function run(cli:Cli,id?:string) {
    setBusy(current=>({...current,[cli]:true}));setError('');
    try {if(id)await activate(cli,id);else await refresh(cli);}
    catch(cause){setError((cause instanceof Error?cause.message:String(cause)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/,'').slice(0,350));}
    finally{setBusy(current=>({...current,[cli]:false}));}
  }
  const linked=platforms.filter(cli=>accounts.accounts.some(a=>a.id===accounts.active[cli]&&a.kind==='shared')).join(',');
  useEffect(()=>{
    const read=()=>{for(const cli of platforms)if(linked.split(',').includes(cli))void run(cli);};
    read();
    window.addEventListener('focus',read);
    return ()=>window.removeEventListener('focus',read);
  },[linked]);
  return <div className="quota-deck">
    <div className="quota-tabs" aria-label="额度平台">{(['overview',...platforms] as const).map(value=><button type="button" key={value}
      aria-pressed={tab===value} onClick={()=>setTab(value)}>{value==='overview'?'总览':value==='antigravity'?'Antigravity':'Codex'}</button>)}</div>
    {platforms.filter(cli=>tab==='overview'||tab===cli).map(cli=>{
      const active=accounts.active[cli];
      const snapshot=items.find(item=>item.cli===cli&&item.account?.id===(active??undefined));
      const quota=busy[cli]&&snapshot?.account?.kind==='shared'?undefined:snapshot;
      const account=accounts.accounts.find(entry=>entry.id===active)??(active&&quota?.account?.id===active?quota.account:undefined);
      const others=accounts.accounts.filter(entry=>entry.cli===cli&&entry.id!==active&&entry.ready&&(!entry.needsLogin||entry.kind==='shared'));
      return <section key={cli} className="quota-provider" data-provider={cli}>
        <header><div><h3>{title[cli]}</h3><small>{account?.name??(active===null?'未激活账号':'本机账号')}{account?.label?' · '+account.label:''}</small></div>
          <button type="button" className="icon-button" title="刷新额度" aria-label={'刷新额度 '+title[cli]} disabled={busy[cli]} onClick={()=>void run(cli)}><RotateCw size={14}/></button></header>
        <div className="quota-provider-status">
          <small>{quota?.plan??'套餐未公开'} · {quota?.online===true?'在线':quota?.online===false?'额度暂不可用':'待刷新'}</small>
          <small>{busy[cli]?'正在读取…':account?.kind==='shared'?'跟随本机订阅':quota?.source==='official'?(quota.stale?'官方快照':'官方额度'):'本地统计'}</small>
        </div>
        {((account?.needsLogin&&quota?.online!==true&&!busy[cli])||active===null)&&<small className="quota-error" role="status">{account?.needsLogin?'当前账号授权已失效，请重新登录或手动切换账号。':'未激活账号，请手动切换或登录。'}</small>}
        <QuotaWindows quota={quota} now={now}/>
        {!!others.length&&<details className="quota-switch"><summary>快速切换账号</summary>{others.map(item=><button type="button" key={item.id}
          disabled={busy[cli]} onClick={()=>void run(cli,item.id)}>{item.name}{item.label?' · '+item.label:''}</button>)}</details>}
      </section>;
    })}
    {error&&<small role="alert" className="quota-error">{error}</small>}
  </div>;
}
