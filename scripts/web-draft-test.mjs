// Isolated Chrome profile + Windows accessibility test. The test build accepts only this loopback fixture.
import {buildSync} from 'esbuild';
import {readFileSync,rmSync,mkdtempSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const tmp=mkdtempSync(resolve('.build-cache','draft-check-'));
try{
const fixture=String.raw`<!doctype html><meta charset="utf-8"><title>Dramaly-Workbench-Isolated</title>
<button>预算剩余积分 1,232</button>
<button onclick="row.hidden=false">3 连线数量 4 节点数量</button>
<div role="group" id="row" onclick="draft.hidden=false" title="跳转到：WB-1234567890abcdef QA" hidden>WB-1234567890abcdef QA</div>
<section id="draft" hidden>
<div contenteditable="true" role="textbox" id="edit" style="height:150px;overflow:auto">WB-1234567890abcdef 正在同步原稿，请勿提交。</div>
<button id="trigger" aria-haspopup="menu" aria-expanded="false" onclick="items.hidden=false;this.setAttribute('aria-expanded','true')">Seedance 2.5 海外</button>
<span>9:16 · 480p · 30s</span>
<div id="items" hidden><button onclick="items.hidden=true;trigger.setAttribute('aria-expanded','false');trigger.innerText=this.innerText;cost.innerText='341 ~ 450'">Seedance 2.5 国内</button></div>
<div><span id="cost">740 ~ 820</span></div><button onclick="document.title='FAIL'">生成</button></section><script>let last='',changed=false;edit.oninput=edit.onblur=()=>changed=true;setInterval(()=>{const body=JSON.stringify({value:edit.innerText,route:trigger.innerText,changed,title:document.title});if(body!==last){last=body;fetch('/',{method:'POST',body})}},100)</script>`;
const reader=readFileSync('src/main/drama-web.ts','utf8')
.replace("'Dramaly|DramaTV'","'^Dramaly-Workbench-Isolated'")
.replace(String.raw`^https://(www\.)?dramaly\.(cn|com)/`,String.raw`^http://127\.0\.0\.1:\d+/`);
assert(reader.includes('Dramaly-Workbench-Isolated')&&!reader.includes('https://'));
const file=resolve(tmp,'fixture.cjs');
const core=readFileSync('src/main/web-sync.ts','utf8').replace("import {editWebDraft} from './drama-web';","");
buildSync({stdin:{resolveDir:resolve('src/main'),loader:'ts',contents:reader+'\n'+core+`
import {spawn} from 'node:child_process';
import path from 'node:path';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
import {webChoices,guardRoute} from '../web-draft';
let browser;
(async()=>{
 const model='seedance-2.5',marker='WB-1234567890abcdef',title=marker+' QA';
 const list=webChoices([{modelCode:model}]);
 assert.equal(list.length,3);
 for(const m of list.slice(1)){
   assert.throws(()=>guardRoute('canvas',{model:m.choiceId,submit:true}));
   assert.throws(()=>guardRoute('batchCanvas',{model:m.choiceId,submit:false}));
   guardRoute('canvas',{model:m.choiceId,submit:false});
 }
 const state={route:'海外',value:''};const server=createServer((req,res)=>{if(req.method==='POST'){let raw='';req.setEncoding('utf8');req.on('data',x=>raw+=x);req.on('end',()=>{Object.assign(state,JSON.parse(raw));res.end()});return;}res.setHeader('Content-Type','text/html;charset=utf-8');res.end(${JSON.stringify(fixture)})});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+server.address().port+'/canvas/create?projectId=1&canvasId=2';
 browser=spawn(path.join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),['--user-data-dir='+__dirname,'--no-default-browser-check','--no-first-run','--disable-background-networking','--force-renderer-accessibility','--app='+url],{stdio:'ignore'});
 await delay(2700);
 const body='@[图片1]'.padEnd(8,'。')+'长镜。\\n'.repeat(2997)+'最后一行';
 const d={marker,label:'Seedance 2.5',base:model,region:'国内',placeholder:marker+' 正在同步原稿，请勿提交。',body,ids:[],aspectRatio:'9:16',resolution:'480p',duration:'30'};
 const run={state:'draft',id:'1234567890abcdef',idempotencyKey:'wb-vid-1234567890abcdef',webDraft:d,nodeId:'n',title,projectId:1,canvasId:2};
 const signal=AbortSignal.timeout(40000);
 const node={id:'n',title,inputs:[],type:'videoGenerator',status:'IDLE',data:{model,prompt:d.placeholder}};
 const read=async(name,args)=>{
   assert.equal(name,'get_node_detail');
   const [m,p]=[state.route,state.value];
   if(m.includes('国内'))node.data.model=model+'@domestic';
   if(p.length>1000&&p!==body)throw Error('length='+p.length+' newline at '+p.indexOf(String.fromCharCode(10)));if(p===body)node.data.prompt=p.slice(0,8000)+'…(+4000 chars)';
   return {items:[node]};
 };
 assert(configure.length<11550);
 const page=await syncPrepared(run,read,signal);
 assert.deepEqual(page.quote,{min:341,max:450});assert.equal(page.region,'国内');
 assert.equal(state.changed,true);assert.equal(state.value===body,true);
 assert.equal(state.title,'Dramaly-Workbench-Isolated');
 const tiny={...d,body:'原稿',placeholder:marker+' 原稿',region:'海外'};
 const shortRun={...run,webDraft:tiny};
 node.data={model,prompt:tiny.placeholder};
 const names=[];
 await syncPrepared(shortRun,async(name,args)=>{
    names.push(name);
    if(name==='update_node'){
      assert.equal(args.nodeId,run.nodeId);assert.equal(args.prompt,tiny.body);
      node.data.prompt=args.prompt;
      return {};
    }
    return {items:[node]};
 },signal,async()=>({...page,region:'海外'}));
 assert.deepEqual(names,['get_node_detail','get_node_detail','update_node','get_node_detail']);
 node.data.prompt='手工编辑';
 await assert.rejects(syncPrepared(shortRun,async()=>({items:[node]}),signal),/已编辑/);
 node.status='GENERATING';
 await assert.rejects(syncPrepared(run,read,signal),/状态/);
 console.log('PASS Windows UIA / targeted draft / 12000 characters / domestic / quote / no generation / reject active node');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{if(browser?.pid){require('node:child_process').spawnSync('taskkill',['/PID',String(browser.pid),'/T','/F'],{windowsHide:true});}process.exit(process.exitCode||0)});
`},bundle:true,platform:'node',external:['electron'],outfile:file});
const out=spawnSync(process.execPath,[file],{stdio:'inherit',timeout:55000});
assert.equal(out.status,0);
}finally{rmSync(tmp,{recursive:true,force:true,maxRetries:4})}
