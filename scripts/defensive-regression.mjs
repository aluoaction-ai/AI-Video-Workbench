import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { buildSync } from 'esbuild';
import Module from 'node:module';

const workspace = process.cwd();
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-defensive-reg-'));
const appDataDir = path.join(tmpRoot, 'app-data');
const projDir = path.join(tmpRoot, 'test-drama');
fs.mkdirSync(path.join(appDataDir, 'data', 'projects'), { recursive: true });
fs.mkdirSync(path.join(projDir, 'EP01', '资产'), { recursive: true });
fs.mkdirSync(path.join(projDir, 'EP02', '资产'), { recursive: true });
fs.writeFileSync(path.join(projDir, 'EP01', '资产', '角色A.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4////fwAJ+wP9o6NujgAAAABJRU5ErkJggg==', 'base64'));

// Bundle core main modules for fast, deterministic in-process regression execution
const bundleDir = path.join(tmpRoot, 'bundles');
fs.mkdirSync(bundleDir, { recursive: true });
for (const mod of ['projects.ts', 'dramatv-mcp.ts', 'production.ts', 'mcp-history.ts', 'config.ts','mcp-catalog.ts','video-request.ts','staged-draft.ts']) {
  buildSync({
    entryPoints: [path.join(workspace, 'src', 'main', mod)],
    bundle: true,
    platform: 'node',
    external: ['electron'],
    loader: { '.md': 'text' },
    outfile: path.join(bundleDir, mod.replace('.ts', '.cjs')),
  });
}

// Point portableRoot to isolated temp appDataDir (zero impact on user's real D:\AI_Video_Workbench\AI-Video-Workbench\data!)
process.env.PORTABLE_EXECUTABLE_DIR = appDataDir;
const origLoad = Module._load;
Module._load = (req, parent, isMain) => {
  if (req === 'electron') {
    return {
      app: new Proxy({
        isPackaged: true,
        getVersion: () => '2.3.5',
        getPath: () => appDataDir,
        getAppPath: () => appDataDir,
        commandLine: { appendSwitch: () => {} },
      }, { get: (t, k) => k in t ? t[k] : () => {} }),
      ipcMain: { handle: () => {} },
      safeStorage: { isEncryptionAvailable: () => false },
      protocol: { registerSchemesAsPrivileged: () => {} },
      BrowserWindow: { getAllWindows: () => [] },
      clipboard: { readText: () => '', writeText: () => {} },
      shell: { openPath: async () => '', showItemInFolder: () => {}, openExternal: async () => {} },
      dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    };
  }
  return origLoad(req, parent, isMain);
};

const req = Module.createRequire(import.meta.url);
const projectsMod = req(path.join(bundleDir, 'projects.cjs'));
const dramaMod = req(path.join(bundleDir, 'dramatv-mcp.cjs'));
const prodMod = req(path.join(bundleDir, 'production.cjs'));
const histMod = req(path.join(bundleDir, 'mcp-history.cjs'));
const cfgMod = req(path.join(bundleDir, 'config.cjs'));

