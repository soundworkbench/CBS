import {
  serverMcpRegistry, type McpToolActor, type McpToolDefinition, type McpToolProvider,
} from '../../../../workbench-shell/src/shared/server-registry';
import { isCrmRole } from '../../shared/roles';
import { partnerTools } from '../workpartner-mcp';
import type { PartnerService } from '../workpartner-service';
import {
  CRM_MCP_READ_ACTIONS, CRM_MCP_READ_POLICY, CRM_MCP_READ_TOOL_NAMES, createMcpPolicyRuntime,
  McpReadError, type CrmMcpReadToolName, type McpRuntimeDeps,
} from './mcp-policy';
import { createReadonlyTools } from './readonly-tools';

export {
  CRM_MCP_READ_ACTIONS, CRM_MCP_READ_POLICY, CRM_MCP_READ_TOOL_NAMES, createMcpPolicyRuntime, McpReadError,
};

export interface CrmMcpDeps extends McpRuntimeDeps {
  partner?: PartnerService;
}

export function createCrmMcpProvider(deps: CrmMcpDeps): McpToolProvider {
  const runtime = createMcpPolicyRuntime(deps);
  const readonlyTools = createReadonlyTools(deps, runtime);
  const writeTools = deps.partner ? partnerTools(deps.partner) : [];

  const seen = new Set<string>();
  for (const tool of [...readonlyTools, ...writeTools]) {
    for (const name of [tool.name, ...(tool.legacyAliases ?? [])]) {
      if (seen.has(name)) throw new Error('Duplicate CRM MCP tool registration: ' + name);
      seen.add(name);
    }
  }

  return {
    domainId: 'crm',
    namespacePrefixes: ['crm_'],
    canAccess: actor => Array.isArray(actor?.roles) && actor.roles.some(isCrmRole),
    tools: [...readonlyTools, ...writeTools],
  };
}

export function registerCrmMcp(app: { resourceManager: object }, deps: CrmMcpDeps): () => void {
  return serverMcpRegistry(app).register(createCrmMcpProvider(deps));
}

export async function discoverCrmMcpTools(
  deps: CrmMcpDeps,
  actor: McpToolActor,
): Promise<McpToolDefinition[]> {
  const runtime = createMcpPolicyRuntime(deps);
  const tools = createReadonlyTools(deps, runtime);
  const allowed: McpToolDefinition[] = [];
  for (const tool of tools) {
    if (await runtime.canDiscoverTool(tool.name as CrmMcpReadToolName, actor)) {
      allowed.push(tool);
    }
  }
  return allowed;
}
