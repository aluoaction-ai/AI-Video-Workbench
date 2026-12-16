import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import type {DramaPage} from '../shared';

// Read only the foreground tab of an open DramaTV browser window via Windows accessibility.
// No clipboard, browser profile, script injection, network calls or input events.
const inspect=String.raw`
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$ae=[System.Windows.Automation.AutomationElement]
$ct=[System.Windows.Automation.ControlType]
$sub=[System.Windows.Automation.TreeScope]::Descendants
function ByType($type){[System.Windows.Automation.PropertyCondition]::new($ae::ControlTypeProperty,$type)}
function CurrentUrl($doc){
  try{$doc.GetCurrentPropertyValue([System.Windows.Automation.ValuePattern]::ValueProperty)}catch{''}
}
$pages=@()
$other=$false
foreach($win in $ae::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children,(ByType $ct::Window))){
 try{
  if($win.Current.Name -notmatch 'Dramaly|DramaTV'){continue}
  $browser=Get-Process -Id $win.Current.ProcessId -ErrorAction SilentlyContinue
  if($browser.ProcessName -notin @('chrome','msedge')){continue}
  $doc=$win.FindFirst($sub,(ByType $ct::Document))
  if(!$doc){continue}
  $url=CurrentUrl $doc
  if($url -notmatch '^https://(www\.)?dramaly\.(cn|com)/canvas/create\?'){continue}
  if(([regex]::Matches($url,'[?&]projectId=')).Count -ne 1 -or ([regex]::Matches($url,'[?&]canvasId=')).Count -ne 1){continue}
  if($url -notmatch ('[?&]projectId='+$env:WB_PROJECT+'(&|$)') -or $url -notmatch ('[?&]canvasId='+$env:WB_CANVAS+'(&|$)')){$other=$true;continue}
  $cache=[System.Windows.Automation.CacheRequest]::new()
  $cache.Add($ae::NameProperty)
  $cache.Add($ae::ControlTypeProperty)
  $cache.Add($ae::HelpTextProperty)
  $types=[System.Windows.Automation.OrCondition]::new([System.Windows.Automation.Condition[]]@((ByType $ct::Button),(ByType $ct::Text),(ByType $ct::Group)))
  $cache.Push()
  try{$els=$doc.FindAll($sub,$types)}finally{$cache.Pop()}
  $rows=@()
  $index=0
  foreach($el in $els){
    $index++
    $name=$el.Cached.Name.Trim()
    $help=$el.Cached.HelpText
    $button=$el.Cached.ControlType -eq $ct::Button
    if($help -match '^本次生成预计扣除\s*([\d.,~～\s-]+)\s*积分'){$rows+='Q'+$Matches[1].Trim()}
    if($name.Length -gt 100){continue}
    if($button -and $name -match '^(?:当前项目)?预算剩余积分\s*([\d.,]+)$'){$rows+='B'+$Matches[1]}
    elseif($button -and $name -match '^([A-Za-z][a-zA-Z0-9 ._-]{1,48})\s*(国内|海外)$'){$rows+='M'+$index+'|'+$name}
    elseif($name -match '^(?:\d+:\d+|智能|自适应|Auto)\s*·\s*\d+[pk]\s*·\s*(?:\d+s|自适应|智能)$'){$rows+='P'+$index+'|'+$name}
    elseif($name -match '^[\d,.]+(?:\s*[~～-]\s*[\d,.]+)?$'){$rows+='N'+$index+'|'+$name}
    elseif($button -and $name -eq '生成'){$rows+='G'+$index}
    elseif($button -and $name -match '^(HappyWan|Seedance|Kling|Wan\d|MiniMax)[a-zA-Z0-9 ._-]{0,40}$'){$rows+='A'+$index+'|'+$name}
  }
  if($url -eq (CurrentUrl $doc)){$pages+=@{url=$url.Split('?')[0];rows=$rows}}
 }catch{continue}
}
@{other=$other;pages=$pages}|ConvertTo-Json -Compress -Depth 4
`;

export function parsePage(rows:string[],time=Date.now()):DramaPage{
  const amount=(s:string)=>/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,5})?$/.test(s)?Number(s.replaceAll(',','')):NaN;
  const one=(prefix:string)=>rows.filter(r=>r.startsWith(prefix));
  const balance=one('B');
  const points=balance.length===1?amount(balance[0].slice(1)):NaN;
  const options=rows.flatMap(s=>{
    const m=/^([MA])(\d+)\|(.+?)(?:\s*(国内|海外))?$/.exec(s);
    if(!m)return [];
    return [{index:Number(m[2]),name:m[3].trim(),region:m[4]}];
  });
  const settings=one('P');
  const setting=settings.length===1?settings[0]:undefined;
  const at=Number(setting?.slice(1).split('|')[0]);
  const current=options.filter(v=>v.index<at&&v.index>=at-5).at(-1);
  const generate=one('G');
  const end=Number(generate[0]?.slice(1));
  const visible=one('N').find(t=>Number(t.slice(1).split('|')[0])===end-1);
  const values=one('Q');
  const price=values.length===1?values[0].slice(1):values.length===0?visible?.split('|')[1]:undefined;
  const range=price?.split(/\s*[~～-]\s*/).map(amount);
  const quote=Number.isFinite(points)&&generate.length===1&&settings.length<=1&&(end>at||(!setting&&(values.length===1||range?.length===2)))&&range&&range.length<=2&&range.every(Number.isFinite)&&range[0]<=range.at(-1)!
    ?{min:range[0],max:range.at(-1)!}:undefined;
  const routes=options.filter(x=>x.region).map(({name,region})=>({name,region:region!}));
  return {time,balance:Number.isFinite(points)?points:undefined,quote,model:current?.name,
    region:current?.region,settings:setting?.split('|')[1],routes};
}

let flight:Promise<DramaPage>|undefined,activeKey='';
export async function readDramaPage(projectId:number,canvasId:number):Promise<DramaPage>{
  if(process.platform!=='win32'||!Number.isSafeInteger(projectId)||!Number.isSafeInteger(canvasId))throw Error('无法识别画布编号');
  const key=projectId+':'+canvasId;
  if(flight&&key===activeKey)return flight;
  if(flight)await flight.catch(()=>{});
  if(flight)return readDramaPage(projectId,canvasId);
  activeKey=key;
  const exe=path.join(process.env.SystemRoot!,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const job=promisify(execFile)(exe,['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(inspect,'utf16le').toString('base64')],
    {windowsHide:true,timeout:8500,maxBuffer:64000,env:{...process.env,WB_PROJECT:String(projectId),WB_CANVAS:String(canvasId)}})
    .then(({stdout})=>{
      const data=JSON.parse(stdout.trim());
      if(data.pages.length>1)throw Error('有多个相同画布窗口，请只保留一个前台标签。');
      if(!data.pages.length)throw Error(data.other?'当前网页是其他工程或集数，请切回本集。':'请在 Chrome 或 Edge 打开本集 Dramaly 画布并保持为窗口当前标签。');
      return parsePage(data.pages[0].rows);
    },()=>{throw Error('读取网页超时或系统辅助功能不可用，请稍后重试。')});
  flight=job;
  try{return await job;}finally{flight=undefined;}
}
