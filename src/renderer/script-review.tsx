import { useEffect, useState } from 'react';
import { Choice, Combo } from './combo';
import type { ScriptChoice, ScriptReview } from '../shared';
import { invoke, message } from './client';
import { Field, Modal, type Notify } from './ui';

export function ScriptImport({ id, cli, options, file, onClose, onApplied, notify }: {
  id: string; cli: string; options: { id: string; name: string }[]; file?: string;
  onClose(): void; onApplied(project: import('../shared').Project, split: string[], route: string): void; notify: Notify;
}) {
  const [engine, setEngine] = useState(cli);
  const [useAi, setUseAi] = useState(false);
  const [review, setReview] = useState<ScriptReview | null>(null);
  const [choices, setChoices] = useState<Record<string, ScriptChoice>>({});
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    setBusy(true); setError(''); setReview(null);
    invoke<ScriptReview | null>('script:review', id, engine, file, useAi).then(value => {
      if (!live) return;
      if (!value) { onClose(); return; }
      setReview(value);
      setChoices(Object.fromEntries(value.episodes.map(row => [row.episode, row.exists ? 'overwrite' : 'overwrite'])));
    }).catch(cause => { if (live) setError(message(cause)); }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [id, engine, file, useAi]);

  function setAll(choice: ScriptChoice) {
    if (!review) return;
    setChoices(Object.fromEntries(review.episodes.map(row => [row.episode, choice === 'backup' && !row.exists ? 'overwrite' : choice])));
  }

  async function apply() {
    setBusy(true); setError('');
    try {
      const project = await invoke<import('../shared').Project>('script:apply', id, review!.token, choices);
      onApplied(project, [], engine);
      onClose(); notify('整剧剧本已按分集绑定完成（共 ' + review!.episodes.length + ' 集，0 额度消耗）');
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }

  return <Modal title="上传整剧剧本（快速按集自动分割）" onClose={onClose}
    busy={busy} busyMessage="正在解析或写入整剧剧本"
    onBackground={() => { notify('剧本任务已转入后台继续运行，可在任务队列查看进度'); onClose(); }}
    onCancelBusy={() => notify('已取消剧本导入')}>
    <div className="dialog-body stack">
      <div className="feedback" role="status">
        {busy ? (useAi ? '正在使用 AI 深度识别分集…' : '正在本地快速按集数标题分割整剧剧本（0 CLI 额度，支持数万字全文）…')
          : review ? ('已通过' + (review.mode === 'ai' ? ' AI 深度识别' : '本地快速查找（0 CLI 额度）') + '分割出 ' + review.episodes.length + ' 集，自动对齐已有分集文件夹。')
          : '等待选择剧本文件'}
      </div>
      {options.length > 0 && <div className="actions wrap">
        {!useAi ? <button disabled={busy} onClick={() => setUseAi(true)}>识别有误？改用 AI 深度识别</button>
          : <>
            <Field label="AI 识别引擎"><Combo value={engine} aria-label="AI 识别引擎" disabled={busy} onValueChange={setEngine}>
              {options.map(item => <Choice key={item.id} value={item.id}>{item.name}</Choice>)}
            </Combo></Field>
            <button disabled={busy} onClick={() => setUseAi(false)}>切回本地快速分割（0 额度）</button>
          </>}
      </div>}
      {error && <p role="alert" className="feedback">{error}</p>}
      {review && review.episodes.length > 1 && <div className="actions wrap">
        <button type="button" onClick={() => setAll('overwrite')}>全部导入/覆盖</button>
        <button type="button" onClick={() => setAll('backup')}>已有集备份覆盖</button>
        <button type="button" onClick={() => setAll('skip')}>全部跳过</button>
      </div>}
      {review?.episodes.map(row => <article className="settings-card stack" key={row.episode}>
        <strong>{row.episode} · {row.exists ? '已有剧本' : '新分集'}</strong>
        <p className="script-summary">{row.summary}</p>
        <Field label={row.episode + ' 更新方式'}><Combo value={choices[row.episode]} onValueChange={value => setChoices({ ...choices, [row.episode]: value as ScriptChoice })}>
          <Choice value="overwrite">{row.exists ? '覆盖更新' : '导入绑定'}</Choice>
          {row.exists && <Choice value="backup">保留旧版备份并覆盖</Choice>}
          <Choice value="skip">跳过</Choice>
        </Combo></Field>
      </article>)}
      <div className="actions end"><button onClick={onClose}>取消</button>
        <button className="primary" disabled={busy || !review} onClick={() => void apply()}>确认绑定全部所选集数</button></div>
    </div>
  </Modal>;
}
