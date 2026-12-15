import { BrowserWindow, dialog, type OpenDialogOptions, type SaveDialogOptions } from 'electron';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { workspaceRoot } from './portable';
import type { Events } from '../shared';

export const rendererFile = path.join(__dirname, 'renderer', 'index.html');
export const rendererUrl = pathToFileURL(rendererFile).href;
export function emit<K extends keyof Events>(event: K, payload: Events[K]) {
  for (const window of BrowserWindow.getAllWindows()) if (window.webContents.getURL() === rendererUrl) window.webContents.send('workbench:' + event, payload);
}
export async function openDialog(options: OpenDialogOptions) {
  const window = BrowserWindow.getFocusedWindow();
  const full = { defaultPath: workspaceRoot, ...options };
  const result = window ? await dialog.showOpenDialog(window, full) : await dialog.showOpenDialog(full);
  return result.canceled ? '' : result.filePaths[0];
}
export async function saveDialog(options: SaveDialogOptions) {
  const window = BrowserWindow.getFocusedWindow();
  const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
  return result.canceled ? '' : result.filePath ?? '';
}
export function objectPayload<T>(payload: unknown): T {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('参数格式无效');
  return payload as T;
}
export function textPayload(payload: unknown) {
  if (typeof payload !== 'string' || !payload.trim()) throw new Error('请输入有效内容');
  return payload.trim();
}
export type Handler = (...args: unknown[]) => unknown;
