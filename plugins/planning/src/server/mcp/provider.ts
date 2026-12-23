import type {
  McpToolActor,
  McpToolDefinition,
  McpToolProvider,
} from '../../../../workbench-shell/src/shared/server-registry';
import { planningApproverRoles, planningRoles } from '../../shared/workbench';
import type { Database } from '../database';
import type { PlanningReferences } from '../ontology';
import { canPlanningAction, readPlanningRbacPolicies } from '../workbench/access-policy';
import type { Actor } from '../workbench/annual';
import { McpFault } from './errors';
import { invokeTool, invokeWrite, toolDefinitions } from './tools';

// 产品工作台持有细腰架构和产品目录的唯一编辑正本。
export const MCP_DOMAIN_COVERAGE_MANIFEST = {
  domains: {
    annual: ['plan_write_cells', 'plan_submit_draft'],
  },
  permanentlyForbidden: {
    write_architecture: 'MOVED_TO_PRODUCT_WORKBENCH_SSOT',
    write_catalog: 'MOVED_TO_PRODUCT_WORKBENCH_SSOT',
  },
} as const;

// Tool listing is synchronous and uses the default roles. Each call also checks the stored policy.
const allowedRoles = new Set<string>(planningRoles);
const writeRoles = new Set(['planning_editor', ...planningApproverRoles]);
const canWrite = (actor: McpToolActor) => actor.roles.some(role => writeRoles.has(role));

export function canAccessPlanningMcp(actor: McpToolActor): boolean {
  return Array.isArray(actor?.roles) && actor.roles.some((role) => typeof role === 'string' && allowedRoles.has(role));
}

type OwnerIdentity = Pick<Actor, 'unionId' | 'username'>;

export function createPlanningMcpProvider(db: Database, references?: PlanningReferences,
  ownerIdentity: (id: string) => Promise<OwnerIdentity> = async () => ({})): McpToolProvider {
  const tools: McpToolDefinition[] = toolDefinitions.map((definition) => {
    const legacyName = definition.name;
    const name = legacyName.replace(/^planning_/, 'plan_');
    const write = !definition.annotations.readOnlyHint;
    return {
      name,
      legacyAliases: [legacyName],
      title: definition.title,
      description: definition.description,
      tier: write ? 'controlled_write' : 'read',
      canAccess: write ? canWrite : undefined,
      inputSchema: definition.inputSchema as Record<string, unknown>,
      execute: async (args, { actor }) => {
        const policies = await readPlanningRbacPolicies(db.query);
        if (!canPlanningAction(actor.roles, policies, write ? 'mcp.write' : 'mcp.read')) {
          throw new McpFault('FORBIDDEN', '无此规划工具的调用权限', 403);
        }
        const identity = write || (legacyName === 'planning_get_cells' && canPlanningAction(actor.roles, policies, 'write'))
          ? await ownerIdentity(actor.userId) : {};
        const caller = { ...identity, id: actor.userId, name: actor.displayName, roles: [...actor.roles] };
        return write ? invokeWrite(db, caller, legacyName, args)
          : invokeTool(db.query, caller, legacyName, args ?? {}, references);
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
