import fs from 'node:fs';
import {createHash} from 'node:crypto';
import type {McpServer,McpTool,McpCatalogSummary,McpVideoModel} from '../shared';
import {appDataPath,readJson,writeJson} from './portable';

const digest=(text:string)=>createHash('sha256').update(text).digest('hex');
type Snapshot={hashes:Record<string,string>; changes:Pick<McpCatalogSummary,'added'|'removed'|'changed'>};

// Only names and digests are persisted. No credentials, prompt text or executable mappings.
export function observeTools(server:McpServer,tools:McpTool[]):McpCatalogSummary {
  const file=appDataPath('cache','mcp-tools',digest(JSON.stringify([server.id,server.url]))+'.json');
  const hashes=Object.fromEntries(tools.map(tool=>[tool.name,digest(JSON.stringify([tool.inputSchema,tool.annotations]))]));
  const names=Object.keys(hashes).sort();
  let prev:Snapshot|undefined;
  try{prev=readJson<Snapshot|undefined>(file,undefined);}catch{/* reconstruct disposable cache */}
  const old=prev?.hashes??{};
  const added=prev?names.filter(n=>!Object.hasOwn(old,n)):[];
  const removed=Object.keys(old).filter(n=>!Object.hasOwn(hashes,n));
  const changed=names.filter(n=>Object.hasOwn(old,n)&&hashes[n]!==old[n]);
  const update=!prev||added.length+removed.length+changed.length>0;
  const changes=update?{added,removed,changed}:prev!.changes;
  if(update)try{fs.mkdirSync(appDataPath('cache','mcp-tools'),{recursive:true});writeJson(file,{hashes,changes});}catch{/* read-only detection still works */}
  return {names,...changes,checkedAt:Date.now()};
}

type Model=McpVideoModel;
const routes=['region','regionCode','modelRegion','serviceRegion'] as const;
function regionName(input:string) {
  if(/^(cn|mainland|china|domestic|中国大陆|国内|境内)$/i.test(input))return '国内';
  if(/^(global|international|intl|overseas|oversea|海外|国际|境外)$/i.test(input))return '海外';
  return input.slice(0,30);
}
function regionValues(v:any):string[]{
  const values=Array.isArray(v)?v:v?.enum??v?.allowed??v?.values??v?.options;
  return Array.isArray(values)?values.map(x=>x?.value??x?.code??x).filter((x):x is string=>typeof x==='string'&&!!x.trim()&&x.length<=64):[];
}
export function variants(base:Model,row:Record<string,any>,tools:McpTool[]):Model[]{
  const schema=tools.find(t=>t.name==='generate_video')?.inputSchema;
  const props=schema?.properties as Record<string,any>|undefined;
  const params=row.parameters??row.params??row.config;
  const marker=routes.map(key=>row[key]).find(value=>typeof value==='string')??row.regionName;
  const hint=typeof marker==='string'&&marker.trim()?marker.trim():
    (base.name+' '+base.modelCode).match(/国内|海外|(?:^|[@_ .-])(domestic|overseas|intl|global|cn)(?=$|[-_ .])/i)?.[0].replace(/^[@_ .-]/,'');
  const key=routes.find(k=>props?.[k]&&(params?.[k]!=null||row[k]!=null||row.regions||props[k].enum));
  const declared=regionValues(params?.region??row.regions??row.region);
  if(key){
    const remote=regionValues(props![key]);
    const local=regionValues(params?.[key]??row.regions??row[key]);
    const rowValue=typeof row[key]==='string'?row[key]:marker;
    const candidates=typeof rowValue==='string'?[rowValue]:local.length?local:remote;
    const values=[...new Set(candidates.filter(x=>x.length<=64&&x.trim()&&(!remote.length||remote.includes(x))&&(!local.length||local.includes(x))))];
    if(values.length)return values.map(value=>({...base,region:regionName(value),routeParam:key,routeValue:value,
      choiceId:'@route:'+JSON.stringify([base.modelCode,key,value])}));
    if(candidates.length)return [{...base,unavailable:'地区参数与生成接口不一致'}];
  }
  if(declared.length>1)return [{...base,unavailable:'生成接口未开放地区选择'}];
  return [{...base,region:hint?regionName(hint):undefined}];
}
export function uniqueChoices(models:Model[]){
  const found=new Map<string,Model>();
  for(const m of models){
    const key=m.choiceId??m.modelCode;
    const prior=found.get(key);
    if(!prior)found.set(key,m);
    else if(JSON.stringify(prior)!==JSON.stringify(m))prior.unavailable='同一模型码对应多个配置，无法安全区分';
  }
  const rows=[...found.values()];
  const counts=new Map<string,number>();
  const label=(m:Model)=>JSON.stringify([m.name,m.region]);
  for(const m of rows)counts.set(label(m),(counts.get(label(m))??0)+1);
  for(const m of rows)if(counts.get(label(m))!>1)m.name+=' · '+m.modelCode;
  return rows;
}
export function selectLiveModel(models:Model[],selection?:string){
  const hit=selection?models.find(m=>(m.choiceId??m.modelCode)===selection):undefined;
  if(!hit||hit.unavailable)throw new Error((hit?.unavailable??'模型或线路已变化')+'，请同步并重新选择生视频模型');
  return hit;
}
export function regionArgs(model?:Model){
  if(!model?.routeParam||!model.routeValue||!routes.includes(model.routeParam))return {};
  return {[model.routeParam]:model.routeValue};
}
export function canBatchRegions(tools:McpTool[],items:{payload:Record<string,unknown>}[]){
  const batch=tools.find(t=>t.name==='batch_generate_video');
  if(!batch)return false;
  const fields=(batch.inputSchema.properties as any)?.items?.items?.properties;
  return items.every(({payload})=>routes.every(key=>!(key in payload)||!!fields?.[key]));
}
