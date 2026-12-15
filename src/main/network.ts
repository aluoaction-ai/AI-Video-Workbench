import { execFile } from 'node:child_process';
import { isIP } from 'node:net';
import { promisify } from 'node:util';
import { session } from 'electron';
import { fetch, ProxyAgent } from 'undici';
import type { MultiNetworkReport, NetworkNode, ToolEgressEntry } from '../network';
import { getConfig } from './config';

const execFileAsync = promisify(execFile);

const endpoints = [
  { url: 'https://www.cloudflare.com/cdn-cgi/trace', source: 'cloudflare' as const, parse: (text: string) => {
    const fields = Object.fromEntries(text.split(/\r?\n/).map(line => line.split('=', 2)));
    return { ip: fields.ip, country: fields.loc };
  } },
  { url: 'https://ipapi.co/json/', source: 'ipapi' as const, parse: (text: string) => {
    const data = JSON.parse(text);
    return { ip: data.ip, country: data.country_code };
  } },
];

export function proxyDispatcher(proxy: string) {
  if (!proxy) return undefined;
  const uri = new URL(proxy);
  const user = decodeURIComponent(uri.username), password = decodeURIComponent(uri.password);
  uri.username = uri.password = '';
  return new ProxyAgent({ uri: uri.href, token: user || password ? 'Basic ' + Buffer.from(user + ':' + password).toString('base64') : undefined });
}

export function isLoopback(url: URL) {
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  return host === 'localhost' || host === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) || /^::ffff:7f[0-9a-f]{2}:/.test(host);
}

export function networkClient(proxy = getConfig().proxy) {
  let dispatcher: ProxyAgent | undefined;
  const request: typeof globalThis.fetch = async (input, init) => {
    const address = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const agent = !proxy || isLoopback(address) ? undefined : dispatcher ??= proxyDispatcher(proxy);
    return fetch(input as Parameters<typeof fetch>[0], { ...init, dispatcher: agent } as Parameters<typeof fetch>[1]) as unknown as Promise<Response>;
  };
  return { fetch: request, close: async () => { await dispatcher?.destroy(); } };
}

let cached: { result: NetworkNode; proxy: string; time: number } | undefined;
let pending: { proxy: string; result: Promise<NetworkNode> } | undefined;

export async function lookupNetwork(proxy = '', request = fetch): Promise<NetworkNode> {
  let dispatcher: ProxyAgent | undefined;
  let timedOut = false;
  try {
    dispatcher = proxyDispatcher(proxy);
    for (const endpoint of endpoints) {
      const signal = AbortSignal.timeout(3400);
      try {
        const response = await request(endpoint.url, { dispatcher, signal, redirect: 'error', cache: 'no-store' });
        if (!response.ok || !response.body) { await response.body?.cancel(); continue; }
        const read = response.body.getReader();
        let size = 0;
        const chunks: Uint8Array[] = [];
        try {
          while (true) {
            const part = await read.read();
            if (part.done) break;
            size += part.value.byteLength;
            if (size > 16000) throw new Error('出口查询响应过大');
            chunks.push(part.value);
          }
        } finally { await read.cancel().catch(() => {}); }
        const value = endpoint.parse(Buffer.concat(chunks).toString('utf8'));
        if (typeof value.ip === 'string' && isIP(value.ip) && typeof value.country === 'string' && /^[A-Z]{2}$/.test(value.country)) {
          return { phase: 'ready', ip: value.ip, country: value.country, source: endpoint.source };
        }
      } catch { if (signal.aborted) timedOut = true; }
    }
    return { phase: timedOut ? 'timeout' : 'offline' };
  } catch { return { phase: 'offline' }; }
  finally { void dispatcher?.destroy(); }
}

