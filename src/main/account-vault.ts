import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { safeStorage } from 'electron';
import type { AccountList, Cli, CliAccount } from '../shared';
import { emit } from './bridge';
import { getConfig, updateConfig } from './config';
import { appDataPath, managed, profiles, readJson, within, writeJson, writeText } from './portable';

type Entry = CliAccount & { legacy?:boolean; legacyHash?:string; deleting?:boolean };
type Index = { records:Entry[]; active:Partial<Record<Cli,string|null>> };
type Secret = { files:Record<string,string>; key?:string };
type Lease = { cli:Cli; entry?:Entry; profile?:string; key?:string; count:number; login:boolean; committed?:boolean };
type Access = {id?:string;mode?:'probe'|'login'};
const local=new AsyncLocalStorage<Lease>();
const leases=new Map<Cli,Lease>();
const vault=()=>appDataPath('vault');
const indexFile=()=>managed(vault(),'index.json');
const accountRoot=()=>managed(profiles,'accounts');
const secretFile=(entry:Entry)=>managed(vault(),entry.id+'.dpapi');
const profile=(entry:Entry)=>entry.kind==='shared' ? managed(profiles,entry.cli) : managed(accountRoot(),entry.cli,entry.id);
const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const cap=256*1024;
let initialized=false;
let jobsBusy:(cli:Cli)=>boolean=()=>false;

