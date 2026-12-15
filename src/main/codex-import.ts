import fs from 'node:fs';
import path from 'node:path';
import { parse } from '@iarna/toml';
import { httpUrl, importServers } from './config';
import type { McpServer } from '../shared';

let preview: McpServer[]=[];
export function readCodexMcp(){
  const home=process.env.USERPROFILE||process.env.HOME;
  if(!home||!path.isAbsolute(home))throw new Error('找不到本机 Codex 用户目录');
  const file=path.join(home,'.codex','config.toml');
  const stat=fs.statSync(file,{throwIfNoEntry:false});
  if(!stat?.isFile()||stat.size>1024*1024)throw new Error('没有可读取的 Codex config.toml');
  let raw:Record<string,unknown>;
  try {raw=parse(fs.readFileSync(file,'utf8')) as Record<string,unknown>;}
  catch {throw new Error('Codex config.toml 格式无法解析');}
  const entries=raw.mcp_servers;
  if(!entries||typeof entries!=='object'||Array.isArray(entries))return [];
  preview=Object.entries(entries).slice(0,100).flatMap(([name,row])=>{
    if(!row||typeof row!=='object')return [];
    const input=row as Record<string,unknown>;
    let url=typeof input.url==='string'?input.url:'';
    const command=typeof input.command==='string'?input.command:'';
    if(!url&&!command)return [];
    if(url){try {url=httpUrl(url).href;}catch{return [];}}
    const headers=Object.fromEntries(Object.entries((input.http_headers??{}) as object)
      .filter(([key,value])=>typeof value==='string'&&!/authorization|cookie|token|secret|key/i.test(key)));
    const args=Array.isArray(input.args)?input.args.filter((arg):arg is string=>typeof arg==='string'):[];
    return [{id:name,name,enabled:false,url,command,args,headers,env:{},transport:url?'streamable' as const:'stdio' as const,
      mappings:{},pollInterval:5,pollAttempts:1,network:'proxy' as const}];
  });
  return preview.map(({id,name,url,command})=>({id,name,url:url?new URL(url).origin+new URL(url).pathname:'',command}));
}
export function importCodexMcp(ids:unknown) {
  if(!Array.isArray(ids)||!ids.length||ids.some(id=>typeof id!=='string'))throw new Error('请选择要导入的 Codex MCP');
  const selected=preview.filter(row=>ids.includes(row.id));
  if(!selected.length)throw new Error('请重新读取 Codex 配置获取预览');
  const result=importServers({servers:selected});
  preview=[];
  return result;
}
