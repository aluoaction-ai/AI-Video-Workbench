import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createPackage, extractFile, listPackage } from '@electron/asar';
import { getCurrentFuseWire, FuseV1Options } from '@electron/fuses';

const executable = path.resolve(process.argv[2] ?? '');
assert(process.argv[2], 'Pass the full path to the installed workbench executable.');
const live = path.dirname(executable);
const cache = path.resolve('.build-cache');
await mkdir(cache, { recursive: true });
const stage = await mkdtemp(path.join(cache, 'stage-asar-'));
const original = path.join(live, 'resources', 'app.asar');
const candidate = path.join(cache, 'candidate-app.asar');
const wire = await getCurrentFuseWire(executable);
assert.equal(wire[FuseV1Options.EnableEmbeddedAsarIntegrityValidation], '0'.charCodeAt(0),
  'This executable validates ASAR integrity and needs a matched signed build.');
const previous = JSON.parse(extractFile(original, 'package.json').toString('utf8'));
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
await cp(path.resolve('dist'), path.join(stage, 'dist'), { recursive: true });
await writeFile(path.join(stage, 'package.json'), JSON.stringify({ ...previous, version }, null, 2));
await createPackage(stage, candidate);
const contents = listPackage(candidate).map(file => file.replaceAll('\\', '/'));
for (const expected of ['/dist/main.cjs', '/dist/preload.cjs', '/dist/icon.ico', '/dist/renderer/index.html', '/package.json']) {
  assert(contents.includes(expected), 'Missing packaged code: ' + expected);
}
if (process.argv.includes('--qa-copy')) {
  const temp = await mkdtemp(path.join(cache, 'qa-installed-'));
  const copy = path.join(temp, 'win-unpacked');
  await cp(live, copy, {
    recursive: true,
    filter: source => path.dirname(source) !== live || path.basename(source) !== 'data' && !/^uninstall /i.test(path.basename(source)),
  });
  await cp(candidate, path.join(copy, 'resources', 'app.asar'));
  console.log('QA_EXECUTABLE=' + path.join(copy, path.basename(executable)));
}
console.log('CANDIDATE_ASAR=' + candidate);
