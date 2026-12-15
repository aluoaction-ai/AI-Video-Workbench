export type NetworkNode = { phase: 'ready'; ip: string; country: string; source: 'cloudflare' | 'ipapi' } | { phase: 'offline' | 'timeout' };

export type ToolEgressEntry = {
  id: 'codex' | 'antigravity' | 'gemini_web' | 'workbench';
  label: string;
  targetHint: string;
  phase: 'ready' | 'offline' | 'timeout';
  country?: string;
  ip?: string;
  nodeName?: string;
  latencyMs?: number;
  proxyUsed?: string;
  source: 'stabilizer+probe' | 'probe' | 'stabilizer';
};

export type MultiNetworkReport = {
  primary: NetworkNode;
  systemProxy: string;
  workbenchProxy: string;
  stabilizerActive: boolean;
  stabilizerPort?: string;
  tools: ToolEgressEntry[];
  checkedAt: number;
  splitDetected: boolean;
};

export function maskIp(ip: string) {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) {
    const parts = ip.split('.');
    return parts[0] + '.***.***.' + parts[3];
  }
  return ip.includes(':') ? (ip.split(':').find(Boolean) || 'IPv6') + ':••••' : '••••';
}
