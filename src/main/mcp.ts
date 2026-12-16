import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import Ajv from 'ajv';
import { McpOAuth, oauthEnabled, type OAuthBrowser } from './mcp-oauth';
import type { McpServer, McpTool } from '../shared';
import { getConfig, httpUrl } from './config';
import { app } from 'electron';
import { isLoopback, networkClient } from './network';
import { data } from './portable';
import { resolveStdio, scanTools } from './tools';

const ajv = new Ajv({ allErrors: true, strict: false, ownProperties: true });
type RemoteLimits={bytes?:number;signal:AbortSignal};
const authFlights=new Map<string,Promise<McpTool[]>>();
const interactiveLocks=new Map<string,Promise<void>>();
export function authorizeMcp(server:McpServer,open?:OAuthBrowser) {
  if(server.transport==='stdio')throw new Error('Stdio MCP 不使用浏览器 OAuth');
  const draft={...server,oauth:{...server.oauth,enabled:true}};
  const key=server.id+'\0'+server.url;
  const existing=authFlights.get(key);
  if(existing)return existing;
  const current=withMcp(draft,listMcp,undefined,{open}).finally(()=>authFlights.delete(key));
  authFlights.set(key,current);
  return current;
}
export async function withMcp<T>(server:McpServer,run:(client:Client)=>Promise<T>,limits?:RemoteLimits,login?:{open?:OAuthBrowser;interactive?:boolean}) {
  const name={name:'ai-video-workbench',version:app.getVersion()};
  const local=new Client(name);
  if(server.transport==='stdio'){
    await scanTools();
    const transport=new StdioClientTransport({...resolveStdio(server.command,server.args,server.env),cwd:data,stderr:'pipe',maxBufferSize:limits?.bytes});
    transport.stderr?.on('data',()=>{});
    try {await local.connect(transport,{timeout:18000,signal:limits?.signal});return await run(local);}
    finally {await local.close().catch(()=>{});}
  }
  const url=httpUrl(server.url);
  const allowInteractive = !!login && login.interactive !== false;
  const authKey = server.id + '\0' + url.href;
  const activeLock = interactiveLocks.get(authKey);
  if (activeLock) await activeLock.catch(() => {});
  const provider=oauthEnabled(server)?new McpOAuth(server,allowInteractive,login?.open):undefined;
  const network=networkClient(server.network==='direct'?'':undefined);
  let client=local;
  let releaseLock: (() => void) | undefined;
  try {
    await provider?.listen();
    const remoteFetch:typeof fetch=async(input,init)=>{
      const address=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
      if(provider&&address.protocol!=='https:'&&!(isLoopback(url)&&isLoopback(address)))throw new Error('OAuth 发现与令牌交换需要 HTTPS');
      const signal=limits?(init?.signal?AbortSignal.any([init.signal,limits.signal]):limits.signal):init?.signal;
      let response: Response;
      try {
        response=toStandardResponse(await network.fetch(input,{...init,redirect:init?.redirect??'error',signal}));
      } catch (cause) {
        if (signal?.aborted) throw cause;
        const code = (cause as {cause?:{code?:string}}).cause?.code;
        const hint = server.network !== 'direct' && getConfig().proxy && !isLoopback(address)
          ? '工作台代理链路不可达，请检查代理端口或为此 MCP 选择直连'
          : '直连失败，请检查网络、证书或服务地址';
        throw new Error(hint + (code && /^[A-Z_0-9]+$/.test(code) ? ' · '+code : ''));
      }
      if (provider && !allowInteractive && response.status===401 && address.origin===url.origin &&
          address.pathname===url.pathname && !provider.tokens()?.refresh_token) {
        await response.body?.cancel().catch(()=>{});
        throw new Error('MCP 未授权或登录已失效，请点击「浏览器授权」');
      }
      return limits?.bytes === undefined ? response : boundedBody(response,limits.bytes);
    };
    const headers=Object.fromEntries(Object.entries(server.headers).filter(([key, value])=>
      (!provider||key.toLowerCase()!=='authorization') && typeof value==='string' && value.trim().length > 0));
    const requestInit:RequestInit={headers,redirect:'manual'};
    const make=()=>server.transport==='streamable'?
      new StreamableHTTPClientTransport(url,{requestInit,fetch:remoteFetch,authProvider:provider,reconnectionOptions:{
        initialReconnectionDelay:1000,maxReconnectionDelay:4000,reconnectionDelayGrowFactor:2,maxRetries:2,
      }}):
      new SSEClientTransport(url,{requestInit,fetch:remoteFetch,authProvider:provider});
    const options={timeout:18000,signal:limits?.signal};
    const transport=make();
    try {await client.connect(transport,options);}
    catch(error){
      if(!provider?.attempted)throw error;
      if (!interactiveLocks.has(authKey)) {
        interactiveLocks.set(authKey, new Promise<void>(resolve => { releaseLock = resolve; }));
      }
      const code=await provider.wait();
      await transport.finishAuth(code);
      await client.close().catch(()=>{});
      client=new Client(name);
      await client.connect(make(),{timeout:18000});
    }
    return await run(client);
  } finally {
    if (releaseLock) { releaseLock(); interactiveLocks.delete(authKey); }
    provider?.close();
    await client.close().catch(()=>{});
    await network.close();
  }
}

