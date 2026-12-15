import assert from 'node:assert/strict';
import path from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { cp, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { listPackage, extractFile } from '@electron/asar';

const [exe, records, output] = process.argv.slice(2);
assert(exe && records && output,'Pass a reference EXE, a project record directory and a report path');
const packageFile = path.join(path.dirname(exe),'resources','app.asar');
const shell = extractFile(packageFile,path.join('dist','renderer','index.html')).toString();
const references = [...shell.matchAll(/(?:src|href)="\.\/(assets\/[^"]+\.js)"/g)].map(match => match[1]);
const sizes = Object.fromEntries(references.map(name => [name,extractFile(packageFile,path.join('dist','renderer',name)).length]));
const samples = [];
function sampleMemory(pid) {
  try {
    const cmd = '$w=Get-CimInstance Win32_Process -Filter "ParentProcessId = '+pid+'"; @($w | Where-Object CommandLine -Match "--type=renderer" | ForEach-Object { [long]$_.WorkingSetSize }) | ConvertTo-Json -Compress';
    const result = execFileSync('powershell.exe',['-NoProfile','-Command',cmd],{windowsHide:true,encoding:'utf8',timeout:6000}).trim();
    const values = [JSON.parse(result)].flat();
    return values.length ? Math.max(...values) : null;
  } catch { return null; }
}
for (let trial=0;trial<3;trial++) {
  const isolated=await mkdtemp(path.resolve('.build-cache','benchmark-'));
  await mkdir(path.join(isolated,'data'));
  await cp(records,path.join(isolated,'data','projects'),{recursive:true});
  await writeFile(path.join(isolated,'data','config.json'),JSON.stringify({hasCompletedOnboarding:true}));
  const portServer=createServer();
  portServer.listen(0,'127.0.0.1');
  await once(portServer,'listening');
  const port=portServer.address().port;
  await new Promise(resolve=>portServer.close(resolve));
  const env={...process.env,PORTABLE_EXECUTABLE_DIR:isolated,TEMP:isolated,TMP:isolated,TMPDIR:isolated};
  const start=performance.now();
  const p=spawn(exe,['--remote-debugging-port='+port],{env,windowsHide:false,stdio:'ignore'});
  const finished=once(p,'exit');
  let c,id=0;
  async function cdp(method,params={}) {
    const n=++id;
    return new Promise((resolve,reject) => {
      const timer=setTimeout(()=>reject(Error('CDP '+method)),20000);
      const listener=event=>{const value=JSON.parse(event.data);if(value.id!==n)return;clearTimeout(timer);c.removeEventListener('message',listener);value.error?reject(Error(value.error.message)):resolve(value.result);};
      c.addEventListener('message',listener);c.send(JSON.stringify({id:n,method,params}));
    });
  }
  async function evaluate(expression) {
    const result=await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    assert(!result.exceptionDetails,result.exceptionDetails?.exception?.description);
    return result.result.value;
  }
  async function waitFor(get) {
    for(let t=0;t<300;t++){const result=await get();if(result)return result;await delay(45);}
    throw Error('Timed out: '+get.toString());
  }
  try {
    const target=await waitFor(async()=>{try{return (await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(item=>item.url.endsWith('/index.html'));}catch{}});
    c=new WebSocket(target.webSocketDebuggerUrl);
    await once(c,'open');
    await waitFor(()=>evaluate("document.querySelector('.top-project .combo-trigger')?.dataset.value && !!document.querySelector('.assets-pane button:not(:disabled)')"));
    const interactiveMs=Math.round(performance.now()-start);
    await waitFor(()=>evaluate("!!Array.from(document.querySelectorAll('.asset-card img')).find(img=>img.naturalWidth)"));
    const firstImageMs=Math.round(performance.now()-start);
    await delay(600);
    const pre=await evaluate("({ mounted:document.querySelectorAll('.asset-card').length, decoded:[...document.querySelectorAll('.asset-card img')].filter(i=>i.naturalWidth).length })");
    const assets=await evaluate("(()=>{const id=document.querySelector('.top-project .combo-trigger').dataset.value; const ep=document.querySelector('[aria-label=当前集数]').dataset.value;return window.workbench.invoke('projects:episode',id,ep).then(r=>r.assets.length);})()");
    await cdp('Page.bringToFront');
    const scroll=await evaluate(`new Promise(resolve=>{const el=document.querySelector('.asset-body');const steps=[];let origin,last;const duration=2800;function tick(now){origin??=now; if(last!==undefined)steps.push(now-last);last=now;el.scrollTop=(el.scrollHeight-el.clientHeight)*Math.min(1,(now-origin)/duration);if(now-origin<duration)requestAnimationFrame(tick);else resolve(steps.sort((a,b)=>a-b));}requestAnimationFrame(tick);})`);
    const workingSet=sampleMemory(p.pid);
    const result={interactiveMs,firstImageMs,assets,mounted:pre.mounted,decoded:pre.decoded,rendererMiB:workingSet===null?null:Math.round(workingSet/104857.6)/10,scrollFrames:scroll.length,p95Ms:Math.round(scroll[Math.floor((scroll.length-1)*.95)]*10)/10};
    samples.push(result);console.log(JSON.stringify(result));
  } finally {
    if(c?.readyState===WebSocket.OPEN){await evaluate('setTimeout(()=>window.close(),100); true').catch(()=>{});c.close();}
    if(!await Promise.race([finished.then(()=>true),delay(4000,false)]))p.kill();
  }
}
const version=JSON.parse(extractFile(packageFile,'package.json')).version;
const report={version,entryChunks:sizes,maxEntryBytes:Math.max(...Object.values(sizes)),samples};
await writeFile(output,JSON.stringify(report,null,2));
