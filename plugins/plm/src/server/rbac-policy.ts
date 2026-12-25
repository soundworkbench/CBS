import { AsyncLocalStorage } from 'node:async_hooks';
import type { Database } from '@nocobase/database';
import {
  canPerformPolicyAction, rbacPolicies, type RbacPolicies,
} from '../../../workbench-shell/src/shared/platform-config';
import { RD_BLUEPRINT_ROLES, RD_FINANCIAL_VIEW_ROLES } from '../shared/access-control/types';
import { MCP_KEY_ADMIN_ROLES, VAULT_PRIVILEGED_ROLES, WORKBENCH_WRITE_ALLOWED_ROLES } from '../shared/access-control/roles';
import { PRODUCT_WORKBENCH_READ_ROLES, PRODUCT_WORKBENCH_WRITE_ROLES } from '../shared/product-workbench/types';

// The shell registers the product workbench under the RD domain.
export const PLM_POLICY_DOMAIN = 'rd';
export const IPD_AGENT_ROLE = 'rd_ipd_agent';
const writers = WORKBENCH_WRITE_ALLOWED_ROLES;
const admins = ['root', 'admin', 'rd_admin'];
const governance = [...admins, 'rd_builder'];
const configAdmins = ['rd_builder', 'admin', 'root'];
const accessAdmins = ['rd_builder', 'admin'];
const pmo = ['rd_pmo', 'pmo', 'PMO'];
const gate = ['PMO', 'PDT经理', 'LPDT', 'TR评审专家'];
const selectorWriters = ['rd_builder', 'rd_pmo', 'plm_admin', 'admin'];
const qualityImport = [...governance, 'rd_pmo', 'quality_admin', 'plm_admin'];
const qms = ['qms_admin', 'qms_qa_mgr', 'qms_qe', 'qms_sqe'];
const dispatch = [...governance, 'rd_pmo', 'pmo', 'pdt_manager', 'lpdt', 'plm_admin', 'plm_engineer', 'qa_lead'];
const ipdReaders = [
  'rd_viewer', 'rd_member', 'rd_pmo', 'rd_builder', 'rd_admin', 'rd_engineer', 'rd_manager', 'rd_pm',
  'pdt_manager', 'plm_admin', 'plm_engineer', 'doc_control', 'qa_lead', 'quality_admin', 'admin', 'root',
];
const mcpReaders = [...new Set([
  ...RD_BLUEPRINT_ROLES, ...ipdReaders, ...PRODUCT_WORKBENCH_READ_ROLES, ...RD_FINANCIAL_VIEW_ROLES,
  'pmo', 'viewer', 'readonly', 'mcp_readonly',
].filter(role => role !== 'planning_reader'))];

// Identity, project isolation and non-delegable restrictions stay independent of editable grants.
export const plmConstraints = {
  host: new Set(['root', 'admin']),
  guest: new Set(['guest', 'anonymous', 'public']),
  neverWrite: new Set(['guest', 'anonymous', 'rd_viewer']),
  readonly: new Set(['mcp_readonly', 'readonly', 'rd_viewer', 'viewer', 'anonymous']),
  accounts: new Set([...writers, 'rd_line_owner', 'rd_viewer', 'pmo', 'mcp_readonly']),
  fullProjectAccess: new Set(['root', 'admin', 'rd_builder', 'rd_pmo']),
  rolePriority: ['root', 'admin', 'rd_admin', 'rd_pmo', 'rd_line_owner', ...writers],
  capacityPriority: ['pmo', 'rd_builder', 'admin', 'rd_member'],
  ipdPriority: gate,
  mcpPriority: ['PMO', '项目经理', '产线负责人', 'PDT经理', 'LPDT', 'TR评审专家'],
  lineOwners: ['rd_line_owner', '产线负责人', '产品线负责人'],
  projectOwners: ['项目经理', '项目负责人', 'PDT经理', 'LPDT', 'rd_pm', 'pdt_manager'],
  assignmentAuthors: ['PMO', 'rd_pmo', ...governance],
  sunsetMembers: new Set([...writers, 'pmo', 'rd_viewer']),
  mcpReaders,
  mcpGroups: {
    read_tools: [...configAdmins, 'rd_pmo', 'rd_member', 'rd_viewer'],
    draft_write_tools: [...configAdmins, 'rd_pmo', 'rd_member'],
    prereview_write_tools: [...configAdmins, 'rd_pmo'], governance_tools: configAdmins,
  },
};

