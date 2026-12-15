import fs from 'node:fs';
import type { Effort,Engine } from '../shared';
import type { InputImage } from './engines';
import { getConfig,errorText } from './config';
import { withCliRpc } from './cli-rpc';
import { codexFlags, activeCli,authorizeCodexKey,privateEnv,runProcess } from './tools';
import { data } from './portable';
import { recordCall } from './usage';
import { networkClient } from './network';
import { withAccount } from './account-vault';
import {
  buildApiRequest,
  createThinkTagSplitter,
  engineProxy,
  formatApiError,
  parseApiEventParts,
  readBoundedText,
} from './api-protocols';

export type StreamPart={text?:string;thought?:string};
type Options={model?:string;effort?:Effort;images:InputImage[];
  signal:AbortSignal;push:(part:StreamPart)=>void;activity?:()=>void;diagnostics?:(text:string)=>void;actual?:(model:string,effort?:string)=>void};
const compatibility=/(?:unsupported|not supported|unknown (?:field|parameter|argument|option|method)|unrecognized|invalid.*(?:parameter|thinking|effort|video)|does not support|not allowed)/i;
const bounded=180000;
const valid=(text:unknown)=>typeof text==='string' ? text : '';
function collector(options:Options) {
  let text='',thought='';
  function add(part:StreamPart) {
    const nextText=valid(part.text).slice(0,Math.max(0,bounded-text.length));
    const nextThought=valid(part.thought).slice(0,Math.max(0,24000-thought.length));
    text+=nextText;thought+=nextThought;
    if(nextText||nextThought) options.push({text:nextText||undefined,thought:nextThought||undefined});
  }
  return {add,get text(){return text;},get thought(){return thought;}};
}
async function verifyImages(images:InputImage[],signal:AbortSignal) {
  if(images.length>36)throw new Error('本轮参考图和独立视频帧共可传入 36 张');
  let total=0;
  for(const image of images) {
    signal.throwIfAborted();
    const size=(await fs.promises.stat(image.file)).size;
    total+=size;
    if(!/^image\/(?:jpeg|png|webp|gif)$/i.test(image.mime)||size>15*1024*1024||total>30*1024*1024)throw new Error('图像需要 PNG、JPEG、WebP 或 GIF。单张上限 15 MiB，整轮上限 30 MiB');
  }
}
async function imageParts(images:InputImage[],signal:AbortSignal) {
  await verifyImages(images,signal);
  const parts=[];
  for(const image of images) {
    parts.push({mime:image.mime,name:image.name,data:(await fs.promises.readFile(image.file,{signal})).toString('base64')});
  }
  return parts;
}
async function parseApi(response:Response,engine:Engine,receive:(part:StreamPart)=>void) {
  const splitter=createThinkTagSplitter(receive);
  let sawText=false;
  let completedFallback:any=null;
  const emitPart=(part:StreamPart)=>{
    if(part.text)sawText=true;
    splitter.push(part);
  };
  if(!response.headers.get('content-type')?.includes('text/event-stream')) {
    const raw=await readBoundedText(response);
    let value:any;
    try{value=JSON.parse(raw);}catch{throw new Error('接口返回的不是有效 JSON');}
    parseApiEventParts(engine.protocol,value,false).forEach(emitPart);
    splitter.finish();
    return;
  }
  const reader=response.body!.getReader();
  const decode=new TextDecoder();
  let buffer='';
  const handleEvent=(rawEvent:string)=>{
    if(!rawEvent||rawEvent==='[DONE]')return false;
    let parsed:any;
    try{parsed=JSON.parse(rawEvent);}catch{return true;}
    if(engine.protocol==='openai-responses'&&parsed?.type==='response.completed') {
      completedFallback=parsed;
    }
    parseApiEventParts(engine.protocol,parsed,true).forEach(emitPart);
    return true;
  };
  try {
    while(true){
      const chunk=await reader.read();
      if(chunk.done)break;
      buffer+=decode.decode(chunk.value,{stream:true});
      if(buffer.length>2_000_000)throw new Error('流式响应片段过大');
      const packets=buffer.split(/\r?\n\r?\n/);
      buffer=packets.pop()??'';
      for(const packet of packets) {
        const event=packet.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n').trim();
        if(event==='[DONE]') {
          if(!sawText&&completedFallback)parseApiEventParts(engine.protocol,completedFallback,false).forEach(emitPart);
          splitter.finish();
          return;
        }
        if(event)handleEvent(event);
      }
    }
    const last=buffer.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n').trim();
    if(last&&last!=='[DONE]')handleEvent(last);
    if(!sawText&&completedFallback)parseApiEventParts(engine.protocol,completedFallback,false).forEach(emitPart);
    splitter.finish();
  } finally {await reader.cancel().catch(()=>{});}
}
async function api(engine:Engine,prompt:string,options:Options) {
  const result=collector(options);
  const model=(options.model||engine.textModel).trim();
  if(!model)throw new Error('请填写模型名称');
  const signal=AbortSignal.any([options.signal,AbortSignal.timeout(300000)]);
  let effort=options.effort, stream=true;
  const media=await imageParts(options.images,signal);
  const network=networkClient(engineProxy(engine));
  const secrets=[getConfig().proxy,engine.key,...getConfig().engines.map(item=>item.key)];
  try {
  for(let attempt=0;attempt<4;attempt++){
    const shape=buildApiRequest(engine,model,prompt,media,effort,stream);
    const serialized=JSON.stringify(shape.body);
    const response=await network.fetch(shape.url,{method:'POST',headers:shape.headers,body:serialized,signal,redirect:'error'});
    if(response.ok) {
      options.actual?.(model,effort);
      await parseApi(response,engine,result.add);
      if(result.text.trim())return result;
      throw new Error('接口没有返回可用正文');
    }
    const rawIssue=(await readBoundedText(response,65536).catch(()=>''))||'';
    const issue=formatApiError(response.status,rawIssue,secrets);
    if([400,404,415,422].includes(response.status)){
      if(effort&&(/reasoning|thinking|effort|output_config/i.test(rawIssue)||compatibility.test(rawIssue))){effort=undefined;continue;}
      if(stream&&(/stream/i.test(rawIssue)||response.status===404)){stream=false;continue;}
    }
    options.diagnostics?.(issue);
    throw new Error(issue);
  }
  throw new Error('此接口不支持本轮选择的参数和参考格式');
  } finally {await network.close();}
}
const codexImage=(image:InputImage)=>({type:'localImage',path:image.file});
async function codex(prompt:string,options:Options) {
  await verifyImages(options.images,options.signal);
  const result=collector(options);
  let completed!:(turn:any)=>void;
  const completion=new Promise<any>(resolve=>{completed=resolve;});
  const effort=options.effort==='fast'?'none':options.effort;
  let running: {threadId:string;turnId:string}|undefined;
  try{
    await withCliRpc('codex',async send=>{
      const started=await send('thread/start',{model:options.model||undefined,cwd:data,approvalPolicy:'never',sandbox:'read-only',ephemeral:true});
      if(!started?.thread?.id)throw new Error('app-server does not support thread/start');
      const params={threadId:started.thread.id,input:[{type:'text',text:prompt,text_elements:[]},...options.images.map(codexImage)],effort};
      if(options.images.length>36)throw new Error('本轮参考图和视频帧过多');
      let turnInfo;
      let effectiveEffort=effort||started.reasoningEffort;
      try{turnInfo=await send('turn/start',params);}
      catch(error){if(!effort||!compatibility.test(String(error)))throw error;effectiveEffort=started.reasoningEffort;turnInfo=await send('turn/start',{...params,effort:undefined});}
      options.actual?.(valid(started.model)||options.model||'',effectiveEffort);
      if(turnInfo?.turn?.id)running={threadId:started.thread.id,turnId:turnInfo.turn.id};
      const turn=await completion;
      if(turn?.status==='failed')throw new Error(valid(turn.error?.message)||'Codex 回合失败');
    },{signal:options.signal,timeout:300000,diagnostics:options.diagnostics,activity:options.activity,interrupt:send=>running?send('turn/interrupt',running):undefined,receive:event=>{
      const p=event.params;
      if(event.method==='item/agentMessage/delta')result.add({text:p?.delta});
      if(event.method==='item/reasoning/summaryTextDelta')result.add({thought:p?.delta});
      if(event.method==='item/completed'&&p?.item?.type==='agentMessage'&&!result.text)result.add({text:p.item.text});
      if(event.method==='turn/completed')completed(p?.turn);
    }});
  }catch(error){
    options.signal.throwIfAborted();
    if(result.text||result.thought||(!/method|thread\/start|unsupported|not support|rpc/i.test(String(error))))throw error;
    const {invocation,node}=await activeCli('codex');
    const env=privateEnv(node,'codex');
    await authorizeCodexKey(invocation,env);
    const args=[...codexFlags(),'exec','--ephemeral','--json','--sandbox','read-only','--skip-git-repo-check',
      ...(options.model?['--model',options.model]:[]),...options.images.flatMap(image=>['--image',image.file]),'-'];
    const run=(include:boolean)=>runProcess(invocation,[...(include&&effort?['-c','model_reasoning_effort="'+effort+'"']:[]),...args],{
      env,signal:options.signal,timeout:300000,cwd:data,input:prompt,stderrLine:options.diagnostics,stdoutLine:line=>{
        try {
          const item=JSON.parse(line);
          options.activity?.();
          if(item.type==='item.completed'&&item.item?.type==='agent_message')result.add({text:item.item.text});
          if(item.type==='item.completed'&&item.item?.type==='reasoning')result.add({thought:item.item.text});
        } catch { /* CLI forwards non-JSON status lines */ }
      },
    });
    let effectiveEffort=effort;
    const fallback=await run(true);
    if(fallback.code&&!result.text){
      if(!effort||!compatibility.test(fallback.stderr))throw new Error(errorText(fallback.stderr||fallback.stdout));
      effectiveEffort=undefined;
      const retried=await run(false);if(retried.code)throw new Error(errorText(retried.stderr||retried.stdout));
    }
    options.actual?.(options.model||'',effectiveEffort);
  }
  options.signal.throwIfAborted();
  if(!result.text.trim())throw new Error('Codex 没有返回正文');
  recordCall('codex');
  return result;
}
export function agySelection(model: string, effort?: Effort) {
  const suffix = model.match(/-(low|medium|high|xhigh|max)$/);
  const base = suffix ? model.slice(0,-suffix[0].length) : model;
  const level = effort === 'fast' ? 'low' : effort || suffix?.[1];
  return {base,effort:level,effective:base&&level?base+'-'+level:base};
}
export function antigravityText(prompt:string,options:Options) {
  return withAccount('antigravity',()=>agyInProfile(prompt,options));
}
async function agyInProfile(prompt:string,options:Options) {
  const config=getConfig();
  const selection=agySelection(options.model||config.cliModels.antigravity,options.effort);
  const result=collector(options);
  let authoritative='';
  if(options.images.length) {
    const parts=await imageParts(options.images,options.signal);
    let sessionId='';
    await withCliRpc('antigravity',async send=>{
      let session=await send('session/new',{cwd:data,mcpServers:[]});
      sessionId=session?.sessionId;
      if(!sessionId)throw new Error('Antigravity 未建立 ACP 会话');
      const set=async (configId:string,value:string)=>{
        const update=await send('session/set_config_option',{sessionId,configId,value});
        session={...session,...update};
      };
      await set('mode','plan');
      if(selection.base)await set('model',selection.base);
      const effort=selection.effort;
      let effectiveEffort:string|undefined;
      if(effort){
        const allowed=session.configOptions?.find((entry:{id:string})=>entry.id==='thought_level')?.options;
        if(allowed?.some((entry:{value:string})=>entry.value===effort)){await set('thought_level',effort);effectiveEffort=effort;}
        else result.add({thought:'当前 Antigravity 模型不支持所选思考强度，已使用模型默认设置。\n'});
      }
      options.actual?.(effectiveEffort?selection.effective:selection.base,effectiveEffort);
      await send('session/prompt',{sessionId,prompt:[{type:'text',text:prompt},
        ...parts.map(part=>({type:'image',data:part.data,mimeType:part.mime}))]});
    },{needsImages:true,signal:options.signal,timeout:300000,diagnostics:options.diagnostics,activity:options.activity,interrupt:send=>sessionId?send('session/cancel',{sessionId}):undefined,receive:event=>{
      const update=event.params?.update;
      if(update?.content?.type!=='text')return;
      if(update.sessionUpdate==='agent_message_chunk')result.add({text:update.content.text});
      if(update.sessionUpdate==='agent_thought_chunk')result.add({thought:update.content.text});
    }});
  } else {
    const {invocation,node}=await activeCli('antigravity');
    const env=privateEnv(node,'antigravity');
    const args=['--input-format','stream-json','--output-format','stream-json',
      '--settings',JSON.stringify({toolPermission:'strict'}),'--disable-slash-commands','--sandbox','--print-timeout','280s',...(selection.base?['--model',selection.base]:[])];
    const input=JSON.stringify({event:'user',message:{content:prompt}})+'\n';
    let finalError='';
    const run=(effort?:string)=>runProcess(invocation,[...args,...(effort?['--effort',effort]:[])],{
      env,signal:options.signal,cwd:data,input,timeout:300000,keepInputOpen:true,stderrLine:options.diagnostics,stdoutLine:(line,closeInput)=>{
        let entry;
        try {entry=JSON.parse(line);}catch{return;}
        options.activity?.();
        if(entry.event==='init') {
          const reported=valid(entry.init?.model);
          options.actual?.(reported && reported!==selection.base ? reported : effort?selection.effective:selection.base,effort);
        }
        if(entry.event==='step_update') {
          const delta=entry.step_update;
          if(delta?.step_type==='agent_response')result.add({text:delta.text_delta});
          else if(/thought|thinking|reasoning/.test(delta?.step_type??''))result.add({thought:delta.text_delta});
        }
        if(entry.event==='result'){
          finalError=entry.result?.status==='SUCCESS'?'':valid(entry.result?.error||entry.result?.status);
          if(finalError)options.diagnostics?.(finalError);
          authoritative=valid(entry.result?.response);
          if(!result.text&&authoritative)result.add({text:authoritative});
          else if(authoritative.startsWith(result.text) && authoritative.length>result.text.length) result.add({text:authoritative.slice(result.text.length)});
          closeInput();
        }
      },
    });
    let response=await run(selection.effort);
    if((response.code||finalError)&&selection.effort&&!result.text&&/effort|thinking/i.test(finalError+' '+response.stderr)){
      result.add({thought:'当前 Antigravity 模型不支持所选思考强度，已使用模型默认设置。\n'});
      finalError='';
      authoritative='';
      options.actual?.(selection.base,undefined);
      response=await run();
    }
    if(response.code||finalError)throw new Error(errorText(finalError||response.stderr||'Antigravity 未完成请求'));
  }
  options.signal.throwIfAborted();
  if(!(authoritative||result.text).trim())throw new Error('Antigravity CLI 没有返回正文');
  recordCall('antigravity');
  return {...result,text:authoritative||result.text};
}
export async function streamAgent(route:string,prompt:string,options:Options) {
  if(route==='codex')return withAccount('codex',()=>codex(prompt,options));
  if(route==='antigravity')return antigravityText(prompt,options);
  const engine=getConfig().engines.find(item=>item.enabled&&item.id===route);
  if(!engine)throw new Error('请先选择有效的出词引擎');
  return api(engine,prompt,options);
}
