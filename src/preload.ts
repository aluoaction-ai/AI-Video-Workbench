import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { Events } from './shared';

// The isolated preload consumes one real click per write. A skipped review
// still requires the original gesture. Draft clicks never authorize billing.
let gesture:{kind:string;until:number}|undefined;
window.addEventListener('click',event=>{
  if(!event.isTrusted)return;
  const button=event.composedPath().find(el=>el instanceof HTMLButtonElement) as HTMLButtonElement|undefined;
  const kind=button?.dataset.videoAction;
  gesture=kind&&!button?.disabled?{kind,until:performance.now()+15000}:undefined;
},true);
function send(channel:string,...values:unknown[]){
  const spec=values[0] as {action?:string;videoOptions?:{submit?:boolean}};
  const kind=channel==='jobs:add'&&['canvas','batchCanvas'].includes(spec?.action??'')
    ?spec?.videoOptions?.submit===false?'draft':'submit'
    :channel==='canvas:resumeWeb'?'resume'
    :channel==='video:answer'&&values[1]===true?'approve':'';
  if(kind){
    const hit=gesture;
    gesture=undefined;
    if(hit?.kind!==kind||hit.until<performance.now())return Promise.reject(Error('请在镜头上亲自点击对应操作'));
  }
  return ipcRenderer.invoke('workbench',channel,values);
}
contextBridge.exposeInMainWorld('workbench', {
  droppedFile: (file: File) => webUtils.getPathForFile(file),
  invoke: send,
  on: (event: keyof Events, listener: (value: unknown) => void) => {
    const handler = (_: Electron.IpcRendererEvent, value: unknown) => listener(value);
    ipcRenderer.on('workbench:' + event, handler);
    return () => { ipcRenderer.removeListener('workbench:' + event, handler); };
  },
});
