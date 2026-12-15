import { Choice, Combo } from './combo';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Copy, Download, ExternalLink, Mail, RefreshCw, Rocket, Sparkles } from 'lucide-react';
import type { Config, McpServer, McpTool, Scan, UpdateStatus } from '../shared';
import { invoke, message, objectValue } from './client';
import { Field, Modal, routeOptions, type Notify } from './ui';

export function UpdatesPanel({ config, save, notify }: { config: Config; save(patch: Partial<Config>): Promise<void>; notify: Notify }) {
  const [repo, setRepo] = useState(config.updateRepo);
  const [status, setStatus] = useState<UpdateStatus>();
  const [busy, setBusy] = useState(false);
  const checking=busy && status?.phase!=='downloading' && status?.phase!=='ready' || status?.phase==='checking';
  const newer=!!status?.target && ['available','downloading','ready'].includes(status.phase);
  const badge=checking?'检查中':newer?'有新版本':status?.phase==='current'?'已是最新':status?.phase==='error'?'未核验':'待检查';
  const locked=busy || status?.phase==='checking' || status?.phase==='downloading';
  useEffect(() => {
    const off = window.workbench.on('update', setStatus);
    void invoke<UpdateStatus>('updates:status').then(setStatus).catch(error => notify(message(error), true));
    return off;
  }, [config.updateRepo]);
  async function run(action: 'check' | 'download' | 'install') {
    setBusy(true);
    try {
      if (action === 'check' && config.updateRepo !== repo.trim()) await save({ updateRepo: repo.trim() });
      const result = await invoke<UpdateStatus | undefined>('updates:' + action);
      if (result && action!=='check') setStatus(result);
      if (action==='check' && result) {
        notify(result.message, result.phase==='error');
        setStatus(await invoke<UpdateStatus>('updates:status'));
      }
    } catch (error) { notify(message(error), true); } finally { setBusy(false); }
  }
  return <div className="settings-card stack">
    <div className="section-heading"><h2>软件更新</h2><span className="version-state" data-state={checking?'pending':newer?'new':status?.phase} aria-live="polite">v{status?.version ?? '—'} · {badge}</span></div>
    <Field label="GitHub Releases 仓库" hint="默认内置官方开源源：aluoaction-ai/AI-Video-Workbench（留空即使用内置源，也可自定义其他 owner/repository）。">
      <input value={repo} onChange={e => setRepo(e.target.value)} placeholder="aluoaction-ai/AI-Video-Workbench" disabled={locked}/>
    </Field>
    {status?.source && <small>当前更新源 · {status.source}</small>}
    <label className="check"><input type="checkbox" checked={config.autoDownloadUpdates!==false}
      onChange={e=>void save({autoDownloadUpdates:e.target.checked}).catch(err=>notify(message(err),true))}/>自动下载官方正式版，安装前由我确认</label>
    <p role="status">{status?.message}{status?.target ? ' · ' + status.target : ''}
      {status?.checkedAt && <small> · {new Date(status.checkedAt).toLocaleTimeString()}</small>}
      {status?.phase==='downloading' && <strong> · {Math.floor(status.percent??0)}%</strong>}</p>
    {status?.phase === 'downloading' && <progress aria-label="更新下载进度" value={status.percent ?? 0} max={100}/>}
    <div className="actions wrap">
      <button disabled={locked || (status?.phase==='ready' && repo.trim()===config.updateRepo)} onClick={() => void run('check')}><RefreshCw className={checking?'spin':''} size={15}/>{checking?'检查中…':'检查更新'}</button>
      {status?.manualTag ? <button onClick={()=>void invoke('shell:openWeb','https://github.com/'+status.source+'/releases/tag/'+status.manualTag)}>查看手动更新</button> :
      <button disabled={locked || status?.phase !== 'available'} onClick={() => void run('download')}><Download size={15}/>下载</button>}
      <button className="primary" disabled={busy || status?.phase !== 'ready'} onClick={() => void run('install')}><Rocket size={15}/>重启安装</button>
    </div>
    <div className="feedback stack" style={{ marginTop: 4 }}>
      <div className="section-heading">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600 }}>
          <Mail size={14}/>开发者联系邮箱：<code>aluo0625@qq.com</code>
        </span>
        <div className="actions">
          <button type="button" className="text-button" onClick={() => void invoke('clipboard:write', 'aluo0625@qq.com').then(() => notify('已复制开发者邮箱：aluo0625@qq.com')).catch(() => notify('复制失败', true))}>
            <Copy size={12}/>复制邮箱
          </button>
          <button type="button" className="text-button" onClick={() => void invoke('shell:openWeb', 'https://github.com/'+(status?.source||'aluoaction-ai/AI-Video-Workbench')+'/releases').catch(error => notify(message(error), true))}>
            <ExternalLink size={12}/>GitHub 发行页
          </button>
        </div>
      </div>
      <small className="muted">使用中遇到 Bug、功能建议或合作交流，欢迎发邮件联系开发者或在 GitHub 仓库提交 Issue。</small>
    </div>
  </div>;
}

