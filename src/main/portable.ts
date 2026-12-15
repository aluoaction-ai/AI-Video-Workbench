import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const launcherIndex = process.argv.indexOf('--workbench-portable-root');
const launcherRoot = app.isPackaged && launcherIndex > 0 ? process.argv[launcherIndex + 1] : undefined;
if (!process.env.PORTABLE_EXECUTABLE_DIR && launcherRoot && path.isAbsolute(launcherRoot)) {
  process.env.PORTABLE_EXECUTABLE_DIR = launcherRoot;
}
export const portableRoot = fs.realpathSync(process.env.PORTABLE_EXECUTABLE_DIR ||
  (app.isPackaged ? path.dirname(app.getPath('exe')) : app.getAppPath()));
const parent = path.dirname(portableRoot);
const sourceRoot = ['release', 'ai-video-workbench'].includes(path.basename(portableRoot).toLowerCase()) ? parent :
  path.basename(portableRoot).toLowerCase() === 'win-unpacked' && path.basename(parent).toLowerCase() === 'release'
    ? path.dirname(parent) : portableRoot;
export const workspaceRoot = sourceRoot !== portableRoot && fs.existsSync(path.join(sourceRoot, '.workbench-root'))
  ? sourceRoot : portableRoot;

export function within(parent: string, target: string) {
  const rel = path.relative(parent, target);
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
}

export function managed(parent: string, ...pieces: string[]) {
  const target = path.resolve(parent, ...pieces);
  if (!within(parent, target)) throw new Error('路径超出允许的工作区');
  if (path.relative(parent, target).split(path.sep).some(part => part.includes(':'))) throw new Error('路径无效');
  let step = target;
  while (within(parent, step)) {
    const stat = fs.lstatSync(step, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) throw new Error('工作区路径不能通过符号链接或目录联接');
    if (step === parent) break;
    step = path.dirname(step);
  }
  return target;
}

export const data = managed(portableRoot, 'data');
export const appDataPath = (...pieces: string[]) => managed(data, ...pieces);
export const runtime = managed(data, 'runtime-cache');
export const temp = managed(data, 'tmp');
export const toolRoot = managed(data, 'tools');
export const profiles = managed(data, 'profiles');
export const jobsRoot = managed(data, 'jobs');
for (const directory of [runtime, temp, toolRoot, profiles, jobsRoot, 'projects', 'results']) {
  fs.mkdirSync(managed(data, directory), { recursive: true });
}
process.env.TEMP = process.env.TMP = process.env.TMPDIR = temp;
app.setPath('temp', temp);
app.setPath('userData', runtime);
app.setPath('cache', runtime);
app.setPath('sessionData', managed(runtime, 'sessions'));
const crash = managed(runtime, 'crash');
fs.mkdirSync(crash, { recursive: true });
app.setPath('crashDumps', crash);
app.setAppLogsPath(runtime);
app.commandLine.appendSwitch('disk-cache-dir', managed(runtime, 'http-cache'));
app.commandLine.appendSwitch('disable-breakpad');
app.commandLine.appendSwitch('disable-crash-reporter');

export function readJson<T>(file: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) as T; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw error;
  }
}

export function writeJson(file: string, value: unknown) {
  writeText(file, JSON.stringify(value, null, 2) + '\n');
}

export function writeText(file: string, value: string) {
  const stage = managed(path.dirname(file), '.' + randomUUID() + '.tmp');
  const handle = fs.openSync(stage, 'wx');
  try {
    try {
      fs.writeFileSync(handle, value, 'utf8');
      fs.fsyncSync(handle);
    } finally { fs.closeSync(handle); }
    fs.renameSync(stage, file);
  } finally { fs.rmSync(stage, { force: true }); }
}
