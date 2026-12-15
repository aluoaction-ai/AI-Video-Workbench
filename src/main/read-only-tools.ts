import type { McpServer } from '../shared';
const readOnlyToolName = /^(?:list|get|search|inspect|diff|whoami|read|fetch|query|status|check|show|browse|view|describe|history)/i;
const writeToolName = /(?:create|update|delete|remove|import|upload|generate|batch_generate|connect|move|rename|arrange|enhance|ungroup|submit|write|edit|mutate|(?:^|_)(?:set|put|post|patch)_)/i;
export function isApprovedReadOnlyHistoryTool(tool: { name: string; annotations?: { readOnlyHint?: boolean } } | undefined, server: McpServer): boolean {
  if (!tool || writeToolName.test(tool.name)) return false;
  if ([server.mappings.asset?.tool, server.mappings.generate?.tool].includes(tool.name)) return false;
  if (tool.annotations?.readOnlyHint === false) return false;
  if (tool.annotations?.readOnlyHint === true) return true;
  return readOnlyToolName.test(tool.name);
}
