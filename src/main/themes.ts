import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { appDataPath, managed, readJson, writeJson } from './portable';
import { objectPayload, openDialog, textPayload, type Handler } from './bridge';
import { mediaUrl } from './assets';
import { inspectLocalImage, storeImage } from './local-images';
import { parseOutput, routedText } from './engines';
import { skins, validateSkin, type SavedSkin, type ThemeLibrary } from '../theme';

const root = () => appDataPath('themes');
const wallpaperRoot = () => managed(root(), 'wallpapers');
const metadata = () => managed(root(), 'library.json');
type Library = { skins: SavedSkin[]; wallpapers: { id: string; name: string }[] };
const read = () => readJson<Library>(metadata(), {skins: [], wallpapers: []});
function write(value: Library) {
  fs.mkdirSync(root(), { recursive: true });
  writeJson(metadata(), value);
}
function view(): ThemeLibrary {
  const library = read();
  return { skins: library.skins, wallpapers: library.wallpapers.flatMap(item => {
    const file = managed(wallpaperRoot(), item.id);
    return fs.existsSync(file) ? [{ ...item, url: mediaUrl(file, wallpaperRoot()) }] : [];
  }) };
}
const imageFormats = ['png', 'jpg', 'webp', 'gif'];
const chooseImage = (title: string) => openDialog({ title, properties:['openFile'],
  filters:[{ name:'图片', extensions:['png','jpg','jpeg','webp','gif'] }] });
export const themeHandlers: Record<string, Handler> = {
  'theme:library': view,
  'theme:wallpaper': async file => {
    const picked = typeof file === 'string' && file ? file : await chooseImage('选择本地壁纸');
    if (!picked) return null;
    const library = read();
    if (library.wallpapers.length >= 20) throw new Error('壁纸库最多 20 张，可先移除一张');
    const source = inspectLocalImage(picked, imageFormats, 18 * 1024 * 1024, 32_000_000);
    const id = storeImage(wallpaperRoot(), source);
    try { write({ ...library, wallpapers:[...library.wallpapers, { id, name:source.name }] }); }
    catch (error) { fs.unlinkSync(managed(wallpaperRoot(), id)); throw error; }
    return { id, library: view() };
  },
  'theme:removeWallpaper': id => {
    const library = read(), key = textPayload(id);
    if (!library.wallpapers.some(item => item.id === key)) return view();
    write({ ...library, wallpapers:library.wallpapers.filter(item => item.id !== key) });
    const file = managed(wallpaperRoot(), key);
    if (fs.existsSync(file)) fs.unlinkSync(file);
    return view();
  },
  'theme:reference': () => chooseImage('选择一张风格参考图'),
  'theme:learn': async input => {
    const { route, description, image } = objectPayload<{route:string; description:string; image?:string}>(input);
    const text = typeof description === 'string' ? description.trim().slice(0,2500) : '';
    if (!text && !image) throw new Error('请填写风格描述或选择一张参考图');
    const source = image ? inspectLocalImage(textPayload(image), imageFormats, 10 * 1024 * 1024, 24_000_000) : undefined;
    const prompt = '根据用户描述和最多一张参考图，设计影视工作台配色。只输出一个 JSON 对象，严格按示例字段，无 CSS、无解释。' +
      '色值使用 #RRGGBB，文字和辅助文字在全部背景层对比度至少 4.5:1。radius 5–24，blur 0–24，panelOpacity 88–100，weight 500–750，gradient 0–22。' +
      'tone 只允许 light 或 dark，font 只允许 system、yahei、editorial，shadow 只允许 none、soft、deep。\n' +
      '白名单字段示例：' + JSON.stringify(skins.forest) + '\n风格描述：' + text;
    const answer = await routedText(textPayload(route), prompt, false, { images:source ? [
      { file:source.file, name:source.name, mime:source.format === 'jpg' ? 'image/jpeg' : 'image/' + source.format },
    ] : [] });
    return validateSkin(parseOutput(answer));
  },
  'theme:save': input => {
    const theme = validateSkin(input), library = read();
    if (library.skins.length >= 30) throw new Error('自定义主题库最多保存 30 套');
    const id = randomUUID();
    write({ ...library, skins:[...library.skins, { id, theme }] });
    return { id, library: view() };
  },
};
