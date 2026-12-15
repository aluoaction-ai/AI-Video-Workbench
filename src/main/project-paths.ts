import fs from 'node:fs';
import path from 'node:path';
import { data, managed, within, workspaceRoot } from './portable';

export function absoluteLocation(value: string) {
  if (!path.isAbsolute(value) || (process.platform === 'win32' &&
      (!/^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/?.][^\\/]*[\\/][^\\/]+)/.test(value) || value.slice(2).includes(':')))) {
    throw new Error('请输入完整的文件夹路径');
  }
  return path.resolve(value);
}

export function readWorkspaceLocation(value: string) {
  if (path.isAbsolute(value)) return absoluteLocation(value);
  const resolved = path.resolve(workspaceRoot, value);
  if (!within(workspaceRoot, resolved)) throw new Error('已记录的相对路径超出工作区');
  return resolved;
}

export function writeWorkspaceLocation(location: string) {
  return within(workspaceRoot, location) ? path.relative(workspaceRoot, location) : location;
}

export function checkedAbsolutePath(value: string) {
  const resolved = absoluteLocation(value);
  return managed(path.parse(resolved).root, resolved);
}

export function selectedDirectory(value: string) {
  const input = value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;
  const real = absoluteLocation(fs.realpathSync.native(absoluteLocation(input)));
  if (!fs.statSync(real).isDirectory()) throw new Error('请选择文件夹');
  return real;
}

export function projectAssetPath(root: string, candidate: string) {
  const file = managed(root, candidate);
  if (within(data, file)) throw new Error('工作台内部数据目录不能作为工程素材');
  return file;
}

export function projectOutputPath(root: string, value: string, allowExternal = false) {
  const output = path.isAbsolute(value) && allowExternal ? checkedAbsolutePath(value) : managed(root, value);
  if (output === path.parse(output).root || within(data, output)) throw new Error('请选择业务输出目录');
  const info = fs.statSync(output, { throwIfNoEntry: false });
  if (info && !info.isDirectory()) throw new Error('输出路径不是目录');
  return output;
}
