import { cp, mkdir, mkdtemp, copyFile, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { ensureElectron } from './electron-runtime.mjs';

const project = process.cwd();
const cache = path.join(project, '.build-cache');
const temp = path.join(cache, 'tmp');
const require = createRequire(import.meta.url);
await mkdir(temp, { recursive: true });
Object.assign(process.env, {
  TEMP: temp, TMP: temp, TMPDIR: temp,
  ELECTRON_CACHE: path.join(cache, 'electron'),
  ELECTRON_BUILDER_CACHE: path.join(cache, 'electron-builder'),
  CSC_IDENTITY_AUTO_DISCOVERY: process.env.CSC_LINK || process.env.WIN_CSC_LINK ? 'true' : 'false',
});

const staging = await mkdtemp(path.join(cache, 'app-'));
const output = await mkdtemp(path.join(cache, 'setup-build-'));
await cp(path.join(project, 'dist'), path.join(staging, 'dist'), { recursive: true });
const metadata = JSON.parse(await readFile(path.join(project, 'package.json'), 'utf8'));
await writeFile(path.join(staging, 'package.json'), JSON.stringify(Object.fromEntries(
  ['name', 'version', 'description', 'author', 'main', 'private'].map(key => [key, metadata[key]]),
), null, 2));

async function collectInstalledFiles(directory, base = '') {
  const script = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!/^[A-Za-z0-9._ -]+$/.test(entry.name)) throw new Error('Invalid installer manifest path');
    const relative = base + '\\' + entry.name;
    if (entry.isDirectory()) {
      script.push(...await collectInstalledFiles(path.join(directory, entry.name), relative));
      script.push('RMDir "$INSTDIR' + relative + '"');
    } else if (entry.isFile()) {
      script.push('Delete "$INSTDIR' + relative + '"');
    }
  }
  return script;
}

const { build, Platform, Arch } = require('electron-builder');
const setup = 'AI-Video-Workbench-Setup-' + metadata.version + '-x64.exe';
const template = Array.isArray(metadata.build.publish) ? metadata.build.publish[0] : metadata.build.publish;
const releaseRepo = process.env.WORKBENCH_GITHUB_REPO ?? (template?.owner?.startsWith('YOUR_') ? '' : template?.owner && template?.repo ? template.owner + '/' + template.repo : '');
if (releaseRepo && !/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(releaseRepo)) throw new Error('WORKBENCH_GITHUB_REPO must be owner/repository');
const [owner, repo] = releaseRepo.split('/');
const publishOverride = !releaseRepo
  ? { publish: null }
  : process.env.WORKBENCH_GITHUB_REPO
    ? { publish: { ...template, owner, repo } }
    : {};
await build({
  projectDir: project,
  targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
  publish: 'never',
  config: {
    ...publishOverride,
    appId: 'local.aivideo.workbench',
    productName: 'AI Video Workbench',
    executableName: 'AI-Video-Workbench',
    extraFiles: [{from:path.resolve(project,metadata.build.win.icon),to:'icon.ico'}],
    electronVersion: metadata.devDependencies.electron.replace(/^\^/, ''),
    electronDist: await ensureElectron(cache),
    directories: { app: staging, output, buildResources: path.join(project, 'build') },
    files: ['dist/**/*', 'package.json'],
    asar: true,
    npmRebuild: false,
    electronLanguages: ['en-US', 'zh-CN', 'zh-TW'],
    win: { icon: path.resolve(project, metadata.build.win.icon), signAndEditExecutable: true },
    afterPack: async ({ appOutDir }) => {
      await rm(path.join(appOutDir, 'resources', 'default_app.asar'), { force: true });
      const manifest = await collectInstalledFiles(appOutDir);
      if (!manifest.some(line => line.includes('\\resources\\app.asar'))) throw new Error('Missing packaged application');
      if (releaseRepo) manifest.push('Delete "$INSTDIR\\resources\\app-update.yml"');
      await writeFile(path.join(cache, 'setup-installed-files.nsh'), manifest.join('\n') + '\n');
    },
    nsis: {
      artifactName: setup,
      include: 'workbench-installer.nsh',
      oneClick: false,
      perMachine: false,
      allowElevation: false,
      allowToChangeInstallationDirectory: true,
      packElevateHelper: false,
      installerLanguages: ['zh_CN'],
      language: '2052',
      multiLanguageInstaller: false,
      createDesktopShortcut: 'always',
      createStartMenuShortcut: true,
      shortcutName: 'AI Video Workbench',
      differentialPackage: false,
    },
  },
});
const release = path.join(project, 'release');
await mkdir(release, { recursive: true });
const artifacts = (await readdir(output)).filter(file => file === setup || file === 'latest.yml' || file === setup + '.blockmap');
for (const file of artifacts) {
  const pending = path.join(output, 'deliver-' + file);
  await copyFile(path.join(output, file), pending);
  await rename(pending, path.join(release, file));
}
if (releaseRepo && !artifacts.includes('latest.yml')) throw new Error('GitHub update metadata latest.yml was not produced');
console.log(path.join(release, setup));