export const plmDefaults = {
  'access.admin': accessAdmins,
  'config.admin': configAdmins,
  'hub.summary': [...writers, 'rd_viewer', 'pmo', 'hub_admin', 'hub_viewer', 'biz_exec', 'executive', 'planning_admin', 'planning_approver'],
  'sync.run': ['rd_meegle_sync', 'root'],
  'sync.workItems': ['admin', 'rd_builder', 'root'],
  'writeback.status': ['root', 'admin', 'rd_meegle_sync'],
  'writeback.admin': ['root', 'admin'],
  'capacity.write': ['rd_builder', 'admin', 'pmo', 'rd_pmo'],
  'cbb.trl.write': ['rd_builder', 'admin', 'pmo', 'plm_admin'],
  'cbb.tag': [...admins, 'rd_manager', 'rd_engineer', 'rd_builder', 'rd_pmo', 'rd_member', 'plm_admin', 'plm_engineer', 'pdt_manager'],
  'collab.scan': ['rd_pmo', 'rd_builder', 'admin', 'root'],
  'collab.delete': configAdmins,
  'collab.review.read': ['rd_builder', 'rd_pmo', 'rd_member', 'rd_viewer', 'admin', 'root'],
  'defect.sync': [...governance, 'rd_member', 'rd_pmo', 'pmo', 'pdt_manager', 'lpdt', 'rd_engineer',
    'hw_engineer', 'me_engineer', 'sw_engineer', 'qa_lead', 'quality_engineer', 'plm_engineer', 'plm_admin'],
  'feishu.dispatch': dispatch,
  'feishu.approve': [...dispatch, 'ccb_reviewer'],
  'vault.read': [...writers, 'rd_viewer', 'pmo', 'mcp_readonly'],
  'vault.write': writers,
  'vault.publish': VAULT_PRIVILEGED_ROLES,
  'vault.admin': MCP_KEY_ADMIN_ROLES,
  'vault.quality': [...governance, 'qa_lead', 'quality_admin'],
  'vault.posture': ['rd_builder', 'doc_control', 'plm_admin'],
  'ipd.read': ipdReaders,
  'ipd.timesheet.edit': writers,
  'ipd.write': ['rd_member', 'rd_pmo', 'rd_builder', 'admin', 'root'],
  'ipd.admin': admins,
  'ipd.project_delete': [...admins, 'rd_pmo'],
  'ipd.node.write': [...writers, 'rd_line_owner'],
  'ipd.node.operate': ['rd_line_owner', 'rd_pmo', 'rd_admin', 'rd_member', 'admin', 'root'],
  'ipd.node.manage': ['产线负责人', '产品线负责人', '研发经理', 'rd_line_owner', 'rd_pm', 'pdt_manager'],
  'ipd.node.privileged': gate,
  'ipd.node.reopen': [...gate, '项目经理'],
  'ipd.gate.approve': gate,
  'ipd.review.admin': [...governance, ...pmo],
  'ipd.review.save': [...accessAdmins, ...pmo],
  'ipd.initiator.admin': governance,
  'ipd.initiator.pmo': pmo,
  'ipd.card.send': [...governance, 'rd_pmo', 'rd_line_owner', 'pmo', 'pdt_manager', 'lpdt'],
  'mcp.admin': governance,
  'mcp.read': [...mcpReaders, IPD_AGENT_ROLE, 'rd_line_owner'],
  'mcp.write': writers,
  'mcp.product.write': PRODUCT_WORKBENCH_WRITE_ROLES,
  'mcp.review.event': [IPD_AGENT_ROLE, 'rd_line_owner', 'rd_pmo', 'rd_admin', 'admin', 'root'],
  'mcp.deliverable': [...writers, 'rd_line_owner', IPD_AGENT_ROLE],
  'mcp.governance': [...governance, 'rd_pmo', 'pmo', 'rd_line_owner'],
  'selector.write': selectorWriters,
  'selector.read': [...selectorWriters, 'rd_member', 'rd_viewer'],
  'catalog.read': ['root', 'plm_admin', 'plm_engineer', 'rd_engineer'],
  'qms.capa.ecr': [...writers, ...qms],
  'qms.read': [...writers, 'rd_viewer', 'pmo', 'mcp_readonly', ...qms, 'qms_doc_ctrl', 'qms_viewer'],
  'qms.inbound': ['root', 'admin', ...qms],
  'insights.reconcile': [...admins, 'pmo', 'rd_pmo', 'planning_lead', 'rd_lead', 'rd_meegle_sync'],
  'quality.cert.import': [...qualityImport, 'qa_lead', 'compliance_admin'],
  'quality.avl.import': [...qualityImport, 'procurement_admin', 'avl_admin'],
  'sunset.manage': [...governance, 'rd_pmo', 'pmo'],
  'part.batch': VAULT_PRIVILEGED_ROLES,
  'test.read': [...writers, 'rd_viewer', 'viewer', 'mcp_readonly', 'readonly', 'member', 'planning_reader'],
  'test.write': writers,
  'power.admin': admins,
  'ecr.manage': [...governance, 'plm_admin', 'rd_pmo', 'pmo'],
  'ecr.review': [...admins, 'plm_admin', 'rd_builder', 'pdt_manager', 'rd_pm', 'ccb_reviewer', 'plm_reviewer', 'rd_engineer'],
  'ccb.rd': [...admins, 'plm_admin', 'rd_builder', 'pdt_manager', 'rd_pm', 'rd_engineer', 'ccb_rd'],
  'ccb.me': [...admins, 'plm_admin', 'rd_structural', 'structural_engineer', 'me_engineer', 'ccb_me'],
  'ccb.ee': [...admins, 'plm_admin', 'rd_hardware', 'hardware_engineer', 'ee_engineer', 'ccb_ee'],
  'ccb.qa': [...admins, 'plm_admin', 'rd_qa', 'qa_engineer', 'sqe', 'procurement', 'ccb_qa'],
} satisfies Record<string, readonly string[]>;

