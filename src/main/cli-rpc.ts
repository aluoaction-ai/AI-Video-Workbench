import { app } from 'electron';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { codexFlags, activeCli, authorizeCodexKey, privateEnv, terminateCli } from './tools';
import { accountRuntime, withAccount } from './account-vault';
import { data } from './portable';
import type { Cli } from '../shared';

interface RpcValue {
  id?: number;
  method?: string;
  params?: Record<string, any>;
  error?: { code?: number; message?: string };
  result?: any;
}
type Send = (method: string, params?: object) => Promise<any>;

type RpcOptions = {
  timeout?: number; readOnly?:boolean; model?: string; cwd?:string; needsImages?:boolean; signal?:AbortSignal; interrupt?: (send:Send) => Promise<unknown> | undefined; receive?: (event: RpcValue) => void;
  diagnostics?: (text:string)=>void; activity?:()=>void;
};
export function withCliRpc<T>(cli:Cli,run:(send:Send)=>Promise<T>,options:RpcOptions={}) {
  return withAccount(cli,()=>rpcInProfile(cli,run,options));
}
async function rpcInProfile<T>(cli:Cli,run:(send:Send)=>Promise<T>,options:RpcOptions) {
  options.signal?.throwIfAborted();
  const { invocation, node } = await activeCli(cli);
  const env = privateEnv(node, cli);
  if (cli === 'codex'&&!options.readOnly) await authorizeCodexKey(invocation, env);
  options.signal?.throwIfAborted();
  const args = cli === 'codex' ? [...codexFlags(), 'app-server'] :
    ['acp', '--sandbox', '--disable-telemetry'];
  const child = spawn(invocation.command, [...invocation.prefix, ...args], {
    cwd: options.cwd ?? data, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  if (options.diagnostics) child.stderr.setEncoding('utf8').on('data',options.diagnostics);
  else child.stderr.resume();
  const reader = createInterface({ input: child.stdout });
  const requests = new Map<number, { resolve(value: any): void; reject(error: Error): void }>();
  let next = 1;
  let closed = false;
  let stop!: (reason:Error)=>void;
  const stopped=new Promise<never>((_,reject)=>{stop=reject;});
  void stopped.catch(()=>{});
  const fail = (error: Error) => {
    if(closed)return;
    closed = true;
    stop(error);
    for (const request of requests.values()) request.reject(error);
    requests.clear();
  };
  child.stdin.on('error', () => fail(new Error('无法写入 CLI 会话')));
  child.once('error', fail);
  child.once('close', () => fail(new Error('CLI 会话提前关闭')));
  const write = (value: object) => child.stdin.write(JSON.stringify(value) + '\n');
  reader.on('line', line => {
    let message: RpcValue;
    try { message = JSON.parse(line); } catch { return; }
    options.activity?.();
    if (typeof message.id === 'number' && message.method) {
      if (message.method === 'session/request_permission') {
        write({ jsonrpc: '2.0', id: message.id, result: { outcome: { outcome: 'cancelled' } } });
      } else write({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Unsupported client method' } });
    } else if (typeof message.id === 'number') {
      const request = requests.get(message.id);
      requests.delete(message.id);
      if (message.error) request?.reject(Object.assign(new Error(message.error.message ?? 'CLI 请求失败'), { rpcCode: message.error.code }));
      else request?.resolve(message.result);
    } else options.receive?.(message);
  });
  const send: Send = (method, params = {}) => new Promise((resolve, reject) => {
    if (closed) { reject(new Error('CLI 会话已结束')); return; }
    const id = next++;
    requests.set(id, { resolve, reject });
    write({ jsonrpc: '2.0', id, method, params });
  });
  let stopTimer:ReturnType<typeof setTimeout>|undefined;
  const abort=()=>{
    const interrupt=options.interrupt?.(send);
    const finish=()=>fail(new Error('生成已停止'));
    if (!interrupt) { finish(); return; }
    stopTimer=setTimeout(finish,140);
    void interrupt.then(finish,finish);
  };
  options.signal?.addEventListener('abort',abort,{once:true});
  if(options.signal?.aborted)abort();
  const timer = setTimeout(() => fail(new Error('CLI 请求超时')), options.timeout ?? 12000);
  try {
    const player = { name: 'ai-video-workbench', version: app.getVersion() };
    if (cli === 'codex') {
      await send('initialize', { clientInfo: player, capabilities: { experimentalApi: true } });
      write({ jsonrpc: '2.0', method: 'initialized' });
      if(accountRuntime('codex')?.entry?.kind==='shared'){
        const auth=await send('account/read',{refreshToken:false});
        if(!/^chatgpt/i.test(auth?.account?.type??'')) throw Error('请在本机 Codex 登录 ChatGPT 订阅账号 · authentication required');
      }
    } else {
      const init = await send('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: player });
      if (!init?.agentCapabilities?.promptCapabilities?.image && options.needsImages) throw new Error('当前 Antigravity CLI 未声明 ACP 图片能力');
    }
    return await Promise.race([run(send),stopped]);
  } finally {
    options.signal?.removeEventListener('abort',abort);
    clearTimeout(timer);
    if(stopTimer)clearTimeout(stopTimer);
    reader.close(); child.stdin.end(); await terminateCli(child);
  }
}
