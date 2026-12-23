import {
  canPerformPolicyAction, rbacPolicies, type RbacPolicies,
} from '../../../workbench-shell/src/shared/platform-config';
import { DEFAULT_QMS_ROLE_LABEL, EMPTY_QMS_CAPABILITIES, type QmsCapabilities } from './capabilities';

export { DEFAULT_QMS_ROLE_LABEL, EMPTY_QMS_CAPABILITIES, type QmsCapabilities } from './capabilities';

export type QmsRole = 'qms_admin' | 'qms_qa_mgr' | 'qms_qe' | 'qms_sqe' | 'qms_doc_ctrl' | 'qms_viewer';

export const QMS_ROLE_PRIORITY: readonly string[] = [
  'qms_admin',
  'root',
  'admin',
  'qms_qa_mgr',
  'qms_qe',
  'qms_engineer',
  'qms_sqe',
  'qms_doc_ctrl',
  'qms_auditor',
  'qms_viewer',
];

const QMS_ROLE_LABELS: Readonly<Record<string, string>> = {
  qms_admin: '质量管理员',
  qms_qa_mgr: '质量经理',
  qms_qe: '质量工程师',
  qms_engineer: '质量工程师',
  qms_auditor: '质量审核员',
  qms_sqe: '供应质量工程师',
  qms_doc_ctrl: '体系文控',
  qms_viewer: '质量只读成员',
  root: '系统管理员',
  admin: '系统管理员',
};

const normalize = (role: string) => role.trim().toLowerCase();

export function resolveQmsRoleLabel(roles: readonly string[]): string {
  const normalized = new Set(roles.map(normalize).filter(Boolean));
  for (const role of QMS_ROLE_PRIORITY) {
    if (normalized.has(role)) {
      return QMS_ROLE_LABELS[role] ?? DEFAULT_QMS_ROLE_LABEL;
    }
  }
  return DEFAULT_QMS_ROLE_LABEL;
}

export const QMS_POLICY_DOMAIN = 'qms';

export type QmsPolicyAction =
  | 'workbench.access'
  | 'inspection.read'
  | 'inspection.write'
  | 'ncr.write'
  | 'mrb.review'
  | 'ex.concession.approve'
  | 'ncr.void'
  | 'capa.write'
  | 'capa.ecr.launch'
  | 'scar.write'
  | 'training.manage'
  | 'plm.docs.sync'
  | 'supplier.freeze.approve'
  | 'controlled_doc.publish'
  | 'audit.read'
  | 'settings.manage'
  | 'mcp.read';

function rule(action: QmsPolicyAction, ...allowedRoles: string[]) {
  return { domain: QMS_POLICY_DOMAIN, action, allowedRoles };
}

/**
 * Applies to every action without a rule of its own in platform/rbac_policies.
 * qms_engineer and qms_auditor only hold inspection actions. They still enter the workbench, see canEnter.
 */
export const QMS_DEFAULT_RBAC_POLICY: RbacPolicies = {
  rules: [
    rule('workbench.access', 'root', 'admin', 'qms_admin', 'qms_qa_mgr', 'qms_qe', 'qms_sqe', 'qms_doc_ctrl', 'qms_viewer'),
    rule('inspection.read', 'root', 'admin', 'qms_admin', 'qms_engineer', 'qms_viewer', 'qms_auditor'),
    rule('inspection.write', 'root', 'admin', 'qms_admin', 'qms_engineer'),
    rule('ncr.write', 'root', 'admin', 'qms_admin', 'qms_qa_mgr', 'qms_qe'),
    rule('mrb.review', 'root', 'admin', 'qms_admin', 'qms_qa_mgr', 'qms_qe', 'qms_sqe'),
    rule('ex.concession.approve', 'root', 'admin', 'qms_admin'),
    rule('ncr.void', 'root', 'admin', 'qms_admin', 'qms_qa_mgr'),
    rule('capa.write', 'root', 'admin', 'qms_admin', 'qms_qa_mgr', 'qms_qe', 'qms_sqe'),
    rule('capa.ecr.launch', 'root', 'admin', 'qms_admin', 'qms_qa_mgr', 'qms_qe'),
    rule('scar.write', 'root', 'admin', 'qms_admin', 'qms_qa_mgr', 'qms_sqe'),
    rule('training.manage', 'root', 'admin', 'qms_admin', 'qms_qa_mgr', 'qms_doc_ctrl'),
    rule('plm.docs.sync', 'root', 'admin', 'qms_admin', 'qms_qa_mgr', 'qms_doc_ctrl'),
    rule('supplier.freeze.approve', 'root', 'admin', 'qms_admin'),
    rule('controlled_doc.publish', 'root', 'admin', 'qms_admin'),
    rule('audit.read', 'root', 'admin', 'qms_admin', 'qms_qa_mgr'),
    rule('settings.manage', 'root', 'admin', 'qms_admin'),
    rule('mcp.read', 'root', 'admin', 'qms_admin', 'qms_engineer', 'qms_viewer', 'qms_auditor'),
  ],
};

