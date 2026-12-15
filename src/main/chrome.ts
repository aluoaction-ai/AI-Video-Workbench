import {BrowserWindow,screen} from 'electron';
import {execFile,spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {promisify} from 'node:util';
import type {ToolInfo} from '../shared';
import {getConfig} from './config';
import {appDataPath, data, managed, temp} from './portable';
import type {Handler} from './bridge';

const exec=promisify(execFile);
const browsers=['chrome.exe','msedge.exe'] as const;
const profile=()=>appDataPath('profiles','chrome-companion');
const system=()=>process.env.SystemRoot||process.env.windir||'';
const powershell=()=>path.join(system(),'System32','WindowsPowerShell','v1.0','powershell.exe');
function privateBrowserEnv(extra:Record<string,string>={}) {
  return {...process.env,TEMP:temp,TMP:temp,TMPDIR:temp,...extra};
}
async function ps(source:string,extra:Record<string,string>={},timeout=8500) {
  return (await exec(powershell(),['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(source,'utf16le').toString('base64')],
    {windowsHide:true,cwd:data,env:privateBrowserEnv(extra),timeout,maxBuffer:24000})).stdout.trim();
}
export async function chromeInfo(file:string):Promise<ToolInfo> {
  const name=path.basename(file).toLowerCase();
  if(!browsers.some(browser=>browser===name)||!path.isAbsolute(file)||!fs.statSync(file).isFile())throw new Error('请选择 chrome.exe 或 msedge.exe');
  const version=await ps("(Get-Item -LiteralPath $env:WORKBENCH_BROWSER).VersionInfo.ProductVersion",{WORKBENCH_BROWSER:file});
  if(!/^[\d.]+$/.test(version))throw new Error('无法读取浏览器版本');
  return {path:file,version,ready:true,builtin:false,fallback:name==='msedge.exe'};
}
export async function detectChrome(linked='', chromeOnly=false) {
  if (process.platform!=='win32'||!system())return null;
  const candidates:string[]=[];
  if(linked)candidates.push(linked);
  for(const name of (chromeOnly ? ['chrome.exe'] as const : browsers)){
    const registry=await Promise.all(['HKCU','HKLM'].map(hive=>exec(path.join(system(),'System32','reg.exe'),
      ['query',hive+'\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\'+name,'/ve'],{windowsHide:true,timeout:2200})
      .then(({stdout})=>stdout.match(/REG_(?:EXPAND_)?SZ\s+([^\r\n]+)/i)?.[1].trim().replace(/^"|"$/g,'')??'').catch(()=>'')));
    candidates.push(...registry);
    for(const base of [process.env.PROGRAMFILES,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA]) {
      if(base)candidates.push(path.join(base,name==='chrome.exe'?'Google\\Chrome':'Microsoft\\Edge','Application',name));
    }
  }
  for(const file of new Set(candidates)) {
    if(!file || (chromeOnly && path.basename(file).toLowerCase()!=='chrome.exe'))continue;
    try{return await chromeInfo(file);}catch{/* probe the next installed browser */}
  }
  return null;
}
export async function openChromeTab(url: string, signal: AbortSignal) {
  const chrome = await detectChrome(getConfig().tools.chrome, true);
  signal.throwIfAborted();
  if (!chrome) throw new Error('未找到 Google Chrome。请在「环境自查」关联 chrome.exe 后重试。');
  const child = spawn(chrome.path, ['--new-tab', url], {
    cwd: data, env: privateBrowserEnv(), stdio: 'ignore', detached: true,
  });
  await new Promise<void>((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', () => reject(new Error('无法启动 Google Chrome，请重新打开授权网页。')));
  });
  child.unref();
}
const target='https://gemini.google.com';
type Rect=Electron.Rectangle;
let previous:Rect|undefined;
let active:{handle:string;executable:string}|undefined;

const windowCode="$ErrorActionPreference='Stop'\nAdd-Type @'\nusing System; using System.Runtime.InteropServices; using System.Text; using System.Collections.Generic;\npublic static class WorkbenchChrome {\n  public delegate bool Each(IntPtr window,IntPtr state);\n  [DllImport(\"user32.dll\")] public static extern bool EnumWindows(Each callback,IntPtr state);\n  [DllImport(\"user32.dll\")] public static extern bool IsWindowVisible(IntPtr win);\n  [DllImport(\"user32.dll\")] public static extern bool IsWindow(IntPtr win);\n  [DllImport(\"user32.dll\",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr win,StringBuilder name,int length);\n  [DllImport(\"user32.dll\")] public static extern uint GetWindowThreadProcessId(IntPtr win,out uint process);\n  [DllImport(\"user32.dll\")] public static extern bool ShowWindowAsync(IntPtr win,int action);\n  [DllImport(\"user32.dll\")] public static extern bool SetWindowPos(IntPtr win,IntPtr insert,int x,int y,int w,int h,uint flags);\n  [DllImport(\"user32.dll\")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);\n  public static List<long[]> Find() { var list=new List<long[]>(); EnumWindows((win,_ )=>{ uint pid; var cls=new StringBuilder(100); GetClassName(win,cls,100); if(IsWindowVisible(win)&&cls.ToString().StartsWith(\"Chrome_WidgetWin_1\")){GetWindowThreadProcessId(win,out pid); list.Add(new long[]{win.ToInt64(),pid});} return true;},IntPtr.Zero);return list; }\n}\n'@\n$ignore=[WorkbenchChrome]::SetThreadDpiAwarenessContext([IntPtr]::new(-4))\n$items=@([WorkbenchChrome]::Find() | ForEach-Object { $pair=$_; $process=Get-Process -Id ([int]$pair[1]) -ErrorAction SilentlyContinue; if($process.Path -eq $env:WORKBENCH_BROWSER){ [string]$pair[0] } })\nif($env:WORKBENCH_CHROME_ACTION -eq 'list'){ConvertTo-Json -InputObject $items -Compress; return}\nif($env:WORKBENCH_CHROME_HANDLE -notin $items){throw 'Chrome window no longer exists'}\n$handle=[IntPtr]::new([long]$env:WORKBENCH_CHROME_HANDLE)\nif($env:WORKBENCH_CHROME_ACTION -eq 'hide') { $ignore=[WorkbenchChrome]::ShowWindowAsync($handle,6); return }\n$rect=$env:WORKBENCH_CHROME_RECT | ConvertFrom-Json\n$ignore=[WorkbenchChrome]::ShowWindowAsync($handle,9)\nif(![WorkbenchChrome]::SetWindowPos($handle,[IntPtr]::Zero,$rect.x,$rect.y,$rect.width,$rect.height,0x0014)){throw 'Chrome window positioning failed'}";
async function windowAction(executable:string,action:'list'|'fit'|'hide',handle='',rect?:Rect) {
  return ps(windowCode,{WORKBENCH_BROWSER:executable,WORKBENCH_CHROME_ACTION:action,
    WORKBENCH_CHROME_HANDLE:handle,WORKBENCH_CHROME_RECT:JSON.stringify(rect??{})});
}
function layout(owner:BrowserWindow) {
  const area=screen.getDisplayMatching(owner.getBounds()).workArea;
  const width=Math.round(area.width*.64);
  return {left:{...area,width},right:{...area,x:area.x+width,width:area.width-width}};
}
function align(owner:BrowserWindow,left:Rect) {
  owner.unmaximize();
  owner.setMinimumSize(Math.min(1060,left.width),Math.min(700,left.height));
  owner.setBounds(left);
}
export function companionArgs(rect:Rect,defaultProfile:boolean) {
  return ['--app='+target,'--window-position='+rect.x+','+rect.y,'--window-size='+rect.width+','+rect.height,
    ...(!defaultProfile?['--user-data-dir='+profile(),'--no-first-run','--no-default-browser-check']:[])];
}
let launching:Promise<string>|undefined;
async function show(owner:BrowserWindow) {
  const config=getConfig(), chrome=await detectChrome(config.tools.chrome);
  if(!chrome)throw new Error('未检测到 Google Chrome，请在环境自查打开官方下载');
  const {left,right}=layout(owner), physical=screen.dipToScreenRect(owner,right);
  if(active?.executable===chrome.path) {
    try {await windowAction(chrome.path,'fit',active.handle,physical);align(owner,left);return active.handle;}
    catch {active=undefined;}
  }
  const before=new Set<string>(JSON.parse(await windowAction(chrome.path,'list')));
  if(!config.chromeDefaultProfile)fs.mkdirSync(profile(),{recursive:true});
  const child=spawn(chrome.path,companionArgs(right,config.chromeDefaultProfile),{cwd:data,
    env:privateBrowserEnv(),stdio:'ignore',detached:true});
  await new Promise<void>((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});
  child.unref();
  for(let pass=0;pass<4;pass++){
    await new Promise(resolve=>setTimeout(resolve,500));
    const windows=JSON.parse(await windowAction(chrome.path,'list')) as string[];
    const added=windows.filter(handle=>!before.has(handle));
    if(added.length!==1)continue;
    await windowAction(chrome.path,'fit',added[0],physical);
    active={handle:added[0],executable:chrome.path};
    previous??=owner.getBounds();
    align(owner,left);
    return active.handle;
  }
  throw new Error('浏览器已启动，暂时无法唯一识别新的伴生窗口');
}
export function companionHandlers(owner:()=>BrowserWindow|undefined):Record<string,Handler> {
  return {
    'companion:open':()=>{
      const window=owner();
      if(!window)throw new Error('工作台窗口尚未打开');
      launching??=show(window).finally(()=>{launching=undefined;});
      return launching;
    },
    'companion:restore':async()=>{
      if(active)await windowAction(active.executable,'hide',active.handle).catch(()=>{active=undefined;});
      const window=owner();
      if(window){window.setMinimumSize(1060,700);if(previous)window.setBounds(previous);window.maximize();}
      previous=undefined;
    },
  };
}
