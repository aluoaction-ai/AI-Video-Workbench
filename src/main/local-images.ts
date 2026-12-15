import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { managed } from './portable';
import { checkedAbsolutePath } from './project-paths';

export function inspectLocalImage(value: string, formats: string[], bytes: number, pixels: number) {
  const file = checkedAbsolutePath(value);
  const stats = fs.statSync(file);
  if (!stats.isFile() || stats.size <= 20 || stats.size > bytes) throw new Error('所选图片无效或超过大小限制');
  const content = fs.readFileSync(file);
  let format = '', width = 0, height = 0;
  if (content.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && content.length >= 24) {
    format = 'png'; width = content.readUInt32BE(16); height = content.readUInt32BE(20);
  } else if (/^GIF8[79]a$/.test(content.toString('ascii',0,6))) {
    format = 'gif'; width = content.readUInt16LE(6); height = content.readUInt16LE(8);
  } else if (content.toString('ascii',0,4) === 'RIFF' && content.toString('ascii',8,12) === 'WEBP' && content.length >= 30) {
    format = 'webp';
    const kind = content.toString('ascii',12,16);
    if (kind === 'VP8X') { width = content.readUIntLE(24,3) + 1; height = content.readUIntLE(27,3) + 1; }
    if (kind === 'VP8 ') { width = content.readUInt16LE(26) & 0x3fff; height = content.readUInt16LE(28) & 0x3fff; }
    if (kind === 'VP8L') { const bits = content.readUInt32LE(21); width = (bits & 0x3fff) + 1; height = ((bits >>> 14) & 0x3fff) + 1; }
  } else if (content[0] === 255 && content[1] === 216) {
    format = 'jpg';
    for (let index = 2; index + 9 < content.length;) {
      if (content[index] !== 255) break;
      const marker = content[index + 1];
      if (marker === 255) { index++; continue; }
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
        height = content.readUInt16BE(index+5); width = content.readUInt16BE(index+7); break;
      }
      const size = content.readUInt16BE(index+2);
      if (size < 2 || marker === 0xda) break;
      index += size + 2;
    }
  }
  if (!formats.includes(format) || !width || !height || Math.max(width,height) > 12000 || width * height > pixels) {
    throw new Error('图片格式、像素尺寸或文件内容不符合要求');
  }
  return { file, format, content, name: path.basename(file, path.extname(file)).slice(0,80) };
}
export function storeImage(root: string, image: ReturnType<typeof inspectLocalImage>) {
  fs.mkdirSync(root, { recursive: true });
  const id = randomUUID() + '.' + image.format;
  fs.writeFileSync(managed(root, id), image.content, { flag: 'wx' });
  return id;
}

