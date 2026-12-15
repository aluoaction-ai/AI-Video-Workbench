import type { Effort, IdentificationReview, Job, JobEngine } from '../shared';
import { jobsRoot, managed, readJson, writeJson } from './portable';

export type TaskSelection = { engine:JobEngine; model:string; effort:Effort|undefined };
export type StoredIdentification = { job:Job; selection:TaskSelection; review?:IdentificationReview };
const file = () => managed(jobsRoot,'identifications.json');
let cache: Map<string,StoredIdentification> | undefined;
function records() {
  if (cache) return cache;
  const restored = readJson<StoredIdentification[]>(file(),[]);
  const staged = new Map<string,StoredIdentification>();
  let interrupted=false;
  for (const row of restored) {
    const job=row?.job;
    if (!job || job.spec?.action!=='identify' || !/^[a-f0-9-]{36}$/.test(job.id)) continue;
    if (job.state==='queued'||job.state==='running') {
      interrupted=true;
      Object.assign(job,{state:'cancelled',detail:'上次工作台退出时识别中断，可以继续重新运行',endedAt:Date.now()});
    }
    staged.set(job.id,row);
  }
  if (interrupted) writeJson(file(),[...staged.values()]);
  cache=staged;
  return staged;
}
export const savedIdentifications = () => [...records().values()];
export const savedIdentification = (id:string) => records().get(id);
export function checkIdentificationSpace() {
  if (savedIdentifications().filter(({job})=>['queued','running','review'].includes(job.state)).length>=40) {
    throw new Error('识别待办已满，请先应用或放弃已有结果');
  }
}
export function saveIdentification(job:Job,selection:TaskSelection,review?:IdentificationReview) {
  const next=new Map(records());
  const {preview:_preview,output:_output,project:_project,partial:_partial,...record}=job;
  next.set(job.id,{job:structuredClone(record),selection,review});
  if (next.size>60) for (const [id,item] of next) {
    if (id!==job.id && !['queued','running','review'].includes(item.job.state)) next.delete(id);
    if (next.size<=60) break;
  }
  writeJson(file(),[...next.values()]);
  cache=next;
}
