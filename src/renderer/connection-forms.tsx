import { Choice, Combo } from './combo';
import { useMemo, useState } from 'react';
import { Activity, CircleHelp, ExternalLink, Eye, EyeOff, KeyRound, ShieldCheck } from 'lucide-react';
import { apiPresetById, apiPresets, protocolCatalog, protocolMetaById, resolveApiEndpoint } from '../api-presets';
import type { Engine, McpServer, McpTool } from '../shared';
import { invoke, message, objectValue } from './client';
import { ModelChooser } from './workflow';
import { Field, Modal, type Notify } from './ui';

export function EngineForm({ value, onClose, onSave, notify }: {
  value: Engine; onClose: () => void; onSave: (value: Engine) => Promise<void>; notify: Notify;
}) {
  const [draft, setDraft] = useState<Engine>(value);
  const [showKey, setShowKey] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(() => !!(value.customHeaders && Object.keys(value.customHeaders).length));
  const [headersJson, setHeadersJson] = useState(() =>
    value.customHeaders && Object.keys(value.customHeaders).length ? JSON.stringify(value.customHeaders, null, 2) : '{}',
  );
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; ok?: boolean } | null>(null);
  const preset = draft.providerId ? apiPresetById[draft.providerId] : undefined;
  const protoMeta = protocolMetaById[draft.protocol] ?? protocolCatalog[0];
  const change = (patch: Partial<Engine>) => {
    if(patch.baseUrl!==undefined && !sameOrigin(draft.baseUrl,patch.baseUrl)){
      patch={...patch,key:'',customHeaders:undefined};
      setHeadersJson('{}');
      setFeedback({text:'地址已更换，请为新服务重新填写密钥和认证头。'});
    }
    setDraft(previous=>({...previous,...patch}));
  };
  function sameOrigin(a:string,b:string){
    try{const u=new URL(a);return u.origin!=='null'&&u.origin===new URL(b).origin;}catch{return false;}
  }

  const endpointPreview = useMemo(() => {
    try {
      const url = resolveApiEndpoint(draft.baseUrl, draft.protocol, 'chat', draft.textModel || 'model-id', false);
      return { ok: true as const, value: 'POST ' + url.href };
    } catch (error) {
      return { ok: false as const, value: message(error) };
    }
  }, [draft.baseUrl, draft.protocol, draft.textModel]);

  const quickModels = useMemo(() => {
    const list = [...(draft.presetModels ?? []), ...(preset?.models ?? [])];
    return [...new Set(list)].slice(0, 8);
  }, [draft.presetModels, preset]);

  function applyPreset(providerId: string) {
    const picked = apiPresetById[providerId];
    if (!picked) return;
    setDraft(previous => ({
      ...previous,
      key:sameOrigin(previous.baseUrl,picked.baseUrl)?previous.key:'',
      providerId: picked.id,
      name: picked.name,
      protocol: picked.protocol,
      baseUrl: picked.baseUrl,
      network: picked.network,
      textModel: picked.models[0] ?? '',
      presetModels: [...picked.models],
      customHeaders: picked.customHeaders ? { ...picked.customHeaders } : undefined,
    }));
    setHeadersJson(picked.customHeaders ? JSON.stringify(picked.customHeaders, null, 2) : '{}');
    setShowAdvanced(!!picked.customHeaders);
    setFeedback(null);
  }

  function handleProtocolChange(nextProtocol: Engine['protocol']) {
    const presetUrl = preset?.protocolBaseUrls?.[nextProtocol];
    const isDefaultUrl = protocolCatalog.some(p => p.defaultBaseUrl === draft.baseUrl.trim())
      || (preset && Object.values(preset.protocolBaseUrls ?? {}).includes(draft.baseUrl.trim()))
      || (preset && preset.baseUrl === draft.baseUrl.trim());
    const nextUrl = presetUrl ?? (isDefaultUrl ? protocolMetaById[nextProtocol].defaultBaseUrl : draft.baseUrl);
    change({ protocol: nextProtocol, baseUrl: nextUrl });
  }

  async function submit(test: boolean) {
    setBusy(true); setFeedback(null);
    try {
      const parsedHeaders = showAdvanced && headersJson.trim() && headersJson.trim() !== '{}' ? objectValue(headersJson) : undefined;
      const customHeaders = parsedHeaders && Object.keys(parsedHeaders).length
        ? Object.fromEntries(Object.entries(parsedHeaders).map(([k, v]) => [k, String(v ?? '')]))
        : undefined;
      const next: Engine = {
        ...draft,
        name: draft.name.trim(),
        baseUrl: draft.baseUrl.trim(),
        key: draft.key.trim(),
        textModel: draft.textModel.trim(),
        customHeaders,
      };
      if (!next.name) throw new Error('请填写配置名称');
      if (!next.baseUrl) throw new Error('请填写 Base URL');
      if (!next.textModel) throw new Error('请选择或填写文本模型 ID');
      if (test) {
        const result = await invoke<string>('api:test', next);
        setFeedback({ text: result, ok: true });
      } else {
        await onSave(next);
        notify('API 配置已保存（密钥已通过本机 DPAPI 加密存储）');
      }
    } catch (error) {
      setFeedback({ text: message(error), ok: false });
    } finally {
      setBusy(false);
    }
  }

  return <Modal title={value.name ? '编辑 API 引擎 · ' + value.name : '添加 API 引擎'} onClose={onClose} wide>
    <div className="dialog-body stack">
      <div className="api-form-preset-bar">
        <Field label="厂商模板（可快速套用，也可自由修改下方全部参数）">
          <div className="field-inline">
            <Combo value={draft.providerId ?? 'custom-relay'} onValueChange={applyPreset}>
              {apiPresets.map(item => <Choice key={item.id} value={item.id}>{item.name}（{item.badge}）</Choice>)}
            </Combo>
            {preset?.docsUrl && <button type="button" onClick={() => void invoke('api:openDocs', preset.id).catch(err => notify(message(err), true))}>
              <ExternalLink size={13}/>获取 API Key
            </button>}
          </div>
        </Field>
        {preset?.description && <small className="api-preset-desc">{preset.description}</small>}
      </div>

      <div className="form-grid">
        <Field label="配置名称">
          <input value={draft.name} placeholder="例如 DeepSeek / Claude / Codex API" onChange={e => change({ name: e.target.value })}/>
        </Field>
        <Field label="接口协议" hint={protoMeta.authNote}>
          <Combo value={draft.protocol} onValueChange={v => handleProtocolChange(v as Engine['protocol'])}>
            {protocolCatalog.map(item => <Choice key={item.id} value={item.id}>{item.label}</Choice>)}
          </Combo>
        </Field>
      </div>

      <Field
        label="Base URL"
        hint="智能规范化路径：直接填域名会自动补齐 /v1 或 /v1beta；如中转站不需自动补全，可在地址末尾加 # 号。"
      >
        <input
          className="monospace"
          value={draft.baseUrl}
          placeholder={protoMeta.defaultBaseUrl}
          onChange={e => change({ baseUrl: e.target.value })}
        />
      </Field>
      <div className={'api-endpoint-preview ' + (endpointPreview.ok ? 'ok' : 'err')}>
        <ShieldCheck size={13}/>
        <span className="monospace break-all">{endpointPreview.value}</span>
      </div>

      <div className="form-grid">
        <Field label="API Key" hint={preset?.keyHint ?? '将通过 Windows DPAPI 加密写入本地配置，绝不上传云端'}>
          <div className="field-inline">
            <input
              type={showKey ? 'text' : 'password'}
              value={draft.key}
              placeholder={preset?.allowEmptyKey ? '本机服务可留空' : (preset?.keyHint ?? 'sk-...')}
              onChange={e => change({ key: e.target.value })}
            />
            <button type="button" className="icon-button" title={showKey ? '隐藏密钥' : '显示密钥'} onClick={() => setShowKey(s => !s)}>
              {showKey ? <EyeOff size={15}/> : <Eye size={15}/>}
            </button>
          </div>
        </Field>
        <Field label="网络出口线路" hint="国内厂商与本地 Ollama 推荐直连；海外厂商推荐跟随代理。">
          <Combo value={draft.network ?? 'proxy'} onValueChange={v => change({ network: v as 'proxy' | 'direct' })}>
            <Choice value="proxy">跟随工作台代理（海外推荐）</Choice>
            <Choice value="direct">强制直连（国内 / 本机推荐）</Choice>
          </Combo>
        </Field>
      </div>

      <div className="stack">
        <ModelChooser route={draft.id} engine={draft} model={draft.textModel} setModel={textModel => change({ textModel })} label="默认模型"/>
        {preset?.modelHint && <small>{preset.modelHint}</small>}
        {quickModels.length > 0 && <div className="api-model-chips">
          <small>常用推荐：</small>
          {quickModels.map(modelId => <button
            type="button"
            key={modelId}
            className={'api-model-chip ' + (draft.textModel === modelId ? 'chosen' : '')}
            onClick={() => change({ textModel: modelId })}
          >{modelId}</button>)}
        </div>}
      </div>

      <details className="api-advanced" open={showAdvanced} onToggle={e => setShowAdvanced((e.target as HTMLDetailsElement).open)}>
        <summary><KeyRound size={13}/>高级选项：自定义请求头 Headers（JSON）</summary>
        <div className="stack" style={{ marginTop: 8 }}>
          <Field label="额外请求头（可选）" hint="例如 OpenRouter 的 HTTP-Referer / X-Title，或中转站要求的自定义鉴权头。">
            <textarea className="monospace" rows={3} value={headersJson} onChange={e => setHeadersJson(e.target.value)}/>
          </Field>
        </div>
      </details>

      {feedback && <div className={'feedback ' + (feedback.ok ? 'api-feedback-ok' : 'api-feedback-err')} role="status">{feedback.text}</div>}
      <div className="actions end">
        <button type="button" disabled={busy} onClick={() => void submit(true)}><Activity size={14}/>{busy ? '测试中…' : '测试连通性'}</button>
        <button type="button" className="primary" disabled={busy} onClick={() => void submit(false)}>保存配置</button>
      </div>
    </div>
  </Modal>;
}
import { dramaHost } from '../mcp-endpoint';
export function ServerForm({ value, onClose, onSave, notify }: {
  value: McpServer; onClose: () => void; onSave: (value: McpServer) => Promise<void>; notify: Notify;
}) {
  const [draft, setDraft] = useState(value);
  const [tools, setTools] = useState<McpTool[] | null>(null);
  const [headers, setHeaders] = useState(JSON.stringify(value.headers, null, 2));
  const [env, setEnv] = useState(JSON.stringify(value.env, null, 2));
  const [args, setArgs] = useState(JSON.stringify(value.args));
  const [bindings, setBindings] = useState(Object.fromEntries(Object.entries(value.mappings).map(([key, entry]) =>
    [key, { tool: entry.tool, template: JSON.stringify(entry.template, null, 2) }])));
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [reveal, setReveal] = useState(false);
  const change = (patch: Partial<McpServer>) => setDraft(previous => ({ ...previous, ...patch }));
  async function submit(test: boolean,oauth=false) {
    setBusy(true); setFeedback('');
    try {
      const next = { ...draft, ...(oauth ? { oauth: { ...draft.oauth, enabled: true } } : {}) };
      if (next.transport === 'stdio') {
        next.args = JSON.parse(args || '[]');
        if (!Array.isArray(next.args) || next.args.some(arg => typeof arg !== 'string')) throw new Error('启动参数需要是字符串 JSON 数组');
        next.env = objectValue(env);
      } else next.headers = objectValue(headers);
      if (test) {
        const found = await invoke<McpTool[]>(oauth?'mcp:authorize':'mcp:test', next);
        setTools(found); setFeedback('连接成功 · ' + found.length + ' 个工具');
      } else {
        next.mappings = Object.fromEntries(Object.entries(bindings).filter(([, entry]) => entry.tool.trim()).map(([key, entry]) =>
          [key, { tool: entry.tool.trim(), template: objectValue(entry.template) }]));
        await onSave(next); notify('MCP 配置已保存');
      }
    } catch (error) { setFeedback(message(error)); } finally { setBusy(false); }
  }
  return <Modal title={value.name ? '编辑 MCP 服务器' : '添加 MCP 服务器'} onClose={onClose}>
    <div className="dialog-body stack">
      <div className="form-grid">
        <Field label="服务名称"><input value={draft.name} placeholder="例如 dramaTV" onChange={e => change({ name: e.target.value })}/></Field>
        <Field label="传输协议"><Combo value={draft.transport} onValueChange={value => change({ transport: value as McpServer['transport'] })}>
          <Choice value="streamable">Streamable HTTP</Choice><Choice value="sse">SSE</Choice><Choice value="stdio">本地 Stdio</Choice></Combo></Field>
      </div>
      {draft.transport === 'stdio' ? <>
        <Field label="启动命令"><input value={draft.command} placeholder="npx 或可执行文件路径" onChange={e => change({ command: e.target.value })}/></Field>
        <Field label="启动参数（JSON 数组）"><input className="monospace" value={args} onChange={e => setArgs(e.target.value)}/></Field>
        <Field label="环境变量（JSON）"><textarea className="monospace" rows={2} value={env} onChange={e => setEnv(e.target.value)}/></Field>
      </> : <>
        <Field label="MCP URL"><input value={draft.url} placeholder="https://example.com/mcp" onChange={e => {const url=e.target.value.trim();change({ url, ...(dramaHost(url)?{network:'direct',name:draft.name||'dramatv-canvas',oauth:{enabled:true}}:{}) });}}/></Field>
        <Field label="网页端地址（可选）" hint="用于右侧视频预览区一键切回网页端观看成片；留空则自动使用 MCP 主站域名。"><input value={draft.webUrl ?? ''} placeholder="https://www.dramaly.cn" onChange={e => change({ webUrl: e.target.value })}/></Field>
        <Field label="远程网络"><Combo value={draft.network??'proxy'} onValueChange={value=>change({network:value as McpServer['network']})}><Choice value="proxy">跟随工作台代理</Choice><Choice value="direct">强制直连</Choice></Combo></Field>
        <label className="check"><input type="checkbox" checked={draft.oauth?.enabled??false} onChange={e=>change({oauth:{...draft.oauth,enabled:e.target.checked}})}/>使用 OAuth 2.0 浏览器授权</label>
        {draft.oauth?.enabled&&<Field label="OAuth Client ID（可选）" hint="留空时通过服务器动态注册"><input value={draft.oauth.clientId??''} onChange={e=>change({oauth:{enabled:true,clientId:e.target.value}})}/></Field>}
        <Field label="请求头 Headers（JSON）"><textarea className="monospace" rows={2} value={headers} onChange={e => setHeaders(e.target.value)}/></Field>
      </>}
      <div className="actions wrap">
        <button disabled={busy} onClick={() => void submit(true)}><Activity size={14}/>连接测试并拉取工具</button>
        {draft.transport!=='stdio'&&<button disabled={busy||!draft.url.trim()} onClick={()=>{change({oauth:{...draft.oauth,enabled:true}});void submit(true,true);}}>浏览器授权并连接</button>}
        <button onClick={() => setReveal(!reveal)}><CircleHelp size={14}/>{reveal ? '收起变量说明' : '参数变量说明'}</button>
      </div>
      {feedback && <div className="feedback" role="status">{feedback}</div>}
      {tools && <div className="tool-list">{tools.map(tool => <details key={tool.name}><summary>{tool.name}</summary><p>{tool.description}</p><pre>{JSON.stringify(tool.inputSchema, null, 2)}</pre></details>)}</div>}
      {reveal && <div className="feedback">可用变量 {'{{prompt}}'}、{'{{episode}}'}、{'{{shot}}'}、{'{{part}}'}、{'{{asset.name}}'}、{'{{asset.path}}'}、{'{{asset.base64}}'}、{'{{asset.mime}}'}、{'{{assets}}'}、{'{{uploads}}'}、{'{{references}}'}、{'{{referenceLinks}}'}、{'{{generation}}'}、{'{{jobId}}'}。独立变量保留原始类型。资产动作逐张执行。只读工具可使用 {'{{projectId}}'}、{'{{episodeId}}'}、{'{{cursor}}'}、{'{{limit}}'}。</div>}
      <h3>画布动作映射</h3>
      <datalist id="known-tools">{tools?.map(tool => <option key={tool.name} value={tool.name}/>)}</datalist>
      {([['list', '读取画布资产列表'], ['asset', '传入本地资产'], ['generate', '推送生视频'], ['result', '拉取结果'], ['history','只读 · 历史项目列表'], ['episodes','只读 · 远端集数'], ['takes','只读 · 远端镜头与成片'], ['status','只读 · 实时生成状态']] as const).map(([action, label]) => <div className="binding-row" key={action}>
        <Field label={label}><input list="known-tools" value={bindings[action]?.tool ?? ''} placeholder="工具名（可留空）" onChange={e =>
          setBindings({ ...bindings, [action]: { tool: e.target.value, template: bindings[action]?.template ?? '{}' } })}/></Field>
        <Field label="参数模板（JSON）"><textarea rows={2} className="monospace" value={bindings[action]?.template ?? '{}'} onChange={e =>
          setBindings({ ...bindings, [action]: { tool: bindings[action]?.tool ?? '', template: e.target.value } })}/></Field>
      </div>)}
      <div className="form-grid">
        <Field label="结果查询间隔（秒）"><input type="number" min={2} max={60} value={draft.pollInterval} onChange={e => change({ pollInterval: Number(e.target.value) })}/></Field>
        <Field label="最多查询次数"><input type="number" min={1} max={120} value={draft.pollAttempts} onChange={e => change({ pollAttempts: Number(e.target.value) })}/></Field>
      </div>
      <div className="actions end"><button className="primary" disabled={busy} onClick={() => void submit(false)}>保存配置</button></div>
    </div>
  </Modal>;
}