export function defaultRolesForAction(...actions: QmsPolicyAction[]): string[] {
  return [...new Set(actions.flatMap(action =>
    QMS_DEFAULT_RBAC_POLICY.rules.find(entry => entry.action === action)?.allowedRoles ?? []))];
}

function storedRules(storedPolicy: unknown): RbacPolicies['rules'] {
  const parsed = rbacPolicies.safeParse(storedPolicy);
  return parsed.success ? parsed.data.rules.filter(entry => entry.domain === QMS_POLICY_DOMAIN) : [];
}

/** A stored rule replaces the default of its action entirely. An empty role list therefore denies everyone. */
export function resolveQmsRbacPolicy(storedPolicy?: unknown): RbacPolicies {
  const stored = new Map(storedRules(storedPolicy).map(entry => [entry.action, entry]));
  return {
    rules: QMS_DEFAULT_RBAC_POLICY.rules.map(entry => {
      const { allowedRoles, ...rest } = stored.get(entry.action) ?? entry;
      // Database grants are compared in lower case.
      return { ...rest, allowedRoles: [...new Set(allowedRoles.map(normalize))] };
    }),
  };
}

function permits(roles: readonly string[], action: QmsPolicyAction, policy: RbacPolicies): boolean {
  // Check roles one by one. The shared check rejects the whole list if a single role has an unusual name.
  return roles.some(role => canPerformPolicyAction([normalize(role)], policy, QMS_POLICY_DOMAIN, action));
}

export function canQmsAction(roles: readonly string[], action: QmsPolicyAction, storedPolicy?: unknown): boolean {
  return permits(roles, action, resolveQmsRbacPolicy(storedPolicy));
}

export function hasAnyQmsAccessRole(roles: readonly string[], storedPolicy?: unknown): boolean {
  return canQmsAction(roles, 'workbench.access', storedPolicy);
}

/** By default inspection readers may enter as well. A stored rule for workbench.access decides alone. */
function canEnter(roles: readonly string[], policy: RbacPolicies, storedPolicy: unknown): boolean {
  if (permits(roles, 'workbench.access', policy)) return true;
  return !storedRules(storedPolicy).some(entry => entry.action === 'workbench.access') &&
    permits(roles, 'inspection.read', policy);
}

export function computeQmsCapabilities(
  roles: readonly string[],
  authenticated = true,
  storedPolicy?: unknown,
): QmsCapabilities {
  if (!authenticated) return { ...EMPTY_QMS_CAPABILITIES };
  const policy = resolveQmsRbacPolicy(storedPolicy);
  const can = (action: QmsPolicyAction) => permits(roles, action, policy);
  const canAccessWorkbench = canEnter(roles, policy, storedPolicy);

  return {
    canLookupPlm: canAccessWorkbench,
    canLaunchCapaEcr: can('capa.ecr.launch'),
    canSyncPlmDocs: can('plm.docs.sync'),
    canAccessWorkbench,
    canViewBlueprint: canAccessWorkbench,
    canManageSettings: can('settings.manage'),
    canManageNcr: can('ncr.write'),
    canSubmitMrb: can('mrb.review'),
    canApproveExConcession: can('ex.concession.approve'),
    canVoidNcr: can('ncr.void'),
    canManageCapa: can('capa.write'),
    canManageScar: can('scar.write'),
    canManageTraining: can('training.manage'),
    canManageInspections: can('inspection.write'),
    canApproveFreeze: can('supplier.freeze.approve'),
    canPublishControlledDocs: can('controlled_doc.publish'),
    canReadAuditLogs: can('audit.read'),
  };
}

export const QMS_AUDIT_EVENT_TYPES = [
  'access_checked',
  'blueprint_viewed',
  'role_changed',
  'ncr_recorded',
  'capa_recorded',
  'scar_recorded',
  'training_recorded',
  'sensitive_action',
] as const;

export type QmsAuditEventType = (typeof QMS_AUDIT_EVENT_TYPES)[number];
