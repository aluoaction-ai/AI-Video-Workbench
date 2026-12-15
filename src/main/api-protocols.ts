import { resolveApiEndpoint } from '../api-presets';
import type { Effort, Engine, EngineMode } from '../shared';
import { errorText } from './config';

export type ApiImagePart = { mime: string; data: string; name?: string };
export type ApiStreamPart = { text?: string; thought?: string };

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const FORBIDDEN_HEADER_NAMES = new Set(['host', 'content-length', 'transfer-encoding', 'connection', 'keep-alive', 'upgrade']);

const asString = (value: unknown) => typeof value === 'string' ? value : '';

export function engineProxy(engine: Pick<Engine, 'network'>): string | undefined {
  return engine.network === 'direct' ? '' : undefined;
}

export function sanitizeCustomHeaders(raw?: Record<string, string>): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    const name = key.trim();
    if (!name || typeof value !== 'string') continue;
    if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,80}$/.test(name)) continue;
    if (FORBIDDEN_HEADER_NAMES.has(name.toLowerCase())) continue;
    const cleanedValue = value.replace(/[\r\n\0]/g, '').trim().slice(0, 1024);
    if (cleanedValue) clean[name] = cleanedValue;
  }
  return clean;
}

export function buildAuthHeaders(engine: Pick<Engine, 'protocol' | 'key' | 'customHeaders'>): Record<string, string> {
  const headers: Record<string, string> = {
    ...sanitizeCustomHeaders(engine.customHeaders),
    'Content-Type': 'application/json',
  };
  const key = (engine.key ?? '').trim();
  if (engine.protocol === 'gemini') {
    if (key) headers['x-goog-api-key'] = key;
  } else if (engine.protocol === 'anthropic') {
    headers['anthropic-version'] = headers['anthropic-version'] || '2023-06-01';
    if (key) headers['x-api-key'] = key;
  } else {
    if (key) headers.Authorization = 'Bearer ' + key;
  }
  return headers;
}

export function buildModelsRequest(engine: Pick<Engine, 'baseUrl' | 'protocol' | 'key' | 'customHeaders'>) {
  const url = resolveApiEndpoint(engine.baseUrl, engine.protocol, 'models');
  const headers = buildAuthHeaders(engine);
  delete headers['Content-Type'];
  return { url, headers };
}

function geminiThinking(model: string, effort: Effort | undefined) {
  if (!effort) return undefined;
  if (/gemini-3|gemini-4/i.test(model)) {
    const pro = /pro|argon/i.test(model);
    return {
      includeThoughts: true,
      thinkingLevel: effort === 'fast' ? (pro ? 'LOW' : 'MINIMAL') : effort === 'low' ? 'LOW' : effort === 'medium' && !pro ? 'MEDIUM' : 'HIGH',
    };
  }
  return {
    includeThoughts: true,
    thinkingBudget: { fast: /pro/i.test(model) ? 128 : 0, low: 1024, medium: 4096, high: 12000, xhigh: 24000 }[effort],
  };
}

export function buildApiRequest(
  engine: Pick<Engine, 'baseUrl' | 'protocol' | 'key' | 'customHeaders'>,
  model: string,
  prompt: string,
  images: ApiImagePart[],
  effort: Effort | undefined,
  stream: boolean,
) {
  const cleanModel = model.trim();
  const url = resolveApiEndpoint(engine.baseUrl, engine.protocol, 'chat', cleanModel, stream);
  const headers = buildAuthHeaders(engine);
  let body: Record<string, unknown>;

  if (engine.protocol === 'gemini') {
    body = {
      contents: [{
        role: 'user',
        parts: [
          { text: prompt },
          ...images.map(part => ({ inlineData: { mimeType: part.mime, data: part.data } })),
        ],
      }],
    };
    const thinking = geminiThinking(cleanModel, effort);
    if (thinking) body.generationConfig = { thinkingConfig: thinking };
  } else if (engine.protocol === 'anthropic') {
    body = {
      model: cleanModel,
      max_tokens: 8192,
      stream,
      messages: [{
        role: 'user',
        content: images.length
          ? [
              { type: 'text', text: prompt },
              ...images.map(image => ({ type: 'image', source: { type: 'base64', media_type: image.mime, data: image.data } })),
            ]
          : prompt,
      }],
    };
    if (effort && effort !== 'fast') {
      body.thinking = { type: 'adaptive' };
      body.output_config = { effort: effort === 'xhigh' ? 'max' : effort };
    }
  } else if (engine.protocol === 'openai-responses') {
    body = {
      model: cleanModel,
      stream,
      input: images.length
        ? [{
            role: 'user',
            content: [
              { type: 'input_text', text: prompt },
              ...images.map(image => ({ type: 'input_image', image_url: 'data:' + image.mime + ';base64,' + image.data })),
            ],
          }]
        : prompt,
    };
    if (effort && effort !== 'fast') {
      body.reasoning = {
        effort: effort === 'xhigh' ? 'high' : effort,
        summary: 'auto',
      };
    }
  } else {
    body = {
      model: cleanModel,
      stream,
      messages: [{
        role: 'user',
        content: images.length
          ? [
              { type: 'text', text: prompt },
              ...images.map(image => ({ type: 'image_url', image_url: { url: 'data:' + image.mime + ';base64,' + image.data } })),
            ]
          : prompt,
      }],
    };
    if (effort) body.reasoning_effort = effort === 'fast' ? 'none' : effort;
  }

  return { url, headers, body };
}

