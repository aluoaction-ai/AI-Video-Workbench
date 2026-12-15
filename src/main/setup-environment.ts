import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { Component, Scan } from '../shared';
import { errorText, getConfig, updateConfig } from './config';
import { data, managed } from './portable';
import { maintain, scanTools } from './tools';

const components = ['node', 'antigravity', 'codex'] as const;
const names = { node: 'Node.js + npm', antigravity: 'Antigravity CLI', codex: 'Codex CLI' } as const;
const emptyScan: Scan = { node: null, chrome: null, antigravity: null, codex: null };
const statusFile = () => managed(data, '.setup-status.ini');
const logFile = () => managed(data, 'setup.log');

function status(phase: 'busy' | 'done' | 'error', detail: string, scan: Scan) {
  const line = (value: string) => value.replace(/[\r\n\u0000]/g, ' ').slice(0, 400);
  const values = ['[environment]', 'state=' + phase, 'message=' + line(detail),
    'source=' + (getConfig().source === 'official' ? 'official' : 'mirror')];
  for (const component of components) {
    const match = scan[component];
    const info = match?.ready ? '已检测 v' + match.version +
      (match.npm ? ' / npm v' + match.npm : '') + (match.builtin ? '（已装入工作台）' : '（本机可用）') :
      match ? '版本或 npm 不符合要求 · v' + match.version : phase === 'busy' ? '正在检测…' : '未检测到';
    values.push(component + '=' + line(info), component + '_ready=' + (match?.ready ? '1' : '0'));
  }
  const stage = managed(data, '.setup-' + randomUUID() + '.tmp');
  try {
    fs.writeFileSync(stage, '\ufeff' + values.join('\r\n') + '\r\n', { encoding: 'utf16le', flag: 'wx' });
    fs.renameSync(stage, statusFile());
  } finally { fs.rmSync(stage, { force: true }); }
}

export async function runSetupEnvironment(args: string[]) {
  const [action, source, choices = ''] = args;
  let scan = emptyScan;
  let lastUpdate = 0;
  const record = (value: string) => fs.appendFileSync(logFile(), new Date().toISOString() + ' ' + value.replace(/[\r\n]/g, ' ') + '\r\n');
  try {
    status('busy', '正在检测本机和工作台环境…', scan);
    scan = await scanTools();
    if (action === 'probe') {
      status('done', '检测完成。可勾选需要补装的组件。', scan);
      return 0;
    }
    if (action !== 'install' || (source !== 'mirror' && source !== 'official')) throw new Error('安装参数无效');
    const requested = new Set(choices.split(',').filter(Boolean));
    if (![...requested].every(value => components.includes(value as typeof components[number])) || !requested.size) throw new Error('请选择要安装的组件');
    updateConfig({ source });
    const needsNode = !scan.node?.ready && components.some(component => component === 'codex' && requested.has(component) && !scan[component]?.ready);
    if (needsNode) requested.add('node');
    const failures: string[] = [];
    for (const component of components) {
      if (!requested.has(component) || scan[component]?.ready) continue;
      if (component === 'codex' && !scan.node?.ready) {
        failures.push(names[component] + ' 需要可用的 Node.js 和 npm');
        continue;
      }
      status('busy', '正在安装 ' + names[component] + '…', scan);
      try {
        scan = await maintain(component, 'install', log => {
          try {
            record('[' + names[component] + '] ' + log.text);
            if (Date.now() - lastUpdate > 800) {
              lastUpdate = Date.now();
              const percent = log.percent === undefined ? '' : ' (' + log.percent + '%)';
              status('busy', names[component] + percent + ' · ' + log.text, scan);
            }
          } catch { /* transient polling interference must not interrupt the installer */ }
        });
      } catch (error) {
        record(errorText(error));
        failures.push(names[component] + ' 安装失败。可切换下载源重试，详情见 data/setup.log。');
      }
    }
    status(failures.length ? 'error' : 'done', failures[0] ?? '所选组件已就绪。可以继续完成安装。', scan);
    return failures.length ? 1 : 0;
  } catch (error) {
    try {
      record(errorText(error));
      status('error', '环境操作失败。可继续安装工作台，详情见 data/setup.log。', scan);
    } catch { /* the launcher will surface a timeout if the installation directory cannot be written */ }
    return 1;
  }
}
