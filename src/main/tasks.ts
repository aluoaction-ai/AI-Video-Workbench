import { randomUUID } from 'node:crypto';
import type { Effort, IdentificationReview, Job, JobEngine, JobSpec, Project } from '../shared';
import { emit, textPayload, type Handler } from './bridge';
import { streamAgent, agySelection, type StreamPart } from './agent-engine';
import { getConfig, errorText } from './config';
import type { InputImage } from './engines';
import { activeDiagnosticKey } from './account-vault';
import { checkIdentificationSpace, savedIdentification, savedIdentifications, saveIdentification, type TaskSelection } from './identification-store';

export interface TaskRuntime {
  signal: AbortSignal;
  engine(): JobEngine;
  stage(detail: string): void;
  event(part?: StreamPart): void;
  diagnostics(text: string): void;
  actual(model: string, effort?: string): void;
  noRetry(): void;
  retryWith(spec:JobSpec,fn:Operation):void;
  ask(prompt: string, images?: InputImage[]): Promise<string>;
}
type Operation = (runtime: TaskRuntime, job: Job) => Promise<unknown>;
type Options = { projectResult?: boolean; acquire?: () => () => void; extraSecrets?: string[]; retryOf?: string; identification?: boolean; selection?:TaskSelection };
type Run = { job: Job; fn: Operation; options: Options; abort: AbortController; release: () => void;
  resolve: (value: unknown) => void; reject: (error: Error) => void; retry?:{spec:JobSpec;fn:Operation} };
const queue = new Map<string,Run>();
const active = { text:0, canvas:0, result:0 };
const laneLimit = { text: 3, canvas: 20, result: 8 } as const;
const timeout = 120_000;
const canvasIdleTimeout = 180_000; // Must exceed MCP single callTool 150s timeout so in-flight calls aren't prematurely aborted
const lane = (spec:JobSpec): keyof typeof active => (spec.action === 'canvas' || spec.action === 'batchCanvas') ? 'canvas' : spec.action === 'result' ? 'result' : 'text';
const busy = (job:Job) => job.state === 'queued' || job.state === 'running';
const jobs = () => [...queue.values()].map(entry=>entry.job);
const allJobs = () => [...jobs(),...savedIdentifications().filter(entry=>!queue.has(entry.job.id)).map(entry=>entry.job)];
let retryIdentification:(spec:JobSpec,selection:TaskSelection,retryOf:string)=>Job;
export function setIdentificationRetry(retry:typeof retryIdentification) { retryIdentification=retry; }

function profile(spec:JobSpec): TaskSelection {
  const config = getConfig(), route = spec.route;
  if (lane(spec)==='canvas' || lane(spec)==='result') return {engine:{name:config.servers.find(item=>item.id===route)?.name??'MCP',model:'由远端画布决定'},model:'',effort:undefined};
  if (route==='codex' || route==='antigravity') {
    const control = config.cliControl[route];
    const chat = spec.action==='prompt' || control.linked;
    const model = spec.promptInputs?.model || (chat ? config.cliModels[route] : control.model);
    const effort = spec.promptInputs?.effort || (chat ? config.cliEfforts[route] : control.effort) || undefined;
    const agy = route==='antigravity' ? agySelection(model,effort) : undefined;
    return {model,effort,engine:{name:route==='codex'?'Codex CLI':'Antigravity CLI',
      model:agy?.effective || model || 'CLI 默认，等待引擎报告',effort:agy?.effort || effort || undefined}};
  }
  const api = config.engines.find(item=>item.id===route);
  return {model:spec.promptInputs?.model || api?.textModel || '',effort:spec.promptInputs?.effort,engine:{
    name:api?.name || route || '本地', model:spec.promptInputs?.model || api?.textModel || '—',effort:spec.promptInputs?.effort,
  }};
}

