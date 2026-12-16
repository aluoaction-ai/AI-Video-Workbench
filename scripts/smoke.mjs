import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { connect as connectSocket } from 'node:net';
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { crc32 } from 'node:zlib';

const root = process.cwd();
const binary = process.argv[2] ?? 'dev';
const development = binary === 'dev';
const onlyStart = process.argv.includes('--start-only');
const petOnly = process.argv.includes('--pet-only');
const chromeOnly=process.argv.includes('--companion-only');
const authOnly=process.argv.includes('--auth-only');
const realIdentify234=process.argv.includes('--real-identify-234');
const realAgy233=process.argv.includes('--real-agy-233')||realIdentify234;
const vault234=process.argv.includes('--vault-234');
const taskIdle233=process.argv.includes('--task-idle-233');
const mirror = process.argv.includes('--mirror');
const scale=Number(process.env.WORKBENCH_QA_DPI);
const displayArgs=[1.25,1.5].includes(scale)?['--force-device-scale-factor='+scale]:[];
const directory = await mkdtemp(path.join(root, '.build-cache', '便携 QA '));
const externalParent = process.env.WORKBENCH_QA_EXTERNAL_PARENT ? await realpath(process.env.WORKBENCH_QA_EXTERNAL_PARENT) : '';
const fixtureParent = externalParent ? await mkdtemp(path.join(externalParent, 'workbench-qa-')) : directory;
const folder = path.join(fixtureParent, '测试短剧');
await mkdir(path.join(folder,'EP01','资产','角色'), { recursive: true });
const cover = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4////fwAJ+wP9o6NujgAAAABJRU5ErkJggg==', 'base64');
await writeFile(path.join(folder,'EP01','资产','角色', '人物.png'), cover);
await mkdir(path.join(folder,'EP01','资产','参考图'));
await writeFile(path.join(folder,'EP01','资产','参考图','杂牌.png'),cover);
await writeFile(path.join(folder, 'EP01', '剧本.txt'), '夜色初起。角色站在街边，镜头缓慢推进。');

const skillMarker = '规则尾锚-SKILL21-KEEP';
const firstRequest = 'SESSION21-第一次决定';
const apiHistory = [];
const ruleRequests = [];
let stopObserved=false;
let splitCancelled233=false, retryAttempt233=0;
const fakeCli = `
import { createInterface } from 'node:readline';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
if (process.argv.includes('--version')) { console.log('codex-cli 1.2.3'); process.exit(0); }
const io = createInterface({ input: process.stdin });
if (process.argv.includes('app-server')) {
  let runningModel='';
  for await (const line of io) {
    const item = JSON.parse(line);
    if (item.id === undefined) continue;
    if(item.method==='thread/start') { runningModel=item.params.model||'fake-codex-default';console.log(JSON.stringify({id:item.id,result:{thread:{id:'cli-thread'},model:runningModel}})); continue; }
    if(item.method==='turn/interrupt') {
      writeFileSync(path.join(process.cwd(),'cli-interrupt.json'),JSON.stringify(item.params));
      console.log(JSON.stringify({id:item.id,result:{}}));
      continue;
    }
    if(item.method==='turn/start') {
      const p=item.params, text=p.input[0].text;
      if(text.includes('STOP_CODEX_TREE_23')) {
        const worker=spawn(process.execPath,['-e','setInterval(()=>{},10000)'],{stdio:'ignore',windowsHide:true});
        writeFileSync(path.join(process.cwd(),'cli-worker.pid'),String(worker.pid));
        console.log(JSON.stringify({id:item.id,result:{turn:{id:'cli-turn'}}}));
        console.log(JSON.stringify({method:'item/agentMessage/delta',params:{delta:'部分可用镜头正文'}}));
        continue;
      }
      const success=p.effort==='high'&&text.includes('SESSION21-第一次决定')&&text.includes('规则尾锚-SKILL21-KEEP')&&text.includes('灯亮了')&&p.input.length===1;
      const url=text.match(/http:\\/\\/127\\.0\\.0\\.1:\\d+\\/mcp/);
      let response={reply:'Codex 流式测试',prompts:[{title:'CLI',text:success?'CLI 确认记忆、剧本和 Skill，旧图未重复提交':'CLI 缺少上下文'}]};
      if(text.includes('CONTROL_CODEX_233')) {
        writeFileSync(path.join(process.cwd(),'control-codex.json'),JSON.stringify({model:runningModel,effort:p.effort}));
        response=[{shot:1,part:1,title:'Codex 操控',prompt:'桥头推镜'}];
      } else if(text.startsWith('识别影视剧本文本')) response=[{episode:'EP01',start:1,end:2},{episode:'EP05',start:3,end:4}];
      else if(text.startsWith('从短剧剧本提取实体词典')) response={characters:[{name:'人物',aliases:['主角']}],scenes:[],props:[]};
      else if(text.startsWith('从下面的资料提取单个 MCP')&&url) response={name:'自动画布',transport:'streamable',url:url[0],headers:{}};
      const reply=JSON.stringify(response);
      console.log(JSON.stringify({id:item.id,result:{turn:{id:'cli-turn'}}}));
      console.log(JSON.stringify({method:'item/reasoning/summaryTextDelta',params:{delta:'Codex 可见思考'}}));
      console.log(JSON.stringify({method:'item/agentMessage/delta',params:{delta:reply}}));
      console.log(JSON.stringify({method:'turn/completed',params:{turn:{status:'completed'}}}));
      continue;
    }
    const result = item.method === 'model/list' ? { data: [{ model: 'test-cli-model' }] } :
      item.method === 'account/rateLimits/read' ? { rateLimits: { primary: { usedPercent: 25, windowDurationMins: 240 }, secondary: { usedPercent: 40, windowDurationMins: 10080 } } } : {};
    console.log(JSON.stringify({ id: item.id, result }));
  }
} else {
  const lines = [];
  for await (const line of io) lines.push(line);
  const text = lines.join('\\n');
  const match = text.match(/http:\\/\\/127\\.0\\.0\\.1:\\d+\\/mcp/);
  const response = text.includes('【当前轮参考资产】') ? { reply: 'CLI 继承', prompts: [{ title: 'CLI 继承', text: text.includes('SESSION21-第一次决定') && text.includes('规则尾锚-SKILL21-KEEP') && text.includes('灯亮了') && !process.argv.includes('--image') ? 'CLI 确认记忆、剧本和 Skill，旧图未重复提交' : 'CLI 缺少上下文' }] } :
    match ? { name:'自动画布', transport:'streamable', url:match[0], headers:{} } :
    [{episode:'EP01', start:1, end:2}, {episode:'EP05', start:3, end:4}];
  console.log(JSON.stringify({type:'item.completed', item:{type:'agent_message', text:JSON.stringify(response)}}));
}
`;

const webm = await readFile(path.join(root, 'scripts', 'fixtures', 'smoke.webm'));
for (const [dir, files] of Object.entries({ 场景: ['场景.png'], 道具: ['道具.png'], 站位图: ['站位.png','站位备用.png'] })) {
  const target = path.join(folder,'EP01','资产',dir);
  await mkdir(target);
  for (const file of files) await writeFile(path.join(target,file),cover);
}
const audio = Buffer.alloc(44 + 16000);
audio.write('RIFF', 0); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8); audio.writeUInt32LE(16, 16);
audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22); audio.writeUInt32LE(16000, 24); audio.writeUInt32LE(32000, 28);
audio.writeUInt16LE(2, 32); audio.writeUInt16LE(16, 34); audio.write('data', 36); audio.writeUInt32LE(audio.length - 44, 40);
for (let i = 44; i < audio.length; i += 2) audio.writeInt16LE(Math.round(7000 * Math.sin(i * Math.PI * .03125)), i);
await mkdir(path.join(folder,'EP01','资产','音色'));
await writeFile(path.join(folder,'EP01','资产','音色','试听.wav'),audio);
await writeFile(path.join(folder,'EP01','资产','音色','音色设定.md'),'低声、冷静，末句略停顿。');
const noTools = process.argv.includes('--api-only');
let activeRequests = 0;
let peakRequests = 0;
const mapping = { output: 'outputs', assets: { character: [], scene: [], prop: [] },
  episodes: [{ id: 'EP01', scripts: ['EP01/剧本.txt'], assets: { character: ['EP01/资产/角色'], scene: ['EP01/资产/场景'], prop: ['EP01/资产/道具'], blocking: ['EP01/资产/站位图'], voice: ['EP01/资产/音色'] }, output: '' }] };
const tools = [
  { name: 'list', inputSchema: { type: 'object' } },
  { name: 'asset', inputSchema: { type: 'object', properties: { filename: { type: 'string' }, data: { type: 'string' } }, required: ['filename', 'data'] } },
  { name: 'generate', inputSchema: { type: 'object', properties: { prompt: { type: 'string' } }, required: ['prompt'] } },
  ...['history','episodes','takes','status'].map(name => ({name,annotations:{readOnlyHint:true},inputSchema:{type:'object'}})),
  { name: 'result', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
];
let videoSyncCalls=[];
let regional=false;
const remoteCalls = { video:0, image:0 };
let remoteRange = '';
const smokeSkin = {name:'雾蓝烟测',tone:'dark',palette:{base:'#101018', shell:'#151521', panel:'#191926',input:'#14141f',raised:'#26263b',line:'#4e4e72',text:'#f3f3ff',muted:'#c2c2dc',accent:'#b1caff',ink:'#11182a'},radius:16,blur:12,panelOpacity:94,font:'system',weight:680,shadow:'soft',gradient:15};
const flags = { multimodal: false, references: false, uploaded: [], result: false };
const streams = new Map();
function rpc(input) {
  if (input.method === 'initialize') return { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'local smoke', version: '1' } };
  if (input.method === 'tools/list') return { tools };
  if (input.method === 'tools/call') {
    const asText = result => ({content:[{type:'text',text:JSON.stringify(result)}]});
    if(process.argv.includes('--video-sync')){
      const {name,arguments:args}=input.params;
      videoSyncCalls.push({name,args});
      if(name==='search_nodes')return asText({ok:true,data:{items:Array.from({length:9},(_,i)=>({
        id:'card'+i,title:'视频'+i,status:'SUCCESS',mediaUrl:origin+'/history.webm',thumbnailUrl:origin+'/history.png'
      }))}});
      if(name==='list_models')return asText({ok:true,data:{items:regional?['cn','overseas'].map(region=>({modelCode:'seedance-2.5-'+region,modelName:'Seedance 2.5',region})):
        [{modelCode:'seedance-2.5',modelName:'Seedance 2.5',parameters:{duration:{allowed:[10]}}}]}});
      if(name==='create_node'){
        assert.equal(args.type,'videoGenerator');assert(!('prompt' in args));
        return asText({ok:true,data:{createdNodes:[{entityId:'blank-only-node'}]}});
      }
      if(name==='generate_video'){
        assert.equal(args.submit,false,'Only an isolated non-billable draft may be created');
        return asText({ok:true,data:{createdNodes:[{entityId:'test-only-node'}]}});
      }
    }
    if (input.params.name === 'history') return asText({projects:[{id:'remote-project',name:'远端历史项目'}]});
    if (input.params.name === 'episodes') return asText({episodes:[{id:'remote-ep',name:'同事只读 EP04',status:'制作中'},{id:'another-ep',name:'同事只读 EP05'}]});
    if (input.params.name === 'takes') return asText({shots:[{id:'remote-shot',name:'远端镜头一',prompt:'不可变历史提示词',status:'排队',videoUrl:origin+'/history.webm',thumbnailUrl:origin+'/history.png'}]});
    if (input.params.name === 'status') return asText({tasks:[{id:'remote-shot',status:'已完成'}]});
    if (input.params.name === 'list') return { content: [{type:'text',text:JSON.stringify({nodes:[{ id:'existing-person',name:'人物.png',link:'asset://person'}]})}] };
    if (input.params.name === 'asset') {
      flags.uploaded.push(input.params.arguments.filename);
      return { content: [{ type: 'text', text: '{"assetId":"local-image"}' }] };
    }
    if (input.params.name === 'generate') {
      flags.references = input.params.arguments.refs?.includes('asset://person') ?? false;
      return { content: [{ type: 'text', text: '{"task_id":"local-canvas"}' }] };
    }
    flags.result = input.params.arguments.id === 'local-canvas';
    const link = (proxyMedia?'http://media-proxy.invalid':origin) + (webm ? '/result.webm' : '/result.png')+(proxyMedia?'?proxy=1':'');
    return { content: [{ type: 'text', text: JSON.stringify({ url: link }) }] };
  }
  return {};
}
const grants={client:null,challenge:'',stateRejected:false,exchanges:0};
let proxyMedia=false;
let catalogReads=0;
const service = createServer(async (req, res) => {
  if(req.method==='GET'&&req.url==='/v1/models'){
    if(req.headers.authorization==='Bearer qa-catalog-key')catalogReads++;
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({data:[{id:'catalog-test-model'}]}));return;
  }
  if(req.url?.startsWith('/oauth/')||req.url?.startsWith('/.well-known/oauth'))return oauthMock(req,res);
  if (req.url === '/sse' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    const id = crypto.randomUUID();
    streams.set(id, res);
    res.write('event: endpoint\ndata: /legacy/' + id + '\n\n');
    res.once('close', () => streams.delete(id));
    return;
  }
  if (req.url === '/history.webm' || req.url === '/history.png') {
    const video = req.url.endsWith('.webm');
    remoteCalls[video ? 'video' : 'image']++;
    if (video && req.headers.range) remoteRange = req.headers.range;
    const data = video ? webm : cover;
    const header = { 'Content-Type':video ? 'video/webm' : 'image/png', 'Accept-Ranges':'bytes' };
    const match = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
    const start = match ? Number(match[1]) : 0;
    const end = match && match[2] ? Math.min(data.length-1,Number(match[2])) : data.length-1;
    if (match) header['Content-Range'] = 'bytes ' + start + '-' + end + '/' + data.length;
    res.writeHead(match ? 206 : 200, {...header,'Content-Length':end-start+1});
    res.end(req.method === 'HEAD' ? undefined : data.subarray(start,end+1)); return;
  }
  if (req.url === '/result.png' || req.url === '/result.webm' || req.url === '/result.webm?proxy=1') {
    res.writeHead(200, { 'Content-Type': req.url.includes('.webm') ? 'video/webm' : 'image/png' });
    res.end(req.url.includes('.webm') ? webm : cover); return;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks).toString();
  const json = value => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
  if (req.url.startsWith('/legacy/') || req.url === '/mcp') {
    if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
    const input = JSON.parse(body);
    if (input.id === undefined) { res.writeHead(202); res.end(); return; }
    activeRequests++;
    if (input.method === 'tools/call') await delay(500);
    peakRequests = Math.max(peakRequests, activeRequests);
    activeRequests--;
    const output = { jsonrpc: '2.0', id: input.id, result: rpc(input) };
    if (req.url.startsWith('/legacy/')) {
      streams.get(req.url.split('/').at(-1))?.write('event: message\ndata: ' + JSON.stringify(output) + '\n\n');
      res.writeHead(202); res.end();
    } else json(output);
    return;
  }
  if (req.url.includes('completions') || req.url.endsWith('/messages') || /:(?:generateContent|streamGenerateContent)/.test(req.url)) {
    activeRequests++;
    peakRequests = Math.max(peakRequests, activeRequests);
    await delay(500);
    activeRequests--;
    const input = JSON.parse(body);
    const content = input.messages?.[0]?.content ?? input.contents?.[0]?.parts ?? '';
    const text = typeof content === 'string' ? content : content.find(item => item.type === 'text' || item.text)?.text ?? '';
    if (Array.isArray(content) && content.some(item => item.type === 'image_url')) flags.multimodal = text.includes('试听') && text.includes('低频旁白');
    const session = text.includes('【当前轮参考资产】');
    const compress = text.includes('你是影视制作会话的记忆整理器');
    if (session || compress) apiHistory.push({ text, session, compress, images: Array.isArray(content) ? content.filter(part => part.type === 'image_url').length : 0, model: input.model, effort: input.reasoning_effort, nativeVideos:Array.isArray(content)?content.filter(item=>item.inlineData?.mimeType?.startsWith('video/')).length:0, thinking:input.generationConfig?.thinkingConfig });
    if(text.startsWith('识别影视剧本文本'))return json({choices:[{message:{content:'[{"episode":"EP01","start":1,"end":2},{"episode":"EP05","start":3,"end":4}]'}}]});
    if (text.includes('FILE_HEAD_233')) {
      ruleRequests.push(text);
      if (text.startsWith('根据用户纠偏')) return json({choices:[{message:{content:JSON.stringify({
        assetRoots:['EP04/正式资产'],excludedDirs:['EP04/风格参考'],summary:'风格参考保留在忽略清单',projectRule:'EP04 的风格参考仅作选材，正式美术来自正式资产目录。',
      })}}]});
      const document = JSON.stringify({
        episodes:[{id:'EP04',scripts:['EP04/中文剧本.txt','EP04/工程/处理清单.txt'],assets:{},output:'EP04/导出'}],
        assets:{},files:[
          {path:'EP04/工程/处理清单.txt',kind:'script_zh',episodes:['EP04']},
          {path:'EP04/风格参考/替换草图.png',kind:'official_assets',episodes:['EP04']},
          {path:'EP04/改稿/EP04_终稿_2026-12-05.docx',kind:'script_revised',episodes:['EP04'],priority:98},
        ],
      });
      assert.equal(input.stream,true);
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      const send = content => res.write('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n');
      send(document.slice(0,50));
      await delay(text.includes('CANCEL_IDENTIFY_233') ? 1600 : 700);
      if (!res.destroyed) { send(document.slice(50)); res.end('data: [DONE]\n\n'); }
      return;
    }
    if (text.includes('SPLIT_TRIAL_233')) {
      assert.equal(input.stream,true);
      const attempt=text.includes('SPLIT_TRIAL_233_RETRY') ? ++retryAttempt233 : 0;
      const fence=String.fromCharCode(96).repeat(3);
      const answer=attempt===1?'这份文本目前无法拆成镜头，请提供有动作与地点的剧本。':text.includes('SPLIT_TRIAL_233_MALFORMED')?'[{"shot":1, "title": "截断的原始正文':
        '下面是分镜 [说明]。\n'+fence+'json\n[{"shot":1,"part":1,"title":"雨天 [外景]","prompt":"用角括号 } 和自然停顿表达雨声",},]\n'+fence+'\n以上是成稿。';
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      const send=delta=>res.write('data: '+JSON.stringify({choices:[{delta}]})+'\n\n');
      send({reasoning_content:'思考示例 [{"shot":99,"part":1,"title":"不得保存","prompt":"不得保存"}]'});
      send({content:answer.slice(0,37)});
      if(text.includes('SPLIT_TRIAL_233_IDLE')){
        await new Promise(resolve=>res.once('close',resolve));
        return;
      }
      if(text.includes('SPLIT_TRIAL_233_CANCEL')) {
        res.once('close',()=>{splitCancelled233=!res.writableEnded;});
        await delay(3500);
      } else await delay(1450);
      if(!res.destroyed) {send({content:answer.slice(37)});res.end('data: [DONE]\n\n');}
      return;
    }
    if(text.startsWith('根据用户纠偏'))return json({choices:[{message:{content:JSON.stringify({assetRoots:['EP01/资产'],excludedDirs:['EP01/资产/参考图'],summary:'参考图不入正式资产库'})}}]});
    if(text.startsWith('从短剧剧本提取实体词典'))return json({choices:[{message:{content:JSON.stringify({characters:[{name:'人物',aliases:['主角']}],scenes:[{name:'场景',aliases:[]}],props:[{name:'道具',aliases:[]}]})}}]});
    if(text.startsWith('请按实体词典'))return json({choices:[{message:{content:'[]'}}]});
    const result = text.includes('白名单字段示例') ? JSON.stringify(smokeSkin) :
      text.includes('学习集数编号和子目录命名') ? JSON.stringify({name:'EP06',directories:['资产/角色','素材/音色','工程','片段']}) : compress ? JSON.stringify({style:'压缩留存：冷色逆光',characters:'人物先停顿',revisions:'镜头放缓',openQuestions:'时长'}) :
      session ? JSON.stringify({reply:!text.includes('STOP_FIXTURE_23')&&text.includes('REVIEW_MEDIA_23')?'|评审|结论|\n|---|---|\n|画面|通过|\n\n'+String.fromCharCode(96).repeat(3)+'text\n霓虹镜头优化\n'+String.fromCharCode(96).repeat(3):'已核对本集细节',prompts:[{title:'制作方案', text:'逆光中人物回头，缓慢推进。'}]}) :
      text.includes('工程目录分析') ? JSON.stringify(mapping) :
      text.includes('JSON 数组') ? '[{"shot":1,"part":1,"title":"开场","prompt":"街景，推镜"}]' :
      text.includes('提示词') ? '逆光中人物回头，缓慢推进。' : 'OK';
    if((input.stream||req.url.includes(':streamGenerateContent'))&&(session||compress)) {
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
      const send=payload=>res.write('data: '+JSON.stringify(payload)+'\n\n');
      const gemini=req.url.includes(':streamGenerateContent');
      const packet=(content,thought=false)=>gemini?{candidates:[{content:{parts:[{text:content,thought}]}}]}:{choices:[{delta:thought?{reasoning_content:content}:{content}}]};
      send(packet('正在核对画面节奏',true));
      const midpoint=Math.round(result.length/2);
      send(packet(result.slice(0,midpoint)));
      if(text.includes('STOP_FIXTURE_23')) {
        res.once('close',()=>{stopObserved=true;});
        await delay(4000);
        if(!res.destroyed)res.end();
        return;
      }
      await delay(text.includes('REVIEW_MEDIA_23')?360:55);
      send(packet(result.slice(midpoint)));res.end('data: [DONE]\n\n');return;
    }
    if (req.url.endsWith('/messages')) json({ content: [{ type: 'text', text: result }] });
    else if (req.url.includes(':generateContent')) json({ candidates: [{ content: { parts: [{ text: result }] } }] });
    else json({ choices: [{ message: { content: result } }] });
    return;
  }
  res.statusCode = 404; res.end('not found');
});
service.listen(0, '127.0.0.1');
await once(service, 'listening');
const origin = 'http://127.0.0.1:' + service.address().port;
async function oauthMock(req,res) {
  const url=new URL(req.url,origin);
  const output=value=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
  if(url.pathname==='/.well-known/oauth-protected-resource/oauth/mcp'){
    output({resource:origin+'/oauth/mcp',authorization_servers:[origin]});return;
  }
  if(url.pathname==='/.well-known/oauth-authorization-server'){
    output({issuer:origin,authorization_endpoint:origin+'/oauth/authorize',token_endpoint:origin+'/oauth/token',
      registration_endpoint:origin+'/oauth/register',response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],
      token_endpoint_auth_methods_supported:['none'],code_challenge_methods_supported:['S256']});return;
  }
  if(url.pathname==='/oauth/authorize'){
    const destination=new URL(url.searchParams.get('redirect_uri'));
    assert.equal(destination.hostname,'127.0.0.1');
    assert.equal(url.searchParams.get('code_challenge_method'),'S256');
    grants.challenge=url.searchParams.get('code_challenge');
    destination.searchParams.set('code','fixture-code');
    destination.searchParams.set('state','bad-state');
    const rejected=await fetch(destination);
    grants.stateRejected=rejected.status===400;
    destination.searchParams.set('state',url.searchParams.get('state'));
    destination.searchParams.set('iss',origin);
    res.writeHead(302,{Location:destination.href}).end();return;
  }
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  const body=Buffer.concat(chunks).toString();
  if(url.pathname==='/oauth/register'){
    grants.client=JSON.parse(body);
    output({...grants.client,client_id:'public-workbench-fixture'});return;
  }
  if(url.pathname==='/oauth/token'){
    const fields=new URLSearchParams(body);
    assert.equal(fields.get('code'),'fixture-code');
    assert.equal(createHash('sha256').update(fields.get('code_verifier')).digest('base64url'),grants.challenge);
    grants.exchanges++;
    output({access_token:'fictional-oauth-token',refresh_token:'fictional-oauth-refresh',token_type:'Bearer',expires_in:3600});return;
  }
  if(url.pathname==='/oauth/mcp'){
    if(req.headers.authorization!=='Bearer fictional-oauth-token'){
      res.writeHead(401,{'WWW-Authenticate':'Bearer resource_metadata="'+origin+'/.well-known/oauth-protected-resource/oauth/mcp"'}).end();return;
    }
    if(req.method!=='POST'){res.writeHead(405).end();return;}
    const packet=JSON.parse(body);
    if(packet.id===undefined){res.writeHead(202).end();return;}
    output({jsonrpc:'2.0',id:packet.id,result:rpc(packet)});return;
  }
  res.writeHead(404).end();
}
const probe = createServer();
probe.listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));

