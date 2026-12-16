import type {VideoInputMode} from './shared';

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

export const promptLimit=10000;
// Repeated lines are referenced in place. Keep the order, unique instructions and every media tag.
export function compactCopy(text:string){
  const lines=text.split(/\r?\n/).map(line=>line.trim());
  const counts=new Map<string,number>();
  for(const line of lines)if(line.length>=12&&!line.includes('@'))counts.set(line,(counts.get(line)??0)+1);
  const keys=new Map<string,number>();
  const result=lines.map(line=>{
    if((counts.get(line)??0)<2)return line;
    const id=keys.get(line);
    if(id)return '同条'+id;
    keys.set(line,keys.size+1);
    return '条'+keys.size+'：'+line;
  }).join('\n').replace(/\n{3,}/g,'\n\n').trim();
  if(result.length<=promptLimit)return result.length<text.length?result:text;
  // Prefer whole phrases at punctuation boundaries. Leave asset labels and dialogue order intact.
  const clauses=text.split(/(?<=[，。；、！？：,;:\n])/u);
  const freq=new Map<string,number>();
  for(const s of clauses)if(s.length>=7&&!s.includes('@')&&!s.includes('\n'))freq.set(s,(freq.get(s)??0)+1);
  const dict=[...freq].filter(([s,n])=>n>1&&s.length*(n-1)>n*4+5)
    .sort(([a,x],[b,y])=>b.length*(y-1)-a.length*(x-1)).slice(0,80);
  const table=new Map(dict.map(([s],i)=>[s,'〔'+(i+1)+'〕']));
  const packed='以下简码在原处代入相应描述，按顺序执行：\n'+dict.map(([s])=>table.get(s)+s).join('\n')+
    '\n\n'+clauses.map(s=>table.get(s)??s).join('');
  return [text,result,packed].sort((a,b)=>a.length-b.length)[0];
}
