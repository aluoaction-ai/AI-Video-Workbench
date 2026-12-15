import type { Cli, Quota, UsageWindow } from '../shared';
import { appDataPath, readJson, writeJson } from './portable';
import { getConfig } from './config';
import { activeCli, privateEnv, runProcess } from './tools';
import { withCliRpc } from './cli-rpc';
import { accountBusy, accountScope, activeAccount, isCliAuthFailure, noteAccountAuthorization, quotaAccount, withAccount } from './account-vault';
import { emit } from './bridge';

const platforms:Cli[]=['codex','antigravity'];
const callsFile=()=>appDataPath('cli-usage.json');
const readCalls=()=>readJson<Record<string,number[]>>(callsFile(),{});
const keyFor=(cli:Cli)=>cli+':'+accountScope(cli);
export function recordCall(cli: Cli) {
  try {
    const calls=readCalls(), key=keyFor(cli), now=Date.now();
    for (const name of Object.keys(calls)) calls[name]=calls[name].filter(time=>now-time<1728000000).slice(-20000);
    (calls[key]??=[]).push(now);
    writeJson(callsFile(),calls);
  } catch { /* local counts must not affect completed generations */ }
}
function localQuota(cli: Cli, key=keyFor(cli)): Quota {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const week = new Date(today);
  week.setDate(today.getDate() - (today.getDay() + 6) % 7);
  const tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 1);
  const nextWeek = new Date(week); nextWeek.setDate(week.getDate() + 7);
  const recorded=readCalls();
  const account=activeAccount(cli);
  const calls=recorded[key]??(!key.endsWith(':inactive')&&(!account||account.kind==='shared')?recorded[cli]:undefined)??[];
  const config = getConfig().usageLimits[cli];
  const window = (from: Date, to: Date, cap: number): UsageWindow => {
    const count = calls.filter(time => time >= +from && time <= +now).length;
    return { used: count, remaining: cap > 0 ? Math.max(0, 100 - count / cap * 100) : null, reset: +to, limit: cap };
  };
  return { cli, account,source: 'local', short: window(today, tomorrow, config.day), week: window(week, nextWeek, config.week) };
}

