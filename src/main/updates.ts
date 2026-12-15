import fs from 'node:fs';
import path from 'node:path';
import { app, session } from 'electron';
import { NsisUpdater } from 'electron-updater';
import type { UpdateStatus } from '../shared';
import { emit, type Handler } from './bridge';
import { errorText, getConfig } from './config';

const DEFAULT_UPDATE_REPO = 'aluoaction-ai/AI-Video-Workbench';
const embedded = () => path.join(process.resourcesPath, 'app-update.yml');
let updater: NsisUpdater | undefined;
let activeRepo: string | undefined;
let status: UpdateStatus | undefined;
const embeddedRepo = () => {
  if (!fs.existsSync(embedded())) return '';
  const configuration = fs.readFileSync(embedded(), 'utf8');
  const owner = /^owner:\s*([\w-]+)\s*$/m.exec(configuration)?.[1];
  const repo = /^repo:\s*([\w.-]+)\s*$/m.exec(configuration)?.[1];
  return owner && repo ? owner + '/' + repo : '';
};
const sourceName = () => {
  const manual = getConfig().updateRepo;
  if (manual) return manual;
  return embeddedRepo() || DEFAULT_UPDATE_REPO;
};

function state(phase: UpdateStatus['phase'], message: string, rest: Partial<UpdateStatus> = {}) {
  status = { version: app.getVersion(), phase, message, source: sourceName() || undefined, ...rest };
  emit('update', status);
  return status;
}
async function applyUpdaterProxy(instance?: NsisUpdater) {
  const proxy = getConfig().proxy.trim();
  const proxyConfig = proxy ? { proxyRules: proxy, proxyBypassRules: '<local>' } : { mode: 'system' as const };
  try {
    await Promise.all([
      session.defaultSession.setProxy(proxyConfig),
      instance?.netSession?.setProxy(proxyConfig),
    ]);
  } catch { /* fallback to default electron network settings */ }
}
function connection() {
  if (!app.isPackaged) {
    state('unconfigured', '开发模式下的软件更新不可用');
    return;
  }
  const manualRepo = getConfig().updateRepo;
  const effectiveRepo = manualRepo || (fs.existsSync(embedded()) ? '' : DEFAULT_UPDATE_REPO);
  if (!effectiveRepo && !fs.existsSync(embedded())) {
    state('unconfigured', '请填写 GitHub 更新仓库');
    return;
  }
  const cacheKey = manualRepo || embeddedRepo() || DEFAULT_UPDATE_REPO;
  if (updater && activeRepo === cacheKey) return updater;
  if (status?.phase === 'downloading' || status?.phase === 'checking') throw new Error('请等待当前更新操作完成');
  updater?.removeAllListeners();
  const [owner, name] = effectiveRepo.split('/');
  // Do NOT pass a custom 2nd `app` adapter argument: electron-updater sets `this.httpExecutor = null` whenever `app != null`!
  const instance = new NsisUpdater(effectiveRepo ? { provider: 'github', owner, repo: name, private: false, releaseType: 'release' } : undefined);
  instance.autoDownload = false;
  instance.autoInstallOnAppQuit = false;
  instance.allowPrerelease = false;
  instance.allowDowngrade = false;
  instance.disableDifferentialDownload = true;
  instance.disableWebInstaller = true;
  instance.on('checking-for-update', () => state('checking', '正在检查 GitHub Releases…'));
  instance.on('update-available', info => state('available', '发现新版本', { target: info.version }));
  instance.on('update-not-available', () => state('current', '已是最新版本'));
  instance.on('download-progress', info => state('downloading', '正在下载更新', { target: status?.target, percent: info.percent }));
  instance.on('update-downloaded', info => state('ready', '下载完成，可以重启安装', { target: info.version, percent: 100 }));
  instance.on('error', error => state('error', errorText(error)));
  activeRepo = cacheKey;
  updater = instance;
  state('idle', '可以检查更新');
  return instance;
}
export const updateHandlers: Record<string, Handler> = {
  'updates:status': () => {
    const cacheKey = getConfig().updateRepo || embeddedRepo() || DEFAULT_UPDATE_REPO;
    if (activeRepo !== cacheKey || !status) connection();
    return status;
  },
  'updates:check': async () => {
    const instance = connection();
    if (!instance || status?.phase === 'checking' || status?.phase === 'downloading') return status;
    await applyUpdaterProxy(instance);
    try { await instance.checkForUpdates(); } catch (error) { state('error', errorText(error)); }
    return status;
  },
  'updates:download': async () => {
    const instance = connection();
    if (!instance || status?.phase !== 'available') return status;
    await applyUpdaterProxy(instance);
    state('downloading', '正在下载更新', { target: status.target, percent: 0 });
    try { await instance.downloadUpdate(); } catch (error) { state('error', errorText(error)); }
    return status;
  },
  'updates:install': () => {
    const instance = connection();
    if (instance && status?.phase === 'ready') instance.quitAndInstall(true, true);
  },
};
export function scheduleStartupUpdateCheck() {
  if (!app.isPackaged) return;
  const timer = setTimeout(() => {
    void (async () => {
      try {
        const instance = connection();
        if (!instance || status?.phase === 'checking' || status?.phase === 'downloading') return;
        await applyUpdaterProxy(instance);
        await instance.checkForUpdates();
      } catch { /* silent background check: keep idle on network error */ }
    })();
  }, 6000);
  timer.unref?.();
}
