import * as Popover from '@radix-ui/react-popover';
import { Choice, Combo } from './combo';
import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { Boxes, Clapperboard, Film, LayoutPanelTop, Maximize2, Sparkles, UserRound, Zap } from 'lucide-react';
import type { AccountList, Appearance, Cli, Quota, QuotaIconId, Scan } from '../shared';
import { invoke } from './client';
import { Field } from './ui';
import { QuotaDeck } from './quota-deck';
import { quotaRemaining } from '../quota-window';

export const modules = { assets: ['工程资产', Boxes], storyboard: ['剧本与镜头', Clapperboard],
  preview: ['视频预览', Film], agent: ['智能体出词', Sparkles] } as const;
export type Module = keyof typeof modules;
export function WorkspaceDock({ hidden, restore, active, status }: {
  hidden: Module[]; restore(module: Module): void; active: Module[]; status: Partial<Record<Module, number>>;
}) {
  const reduced = useReducedMotion();
  return <LayoutGroup id="dock"><AnimatePresence initial={false}>{hidden.length > 0 && <motion.nav
    aria-label="底部 Dock" className="workspace-dock" initial={{ opacity: 0, y: reduced ? 0 : 20 }} animate={{ opacity: 1, y: 0 }}
    exit={{ opacity: 0, y: reduced ? 0 : 15 }} transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 340, damping: 25 }}>
    {hidden.map(module => {
      const [label, Icon] = modules[module];
      return <motion.button layout={!reduced} layoutId={reduced ? undefined : 'module-' + module} key={module}
        aria-label={'恢复' + label} onClick={() => restore(module)} aria-pressed={active.includes(module)}>
        <Icon size={16}/><span>{label}</span>{!!status[module] && <i className="dock-count">{status[module]}</i>}
      </motion.button>;
    })}
  </motion.nav>}</AnimatePresence></LayoutGroup>;
}
export function ViewSwitch({ active, change, split, setSplit, children }: {
  active: 'preview' | 'agent'; change(next: 'preview' | 'agent'): void; split: boolean; setSplit(value: boolean): void; children?: ReactNode;
}) {
  const reduced = useReducedMotion();
  const layoutLabel = split ? '单窗专注' : '双窗分屏';
  return <div className="window-controls">
    <div className="window-tabs" aria-label="制作窗口"><LayoutGroup id="window-tab">
      {(['preview', 'agent'] as const).map(key => {
        const [name, Icon] = modules[key];
        return <button key={key} className={active === key ? 'current' : ''} aria-pressed={active === key} onClick={() => change(key)}>
          {active === key && <motion.span className="tab-track" layoutId={reduced ? undefined : 'selected'} transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 31 }}/>}
          <Icon size={14}/><span>{name}</span></button>;
      })}
    </LayoutGroup></div>
    {children}
    <button className="view-layout-button" onClick={() => setSplit(!split)} aria-pressed={split} aria-label={layoutLabel} title={layoutLabel}>
      {split ? <Maximize2 size={14}/> : <LayoutPanelTop size={14}/>}<span>{layoutLabel}</span>
    </button>
  </div>;
}
export function AppearanceForm({ value, change, quick }: { value: Appearance; change(patch: Partial<Appearance>): void; quick?: boolean }) {
  const fields = [
    ['accent', '强调色', { mono: '极简黑白', blue: '专业蓝', orange: '剪辑橙', green: '翡翠绿' }],
    ['surface', '质感', { flat: '极简扁平', glass: '细腻毛玻璃', contrast: '高对比剪辑台' }],
    ['font', '界面字体', { system: '系统无衬线', yahei: '微软雅黑', heiti: '黑体', 'source-han-serif': '思源宋体' }],
    ['density', '字号密度', { compact: '紧凑', normal: '标准', comfort: '舒适' }],
  ] as const;
  return <div className={quick ? 'stack' : 'appearance-grid'}>
    {(quick ? fields.slice(0, 3) : fields).map(([key, label, values]) => <Field key={key} label={label}>
      <Combo value={value[key]} onValueChange={value => change(key === 'accent' ? { skin:'base',accent:value as Appearance['accent'] } : { [key]: value })}>{Object.entries(values).map(([id, name]) =>
        <Choice key={id} value={id}>{name}</Choice>)}</Combo></Field>)}
    {!quick && <label className="check"><input type="checkbox" checked={value.mono} onChange={e => change({ mono: e.target.checked })}/>提示词区使用等宽字体</label>}
  </div>;
}
export const quotaIconOptions: { id: QuotaIconId; label: string }[] = [
  { id: 'spark', label: '星辉能量' },
  { id: 'arcs', label: '极简双环' },
  { id: 'dial', label: '精工仪表' },
  { id: 'bars', label: '均衡电量' },
  { id: 'badge', label: '数字胶囊' },
];

