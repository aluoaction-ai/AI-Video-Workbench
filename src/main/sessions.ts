import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { EpisodeSession, MemorySummary, PromptInputs, Segment, SessionTurn } from '../shared';
import { appDataPath, readJson, writeJson } from './portable';
import { episodeOf, projectGet, seriesScripts } from './projects';
import { objectPayload, textPayload, type Handler } from './bridge';
import { budgetFor, parseOutput, routedText, type InputImage } from './engines';
import { estimateTokens } from '../shared';
import { normalizeRoute } from './config';
import { streamAgent } from './agent-engine';
import { readSkills } from './content';
import { scriptVariant } from './project-catalog';
import type { TaskRuntime } from './tasks';

const retainedTurns = 3;
const maximumTurns = 6;
const busy = new Set<string>();
const emptyMemory = (): MemorySummary => ({ style: '', characters: '', revisions: '', openQuestions: '' });
const summaryKeys = ['style', 'characters', 'revisions', 'openQuestions'] as const;
const textOf = (value: unknown, limit: number) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const activeTurns = (session: RecordFile) => session.turns.filter(turn => turn.time > (session.contextResetAt ?? 0));
const hasSummary = (summary: MemorySummary) => summaryKeys.some(key => Boolean(summary[key]?.trim()));

function fileFor(projectId: string, episode: string) {
  episodeOf(projectGet(projectId), episode);
  const safe = /^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/.test(episode) && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(episode);
  const filename = safe ? episode : '~' + createHash('sha256').update(episode).digest('hex').slice(0, 32);
  return appDataPath('sessions', projectId, filename + '.json');
}
type RecordFile = EpisodeSession & { seen: Record<string, string> };
function fresh(episode: string): RecordFile {
  return { episode, summary: emptyMemory(), turns: [], total: 0, compressed: 0, tokens: 0, updated: 0, seen: {} };
}
function read(file: string, episode: string) {
  const session=readJson<RecordFile>(file, fresh(episode));
  session.turns=session.turns.map(turn=>({...turn,route:normalizeRoute(turn.route)}));
  return session;
}
function save(file: string, session: RecordFile) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  session.updated = Math.max(Date.now(), session.updated + 1);
  writeJson(file, session);
}
function publicView(session: RecordFile): EpisodeSession {
  const { seen: _seen, ...clean } = session;
  return clean;
}
function summaryFrom(raw: unknown): MemorySummary {
  const data = objectPayload<Partial<MemorySummary>>(raw);
  return Object.fromEntries(summaryKeys.map(key => [key, textOf(data[key], 2400)])) as unknown as MemorySummary;
}
async function lock<T>(file: string, run: () => Promise<T>) {
  if (busy.has(file)) throw new Error('本集对话正在处理，请稍候');
  busy.add(file);
  try { return await run(); } finally { busy.delete(file); }
}
function history(session: RecordFile) {
  const recent = activeTurns(session);
  if (!recent.length && !hasSummary(session.summary)) return '';
  return JSON.stringify({
    ...(hasSummary(session.summary) ? { summary: session.summary } : {}),
    recent: recent.map(turn => ({
      user: turn.user.slice(0, 1200),
      reply: turn.reply.slice(0, 1500),
      prompts: turn.prompts.map(p => ({ title: p.title, text: p.text.slice(0, 3500) })),
      shot: turn.shot,
      references: turn.references,
    })),
  });
}

function compactLocally(session: RecordFile): boolean {
  const active = activeTurns(session);
  const older = active.slice(0, -retainedTurns);
  if (!older.length) return false;
  const lines = older.map(turn => {
    const titles = turn.prompts.map(p => p.title).filter(Boolean).join(' / ');
    return `- [${turn.shot}] 要求：${turn.user.replace(/\s+/g, ' ').slice(0, 120)}${titles ? ' → 产出：' + titles.slice(0, 80) : ''}`;
  });
  const combined = [session.summary.revisions, ...lines].filter(Boolean).join('\n');
  session.summary.revisions = combined.slice(-2200);
  session.contextResetAt = Math.max(session.contextResetAt ?? 0, older[older.length - 1].time);
  session.compressed += older.length;
  return true;
}

