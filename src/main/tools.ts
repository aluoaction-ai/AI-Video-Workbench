import { createHash, randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import path from 'node:path';
import { fetch, ProxyAgent } from 'undici';
import yauzl from 'yauzl';
import { shell } from 'electron';
import { cancelAntigravityLogin, runAntigravityLogin } from './antigravity-login';
import { detectChrome, chromeInfo } from './chrome';
import { sources, type AntigravityPrompt, type Cli, type Component, type InstallLog, type Scan, type ToolInfo } from '../shared';
import { errorText, getConfig, httpUrl, updateConfig } from './config';
import { data, managed, profiles, readJson, temp, toolRoot, within } from './portable';
import { adoptNativeCodex, activeAccount, accountBusy, accountRuntime, accountScope, completeAccountLogin, isCliAuthFailure, noteAccountAuthorization, setActiveAccount, withAccount } from './account-vault';

type Log = (entry: InstallLog) => void;
type Invocation = { command: string; prefix: string[] };
const codexPackage = '@openai/codex';
const nodeRoot = () => managed(toolRoot, 'node');
const cliRoot = () => managed(toolRoot, 'cli');
const profilesRoot = () => managed(profiles, 'home');
const codexHome = () => managed(profiles, 'codex');
const codexKeyHome = () => managed(profiles, 'codex-api');
const agyHome = () => managed(profiles, 'antigravity');
export const agyBin = () => managed(cliRoot(), 'agy');
const systemPath = process.env.PATH ?? process.env.Path ?? '';
const programFiles = process.env.ProgramW6432 ?? process.env.ProgramFiles;
const npmGlobal = process.env.APPDATA && path.join(process.env.APPDATA, 'npm');
const commonNode = [programFiles && path.join(programFiles, 'nodejs'),
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'nodejs'), process.env.NVM_SYMLINK]
  .filter((entry): entry is string => !!entry);
const commandExtension = /\.(exe|com|cmd|bat|[cm]?js)$/i;
const scanCache: Scan = { node: null, chrome: null, antigravity: null, codex: null };

export function privateEnv(node?: string, cli?: Cli, extra: Record<string, string> = {}, auth = true): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of ['SystemRoot', 'windir', 'SystemDrive', 'COMSPEC', 'PATHEXT', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS',
    'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432', 'LANG', 'USERNAME', 'USERDOMAIN', 'OS']) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  const account=cli?accountRuntime(cli):undefined;
  const home = cli === 'antigravity' ? account?.profile??agyHome() : account?.entry?.kind==='file'&&account.profile?account.profile:profilesRoot();
  const codexProfile=cli==='codex' ? account?.profile??codexHome() : codexHome();
  const appdata = managed(home, 'AppData', 'Roaming');
  const local = managed(home, 'AppData', 'Local');
  const cache = managed(toolRoot, 'npm-cache');
  const processTemp=account?.entry?.kind==='file'?managed(home,'tmp'):temp;
  for (const dir of [appdata, local, cache, codexProfile, cliRoot(),processTemp]) fs.mkdirSync(dir, { recursive: true });
  Object.assign(env, extra, {
    PATH: [node && path.dirname(node), cliRoot(), systemPath].filter(Boolean).join(path.delimiter),
    HOME: home, USERPROFILE: home, HOMEDRIVE: path.parse(home).root.slice(0, -1), HOMEPATH: home.slice(path.parse(home).root.length - 1),
    APPDATA: appdata, LOCALAPPDATA: local, TEMP: processTemp, TMP: processTemp, TMPDIR: processTemp,
    XDG_CONFIG_HOME: managed(home, 'config'), XDG_CACHE_HOME: managed(home, 'cache'), XDG_DATA_HOME: managed(home, 'share'),
    CODEX_HOME: codexProfile,
    npm_config_cache: cache, npm_config_prefix: cliRoot(), npm_config_registry: sources(getConfig()).npmUrl,
    npm_config_userconfig: managed(home, '.npmrc'), npm_config_globalconfig: managed(home, 'npm-globalrc'),
    NO_COLOR: '1', FORCE_COLOR: '0',
  });
  const config = getConfig();
  const port=cli&&config.cliPorts?.[cli];
  const proxy=port?'http://127.0.0.1:'+port:config.proxy;
  if (proxy) Object.assign(env, {
    HTTP_PROXY: proxy, HTTPS_PROXY: proxy, ALL_PROXY: proxy, http_proxy: proxy, https_proxy: proxy,
    NO_PROXY: 'localhost,127.0.0.1,::1', no_proxy: 'localhost,127.0.0.1,::1',
  });
  if (cli==='antigravity') {
    env.AGY_CLI_DISABLE_AUTO_UPDATE='1';
    if(account?.entry?.kind==='file') {
      env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE='1';
      env.ANTIGRAVITY_CREDENTIAL_SCOPE='workbench-'+account.entry.id;
    }
  }
  if(cli==='codex'&&account?.entry?.kind==='shared')env.CODEX_HOME=nativeCodexHome();
  const key=account?.entry ? account.key : cli?config.cliKeys[cli]:undefined;
  if (auth && cli && key) env[cli === 'antigravity' ? 'GEMINI_API_KEY' : 'OPENAI_API_KEY'] = key;
  return env;
}