const exe = development ? path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe') : path.join(directory, path.basename(binary));
if (binary.includes('win-unpacked')) await cp(path.dirname(path.resolve(binary)), directory, { recursive: true });
else if (!development) await cp(binary, exe);
const hostTemp = await mkdtemp(path.join(root, '.build-cache', 'host-temp-'));
const env = { ...process.env, TEMP: hostTemp, TMP: hostTemp, TMPDIR: hostTemp };
delete env.PORTABLE_EXECUTABLE_DIR;
delete env.ELECTRON_RUN_AS_NODE;
if (development) env.PORTABLE_EXECUTABLE_DIR = directory;
if(vault234){
  env.CODEX_HOME=path.join(directory,'test-native-codex');
  await mkdir(env.CODEX_HOME,{recursive:true});
}
if (noTools) {
  for (const key of Object.keys(env)) {
    if (/^(?:path|nvm_symlink|programw6432|programfiles|appdata|localappdata)$/i.test(key)) delete env[key];
  }
  env.PATH = path.join(process.env.SystemRoot, 'System32');
}
if(process.argv.includes('--connect-238'))console.log('Isolated paths',directory,hostTemp);
let entry=root;
if(development&&process.argv.includes('--video-sync')){
  entry=path.join(directory,'qa.cjs');
  await writeFile(entry,`const {app,ipcMain}=require('electron');
  const handle=ipcMain.handle.bind(ipcMain);
  ipcMain.handle=(channel,fn)=>handle(channel,(event,op,...args)=>op==='dramatv:webPage'?
    {time:Date.now(),balance:912,quote:{min:84,max:90},model:'Seedance 2.5',region:'国内',settings:'9:16 · 480p · 30s',routes:[{name:'Seedance 2.5',region:'国内'}]}:fn(event,op,...args));
  app.on('browser-window-created',(_,w)=>w.webContents.once('did-finish-load',()=>{
    w.webContents.setBackgroundThrottling(false);w.setPosition(-5000,-5000);w.showInactive();
    w.webContents.on('page-title-updated',(_,title)=>{
      if(title==='review-fixture')w.webContents.send('workbench:videoConfirm',{id:'fixture',model:'Seedance 2.5',count:1,episode:'EP01',canvas:'模拟画布',segments:['镜1'],settings:'9:16 · 480p · 30 秒'});
    });
  }));
  require(${JSON.stringify(path.resolve(root,'dist/main.cjs'))});`);
}
const startWorkbench = () => spawn(exe, [...(development ? [entry] : []), ...displayArgs, '--remote-debugging-port=' + port], { cwd: directory, windowsHide: true, env, stdio: 'ignore' });
let child = startWorkbench();
let exited = once(child, 'exit');
let socket;

async function connect() {
  for (let i = 0; i < 140; i++) {
    try {
      const response = await fetch('http://127.0.0.1:' + port + '/json/list');
      const page = (await response.json()).find(target => target.type === 'page' && target.url.endsWith('/index.html'));
      if (page) {
        socket = new WebSocket(page.webSocketDebuggerUrl);
        await once(socket, 'open');
        return;
      }
    } catch { /* wait for the renderer */ }
    if (child.exitCode !== null) throw new Error('Launcher exited: ' + child.exitCode);
    await delay(250);
  }
  throw new Error('No workbench window on CDP port ' + port);
}
let sequence = 0;
async function cdp(method, params = {}, client = socket) {
  const id = ++sequence;
  return await new Promise((resolve, reject) => {
    const timer=setTimeout(()=>{client.removeEventListener('message',listener);reject(new Error('CDP timeout: '+method+' '+JSON.stringify(params).slice(0,180)));},12_000);
    function listener(event) {
      const response = JSON.parse(event.data);
      if (response.id !== id) return;
      clearTimeout(timer);
      client.removeEventListener('message', listener);
      if (response.error) reject(new Error(response.error.message)); else resolve(response.result);
    }
    client.addEventListener('message', listener);
    client.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression, client = socket) {
  const result = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true },client);
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
}
const invoke = (channel, ...values) => evaluate('window.workbench.invoke(...' + JSON.stringify([channel, ...values]) + ')');
async function snapshot(filename) {
  const capture = await cdp('Page.captureScreenshot', { format: 'png' });
  await writeFile(path.join(root, '.build-cache', filename), Buffer.from(capture.data, 'base64'));
}
async function waitFor(predicate, timeout = 45_000) {
  const expiration = Date.now() + timeout;
  while (Date.now() < expiration) {
    const value = await predicate();
    if (value) return value;
    await delay(150);
  }
  throw new Error('Timed out waiting for: ' + predicate.toString().slice(0, 170));
}
async function waitJob(id, timeout, state = 'done') {
  return waitFor(async () => {
    const job = (await invoke('jobs:list')).find(entry => entry.id === id);
    assert.notEqual(job.state, 'error', job.detail);
    return job.state === state && job;
  }, timeout);
}

async function verifyRealAgy233() {
  const executable=process.env.WORKBENCH_SMOKE_AGY_REAL;
  assert(executable,'Set WORKBENCH_SMOKE_AGY_REAL to the locally authenticated agy.exe');
  const scan=await invoke('tools:link','antigravity',executable);
  assert.equal(scan.antigravity.version,'1.5.25');
  const agy = await invoke('config:save',{proxy:process.env.WORKBENCH_SMOKE_AGY_PROXY??''});
  assert.equal(agy.cliModels.antigravity,'gemini-4-hydrogen-high');
  assert.equal(agy.cliControl.antigravity.linked,true);
  const account=await invoke('cli:status','antigravity');
  assert.match(account,/已登录可用/);
  const projectDir=path.join(directory,'真实AGY极简电影工程');
  const script=path.join(projectDir,'EP01','中文剧本.txt');
  const scene='EP01\n场景：夜晚的街口。\n人物：路灯下的阿岚。\n阿岚把一封信装进口袋，听到远处的脚步声后回头。';
  await mkdir(path.join(projectDir,'EP01','正式资产','角色'),{recursive:true});
  await writeFile(script,scene);
  await writeFile(path.join(projectDir,'EP01','正式资产','角色','阿岚.png'),cover);
  const project=await invoke('projects:bind',projectDir);
  assert.match((await invoke('projects:episode',project.id,'EP01')).script,/脚步声/);
  if(realIdentify234) {
    await evaluate('localStorage.setItem("activeProject",'+JSON.stringify(project.id)+');true');
    await cdp('Page.reload');
    await waitFor(()=>evaluate('document.querySelector(".top-project .combo-trigger")?.dataset.value==='+JSON.stringify(project.id)));
    await waitFor(()=>evaluate('!!document.querySelector(".asset-body")'));
    await evaluate('window.qaTask=[];window.workbench.on("agent",event=>window.qaTask.push(event));true');
    const job=await invoke('jobs:add',{action:'identify',route:'antigravity',projectId:project.id});
    await waitFor(()=>evaluate("!!document.querySelector('[aria-label=\"AI 识别工程结构\"] button[title=关闭]')"));
    await evaluate("document.querySelector('[aria-label=\"AI 识别工程结构\"] button[title=关闭]').click();true");
    const finished=await waitJob(job.id,180_000,'review');
    assert.deepEqual(finished.engine,{name:'Antigravity CLI',model:'gemini-4-hydrogen-high',effort:'high'});
    const deltas=await evaluate('window.qaTask.filter(item=>item.id==='+JSON.stringify(job.id)+'&&item.text).map(event=>event.elapsed)');
    assert(deltas.length>0);
    assert.equal((await invoke('projects:list')).find(item=>item.id===project.id).revision,project.revision);
    await evaluate("document.querySelector('[aria-label=\"查看全局任务队列\"]').click();true");
    const selector=JSON.stringify('[data-job-id="'+job.id+'"]');
    await waitFor(()=>evaluate('document.querySelector('+selector+')?.textContent.includes("待确认结果")'));
    await evaluate('[...document.querySelector('+selector+').querySelectorAll("button")].find(button=>button.textContent==="查看并应用").click();true');
    await waitFor(()=>evaluate("!!document.querySelector('[aria-label=\"识别结果待确认\"]')"));
    await evaluate("[...document.querySelectorAll('[aria-label=\"识别结果待确认\"] button')].find(button=>button.textContent==='确认应用映射').click();true");
    await waitJob(job.id);
    const updated=(await invoke('projects:list')).find(item=>item.id===project.id);
    assert(updated.mapping.files.some(file=>file.kind==='script_zh')&&updated.mapping.files.some(file=>file.kind==='official_assets'));
    const proof={elapsedMs:finished.endedAt-finished.startedAt,firstStreamMs:deltas[0],streamingEvents:deltas.length,modalClosed:true,appliedFromQueue:true,engine:finished.engine};
    await writeFile(path.join(root,'.build-cache','real-agy-identify-v234.json'),JSON.stringify(proof,null,2));
    console.log('REAL_AGY_IDENTIFY_234 '+JSON.stringify(proof));
    return;
  }
  await evaluate('window.qaAgy={events:[],jobs:{}};window.workbench.on("agent",e=>window.qaAgy.events.push({id:e.id,elapsed:e.elapsed,text:!!e.text,thought:!!e.thought}));window.workbench.on("job",job=>(window.qaAgy.jobs[job.id]??=[]).push({state:job.state,detail:job.detail}));document.querySelector(\'[aria-label="查看全局任务队列"]\').click();true');
  const scope={route:'antigravity',projectId:project.id};
  const run=async(action,episode)=>{
    const job=await invoke('jobs:add',{...scope,action,episode});
    const selector=JSON.stringify('[data-job-id="'+job.id+'"]');
    const timer=await waitFor(()=>evaluate('document.querySelector('+selector+')?.querySelector(".job-elapsed")?.textContent.startsWith("已运行")'));
    assert(timer);
    const done=await waitJob(job.id,180_000,action==='identify'?'review':'done');
    if(action==='identify')await invoke('jobs:applyIdentification',job.id);
    const events=await evaluate('window.qaAgy.events.filter(event=>event.id==='+JSON.stringify(job.id)+')');
    const history=await evaluate('window.qaAgy.jobs['+JSON.stringify(job.id)+']');
    assert(events.some(event=>event.text),'No native model text stream');
    assert(history.some(event=>event.state==='running'));
    assert(history.some(event=>event.state==='running'&&event.detail.includes('校验')));
    assert.equal(done.engine.model,'gemini-4-hydrogen-high');
    assert.equal(done.engine.effort,'high');
    const proof={action, elapsedMs:done.endedAt-done.startedAt,firstStreamMs:events[0].elapsed,
      streamingEvents:events.length,engine:done.engine,stages:[...new Set(history.map(item=>item.detail))]};
    console.log('REAL_AGY_233 '+JSON.stringify(proof));
    return proof;
  };
  const identified=await run('identify');
  const mapping=(await invoke('projects:list')).find(item=>item.id===project.id).mapping;
  assert(mapping.episodes.some(episode=>episode.id==='EP01'));
  assert(mapping.files.some(file=>file.kind==='script_zh')&&mapping.files.some(file=>file.kind==='official_assets'));
  const split=await run('split','EP01');
  const before=(await invoke('projects:list')).find(item=>item.id===project.id);
  assert(before.segments.EP01.length>0 && before.segments.EP01.every(shot=>shot.prompt.trim()));
  await writeFile(script,scene+'\n'+Array.from({length:80},(_,i)=>'镜头 '+(i+1)+'：阿岚沿着不同的巷口寻找地址，脚步越来越近。').join('\n'));
  const cancelled=await invoke('jobs:add',{...scope,action:'split',episode:'EP01'});
  const runProc=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const childId=async()=>{
    const source="Get-CimInstance Win32_Process -Filter \"ParentProcessId = "+child.pid+"\" | Where-Object { $_.Name -eq 'agy.exe' -and $_.CommandLine -like '*stream-json*' } | Select-Object -First 1 -ExpandProperty ProcessId";
    const probe=spawn(runProc,['-NoProfile','-NonInteractive','-Command',source],{windowsHide:true,stdio:['ignore','pipe','ignore'],env});
    let output='';probe.stdout.on('data',data=>{output+=data.toString();});
    await once(probe,'close');
    return Number(output)||null;
  };
  const pid=await waitFor(childId);
  const selector=JSON.stringify('[data-job-id="'+cancelled.id+'"]');
  await evaluate('[...document.querySelector('+selector+').querySelectorAll("button")].find(button=>button.textContent==="停止任务").click();true');
  const stopped=await waitFor(async()=>(await invoke('jobs:list')).find(job=>job.id===cancelled.id&&job.state==='cancelled'));
  assert.throws(()=>process.kill(pid,0));
  await writeFile(script,scene);
  const after=(await invoke('projects:list')).find(item=>item.id===project.id);
  assert.deepEqual(after.segments.EP01,before.segments.EP01);
  const proof={identified,split,episodes:mapping.episodes.map(entry=>entry.id),files:mapping.files.map(file=>({path:file.path,kind:file.kind})),
    segments:before.segments.EP01.length,cancelledMs:stopped.endedAt-stopped.startedAt,childExited:true};
  await writeFile(path.join(root,'.build-cache','real-agy-v233.json'),JSON.stringify(proof,null,2));
  console.log('Native agy verification: '+JSON.stringify(proof));
}

async function buildSplitFixture(marker) {
  const folder=path.join(directory,'任务回归-'+marker);
  await mkdir(path.join(folder,'EP01'),{recursive:true});
  await writeFile(path.join(folder,'EP01','中文剧本.txt'),'EP01\n场景：桥头。\n人物：路人听见雨声后回头。\n'+marker);
  return invoke('projects:bind',folder);
}
async function verifyTaskQueue233(route,cliReady) {
  const stored=path.join(directory,'data','config.json');
  const initial=await invoke('config:get');
  const legacy=JSON.parse(await readFile(stored,'utf8'));
  delete legacy.cliControl;delete legacy.cliEfforts;
  legacy.cliModels={...legacy.cliModels,antigravity:''};
  await writeFile(stored,JSON.stringify(legacy));
  assert.equal((await invoke('config:get')).cliModels.antigravity,'gemini-4-hydrogen-high');
  legacy.cliModels.antigravity='gemini-4-carbon-low';
  await writeFile(stored,JSON.stringify(legacy));
  assert.equal((await invoke('config:get')).cliModels.antigravity,'gemini-4-carbon-low');
  const overrides={antigravity:{linked:false,model:'gemini-4-neon-high',effort:'medium'},codex:{linked:false,model:'codex-control-233',effort:'xhigh'}};
  await invoke('config:save',{cliModels:initial.cliModels,cliEfforts:initial.cliEfforts,cliControl:overrides});
  assert.deepEqual((await invoke('config:get')).cliControl,overrides);
  assert.deepEqual(JSON.parse(await readFile(stored,'utf8')).cliControl,overrides);
  if(cliReady) {
    for(const [id,marker] of [['codex','CONTROL_CODEX_233'],['antigravity','CONTROL_AGY_233']]){
      const project=await buildSplitFixture(marker);
      const post=await waitJob((await invoke('jobs:add',{action:'split',projectId:project.id,episode:'EP01',route:id})).id);
      const record=JSON.parse(await readFile(path.join(directory,'data',id==='codex'?'control-codex.json':'control-agy.json'),'utf8'));
      assert.deepEqual(record,id==='codex'?{model:'codex-control-233',effort:'xhigh'}:{model:'gemini-4-neon',effort:'medium'});
      assert.equal(post.engine.effort,overrides[id].effort);
    }
  }
  const click=(selector, label)=>evaluate('(()=>{const scope=document.querySelector('+JSON.stringify(selector)+');const button=[...(scope?.querySelectorAll("button")??[])].find(node=>node.textContent.trim()==='+JSON.stringify(label)+');button?.click();return !!button;})()');
  await evaluate("document.querySelector('[aria-label=\"查看全局任务队列\"]').click();true");
  const jobCard=id=>'[data-job-id="'+id+'"]';
  const get=async id=>(await invoke('jobs:list')).find(item=>item.id===id);
  const start=async (marker,engine=route)=>{
    const project=await buildSplitFixture(marker);
    const job=await invoke('jobs:add',{action:'split',projectId:project.id,episode:'EP01',route:engine});
    return {project,job};
  };
  const {job:normal,project}=await start('SPLIT_TRIAL_233_JSON');
  await waitFor(()=>evaluate('document.querySelector('+JSON.stringify(jobCard(normal.id)+' .job-elapsed')+')?.textContent==="已运行 1s"'));
  const success=await waitJob(normal.id);
  assert(success.preview.thought.includes('不得保存')&&success.preview.text.includes('雨天 [外景]'));
  const current=(await invoke('projects:list')).find(entry=>entry.id===project.id);
  assert.deepEqual(current.segments.EP01.map(entry=>entry.title),['雨天 [外景]']);
  const {job:interrupt,project:pending}=await start('SPLIT_TRIAL_233_CANCEL');
  await waitFor(async()=>(await get(interrupt.id)).preview?.text);
  assert(await click(jobCard(interrupt.id),'停止任务'));
  await waitFor(async()=>(await get(interrupt.id)).state==='cancelled'&&splitCancelled233);
  assert(!(await invoke('projects:list')).find(item=>item.id===pending.id).segments.EP01);
  const {job:failed}=await start('SPLIT_TRIAL_233_RETRY');
  const error=await waitFor(async()=>{const item=await get(failed.id);return item.state==='error'&&item;});
  assert.match(error.detail,/模型提示.*请提供有动作与地点的剧本/);
  assert(await evaluate('(()=>{const section=document.querySelector('+JSON.stringify(jobCard(failed.id))+');const summary=section.querySelector("summary");summary.click();return summary.textContent==="展开原始返回"&&section.querySelector("details").open&&section.textContent.includes("目前无法拆成镜头");})()'));
  assert(await click(jobCard(failed.id),'重试'));
  const retry=await waitFor(async()=>(await invoke('jobs:list')).find(item=>item.retryOf===failed.id));
  await waitJob(retry.id);
  const {job:malformed}=await start('SPLIT_TRIAL_233_MALFORMED');
  const broken=await waitFor(async()=>{const item=await get(malformed.id);return item.state==='error'&&item;});
  assert.match(broken.detail,/JSON/);
  assert.match(broken.preview.text,/截断的原始正文/);
  if(cliReady) {
    const {job:bad}=await start('BAD_STDERR_233','antigravity');
    const badInfo=await waitFor(async()=>{const item=await get(bad.id);return item.state==='error'&&item;});
    assert(badInfo.preview.stderr.includes('[已隐藏]')&&badInfo.preview.text.includes('[已隐藏]'));
    assert(!JSON.stringify(badInfo).includes('fixture-private-233')&&!JSON.stringify(badInfo).includes('4/TEST_AUTHCODE_REAL_LOOKING_233'));
  }
  await invoke('config:save',{cliModels:initial.cliModels,cliEfforts:initial.cliEfforts,cliControl:initial.cliControl});
  await evaluate("document.querySelector('[aria-label=任务队列] button[title=关闭]').click();true");
  console.log('v2.3.3 task queue: default and locked configuration, control flags, elapsed timer, streaming, cancellation, redacted raw return, JSON repair and retry passed.');
}

function documentFixture(text) {
  const filename = Buffer.from('word/document.xml');
  const content = Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+
    text.split('\n').map(line=>'<w:p><w:r><w:t>'+line+'</w:t></w:r></w:p>').join('')+'</w:body></w:document>');
  const local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20,4);
  local.writeUInt32LE(crc32(content),14); local.writeUInt32LE(content.length,18); local.writeUInt32LE(content.length,22); local.writeUInt16LE(filename.length,26);
  central.writeUInt32LE(0x02014b50); central.writeUInt16LE(20,4); central.writeUInt16LE(20,6);
  central.writeUInt32LE(crc32(content),16); central.writeUInt32LE(content.length,20); central.writeUInt32LE(content.length,24); central.writeUInt16LE(filename.length,28);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1,8); end.writeUInt16LE(1,10);
  end.writeUInt32LE(central.length+filename.length,12); end.writeUInt32LE(local.length+filename.length+content.length,16);
  return Buffer.concat([local,filename,content,central,filename,end]);
}

