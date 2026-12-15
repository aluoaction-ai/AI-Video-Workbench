import type { Events } from '../shared';
declare global {
  interface Window {
    workbench: {
      droppedFile: (file: File) => string;
      invoke: (key: string, ...args: unknown[]) => Promise<unknown>;
      on: <K extends keyof Events>(event: K, listener: (data: Events[K]) => void) => () => void;
    };
  }
}
export function invoke<T>(key: string, ...args: unknown[]) {
  return window.workbench.invoke(key, ...args) as Promise<T>;
}
export function message(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}
export function objectValue<T>(text: string): T {
  const value = JSON.parse(text || '{}');
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('请填写 JSON 对象');
  return value as T;
}