function redactor(extra: string[]) {
  const config = getConfig();
  const values = [...Object.values(config.cliKeys),...config.engines.map(item=>item.key),...extra,
    ...config.servers.flatMap(server=>[...Object.values(server.headers),...Object.values(server.env)])];
  for (const address of [config.proxy,...config.servers.map(server=>server.url)]) if (address) {
    try {
      const url = new URL(address);
      values.push(url.username,url.password,...[...url.searchParams].filter(([key])=>/token|key|secret|code|password|state/i.test(key)).map(([,value])=>value));
    } catch { /* An absent or incomplete URL has no credentials to read. */ }
  }
  const secrets = [...new Set(values.filter(value=>typeof value==='string'&&value.length>=4))].sort((a,b)=>b.length-a.length);
  return (text: string, pending = false) => {
    let result = text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'');
    for (const secret of secrets) {
      result=result.replaceAll(secret,'[已隐藏]');
      if (pending) for (let size=Math.min(secret.length-1,result.length);size>=4;size--) {
        if (result.endsWith(secret.slice(0,size))) { result=result.slice(0,-size); break; }
      }
    }
    return result
      .replace(/\bhttps?:\/\/[^\s"'<>]+/gi,address=>{
        try { const url=new URL(address); return url.origin+url.pathname; } catch { return '[URL]'; }
      })
      .replace(/\b(?:Bearer|Basic)\s+[^\s"',;}\]]+/gi,'[已隐藏]')
      .replace(/(\b[\w.-]*(?:api[-_ ]?key|secret|token|password|authorization|(?:auth|verification)[-_ ]?code|cookie)[\w.-]*["']?\s*[:=]\s*)(?:"(?:\\.|[^"])*"?|'[^']*'?|[^\s"',;}\]]+)/gi,'$1[已隐藏]')
      .replace(/((?:授权码|验证码|密钥)\s*[:：]\s*)[A-Za-z0-9._~+/-]+/g,'$1[已隐藏]')
      .replace(/\b(?:sk-[A-Za-z0-9_-]{6,}|AIza[A-Za-z0-9_-]{8,}|4\/[A-Za-z0-9._~-]{6,}|ya29\.[A-Za-z0-9_-]{6,}|gh[pousr]_[A-Za-z0-9_-]{6,})/g,'[已隐藏]');
  };
}
function publicError(error: unknown, clean: ReturnType<typeof redactor>) {
  return clean(error instanceof Error ? error.message : String(error)).slice(0,900);
}
function stop(entry:Run) {
  if (!busy(entry.job) || entry.abort.signal.aborted) return false;
  entry.abort.abort(new Error('已停止任务'));
  if (entry.job.state==='queued') {
    entry.job.state='cancelled'; entry.job.detail='已停止任务'; entry.job.endedAt=Date.now();
    if (entry.options.identification) {
      try {saveIdentification(entry.job,entry.options.selection!);}
      catch {entry.job.detail+=' · 后台状态未能写入磁盘';}
    }
    entry.release(); entry.reject(new Error(entry.job.detail)); emit('job',entry.job);
  } else {
    entry.job.detail='正在停止并释放资源'; emit('job',entry.job);
  }
  return true;
}
function dispatch() {
  for (const entry of queue.values()) {
    const { job,abort } = entry, key=lane(job.spec);
    if (job.state!=='queued'||active[key]>=laneLimit[key]) continue;
    active[key]++;
    job.state='running'; job.startedAt=Date.now();
    const chosen = entry.options.selection ?? profile(job.spec);
    job.engine=chosen.engine;
    const route=job.spec.route;
    const keyValue=route==='codex'||route==='antigravity'?activeDiagnosticKey(route):undefined;
    const clean = redactor([...(entry.options.extraSecrets??[]),...(keyValue?[keyValue]:[])]);
    let text='', thought='', stderr='', priorText='', priorThought='';
    let activity: ReturnType<typeof setTimeout> | undefined, pending: ReturnType<typeof setTimeout> | undefined;
    let idle=false;
    const jobIdleLimit = key === 'text' ? timeout : canvasIdleTimeout;
    function pulse() {
      clearTimeout(activity);
      if (!abort.signal.aborted) activity=setTimeout(()=>{
        idle=true;
        const sec = Math.round(jobIdleLimit / 1000);
        abort.abort(new Error(sec + ' 秒未收到任务活动，已停止'));
        job.detail='空闲超时，正在停止并释放资源'; emit('job',job);
      },jobIdleLimit);
    }
    function flush(final = false) {
      clearTimeout(pending); pending=undefined;
      const safeText=clean(text,!final), safeThought=clean(thought,!final);
      const deltaText=safeText.startsWith(priorText)?safeText.slice(priorText.length):'';
      const deltaThought=safeThought.startsWith(priorThought)?safeThought.slice(priorThought.length):'';
      priorText=safeText; priorThought=safeThought;
      if (deltaText || deltaThought) emit('agent',{id:job.id,text:deltaText||undefined,thought:deltaThought||undefined,elapsed:Date.now()-job.startedAt!});
      job.preview = {text:safeText.slice(-24_000),thought:safeThought.slice(-8_000),stderr:clean(stderr,!final).slice(-5000)||undefined};
      if (!final) emit('job',job);
    }
    const runtime:TaskRuntime = {
      signal:abort.signal,
      engine:()=>job.engine!,
      stage(detail) {
        abort.signal.throwIfAborted();
        pulse(); job.detail=clean(detail); emit('job',job);
      },
      event(part) {
        if (abort.signal.aborted) return;
        pulse();
        if (!part?.text&&!part?.thought) return;
        text=(text+(part.text??'')).slice(0,180_000);
        thought=(thought+(part.thought??'')).slice(0,32_000);
        pending??=setTimeout(flush,150);
      },
      diagnostics(value) { stderr=(stderr+'\n'+value.slice(-8000)).trim().slice(-8000); },
      actual(model,effort) {
        if (abort.signal.aborted || !job.engine) return;
        job.engine={...job.engine, model:clean(model||job.engine.model),effort:effort||undefined};
        emit('job',job);
      },
      noRetry() { job.retryable=false; },
      retryWith(spec,fn) { entry.retry={spec,fn}; job.retryable=true; },
      async ask(prompt,images=[]) {
        abort.signal.throwIfAborted();
        const offset=text.length;
        const response=(await streamAgent(job.spec.route,prompt,{model:chosen.model,effort:chosen.effort,images,
          signal:abort.signal,push:runtime.event,activity:()=>runtime.event(),diagnostics:runtime.diagnostics,
          actual:runtime.actual})).text;
        text=(text.slice(0,offset)+response).slice(0,180_000);
        return response;
      },
    };
    void Promise.resolve().then(()=>{
      if(entry.options.identification)saveIdentification(job,chosen);
      runtime.stage('任务已启动');
      return entry.fn(runtime,job);
    }).then(value=>{
      runtime.signal.throwIfAborted();
      flush(true); job.state=entry.options.identification?'review':'done';
      if (entry.options.identification) {
        job.detail='识别结果待确认';
        job.endedAt=Date.now();
        saveIdentification(job,chosen,value as IdentificationReview);
      }
      if (entry.options.projectResult) job.project=value as Project|undefined;
      if (job.project && job.spec.action !== 'batchCanvas') job.detail='已完成';
      entry.resolve(value);
    }).catch(error=>{
      flush(true);
      job.state=abort.signal.aborted&&!idle?'cancelled':'error';
      if (abort.signal.aborted && job.spec.action==='prompt' && job.preview?.text.trim()) {
        job.partial={text:clean(text).slice(0,45000),thought:clean(thought).slice(0,10000),elapsed:Date.now()-job.startedAt!};
        const older=jobs().filter(item=>item.partial);
        for(const old of older.slice(0,Math.max(0,older.length-24))){delete old.partial;emit('job',old);}
      }
      job.detail=idle?(Math.round(jobIdleLimit / 1000) + ' 秒未收到任务活动，已停止' + (key !== 'text' ? '（若已提交远端，请先点下载/对账查询，避免重复生成）' : '')):job.state==='cancelled'?'已停止任务':publicError(error,clean);
      if(entry.options.identification) {
        job.endedAt=Date.now();
        try {saveIdentification(job,chosen);}
        catch {job.detail+=' · 后台状态未能写入磁盘';}
      }
      entry.reject(new Error(job.detail || errorText(error)));
    }).finally(()=>{
      clearTimeout(activity); clearTimeout(pending);
      entry.release(); active[key]--;
      job.endedAt=Date.now(); emit('job',job); delete job.project;
      // Successful jobs need no retry closure or retained secrets.
      if (job.state==='done' || job.state==='review' || job.retryable===false) { entry.fn=async()=>undefined; entry.options={}; entry.retry=undefined; }
      dispatch();
    });
  }
}
export function scheduleTask<T>(spec:JobSpec, fn:(runtime:TaskRuntime,job:Job)=>Promise<T>, options:Options={}) {
  if (jobs().filter(busy).length>=220) throw new Error('任务队列已满');
  const selected=options.selection??profile(spec);
  if(options.identification)checkIdentificationSpace();
  const job:Job={id:randomUUID(),spec,state:'queued',time:Date.now(),detail:'排队中',engine:selected.engine,retryable:true,retryOf:options.retryOf};
  if(options.identification) {
    options={...options,selection:selected};
    saveIdentification(job,selected);
  }
  let resolve!:Run['resolve'], reject!:Run['reject'];
  const done=new Promise<unknown>((accept,decline)=>{resolve=accept;reject=decline;}) as Promise<T>;
  void done.catch(()=>{});
  queue.set(job.id,{job,fn,options,abort:new AbortController(),release:options.acquire?.()??(()=>{}),resolve,reject});
  while (queue.size>280) {
    const first=jobs().find(item=>!busy(item));
    if (!first) break;
    queue.delete(first.id);
  }
  emit('job',job); setImmediate(dispatch);
  return {job,done};
}
export const runningJobs = () => jobs().filter(busy);
export function stopAllTasks() {
  for (const entry of queue.values()) stop(entry);
}
export async function stopTasksAndWait() {
  stopAllTasks();
  const deadline=Date.now()+12_000;
  while (runningJobs().length && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,80));
  return !runningJobs().length;
}
export function finishIdentification(id:string,detail:string) {
  const record=savedIdentification(id);
  if (!record || record.job.state!=='review') throw new Error('识别预览已处理或不存在');
  const job:Job={...record.job,state:'done',detail};
  saveIdentification(job,record.selection);
  const live=queue.get(id);
  if(live)Object.assign(live.job,job);
  emit('job',job);
}
export const taskHandlers:Record<string,Handler> = {
  'jobs:list':allJobs,
  'jobs:clearDone':()=>{
    for (const [id, entry] of queue) {
      if (!busy(entry.job) && entry.job.state !== 'review') queue.delete(id);
    }
    return allJobs();
  },
  'jobs:stop':id=>{const entry=queue.get(textPayload(id));return !!entry&&stop(entry);},
  'jobs:retry':id=>{
    const key=textPayload(id);
    const stored=savedIdentification(key);
    if(stored) {
      if(!['error','cancelled','review'].includes(stored.job.state))throw new Error('该识别任务不能重新运行');
      return retryIdentification(stored.job.spec,stored.selection,key);
    }
    const entry=queue.get(key);
    if (!entry || !['error','cancelled'].includes(entry.job.state) || entry.job.retryable===false) throw new Error('该任务无法直接重试');
    const spec=entry.retry?.spec??entry.job.spec;
    if(spec.action==='canvas'||spec.action==='batchCanvas')throw Error('请在对应镜头手动确认生成，队列不能重新提交付费任务');
    if (runningJobs().some(job=>job.retryOf===entry.job.id || (job.spec.action===spec.action && job.spec.projectId===spec.projectId && job.spec.episode===spec.episode))) throw new Error('同一任务正在运行');
    return scheduleTask(spec,entry.retry?.fn??entry.fn,{...entry.options,retryOf:entry.job.id}).job;
  },
  'jobs:reviewIdentification':id=>{
    const stored=savedIdentification(textPayload(id));
    if (!stored?.review || stored.job.state!=='review') throw new Error('识别预览已处理或不存在');
    return stored.review;
  },
  'jobs:discardIdentification':id=>finishIdentification(textPayload(id),'已放弃识别预览'),
  'jobs:discardPartial':id=>{const job=queue.get(textPayload(id))?.job;if(job?.state==='cancelled'&&job.partial){delete job.partial;emit('job',job);}},
};
