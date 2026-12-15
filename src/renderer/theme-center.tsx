import { skinStyle } from './theme-style';
import { useEffect, useState } from 'react';
import { ImagePlus, Paintbrush, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { defaultConfig, type Appearance, type Config, type Scan } from '../shared';
import { nightSkins, skins, skinNames, type Skin, type SkinId, type ThemeLibrary } from '../theme';
import { Choice, Combo } from './combo';
import { Field, Modal, routeOptions, type Notify } from './ui';
import { AppearanceForm, QuotaGlyph, quotaIconOptions } from './workspace-chrome';
import { invoke, message } from './client';

export function ThemeCenter({ config, scan, library, setLibrary, change, preview, notify, onGuide }: {
  config: Config; scan: Scan; library: ThemeLibrary; setLibrary(value: ThemeLibrary): void;
  change(patch: Partial<Appearance>): void; preview(theme?: Skin): void; notify: Notify; onGuide(): void;
}) {
  const value = config.appearance;
  const dark=value.theme==='dark'||(value.theme==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);
  const options = routeOptions(config, scan, 'prompt');
  const [workshop, setWorkshop] = useState(false);
  const [busy, setBusy] = useState(false);
  const [engine, setEngine] = useState('');
  const [description, setDescription] = useState('');
  const [image, setImage] = useState('');
  const [result, setResult] = useState<Skin>();
  const [showPreview, setShowPreview] = useState(false);
  const route = [engine, 'codex', config.routes.prompt].find(id => options.some(item => item.id === id)) ?? options[0]?.id ?? '';
  useEffect(() => () => preview(undefined), []);
  async function run<T>(work: () => Promise<T>) {
    setBusy(true);
    try { return await work(); }
    catch (error) { notify(message(error), true); }
    finally { setBusy(false); }
  }
  function dismiss() { setWorkshop(false); setShowPreview(false); preview(undefined); }
  return <div className="stack">
    <div className="section-heading"><h2>外观与主题</h2><button onClick={() => {
      change({ ...defaultConfig.appearance }); setShowPreview(false); preview(undefined); notify('已还原默认皮肤');
    }}><RotateCcw size={14}/>一键还原默认皮肤</button></div>
    <section className="settings-card stack">
      <div className="look-bar">
        <div className="window-tabs" aria-label="明暗模式">{(['light','dark','system'] as const).map((key,i)=>
          <button type="button" key={key} className={value.theme===key?'current':''} aria-pressed={value.theme===key} data-tone={key}
            onClick={()=>change({theme:key,...(value.skin==='custom'?{skin:'dawn' as const}:{})})}>{['日间','黑夜','跟随系统'][i]}</button>)}</div>
        <div className="window-tabs" aria-label="界面动效目标帧率" title="动效采样跟随屏幕刷新率上限，视频按原始帧率播放">
          {([60,120] as const).map(fps=><button type="button" data-fps={fps} key={fps} className={value.fps===fps?'current':''}
             aria-pressed={value.fps===fps} onClick={()=>change({fps})}>{fps} FPS</button>)}
        </div>
      </div>
      <div className="theme-grid">{Object.entries(dark?nightSkins:skins).map(([id, theme]) =>
        <button type="button" className="skin-swatch" data-style={id} key={id} aria-label={theme.name} aria-pressed={value.skin === id}
          onClick={() => change({ skin:id as SkinId, panelsOpacity:theme.panelOpacity })} style={skinStyle(theme,value)}>
          <span className="swatch-scene" aria-hidden="true"><i/><i/><i/><b/><b/></span>
          <span className="swatch-title">{skinNames[id as SkinId]}<em>{value.skin===id?'✓ 已选':({dawn:'Rosé Pine',forest:'Everforest',sand:'Gruvbox'} as const)[id as SkinId]}</em></span>
        </button>)}</div>
      {!!library.skins.length && <Field label="自定义主题"><Combo value={value.skin === 'custom' ? value.customSkin : ''} onValueChange={id => {
        if (id) change({ skin:'custom', customSkin:id, panelsOpacity:library.skins.find(item => item.id === id)?.theme.panelOpacity ?? 94 });
      }}><Choice value="">选择已保存的主题</Choice>{library.skins.map(item => <Choice key={item.id} value={item.id}>{item.theme.name}</Choice>)}</Combo></Field>}
      <button onClick={() => setWorkshop(true)}><Paintbrush size={15}/>AI 定制皮肤</button>
    </section>
    <section className="settings-card stack">
      <div className="section-heading"><h3>本地壁纸</h3><button disabled={busy} onClick={() => void run(async () => {
        const imported = await invoke<{id:string;library:ThemeLibrary}|null>('theme:wallpaper');
        if (imported) { setLibrary(imported.library); change({ wallpaper:imported.id }); }
      })}><ImagePlus size={14}/>上传壁纸</button></div>
      <div className="field-inline"><Field label="壁纸"><Combo value={value.wallpaper} onValueChange={wallpaper => change({wallpaper})}>
        <Choice value="">关闭壁纸</Choice>{library.wallpapers.map(item => <Choice key={item.id} value={item.id}>{item.name}</Choice>)}
      </Combo></Field><button className="icon-button" aria-label="移除当前壁纸" disabled={!value.wallpaper || busy} onClick={() => void run(async () => {
        setLibrary(await invoke('theme:removeWallpaper',value.wallpaper)); change({wallpaper:''});
      })}><Trash2 size={15}/></button></div>
      <div className="form-grid">{([['wallpaperBlur','背景模糊',0,30],['wallpaperOpacity','壁纸不透明度',0,60],['panelsOpacity','内容卡片不透明度',88,100]] as const).map(([id,name,min,max]) =>
        <Field label={name + ' · ' + value[id] + (id === 'wallpaperBlur' ? ' px' : '%')} key={id}>
          <input type="range" min={min} max={max} value={value[id]} onChange={e => change({[id]:Number(e.target.value)})}/>
        </Field>)}</div>
    </section>
    <section className="settings-card stack">
      <AppearanceForm value={value} change={change}/>
      <Field label="左下角额度图标样式（点选即刻切换）">
        <div className="quota-icon-picker">
          {quotaIconOptions.map(opt => (
            <button type="button" key={opt.id} className="quota-icon-card" aria-pressed={value.quotaIcon === opt.id}
              onClick={() => change({ quotaIcon: opt.id })}>
              <QuotaGlyph icon={opt.id} short={82} week={68}/>
              <span>{opt.label}</span>
            </button>
          ))}
        </div>
      </Field>
      <button onClick={onGuide}>重新查看引导</button>
    </section>
    {workshop && <Modal title="AI 定制皮肤" onClose={dismiss}><div className="dialog-body stack">
      <Field label="风格学习引擎"><Combo value={route} onValueChange={setEngine}>
        {!route && <Choice value="">未连接可用引擎</Choice>}{options.map(item => <Choice key={item.id} value={item.id}>{item.name}</Choice>)}
      </Combo></Field>
      <Field label="风格描述"><textarea rows={4} maxLength={2500} value={description} onChange={e => setDescription(e.target.value)}/></Field>
      <button disabled={busy} onClick={() => void run(async () => {
        const file = await invoke<string>('theme:reference'); if (file) setImage(file);
      })}><ImagePlus size={15}/>{image ? image.split(/[\\/]/).at(-1) : '选择一张参考图'}</button>
      <button disabled={busy || !route || !(description.trim() || image)} onClick={() => void run(async () => {
        const theme = await invoke<Skin>('theme:learn',{ route, description, image }); setResult(theme); setShowPreview(true); preview(theme);
      })}><Sparkles size={15}/>{busy ? '正在学习风格…' : '生成主题并预览'}</button>
      {result && <div className="actions wrap"><strong>{result.name}</strong><button onClick={() => {
        setShowPreview(!showPreview); preview(showPreview ? undefined : result);
      }}>{showPreview ? '关闭预览' : '预览当前主题'}</button><button className="primary" disabled={busy} onClick={() => void run(async () => {
        const saved = await invoke<{id:string;library:ThemeLibrary}>('theme:save',result);
        setLibrary(saved.library); change({skin:'custom',customSkin:saved.id,panelsOpacity:result.panelOpacity});
        dismiss(); notify('已应用自定义皮肤');
      })}>保存并应用</button></div>}
    </div></Modal>}
  </div>;
}