export async function listMcp(client: Client, signal?: AbortSignal): Promise<McpTool[]> {
  const tools: McpTool[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const result = await client.listTools(cursor ? { cursor } : undefined, { timeout: 18000, signal });
    tools.push(...result.tools);
    cursor = result.nextCursor;
    if (!cursor) return tools;
  }
  throw new Error('MCP 工具分页超过限制');
}
export function probeMcp(server: McpServer) {
  return withMcp(server, listMcp, undefined, {interactive:true});
}

export class CanvasRejection extends Error {}
export function canvasFailure(payload:unknown){
  const result=payload as {ok?:boolean;error?:{code?:string;message?:string}};
  const code=result?.error?.code;
  if(result?.ok!==false||typeof code!=='string'||!['CANVAS_REQUEST_REJECTED','MODEL_CHANNEL_UNAVAILABLE','INVALID_REQUEST','PARAM_ERROR','INSUFFICIENT_CREDITS'].includes(code))return;
  const reason=String(result.error?.message||'画布拒绝本次请求').slice(0,240);
  const advice=code==='INSUFFICIENT_CREDITS'?'请检查项目积分':'请核对模型、输入模式、素材编号和提示词长度。未自动重试。';
  return new CanvasRejection(reason+' · '+code+' · '+advice);
}

export async function callMcp(client: Client, tools: McpTool[], name: string, parameters: Record<string, unknown>, signal?:AbortSignal) {
  const tool = tools.find(item => item.name === name);
  if (!tool) throw new Error('MCP 工具不存在：' + name);
  const validate = ajv.compile(tool.inputSchema);
  if (!validate(parameters)) throw new Error('MCP 参数不匹配：' + name + ' · ' + ajv.errorsText(validate.errors));
  const result = await client.callTool({ name, arguments: parameters }, undefined, { timeout: 150000, signal });
  if(result.isError&&(name==='generate_video'||name==='batch_generate_video')){
    let value:unknown=result.structuredContent;
    const first=(result.content as {type:string;text?:string}[])?.find(i=>i.type==='text')?.text;
    if(!value&&first)try{value=JSON.parse(first);}catch{/* unknown result: preserve duplicate protection */}
    const error=canvasFailure(value);
    if(error)throw error;
  }
  if (result.isError) throw new Error('MCP ' + name + ' 返回失败 · ' + JSON.stringify(result.content).slice(0, 750));
  return result;
}

function toStandardResponse(input: Response): Response {
  if (input instanceof globalThis.Response) return input;
  const response = input as unknown as { status: number; statusText: string; headers: HeadersInit; body: BodyInit | null };
  const nullBody = response.status === 204 || response.status === 205 || response.status === 304;
  return new globalThis.Response(nullBody ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: new globalThis.Headers(response.headers),
  });
}
function boundedBody(response: Response, max: number) {
  if (!response.body) return response;
  const reader = response.body.getReader();
  let bytes = 0;
  return new Response(new ReadableStream<Uint8Array>({
    async pull(stream) {
      const part = await reader.read();
      if (part.done) { stream.close(); return; }
      bytes += part.value.byteLength;
      if (bytes > max) { await reader.cancel(); stream.error(new Error('历史接口响应超过单次上限')); return; }
      stream.enqueue(part.value);
    },
    cancel: () => reader.cancel(),
  }), { status:response.status,statusText:response.statusText,headers:response.headers });
}
export function fillTemplate(template: unknown, context: Record<string, unknown>): unknown {
  const get = (key: string) => {
    let value: unknown = context;
    for (const part of key.split('.')) {
      if (!value || typeof value !== 'object' || !Object.hasOwn(value, part)) throw new Error('MCP 映射变量不存在：' + key);
      value = (value as Record<string, unknown>)[part];
    }
    return value;
  };
  if (typeof template === 'string') {
    const token = template.match(/^\{\{([\w.]+)\}\}$/);
    if (token) return get(token[1]);
    return template.replace(/\{\{([\w.]+)\}\}/g, (_match, key: string) => {
      const value = get(key);
      return typeof value === 'string' ? value : JSON.stringify(value);
    });
  }
  if (Array.isArray(template)) return template.map(value => fillTemplate(value, context));
  if (template && typeof template === 'object') {
    return Object.fromEntries(Object.entries(template).map(([key, value]) => [key, fillTemplate(value, context)]));
  }
  return template;
}
