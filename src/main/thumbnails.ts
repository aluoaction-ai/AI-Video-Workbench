import { nativeImage } from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import { type Stats } from 'node:fs';
import { mkdir,readdir,readFile,writeFile,rename,stat,rm,utimes } from 'node:fs/promises';
import { appDataPath,managed } from './portable';

const root = () => appDataPath('cache','thumbs');
const active = new Map<string,Promise<Buffer | undefined>>();
const waiting: (()=>void)[] = [];
let workers=0, peakWorkers=0, hits=0, misses=0, errors=0;
let nextSweep=0;
const expiry=30*86400000, bytesLimit=192*1024*1024;
const touched = new Set<string>();
export function thumbnailMetrics() { return {hits,misses,errors,workers,peakWorkers,waiting:waiting.length}; }

async function withSlot<T>(signal:AbortSignal,work:()=>Promise<T>) {
  if (workers >= 3) {
    if (waiting.length >= 112) return;
    await new Promise<void>(resume=>waiting.push(resume));
  } else {
    workers++;
    peakWorkers=Math.max(peakWorkers,workers);
  }
  try { if (!signal.aborted) return await work(); }
  finally {
    const resume=waiting.shift();
    if (resume) resume(); else workers--;
  }
}
async function sweep() {
  const entries=await readdir(root(),{withFileTypes:true});
  const now=Date.now();
  const files=(await Promise.all(entries.filter(i=>i.isFile()&&/^[a-f0-9]{64}\.(?:jpg|png)$/.test(i.name)).map(async i=>{
    const file=managed(root(),i.name);
    const info=await stat(file).catch(()=>undefined);
    return info ? {file,touched:Math.max(info.mtimeMs,info.atimeMs),bytes:info.size} : null;
  }))).filter(item=>item!==null).sort((a,b)=>b.touched-a.touched);
  let size=0;
  for (const item of files) {
    size+=item.bytes;
    if (size>bytesLimit || now-item.touched>expiry) await rm(item.file,{force:true}).catch(()=>{});
  }
}
async function generate(source:string,stamp:Stats,base:string,alphaSource:boolean) {
  await mkdir(root(),{recursive:true});
  if (Date.now()>=nextSweep) {
    nextSweep=Date.now()+6*3600000;
    setTimeout(()=>void sweep().catch(()=>{}),1800).unref();
  }
  if (stamp.size>140*1024*1024) return;
  let image=await nativeImage.createThumbnailFromPath(source,{width:320,height:320}).catch(()=>undefined);
  if (!image || image.isEmpty() || (alphaSource && !hasTransparency(image))) {
    const limit=(alphaSource?28:12)*1024*1024;
    if (stamp.size<=limit) {
      const decoded=nativeImage.createFromBuffer(await readFile(source));
      if(!decoded.isEmpty())image=decoded;
    }
    if (!image || image.isEmpty()) return;
    const {width,height}=image.getSize();
    if (Math.max(width,height)>320) image=image.resize(width>height?{width:320,quality:'best'}:{height:320,quality:'best'});
  }
  const latest=await stat(source);
  if (latest.mtimeMs!==stamp.mtimeMs || latest.size!==stamp.size) return;
  const transparent=alphaSource&&hasTransparency(image);
  const dest=base+(transparent?'.png':'.jpg');
  const data=transparent?image.toPNG():image.toJPEG(80);
  if (!data.byteLength) return;
  const staging=managed(root(),'.'+randomUUID()+'.tmp');
  try { await writeFile(staging,data,{flag:'wx'}); await rename(staging,dest); }
  finally { await rm(staging,{force:true}).catch(()=>{}); }
  return data;
}
function hasTransparency(image:Electron.NativeImage) {
  const bitmap=image.toBitmap();
  for(let index=3;index<bitmap.length;index+=4)if(bitmap[index]<255)return true;
  return false;
}
async function readCached(base:string,alphaSource:boolean) {
  for(const extension of alphaSource?['.png','.jpg']:['.jpg']) {
    const file=base+extension;
    const image=await readFile(file).catch(()=>undefined);
    if(image)return {image,file};
  }
}

export async function cachedThumbnail(source:string,stamp:Stats,signal:AbortSignal) {
  const alphaSource=/\.(?:png|webp|gif|avif)$/i.test(source);
  const key=createHash('sha256').update(source+'\0'+stamp.mtimeMs+'\0'+stamp.size+'\0'+(alphaSource?'320-alpha-jpeg80':'320-jpeg80')).digest('hex');
  const base=managed(root(),key);
  const hit=await readCached(base,alphaSource);
  if (hit) {
    const {file:dest,image}=hit;
    hits++;
    if (!touched.has(key)) {
      if (touched.size>=4096) touched.clear();
      touched.add(key);
      const now=new Date();
      void utimes(dest,now,now).catch(()=>{});
    }
    return image;
  }
  let task=active.get(key);
  if (!task) {
    misses++;
    task=withSlot(signal,()=>generate(source,stamp,base,alphaSource)).catch(()=>{errors++;return undefined;}).finally(()=>active.delete(key));
    active.set(key,task);
  }
  const image=await task;
  return image ?? (!signal.aborted ? (await readCached(base,alphaSource))?.image : undefined);
}
