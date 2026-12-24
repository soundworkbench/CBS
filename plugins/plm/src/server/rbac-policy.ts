import { AsyncLocalStorage } from 'node:async_hooks';
import type { Database } from '@nocobase/database';
import {
  canPerformPolicyAction, rbacPolicies, type RbacPolicies,
} from '../../../workbench-shell/src/shared/platform-config';
import { WORKBENCH_WRITE_ALLOWED_ROLES } from '../shared/access-control/roles';

export const PLM_POLICY_DOMAIN = 'plm';

const importers = ['root', 'admin', 'rd_admin', 'rd_builder', 'rd_pmo', 'quality_admin', 'plm_admin'];
const approvers = [
  'root', 'admin', 'rd_admin', 'rd_builder', 'rd_pmo', 'pmo', 'pdt_manager', 'lpdt', 'plm_admin', 'plm_engineer', 'qa_lead',
];
const qmsWriters = [...WORKBENCH_WRITE_ALLOWED_ROLES, 'qms_admin', 'qms_qa_mgr', 'qms_qe', 'qms_sqe'];

/**
 * Default roles for every configurable PLM action. A stored platform/rbac_policies rule with
 * domain "plm" and the same action replaces the default list, even when it allows no role.
 */
const defaults = {
  // Deliberately excludes root, PMO and PLM administrators.
  'access.manage': ['rd_builder', 'admin'],
  'hub.summary': [
    ...WORKBENCH_WRITE_ALLOWED_ROLES, 'rd_viewer', 'pmo',
    'hub_admin', 'hub_viewer', 'biz_exec', 'executive', 'planning_admin', 'planning_approver',
  ],
  'capacity.write': ['rd_builder', 'admin', 'pmo', 'rd_pmo'],
  'cbb-trl.write': ['rd_builder', 'admin', 'pmo', 'plm_admin'],
  'cbb-tag.write': [
    'root', 'admin', 'rd_admin', 'rd_manager', 'rd_engineer', 'rd_builder', 'rd_pmo', 'rd_member',
    'plm_admin', 'plm_engineer', 'pdt_manager',
  ],
  'collab.scan': ['rd_pmo', 'rd_builder', 'admin', 'root'],
  'collab.comment-delete': ['rd_builder', 'admin', 'root'],
  // Includes the live Feishu OIDC roles rd_builder and rd_member.
  'defect.sync': [
    'root', 'admin', 'rd_admin', 'rd_builder', 'rd_member', 'rd_pmo', 'pmo', 'pdt_manager', 'lpdt',
    'rd_engineer', 'hw_engineer', 'me_engineer', 'sw_engineer', 'qa_lead', 'quality_engineer',
    'plm_engineer', 'plm_admin',
  ],
  'feishu.dispatch': approvers,
  'plm.approve': [...approvers, 'ccb_reviewer'],
  'ecr.review': [
    'root', 'admin', 'rd_admin', 'plm_admin', 'rd_builder', 'pdt_manager', 'rd_pm',
    'ccb_reviewer', 'plm_reviewer', 'rd_engineer',
  ],
  'vault.read': [...WORKBENCH_WRITE_ALLOWED_ROLES, 'rd_viewer', 'pmo', 'mcp_readonly'],
  'vault.quality-signoff': ['root', 'admin', 'rd_admin', 'rd_builder', 'qa_lead', 'quality_admin'],
  'vault.posture': ['rd_builder', 'doc_control', 'plm_admin'],
  'ipd.read': [
    'rd_viewer', 'rd_member', 'rd_pmo', 'rd_builder', 'rd_admin', 'rd_engineer', 'rd_manager', 'rd_pm',
    'pdt_manager', 'plm_admin', 'plm_engineer', 'doc_control', 'qa_lead', 'quality_admin', 'admin', 'root',
  ],
  'ipd.write': ['rd_member', 'rd_pmo', 'rd_builder', 'admin', 'root'],
  'ipd.admin': ['root', 'admin', 'rd_admin'],
  'ipd.node-write': [...WORKBENCH_WRITE_ALLOWED_ROLES, 'rd_line_owner'],
  'ipd.card-send': [
    'root', 'admin', 'rd_admin', 'rd_builder', 'rd_pmo', 'rd_line_owner', 'pmo', 'pdt_manager', 'lpdt',
  ],
  'ipd.review-policy': ['root', 'admin', 'rd_admin', 'rd_builder', 'rd_pmo', 'pmo', 'PMO'],
  'mcp.admin': ['root', 'admin', 'rd_admin', 'rd_builder'],
  'part-selector.read': ['rd_builder', 'rd_pmo', 'plm_admin', 'admin', 'rd_member', 'rd_viewer'],
  'part-selector.write': ['rd_builder', 'rd_pmo', 'plm_admin', 'admin'],
  'qms.read': [
    ...WORKBENCH_WRITE_ALLOWED_ROLES, 'rd_viewer', 'pmo', 'mcp_readonly',
    'qms_admin', 'qms_qa_mgr', 'qms_qe', 'qms_sqe', 'qms_doc_ctrl', 'qms_viewer',
  ],
  'qms.capa-ecr': qmsWriters,
  'insights.reconcile': [
    'root', 'admin', 'rd_admin', 'pmo', 'rd_pmo', 'planning_lead', 'rd_lead', 'rd_meegle_sync',
  ],
  'quality.cert-import': [...importers, 'qa_lead', 'compliance_admin'],
  'quality.avl-import': [...importers, 'procurement_admin', 'avl_admin'],
  'sunset.manage': ['root', 'admin', 'rd_admin', 'rd_builder', 'rd_pmo', 'pmo'],
} satisfies Record<string, readonly string[]>;

