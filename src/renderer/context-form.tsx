import { useState } from 'react';
import { contextBudget, type Config } from '../shared';
import { Choice, Combo } from './combo';
import { Field } from './ui';

export function ContextForm({ config, save }: { config: Config; save(patch: Partial<Config>): void }) {
  const [route, setRoute] = useState('antigravity');
  const [model, setModel] = useState('');
  const key = model.trim() ? route + ':' + model.trim() : route;
  return <section className="settings-card stack">
    <h3>上下文窗口与自动压缩</h3>
    <div className="form-grid">
      <Field label="上下文引擎"><Combo value={route} onValueChange={setRoute}>
        <Choice value="antigravity">Antigravity CLI</Choice><Choice value="codex">Codex CLI</Choice>
        {config.engines.map(engine => <Choice key={engine.id} value={engine.id}>{engine.name}</Choice>)}
      </Combo></Field>
      <Field label="模型（选填）"><input value={model} onChange={e => setModel(e.target.value)} maxLength={160} placeholder="留空应用到该引擎"/></Field>
      <Field label="窗口上限（Token）" hint={'当前预算 ' + contextBudget(config, route, model).tokens.toLocaleString() + '（短剧出词推荐 48,000–64,000，留空恢复默认 64,000）'}>
        <input key={key} type="number" min={16000} max={2000000} step={4000} defaultValue={config.context.limits[key] ?? ''} onBlur={e => {
          const limits = { ...config.context.limits };
          if (!e.target.value) delete limits[key];
          else limits[key] = Math.max(16000, Math.min(2000000, Math.round(Number(e.target.value))));
          save({ context: { ...config.context, limits } });
        }}/>
      </Field>
      <Field label="自动压缩阈值（%）"><input type="number" min={40} max={95} defaultValue={config.context.compression} onBlur={e =>
        save({ context: { ...config.context, compression: Math.max(40, Math.min(95, Number(e.target.value) || 70)) } })}/></Field>
    </div>
  </section>;
}
