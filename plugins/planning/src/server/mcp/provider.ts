import type {
  McpToolActor,
  McpToolDefinition,
  McpToolProvider,
} from '../../../../workbench-shell/src/shared/server-registry';
import { planningRoles } from '../../shared/workbench';
import type { Query } from '../database';
import type { PlanningReferences } from '../ontology';
import { invokeTool, toolDefinitions } from './tools';

const allowedRoles = new Set<string>(planningRoles);

export function canAccessPlanningMcp(actor: McpToolActor): boolean {
  return Array.isArray(actor?.roles) && actor.roles.some((role) => typeof role === 'string' && allowedRoles.has(role));
}

export function createPlanningMcpProvider(query: Query, references?: PlanningReferences): McpToolProvider {
  const tools: McpToolDefinition[] = toolDefinitions.map((definition) => {
    const legacyName = definition.name;
    const name = legacyName.replace(/^planning_/, 'plan_');
    return {
      name,
      legacyAliases: [legacyName],
      title: definition.title,
      description: definition.description,
      tier: 'read',
      inputSchema: definition.inputSchema as Record<string, unknown>,
      execute: (args, { actor }) => invokeTool(
        query,
        { credentialId: actor.keyId, unionId: actor.userId },
        legacyName,
        args ?? {},
        references,
      ),
    };
  });

  return {
    domainId: 'planning',
    namespacePrefixes: ['plan_'],
    canAccess: canAccessPlanningMcp,
    tools,
  };
}
