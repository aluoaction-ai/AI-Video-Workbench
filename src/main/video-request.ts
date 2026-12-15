import type {McpTool,VideoInputMode} from '../shared';

type Source={label:string;mediaType:'image'|'audio'|'video'};
const kinds={image:'图片',audio:'音频',video:'视频'};
const tidy=(value:string)=>value.trim().replace(/\.(?:jpg|jpeg|png|webp|gif|wav|mp3|aac|ogg|flac|m4a|mov|mp4|webm|mkv)$/i,'');
const escape=(value:string)=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');

// Build a transmission copy only. Order exactly matches sourceNodeIds, counting each media type separately.
export function videoPrompt(text:string,sources:Source[],mode:VideoInputMode){
  const counters={image:0,audio:0,video:0};
  const slots=sources.map(s=>({name:tidy(s.label),kind:s.mediaType,tag:kinds[s.mediaType]+(++counters[s.mediaType])}));
  const names=new Map<string,typeof slots>();
  for(const s of slots)if(s.name)names.set(s.name.toLowerCase(),[...(names.get(s.name.toLowerCase())??[]),s]);
  const bare=[...names.keys()].sort((a,b)=>b.length-a.length).map(escape).join('|');
  const mentions=new RegExp('@(?:\\[([^\\[\\]\\r\\n]{1,300})\\]|((?:图片|音频|视频)\\d+)(?!\\d)'+(bare?'|('+bare+')':'')+')','gi');
  const seen=new Set<string>();
  const body=text.replace(mentions,(_,bracket:string,numbered:string,plain:string)=>{
    const name=tidy(bracket||numbered||plain);
    const entries=names.get(name.toLowerCase());
    const numberedTag=/^(图片|音频|视频)\d+$/.test(name);
    if(!numberedTag&&entries&&entries.length>1)throw Error('同名素材「'+name+'」请用编号标注');
    const slot=numberedTag?slots.find(s=>s.tag===name):entries?.[0];
    if(!slot)throw Error('提示词中的 @['+name+'] 没有对应素材，请核对本段勾选项');
    if(mode!=='multimodal'||seen.has(slot.tag))return slot.name||slot.tag;
    seen.add(slot.tag);
    return '@['+slot.tag+']'+(numberedTag?'':slot.name);
  });
  if(mode!=='multimodal')return body;
  const extra=slots.filter(s=>!seen.has(s.tag)).map(s=>'@['+s.tag+'] '+(s.kind==='audio'?'音色参考':s.kind==='video'?'动作参考':'画面参考')+'：'+s.name);
  return extra.length?body+'\n\n'+extra.join('\n'):body;
}

export function requireDraftSupport(tools:McpTool[],native:boolean){
  const submit=(tools.find(t=>t.name==='generate_video')?.inputSchema.properties as any)?.submit;
  if(!native||submit?.type!=='boolean'||submit.const===true||(Array.isArray(submit.enum)&&!submit.enum.includes(false)))
    throw Error('此画布未声明只建框能力，为避免误生成已停止。请检查 MCP 或前往网页。');
}

export function checkPromptLength(tools:McpTool[],text:string){
  const max=(tools.find(t=>t.name==='generate_video')?.inputSchema.properties as any)?.prompt?.maxLength;
  if(Number.isInteger(max)&&[...text].length>max)throw Error('视频提示词超过平台公布的 '+max+' 字上限，请缩短或拆段后再提交');
  return text;
}
