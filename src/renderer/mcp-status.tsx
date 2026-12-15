import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { McpServer } from '../shared';
import { dramaHost, dramaEndpoint } from '../mcp-endpoint';
import { invoke, message } from './client';

export function McpStatus({ entry, reload }: { entry:McpServer; reload():Promise<void> }) {
  const [attempt,recheck]=useState(0);
  const [pending,wait]=useState(false);
  const [info,show]=useState('');
  const [ready,success]=useState(false);
  const upgrade=dramaHost(entry.url) && !Object.keys(entry.headers).length && !entry.oauth?.clientId &&
    (entry.url!==dramaEndpoint || entry.network!=='direct');
  useEffect(()=>{
    let live=true;
    success(false);
    if (!entry.enabled) {show('已停用');return;}
    show('正在检查访问权限…');
    const timer=setTimeout(()=>void invoke<number>('mcp:health',entry.id).then(n=>{
      if(live){show('可访问 · '+n+' 个工具');success(true);}
    }).catch(err=>{if(live)show(message(err));}),150);
    return ()=>{live=false;clearTimeout(timer);};
  },[entry,attempt]);
  async function connect(){
    wait(true); show('正在连接，请在浏览器确认授权…');
    try {
      const next=upgrade ? {...entry,url:dramaEndpoint,webUrl:new URL(dramaEndpoint).origin,network:'direct',transport:'streamable'} : entry;
      const result=await invoke<{error:string}>('mcp:confirm',next,true);
      if(result.error)throw Error(result.error);
      await reload();window.dispatchEvent(new Event('mcp-connected'));recheck(i=>i+1);
    }catch(e){show(message(e));success(false);}finally{wait(false);}
  }
  return <div className="mcp-access">
    <small role="status">{info}</small>
    <div className="actions wrap">
      <button disabled={pending||!entry.enabled} onClick={()=>recheck(i=>i+1)}><RefreshCw size={12}/>检测</button>
      {!Object.keys(entry.headers).some(k=>k.toLowerCase()==='authorization') && (!ready||upgrade) &&
        <button className="primary" title={upgrade?dramaEndpoint:'仅在网页中确认授权'} disabled={pending} onClick={()=>void connect()}>
          {upgrade?'接入新地址 · 直连授权':'浏览器授权'}</button>}
    </div>
  </div>;
}