export function QuotaGlyph({ icon, short, week }: { icon: QuotaIconId; short: number | null; week: number | null }) {
  const s = short ?? 78;
  const w = week ?? 86;
  const sLow = short !== null && short < 25;
  const wLow = week !== null && week < 25;
  if (icon === 'spark') {
    return <span className="quota-spark" aria-hidden="true">
      <svg viewBox="0 0 32 32" width="28" height="28">
        <circle className="q-track" cx="16" cy="16" r="12.5" strokeWidth="2.4" fill="none"/>
        <circle className={sLow ? 'q-low' : 'q-val'} cx="16" cy="16" r="12.5" strokeWidth="2.4" fill="none"
          pathLength="100" strokeDasharray={`${Math.max(4, s)} 100`} transform="rotate(-90 16 16)"/>
      </svg>
      <Zap size={12} className="q-center-icon"/>
    </span>;
  }
  if (icon === 'arcs') {
    return <svg className="quota-concentric" viewBox="0 0 32 32" width="28" height="28" aria-hidden="true">
      <circle className="q-track" cx="16" cy="16" r="12.5" strokeWidth="2.5" fill="none"/>
      <circle className="q-track" cx="16" cy="16" r="8" strokeWidth="2.5" fill="none"/>
      <circle className={wLow ? 'q-low' : 'q-val'} cx="16" cy="16" r="12.5" strokeWidth="2.5" fill="none"
        pathLength="100" strokeDasharray={`${Math.max(4, w)} 100`} transform="rotate(-90 16 16)"/>
      <circle className={sLow ? 'q-low' : 'q-val-alt'} cx="16" cy="16" r="8" strokeWidth="2.5" fill="none"
        pathLength="100" strokeDasharray={`${Math.max(4, s)} 100`} transform="rotate(-90 16 16)"/>
      <circle className="q-dot" cx="16" cy="16" r="2"/>
    </svg>;
  }
  if (icon === 'dial') {
    return <svg className="quota-gauge" viewBox="0 0 32 32" width="28" height="28" aria-hidden="true">
      <path className="q-track" d="M 7.5 23.5 A 11.5 11.5 0 1 1 24.5 23.5" strokeWidth="2.8" fill="none" pathLength="100"/>
      <path className={sLow ? 'q-low' : 'q-val'} d="M 7.5 23.5 A 11.5 11.5 0 1 1 24.5 23.5" strokeWidth="2.8" fill="none"
        pathLength="100" strokeDasharray={`${Math.max(4, s)} 100`}/>
      <text x="16" y="19" textAnchor="middle" className="q-gauge-num">{short === null ? '·' : Math.round(short)}</text>
    </svg>;
  }
  if (icon === 'bars') {
    return <span className="quota-bars-v2" aria-hidden="true">
      <i className={sLow ? 'low' : ''}><b style={{ width: Math.max(8, s) + '%' }}/></i>
      <i className={wLow ? 'low' : ''}><b style={{ width: Math.max(8, w) + '%' }}/></i>
    </span>;
  }
  return <span className={'quota-pill-v2' + (sLow ? ' low' : '')} aria-hidden="true">
    <i/><b>{short === null ? '--' : Math.round(short) + '%'}</b>
  </span>;
}

export function QuotaBadge({ refreshKey, scan, onAccount, icon }: { refreshKey: number; scan: Scan; onAccount(): void; icon: Appearance['quotaIcon'] }) {
  const [items,setItems]=useState<Quota[]>([]);
  const [accounts,setAccounts]=useState<AccountList>({accounts:[],active:{}});
  const [open,setOpen]=useState(false);
  const [hover,setHover]=useState(false);
  const shown=open||hover;
  const refresh=async(cli:Cli)=>{setItems(await invoke<Quota[]>('quota:list',true,cli));};
  useEffect(()=>{
    const accountListener=window.workbench.on('accounts',setAccounts);
    const quotaListener=window.workbench.on('quotas',setItems);
    void invoke<AccountList>('accounts:list').then(setAccounts).catch(()=>{});
    return ()=>{accountListener();quotaListener();};
  },[]);
  useEffect(()=>{void invoke<Quota[]>('quota:list',false).then(setItems).catch(()=>{});},[refreshKey]);
  const focused=items.find(item=>item.cli==='codex'&&item.online!==false)??items.find(item=>item.cli==='antigravity');
  const short=quotaRemaining(focused?.short),week=quotaRemaining(focused?.week);
  const ready = [scan.codex, scan.antigravity].filter(item => item?.ready).length;
  return <Popover.Root open={shown} onOpenChange={value => { setOpen(value); setHover(false); }}><div className="quota-area" onMouseLeave={() => setHover(false)} onKeyDown={e => { if (e.key === 'Escape') { setOpen(false); setHover(false); } }}>
    <Popover.Anchor asChild><button data-quota-icon={icon} className="quota-trigger" aria-expanded={shown} onMouseEnter={() => setHover(true)} title="查看 CLI 日 / 周额度" aria-label="CLI 额度状态" onClick={() => { setOpen(!open); setHover(false); }}>
      <QuotaGlyph icon={icon} short={short} week={week}/>
    </button></Popover.Anchor>
    <button className="icon-button account-badge" aria-label="CLI 账号设置" title={ready ? ready + ' 个 CLI 已接入 · 查看账号状态' : '查看 CLI 账号设置'} onClick={onAccount}><UserRound size={17}/>{!!ready && <i aria-hidden="true"/>}</button>
        <Popover.Portal container={document.querySelector<HTMLElement>('#studio-portals') ?? undefined}>
      <Popover.Content className="quota-popover quota-portal stack" aria-label="CLI 日周额度" side="right" align="end" sideOffset={4}
        onOpenAutoFocus={e => e.preventDefault()} onCloseAutoFocus={e => e.preventDefault()}
        onPointerDownOutside={e => { if ((e.target as HTMLElement)?.closest('.quota-trigger')) e.preventDefault(); }}>
      <QuotaDeck items={items} accounts={accounts} refresh={refresh} activate={async(cli,id)=>{setAccounts(await invoke<AccountList>('accounts:activate',cli,id));setItems(await invoke<Quota[]>('quota:list',false));}}/>
      </Popover.Content>
    </Popover.Portal>
  </div></Popover.Root>;
}
