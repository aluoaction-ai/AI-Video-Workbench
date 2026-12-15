import type { UsageWindow } from './shared';

export function quotaRemaining(window?:UsageWindow,now=Date.now()) {
  if(window?.reset && window.reset<=now)return null;
  return window?.remaining==null?null:Math.max(0,Math.min(100,window.remaining));
}
export function quotaWindowLabel(value?:UsageWindow,now=Date.now()) {
  if(!value?.reset)return '重置时间未公开';
  const ms=value.reset-now;
  if(ms<=0)return '窗口已到期待刷新';
  const minutes=Math.ceil(ms/60_000),days=Math.floor(minutes/1440),hours=Math.floor(minutes%1440/60);
  return [days?days+'天':'',hours?hours+'小时':'',minutes%60?minutes%60+'分':''].filter(Boolean).join(' ')+' 后重置';
}