export type PlmPolicyAction = keyof typeof defaults;

export const DEFAULT_PLM_RBAC_POLICIES: RbacPolicies = rbacPolicies.parse({
  rules: Object.entries(defaults).map(([action, roles]) =>
    ({ domain: PLM_POLICY_DOMAIN, action, allowedRoles: [...new Set<string>(roles)] })),
});

/**
 * Safety boundaries that configuration must not change: host role protection, guest detection,
 * and gate decisions made by project titles, which platform rules cannot name.
 */
const fixed = {
  protectedHost: ['root', 'admin'],
  guest: ['guest', 'anonymous', 'public'],
  neverWrite: ['guest', 'anonymous', 'rd_viewer'],
  gateApprover: ['PMO', 'PDT经理', 'LPDT', 'TR评审专家'],
  nodePrivileged: ['PMO', 'PDT经理', 'LPDT', 'TR评审专家', '项目经理'],
  // The MCP tool catalog is static. Its own role policy module narrows access per tool group.
  mcpReviewEvent: ['rd_ipd_agent', 'rd_line_owner', 'rd_pmo', 'rd_admin', 'admin', 'root'],
};

export const fixedRoles = (name: keyof typeof fixed): ReadonlySet<string> => new Set(fixed[name]);

/** Default list only. Authorization must use policyAllows or policyRoles, which apply stored rules. */
export function defaultPolicyRoles(action: PlmPolicyAction): readonly string[] {
  return DEFAULT_PLM_RBAC_POLICIES.rules.find(rule => rule.action === action)!.allowedRoles;
}

function isMissingTable(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== 'object' || depth > 3) return false;
  const { code, message, parent, original } = error as Record<string, unknown>;
  return code === '42P01' || /no such table: (?:main\.)?wb_platform_configs\b/i.test(String(message)) ||
    isMissingTable(parent, depth + 1) || isMissingTable(original, depth + 1);
}

/**
 * Without a shell table or a stored row the defaults apply. An unreadable or invalid policy denies
 * every configurable action, because the defaults could restore access that a stored rule removed.
 * Call this outside a transaction: a missing table would abort it on PostgreSQL.
 */
export async function readPlmRbacPolicies(db: Database): Promise<RbacPolicies> {
  if (typeof db?.sequelize?.query !== 'function') return DEFAULT_PLM_RBAC_POLICIES;
  try {
    const result: unknown = await db.sequelize.query(
      "SELECT payload FROM wb_platform_configs WHERE namespace = 'platform' AND module = 'rbac_policies'");
    if (!Array.isArray(result)) return { rules: [] };
    const rows: unknown[] = Array.isArray(result[0]) ? result[0] : result;
    if (!rows.length) return DEFAULT_PLM_RBAC_POLICIES;
    const { payload } = rows[0] as { payload?: unknown };
    const { rules } = rbacPolicies.parse(typeof payload === 'string' ? JSON.parse(payload) : payload);
    const stored = rules.filter(rule => rule.domain === PLM_POLICY_DOMAIN && Object.hasOwn(defaults, rule.action));
    if (!stored.length) return DEFAULT_PLM_RBAC_POLICIES;
    const configured = new Set(stored.map(rule => rule.action));
    return { rules: [...stored, ...DEFAULT_PLM_RBAC_POLICIES.rules.filter(rule => !configured.has(rule.action))] };
  } catch (error) {
    return isMissingTable(error) ? DEFAULT_PLM_RBAC_POLICIES : { rules: [] };
  }
}

const active = new AsyncLocalStorage<RbacPolicies>();

/** Runs one request with the policy read at its start, so every check in it sees the same rules. */
export async function withPlmPolicy<T>(db: Database, run: () => T | Promise<T>): Promise<T> {
  if (active.getStore()) return run();
  return active.run(await readPlmRbacPolicies(db), run);
}

const ruleFor = (action: PlmPolicyAction) =>
  (active.getStore() ?? DEFAULT_PLM_RBAC_POLICIES).rules.find(rule => rule.action === action);

/** Roles currently allowed to perform the action. Empty when the policy could not be read. */
export function policyRoles(action: PlmPolicyAction): readonly string[] {
  return ruleFor(action)?.allowedRoles ?? [];
}

export function policyAllows(roles: readonly string[], action: PlmPolicyAction): boolean {
  const rule = ruleFor(action);
  if (!rule) return false;
  // The shared check rejects the whole actor over one unrelated legacy role name.
  const named = [...new Set(roles)].filter(role => rule.allowedRoles.includes(role));
  return canPerformPolicyAction(named, { rules: [rule] }, PLM_POLICY_DOMAIN, action);
}

/** Distinguishes cached responses produced under a non-default policy. Empty for the defaults. */
export function policyCacheKey(): string {
  const policy = active.getStore();
  return !policy || policy === DEFAULT_PLM_RBAC_POLICIES ? '' : JSON.stringify(policy.rules);
}

/** Cached reads that check a configurable action. Other cached reads never need the policy. */
export const POLICY_CACHED_READS: ReadonlySet<string> = new Set([
  'ipdReviewRolePolicyGet', 'ipdRequirementsList', 'ipdRisksList', 'ipdReviewFlowsList', 'ipdReviewCriteriaList',
  'ipdScheduleWeeklyLoad', 'ipdTimesheetList', 'ipdTimesheetSummary', 'ipdTimesheetDepartmentsList',
  'ipdTimesheetMonthly', 'workboxSummary', 'feishuSunsetReadiness', 'feishuSunsetControls',
]);
