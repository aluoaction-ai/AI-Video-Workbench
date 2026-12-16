import { Fragment, memo, useMemo } from 'react';
import { Film, Headphones, Image as ImageIcon } from 'lucide-react';
import type { Asset } from '../shared';

const extTail = /\.(?:png|jpe?g|webp|gif|bmp|avif|wav|mp3|aac|m4a|ogg|flac|mp4|m4v|mov|webm|mkv|ogv)$/i;
const cleanMention = (raw: string) => raw.trim().replace(extTail, '').trim();
const strictKey = (raw: string) => cleanMention(raw).normalize('NFKC').toLowerCase();
const looseKey = (raw: string) => strictKey(raw).replace(/[·•.\-_\s/\\]+/g, '');
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Matches `@[assetName]` (with optional surrounding backticks) and optional trailing extension
const BRACKET_PATTERN = '`?@\\[([^\\[\\]\\r\\n]{1,120})\\](?:\\.(?:png|jpe?g|webp|gif|bmp|avif|wav|mp3|aac|m4a|flac|mp4|m4v|webm|mov|mkv|ogv))?`?';

function buildMentionRegex(assets?: Asset[]): RegExp {
  const names = [...new Set((assets ?? []).map(a => cleanMention(a.name)).filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  if (!names.length) return new RegExp(BRACKET_PATTERN, 'gi');
  // Match either `@[anything]` OR bare `@KnownAssetName` (with optional legacy extension)
  const bareAlt = names.map(escapeRegex).join('|');
  return new RegExp(
    BRACKET_PATTERN + '|`?@(' + bareAlt + ')(?:\\.(?:png|jpe?g|webp|gif|bmp|avif|wav|mp3|aac|m4a|flac|mp4|m4v|webm|mov|mkv|ogv))?`?',
    'gi',
  );
}

export function hasAssetMentions(text: string, assets?: Asset[]): boolean {
  if (!text || !text.includes('@')) return false;
  return buildMentionRegex(assets).test(text);
}

export function extractMentionedAssets(text: string, assets?: Asset[], selectedPaths?: string[]): { label: string; asset?: Asset; isAudio: boolean }[] {
  if (!text || !text.includes('@')) return [];
  const strict = new Map<string, Asset>();
  const loose = new Map<string, Asset>();
  for (const a of assets ?? []) {
    const sk = strictKey(a.name);
    const lk = looseKey(a.name);
    if (sk && !strict.has(sk)) strict.set(sk, a);
    if (lk && !loose.has(lk)) loose.set(lk, a);
  }
  const imgs: Asset[] = [];
  const auds: Asset[] = [], vids: Asset[] = [];
  if (selectedPaths?.length && assets?.length) {
    const byPath = new Map(assets.map(a => [a.path, a]));
    for (const p of selectedPaths) {
      const hit = byPath.get(p);
      if (!hit || hit.kind === 'note') continue;
      if (hit.kind === 'audio') auds.push(hit);
      else (hit.kind==='video'?vids:imgs).push(hit);
    }
  }
  const out: { label: string; asset?: Asset; isAudio: boolean }[] = [];
  const seen = new Set<string>();
  const rx = buildMentionRegex(assets);
  let m: RegExpExecArray | null;
  while ((m = rx.exec(text)) !== null) {
    const display = cleanMention(m[1] ?? m[2] ?? '');
    if (!display) continue;
    let asset: Asset | undefined = strict.get(strictKey(display)) ?? loose.get(looseKey(display));
    if (!asset) {
      const imgIdx = /^图片\s*(\d+)$/i.exec(display);
      const vidIdx = /^视频\s*(\d+)$/i.exec(display), audIdx = /^音频\s*(\d+)$/i.exec(display);
      if (imgIdx) asset = imgs[Number(imgIdx[1]) - 1];
      else if (vidIdx) asset = vids[Number(vidIdx[1])-1];
      else if (audIdx) asset = auds[Number(audIdx[1]) - 1];
    }
    const dedupeKey = asset?.path ?? strictKey(display);
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const isAudio = asset ? asset.kind === 'audio' : /音色|配音|声线|音频|voice|audio/i.test(display);
    out.push({ label: asset ? asset.name : display, asset, isAudio });
  }
  return out;
}

export const PromptRichView = memo(function PromptRichView({
  text,
  assets,
  selectedPaths,
  className,
  onClick,
  title,
}: {
  text: string;
  assets?: Asset[];
  selectedPaths?: string[];
  className?: string;
  onClick?: () => void;
  title?: string;
}) {
  const { byStrict, byLoose, orderedImages, orderedAudios, orderedVideos, mentionRe } = useMemo(() => {
    const strict = new Map<string, Asset>();
    const loose = new Map<string, Asset>();
    for (const a of assets ?? []) {
      const sk = strictKey(a.name);
      const lk = looseKey(a.name);
      if (sk && !strict.has(sk)) strict.set(sk, a);
      if (lk && !loose.has(lk)) loose.set(lk, a);
    }
    const imgs: Asset[] = [];
    const auds: Asset[] = [], vids: Asset[] = [];
    if (selectedPaths?.length && assets?.length) {
      const byPath = new Map(assets.map(a => [a.path, a]));
      for (const p of selectedPaths) {
        const hit = byPath.get(p);
        if (!hit || hit.kind === 'note') continue;
        if (hit.kind === 'audio') auds.push(hit);
        else (hit.kind==='video'?vids:imgs).push(hit);
      }
    }
    return { byStrict: strict, byLoose: loose, orderedImages: imgs, orderedAudios: auds, orderedVideos: vids, mentionRe: buildMentionRegex(assets) };
  }, [assets, selectedPaths]);

  const nodes = useMemo(() => {
    const parts: React.ReactNode[] = [];
    mentionRe.lastIndex = 0;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    let keyIdx = 0;
    while ((match = mentionRe.exec(text)) !== null) {
      if (match.index > lastIndex) {
        parts.push(<Fragment key={'t' + keyIdx++}>{text.slice(lastIndex, match.index)}</Fragment>);
      }
      const rawInner = match[1] ?? match[2] ?? '';
      const display = cleanMention(rawInner);
      let asset: Asset | undefined = byStrict.get(strictKey(display)) ?? byLoose.get(looseKey(display));
      if (!asset) {
        const imgIdx = /^图片\s*(\d+)$/i.exec(display);
        const vidIdx = /^视频\s*(\d+)$/i.exec(display), audIdx = /^音频\s*(\d+)$/i.exec(display);
        if (imgIdx) asset = orderedImages[Number(imgIdx[1]) - 1];
        else if (vidIdx) asset = orderedVideos[Number(vidIdx[1])-1];
        else if (audIdx) asset = orderedAudios[Number(audIdx[1]) - 1];
      }
      const isAudio = asset ? asset.kind === 'audio' : /音色|配音|声线|音频|voice|audio/i.test(display);
      parts.push(
        <span
          key={'m' + keyIdx++}
          className={'inline-asset-chip ' + (asset ? (isAudio ? 'is-audio' : 'is-image') : (isAudio ? 'is-audio is-missing' : 'is-missing'))}
          title={asset ? asset.name + '（' + asset.path + '）' : '未在当前本集资产库中找到：' + display}
        >
          {asset && asset.kind === 'image' && (asset.thumb || asset.url) ? (
            <img className="inline-chip-thumb" src={asset.thumb ?? asset.url} alt="" loading="lazy"/>
          ) : isAudio ? (
            <span className="inline-chip-glyph"><Headphones size={12}/></span>
          ) : (
            <span className="inline-chip-glyph">{asset?.kind==='video'?<Film size={12}/>:<ImageIcon size={12}/>}</span>
          )}
          <span className="inline-chip-name">{asset ? asset.name : display}</span>
        </span>
      );
      lastIndex = match.index + match[0].length;
    }
    if (lastIndex < text.length) {
      parts.push(<Fragment key={'t' + keyIdx++}>{text.slice(lastIndex)}</Fragment>);
    }
    return parts;
  }, [text, byStrict, byLoose, orderedImages, orderedAudios, orderedVideos, mentionRe]);

  return (
    <div className={'prompt-rich-view ' + (className ?? '')} onClick={onClick} title={title}>
      {nodes}
    </div>
  );
});
