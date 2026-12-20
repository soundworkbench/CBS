export const QMS_ROLES = [
  'qms_admin',
  'qms_qa_mgr',
  'qms_qe',
  'qms_sqe',
  'qms_doc_ctrl',
  'qms_viewer',
] as const;

export type QmsRole = (typeof QMS_ROLES)[number];

export const QMS_HOST_ADMIN_ROLES = ['root', 'admin'] as const;

export const QMS_INSPECTION_WRITE_ROLES = [...QMS_HOST_ADMIN_ROLES, 'qms_admin', 'qms_engineer'] as const;
export const QMS_INSPECTION_READ_ROLES = [...QMS_INSPECTION_WRITE_ROLES, 'qms_viewer', 'qms_auditor'] as const;

export const QMS_ALL_ACCESS_ROLES = [
  ...QMS_HOST_ADMIN_ROLES,
  ...QMS_ROLES,
] as const;

export const QMS_AUDIT_READ_ROLES = [
  'root',
  'admin',
  'qms_admin',
  'qms_qa_mgr',
] as const;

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

export const DEFAULT_QMS_ROLE_LABEL = '质量工作台成员';

export function resolveQmsRoleLabel(roles: readonly string[]): string {
  const normalized = new Set(roles.map((role) => role.trim().toLowerCase()).filter(Boolean));
  for (const role of QMS_ROLE_PRIORITY) {
    if (normalized.has(role)) {
      return QMS_ROLE_LABELS[role] ?? DEFAULT_QMS_ROLE_LABEL;
    }
  }
  return DEFAULT_QMS_ROLE_LABEL;
}

export const QMS_NCR_WRITE_ROLES = [
  'root',
  'admin',
  'qms_admin',
  'qms_qa_mgr',
  'qms_qe',
] as const;

export const QMS_MRB_REVIEW_ROLES = [
  'root',
  'admin',
  'qms_admin',
  'qms_qa_mgr',
  'qms_qe',
  'qms_sqe',
] as const;

export const QMS_EX_CONCESSION_ROLES = [
  'root',
  'admin',
  'qms_admin',
] as const;

export const QMS_VOID_NCR_ROLES = [
  'root',
  'admin',
  'qms_admin',
  'qms_qa_mgr',
] as const;

export const QMS_CAPA_WRITE_ROLES = [
  'root',
  'admin',
  'qms_admin',
  'qms_qa_mgr',
  'qms_qe',
  'qms_sqe',
] as const;

export const QMS_SCAR_WRITE_ROLES = [
  'root',
  'admin',
  'qms_admin',
  'qms_qa_mgr',
  'qms_sqe',
] as const;

export const QMS_TRAINING_MANAGE_ROLES = [
  'root',
  'admin',
  'qms_admin',
  'qms_qa_mgr',
  'qms_doc_ctrl',
] as const;

export const QMS_ECR_ROLES = [...QMS_HOST_ADMIN_ROLES, 'qms_admin', 'qms_qa_mgr', 'qms_qe'] as const;
export const QMS_SYNC_ROLES = [...QMS_HOST_ADMIN_ROLES, 'qms_admin', 'qms_qa_mgr', 'qms_doc_ctrl'] as const;

export interface QmsCapabilities {
  readonly canLookupPlm: boolean;
  readonly canLaunchCapaEcr: boolean;
  readonly canSyncPlmDocs: boolean;
  readonly canAccessWorkbench: boolean;
  readonly canViewBlueprint: boolean;
  readonly canManageSettings: boolean;
  readonly canManageNcr: boolean;
  readonly canSubmitMrb: boolean;
  readonly canApproveExConcession: boolean;
  readonly canVoidNcr: boolean;
  readonly canManageCapa: boolean;
  readonly canManageScar: boolean;
  readonly canManageTraining: boolean;
  readonly canManageInspections: boolean;
  readonly canApproveFreeze: boolean;
  readonly canReadAuditLogs: boolean;
}

export const EMPTY_QMS_CAPABILITIES: QmsCapabilities = {
  canLookupPlm: false,
  canLaunchCapaEcr: false,
  canSyncPlmDocs: false,
  canAccessWorkbench: false,
  canViewBlueprint: false,
  canManageSettings: false,
  canManageNcr: false,
  canSubmitMrb: false,
  canApproveExConcession: false,
  canVoidNcr: false,
  canManageCapa: false,
  canManageScar: false,
  canManageTraining: false,
  canManageInspections: false,
  canApproveFreeze: false,
  canReadAuditLogs: false,
};

export function hasAnyQmsAccessRole(roles: readonly string[]): boolean {
  const allowed = new Set<string>(QMS_ALL_ACCESS_ROLES);
  return roles.some((role) => allowed.has(role.trim().toLowerCase()));
}

export function computeQmsCapabilities(
  roles: readonly string[],
  authenticated = true,
): QmsCapabilities {
  if (!authenticated) return { ...EMPTY_QMS_CAPABILITIES };
  const set = new Set(roles.map((role) => role.trim().toLowerCase()).filter(Boolean));
  const isAdmin = set.has('root') || set.has('admin') || set.has('qms_admin');
  const isQaMgr = set.has('qms_qa_mgr');
  const isQe = set.has('qms_qe');
  const isSqe = set.has('qms_sqe');
  const isDocCtrl = set.has('qms_doc_ctrl');
  const canAccessWorkbench = hasAnyQmsAccessRole(roles) || QMS_INSPECTION_READ_ROLES.some(role => set.has(role));

  return {
    canLookupPlm: canAccessWorkbench,
    canLaunchCapaEcr: QMS_ECR_ROLES.some(role => set.has(role)),
    canSyncPlmDocs: QMS_SYNC_ROLES.some(role => set.has(role)),
    canAccessWorkbench,
    canViewBlueprint: canAccessWorkbench,
    canManageSettings: isAdmin,
    canManageNcr: isAdmin || isQaMgr || isQe,
    canSubmitMrb: isAdmin || isQaMgr || isQe || isSqe,
    canApproveExConcession: isAdmin,
    canVoidNcr: isAdmin || isQaMgr,
    canManageCapa: isAdmin || isQaMgr || isQe || isSqe,
    canManageScar: isAdmin || isQaMgr || isSqe,
    canManageTraining: isAdmin || isQaMgr || isDocCtrl,
    canManageInspections: QMS_INSPECTION_WRITE_ROLES.some(role => set.has(role)),
    canApproveFreeze: isAdmin,
    canReadAuditLogs: isAdmin || isQaMgr,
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
