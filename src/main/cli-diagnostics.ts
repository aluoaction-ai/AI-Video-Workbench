import { app } from 'electron';
import type { Cli } from '../shared';
import { appDataPath, data, writeJson } from './portable';
import { loginStatus, scanTools } from './tools';
import { discoverModels } from './engines';
import { quotas } from './usage';
import { withCliRpc } from './cli-rpc';

function issue(error: unknown) {
  const value = error as { message?: string; rpcCode?: number };
  const message = (value.message ?? 'CLI 请求失败').replace(/https?:\/\/\S+/g, '[URL]')
    .replace(/(?:sk-|AIza|ya29\.)[\w.-]+/g, '[凭据]').slice(0, 420);
  return { code: value.rpcCode, message };
}

async function probe<T>(call: () => Promise<T>) {
  try { return { result: await call() }; }
  catch (error) { return { error: issue(error) }; }
}

export async function probeCli() {
  const scan = await scanTools();
  const results = await Promise.all((['codex', 'antigravity'] satisfies Cli[]).map(async cli => {
    if (!scan[cli]?.ready) return { cli, tool: scan[cli], status: '未检测到可用 CLI' };
    const login = await probe(() => loginStatus(cli));
    if(cli==='antigravity')return {cli,version:scan[cli]?.version,path:scan[cli]?.path,login,
      rpc:{models:await probe(()=>discoverModels(cli)),quota:await probe(async()=>(await quotas(true)).find(item=>item.cli===cli))}};
    const rpc = await probe(() => withCliRpc(cli, async send => {
      const models = await probe(async () => {
        {
          const value = await send('model/list', { limit: 100, includeHidden: false });
          return { models: (value?.data ?? []).map((model: { id?: string; model?: string }) => model.model ?? model.id), nextCursor: value?.nextCursor };
        }
        const value = await send('session/new', { cwd: data, mcpServers: [] });
        return { models: (value?.models?.availableModels ?? []).map((model: { modelId?: string }) => model.modelId), currentModelId: value?.models?.currentModelId };
      });
      const quota = await probe(async () => {
        const value = await send('account/rateLimits/read');
        const windows = value?.rateLimits ?? value?.rateLimitsByLimitId?.codex;
        const window = (entry: Record<string, unknown> | undefined) => entry ? {
          usedPercent: entry.usedPercent, windowDurationMins: entry.windowDurationMins, resetsAt: entry.resetsAt,
        } : undefined;
        return { fields: Object.keys(value ?? {}), primary: window(windows?.primary), secondary: window(windows?.secondary) };
      });
      return { models, quota };
    }, { timeout: 18000 }));
    const tool = scan[cli]!;
    return { cli, version: tool.version, path: tool.path, login, rpc };
  }));
  writeJson(appDataPath('cli-probe.json'), { appVersion: app.getVersion(), time: new Date().toISOString(), results });
}
