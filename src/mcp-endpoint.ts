import type { McpServer } from './shared';

export const dramaEndpoint = 'https://www.dramaly.com/canvas-agent/mcp';
export function dramaHost(url: string) {
  return /^https:\/\/(?:www\.dramaly\.(?:com|cn)|dz-ailab\.dzkjm\.cn)\/canvas-agent\/mcp\/?$/i.test(url);
}
// Reuse an ID only for a unique, known public endpoint. Never carry auth across origins.
export function matchingServer(list: McpServer[], url: string) {
  const exact = list.filter(entry => entry.transport !== 'stdio' && entry.url === url);
  const matches = exact.length || !dramaHost(url) ? exact : list.filter(entry =>
    entry.transport === 'streamable' && dramaHost(entry.url) && !Object.keys(entry.headers).length && !entry.oauth?.clientId);
  return matches.length === 1 ? matches[0] : undefined;
}