const publicAccount = ({legacy:_legacy,legacyHash:_legacyHash,deleting:_deleting,...entry}:Entry):CliAccount=>entry;
function index():Index {
  return readJson<Index>(indexFile(),{records:[],active:{}});
}
function save(value:Index) {
  fs.mkdirSync(vault(),{recursive:true});
  writeJson(indexFile(),value);
}
export function listAccounts():AccountList {
  const current=index();
  return {accounts:current.records.filter(entry=>!entry.deleting).map(publicAccount),active:current.active};
}
const publish=()=>{const value=listAccounts();emit('accounts',value);return value;};
function find(id:string, source=index()) {
  if(!idPattern.test(id))throw new Error('账号标识无效');
  const row=source.records.find(entry=>entry.id===id);
  if(!row)throw new Error('账号不存在');
  return row;
}
export function activeAccount(cli:Cli) {
  const context=local.getStore();
  if(context?.cli===cli)return context.entry?publicAccount(context.entry):undefined;
  const current=index();
  const entry=current.records.find(item=>item.cli===cli&&item.id===current.active[cli]&&!item.deleting);
  return entry?publicAccount(entry):undefined;
}
export function accountScope(cli:Cli) {
  const active=activeAccount(cli);
  if(active)return active.id;
  const current=index();
  return current.active[cli]!==undefined||current.records.some(item=>item.cli===cli)?'inactive':'legacy';
}
export function quotaAccount(cli:Cli,id:string) {
  const entry=find(id);
  if(entry.cli!==cli||entry.deleting||!entry.ready)throw new Error('请先完成该账号授权');
  idle(cli);
  if(listAccounts().active[cli]===id)throw new Error('当前账号请使用额度面板刷新');
  return publicAccount(entry);
}
export function accountRuntime(cli:Cli) {
  const value=local.getStore();
  if(value?.cli===cli)return value;
}
export function activeDiagnosticKey(cli:Cli) {
  try {
    const current=index();
    const entry=current.records.find(item=>item.id===current.active[cli]&&item.kind==='file'&&!item.deleting);
    return entry?readSecret(entry).key:undefined;
  } catch {return undefined;}
}
export const accountBusy=(cli:Cli)=>leases.has(cli)||jobsBusy(cli);
function idle(cli:Cli) {
  if(accountBusy(cli))throw new Error('该 CLI 正在执行任务或登录，请等待完成或停止任务后重试');
}
function readSecret(entry:Entry):Secret {
  const file=secretFile(entry);
  const info=fs.statSync(file,{throwIfNoEntry:false});
  if(!info)return {files:{}};
  if(!safeStorage.isEncryptionAvailable()||!info.isFile()||info.size>cap*16)throw new Error('账号保险库暂不可读');
  try {return JSON.parse(safeStorage.decryptString(Buffer.from(fs.readFileSync(file,'utf8'),'base64'))) as Secret;}
  catch {throw new Error('当前 Windows 用户无法解锁此账号保险库');}
}
function seal(entry:Entry,secret:Secret) {
  if(!safeStorage.isEncryptionAvailable())throw new Error('Windows 数据保护暂不可用，无法保存账号凭据');
  fs.mkdirSync(vault(),{recursive:true});
  writeText(secretFile(entry),safeStorage.encryptString(JSON.stringify(secret)).toString('base64'));
}
function credentialPath(cli:Cli,relative:string) {
  if (cli==='codex')return relative==='auth.json';
  return relative.startsWith('.gemini/') && /(?:^|[\/_.-])(?:[a-z0-9._-]*oauth[-_.]?token(?:[-_.][a-z0-9_-]+)?|oauth[-_.]?creds|google_accounts|auth[-_.]?token|credential[-_.]?store|unified[-_.]?credentials)(?:\.json)?$/i.test(relative);
}
const loginMarker=(entry:Entry)=>managed(profile(entry),'.oauth-in-progress');
function credentialFiles(entry:Entry, temporary=false) {
  const root=profile(entry);
  if(entry.cli==='codex') {
    return fs.existsSync(root)?fs.readdirSync(root,{withFileTypes:true}).filter(item=>item.isFile()&&
      (item.name==='auth.json'||(temporary&&/^(?:\.tmp[a-z0-9_-]+|\.?auth\.json[._-].*|\.?[0-9a-f-]{36}\.tmp)$/i.test(item.name)))).map(item=>item.name):[];
  }
  const base=managed(root,'.gemini');
  const hits:string[]=[];
  function scan(dir:string,depth:number) {
    if(depth>5||hits.length>=32)return;
    for(const item of fs.readdirSync(dir,{withFileTypes:true})) {
      if(item.isSymbolicLink())continue;
      const target=managed(root,dir,item.name);
      const relative=path.relative(root,target).replaceAll('\\','/');
      if(item.isDirectory()&&!/^(?:conversations|logs?|cache|skills|extensions|temp|tmp|node_modules|sandbox)$/i.test(item.name))scan(target,depth+1);
      if(item.isFile()&&(credentialPath(entry.cli,relative)||(temporary&&/(?:oauth|auth|credential).*\.tmp$|^\.[0-9a-f-]{36}\.tmp$/i.test(item.name))))hits.push(relative);
    }
  }
  if(fs.existsSync(base))scan(base,0);
  return hits.slice(0,32);
}
function fileData(file:string) {
  const stat=fs.statSync(file);
  if(!stat.isFile()||stat.size>cap)throw new Error('认证文件格式不受支持');
  const raw=fs.readFileSync(file);
  if(!raw.length)throw new Error('认证文件为空');
  return raw.toString('base64');
}
const digest = (blob:string) => createHash('sha256').update(blob).digest('hex');
const loginAdvice='当前账号授权已失效，请重新登录或手动切换账号';
export const isCliAuthFailure = (value:string) => /(?:\b(?:401|unauthenticated|invalid_grant|invalid_token|not_logged_in|authentication_required)\b|not (?:logged|signed) in|must be (?:logged|signed) in|please (?:log|sign) in|(?:sign|log) in (?:first|required)|(?:authentication|authorization|oauth) (?:required|failed|expired)|token (?:has |is )?(?:expired|revoked|invalid)|登录已失效)/i.test(value);
function changed(entry:Entry, fields:Partial<Pick<Entry,'ready'|'hasKey'|'needsLogin'>>) {
  const current=index(), latest=current.records.find(item=>item.id===entry.id);
  if(!latest||latest.deleting||Object.entries(fields).every(([key,value])=>latest[key as keyof Entry]===value))return;
  Object.assign(latest,fields);
  save(current);
  publish();
}
export function noteAccountAuthorization(cli:Cli,valid:boolean) {
  const entry=accountRuntime(cli)?.entry;
  if(entry&&(entry.needsLogin||!valid))changed(entry,{needsLogin:!valid});
}
export function completeAccountLogin(cli:Cli) {
  const lease=accountRuntime(cli);
  if(!lease?.login)throw new Error('授权缺少独立账号档案');
  lease.committed=true;
}
function purge(entry:Entry) {
  const home=profile(entry);
  const files=credentialFiles(entry,true);
  for(const relative of files)fs.rmSync(managed(home,relative),{force:true});
  const temp=managed(home,'tmp');
  const hadTemp=fs.existsSync(temp)&&fs.readdirSync(temp).length>0;
  removeTree(profiles,temp);
  fs.rmSync(loginMarker(entry),{force:true});
  return files.length+Number(hadTemp);
}
function stash(entry:Entry,previous:Secret,replaceFiles=false) {
  const home=profile(entry);
  const files:Record<string,string>=replaceFiles?{}:{...previous.files};
  const observed=credentialFiles(entry);
  try {
    if(replaceFiles&&!observed.length)throw new Error('CLI 未在独立档案写入凭据，请检查 CLI 版本后重试');
    let dirty=replaceFiles;
    for(const relative of observed) {
      const blob=fileData(managed(home,relative));
      if(entry.cli==='codex') {
        const auth=JSON.parse(Buffer.from(blob,'base64').toString('utf8'));
        if(!auth?.tokens&&!auth?.OPENAI_API_KEY&&auth?.auth_mode!=='apikey')throw new Error('Codex 认证文件没有有效的凭据结构');
      }
      if(blob!==files[relative])dirty=true;
      files[relative]=blob;
    }
    if(dirty)seal(entry,{...previous,files});
    changed(entry,{ready:!!previous.key||Object.keys(files).length>0,hasKey:!!previous.key,
      ...(replaceFiles?{needsLogin:false}:{})});
  } finally {purge(entry);}
}
function recover(entry:Entry,recoverEstablished=true) {
  const interrupted=fs.existsSync(loginMarker(entry));
  const count=credentialFiles(entry,true).length+Number(interrupted);
  if(interrupted||!recoverEstablished||!entry.ready)purge(entry);
  else if(credentialFiles(entry).length) {
    try {stash(entry,readSecret(entry));}
    catch(error) {purge(entry);throw error;}
  } else purge(entry);
  return count;
}
function materialize(entry:Entry,secret:Secret) {
  const home=profile(entry);
  fs.mkdirSync(home,{recursive:true});
  for(const [relative,blob] of Object.entries(secret.files)) {
    if(!credentialPath(entry.cli,relative))throw new Error('账号保险库含有无效凭据路径');
    const file=managed(home,relative);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,Buffer.from(blob,'base64'),{flag:'wx',mode:0o600});
  }
}
export async function withAccount<T>(cli:Cli,fn:()=>Promise<T>,access:Access={}):Promise<T> {
  const context=accountRuntime(cli);
  if(context&&(!access.id||context.entry?.id===access.id))return fn();
  const current=index();
  const id=access.id??current.active[cli];
  if(id===null||(!id&&current.records.some(item=>item.cli===cli)))throw new Error('当前没有激活账号，请手动选择账号或登录');
  const entry=id?find(id,current):undefined;
  if(entry&&(entry.cli!==cli||entry.deleting))throw new Error('当前账号不可用，请手动选择账号或重新登录');
  const login=access.mode==='login';
  if(login&&entry?.kind!=='file')throw new Error('请从账号列表新增独立账号并登录');
  if(entry&&access.mode===undefined&&(!entry.ready||entry.needsLogin))throw new Error(loginAdvice);
  let lease=leases.get(cli);
  if(lease&&(lease.entry?.id!==entry?.id||lease.login||login))throw new Error('该 CLI 正在执行任务或登录，请等待或停止任务后重试');
  if(!lease) {
    const managedEntry=entry?.kind==='file'?entry:undefined;
    let secret:Secret|undefined;
    if(managedEntry) {
      try {
        recover(managedEntry);
        secret=readSecret(managedEntry);
        if(login) {
          fs.mkdirSync(profile(managedEntry),{recursive:true});
          writeText(loginMarker(managedEntry),'pending\n');
        } else {
          if(!secret.key&&!Object.keys(secret.files).length&&managedEntry.ready) {
            changed(managedEntry,{needsLogin:true});
            throw new Error(loginAdvice);
          }
          materialize(managedEntry,secret);
        }
      } catch(error) {
        purge(managedEntry);
        if(!login&&managedEntry.ready) {
          changed(managedEntry,{needsLogin:true});
          throw new Error('此账号的隔离凭据不可用，请重新登录或手动切换账号');
        }
        throw error;
      }
    }
    lease={cli,entry,count:0,profile:entry?profile(entry):undefined,key:login?undefined:secret?.key,login};
    leases.set(cli,lease);
  }
  const currentLease=lease;
  currentLease.count++;
  return local.run(currentLease,async()=>{
    try {return await fn();}
    catch(error) {
      if(!login&&entry&&(access.mode!=='probe'||!entry.hasKey)&&isCliAuthFailure(error instanceof Error?error.message:'')) {
        changed(entry,{needsLogin:true});
        throw new Error(loginAdvice);
      }
      throw error;
    } finally {
      if(--currentLease.count===0) {
        try {
          if(entry?.kind==='file') {
            if(login&&!currentLease.committed)purge(entry);
            else {
              try {stash(entry,readSecret(entry),login);}
              catch(error) {purge(entry);throw error;}
            }
          }
        } finally {leases.delete(cli);}
      }
    }
  });
}

