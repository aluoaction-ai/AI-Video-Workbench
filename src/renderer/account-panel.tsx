import { useEffect, useState } from 'react';
import { LogIn, Plus, Pencil, Trash2 } from 'lucide-react';
import type { AccountList, Cli, CliAccount, Quota } from '../shared';
import { invoke, message } from './client';
import { Field, Modal, type Notify } from './ui';
import { QuotaWindows } from './quota-deck';

export function AccountPanel({cli,ready,notify}:{cli:Cli;ready:boolean;notify:Notify}) {
  const [list,setList]=useState<AccountList>({accounts:[],active:{}});
  const [busy,setBusy]=useState('');
  const [form,setForm]=useState<{id?:string;name:string;label:string;key:string}>();
  const [confirm,setConfirm]=useState<{token:string;account:CliAccount}>();
  const [quota,setQuota]=useState<Quota>();
  const [codexAuth,setCodexAuth]=useState<{id:string;link?:string;code?:string;cancelling?:boolean}>();
  useEffect(()=>{
    const off=window.workbench.on('accounts',setList);
    void invoke<AccountList>('accounts:list').then(setList).catch(cause=>notify(message(cause),true));
    const logs=window.workbench.on('log',entry=>{
      if(entry.group!=='codex'||(!entry.link&&!entry.text.startsWith('设备授权码 ')))return;
      setCodexAuth(value=>value?{...value,link:entry.link??value.link,
        code:entry.text.startsWith('设备授权码 ')?entry.text.slice('设备授权码 '.length):value.code}:value);
    });
    return ()=>{off();logs();};
  },[]);
  async function run(name:string,operation:()=>Promise<void>) {
    setBusy(name);
    try{await operation();}
    catch(cause){notify(message(cause),true);}
    finally{setBusy('');}
  }
  async function login(id:string) {
    if(cli==='codex')setCodexAuth({id});
    try {notify(await invoke<string>('accounts:login',cli,id));}
    finally {setCodexAuth(undefined);}
  }
  async function cancelCodex() {
    if(!codexAuth||codexAuth.cancelling)return;
    setCodexAuth({...codexAuth,cancelling:true});
    try {await invoke('accounts:cancelLogin','codex',codexAuth.id);}
    catch(error){notify(message(error),true);}
  }
  async function save() {
    if(!form)return;
    if(form.id) {await invoke('accounts:rename',form.id,form.name,form.label);setForm(undefined);return;}
    const entry=await invoke<CliAccount>('accounts:create',cli,form.name,form.label,form.key);
    setForm(undefined);
    if(!entry.ready)await login(entry.id);
    else notify('账号与 API Key 已加密保存');
  }
  const active=list.active[cli];
  const items=list.accounts.filter(account=>account.cli===cli);
  const activeAccount=items.find(account=>account.id===active);
  return <section className="stack" aria-label={cli==='codex'?'Codex 账号列表':'Antigravity 账号列表'}>
    <div className="section-heading"><h4>账号列表</h4><div className="actions wrap">
      <button type="button" disabled={!!busy} onClick={()=>void run('import',async()=>{
        const account=await invoke<CliAccount>('accounts:importCurrent',cli);notify('已载入 '+account.name);
      })}>跟随本机登录</button>
      <button type="button" disabled={!ready||!!busy} onClick={()=>setForm({name:'',label:'',key:''})}><Plus size={14}/>新增账号</button>
    </div></div>
    {(active===null||activeAccount?.needsLogin)&&<p className="feedback" role="status">{activeAccount?.needsLogin?'当前账号授权已失效，请重新登录或手动切换账号。':'当前未激活账号，请手动切换或登录。'}</p>}
    {items.map(account=><div className="account-row section-heading" data-account-id={account.id} key={account.id}>
      <div className="break-all"><strong>{account.name}</strong>
        <p>{account.label?account.label+' · ':''}{account.kind==='shared'?'本机订阅 · 随客户端切换':account.hasKey?'保险库 API Key':'隔离 OAuth'}
          {' · '}{active===account.id?'当前账号':account.ready&&!account.needsLogin?'可切换':'待授权'}{account.needsLogin&&' · 授权失效'}</p></div>
      <div className="actions wrap">
        {account.kind==='file'&&(!account.ready||account.needsLogin)&&<button type="button" disabled={!!busy||!ready} onClick={()=>void run(account.id,()=>login(account.id))}><LogIn size={14}/>{account.needsLogin?'重新登录':'登录新账号'}</button>}
        {account.ready&&active!==account.id&&<button type="button" disabled={!!busy||!ready} onClick={()=>void run(account.id,async()=>{
          setQuota(await invoke<Quota>('accounts:quota',cli,account.id));
        })}>查额度</button>}
        {account.ready&&(!account.needsLogin||account.kind==='shared')&&active!==account.id&&<button type="button" disabled={!!busy} onClick={()=>void run(account.id,async()=>{
          await invoke('accounts:activate',cli,account.id);notify('已切换到 '+account.name);
        })}>切换</button>}
        {active===account.id&&<button type="button" disabled={!!busy} onClick={()=>void run(account.id,async()=>{await invoke('accounts:deactivate',cli);notify('已停用账号，凭据已保留');})}>停用</button>}
        <button type="button" className="icon-button" title={'编辑 '+account.name} disabled={!!busy}
          onClick={()=>setForm({id:account.id,name:account.name,label:account.label,key:''})}><Pencil size={14}/></button>
        <button type="button" className="icon-button" aria-label={'删除账号 '+account.name} disabled={!!busy} onClick={()=>void run(account.id,async()=>{
          setConfirm(await invoke('accounts:prepareDelete',account.id));
        })}><Trash2 size={14}/></button>
      </div>
    </div>)}
    {!items.length&&<small>可跟随本机登录。没有本机客户端时，请安装内置 CLI 并新增独立账号。</small>}
    {form&&<Modal title={form.id?'编辑账号备注':'新增隔离账号'} onClose={()=>{if(!busy)setForm(undefined);}}><form className="dialog-body stack"
      onSubmit={event=>{event.preventDefault();void run('save',save);}}>
      <Field label="账号备注名"><input autoFocus value={form.name} maxLength={80} onChange={event=>setForm({...form,name:event.target.value})}/></Field>
      <Field label="标签"><input placeholder="例如主力号、备用号" value={form.label} maxLength={40} onChange={event=>setForm({...form,label:event.target.value})}/></Field>
      {!form.id&&<Field label="API Key（选填）" hint="留空时使用 OAuth 浏览器登录。"><input type="password" autoComplete="off" maxLength={4000}
        value={form.key} onChange={event=>setForm({...form,key:event.target.value})}/></Field>}
      <div className="actions end"><button type="button" disabled={!!busy} onClick={()=>setForm(undefined)}>取消</button>
        <button className="primary" disabled={!!busy} type="submit">{form.id||form.key?'保存':'创建并登录'}</button></div>
    </form></Modal>}
    {quota&&<Modal title="备用账号额度" onClose={()=>setQuota(undefined)}><div className="dialog-body stack">
      <h3>{quota.account?.name||'备用账号'}</h3>
      <small>官方额度 · 当前激活账号保持原样</small>
      <QuotaWindows quota={quota}/>
      <div className="actions end"><button autoFocus onClick={()=>setQuota(undefined)}>关闭</button></div>
    </div></Modal>}
    {codexAuth&&<Modal title="Codex 账号授权" dismissOnBackdrop={false} onClose={()=>void cancelCodex()}><div className="dialog-body stack">
      <p>请在浏览器完成设备授权。登录完成后可从账号列表手动切换。</p>
      {codexAuth.code&&<output aria-label="设备授权码">{codexAuth.code}</output>}
      <div className="actions end">
        <button autoFocus onClick={()=>void cancelCodex()} disabled={codexAuth.cancelling}>{codexAuth.cancelling?'正在取消…':'取消授权'}</button>
        {codexAuth.link&&<button onClick={()=>void invoke('cli:open',codexAuth.link).catch(error=>notify(message(error),true))}>打开授权页</button>}
      </div>
    </div></Modal>}
    {confirm&&<Modal title={confirm.account.kind==='shared'?'移除本机共享账号引用？':'彻底删除独立账号？'} onClose={()=>{if(!busy)setConfirm(undefined);}} dismissOnBackdrop={false}><div className="dialog-body stack">
      <strong>{confirm.account.name}{confirm.account.label?' · '+confirm.account.label:''}</strong>
      <small className="break-all">账号标识 {confirm.account.id}</small>
      {confirm.account.kind==='shared'
        ? <p>仅移出工作台内的账号引用与缓存。外部 Antigravity 和 Codex 客户端保持现有登录状态。</p>
        : <p>将彻底删除此独立账号的加密保险库记录、专属目录、会话缓存和关联密钥。若该账号当前处于激活状态，工作台将解除激活。</p>}
      <div className="actions end"><button autoFocus disabled={!!busy} onClick={()=>setConfirm(undefined)}>取消</button>
        <button className="danger" disabled={!!busy} onClick={()=>void run(confirm.account.id,async()=>{
          await invoke('accounts:delete',confirm.account.id,confirm.token);setConfirm(undefined);notify('已清除工作台内的账号数据');
        })}>{confirm.account.kind==='shared'?'移除引用':'彻底删除'}</button></div>
    </div></Modal>}
  </section>;
}