function extractResponsesOutput(obj: any): ApiStreamPart[] {
  const parts: ApiStreamPart[] = [];
  if (Array.isArray(obj?.output)) {
    for (const item of obj.output) {
      if (item?.type === 'reasoning') {
        const summaries = Array.isArray(item.summary) ? item.summary : [];
        for (const s of summaries) {
          const text = asString(s?.text);
          if (text) parts.push({ thought: text });
        }
      } else if (item?.type === 'message' && Array.isArray(item.content)) {
        for (const block of item.content) {
          if (block?.type === 'output_text' || block?.type === 'text') {
            const text = asString(block?.text);
            if (text) parts.push({ text });
          } else if (block?.type === 'refusal' && typeof block?.refusal === 'string') {
            parts.push({ text: block.refusal });
          }
        }
      }
    }
  }
  if (!parts.some(p => p.text) && typeof obj?.output_text === 'string' && obj.output_text) {
    parts.push({ text: obj.output_text });
  }
  return parts;
}

export function parseApiEventParts(protocol: EngineMode, value: any, isStreamEvent = false): ApiStreamPart[] {
  if (!value || typeof value !== 'object') return [];
  if (value.error) {
    const msg = typeof value.error === 'string' ? value.error : asString(value.error?.message) || asString(value.error?.type) || '接口返回错误';
    throw new Error(msg);
  }
  if (protocol === 'gemini') {
    const rawParts = value?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(rawParts)) return [];
    return rawParts
      .filter((item: any) => typeof item?.text === 'string' && item.text)
      .map((item: any) => item.thought ? { thought: item.text } : { text: item.text });
  }
  if (protocol === 'anthropic') {
    if (value.type === 'error') {
      throw new Error(asString(value.error?.message) || 'Anthropic 接口返回错误');
    }
    if (value.type === 'content_block_delta') {
      const delta = value.delta;
      if (delta?.type === 'thinking_delta' || typeof delta?.thinking === 'string') {
        return delta?.thinking ? [{ thought: delta.thinking }] : [];
      }
      if (delta?.type === 'text_delta' || typeof delta?.text === 'string') {
        return delta?.text ? [{ text: delta.text }] : [];
      }
      return [];
    }
    if (value.type === 'content_block_start') {
      const block = value.content_block;
      if (block?.type === 'thinking' && block?.thinking) return [{ thought: block.thinking }];
      if (block?.type === 'text' && block?.text) return [{ text: block.text }];
      return [];
    }
    if (Array.isArray(value.content)) {
      const out: ApiStreamPart[] = [];
      for (const block of value.content) {
        if (block?.type === 'thinking' && typeof block.thinking === 'string' && block.thinking) out.push({ thought: block.thinking });
        else if ((block?.type === 'text' || !block?.type) && typeof block?.text === 'string' && block.text) out.push({ text: block.text });
      }
      return out;
    }
    return [];
  }
  if (protocol === 'openai-responses') {
    const type = asString(value.type);
    if (type === 'response.failed') {
      throw new Error(asString(value.response?.error?.message) || 'Responses 请求执行失败');
    }
    if (type === 'response.output_text.delta') {
      return typeof value.delta === 'string' && value.delta ? [{ text: value.delta }] : [];
    }
    if (type === 'response.reasoning_summary_text.delta' || type === 'response.reasoning_text.delta') {
      return typeof value.delta === 'string' && value.delta ? [{ thought: value.delta }] : [];
    }
    if (type === 'response.completed') {
      // Only return completed snapshot if caller handles non-duplicated fallback (handled in stream loop)
      return isStreamEvent ? [] : extractResponsesOutput(value.response);
    }
    if (!type && (Array.isArray(value.output) || typeof value.output_text === 'string')) {
      return extractResponsesOutput(value);
    }
    return [];
  }
  // Default: OpenAI Chat Completions
  const item = value?.choices?.[0]?.delta ?? value?.choices?.[0]?.message;
  if (!item) return [];
  const text = typeof item.content === 'string'
    ? item.content
    : Array.isArray(item.content)
      ? item.content.map((entry: any) => asString(entry?.text)).join('')
      : '';
  const thought = asString(item.reasoning_content) || asString(item.reasoning);
  const out: ApiStreamPart[] = [];
  if (thought) out.push({ thought });
  if (text) out.push({ text });
  return out;
}

