import { useEffect, useState } from 'react';
import type { Cli, Config, ModelEffort } from '../shared';
import { Choice, Combo } from './combo';
import { Field } from './ui';
import { ModelChooser } from './workflow';

const tiers = [['','随模型默认'],['fast','快速'],['low','低'],['medium','中'],['high','高'],['xhigh','极高']] as const;
function EffortChooser({ label, value, change }: { label:string; value:ModelEffort; change(value:ModelEffort):void }) {
  return <Field label={label}><Combo aria-label={label} value={value} onValueChange={option=>change(option as ModelEffort)}>
    {tiers.map(([id,title])=><Choice key={id} value={id}>{title}</Choice>)}
  </Combo></Field>;
}
export function CliModelControls({ kind, config, onSave, busy }: { kind:Cli;config:Config;onSave(patch:Partial<Config>):void;busy:boolean }) {
  const [model,setModel]=useState(config.cliModels[kind]);
  const [effort,setEffort]=useState(config.cliEfforts[kind]);
  const [control,setControl]=useState(config.cliControl[kind]);
  const saved=config.cliControl[kind];
  useEffect(()=>{
    setModel(config.cliModels[kind]);setEffort(config.cliEfforts[kind]);setControl(saved);
  },[kind,config.cliModels[kind],config.cliEfforts[kind],saved.linked,saved.model,saved.effort]);
  const save=()=>onSave({cliModels:{...config.cliModels,[kind]:model},cliEfforts:{...config.cliEfforts,[kind]:effort},
    cliControl:{...config.cliControl,[kind]:control}});
  return <>
    <div className="stack">
      <h4>智能体对话出词</h4>
      <div className="form-grid">
        <ModelChooser route={kind} model={model} setModel={setModel} label="对话模型"/>
        <EffortChooser label="对话思考强度" value={effort} change={setEffort}/>
      </div>
    </div>
    <div className="stack">
      <h4>工作台操控模型与思考强度</h4>
      <label className="check"><input type="checkbox" checked={control.linked}
        onChange={event=>setControl({...control,linked:event.target.checked})}/>与智能体对话保持一致</label>
      {!control.linked && <div className="form-grid">
        <ModelChooser route={kind} model={control.model} setModel={value=>setControl({...control,model:value})} label="操控模型"/>
        <EffortChooser label="操控思考强度" value={control.effort} change={value=>setControl({...control,effort:value})}/>
      </div>}
      <small>剧本分集识别与 MCP 配置解析使用此设置。</small>
      <div className="actions"><button className="primary" disabled={busy} onClick={save}>保存模型与思考强度</button></div>
    </div>
  </>;
}
