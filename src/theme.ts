// Independent palette adaptations. See docs/appearance.md for inspiration.
export const skinNames = { dawn:'晨雾玫瑰', forest:'雨后松林', sand:'暖砂琥珀' } as const;
export type SkinId = keyof typeof skinNames;
const paletteKeys = ['base', 'shell', 'panel', 'input', 'raised', 'line', 'text', 'muted', 'accent', 'ink'] as const;
export type Palette = Record<typeof paletteKeys[number], string>;
export type Skin = {
  name: string; tone: 'dark' | 'light'; palette: Palette; radius: number; blur: number; panelOpacity: number;
  font: 'system' | 'yahei' | 'editorial'; weight: number; shadow: 'none' | 'soft' | 'deep'; gradient: number;
};

function pair(id:SkinId, colors:string, dark=false):Skin {
  const palette=Object.fromEntries(colors.split(' ').map((hex,i)=>[paletteKeys[i],'#'+hex])) as Palette;
  return {name:skinNames[id],tone:dark?'dark':'light',palette,radius:id==='dawn'?15:id==='forest'?12:9,
    blur:12,panelOpacity:96,font:'system',weight:620,shadow:'soft',gradient:6};
}
export const skins: Record<SkinId,Skin>={
  dawn:pair('dawn','f0e7e6 faf4ed fffaf6 fbf5f2 f4eae8 e1d3d3 352837 625465 a23e5f ffffff'),
  forest:pair('forest','e4e9df f7f8ef fcfdf7 f5f7ef eaf0e4 cfd9ca 25352e 46594c 32664d ffffff'),
  sand:pair('sand','eee5d5 fbf3df fffbf0 faf4e6 f4ebd8 ded0b5 3d3025 65503f 9a471d ffffff'),
};
export const nightSkins:Record<SkinId,Skin>={
  dawn:pair('dawn','171521 1f1d2e 242135 1c192a 322e43 454157 f2ecfc c2b9d6 f3a0ad 321525',true),
  forest:pair('forest','141d1c 1d2826 23302c 1a2421 303c36 415148 f0f2df bdcebc a7d5a4 152c1a',true),
  sand:pair('sand','1c1916 24201c 2c2824 211e19 38332d 50463b fbf1d6 d6c5ac ffaf66 381c0b',true),
};
function luminance(hex: string) {
  const rgb = [1, 3, 5].map(at => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
    .map(component => component <= .04045 ? component / 12.92 : ((component + .055) / 1.055) ** 2.4);
  return .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2];
}
export function contrast(a: string, b: string) {
  const values = [luminance(a), luminance(b)].sort((x,y) => y-x);
  return (values[0] + .05) / (values[1] + .05);
}
function bounded(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}
export function validateSkin(input: unknown): Skin {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('主题必须是 JSON 对象');
  const theme = input as Partial<Skin>;
  const allowed = ['name','tone','palette','radius','blur','panelOpacity','font','weight','shadow','gradient'];
  if (Object.keys(theme).some(key => !allowed.includes(key)) || typeof theme.name !== 'string' ||
      !theme.name.trim() || theme.name.length > 60 || !['light','dark'].includes(theme.tone ?? '') ||
      !theme.palette || Object.keys(theme.palette).some(key => !(paletteKeys as readonly string[]).includes(key)) ||
      !paletteKeys.every(key => typeof theme.palette![key] === 'string' && /^#[0-9a-f]{6}$/i.test(theme.palette![key])) ||
      !bounded(theme.radius, 5, 24) || !bounded(theme.blur, 0, 24) || !bounded(theme.panelOpacity, 88, 100) ||
      !bounded(theme.weight, 500, 750) || !bounded(theme.gradient, 0, 22) ||
      !['none','soft','deep'].includes(theme.shadow ?? '') || !['system','yahei','editorial'].includes(theme.font ?? '')) {
    throw new Error('主题参数超出安全白名单');
  }
  const palette = theme.palette;
  const blend = (fill: number) => '#' + [1,3,5].map(at =>
    Math.round(Number.parseInt(palette.panel.slice(at,at+2),16)*.88 + fill*.12).toString(16).padStart(2,'0')).join('');
  if ([blend(0),blend(255)].some(background => contrast(background,palette.muted) < 4.5 || contrast(background,palette.text) < 4.5) ||
      ['base','shell','panel','input','raised'].some(key =>
    contrast(palette[key as keyof Palette], palette.text) < 4.5 ||
    contrast(palette[key as keyof Palette], palette.muted) < 4.5) || contrast(palette.accent, palette.ink) < 4.5) {
    throw new Error('主题文字对比度不足，至少需要 4.5:1');
  }
  return structuredClone(theme) as Skin;
}
export interface SavedSkin { id: string; theme: Skin }
export interface ThemeLibrary { skins: SavedSkin[]; wallpapers: { id: string; name: string; url: string }[] }