async function verifyProjectRules(route) {
  const base = path.join(fixtureParent,'混合制作工程');
  const paths = {
    chinese:'EP04/中文剧本.txt', bilingual:'EP04/剧本中英对照.md', revised:'EP04/改稿/EP04_终稿_2026-12-05.docx',
    skill:'EP04/制作/Skill.md', asset:'EP04/正式资产/角色/人物.png', draft:'EP04/风格参考/替换草图.png',
    pr:'EP04/工程/EP04.prproj', log:'EP04/工程/处理清单.txt', clip:'EP04/导出/镜02第01段.webm',
    lock:'EP04/~$办公室.docx', binary:'EP04/二进制文本.txt', neutral:'EP04/风格参考/找回记录.md',
  };
  const fixture = {
    [paths.chinese]:'EP04\n场景：旧城街口。\n人物：先换灯。FILE_HEAD_233\n'+'夜色渐暗。'.repeat(100)+'保留全文尾锚_233',
    [paths.bilingual]:'EP04\n人物：雨开始了。\nCharacter: The rain has started in this scene.\n双语独立尾锚',
    [paths.revised]:documentFixture('EP04\n场景：夜晚。\n人物：换成桥头。\n修订独立尾锚\n'+'桥头。'.repeat(130)+'DOCX全文尾锚'),
    [paths.skill]:'# 镜头风格规则\n出词必须说明画面节奏。SKILL_233',
    [paths.asset]:cover,[paths.draft]:cover,[paths.pr]:Buffer.from([2,0,3]),[paths.log]:'时间：20:30\n轨道 1: 剪辑 镜02 未转换\n请检查 Premiere 项目。',
    [paths.clip]:webm,[paths.lock]:'OFFICE_LOCK_DO_NOT_SAMPLE',[paths.binary]:Buffer.from([0,1,2,3,0,1,2,4]),
    [paths.neutral]:'EP04\n人物：备用台词。','AGENTS.md':'EXTERNAL_RULE_NEVER_INJECT',
  };
  for (const [file,content] of Object.entries(fixture)) {
    const target = path.join(base,file);
    await mkdir(path.dirname(target),{recursive:true}); await writeFile(target,content);
  }
  const project = await invoke('projects:bind',base);
  const get = async () => (await invoke('projects:list')).find(item=>item.id===project.id);
  await evaluate('localStorage.setItem("activeProject",'+JSON.stringify(project.id)+');true');
  await cdp('Page.reload');
  await waitFor(()=>evaluate('document.querySelector(".top-project .combo-trigger")?.dataset.value==='+JSON.stringify(project.id)));
  const global = await invoke('agents:read');
  assert.equal(await readFile(path.join(directory,'data','agents','WORKBENCH_AGENTS.md'),'utf8'),global.text);
  assert(global.text.includes('pr_projects_and_logs')&&global.text.includes('script_bilingual'));
  const updatedGlobal = await invoke('agents:save',undefined,global.text+'\n全局自定义规则验收_233',global.revision);
  const specific = await invoke('agents:read',project.id);
  const custom = await invoke('agents:save',project.id,specific.text+'\n工程自定义规则验收_233',specific.revision);
  await assert.rejects(()=>invoke('agents:save',project.id,'stale',specific.revision),/已更新/);
  await evaluate('window.identifyDeltas=[];window.workbench.on("agent",event=>window.identifyDeltas.push(event));true');
  const job = await invoke('jobs:add',{action:'identify',route,projectId:project.id});
  await waitFor(()=>evaluate('window.identifyDeltas.some(event=>event.id==='+JSON.stringify(job.id)+'&&event.text?.length>0)'));
  await waitFor(()=>evaluate("!!document.querySelector('[aria-label=\"AI 识别工程结构\"] button[title=关闭]')"));
  await evaluate("document.querySelector('[aria-label=\"AI 识别工程结构\"] button[title=关闭]').click();true");
  await waitJob(job.id,undefined,'review');
  assert.equal((await get()).revision,project.revision);
  await evaluate("document.querySelector('[aria-label=\"查看全局任务队列\"]').click();true");
  const pendingSelector=JSON.stringify('[data-job-id="'+job.id+'"]');
  await waitFor(()=>evaluate('document.querySelector('+pendingSelector+')?.textContent.includes("待确认结果")'));
  await evaluate('[...document.querySelector('+pendingSelector+').querySelectorAll("button")].find(button=>button.textContent==="查看并应用").click();true');
  await waitFor(()=>evaluate("!!document.querySelector('[aria-label=\"识别结果待确认\"]')"));
  await evaluate("[...document.querySelectorAll('[aria-label=\"识别结果待确认\"] button')].find(button=>button.textContent==='确认应用映射').click();true");
  await waitJob(job.id);
  const classified = await get();
  const kinds = Object.fromEntries(classified.mapping.files.map(file=>[file.path,file.kind]));
  assert.deepEqual(Object.fromEntries(Object.entries(paths).map(([key,value])=>[key,kinds[value]])),{
    chinese:'script_zh',bilingual:'script_bilingual',revised:'script_revised',skill:'skills',asset:'official_assets',
    draft:'reference_drafts',pr:'pr_projects_and_logs',log:'pr_projects_and_logs',clip:'exported_clips',lock:'ignored',binary:'ignored',neutral:'reference_drafts',
  });
  const prompt = ruleRequests.at(-1);
  for (const value of ['WORKBENCH_AGENTS.md','PROJECT_AGENTS.md','全局自定义规则验收_233','工程自定义规则验收_233','轨道 1: 剪辑','修订独立尾锚','"mtime"']) assert(prompt.includes(value),value);
  for (const value of ['保留全文尾锚_233','DOCX全文尾锚','EXTERNAL_RULE_NEVER_INJECT','OFFICE_LOCK_DO_NOT_SAMPLE']) assert(!prompt.includes(value),value);
  assert.equal(classified.mapping.files.find(file=>file.path===paths.revised).priority,98);
  const info = await invoke('projects:episode',project.id,'EP04');
  assert.deepEqual(info.assets.map(asset=>asset.path),[paths.asset]);
  assert(info.script.includes('保留全文尾锚_233')&&!info.script.includes('未转换')&&!info.script.includes('双语独立尾锚')&&!info.script.includes('修订独立尾锚'));
  assert.match(await invoke('projects:scriptSlot',project.id,'EP04','bilingual'),/双语独立尾锚/);
  assert.match(await invoke('projects:scriptSlot',project.id,'EP04','revised'),/DOCX全文尾锚/);
  assert.equal(info.clips.length,1);
  assert(await evaluate('new Promise(resolve=>{const video=document.createElement("video");const finish=value=>{clearTimeout(timer);video.removeAttribute("src");video.load();resolve(value);};const timer=setTimeout(()=>finish(false),3500);video.onloadedmetadata=()=>{video.currentTime=.4;};video.onseeked=()=>finish(video.duration>.5);video.onerror=()=>finish(false);video.src='+JSON.stringify(info.clips[0].url)+';})'));
  const attachment = await invoke('agent:result',project.id,info.clips[0].id);
  assert.equal(attachment.kind,'video');
  await invoke('agent:remove',attachment.id);
  const skills = await invoke('skills:syncProject',project.id);
  const synced = skills.find(skill=>skill.source===paths.skill);
  assert(synced&&!(await invoke('skills:list')).some(skill=>skill.id===synced.id));
  assert.equal((await invoke('skills:syncProject',project.id)).filter(skill=>skill.source===paths.skill).length,1);
  const camera = (await invoke('segment:new',project.id,'EP04')).segments.EP04[0];
  await waitJob((await invoke('jobs:add',{action:'prompt',route,projectId:project.id,episode:'EP04',segment:camera,
    promptInputs:{assets:[],script:'episode',scriptVariant:'bilingual',excerpt:'',voice:false,skillIds:[synced.id],instructions:'用双语剧本出词'}})).id);
  assert(apiHistory.at(-1).text.includes('双语独立尾锚')&&apiHistory.at(-1).text.includes('SKILL_233')&&!apiHistory.at(-1).text.includes('保留全文尾锚_233'));
  const fix = await invoke('projects:correction',project.id,route,'备用选材名请排除，其他正式认定沿用工程约定。');
  assert.equal((await invoke('agents:read',project.id)).text,custom.text);
  let live = await invoke('projects:saveMapping',project.id,fix.mapping,fix.revision,undefined,fix.token);
  assert.match(await readFile(path.join(directory,'data','projects',project.id,'AGENTS.md'),'utf8'),/EP04 的风格参考仅作选材/);
  await assert.rejects(()=>invoke('projects:recoverFile',project.id,paths.log,'script_zh','EP04',live.revision),/无法恢复/);
  live = await invoke('projects:recoverFile',project.id,paths.neutral,'script_bilingual','EP04',live.revision);
  assert.match(await invoke('projects:scriptSlot',project.id,'EP04','bilingual'),/备用台词/);
  live = await invoke('projects:recoverFile',project.id,paths.draft,'official_assets','EP04',live.revision);
  assert((await invoke('projects:episode',project.id,'EP04')).assets.some(asset=>asset.path===paths.draft));
  assert(live.mapping.excludedDirs.includes('EP04/风格参考'));
  live = await invoke('projects:activateRevision',project.id,'EP04',paths.revised,live.revision);
  const revised = await invoke('projects:episode',project.id,'EP04');
  assert(revised.script.includes('修订独立尾锚')&&revised.history[0].backup);
  await cdp('Page.reload');
  await waitFor(()=>evaluate("document.querySelector('.top-project .combo-trigger').dataset.value==="+JSON.stringify(project.id)));
  await waitFor(()=>evaluate('!!document.querySelector(\'[aria-label="打开本集剧本"]\')'));
  await evaluate('document.querySelector(\'[aria-label="打开本集剧本"]\').click();true');
  await waitFor(()=>evaluate("document.querySelector('.script-full')?.textContent.includes('修订独立尾锚')"));
  await evaluate("[...document.querySelectorAll('[aria-label=剧本槽] button')].find(button=>button.textContent==='双语剧本').click();true");
  await waitFor(()=>evaluate("document.querySelector('.script-full')?.textContent.includes('双语独立尾锚')"));
  await evaluate('window.identifyDeltas=[];window.workbench.on("agent",event=>window.identifyDeltas.push(event));true');
  const cancelRules = await invoke('agents:read',project.id);
  await invoke('agents:save',project.id,cancelRules.text+'\nCANCEL_IDENTIFY_233',cancelRules.revision);
  const cancelled = await invoke('jobs:add',{action:'identify',route,projectId:project.id});
  await waitFor(()=>evaluate('window.identifyDeltas.some(event=>event.id==='+JSON.stringify(cancelled.id)+'&&event.text?.length>0)'));
  await waitFor(()=>evaluate("document.querySelector('[aria-label=识别实时输出]')?.textContent.includes('episodes')"));
  assert(await evaluate("document.querySelector('[aria-label=\"AI 识别工程结构\"] [role=status]')?.textContent.includes('WORKBENCH_AGENTS.md')"));
  await evaluate("document.querySelector('[aria-label=\"AI 识别工程结构\"] button[title=关闭]').click();document.querySelector('[aria-label=\"查看全局任务队列\"]').click();true");
  const card=JSON.stringify('[data-job-id="'+cancelled.id+'"]');
  const findButton=label=>'[...(document.querySelector('+card+')?.querySelectorAll("button")??[])].find(button=>button.textContent==='+JSON.stringify(label)+')';
  await waitFor(()=>evaluate('!!('+findButton('停止任务')+')'));
  await evaluate(findButton('停止任务')+'.click();true');
  await waitFor(async()=>(await invoke('jobs:list')).find(item=>item.id===cancelled.id&&item.state==='cancelled'));
  assert.equal((await get()).revision,live.revision);
  await waitFor(()=>evaluate('!!('+findButton('继续 / 重新运行')+')'));
  await evaluate(findButton('继续 / 重新运行')+'.click();true');
  const retried=await waitFor(async()=>(await invoke('jobs:list')).find(item=>item.retryOf===cancelled.id));
  assert.equal(retried.retryOf,cancelled.id);
  assert.deepEqual(retried.engine,cancelled.engine);
  await waitJob(retried.id,undefined,'review');
  assert((await invoke('jobs:reviewIdentification',retried.id)).mapping.files.some(file=>file.path===paths.skill));
  await invoke('jobs:discardIdentification',retried.id);
  assert.equal((await invoke('agents:reset',updatedGlobal.revision)).text,global.text);
  assert.deepEqual(await readFile(path.join(base,'AGENTS.md')),Buffer.from(fixture['AGENTS.md']));
  assert(!(await readdir(base)).includes('WORKBENCH_AGENTS.md'));
  console.log('Project AGENTS rules and bounded sampling passed:',JSON.stringify(kinds),'including streaming, cancellation, revision confirmation, Skill and clip routing.');
}


