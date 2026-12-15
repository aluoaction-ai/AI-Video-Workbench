import { createReadStream, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Readable } from 'node:stream';
import { protocol } from 'electron';
import { cachedThumbnail } from './thumbnails';
import { serveRemote } from './remote-preview';
import { managed } from './portable';
import { checkedAbsolutePath } from './project-paths';

export const mimeTypes: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  bmp: 'image/bmp', avif: 'image/avif', mp4: 'video/mp4', webm: 'video/webm',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', flac: 'audio/flac',
  m4v: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', ogv: 'video/ogg',
};
export const mimeOf = (file: string) => mimeTypes[path.extname(file).slice(1).toLowerCase()] ?? '';
const files = new Map<string, { scope: string; file: string; key: string }>();
const tokens = new Map<string, string>();
protocol.registerSchemesAsPrivileged([{ scheme: 'workbench-media', privileges: {
  standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled:true,
} }]);

export function mediaUrl(file: string, scope: string, temporary = false) {
  const resolved = managed(scope, file);
  if (!mimeOf(resolved)) throw new Error('不支持的媒体类型');
  const key = scope + '\0' + resolved + (temporary ? '\0' + randomUUID() : '');
  let token = tokens.get(key);
  if (!token) {
    token = randomUUID();
    tokens.set(key, token);
    files.set(token, { scope, file: resolved, key });
    if (files.size > 30000) {
      const first = files.keys().next().value!;
      tokens.delete(files.get(first)!.key); files.delete(first);
    }
  }
  return 'workbench-media://local/' + token;
}
export function releaseMediaUrl(url: string) {
  const token = new URL(url).pathname.slice(1);
  const record = files.get(token);
  if (!record) return;
  files.delete(token);
  tokens.delete(record.key);
}
export const thumbnailUrl = (url: string) => url.replace('workbench-media://local/','workbench-media://thumb/');
export function registerMediaProtocol() {
  protocol.handle('workbench-media', async request => {
    const url = new URL(request.url);
    if (url.hostname === 'remote') return serveRemote(url.pathname.slice(1),request);
    const record = files.get(url.pathname.slice(1));
    if (!['local','thumb'].includes(url.hostname) || !record || !['GET', 'HEAD'].includes(request.method)) {
      return new Response(null, { status: 404, headers: { 'Access-Control-Allow-Origin':'*' } });
    }
    try {
      const resolved = managed(checkedAbsolutePath(record.scope), record.file);
      const stat = statSync(resolved);
      if (!stat.isFile()) return new Response(null, { status: 404 });
      if (url.hostname === 'thumb') {
        if (!mimeOf(resolved).startsWith('image/')) return new Response(null,{status:404});
        const cached = await cachedThumbnail(resolved,stat,request.signal);
        if (!cached) return new Response(null,{status:404});
        const headers = { 'Content-Type':cached[0] === 137 ? 'image/png' : 'image/jpeg','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Access-Control-Allow-Origin':'*' };
        return new Response(request.method === 'HEAD' ? null : new Uint8Array(cached),{headers});
      }
      const headers = new Headers({
        'Content-Type': mimeOf(resolved), 'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin':'*',
      });
      let start = 0;
      let end = stat.size - 1;
      const range = request.headers.get('range');
      if (range) {
        const value = range.match(/^bytes=(\d*)-(\d*)$/);
        if (value && value[1]) {
          start = Number(value[1]);
          if (value[2]) end = Math.min(end, Number(value[2]));
        } else if (value?.[2]) start = Math.max(0, stat.size - Number(value[2]));
        else start = stat.size;
        if (!Number.isSafeInteger(start) || start > end) {
          return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + stat.size } });
        }
        headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + stat.size);
      }
      headers.set('Content-Length', String(Math.max(0, end - start + 1)));
      const body = request.method === 'HEAD' || !stat.size ? null :
        Readable.toWeb(createReadStream(resolved, { start, end })) as ReadableStream;
      return new Response(body, { status: range ? 206 : 200, headers });
    } catch { return new Response(null, { status: 404 }); }
  });
}