export type PlmPolicyAction = keyof typeof plmDefaults;
type Rule = RbacPolicies['rules'][number];
type Policy = ReadonlyMap<string, Rule> | null;
const request = new AsyncLocalStorage<Policy>();

// Read before starting any business transaction. Only an absent table or row means no overrides.
export async function readPlmPolicy(db: Database): Promise<Policy> {
  // A model-only host has no SQL-backed platform store, so no override can exist. Query failures still deny.
  if (db?.sequelize && typeof db.sequelize.query !== 'function') return new Map();
  try {
    const [rows] = await db.sequelize.query(
      "SELECT payload FROM wb_platform_configs WHERE namespace = 'platform' AND module = 'rbac_policies'");
    if (!Array.isArray(rows) || rows.length > 1) return null;
    if (!rows.length) return new Map();
    const payload = rows[0].payload;
    const { rules } = rbacPolicies.parse(typeof payload === 'string' ? JSON.parse(payload) : payload);
    return new Map(rules.filter(rule => rule.domain === PLM_POLICY_DOMAIN && Object.hasOwn(plmDefaults, rule.action))
      .map(rule => [rule.action, rule]));
  } catch (error) {
    const e = error as { code?: string; parent?: { code?: string }; original?: { code?: string }; message?: string };
    if ([e?.code, e?.parent?.code, e?.original?.code].includes('42P01') ||
        /no such table: wb_platform_configs\b/i.test(e?.message ?? '')) return new Map();
    return null;
  }
}

export async function withPlmPolicy<T>(db: Database, run: () => Promise<T> | T): Promise<T> {
  return request.run(await readPlmPolicy(db), run);
}

export function hasPlmOverrides(action?: PlmPolicyAction) {
  const policy = request.getStore();
  return policy === null || Boolean(action ? policy?.has(action) : policy?.size);
}

export function plmRoles(action: PlmPolicyAction): readonly string[] {
  const policy = request.getStore();
  if (policy === null || !Object.hasOwn(plmDefaults, action)) return [];
  return policy?.get(action)?.allowedRoles ?? plmDefaults[action];
}

export function canPlmAction(action: PlmPolicyAction, roles: readonly string[]): boolean {
  const policy = request.getStore();
  if (policy === null || !Object.hasOwn(plmDefaults, action)) return false;
  const rule = policy?.get(action);
  // Legacy default project roles include localized labels outside the platform identifier grammar.
  if (!rule) return roles.some(role => (plmDefaults[action] as readonly string[]).includes(role));
  // Ignore unrelated legacy labels and duplicate bindings without changing case or expanding grants.
  const named = [...new Set(roles.filter(role => rule.allowedRoles.includes(role)))];
  return canPerformPolicyAction(named, { rules: [rule] }, PLM_POLICY_DOMAIN, action);
}

export function projectDeletionRole(roles: readonly string[]) {
  return roles.find(role => !plmConstraints.readonly.has(role) && !plmConstraints.guest.has(role)
    && canPlmAction('ipd.project_delete', [role]));
}