async function compress(session: RecordFile, route: string, model?: string,signal?:AbortSignal) {
  const active = activeTurns(session);
  const older = active.slice(0, -retainedTurns);
  if (!older.length) return false;
  const prompt = '你是影视制作会话的记忆整理器。合并已有摘要和较早对话，按事实提取已确认要求、角色及修改，区分尚待确定的事项。不要引入新内容。' +
    '只返回 JSON 对象，四个字符串字段 style（风格）、characters（角色）、revisions（修改）、openQuestions（待确认）。每项最多 1500 字。\n' +
    JSON.stringify({ summary: session.summary, turns: older.map(turn => ({ user: turn.user, reply: turn.reply, prompts: turn.prompts, shot: turn.shot, references: turn.references })) });
  const result=signal?(await streamAgent(route,prompt,{model,signal,images:[],push:()=>{}})).text:await routedText(route,prompt,false,{model});
  signal?.throwIfAborted();
  const merged = summaryFrom(parseOutput(result));
  if (!Object.values(merged).some(Boolean)) throw new Error('引擎没有返回有效的结构化摘要');
  session.summary = merged;
  session.contextResetAt = Math.max(session.contextResetAt ?? 0, older[older.length - 1].time);
  session.compressed += older.length;
  return true;
}

function cards(text: string) {
  try {
    const parsed = parseOutput(text) as { reply?: unknown; prompts?: unknown };
    if (Array.isArray(parsed?.prompts)) {
      const prompts = parsed.prompts.slice(0, 12).map(entry => ({
        title: textOf(entry?.title, 100) || '视频提示词', text: textOf(entry?.text, 30000),
      })).filter(entry => entry.text);
      if (prompts.length) {
        let remaining = 30000;
        for (const card of prompts) { card.text = card.text.slice(0, remaining); remaining -= card.text.length; }
        return { reply: textOf(parsed.reply, 24000) || '已整理视频提示词。', prompts: prompts.filter(card => card.text) };
      }
    }
  } catch { /* OpenAI-compatible gateways may return plain text */ }
  return { reply: '', prompts: [{ title: '视频提示词', text: text.trim().slice(0, 30000) }] };
}
function fingerprint(image: InputImage) {
  const stat = fs.statSync(image.file);
  return createHash('sha256').update(image.file + ':' + stat.size + ':' + stat.mtimeMs).digest('hex');
}
export async function continueSession(input: {
  project: string; episode: string; route: string; segment?: Segment; options: PromptInputs;
  permanent: string; series: { id: string; text: string }[]; images: InputImage[]; files:{images:InputImage[];notes:string[]}; signal:AbortSignal; push:(part:{text?:string;thought?:string})=>void; referenceNotes: string[]; update(detail: string): void; task?:TaskRuntime;
}) {
  const { project, episode, segment, route, options, permanent, images,files,signal,push,referenceNotes,update } = input;
  signal.throwIfAborted();
  const file = fileFor(project, episode);
  return lock(file, async () => {
    const session = read(file, episode);
    const budget = budgetFor(route, options.model);
    let series = input.series.map(item => '【' + item.id + '】\n' + item.text).join('\n\n');
    const fingerprints = images.map(image => ({ image, hash: fingerprint(image) }));
    const attachments = fingerprints.filter(({ image, hash }) => options.resendImages || session.seen[image.file] !== hash);
    const refs = [...referenceNotes, ...fingerprints.map(({ image, hash }) =>
      image.name + (attachments.some(entry => entry.hash === hash) ? '（本轮图像）' : '（曾发送图像，沿用名称与记忆）'))];
    const request = options.instructions.trim() || '按当前镜头和制作规则写一版可直接生成视频的提示词。';
    const notes=files.notes.length?'\n【额外附件】\n'+files.notes.join('\n'):'';
    const context = () => {
      const hist = history(session);
      return '你是影视分镜制作智能体。延续已确认的本集上下文，若当前要求明确修改早期决定，以当前要求为准。' +
        '输出 JSON {"reply":"Markdown 回复或审查意见","prompts":[{"title":"镜头或方案名","text":"可直接使用的视频提示词"}]}。' +
        '\n【永驻上下文】\n' + permanent +
        (series ? '\n【全剧背景及其他集】\n' + series : '') +
        (hist ? '\n【本集最近对话】\n' + hist : '') +
        '\n【当前轮参考资产】\n' + refs.join('\n') +
        notes + '\n【当前请求】\n' + request;
    };
    const cost = () => estimateTokens(context()) + (attachments.length+files.images.length)*1400;
    const liveTurns = activeTurns(session);
    if (liveTurns.length >= maximumTurns || (liveTurns.length > retainedTurns && cost() >= budget.tokens * budget.compression / 100)) {
      update('本地整理较早对话并保留最近三轮（0 CLI 额度）');
      if (compactLocally(session)) {
        session.tokens = cost();
        save(file, session);
      }
    }
    if (cost() > budget.tokens && series) {
      // Zero-quota local trim first: keep up to available char budget without burning extra CLI calls
      const original = series;
      series = '';
      const available = budget.tokens - cost() - 2000;
      if (available > 1500) {
        const charCap = Math.max(1500, Math.floor(available * 0.75));
        series = original.length > charCap
          ? original.slice(0, charCap) + '\n…（为节省 CLI 额度已自动截断其余集数正文，如需全剧联动可调大上下文上限）'
          : original;
      }
    }
    const estimate = cost();
    if (estimate > budget.tokens) throw new Error('完整本集、Skill 与当前附件超出该模型窗口。可选择更大的模型窗口、指定剧本片段或减少附件。');
    update('结合本集记忆生成提示词');
    const start=Date.now();
    let thoughtStart=0,thoughtEnd=0;
    const attached=attachments.map(entry=>entry.image);
    const streamed=await streamAgent(route,context(),{model:options.model,effort:options.effort,images:[...attached,...files.images],signal,
      activity:input.task?()=>input.task?.event():undefined,diagnostics:input.task?.diagnostics,actual:input.task?.actual,
      push:part=>{if(part.thought){thoughtEnd=Date.now();if(!thoughtStart)thoughtStart=thoughtEnd;}push(part);}});
    signal.throwIfAborted();
    const output = cards(streamed.text);
    if (!output.prompts.length || !output.prompts.some(card => card.text)) throw new Error('引擎没有返回视频提示词');
    const turn: SessionTurn = {
      id: randomUUID(), time: Date.now(), route, model: options.model, segmentId: segment?.id ?? '',
      shot: segment ? '镜' + segment.shot + ' 第' + segment.part + '段' : '本集对话出词', user: request, reply: output.reply, thinking:streamed.thought||undefined, elapsed:thoughtStart?thoughtEnd-start:undefined, prompts: output.prompts, references: refs,
    };
    for (const entry of attachments) session.seen[entry.image.file] = entry.hash;
    session.seen = Object.fromEntries(Object.entries(session.seen).slice(-400));
    const { instructions: _instructions, resendImages: _resend, files:_files, ...prefs } = options;
    session.prefs = prefs;
    session.turns.push(turn);
    session.total++;
    session.tokens = estimate;
    save(file, session);
    return { output: output.prompts[0].text, updated: session.updated };
  });
}

