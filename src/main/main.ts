import './portable';
import {guardRoute} from '../web-draft';
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, session, shell, Tray } from 'electron';
import { apiPresetById } from '../api-presets';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { errorText, exportServers, getConfig, httpUrl, importServers, updateConfig } from './config';
import { managed, workspaceRoot, writeJson } from './portable';
import { followNativeIfLoggedIn, maintain, linkTool, scanTools, loginStatus, authCli, openAuthLink, cancelAccountLogin, hasAccountLogin } from './tools';
import { cancelAntigravityLogin, openAntigravityBrowser, readAntigravityPrompt, submitAntigravityCode } from './antigravity-login';
import { authorizeMcp, probeMcp } from './mcp';
import { readCodexMcp, importCodexMcp } from './codex-import';
import { companionHandlers } from './chrome';
import { discoverModels, testEngine } from './engines';
import { runSetupEnvironment } from './setup-environment';
import { thumbnailMetrics } from './thumbnails';
import { registerMediaProtocol } from './assets';
import { attachmentHandlers } from './agent-files';
import { historyHandlers } from './mcp-history';
import { stabilizerStatus, networkDetails, networkNode } from './network';
import { themeHandlers } from './themes';
import { clipHandlers } from './episode-clips';
import { projectGet,projectHandlers, stopProjectWatch } from './projects';
import { readRules } from './project-rules';
import { sessionHandlers } from './sessions';
import { productionHandlers } from './production';
import { dramaTvHandlers } from './dramatv-mcp';
import { runningJobs, stopAllTasks, stopTasksAndWait, taskHandlers } from './tasks';
import { contentHandlers } from './content';
import { checkBackupQuota, dropAccountQuota, publishQuotas, quotas, startQuotaPolling } from './usage';
import { createAccount, deleteAccount, importCurrentAccount, initializeAccounts, listAccounts, renameAccount, setActiveAccount } from './account-vault';
import { scheduleStartupUpdateCheck, updateHandlers } from './updates';
import { recoverDramaRoute, mcpConfigHandlers } from './mcp-config';
import { emit, openDialog, saveDialog, rendererFile, rendererUrl, objectPayload, textPayload, type Handler } from './bridge';
import type { Cli, Component, Config, Engine, McpServer } from '../shared';

const component = (value: unknown): Component => {
  if (value === 'node' || value === 'chrome' || value === 'antigravity' || value === 'codex') return value;
  throw new Error('未知组件');
};
const cli = (value: unknown): Cli => {
  if (value === 'antigravity' || value === 'codex') return value;
  throw new Error('未知 CLI');
};

