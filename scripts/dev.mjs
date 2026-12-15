import './bundle.mjs';
import { build } from 'vite';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { ensureElectron } from './electron-runtime.mjs';

await build();
const electron = path.join(await ensureElectron(path.resolve('.build-cache')), 'electron.exe');
const child = spawn(electron, ['.'], { stdio: 'inherit' });
child.on('exit', code => { process.exitCode = code ?? 0; });
