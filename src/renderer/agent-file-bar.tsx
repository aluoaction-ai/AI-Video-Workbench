import { memo } from 'react';
import { FileText, Plus, X } from 'lucide-react';
import type { AgentFile } from '../shared';

export const AttachmentChip = memo(function AttachmentChip({ file, remove }: { file: AgentFile; remove: (id: string) => void }) {
  const size = file.bytes > 1024 * 1024 ? (file.bytes / 1024 / 1024).toFixed(1) + ' MiB' : Math.max(1, Math.round(file.bytes / 1024)) + ' KiB';
  return <div className="agent-file-chip" title={file.name + ' · ' + size}>
    {file.kind === 'image' && file.url ? <img src={file.url} alt="" loading="lazy" decoding="async"/> :
      <span className="agent-file-format"><FileText size={12}/> {file.name.split('.').at(-1)?.toUpperCase()}</span>}
    <span><strong>{file.name}</strong><small>{size}</small></span>
    <button type="button" className="icon-button" aria-label={'移除文件 ' + file.name} onClick={() => remove(file.id)}><X size={12}/></button>
  </div>;
});
export function FileBar({ files, pick, remove, disabled }: { files: AgentFile[]; pick: () => void; remove: (id: string) => void; disabled: boolean }) {
  return <div className="agent-files" aria-label="本轮附件">
    <button type="button" disabled={disabled} className="text-button" onClick={pick}><Plus size={14}/>添加图片/文档</button>
    <div className="agent-file-pills">{files.map(file => <AttachmentChip key={file.id} file={file} remove={remove}/>)}</div>
  </div>;
}
