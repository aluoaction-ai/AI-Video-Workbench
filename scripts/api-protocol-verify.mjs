import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import Module from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { buildSync } from 'esbuild';

const workspace = process.cwd();
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-api-verify-'));
const appDataDir = path.join(tmpRoot, 'app-data');
fs.mkdirSync(path.join(appDataDir, 'data'), { recursive: true });
const samplePng = path.join(tmpRoot, 'sample.png');
fs.writeFileSync(
  samplePng,
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4////fwAJ+wP9o6NujgAAAABJRU5ErkJggg==', 'base64'),
);

const bundleDir = path.join(tmpRoot, 'bundles');
fs.mkdirSync(bundleDir, { recursive: true });
for (const entry of [
  ['api-presets.ts', 'src/api-presets.ts'],
  ['config.ts', 'src/main/config.ts'],
  ['engines.ts', 'src/main/engines.ts'],
  ['agent-engine.ts', 'src/main/agent-engine.ts'],
]) {
  buildSync({
    entryPoints: [path.join(workspace, entry[1])],
    bundle: true,
    platform: 'node',
    external: ['electron'],
    outfile: path.join(bundleDir, entry[0].replace('.ts', '.cjs')),
  });
}

process.env.PORTABLE_EXECUTABLE_DIR = appDataDir;
let mockEncryptionEnabled = true;
const origLoad = Module._load;
Module._load = (req, parent, isMain) => {
  if (req === 'electron') {
    return {
      app: new Proxy({
        isPackaged: true,
        getVersion: () => '2.3.7',
        getPath: () => appDataDir,
        getAppPath: () => appDataDir,
        commandLine: { appendSwitch: () => {} },
      }, { get: (t, k) => k in t ? t[k] : () => {} }),
      safeStorage: {
        isEncryptionAvailable: () => mockEncryptionEnabled,
        encryptString: (plain) => Buffer.from('MOCK_DPAPI::' + plain, 'utf8'),
        decryptString: (buf) => {
          const text = buf.toString('utf8');
          if (!text.startsWith('MOCK_DPAPI::')) throw new Error('bad cipher');
          return text.slice('MOCK_DPAPI::'.length);
        },
      },
      session: { defaultSession: { resolveProxy: async () => 'DIRECT' } },
      ipcMain: { handle: () => {} },
      BrowserWindow: { getAllWindows: () => [] },
      shell: { openExternal: async () => {} },
    };
  }
  return origLoad(req, parent, isMain);
};

const req = Module.createRequire(import.meta.url);
const presetsMod = req(path.join(bundleDir, 'api-presets.cjs'));
const configMod = req(path.join(bundleDir, 'config.cjs'));
const enginesMod = req(path.join(bundleDir, 'engines.cjs'));
const agentMod = req(path.join(bundleDir, 'agent-engine.cjs'));

const recorded = [];
let rejectReasoningOnce = true;

