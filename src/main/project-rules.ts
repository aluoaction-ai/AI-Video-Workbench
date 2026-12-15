import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import template from './WORKBENCH_AGENTS.md';
import { appDataPath, writeText } from './portable';

const projectDefault = '# 工程专属 AGENTS.md\n\n在这里记录本工程的目录名称、文件分类和集数约定。已确认的对话纠偏规则会追加到下方。\n';
export const ruleLimit = 24_000;
function rulePath(id?: string) {
  if (id === undefined) return appDataPath('agents', 'WORKBENCH_AGENTS.md');
  if (!/^[a-f0-9]{24}$/.test(id)) throw new Error('工程 ID 无效');
  return appDataPath('projects', id, 'AGENTS.md');
}
export function readRules(id?: string) {
  const file = rulePath(id);
  const defaults = id ? projectDefault : template;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat) writeText(file, defaults);
  else if (!stat.isFile() || stat.size > ruleLimit * 4) throw new Error('工程识别规范文件超出读取范围');
  const text = fs.readFileSync(file, 'utf8');
  if (text.length > ruleLimit) throw new Error('工程识别规范最多 24,000 字符');
  return { text, revision: createHash('sha256').update(text).digest('hex') };
}
export function saveRules(id: string | undefined, value: unknown, revision: unknown, reset = false) {
  const current = readRules(id);
  if (current.revision !== revision) throw new Error('规范已更新，请重新打开后再编辑');
  const text = reset ? (id ? projectDefault : template) : value;
  if (typeof text !== 'string' || text.length > ruleLimit || text.includes('\0') || (!id && !text.trim())) throw new Error('请填写有效规范，最多 24,000 字符');
  writeText(rulePath(id), text);
  return readRules(id);
}
export function appendRule(id: string, text: string) {
  const current = readRules(id);
  const line = '- ' + text.trim().replace(/[\r\n\t]+/g, ' ').slice(0, 600);
  if (!current.text.split(/\r?\n/).includes(line)) saveRules(id, current.text.trimEnd() + '\n\n' + line + '\n', current.revision);
}
export function promptRules(id: string) {
  return '【WORKBENCH_AGENTS.md】\n' + readRules().text + '\n【PROJECT_AGENTS.md】\n' + readRules(id).text;
}
