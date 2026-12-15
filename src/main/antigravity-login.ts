import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { AntigravityPrompt } from '../shared';
import { openChromeTab } from './chrome';
import { data } from './portable';

type Login = {
  prompt: AntigravityPrompt;
  child: ChildProcessWithoutNullStreams;
  url?: string;
  browserAbort: AbortController;
  sawCodePrompt: boolean;
  stopping: boolean;
  publish: (prompt: AntigravityPrompt | null) => void;
  stop: (reason: 'cancel' | 'timeout' | 'stdin') => Promise<void>;
};

let active: Login | undefined;
const codePrompt = /\b(?:enter|paste) (?:the )?authorization code\b[^\r\n]{0,120}:/i;
const authAddress = /https:\/\/accounts\.google\.com\/[^\s<>"'\x1b]+(?=[\s<>"'\x1b])/;

export function readAntigravityPrompt() {
  return active && !active.stopping ? active.prompt : null;
}

export function cancelAntigravityLogin(id?: string) {
  if (active && (id === undefined || active.prompt.id === id)) return active.stop('cancel');
}

export async function openAntigravityBrowser(id: string) {
  const login = active;
  if (login?.prompt.id !== id || login.stopping || !login.url || login.prompt.browser === 'opening') return;
  login.prompt = { ...login.prompt, browser: 'opening', browserError: undefined };
  login.publish(login.prompt);
  let browserError: string | undefined;
  try { await openChromeTab(login.url, login.browserAbort.signal); }
  catch (error) { browserError = error instanceof Error ? error.message : '无法打开 Google Chrome。'; }
  if (active !== login || login.stopping) return;
  login.prompt = { ...login.prompt, browser: browserError ? 'failed' : 'opened', browserError };
  login.publish(login.prompt);
}

export function submitAntigravityCode(id: string, value: unknown) {
  const login = active;
  if (login?.prompt.id !== id || login.stopping || login.prompt.phase !== 'code') {
    throw new Error('此授权请求已失效，请重新登录。');
  }
  const code = typeof value === 'string' && value.length <= 4096 ? value.replace(/\s+/g, '') : '';
  if (!/^[A-Za-z0-9._~+/-]{8,2048}={0,2}$/.test(code)) {
    throw new Error('请粘贴浏览器显示的完整授权码。');
  }
  login.prompt = { ...login.prompt, phase: 'verifying' };
  login.publish(login.prompt);
  login.child.stdin.write(code + '\n');
}

export function runAntigravityLogin(
  invocation: { command: string; prefix: string[] },
  env: Record<string, string>,
  publish: Login['publish'],
  terminate: (child: ChildProcess) => Promise<void>,
) {
  if (active) throw new Error('Antigravity 登录已在进行中。');
  return new Promise<boolean>((resolve, reject) => {
    const child = spawn(invocation.command, [...invocation.prefix, 'acp', '--login'], {
      cwd: data, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
    const login: Login = {
      prompt: { id: randomUUID(), phase: 'code', browser: 'waiting' },
      child, browserAbort: new AbortController(), sawCodePrompt: false, stopping: false, publish, stop,
    };
    active = login;
    publish(login.prompt);
    const timer = setTimeout(() => void stop('timeout'), 300_000);
    function finish(error?: Error, signedIn = false) {
      if (active !== login) return;
      clearTimeout(timer);
      active = undefined;
      login.browserAbort.abort();
      publish(null);
      if (error) reject(error);
      else resolve(signedIn);
    }
    async function stop(reason: 'cancel' | 'timeout' | 'stdin') {
      if (active !== login || login.stopping) return;
      login.stopping = true;
      login.browserAbort.abort();
      child.stdin.destroy();
      await terminate(child).catch(() => {});
      if (reason === 'cancel') finish();
      else if (reason === 'timeout') finish(new Error('Antigravity 授权已超时，请重新登录。'));
      else finish(new Error('无法将授权码交给 Antigravity，请重新登录。'));
    }
    let promptVersion = 0;
    for (const stream of [child.stdout, child.stderr]) {
      let pending = '';
      let version = 0;
      stream.setEncoding('utf8').on('data', (chunk: string) => {
        if (login.stopping || active !== login) return;
        if (version !== promptVersion) { pending = ''; version = promptVersion; }
        // The CLI prompts on a pipe without a newline. Retain only enough text to recognize a split prompt or URL.
        pending = (pending + chunk).slice(-8192);
        const text = pending.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
        if (!login.url) {
          const address = authAddress.exec(text)?.[0];
          if (address && URL.canParse(address)) {
            const url = new URL(address);
            if (url.hostname === 'accounts.google.com' && !url.username && !url.password && !url.port) {
              login.url = url.href;
              void openAntigravityBrowser(login.prompt.id);
            }
          }
        }
        const prompt = codePrompt.exec(text);
        if (prompt) {
          // Invalidate both stream buffers so an old prompt can't reopen the dialog after submission.
          version = ++promptVersion;
          pending = '';
          // The first prompt can follow a buffered submission; subsequent prompts request a replacement code.
          if (login.sawCodePrompt && login.prompt.phase === 'verifying') {
            login.prompt = { ...login.prompt, phase: 'code' };
            publish(login.prompt);
          }
          login.sawCodePrompt = true;
        }
      });
    }
    child.stdin.on('error', () => {
      if (login.prompt.phase === 'verifying') void stop('stdin');
    });
    child.once('error', () => {
      if (!login.stopping) finish(new Error('无法启动 Antigravity CLI。'));
    });
    child.once('close', code => {
      if (login.stopping) return;
      if (code === 0) finish(undefined, true);
      else if (login.sawCodePrompt || login.prompt.phase === 'verifying') finish(new Error('Antigravity 授权未完成，请重新登录并获取新授权码。'));
      else finish(new Error('Antigravity 授权未完成，请确认 CLI 已就绪后重试。'));
    });
  });
}
