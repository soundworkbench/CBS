import {
  canPerformPolicyAction, rbacPolicies, type RbacPolicies,
} from '../../../../workbench-shell/src/shared/platform-config';
import { planningApproverRoles, planningRoles } from '../../shared/workbench';
import type { Query } from '../database';

const domain = 'planning';
const writers = ['root', 'planning_admin', 'planning_editor'];

export type PlanningPolicyAction = 'read' | 'write' | 'review.submit' | 'review.approve' | 'review.reopen' |
  'export' | 'mcp.read' | 'mcp.write';

const defaults: Record<PlanningPolicyAction, { allowedRoles: string[]; mcpTier?: 'read' | 'controlled_write' }> = {
  read: { allowedRoles: planningRoles },
  write: { allowedRoles: writers },
  'review.submit': { allowedRoles: writers },
  'review.approve': { allowedRoles: planningApproverRoles },
  'review.reopen': { allowedRoles: planningApproverRoles },
  export: { allowedRoles: planningRoles },
  'mcp.read': { allowedRoles: planningRoles, mcpTier: 'read' },
  'mcp.write': { allowedRoles: ['root', 'planning_admin', 'planning_approver', 'planning_editor'], mcpTier: 'controlled_write' },
};

export const DEFAULT_PLANNING_RBAC_POLICIES: RbacPolicies = rbacPolicies.parse({
  rules: Object.entries(defaults).map(([action, rule]) => ({ domain, action, ...rule })),
});

function missingTable(error: unknown) {
  const { code, original } = (error ?? {}) as { code?: unknown; original?: { code?: unknown } };
  return code === '42P01' || original?.code === '42P01';
}

async function storedPolicies(query: Query): Promise<unknown> {
  try {
    // Writes check policies in a transaction, where selecting from a missing table would abort every later statement.
    const [table] = await query<{ present: boolean }>("SELECT to_regclass('wb_platform_configs') IS NOT NULL AS present");
    if (!table?.present) return;
    const [row] = await query<{ payload: unknown }>(
      "SELECT payload FROM wb_platform_configs WHERE namespace = 'platform' AND module = 'rbac_policies'");
    return row?.payload;
  } catch (error) {
    // Any other failure must not reopen access that a stored rule may have closed.
    if (missingTable(error)) return;
    throw error;
  }
}

/** Planning rules only. A stored rule replaces the default for its action, even when it allows no role. */
export async function readPlanningRbacPolicies(query: Query): Promise<RbacPolicies> {
  const parsed = rbacPolicies.safeParse(await storedPolicies(query));
  if (!parsed.success) return DEFAULT_PLANNING_RBAC_POLICIES;
  const stored = parsed.data.rules.filter(rule => rule.domain === domain);
  const configured = new Set(stored.map(({ action }) => action));
  return { rules: [...stored, ...DEFAULT_PLANNING_RBAC_POLICIES.rules.filter(({ action }) => !configured.has(action))] };
}

export function canPlanningAction(roles: readonly string[], policies: RbacPolicies, action: PlanningPolicyAction) {
  // The shared check rejects the whole actor over one unrelated legacy role name, so pass only roles the rules name.
  const named = new Set(policies.rules.flatMap(({ allowedRoles }) => allowedRoles));
  return canPerformPolicyAction([...new Set(roles)].filter(role => named.has(role)), policies, domain, action);
}

/** Global administrators skip unit ownership, but only after the policy allows the action. */
export function isPlanningAdmin(roles: readonly string[]) {
  return roles.some(role => role === 'root' || role === 'planning_admin');
}
