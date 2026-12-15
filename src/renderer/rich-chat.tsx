import { memo,useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Clipboard } from 'lucide-react';
import type { Job,Segment,SessionTurn } from '../shared';
import { Choice,Combo } from './combo';
import { invoke,message } from './client';
import { segmentLabel } from './production-ui';
import type { Notify } from './ui';

function childText(node:unknown):string {
  if(typeof node==='string'||typeof node==='number')return String(node);
  if(Array.isArray(node))return node.map(childText).join('');
  if(node&&typeof node==='object'&&'props' in node)return childText((node as {props:{children?:unknown}}).props?.children);
  return '';
}
export const RichText=memo(function RichText({text,copy,fill}:{text:string;copy?:(text:string)=>void;fill?:(text:string)=>void}) {
  return <div className="rich-chat"><ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={{
    pre:({children})=>{
      const value=childText(children).trimEnd();
      return <div className="rich-code"><pre>{children}</pre>{copy&&value&&<div className="actions end">
        <button type="button" className="text-button" onClick={()=>copy(value)}>复制代码块</button>
        {fill&&<button type="button" className="text-button" onClick={()=>fill(value)}>填入镜头</button>}
      </div>}</div>;
    },
    img:({alt})=><span>{alt??'图片'}</span>,
    a:({children,href})=><span title={href} className="rich-link">{children}</span>,
  }}>{text}</ReactMarkdown></div>;
});
export function partialReply(raw:string) {
  const start=raw.match(/"reply"\s*:\s*"/);
  if(!start)return raw.trimStart().startsWith('{')?'':raw;
  const tail=raw.slice(start.index!+start[0].length);
  let visible='';
  for(let index=0;index<tail.length;index++){
    const next=tail[index];
    if(next==='"')break;
    if(next!=='\\'){visible+=next;continue;}
    const escape=tail[index+1];
    const size=escape==='u'?6:2;
    if(index+size>tail.length)break;
    try{visible+=JSON.parse('"'+tail.slice(index,index+size)+'"');}
    catch { visible+=tail[index+1]??''; }
    index+=size-1;
  }
  return visible;
}
function Thought({text,elapsed}:{text:string;elapsed?:number}) {
  return <details className="chat-thought"><summary>思考过程{elapsed!=null?' · '+(elapsed/1000).toFixed(1)+'s':''}</summary><RichText text={text}/></details>;
}
export const LiveChat=memo(function LiveChat({text,thought,elapsed}:{text:string;thought:string;elapsed:number}) {
  const visible=partialReply(text);
  return <div className="chat-live" aria-live="polite">
    {thought&&<Thought text={thought} elapsed={elapsed}/>}
    {visible?<RichText text={visible}/>:<small>正在接收回复…</small>}
  </div>;
});
export const TurnCard=memo(function TurnCard({turn,segments,active,routeName,notify,onFill}:{
  turn:SessionTurn;segments:Segment[];active?:string;routeName:string;notify:Notify;onFill:(id:string,text:string)=>void;
}) {
  const [targets,setTargets]=useState<Record<number,string>>({});
  const preferred=segments.some(segment=>segment.id===turn.segmentId)?turn.segmentId:active??'';
  const copy=(text:string)=>void invoke('clipboard:write',text).then(()=>notify('已复制')).catch(error=>notify(message(error),true));
  return <div className="chat-turn">
    <div className="chat-user"><small>{turn.shot}</small><p>{turn.user}</p></div>
    <div className="chat-assistant">
      <div className="reply-meta"><strong>{routeName}</strong>{turn.model&&<small>{turn.model}</small>}</div>
      {turn.thinking&&<Thought text={turn.thinking} elapsed={turn.elapsed}/>}
      {turn.reply&&<>
        <RichText text={turn.reply} copy={copy} fill={preferred?text=>onFill(preferred,text):undefined}/>
        <div className="actions wrap"><button type="button" className="text-button" onClick={()=>copy(turn.reply)}><Clipboard size={13}/>复制回复</button></div>
      </>}
      {turn.prompts.map((prompt,index)=>{
        const target=targets[index]??preferred;
        return <article className="reply-card" key={index}>
          <h3>{prompt.title}</h3><RichText text={prompt.text} copy={copy} fill={target?text=>onFill(target,text):undefined}/>
          <div className="actions wrap">
            <button className="primary" onClick={()=>copy(prompt.text)}><Clipboard size={13}/>复制提示词</button>
            {segments.length>0&&<><Combo aria-label="填入指定镜头" value={target} onValueChange={id=>setTargets(previous=>({...previous,[index]:id}))}>
              {!target&&<Choice value="">选择分段</Choice>}{segments.map(segment=><Choice value={segment.id} key={segment.id}>{segmentLabel(segment)}</Choice>)}
            </Combo><button disabled={!target} onClick={()=>onFill(target,prompt.text)}>填入输入框</button></>}
          </div>
        </article>;
      })}
    </div>
  </div>;
});

export const StoppedChat=memo(function StoppedChat({job,segments,active,onFill,notify}:{
  job:Job;segments:Segment[];active?:string;onFill(id:string,text:string):void;notify:Notify;
}) {
  const [target,setTarget]=useState(job.spec.segment?.id??active??'');
  const partial=job.partial!;
  const text=partialReply(partial.text).trim();
  const selected=segments.some(segment=>segment.id===target)?target:active??'';
  const copy=(value:string)=>void invoke('clipboard:write',value).then(()=>notify('已复制')).catch(error=>notify(message(error),true));
  const fill=selected?(value:string)=>onFill(selected,value):undefined;
  return <article className="reply-card chat-stopped">
    <div className="reply-meta"><strong>已停止生成</strong><small>仅保留已接收内容</small></div>
    {partial.thought&&<Thought text={partial.thought} elapsed={partial.elapsed}/>}
    {text&&<RichText text={text} copy={copy} fill={fill}/>}
    <div className="actions wrap">
      {text&&<><button onClick={()=>copy(text)}>复制已停止内容</button>
        <Combo aria-label="选择已停止内容的目标镜头" value={selected} onValueChange={setTarget}>
          {!selected&&<Choice value="">选择分段</Choice>}{segments.map(segment=><Choice key={segment.id} value={segment.id}>{segmentLabel(segment)}</Choice>)}
        </Combo><button disabled={!fill} onClick={()=>fill?.(text)}>填入镜头</button></>}
      <button onClick={()=>void invoke('jobs:discardPartial',job.id).catch(error=>notify(message(error),true))}>删除此条</button>
    </div>
  </article>;
});