async function verifyVault234() {
  const data=path.join(directory,'data');
  const node=(await invoke('tools:scan')).node;
  assert(node?.ready,'The account fixture requires Node');
  const scriptFixture=path.join(directory,'后台工程');
  const fixtureScript=path.join(scriptFixture,'EP04','中文剧本.txt');
  await mkdir(path.dirname(fixtureScript),{recursive:true});
  await writeFile(fixtureScript,'EP04\n场景：路边。\n人物：观众。\nFILE_HEAD_233 后台验收');
  const project=await invoke('projects:bind',scriptFixture);
  const api={id:'vault-smoke-api',name:'后台验收 API',enabled:true,protocol:'openai',baseUrl:origin+'/v1',key:'',textModel:'fixture',agentTools:[]};
  await invoke('config:save',{engines:[api],closeBehavior:'tray'});
  const out=await invoke('agents:read',project.id);
  await invoke('agents:save',project.id,out.text+'\nCANCEL_IDENTIFY_233',out.revision);

  const fake=path.join(directory,'vault-234.mjs');
  const traceFile=path.join(data,'vault-test-actions.jsonl');
  const trace=async()=> (await readFile(traceFile,'utf8').catch(()=>'' )).trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));
  await writeFile(fake,[
    "import fs from 'node:fs';import path from 'node:path';import { createInterface } from 'node:readline';",
    "import { setTimeout as delay } from 'node:timers/promises';",
    "const args=process.argv.slice(2),kind=path.basename(process.argv[1]).split('.')[0];",
    "const codex=kind==='codex',home=codex?process.env.CODEX_HOME:process.env.HOME,id=path.basename(home);",
    "if(args.includes('--version')){console.log(codex?'codex-cli 0.173.0':'1.5.25');process.exit();}",
    "const scope=process.env.ANTIGRAVITY_CREDENTIAL_SCOPE,shared=!codex&&process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE!=='1';",
    "const file=path.join(home,codex?'auth.json':'.gemini/antigravity-cli/'+scope+'-oauth-token');",
    "const event=cmd=>fs.appendFileSync('vault-test-actions.jsonl',JSON.stringify({cmd,id,kind,scope,shared})+'\\n');",
    "const writeAuth=()=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify({auth_mode:'chatgpt',tokens:{access_token:'fixture-'+id}}));};",
    "const flag=name=>fs.existsSync(name+id);",
    "if(args.includes('--device-auth')||args.includes('--login')){",
    " if(codex){if(!args.includes('cli_auth_credentials_store=\"file\"')||!home.includes(path.join('profiles','accounts','codex')))process.exit(4);}",
    " else if(shared||scope!=='workbench-'+id||!process.env.APPDATA.startsWith(home))process.exit(4);",
    " event('login');if(flag('cancel-')||flag('fail-')){writeAuth();fs.writeFileSync('pid-'+id,String(process.pid));if(flag('fail-'))process.exit(1);await delay(60000);}",
    " if(!codex){const io=createInterface({input:process.stdin});for await(const line of io){if(line.startsWith('fixture/'))break;}}",
    " writeAuth();process.exit();}",
    "const auth=shared||fs.existsSync(file),key=process.env.OPENAI_API_KEY||process.env.GEMINI_API_KEY;",
    "if(args.includes('login')&&args.includes('status')){event('status');if(!auth)console.error('Not logged in');process.exit(auth?0:1);}",
    "if(args.includes('--with-api-key')){event('key-login');process.exit(9);}",
    "if(args.includes('models')){event('models');console.log('gemini-4-hydrogen-high\\tGemini 4 Hydrogen');process.exit();}",
    "if(args.includes('usage')){event('usage');if(flag('expired-')||(!auth&&!key)){console.log(JSON.stringify({status:'ERROR',message:'Not logged in'}));process.exit(1);}await delay(250);",
    " const past=new Date(Date.now()-60000).toISOString(),future=new Date(Date.now()+7200000).toISOString();",
    " const groups=['Gemini 4','Claude & GPT'].map((name,i)=>({name,buckets:[{window:'5h',remaining_fraction:i?.823:0,reset_time:i?future:past},{window:'weekly',remaining_fraction:i?.411:0,reset_time:future}]}));console.log(JSON.stringify({status:'SUCCESS',command:{data:{plan:'Fixture Plan',groups}}}));process.exit();}",
    "if(codex&&args.includes('app-server')){const io=createInterface({input:process.stdin});for await(const line of io){const request=JSON.parse(line);if(request.id===undefined)continue;",
    " event(request.method);if(request.method==='account/rateLimits/read')await delay(300);",
    " if(request.method!=='initialize'&&(flag('expired-')||(!auth&&!key))){console.log(JSON.stringify({id:request.id,error:{code:401,message:'Not logged in'}}));continue;}",
    " if(request.method==='account/read'){console.log(JSON.stringify({id:request.id,result:{account:{type:'chatgpt'}}}));continue;}",
    " const bucket={usedPercent:flag('alternate-')?63:35,windowDurationMins:300,resetsAt:Math.trunc(Date.now()/1000)+3600};",
    " const result=request.method==='account/rateLimits/read'?{rateLimits:{planType:'plus',primary:bucket,secondary:{...bucket,windowDurationMins:10080}}}:request.method==='model/list'?{data:[{model:id==='test-native-codex'?'gpt-6.3-astra':'fixture'}]}:{};",
    " console.log(JSON.stringify({id:request.id,result}));}process.exit();}",
    "process.exit(1);",
  ].join('\n'));
  const codexPath=path.join(directory,'codex.mjs'),agyPath=path.join(directory,'agy.mjs');
  await cp(fake,codexPath);await cp(fake,agyPath);
  await invoke('tools:link','codex',codexPath);
  await invoke('tools:link','antigravity',agyPath);
  const shared=(await invoke('accounts:list')).accounts.find(entry=>entry.kind==='shared');
  assert.equal((await invoke('config:get')).quotaRefreshMinutes,0);
  const configPath=path.join(data,'config.json');
  const legacyConfig={...JSON.parse(await readFile(configPath,'utf8')),quotaRefreshMinutes:7};
  await writeFile(configPath,JSON.stringify(legacyConfig));
  assert.equal((await invoke('config:get')).quotaRefreshMinutes,0);
  assert.equal(JSON.parse(await readFile(configPath,'utf8')).quotaRefreshMinutes,7,'Legacy config should remain untouched until explicitly saved');
  for(const minutes of [15,30,0])assert.equal((await invoke('config:save',{quotaRefreshMinutes:minutes})).quotaRefreshMinutes,minutes);

  const codex=await invoke('accounts:create','codex','回归主 Codex','主力');
  const codexAlt=await invoke('accounts:create','codex','回归备用 Codex','备用');
  const keyAccount=await invoke('accounts:create','codex','回归密钥 Codex','备用','fixture-account-secret-234');
  const agy=await invoke('accounts:create','antigravity','回归隔离 AGY','主力');
  const agyAlt=await invoke('accounts:create','antigravity','回归备用 AGY','备用');
  const profile=account=>path.join(data,'profiles','accounts',account.cli,account.id);
  const encrypted=account=>path.join(data,'vault',account.id+'.dpapi');
  const tokenFile=account=>path.join(profile(account),account.cli==='codex'?'auth.json':'.gemini/antigravity-cli/workbench-'+account.id+'-oauth-token');
  const exists=file=>readFile(file).then(()=>true,()=>false);
  async function assertScopedClean(account) {
    assert(!(await exists(tokenFile(account))));
    assert(!(await exists(path.join(profile(account),'.oauth-in-progress'))));
  }
  async function authorize(account) {
    const login=invoke('accounts:login',account.cli,account.id);
    if(account.cli==='antigravity') {
      const pending=await waitFor(()=>invoke('cli:antigravityPrompt'));
      await invoke('cli:antigravitySubmit',pending.id,'fixture/device-code-234');
    }
    assert.match(await login,/已登录可用/);
    await assertScopedClean(account);
    assert((await invoke('accounts:list')).accounts.find(item=>item.id===account.id).ready);
  }
  for(const account of [codex,agy,codexAlt,agyAlt])await authorize(account);
  assert(!(await readFile(encrypted(keyAccount),'utf8')).includes('fixture-account-secret-234'));
  assert(!(await readFile(path.join(data,'vault','index.json'),'utf8')).includes('fixture-account-secret-234'));
  await assert.rejects(()=>invoke('accounts:login','antigravity',shared.id),/新增独立账号/);

  const cancelledAccounts=[];
  for(const cli of ['codex','antigravity'])for(const action of ['cancel','fail']) {
    const account=await invoke('accounts:create',cli,'回归中断账号 '+action);
    cancelledAccounts.push(account);
    const before=await readFile(encrypted(account));
    await writeFile(path.join(data,action+'-'+account.id),'fixture');
    const login=invoke('accounts:login',cli,account.id);
    login.catch(()=>{});
    const pid=await waitFor(()=>readFile(path.join(data,'pid-'+account.id),'utf8').then(Number,()=>0));
    if(action==='cancel') {
      await invoke('accounts:cancelLogin',cli,account.id);
      assert.match(await login,/已取消/);
    } else await assert.rejects(()=>login,/授权未完成/);
    await assertScopedClean(account);
    assert.deepEqual(await readFile(encrypted(account)),before);
    assert.throws(()=>process.kill(pid,0));
    assert(!(await invoke('accounts:list')).accounts.find(item=>item.id===account.id).ready);
  }

  await invoke('accounts:activate','codex',codex.id);
  await invoke('accounts:activate','antigravity',agy.id);
  const noPollingBefore=await trace();
  assert(noPollingBefore.every(row=>row.cmd==='login'));
  await delay(15500); // Past the old 15-second startup poll.
  assert.deepEqual(await trace(),noPollingBefore,'Manual mode performed a background quota check');
  const beforeBackup=await trace();
  const [otherCodex,otherAgy]=await Promise.all([invoke('accounts:quota','codex',codexAlt.id),invoke('accounts:quota','antigravity',agyAlt.id)]);
  await assertScopedClean(codexAlt);await assertScopedClean(agyAlt);
  assert.equal(otherCodex.short.remaining,65);
  assert.equal(otherAgy.groups.length,2);
  assert.deepEqual((await invoke('accounts:list')).active,{codex:codex.id,antigravity:agy.id});
  const queried=(await trace()).slice(beforeBackup.length).sort((a,b)=>a.cmd.localeCompare(b.cmd));
  assert.deepEqual(queried.map(row=>row.cmd),['account/rateLimits/read','initialize','usage']);
  assert(queried.every(row=>row.id===(row.kind==='codex'?codexAlt.id:agyAlt.id)&&!row.shared));

  const checking=invoke('accounts:quota','codex',codexAlt.id);
  await assert.rejects(()=>invoke('accounts:activate','codex',codexAlt.id),/正在执行/);
  await assert.rejects(()=>invoke('accounts:quota','codex',keyAccount.id),/正在执行/);
  await checking;
  assert.equal((await invoke('accounts:list')).active.codex,codex.id);
  await invoke('quota:list',true);
  await evaluate("document.querySelector('[aria-label=\"CLI 额度状态\"]').click();true");
  await waitFor(()=>evaluate("document.querySelector('.quota-portal')?.textContent.includes('窗口已到期待刷新')"));
  assert(await evaluate("document.querySelector('[data-provider=antigravity]')?.textContent.includes('Claude & GPT')"));
  assert(await evaluate("document.querySelector('[data-provider=antigravity] .quota-meter[data-health=empty]')?.textContent.includes('0%')"));
  await evaluate("document.querySelector('[data-provider=codex] .quota-switch summary').click();true");
  await evaluate("[...document.querySelectorAll('[data-provider=codex] .quota-switch button')].find(e=>e.textContent.includes('回归备用')).click();true");
  await waitFor(async()=> (await invoke('accounts:list')).active.codex===codexAlt.id);
  await invoke('accounts:activate','codex',codex.id);

  const refreshed=JSON.stringify({auth_mode:'chatgpt',tokens:{access_token:'fixture-current-disk-update'}});
  const currentSeal=await readFile(encrypted(codex));
  await writeFile(tokenFile(codex),refreshed);
  await invoke('accounts:activate','codex',codexAlt.id);
  assert.notDeepEqual(await readFile(encrypted(codex)),currentSeal,'Old account credentials were not safely archived before switching');
  await assertScopedClean(codex);
  await invoke('accounts:activate','codex',codex.id);

  const job=await invoke('jobs:add',{action:'identify',projectId:project.id,route:api.id});
  await waitFor(async()=>(await invoke('jobs:list')).some(item=>item.id===job.id&&item.state==='running'));
  await invoke('window:requestClose');
  await waitFor(async()=>!(await invoke('window:isShown')));
  await waitJob(job.id,undefined,'review');
  assert.equal((await invoke('projects:list')).find(item=>item.id===project.id).revision,project.revision);
  const restore=spawn(exe,development?[root]:[],{cwd:directory,windowsHide:true,env,stdio:'ignore'});
  await once(restore,'exit');
  await waitFor(()=>invoke('window:isShown'));

  await evaluate('setTimeout(()=>window.close(),100);true');
  assert(await Promise.race([exited.then(()=>true),delay(9000,false)]),'The QA app failed to exit before restart');
  socket.close();

  // Reconstruct files left on disk when a previous process stopped before its cleanup callback.
  const residue=cancelledAccounts.filter((_,index)=>index%2===0);
  const beforeResidue=new Map();
  for(const account of residue) {
    beforeResidue.set(account.id,await readFile(encrypted(account)));
    await mkdir(path.dirname(tokenFile(account)),{recursive:true});
    await writeFile(tokenFile(account),JSON.stringify({auth_mode:'chatgpt',tokens:{access_token:'fixture-crash-secret'}}));
    await writeFile(path.join(profile(account),'.oauth-in-progress'),'pending');
    await mkdir(path.join(profile(account),'tmp'),{recursive:true});
    await writeFile(path.join(profile(account),'tmp','credential.txt'),'fixture-crash-secret');
  }
  child=startWorkbench();exited=once(child,'exit');
  await connect();
  await waitFor(()=>evaluate("!!document.querySelector('.topbar')"));
  const after=await invoke('accounts:list');
  assert.equal(after.active.codex,codex.id);
  assert.equal(after.active.antigravity,agy.id);
  for(const account of residue) {
    await assertScopedClean(account);
    await assert.rejects(()=>readdir(path.join(profile(account),'tmp')),{code:'ENOENT'});
    assert.deepEqual(await readFile(encrypted(account)),beforeResidue.get(account.id));
    await assert.rejects(()=>invoke('accounts:activate',account.cli,account.id),/授权/);
  }
  const recoveryLog=await readFile(path.join(data,'vault','recovery.log'),'utf8');
  assert.match(recoveryLog,/启动凭据清理/);
  assert(!recoveryLog.includes('fixture-crash-secret')&&!residue.some(account=>recoveryLog.includes(account.id)));
  for(const entry of [codex,agy])assert.match(await invoke('cli:status',entry.cli),/已登录可用/);
  await waitJob(job.id,undefined,'review');
  assert((await invoke('jobs:reviewIdentification',job.id)).mapping.episodes.some(episode=>episode.id==='EP04'));
  await invoke('jobs:applyIdentification',job.id);
  assert((await invoke('projects:list')).find(item=>item.id===project.id).revision!==project.revision);

  for(const account of [codex,agy]) {
    await writeFile(path.join(data,'expired-'+account.id),'fixture');
    await invoke('quota:list',true,account.cli);
    const invalid=await invoke('accounts:list');
    assert.equal(invalid.active[account.cli],account.id);
    assert(invalid.accounts.find(item=>item.id===account.id).needsLogin);
    const beforeAttempt=await trace();
    const denied=await invoke('jobs:add',{action:'identify',projectId:project.id,route:account.cli});
    const error=await waitFor(async()=>(await invoke('jobs:list')).find(item=>item.id===denied.id&&item.state==='error'));
    assert.match(error.detail,/重新登录或手动切换账号/);
    assert.deepEqual(await trace(),beforeAttempt);
  }

  await assert.rejects(()=>invoke('accounts:delete',keyAccount.id,'no-confirm'),/重新确认/);
  await evaluate("[...document.querySelectorAll('.topbar button')].find(e=>e.textContent.trim()==='设置中心').click();true");
  await waitFor(()=>evaluate("!![...document.querySelectorAll('.settings-nav button')].find(e=>e.textContent.trim()==='引擎与连接')"));
  await evaluate("[...document.querySelectorAll('.settings-nav button')].find(e=>e.textContent.trim()==='引擎与连接').click();true");
  const querySelector=JSON.stringify('[data-account-id="'+agyAlt.id+'"]');
  const queryButton='[...(document.querySelector('+querySelector+')?.querySelectorAll("button")??[])].find(e=>e.textContent==="查额度")';
  await waitFor(()=>evaluate('!!('+queryButton+')'));
  // The settings tab probes the active CLI under the same account lock.
  await delay(800);
  await evaluate(queryButton+'.click();true');
  await waitFor(()=>evaluate("document.querySelector('[aria-label=备用账号额度]')?.textContent.includes('Claude & GPT')"));
  await evaluate("document.querySelector('[aria-label=备用账号额度] button[title=关闭]').click();true");
  assert.equal((await invoke('accounts:list')).active.antigravity,agy.id);
  const confirmDialog=async(account,title,copy,confirmButton)=>{
    const selector=JSON.stringify('[aria-label="删除账号 '+account.name+'"]');
    await waitFor(()=>evaluate('!!document.querySelector('+selector+')'));
    await evaluate('document.querySelector('+selector+').click();true');
    const modal=JSON.stringify('[aria-label="'+title+'"]');
    await waitFor(()=>evaluate('document.querySelector('+modal+')?.contains(document.activeElement)&&document.activeElement.textContent==="取消"'));
    assert(await evaluate('document.querySelector('+modal+').textContent.includes('+JSON.stringify(copy)+')'));
    await evaluate('[...document.querySelector('+modal+').querySelectorAll("button")].find(e=>e.textContent==='+JSON.stringify(confirmButton)+').click();true');
  };
  await confirmDialog(keyAccount,'彻底删除独立账号？','加密保险库记录、专属目录、会话缓存和关联密钥','彻底删除');
  await waitFor(async()=>!(await invoke('accounts:list')).accounts.some(item=>item.id===keyAccount.id));
  await assert.rejects(()=>readFile(encrypted(keyAccount)),{code:'ENOENT'});
  await confirmDialog(shared,'移除本机共享账号引用？','外部 Antigravity 和 Codex 客户端保持现有登录状态','移除引用');
  await waitFor(async()=>!(await invoke('accounts:list')).accounts.some(item=>item.id===shared.id));

  for(const entry of [agy,codex]) {
    const confirm=await invoke('accounts:prepareDelete',entry.id);
    await invoke('accounts:delete',entry.id,confirm.token);
    assert.equal((await invoke('accounts:list')).active[entry.cli],null);
    await assert.rejects(()=>readdir(profile(entry)),{code:'ENOENT'});
    await assert.rejects(()=>readFile(encrypted(entry)),{code:'ENOENT'});
    const backup=entry.cli==='codex'?codexAlt:agyAlt;
    assert((await invoke('accounts:list')).accounts.some(item=>item.id===backup.id&&item.ready));
    const beforeInactive=await trace();
    await invoke('quota:list',true,entry.cli);
    assert.deepEqual(await trace(),beforeInactive);
  }
  const nativeFile=path.join(env.CODEX_HOME,'auth.json');
  const placeholder=JSON.stringify({fixture:true});
  await writeFile(nativeFile,placeholder);
  const follow=await invoke('accounts:importCurrent','codex');
  assert.equal(follow.kind,'shared');
  const nativeQuota=async()=> (await invoke('quota:list',true,'codex')).find(q=>q.cli==='codex');
  assert.equal((await nativeQuota()).short.remaining,65);
  await writeFile(path.join(data,'alternate-test-native-codex'),'1');
  assert.equal((await nativeQuota()).short.remaining,37);
  assert((await invoke('models:list','codex')).models.includes('gpt-6.3-astra'));
  await writeFile(path.join(data,'expired-test-native-codex'),'1');
  const offline=await nativeQuota();
  assert.equal(offline.online,false);
  assert.equal(offline.short,undefined);
  assert.equal((await invoke('accounts:list')).active.codex,follow.id);
  assert.equal(await readFile(nativeFile,'utf8'),placeholder);
  await assert.rejects(()=>readFile(encrypted(follow)),{code:'ENOENT'});
  console.log('Shared subscription rotation, Astra discovery, no stale readings or copied credentials passed.');
  console.log('Vault v2.3.5: manual mode, official backup-only quota, switch mutex and reseal, scoped OAuth success/cancel/failure, crash cleanup, no fallback, deletion copy, tray and pending review passed.');
}

async function verifyAntigravityLogin() {
  const fake = path.join(directory, 'antigravity-auth-test.mjs');
  const code = 'fixture/approved-code';
  const wrong = 'fixture/rejected-code';
  const pidFile = path.join(directory, 'data', 'auth-test.pid');
  const startPrompt = path.join(directory, 'data', 'auth-test-prompt');
  const promptWritten = path.join(directory, 'data', 'auth-test-prompted');
  const silentMode = path.join(directory, 'data', 'auth-test-silent');
  await writeFile(fake, [
    "import { existsSync, mkdirSync, writeFileSync } from 'node:fs';",
    "import path from 'node:path';",
    "import { createInterface } from 'node:readline';",
    "import { setTimeout as delay } from 'node:timers/promises';",
    "if (process.argv.includes('--version')) { console.log('1.5.24'); process.exit(0); }",
    "if (process.argv.includes('usage')) { console.log(JSON.stringify({status:'SUCCESS'})); process.exit(0); }",
    "if (!process.argv.includes('--login')) process.exit(1);",
    "writeFileSync('auth-test.pid', String(process.pid));",
    "const input = createInterface({input:process.stdin});",
    "if (!existsSync('auth-test-silent')) {",
    "  while (!existsSync('auth-test-prompt')) await delay(50);",
    "  process.stderr.write('\\x1b[1mThen paste the author');",
    "  await delay(60); process.stderr.write('ization code, or the full URL of the page you land on, and press Enter:\\x1b[0m ');",
    "  writeFileSync('auth-test-prompted', 'done');",
    "}",
    "for await (const line of input) {",
    "  console.error(line);", // Mimic a child echoing the code so we can check redaction.
    "  await delay(650);",
    "  if (line === " + JSON.stringify(code) + ") { if(process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE!=='1')process.exit(4);const dir=path.join(process.env.HOME,'.gemini');mkdirSync(dir,{recursive:true});writeFileSync(path.join(dir,process.env.ANTIGRAVITY_CREDENTIAL_SCOPE+'-oauth-token'),'{}');process.exit(0);}",
    "  process.stdout.write('Paste the authorization code below:');",
    "}",
    "process.exit(1);",
  ].join('\n'));
  assert((await invoke('tools:link', 'antigravity', fake)).antigravity?.ready);
  const rootButtons = label => '[...document.querySelectorAll("button")].find(b=>b.textContent.trim()===' + JSON.stringify(label) + ')';
  await evaluate(rootButtons('设置中心') + '.click(); true');
  await waitFor(() => evaluate('!!(' + rootButtons('重新自查') + ')'));
  await evaluate(rootButtons('重新自查') + '.click(); true');
  await evaluate(rootButtons('引擎与连接') + '.click(); true');
  const dialog = 'document.querySelector(\'[aria-label="Antigravity 授权"]\')';
  const settings = 'document.querySelector(\'[aria-label="设置中心"]\')';
  let loginId;
  const open = async () => {
    const account=await invoke('accounts:create','antigravity','授权回归独立档案');
    loginId=account.id;
    const button='[...document.querySelectorAll('+JSON.stringify('[data-account-id="'+loginId+'"] button')+')].find(button=>button.textContent==="登录新账号")';
    await waitFor(() => evaluate('(' + button + ')?.disabled===false'));
    await evaluate(button + '.click(); true');
    await waitFor(() => evaluate('!!' + dialog + '?.querySelector(\'input[type="password"]\')'));
    return await invoke('cli:antigravityPrompt');
  };
  const ready=()=>waitFor(async()=>!(await invoke('cli:antigravityPrompt'))&&(await invoke('accounts:list')).accounts.find(item=>item.id===loginId)?.ready);
  const cancelled=()=>waitFor(async()=>!(await invoke('cli:antigravityPrompt'))&&!(await invoke('accounts:list')).accounts.find(item=>item.id===loginId)?.ready);
  const submit = pasted => evaluate('(() => { const panel=' + dialog + '; panel.querySelector("input").value=' +
    JSON.stringify(pasted) + '; panel.querySelector(\'button[type="submit"]\').click(); return true; })()');
  await evaluate('window.authTestLogs=[];window.workbench.on("log",entry=>window.authTestLogs.push(entry.text));true');
  const first = await open();
  assert.equal(first.phase, 'code');
  assert.equal(first.browser, 'waiting');
  await assert.rejects(() => invoke('cli:antigravitySubmit', 'old-request', code), /失效/);
  await submit('https://invalid.example/');
  await waitFor(() => evaluate(dialog + '?.querySelector(\'[role="alert"]\')?.textContent.includes("完整授权码")'));
  await writeFile(startPrompt, 'start');
  await waitFor(() => readFile(promptWritten, 'utf8').catch(() => null));
  await submit(wrong);
  await waitFor(() => evaluate(dialog + '?.querySelector(\'[role="status"]\')?.textContent.includes("验证")'));
  await waitFor(() => evaluate('!!' + dialog + '?.querySelector("input")'));
  await submit('  ' + code.replace('/', '/ ') + '  ');
  await ready();
  assert.equal(await invoke('cli:antigravityPrompt'), null);
  assert(!(await evaluate('window.authTestLogs.join("\\n")')).includes('fixture/'));
  assert(!(await readFile(path.join(directory, 'data', 'config.json'), 'utf8')).includes('fixture/'));
  await writeFile(silentMode, 'silent');
  const second = await open();
  assert.notEqual(second.id, first.id);
  await submit(code);
  await ready();
  await rm(pidFile);
  const third = await open();
  assert.notEqual(third.id, second.id);
  await waitFor(() => readFile(pidFile, 'utf8').then(Number, () => null));
  const pid = Number(await readFile(pidFile, 'utf8'));
  await evaluate(dialog + '?.querySelector(\'button[title="关闭"]\').click(); true');
  await cancelled();
  assert(await evaluate('!!' + settings));
  assert.throws(() => process.kill(pid, 0));
  console.log('Antigravity authorization dialog: shown before CLI output, actual prompt wording, silent code delivery, retry, success and cancellation passed.');
  const realAgy = process.env.WORKBENCH_SMOKE_AGY_OAUTH;
  if (realAgy) {
    assert((await invoke('tools:link', 'antigravity', realAgy)).antigravity?.ready);
    if (process.env.WORKBENCH_SMOKE_AGY_PROXY) await invoke('config:save', { proxy: process.env.WORKBENCH_SMOKE_AGY_PROXY });
    const actual = await open();
    await waitFor(async () => {
      const current = await invoke('cli:antigravityPrompt');
      assert.equal(current?.id, actual.id, 'Native authorization closed before launching Chrome');
      assert.notEqual(current.browser, 'failed', current.browserError);
      return current.browser === 'opened';
    });
    assert(await evaluate('!!' + dialog + '?.querySelector(\'input[type="password"]\')'));
    await invoke('cli:antigravityCancel', actual.id);
    await cancelled();
    console.log('Native agy opened its Google authorization URL in installed Google Chrome. Cancelled without submitting a code.');
  }
}

