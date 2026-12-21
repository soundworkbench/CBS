import type {
  McpToolActor,
  McpToolDefinition,
  McpToolProvider,
} from '../../../../workbench-shell/src/shared/server-registry';
import { planningRoles } from '../../shared/workbench';
import type { Query } from '../database';
import type { PlanningReferences } from '../ontology';
import type { Actor } from '../workbench/annual';
import { invokeTool, toolDefinitions } from './tools';

// 产品工作台持有细腰架构和产品目录的唯一编辑正本。
export const MCP_DOMAIN_COVERAGE_MANIFEST = {
  permanentlyForbidden: {
    write_architecture: 'MOVED_TO_PRODUCT_WORKBENCH_SSOT',
    write_catalog: 'MOVED_TO_PRODUCT_WORKBENCH_SSOT',
  },
} as const;

const allowedRoles = new Set<string>(planningRoles);

export function canAccessPlanningMcp(actor: McpToolActor): boolean {
  return Array.isArray(actor?.roles) && actor.roles.some((role) => typeof role === 'string' && allowedRoles.has(role));
}

type OwnerIdentity = Pick<Actor, 'unionId' | 'username'>;

export function createPlanningMcpProvider(query: Query, references?: PlanningReferences,
  ownerIdentity: (id: string) => Promise<OwnerIdentity> = async () => ({})): McpToolProvider {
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
      execute: async (args, { actor }) => {
        const identity = legacyName === 'planning_get_cells' && actor.roles.includes('planning_editor')
          ? await ownerIdentity(actor.userId) : {};
        return invokeTool(query, {
          ...identity, id: actor.userId, name: actor.displayName, roles: [...actor.roles],
        }, legacyName, args ?? {}, references);
      },
    };
  });

  return {
    domainId: 'planning',
    namespacePrefixes: ['plan_'],
    canAccess: canAccessPlanningMcp,
    tools,
  };
}
