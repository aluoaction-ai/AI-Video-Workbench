import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import Module from 'node:module';

const workspace=fs.realpathSync('.build-cache');
const dir=fs.mkdtempSync(path.join(workspace,'connection-qa-'));
const file=path.join(dir,'connection.cjs');
process.env.PORTABLE_EXECUTABLE_DIR=dir;
buildSync({stdin:{resolveDir:process.cwd(),contents:"export * from './src/main/mcp-config';export * from './src/main/mcp-oauth';export * from './src/main/mcp';export * from './src/main/read-only-tools';export * from './src/theme';export * from './src/main/release-info';export * from './src/main/remote-preview';export * from './src/main/drama-web';"},external:['electron'],platform:'node',bundle:true,loader:{'.md':'text'},outfile:file});
const orig=Module._load;
const store={isEncryptionAvailable:()=>true,encryptString:v=>Buffer.from(v),decryptString:b=>b.toString()};
Module._load=(name,...rest)=>name==='electron'?{
  app:new Proxy({isPackaged:true,commandLine:{appendSwitch(){}},getVersion:()=> '2.3.8'},{get:(t,k)=>t[k]??(()=>{})}),
  protocol:{registerSchemesAsPrivileged(){}},safeStorage:store
}:orig(name,...rest);
const m=Module.createRequire(import.meta.url)(file);
for(const address of ['60.188.78.46','61.164.147.36','2001:4860:4860::8888']) assert.equal(m.deniedMediaAddress(address),false,address);
for(const address of ['127.0.0.1','10.0.0.1','169.254.169.254','172.16.2.1','192.168.1.1','::1','fe80::1','::ffff:127.0.0.1','fc00::1','0.0.0.0','not-an-address']) assert.equal(m.deniedMediaAddress(address),true,address);
const versions=[{tag_name:'v2.3.9',assets:[{name:'setup.exe'},{name:'latest.yml'}]},
  {tag_name:'v2.4.0-beta',prerelease:true,assets:[]},{tag_name:'v3.0.0',draft:true,assets:[]}];
assert.deepEqual(m.releaseInfo(versions,'2.3.8'),{tag:'v2.3.9',version:'2.3.9',newer:true,manual:false});
assert(!m.releaseInfo(versions,'2.3.9').newer);
assert(m.releaseInfo([{tag_name:'v2.3.10-hotfix.1',prerelease:true,assets:[{name:'app.asar'}]},...versions],'2.3.9').manual);
assert.throws(()=>m.releaseInfo([], '2.3.9'));
const fresh=['2.3.10','2.3.9','1.0.0'].map(v=>({tag_name:'v'+v,assets:versions[0].assets}));
assert.deepEqual(m.releaseInfo(fresh,'1.0.0',true),{tag:'v1.0.0',version:'1.0.0',newer:false,manual:false});
assert(m.releaseInfo([...fresh,{...fresh[2],tag_name:'v1.0.1'}],'1.0.0',true).newer);
const rows=['B123,456.78','M10|Seedance 2.5 Flash 国内','P12|9:16 · 480p · 30s','N21|84.5 ~ 99.92','G22'];
const page=m.parsePage(rows);
assert.equal(page.balance,123456.78);
assert.deepEqual(page.quote,{min:84.5,max:99.92});
assert.equal(page.region,'国内');assert.equal(page.model,'Seedance 2.5 Flash');
assert.equal(m.parsePage([...rows,'B40']).balance,undefined);
assert.equal(m.parsePage([...rows,'G29']).quote,undefined);
assert.equal(m.parsePage(['B344','N1|99','N2|2']).quote,undefined);
assert.equal(m.parsePage(['B12','Q12.4 ~ 13.4','G9']).quote.min,12.4);
assert.equal(m.parsePage(['M4|Seedance 2.5 海外','P5|16:9 · 720p · 10s']).region,'海外');
console.log('PASS: v1 update track, web budget, selected route, estimate ranges and ambiguity.');
console.log('PASS: separate IP families, public CDN and private ranges, stable and manual update selection.');
const grants={exchanges:0};
const rpc=packet=>{
  if(packet.method==='initialize')return {protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'fixture',version:'1'}};
  assert.equal(packet.method,'tools/list');return {tools:[{name:'list_projects',inputSchema:{type:'object'}}]};
};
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
const server=createServer(oauthMock);
server.listen(0,'127.0.0.1');
await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
try{
  const item=m.parseMcpLocally(origin+'/oauth/mcp');
  const open=async url=>{
    assert.equal(url.origin,origin);
    assert.equal((await fetch(url)).status,200);
  };
  const [a,b]=await Promise.all([m.authorizeMcp(item,open),m.authorizeMcp(item,open)]);
  assert.equal(a[0].name,'list_projects');assert.deepEqual(a,b);
  assert.equal((await m.withMcp(item,m.listMcp))[0].name,'list_projects');
  assert(grants.stateRejected && grants.exchanges===1);
  const prior=crypto.randomUUID(), url='https://www.dramaly.cn/canvas-agent/mcp';
  const old=m.parseMcpLocally('https://dz-ailab.dzkjm.cn/canvas-agent/mcp');
  old.enabled=true;
  const configFile=path.join(dir,'data','config.json');
  fs.writeFileSync(configFile,JSON.stringify({servers:[old],routes:{canvas:prior},proxy:'unchanged'}));
  fs.writeFileSync(m.oauthStore(prior,url),'{}');
  m.recoverDramaRoute();
  const config=JSON.parse(fs.readFileSync(configFile));
  assert.equal(config.servers[0].id,prior);
  assert.equal(config.servers[0].url,url);
  assert.equal(config.proxy,'unchanged');
  assert(!fs.existsSync(m.oauthStore(prior,url.replace('.cn','.com'))));
  assert(!m.isApprovedReadOnlyHistoryTool({name:'generate_video',annotations:{readOnlyHint:true}},old));
  for(const skin of [...Object.values(m.skins),...Object.values(m.nightSkins)])m.validateSkin(skin);
  console.log('PASS: local OAuth PKCE, bad-state rejection, single-flight login, restart reuse, same-origin recovery, generation guard, 6 palette checks.');
}finally{
  server.closeAllConnections();server.close();Module._load=orig;
  if(fs.realpathSync(dir)===dir && path.dirname(dir)===workspace && path.basename(dir).startsWith('connection-qa-'))fs.rmSync(dir,{recursive:true,force:true});
}
