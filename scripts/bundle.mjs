import { build } from 'esbuild';
import { copyFile } from 'node:fs/promises';

await build({
  entryPoints: { main: 'src/main/main.ts', preload: 'src/preload.ts', 'pdf-extract':'src/main/pdf-extract.ts' },
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
  external: ['electron'],
  loader: { '.md': 'text' },
  bundle: true,
  legalComments: 'linked',
  logLevel: 'info',
});

await copyFile('build/icon.ico','dist/icon.ico');