const snapshotFile=()=>appDataPath('quota-snapshots.json');
let snapshots:Record<string,Quota>|undefined;
const cached=()=>snapshots??=readJson<Record<string,Quota>>(snapshotFile(),{});
// A shared reference can change identity outside this app. Never restore it from disk.
const sharedLive=new Map<string,Quota>();
const flights=new Map<string,Promise<Quota>>();
function safePlan(input:unknown) {
  if(typeof input!=='string'||input.length>80||!/^[\p{L}\p{N} ._+-]{1,80}$/u.test(input))return undefined;
  return input;
}
async function antigravityQuota():Promise<Quota> {
  const {invocation,node}=await activeCli('antigravity');
  const result=await runProcess(invocation,['usage','--json'],{env:privateEnv(node,'antigravity'),timeout:15000});
  if(isCliAuthFailure(result.stderr+' '+(result.code?result.stdout:'')))throw new Error('Authentication required');
  if(result.code)throw new Error('Antigravity 额度暂不可用');
  const reply=JSON.parse(result.stdout);
  if(reply.status!=='SUCCESS'&&isCliAuthFailure(JSON.stringify(reply)))throw new Error('Authentication required');
  const values=reply.command?.data;
  if(reply.status!=='SUCCESS'||!Array.isArray(values?.groups))throw new Error('Antigravity 未返回机读额度');
  const groups:NonNullable<Quota['groups']>=[];
  for(const row of values.groups.slice(0,8)) {
    if(typeof row?.name!=='string'||!Array.isArray(row.buckets))continue;
    const window=(kind:string):UsageWindow|undefined=>{
      const offer=row.buckets.find((entry:{window:string})=>entry.window===kind);
      if(typeof offer?.remaining_fraction!=='number'||offer.remaining_fraction<0||offer.remaining_fraction>1)return undefined;
      const reset=Date.parse(offer.reset_time??'');
      return {remaining:offer.remaining_fraction*100,reset:reset>0?reset:undefined,minutes:kind==='5h'?300:10080};
    };
    const short=window('5h'),week=window('weekly');
    if(short||week)groups.push({name:row.name.slice(0,100),short,week});
  }
  if(!groups.length)throw new Error('Antigravity 未返回短期或周窗口');
  const model=getConfig().cliModels.antigravity;
  const preferred=groups.find(group=>/claude|gpt/i.test(model)?/claude|gpt/i.test(group.name):/gemini/i.test(group.name))??groups[0];
  return {cli:'antigravity',source:'official',short:preferred.short,week:preferred.week,groups,
    plan:safePlan(values.plan??values.tier??values.userTier?.name??values.user_tier)};
}
async function codexQuota():Promise<Quota> {
  return withCliRpc('codex',async send=>{
    const info=await send('account/rateLimits/read');
    const bucket=info?.rateLimitsByLimitId?.codex??info?.rateLimits;
    const parse=(value:any):UsageWindow|undefined=>typeof value?.usedPercent==='number'?
      {remaining:Math.max(0,Math.min(100,100-value.usedPercent)),reset:value.resetsAt>0?value.resetsAt*1000:undefined,minutes:value.windowDurationMins}:undefined;
    const short=parse(bucket?.primary),week=parse(bucket?.secondary);
    if(!short&&!week)throw new Error('账号没有公开额度窗口');
    return {cli:'codex',source:'official',short,week,plan:safePlan(bucket?.planType??info.planType)};
  },{readOnly:true,timeout:30000});
}
export function currentQuotas() {
  return platforms.map(cli=>{
    const key=keyFor(cli);
    const account=activeAccount(cli);
    const snapshot=account?.kind==='shared'?sharedLive.get(key):cached()[key];
    if(account?.kind==='shared'&&!snapshot)return {cli,account,source:'official'} as Quota;
    return snapshot?{...snapshot,account,stale:snapshot.stale||((getConfig().quotaRefreshMinutes||30)*60_000<Date.now()-(snapshot.checkedAt??0))}:localQuota(cli,key);
  });
}
function cacheQuota(key:string,quota:Quota) {
  if(quota.account?.kind==='shared'){sharedLive.set(key,quota);return;}
  const current=cached();
  current[key]=quota;
  try {writeJson(snapshotFile(),current);}catch { /* the memory snapshot still applies */ }
}
export function dropAccountQuota(cli:Cli,id:string) {
  const key=cli+':'+id;
  sharedLive.delete(key);
  const current=cached();delete current[key];
  writeJson(snapshotFile(),current);
  const calls=readCalls();
  if(calls[key]){delete calls[key];writeJson(callsFile(),calls);}
  emit('quotas',currentQuotas());
}
function readOfficialQuota(cli:Cli,id?:string) {
  return withAccount(cli,async()=>{
    const quota=await (cli==='codex'?codexQuota():antigravityQuota());
    noteAccountAuthorization(cli,true);
    return {...quota,online:true,checkedAt:Date.now(),account:activeAccount(cli)};
  },{id,mode:'probe'});
}
export async function checkBackupQuota(cli:Cli,id:string) {
  quotaAccount(cli,id);
  try {
    const quota=await readOfficialQuota(cli,id);
    cacheQuota(cli+':'+id,quota);
    return quota;
  } catch(error) {
    if(error instanceof Error&&error.message.includes('授权已失效'))throw new Error('此备用账号授权已失效，请重新登录该账号');
    throw new Error('此备用账号的官方额度暂不可用，请检查登录与连接。当前账号保持原样。');
  }
}
export function publishQuotas() {emit('quotas',currentQuotas());}
function refresh(cli:Cli) {
  const key=keyFor(cli);
  if(key.endsWith(':inactive'))return Promise.resolve(localQuota(cli,key));
  const running=flights.get(key);
  if(running)return running;
  const account=activeAccount(cli);
  const attempt=async()=>{
    let quota:Quota;
    try {
      quota=await readOfficialQuota(cli);
    } catch {
      const old=cached()[key];
      quota=account?.kind==='shared'?{cli,account,source:'official',online:false,stale:true}:{...(old?.source==='official'?old:localQuota(cli,key)),account,online:false,stale:true};
    }
    cacheQuota(key,quota);
    publishQuotas();
    return quota;
  };
  const result=attempt().finally(()=>flights.delete(key));
  flights.set(key,result);
  return result;
}
export async function quotas(official=false,cli?:Cli):Promise<Quota[]> {
  if(official)await Promise.all((cli?[cli]:platforms).map(refresh));
  return currentQuotas();
}
export function startQuotaPolling(visible:()=>boolean) {
  let timer:ReturnType<typeof setTimeout>|undefined;
  const sync=()=>{
    clearTimeout(timer);
    const minutes=getConfig().quotaRefreshMinutes;
    if(!minutes||!visible())return;
    timer=setTimeout(()=>{
      if(getConfig().quotaRefreshMinutes===minutes&&visible()) {
        for(const cli of platforms)if(!accountBusy(cli))void refresh(cli);
      }
      sync();
    },minutes*60_000);
    timer.unref();
  };
  return {sync,stop:()=>clearTimeout(timer)};
}
