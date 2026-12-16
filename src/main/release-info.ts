type Release = { tag_name?:string; draft?:boolean; prerelease?:boolean; assets?:{name?:string}[] };
export function releaseInfo(data:unknown, installed:string, reset=false) {
  if(!Array.isArray(data)) throw Error('GitHub 未返回发行列表');
  const releases = (data as Release[]).flatMap(item => {
    const tag = item?.tag_name;
    if (!tag || item.draft || !Array.isArray(item.assets)) return [];
    const match = /^v?(\d{1,8}\.\d{1,8}\.\d{1,8})(-hotfix\.\d+)?$/.exec(tag);
    if (!match) return [];
    // Tags from the pre-1.0 rollout remain downloadable for rollback only.
    if(reset && /^2\.3\.(?:[5-9]|10)$/.test(match[1]))return [];
    const has=(name:string)=>item.assets!.some(a=>a.name===name);
    const setup = !item.prerelease && !match[2] && has('latest.yml') && item.assets.some(a=>a.name?.endsWith('.exe'));
    // Explicit ASAR-only maintenance releases are manual. Never install a prerelease as NSIS.
    if ((item.prerelease || match[2]) && !(match[2] && has('app.asar'))) return [];
    return [{version:match[1], tag, manual:!setup}];
  });
  function compare(a:string,b:string) {
    const left=a.split('.').map(Number),right=b.split('.').map(Number);
    return left[0]-right[0]||left[1]-right[1]||left[2]-right[2];
  }
  const newest=releases.sort((a,b)=>compare(b.version,a.version)||Number(a.manual)-Number(b.manual))[0];
  if (!newest) throw Error('未找到可核验的 GitHub 发行版本');
  return {...newest, newer:compare(newest.version,installed)>0};
}