function text(value:unknown,max:number) {
  return typeof value==='string'?value.trim().replace(/[\u0000-\u001f]/g,' ').slice(0,max):'';
}
function make(cli:Cli,kind:Entry['kind'],name:string,label=''):Entry {
  return {id:randomUUID(),cli,kind,name,label,ready:kind==='shared'};
}
function insert(entry:Entry,secret?:Secret,activate=false) {
  const current=index();
  if(current.records.filter(item=>item.cli===entry.cli).length>=40)throw new Error('此 CLI 的账号列表已满');
  if(secret) {
    seal(entry,secret);
    entry.ready=!!secret.key||Object.keys(secret.files).length>0;
    entry.hasKey=!!secret.key;
  }
  current.records.push(entry);
  if(activate)current.active[entry.cli]=entry.id;
  try {save(current);}
  catch(error) {if(secret)fs.rmSync(secretFile(entry),{force:true});throw error;}
  publish();
  return publicAccount(entry);
}
export function initializeAccounts(beingUsed:(cli:Cli)=>boolean) {
  jobsBusy=beingUsed;
  if(initialized)return;
  initialized=true;
  const current=index();
  if(current.active.antigravity===undefined&&!current.records.some(entry=>entry.cli==='antigravity')) {
    const entry=make('antigravity','shared','本机共享 Antigravity');
    current.records.push(entry);
    current.active.antigravity=entry.id;
    save(current);
  }
  const live=index();
  if(live.active.codex===undefined&&!live.records.some(entry=>entry.cli==='codex')) {
    const file=managed(profiles,'codex','auth.json');
    const key=getConfig().cliKeys.codex;
    if(fs.existsSync(file)||key) {
      const entry=make('codex','file','原工作台 Codex');
      entry.legacy=true;
      const original=fs.existsSync(file)?fileData(file):undefined;
      entry.legacyHash=original?digest(original):undefined;
      insert(entry,{files:original?{'auth.json':original}:{},key:key||undefined},true);
    }
  }
  const known=new Map(index().records.map(entry=>[entry.id,entry]));
  let cleaned=0,problems=0;
  for(const entry of known.values()) {
    if(entry.deleting) {try {removeFiles(entry);}catch{problems++;}}
    else if(entry.kind==='file') {try {cleaned+=recover(entry);}catch{problems++;}}
  }
  for(const cli of ['codex','antigravity'] as const) {
    const parent=managed(accountRoot(),cli);
    if(!fs.existsSync(parent))continue;
    for(const dir of fs.readdirSync(parent,{withFileTypes:true})) {
      if(!dir.isDirectory()||!idPattern.test(dir.name)||known.has(dir.name))continue;
      try {cleaned+=recover({id:dir.name,cli,kind:'file',name:'',label:'',ready:false},false);}
      catch {problems++;}
    }
  }
  if(cleaned||problems)writeText(managed(vault(),'recovery.log'),
    new Date().toISOString()+' 启动凭据清理：残留条目 '+cleaned+'，需重试 '+problems+'\n');
}
export function createAccount(cli:Cli,name:unknown,label:unknown,key:unknown) {
  const secretKey=typeof key==='string'?key.trim():'';
  if(secretKey.length>4000||/[\r\n\0]/.test(secretKey))throw new Error('API Key 格式无效');
  return insert(make(cli,'file',text(name,80)||(cli==='codex'?'Codex 新账号':'Antigravity 新账号'),text(label,40)),{files:{},key:secretKey||undefined});
}
export function importCurrentAccount(cli:Cli) {
  idle(cli);
  const current=index();
  if(cli==='antigravity') {
    const covered=current.records.find(entry=>entry.cli===cli&&entry.kind==='shared'&&!entry.deleting);
    if(covered)return publicAccount(covered);
    return insert(make(cli,'shared','本机共享 Antigravity','Windows 共享授权'),undefined,current.active[cli]===undefined);
  }
  const legacy=managed(profiles,'codex','auth.json');
  const native=process.env.USERPROFILE&&path.isAbsolute(process.env.USERPROFILE)?managed(process.env.USERPROFILE,'.codex','auth.json'):'';
  const file=[legacy,native].find(candidate=>candidate&&fs.statSync(candidate,{throwIfNoEntry:false})?.isFile());
  if(!file)throw new Error('未检测到可导入的 Codex auth.json，请新增并登录账号');
  const blob=fileData(file);
  const parsed=JSON.parse(Buffer.from(blob,'base64').toString('utf8'));
  if(!parsed?.tokens&&!parsed?.OPENAI_API_KEY)throw new Error('本机 Codex 文件没有可导入的账号凭据');
  const existing=current.records.find(entry=>entry.cli===cli&&entry.kind==='file'&&!entry.deleting&&readSecret(entry).files['auth.json']===blob);
  if(existing)return publicAccount(existing);
  const entry=make(cli,'file','本机 Codex','从本机导入');
  entry.legacy=file===legacy;
  if(entry.legacy)entry.legacyHash=digest(blob);
  return insert(entry,{files:{'auth.json':blob},key:typeof parsed.OPENAI_API_KEY==='string'?parsed.OPENAI_API_KEY:undefined},current.active[cli]===undefined);
}
export function renameAccount(id:string,name:unknown,label:unknown) {
  const current=index(),entry=find(id,current);
  const next=text(name,80);
  if(!next||entry.deleting)throw new Error('请填写有效账号名称');
  entry.name=next;entry.label=text(label,40);
  save(current);
  return publish();
}
export function setActiveAccount(cli:Cli,id:string|null) {
  idle(cli);
  const current=index();
  const prior=current.records.find(entry=>entry.id===current.active[cli]&&entry.kind==='file'&&!entry.deleting);
  if(prior)recover(prior);
  if(id!==null) {
    const entry=find(id);
    if(entry.cli!==cli||entry.deleting||!entry.ready||entry.needsLogin)throw new Error('请先完成该账号的授权');
    if(entry.kind==='file') {
      const secret=readSecret(entry);
      if(!secret.key&&!Object.keys(secret.files).length)throw new Error('该账号缺少有效凭据，请重新登录');
    }
  }
  const next=index();
  next.active[cli]=id;
  save(next);
  return publish();
}
function removeTree(root:string,target:string) {
  if(!fs.existsSync(target))return;
  const resolved=fs.realpathSync.native(target);
  if(target===root||!within(root,resolved)||resolved.toLowerCase()!==target.toLowerCase())throw new Error('账号目录超出清理范围');
  fs.rmSync(target,{recursive:true,force:true});
}
function removeFiles(entry:Entry) {
  removeTree(profiles,profile(entry));
  if(entry.legacy&&entry.cli==='codex') {
    const key=readSecret(entry).key;
    const config=getConfig();
    const original=managed(profiles,'codex','auth.json');
    if(fs.existsSync(original)&&(digest(fileData(original))===entry.legacyHash||fileData(original)===readSecret(entry).files['auth.json']))removeTree(profiles,managed(profiles,'codex'));
    if(key&&config.cliKeys.codex===key) {
      removeTree(profiles,managed(profiles,'codex-api'));
      updateConfig({cliKeys:{...config.cliKeys,codex:''}});
    }
  }
  fs.rmSync(secretFile(entry),{force:true});
  const current=index();
  current.records=current.records.filter(row=>row.id!==entry.id);
  save(current);
}
export function deleteAccount(id:string) {
  const current=index(),entry=find(id,current);
  idle(entry.cli);
  entry.deleting=true;
  if(current.active[entry.cli]===id)current.active[entry.cli]=null;
  save(current);
  try {removeFiles(entry);}
  catch {throw new Error('账号已停用，部分工作台文件仍被占用，请关闭占用进程后重新清理');}
  return publish();
}