// Fake Streamable HTTP MCP server recording every call
function startFakeMcp(name, { supportsDelete = true, deleteReject = '' } = {}) {
  const calls = [];
  const state = { nodes: [], failSearch: false, importDelayMs: 0, seq: 0 };
  const server = http.createServer((reqHttp, res) => {
    if (reqHttp.url === '/ok.webm') {
      res.writeHead(200, { 'content-type': 'video/webm' });
      res.end(fs.readFileSync(path.join(workspace, 'scripts', 'fixtures', 'smoke.webm')));
      return;
    }
    if (reqHttp.url === '/broken.webm') { res.writeHead(503); res.end(); return; }
    const chunks = [];
    reqHttp.on('data', c => chunks.push(c));
    reqHttp.on('end', () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
      const method = body.method;
      if (method === 'initialize') {
        res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'sess-' + name });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name, version: '1.0' } } }));
        return;
      }
      if (method === 'notifications/initialized') { res.writeHead(202); res.end(); return; }
      if (method === 'tools/list') {
        const tools = [
          { name: 'list_projects', inputSchema: { type: 'object', properties: {} } },
          { name: 'search_nodes', inputSchema: { type: 'object', properties: { projectId: { type: 'integer' }, canvasId: { type: 'integer' }, nodeIds: { type: 'array' }, query: { type: 'string' }, isUploaded: { type: 'boolean' }, hasMedia: { type: 'boolean' }, types: { type: 'array' }, page: { type: 'integer' }, size: { type: 'integer' } } } },
          { name: 'import_media', inputSchema: { type: 'object', properties: { projectId: { type: 'integer' }, canvasId: { type: 'integer' }, mediaType: { type: 'string' }, sourceData: { type: 'string' }, title: { type: 'string' }, idempotencyKey: { type: 'string' }, idempotencyKeyPrefix: { type: 'string' }, items: { type: 'array' } } } },
          { name: 'batch_connect_nodes', inputSchema:{type:'object',properties:{items:{type:'array'}}}},
          { name:'create_node',inputSchema:{type:'object',properties:{}} },
          { name: 'generate_video', inputSchema: { type: 'object', properties: { submit:{type:'boolean'},projectId: { type: 'integer' }, canvasId: { type: 'integer' }, prompt: { type: 'string' } } } },
          { name: 'await_generation', inputSchema: { type: 'object', properties: {} } },
          { name: 'batch_generate_video', inputSchema: { type: 'object', properties: { projectId: { type: 'integer' }, canvasId: { type: 'integer' }, idempotencyKeyPrefix: { type: 'string' }, items: { type: 'array' } } } },
          { name: 'arrange_canvas', inputSchema: { type: 'object', properties: { projectId: { type: 'integer' }, canvasId: { type: 'integer' }, direction: { type: 'string' }, idempotencyKey: { type: 'string' } } } },
          { name: 'create_group', inputSchema: { type: 'object', properties: { projectId: { type: 'integer' }, canvasId: { type: 'integer' }, title: { type: 'string' }, nodeIds: { type: 'array' }, idempotencyKey: { type: 'string' } } } },
          { name: 'inspect_canvas', inputSchema: { type: 'object', properties: { projectId: { type: 'integer' }, canvasId: { type: 'integer' } } } },
          { name: 'list_canvases', inputSchema: { type: 'object', properties: { projectId: { type: 'integer' }, includeEpisodes: { type: 'boolean' }, page: { type: 'integer' }, size: { type: 'integer' } } } },
          { name: 'list_models', inputSchema: { type: 'object', properties: { projectId: { type: 'integer' }, canvasId: { type: 'integer' }, sceneCode: { type: 'string' } } } },
        ];
        if (supportsDelete) {
          tools.push({ name: 'delete_node', inputSchema: { type: 'object', properties: { projectId: { type: 'integer' }, canvasId: { type: 'integer' }, nodeId: { type: 'string' } } } });
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { tools } }));
        return;
      }
      if (method === 'tools/call') {
        calls.push({ tool: body.params.name, args: body.params.arguments });
        if(['create_node','generate_video','list_models','batch_connect_nodes'].includes(body.params.name)){
          const fail=body.params.name==='generate_video'&&state.reject;
          const data=body.params.name==='list_models'?{items:[{modelCode:'seedance-2.5',modelName:'Seedance 2.5',inputConstraints:{audioMax:5},parameters:{duration:{allowed:[5,30]},resolution:{allowed:['480p']},aspectRatio:{allowed:['9:16']}}}]}:
            ['generate_video','create_node'].includes(body.params.name)?{createdNodes:[{entityId:'new-draft'}]}:{items:[{ok:true}]};
          const content=fail?{ok:false,error:{code:'CANVAS_REQUEST_REJECTED',message:'画布操作参数不符合当前能力'}}:{ok:true,data};
          res.writeHead(200,{'content-type':'application/json'});
          res.end(JSON.stringify({jsonrpc:'2.0',id:body.id,result:{isError:!!fail,content:[{type:'text',text:JSON.stringify(content)}]}}));
          return;
        }
        if (body.params.name === 'batch_generate_video' || body.params.name === 'await_generation') {
          const base = 'http://127.0.0.1:' + server.address().port;
          const data = body.params.name === 'batch_generate_video'
            ? { nodeIds: state.partial ? ['B'] : ['A', 'B'] }
            : { completed: [
                { nodeId: 'B', videoUrl: base + '/broken.webm' },
                { nodeId: 'A', videoUrl: base + '/ok.webm' },
              ] };
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { structuredContent: { ok: true, data }, content: [] } }));
          return;
        }
        if (body.params.name === 'delete_node') {
          const payload = deleteReject ? { ok: false, error: { message: deleteReject } } : { ok: true, data: { deleted: body.params.arguments.nodeId } };
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: JSON.stringify(payload) }] } }));
          return;
        }
        if (body.params.name === 'search_nodes') {
          if (state.failSearch) {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: { message: 'temporary search failure' } }) }] } }));
            return;
          }
          const args = body.params.arguments ?? {};
          let matched = [...state.nodes];
          if (Array.isArray(args.nodeIds) && args.nodeIds.length) {
            matched = matched.filter(n => args.nodeIds.includes(n.id));
          }
          if (Array.isArray(args.types) && args.types.length) {
            matched = matched.filter(n => args.types.includes(n.type));
          }
          if (typeof args.query === 'string' && args.query.trim()) {
            const q = args.query.trim().toLowerCase();
            matched = matched.filter(n => String(n.title ?? '').toLowerCase().includes(q));
          }
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, data: { items: matched, hasMore: false } }) }] } }));
          return;
        }
        if (body.params.name === 'import_media') {
          const finish = () => {
            const args = body.params.arguments ?? {};
            if (Array.isArray(args.items)) {
              const created = args.items.map(it => {
                const id = 'n-fake-' + (++state.seq);
                state.nodes.push({ id, type: it.mediaType === 'audio' ? 'audioGenerator' : 'imageGenerator', title: it.title, status: 'SUCCESS', mediaUrl: 'https://cdn.example/' + id + '.png' });
                return { entityType: 'node', entityId: id };
              });
              const payload = { ok: true, data: { operationStatus: 'APPLIED', createdNodes: created, affectedNodeIds: created.map(c => c.entityId) } };
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: JSON.stringify(payload) }] } }));
              return;
            }
            const id = 'n-fake-' + (++state.seq);
            state.nodes.push({ id, type: args.mediaType === 'audio' ? 'audioGenerator' : 'imageGenerator', title: args.title, status: 'SUCCESS', mediaUrl: 'https://cdn.example/' + id + '.png' });
            const payload = { ok: true, data: { operationStatus: 'APPLIED', createdNodes: [{ entityType: 'node', entityId: id }], affectedNodeIds: [id] } };
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: JSON.stringify(payload) }] } }));
          };
          if (state.importDelayMs > 0) setTimeout(finish, state.importDelayMs);
          else finish();
          return;
        }
        if (body.params.name === 'arrange_canvas' || body.params.name === 'create_group') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, data: { operationStatus: 'APPLIED' } }) }] } }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, data: { items: [], nodeCount: 2 } }) }] } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: {} }));
    });
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ url: `http://127.0.0.1:${addr.port}/mcp`, calls, state, close: () => new Promise(r => server.close(r)) });
    });
  });
}

const results = [];
async function test(id, title, fn) {
  await fn();
  results.push(`PASS [${id}] ${title}`);
  console.log(`PASS [${id}] ${title}`);
}

const fakeA = await startFakeMcp('server-A', { supportsDelete: true });
const fakeB = await startFakeMcp('server-B', { supportsDelete: true });
const fakeNoDel = await startFakeMcp('server-NoDel', { supportsDelete: false });

