import type { Engine, EngineMode } from './shared';

export type ProviderCategory = 'intl' | 'cn' | 'hub';

export interface ProtocolMeta {
  id: EngineMode;
  label: string;
  shortLabel: string;
  endpointHint: string;
  authNote: string;
  defaultBaseUrl: string;
}

export const protocolCatalog: ProtocolMeta[] = [
  {
    id: 'openai',
    label: 'OpenAI Chat Completions（通用兼容）',
    shortLabel: 'OpenAI Chat',
    endpointHint: 'POST /chat/completions',
    authNote: 'Authorization: Bearer <API Key> · 适配 DeepSeek / Qwen / Seed / Grok / MiniMax / 聚合站',
    defaultBaseUrl: 'https://api.openai.com/v1',
  },
  {
    id: 'openai-responses',
    label: 'OpenAI Responses API（Codex / GPT-5）',
    shortLabel: 'OpenAI Responses',
    endpointHint: 'POST /responses',
    authNote: 'Authorization: Bearer <API Key> · OpenAI 新一代官方响应协议，原生支持 Codex / GPT-5 / o 系列思考',
    defaultBaseUrl: 'https://api.openai.com/v1',
  },
  {
    id: 'anthropic',
    label: 'Anthropic Messages（Claude 协议）',
    shortLabel: 'Anthropic',
    endpointHint: 'POST /messages',
    authNote: 'x-api-key + anthropic-version · 适配 Claude 官方、DeepSeek / MiniMax Anthropic 兼容端点与中转站',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
  },
  {
    id: 'gemini',
    label: 'Google Gemini 原生协议',
    shortLabel: 'Gemini 原生',
    endpointHint: 'POST /models/{model}:generateContent',
    authNote: 'x-goog-api-key · 适配 Google AI Studio / Gemini / Antigravity 官方 API 密钥',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  },
];

export const protocolMetaById = Object.fromEntries(
  protocolCatalog.map(item => [item.id, item]),
) as Record<EngineMode, ProtocolMeta>;

export const engineModes: EngineMode[] = ['openai', 'openai-responses', 'anthropic', 'gemini'];

export interface ApiProviderPreset {
  id: string;
  name: string;
  badge: string;
  category: ProviderCategory;
  description: string;
  protocol: EngineMode;
  protocols?: EngineMode[];
  protocolBaseUrls?: Partial<Record<EngineMode, string>>;
  baseUrl: string;
  network: 'proxy' | 'direct';
  models: string[];
  allowEmptyKey?: boolean;
  keyHint?: string;
  modelHint?: string;
  docsUrl?: string;
  customHeaders?: Record<string, string>;
}

