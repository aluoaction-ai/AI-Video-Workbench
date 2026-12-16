import {useWebPage} from './credit-preview';
import {useEffect,useState} from 'react';
import {RefreshCw} from 'lucide-react';
import {toast} from 'sonner';
import type {McpCatalogSummary,McpVideoModel,Project,VideoInputMode} from '../shared';
import {invoke,message} from './client';
import {Choice,Combo} from './combo';

interface Catalog {
  models:McpVideoModel[];
  summary:McpCatalogSummary;
  webUrl:string;
  link:{canvasId:number;projectId:number;serverId:string};
}
type State={data?:Catalog;busy:boolean;error?:string};
const cache=new Map<string,State>();
const listeners=new Map<string,Set<()=>void>>();
const empty:State={busy:false};
const emit=(key:string,value:State)=>{
  cache.set(key,value);
  listeners.get(key)?.forEach(fn=>fn());
  for(const [k,state] of cache){
    if(cache.size<=20)break;
    if(!listeners.has(k)&&!state.busy)cache.delete(k);
  }
};
window.addEventListener('mcp-connected',()=>cache.clear());
const lifetime=10*60_000;
export const modelKey=(model:McpVideoModel)=>model.choiceId??model.modelCode;
export function checkVideoChoice(project:Project,episode:string,server:string,prefs:import('../shared').VideoGenOptions){
  const link=project.canvasLinks?.[episode];
  if(!link||link.serverId!==server)return;
  const key=JSON.stringify([project.id,episode,server,link.projectId,link.canvasId,prefs.inputMode??'multimodal']);
  const state=cache.get(key);
  if(!state)return;
  if(state.busy||state.error||!state.data)throw Error('请等待模型同步完成，或点击刷新重试');
  const model=state.data.models.find(m=>modelKey(m)===prefs.model);
  if(!model||model.unavailable)throw Error('模型或地区已变化，请重新选择生视频模型');
}
export function useVideoCatalog(project:Project|undefined,episode:string,server:string,mode:VideoInputMode,enabled=true){
  const link=project?.canvasLinks?.[episode];
  const id=project?.id;
  const key=enabled&&id&&server&&link?.serverId===server?JSON.stringify([id,episode,server,link.projectId,link.canvasId,mode]):'';
  const [,redraw]=useState(0);
  async function sync(age=0){
    if(!key||!link)return;
    const prev=cache.get(key);
    if(prev?.busy||age&&prev?.data&&!prev.error&&Date.now()-prev.data.summary.checkedAt<age)return;
    const pending={busy:true,data:prev?.data};
    emit(key,pending);
    try{
      const data=await invoke<Catalog>('dramatv:models',server,id,episode,mode);
      if(cache.get(key)!==pending)return;
      if(data.link?.canvasId!==link.canvasId||data.link.projectId!==link.projectId||data.link.serverId!==server)
        throw Error('画布绑定已更改，请重新打开本集');
      emit(key,{busy:false,data});
      if(prev?.data&&JSON.stringify(data.models)!==JSON.stringify(prev.data.models))
        toast.info('已同步画布模型和可选参数，请核对当前选择');
      else if(age===0)toast.success('已同步 '+data.models.length+' 个模型选项 · '+data.summary.names.length+' 个工具');
    }catch(err){if(cache.get(key)===pending)emit(key,{busy:false,data:prev?.data,error:message(err)});}
  }
  useEffect(()=>{
    if(!key)return;
    const set=listeners.get(key)??new Set();
    listeners.set(key,set);
    const update=()=>redraw(n=>n+1);
    set.add(update);
    const visible=()=>{if(!document.hidden)void sync(60_000);};
    const reconnect=()=>{void sync(1);};
    const poll=setInterval(()=>{if(!document.hidden)void sync(lifetime-1000);},lifetime);
    window.addEventListener('focus',visible);
    document.addEventListener('visibilitychange',visible);
    window.addEventListener('mcp-connected',reconnect);
    void sync(60_000);
    return ()=>{
      clearInterval(poll);
      set.delete(update);
      if(!set.size)listeners.delete(key);
      window.removeEventListener('focus',visible);
      document.removeEventListener('visibilitychange',visible);
      window.removeEventListener('mcp-connected',reconnect);
    };
  },[key]);
  const state=cache.get(key)??empty;
  return {...state,sync,linked:!!key,local:id,episode,link:key?link:undefined};
}
export function VideoModelSelect({catalog,models,value,onChange}:{
  catalog:ReturnType<typeof useVideoCatalog>;models:McpVideoModel[];value:string;onChange(value:string):void;
}){
  const {linked,busy,error,data,sync}=catalog;
  const web=useWebPage(catalog.local,catalog.episode,catalog.link);
  const selected=models.find(m=>modelKey(m)===value);
  const missing=linked&&data&&!selected;
  const when=data&&new Date(data.summary.checkedAt).toLocaleTimeString('zh-CN');
  const normalize=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]/g,'');
  const webRegion=(m:McpVideoModel)=>web.page?.model&&normalize(web.page.model)===normalize(m.name)?web.page.region:undefined;
  const single=(m:McpVideoModel)=>!!data&&!m.region&&/^(?:seedance-2\.5(?:-flash)?|seedance-2\.0-fast)$/i.test(m.modelCode)&&
    !models.some(v=>v.region&&v.modelCode.split('@')[0]===m.modelCode);
  const label=(m:McpVideoModel)=>m.name+(single(m)?' · MCP 默认'+(webRegion(m)?' / 网页'+webRegion(m):''):m.region&&!m.name.includes(m.region)?' · '+m.region:'');
  const details=error|| (data?'同步于 '+when+' · '+data.summary.names.length+' 个工具 · '+models.length+' 个模型选项':'同步 MCP 视频模型');
  return <div className="video-model-source">
    <Combo className="preset-model-combo" aria-label="生视频模型" value={value} onValueChange={onChange}
      onOpenChange={open=>{if(open){void sync(30000);void web.sync(3500);}}} disabled={linked&&!data}
      triggerText={linked&&!data?(busy?'同步模型中…':'模型目录不可用'):selected?label(selected):'请重选模型'}>
      {models.flatMap(m=>{
        const region=single(m)?'MCP 默认':m.region;
        const option=<Choice key={modelKey(m)} value={modelKey(m)} disabled={!!m.unavailable}>
          <span className="model-route">{m.name}{region&&<b>{region}</b>}<small>{m.unavailable?'不可用':m.durationRange?m.durationRange+'s':''}</small></span>
        </Choice>;
        if(!single(m))return [option];
        const observed=web.page?.routes.filter(v=>normalize(v.name)===normalize(m.name)).map(v=>v.region)??[];
        const regions=new Set(['海外','国内',...observed]);
        return [option,...Array.from(regions,region=>
          <Choice key={'web:'+m.modelCode+region} value={'web:'+m.modelCode+region} disabled>
            <span className="model-route" data-web-active={webRegion(m)===region}>{m.name}<b>{region}</b>
              <small>{webRegion(m)===region?'网页当前':observed.includes(region)?'网页可选':'网页选择'}</small>
            </span>
          </Choice>)];
      })}
    </Combo>
    {linked&&<button type="button" className="icon-button" disabled={busy} onClick={()=>{void sync();void web.sync();}} title={details} aria-label="同步模型与 MCP 工具"><RefreshCw size={13} className={busy?'animate-spin':''}/></button>}
    {(error||selected?.unavailable||missing)&&<small role="alert">{error||selected?.unavailable||'原模型或线路已变化，请重选'}</small>}
  </div>;
}