async function condenseSeries(text: string, route: string, model: string | undefined, window: number, available: number,signal:AbortSignal) {
  const size = Math.max(8000, Math.floor(window / 1.4));
  const parts: string[] = [];
  for (let offset = 0; offset < text.length; offset += size) parts.push(text.slice(offset, offset + size));
  if (parts.length > 18) throw new Error('全剧超过当前模型可分批处理的规模，请设置更大窗口或调整剧本范围');
  const cap = Math.min(3000, Math.max(200, Math.floor(available / (parts.length * 1.4))));
  const summaries: string[] = [];
  for (const part of parts) {
    signal.throwIfAborted();
    const {text:summary}=await streamAgent(route,'归纳后续出词使用的全剧背景，保留各集人物关系、设定、关键事件与伏笔，保留集数标记。直接返回文本，不超过 '+cap+' 字。\n'+part,{model,signal,images:[],push:()=>{}});
    summaries.push(summary.slice(0, cap));
  }
  return '其他集整体摘要（本集剧本原文见上方）：\n' + summaries.join('\n');
}

export const sessionHandlers: Record<string, Handler> = {
  'session:estimate': async (projectId, episodeId, engine, model, mode, excerpt, skills, variant) => {
    const episode = textPayload(episodeId);
    const project = projectGet(textPayload(projectId));
    const active = read(fileFor(project.id, episode), episode);
    const scripts = mode === 'excerpt' || mode === 'none' ? { focus: mode === 'excerpt' && typeof excerpt === 'string' ? excerpt.slice(0, 150000) : '', series: [] } :
      await seriesScripts(project, episode, mode === 'series', scriptVariant(variant));
    const rules = readSkills(project.id).filter(skill => skill.enabled && Array.isArray(skills) && skills.includes(skill.id));
    const tokens = estimateTokens(scripts.focus) + scripts.series.reduce((sum, item) => sum + estimateTokens(item.text), 0) +
      rules.reduce((sum, skill) => sum + estimateTokens(skill.text), 0) + estimateTokens(history(active));
    return { tokens, budget: budgetFor(typeof engine === 'string' ? engine : '', typeof model === 'string' ? model : ''), episodes: scripts.series.length };
  },
  'session:get': (projectId, episodeId) => {
    const episode = textPayload(episodeId);
    return publicView(read(fileFor(textPayload(projectId), episode), episode));
  },
  'session:summary': (projectId, episodeId, value, revision) => {
    const episode = textPayload(episodeId);
    const file = fileFor(textPayload(projectId), episode);
    return lock(file, async () => {
      const session = read(file, episode);
      if (session.updated !== revision) throw new Error('本集记忆已更新，请刷新再编辑');
      session.summary = summaryFrom(value);
      save(file, session);
      return publicView(session);
    });
  },
  'session:compress': (projectId, episodeId, engine, model) => {
    const episode = textPayload(episodeId);
    const file = fileFor(textPayload(projectId), episode);
    return lock(file, async () => {
      const session = read(file, episode);
      // Zero-quota local compaction first; only uses AI if explicitly requested via engine !== 'local'
      const changed = engine === 'local'
        ? compactLocally(session)
        : await compress(session, textPayload(engine), typeof model === 'string' ? model.slice(0, 160) : undefined);
      if (changed) {
        session.tokens = estimateTokens(history(session));
        save(file, session);
      }
      return publicView(session);
    });
  },
  'session:resetContext': (projectId, episodeId) => {
    const episode = textPayload(episodeId);
    const file = fileFor(textPayload(projectId), episode);
    return lock(file, async () => {
      const session = read(file, episode);
      session.contextResetAt = Math.max(Date.now(), session.turns.at(-1)?.time ?? 0);
      session.summary = emptyMemory();
      session.seen = {};
      session.tokens = 0;
      save(file, session);
      return publicView(session);
    });
  },
  'session:clear': (projectId, episodeId, revision) => {
    const episode = textPayload(episodeId);
    const file = fileFor(textPayload(projectId), episode);
    return lock(file, async () => {
      const previous = read(file, episode);
      if (previous.updated !== revision) throw new Error('本集记忆已更新，请刷新再清空');
      const session = fresh(episode);
      session.prefs = previous.prefs;
      save(file, session);
      return publicView(session);
    });
  },
};