export const apiPresets: ApiProviderPreset[] = [
  {
    id: 'openai-codex',
    name: 'OpenAI / Codex API',
    badge: 'Codex API',
    category: 'intl',
    description: 'OpenAI 官方 API，同时支持 Responses（GPT-5 / Codex 原生）与 Chat Completions 协议。',
    protocol: 'openai-responses',
    protocols: ['openai-responses', 'openai'],
    baseUrl: 'https://api.openai.com/v1',
    network: 'proxy',
    models: ['gpt-5.4', 'gpt-5.2', 'o4-mini', 'o3', 'gpt-4.1', 'gpt-4o'],
    keyHint: 'sk-proj-... 或 sk-...',
    docsUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'anthropic-claude',
    name: 'Anthropic Claude',
    badge: 'Claude',
    category: 'intl',
    description: 'Claude 官方 Messages 协议，擅长长剧本文本理解、镜头逻辑推演与高质量出词。',
    protocol: 'anthropic',
    protocols: ['anthropic'],
    baseUrl: 'https://api.anthropic.com/v1',
    network: 'proxy',
    models: ['claude-opus-4-6', 'claude-sonnet-4-6', 'claude-sonnet-4-5', 'claude-3-7-sonnet-latest'],
    keyHint: 'sk-ant-api03-...',
    docsUrl: 'https://console.anthropic.com/settings/keys',
  },
  {
    id: 'google-gemini',
    name: 'Google Gemini / Antigravity API',
    badge: 'Gemini API',
    category: 'intl',
    description: 'Google AI Studio 官方原生接口，原生多模态识图与超长上下文；也可切换 OpenAI 兼容端点。',
    protocol: 'gemini',
    protocols: ['gemini', 'openai'],
    protocolBaseUrls: {
      gemini: 'https://generativelanguage.googleapis.com/v1beta',
      openai: 'https://generativelanguage.googleapis.com/v1beta/openai',
    },
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    network: 'proxy',
    models: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'],
    keyHint: 'AIzaSy...',
    docsUrl: 'https://aistudio.google.com/apikey',
  },
  {
    id: 'xai-grok',
    name: 'xAI Grok',
    badge: 'Grok',
    category: 'intl',
    description: 'xAI 官方 API，支持 OpenAI Chat 与 Responses 协议。',
    protocol: 'openai',
    protocols: ['openai', 'openai-responses'],
    baseUrl: 'https://api.x.ai/v1',
    network: 'proxy',
    models: ['grok-4', 'grok-3', 'grok-3-mini'],
    keyHint: 'xai-...',
    docsUrl: 'https://console.x.ai',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    badge: 'DeepSeek',
    category: 'cn',
    description: '国内直连高性价比推理与对话模型；同时支持 OpenAI 兼容与 Anthropic 协议端点。',
    protocol: 'openai',
    protocols: ['openai', 'anthropic'],
    protocolBaseUrls: {
      openai: 'https://api.deepseek.com/v1',
      anthropic: 'https://api.deepseek.com/anthropic',
    },
    baseUrl: 'https://api.deepseek.com/v1',
    network: 'direct',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    keyHint: 'sk-...',
    docsUrl: 'https://platform.deepseek.com/api_keys',
  },
  {
    id: 'volcengine-seed',
    name: '火山方舟 · 豆包 Seed',
    badge: 'Seed / 豆包',
    category: 'cn',
    description: '字节跳动火山方舟平台，适配豆包 Seed 1.6 系列与视觉理解，支持直连。',
    protocol: 'openai',
    protocols: ['openai', 'openai-responses'],
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    network: 'direct',
    models: ['doubao-seed-1-6-250615', 'doubao-seed-1-6-thinking-250615', 'doubao-1-5-pro-32k-250115'],
    keyHint: '火山方舟 API Key',
    modelHint: '既可填官方 Model ID，也可直接填你在火山方舟创建的推理接入点 ID（ep-2025...）',
    docsUrl: 'https://console.volcengine.com/ark',
  },
  {
    id: 'aliyun-qwen',
    name: '阿里通义千问 / 百炼 Qwen',
    badge: '阿里 Qwen',
    category: 'cn',
    description: '阿里云百炼 DashScope 兼容端点，覆盖 Qwen3、Qwen-Max、QwQ 及开源通义系列。',
    protocol: 'openai',
    protocols: ['openai'],
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    network: 'direct',
    models: ['qwen3-235b-a22b', 'qwen-max', 'qwen-plus', 'qwen-vl-max', 'qwq-plus', 'qwen2.5-72b-instruct'],
    keyHint: 'sk-...',
    docsUrl: 'https://bailian.console.aliyun.com',
  },
  {
    id: 'minimax',
    name: 'MiniMax',
    badge: 'MiniMax',
    category: 'cn',
    description: 'MiniMax 官方开放平台，支持 OpenAI Chat 与 Anthropic 兼容协议。',
    protocol: 'openai',
    protocols: ['openai', 'anthropic'],
    protocolBaseUrls: {
      openai: 'https://api.minimaxi.com/v1',
      anthropic: 'https://api.minimaxi.com/anthropic',
    },
    baseUrl: 'https://api.minimaxi.com/v1',
    network: 'direct',
    models: ['MiniMax-M1', 'MiniMax-Text-01', 'abab6.5s-chat'],
    keyHint: 'MiniMax API Key',
    docsUrl: 'https://platform.minimaxi.com',
  },
  {
    id: 'zhipu-glm',
    name: '智谱 GLM',
    badge: 'GLM',
    category: 'cn',
    description: '智谱开放平台 BigModel，支持 GLM-4.5 / GLM-4-Plus / 视觉理解。',
    protocol: 'openai',
    protocols: ['openai'],
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    network: 'direct',
    models: ['glm-4.5', 'glm-4-plus', 'glm-4v-plus'],
    keyHint: '智谱 API Key',
    docsUrl: 'https://open.bigmodel.cn',
  },
  {
    id: 'moonshot-kimi',
    name: '月之暗面 Kimi',
    badge: 'Kimi',
    category: 'cn',
    description: 'Moonshot 官方接口，长上下文剧本分析稳定，支持 Kimi K2 与 128K 系列。',
    protocol: 'openai',
    protocols: ['openai'],
    baseUrl: 'https://api.moonshot.cn/v1',
    network: 'direct',
    models: ['kimi-k2-0711-preview', 'moonshot-v1-128k', 'moonshot-v1-32k'],
    keyHint: 'sk-...',
    docsUrl: 'https://platform.moonshot.cn',
  },
  {
    id: 'siliconflow',
    name: '硅基流动 SiliconFlow',
    badge: '开源聚合',
    category: 'hub',
    description: '国内直连开源模型托管平台，一站调用 DeepSeek-R1/V3、Qwen3、GLM 等开源大模型。',
    protocol: 'openai',
    protocols: ['openai'],
    baseUrl: 'https://api.siliconflow.cn/v1',
    network: 'direct',
    models: ['deepseek-ai/DeepSeek-R1', 'deepseek-ai/DeepSeek-V3', 'Qwen/Qwen3-235B-A22B', 'Qwen/Qwen2.5-72B-Instruct'],
    keyHint: 'sk-...',
    docsUrl: 'https://cloud.siliconflow.cn',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter（全球聚合）',
    badge: 'OpenRouter',
    category: 'hub',
    description: '一个 Key 调用 Claude、GPT-5、Gemini、Grok、DeepSeek 等数百款主流与开源模型。',
    protocol: 'openai',
    protocols: ['openai'],
    baseUrl: 'https://openrouter.ai/api/v1',
    network: 'proxy',
    models: ['anthropic/claude-sonnet-4', 'openai/gpt-5', 'google/gemini-2.5-pro', 'deepseek/deepseek-r1', 'x-ai/grok-4'],
    keyHint: 'sk-or-v1-...',
    docsUrl: 'https://openrouter.ai/keys',
    customHeaders: {
      'HTTP-Referer': 'https://github.com/aluoaction-ai/AI-Video-Workbench',
      'X-Title': 'AI Video Workbench',
    },
  },
  {
    id: 'ollama-local',
    name: '本地 Ollama / LM Studio',
    badge: '本机离线',
    category: 'hub',
    description: '连接本机 127.0.0.1 开源推理服务，无需 Key、不走代理、零云端额度消耗。',
    protocol: 'openai',
    protocols: ['openai', 'openai-responses', 'anthropic'],
    baseUrl: 'http://127.0.0.1:11434/v1',
    network: 'direct',
    allowEmptyKey: true,
    models: ['qwen3:32b', 'qwen2.5:14b', 'deepseek-r1:14b', 'llama3.3'],
    keyHint: '本机服务可留空（LM Studio 默认端口 1234，Ollama 默认 11434）',
  },
  {
    id: 'custom-relay',
    name: '自定义中转站 / NewAPI / OneAPI',
    badge: '任意协议',
    category: 'hub',
    description: '自由切换 OpenAI Chat / Responses / Anthropic / Gemini 四种协议，适配自建或第三方网关。',
    protocol: 'openai',
    protocols: ['openai', 'openai-responses', 'anthropic', 'gemini'],
    baseUrl: 'https://api.openai.com/v1',
    network: 'proxy',
    models: ['gpt-5.4', 'claude-sonnet-4-6', 'gemini-2.5-pro', 'deepseek-chat'],
    keyHint: 'sk-...',
    modelHint: '如地址无需自动补全 /v1，可在 Base URL 末尾加上 # 号（与 Cherry Studio 一致）',
  },
];