async function verifyPet() {
  const target = await waitFor(async () => (await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(item => item.url.endsWith('/pet.html')));
  const petSocket = new WebSocket(target.webSocketDebuggerUrl);
  await once(petSocket,'open');
  try {
    assert(await waitFor(() => evaluate("document.querySelector('.pet-actor img')?.naturalWidth > 0",petSocket)));
    const result = await waitFor(async () => { const value = await invoke('pets:status'); return value.visible && value.bounds.width >= 1000 && value.shapes.length && value; });
    if (process.env.WORKBENCH_SMOKE_NATIVE_PET === '1') {
      const code = await readFile(path.join(root,'scripts','test-pet-hit.ps1'),'utf8');
      async function drive(action) {
        const now=await invoke('pets:status');
        const box=now.shapes[0];
        const command='& {\n'+code+'\n} '+[now.handle,now.bounds.width,now.bounds.height,box.x,box.y,box.width,action].join(' ');
        const harness=spawn('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(command,'utf16le').toString('base64')],
          {cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
        let output='';
        harness.stdout.on('data',part=>{output+=part.toString();});
        harness.stderr.on('data',part=>{output+=part.toString();});
        const [status]=await once(harness,'close');
        assert.equal(status,0,output);
        return box;
      }
      await drive('Click');
      await waitFor(()=>evaluate("document.querySelector('.pet-quota-card')?.textContent.includes('Codex CLI')",petSocket));
      const card=await invoke('pets:status');
      assert(card.card&&card.shapes.length===2);
      await drive('Click');
      await waitFor(async()=>!(await invoke('pets:status')).card);
      const start=await drive('Drag');
      assert(!(await invoke('pets:status')).card);
      assert(Math.abs((await invoke('pets:status')).shapes[0].x-start.x)>30);
      await drive('DragEdge');
      const edge=await invoke('pets:status');
      assert(edge.shapes[0].x+edge.shapes[0].width>=edge.bounds.width-24);
      await drive('Click');
      await waitFor(()=>evaluate("!!document.querySelector('.pet-quota-card')",petSocket));
      const result=await invoke('pets:status');
      const panel=await evaluate("document.querySelector('.pet-quota-card').getBoundingClientRect().toJSON()",petSocket);
      const shape=result.shapes[1];
      assert(panel.right<=result.bounds.width&&panel.bottom<=result.bounds.height);
      assert.deepEqual([panel.x,panel.y,panel.width,panel.height],[shape.x,shape.y,shape.width,shape.height]);
      await drive('Click');
      const dpr=await evaluate('devicePixelRatio',petSocket);
      if(displayArgs.length)assert.equal(dpr,scale);
      console.log('Native Windows pet input, lower-right edge and card/body hit-shape parity passed at renderer DPR '+dpr+'.');
    }
  } finally { petSocket.close(); }
}

try {
  await connect();
  console.log('Started: ' + exe);
  await waitFor(() => evaluate("!!document.querySelector('.topbar button[aria-label=绑定本地工程]')"));
  await waitFor(() => invoke('config:get').then(config => config.hasCompletedOnboarding));
  await evaluate("document.querySelector('[aria-label=\"开始制作视频\"] button[title=\"关闭\"]')?.click(); true");
  await snapshot(onlyStart ? 'portable-first-run.png' : 'workbench-first-run.png');
  assert((await readdir(directory)).includes('data'));
  let scan = await invoke('tools:scan');
  assert.deepEqual(Object.keys(scan).sort(),['antigravity','chrome','codex','node']);
  console.log('Runtime scan:', Object.fromEntries(Object.entries(scan).map(([key, info]) => [key, info?.version ?? null])));
  if (noTools) assert(!scan.node && !scan.antigravity && !scan.codex, 'API-only test contained installed tools');
  if(process.argv.includes('--video-sync')){
    assert(development&&origin.startsWith('http://127.0.0.1:'));
    tools.push(...['list_projects','search_nodes','list_models','generate_video','create_node'].map(name=>({name,inputSchema:{type:'object',properties:{submit:{type:'boolean'}}}})));
    const server={id:crypto.randomUUID(),name:'local-only',enabled:true,transport:'streamable',url:origin+'/mcp',headers:{},network:'direct',mappings:{},args:[],env:{},command:''};
    assert.equal((await invoke('config:get')).confirmVideo,true);
    await invoke('config:save',{servers:[server],routes:{canvas:server.id},confirmVideo:false});
    await assert.rejects(invoke('jobs:add',{action:'canvas',route:server.id}),/亲自点击/);
    await cp(path.resolve('scripts/fixtures/smoke.webm'),path.join(folder,'EP01','资产','动作.webm'));
    const p=await invoke('projects:bind',folder);
    await invoke('dramatv:linkCanvas',p.id,'EP01',{serverId:server.id,projectId:1,canvasId:2,canvasTitle:'EP01',access:'write'});
    await invoke('projects:saveVideoPrefs',p.id,{model:'seedance-2.5',inputMode:'text',duration:'10'});
    await invoke('segment:new',p.id,'EP01');
    const s=(await invoke('projects:list')).find(row=>row.id===p.id).segments.EP01[0];
    await invoke('segment:save',p.id,'EP01',{...s,prompt:'隔离草稿，禁止实际提交',assets:[]});
    await evaluate('setTimeout(()=>window.close(),50);true');socket.close();await exited;
    child=startWorkbench();exited=once(child,'exit');await connect();
    await cdp('Emulation.setFocusEmulationEnabled',{enabled:true});
    await evaluate("document.dispatchEvent(new Event('visibilitychange'));true");
    await waitFor(()=>evaluate("document.querySelector('.preset-model-combo')?.textContent.includes('默认') && document.querySelector('.preset-bar .credit-chip')?.textContent.includes('国内') && !document.querySelector('.region-web')"),15000);
    await waitFor(()=>evaluate("document.querySelectorAll('.credit-chip').length===2 && document.querySelector('.asset-filters')?.textContent.includes('视频') && document.querySelector('.select-all-cat')?.textContent==='全选'"),7000);
    await evaluate("document.querySelector('[aria-label=积分预览]').click();true");
    await waitFor(()=>evaluate("document.querySelector('.credit-card')?.textContent.includes('84 – 90') && !document.querySelector('.credit-card input')"),3000);
    assert(await evaluate("document.querySelector('[aria-label=项目余额]')?.textContent.includes('912')"));
    for(const type of ['keyDown','keyUp'])await cdp('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    await waitFor(()=>evaluate("!document.querySelector('.credit-card')"),3000);
    await waitFor(()=>evaluate("document.querySelectorAll('.website-clips .remote-clip-cover').length===9"),5000);
    const stable=await evaluate(`(async()=>{
      const list=document.querySelector('.website-clips');
      const covers=Array.from(list.querySelectorAll('.remote-clip-cover'));
      const before=list.style.cssText;
      try{
        for(const width of [339,341,340,345,348,332,320,275,360]){
          list.style.cssText='flex:none;width:'+width+'px;height:'+(width%2?184:186)+'px';
          await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
          if(!covers.every(el=>el.isConnected&&el.clientHeight>0)||list.scrollWidth>list.clientWidth+1)return false;
        }
        return true;
      }finally{list.style.cssText=before;}
    })()`);
    assert(stable,'Thumbnails must remain mounted on both sides of scrollbar threshold');
    console.log('PASS: stable thumbnail covers, web-only credit snapshot and domestic route.');
    await evaluate("document.querySelector('.video-copy-line button').click();true");
    await waitFor(()=>evaluate("!!document.querySelector('.copy-editor')"),3000);
    await evaluate("(()=>{const e=document.querySelector('.copy-editor');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'长'.repeat(10001));e.dispatchEvent(new Event('input',{bubbles:true}));})()");
    await waitFor(()=>evaluate("document.querySelector('.copy-editor')?.closest('.dialog-body')?.querySelector('.primary')?.disabled===false && document.querySelector('.copy-editor')?.closest('.dialog-body').textContent.includes('网页建框')"),3000);
    await evaluate("[...document.querySelectorAll('.dialog-body button')].find(b=>b.innerText==='取消').click();true");
    await waitFor(()=>evaluate("!document.querySelector('.copy-editor')"),3000);
    assert.equal(videoSyncCalls.filter(c=>c.name==='generate_video').length,0);
    const fits=await evaluate(`(()=>{
      const panel=document.querySelector('.segment-content'),bar=panel.querySelector('.preset-bar'),b=bar.querySelector('.credit-chip b');
      const css=panel.style.cssText,prior=b.textContent;
      try{
        b.textContent='2,327.2–2,422.18';
        for(const width of [560,540,476,420,360,285]){
          panel.style.width=width+'px';
          const boxes=['.preset-model-combo','.preset-trigger','.credit-chip'].map(s=>bar.querySelector(s).getBoundingClientRect());
          if(boxes.some(i=>Math.abs(i.top-boxes[0].top)>2||i.right>bar.getBoundingClientRect().right+1)||bar.scrollWidth>bar.clientWidth+1)return false;
        }
        return true;
      }finally{panel.style.cssText=css;b.textContent=prior;}
    })()`);
    assert(fits,'Quote and model controls must share one line');
    await snapshot('ui101.png');
    assert.equal((await invoke('config:get')).confirmVideo,false);
    await invoke('config:save',{confirmVideo:true});
    await waitFor(()=>invoke('window:isShown'),5000);
    await delay(400);
    const {x,y,ok}=await evaluate("(()=>{const e=document.querySelector('button[data-video-action=draft]');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;return {x,y,ok:e.contains(document.elementFromPoint(x,y))}})()");
    assert(ok);
    for(const type of ['mousePressed','mouseReleased'])await cdp('Input.dispatchMouseEvent',{type,x,y,button:'left',buttons:type==='mousePressed'?1:0,clickCount:1});
    await waitFor(async()=>(await invoke('jobs:list')).some(j=>j.detail?.includes('创建新视频草稿')),12000);
    await waitFor(()=>videoSyncCalls.some(c=>c.name==='generate_video'&&c.args.submit===false),12000);
    assert.equal(videoSyncCalls.filter(c=>c.name==='generate_video').length,1);
    assert(!videoSyncCalls.some(c=>c.name==='await_generation'));
    assert.equal(videoSyncCalls.find(c=>c.name==='generate_video').args.prompt,'隔离草稿，禁止实际提交');
    await waitFor(()=>evaluate("!document.querySelector('button[data-video-action=draft]').disabled"),4000);
    await evaluate(`(()=>{const el=document.querySelector('.segment-content textarea.prompt-text');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'');el.dispatchEvent(new Event('input',{bubbles:true}));return true;})()`);
    await waitFor(()=>evaluate("document.querySelector('button[data-video-action=draft]').textContent.includes('空白') && document.querySelector('button[data-video-action=submit]').disabled"),4000);
    await delay(500);
    const pt=await evaluate("(()=>{const el=document.querySelector('button[data-video-action=draft]');const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()");
    for(const type of ['mousePressed','mouseReleased'])await cdp('Input.dispatchMouseEvent',{type,...pt,button:'left',buttons:type==='mousePressed'?1:0,clickCount:1});
    await waitFor(()=>videoSyncCalls.some(c=>c.name==='create_node'),7000);
    assert(!videoSyncCalls.some(c=>c.name==='import_media'||c.name==='await_generation'));
    assert.equal(videoSyncCalls.filter(c=>c.name==='generate_video').length,1);
    console.log('PASS single row at 285–560px, literal draft, empty draft and no automatic imports');
    regional=true;
    await evaluate("document.querySelector('.video-model-source .icon-button').click();true");
    await waitFor(()=>evaluate("document.querySelector('.video-model-source')?.textContent.includes('重选')"),8000);
    await evaluate("document.querySelector('.preset-model-combo').focus();true");
    for(const type of ['keyDown','keyUp'])await cdp('Input.dispatchKeyEvent',{type,key:'ArrowDown',code:'ArrowDown',windowsVirtualKeyCode:40});
    await waitFor(()=>evaluate("[...document.querySelectorAll('.combo-option')].filter(o=>/国内|海外/.test(o.textContent)).length===2"),4000);
    for(const type of ['keyDown','keyUp'])await cdp('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    await waitFor(()=>evaluate("!document.querySelector('[data-combo-menu]')"),4000);
    await delay(400); // let Radix return focus before opening the review fixture
    await evaluate("document.title='review-fixture';true");
    await waitFor(()=>evaluate("!!document.querySelector('.video-review input[type=checkbox]')"),5000);
    assert(await evaluate("document.querySelector('.video-review').innerText.includes('Seedance 2.5')"));
    await delay(350);
    const focus=await evaluate("document.activeElement.textContent.trim().slice(0,10) || document.activeElement.title");
    const clip=await evaluate("(()=>{const {x,y,width,height}=document.querySelector('.video-review').closest('[role=dialog]').getBoundingClientRect();return {x:x-9,y:y-9,width:width+18,height:height+18,scale:1}})()");
    const capture=await cdp('Page.captureScreenshot',{format:'png',clip});
    await writeFile(path.join(root,'.build-cache','review-draft239.png'),Buffer.from(capture.data,'base64'));
    assert.equal(focus,'取消');
    console.log('Draft-only UI, generation gesture guard, confirmation persistence and MCP region refresh passed');
  } else if (process.argv.includes('--connect-238')||process.argv.includes('--mac-theme')) {
    const click = async selector => {
      await waitFor(() => evaluate('!!document.querySelector(' + JSON.stringify(selector) + ')'), 8000);
      await evaluate('document.querySelector(' + JSON.stringify(selector) + ').click();true');
    };
    await evaluate("document.querySelector('.overlay button[title=关闭]')?.click();true");
    const parsed=await invoke('mcp:parse','','接入指令 https://www.dramaly.com/canvas-agent/mcp，授权后只读');
    assert.equal(parsed.url,'https://www.dramaly.com/canvas-agent/mcp');
    assert.equal(parsed.network,'direct');
    const old={...parsed,enabled:true,url:'https://dz-ailab.dzkjm.cn/canvas-agent/mcp',name:'fixture',pollAttempts:9};
    const server={...parsed,id:crypto.randomUUID(),url:origin+'/mcp',name:'mock history',enabled:true,mappings:{
        history:{tool:'history',template:{}},takes:{tool:'takes',template:{}}}};
    const oauth={...server,id:crypto.randomUUID(),url:origin+'/oauth/mcp'};
    await invoke('config:save',{servers:[old]});
    assert.equal((await invoke('mcp:parse','',parsed.url)).id,old.id);
    await invoke('config:save',{servers:[server,oauth]});
    await assert.rejects(invoke('mcp:health',oauth.id),/授权|401/);
    assert.equal(grants.client,null);
    assert.equal(await invoke('mcp:health',server.id),8);
    const history=await invoke('history:open',server.id);
    let previousCover;
    for(let i=0;i<2;i++){
      const page=await invoke('history:read',history,{action:'takes',projectId:'remote-project',episodeId:'remote-ep',force:true});
      assert.equal(page.rows[0].id,'remote-shot');
      assert(page.rows[0].thumbUrl);if(i)assert.equal(page.rows[0].thumbUrl,previousCover);previousCover=page.rows[0].thumbUrl;
    }
    await invoke('config:save',{proxy:'http://127.0.0.1:1'});
    const token=await invoke('history:media',history,'remote-shot','video');
    assert(await evaluate("new Promise(resolve=>{const video=document.createElement('video');video.onloadedmetadata=()=>resolve(video.duration>0);video.onerror=()=>resolve(false);video.src="+JSON.stringify(token)+"})"));
    assert.match(remoteRange,/^bytes=/);
    await invoke('history:close',history);
    assert.equal((await invoke('history:stats')).tokens,0);
    await invoke('config:save',{proxy:''});
    await invoke('config:save',{servers:[]});
    console.log('MCP paste, reuse, passive 401, probe and two read-only refreshes passed');
    for(const ep of ['EP01','EP02']){
      for(const dir of ['素材','精剪','参考图']){
        await mkdir(path.join(folder,ep,dir),{recursive:true});
        await cp(path.resolve('scripts/fixtures/smoke.webm'),path.join(folder,ep,dir,ep+'-x.webm'));
      }
    }
    await cp(path.resolve('scripts/fixtures/smoke.webm'),path.join(folder,'EP01','素材','EP02-wrong.webm'));
    await writeFile(path.join(folder,'EP02','剧本.txt'),'下一集。');
    const project = await invoke('projects:bind',folder);
    let listing=await invoke('clips:list',project.id,'EP01');
    assert(listing.dir.endsWith('素材')&&listing.clips.length===1&&!listing.options.some(o=>o.dir.endsWith('参考图')));
    const url=listing.clips[0].url;
    assert(await evaluate("new Promise(resolve=>{let v=document.createElement('video');v.onloadedmetadata=()=>resolve(v.videoWidth>0);v.onerror=()=>resolve(false);v.src="+JSON.stringify(url)+"})") );
    await invoke('clips:bind',project.id,'EP01',listing.options.find(o=>o.dir.endsWith('精剪')).dir,true);
    assert((await invoke('clips:list',project.id,'EP02')).dir.endsWith('精剪'));
    await assert.rejects(invoke('clips:bind',project.id,'EP01',path.join(folder,'EP02','素材'),true));
    console.log('Clips, playback, episode boundary and learned correction passed');
    await invoke('segment:new', project.id, 'EP01');
    await evaluate('setTimeout(()=>window.close(),50);true');
    socket.close();
    await exited;
    child=startWorkbench();
    exited=once(child,'exit');
    await connect();
    await waitFor(() => evaluate("!!window.workbench"));
    const info = await invoke('projects:episode',project.id,'EP01');
    assert(info.assets.length && !info.assets.some(asset => asset.path.endsWith('/参考图/杂牌.png')));
    await waitFor(() => evaluate("!!document.querySelector('.segment-card')"), 12000);
    await click('.topbar .toolbar-button:last-child');
    await waitFor(() => evaluate("!!document.querySelector('.settings-nav')"));
    if(process.argv.includes('--connect-238')){
      await evaluate("[...document.querySelectorAll('.settings-nav button')].find(item=>item.textContent.includes('引擎与连接')).click();true");
      await waitFor(()=>evaluate("!!document.querySelector('.api-preset-tile')"));
      await evaluate("[...document.querySelectorAll('.api-preset-tile')].find(b=>/deepseek/i.test(b.textContent)).click();true");
      const fill=(selector,value)=>evaluate("(()=>{const el=document.querySelector('.dialog-body:has(.api-form-preset-bar) "+selector+"');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,"+JSON.stringify(value)+");el.dispatchEvent(new Event('input',{bubbles:true}));return true})()");
      await waitFor(()=>evaluate("!!document.querySelector('.api-form-preset-bar')"));
      await fill('input.monospace',origin+'/v1');
      await fill('input[type=password]','qa-catalog-key');
      await waitFor(()=>evaluate("document.querySelector('.dialog-body:has(.api-form-preset-bar) .model-picker')?.textContent.includes('API 实时目录')"));
      assert.equal(catalogReads,1);
      await fill('input.monospace','https://example.invalid/v1');
      assert(await evaluate("document.querySelector('.dialog-body:has(.api-form-preset-bar) input[type=password]').value===''"));
      await evaluate("document.querySelector('.api-form-preset-bar').closest('[role=dialog]').querySelector('button[title=关闭]').click();true");
      console.log('DeepSeek picker auto discovery and cross-origin key reset passed');
    }
    await evaluate("[...document.querySelectorAll('.settings-nav button')].find(item=>item.textContent.includes('外观与主题')).click();true");
    for(const skin of ['forest','sand','dawn']){
      await click('.skin-swatch[data-style='+skin+']');
      for(const tone of ['dark','light']){
        await click('[data-tone='+tone+']');
        await waitFor(()=>evaluate("document.querySelector('.app-shell').dataset.theme==="+JSON.stringify(tone)));
        await waitFor(async () => (await invoke('config:get')).appearance.skin === skin);
        if(skin==='dawn'&&tone==='dark')await snapshot('night238.png');
      }
    }
    await click('button[data-fps="120"]');
    await waitFor(async () => (await invoke('config:get')).appearance.fps===120);
    await delay(300);
    await snapshot('settings238.png');
    await click('[aria-label=设置中心] button[title=关闭]');
    await delay(400);
    await evaluate('setTimeout(()=>window.close(),50);true');
    socket.close();
    await exited;
    child=startWorkbench();
    exited=once(child,'exit');
    await connect();
    await waitFor(() => evaluate("!!document.querySelector('.app-shell[data-skin=dawn] .segment-card')"),12000);
    assert.equal((await invoke('config:get')).appearance.fps,120);
    await click('.network-badge button');
    await waitFor(()=>evaluate("!!document.querySelector('.egress-popover')"));
    assert(await evaluate("(()=>{const b=document.querySelector('.egress-popover').getBoundingClientRect();return b.bottom<=innerHeight&&b.top>0&&!!document.elementFromPoint(b.x+15,b.y+15)?.closest('.egress-popover')})()"));
    await click('.network-badge button');
    assert((await invoke('clips:list',project.id,'EP02')).dir.endsWith('精剪'));
    await click('button[aria-label=刷新本地片段]');
    await waitFor(()=>evaluate("!!document.querySelector('.video-take')"));
    await click('.asset-zoom-btn');
    await waitFor(()=>evaluate("document.querySelector('.media-stage:modal img')?.naturalWidth > 0"),5000);
    await click('.media-stage:modal button[title=放大]');
    assert(await evaluate("document.querySelector('.media-stage:modal .stage-content').style.width==='150%'"));
    await click('.media-stage:modal button[title=关闭预览]');
    await click('.video-take button');
    await waitFor(()=>evaluate("document.querySelector('.media-stage video')?.videoWidth>0"),5000);
    await evaluate("window.testVideo=document.querySelector('.media-stage video');true");
    await click('.media-stage button[title=居中弹窗]');
    await waitFor(()=>evaluate("!!document.querySelector('.media-stage:modal')"));
    assert(await evaluate("(()=>{const d=document.querySelector('.media-stage:modal'),b=d.getBoundingClientRect();return Math.abs(b.x+b.width/2-innerWidth/2)<2&&Math.abs(b.y+b.height/2-innerHeight/2)<2&&d.querySelector('video')===window.testVideo})()"));
    await cdp('Runtime.evaluate',{expression:"document.querySelector('.media-stage:modal button[title=全屏观看]').click()",userGesture:true});
    await waitFor(()=>evaluate("!!document.fullscreenElement"),4500);
    await click('.media-stage button[title=退出全屏]');
    await waitFor(()=>evaluate("!document.fullscreenElement"));
    await click('.media-stage button[title=返回侧栏]');
    assert(await evaluate("document.querySelector('.media-stage video')===window.testVideo"));
    console.log('Asset zoom, centered viewer, fullscreen and decoder continuity passed');
    await click('.preview-source-tabs button:first-child');
    await click('[aria-label=刷新网站片段]');
    await waitFor(()=>evaluate("!!document.querySelector('.settings-nav')"));
    await click('[aria-label=设置中心] button[title=关闭]');
    await click('.preview-source-tabs button:last-child');
    for(const [width,height] of [[1060,720],[1280,720],[1440,900],[1920,1080]]) {
      await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
      await delay(350);
      const overflow=await evaluate("Array.from(document.querySelectorAll('.topbar,.inspector-toolbar,.window-controls,.studio-main,.studio-status')).filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>[el.className,el.scrollWidth,el.clientWidth])");
      console.log('Paired palette layout',width,height,overflow);
      if (width===1280) await snapshot('workbench238.png');
      assert.deepEqual(overflow,[]);
    }
  } else if (taskIdle233) {
    const api={id:'idle-api',name:'空闲超时模拟',enabled:true,protocol:'openai',baseUrl:origin+'/v1',key:'',textModel:'idle-fixture',agentTools:[]};
    await invoke('config:save',{engines:[api]});
    const project=await buildSplitFixture('SPLIT_TRIAL_233_IDLE');
    const job=await invoke('jobs:add',{action:'split',projectId:project.id,episode:'EP01',route:api.id});
    const stopped=await waitFor(async()=>{
      const item=(await invoke('jobs:list')).find(item=>item.id===job.id);
      return item.state==='error'&&item;
    },135_000);
    assert.match(stopped.detail,/120 秒/);
    assert(stopped.endedAt-stopped.startedAt>=120_000&&stopped.endedAt-stopped.startedAt<130_000);
    assert(!(await invoke('projects:list')).find(item=>item.id===project.id).segments.EP01);
    console.log('120-second provider idle watchdog passed at '+(stopped.endedAt-stopped.startedAt)+' ms.');
  } else if (realAgy233) {
    await verifyRealAgy233();
  } else if (vault234) {
    await verifyVault234();
  } else if (authOnly) {
    await verifyAntigravityLogin();
  } else if(chromeOnly){
    assert(scan.chrome?.ready);
    const args=await invoke('companion:arguments');
    assert(args.includes('--app=https://gemini.google.com')&&!args.some(arg=>/automation|debugging/.test(arg)));
    const handle=await invoke('companion:open');
    assert(/^\d+$/.test(handle));
    assert.equal(await invoke('companion:open'),handle);
    await invoke('companion:restore');
    console.log(JSON.stringify({chromeVersion:scan.chrome.version,exe:scan.chrome.path,args,handle,restore:'ok'}));
  } else if (petOnly) {
    await invoke('pets:settings',{enabled:true,active:'fish'});
    await verifyPet();
    await invoke('pets:settings',{enabled:false,active:'fish'});
  } else if (!onlyStart) {
    const api = { id: 'smoke-api', name: '本地模拟 API', enabled: true, protocol: 'openai',
      baseUrl: origin + '/v1', key: '', textModel: 'test-text', agentTools: [] };
    const apiNext = { ...api, id:'smoke-api-next', name:'切换引擎 API', textModel:'switched-model' };
    const nativeGemini={...api,id:'gemini-media',name:'Gemini 兼容审查',protocol:'gemini',textModel:'gemini-3-flash'};
    const longApi = { ...api, id:'long-api', name:'百万窗口 API', textModel:'gemini-long-smoke' };
    await writeFile(path.join(directory,'data','skills.json'), JSON.stringify([{id:'skill-smoke', name:'分镜规范', text:'完整规则原文\n' + skillMarker, enabled:true}]));
    const server = { id: 'smoke-mcp', name: '本地模拟画布', enabled: true, transport: 'streamable',
      url: origin + '/mcp', headers: {}, command: '', args: [], env: {}, pollInterval: 2, pollAttempts: 2, mappings: {
        list: { tool: 'list', template: {} },
        history:{tool:'history',template:{limit:'{{limit}}'}}, episodes:{tool:'episodes',template:{project_id:'{{projectId}}'}},
        takes:{tool:'takes',template:{project_id:'{{projectId}}',episode_id:'{{episodeId}}'}}, status:{tool:'status',template:{episode_id:'{{episodeId}}'}},
        asset: { tool: 'asset', template: { filename: '{{asset.name}}', data: '{{asset.base64}}' } },
        generate: { tool: 'generate', template: { prompt: '{{prompt}}', refs: '{{referenceLinks}}' } },
        result: { tool: 'result', template: { id: '{{jobId}}' } },
      } };
    await invoke('config:save', { engines: [api, apiNext, longApi, nativeGemini], servers: [server] });
    for (const protocol of ['openai', 'anthropic', 'gemini']) {
      assert.match(await invoke('api:test', { ...api, protocol }), /连接成功/);
    }
    assert.equal((await invoke('mcp:test', server)).length, 8);
    assert.equal((await invoke('mcp:test', { ...server, transport: 'sse', url: origin + '/sse' })).length, 8);
    if (scan.node?.ready) {
      const fixture = path.join(directory, 'stdio.mjs');
      await writeFile(fixture, [
        "import readline from 'node:readline';",
        "const io = readline.createInterface({input: process.stdin});",
        "for await (const line of io) {",
        "const request = JSON.parse(line); if (request.id === undefined) continue;",
        "const result = request.method === 'initialize' ? {protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'stdio',version:'1'}} : {tools:[{name:'ready',inputSchema:{type:'object'}}]};",
        "console.log(JSON.stringify({jsonrpc:'2.0',id:request.id,result})); }",
      ].join('\n'));
      const result = await invoke('mcp:test', { ...server, transport: 'stdio', command: 'node', args: [fixture] });
      assert.equal(result[0].name, 'ready');
    }
    const project = await invoke('projects:bind', '"' + folder + '"');
    assert.equal(project.root.toLowerCase(), (await realpath(folder)).toLowerCase());
    const projectRecord = path.join(directory, 'data', 'projects', project.id + '.json');
    const persisted = JSON.parse(await readFile(projectRecord, 'utf8'));
    if (externalParent) assert(path.isAbsolute(persisted.root), 'External project must persist as an absolute path');
    const legacy = path.join(directory, 'legacy-project');
    await mkdir(legacy);
    const legacyProject = await invoke('projects:bind', legacy);
    const legacyRecord = JSON.parse(await readFile(path.join(directory, 'data', 'projects', legacyProject.id + '.json'), 'utf8'));
    assert.equal(legacyRecord.root, 'legacy-project');
    assert.equal((await invoke('projects:list')).find(entry => entry.id === legacyProject.id).root.toLowerCase(), (await realpath(legacy)).toLowerCase());
    const outside = path.join(fixtureParent, 'unbound');
    await mkdir(outside);
    await writeFile(path.join(outside, 'unbound.txt'), 'unbound');
    const trapMapping = structuredClone(project.mapping);
    trapMapping.episodes[0].scripts = ['../unbound/unbound.txt'];
    await assert.rejects(() => invoke('projects:saveMapping', project.id, trapMapping), /超出允许/);
    const junction = path.join(folder, '工程外联接');
    await symlink(outside, junction, 'junction');
    trapMapping.episodes[0].scripts = ['工程外联接/unbound.txt'];
    await assert.rejects(() => invoke('projects:saveMapping', project.id, trapMapping), /目录联接/);
    await assert.rejects(() => invoke('projects:bind', path.join(directory, 'data')), /内部数据|业务工程/);
    const ordinaryOutput = mapping.output;
    mapping.output = outside;
    const identified=await invoke('jobs:add', { action: 'identify', route: api.id, projectId: project.id });
    await waitJob(identified.id,undefined,'review');
    await invoke('jobs:applyIdentification',identified.id);
    assert.equal((await invoke('projects:list')).find(entry => entry.id === project.id).mapping.output, '');
    mapping.output = ordinaryOutput;

    const episode = await invoke('projects:episode', project.id, 'EP01');
    assert(episode.script.includes('镜头缓慢推进'));
    assert(!episode.assets.some(asset=>asset.path.endsWith('/参考图/杂牌.png')));
    const paths = Object.fromEntries(episode.assets.map(asset => [path.basename(asset.path), asset.path]));
    assert.deepEqual([...new Set(episode.assets.map(asset => asset.role))].sort(), ['blocking', 'character', 'prop', 'scene', 'voice']);
    const voice = episode.assets.find(asset => path.basename(asset.path) === '试听.wav');
    const playback = await evaluate(`new Promise(resolve => {
      const audio = new Audio(); const timer = setTimeout(() => resolve(false), 3500);
      audio.onloadedmetadata = () => { audio.currentTime = 0.15; };
      audio.onseeked = () => { clearTimeout(timer); resolve(audio.duration > .3); };
      audio.onerror = () => { clearTimeout(timer); resolve(false); };
      audio.src = ${JSON.stringify(voice.url)};
    })`);
    assert(playback, 'Bound audio did not load or seek through the private protocol');
    await invoke('asset:classify', project.id, 'EP01', paths['道具.png'], 'scene');
    assert.equal((await invoke('projects:episode', project.id, 'EP01')).assets.find(asset => asset.path === paths['道具.png']).role, 'scene');
    await invoke('asset:classify', project.id, 'EP01', paths['道具.png'], 'prop');
    await invoke('asset:lock', project.id, 'EP01', paths['人物.png'], true);
    await invoke('asset:lock', project.id, 'EP01', paths['试听.wav'], true);
    await invoke('asset:note', project.id, 'EP01', paths['试听.wav'], '低频旁白');
    assert.equal((await invoke('projects:episode', project.id, 'EP01')).assets.find(asset => asset.path === paths['试听.wav']).note, '低频旁白');
    const scope = { projectId: project.id, episode: 'EP01' };
    const fromSplit = (await waitJob((await invoke('jobs:add', { ...scope, action: 'split', route: api.id })).id));
    assert.equal(fromSplit.state, 'done');
    const getProject = async () => (await invoke('projects:list')).find(entry => entry.id === project.id);
    const [initial] = (await getProject()).segments.EP01;
    assert.deepEqual(initial.assets, [paths['人物.png'], paths['试听.wav']]);
    const selectedAssets = ['人物.png', '场景.png', '道具.png', '站位.png', '试听.wav'].map(name => paths[name]);
    const segment = { ...initial, assets: selectedAssets };
    await invoke('segment:save', project.id, 'EP01', segment);
    const [, next] = (await invoke('segment:new', project.id, 'EP01', 1)).segments.EP01;
    assert.deepEqual(next.assets, selectedAssets);
    await invoke('segment:save', project.id, 'EP01', { ...next, assets: next.assets.map(item => item === paths['站位.png'] ? paths['站位备用.png'] : item) });
    assert((await getProject()).segments.EP01[1].assets.includes(paths['站位备用.png']));
    assert((await getProject()).segments.EP01[0].assets.includes(paths['站位.png']));
    await assert.rejects(() => invoke('jobs:add', { ...scope, action: 'image', route: api.id, segment }), /请选择可用/);
    const draft = await invoke('canvas:draft', project.id, 'EP01', server.id, segment);
    assert.equal(draft.references[0].id, 'existing-person');
    assert.equal(draft.unmatched.length, 4);
    await invoke('canvas:bindings', project.id, 'EP01', server.id, draft.references);
    // A renderer without an explicit human gesture cannot create a video task.
    // Seed only a pending result in this temporary project, then use the real read-only polling path.
    await assert.rejects(invoke('jobs:add',{...scope,action:'canvas',route:server.id,segment}),/亲自点击/);
    assert.match(project.id,/^[a-f0-9]{24}$/);
    const localFile=path.join(directory,'data','projects',project.id+'.json');
    const fixture=JSON.parse(await readFile(localFile,'utf8'));
    assert(Object.values(fixture.bindings).flat().some(item=>item.link==='asset://person'));
    fixture.canvas={['EP01:'+segment.id]:{server:server.id,context:{jobId:'local-canvas',generationToken:'mock-result'}}};
    await writeFile(localFile,JSON.stringify(fixture));
    const jobs = await Promise.all([
      invoke('jobs:add', { ...scope, action: 'prompt', route: api.id, segment, promptInputs: {
        assets: selectedAssets.filter(file => file !== paths['试听.wav']), script: 'full', excerpt: '', voice: true, skillIds: ['skill-smoke'], instructions: firstRequest } }),
      invoke('jobs:add', { ...scope, action: 'result', route: server.id, segment }),
    ]);
    const [textResult] = await Promise.all(jobs.map(job => waitJob(job.id)));
    assert.match(textResult.output, /逆光/);
    assert.equal((await invoke('session:get', project.id, 'EP01')).total, 1);
    assert(apiHistory[0].text.includes(skillMarker) && apiHistory[0].text.includes('夜色初起'));
    assert.equal(apiHistory[0].images, 4);
    const runTurn = async (route, instructions, more = {}, focus = scope, target = segment) => {
      const job = await waitJob((await invoke('jobs:add', { ...focus, action: 'prompt', route, segment: target, promptInputs: {
        assets: focus.episode === 'EP01' ? [paths['人物.png']] : [], script:'full', excerpt:'', voice:true, skillIds:['skill-smoke'], instructions, ...more } })).id);
      const session = await invoke('session:get', focus.projectId, focus.episode);
      assert.equal(job.sessionUpdated, session.updated);
      return { output: job.output, session };
    };
    const switched = await runTurn(apiNext.id, '换引擎，镜头更慢');
    assert.equal(switched.session.total, 2);
    assert.match(apiHistory.at(-1).text, /SESSION21-第一次决定/);
    assert.match(apiHistory.at(-1).text, /逆光中人物回头/);
    assert.equal(apiHistory.at(-1).images, 0);
    assert.equal(apiHistory.at(-1).model, 'switched-model');
    assert(peakRequests >= 2, 'Text and video canvas requests did not overlap');
    assert(flags.multimodal && !flags.references && flags.result && !flags.uploaded.length);
    const [video] = (await getProject()).results;
    assert(video?.kind === 'video', 'MCP result was not saved as video');
    await invoke('result:flag', project.id, video.id, 'favorite', true);
    assert.equal((await getProject()).results[0].favorite, true);
    await invoke('result:flag', project.id, video.id, 'delete');
    assert((await getProject()).results[0].deletedAt);
    await invoke('result:flag', project.id, video.id, 'restore');
    assert.equal((await getProject()).results[0].deletedAt, undefined);
    const first = await invoke('result:save', project.id, video.id, '');
    const second = await invoke('result:save', project.id, video.id, '');
    assert.match(first.results[0].saved, /EP01_镜01_第01段\.webm$/);
    assert.match(second.results[0].saved, /EP01_镜01_第01段_v2\.webm$/);
    assert.equal(path.dirname(first.results[0].saved), path.join(folder, 'outputs'));
    const extraOutput = path.join(directory, '外部成片');
    await invoke('projects:saveMapping', project.id, { ...(await getProject()).mapping, output: extraOutput });
    const extra = await invoke('result:save', project.id, video.id, '');
    assert.equal(path.dirname(extra.results[0].saved), extraOutput);
    const duration = await evaluate(`new Promise(resolve => {
      const element = document.createElement('video');
      const timeout = setTimeout(() => resolve(0), 4000);
      element.onloadedmetadata = () => { element.currentTime = 0.4; };
      element.onseeked = () => { clearTimeout(timeout); resolve(element.duration); };
      element.onerror = () => { clearTimeout(timeout); resolve(0); };
      element.src = ${JSON.stringify(video.url)};
    })`);
    assert(duration >= 1, 'Video could not load and seek through the private protocol');
    if (scan.node?.ready) {
      const fake = path.join(directory, 'codex-test.mjs');
      await writeFile(fake, fakeCli);
      await invoke('tools:link', 'codex', fake);
      const file = path.join(directory, '更新剧本.md');
      await writeFile(file, 'EP01\n灯亮了，人物走到窗前。\nEP05\n门打开，远处传来音乐。');
      const review = await invoke('script:review', project.id, 'codex', file);
      assert.equal(review.episodes[0].exists, true);
      assert.match(review.episodes[0].summary, /新增/);
      assert.equal(review.episodes[1].exists, false);
      assert.equal((await invoke('projects:episode', project.id, 'EP01')).script, episode.script);
      await assert.rejects(() => invoke('script:apply', project.id, review.token, { EP01: 'backup' }), /每一集/);
      await invoke('script:apply', project.id, review.token, { EP01: 'backup', EP05: 'overwrite' });
      const imported = await invoke('projects:episode', project.id, 'EP01');
      assert.match(imported.script, /窗前/);
      assert.equal(imported.history[0].backup, true);
      assert.equal(await invoke('script:version', project.id, 'EP01', imported.history[0].id), episode.script);
      assert.match((await invoke('projects:episode', project.id, 'EP05')).script, /远处/);
      const cliContext = await runTurn('codex', '使用 CLI 继续精修',{effort:'high',model:'test-cli-model'});
      assert.match(cliContext.output, /CLI 确认记忆、剧本和 Skill，旧图未重复提交/);
      const other = (await invoke('segment:new', project.id, 'EP05')).segments.EP05[0];
      const otherTurn = await runTurn(apiNext.id, 'EP05-独立内容', {}, { ...scope, episode:'EP05' }, other);
      assert.equal(otherTurn.session.total, 1);
      assert(!apiHistory.at(-1).text.includes(firstRequest));
      assert(apiHistory.at(-1).text.includes('远处传来音乐'));
      const parsed = await invoke('mcp:parse', 'codex', '配置说明 Streamable HTTP ' + origin + '/mcp');
      assert.equal(parsed.url, origin + '/mcp');
      assert.equal(parsed.enabled, false);
      const added = await invoke('mcp:confirm', parsed);
      assert.equal(added.tools.length, 8);
      assert.equal(added.config.servers.find(row => row.url === parsed.url && row.enabled)?.enabled, true);
      const fakeAgy=path.join(directory,'antigravity-test.mjs');
      await writeFile(fakeAgy,[
        "import readline from 'node:readline';import fs from 'node:fs';import path from 'node:path';",
        "if(process.argv.includes('--version')){console.log('1.5.24');process.exit();}",
        "if(process.argv.includes('models')){console.log('gemini-4-neon-high\\tGemini 4 Neon');process.exit();}",
        "if(process.argv.includes('usage')){console.log(JSON.stringify({status:'SUCCESS',command:{data:{groups:[{name:'Gemini Models',buckets:[{window:'5h',remaining_fraction:.68},{window:'weekly',remaining_fraction:.42}]}]}}}));process.exit();}",
        "const out=item=>console.log(JSON.stringify(item));const io=readline.createInterface({input:process.stdin});",
        "if(!process.argv.includes('acp')) {for await(const line of io){const row=JSON.parse(line);if(row.message?.content.includes('STOP_AGY_232')){out({event:'step_update',step_update:{step_type:'agent_response',text_delta:'Antigravity 可保留的半成品'}});fs.writeFileSync(path.join(process.cwd(),'agy-stop.pid'),String(process.pid));await new Promise(resolve=>setTimeout(resolve,15000));}const prompt=row.message?.content;let text=JSON.stringify({reply:row.event==='user'&&process.argv.includes('--effort')?'AGY NDJSON 流式':'AGY 文本',prompts:[{title:'AGY',text:'CLI 文本'}]});if(prompt?.includes('CONTROL_AGY_233')){fs.writeFileSync('control-agy.json',JSON.stringify({model:process.argv[process.argv.indexOf('--model')+1],effort:process.argv[process.argv.indexOf('--effort')+1]}));text=JSON.stringify([{shot:1,part:1,title:'AGY 操控',prompt:'桥头推镜'}]);}if(prompt?.includes('BAD_STDERR_233')){console.error('Bearer fixture-private-233');text='此稿为测试日志。授权码：4/TEST_AUTHCODE_REAL_LOOKING_233';}out({event:'step_update',step_update:{step_type:'agent_response',text_delta:text}});out({event:'result',result:{status:'SUCCESS',response:text}});}process.exit();}",
        "const configOptions=[{id:'thought_level',options:[{value:'xhigh'}]}];let planning=false,model='',effort='';",
        "for await(const line of io){const item=JSON.parse(line);if(item.id===undefined)continue;",
        "if(item.method==='initialize')out({id:item.id,result:{agentCapabilities:{promptCapabilities:{image:true}}}});",
        "if(item.method==='session/new')out({id:item.id,result:{sessionId:'agy-test',configOptions}});",
        "if(item.method==='session/set_config_option'){const {configId,value}=item.params;if(configId==='mode')planning=value==='plan';if(configId==='model')model=value;if(configId==='thought_level')effort=value;out({id:item.id,result:{configOptions}});}",
        "if(item.method==='session/prompt'){const ok=planning&&model==='gemini-4-neon'&&effort==='xhigh'&&item.params.prompt.some(p=>p.type==='image'&&p.data)&&item.params.prompt[0].text.includes('EP05-独立内容');",
        "out({method:'session/update',params:{update:{sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'Antigravity 公开思考'}}}});",
        "out({method:'session/update',params:{update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:JSON.stringify({reply:'AGY ACP',prompts:[{title:'AGY',text:ok?'Antigravity 图片、思考和历史确认':'缺少多模态参数'}]})}}}});out({id:item.id,result:{stopReason:'end_turn'}});}}",
      ].join('\n'));
      scan=await invoke('tools:link','antigravity',fakeAgy);
      const models=await invoke('models:list','antigravity');
      assert(models.models.includes('gemini-4-neon-high'));
      const agyImage=await invoke('agent:files',[path.join(folder,'EP01','资产','角色','人物.png')]);
      const agyTurn=await runTurn('antigravity','Antigravity ACP 参考图测试',{model:'gemini-4-neon',effort:'xhigh',assets:[],files:[agyImage.added[0].id]},
        {...scope,episode:'EP05'},other);
      assert.match(agyTurn.output,/Antigravity 图片、思考和历史确认/);
      assert.match(agyTurn.session.turns.at(-1).thinking,/Antigravity 公开思考/);
      const textRun=await runTurn('antigravity','NDJSON 文字回合',{effort:'low',assets:[]},{...scope,episode:'EP05'},other);
      assert.match(textRun.session.turns.at(-1).reply,/AGY NDJSON 流式/);
      const queued=await invoke('jobs:add',{...scope,episode:'EP05',action:'prompt',route:'antigravity',segment:other,promptInputs:{
        assets:[],script:'episode',excerpt:'',voice:false,skillIds:[],instructions:'STOP_AGY_232'}});
      const agyPid=await waitFor(()=>readFile(path.join(directory,'data','agy-stop.pid'),'utf8').then(Number,()=>undefined));
      await delay(240);
      assert(await invoke('jobs:stop',queued.id));
      const cancellation=await waitFor(async()=> (await invoke('jobs:list')).find(job=>job.id===queued.id&&job.state==='cancelled'));
      assert.match(cancellation.partial?.text??'',/Antigravity 可保留的半成品/);
      assert.throws(()=>process.kill(agyPid,0));
      assert(!(await invoke('session:get',project.id,'EP05')).turns.some(turn=>turn.user.includes('STOP_AGY_232')));
      console.log('Antigravity NDJSON cancellation, process exit and retained partial response passed.');
      const legacyConfig=path.join(directory,'data','config.json');
      const diskConfig=JSON.parse(await readFile(legacyConfig,'utf8'));
      diskConfig.routes.prompt='gemini-cli';
      diskConfig.tools.gemini='legacy-gemini.exe';
      diskConfig.proxy='http://127.0.0.1:9988';
      await writeFile(legacyConfig,JSON.stringify(diskConfig));
      const migrated=await invoke('config:get');
      assert.equal(migrated.routes.prompt,'antigravity');
      assert(!Object.hasOwn(migrated.tools,'gemini'));
      assert.equal((await invoke('config:save',{updateRepo:''})).proxy,'http://127.0.0.1:9988');
      await invoke('config:save',{routes:{prompt:''},proxy:''});
      const agyQuota=(await invoke('quota:list',true)).find(item=>item.cli==='antigravity');
      assert.equal(agyQuota.short.remaining,68);
    }
    let sessionBefore = await invoke('session:get', project.id, 'EP01');
    for (let round = sessionBefore.total; round < 11; round++) {
      const turn = await runTurn(api.id, '精修轮次' + (round + 1), {resendImages:round === 4});
      const payload = apiHistory.at(-1);
      assert.equal(payload.images, round === 4 ? 1 : 0);
      assert(payload.text.includes(skillMarker), 'Skill text was lost');
      assert(payload.text.includes(scan.node?.ready ? '灯亮了' : '夜色初起'), 'Episode script was lost');
      assert(!payload.text.includes('EP05-独立内容'));
      sessionBefore = turn.session;
    }
    assert.equal(sessionBefore.total, 11);
    assert.equal(sessionBefore.compressed, 6);
    assert.equal(sessionBefore.turns.length, 11);
    assert.match(sessionBefore.summary.revisions, /精修轮次/);
    assert(!apiHistory.some(payload => payload.compress), 'Local compaction must not spend model quota');
    const stored = JSON.parse(await readFile(path.join(directory, 'data', 'sessions', project.id, 'EP01.json'), 'utf8'));
    assert.equal(stored.total, 11);
    assert(!JSON.stringify(stored).includes(cover.toString('base64')));
    const manual = await invoke('session:compress', project.id, 'EP01', api.id);
    assert.equal(manual.turns.length, 11);
    assert.equal(manual.compressed,8);
    assert.match(manual.summary.style, /冷色逆光/);
    assert(apiHistory.some(payload => payload.compress && payload.images === 0));
    await invoke('session:summary', project.id, 'EP01', {...manual.summary, openQuestions:'人工确认时长'}, manual.updated);
    assert.equal((await invoke('session:get', project.id, 'EP01')).summary.openQuestions, '人工确认时长');
    if (scan.node?.ready) {
      const isolated = await invoke('session:get', project.id, 'EP05');
      await invoke('session:clear', project.id, 'EP05', isolated.updated);
      assert.equal((await invoke('session:get', project.id, 'EP05')).total, 0);
      assert.equal((await invoke('session:get', project.id, 'EP01')).total, 11);
      const [target] = (await getProject()).segments.EP05;
      const settings = (await invoke('config:get')).context;
      await invoke('config:save',{context:{...settings,limits:{...settings.limits,[api.id]:32000}}});
      const callsBefore = apiHistory.length;
      const oversized = await invoke('jobs:add', { projectId:project.id, episode:'EP05', action:'prompt', route:api.id, segment:target,
        promptInputs:{ assets:[], script:'excerpt', excerpt:'完整剧本'.repeat(11000), voice:true, skillIds:['skill-smoke'], instructions:'预算检查' } });
      const failed = await waitFor(async () => {
        const job = (await invoke('jobs:list')).find(entry => entry.id === oversized.id);
        return ['done','error'].includes(job.state) && job;
      });
      assert.equal(failed.state, 'error');
      assert.match(failed.detail, /超出该模型窗口/);
      assert.equal(apiHistory.length, callsBefore, 'Over-budget permanent input reached the provider');
      await invoke('config:save',{context:settings});
    }
    console.log('Episode memory passed: disk isolation, engine switch, image deduplication, automatic and manual compression, clear and budget.');
    const veryLong = path.join(fixtureParent,'全剧长上下文');
    await mkdir(path.join(veryLong,'EP01','资产','角色'),{recursive:true});
    await mkdir(path.join(veryLong,'EP05'),{recursive:true});
    await writeFile(path.join(veryLong,'EP01','剧本.txt'),'EP01\n仅本集开场。\n'+'城市线索。'.repeat(45000)+'EP01-尾锚');
    await writeFile(path.join(veryLong,'EP05','剧本.txt'),'EP05\n跨集伏笔。\n'+'人物回忆。'.repeat(56000)+'EP05-全剧末梢');
    await writeFile(path.join(veryLong,'EP01','损坏.docx'),'不是 DOCX');
    await writeFile(path.join(veryLong,'EP01','~$占用.docx'),'模拟 Office 锁文件');
    const longProject = await invoke('projects:bind',veryLong);
    const mapped = structuredClone(longProject.mapping);
    mapped.episodes[0].scripts.push('EP01/~$占用.docx');
    await assert.rejects(()=>invoke('projects:saveMapping',longProject.id,mapped),/剧本路径或格式无效/);
    const longScope = {projectId:longProject.id,episode:'EP01'};
    const [longShot] = (await invoke('segment:new',longProject.id,'EP01')).segments.EP01;
    const initialContext=(await invoke('config:get')).context;
    await invoke('config:save',{context:{...initialContext,limits:{...initialContext.limits,[longApi.id]:1000000}}});
    const pre = await invoke('session:estimate',longProject.id,'EP01',longApi.id,'','series','',['skill-smoke']);
    assert.equal(pre.budget.tokens, 1000000);
    assert(pre.tokens > 48000 && pre.tokens < 1000000 && pre.episodes >= 1);
    assert.equal((await invoke('session:get',longProject.id,'EP01')).total,0);
    const localOnly = await invoke('projects:episode',longProject.id,'EP01');
    assert(localOnly.script.includes('仅本集开场') && !localOnly.script.includes('跨集伏笔'));
    assert(!localOnly.scriptWarnings.length && longProject.mapping.files.some(file=>file.path.endsWith('损坏.docx')&&file.kind==='ignored'));
    await runTurn(longApi.id,'百万输入测试',{script:'series',assets:[]},longScope,longShot);
    assert(apiHistory.at(-1).text.includes('EP05-全剧末梢'));
    assert(apiHistory.at(-1).text.includes('EP01-尾锚'));
    assert(apiHistory.at(-1).text.includes(skillMarker));
    await runTurn(longApi.id,'仅本集测试',{script:'episode',assets:[]},longScope,longShot);
    assert(!apiHistory.at(-1).text.includes('EP05-全剧末梢'));
    const plan = await invoke('projects:learnEpisode',longProject.id,api.id);
    assert.match(plan.source,/AI 学习/);
    assert.equal(plan.name,'EP06');
    assert(plan.directories.includes('资产/角色'));
    await assert.rejects(() => invoke('projects:createEpisode',longProject.id,{...plan,directories:['../../外部']}),/目录|范围/);
    await assert.rejects(() => invoke('projects:createEpisode',longProject.id,{...plan,name:'EP05'}),/已存在/);
    await assert.rejects(() => invoke('projects:createEpisode',longProject.id,{...plan,parent:'../外部'}),/目录|范围/);
    const creation = await invoke('projects:createEpisode',longProject.id,plan);
    assert(creation.project.mapping.episodes.some(entry => entry.id === 'EP06'));
    assert((await readdir(path.join(veryLong,'EP06','资产'))).includes('角色'));
    await assert.rejects(() => invoke('projects:createEpisode',longProject.id,plan),/重新预览|已存在/);
    console.log('Million-token context, full-series focus and safe learned folders passed: ' + JSON.stringify({tokens:pre.tokens,budget:pre.budget.tokens,otherEpisodes:pre.episodes}));
    await rm(path.join(directory,'data','sessions',longProject.id,'EP01.json'));
    const wallpaper = await invoke('theme:wallpaper',path.join(folder,'EP01','资产','角色','人物.png'));
    assert(wallpaper.library.wallpapers[0].url.startsWith('workbench-media:'));
    assert((await readdir(path.join(directory,'data','themes','wallpapers'))).includes(wallpaper.id));
    await assert.rejects(() => invoke('theme:save',{...smokeSkin,style:'display:none'}),/白名单/);
    await assert.rejects(() => invoke('theme:save',{...smokeSkin,palette:{...smokeSkin.palette,muted:'#191926'}}),/对比度/);
    const learntSkin = await invoke('theme:learn',{route:api.id,description:'雾蓝灯光',image:path.join(folder,'EP01','资产','角色','人物.png')});
    assert.deepEqual(learntSkin,smokeSkin);
    const customSkin = await invoke('theme:save',learntSkin);
    assert.equal(customSkin.library.skins.length,1);
    await invoke('config:save',{appearance:{...(await invoke('config:get')).appearance,wallpaper:wallpaper.id,wallpaperBlur:8,wallpaperOpacity:21,panelsOpacity:91}});
    const historyView = await invoke('history:open',server.id);
    const boards = await invoke('history:read',historyView,{action:'history'});
    assert.equal(boards.rows[0].title,'远端历史项目');
    const remoteEp = await invoke('history:read',historyView,{action:'episodes',projectId:boards.rows[0].id});
    assert.equal(remoteEp.rows[0].id,'remote-ep');
    const takes = await invoke('history:read',historyView,{action:'takes',projectId:'remote-project',episodeId:'remote-ep'});
    assert.equal(takes.rows[0].prompt,'不可变历史提示词');
    assert(!JSON.stringify(takes).includes('http'));
    assert.deepEqual(remoteCalls,{video:0,image:0});
    const statuses = await invoke('history:read',historyView,{action:'status',projectId:'remote-project',episodeId:'remote-ep'});
    assert.equal(statuses.rows[0].state,'已完成');
    const thumbCount=(await invoke('history:stats')).tokens;
    const remoteVideo = await invoke('history:media',historyView,'remote-shot','video');
    assert.equal((await invoke('history:stats')).tokens,thumbCount+1);
    const remoteResult = await evaluate('new Promise(resolve => { const video=document.createElement("video"); const timer=setTimeout(()=>finish(0),4500); function finish(result) { clearTimeout(timer); video.removeAttribute("src"); video.load(); resolve(result); } video.onloadedmetadata=()=>finish(video.duration); video.onerror=()=>finish(0); video.src=' + JSON.stringify(remoteVideo) + '; })');
    assert(remoteResult >= 1, 'Remote video did not stream through the private protocol');
    assert.match(remoteRange,/^bytes=/);
    assert.equal(remoteCalls.image,0);
    assert.equal((await invoke('history:associate',historyView,project.id,'remote-project','remote-ep')).historyLinks[server.id].episodeId,'remote-ep');
    await invoke('history:stop',historyView);
    assert.equal((await invoke('history:stats')).tokens,thumbCount,'Video stream released, thumbnail handles live until the view closes');
    await invoke('history:close',historyView);
    const metrics = await invoke('history:stats');
    assert.equal(metrics.views,0);
    assert.equal(metrics.tokens,0);
    assert.equal(metrics.streams,0);
    assert(metrics.bytes <= 1250000 && metrics.pages <= 24);
    console.log('Wallpaper, AI theme schema and remote read-only/lazy stream release passed.');
    const beforeReload = await evaluate('performance.timeOrigin');
    await cdp('Page.reload');
    await waitFor(() => evaluate("performance.timeOrigin > " + beforeReload + " && !!document.querySelector('.topbar button[aria-label=绑定本地工程]')"));
    await evaluate(`(() => {
      document.querySelector('.topbar button[aria-label=绑定本地工程]').click();
      return true;
    })()`);
    await waitFor(() => evaluate("!!document.querySelector('.dialog-body input')"));
    await evaluate(`(() => {
      const input = document.querySelector('[aria-label="手动绑定本地工程文件夹"] .dialog-body input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(folder)});
      input.dispatchEvent(new Event('input', {bubbles:true}));
      return true;
    })()`);
    await evaluate("document.querySelector('button[type=submit]').click(); true");
    await waitFor(() => evaluate("document.querySelector('.top-project .combo-trigger')?.textContent.trim() === '测试短剧'"));
    await cdp('Page.bringToFront');
    await waitFor(() => evaluate("[...document.querySelectorAll('.asset-card img')].some(img=>img.naturalWidth>0)"));

    async function clickButton(label) {
      assert(await evaluate(`(() => { const label = ${JSON.stringify(label)};
        const item = [...document.querySelectorAll('button')].find(element => element.getClientRects().length &&
          (element.getAttribute('aria-label') === label || element.textContent.trim() === label));
        if (!item || item.disabled) return false; item.click(); return true; })()`), 'Missing active button ' + label);
    }

    async function openCombo(selector) {
      await cdp('Page.bringToFront');
      assert(await evaluate('(() => { const item=document.querySelector(' + JSON.stringify(selector) +
        '); if (!item || item.disabled) return false; item.focus(); item.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown",bubbles:true})); return true; })()'), 'Unavailable combo ' + selector);
      const info = await waitFor(() => evaluate("(() => { const menu=document.querySelector('[data-combo-menu]'); if(!menu) return false; const rect=menu.getBoundingClientRect(); return rect.width && {within:rect.left >= -1 && rect.right <= innerWidth+1 && rect.top >= -1 && rect.bottom <= innerHeight+1,portaled:!!menu.closest('#studio-portals')}; })()"));
      assert(info.within && info.portaled,'Radix menu clipped or outside portal ' + selector + ': ' + JSON.stringify(info));
    }
    async function chooseCombo(selector,label) {
      await openCombo(selector);
      assert(await evaluate('(() => { const item=[...document.querySelectorAll("[data-combo-menu] [role=option]")].find(item=>item.textContent.trim()===' + JSON.stringify(label) + '); if(!item) return false; item.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true})); return true; })()'), 'Missing option ' + label);
      await waitFor(() => evaluate("!document.querySelector('[data-combo-menu]')"));
    }
    async function openLook() {
      await clickButton('设置中心');
      await waitFor(()=>evaluate("!!document.querySelector('.settings-nav')"));
      await clickButton('外观与主题');
      await waitFor(()=>evaluate("!!document.querySelector('.skin-swatch')"));
    }
    async function closeLook() {
      await evaluate("document.querySelector('[aria-label=设置中心] button[title=关闭]').click(); true");
      await waitFor(()=>evaluate("!document.querySelector('.overlay')"));
    }
    async function appearance(label) {
      await openLook();
      const tone=label==='深色暗黑'?'dark':'light';
      await evaluate("document.querySelector('[data-tone="+tone+"]').click();true");
      await waitFor(()=>evaluate("document.querySelector('.app-shell').dataset.theme==="+JSON.stringify(tone)));
      await closeLook();
    }
    assert(await evaluate("![...document.querySelectorAll('.topbar button')].some(button=>button.textContent.trim()==='外观')"));
    await chooseCombo('[aria-label=切换工程]','全剧长上下文');
    await clickButton('智能体出词');
    await waitFor(() => evaluate("!!document.querySelector('[aria-label=出词引擎]:not(:disabled)')"));
    await chooseCombo('[aria-label=出词引擎]','百万窗口 API');
    await waitFor(() => evaluate("document.querySelector('.memory-count')?.title.includes('1,000,000')"));
    const freshPercent = await waitFor(() => evaluate("Number(document.querySelector('.memory-count')?.textContent.match(/活跃 0 轮 .*?([0-9]+)%/)?.[1]) || 0"));
    assert(freshPercent > 20 && freshPercent < 35,'Unexpected empty-conversation usage: ' + freshPercent);
    console.log('Native-size agent view at 0 rounds: ' + freshPercent + '%.');
    await clickButton('本集剧本');
    await waitFor(() => evaluate("document.querySelector('.script-reader article')?.textContent.includes('仅本集开场')"));
    assert(await evaluate("!document.querySelector('.script-reader article').textContent.includes('跨集伏笔')"));
    await clickButton('资产库');
    await clickButton('视频预览');
    await chooseCombo('[aria-label=切换工程]','测试短剧');
    await waitFor(() => evaluate("document.querySelector('.asset-card img')?.naturalWidth > 0"));
    await clickButton('站位图');
    await waitFor(() => evaluate("!!document.querySelector('[aria-label=\"更换 站位\"]')"));
    await clickButton('更换 站位');
    await chooseCombo('[aria-label=更换同类资产] .combo-trigger','站位备用');
    await clickButton('确认更换');
    await waitFor(async () => (await getProject()).segments.EP01[0].assets.includes(paths['站位备用.png']));
    if (scan.node?.ready) {
      await clickButton('本集剧本');
      assert(await evaluate("!document.querySelector('.asset-grid') && !!document.querySelector('.script-reader article')"));
      const copy = path.join(directory, '拖放覆盖.md');
      await writeFile(copy, 'EP01\n灯打开了。\nEP05\n保持旧片段。');
      const bounds = await evaluate(`(() => {
        const box = document.querySelector('.script-box').getBoundingClientRect();
        return {x: box.x+20, y:box.y+20};
      })()`);
      const drag = { ...bounds, data: { items: [], files: [copy], dragOperationsMask: 1 } };
      try {
        await cdp('Input.dispatchDragEvent', { ...drag, type: 'dragEnter' });
        await cdp('Input.dispatchDragEvent', { ...drag, type: 'dragOver' });
        await cdp('Input.dispatchDragEvent', { ...drag, type: 'drop' });
        await waitFor(() => evaluate("!!document.querySelector('[aria-label=\"导入 / 更新剧本\"] .combo-trigger[data-value=skip]')"));
        assert(await evaluate(`[...document.querySelectorAll('[aria-label="导入 / 更新剧本"] .combo-trigger')].filter(combo=>combo.getAttribute('aria-label')!=='剧本识别引擎').every(combo => combo.dataset.value === 'skip')`));
        await evaluate("document.querySelector('[aria-label=\"导入 / 更新剧本\"] button[title=\"关闭\"]').click(); true");
      } catch (error) {
        if (process.env.WORKBENCH_SMOKE_REQUIRE_DROP === '1') throw error;
        if (!String(error.message).includes('Input.dispatchDragEvent') && !String(error.message).includes('Timed out')) throw error;
        console.warn('Native drag/drop CDP was unavailable; overwrite review IPC assertions are complete.');
        await evaluate("document.querySelector('[aria-label=\"导入 / 更新剧本\"] button[title=关闭]')?.click(); true");
      }
    }
    await evaluate("[...document.querySelectorAll('.preview-pane button')].find(b=>b.textContent.trim().startsWith('本地('))?.click();true");
    await waitFor(()=>evaluate("!!document.querySelector('[aria-label=移除本地视频候选]')"));
    await clickButton('移除本地视频候选');
    await waitFor(async () => (await getProject()).results[0].deletedAt);
    await clickButton('撤销');
    await waitFor(async () => !(await getProject()).results[0].deletedAt);

    if (scan.node?.ready) await clickButton('资产库');
    await clickButton('最小化工程资产');
    await waitFor(() => evaluate("!!document.querySelector('[aria-label=\"恢复工程资产\"]')"));
    assert(await evaluate("!document.querySelector('.assets-pane')"));
    await waitFor(() => evaluate("(() => { const dock = document.querySelector('.workspace-dock').getBoundingClientRect(); const footer = document.querySelector('.studio-status').getBoundingClientRect(); return dock.top >= footer.top && dock.bottom <= footer.bottom + 1; })()"));
    await clickButton('恢复工程资产');
    await waitFor(() => evaluate("!!document.querySelector('.assets-pane')"));
    await clickButton('智能体出词');
    await waitFor(() => evaluate("!!document.querySelector('.agent-pane')"));
    await clickButton('双窗分屏');
    await waitFor(() => evaluate("!!document.querySelector('.preview-pane')"));
    await clickButton('单窗专注');
    await clickButton('最小化智能体出词');
    await clickButton('恢复智能体出词');
    await waitFor(async () => {
      const session=await invoke('session:get',project.id,'EP01');
      const active=session.turns.filter(t=>t.time>(session.contextResetAt??0)).length;
      return session.total===11 && await evaluate("document.querySelector('.memory-count')?.textContent.includes('活跃 "+active+" 轮')");
    });
    if (scan.antigravity?.ready) await chooseCombo('[aria-label=出词引擎]','Antigravity CLI');
    assert(await evaluate("document.querySelector('.reference-chips img')?.getAttribute('src').startsWith('workbench-media:')"));
    await clickButton('填入输入框');
    await waitFor(() => evaluate("document.querySelector('.segment-content textarea')?.value.includes('逆光')"));
    await waitFor(() => evaluate("!document.querySelector('.overlay')"));
    await appearance('深色暗黑');
    await waitFor(() => evaluate("!document.querySelector('.overlay') && !document.querySelector('[data-sonner-toast]')"));
    const toolbarFits=()=>evaluate('('+(() => {
      const fits=(selector,childSelector,expected)=>{
        const group=document.querySelector(selector);
        if(!group)return false;
        const box=group.getBoundingClientRect();
        const controls=[...group.querySelectorAll(childSelector)];
        return controls.length>=expected&&controls.every(control=>{
          const rect=control.getBoundingClientRect();
          return rect.width>0&&rect.left>=box.left-1&&rect.right<=box.right+1&&rect.top>=box.top-1&&rect.bottom<=box.bottom+1;
        });
      };
      const toolbarButtons = [...document.querySelectorAll('.inspector-toolbar button')];
      const centers = toolbarButtons.map(button => {
        const {top, height} = button.getBoundingClientRect();
        return top + height / 2;
      });
      return fits('.segment-compact-actions','button',4)&&fits('.inspector-toolbar','button',5)&&
        Math.max(...centers) - Math.min(...centers) <= 1;
    }).toString()+')()');
    for (const [width, height] of [[1280, 720],[1440, 900],[1920, 1080]]) {
      await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor:1, mobile:false });
      await waitFor(() => evaluate('innerWidth === ' + width + ' && innerHeight === ' + height));
      for (const split of [false, true]) {
        if (split) await clickButton('双窗分屏');
        if (scan.antigravity?.ready) await chooseCombo('[aria-label=出词引擎]','Antigravity CLI');
        const geometry = await evaluate(`(() => {
          const rect = selector => document.querySelector(selector)?.getBoundingClientRect().toJSON();
          const onScreen = (p, parent) => p && parent && p.width > 0 && p.height > 0 && p.left >= parent.left-1 && p.right <= parent.right+1 && p.top >= parent.top-1 && p.bottom <= parent.bottom+1;
          const centerIsVisible = selector => { const target = document.querySelector(selector); const r = target.getBoundingClientRect(); return target.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2)); };
          const panel = rect('.agent-pane'), composer = rect('.agent-composer'), status = rect('.studio-status'), studio = rect('.studio-main');
          return { toolbar:rect('.topbar').height, rail:rect('.left-rail').width,
            engine:onScreen(rect('[aria-label="出词引擎"]'),panel) && centerIsVisible('[aria-label="出词引擎"]'), target:onScreen(rect('[aria-label="关联分段（可选）"]'),panel) && centerIsVisible('[aria-label="关联分段（可选）"]'),
            composer:onScreen(composer,panel), disjoint:studio.bottom <= status.top+1, dock: status.bottom <= innerHeight+1,
            overflow:document.documentElement.scrollWidth > innerWidth || [...document.querySelectorAll('.asset-filters')].some(element => element.scrollWidth > element.clientWidth + 1), split:!!rect('.preview-pane') };
        })()`);
        if (!geometry.composer) console.log("Composer layout:", await evaluate('[...document.querySelectorAll(".inspector-body, .agent-pane, .agent-context, .agent-thread, .agent-composer")].map(el=>[el.className,el.getBoundingClientRect().toJSON(),el.scrollHeight])'));
        assert.deepEqual(geometry, {toolbar:48, rail:52, engine:true, target:true, composer:true, disjoint:true, dock:true, overflow:false, split},
          'Unexpected geometry at ' + width + 'x' + height + ' split=' + split);
        assert(await toolbarFits(),'Toolbar controls overflow at '+width+'x'+height);
        await snapshot('workbench-v23-' + width + 'x' + height + (split ? '-split' : '') + '.png');
        if (split) await clickButton('单窗专注');
      }
      console.log('Geometry passed: ' + width + 'x' + height + ' (single / split)');
    }
    await cdp('Emulation.setDeviceMetricsOverride',{width:1060,height:720,deviceScaleFactor:1,mobile:false});
    await waitFor(()=>evaluate('innerWidth===1060'));
    await waitFor(toolbarFits);
    await snapshot('workbench-compact-toolbar.png');
    await cdp('Emulation.setDeviceMetricsOverride',{width:1920,height:1080,deviceScaleFactor:1,mobile:false});
    await waitFor(()=>evaluate('innerWidth===1920'));
    const separator = await evaluate("document.querySelector('.studio-panels > [role=separator]').getBoundingClientRect().toJSON()");
    const beforeDrag = await evaluate("document.querySelector('.assets-pane').getBoundingClientRect().width");
    const x = separator.x + separator.width / 2, y = separator.y + 80;
    await cdp('Input.dispatchMouseEvent', {type:'mouseMoved', x, y, button:'none'});
    await cdp('Input.dispatchMouseEvent', {type:'mousePressed', x, y, button:'left', buttons:1, clickCount:1});
    await cdp('Input.dispatchMouseEvent', {type:'mouseMoved', x:x+65, y, button:'left', buttons:1});
    await cdp('Input.dispatchMouseEvent', {type:'mouseReleased', x:x+65, y, button:'left', buttons:0, clickCount:1});
    await waitFor(() => evaluate("document.querySelector('.assets-pane').getBoundingClientRect().width > " + (beforeDrag + 30)));
    await appearance('纯白亮色');
    await waitFor(() => evaluate("document.querySelector('.app-shell').dataset.theme === 'light'"));
    await waitFor(async () => (await invoke('config:get')).appearance.theme === 'light');
    const status = await invoke('updates:status');
    assert.equal(status.phase,'unconfigured');
    await snapshot('workbench-v23-light.png');
    await clickButton('设置中心');
    await waitFor(()=>evaluate("!!document.querySelector('.settings-nav')"));
    await clickButton('工程识别规范');
    await waitFor(()=>evaluate("document.querySelector('.settings-body textarea')?.value.includes('official_assets')"));
    assert(await evaluate('('+(() => {
      const nav=document.querySelector('.settings-nav');
      const bounds=nav.getBoundingClientRect();
      const current=nav.querySelector('[aria-current=page]');
      return current?.textContent==='工程识别规范'&&[...nav.querySelectorAll('button')].every(button=>{
        const box=button.getBoundingClientRect();
        const label=button.querySelector('span');
        return !/[（）()]/.test(label.textContent)&&label.scrollWidth<=label.clientWidth+1&&box.left>=bounds.left&&box.right<=bounds.right;
      });
    }).toString()+')()'));
    await snapshot('workbench-settings-nav-light.png');
    await evaluate("document.querySelector('[aria-label=设置中心] button[title=关闭]').click();true");
    await cdp('Emulation.clearDeviceMetricsOverride');
    await clickButton('视频预览');
    await waitFor(()=>evaluate("!!document.querySelector('.video-take')"));
    await clickButton('发给智能体审查');
    await waitFor(()=>evaluate("!!document.querySelector('.agent-file-chip')"));
    await chooseCombo('[aria-label=出词引擎]','本地模拟 API');
    await chooseCombo('[aria-label=思考强度]','高 · High');
    await clickButton('选择智能体模型');
    await waitFor(()=>evaluate("!!document.querySelector('.model-popover input')"));
    async function typeIn(selector,value) {
      await evaluate('(() => { const item=document.querySelector('+JSON.stringify(selector)+'); Object.getOwnPropertyDescriptor(item.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,"value").set.call(item,'+JSON.stringify(value)+'); item.dispatchEvent(new Event("input",{bubbles:true})); return true;})()');
    }
    await typeIn('.model-popover input','v23-review-model');
    await evaluate("document.querySelector('.model-popover input').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));true");
    await waitFor(()=>evaluate("!document.querySelector('.model-popover')"));
    const txtFile=path.join(directory,'review-notes.txt');
    await writeFile(txtFile,'TEXT_REFERENCE_23');
    const pdfFile=path.join(directory,'review-page.pdf');
    const pdfText='BT /F1 18 Tf 25 100 Td (PDF_REFERENCE_23) Tj ET';
    const pdfObjects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 140] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+pdfText.length+' >>\nstream\n'+pdfText+'\nendstream'];
    let pdf='%PDF-1.4\n';const offsets=[0];
    pdfObjects.forEach((object,index)=>{offsets.push(pdf.length);pdf+=(index+1)+' 0 obj\n'+object+'\nendobj\n';});
    const xref=pdf.length;
    pdf+='xref\n0 6\n0000000000 65535 f \n'+offsets.slice(1).map(at=>String(at).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
    await writeFile(pdfFile,pdf);
    const bounds=await evaluate("(()=>{const p=document.querySelector('.agent-pane').getBoundingClientRect();return {x:Math.round(p.left+35),y:Math.round(p.top+150)};})()");
    const drop={...bounds,data:{items:[],files:[txtFile,pdfFile,path.join(folder,'EP01','资产','角色','人物.png')],dragOperationsMask:1}};
    for(const type of ['dragEnter','dragOver','drop'])await cdp('Input.dispatchDragEvent',{...drop,type});
    await waitFor(()=>evaluate("document.querySelectorAll('.agent-file-chip').length===4"));
    await typeIn('[aria-label=本轮要求]','REVIEW_MEDIA_23 检查穿帮，提出新提示词');
    await clickButton('发送');
    await waitFor(()=>evaluate("!!document.querySelector('.chat-live')"));
    await waitFor(()=>evaluate("!!document.querySelector('.rich-chat table')"));
    const payload=apiHistory.findLast(item=>item.text.includes('REVIEW_MEDIA_23'));
    assert(payload.text.includes('TEXT_REFERENCE_23')&&payload.text.includes('PDF_REFERENCE_23'),payload.text.slice(-900));
    assert(payload.text.includes('独立关键帧')&&payload.images>=10&&payload.model==='v23-review-model'&&payload.effort==='high');
    const metricsV23=await waitFor(async()=>{const value=await invoke('agent:mediaStats');return !value.stagedFrames&&value.last?.frames===8&&value;});
    console.log('Video frame extraction: '+JSON.stringify(metricsV23.last));
    await typeIn('[aria-label=本轮要求]','STOP_FIXTURE_23');
    await clickButton('发送');
    await waitFor(()=>evaluate("document.querySelector('.chat-live')?.textContent.includes('已核对本集细节')"));
    await clickButton('停止生成');
    await waitFor(()=>stopObserved);
    await waitFor(()=>evaluate("document.querySelector('.agent-thread').textContent.includes('已停止生成')"));
    await waitFor(()=>evaluate("document.querySelector('.chat-stopped')?.textContent.includes('已核对本集细节')"));
    await clickButton('删除此条');
    await waitFor(()=>evaluate("!document.querySelector('.chat-stopped')"));
    assert.equal((await invoke('agent:mediaStats')).stagedBytes,0);
    if(scan.node?.ready) {
      const stopped=await invoke('jobs:add',{...scope,action:'prompt',route:'codex',segment,promptInputs:{assets:[],script:'full',excerpt:'',voice:false,skillIds:[],instructions:'STOP_CODEX_TREE_23'}});
      const pid=await waitFor(async()=>readFile(path.join(directory,'data','cli-worker.pid'),'utf8').then(Number,()=>undefined));
      const survives=()=>{try{process.kill(pid,0);return true;}catch{return false;}};
      assert(survives());
      await waitFor(()=>evaluate("document.querySelector('.chat-live')?.textContent.includes('部分可用镜头正文')"));
      const stopAt=Date.now();
      assert(await invoke('jobs:stop',stopped.id));
      await waitFor(async()=> (await invoke('jobs:list')).some(job=>job.id===stopped.id&&job.state==='cancelled'));
      assert(Date.now()-stopAt<1300);
      await waitFor(()=>!survives());
      const interrupt=JSON.parse(await readFile(path.join(directory,'data','cli-interrupt.json'),'utf8'));
      assert.equal(interrupt.turnId,'cli-turn');
      assert(await waitFor(()=>evaluate("document.querySelector('.chat-stopped')?.textContent.includes('部分可用镜头正文')")));
      await clickButton('删除此条');
      console.log('Codex RPC interrupted, associated Windows process tree terminated, unfinished result retained without polluting memory.');
    }
    const externalVideos=path.join(fixtureParent,'工程外审片');
    await mkdir(externalVideos);
    const corruptFile=path.join(externalVideos,'bad.mkv');
    const goodFile=path.join(externalVideos,process.env.WORKBENCH_QA_H264?'场记1080.mp4':'场记.webm');
    await writeFile(corruptFile,'Invalid Matroska fixture');
    await writeFile(goodFile,process.env.WORKBENCH_QA_H264?await readFile(process.env.WORKBENCH_QA_H264):webm);
    async function dropReview(files) {
      for(const type of ['dragEnter','dragOver','drop'])await cdp('Input.dispatchDragEvent',{...drop,type,data:{...drop.data,files}});
      await waitFor(()=>evaluate('document.querySelectorAll(".agent-file-chip").length>='+String(files.length)));
    }
    await dropReview([goodFile,corruptFile]);
    await waitFor(()=>evaluate("document.querySelector('.agent-file-pills').textContent.includes('bad.mkv')"));
    await typeIn('[aria-label=本轮要求]','EXTERNAL_VIDEO_231');
    await clickButton('发送');
    await waitFor(()=>evaluate("[...document.querySelectorAll('[data-sonner-toast]')].some(t=>t.textContent.includes('H.264 MP4'))"));
    await waitFor(()=>apiHistory.some(item=>item.text.includes('EXTERNAL_VIDEO_231')));
    await waitFor(()=>evaluate("document.querySelector('button[type=submit].primary')?.textContent.includes('发送')"));
    const external=(await invoke('agent:mediaStats')).last;
    if(process.env.WORKBENCH_QA_H264)assert.deepEqual([external.duration,external.width,external.height],[12,1920,1080]);
    assert(external.elapsed<5000);
    console.log('External video alongside corrupt MKV: '+JSON.stringify(external));
    const badChip=await evaluate("document.querySelector('.agent-file-chip:has([title=\"bad.mkv\"]) button')?.getAttribute('aria-label')||[...document.querySelectorAll('.agent-file-chip button')].find(b=>b.getAttribute('aria-label')?.includes('bad.mkv'))?.getAttribute('aria-label')");
    assert(badChip);
    await clickButton(badChip);
    const batch=await Promise.all([1,2,3].map(async i=>{const file=path.join(externalVideos,'batch-'+i+'.webm');await writeFile(file,webm);return file;}));
    await dropReview(batch);
    await waitFor(()=>evaluate("[...document.querySelectorAll('.agent-file-chip')].filter(el=>el.textContent.includes('batch-')).length===3"));
    await typeIn('[aria-label=本轮要求]','MULTI_VIDEO_231');
    await clickButton('发送');
    const batchPayload=await waitFor(()=>apiHistory.find(item=>item.text.includes('MULTI_VIDEO_231')));
    const counts=[...batchPayload.text.matchAll(/和 (\d+) 张独立关键帧/g)].map(match=>Number(match[1]));
    assert.equal(counts.length,3);
    assert.equal(counts.reduce((sum,count)=>sum+count,0),16);
    console.log('Three-video budget: '+counts.join(' + ')+' = 16 individual frames.');
    await waitFor(()=>evaluate("document.querySelector('.agent-composer button[type=submit]')?.textContent.includes('发送')"));
    const fix=await invoke('projects:correction',project.id,api.id,'参考图是选材参考，正式素材只从 EP01/资产读取');
    assert(fix.excluded.includes('EP01/资产/参考图'));
    await invoke('projects:saveMapping',project.id,fix.mapping,fix.revision,fix.scriptEntities,fix.token);
    const classified=await invoke('projects:entities',project.id,'EP01',api.id);
    assert(classified.scriptEntities.characters.some(item=>item.name==='人物'));
    const refreshed=await invoke('projects:episode',project.id,'EP01');
    assert.equal(refreshed.assets.find(asset=>asset.name==='人物.png').role,'character');
    assert(!refreshed.assets.some(asset=>asset.path.endsWith('/参考图/杂牌.png')));
    const chromeArgs=await invoke('companion:arguments');
    assert(chromeArgs.includes('--app=https://gemini.google.com')&&chromeArgs.some(arg=>arg.includes('chrome-companion')));
    assert(!chromeArgs.some(arg=>/automation|debugging/.test(arg)));
    const nativeFixture=path.join(directory,'native-video.webm');
    await writeFile(nativeFixture,webm);
    const uploaded=await invoke('agent:files',[nativeFixture]);
    async function videoLeaseState(url) {
      return evaluate('new Promise(resolve=>{const v=document.createElement("video");const finish=s=>{clearTimeout(timer);v.removeAttribute("src");v.load();resolve(s);};const timer=setTimeout(()=>finish("timeout"),3500);v.onloadedmetadata=()=>finish("readable");v.onerror=()=>finish("denied");v.src='+JSON.stringify(url)+';})');
    }
    assert.equal(await videoLeaseState(uploaded.added[0].url),'readable');
    const native=await runTurn(nativeGemini.id,'原生视频验证',{assets:[],files:[uploaded.added[0].id],videoMode:'native',effort:'low'});
    assert(native.session.turns.at(-1).thinking);
    const nativePayload=apiHistory.findLast(item=>item.text.includes('原生视频验证'));
    assert.equal(nativePayload.nativeVideos,1);
    assert.equal(nativePayload.thinking.thinkingLevel,'LOW');
    assert.equal(await videoLeaseState(uploaded.added[0].url+'?lease=after'),'denied');
    assert(await waitFor(async()=>{const data=await invoke('assets:thumbStats');return data.hits>0&&data.misses>0;}));
    const alpha=await evaluate("(()=>{const c=document.createElement('canvas');c.width=48;c.height=48;const x=c.getContext('2d');x.fillStyle='#278beb';x.fillRect(14,14,20,20);return c.toDataURL('image/png').split(',')[1];})()");
    const alphaFile=path.join(fixtureParent,'透明角色 QA.png');
    await writeFile(alphaFile,Buffer.from(alpha,'base64'));
    const transparent=(await invoke('agent:files',[alphaFile])).added[0];
    async function alphaPixel(url) {
      return evaluate('new Promise(resolve=>{const i=new Image();i.crossOrigin="anonymous"; const timer=setTimeout(()=>resolve(-2),3500);i.onerror=()=>{clearTimeout(timer);resolve(-1);};i.onload=()=>{clearTimeout(timer);const c=new OffscreenCanvas(i.width,i.height);const x=c.getContext("2d");x.drawImage(i,0,0);resolve(x.getImageData(0,0,1,1).data[3]);};i.src='+JSON.stringify(url)+';})');
    }
    assert.equal(await alphaPixel(transparent.url),0);
    const thumbStats=await invoke('assets:thumbStats');
    assert(thumbStats.peakWorkers<=3&&thumbStats.peakWorkers>0);
    await invoke('agent:remove',transparent.id);
    assert.equal(await alphaPixel(transparent.url+'?lease=after'),-1);
    assert((await readdir(path.join(directory,'data','cache','thumbs'))).some(name=>/^[a-f0-9]{64}\.png$/.test(name)));
    const packagedIcon=await readFile(path.join(root,'build','icon.ico'));
    const sizes=Array.from({length:packagedIcon.readUInt16LE(4)},(_,index)=>packagedIcon[6+index*16]||256);
    assert.deepEqual(sizes,[16,24,32,48,64,128,256]);
    const png=await readFile(path.join(root,'build','icon.png'));
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[1024,1024]);
    console.log('Agent model/effort, streaming/cancellation, mixed files, native and sampled video, and thumbnail cache passed.');
    for (const surface of ['glass', 'contrast']) {
      await openLook();
      await chooseCombo('[aria-label=设置中心] .appearance-grid .field:nth-child(2) .combo-trigger',surface === 'glass' ? '细腻毛玻璃' : '高对比剪辑台');
      await waitFor(() => evaluate('document.querySelector(".app-shell").dataset.surface === ' + JSON.stringify(surface)));
      await waitFor(async () => (await invoke('config:get')).appearance.surface === surface);
      await closeLook();
      await waitFor(() => evaluate("!document.querySelector('.overlay')"));
      await snapshot('workbench-v23-' + surface + '.png');
    }

    await clickButton('设置中心');
    await waitFor(() => evaluate("!!document.querySelector('.settings-nav')"));
    await clickButton('外观与主题');
    await waitFor(()=>evaluate("!!document.querySelector('.skin-swatch')"));
    for (const skin of ['forest','sand','dawn']) {
      await evaluate("document.querySelector('.skin-swatch[data-style="+skin+"]').click();true");
      await waitFor(async ()=>(await invoke('config:get')).appearance.skin===skin);
    }
    await chooseCombo('[aria-label=设置中心] .field:has(> span) .combo-trigger[data-value=arcs]','均衡电量');
    await waitFor(() => evaluate("document.querySelector('.quota-trigger').dataset.quotaIcon === 'bars'"));
    await clickButton('AI 定制皮肤');
    if (await evaluate("!!document.querySelector('[aria-label=\"AI 定制皮肤\"]')")) {
      await evaluate("document.querySelector('[aria-label=\"AI 定制皮肤\"] button[title=关闭]').click(); true");
    }
    await evaluate("document.querySelector('[aria-label=设置中心] button[title=关闭]').click(); true");
    await waitFor(() => evaluate("!document.querySelector('.overlay')"));
    assert(await evaluate("!!document.querySelector('.studio-wallpaper')"));
    await clickButton('MCP 历史画布');
    await waitFor(() => evaluate("!!document.querySelector('.history-take')"));
    await clickButton('播放成片');
    const historyDuration = await waitFor(() => evaluate("document.querySelector('.history-player video')?.duration || 0"));
    assert(historyDuration > 0);
    await clickButton('关闭预览');
    await waitFor(async () => (await invoke('history:stats')).tokens === 0);
    await evaluate("document.querySelector('[aria-label=\"MCP 历史画布与只读浏览\"] button[title=关闭]').click(); true");
    await waitFor(async () => (await invoke('history:stats')).views === 0);

    const pet = await invoke('pets:save',{name:'自制烟测宠物',image:path.join(folder,'EP01','资产','角色','人物.png'),size:96,motion:'bounce',lines:'本机测试'});
    assert(pet.enabled && pet.active.startsWith('pet-') && pet.profiles.find(item => item.id === pet.active).image.startsWith('workbench-media:'));
    await verifyPet();
    await invoke('pets:settings',{enabled:false,active:pet.active});
    assert.equal((await invoke('pets:status')).open,false);
    const throughProxy=[];
    const bridge=createServer();
    bridge.on('connect',(request,socket,head)=>{
      throughProxy.push(request.url);
      if(!['agent-proxy.invalid:80','media-proxy.invalid:80','mcp-proxy.invalid:80'].includes(request.url)){socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');return;}
      const target=connectSocket(service.address().port,'127.0.0.1',()=>{
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if(head.length)target.write(head);
        socket.pipe(target);target.pipe(socket);
      });
      target.on('error',()=>socket.destroy());socket.on('error',()=>target.destroy());socket.on('close',()=>target.destroy());
    });
    bridge.listen(0,'127.0.0.1');await once(bridge,'listening');
    try{
      await invoke('config:save',{proxy:'http://127.0.0.1:'+bridge.address().port});
      await invoke('api:test',{...api,baseUrl:'http://agent-proxy.invalid/v1'});
      const viaMcp={...server,url:'http://mcp-proxy.invalid/mcp',network:'proxy'};
      assert.equal((await invoke('mcp:test',viaMcp)).length,8);
      assert(throughProxy.includes('mcp-proxy.invalid:80'));
      const tracked=throughProxy.length;
      await assert.rejects(()=>invoke('mcp:test',{...viaMcp,network:'direct'}));
      assert.equal(throughProxy.length,tracked,'强制直连不应向代理发送 CONNECT');
      proxyMedia=true;
      await waitJob((await invoke('jobs:add',{...scope,segment,action:'result',route:server.id})).id);
      assert(throughProxy.includes('agent-proxy.invalid:80')&&throughProxy.includes('media-proxy.invalid:80'));
    } finally {
      proxyMedia=false;
      await invoke('config:save',{proxy:''});await new Promise(resolve=>bridge.close(resolve));
    }
    if(process.env.WORKBENCH_QA_OAUTH==='1'){
      const oauth={...server,id:'mock-oauth-232',url:origin+'/oauth/mcp',oauth:{enabled:true}};
      assert.equal((await invoke('mcp:authorize',oauth)).length,8);
      assert.equal((await invoke('mcp:test',oauth)).length,8);
      assert(grants.stateRejected&&grants.exchanges===1);
      const vault=path.join(directory,'data','mcp-oauth');
      const entries=await readdir(vault);
      assert(entries.length>0);
      assert(!(await readFile(path.join(vault,entries[0]),'utf8')).includes('fictional-oauth-token'));
      console.log('OAuth loopback, PKCE, invalid state rejection, encrypted tokens and reconnect passed.');
    }

    const tunnels = [];
    const qaProxy = createServer();
    qaProxy.on('connect',(request,socket) => { tunnels.push(request.url); socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n'); });
    qaProxy.listen(0,'127.0.0.1'); await once(qaProxy,'listening');
    try {
      await invoke('config:save',{proxy:'http://127.0.0.1:'+qaProxy.address().port});
      const offline = await invoke('network:probe',true);
      assert(['offline','timeout'].includes(offline.phase));
      assert(tunnels.some(value => value.includes('cloudflare.com')) && tunnels.some(value => value.includes('ipapi.co')));
    } finally {
      await invoke('config:save',{proxy:''});
      await new Promise(resolve => qaProxy.close(resolve));
    }
    const egress = await invoke('network:probe',true);
    if (egress.phase === 'ready') {
      assert(/^[A-Z]{2}$/.test(egress.country));
      await clickButton('刷新网络出口');
      await waitFor(() => evaluate("!!document.querySelector('.egress-ip')"));
      assert(await evaluate("document.querySelector('.egress-ip').textContent.includes('***') || document.querySelector('.egress-ip').textContent.includes('••••')"));
      await clickButton('显示完整出口 IP');
      assert.equal(await evaluate("document.querySelector('.egress-ip').textContent"),egress.ip);
      await clickButton('隐藏完整出口 IP');
    }
    console.log('Theme presets, pet asset/lifecycle and egress proxy fallback passed. Public probe: ' + egress.phase + (egress.phase === 'ready' ? ' ('+egress.country+')' : ''));
    await snapshot('workbench-production.png');
    await verifyProjectRules(api.id);
    await verifyTaskQueue233(api.id,!!scan.node?.ready);
    console.log('Passed API protocols; MCP HTTP/SSE' + (scan.node?.ready ? '/stdio' : '') +
      '; five roles, audio/video seek, locks, carry-forward, incremental import, multimodal prompt, parallel canvas (' + peakRequests + '), references, favorite/delete/restore and versioned save.');
  }
  if (process.argv.includes('--install-cli')) {
    await invoke('config:save', { source: 'mirror' });
    for (const name of ['antigravity', 'codex']) {
      const result = await invoke('tools:maintain', name, 'install');
      assert(result[name]?.ready && result[name]?.builtin);
      console.log('Mirror installed ' + name + ' ' + result[name].version);
    }
    for (const name of ['antigravity', 'codex']) {
      await invoke('tools:maintain', name, 'remove');
      assert(!(await invoke('tools:scan'))[name]?.builtin);
    }
    console.log('Private CLI install/uninstall passed.');
  }
  if (mirror) {
    await invoke('config:save', { source: 'mirror' });
    try {
      await invoke('tools:maintain', 'node', 'install');
      const selected = (await invoke('tools:scan')).node;
      assert(selected?.builtin);
      console.log('Mirror installed Node ' + selected.version);
    } catch (error) {
      console.log('Mirror install failed:', error.message);
      await invoke('config:save', { source: 'official' });
      await invoke('tools:maintain', 'node', 'install');
      const selected = (await invoke('tools:scan')).node;
      assert(selected?.builtin);
      console.log('Official fallback installed Node ' + selected.version);
    }
  }
} finally {
  if (socket?.readyState === WebSocket.OPEN) {
    await evaluate('setTimeout(() => window.close(), 100); true').catch(() => {});
    socket.close();
  }
  for (const stream of streams.values()) stream.end();
  service.closeAllConnections();
  service.close();
  const terminated = await Promise.race([exited.then(() => true), delay(6500, false)]).catch(() => true);
  if (!terminated) child.kill();
  if (externalParent && path.dirname(fixtureParent) === externalParent && await realpath(fixtureParent) === fixtureParent) {
    // Remove only the junction entry before cleaning the synthetic cross-drive fixture.
    await rm(path.join(folder, '工程外联接'), { force: true }).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    await rm(fixtureParent, { recursive: true, force: true });
  }
}
if (!development && !binary.includes('win-unpacked')) {
  const files = await readdir(directory);
  assert(files.every(file => [path.basename(exe), 'data', '测试短剧', 'stdio.mjs'].includes(file)), 'Unexpected file beside the portable EXE');
  assert.deepEqual(await readdir(hostTemp), [], 'Host TEMP was used');
  const cache = await readdir(path.join(directory, 'data', 'runtime-cache'));
  assert(!cache.some(entry => /^ns[a-z0-9]+\.tmp$/i.test(entry)), 'Extraction directory was not removed upon normal exit');
}
console.log('Smoke complete. Portable directory: ' + directory);
