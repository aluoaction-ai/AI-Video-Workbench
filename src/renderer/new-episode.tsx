import { useEffect, useState } from 'react';
import { FolderPlus, Sparkles } from 'lucide-react';
import type { Config, EpisodePlan, Project, Scan } from '../shared';
import { Combo, Choice } from './combo';
import { Field, Modal, routeOptions, type Notify } from './ui';
import { invoke, message } from './client';

export function NewEpisode({ project, config, scan, close, created, notify }: {
  project: Project; config: Config; scan: Scan; close(): void; created(value: Project, id: string): void; notify: Notify;
}) {
  const engines = routeOptions(config, scan, 'identify');
  const [engine, setEngine] = useState('');
  const [plan, setPlan] = useState<EpisodePlan>();
  const [children, setChildren] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  async function learn(route: string) {
    setBusy(true); setError('');
    try {
      const value = await invoke<EpisodePlan>('projects:learnEpisode', project.id, route);
      setPlan(value);
      setChildren(value.directories.join('\n'));
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }
  useEffect(() => { void learn(engine); }, [project.id]);
  async function create() {
    if (!plan) return;
    setBusy(true); setError('');
    try {
      const result = await invoke<{project: Project; episode: string}>('projects:createEpisode', project.id,
        { ...plan, directories: children.split(/\r?\n/).map(line => line.trim()).filter(Boolean) });
      created(result.project, result.episode); notify('已创建 ' + result.episode); close();
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }
  return <Modal title="新建集数文件夹" onClose={close}><div className="dialog-body stack">
    <div className="field-inline"><Field label="目录推算方式（默认本机 0 额度）"><Combo value={engine} onValueChange={setEngine}>
      <Choice value="">本机规则自动推算（0 额度）</Choice>{engines.map(item => <Choice key={item.id} value={item.id}>改用 AI 学习 · {item.name}</Choice>)}
    </Combo></Field><button disabled={busy} onClick={() => void learn(engine)}><Sparkles size={15}/>重新推算</button></div>
    {busy && !plan && <p role="status">正在读取已有集数的目录结构…</p>}
    {plan && <>
      <p className="muted">{plan.source}{plan.examples.length > 0 && ' · ' + plan.examples.join('、')}</p>
      <Field label="新集数目录名称"><input maxLength={60} value={plan.name} onChange={e => setPlan({ ...plan, name: e.target.value })}/></Field>
      <Field label="子目录（每行一个，可用 / 分层）"><textarea rows={8} value={children} onChange={e => setChildren(e.target.value)}/></Field>
      <pre className="feedback break-all">{[project.root + (plan.parent === '.' ? '' : '/' + plan.parent) + '/' + plan.name,
        ...children.split(/\r?\n/).filter(Boolean).map(value => '  └ ' + value)].join('\n')}</pre>
    </>}
    {error && <p className="feedback" role="alert">{error}</p>}
    <div className="actions end"><button onClick={close}>取消</button><button className="primary" disabled={!plan?.name.trim() || busy}
      onClick={() => void create()}><FolderPlus size={15}/>确认创建</button></div>
  </div></Modal>;
}