export const apiPresetById = Object.fromEntries(
  apiPresets.map(item => [item.id, item]),
) as Record<string, ApiProviderPreset>;

export function engineFromPreset(preset: ApiProviderPreset, id = crypto.randomUUID()): Engine {
  return {
    id,
    name: preset.name,
    enabled: true,
    protocol: preset.protocol,
    baseUrl: preset.baseUrl,
    key: '',
    textModel: preset.models[0] ?? '',
    agentTools: [],
    providerId: preset.id,
    network: preset.network,
    presetModels: [...preset.models],
    customHeaders: preset.customHeaders ? { ...preset.customHeaders } : undefined,
  };
}

export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  return host === 'localhost' || host === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) || /^::ffff:7f[0-9a-f]{2}:/.test(host);
}

/**
 * Validate an API Base URL.
 * Security policy: remote internet hosts MUST use HTTPS; plaintext HTTP is allowed ONLY for loopback (Ollama / LM Studio / local proxy).
 */
export function validateApiBaseUrl(raw: string): URL {
  const trimmed = String(raw ?? '').trim();
  const clean = trimmed.endsWith('#') ? trimmed.slice(0, -1).trim() : trimmed;
  let url: URL;
  try { url = new URL(clean); } catch { throw new Error('请输入有效的 API Base URL（例如 https://api.openai.com/v1）'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('API 地址仅支持 HTTPS（本机地址可用 HTTP）');
  if (url.username || url.password) throw new Error('API 地址不能在 URL 中内嵌用户名或密码');
  if (url.protocol === 'http:' && !isLoopbackHost(url.hostname)) {
    throw new Error('远程 API 必须使用 HTTPS 加密传输（仅本机 127.0.0.1 / localhost 允许 HTTP）');
  }
  return url;
}

const KNOWN_ENDPOINTS_RE = /\/(?:chat\/completions|completions|responses|messages|models(?:\/[^/]+:(?:stream)?generateContent)?)$/i;
const HAS_VERSION_OR_COMPAT_RE = /(?:^|\/)(?:v\d+(?:alpha\d*|beta\d*)?|api\/v\d+|api\/paas\/v\d+|compatible-mode\/v\d+|openai\/v\d+|anthropic|openai)(?:\/|$)/i;

/**
 * Cherry Studio / CC-Switch style smart URL normalization for all 4 protocols.
 * - Ending baseUrl with `#` forces exact raw endpoint mode (for `chat`).
 * - Strips accidental full endpoint suffixes (`/chat/completions`, `/responses`, `/messages`, `/models`).
 * - Preserves custom versioned paths (`/api/v3`, `/api/paas/v4`, `/compatible-mode/v1`, `/anthropic`, `/v1beta/openai`).
 * - Auto-appends `/v1` (or `/v1beta` for Gemini) only when the user entered a bare origin/path without a version segment.
 */
export function resolveApiEndpoint(
  baseUrl: string,
  protocol: EngineMode,
  route: 'chat' | 'models',
  model = '',
  stream = false,
): URL {
  const trimmed = String(baseUrl ?? '').trim();
  const forceRaw = trimmed.endsWith('#');
  const url = validateApiBaseUrl(trimmed);
  url.hash = '';

  if (forceRaw) {
    if (route === 'chat') {
      if (protocol === 'gemini' && stream && !url.searchParams.has('alt')) url.searchParams.set('alt', 'sse');
      return url;
    }
    const stripped = url.pathname.replace(/\/+$/, '').replace(KNOWN_ENDPOINTS_RE, '');
    url.pathname = (stripped || '') + '/models';
    url.search = '';
    return url;
  }

  let basePath = url.pathname.replace(/\/+$/, '');
  basePath = basePath.replace(KNOWN_ENDPOINTS_RE, '').replace(/\/+$/, '');

  // Handle providers like DeepSeek / MiniMax Anthropic compatibility endpoints (`/anthropic` -> `/anthropic/v1`)
  if (protocol === 'anthropic' && /\/anthropic$/i.test(basePath)) {
    basePath += '/v1';
  } else if (!HAS_VERSION_OR_COMPAT_RE.test(basePath)) {
    basePath += protocol === 'gemini' ? '/v1beta' : '/v1';
  }

  if (route === 'models') {
    url.pathname = basePath + '/models';
    url.search = '';
    return url;
  }

  if (protocol === 'openai') {
    url.pathname = basePath + '/chat/completions';
  } else if (protocol === 'openai-responses') {
    url.pathname = basePath + '/responses';
  } else if (protocol === 'anthropic') {
    url.pathname = basePath + '/messages';
  } else {
    const cleanModel = (model || '{model}').trim().replace(/^models\//, '');
    url.pathname = basePath + '/models/' + (cleanModel === '{model}' ? '{model}' : encodeURIComponent(cleanModel)) +
      (stream ? ':streamGenerateContent' : ':generateContent');
    if (stream) url.searchParams.set('alt', 'sse');
  }
  return url;
}
