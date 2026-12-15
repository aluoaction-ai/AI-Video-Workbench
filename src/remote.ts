export type RemoteRow = { id:string; title:string; state:string; prompt?:string; video?:boolean; image?:boolean; thumbUrl?:string };
export type RemotePage = { rows:RemoteRow[]; next:string };
export type PreviewKind = 'video'|'image';

