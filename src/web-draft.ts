import type {McpVideoModel,VideoGenOptions,DramaPage} from './shared';

export const webModels:Record<string,string>={
  'seedance-2.5':'Seedance 2.5','seedance-2.5-flash':'Seedance 2.5 Flash',
  'seedance-2.0-fast-official':'Seedance 2.0 Fast','seedance-2.0-fast':'Seedance 2.0 Fast'
};
export function webRoute(model?:string){
  if(!model?.startsWith('@web:'))return;
  const match=/^@web:(国内|海外):([a-z0-9.-]+)$/.exec(model);
  if(!match||!Object.hasOwn(webModels,match[2]))throw Error('无效的网页线路，请重新同步模型');
  return {region:match[1],base:match[2],label:webModels[match[2]]};
}
export function guardRoute(action:string,opts?:VideoGenOptions){
  if(webRoute(opts?.model)&&(action!=='canvas'||opts?.submit!==false))
    throw Error('已指定网页线路，请用单段「建框连线」，在网页核对后自行生成。');
}
export function webChoices(models:McpVideoModel[]){
  return models.flatMap(m=>{
    if(m.region||m.unavailable||m.choiceId||!Object.hasOwn(webModels,m.modelCode)||
       models.some(v=>v.region&&v.modelCode.split('@')[0]===m.modelCode))return [m];
    return [m,...['国内','海外'].map(region=>({...m,region,choiceId:'@web:'+region+':'+m.modelCode}))];
  });
}
export interface WebDraft {
  verbatim?:boolean; marker:string; body:string; placeholder:string; ids:string[]; base:string; label:string;
  region?:string; aspectRatio?:string; duration?:string; resolution?:string; generateAudio?:boolean;
}
export function verifyPrice(d:WebDraft,page:DramaPage){
  const [aspect,res,duration]=(page.settings??'').split(/\s*·\s*/);
  if(page.model?.toLowerCase()!==d.label.toLowerCase()||(d.region&&page.region!==d.region)||
    !page.settings||(d.aspectRatio&&(d.aspectRatio==='adaptive'?!/^(智能|自适应|auto)$/i.test(aspect):aspect!==d.aspectRatio))||
    (d.resolution&&d.resolution.toLowerCase()!==res?.toLowerCase())||
    (d.duration&&(d.duration==='-1'?!/^(智能|自适应)$/.test(duration):duration!==d.duration+'s')))
    throw Error('网页模型、线路或参数与所选值不符，未采纳报价');
  if(!page.quote)throw Error('本节点暂未显示稳定报价');
}
// get_node_detail truncates a text field at 8000, including the omitted character count.
export function sameText(actual:string,expected:string){
  const a=actual.replaceAll('\r',''), b=expected.replaceAll('\r','');
  if(a===b)return true;
  const t=/…\(\+(\d+) chars\)$/.exec(a);
  return !!t&&t.index>=7900&&b.startsWith(a.slice(0,t.index))&&b.length===t.index+Number(t[1]);
}