function nativeCodexHome() {
  const folder=process.env.CODEX_HOME|| (process.env.USERPROFILE && path.join(process.env.USERPROFILE,'.codex'));
  if(!folder||!path.isAbsolute(folder)||!fs.statSync(folder,{throwIfNoEntry:false})?.isDirectory())
    throw Error('请先在本机 Codex 中登录，或选择工作台独立账号');
  return folder;
}
export function codexFlags(shared=accountRuntime('codex')?.entry?.kind==='shared') {
  if(!shared)return ['-c','cli_auth_credentials_store="file"'];
  const dir=managed(profiles,'codex-follow');
  fs.mkdirSync(dir,{recursive:true});
  return ['-c','sqlite_home='+JSON.stringify(dir),'-c','log_dir='+JSON.stringify(dir),
    '-c','history.persistence="none"','-c','model_provider="openai"'];
}
export async function followNativeIfLoggedIn() {
  const active=activeAccount('codex');
  if(active && (active.kind==='shared'||active.hasKey||active.label!=='从本机导入'))return;
  const env=privateEnv(undefined,undefined,{},false);
  env.CODEX_HOME=nativeCodexHome();
  const {invocation}=await activeCli('codex');
  const result=await runProcess(invocation,[...codexFlags(true),'login','status'],{env,timeout:7000});
  if(!result.code && /logged in using chatgpt/i.test(result.stdout+result.stderr))adoptNativeCodex();
}