const packagedIcon = () => {
  const installed=path.join(path.dirname(app.getPath('exe')),'icon.ico');
  return app.isPackaged && fs.existsSync(installed) ? installed : path.join(__dirname,'icon.ico');
};
const primaryWindow = () => BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === rendererUrl);
const deleteTokens = new Map<string,{id:string;expires:number}>();
let quotaPolling:ReturnType<typeof startQuotaPolling>|undefined;
const handlers: Record<string, Handler> = {
  ...projectHandlers, ...clipHandlers,
  ...companionHandlers(primaryWindow),
  'assets:thumbStats': thumbnailMetrics,
  ...themeHandlers,
  ...historyHandlers,
  ...attachmentHandlers,
  'network:probe': force => networkNode(force === true),
  'network:stabilizer': () => stabilizerStatus(),
  'network:details': force => networkDetails(force === true),
  'network:system':async()=>{
    const system=await session.defaultSession.resolveProxy('https://gemini.google.com').catch(()=> 'DIRECT');
    const candidate=system.split(';').map(part=>part.trim()).find(part=>/^(?:PROXY|HTTPS?) /i.test(part));
    const detected=candidate?candidate.replace(/^([^ ]+)\s+(.+)$/i,(_match,method,host)=> (method==='HTTPS'?'https://':'http://')+host):'';
    const current=getConfig().proxy;
    const safe=(value:string)=>{try{const url=new URL(value);return url.protocol+'//'+url.host;}catch{return '';}};
    return {system,proxy:safe(current),suggestion:safe(detected)};
  },
  'mcp:readCodex':readCodexMcp,
  'mcp:importCodex':importCodexMcp,
  ...productionHandlers,
  ...dramaTvHandlers,
  ...taskHandlers,
  ...sessionHandlers,
  ...contentHandlers,
  ...updateHandlers,
  ...mcpConfigHandlers,
  'clipboard:write': value => {
    if (typeof value !== 'string' || value.length > 30000) throw new Error('提示词无法写入剪贴板');
    clipboard.writeText(value);
  },
  'shell:openWeb': async value => {
    const url = httpUrl(textPayload(value));
    await shell.openExternal(url.href);
  },
  'window:theme': (dark, bar) => {
    const colors = dark === true ? { color: '#14161b', symbolColor: '#a8aab9' } : { color: '#ffffff', symbolColor: '#334155' };
    if (typeof bar === 'string' && /^#[0-9a-f]{6}$/i.test(bar)) colors.color = bar;
    primaryWindow()?.setTitleBarOverlay({ ...colors, height: 48 });
  },
  'quota:list': (refresh,kind) => quotas(refresh === true,kind===undefined?undefined:cli(kind)),
  'accounts:list': listAccounts,
  'accounts:quota': (kind,id)=>checkBackupQuota(cli(kind),textPayload(id)),
  'accounts:cancelLogin': (kind,id)=>cancelAccountLogin(cli(kind),textPayload(id)),
  'accounts:create': (kind,name,label,key)=>createAccount(cli(kind),name,label,key),
  'accounts:importCurrent': kind => {
    const provider=cli(kind);
    const account=importCurrentAccount(provider);
    setActiveAccount(provider,account.id);
    publishQuotas();
    void quotas(true,provider).catch(()=>{});
    return account;
  },
  'accounts:login': (kind,id)=>{
    const provider=cli(kind),selected=textPayload(id);
    return authCli(provider,'login',entry=>emit('log',entry),prompt=>emit('antigravityAuth',prompt),selected);
  },
  'accounts:rename': (id,name,label)=>renameAccount(textPayload(id),name,label),
  'accounts:activate': (kind,id)=>{
    const provider=cli(kind),value=setActiveAccount(provider,textPayload(id));
    publishQuotas();
    return value;
  },
  'accounts:deactivate': kind=>{const result=setActiveAccount(cli(kind),null);publishQuotas();return result;},
  'accounts:prepareDelete': id=>{
    const selected=listAccounts().accounts.find(account=>account.id===id);
    if(!selected)throw new Error('账号不存在');
    for(const [token,value] of deleteTokens)if(value.expires<Date.now()||value.id===selected.id)deleteTokens.delete(token);
    const token=randomUUID();
    deleteTokens.set(token,{id:selected.id,expires:Date.now()+120_000});
    return {token,account:selected};
  },
  'accounts:delete': (id,token)=>{
    const key=textPayload(token),authorization=deleteTokens.get(key);
    if(!authorization||authorization.id!==id||authorization.expires<Date.now())throw new Error('请重新确认删除账号');
    const account=listAccounts().accounts.find(item=>item.id===id);
    const value=deleteAccount(textPayload(id));
    deleteTokens.delete(key);
    if(account)dropAccountQuota(account.cli,account.id);
    return value;
  },
  'window:requestClose':()=>{setTimeout(()=>primaryWindow()?.close(),100);},
  'window:isShown':()=>!!primaryWindow()?.isVisible(),
  'models:list': (id, draft) => discoverModels(textPayload(id), draft ? objectPayload<Engine>(draft) : undefined),
  'config:get': getConfig,
  'config:save': value => {
    const patch = objectPayload<Partial<Config>>(value);
    delete patch.tools;
    const config=Object.keys(patch).length?updateConfig(patch):getConfig();
    if(Object.hasOwn(patch,'quotaRefreshMinutes'))quotaPolling?.sync();
    return config;
  },
  'tools:scan': scanTools,
  'tools:link': async (kind, value) => {
    const name = component(kind);
    const file = value ? textPayload(value) : await openDialog({
      title: '选择本机运行时或 CLI', properties: ['openFile'],
      filters: [{ name: '可执行入口', extensions: ['exe', 'cmd', 'js', 'mjs', 'cjs'] }],
    });
    return file ? linkTool(name, file) : null;
  },
  'tools:maintain': (kind, action) => {
    if (!['install', 'check', 'remove'].includes(String(action))) throw new Error('未知维护操作');
    return maintain(component(kind), action as 'install' | 'check' | 'remove', entry => emit('log', entry));
  },
  'cli:status': kind => loginStatus(cli(kind)),
  'cli:antigravityPrompt': readAntigravityPrompt,
  'cli:antigravitySubmit': (id, code) => submitAntigravityCode(textPayload(id), code),
  'cli:antigravityCancel': id => cancelAntigravityLogin(textPayload(id)),
  'cli:antigravityBrowser': id => openAntigravityBrowser(textPayload(id)),
  'cli:open': link => openAuthLink(textPayload(link)),
  'api:test': value => testEngine(objectPayload<Engine>(value)),
  'api:openDocs': async providerId => {
    const preset = apiPresetById[textPayload(providerId)];
    if (!preset?.docsUrl) throw new Error('该厂商未提供官方控制台链接');
    const url = httpUrl(preset.docsUrl);
    if (url.protocol !== 'https:') throw new Error('官方文档链接必须为 HTTPS');
    await shell.openExternal(url.href);
  },
  'mcp:test': value => probeMcp(objectPayload<McpServer>(value)),
  'mcp:authorize': value => authorizeMcp(objectPayload<McpServer>(value)),
  'mcp:import': async () => {
    const selected = await openDialog({ title: '导入 MCP 配置', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (!selected) return null;
    const resolved = managed(workspaceRoot, selected);
    if (fs.statSync(resolved).size > 1024 * 1024) throw new Error('配置文件超过 1 MiB');
    return importServers(JSON.parse(fs.readFileSync(resolved, 'utf8')));
  },
  'mcp:export': async () => {
    const selected = await saveDialog({ title: '导出脱敏 MCP 配置', defaultPath: path.join(workspaceRoot, 'mcp-share.json'),
      filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (!selected) return '';
    const resolved = managed(workspaceRoot, selected);
    writeJson(resolved, exportServers(getConfig()));
    return resolved;
  },
};

app.setAppUserModelId('local.aivideo.workbench');
app.setName('AI Video Workbench');
const setupMode = process.argv.indexOf('--workbench-setup');
if (app.isPackaged && process.argv.includes('--workbench-cli-probe')) {
  void app.whenReady().then(() => import('./cli-diagnostics')).then(module => module.probeCli())
    .then(() => app.exit(0), () => app.exit(1));
} else if (app.isPackaged && setupMode > 0) {
  void app.whenReady().then(() => runSetupEnvironment(process.argv.slice(setupMode + 1)))
    .then(code => app.exit(code), () => app.exit(1));
} else if (!app.requestSingleInstanceLock()) app.quit();
else {
  let tray:Tray|undefined;
  let quitConfirmed=false,choosing=false,explicitTrayExit=false;
  function restoreWindow(window:BrowserWindow) {
    if(window.isMinimized())window.restore();
    window.show();window.focus();
  }
  function hideToTray(window:BrowserWindow) {
    if(!tray) {
      tray=new Tray(packagedIcon());
      tray.setToolTip('AI 视频工作台');
      tray.setContextMenu(Menu.buildFromTemplate([
        {label:'打开工作台',click:()=>restoreWindow(window)},
        {label:'退出工作台',click:()=>{explicitTrayExit=true;restoreWindow(window);window.close();}},
      ]));
      tray.on('double-click',()=>restoreWindow(window));
    }
    window.hide();
  }
  app.on('before-quit',event=>{
    quitConfirmed=true;
    stopAllTasks();
    if(!hasAccountLogin())return;
    event.preventDefault();
    void Promise.allSettled([cancelAccountLogin('codex'),cancelAccountLogin('antigravity')]).then(()=>app.quit());
  });
  app.on('will-quit',()=>{stopProjectWatch();quotaPolling?.stop();tray?.destroy();});
  app.on('second-instance', () => {
    const window = primaryWindow();
    if(window)restoreWindow(window);
  });
  let pendingVideo:{id:string;owner:number;finish:(allow:boolean)=>void}|undefined;
  ipcMain.handle('workbench', async (event, channel: unknown, values: unknown) => {
    try {
      if (event.senderFrame?.url !== rendererUrl || event.senderFrame.parent ||
          typeof channel !== 'string' || !Array.isArray(values) || (!Object.hasOwn(handlers, channel)&&channel!=='video:answer')) throw new Error('调用未获授权');
      if(channel==='video:answer'){
        const request=pendingVideo;
        if(!request||request.id!==values[0]||request.owner!==event.sender.id)throw Error('确认已过期，请重新操作');
        const allow=values[1]===true;
        if(allow&&values[2]===true)updateConfig({confirmVideo:false});
        request.finish(allow);
        return true;
      }
      if(channel==='updates:install' && runningJobs().length)throw Error('仍有任务在运行，请完成后再安装更新');
      if(channel==='jobs:add' && ['canvas','batchCanvas'].includes(values[0]?.action)){
        const window=BrowserWindow.fromWebContents(event.sender);
        if(!window || !window.isVisible() || window.isMinimized())throw Error('请返回工作台确认生成');
        const spec=values[0];
        guardRoute(spec.action,spec.videoOptions);
        if(spec.videoOptions?.submit!==false&&getConfig().confirmVideo){
          if(pendingVideo)throw Error('请先完成当前视频确认');
          const requestId=randomUUID(), owner=event.sender;
          const segments=spec.action==='batchCanvas'?spec.segments:[spec.segment];
          const opts=spec.videoOptions??{};
          const link=projectGet(spec.projectId).canvasLinks?.[spec.episode];
          const details={id:requestId,episode:spec.episode,count:segments.length,
            canvas:link?.serverId===spec.route?link?.canvasTitle:getConfig().servers.find(s=>s.id===spec.route)?.name,
            model:opts.model||'画布默认',settings:[opts.aspectRatio,opts.resolution,opts.duration==='-1'?'智能时长':opts.duration&&opts.duration+' 秒'].filter(Boolean).join(' · '),
            segments:segments.slice(0,20).map((s:{shot:number;part:number})=>'镜'+s.shot+' · 第'+s.part+'段')};
          const allowed=await new Promise<boolean>(resolve=>{
            const cancel=()=>finish(false);
            const timer=setTimeout(cancel,120000);
            function finish(ok:boolean){
              if(pendingVideo?.id!==requestId)return;
              clearTimeout(timer);owner.off('destroyed',cancel);
              pendingVideo=undefined;
              resolve(ok);
              if(!owner.isDestroyed())owner.send('workbench:videoConfirm',null);
            }
            pendingVideo={id:requestId,owner:owner.id,finish};
            owner.once('destroyed',cancel);
            owner.send('workbench:videoConfirm',details);
          });
          if(!allowed||window.isDestroyed()||!window.isVisible()||window.isMinimized())throw Error('已取消，未提交视频');
          const now=projectGet(spec.projectId).canvasLinks?.[spec.episode];
          if(now?.canvasId!==link?.canvasId||now?.projectId!==link?.projectId||now?.serverId!==link?.serverId)
            throw Error('画布已变更，请重新确认');
        }
      }
      return await handlers[channel](...values);
    } catch (error) { throw new Error(errorText(error)); }
  });
  const createWindow = async () => {
    const iconPath = packagedIcon();
    const appIcon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : undefined;
    const window = new BrowserWindow({
      title: 'AI 视频工作台', width: 1440, height: 920, minWidth: 1060, minHeight: 700,
      backgroundColor: '#0f1116', icon: appIcon ?? iconPath, show: false, autoHideMenuBar: true,
      titleBarStyle: 'hidden', titleBarOverlay: { color: '#14161b', symbolColor: '#a8aab9', height: 48 },
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    if (process.platform === 'win32' && fs.existsSync(iconPath)) {
      window.setAppDetails({ appId: 'local.aivideo.workbench', appIconPath: iconPath, appIconIndex: 0 });
    }
    window.on('close',event=>{
      if(quitConfirmed||!runningJobs().length)return;
      event.preventDefault();
      if(choosing)return;
      choosing=true;
      const trayExit=explicitTrayExit;
      explicitTrayExit=false;
      void (async()=>{
        try {
          const behavior=trayExit?'ask':getConfig().closeBehavior;
          if(behavior==='tray'){hideToTray(window);return;}
          const result=behavior==='exit'?{response:1}:await dialog.showMessageBox(window,{
            type:'question',title:'后台任务仍在运行',message:'工作台还有后台任务在运行。',
            buttons:['最小化到系统托盘继续后台运行','终止所有任务并退出','取消'],defaultId:2,cancelId:2,noLink:true,
          });
          if(result.response===0){hideToTray(window);return;}
          if(result.response!==1)return;
          if(!await stopTasksAndWait()) {
            await dialog.showMessageBox(window,{type:'info',message:'任务仍在释放资源，请稍后再退出。'});
            return;
          }
          quitConfirmed=true;
          app.quit();
        } finally {choosing=false;}
      })().catch(cause=>dialog.showErrorBox('无法关闭工作台',errorText(cause)));
    });
    const syncQuota=()=>quotaPolling?.sync();
    window.on('show',syncQuota).on('hide',syncQuota).on('minimize',syncQuota).on('restore',syncQuota);
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.on('will-attach-webview', event => event.preventDefault());
    window.once('ready-to-show', () => window.show());
    await window.loadFile(rendererFile);
  };
  void app.whenReady().then(async () => {
    readRules();
    try {recoverDramaRoute();} catch {console.warn('未能恢复 MCP 绑定，请在设置中检查连接');}
    initializeAccounts(kind=>runningJobs().some(job=>job.spec.route===kind));
    if(app.isPackaged)await followNativeIfLoggedIn().catch(()=>{ /* no native login: leave vault selection untouched */ });
    quotaPolling=startQuotaPolling(()=>{const window=primaryWindow();return !!window?.isVisible()&&!window.isMinimized();});
    registerMediaProtocol();
    const localFullscreen = (web: Electron.WebContents | null, permission: string) =>
      permission === 'fullscreen' && !!web && web === primaryWindow()?.webContents && web.getURL() === rendererUrl;
    session.defaultSession.setPermissionRequestHandler((web, permission, callback, details) =>
      callback(details.isMainFrame && localFullscreen(web,permission)));
    session.defaultSession.setPermissionCheckHandler((web,permission) => localFullscreen(web,permission));
    await createWindow();
    scheduleStartupUpdateCheck();
  }).catch(error => {
    dialog.showErrorBox('无法启动工作台', errorText(error));
    app.quit();
  });
  app.on('window-all-closed', () => app.quit());
}
