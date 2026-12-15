import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import { safeStorage, shell } from 'electron';
import type { OAuthClientProvider, OAuthDiscoveryState } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import type { McpServer } from '../shared';
import { appDataPath, managed, readJson, writeJson } from './portable';
import { isLoopback } from './network';

type Secrets = { client?: OAuthClientInformationMixed; tokens?: OAuthTokens; discovery?:OAuthDiscoveryState; redirect?:string };
const flowLimit=180000;
export function hasStaticAuthHeader(headers: Record<string, string>) {
  return Object.entries(headers).some(([key, value]) =>
    key.toLowerCase() === 'authorization' && typeof value === 'string' && value.trim().length > 0 && !value.includes('{{'));
}
export function oauthEnabled(server: McpServer) {
  if (server.transport === 'stdio') return false;
  if (server.oauth?.enabled === false) return false;
  if (server.oauth?.enabled === true) return true;
  if (hasStaticAuthHeader(server.headers)) return false;
  try {
    const parsed = new URL(server.url);
    return parsed.protocol === 'https:' || isLoopback(parsed);
  } catch { return false; }
}
export type OAuthBrowser=(url:URL)=>Promise<void>;
const openAuth:OAuthBrowser=async url=>{await shell.openExternal(url.href);};

export function oauthStore(id:string,url:string,clientId='') {
  const digest=createHash('sha256').update(id+'\0'+new URL(url).href+'\0'+clientId).digest('hex');
  return appDataPath('mcp-oauth',digest+'.json');
}
export class McpOAuth implements OAuthClientProvider {
  readonly #file:string;
  readonly #dir:string;
  readonly #clientId?:string;
  readonly #state=randomBytes(32).toString('base64url');
  readonly #open:OAuthBrowser;
  #secret:Secrets={};
  #verifier='';
  #redirect='';
  #receiver?:Server;
  #callback?:Promise<string>;
  #clock?:ReturnType<typeof setTimeout>;
  #fail?: (error:Error)=>void;
  attempted=false;

