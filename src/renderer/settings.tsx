import { McpStatus } from './mcp-status';
import { Choice, Combo } from './combo';
import { ContextForm } from './context-form';
import { lazy,Suspense,useEffect,useRef,useState } from 'react';
import type { Skin, ThemeLibrary } from '../theme';
import { PasteMcp, UpdatesPanel } from './settings-v2';
import { CliModelControls } from './cli-model-controls';
import { Activity, Boxes, Cable, Cpu, Download, Globe2, KeyRound, Link2, ListTree, Plus, RefreshCw, Settings2, Terminal, Trash2, Upload, X } from 'lucide-react';
import { apiPresetById, apiPresets, engineFromPreset, protocolMetaById, type ProviderCategory } from '../api-presets';
import { mirrorSources, type AccountList, type Cli, type Component, type Config, type Engine, type InstallLog, type McpServer, type Route, type Scan } from '../shared';
import { invoke, message } from './client';
import { Field, Modal, routeLabels, routeOptions, type Notify } from './ui';
import { EngineForm, ServerForm } from './connection-forms';
import { AccountPanel } from './account-panel';

const ThemeCenter=lazy(()=>import('./theme-center').then(entry=>({default:entry.ThemeCenter})));

export type SettingTab = 'environment' | 'engines' | 'mcp' | 'routes' | 'appearance' | 'updates';
const tabs = [
  ['environment', '环境与网络', Cpu], ['engines', '引擎与连接', Cable],
  ['mcp', 'MCP 服务器', Boxes], ['routes', '默认任务分工', ListTree],
  ['appearance', '外观与主题', Settings2], ['updates', '软件更新', Download],
] as const;
const toolNames: Record<Component, string> = { node: 'Node.js + npm', chrome:'Google Chrome', antigravity: 'Antigravity CLI', codex: 'Codex CLI' };
const newEngine = (): Engine => engineFromPreset(apiPresetById['custom-relay']);
const newServer = (): McpServer => ({
  id: crypto.randomUUID(), name: '', enabled: true, transport: 'streamable', url: '', headers: {},
  command: '', args: [], env: {}, mappings: {}, pollInterval: 5, pollAttempts: 1,
});
type Props = {
  tab: SettingTab; onTab: (tab: SettingTab) => void; onClose: () => void;
  config: Config; save: (patch: Partial<Config>) => Promise<void>; scan: Scan; onScan: (scan: Scan) => void;
  logs: InstallLog[]; notify: Notify; onGuide(): void;
  library: ThemeLibrary; setLibrary(value: ThemeLibrary): void; previewSkin(value?: Skin): void; appearance(patch: Partial<Config['appearance']>): void;
};
const ACCOUNTS_CACHE_KEY = 'cliAccountsSnapshot:v1';
let cachedAccounts: AccountList | undefined = (() => {
  try {
    const raw = localStorage.getItem(ACCOUNTS_CACHE_KEY);
    return raw ? JSON.parse(raw) as AccountList : undefined;
  } catch { return undefined; }
})();
const verifiedCliCache: Partial<Record<Cli, { state: 'connected' | 'disconnected'; detail: string; checkedAt: number }>> = {};

function classifyCliStatusText(text: string): 'connected' | 'disconnected' | null {
  if (/^已登录|^已配置/.test(text)) return 'connected';
  if (/失效|未登录|未激活|断开/.test(text)) return 'disconnected';
  return null;
}

function resolveCliBadge(
  kind: Cli,
  scanReady: boolean,
  apiKey: string,
  accounts: AccountList | undefined,
  verified: { state: 'connected' | 'disconnected'; detail: string; checkedAt: number } | undefined,
): { state: 'connected' | 'disconnected' | 'waiting' | 'idle'; label: string; detail: string } {
  if (!scanReady) return { state: 'idle', label: '未就绪', detail: '请先在环境自查中安装或链接' };
  if (apiKey) return { state: 'connected', label: '已接入', detail: '已配置 API Key' };
  const cliAccounts = accounts?.accounts.filter(a => a.cli === kind) ?? [];
  const activeId = accounts?.active[kind];
  const activeAcc = activeId ? cliAccounts.find(a => a.id === activeId) : undefined;
  const everBound = cliAccounts.length > 0 || activeId !== undefined;

  if (verified) {
    return verified.state === 'connected'
      ? { state: 'connected', label: '已接入', detail: verified.detail }
      : { state: 'disconnected', label: '已断开', detail: verified.detail };
  }
  if (!everBound) {
    return { state: 'waiting', label: '等待账号检查', detail: '尚未绑定过账号，请登录或检测登录状态' };
  }
  if (activeAcc && activeAcc.ready && !activeAcc.needsLogin) {
    return { state: 'connected', label: '已接入', detail: '已绑定账号：' + activeAcc.name };
  }
  if (activeAcc?.needsLogin) {
    return { state: 'disconnected', label: '已断开', detail: '授权已失效，请重新登录或切换账号' };
  }
  return { state: 'disconnected', label: '已断开', detail: '当前未激活可用账号，请重新启用或登录' };
}

