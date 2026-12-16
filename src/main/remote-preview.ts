import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { Agent, ProxyAgent, fetch, type Dispatcher } from 'undici';
import type { McpServer } from '../shared';
import type { PreviewKind } from '../remote';
import { getConfig } from './config';

// Node also compares IPv4 addresses as IPv4-mapped IPv6. Keep the families
// separate so rejecting mapped IPv6 literals doesn't reject every public A record.
const blocked = new BlockList(), blockedV6 = new BlockList();
export function deniedMediaAddress(ip:string) {
  switch (isIP(ip)) {
    case 4: return blocked.check(ip,'ipv4');
    case 6: return blockedV6.check(ip,'ipv6');
    default: return true;
  }
}
// Block loopback, RFC1918 LAN, link-local, CGNAT, multicast — DO NOT block 198.18.0.0/15 (Clash/Mihomo TUN Fake-IP range on Windows!)
for (const subnet of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.168.0.0',16],['224.0.0.0',3]] as const) blocked.addSubnet(subnet[0],subnet[1]);
for (const subnet of [['::',128],['::1',128],['fc00::',7],['fe80::',10],['ff00::',8],['2001:db8::',32],['::ffff:0:0',96]] as const) blockedV6.addSubnet(subnet[0],subnet[1],'ipv6');
const records = new Map<string,{ direct:boolean; url:string; kind:PreviewKind; origin:string; headers:Record<string,string>; controller:AbortController; active:number }>();
let activeStreams = 0;
export function previewMetrics() { return { tokens:records.size, streams:activeStreams }; }
export function sameThumbnail(token:string, url:string, server:McpServer){
  const old=records.get(token);
  return old?.kind==='image' && old.url===url && old.origin===(server.url?new URL(server.url).origin:'') &&
    old.direct===(server.network==='direct') && JSON.stringify(old.headers)===JSON.stringify(server.headers);
}
export function releasePreview(token: string) {
  records.get(token)?.controller.abort();
  records.delete(token);
}
export function registerPreview(raw: string, kind: PreviewKind, server: McpServer) {
  const url = new URL(raw), origin = server.url ? new URL(server.url).origin : '';
  if (raw.length > 5000 || url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.origin === origin))) {
    throw new Error('远端预览需使用 HTTPS 或已配置的同源 HTTP');
  }
  while (records.size >= 64) releasePreview(records.keys().next().value!);
  const id = randomUUID();
  records.set(id,{direct:server.network==='direct',url:url.href,kind,origin,headers:server.headers,controller:new AbortController(),active:0});
  return {id,url:'workbench-media://remote/'+id};
}
async function pin(url: URL, origin: string, useProxy = false) {
  if (url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.origin === origin))) throw new Error('预览地址范围无效');
  const hostname = url.hostname.replace(/^\[|\]$/g,'');
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) throw new Error('预览地址不可访问');
  if (isIP(hostname)) {
    if (url.origin !== origin && deniedMediaAddress(hostname)) throw new Error('预览地址不可访问');
    return undefined;
  }
  if (url.origin === origin || useProxy) return undefined;
  const addresses = await lookup(hostname,{all:true});
  if (!addresses.length || addresses.some(item => deniedMediaAddress(item.address))) throw new Error('预览地址不可访问');
  return new Agent({connect:{lookup: (_host, options, callback) => {
    const match = options.family ? addresses.filter(item => item.family === options.family) : addresses;
    if (!match.length) { callback(new Error('预览 DNS 地址无可用协议'),''); return; }
    if (options.all) { callback(null,match); return; }
    callback(null,match[0].address,match[0].family);
  }}});
}
export async function fetchRemoteMediaStream(rawUrl: string, server: McpServer, signal?: AbortSignal) {
  const origin = server.url ? new URL(server.url).origin : '';
  const proxyUrl = server.network==='direct'?'':getConfig().proxy?.trim();
  let url = new URL(rawUrl);
  for (let hop = 0; hop < 4; hop++) {
    const pinned = await pin(url, origin, Boolean(proxyUrl));
    const dispatcher: Dispatcher | undefined = proxyUrl ? new ProxyAgent(proxyUrl) : pinned;
    const headers: Record<string, string> = { 'accept-encoding': 'identity' };
    if (url.origin === origin) {
      for (const [k, v] of Object.entries(server.headers)) if (/^(authorization|cookie)$/i.test(k)) headers[k] = v;
    }
    const response = await fetch(url, { method: 'GET', headers, dispatcher, redirect: 'manual', cache: 'no-store', signal }).catch(error=>{void dispatcher?.destroy();throw error;});
    const location = response.headers.get('location');
    if (location && [301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel(); void dispatcher?.destroy();
      url = new URL(location, url); continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel(); void dispatcher?.destroy();
      throw new Error('远端下载失败（HTTP ' + response.status + '）');
    }
    return { response, dispatcher, finalUrl: url };
  }
  throw new Error('远端重定向次数过多');
}
export async function serveRemote(id: string, request: Request) {
  const record = records.get(id);
  if (!record || !['GET','HEAD'].includes(request.method)) return new Response(null,{status:404});
  if (record.active >= 6 || activeStreams >= 24) return new Response(null,{status:429});
  const range = request.headers.get('range');
  if (range && !/^bytes=(?:\d{1,16}-\d{0,16}|-\d{1,16})$/.test(range)) return new Response(null,{status:416});
  record.active++; activeStreams++;
  let dispatcher: Dispatcher | undefined;
  let finished = false;
  let detachAbort: (() => void) | undefined;
  const end = () => {
    if (finished) return;
    finished = true; record.active--; activeStreams--; detachAbort?.(); void dispatcher?.destroy();
  };
  const controller = new AbortController();
  const alarm = setTimeout(() => controller.abort(),20000);
  const signal = AbortSignal.any([record.controller.signal,request.signal,controller.signal]);
  const proxyUrl = record.direct?'':getConfig().proxy?.trim();
  try {
    let url = new URL(record.url);
    for (let hop = 0; hop < 4; hop++) {
      const pinned = await pin(url,record.origin,Boolean(proxyUrl));
      dispatcher = proxyUrl ? new ProxyAgent(proxyUrl) : pinned;
      const headers: Record<string,string> = { 'accept-encoding':'identity' };
      if (url.origin === record.origin) for (const [key,value] of Object.entries(record.headers)) if (/^(authorization|cookie)$/i.test(key)) headers[key] = value;
      if (range) headers.Range = range;
      const response = await fetch(url,{method:request.method,headers,dispatcher,redirect:'manual',cache:'no-store',signal});
      const location = response.headers.get('location');
      if (location && [301,302,303,307,308].includes(response.status)) {
        await response.body?.cancel(); void dispatcher?.destroy(); dispatcher = undefined;
        url = new URL(location,url); continue;
      }
      clearTimeout(alarm);
      const rawType = response.headers.get('content-type')?.split(';')[0]?.toLowerCase() ?? '';
      let type = rawType;
      if (!type || type === 'application/octet-stream' || type === 'binary/octet-stream') {
        const ext = url.pathname.toLowerCase();
        if (record.kind === 'video' && /\.(mp4|m4v|webm|mov|ogg)$/.test(ext)) {
          type = ext.endsWith('.webm') ? 'video/webm' : ext.endsWith('.mov') ? 'video/quicktime' : 'video/mp4';
        } else if (record.kind === 'image' && /\.(png|jpe?g|webp|gif|avif|bmp)$/.test(ext)) {
          type = ext.endsWith('.png') ? 'image/png' : ext.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
        }
      }
      const media = /^(?:video\/(?:mp4|webm|quicktime|ogg|x-m4v)|image\/(?:png|jpeg|webp|gif|avif|bmp))$/.test(type) && type.startsWith(record.kind + '/');
      if (!media || ![200,206].includes(response.status) || (range && !range.startsWith('bytes=0-') && response.status !== 206) ||
          (record.kind === 'image' && Number(response.headers.get('content-length')) > 12*1024*1024)) {
        await response.body?.cancel(); end(); return new Response(null,{status:415});
      }
      const result = new Headers({ 'content-type':type,'cache-control':'no-store','x-content-type-options':'nosniff' });
      for (const key of ['content-length','content-range','accept-ranges']) {
        const value = response.headers.get(key); if (value) result.set(key,value);
      }
      if (!response.body || request.method === 'HEAD') { end(); return new Response(null,{status:response.status,headers:result}); }
      const reader = response.body.getReader();
      let bytes = 0;
      const body = new ReadableStream<Uint8Array>({
        async pull(stream) {
          try {
            const part = await reader.read();
            if (part.done) { end(); stream.close(); return; }
            bytes += part.value.byteLength;
            if (record.kind === 'image' && bytes > 12*1024*1024) { await reader.cancel(); throw new Error('远端图片过大'); }
            stream.enqueue(part.value);
          } catch (error) { end(); stream.error(error); }
        },
        async cancel() { try { await reader.cancel(); } finally { end(); } },
      },{highWaterMark:1});
      const abort = () => { void reader.cancel().catch(() => {}); end(); };
      signal.addEventListener('abort',abort,{once:true});
      detachAbort = () => signal.removeEventListener('abort',abort);
      if (signal.aborted) abort();
      return new Response(body,{status:response.status,headers:result});
    }
    end(); return new Response(null,{status:422});
  } catch { end(); return new Response(null,{status:502}); }
  finally { clearTimeout(alarm); }
}

