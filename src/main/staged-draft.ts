import type {Client} from '@modelcontextprotocol/sdk/client/index.js';
import type {CanvasLink,McpTool} from '../shared';
import {callMcp} from './mcp';
import {decodeToolResult} from './dramatv-mcp';
import {videoPrompt} from '../video-copy';

type Source={label:string;mediaType:'video'|'image'|'audio'};
export function stagedDraft(args:Record<string,unknown>,sources:Source[],tools:McpTool[]){
  if(args.submit!==false||args.inputMode!=='multimodal'||sources.length<=5)return;
  if(!['batch_connect_nodes','get_node_detail','update_node'].every(n=>tools.some(t=>t.name===n)))return;
  const ids=args.sourceNodeIds as string[];
  if(ids.length!==sources.length||!args.model)throw Error('草稿素材或模型不完整');
  return {...args,submit:false,sourceNodeIds:ids.slice(0,5),
    prompt:videoPrompt('工作台正在补齐素材连线，请勿生成。',sources.slice(0,5),'multimodal')};
}

// Only touch the idle node returned by this exact prepare call. No billing or retry path here.
export async function completeDraft(client:Client,tools:McpTool[],link:CanvasLink,reply:any,
  args:Record<string,unknown>,placeholder:string,signal:AbortSignal,stage:(s:string)=>void){
  const id=reply?.data?.canvasNodeId;
  const ids=args.sourceNodeIds as string[];
  if(args.submit!==false||typeof id!=='string'||!id||ids.includes(id)||reply.data.operationStatus!=='PREPARED'||reply.data.nodeStatus!=='IDLE')
    throw Error('未收到新草稿的安全回执，已停止补线');
  async function call(name:string,fields:Record<string,unknown>){
    signal.throwIfAborted();
    const result=decodeToolResult(await callMcp(client,tools,name,{projectId:link.projectId,canvasId:link.canvasId,...fields},signal));
    if(result?.ok!==true)throw Error('画布未确认 '+name+' 操作');
    return result.data;
  }
  async function check(count:number,prompt:string){
    const detail=await call('get_node_detail',{nodeIds:[id],maxTextChars:8000});
    const node=detail?.items?.find((v:any)=>v.id===id);
    if(!node||node.type!=='videoGenerator'||node.status!=='IDLE'||node.title!==args.title||
      node.data?.model!==args.model||node.data.veoInputMode!=='multimodal')
      throw Error('节点状态、模型或模式发生变化，已停止写入');
    for(const k of ['duration','resolution','aspectRatio','generateAudio']){
      if(args[k]!==undefined&&node.data[k]!=null&&String(args[k])!==String(node.data[k])&&String(args[k])!=='-1'&&args[k]!=='adaptive')
        throw Error('画布未保留 '+k+'，请在网页核对');
    }
    if(!Array.isArray(node.inputs)||node.inputs.length!==count||!ids.slice(0,count).every((key,i)=>key===node.inputs[i]))
      throw Error('画布返回的素材数量或顺序不一致，已停止写入');
    const actual=String(node.data.prompt??'').replaceAll('\r','');
    const expected=prompt.replaceAll('\r','');
    if(expected.length>8000?!actual.startsWith(expected.slice(0,7950)):actual!==expected)
      throw Error('草稿提示词已变更或回读不一致，请核对网页');
  }
  stage('校验新草稿模型和前 5 条连线');
  await check(5,placeholder);
  stage('正在补齐 '+(ids.length-5)+' 条连线');
  for(let index=5;index<ids.length;index+=50){
    const batch=await call('batch_connect_nodes',{idempotencyKeyPrefix:args.idempotencyKey+'-edge-'+index,
      items:ids.slice(index,index+50).map(sourceNodeId=>({sourceNodeId,targetNodeId:id}))});
    if((Array.isArray(batch.failed)?batch.failed.length:Number(batch.failed))>0)throw Error('部分连线失败');
  }
  await check(ids.length,placeholder);
  stage('按已核验的素材顺序填入完整提示词');
  await call('update_node',{nodeId:id,prompt:args.prompt,idempotencyKey:args.idempotencyKey+'-prompt'});
  await check(ids.length,String(args.prompt));
}
