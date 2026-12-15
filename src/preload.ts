import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { Events } from './shared';

contextBridge.exposeInMainWorld('workbench', {
  droppedFile: (file: File) => webUtils.getPathForFile(file),
  invoke: (channel: string, ...values: unknown[]) => ipcRenderer.invoke('workbench', channel, values),
  on: (event: keyof Events, listener: (value: unknown) => void) => {
    const handler = (_: Electron.IpcRendererEvent, value: unknown) => listener(value);
    ipcRenderer.on('workbench:' + event, handler);
    return () => { ipcRenderer.removeListener('workbench:' + event, handler); };
  },
});