export function PasteMcp({ config, scan, onClose, notify, reload }: { config:Config; scan: Scan; onClose(): void; notify: Notify; reload(): Promise<void> }) {
  const [text, setText] = useState('');
  const options=routeOptions(config,scan,'prompt');
  const [cli, setCli] = useState(options[0]?.id??'');
  const [preview, setPreview] = useState('');
  const [savedId, setSavedId] = useState('');
  const [busy, setBusy] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [output, setOutput] = useState<McpTool[]>([]);
  const [error, setError] = useState('');
  async function apply(forceOAuth = false) {
    setBusy(true); setError('');
    const toastId = 'mcp-confirm';
    toast.loading(forceOAuth ? '正在拉起浏览器进行 MCP 网页授权，请在网页点击确认…' : '正在连接 MCP（如需网页授权将自动打开浏览器）…', { id: toastId });
    try {
      const server = objectValue<McpServer>(preview);
      if (savedId && !server.id) server.id = savedId;
      const outcome = await invoke<{serverId?: string; tools: McpTool[]; error: string}>('mcp:confirm', server, forceOAuth);
      if (outcome.serverId) setSavedId(outcome.serverId);
      await reload();
      setOutput(outcome.tools);
      if (outcome.error) {
        setError('未改动已有连接。' + outcome.error);
        toast.error('MCP 连接或授权未完成', { id: toastId });
      } else {
        window.dispatchEvent(new Event('mcp-connected'));setCompleted(true);
        toast.success('MCP 已授权并启用 · ' + outcome.tools.length + ' 个工具', { id: toastId });
      }
    } catch (cause) { setError(message(cause)); toast.error('MCP 确认失败', { id: toastId }); }
    finally { setBusy(false); }
  }
  async function parse() {
    setBusy(true); setError(''); setSavedId(''); setCompleted(false); setOutput([]);
    const processing = 'mcp-parse';
    toast.loading('正在解析 MCP 配置（优先本地 0 额度识别）…', { id: processing });
    try {
      setPreview(JSON.stringify(await invoke<McpServer>('mcp:parse', cli, text), null, 2));
      toast.success('配置已提取，点击下方按钮即可写入并拉起网页授权', { id: processing });
    } catch (cause) { setError(message(cause)); toast.error('MCP 配置解析失败', { id: processing }); }
    finally { setBusy(false); }
  }
  const isRemote = !!preview && !/"transport"\s*:\s*"stdio"/.test(preview);
  return <Modal title="粘贴官方提示词一键添加 MCP" onClose={onClose}
    busy={busy} busyMessage="正在解析配置或等待 MCP 网页授权完成"
    onBackground={() => { notify('MCP 配置/授权仍在后台继续，请在浏览器完成授权'); onClose(); }}><div className="dialog-body stack">
    <Field label="兜底文本引擎（仅本地代码无法识别时调用，常规 JSON/网址/命令 0 额度）"><Combo value={cli} onValueChange={setCli}>
      <Choice value="">仅使用本地规则（0 额度）</Choice>{options.map(option=><Choice key={option.id} value={option.id}>{option.name}</Choice>)}
    </Combo></Field>
    <Field label="MCP 网址或官方接入说明" hint="支持 README、JSON、TOML、网址或 npx/claude mcp add 命令。优先本地代码秒级解析（0 CLI 额度）；确认写入时若需网页 OAuth 授权会自动打开浏览器。">
      <textarea rows={5} value={text} maxLength={38000} onChange={e => { setText(e.target.value); setPreview(''); setSavedId(''); setCompleted(false); setOutput([]); }}/>
    </Field>
    <button className="primary" disabled={busy || !text.trim()} onClick={() => void parse()}><Sparkles size={15}/>一键提取配置（优先本地 0 额度）</button>
    {preview && <Field label="连接预览，可编辑"><textarea className="monospace" rows={11} value={preview} onChange={e => { setPreview(e.target.value); setCompleted(false); }}/></Field>}
    {error && <div className="feedback" role="alert">{error}</div>}
    {!!output.length && <div className="tool-list">{output.map(tool => <details key={tool.name}><summary>{tool.name}</summary><pre>{JSON.stringify(tool.inputSchema, null, 2)}</pre></details>)}</div>}
    {preview && <div className="actions wrap">
      <button className="primary" disabled={busy || completed} onClick={() => void apply(false)}>确认写入并连接测试</button>
      {isRemote && <button disabled={busy} onClick={() => void apply(true)}>拉起网页授权并连接</button>}
    </div>}
  </div></Modal>;
}