export function Settings({ tab, onTab, onClose, config, save, scan, onScan, logs, notify, onGuide, library, setLibrary, previewSkin, appearance }: Props) {
  const [paste, setPaste] = useState(false);
  const [working, setWorking] = useState('');
  const [logGroup, setLogGroup] = useState('');
  const [accounts, setAccounts] = useState<AccountList | undefined>(cachedAccounts);
  const [verified, setVerified] = useState<typeof verifiedCliCache>(() => ({ ...verifiedCliCache }));
  const follows=(kind:Cli)=>accounts?.accounts.some(a=>a.id===accounts.active[kind]&&a.kind==='shared');
  const [stabilizer,setStabilizer]=useState<{connected:boolean;label:string;port?:string}>();
  useEffect(()=>{
    if(tab!=='environment')return;
    let live=true;
    const probe=()=>{if(!document.hidden)void invoke<NonNullable<typeof stabilizer>>('network:stabilizer')
      .then(state=>{if(live)setStabilizer(state);}).catch(()=>{if(live)setStabilizer(undefined);});};
    probe();
    window.addEventListener('focus',probe);
    const timer=setInterval(probe,10000);
    return ()=>{live=false;clearInterval(timer);window.removeEventListener('focus',probe);};
  },[tab,config.proxy,config.cliPorts?.codex,config.cliPorts?.antigravity]);
  const syncAccounts = (snapshot: AccountList) => {
    cachedAccounts = snapshot;
    try { localStorage.setItem(ACCOUNTS_CACHE_KEY, JSON.stringify(snapshot)); } catch { /* ignore */ }
    setAccounts(snapshot);
  };
  useEffect(() => {
    let alive = true;
    void invoke<AccountList>('accounts:list').then(snapshot => {
      if (alive) syncAccounts(snapshot);
    }).catch(() => {});
    const off = window.workbench.on('accounts', snapshot => {
      syncAccounts(snapshot);
      for (const kind of ['codex', 'antigravity'] as const) {
        const activeAcc = snapshot.accounts.find(a => a.id === snapshot.active[kind]);
        if (activeAcc?.needsLogin) {
          verifiedCliCache[kind] = { state: 'disconnected', detail: '授权已失效，请重新登录或手动切换账号', checkedAt: Date.now() };
        } else if (snapshot.active[kind] === null) {
          verifiedCliCache[kind] = { state: 'disconnected', detail: '未激活账号，请手动选择或登录', checkedAt: Date.now() };
        } else if (activeAcc?.ready) {
          verifiedCliCache[kind] = { state: 'connected', detail: '已接入 · ' + activeAcc.name, checkedAt: Date.now() };
        }
      }
      setVerified({ ...verifiedCliCache });
    });
    return () => { alive = false; off(); };
  }, []);
  // Silent background status probe for already-bound CLIs (keeps UI instant without waiting for manual click)
  useEffect(() => {
    if (tab !== 'engines' || !accounts) return;
    let alive = true;
    for (const kind of ['antigravity', 'codex'] as const) {
      if (!scan[kind]?.ready || (!follows(kind)&&config.cliKeys[kind])) continue;
      const current = accounts.accounts.find(a=>a.id===accounts.active[kind]);
      if(!current||(current.kind==='file'&&current.needsLogin))continue;
      const last = verifiedCliCache[kind];
      if (last && Date.now() - last.checkedAt < 3 * 60_000) continue;
      void invoke<string>('cli:status', kind).then(text => {
        if (!alive) return;
        const nextState = classifyCliStatusText(text);
        if (!nextState) return;
        verifiedCliCache[kind] = { state: nextState, detail: text, checkedAt: Date.now() };
        setVerified({ ...verifiedCliCache });
      }).catch(() => {});
    }
    return () => { alive = false; };
  }, [tab, accounts, scan.antigravity?.ready, scan.codex?.ready, config.cliKeys.antigravity, config.cliKeys.codex]);
  const [api, setApi] = useState<Engine | null>(null);
  const [providerCat, setProviderCat] = useState<'all' | ProviderCategory>('all');
  const [testingEngineId, setTestingEngineId] = useState('');
  const [server, setServer] = useState<McpServer | null>(null);
  const [source, setSource] = useState(config.source);
  const [nodeUrl, setNodeUrl] = useState(config.nodeUrl);
  const [npmUrl, setNpmUrl] = useState(config.npmUrl);
  const [ports,setPorts]=useState(config.cliPorts??{});
  const [proxy, setProxy] = useState(config.proxy);
  const changed=useRef(new Set<'source'|'nodeUrl'|'npmUrl'|'proxy'|'cliPorts'>());
  const [network,setNetwork]=useState<{system:string;proxy:string;suggestion:string}>();
  const [codexPreview,setCodexPreview]=useState<{id:string;name:string;url:string;command:string}[]|null>(null);
  const [selectedCodex,setSelectedCodex]=useState<string[]>([]);
  useEffect(()=>{
    if(tab!=='environment')return;
    let current=true;
    changed.current.clear();
    void invoke<Config>('config:get').then(fresh=>{
      if(!current)return;
      if(!changed.current.has('source'))setSource(fresh.source);
      if(!changed.current.has('nodeUrl'))setNodeUrl(fresh.nodeUrl);
      if(!changed.current.has('npmUrl'))setNpmUrl(fresh.npmUrl);
      if(!changed.current.has('proxy'))setProxy(fresh.proxy);
      if(!changed.current.has('cliPorts'))setPorts(fresh.cliPorts??{});
    }).catch(error=>notify(message(error),true));
    void invoke<typeof network>('network:system').then(value=>{if(current)setNetwork(value);}).catch(()=>{});
    return()=>{current=false;};
  },[tab]);
  const [paths, setPaths] = useState<Partial<Record<Component, string>>>({});
  async function execute(name: string, operation: () => Promise<void>) {
    setWorking(name);
    try { await operation(); } catch (error) { notify(message(error), true); }
    finally { setWorking(''); }
  }
  const componentOp = (kind: Component, action: 'install' | 'check' | 'remove') => {
    setLogGroup(kind);
    void execute(kind, async () => {
      onScan(await invoke<Scan>('tools:maintain', kind, action));
      if(action==='install'&&(kind==='codex'||kind==='antigravity'))notify('已切换至工作台独立版，原有客户端未卸载');
      await save({});
      notify(kind==='chrome'?'已打开 Chrome 官方下载':action === 'check' ? '版本检查已完成' : action === 'remove' ? '内置版本已卸载' : '安装成功');
    });
  };
  const link = (kind: Component, file?: string) => void execute(kind, async () => {
    const result = await invoke<Scan | null>('tools:link', kind, file);
    if (result) { onScan(result); await save({}); notify('已关联 ' + toolNames[kind]); }
  });
  const auth = (kind: Cli) => void execute(kind, async () => {
    const next = await invoke<string>('cli:status', kind);
    const nextState = classifyCliStatusText(next);
    if (nextState) {
      verifiedCliCache[kind] = { state: nextState, detail: next, checkedAt: Date.now() };
      setVerified({ ...verifiedCliCache });
    }
    notify(next, nextState === 'disconnected');
  });
  const entries = logs.filter(log => log.group === logGroup).slice(-90);
  const progress = entries.findLast(entry => entry.percent !== undefined)?.percent;
  return <Modal title="设置中心" onClose={onClose} wide>
    <div className="settings">
      <nav className="settings-nav" aria-label="设置分类">{tabs.map(([id, label, Icon]) =>
        <button key={id} onClick={() => onTab(id)} className="nav-button" aria-current={tab === id ? 'page' : undefined}>
          <Icon size={16}/><span>{label}</span>
        </button>)}</nav>
      <div className="settings-body">
        {tab==='environment'&&<div className="settings-card form-grid">
          <Field label="有任务时关闭主窗口"><Combo value={config.closeBehavior}
            onValueChange={value=>void execute('close',()=>save({closeBehavior:value as Config['closeBehavior']}))}>
            <Choice value="ask">先询问</Choice><Choice value="tray">托盘继续</Choice><Choice value="exit">停止任务并退出</Choice>
          </Combo></Field>
          <Field label="额度自动刷新" hint="仅在主窗口可见时按选定间隔查询。">
            <Combo value={String(config.quotaRefreshMinutes)} onValueChange={value=>void execute('quota',()=>save({quotaRefreshMinutes:Number(value)}))}>
              <Choice value="0">关闭</Choice><Choice value="15">15 分钟</Choice><Choice value="30">30 分钟</Choice>
              {![0,15,30].includes(config.quotaRefreshMinutes)&&<Choice value={String(config.quotaRefreshMinutes)}>原设置 · {config.quotaRefreshMinutes} 分钟</Choice>}
            </Combo></Field>
        </div>}
        {tab === 'environment' && <>
          <div className="section-heading"><div><h2>环境自查与一键安装</h2><p>选择下载源，链接本机组件或按需安装便携版本。</p></div>
            <button disabled={!!working} onClick={() => void execute('scan', async () => onScan(await invoke<Scan>('tools:scan')))}><RefreshCw size={15}/>重新自查</button></div>
        </>}
        {tab === 'environment' && <div className="settings-card stack">
            <Field label="下载源"><div className="pill-group">
              {([['mirror', '国内镜像源'], ['official', '官方直连源'], ['custom', '自定义源']] as const).map(([id, label]) =>
                <button className={source === id ? 'chosen' : ''} key={id} onClick={() => {changed.current.add('source');setSource(id);}}>{label}</button>)}
            </div></Field>
            <div className="form-grid">
              <Field label="Node.js 下载地址"><input value={source === 'custom' ? nodeUrl : mirrorSources[source].nodeUrl} disabled={source !== 'custom'} onChange={e => {changed.current.add('nodeUrl');setNodeUrl(e.target.value);}}/></Field>
              <Field label="npm 仓库地址"><input value={source === 'custom' ? npmUrl : mirrorSources[source].npmUrl} disabled={source !== 'custom'} onChange={e => {changed.current.add('npmUrl');setNpmUrl(e.target.value);}}/></Field>
            </div>
            <Field label="HTTP / HTTPS 代理"><input placeholder="http://127.0.0.1:7890" value={proxy} onChange={e=>{changed.current.add('proxy');setProxy(e.target.value);}}/></Field>
            <div className="cli-ports">{(['codex','antigravity','update'] as const).map((kind,i)=>
              <Field key={kind} label={['Codex 端口','Antigravity 端口','CLI 更新端口'][i]}>
                <input inputMode="numeric" maxLength={5} placeholder="跟随工作台" value={ports[kind]??''}
                  onChange={e=>{changed.current.add('cliPorts');setPorts({...ports,[kind]:e.target.value});}}/>
              </Field>)}</div>
            <small>可选填本机 HTTP 代理端口。留空沿用工作台设置，保存后新进程生效。</small>
            <p>界面系统代理 · {network?.system??'检测中'}</p>
            <p>子进程、API、MCP 链路 · {network?.proxy||'直连'}</p>
            <div className="actions"><button onClick={()=>void execute('network',async()=>{
              const result=await invoke<NonNullable<typeof network>>('network:system');setNetwork(result);
              if(result.suggestion){changed.current.add('proxy');setProxy(result.suggestion);}
              else notify('系统未提供可填入的 HTTP 代理');
            })}>一键读取 Windows 系统代理</button>
            <button className="primary" onClick={() => void execute('source', async () => {
              const values={source,nodeUrl,npmUrl,proxy,cliPorts:ports};
              await save(Object.fromEntries([...changed.current].map(key=>[key,values[key]])));
              changed.current.clear();
              const latest=await invoke<Config>('config:get');setProxy(latest.proxy);
              setNetwork(await invoke('network:system'));notify('网络配置已保存');
            })}>保存网络配置</button></div>
          </div>}
        {tab === 'environment' && <>
          {(Object.keys(toolNames) as Component[]).map(kind => {
            const info = scan[kind]; const active = config.tools[kind] === info?.path;
            return <article className="settings-card stack" key={kind}>
              <div className="section-heading"><div><h3>{toolNames[kind]}</h3><p className="monospace break-all">{info?.path || '尚未检测到'}</p></div>
                <span className={info?.ready ? 'status ready' : 'status'}>{info?.ready ? (active ? '已关联' : '已检测') + ' · v' + info.version : info ? ('版本或 npm 不符合 · v' + info.version) : '未安装'}</span></div>
              <div className="actions wrap">
                {info?.ready && <button disabled={!!working} onClick={() => link(kind, info.path)}><Link2 size={14}/>{info.builtin ? '关联内置版本' : kind === 'node' ? '直接使用本机 Node' : kind==='chrome'?'链接本机浏览器':'链接本机 CLI'}</button>}
                <button disabled={!!working} onClick={() => componentOp(kind, 'install')}><Download size={14}/>{kind==='chrome'?'打开 Chrome 官方下载':info?.ready&&kind!=='node'?'更新并关联独立版':kind==='antigravity'?'通过官方脚本安装':kind === 'node' ? '下载便携 Node' : '按所选镜像安装'}</button>
                {kind!=='chrome'&&kind!=='antigravity'&&<button disabled={!!working} onClick={() => componentOp(kind, 'check')}><RefreshCw size={14}/>检查更新</button>}
                {kind!=='chrome'&&<button disabled={!!working} onClick={() => componentOp(kind, 'remove')}><Trash2 size={14}/>卸载内置版本</button>}
              </div>
              {kind==='chrome'&&<label className="check"><input type="checkbox" checked={config.chromeDefaultProfile} onChange={e=>void execute(kind,()=>save({chromeDefaultProfile:e.target.checked}))}/>复用浏览器默认用户配置{info?.fallback?' · 检测到 Edge 备用，推荐 Chrome':''}</label>}
              <div className="field-inline"><input value={paths[kind] ?? ''} placeholder="手动指定本机入口路径" onChange={e => setPaths({ ...paths, [kind]: e.target.value })}/>
                <button disabled={!!working} onClick={() => link(kind, paths[kind])}>{paths[kind]?.trim() ? '使用此路径' : '浏览'}</button></div>
            </article>;
          })}
          <article className="settings-card stack">
            <div className="section-heading"><h3>IP 出口稳定器</h3><span className={'status '+(stabilizer?.connected?'ready':'')} role="status">{stabilizer?.label??'检测中…'}</span></div>
            <p>按需为 Codex 和 Antigravity 分流。安装与启动由你决定，工作台不会修改系统代理。</p>
            <button disabled={!!working} onClick={()=>void execute('router',async()=>{
              const info=await invoke<NonNullable<typeof stabilizer>>('network:stabilizer');
              setStabilizer(info);
              const port=info.port;
              if(!port)throw Error('未发现可用的本机稳定器端口，请检查是否已启动');
              changed.current.add('cliPorts');setPorts({...ports,codex:port,antigravity:port});
              notify('已填入双 CLI 端口 '+port+'，核对后点击保存网络配置');
            })}>读取稳定器端口并填入双 CLI</button>
            <div className="actions wrap">
              <button onClick={()=>void execute('router',()=>invoke<void>('shell:openWeb','https://github.com/aluoaction-ai/app-exit-router/releases/latest'))}>下载稳定器</button>
              <button onClick={()=>void execute('router',()=>invoke<void>('shell:openWeb','https://github.com/aluoaction-ai/app-exit-router'))}>项目与安装说明</button>
            </div>
          </article>
        </>}
        {tab === 'engines' && <>
          <div className="section-heading"><div><h2>引擎与连接</h2><p>支持四大主流 API 协议与 14 家主流/开源厂商接入，同时保留本机 Antigravity 与 Codex CLI 双模式。</p></div>
            <button className="primary" onClick={() => setApi(newEngine())}><Plus size={15}/>自定义 API</button></div>

          <section className="settings-card stack api-center-card">
            <div className="section-heading">
              <div>
                <h3>主流大模型与协议快捷接入</h3>
                <p>点选厂商一键预填协议、地址、直连/代理线路与推荐模型；启用后自动出现在出词引擎下拉中。</p>
              </div>
              <div className="pill-group api-cat-tabs">
                {([
                  ['all', `全部 (${apiPresets.length})`],
                  ['intl', '国际主流'],
                  ['cn', '国内与开源'],
                  ['hub', '聚合与本地'],
                ] as const).map(([cat, label]) => (
                  <button key={cat} type="button" className={providerCat === cat ? 'chosen' : ''} onClick={() => setProviderCat(cat)}>{label}</button>
                ))}
              </div>
            </div>
            <div className="api-preset-grid">
              {apiPresets.filter(item => providerCat === 'all' || item.category === providerCat).map(preset => {
                const configuredCount = config.engines.filter(e => e.providerId === preset.id).length;
                const protoShort = protocolMetaById[preset.protocol]?.shortLabel ?? preset.protocol;
                return <button
                  key={preset.id}
                  type="button"
                  className={'api-preset-tile ' + (configuredCount > 0 ? 'configured' : '')}
                  title={preset.description}
                  onClick={() => setApi(engineFromPreset(preset))}
                >
                  <div className="api-preset-top">
                    <strong>{preset.name}</strong>
                    <span className="api-preset-badge">{configuredCount > 0 ? `已配 ${configuredCount}` : preset.badge}</span>
                  </div>
                  <div className="api-preset-meta">
                    <span>{protoShort}</span>
                    <span>·</span>
                    <span>{preset.network === 'direct' ? '推荐直连' : '跟随代理'}</span>
                    <span>·</span>
                    <span className="monospace">{preset.models[0]}</span>
                  </div>
                </button>;
              })}
            </div>
          </section>

          {config.engines.length > 0 && <div className="stack">
            <div className="api-list-heading">已配置的 API 引擎（{config.engines.length}）· 密钥均经 Windows DPAPI 本地加密</div>
            {config.engines.map(engine => {
              const protoShort = protocolMetaById[engine.protocol]?.shortLabel ?? engine.protocol;
              return <div className="settings-card section-heading api-engine-row" key={engine.id}>
                <div className="api-engine-info">
                  <h3><Globe2 size={15}/>{engine.name}</h3>
                  <div className="api-engine-tags">
                    <span className="api-mini-tag">{protoShort}</span>
                    <span className="api-mini-tag">{engine.network === 'direct' ? '直连' : '代理'}</span>
                    <span className="monospace">{engine.textModel || '未选模型'}</span>
                  </div>
                </div>
                <div className="actions wrap">
                  <label className="check"><input type="checkbox" checked={engine.enabled} onChange={e => {
                    const enabled = e.target.checked;
                    void execute(engine.id, () => save({ engines: config.engines.map(entry => entry.id === engine.id ? { ...entry, enabled } : entry) }));
                  }}/>启用</label>
                  <button disabled={testingEngineId === engine.id} onClick={() => {
                    setTestingEngineId(engine.id);
                    void invoke<string>('api:test', engine)
                      .then(res => notify(engine.name + '：' + res))
                      .catch(err => notify(engine.name + '：' + message(err), true))
                      .finally(() => setTestingEngineId(''));
                  }}><Activity size={13}/>{testingEngineId === engine.id ? '测试中' : '测试'}</button>
                  <button onClick={() => setApi(engine)}>编辑</button>
                  <button className="icon-button" title="删除 API" onClick={() => void execute(engine.id, () => save({ engines: config.engines.filter(entry => entry.id !== engine.id) }))}><Trash2 size={15}/></button>
                </div>
              </div>;
            })}
          </div>}

          {(['antigravity', 'codex'] as const).map(kind => {
            const badge = resolveCliBadge(kind, !!scan[kind]?.ready, follows(kind)?'':config.cliKeys[kind] || '', accounts, verified[kind]);
            const officialApiPreset = kind === 'codex' ? apiPresetById['openai-codex'] : apiPresetById['google-gemini'];
            return <article className="settings-card stack" key={kind}>
            <div className="section-heading"><div><h3><Terminal size={15}/>{toolNames[kind]}</h3><p className="break-all">{scan[kind]?.ready ? scan[kind]?.path : '请先在环境自查中安装或链接'}</p></div>
              <span title={badge.detail} className={'status ' + (badge.state === 'connected' ? 'ready' : badge.state === 'disconnected' ? 'disconnected' : '')}>{badge.label}</span></div>
            <div className="actions wrap">
              <button disabled={!scan[kind]?.ready || !!working} onClick={() => auth(kind)}>重新检测登录</button>
              <button type="button" onClick={() => setApi(engineFromPreset(officialApiPreset))}>
                <KeyRound size={14}/>{kind === 'codex' ? '改用 / 新增 OpenAI Codex API' : '改用 / 新增 Gemini / Antigravity API'}
              </button>
            </div>
              {follows(kind)?<small>跟随本机订阅登录。切号后，新任务使用客户端当前账号。若没有本机登录，请新增独立账号。</small>:<Field label="CLI 内置 API Key 覆盖" hint="填写后本机 CLI 将使用此 Key；如需切换协议、中转站或多模型，请点击上方「改用 / 新增官方 API」。"><input type="password" key={config.cliKeys[kind] ? 'saved' : 'blank'} defaultValue={config.cliKeys[kind]} placeholder="留空使用 CLI 账号" onBlur={e => {
                const value = e.currentTarget.value;
                if (value !== config.cliKeys[kind]) void execute(kind, () => save({ cliKeys: { ...config.cliKeys, [kind]: value } }));
              }}/></Field>}
            <CliModelControls kind={kind} config={config} busy={!!working} onSave={patch=>void execute(kind,async()=>{await save(patch);notify('已保存模型与思考强度');})}/>
            <AccountPanel cli={kind} ready={!!scan[kind]?.ready} notify={notify}/>

          </article>; })}
        </>}
        {tab === 'engines' && <ContextForm config={config} save={patch => void execute('context', () => save(patch))}/>}
        {tab === 'mcp' && <>
          <div className="section-heading"><div><h2>MCP 服务器管理</h2><p>连接本地或远程服务，查看工具，并配置画布动作。</p></div>
            <div className="actions"><button onClick={() => setServer(newServer())}><Plus size={15}/>手动添加</button><button className="primary" onClick={() => setPaste(true)}>粘贴官方提示词一键添加 MCP</button></div></div>
          <div className="actions wrap">
            <button onClick={()=>void execute('codex-import',async()=>{setSelectedCodex([]);setCodexPreview(await invoke('mcp:readCodex'));})}>从本机 Codex 配置只读导入 MCP</button>
            <button disabled={!!working} onClick={() => void execute('import', async () => {
              const result = await invoke<Config | null>('mcp:import');
              if (result) { await save({}); notify('已导入，启用前请核对配置'); }
            })}><Upload size={15}/>导入配置</button>
            <button disabled={!!working} onClick={() => void execute('export', async () => {
              const file = await invoke<string>('mcp:export');
              if (file) notify('已导出脱敏配置');
            })}><Download size={15}/>导出脱敏配置</button>
          </div>
          {!config.servers.length && <div className="settings-card muted">暂无 MCP 服务器</div>}
          {config.servers.map(entry => <div className="settings-card section-heading" key={entry.id}>
            <div><h3><Boxes size={15}/>{entry.name}</h3><p className="break-all">{entry.transport} · {entry.transport === 'stdio' ? entry.command : entry.url.split('?')[0]}</p>{entry.transport!=='stdio'&&<McpStatus entry={entry} reload={()=>save({})}/>}</div>
            <div className="actions wrap"><label className="check"><input type="checkbox" checked={entry.enabled} onChange={e => {
              const enabled = e.target.checked;
              void execute(entry.id, () => save({ servers: config.servers.map(server => server.id === entry.id ? { ...server, enabled } : server) }));
            }}/>启用</label><button onClick={() => setServer(entry)}>编辑 / 探测</button>
              <button className="icon-button" title="删除服务器" onClick={() => void execute(entry.id, () => save({ servers: config.servers.filter(server => server.id !== entry.id) }))}><Trash2 size={15}/></button></div>
          </div>)}
        </>}
        {tab === 'routes' && <>
          <div className="section-heading"><div><h2>默认任务分工</h2><p>工作台操作可临时切换引擎，默认配置保留在这里。</p></div><Settings2 size={20}/></div>
          <div className="settings-card stack">
            <label className="check"><input type="checkbox" checked={config.confirmVideo} disabled={!!working}
              onChange={e=>{const confirmVideo=e.currentTarget.checked;void execute('confirmVideo',()=>save({confirmVideo}));}}/>生成视频前二次确认</label>
            <small>适用于单段与批量生成。关闭后仍须亲自点击生成。只建框连线不会提交生成。</small>
          </div>
          <div className="settings-card stack">{(['split', 'prompt', 'canvas'] as Route[]).map(route =>
            <Field key={route} label={routeLabels[route]}><Combo value={config.routes[route]} onValueChange={value => {
              void execute(route, () => save({ routes: { ...config.routes, [route]: value } }));
            }}>
              <Choice value="">自动选择可用引擎</Choice>{routeOptions(config, scan, route).map(option => <Choice key={option.id} value={option.id}>{option.name}</Choice>)}
            </Combo></Field>)}</div>
        </>}
        {tab === 'updates' && <UpdatesPanel config={config} save={save} notify={notify}/>}
        {tab === 'appearance' && <Suspense fallback={null}><ThemeCenter config={config} scan={scan} library={library} setLibrary={setLibrary} preview={previewSkin} change={appearance} notify={notify} onGuide={onGuide}/></Suspense>}
        {tab === 'engines' && <div className="settings-card stack"><h3>本地额度估算上限</h3>{(['codex','antigravity'] as const).map(kind => <div className="form-grid" key={kind}>{(['day','week'] as const).map(key => <Field key={key} label={toolNames[kind] + (key === 'day' ? ' 每日' : ' 每周')}><input type="number" min={0} max={20000} defaultValue={config.usageLimits[kind][key]} onBlur={e => { const amount = Math.max(0, Math.min(20000, Number(e.target.value) || 0)); void execute(kind, () => save({ usageLimits: { ...config.usageLimits, [kind]: { ...config.usageLimits[kind], [key]: amount } } })); }}/></Field>)}</div>)}<small>填 0 时只显示本地调用次数。</small></div>}
        {logGroup && (tab === 'environment' || tab === 'engines') && <section className="settings-card stack" aria-live="polite">
          <div className="section-heading"><h3><Activity size={15}/>{logGroup in toolNames ? toolNames[logGroup as Component] : '环境自查'} · 日志</h3>
            <button className="icon-button" title="收起日志" onClick={() => setLogGroup('')}><X size={14}/></button></div>
          {progress !== undefined && <progress value={progress} max={100}/>}
          <div className="terminal-log">{entries.length ? entries.map((entry, index) => <div key={index}>{entry.text}
            {entry.link && <button onClick={() => void invoke('cli:open', entry.link).catch(error => notify(message(error), true))}>打开授权页</button>}</div>) : '等待进程输出…'}</div>
        </section>}
      </div>
    </div>
    {codexPreview&&<Modal title="只读导入 Codex MCP" onClose={()=>setCodexPreview(null)}><div className="dialog-body stack">
      <p>连接配置以停用状态导入，请在工作台核对命令和授权。</p>
      {!codexPreview.length&&<p>未找到 MCP 条目</p>}
      {codexPreview.map(item=><label className="check" key={item.id}><input type="checkbox" checked={selectedCodex.includes(item.id)} onChange={e=>setSelectedCodex(previous=>e.target.checked?[...previous,item.id]:previous.filter(id=>id!==item.id))}/>{item.name} · {item.url||item.command}</label>)}
      <button disabled={!selectedCodex.length||!!working} onClick={()=>void execute('codex-import',async()=>{await invoke('mcp:importCodex',selectedCodex);await save({});setCodexPreview(null);notify('已导入所选 MCP');})}>导入勾选项</button>
    </div></Modal>}
    {paste && <PasteMcp config={config} scan={scan} onClose={() => setPaste(false)} notify={notify} reload={() => save({})}/>}
    {api && <EngineForm key={api.id} value={api} onClose={() => setApi(null)} notify={notify}
      onSave={async value => {
        await save({ engines: [...config.engines.filter(entry => entry.id !== value.id), value] });
        setApi(null);
      }}/>}
    {server && <ServerForm key={server.id} value={server} onClose={() => setServer(null)} notify={notify}
      onSave={async value => {
        await save({ servers: [...config.servers.filter(entry => entry.id !== value.id), value] });
        setServer(null);
      }}/>}
  </Modal>;
}
