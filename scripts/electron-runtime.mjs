import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const require = createRequire(import.meta.url);
export async function ensureElectron(cache) {
  const metadata = require('electron/package.json');
  const home = path.dirname(require.resolve('electron/package.json'));
  const dist = path.join(home, 'dist');
  const program = path.join(dist, 'electron.exe');
  try {
    await access(program);
    return dist;
  } catch { /* download the matching distribution inside the workbench */ }
  const version = 'v' + metadata.version;
  const name = 'electron-' + version + '-win32-x64.zip';
  const archive = path.join(cache, name);
  await mkdir(cache, { recursive: true });
  const expected = require('electron/checksums.json')[name];
  if (!expected) throw new Error('Electron release checksum is missing');
  const verify = async () => {
    const digest = createHash('sha256');
    try {
      for await (const chunk of createReadStream(archive)) digest.update(chunk);
      return digest.digest('hex') === expected;
    } catch { return false; }
  };
  if (!(await verify())) {
    const mirror = process.env.ELECTRON_MIRROR || 'https://cdn.npmmirror.com/binaries/electron/';
    const url = new URL(version + '/' + name, mirror).href;
    execFileSync('curl.exe', ['-fLsS', '--retry', '2', '--max-time', '210', '-o', archive, url], { stdio: 'inherit', windowsHide: true });
    if (!(await verify())) throw new Error('Electron SHA-256 verification failed');
  }
  await mkdir(dist, { recursive: true });
  execFileSync('tar.exe', ['-xf', archive, '-C', dist], { stdio: 'inherit', windowsHide: true });
  await writeFile(path.join(home, 'path.txt'), 'electron.exe');
  return dist;
}