/**
 * Splits inline `<think>...</think>` blocks emitted by open-source OpenAI-compatible models
 * (DeepSeek-R1, QwQ, Qwen3, Ollama) into separate `{ thought }` and `{ text }` chunks.
 */
export function createThinkTagSplitter(emit: (part: ApiStreamPart) => void) {
  let inThink = false;
  let pending = '';

  function flushSafe(final = false) {
    while (pending.length) {
      if (inThink) {
        const end = pending.indexOf('</think>');
        if (end !== -1) {
          const chunk = pending.slice(0, end);
          if (chunk) emit({ thought: chunk });
          pending = pending.slice(end + 8);
          inThink = false;
          continue;
        }
        if (final) {
          emit({ thought: pending });
          pending = '';
          return;
        }
        const keep = Math.min(7, pending.length);
        const safe = pending.slice(0, pending.length - keep);
        if (safe) emit({ thought: safe });
        pending = pending.slice(pending.length - keep);
        return;
      } else {
        const start = pending.indexOf('<think>');
        if (start !== -1) {
          const chunk = pending.slice(0, start);
          if (chunk) emit({ text: chunk });
          pending = pending.slice(start + 7);
          inThink = true;
          continue;
        }
        if (final) {
          emit({ text: pending });
          pending = '';
          return;
        }
        const keep = Math.min(6, pending.length);
        const safe = pending.slice(0, pending.length - keep);
        if (safe) emit({ text: safe });
        pending = pending.slice(pending.length - keep);
        return;
      }
    }
  }

  return {
    push(part: ApiStreamPart) {
      if (part.thought) emit({ thought: part.thought });
      if (part.text) {
        pending += part.text;
        flushSafe(false);
      }
    },
    finish() {
      flushSafe(true);
    },
  };
}

export async function readBoundedText(response: Response, maxBytes = MAX_RESPONSE_BYTES): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        throw new Error(`服务响应体积超出安全上限（${Math.round(maxBytes / 1024 / 1024)} MiB）`);
      }
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function redactSecrets(input: string, secrets: (string | undefined)[] = []): string {
  let out = input;
  for (const secret of secrets) {
    const token = (secret ?? '').trim();
    if (token && token.length >= 4) out = out.replaceAll(token, '[已隐藏]');
  }
  out = out
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [已隐藏]')
    .replace(/\bsk-(?:ant-|proj-|or-v1-)?[A-Za-z0-9_-]{12,}/g, '[已隐藏]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}/g, '[已隐藏]')
    .replace(/\bxai-[A-Za-z0-9_-]{12,}/g, '[已隐藏]');
  return out;
}

export function formatApiError(status: number, rawBody: string, secrets: (string | undefined)[] = []): string {
  let detail = '';
  const trimmed = rawBody.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      const errObj = Array.isArray(parsed) ? parsed[0]?.error ?? parsed[0] : parsed?.error ?? parsed;
      detail = asString(errObj?.message) || asString(errObj?.detail) || asString(errObj?.msg) || asString(parsed?.message) || '';
      const code = asString(errObj?.code) || asString(errObj?.type);
      if (code && detail && !detail.includes(code)) detail = `[${code}] ${detail}`;
    } catch { /* fallback to raw slice */ }
  }
  if (!detail) detail = trimmed.slice(0, 320);
  const safeDetail = redactSecrets(errorText(detail), secrets).slice(0, 420);
  const hint = status === 401 ? '（API Key 无效或权限不足）'
    : status === 403 ? '（拒绝访问，请检查账号权限或出口地区/代理）'
    : status === 404 ? '（接口路径或模型名不存在，请检查协议、Base URL 与模型 ID）'
    : status === 429 ? '（请求过于频繁或额度不足）'
    : '';
  return `HTTP ${status}${hint}${safeDetail ? ' · ' + safeDetail : ''}`;
}
