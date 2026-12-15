import type { CSSProperties } from 'react';
import type { Appearance } from '../shared';
import { skins, nightSkins,type Skin,type ThemeLibrary } from '../theme';

export function resolvedSkin(value: Appearance, library: ThemeLibrary) {
  if (value.skin === 'base') return undefined;
  if (value.skin === 'custom') return library.skins.find(item => item.id === value.customSkin)?.theme;
  return (value.theme==='dark'||(value.theme==='system'&&matchMedia('(prefers-color-scheme: dark)').matches)?nightSkins:skins)[value.skin];
}
const fonts = {
  system: '"Segoe UI Variable", "Microsoft YaHei UI", sans-serif',
  yahei: '"Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", sans-serif',
  heiti: '"SimHei", STHeiti, sans-serif',
  'source-han-serif': '"Noto Serif SC", "Source Han Serif SC", "Source Han Serif CN", "思源宋体 CN", "思源宋体", "Songti SC", "STSong", "SimSun", Georgia, serif',
  editorial: '"Segoe UI Variable", "Microsoft YaHei UI", sans-serif',
};
export function skinStyle(skin: Skin | undefined, appearance: Appearance): CSSProperties {
  const wallpaper = appearance.wallpaper.length > 0;
  const userFont = appearance.font && appearance.font !== 'system' ? fonts[appearance.font] : undefined;
  const variables = {
    '--wall-blur': appearance.wallpaperBlur + 'px', '--wall-opacity': appearance.wallpaperOpacity / 100,
    '--panel-opacity': (wallpaper ? appearance.panelsOpacity : skin?.panelOpacity ?? 100) + '%',
    '--panel-blur': Math.max(skin?.blur ?? 10, wallpaper ? appearance.wallpaperBlur : 0) + 'px',
    ...(userFont ? { '--font-ui': userFont } : {}),
  };
  if (!skin) return variables as CSSProperties;
  const p = skin.palette;
  const uiFont = userFont ?? fonts[skin.font];
  const titleFont = userFont ?? (skin.font === 'editorial' ? 'Georgia, "Noto Serif SC", "Microsoft YaHei", serif' : fonts[skin.font]);
  return { ...variables, colorScheme:skin.tone, '--base':p.base, '--shell':p.shell, '--panel':p.panel, '--input':p.input,
    '--raised':p.raised, '--line':p.line, '--line-highlight': 'color-mix(in srgb,' + p.line + ' 68%,' + p.muted + ')',
    '--text':p.text, '--muted':p.muted, '--body-muted':p.text, '--accent':p.accent, '--accent-ink':p.ink, '--accent-strong':p.accent,
    '--accent-soft':'color-mix(in srgb,' + p.accent + ' 15%,' + p.panel + ')', '--hover':'color-mix(in srgb,' + p.accent + ' 11%,' + p.raised + ')',
    '--view':p.input, '--studio-radius':skin.radius + 'px', '--skin-weight':skin.weight, '--skin-gradient':skin.gradient + '%',
    '--font-ui':uiFont, '--skin-title-font':titleFont,
    '--skin-shadow':skin.shadow === 'none' ? 'none' : skin.shadow === 'soft' ? '0 6px 16px #0002' : '0 8px 25px #0006',
  } as CSSProperties;
}