export function networkNode(force: boolean) {
  const proxy = getConfig().proxy;
  if (!force && cached?.proxy === proxy && Date.now() - cached.time < 60000) return cached.result;
  if (pending?.proxy === proxy) return pending.result;
  const result = lookupNetwork(proxy).then(value => {
    if (pending?.result === result) { cached = { result: value, proxy, time: Date.now() }; pending = undefined; }
    return value;
  });
  pending = { proxy, result };
  return result;
}

// --- Multi-tool per-route egress detection (Codex / Antigravity / Gemini Web / Workbench) ---

async function detectSystemProxyUrl(): Promise<string> {
  if (process.platform === 'win32') {
    try {
      const { stdout } = await execFileAsync('reg.exe', [
        'query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
      ], { windowsHide: true, timeout: 1800 });
      const enabled = /ProxyEnable\s+REG_DWORD\s+0x1\b/i.test(stdout);
      const server = /ProxyServer\s+REG_SZ\s+([^\r\n]+)/i.exec(stdout)?.[1]?.trim() ?? '';
      if (enabled && server) {
        const picked = server.includes('=')
          ? (server.split(';').map(s => s.trim()).find(s => /^https?=/i.test(s))?.replace(/^https?=/i, '') ?? server.split(';')[0].split('=').pop() ?? '')
          : server;
        if (picked) {
          const url = new URL(/^https?:\/\//i.test(picked) ? picked : 'http://' + picked);
          return url.protocol + '//' + url.host;
        }
      }
      if (!enabled) return '';
    } catch { /* fallback to Electron resolveProxy */ }
  }
  try {
    const raw = await session.defaultSession.resolveProxy('https://chatgpt.com');
    const candidate = raw.split(';').map(part => part.trim()).find(part => /^(?:PROXY|HTTPS?)\s+/i.test(part));
    if (!candidate) return '';
    const formatted = candidate.replace(/^([^ ]+)\s+(.+)$/i, (_m, method, host) => (method.toUpperCase() === 'HTTPS' ? 'https://' : 'http://') + host.trim());
    const parsed = new URL(formatted);
    return parsed.protocol + '//' + parsed.host;
  } catch {
    return '';
  }
}

function inferCountryFromNodeName(name?: string): string | undefined {
  if (!name) return undefined;
  const rules: [RegExp, string][] = [
    [/美国|美西|美东|洛杉矶|硅谷|圣何塞|西雅图|纽约|芝加哥|达拉斯|\bUS\b|\bUSA\b/i, 'US'],
    [/日本|东京|大阪|埼玉|名古屋|\bJP\b|\bJPN\b/i, 'JP'],
    [/新加坡|狮城|\bSG\b|\bSGP\b/i, 'SG'],
    [/香港|\bHK\b|\bHKG\b/i, 'HK'],
    [/台湾|台北|台中|高雄|\bTW\b|\bTWN\b/i, 'TW'],
    [/韩国|首尔|春川|\bKR\b|\bKOR\b/i, 'KR'],
    [/英国|伦敦|\bUK\b|\bGB\b/i, 'GB'],
    [/德国|法兰克福|\bDE\b|\bGER\b/i, 'DE'],
    [/荷兰|阿姆斯特丹|\bNL\b/i, 'NL'],
    [/法国|巴黎|\bFR\b/i, 'FR'],
    [/加拿大|多伦多|温哥华|\bCA\b/i, 'CA'],
    [/澳洲|澳大利亚|悉尼|墨尔本|\bAU\b/i, 'AU'],
    [/直连|中国|国内|\bDIRECT\b|\bCN\b/i, 'CN'],
  ];
  for (const [rx, code] of rules) if (rx.test(name)) return code;
  return undefined;
}

type StabilizerStatus = {
  proxy_addr?: string; route_lines?:{id:string;node_country?:string}[];
  paused?: boolean;
  port_alive?: boolean;
  gpt_node?: string; gpt_ok?: boolean; gpt_ms?: number;
  gemini_node?: string; gemini_ok?: boolean; gemini_ms?: number;
  browser_node?: string; browser_ok?: boolean; browser_ms?: number;
};

async function readLocalStabilizer(): Promise<StabilizerStatus | null> {
  try {
    const res = await fetch('http://127.0.0.1:19092/api/status', { signal: AbortSignal.timeout(650), cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json() as StabilizerStatus;
    return data && typeof data === 'object' && ('gpt_node' in data || 'gemini_node' in data || 'proxy_addr' in data) ? data : null;
  } catch {
    return null;
  }
}

export async function stabilizerStatus() {
  const report=await readLocalStabilizer();
  const port=report?.proxy_addr?.match(/^(?:https?:\/\/)?(?:127\.0\.0\.1|localhost):(\d{1,5})\/?$/i)?.[1];
  if(!port||+port>65535||+port<1)return {label:'未检测到运行实例',connected:false};
  if(report?.paused||!report?.port_alive)return {label:report?.paused?'已暂停':'端口未就绪',connected:false};
  const cfg=getConfig();
  let globalPort='';
  try {
    const url=new URL(cfg.proxy);
    if(['127.0.0.1','localhost'].includes(url.hostname)&&url.protocol==='http:')globalPort=url.port||'80';
  }catch{/* no global proxy */}
  const match=(['codex','antigravity'] as const).filter(cli=>String(cfg.cliPorts?.[cli]||globalPort)===port);
  const label=match.length===2?'已接入':match.length===1?(match[0]==='codex'?'Codex':'Antigravity')+' 已接入':'已检测 · 待接入';
  return {port,label:label+' · '+port,connected:match.length===2};
}

async function probeTrace(url: string, proxy: string): Promise<{ phase: 'ready' | 'offline' | 'timeout'; ip?: string; country?: string; latencyMs?: number }> {
  let dispatcher: ProxyAgent | undefined;
  const started = Date.now();
  try {
    dispatcher = proxy ? proxyDispatcher(proxy) : undefined;
    const res = await fetch(url, { dispatcher, signal: AbortSignal.timeout(4200), redirect: 'follow', cache: 'no-store' });
    const text = await res.text();
    const latencyMs = Math.max(1, Date.now() - started);
    const ip = /^ip=(.*)$/m.exec(text)?.[1]?.trim() ?? '';
    const loc = /^loc=(.*)$/m.exec(text)?.[1]?.trim() ?? '';
    if (ip && isIP(ip) && /^[A-Z]{2}$/.test(loc)) {
      return { phase: 'ready', ip, country: loc, latencyMs };
    }
    return { phase: 'offline', latencyMs };
  } catch (err) {
    const timedOut = err instanceof Error && /timeout|abort/i.test(err.name + ' ' + err.message);
    return { phase: timedOut ? 'timeout' : 'offline' };
  } finally {
    void dispatcher?.destroy();
  }
}

async function probeReachable(url: string, proxy: string): Promise<{ ok: boolean; latencyMs?: number; timeout?: boolean }> {
  let dispatcher: ProxyAgent | undefined;
  const started = Date.now();
  try {
    dispatcher = proxy ? proxyDispatcher(proxy) : undefined;
    const res = await fetch(url, { dispatcher, signal: AbortSignal.timeout(4000), redirect: 'manual', cache: 'no-store' });
    await res.body?.cancel().catch(() => {});
    return { ok: res.status >= 200 && res.status < 400, latencyMs: Math.max(1, Date.now() - started) };
  } catch (err) {
    const timeout = err instanceof Error && /timeout|abort/i.test(err.name + ' ' + err.message);
    return { ok: false, timeout };
  } finally {
    void dispatcher?.destroy();
  }
}

function shortProxyLabel(proxy: string): string {
  if (!proxy) return '直连 / 系统路由';
  try { return new URL(proxy).host; } catch { return proxy; }
}

let cachedDetails: { report: MultiNetworkReport; key: string; time: number } | undefined;
let pendingDetails: { key: string; promise: Promise<MultiNetworkReport> } | undefined;

export async function networkDetails(force = false): Promise<MultiNetworkReport> {
  const cfg=getConfig(), ports=cfg.cliPorts;
  const wbProxy = cfg.proxy.trim();
  const sysProxy = await detectSystemProxyUrl();
  const cacheKey = wbProxy + '|' + sysProxy + JSON.stringify(ports);
  if (!force && cachedDetails?.key === cacheKey && Date.now() - cachedDetails.time < 45000) {
    return cachedDetails.report;
  }
  if (pendingDetails?.key === cacheKey) return pendingDetails.promise;

  const promise = (async (): Promise<MultiNetworkReport> => {
    const stab = await readLocalStabilizer();
    const stabActive = Boolean(stab && !stab.paused && stab.port_alive !== false);
    const stabProxy = stabActive && stab?.proxy_addr ? (/^https?:\/\//i.test(stab.proxy_addr) ? stab.proxy_addr : 'http://' + stab.proxy_addr) : '';

    const cliProxy = ports?.codex?'http://127.0.0.1:'+ports.codex:wbProxy;
    const agyProxy = ports?.antigravity?'http://127.0.0.1:'+ports.antigravity:wbProxy;
    const usesRouter=(proxy:string)=>!!stabProxy && shortProxyLabel(stabProxy)===shortProxyLabel(proxy);
    const browserProxy = sysProxy || stabProxy || wbProxy;
    const defaultProxy = wbProxy || sysProxy || stabProxy;

    const [codexTrace, browserTrace, defaultTrace, googlePing] = await Promise.all([
      probeTrace('https://chatgpt.com/cdn-cgi/trace', cliProxy),
      probeTrace('https://www.cloudflare.com/cdn-cgi/trace', browserProxy),
      defaultProxy === browserProxy ? Promise.resolve(null) : probeTrace('https://www.cloudflare.com/cdn-cgi/trace', defaultProxy),
      probeReachable('https://www.google.com/generate_204', agyProxy),
    ]);
    const effectiveDefault = defaultTrace ?? browserTrace;

    // 1. Codex CLI
    const gptNode = usesRouter(cliProxy) ? stab?.gpt_node?.trim() : undefined;
    const codexCountry = codexTrace.country ?? inferCountryFromNodeName(gptNode);
    const codexEntry: ToolEgressEntry = {
      id: 'codex',
      label: 'Codex CLI',
      targetHint: 'OpenAI / codex.exe',
      phase: codexTrace.phase === 'ready' ? 'ready' : (usesRouter(cliProxy) && stab?.gpt_ok ? 'ready' : codexTrace.phase),
      country: codexCountry,
      ip: codexTrace.ip,
      nodeName: gptNode,
      latencyMs: (usesRouter(cliProxy) && typeof stab?.gpt_ms === 'number' && stab.gpt_ms > 0 ? stab.gpt_ms : codexTrace.latencyMs),
      proxyUsed: shortProxyLabel(cliProxy),
      source: gptNode && codexTrace.phase === 'ready' ? 'stabilizer+probe' : gptNode ? 'stabilizer' : 'probe',
    };

    // 2. Antigravity CLI (Google AI / Gemini-Direct)
    const gemNode = usesRouter(agyProxy) ? stab?.gemini_node?.trim() : undefined;
    const broNode = stabActive ? stab?.browser_node?.trim() : undefined;
    const gemInferred = inferCountryFromNodeName(gemNode) ?? (usesRouter(agyProxy)?stab?.route_lines?.find(l=>l.id==='Gemini-Direct')?.node_country:undefined);
    // A browser trace cannot establish the egress IP for an AGY-specific route.
    const agyTrace=usesRouter(agyProxy)?undefined:(agyProxy===browserProxy?browserTrace:agyProxy===defaultProxy?effectiveDefault:await probeTrace('https://www.cloudflare.com/cdn-cgi/trace',agyProxy));
    const agyCountry = gemInferred ?? agyTrace?.country;
    const agyReady = (usesRouter(agyProxy) && stab?.gemini_ok) || googlePing.ok;
    const agyEntry: ToolEgressEntry = {
      id: 'antigravity',
      label: 'Antigravity CLI',
      targetHint: usesRouter(agyProxy)?'稳定器线路 · 目标探测':'代理通用 IP · 非目标 IP',
      phase: agyReady ? 'ready' : (googlePing.timeout ? 'timeout' : 'offline'),
      country: agyCountry,
      ip: agyTrace?.ip,
      nodeName: gemNode,
      latencyMs: (usesRouter(agyProxy) && typeof stab?.gemini_ms === 'number' && stab.gemini_ms > 0 ? stab.gemini_ms : googlePing.latencyMs),
      proxyUsed: shortProxyLabel(agyProxy),
      source: gemNode && googlePing.ok ? 'stabilizer+probe' : gemNode ? 'stabilizer' : 'probe',
    };

    // 3. Gemini Web Companion (Chrome)
    const browserInferred = inferCountryFromNodeName(broNode);
    const geminiWebEntry: ToolEgressEntry = {
      id: 'gemini_web',
      label: 'Gemini 网页',
      targetHint: '安全 Chrome 伴生窗',
      phase: browserTrace.phase === 'ready' ? 'ready' : (stabActive && stab?.browser_ok ? 'ready' : browserTrace.phase),
      country: browserTrace.country ?? browserInferred,
      ip: browserTrace.ip,
      nodeName: broNode,
      latencyMs: (stabActive && typeof stab?.browser_ms === 'number' && stab.browser_ms > 0 ? stab.browser_ms : browserTrace.latencyMs),
      proxyUsed: shortProxyLabel(browserProxy),
      source: broNode && browserTrace.phase === 'ready' ? 'stabilizer+probe' : broNode ? 'stabilizer' : 'probe',
    };

    // 4. Workbench Default / MCP
    const workbenchEntry: ToolEgressEntry = {
      id: 'workbench',
      label: '工作台默认',
      targetHint: '常规链路 / MCP',
      phase: effectiveDefault.phase,
      country: effectiveDefault.country,
      ip: effectiveDefault.ip,
      latencyMs: effectiveDefault.latencyMs,
      proxyUsed: shortProxyLabel(defaultProxy),
      source: 'probe',
    };

    const tools = [codexEntry, agyEntry, geminiWebEntry, workbenchEntry];
    const pair=tools.slice(0,2);
    const readyCountries = new Set(pair.filter(t => t.phase === 'ready' && t.country).map(t => t.country!));
    const readyIps = new Set(pair.filter(t => t.phase === 'ready' && t.ip).map(t => t.ip!));
    const splitDetected = readyCountries.size >= 2 || readyIps.size >= 2 || cliProxy!==agyProxy || Boolean(gemNode && gptNode && gemNode!==gptNode);

    const primary: NetworkNode = effectiveDefault.phase === 'ready' && effectiveDefault.ip && effectiveDefault.country
      ? { phase: 'ready', ip: effectiveDefault.ip, country: effectiveDefault.country, source: 'cloudflare' }
      : { phase: effectiveDefault.phase === 'timeout' ? 'timeout' : 'offline' };

    const report: MultiNetworkReport = {
      primary,
      systemProxy: sysProxy,
      workbenchProxy: wbProxy,
      stabilizerActive: stabActive,
      stabilizerPort: stab?.proxy_addr,
      tools,
      checkedAt: Date.now(),
      splitDetected,
    };
    cachedDetails = { report, key: cacheKey, time: Date.now() };
    cached = { result: primary, proxy: wbProxy, time: Date.now() };
    return report;
  })().finally(() => {
    if (pendingDetails?.key === cacheKey) pendingDetails = undefined;
  });

  pendingDetails = { key: cacheKey, promise };
  return promise;
}