export async function terminateCli(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  const system = process.env.SystemRoot || process.env.windir;
  if (process.platform !== 'win32' || !system || !path.isAbsolute(system)) {
    child.kill();
    return;
  }
  await new Promise<void>(resolve => {
    const cleanup = spawn(path.join(system,'System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
    function done() {
      clearTimeout(timeout);
      if (child.exitCode === null && child.signalCode === null) child.kill();
      resolve();
    }
    const timeout = setTimeout(()=>{cleanup.kill();done();},800);
    cleanup.once('error',done);
    cleanup.once('exit',done);
  });
}

export function runProcess(invocation: Invocation, args: string[], options: {
  env?: Record<string, string>; timeout?: number; cwd?: string; input?: string; onLine?: (text: string) => void;
  stdoutLine?: (text:string, closeInput:()=>void)=>void; stderrLine?: (text:string)=>void; keepInputOpen?: boolean; signal?:AbortSignal;
} = {}) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
    options.signal?.throwIfAborted();
    const child = spawn(invocation.command, [...invocation.prefix, ...args], {
      cwd: options.cwd ?? data, env: options.env ?? privateEnv(), windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '';
    const handlers = (stream: NodeJS.ReadableStream, add: (text: string) => void, listener?: (text:string)=>void) => {
      let pending = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk: string) => {
        add(chunk);
        if (listener) {
          const lines = (pending + chunk).split(/[\r\n]+/);
          pending = lines.pop()!.slice(-(options.stdoutLine?1_000_000:16000));
          for (const line of lines) if (line) listener(line);
        }
      });
      child.once('close', () => { if (pending) listener?.(pending); });
    };
    const closeInput=()=>{ if(!child.stdin.writableEnded)child.stdin.end(); };
    handlers(child.stdout, text => { stdout = (stdout + text).slice(-8_000_000); },
      options.stdoutLine ? line=>options.stdoutLine!(line,closeInput) : options.onLine);
    handlers(child.stderr, text => { stderr = (stderr + text).slice(-2_000_000); },options.stderrLine??options.onLine);
    child.stdin.on('error', () => {});
    if (options.keepInputOpen) { if (options.input) child.stdin.write(options.input); }
    else child.stdin.end(options.input);
    let stopping=false;
    function stop(reason:string) {
      if (stopping) return;
      stopping=true;
      void terminateCli(child).finally(()=>{child.stdin.destroy();reject(new Error(reason));});
    }
    const timer = setTimeout(() => stop('子进程运行超时'), options.timeout ?? 25000);
    const abort=()=>stop('生成已停止');
    options.signal?.addEventListener('abort',abort,{once:true});
    if(options.signal?.aborted)abort();
    child.once('error', error => { clearTimeout(timer); options.signal?.removeEventListener('abort',abort); reject(error); });
    child.once('close', code => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort',abort);
      if (!stopping) resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}
const isFile = (file: string) => {
  try { return fs.statSync(file).isFile(); } catch { return false; }
};
const dirs = (value: string) => value.split(path.delimiter).map(dir => dir.trim().replace(/^"|"$/g, ''))
  .filter(dir => dir && path.isAbsolute(dir));
function candidates(name: string, directories: string[]) {
  const names = commandExtension.test(name) ? [name] : [name + '.exe', name + '.cmd', name + '.js', name];
  return [...new Set(directories.flatMap(dir => names.map(name => path.join(dir, name))))].filter(isFile);
}
function cliInvocation(kind: Cli, file: string, node: string | undefined): Invocation {
  if (/\.(exe|com)$/i.test(file)) return { command: file, prefix: [] };
  if (/\.[cm]?js$/i.test(file) && node) return { command: node, prefix: [file] };
  const base = path.dirname(file);
  if (kind === 'antigravity') throw new Error('请选择 agy.exe');
  const npmPackage = path.join(base, 'node_modules', ...codexPackage.split('/'));
  if (kind === 'codex') {
    const standalone = [
      path.join(base, 'codex', 'codex.exe'),
      path.join(npmPackage, 'node_modules', '@openai', 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe'),
      path.join(base, 'node_modules', '@openai', 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe'),
    ].find(isFile);
    if (standalone) return { command: standalone, prefix: [] };
  }
  if (!node) throw new Error('此 CLI 入口需要 Node.js 20+');
  const descriptor = readJson<{ bin?: string | Record<string, string> }>(path.join(npmPackage, 'package.json'), {});
  const binary = typeof descriptor.bin === 'string' ? descriptor.bin : descriptor.bin?.[kind];
  if (!binary || !isFile(path.resolve(npmPackage, binary))) throw new Error('请选择对应的 CLI .exe、npm shim 或 JavaScript 入口');
  return { command: node, prefix: [path.resolve(npmPackage, binary)] };
}
function npmEntry(node: string, program: 'npm' | 'npx' = 'npm') {
  for (const root of [path.dirname(node), ...dirs(systemPath)]) {
    const file = path.join(root, 'node_modules', 'npm', 'bin', program + '-cli.js');
    if (isFile(file)) return file;
  }
  return undefined;
}
async function version(invocation: Invocation, node?: string, cli?:Cli) {
  const result = await runProcess(invocation, ['--version'], { env: privateEnv(node,cli), timeout: 8500 });
  if (result.code) throw new Error('版本检测失败');
  const version = (result.stdout + '\n' + result.stderr).match(/\bv?(\d+\.\d+\.\d+(?:-[\w.\-]+)?)/i)?.[1];
  if (!version) throw new Error('无法读取版本');
  return version;
}
async function nodeInfo(file: string): Promise<ToolInfo> {
  if (!/\.exe$/i.test(file)) throw new Error('请选择 node.exe');
  const detected = await version({ command: file, prefix: [] });
  const npm = npmEntry(file);
  if (npm) {
    try {
      const npmVersion = await version({ command: file, prefix: [npm] }, file);
      return { path: file, version: detected, ready: Number(detected.split('.')[0]) >= 20,
        builtin: within(nodeRoot(), file), npm: npmVersion };
    } catch { /* display Node without a usable npm */ }
  }
  return { path: file, version: detected, ready: false, builtin: within(nodeRoot(), file) };
}
async function cliInfo(kind: Cli, file: string, node?: string): Promise<ToolInfo> {
  return { path: file, version: await version(cliInvocation(kind, file, node), node, kind), ready: true, builtin: within(cliRoot(), file) };
}
async function first(cases: string[], probe: (file: string) => Promise<ToolInfo>) {
  let incompatible = null;
  for (const file of new Set(cases.filter(file => file && isFile(file)))) {
    try {
      const result = await probe(file);
      if (result.ready) return result;
      incompatible ??= result;
    } catch { /* a stale shim must not block another install */ }
  }
  return incompatible;
}
let scanning: Promise<Scan> | undefined;
export function scanTools() {
  if (scanning) return scanning;
  scanning = (async () => {
    const config = getConfig();
    const node = await first([config.tools.node, ...candidates('node.exe', [...dirs(systemPath), ...commonNode, nodeRoot()])], nodeInfo);
    const runtime = node?.ready ? node.path : undefined;
    let globalPrefix = '';
    const npm = runtime && npmEntry(runtime);
    if (npm && runtime) {
      try {
        const env = privateEnv(runtime);
        delete env.npm_config_prefix;
        const result = await runProcess({ command: runtime, prefix: [npm] }, ['prefix', '-g'], {
          env, timeout: 5000,
        });
        globalPrefix = result.stdout.trim();
      } catch { /* PATH and the common prefix are still checked */ }
    }
    const cliDirs = [...dirs(systemPath), ...[npmGlobal, globalPrefix, cliRoot()].filter((dir): dir is string => !!dir && path.isAbsolute(dir))];
    const preferred=(cli:Cli)=>config.tools[cli]&&!within(cliRoot(),config.tools[cli])?[config.tools[cli]]:[];
    const agy = [...preferred('antigravity'),
      ...(process.env.LOCALAPPDATA ? [path.join(process.env.LOCALAPPDATA,'agy','bin','agy.exe')] : []),
      ...candidates('agy.exe',dirs(systemPath)),config.tools.antigravity,path.join(agyBin(),'agy.exe')];
    const desktopBin=process.env.LOCALAPPDATA&&path.join(process.env.LOCALAPPDATA,'OpenAI','Codex','bin');
    let desktop:string[]=[];
    if(desktopBin)try{
      desktop=fs.readdirSync(desktopBin,{withFileTypes:true})
        .filter(item=>item.isDirectory()&&/^[a-f0-9]{12,64}$/i.test(item.name))
        .map(item=>path.join(desktopBin,item.name,'codex.exe')).filter(isFile)
        .sort((a,b)=>fs.statSync(b).mtimeMs-fs.statSync(a).mtimeMs);
    }catch{/* Desktop is optional */}
    const [antigravity,codex,chrome]=await Promise.all([
      first(agy,file=>cliInfo('antigravity',file,runtime)),
      first([...preferred('codex'),...desktop,...candidates('codex',cliDirs.filter(dir=>dir!==cliRoot())),config.tools.codex,...candidates('codex',[cliRoot()])],file=>cliInfo('codex',file,runtime)),
      detectChrome(config.tools.chrome),
    ]);
    Object.assign(scanCache,{node,antigravity,codex,chrome});
    return { ...scanCache };
  })().finally(() => { scanning = undefined; });
  return scanning;
}
export async function linkTool(kind: Component, file: string) {
  if (!path.isAbsolute(file) || !isFile(file)) throw new Error('请选择有效的可执行文件');
  const found = kind === 'node' ? await nodeInfo(file) : kind === 'chrome' ? await chromeInfo(file) : await cliInfo(kind, file, scanCache.node?.ready ? scanCache.node.path : undefined);
  if (!found.ready) throw new Error('需要兼容的 Node.js 20+ 和 npm');
  updateConfig({ tools: { ...getConfig().tools, [kind]: file } });
  scanCache[kind] = found;
  return { ...scanCache };
}
export async function activeCli(kind: Cli) {
  if (!scanCache[kind]?.ready || !isFile(scanCache[kind]!.path)) await scanTools();
  const file = scanCache[kind]?.path;
  if (!file) throw new Error('请先安装或链接 ' + (kind === 'codex' ? 'Codex CLI' : 'Antigravity CLI'));
  const node = scanCache.node?.ready ? scanCache.node.path : undefined;
  return { invocation: cliInvocation(kind, file, node), node, file };
}
export function resolveStdio(command: string, args: string[], extra: Record<string, string>) {
  const node = scanCache.node?.ready ? scanCache.node.path : undefined;
  const env = privateEnv(node, undefined, extra);
  const name = path.basename(command).toLowerCase().replace(/\.(exe|cmd|bat)$/i, '');
  if (['npm', 'npx'].includes(name)) {
    const entry = node && npmEntry(node, name as 'npm' | 'npx');
    if (!node || !entry) throw new Error('此 MCP 启动命令需要先链接 Node.js 和 npm');
    return { command: node, args: [entry, ...args], env };
  }
  if (name === 'node' && !path.isAbsolute(command)) {
    if (!node) throw new Error('请先链接 Node.js');
    return { command: node, args, env };
  }
  const file = path.isAbsolute(command) && isFile(command) ? command : candidates(command, dirs(env.PATH))[0];
  if (!file) throw new Error('找不到 Stdio 可执行文件');
  if (/\.[cm]?js$/i.test(file) && node) return { command: node, args: [file, ...args], env };
  if (!/\.(exe|com)$/i.test(file)) throw new Error('Stdio 请使用 .exe、Node 脚本或 npx 命令');
  return { command: file, args, env };
}

function downloadClient() {
  const proxy = getConfig().proxy;
  return proxy ? new ProxyAgent(httpUrl(proxy, true).href) : undefined;
}
function nodeBase() {
  const link = httpUrl(sources(getConfig()).nodeUrl);
  if (link.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(link.hostname)) throw new Error('Node 下载源需要 HTTPS');
  link.pathname = link.pathname.replace(/\/?$/, '/');
  return link;
}
async function releases(base: URL, dispatcher: ProxyAgent | undefined) {
  const result = await fetch(new URL('index.json', base), { dispatcher, signal: AbortSignal.timeout(35000) });
  if (!result.ok) throw new Error('读取 Node 版本列表失败 (HTTP ' + result.status + ')');
  const rows = await result.json() as { version: string; lts: string | false; files: string[] }[];
  const row = rows.find(row => row.lts && /^v(2[02468]|[3-9][0-9])\.\d+\.\d+$/.test(row.version) && row.files.includes('win-x64-zip'));
  if (!row) throw new Error('镜像没有兼容的 Windows x64 LTS 发行包');
  return row.version;
}
async function unpack(zipFile: string, to: string, prefix: string) {
  const zip = await yauzl.openPromise(zipFile, { lazyEntries: true, validateEntrySizes: true, strictFileNames: true });
  let size = 0, count = 0;
  try {
    for await (const item of zip.eachEntry()) {
      if (!item.fileName.startsWith(prefix + '/') || count++ > 30000) throw new Error('Node ZIP 目录结构无效');
      const filename = item.fileName.slice(prefix.length + 1);
      if (!filename) continue;
      const mode = (item.externalFileAttributes >>> 16) & 0xf000;
      if (mode === 0xa000 || filename.split('/').some(part => part === '..' || part.includes(':'))) throw new Error('Node ZIP 包含无效路径');
      const out = managed(to, filename);
      if (filename.endsWith('/')) { fs.mkdirSync(out, { recursive: true }); continue; }
      size += item.uncompressedSize;
      if (size > 300 * 1024 * 1024) throw new Error('Node ZIP 解压大小超过限制');
      fs.mkdirSync(path.dirname(out), { recursive: true });
      const stream = await zip.openReadStreamPromise(item);
      await pipeline(stream, fs.createWriteStream(out, { flags: 'wx' }));
    }
  } finally { zip.close(); }
}
async function installNode(log: Log) {
  const group = 'node';
  const dispatcher = downloadClient();
  const base = nodeBase();
  const staging = managed(toolRoot, '.node-' + randomUUID());
  fs.mkdirSync(staging);
  try {
    const version = await releases(base, dispatcher);
    const prefix = 'node-' + version + '-win-x64';
    const archive = prefix + '.zip';
    const manifest = await fetch(new URL(version + '/SHASUMS256.txt', base), { dispatcher, signal: AbortSignal.timeout(35000) });
    if (!manifest.ok) throw new Error('无法读取 Node 校验清单');
    const expected = (await manifest.text()).split(/\r?\n/).map(line => line.trim().split(/\s+/))
      .find(([, filename]) => filename === archive)?.[0];
    if (!expected || !/^[a-f0-9]{64}$/i.test(expected)) throw new Error('校验清单缺少 SHA-256');
    log({ group, text: '下载 ' + archive, percent: 0 });
    const remote = await fetch(new URL(version + '/' + archive, base), { dispatcher, signal: AbortSignal.timeout(240000) });
    if (!remote.ok || !remote.body) throw new Error('下载失败 (HTTP ' + remote.status + ')');
    const total = Number(remote.headers.get('content-length'));
    let bytes = 0, notified = -2;
    const digest = createHash('sha256');
    const zipper = managed(staging, archive);
    await pipeline(Readable.fromWeb(remote.body as never), new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > 120 * 1024 * 1024) { callback(new Error('下载文件超过 120 MiB')); return; }
        digest.update(chunk);
        const percent = total ? Math.floor(bytes * 100 / total) : undefined;
        const progress = percent ?? Math.floor(bytes / (1024 * 1024));
        if (progress >= notified + 2) {
          notified = progress;
          log({ group, text: '已下载 ' + (bytes / (1024 * 1024)).toFixed(1) + ' MiB', percent });
        }
        callback(null, chunk);
      },
    }), fs.createWriteStream(zipper));
    if (digest.digest('hex').toLowerCase() !== expected.toLowerCase()) throw new Error('Node 下载 SHA-256 校验失败');
    log({ group, text: 'SHA-256 校验通过，正在解压', percent: 100 });
    const extracted = managed(staging, 'extracted');
    fs.mkdirSync(extracted);
    await unpack(zipper, extracted, prefix);
    const verified = await nodeInfo(managed(extracted, 'node.exe'));
    if (!verified.ready) throw new Error('新安装的 Node 或 npm 版本验证失败');
    const destination = nodeRoot();
    const backup = managed(toolRoot, '.previous-node-' + randomUUID());
    if (fs.existsSync(destination)) fs.renameSync(destination, backup);
    try { fs.renameSync(extracted, destination); }
    catch (error) {
      if (fs.existsSync(backup)) fs.renameSync(backup, destination);
      throw error;
    }
    fs.rmSync(backup, { recursive: true, force: true });
    await linkTool('node', managed(destination, 'node.exe'));
    log({ group, text: '便携 Node ' + version + ' 已就绪', percent: 100 });
  } finally {
    await dispatcher?.close();
    fs.rmSync(staging, { recursive: true, force: true });
  }
}
function updateEnv(env:Record<string,string>){
  const port=getConfig().cliPorts?.update;
  if(port)for(const key of ['HTTPS_PROXY','HTTP_PROXY','ALL_PROXY','http_proxy','https_proxy'])env[key]='http://127.0.0.1:'+port;
  return env;
}
async function npmRun(args: string[], onLine?: (text: string) => void) {
  const scan = await scanTools();
  const node = scan.node?.ready && scan.node.path;
  const npm = node && npmEntry(node);
  if (!node || !npm) throw new Error('请先链接或安装 Node.js 20+ 和 npm');
  const registry = httpUrl(sources(getConfig()).npmUrl).href;
  const result = await runProcess({ command: node, prefix: [npm] }, [
    ...args, '--registry', registry, '--prefix', cliRoot(), '--no-audit', '--no-fund',
  ], { env: updateEnv(privateEnv(node)), timeout: 420000, onLine });
  if (result.code) throw new Error(errorText(result.stderr || result.stdout || 'npm 退出代码 ' + result.code));
  return result.stdout.trim();
}
async function installAgy(log: Log) {
  if(process.platform!=='win32'||!process.env.SystemRoot)throw new Error('官方一键安装当前仅用于 Windows');
  const exe=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const target=agyBin();
  const file=managed(temp,'agy-official-install.ps1');
  const env=updateEnv(privateEnv(undefined,undefined,{WORKBENCH_AGY_DEST:target,WORKBENCH_AGY_SCRIPT:file},false));
  const script = [
    "$ErrorActionPreference='Stop'",
    "if($env:HTTPS_PROXY){$PSDefaultParameterValues['Invoke-WebRequest:Proxy']=$env:HTTPS_PROXY;$PSDefaultParameterValues['Invoke-RestMethod:Proxy']=$env:HTTPS_PROXY}",
    "$request=@{Uri='https://antigravity.google/cli/install.ps1';OutFile=$env:WORKBENCH_AGY_SCRIPT;UseBasicParsing=$true}",
    "Invoke-WebRequest @request",
    "& $env:WORKBENCH_AGY_SCRIPT --dir $env:WORKBENCH_AGY_DEST --skip-path --skip-aliases",
    "if($LASTEXITCODE){exit $LASTEXITCODE}",
  ].join('; ');
  try {
    const result=await runProcess({command:exe,prefix:[]},['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],
      {env,timeout:300000,onLine:text=>log({group:'antigravity',text:errorText(text)})});
    if(result.code)throw new Error(errorText(result.stderr||result.stdout));
    await linkTool('antigravity',managed(target,'agy.exe'));
  } finally {fs.rmSync(file,{force:true});}
}
let maintaining = false;
export async function maintain(kind: Component, action: 'install' | 'check' | 'remove', log: Log) {
  if (maintaining) throw new Error('另一个环境维护操作正在进行');
  maintaining = true;
  try {
    const current = (await scanTools())[kind];
    if (kind === 'chrome') { await shell.openExternal('https://www.google.com/chrome/'); return scanTools(); }
    if (kind === 'antigravity') {
      if(action==='remove') {
        const owned=managed(agyBin(),'agy.exe');
        fs.rmSync(owned,{force:true});
        const config=getConfig();
        if(config.tools.antigravity===owned)updateConfig({tools:{...config.tools,antigravity:''}});
      } else if(action==='install') await installAgy(log);
      else log({group:kind,text:'当前版本 '+(current?.version??'未安装')+' · 官方独立更新机制'});
      return scanTools();
    }
    if (action === 'check') {
      let latest;
      if (kind === 'node') {
        const dispatcher = downloadClient();
        try { latest = await releases(nodeBase(), dispatcher); } finally { await dispatcher?.close(); }
      } else latest = await npmRun(['view', codexPackage + '@latest', 'version']);
      log({ group: kind, text: '当前 ' + (current?.version ?? '未安装') + ' · 源上的最新版本 ' + latest });
    } else if (action === 'remove') {
      if (kind === 'node') fs.rmSync(nodeRoot(), { recursive: true, force: true });
      else await npmRun(['uninstall', codexPackage, '--global'], line => log({ group: kind, text: errorText(line) }));
      const config = getConfig();
      if (config.tools[kind] && within(kind === 'node' ? nodeRoot() : cliRoot(), config.tools[kind])) {
        updateConfig({ tools: { ...config.tools, [kind]: '' } });
      }
      log({ group: kind, text: '内置版本已卸载' });
    } else if (kind === 'node') await installNode(log);
    else {
      log({ group: kind, text: '正在安装 ' + codexPackage });
      await npmRun(['install', codexPackage+'@latest', '--global', '--loglevel', 'info'], line => log({ group: kind, text: errorText(line) }));
      const file = candidates(kind, [cliRoot()])[0];
      if (!file) throw new Error('安装完成，但未找到 CLI 命令入口');
      await linkTool(kind, file);
      log({ group: kind, text: '已就绪并关联到工作台' });
    }
    return scanTools();
  } finally { maintaining = false; }
}

export async function loginStatus(kind: Cli, id?:string):Promise<string> {
  if(!id&&!accountRuntime(kind)&&accountScope(kind)==='inactive')return '未激活账号，请手动选择或登录';
  return withAccount(kind,()=>loginStatusInProfile(kind),{id,mode:'probe'});
}
async function loginStatusInProfile(kind:Cli) {
  const { invocation, node } = await activeCli(kind);
  const context=accountRuntime(kind);
  const key=context?.entry?context.key:getConfig().cliKeys[kind];
  if (key) return '已配置 API Key（尚未验证）';
  if (kind === 'antigravity') {
    const result=await runProcess(invocation,['usage','--json'],{env:privateEnv(node,kind),timeout:15000});
    try {
      if(!result.code&&JSON.parse(result.stdout).status==='SUCCESS') {
        noteAccountAuthorization(kind,true);
        return '已登录可用（Antigravity CLI）';
      }
    } catch { /* distinguish authorization failures from transient outages below */ }
    const reauth=isCliAuthFailure(result.stderr+' '+result.stdout);
    if(reauth)noteAccountAuthorization(kind,false);
    return reauth?'授权已失效，请重新登录或手动切换账号':'未能确认授权，请检查连接或手动登录';
  }
  const result = await runProcess(invocation, [...codexFlags(), 'login', 'status'], {
    env: privateEnv(node, kind, {}, false), timeout: 20000,
  });
  const invalid=isCliAuthFailure(result.stderr+' '+result.stdout);
  if(!result.code||invalid)noteAccountAuthorization(kind,result.code===0);
  return result.code===0?'已登录可用':invalid?'授权已失效，请重新登录或手动切换账号':'未登录，请手动登录或切换账号';
}
let preparedKey: { hash: string; home:string; ready: Promise<void>; pending:boolean } | undefined;
export async function authorizeCodexKey(invocation: Invocation, env: Record<string, string>) {
  if(accountRuntime('codex')?.entry?.kind==='shared'){
    const state=await runProcess(invocation,[...codexFlags(),'login','status'],{env,timeout:10000});
    if(state.code||!/logged in using chatgpt/i.test(state.stdout+state.stderr))
      throw Error('请先在本机 Codex 登录 ChatGPT 订阅账号 · authentication required');
    return;
  }
  const key = env.OPENAI_API_KEY;
  if (!key) return;
  const account=accountRuntime('codex');
  const home = account?.entry?.kind==='file' ? env.CODEX_HOME : codexKeyHome();
  fs.mkdirSync(home, { recursive: true });
  env.CODEX_HOME = home;
  env.CODEX_CLI_AUTH_CREDENTIALS_STORE = 'file';
  const hash = createHash('sha256').update(key).digest('hex');
  if (preparedKey?.hash !== hash || preparedKey.home!==home || (!preparedKey.pending&&!isFile(managed(home,'auth.json')))) {
    const ready = runProcess(invocation, ['-c', 'cli_auth_credentials_store="file"', 'login', '--with-api-key'], {
      env, input: key + '\n', timeout: 40000,
    }).then(result => {
      if (result.code) throw new Error('Codex CLI 无法使用配置的 API Key');
    });
    preparedKey = { hash, home, ready,pending:true };
    void ready.then(()=>{if(preparedKey?.ready===ready)preparedKey.pending=false;},()=>{});
    void ready.catch(() => { if (preparedKey?.ready === ready) preparedKey = undefined; });
  }
  await preparedKey.ready;
}
const authInProgress = new Map<Cli,{id:string;cancel:()=>void;done:Promise<void>}>();
export function cancelAccountLogin(kind:Cli,id?:string) {
  const login=authInProgress.get(kind);
  if(!login||(id&&login.id!==id))return;
  login.cancel();
  return login.done;
}
export const hasAccountLogin = () => authInProgress.size>0;
export async function authCli(kind:Cli,action:'login'|'terminal'|'logout',log:Log,
  publishPrompt:(prompt:AntigravityPrompt|null)=>void,id?:string) {
  if(action==='logout'){setActiveAccount(kind,null);return '账号已停用，凭据保留在账号列表';}
  if(!id||action==='terminal')throw new Error('请从账号列表新增或选择独立账号，再使用工作台内授权');
  if(accountBusy(kind)||authInProgress.has(kind))throw new Error('该 CLI 正在执行任务或登录，请结束后重试');
  const controller=new AbortController();
  const task=withAccount(kind,()=>authInProfile(kind,log,publishPrompt,controller.signal),{id,mode:'login'});
  const done=task.then(()=>{},()=>{});
  authInProgress.set(kind,{id,done,cancel:()=>{
    controller.abort();
    if(kind==='antigravity')void cancelAntigravityLogin();
  }});
  try {return await task;}
  finally {authInProgress.delete(kind);}
}
async function authInProfile(kind:Cli,log:Log,publishPrompt:(prompt:AntigravityPrompt|null)=>void,signal:AbortSignal) {
  const {invocation,node}=await activeCli(kind);
  if(signal.aborted)return '已取消账号登录';
  const env=privateEnv(node,kind,{},false);
  if(kind==='antigravity') {
    log({group:kind,text:'正在启动 Google 授权，若网页提供授权码，请返回工作台粘贴。'});
    if(!await runAntigravityLogin(invocation,env,publishPrompt,terminateCli)||signal.aborted)return '已取消 Antigravity 登录';
    completeAccountLogin(kind);
    return '已登录可用（Antigravity CLI）';
  }
  const opened=new Set<string>();
  const onLine=(line:string)=>{
    const plain=line.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'');
    for(const entry of plain.matchAll(/https:\/\/[^\s<>"']+/g)) {
      try {
        const url=new URL(entry[0].replace(/[).,]+$/,''));
        const approved=['auth.openai.com','auth0.openai.com','platform.openai.com'];
        if(!approved.includes(url.hostname)||url.username||url.password||url.port||opened.has(url.href))continue;
        opened.add(url.href);
        void shell.openExternal(url.href).catch(()=>{});
        log({group:kind,text:'在浏览器中完成 OAuth 授权',link:url.href});
      } catch { /* ignore non-URL log fragments */ }
    }
    const code=plain.match(/\b[A-Z0-9]{4}(?:-[A-Z0-9]{4}){1,2}\b/)?.[0];
    if(code)log({group:kind,text:'设备授权码 '+code});
  };
  try {
    const result=await runProcess(invocation,['-c','cli_auth_credentials_store="file"','login','--device-auth'],
      {env,onLine,signal,timeout:300_000});
    if(signal.aborted)return '已取消 Codex 登录';
    if(result.code)throw new Error('Codex 授权未完成。请在浏览器完成授权或重新登录。');
    completeAccountLogin(kind);
    return '已登录可用';
  } catch(error) {
    if(signal.aborted)return '已取消 Codex 登录';
    throw error;
  }
}
export async function openAuthLink(link: string) {
  const url = httpUrl(link);
  if (url.protocol !== 'https:' || !['auth.openai.com', 'auth0.openai.com', 'platform.openai.com', 'accounts.google.com'].includes(url.hostname)) {
    throw new Error('授权地址无效');
  }
  await shell.openExternal(url.href);
}
