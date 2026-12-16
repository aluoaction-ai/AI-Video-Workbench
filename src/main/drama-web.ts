import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import type {DramaPage} from '../shared';

// Read only the foreground tab of an open DramaTV browser window via Windows accessibility.
// No clipboard, browser profile, script injection, network calls or input events.
const locate=String.raw`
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
  $pages+=@{url=$url;doc=$doc}
 }catch{continue}
}
`;
const collect=String.raw`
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
`;
const inspect=locate+String.raw`
$found=$pages
$pages=@()
foreach($entry in $found){
  $doc=$entry.doc
  $url=$entry.url
  ${collect}
  if($url -eq (CurrentUrl $doc)){$pages+=@{rows=$rows}}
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

// This companion operates only on explicitly prepared drafts. No global keys, click coordinates,
// clipboard, browser debugging or invocation of a generation control. Prompt data travels via stdin.
const configure=locate+String.raw`
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
$r=[Console]::In.ReadToEnd()|ConvertFrom-Json
function StopWith($message){@{error=$message}|ConvertTo-Json -Compress;exit 0}
if($pages.Count -ne 1){StopWith '请在 Chrome 或 Edge 只打开一个本集画布标签页'}
$doc=$pages[0].doc
$url=$pages[0].url
function Guard {if($url -cne (CurrentUrl $doc)){StopWith '画布已切换，停止同步'}}
function Buttons { $doc.FindAll($sub,(ByType $ct::Button)) }
function InvokeExact($el){
  Guard
  $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
}
function Clean([string]$s){return ($s -replace '\s|\u200b|\uFFFC','')}
function Field {
  Guard
  $match=@()
  foreach($edit in $doc.FindAll($sub,(ByType $ct::Edit))){
    $v=Clean (CurrentUrl $edit)
    $expected=if($r.done){$r.body}else{$r.placeholder}
    if($v.Length -gt 0 -and $v -ceq (Clean $expected)){$match+=$edit}
  }
  if($match.Count -eq 1){return $match[0]}
}
function RequireField {if(!(Field)){StopWith '无法确认选中的草稿标识，未继续操作'}}
function Jump {
  $cond=[System.Windows.Automation.OrCondition]::new([System.Windows.Automation.Condition[]]@(
    [System.Windows.Automation.PropertyCondition]::new($ae::HelpTextProperty,$r.title),
    [System.Windows.Automation.PropertyCondition]::new($ae::HelpTextProperty,('跳转到：'+$r.title)),
    [System.Windows.Automation.PropertyCondition]::new($ae::NameProperty,$r.title)))
  $nodes=@{}
  foreach($el in $doc.FindAll($sub,$cond)){
    $a=$el
    if($el.Current.ControlType -eq $ct::Text){$a=[System.Windows.Automation.TreeWalker]::RawViewWalker.GetParent($el)}
    if($a.Current.ControlType -ne $ct::Group){continue}
    $h=$a.Current.HelpText
    if($h -and $h -cne $r.title -and $h -cne ('跳转到：'+$r.title)){continue}
    if($a.Current.IsOffscreen -and !$h){continue}
    if($a.GetCurrentPropertyValue($ae::IsInvokePatternAvailableProperty)){
      $nodes[($a.GetRuntimeId() -join '-') ]=$a
    }
  }
  $jump=@($nodes.Values|Where-Object {$_.Current.HelpText -ceq ('跳转到：'+$r.title)})
  if($jump.Count -eq 1){InvokeExact $jump[0];return $true}
  if($nodes.Count -eq 1){InvokeExact @($nodes.Values)[0];return $true}
  return $false
}
try{
   $jumped=Jump
   if(!$jumped){
     $menu=@(Buttons|Where-Object {$_.Current.Name -match '^\d+\s*连线数量\s*\d+\s*节点数量$'})
     if($menu.Count -eq 1 -and !($doc.FindAll($sub,(ByType $ct::Edit))|Where-Object {$_.Current.Name -like '搜索名称或文本内容*'})){InvokeExact $menu[0]}
     for($i=0;$i -lt 8;$i++){Start-Sleep -Milliseconds 450;if(Jump){$jumped=$true;break}}
   }
   if(!$jumped){StopWith '尚未在网页找到新草稿，请刷新画布后继续同步'}
   for($i=0;$i -lt 8;$i++){Start-Sleep -Milliseconds 250;if(Field){break}}
 RequireField
 $pattern='^'+[regex]::Escape($r.label)+'\s*(国内|海外)$'
 function Trigger {
   $found=@(Buttons|Where-Object {$_.Current.Name -match $pattern -and !$_.Current.IsOffscreen})
   if($found.Count -gt 1){$found=@($found|Where-Object {$_.GetCurrentPropertyValue($ae::IsExpandCollapsePatternAvailableProperty)})}
   if($found.Count -eq 1){return $found[0]}
 }
 if($r.region){
   for($i=0;$i -lt 8;$i++){$t=Trigger;if($t){break};Start-Sleep -Milliseconds 320}
   if(!$t){StopWith '未找到草稿对应的地区模型选择器'}
   $want=(Clean $r.label)+$r.region
   if((Clean $t.Current.Name) -ne $want){
     RequireField
     if($t.GetCurrentPropertyValue($ae::IsExpandCollapsePatternAvailableProperty)){
       $exp=$t.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
       if($exp.Current.ExpandCollapseState -ne 'Expanded'){$exp.Expand()}
     }elseif($t.Current.Name -match $pattern){InvokeExact $t}
     Start-Sleep -Milliseconds 450
     $pick=@(Buttons|Where-Object {(Clean $_.Current.Name) -eq $want -and $_.Current.IsEnabled -and !$_.Current.IsOffscreen})
     if($pick.Count -ne 1){StopWith '网页没有唯一可用的目标线路，未改用默认线路'}
     RequireField
     if((Clean $pick[0].Current.Name) -ne $want){StopWith '菜单变化，请重试'}
     InvokeExact $pick[0]
     Start-Sleep -Milliseconds 950
   }
   if((Clean (Trigger).Current.Name) -ne $want){StopWith '网页尚未确认模型线路'}
 }
 RequireField
 if($r.write){
   $field=Field
   if((Clean (CurrentUrl $field)) -cne (Clean $r.placeholder)){StopWith '草稿已变更'}
   $vp=$field.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
   if($vp.Current.IsReadOnly){StopWith '网页未开放编辑'}
   $field.SetFocus()
   RequireField
   $vp.SetValue([string]$r.body)
   Start-Sleep -Milliseconds 400
   if((Clean (CurrentUrl $field)) -cne (Clean $r.body)){StopWith '网页编辑器未完整接收长稿，请核对原节点'}
   $r.done=$true
   $trigger=Trigger
   if(!$trigger){$trigger=Buttons|Where-Object {(Clean $_.Current.Name) -eq (Clean $r.label)}|Select-Object -First 1}
   Guard
   if($trigger){$trigger.SetFocus()}
 }
 $prior=''
 for($i=0;$i -lt 5;$i++){
   Start-Sleep -Milliseconds 680
   RequireField
   ${collect}
   $sig=$rows -join '|'
   if($prior -ceq $sig -and $sig -match 'G\d+'){break}
   $prior=$sig
 }
 RequireField
 if($i -ge 5){StopWith '页面数据仍在变化，稍后继续同步'}
 @{rows=$rows}|ConvertTo-Json -Compress
}catch{StopWith '网页控件未就绪或不支持编辑，请刷新本集网页后继续同步'}
`;

export async function editWebDraft(run:import('../shared').CanvasRun,done:boolean,signal:AbortSignal){
  const {webDraft:d,projectId,canvasId,title}=run;
  if(!d||!Number.isSafeInteger(projectId)||!Number.isSafeInteger(canvasId)||!/^WB-[a-f0-9]{16}$/.test(d.marker)||
    !title.startsWith(d.marker+' ')||!d.body.trim()||!/^[\w .-]{2,55}$/.test(d.label)||
    (d.region&&!/^(国内|海外)$/.test(d.region)))throw Error('网页草稿标识无效');
  const exe=path.join(process.env.SystemRoot!,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const cmd=Buffer.from(configure,'utf16le').toString('base64');
  if(cmd.length>31000)throw Error('网页同步脚本过长');
  const p=promisify(execFile)(exe,['-NoProfile','-NonInteractive','-EncodedCommand',cmd],
    {windowsHide:true,timeout:26000,maxBuffer:64000,signal,env:{...process.env,WB_PROJECT:String(projectId),WB_CANVAS:String(canvasId)}});
  p.child.stdin?.on('error',()=>{}).end(JSON.stringify({marker:d.marker,title,placeholder:d.placeholder,label:d.label,region:d.region,done,write:!done&&d.body.length>10000,body:d.body}));
  const {stdout}=await p.catch(()=>{signal.throwIfAborted();throw Error('网页同步超时，请保持本集画布可见后重试');});
  const result=JSON.parse(stdout.trim());
  if(result.error)throw Error(result.error);
  return parsePage(result.rows);
}
