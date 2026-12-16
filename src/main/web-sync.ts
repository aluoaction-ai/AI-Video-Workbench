import {setTimeout as delay} from 'node:timers/promises';
import {sameText,verifyPrice} from '../web-draft';
import type {CanvasRun,DramaPage} from '../shared';
import {editWebDraft} from './drama-web';

type Call=(name:'get_node_detail'|'update_node',args:Record<string,unknown>)=>Promise<any>;
let busy=false;
export async function syncPrepared(run:CanvasRun,call:Call,signal:AbortSignal,edit=editWebDraft):Promise<DramaPage>{
  if(busy)throw Error('另一条草稿正在同步，请稍后继续');
  const d=run.webDraft;
  if(!d||run.state!=='draft'||!run.nodeId||d.ids.includes(run.nodeId)||!d.placeholder.startsWith(d.marker)||
    d.marker!=='WB-'+run.id.replaceAll('-','').slice(0,16)||run.idempotencyKey!=='wb-vid-'+run.id)
    throw Error('未核实草稿回执');
  busy=true;
  try{
    async function read(){
      signal.throwIfAborted();
      const data=await call('get_node_detail',{nodeIds:[run.nodeId],maxTextChars:8000});
      const n=data?.items?.find((x:any)=>x.id===run.nodeId);
      if(!n||n.status!=='IDLE'||n.type!=='videoGenerator'||n.title!==run.title||
        JSON.stringify(n.inputs??[])!==JSON.stringify(d!.ids))throw Error('节点、连线或状态已改变，已停止同步');
      const model=n.data?.model;
      if(model!==d!.base&&model!==d!.base+'@domestic'&&model!==d!.base+'@overseas')
        throw Error('节点模型与建框回执不一致');
      for(const k of ['aspectRatio','resolution','duration','generateAudio'] as const){
        const val=d![k];
        if(val!=null&&val!=='adaptive'&&val!=='-1'&&n.data[k]!=null&&String(n.data[k])!==String(val))
          throw Error('网页未保留建框参数 '+k);
      }
      const text=String(n.data.prompt??'');
      const done=sameText(text,d!.body);
      if(!done&&!sameText(text,d!.placeholder))throw Error('原草稿已编辑或长文校验不一致，停止写入');
      return {done,matched:!d!.region||(d!.region==='国内'?model===d!.base+'@domestic':model===d!.base||model===d!.base+'@overseas')};
    }
    const before=await read();
    const page=await edit(run,before.done,signal);
    verifyPrice(d,page);
    async function waitForSave(final:boolean){
      for(let i=0;i<7;i++){
        if(i)await delay(650,undefined,{signal});
        const state=await read();
        if(state.matched&&(!final||state.done))return state;
      }
      throw Error('平台尚未回读到目标线路或完整原稿。长稿可复制原稿后粘贴到原节点，待保存后继续同步');
    }
    const next=await waitForSave(d.body.length>10000);
    if(!next.done&&d.body.length<=10000){
      // Text-only update never passes any generation parameters or submission flags.
      await call('update_node',{nodeId:run.nodeId,prompt:d.body,idempotencyKey:run.idempotencyKey+'-final'});
    }
    if(!next.done)await waitForSave(true);
    return page;
  }finally{busy=false;}
}
