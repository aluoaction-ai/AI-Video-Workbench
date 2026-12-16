import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { runtime } from './portable';
import { releaseInfo } from './release-info';
import { NsisUpdater } from 'electron-updater';
import type { UpdateStatus } from '../shared';
import { emit, type Handler } from './bridge';
import { errorText, getConfig } from './config';

const DEFAULT_UPDATE_REPO = 'aluoaction-ai/AI-Video-Workbench';
class LocalUpdater extends NsisUpdater {
  useLocalCache() {
    // The default updater adapter resolves LOCALAPPDATA even with userData redirected.
    Object.defineProperty(this.app,'baseCachePath',{value:runtime});
  }
}
let selectedTag = '';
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
  const instance = new LocalUpdater(effectiveRepo ? { provider: 'github', owner, repo: name, private: false, releaseType: 'release' } : undefined);
  instance.useLocalCache();
  instance.autoDownload = false;
  instance.autoInstallOnAppQuit = false;
  instance.allowPrerelease = false;
  instance.allowDowngrade = false;
  instance.disableDifferentialDownload = true;
  instance.disableWebInstaller = true;
  instance.on('download-progress', info => state('downloading', '正在下载更新', { target: status?.target, percent: info.percent }));
  instance.on('update-downloaded', info => state('ready', '下载完成，可以重启安装', { target: info.version, percent: 100 }));
  // Errors are handled by the awaiting command. A failed proxy attempt may still recover.
  instance.on('error', () => {});
  activeRepo = cacheKey;
  updater = instance;
  state('idle', '可以检查更新');
  return instance;
}

let inFlight:Promise<UpdateStatus>|undefined;
async function route(instance:NsisUpdater,direct:boolean) {
  const proxy = getConfig().proxy.trim();
  // Do not change the default browser session, MCP or CLI networking.
  await instance.netSession.setProxy(direct ? {mode:'direct'} : proxy
    ? {mode:'fixed_servers', proxyRules:proxy,proxyBypassRules:'<local>'} : {mode:'system'});
  await instance.netSession.closeAllConnections();
}
function problem(error:unknown) {
  const text=errorText(error);
  if (/HTTP 403|HTTP 429/.test(text)) return 'GitHub 暂时限制请求，请稍后重试或打开发行页';
  if (/HTTP 404/.test(text)) return '找不到更新仓库，请检查仓库地址及访问权限';
  if (/^GitHub |^未找到可核验|^发行版本/.test(text)) return text.slice(0,110);
  const code = text.match(/ERR_[A-Z_]+|HTTP \d{3}|TimeoutError/i)?.[0];
  return '无法连接 GitHub，请检查网络或代理后重试'+(code?' · '+code:'');
}
async function check(instance:NsisUpdater):Promise<UpdateStatus> {
  state('checking','正在检查 GitHub 发行版本…');
  for(const direct of [false,true]){
    try {
      await route(instance,direct);
      const response = await instance.netSession.fetch('https://api.github.com/repos/'+activeRepo+'/releases?per_page=30',{
        headers:{accept:'application/vnd.github+json'},cache:'no-store',credentials:'omit',
        signal:AbortSignal.timeout(direct?14000:8000),
      });
      if(!response.ok) {
        await response.body?.cancel();
        return state('error',problem(new Error('HTTP '+response.status)));
      }
      const release = releaseInfo(await response.json(),app.getVersion(),activeRepo===DEFAULT_UPDATE_REPO);
      selectedTag=release.tag;
      const via=direct?' · 已改用直连':'';
      const checkedAt=Date.now();
      if(!release.newer)return state('current','已是最新版本'+via,{checkedAt});
      return state('available',(release.manual?'发现手动更新，请查看发行说明':'发现新版本')+via,{
        target:release.version,manualTag:release.manual?release.tag:undefined,checkedAt});
    } catch(error) {
      if(direct)return state('error',problem(error));
      state('checking','原线路不可用，正在直连 GitHub…');
    }
  }
  return state('error','暂时无法核验版本');
}
function checkUpdates(){
  if(inFlight)return inFlight;
  const instance=connection();
  if(!instance||status?.phase==='downloading'||status?.phase==='ready')return status;
  inFlight=check(instance).then(result=>{
    if(result.phase==='available' && !result.manualTag && activeRepo===DEFAULT_UPDATE_REPO &&
       sourceName()===activeRepo && getConfig().autoDownloadUpdates!==false) {
      void Promise.resolve().then(()=>updateHandlers['updates:download']()).catch(error=>state('error',problem(error)));
    }
    return result;
  }).finally(()=>{inFlight=undefined;});
  return inFlight;
}
export const updateHandlers: Record<string, Handler> = {
  'updates:status': () => {
    if (activeRepo !== sourceName() || !status) connection();
    return status;
  },
  'updates:check': checkUpdates,
  'updates:download': async () => {
    const instance = connection();
    if (!instance || status?.phase !== 'available'||status.manualTag) return status;
    const target=status.target;
    state('downloading','正在核验更新清单…',{target,percent:0});
    try {
      // Keep the route that succeeded during the check. Only the normal updater
      // can fetch/install an executable, and it must match the displayed version.
      instance.setFeedURL({provider:'generic',url:'https://github.com/'+activeRepo+'/releases/download/'+selectedTag+'/'});
      const result=await instance.checkForUpdates();
      if(!result?.isUpdateAvailable || result.updateInfo.version!==target)throw Error('发行版本或更新清单已变化，请重新检查');
      await instance.downloadUpdate();
    } catch(error) { state('available','下载失败，可重试。'+problem(error),{target}); }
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
    if(status?.phase && status.phase!=='idle')return;
    void Promise.resolve().then(checkUpdates).catch(err=>state('error',problem(err)));
  }, 6000);
  timer.unref?.();
}
