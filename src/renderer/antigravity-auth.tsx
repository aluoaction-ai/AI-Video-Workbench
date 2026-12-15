import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AntigravityPrompt } from '../shared';
import { invoke, message } from './client';
import { Field, Modal } from './ui';

export function AntigravityAuth() {
  const [prompt, setPrompt] = useState<AntigravityPrompt | null>(null);
  useEffect(() => {
    let received = false;
    let disposed = false;
    const unsubscribe = window.workbench.on('antigravityAuth', next => {
      received = true;
      setPrompt(next);
    });
    void invoke<AntigravityPrompt | null>('cli:antigravityPrompt').then(next => {
      if (!disposed && !received) setPrompt(next);
    }).catch(() => {});
    return () => { disposed = true; unsubscribe(); };
  }, []);
  return prompt && <AuthorizationDialog key={prompt.id} prompt={prompt}/>;
}

function AuthorizationDialog({ prompt }: { prompt: AntigravityPrompt }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const verifying = prompt.phase === 'verifying';
  const cancel = () => {
    if (input.current) input.current.value = '';
    void invoke('cli:antigravityCancel', prompt.id).catch(reason => setError(message(reason)));
  };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || verifying || !input.current) return;
    const code = input.current.value;
    input.current.value = '';
    setError('');
    setSubmitting(true);
    try { await invoke('cli:antigravitySubmit', prompt.id, code); }
    catch (reason) { setError(message(reason)); input.current?.focus(); }
    finally { setSubmitting(false); }
  }
  return <Modal title="Antigravity 授权" onClose={cancel} dismissOnBackdrop={false}>
    <form className="dialog-body stack" onSubmit={submit}>
      {verifying ? <p role="status">正在向 Google 验证授权码…</p> : <>
        <p>{prompt.browser === 'opened' ? '已在 Google Chrome 打开授权页。' : '授权页会在 Google Chrome 中打开。'}复制网页显示的一次性授权码，回到这里粘贴。</p>
        <Field label="授权码">
          <input ref={input} type="password" autoFocus required autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={4096}/>
        </Field>
      </>}
      {(error || prompt.browserError) && <p className="feedback" role="alert">{error || prompt.browserError}</p>}
      <div className="actions end">
        {!verifying && prompt.browser !== 'waiting' && <button type="button" disabled={prompt.browser === 'opening'} onClick={() => {
          void invoke('cli:antigravityBrowser', prompt.id).catch(reason => setError(message(reason)));
        }}>在 Chrome 打开授权页</button>}
        <button type="button" onClick={cancel}>取消登录</button>
        <button type="submit" className="primary" disabled={submitting || verifying}>{verifying ? '验证中…' : '确认授权'}</button>
      </div>
    </form>
  </Modal>;
}