const server = http.createServer((reqHttp, res) => {
  const chunks = [];
  reqHttp.on('data', c => chunks.push(c));
  reqHttp.on('end', () => {
    const raw = Buffer.concat(chunks).toString('utf8');
    const body = raw ? JSON.parse(raw) : {};
    const url = reqHttp.url || '/';
    recorded.push({ method: reqHttp.method, url, headers: reqHttp.headers, body });

    // Error & secret leak test route
    if (url.includes('/fail-secret/')) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        error: {
          code: 'invalid_api_key',
          message: 'Bad key sk-proj-SUPERSECRET1234567890 and Bearer sk-ant-SECRET9999999999 and AIzaSySUPERSECRETKEY1234567890',
        },
      }));
      return;
    }

    // 404 /models fallback route
    if (url.includes('/no-models/') && url.endsWith('/models')) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'models endpoint not exposed' } }));
      return;
    }

    // Live /models route
    if (reqHttp.method === 'GET' && url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      if (url.includes('/v1beta/models')) {
        res.end(JSON.stringify({ models: [{ name: 'models/gemini-2.5-pro', inputTokenLimit: 1048576 }] }));
      } else {
        res.end(JSON.stringify({ data: [{ id: 'live-model-alpha', context_window: 128000 }, { id: 'live-model-beta' }] }));
      }
      return;
    }

    // Protocol 1: OpenAI Chat Completions
    if (url.endsWith('/chat/completions')) {
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { reasoning_content: '分析镜头构图...' } }] }) + '\n\n');
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '<think>补充机位思考</think>分镜一：' } }] }) + '\n\n');
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '推镜头特写' } }] }) + '\n\n');
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{ message: { reasoning_content: 'hidden thought', content: '<think>inline thought</think>OK' } }],
      }));
      return;
    }

    // Protocol 2: OpenAI Responses API
    if (url.endsWith('/responses')) {
      if (body.reasoning && rejectReasoningOnce) {
        rejectReasoningOnce = false;
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Unsupported parameter: reasoning' } }));
        return;
      }
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('event: response.reasoning_summary_text.delta\ndata: ' + JSON.stringify({ type: 'response.reasoning_summary_text.delta', delta: 'Codex 规划分镜节奏' }) + '\n\n');
        res.write('event: response.output_text.delta\ndata: ' + JSON.stringify({ type: 'response.output_text.delta', delta: 'Codex ' }) + '\n\n');
        res.write('event: response.output_text.delta\ndata: ' + JSON.stringify({ type: 'response.output_text.delta', delta: 'Responses 成功' }) + '\n\n');
        res.write('event: response.completed\ndata: ' + JSON.stringify({ type: 'response.completed', response: { output_text: 'Codex Responses 成功' } }) + '\n\n');
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'resp_1',
        output: [
          { type: 'reasoning', summary: [{ type: 'summary_text', text: 'internal reasoning' }] },
          { type: 'message', content: [{ type: 'output_text', text: 'OK' }] },
        ],
      }));
      return;
    }

    // Protocol 3: Anthropic Messages
    if (url.endsWith('/messages')) {
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('event: content_block_delta\ndata: ' + JSON.stringify({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'Claude 推演台词情绪' } }) + '\n\n');
        res.write('event: content_block_delta\ndata: ' + JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Claude 流式正文' } }) + '\n\n');
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        content: [
          { type: 'thinking', thinking: 'Claude 内部思考不应混入正文' },
          { type: 'text', text: 'OK' },
        ],
      }));
      return;
    }

    // Protocol 4: Google Gemini Native
    if (url.includes(':generateContent') || url.includes(':streamGenerateContent')) {
      if (url.includes(':streamGenerateContent')) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Gemini 思考光影', thought: true }] } }] }) + '\n\n');
        res.write('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Gemini 原生流式回复' }] } }] }) + '\n\n');
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        candidates: [{
          content: {
            parts: [
              { text: 'Gemini internal thought', thought: true },
              { text: 'OK' },
            ],
          },
        }],
      }));
      return;
    }

    res.writeHead(404);
    res.end('not found');
  });
});

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  [PASS] ${name}`);
}

try {
  console.log('Running Multi-Provider 4-Protocol API & Security Verification...');

  await test('1. All 14 provider presets validate cleanly & normalize URLs without doubling', () => {
    assert.ok(presetsMod.apiPresets.length >= 14, 'Expected at least 14 curated presets');
    for (const preset of presetsMod.apiPresets) {
      const chatUrl = presetsMod.resolveApiEndpoint(preset.baseUrl, preset.protocol, 'chat', preset.models[0], false);
      assert.ok(chatUrl.href.startsWith('https://') || chatUrl.hostname === '127.0.0.1', `Invalid URL for ${preset.id}`);
    }
    assert.equal(
      presetsMod.resolveApiEndpoint('https://api.deepseek.com', 'openai', 'chat', 'deepseek-chat').href,
      'https://api.deepseek.com/v1/chat/completions',
    );
    assert.equal(
      presetsMod.resolveApiEndpoint('https://api.deepseek.com/v1/chat/completions', 'openai', 'chat', 'deepseek-chat').href,
      'https://api.deepseek.com/v1/chat/completions',
    );
    assert.equal(
      presetsMod.resolveApiEndpoint('https://api.deepseek.com/anthropic', 'anthropic', 'chat', 'deepseek-chat').href,
      'https://api.deepseek.com/anthropic/v1/messages',
    );
    assert.equal(
      presetsMod.resolveApiEndpoint('https://ark.cn-beijing.volces.com/api/v3', 'openai', 'chat', 'doubao-seed-1-6-250615').href,
      'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
    );
    assert.equal(
      presetsMod.resolveApiEndpoint('https://open.bigmodel.cn/api/paas/v4', 'openai', 'chat', 'glm-4.5').href,
      'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    );
    assert.equal(
      presetsMod.resolveApiEndpoint('https://dashscope.aliyuncs.com/compatible-mode/v1', 'openai', 'chat', 'qwen3-235b-a22b').href,
      'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
    );
    assert.equal(
      presetsMod.resolveApiEndpoint('https://generativelanguage.googleapis.com', 'gemini', 'chat', 'gemini-2.5-pro', true).href,
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse',
    );
    assert.equal(
      presetsMod.resolveApiEndpoint('https://relay.example.com/custom/path#', 'openai', 'chat', 'any').href,
      'https://relay.example.com/custom/path',
    );
  });

  await test('2. Security: reject remote HTTP & embedded credentials, allow loopback HTTP', () => {
    assert.throws(() => presetsMod.validateApiBaseUrl('http://api.openai.com/v1'), /HTTPS/);
    assert.throws(() => presetsMod.validateApiBaseUrl('https://user:pass@api.openai.com/v1'), /密码/);
    assert.doesNotThrow(() => presetsMod.validateApiBaseUrl('http://127.0.0.1:11434/v1'));
    assert.doesNotThrow(() => presetsMod.validateApiBaseUrl('http://localhost:1234/v1'));
  });

  await test('3. Security: DPAPI encryption at rest on config.json & transparent decrypt on read', () => {
    mockEncryptionEnabled = true;
    const saved = configMod.updateConfig({
      cliKeys: { antigravity: 'AIzaSyTestAgyKey12345678901234', codex: 'sk-proj-TestCodexKey1234567890' },
      engines: [
        {
          id: 'eng-openai',
          name: 'DeepSeek 测试',
          enabled: true,
          protocol: 'openai',
          baseUrl: `${base}/v1`,
          key: 'sk-proj-SUPERSECRET1234567890',
          textModel: 'deepseek-reasoner',
          agentTools: [],
          providerId: 'deepseek',
          network: 'direct',
          presetModels: ['deepseek-chat', 'deepseek-reasoner'],
          customHeaders: { 'X-Title': 'AI Video Workbench', Host: 'evil.example.com', 'Bad\r\nHeader': 'nope' },
        },
        {
          id: 'eng-responses',
          name: 'OpenAI Codex API',
          enabled: true,
          protocol: 'openai-responses',
          baseUrl: `${base}`,
          key: 'sk-proj-CODEXSECRET9876543210',
          textModel: 'gpt-5.4',
          agentTools: [],
          providerId: 'openai-codex',
          network: 'direct',
        },
        {
          id: 'eng-anthropic',
          name: 'Anthropic Claude',
          enabled: true,
          protocol: 'anthropic',
          baseUrl: `${base}`,
          key: 'sk-ant-api03-CLAUDESECRET1234',
          textModel: 'claude-sonnet-4-6',
          agentTools: [],
          providerId: 'anthropic-claude',
          network: 'direct',
        },
        {
          id: 'eng-gemini',
          name: 'Google Gemini API',
          enabled: true,
          protocol: 'gemini',
          baseUrl: `${base}`,
          key: 'AIzaSyGEMINISECRET123456789012',
          textModel: 'gemini-2.5-pro',
          agentTools: [],
          providerId: 'google-gemini',
          network: 'direct',
        },
      ],
    });
    assert.equal(saved.engines[0].key, 'sk-proj-SUPERSECRET1234567890');
    const diskText = fs.readFileSync(path.join(appDataDir, 'data', 'config.json'), 'utf8');
    assert.ok(!diskText.includes('sk-proj-SUPERSECRET1234567890'), 'Plaintext API key MUST NOT appear on disk!');
    assert.ok(!diskText.includes('sk-ant-api03-CLAUDESECRET1234'), 'Plaintext Anthropic key MUST NOT appear on disk!');
    assert.ok(diskText.includes('enc:v1:'), 'Disk config must store enc:v1: encrypted blobs');
    const reloaded = configMod.getConfig();
    assert.equal(reloaded.engines[0].key, 'sk-proj-SUPERSECRET1234567890');
    assert.equal(reloaded.cliKeys.codex, 'sk-proj-TestCodexKey1234567890');
  });

  const cfg = configMod.getConfig();

  await test('4. Protocol 1 (OpenAI Chat): testEngine, multimodal image, custom headers & <think> SSE split', async () => {
    const eng = cfg.engines.find(e => e.id === 'eng-openai');
    const status = await enginesMod.testEngine(eng);
    assert.match(status, /连接成功 · OpenAI Chat · \d+ms · 返回：OK/);

    const lastReq = recorded.at(-1);
    assert.equal(lastReq.url, '/v1/chat/completions');
    assert.equal(lastReq.headers['authorization'], 'Bearer sk-proj-SUPERSECRET1234567890');
    assert.equal(lastReq.headers['x-title'], 'AI Video Workbench');
    assert.notEqual(lastReq.headers['host'], 'evil.example.com');

    // Multimodal image check
    const mm = await enginesMod.apiText(eng, 'describe', 10000, [{ file: samplePng, name: 'sample.png', mime: 'image/png' }]);
    assert.equal(mm, 'OK');
    assert.equal(recorded.at(-1).body.messages[0].content[1].type, 'image_url');

    // Streaming SSE + reasoning_content + <think> tag separation
    const chunks = [];
    const streamed = await agentMod.streamAgent(eng.id, '写分镜', {
      images: [],
      signal: AbortSignal.timeout(10000),
      push: part => chunks.push(part),
    });
    assert.equal(streamed.text, '分镜一：推镜头特写');
    assert.ok(streamed.thought.includes('分析镜头构图') && streamed.thought.includes('补充机位思考'));
  });

  await test('5. Protocol 2 (OpenAI Responses / Codex): testEngine, multimodal input_image, SSE & effort fallback', async () => {
    const eng = cfg.engines.find(e => e.id === 'eng-responses');
    const status = await enginesMod.testEngine(eng);
    assert.match(status, /连接成功 · OpenAI Responses · \d+ms · 返回：OK/);
    assert.equal(recorded.at(-1).url, '/v1/responses');

    const mm = await enginesMod.apiText(eng, 'describe', 10000, [{ file: samplePng, name: 'sample.png', mime: 'image/png' }]);
    assert.equal(mm, 'OK');
    assert.equal(recorded.at(-1).body.input[0].content[1].type, 'input_image');

    // First attempt with effort='high' hits simulated HTTP 400 unsupported reasoning, must auto-retry without effort!
    const streamed = await agentMod.streamAgent(eng.id, 'Codex 出词', {
      effort: 'high',
      images: [],
      signal: AbortSignal.timeout(10000),
      push: () => {},
    });
    assert.equal(streamed.text, 'Codex Responses 成功');
    assert.ok(streamed.thought.includes('Codex 规划分镜节奏'));
  });

  await test('6. Protocol 3 (Anthropic Claude): testEngine excludes thinking, multimodal base64 & SSE thinking_delta', async () => {
    const eng = cfg.engines.find(e => e.id === 'eng-anthropic');
    const status = await enginesMod.testEngine(eng);
    assert.match(status, /连接成功 · Anthropic · \d+ms · 返回：OK/);
    assert.equal(recorded.at(-1).url, '/v1/messages');
    assert.equal(recorded.at(-1).headers['x-api-key'], 'sk-ant-api03-CLAUDESECRET1234');
    assert.equal(recorded.at(-1).headers['anthropic-version'], '2023-06-01');

    const mm = await enginesMod.apiText(eng, 'describe', 10000, [{ file: samplePng, name: 'sample.png', mime: 'image/png' }]);
    assert.equal(mm, 'OK');
    assert.equal(recorded.at(-1).body.messages[0].content[1].type, 'image');

    const streamed = await agentMod.streamAgent(eng.id, 'Claude 出词', {
      effort: 'medium',
      images: [],
      signal: AbortSignal.timeout(10000),
      push: () => {},
    });
    assert.equal(streamed.text, 'Claude 流式正文');
    assert.ok(streamed.thought.includes('Claude 推演台词情绪'));
  });

  await test('7. Protocol 4 (Google Gemini Native): testEngine excludes thought parts, inlineData & SSE', async () => {
    const eng = cfg.engines.find(e => e.id === 'eng-gemini');
    const status = await enginesMod.testEngine(eng);
    assert.match(status, /连接成功 · Gemini 原生 · \d+ms · 返回：OK/);
    assert.equal(recorded.at(-1).url, '/v1beta/models/gemini-2.5-pro:generateContent');
    assert.equal(recorded.at(-1).headers['x-goog-api-key'], 'AIzaSyGEMINISECRET123456789012');

    const mm = await enginesMod.apiText(eng, 'describe', 10000, [{ file: samplePng, name: 'sample.png', mime: 'image/png' }]);
    assert.equal(mm, 'OK');
    assert.ok(recorded.at(-1).body.contents[0].parts[1].inlineData?.data);

    const streamed = await agentMod.streamAgent(eng.id, 'Gemini 出词', {
      effort: 'high',
      images: [],
      signal: AbortSignal.timeout(10000),
      push: () => {},
    });
    assert.equal(streamed.text, 'Gemini 原生流式回复');
    assert.ok(streamed.thought.includes('Gemini 思考光影'));
  });

  await test('8. /models discovery merges live + presets, and gracefully falls back on 404', async () => {
    const live = await enginesMod.discoverModels('eng-openai');
    assert.ok(live.models.includes('live-model-alpha') && live.models.includes('deepseek-reasoner'));

    const fallback = await enginesMod.discoverModels('ark-draft', {
      id: 'ark-draft',
      name: '火山方舟',
      enabled: true,
      protocol: 'openai',
      baseUrl: `${base}/no-models/api/v3`,
      key: 'ark-key',
      textModel: 'doubao-seed-1-6-250615',
      agentTools: [],
      providerId: 'volcengine-seed',
      network: 'direct',
    });
    assert.ok(fallback.models.includes('doubao-seed-1-6-250615'));
    assert.match(fallback.source, /已回退推荐预设/);
  });

  await test('9. Security: error messages redact API keys, Bearer tokens & Google keys', async () => {
    let caught = '';
    try {
      await enginesMod.apiText({
        id: 'fail-eng',
        name: 'Fail Test',
        enabled: true,
        protocol: 'openai',
        baseUrl: `${base}/fail-secret/v1`,
        key: 'sk-proj-SUPERSECRET1234567890',
        textModel: 'gpt-5.4',
        agentTools: [],
        network: 'direct',
      }, 'hi', 5000);
    } catch (error) {
      caught = error.message;
    }
    assert.ok(caught.includes('HTTP 401'), 'Should surface HTTP 401');
    assert.ok(!caught.includes('SUPERSECRET'), 'Must redact OpenAI secret');
    assert.ok(!caught.includes('SECRET9999999999'), 'Must redact Anthropic secret');
    assert.ok(!caught.includes('AIzaSySUPERSECRET'), 'Must redact Gemini secret');
    assert.ok(caught.includes('[已隐藏]'), 'Must show redaction placeholder');
  });

  console.log(`\nALL ${passed}/${passed} API PROTOCOL & SECURITY VERIFICATION TESTS PASSED!`);
} finally {
  server.close();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