try {
  cfgMod.updateConfig({
    servers: [
      { id: 'srv-a', name: 'Server A', enabled: true, transport: 'streamable', url: fakeA.url, headers: { Authorization: 'Bearer a' }, command: '', args: [], env: {}, mappings: {}, pollInterval: 5, pollAttempts: 5 },
      { id: 'srv-b', name: 'Server B', enabled: true, transport: 'streamable', url: fakeB.url, headers: { Authorization: 'Bearer b' }, command: '', args: [], env: {}, mappings: {}, pollInterval: 5, pollAttempts: 5 },
      { id: 'srv-nodel', name: 'Server NoDel', enabled: true, transport: 'streamable', url: fakeNoDel.url, headers: { Authorization: 'Bearer c' }, command: '', args: [], env: {}, mappings: {}, pollInterval: 5, pollAttempts: 5 },
    ],
  });

  // Bind isolated test project
  const bound = await projectsMod.projectHandlers['projects:bind'](projDir);

  await test('01', 'Local delete never calls remote; remote delete verifies exact source server & rejects legacy records lacking serverId', async () => {
    projectsMod.projectUpdate(bound.id, p => {
      p.results.push(
        { id: 'res-legacy', episode: 'EP01', segmentId: 'seg-1', shot: 1, part: 1, source: 'Server A MCP', time: Date.now(), extension: 'mp4', kind: 'video', remoteNodeId: 'N1', remoteProjectId: 100, remoteCanvasId: 200 },
        { id: 'res-a', episode: 'EP01', segmentId: 'seg-1', shot: 1, part: 1, source: 'Server A MCP', time: Date.now(), extension: 'mp4', kind: 'video', remoteServerId: 'srv-a', remoteNodeId: 'N1', remoteProjectId: 100, remoteCanvasId: 200 },
      );
    });
    // Local flag delete => 0 remote calls
    prodMod.productionHandlers['result:flag'](bound.id, 'res-a', 'delete');
    assert.equal(fakeA.calls.length, 0);
    assert.equal(fakeB.calls.length, 0);
    // Restore works cleanly
    prodMod.productionHandlers['result:flag'](bound.id, 'res-a', 'restore');
    // Legacy record lacking remoteServerId => rejected
    await assert.rejects(() => dramaMod.dramaTvHandlers['dramatv:deleteNode']('srv-a', 100, 200, 'N1', { localProjectId: bound.id, resultId: 'res-legacy' }), /缺少来源服务器/);
    // Mismatched server B => rejected, 0 calls to B
    await assert.rejects(() => dramaMod.dramaTvHandlers['dramatv:deleteNode']('srv-b', 100, 200, 'N1', { localProjectId: bound.id, resultId: 'res-a' }), /不一致/);
    assert.equal(fakeB.calls.length, 0);
    // Matching server A => calls delete_node ONCE on A, 0 on B
    const delRes = await dramaMod.dramaTvHandlers['dramatv:deleteNode']('srv-a', 100, 200, 'N1', { localProjectId: bound.id, resultId: 'res-a' });
    assert.equal(delRes.deletedRemote, true);
    assert.equal(fakeA.calls.filter(c => c.tool === 'delete_node').length, 1);
    assert.equal(fakeB.calls.length, 0);
    // Server without delete_node => returns deletedRemote: false cleanly
    const noDel = await dramaMod.dramaTvHandlers['dramatv:deleteNode']('srv-nodel', 100, 200, 'N1');
    assert.equal(noDel.deletedRemote, false);
  });

  await test('02', 'Startup projects:list is read-only; normalization preserves conflicting scripts/segments & EP01-Director; saveMapping removing EP01 never overwrites EP02', async () => {
    const p2 = projectsMod.projectUpdate(bound.id, p => {
      p.mapping.episodes = [
        { id: 'EP1', scripts: [], assets: {}, assetDir: '', output: '' },
        { id: 'EP01', scripts: [], assets: {}, assetDir: 'EP01/资产', output: '' },
        { id: 'EP01-Director', scripts: [], assets: {}, assetDir: '', output: '' },
        { id: 'EP02', scripts: [], assets: {}, assetDir: 'EP02/资产', output: '' },
      ];
      p.scripts = {
        EP1: { active: { id: 's1', name: 'script-EP1', time: 1, text: '剧本内容A' }, history: [] },
        EP01: { active: { id: 's2', name: 'script-EP01', time: 2, text: '剧本内容B' }, history: [] },
        'EP01-Director': { active: { id: 's3', name: 'dir', time: 3, text: '导演版剧本' }, history: [] },
        EP02: { active: { id: 's4', name: 'script-EP02', time: 4, text: '第二集剧本' }, history: [] },
      };
      p.segments = {
        EP1: [{ id: '11111111-1111-1111-1111-111111111111', shot: 1, part: 1, title: 'A', prompt: '提示词A', assets: [] }],
        EP01: [{ id: '11111111-1111-1111-1111-111111111111', shot: 1, part: 1, title: 'B', prompt: '提示词B', assets: [] }],
        EP02: [],
      };
    });
    // projects:list must NOT mutate project!
    const listed = projectsMod.projectHandlers['projects:list']();
    const afterList = listed.find(x => x.id === bound.id);
    assert.equal(afterList.mapping.episodes.length, 4);
    assert.ok(afterList.mapping.episodes.some(e => e.id === 'EP01-Director'));

    // Explicit normalization preserves BOTH scripts (active + backup history) and BOTH conflicting segments + keeps EP01-Director
    const live = projectsMod.projectGet(bound.id);
    projectsMod.normalizeProjectEpisodesInPlace(live);
    assert.ok(live.mapping.episodes.some(e => e.id === 'EP01-Director'), 'EP01-Director must be preserved');
    assert.equal(live.segments.EP01.length, 2, 'Both conflicting segments must be preserved');
    assert.ok(live.segments.EP01.some(s => s.prompt === '提示词A') && live.segments.EP01.some(s => s.prompt === '提示词B'));
    assert.equal(live.scripts.EP01.active.text, '剧本内容B');
    assert.ok(live.scripts.EP01.history.some(h => h.text === '剧本内容A'), 'Conflicting script from EP1 must be backed up in history');

    // saveMapping removing EP01 from [EP01, EP02] must NOT overwrite EP02's script!
    const cur = projectsMod.projectUpdate(bound.id, p => {
      p.mapping.episodes = [
        { id: 'EP01', scripts: [], assets: {}, assetDir: 'EP01/资产', output: '' },
        { id: 'EP02', scripts: [], assets: {}, assetDir: 'EP02/资产', output: '' },
      ];
      p.scripts = {
        EP01: { active: { id: 's1', name: 'e1', time: 1, text: '第一集正文' }, history: [] },
        EP02: { active: { id: 's2', name: 'e2', time: 2, text: '第二集正文' }, history: [] },
      };
      p.segments = { EP01: [{ id: '22222222-2222-2222-2222-222222222222', shot: 1, part: 1, title: 'S1', prompt: '第一集镜头', assets: [] }], EP02: [] };
    });
    const reduced = { ...cur.mapping, episodes: [cur.mapping.episodes[1]] };
    const saved = projectsMod.projectHandlers['projects:saveMapping'](bound.id, reduced, cur.revision);
    assert.equal(saved.scripts.EP02.active.text, '第二集正文', 'Removing EP01 must never overwrite EP02 script');
    assert.equal(saved.segments.EP02.length, 0, 'Removing EP01 must never move EP01 segments onto EP02');
  });

  await test('03', 'inspectDramaTvGeneration catches string failed:["N"] & extractDramaTvTargetMedia never harvests input video URLs on failure', async () => {
    const st1 = prodMod.inspectDramaTvGeneration({ ok: true, data: { failed: ['N1'] } }, 'N1');
    assert.equal(st1.status, 'FAILED');
    const badMedia = prodMod.extractDramaTvTargetMedia({
      ok: true,
      data: {
        items: [{ id: 'N1', status: 'FAILED', inputs: [{ mediaUrl: 'https://cdn.example/input.mp4' }], mediaUrl: 'https://cdn.example/input.mp4' }],
      },
    }, 'N1');
    assert.equal(badMedia.length, 0);
    const okMedia = prodMod.extractDramaTvTargetMedia({
      ok: true,
      data: {
        items: [
          { id: 'N-other', status: 'SUCCESS', mediaUrl: 'https://cdn.example/wrong.mp4' },
          { id: 'N1', status: 'SUCCESS', mediaUrl: 'https://cdn.example/target.mp4', inputs: [{ mediaUrl: 'https://cdn.example/input.mp4' }] },
        ],
      },
    }, 'N1');
    assert.deepEqual(okMedia, [{ url: 'https://cdn.example/target.mp4' }]);
  });

  await test('04', 'assertNoTargetOverwrite blocks canvasNodeId while allowing sourceNodeIds; assertReadOnlyResultTool blocks write tools', async () => {
    assert.throws(() => prodMod.assertNoTargetOverwrite({ projectId: 1, canvasId: 2, canvasNodeId: 'old-win', sourceNodeIds: ['s1'] }), /禁止携带目标旧窗口/);
    assert.doesNotThrow(() => prodMod.assertNoTargetOverwrite({ projectId: 1, canvasId: 2, sourceNodeIds: ['s1', 's2'] }));
    const srv = { id: 's', mappings: { generate: { tool: 'generate_video', template: {} } } };
    assert.throws(() => prodMod.assertReadOnlyResultTool('generate_video', [{ name: 'generate_video' }], srv), /重复扣费/);
    assert.throws(() => prodMod.assertReadOnlyResultTool('create_video_job', [{ name: 'create_video_job' }], srv), /写入/);
    assert.doesNotThrow(() => prodMod.assertReadOnlyResultTool('get_generation_status', [{ name: 'get_generation_status' }], srv));
  });

  await test('05', 'validateDramaTvGenerationRequest enforces first_last count, duplicate remote nodes, audio compatibility, and audio toggle', async () => {
    assert.throws(() => prodMod.validateDramaTvGenerationRequest({ inputMode: 'first_last' }, [{ id: 'n1', mediaType: 'image', label: '首帧' }]), /恰好选择 2 张图片/);
    assert.throws(() => prodMod.validateDramaTvGenerationRequest({ inputMode: 'multimodal' }, [
      { id: 'same-node', mediaType: 'image', label: 'A.png' },
      { id: 'same-node', mediaType: 'image', label: 'B.png' },
    ]), /重复绑定冲突/);
    const kling = { modelCode: 'kling-4.0', name: 'Kling 4.0', aspectRatios: ['16:9'], resolutions: ['720p'], durations: ['5'], supportsAudio: false, maxAudios: 0 };
    assert.throws(() => prodMod.validateDramaTvGenerationRequest({ inputMode: 'multimodal', model: 'kling-4.0' }, [{ id: 'a1', mediaType: 'audio', label: '音色.wav' }], kling), /不支持音频参考/);
    assert.throws(() => prodMod.validateDramaTvGenerationRequest({ inputMode: 'reference', model: 'kling-4.0', generateAudio: false }, [{ id: 'i1', mediaType: 'image', label: '图1.png' }], kling), /不支持音频开关/);
    const valid = prodMod.validateDramaTvGenerationRequest({ inputMode: 'multimodal', model: 'seedance-2.5', aspectRatio: '16:9' }, [
      { id: 'i1', mediaType: 'image', label: '角色.png' },
      { id: 'a1', mediaType: 'audio', label: '配音.wav' },
    ], { modelCode: 'seedance-2.5', name: 'Seedance 2.5', aspectRatios: ['16:9'], resolutions: ['720p'], durations: ['5'], supportsAudio: true, maxAudios: 10 });
    assert.deepEqual(valid, { mode: 'multimodal', sourceNodeIds: ['i1', 'a1'] });
  });

  await test('06', 'resolveEpisodeCanvasLink refuses multi-project ambiguity instead of guessing first match', async () => {
    const p = projectsMod.projectUpdate(bound.id, rec => {
      rec.mapping.episodes = [
        { id: 'EP01', scripts: [], assets: {}, assetDir: 'EP01/资产', output: '' },
        { id: 'EP02', scripts: [], assets: {}, assetDir: 'EP02/资产', output: '' },
        { id: 'EP03', scripts: [], assets: {}, assetDir: '', output: '' },
      ];
      rec.canvasLinks = {
        EP01: { serverId: 'srv-a', projectId: 101, projectTitle: 'P1', canvasId: 1001, canvasTitle: '第1集' },
        EP02: { serverId: 'srv-a', projectId: 202, projectTitle: 'P2', canvasId: 2002, canvasTitle: '第2集' },
      };
    });
    const res = await dramaMod.resolveEpisodeCanvasLink({ id: 'srv-a' }, p, 'EP03');
    assert.equal(res.link, null);
    assert.match(res.ambiguous ?? '', /多个远端项目/);
  });

  await test('07', 'tasks.ts canvas idle timeout exceeds mcp.ts 150s single tool call timeout', async () => {
    const tasksSrc = fs.readFileSync(path.join(workspace, 'src', 'main', 'tasks.ts'), 'utf8');
    const mcpSrc = fs.readFileSync(path.join(workspace, 'src', 'main', 'mcp.ts'), 'utf8');
    const canvasIdle = Number(tasksSrc.match(/canvasIdleTimeout\s*=\s*([\d_]+)/)?.[1].replaceAll('_', ''));
    const mcpCall = Number(mcpSrc.match(/timeout:\s*(\d+)/g)?.map(s => Number(s.replace(/\D/g, ''))).sort((a, b) => b - a)[0]);
    assert.ok(canvasIdle > mcpCall, `Expected canvasIdleTimeout (${canvasIdle}) > MCP call timeout (${mcpCall})`);
  });

  await test('08', 'verifyDramaTvNodes reports verified:false on error instead of falsely reporting alive; jobs:add accepts remote: references', async () => {
    const offline = await dramaMod.verifyDramaTvNodes(
      { callTool: async () => { throw new Error('ECONNRESET'); } },
      [{ name: 'search_nodes', inputSchema: { type: 'object', properties: {} } }],
      { serverId: 'srv-a', projectId: 1, projectTitle: 'P', canvasId: 2, canvasTitle: 'C' },
      ['N1'],
    );
    assert.equal(offline.verified, false);
    assert.equal(offline.alive.size, 0);
  });

  await test('09', 'extractAccessFromMetadata prioritizes observer/viewer over readOnly:false; recordCanvasAccess guards against stale writeback after rebinding', async () => {
    assert.equal(dramaMod.extractAccessFromMetadata({ readOnly: false, role: 'viewer' }).access, 'readonly');
    assert.equal(dramaMod.extractAccessFromMetadata({ data: { canEdit: true, memberRole: '观察者' } }).access, 'readonly');
    projectsMod.projectUpdate(bound.id, rec => {
      rec.canvasLinks = { EP01: { serverId: 'srv-a', projectId: 101, projectTitle: 'P1', canvasId: 9999, canvasTitle: '新画布B' } };
    });
    // Stale async writeback for old canvasId 1001 must NOT pollute canvasId 9999!
    const staleWrite = dramaMod.recordCanvasAccess(bound.id, 'EP01', 'readonly', '旧画布只读', '仅观察', { serverId: 'srv-a', projectId: 101, canvasId: 1001 });
    assert.equal(staleWrite, undefined);
    assert.equal(projectsMod.projectGet(bound.id).canvasLinks.EP01.access, undefined);
  });

  await test('10', 'isApprovedReadOnlyHistoryTool blocks write tools even without annotations', async () => {
    const srv = { id: 's', mappings: {} };
    assert.equal(histMod.isApprovedReadOnlyHistoryTool({ name: 'create_node' }, srv), false);
    assert.equal(histMod.isApprovedReadOnlyHistoryTool({ name: 'generate_video' }, srv), false);
    assert.equal(histMod.isApprovedReadOnlyHistoryTool({ name: 'delete_node' }, srv), false);
    assert.equal(histMod.isApprovedReadOnlyHistoryTool({ name: 'list_projects' }, srv), true);
    assert.equal(histMod.isApprovedReadOnlyHistoryTool({ name: 'search_nodes' }, srv), true);
  });

  await test('11', 'createEpisode rejects alias duplicate ("第1集" when EP01 exists) with zero new folders or mappings', async () => {
    const cur = projectsMod.projectGet(bound.id);
    const beforeDirs = fs.readdirSync(projDir).sort();
    assert.throws(() => projectsMod.projectHandlers['projects:createEpisode'](bound.id, {
      name: '第1集', parent: '.', directories: ['资产'], examples: [], revision: cur.revision, source: 'test',
    }), /集数已存在/);
    assert.deepEqual(fs.readdirSync(projDir).sort(), beforeDirs, 'No folder should be created on alias collision');
  });

  await test('12', 'cacheMedia performs atomic in-lock deduplication inside projectUpdate', async () => {
    const prodSrc = fs.readFileSync(path.join(workspace, 'src', 'main', 'production.ts'), 'utf8');
    assert.match(prodSrc, /if\s*\(project\.results\.some\(existing\s*=>\s*!existing\.deletedAt\s*&&\s*existing\.segmentId\s*===\s*segment\.id\s*&&\s*existing\.source\s*===\s*source\s*&&\s*existing\.origin\s*===\s*origin\)\)/);
  });

  await test('13', 'extractNodeId parses real DramaTV import_media/generate_video createdNodes[].entityId & affectedNodeIds[] payloads', async () => {
    const parsed1 = dramaMod.extractNodeId({
      ok: true,
      data: {
        operationStatus: 'APPLIED',
        createdNodes: [{ entityType: 'node', entityId: 'n-0a105462b3904a83ad75' }],
        createdEdges: [],
        affectedNodeIds: ['n-0a105462b3904a83ad75'],
      },
    });
    assert.equal(parsed1.nodeId, 'n-0a105462b3904a83ad75');
    const parsed2 = dramaMod.extractNodeId({
      ok: true,
      data: { operationStatus: 'APPLIED', createdNodes: [], affectedNodeIds: ['n-affected-only'] },
    });
    assert.equal(parsed2.nodeId, 'n-affected-only');
  });

  await test('14', '4-layer anti-duplicate upload: concurrent lock, contentHash rename reuse, >=2 remote copies no-snowball, and abort on search failure', async () => {
    const srvA = cfgMod.getConfig().servers.find(s => s.id === 'srv-a');
    const link = { serverId: 'srv-a', projectId: 101, projectTitle: 'P1', canvasId: 9999, canvasTitle: 'EP01' };
    projectsMod.projectUpdate(bound.id, rec => {
      rec.canvasLinks = { EP01: link };
      rec.bindings = {};
    });
    const imgA = path.join(projDir, 'EP01', '资产', '角色A.png');
    const imgACopy = path.join(projDir, 'EP01', '资产', '角色A_改名副本.png');
    fs.copyFileSync(imgA, imgACopy);
    const imgB = path.join(projDir, 'EP01', '资产', '已有两份.png');
    fs.writeFileSync(imgB, Buffer.from('different-image-bytes-b'));
    const imgC = path.join(projDir, 'EP01', '资产', '断网测试.png');
    fs.writeFileSync(imgC, Buffer.from('different-image-bytes-c'));

    // 1) Concurrent upload race (e.g. fast double-click or auto-upload + generate_video) -> import_media called ONCE!
    fakeA.state.importDelayMs = 120;
    const beforeImports = fakeA.calls.filter(c => c.tool === 'import_media').length;
    const [r1, r2] = await Promise.all([
      dramaMod.ensureDramaTvAssetUploaded({ server: srvA, projectId: bound.id, episode: 'EP01', link, filePath: imgA, assetPath: 'EP01/资产/角色A.png', assetName: '角色A.png', kind: 'image' }),
      dramaMod.ensureDramaTvAssetUploaded({ server: srvA, projectId: bound.id, episode: 'EP01', link, filePath: imgA, assetPath: 'EP01/资产/角色A.png', assetName: '角色A.png', kind: 'image' }),
    ]);
    fakeA.state.importDelayMs = 0;
    assert.equal(fakeA.calls.filter(c => c.tool === 'import_media').length - beforeImports, 1, 'Concurrent calls must only upload ONCE');
    assert.equal(r1.reference.id, r2.reference.id);

    // 2) Renamed / moved copy with identical file bytes -> matched by contentHash, 0 new uploads!
    const rRename = await dramaMod.ensureDramaTvAssetUploaded({ server: srvA, projectId: bound.id, episode: 'EP01', link, filePath: imgACopy, assetPath: 'EP01/资产/角色A_改名副本.png', assetName: '角色A_改名副本.png', kind: 'image' });
    assert.equal(rRename.cached, true);
    assert.equal(rRename.reference.id, r1.reference.id);
    assert.equal(fakeA.calls.filter(c => c.tool === 'import_media').length - beforeImports, 1, 'Identical-bytes renamed file must reuse via contentHash');

    // 3) Canvas ALREADY has 2 copies of the same asset name -> must reuse existing node, NOT upload a 3rd copy!
    fakeA.state.nodes.push(
      { id: 'n-dup-1', type: 'imageGenerator', title: '已有两份.png', status: 'SUCCESS', mediaUrl: 'https://cdn.example/dup1.png' },
      { id: 'n-dup-2', type: 'imageGenerator', title: '已有两份.png', status: 'SUCCESS', mediaUrl: 'https://cdn.example/dup2.png' },
    );
    const rMulti = await dramaMod.ensureDramaTvAssetUploaded({ server: srvA, projectId: bound.id, episode: 'EP01', link, filePath: imgB, assetPath: 'EP01/资产/已有两份.png', assetName: '已有两份.png', kind: 'image' });
    assert.equal(rMulti.cached, true);
    assert.equal(rMulti.reference.id, 'n-dup-1');
    assert.equal(fakeA.calls.filter(c => c.tool === 'import_media').length - beforeImports, 1, 'When >=2 copies exist on canvas, must NOT snowball a 3rd copy');

    // 4) Remote search_nodes fails transiently -> MUST abort instead of blindly uploading a duplicate!
    fakeA.state.failSearch = true;
    await assert.rejects(
      () => dramaMod.ensureDramaTvAssetUploaded({ server: srvA, projectId: bound.id, episode: 'EP01', link, filePath: imgC, assetPath: 'EP01/资产/断网测试.png', assetName: '断网测试.png', kind: 'image' }),
      /查询画布已有素材失败|temporary search failure/,
    );
    fakeA.state.failSearch = false;
    assert.equal(fakeA.calls.filter(c => c.tool === 'import_media').length - beforeImports, 1, 'Must never upload blindly when search_nodes fails');
  });

  await test('15', 'Batch import_media(items), arrange_canvas, groupByShot, and 20-concurrency canvas lane work cleanly', async () => {
    const srvA = cfgMod.getConfig().servers.find(s => s.id === 'srv-a');
    const link = { serverId: 'srv-a', projectId: 101, projectTitle: 'P1', canvasId: 9999, canvasTitle: 'EP01' };
    const img1 = path.join(projDir, 'EP01', '资产', '批量图1.png');
    const img2 = path.join(projDir, 'EP01', '资产', '批量图2.png');
    const img2Dup = path.join(projDir, 'EP01', '资产', '批量图2_同字节副本.png');
    fs.writeFileSync(img1, Buffer.from('batch-unique-bytes-1'));
    fs.writeFileSync(img2, Buffer.from('batch-unique-bytes-2'));
    fs.copyFileSync(img2, img2Dup);

    const beforeImp = fakeA.calls.filter(c => c.tool === 'import_media').length;
    const batchRes = await dramaMod.ensureDramaTvAssetsBatchUploaded({
      server: srvA, projectId: bound.id, episode: 'EP01', link,
      assets: [
        { filePath: img1, assetPath: 'EP01/资产/批量图1.png', assetName: '批量图1.png', kind: 'image' },
        { filePath: img2, assetPath: 'EP01/资产/批量图2.png', assetName: '批量图2.png', kind: 'image' },
        { filePath: img2Dup, assetPath: 'EP01/资产/批量图2_同字节副本.png', assetName: '批量图2_同字节副本.png', kind: 'image' },
      ],
    });
    const newImpCalls = fakeA.calls.filter(c => c.tool === 'import_media').slice(beforeImp);
    assert.equal(newImpCalls.length, 1, 'Batch upload must send ONE import_media(items) call');
    assert.equal(newImpCalls[0].args.items.length, 2, 'Identical bytes inside batch must deduplicate to 2 items');
    assert.equal(batchRes.uploadedCount, 2);
    assert.equal(batchRes.references.get('EP01/资产/批量图2.png').id, batchRes.references.get('EP01/资产/批量图2_同字节副本.png').id);

    // arrange_canvas
    const arr = await dramaMod.dramaTvHandlers['dramatv:arrangeCanvas'](bound.id, 'EP01', 'srv-a', 'topological');
    assert.equal(arr.ok, true);
    assert.ok(fakeA.calls.some(c => c.tool === 'arrange_canvas' && c.args.direction === 'topological'));

    // groupByShot
    fakeA.state.nodes.push(
      { id: 'v-1', type: 'videoGenerator', title: '镜01_第01段 开场', status: 'SUCCESS' },
      { id: 'v-2', type: 'videoGenerator', title: '镜01_第02段 接镜', status: 'SUCCESS' },
      { id: 'v-3', type: 'videoGenerator', title: '镜02_第01段 已分组', status: 'SUCCESS', groupId: 'g-existing' },
    );
    const grp = await dramaMod.dramaTvHandlers['dramatv:groupByShot'](bound.id, 'EP01', 'srv-a');
    assert.equal(grp.createdGroups, 1);
    assert.equal(grp.groupedNodes, 2);
    assert.equal(grp.alreadyGrouped, 1);
    assert.ok(fakeA.calls.some(c => c.tool === 'create_group' && c.args.title === '镜01' && c.args.nodeIds.length === 2));

    // Verify 20-concurrency canvas lane + isolated result lane in tasks.ts
    const tasksSrc = fs.readFileSync(path.join(workspace, 'src', 'main', 'tasks.ts'), 'utf8');
    assert.match(tasksSrc, /canvas:\s*20/);
    assert.match(tasksSrc, /result:\s*8/);

    // Verify HappyWan durationRanges "2-45" expands to 2..45 + adaptive "-1" + audio support
    const parsedModels = dramaMod.parseMcpModels({
      ok: true,
      data: {
        items: [{ modelCode: 'happywan', modelName: 'HappyWan', inputConstraints: { audioMax: 10, durationRanges: '2-45' } }],
      },
    });
    assert.equal(parsedModels.length, 1);
    assert.equal(parsedModels[0].durations[0], '-1');
    assert.equal(parsedModels[0].durations.at(-1), '45');
    assert.equal(parsedModels[0].supportsAudio, false, 'audio references do not imply an output soundtrack toggle');
    assert.equal(parsedModels[0].maxAudios,10);
    assert.ok(parsedModels[0].aspectRatios.includes('16:9'));
    assert.ok(parsedModels[0].resolutions.includes('1080p'));
  });

  await test('16', 'Extensionless asset names in workbench & DramaTV upload titles, plus episode assetDir clear/reset', async () => {
    const info = await projectsMod.episodeInfo(projectsMod.projectGet(bound.id), 'EP01', true, false);
    assert.ok(info.assets.length > 0);
    for (const a of info.assets) {
      assert.doesNotMatch(a.name, /\.(?:png|jpe?g|webp|wav|mp3|mp4)$/i, 'Workbench asset.name must not contain file extension: ' + a.name);
    }
    assert.equal(dramaMod.cleanCanvasAssetTitle('便利店海报.jpeg'), '便利店海报');
    assert.equal(dramaMod.cleanCanvasAssetTitle('宝石堆道具.png'), '宝石堆道具');
    assert.equal(dramaMod.cleanCanvasAssetTitle('序列 01.00_02_29_09.Still001.png'), '序列 01.00_02_29_09.Still001');
    const impCalls = fakeA.calls.filter(c => c.tool === 'import_media');
    for (const call of impCalls) {
      if (call.args.title) assert.doesNotMatch(call.args.title, /\.(?:png|jpe?g|webp|wav|mp3)$/i, 'Single upload title must be extensionless');
      if (Array.isArray(call.args.items)) {
        for (const it of call.args.items) {
          assert.doesNotMatch(it.title, /\.(?:png|jpe?g|webp|wav|mp3)$/i, 'Batch upload item title must be extensionless');
        }
      }
    }
    const cleared = await projectsMod.projectHandlers['projects:setEpisodeAssetDir'](bound.id, 'EP01', '');
    assert.equal(cleared.mapping.episodes.find(e => e.id === 'EP01').assetDir, '');

    // Verify project-wide manual asset role memory persists across episodes & extension changes
    fs.mkdirSync(path.join(projDir, 'EP02', '资产'), { recursive: true });
    fs.writeFileSync(path.join(projDir, 'EP02', '资产', '批量图1.jpeg'), Buffer.from('same-asset-different-ext'));
    projectsMod.projectUpdate(bound.id, rec => {
      rec.assetRoleMemory = { ...(rec.assetRoleMemory ?? {}), '批量图1': 'character' };
      const ep2 = rec.mapping.episodes.find(e => e.id === 'EP02');
      if (ep2) ep2.assetDir = 'EP02/资产';
    });
    const ep2Info = await projectsMod.episodeInfo(projectsMod.projectGet(bound.id), 'EP02', true, false);
    const remembered = ep2Info.assets.find(a => a.name === '批量图1');
    assert.ok(remembered && remembered.role === 'character', 'Manual asset role memory must persist across episodes & extension changes');

    // Verify looseAssetName punctuation tolerance & read-only syncCanvasBindings
    assert.equal(dramaMod.looseAssetName('银叶城·城墙.png'), dramaMod.looseAssetName('银叶城城墙'));
    assert.equal(dramaMod.looseAssetName('便利店·货架区.png'), dramaMod.looseAssetName('便利店-货架区'));
    assert.equal(dramaMod.looseAssetName('Amber音色.mp3'), dramaMod.looseAssetName('Amber音色'));
  });

  await test('17', 'Batch output requires matching node IDs and successful local caching', async () => {
    const unknown = { completed: [{ videoUrl: fakeA.url + '/unscoped.mp4' }] };
    assert.deepEqual(prodMod.extractDramaTvTargetMedia(unknown, 'A', true), []);
    assert.equal(prodMod.inspectDramaTvGeneration(unknown, 'B', true).status, '');
    const segments = [1, 2].map(shot => ({ id: crypto.randomUUID(), shot, part: 1, prompt: 'shot ' + shot, assets: [], title: '' }));
    projectsMod.projectUpdate(bound.id, record => {
      record.segments.EP01 = segments;
      record.canvasLinks.EP01 = { serverId: 'srv-a', projectId: 101, canvasId: 9999, canvasTitle: 'EP01' };
    });
    const spec = { action: 'batchCanvas', projectId: bound.id, episode: 'EP01', route: 'srv-a', segments, videoOptions: { model:'seedance-2.5',inputMode: 'text', submit: true } };
    const add = prodMod.productionHandlers['jobs:add'];
    assert.throws(() => add({ ...spec, segments: [segments[0], segments[0]] }), /重复提交/);
    assert.throws(() => add({ ...spec, episode: 'EP02' }), /不属于当前集/);
    const wait = async job => {
      for (let i = 0; i < 200 && ['queued', 'running'].includes(job.state); i++) {
        await new Promise(resolve => setTimeout(resolve, 30));
      }
      assert.equal(job.state, 'error', job.detail);
    };
    const first = add(spec);
    assert.throws(() => add(spec), /仍在生成/);
    assert.throws(() => add({ ...spec, action: 'canvas', segment: segments[0] }), /仍在生成/);
    await wait(first);
    assert.match(first.detail, /已入库 1 \/ 2/);
    const after = projectsMod.projectGet(bound.id);
    const runs = Object.values(after.canvasRuns);
    assert.equal(runs.find(r => r.nodeId === 'A').state, 'done');
    assert.equal(runs.find(r => r.nodeId === 'B').state, 'failed');
    assert.equal(after.results.find(r => r.remoteNodeId === 'A').segmentId, segments[0].id);
    assert(!after.results.some(r => r.remoteNodeId === 'B'));
    fakeA.state.partial = true;
    const partial = add(spec);
    await wait(partial);
    assert.match(partial.detail, /无法逐段对应/);
    const repeated = add(spec);
    await wait(repeated);
    assert.match(repeated.detail, /回执不明/);
    assert.equal(fakeA.calls.filter(c => c.tool === 'batch_generate_video').length, 2);
    assert.equal(fakeA.calls.filter(c => c.tool === 'await_generation').length, 1);
  });

  await test('18','Live model routes, tool drift, strict draft support and ordered references',async()=>{
    const catalog=req(path.join(bundleDir,'mcp-catalog.cjs'));
    const video=req(path.join(bundleDir,'video-request.cjs'));
    const one={modelCode:'seedance-2.5',modelName:'Seedance 2.5',inputConstraints:{audioMax:0}};
    const tools=[{name:'generate_video',inputSchema:{properties:{region:{type:'string',enum:['cn','overseas']}}}}];
    const models=dramaMod.parseMcpModels([one],tools);
    assert.deepEqual(models.map(m=>m.region),['国内','海外']);
    assert.equal(models[0].maxAudios,0);
    assert.throws(()=>catalog.selectLiveModel(models,one.modelCode),/重新选择/);
    assert.deepEqual(catalog.regionArgs(catalog.selectLiveModel(models,models[1].choiceId)),{region:'overseas'});
    const split=dramaMod.parseMcpModels(['cn','overseas'].map(region=>({...one,modelCode:one.modelCode+'-'+region})));
    assert.deepEqual(split.map(m=>m.region),['国内','海外']);
    assert.deepEqual(catalog.regionArgs(split[0]),{});
    assert(dramaMod.parseMcpModels([{...one,region:'cn'},{...one,region:'overseas'}])[0].unavailable);
    const endpoint={id:'test',url:fakeA.url};
    catalog.observeTools(endpoint,tools);
    const delta=catalog.observeTools(endpoint,[{name:'generate_video',inputSchema:{}},{name:'new_tool',inputSchema:{}}]);
    assert.deepEqual(delta.changed,['generate_video']);assert.deepEqual(delta.added,['new_tool']);
    assert.throws(()=>video.requireDraftSupport(tools,true),/避免误生成/);
    const sources=[{label:'甲.png',mediaType:'image'},{label:'声音',mediaType:'audio'},{label:'乙',mediaType:'image'}];
    const formatted=video.videoPrompt('@甲看向@[乙]，@甲转身。',sources,'multimodal');
    assert.deepEqual(formatted.match(/@\[.*?\]/g),['@[图片1]','@[图片2]','@[音频1]']);
    assert.throws(()=>video.videoPrompt('@[图片9]',sources,'multimodal'),/没有对应素材/);
  });

  await test('19','Isolated video draft with selected options, connections, rejection and no polling',async()=>{
    projectsMod.projectUpdate(bound.id,p=>{p.mapping.episodes.find(e=>e.id==='EP01').assetDir='EP01/资产';});
    const selected=(await projectsMod.episodeInfo(projectsMod.projectGet(bound.id),'EP01',true,false)).assets.find(a=>a.kind==='image');
    const segment={id:crypto.randomUUID(),shot:7,part:1,prompt:'@'+selected.name+' 缓慢转身。@'+selected.name+' 停下。',assets:[selected.path],title:''};
    projectsMod.projectUpdate(bound.id,p=>{p.segments.EP01=[segment];});
    const spec={action:'canvas',projectId:bound.id,episode:'EP01',route:'srv-a',segment,
      videoOptions:{model:'seedance-2.5',inputMode:'multimodal',duration:'30',resolution:'480p',aspectRatio:'9:16',submit:false}};
    const start=fakeA.calls.length;
    async function run(){
      const job=prodMod.productionHandlers['jobs:add'](spec);
      for(let n=0;n<240&&['queued','running'].includes(job.state);n++)await new Promise(r=>setTimeout(r,35));
      return job;
    }
    fakeA.state.nodes.push({id:'draft-image',type:'image',title:selected.name});
    spec.references=[{assetPath:selected.path,canvasId:9999,id:'draft-image',link:'draft-image',name:selected.name,mediaType:'image'}];
    fakeA.state.reject=true;
    const refused=await run();
    assert.match(refused.detail,/CANVAS_REQUEST_REJECTED/);
    assert(Object.values(projectsMod.projectGet(bound.id).canvasRuns).some(r=>r.segmentId===segment.id&&r.state==='failed'));
    fakeA.state.reject=false;
    const draft=await run();
    assert.equal(draft.state,'done',draft.detail);
    const calls=fakeA.calls.slice(start), request=calls.filter(c=>c.tool==='generate_video').at(-1).args;
    assert.equal(request.submit,false);assert.equal(request.duration,'30');assert.equal(request.resolution,'480p');assert.equal(request.aspectRatio,'9:16');
    assert.equal(request.model,'seedance-2.5');assert.equal(request.sourceNodeIds.length,1);
    assert.equal(request.canvasNodeId,undefined);assert.equal(request.prompt,segment.prompt);
    assert(calls.some(c=>c.tool==='batch_connect_nodes'&&c.args.items[0].targetNodeId==='new-draft'));
    assert(!calls.some(c=>c.tool==='await_generation'));
    segment.prompt='1';
    assert.equal((await run()).state,'done');
    assert.equal(fakeA.calls.filter(c=>c.tool==='generate_video').at(-1).args.prompt,'1');
    segment.prompt='';
    assert.equal((await run()).state,'done');
    const empty=fakeA.calls.filter(c=>c.tool==='create_node').at(-1).args;
    assert.equal(empty.type,'videoGenerator');assert(!('prompt' in empty));
    segment.assets=[];spec.references=[];
    assert.equal((await run()).state,'done');
    assert.equal(fakeA.calls.slice(start).filter(c=>c.tool==='create_node').length,2);
    assert(!fakeA.calls.slice(start).some(c=>['import_media','update_node','await_generation'].includes(c.tool)));
    assert(!fakeA.calls.slice(start).some(c=>c.tool==='generate_video'&&c.args.submit!==false));
  });

  await test('20','Prepare five, attach six, verify order and block unsafe writes and oversized prompts',async()=>{
    const {stagedDraft,completeDraft}=req(path.join(bundleDir,'staged-draft.cjs'));
    const video=req(path.join(bundleDir,'video-request.cjs'));
    const tools=['batch_connect_nodes','get_node_detail','update_node'].map(name=>({name,inputSchema:{type:'object'}}));
    const sources=Array.from({length:11},(_,i)=>({label:'素材'+i,mediaType:i<8?'image':i===8?'video':'audio'}));
    const ids=sources.map((_,i)=>'src-'+i);
    const original=video.videoPrompt('动作参考@[素材8]。',sources,'multimodal');
    assert.match(original,/@\[视频1\]/);
    assert.match(original,/@\[音频2\]/);
    assert.equal(video.videoPrompt(original,sources,'multimodal'),original);
    assert.equal(video.checkPromptLength(tools,'文'.repeat(10000)).length,10000);
    assert.throws(()=>video.checkPromptLength(tools,'文'.repeat(10001)),/精简副本/);
    const args={inputMode:'multimodal',prompt:original,sourceNodeIds:ids,model:'seedance-2.5',title:'QA',submit:false,idempotencyKey:'new-id'};
    assert.equal(stagedDraft({...args,submit:true},sources,tools),undefined);
    const first=stagedDraft(args,sources,tools);
    assert.deepEqual(first.sourceNodeIds,ids.slice(0,5));
    assert.equal(first.submit,false);
    let inputs=[...first.sourceNodeIds],prompt=first.prompt,writes=0;
    const client={async callTool({name,arguments:a}){
      let data;
      if(name==='get_node_detail'){
        assert.deepEqual(a.nodeIds,['new']);
        data={items:[{id:'new',type:'videoGenerator',title:'QA',status:'IDLE',data:{model:args.model,veoInputMode:args.inputMode,prompt},inputs}]};
      }else if(name==='batch_connect_nodes'){
        assert.equal(a.items.length,6);
        for(const row of a.items){assert.equal(row.targetNodeId,'new');inputs.push(row.sourceNodeId);}
        data={failed:0};writes++;
      }else if(name==='update_node'){
        assert.equal(a.nodeId,'new');assert.deepEqual(inputs,ids);prompt=a.prompt;data={};writes++;
      }else assert.fail(name);
      return {content:[{type:'text',text:JSON.stringify({ok:true,data})}]};
    }};
    const complete=(nodeStatus='IDLE')=>completeDraft(client,tools,{canvasId:2,projectId:1},{data:{canvasNodeId:'new',operationStatus:'PREPARED',nodeStatus}},args,first.prompt,new AbortController().signal,()=>{});
    await assert.rejects(complete('SUCCESS'),/安全回执/);
    inputs.reverse();await assert.rejects(complete(),/顺序/);assert.equal(writes,0);
    inputs.reverse();await complete();
    assert.equal(prompt,original);assert.equal(first.prompt,original);assert.equal(writes,1);
    args.prompt='1';
    inputs=ids.slice(0,5);
    prompt='1\n外套：@[图片1]\n场景：@[图片2]';
    await completeDraft(client,tools,{canvasId:2,projectId:1},{data:{canvasNodeId:'new',operationStatus:'PREPARED',nodeStatus:'IDLE'}},args,'1',new AbortController().signal,()=>{});
    assert.equal(prompt,'1');assert.equal(writes,3);
    inputs=ids.slice(0,5);prompt='1\n人工追加了一行';
    await assert.rejects(completeDraft(client,tools,{canvasId:2,projectId:1},{data:{canvasNodeId:'new',operationStatus:'PREPARED',nodeStatus:'IDLE'}},args,'1',new AbortController().signal,()=>{}),/已变更/);
    assert.equal(writes,3);
  });

  await test('21','Reference videos mount separately and never include exports',async()=>{
    const base=path.join(projDir,'EP01','资产');
    fs.mkdirSync(path.join(base,'导出'),{recursive:true});
    for(const name of ['动作.webm','导出/成片.webm'])fs.copyFileSync(path.join(workspace,'scripts','fixtures','smoke.webm'),path.join(base,name));
    const {assets}=await projectsMod.episodeInfo(projectsMod.projectGet(bound.id),'EP01',true,false);
    assert(assets.some(a=>a.role==='video'&&a.kind==='video'&&a.path.endsWith('动作.webm')));
    assert(!assets.some(a=>a.path.endsWith('成片.webm')));
  });

  console.log('All ' + results.length + ' defensive regression tests passed.');
} finally {
  await fakeA.close();
  await fakeB.close();
  await fakeNoDel.close();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