  constructor(server:McpServer, readonly interactive=false, open:OAuthBrowser=openAuth) {
    const url=new URL(server.url);
    if(url.protocol!=='https:'&&!isLoopback(url))throw new Error('远程 OAuth 必须使用 HTTPS');
    this.#open=open;
    this.#clientId=server.oauth?.clientId||undefined;
    this.#dir=appDataPath('mcp-oauth');
    this.#file=oauthStore(server.id,url.href,this.#clientId);
    const prior=readJson<{encrypted?:string}>(this.#file,{});
    if(prior.encrypted&&safeStorage.isEncryptionAvailable()){
      try {this.#secret=JSON.parse(safeStorage.decryptString(Buffer.from(prior.encrypted,'base64')));}
      catch {/* authorization may belong to another Windows user */}
    }
  }
  #save() {
    if(!safeStorage.isEncryptionAvailable())throw new Error('系统凭据加密暂不可用');
    fs.mkdirSync(this.#dir,{recursive:true});
    writeJson(this.#file,{encrypted:safeStorage.encryptString(JSON.stringify(this.#secret)).toString('base64')});
  }
  async listen() {
    if(!this.interactive)return;
    if(!safeStorage.isEncryptionAvailable())throw new Error('系统凭据加密暂不可用');
    const listener=createServer((req,res)=>{
      let address:URL;
      try {address=new URL(req.url??'/',this.#redirect);} catch {res.writeHead(400).end();return;}
      const result=address.searchParams.get('state')??'';
      const expected=Buffer.from(this.#state), supplied=Buffer.from(result);
      const valid=result.length===this.#state.length&&supplied.length===expected.length&&timingSafeEqual(supplied,expected);
      if(req.method!=='GET'||address.pathname!=='/oauth/callback'||!valid){
        res.writeHead(400,{'Cache-Control':'no-store'}).end('Invalid OAuth callback');
        return;
      }
      const received=address.searchParams.get('iss');
      const issuer=this.#secret.discovery?.authorizationServerMetadata?.issuer??this.#secret.discovery?.authorizationServerUrl;
      const code=address.searchParams.get('code')??'';
      if((received&&String(issuer)!==received)||address.searchParams.has('error')||!code||code.length>8192){
        res.writeHead(400,{'Cache-Control':'no-store'}).end('Authorization rejected');
        this.#finish(undefined,new Error('MCP OAuth 回调被拒绝'));
        return;
      }
      res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer'}).end('已收到授权回调，可关闭此页并返回工作台。');
      this.#finish(code);
    });
    this.#receiver=listener;
    await new Promise<void>((resolve,reject)=>{
      const listen=(port:number)=>listener.listen(port,'127.0.0.1',()=>resolve());
      const port=this.#secret.redirect?Number(new URL(this.#secret.redirect).port):0;
      if(port)listener.once('error',error=>{
        if((error as NodeJS.ErrnoException).code!=='EADDRINUSE'){reject(error);return;}
        if(!this.#clientId)this.#secret.client=undefined;
        listener.once('error',reject);
        listen(0);
      });
      else listener.once('error',reject);
      listen(port||0);
    });
    this.#redirect='http://127.0.0.1:'+(listener.address() as AddressInfo).port+'/oauth/callback';
  }
  #complete?: (code:string)=>void;
  #finish(code?:string,error?:Error) {
    clearTimeout(this.#clock);
    this.#receiver?.close();
    if(error)this.#fail?.(error);
    else if(code)this.#complete?.(code);
  }
  close() {this.#finish(undefined,new Error('授权流程已结束'));}
  get redirectUrl(){return this.#redirect||this.#secret.redirect;}
  get clientMetadata():OAuthClientMetadata{return {client_name:'AI Video Workbench',redirect_uris:this.redirectUrl?[this.redirectUrl]:[],
    grant_types:['authorization_code','refresh_token'],response_types:['code'],token_endpoint_auth_method:'none'};}
  state(){return this.#state;}
  clientInformation(){ return this.#secret.client ?? (this.#clientId?{client_id:this.#clientId}:undefined); }
  saveClientInformation(client:OAuthClientInformationMixed){this.#secret.client=client;if(this.#redirect)this.#secret.redirect=this.#redirect;this.#save();}
  tokens(){return this.#secret.tokens;}
  saveTokens(tokens:OAuthTokens){
    if(!tokens.refresh_token&&tokens.issuer===this.#secret.tokens?.issuer)tokens={...tokens,refresh_token:this.#secret.tokens?.refresh_token};
    this.#secret.tokens=tokens;if(this.#redirect)this.#secret.redirect=this.#redirect;this.#save();
  }
  saveCodeVerifier(verifier:string){this.#verifier=verifier;}
  codeVerifier(){if(!this.#verifier)throw new Error('缺少 OAuth PKCE 校验值');return this.#verifier;}
  saveDiscoveryState(discovery:OAuthDiscoveryState){this.#secret.discovery=discovery;this.#save();}
  discoveryState(){return this.#secret.discovery;}
  invalidateCredentials(scope:'all'|'client'|'tokens'|'verifier'|'discovery'){
    if(scope==='all'||scope==='client')delete this.#secret.client;
    if(scope==='all'||scope==='tokens')delete this.#secret.tokens;
    if(scope==='all'||scope==='discovery')delete this.#secret.discovery;
    if(scope==='all'||scope==='verifier')this.#verifier='';
    this.#save();
  }
  async redirectToAuthorization(url:URL){
    if(!this.interactive||!this.#receiver)throw new Error('MCP 需要授权，请在连接设置中点击「浏览器授权」');
    if((url.protocol!=='https:'&&!isLoopback(url))||url.username||url.password)throw new Error('MCP 返回了无效的 OAuth 授权地址');
    this.attempted=true;
    this.#callback=new Promise<string>((resolve,reject)=>{this.#complete=resolve;this.#fail=reject;});
    void this.#callback.catch(()=>{});
    this.#clock=setTimeout(()=>this.#finish(undefined,new Error('MCP OAuth 等待授权超时')),flowLimit);
    await this.#open(url);
  }
  async wait(){if(!this.#callback)throw new Error('MCP 未发起授权');return this.#callback;}
}
