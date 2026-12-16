import {promptLimit} from '../video-copy';
import type {McpTool} from '../shared';
export {videoPrompt} from '../video-copy';

export function requireDraftSupport(tools:McpTool[],native:boolean){
  const submit=(tools.find(t=>t.name==='generate_video')?.inputSchema.properties as any)?.submit;
  if(!native||submit?.type!=='boolean'||submit.const===true||(Array.isArray(submit.enum)&&!submit.enum.includes(false)))
    throw Error('此画布未声明只建框能力，为避免误生成已停止。请检查 MCP 或前往网页。');
}

export function checkPromptLength(tools:McpTool[],text:string){
  const max=(tools.find(t=>t.name==='generate_video')?.inputSchema.properties as any)?.prompt?.maxLength;
  const ceiling=Number.isInteger(max)&&max>0?Math.min(max,promptLimit):promptLimit;
  if(text.length>ceiling)throw Error('发送副本共 '+text.length+' 字，超出画布上限 '+ceiling+' 字，请点「精简副本」或拆段。未提交生成。');
  return text;
}
