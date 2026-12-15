import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { McpServer,McpCatalogSummary } from '../shared';
import { dramaHost, dramaEndpoint } from '../mcp-endpoint';
import { invoke, message } from './client';

export function McpStatus({ entry, reload }: { entry:McpServer; reload():Promise<void> }) {
  const [attempt,recheck]=useState(0);
  const [pending,wait]=useState(false);
  const [catalog,setCatalog]=useState<McpCatalogSummary>();
  const [info,show]=useState('');
  const [ready,success]=useState(false);
  const upgrade=dramaHost(entry.url) && !Object.keys(entry.headers).length && !entry.oauth?.clientId &&
    (entry.url!==dramaEndpoint || entry.network!=='direct');
  useEffect(()=>{
    let live=true;
    success(false);setCatalog(undefined);
    if (!entry.enabled) {show('已停用');return;}
    show('正在检查访问权限…');
    const timer=setTimeout(()=>void invoke<McpCatalogSummary>('mcp:catalog',entry.id).then(data=>{
      if(live){setCatalog(data);show('已同步 · '+data.names.length+' 个工具 · '+new Date(data.checkedAt).toLocaleTimeString('zh-CN'));success(true);}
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
      <button disabled={pending||!entry.enabled} onClick={()=>{recheck(i=>i+1);window.dispatchEvent(new Event('mcp-connected'));}}><RefreshCw size={12}/>同步功能</button>
      {!Object.keys(entry.headers).some(k=>k.toLowerCase()==='authorization') && (!ready||upgrade) &&
        <button className="primary" title={upgrade?dramaEndpoint:'仅在网页中确认授权'} disabled={pending} onClick={()=>void connect()}>
          {upgrade?'接入新地址 · 直连授权':'浏览器授权'}</button>}
    </div>
    {catalog&&<details className="mcp-tool-delta">
      <summary>工具清单 · 最近变化 +{catalog.added.length} / −{catalog.removed.length} / 参数变更 {catalog.changed.length}</summary>
      {!!catalog.added.length&&<p>新增 · {catalog.added.join('、')}</p>}
      {!!catalog.removed.length&&<p>下线 · {catalog.removed.join('、')}</p>}
      {!!catalog.changed.length&&<p>参数变更 · {catalog.changed.join('、')}</p>}
      <small>自动更新模型、线路和参数。新增工具仅列出，不会自动执行或覆盖动作映射。</small>
      <p>{catalog.names.join(' · ')}</p>
    </details>}
  </div>;
}
