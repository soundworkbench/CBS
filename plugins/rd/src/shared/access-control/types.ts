import { VAULT_PRIVILEGED_ROLES, PLM_BOM_READ_ROLES, MCP_KEY_ADMIN_ROLES } from './roles';

export const STANDARD_WORKBENCH_ROLES = [
  'rd_builder',
  'rd_pmo',
  'plm_admin',
  'doc_control',
  'rd_member',
  'rd_viewer',
] as const;

export type StandardWorkbenchRole = (typeof STANDARD_WORKBENCH_ROLES)[number];

export const RD_BLUEPRINT_ROLES = [
  'root',
  'admin',
  'rd_builder',
  'rd_pmo',
  'plm_admin',
  'doc_control',
  'rd_member',
  'rd_viewer',
] as const;

export type RdBlueprintRole = (typeof RD_BLUEPRINT_ROLES)[number];

/**
 * Single Source of Truth for business financial & commercial visibility across `/rd`.
 * Strictly aligned with `HUB_ALLOWED_ROLES` (ZERO privilege escalation for OIDC default
 * `rd_builder`, `rd_member`, `rd_engineer`, `rd_viewer`, `plm_admin`, `doc_control`,
 * `planning_reader`, `member`, `mcp_readonly`, `ontology_*`, or unmapped roles).
 */
export const RD_FINANCIAL_VIEW_ROLES = [
  'root',
  'admin',
  'hub_admin',
  'hub_viewer',
  'planning_admin',
  'planning_approver',
  'planning_editor',
  'biz_exec',
  'finance_viewer',
  'product_business_viewer',
] as const;

export type RdFinancialViewRole = (typeof RD_FINANCIAL_VIEW_ROLES)[number];

export const FORBIDDEN_PRIVILEGED_ROLES = ['root', 'admin'] as const;

export const LEGACY_ROLE_ALIASES: Readonly<Record<string, StandardWorkbenchRole>> = {
  pmo: 'rd_pmo',
};

export const ALLOWLIST_IDENTIFIER_TYPES = [
  'email',
  'feishu_open_id',
  'employee_no',
  'department',
] as const;

export type AllowlistIdentifierType = (typeof ALLOWLIST_IDENTIFIER_TYPES)[number];

export const ALLOWLIST_STATUSES = ['active', 'disabled'] as const;
export type AllowlistStatus = (typeof ALLOWLIST_STATUSES)[number];

export const ACCESS_AUDIT_EVENT_TYPES = [
  'role_assigned',
  'role_revoked',
  'allowlist_added',
  'allowlist_updated',
  'allowlist_disabled',
  'user_status_changed',
  'sensitive_action',
] as const;

export type AccessAuditEventType = (typeof ACCESS_AUDIT_EVENT_TYPES)[number];

const STANDARD_ROLE_LABELS: Readonly<Record<StandardWorkbenchRole, string>> = {
  rd_builder: '系统管理员',
  rd_pmo: 'PMO 治理',
  plm_admin: 'PLM 管理员',
  doc_control: '文控管理员',
  rd_member: '研发成员',
  rd_viewer: '只读观察者',
};

export interface WorkbenchCapabilities {
  canDownloadVault: boolean;
  canManageVault: boolean;
  canViewConfidentialVault: boolean;
  canViewBom: boolean;
  canManageMcpKeys: boolean;
  canManageAccess: boolean;
  canViewBlueprint: boolean;
  canViewBusinessFinancials: boolean;
  canFreezeBaseline: boolean;
  canManageCapacity: boolean;
  canManageTrl: boolean;
  canMassReplaceEcn: boolean;
  canManageExGuard: boolean;
  canManageTargetCost: boolean;
  canManageDocTemplates: boolean;
  canWriteWorkbench: boolean;
}

export const DEFAULT_READONLY_CAPABILITIES: Readonly<WorkbenchCapabilities> = Object.freeze({
  canDownloadVault: false,
  canManageVault: false,
  canViewConfidentialVault: false,
  canViewBom: false,
  canManageMcpKeys: false,
  canManageAccess: false,
  canViewBlueprint: false,
  canViewBusinessFinancials: false,
  canFreezeBaseline: false,
  canManageCapacity: false,
  canManageTrl: false,
  canMassReplaceEcn: false,
  canManageExGuard: false,
  canManageTargetCost: false,
  canManageDocTemplates: false,
  canWriteWorkbench: false,
});

export type PrimaryWorkbenchRole = StandardWorkbenchRole | 'admin' | 'none';

export interface AccessProfileMeResponse {
  displayName?: string;
  userId: string;
  roles: string[];
  standardRoles: StandardWorkbenchRole[];
  primaryRole: PrimaryWorkbenchRole;
  primaryRoleLabel: string;
  isAdmin: boolean;
  accessAdminEnabled?: boolean;
  capabilities: WorkbenchCapabilities;
}

export function normalizeStandardRole(rawRole: string): StandardWorkbenchRole | null {
  const trimmed = rawRole.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(LEGACY_ROLE_ALIASES, lower)) {
    return LEGACY_ROLE_ALIASES[lower];
  }
  if ((STANDARD_WORKBENCH_ROLES as readonly string[]).includes(lower)) {
    return lower as StandardWorkbenchRole;
  }
  return null;
}

export function isForbiddenPrivilegedRole(rawRole: string): boolean {
  const lower = rawRole.trim().toLowerCase();
  return (FORBIDDEN_PRIVILEGED_ROLES as readonly string[]).includes(lower);
}

export function getStandardRoleLabel(role: PrimaryWorkbenchRole): string {
  if (role === 'admin') return '宿主管理员';
  if (role === 'none') return '只读/未分配';
  return STANDARD_ROLE_LABELS[role] ?? role;
}

const PRIMARY_ROLE_PRIORITY: readonly PrimaryWorkbenchRole[] = [
  'rd_builder',
  'admin',
  'rd_pmo',
  'plm_admin',
  'doc_control',
  'rd_member',
  'rd_viewer',
];

export function hasBlueprintReadRole(rawRoles: readonly string[]): boolean {
  for (const r of rawRoles) {
    const trimmed = String(r ?? '').trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if ((RD_BLUEPRINT_ROLES as readonly string[]).includes(lower)) return true;
    const std = normalizeStandardRole(trimmed);
    if (std && (RD_BLUEPRINT_ROLES as readonly string[]).includes(std)) return true;
  }
  return false;
}

export function hasFinancialViewRole(rawRoles: readonly string[]): boolean {
  for (const r of rawRoles) {
    const trimmed = String(r ?? '').trim().toLowerCase();
    if (trimmed && (RD_FINANCIAL_VIEW_ROLES as readonly string[]).includes(trimmed)) {
      return true;
    }
  }
  return false;
}

export function computeWorkbenchCapabilities(
  rawRoles: readonly string[],
  options?: { rolesVerifiedFromDb?: boolean },
): {
  standardRoles: StandardWorkbenchRole[];
  primaryRole: PrimaryWorkbenchRole;
  primaryRoleLabel: string;
  isAdmin: boolean;
  capabilities: WorkbenchCapabilities;
} {
  const rawSet = new Set<string>();
  const stdSet = new Set<StandardWorkbenchRole>();

  for (const r of rawRoles) {
    const trimmed = String(r ?? '').trim();
    if (!trimmed) continue;
    rawSet.add(trimmed.toLowerCase());
    const std = normalizeStandardRole(trimmed);
    if (std) stdSet.add(std);
  }

  const isAdmin = stdSet.has('rd_builder') || rawSet.has('admin');
  const isPmo = stdSet.has('rd_pmo');
  const isPlmAdmin = stdSet.has('plm_admin');
  const isDocControl = stdSet.has('doc_control');
  const isMember = stdSet.has('rd_member');
  const canViewBlueprint = RD_BLUEPRINT_ROLES.some(
    (role) => rawSet.has(role) || stdSet.has(role as StandardWorkbenchRole),
  );
  const canViewBusinessFinancials =
    options?.rolesVerifiedFromDb === true && hasFinancialViewRole(rawRoles);

  const privileged = VAULT_PRIVILEGED_ROLES.some(role => rawSet.has(role));
  const capabilities: WorkbenchCapabilities = {
    canDownloadVault: privileged,
    canManageVault: privileged,
    canViewConfidentialVault: privileged,
    canViewBom: PLM_BOM_READ_ROLES.some(role => rawSet.has(role)),
    canManageMcpKeys: MCP_KEY_ADMIN_ROLES.some(role => rawSet.has(role)),
    canManageAccess: isAdmin,
    canViewBlueprint,
    canViewBusinessFinancials,
    canFreezeBaseline: isAdmin || isPmo,
    canManageCapacity: isAdmin || isPmo,
    canManageTrl: isAdmin || isPmo || isPlmAdmin,
    canMassReplaceEcn: isAdmin || isPlmAdmin,
    canManageExGuard: isAdmin || isPlmAdmin,
    canManageTargetCost: isAdmin || isPlmAdmin,
    canManageDocTemplates: isAdmin || isDocControl,
    canWriteWorkbench: isAdmin || isPmo || isPlmAdmin || isDocControl || isMember,
  };

  let primaryRole: PrimaryWorkbenchRole = 'none';
  for (const candidate of PRIMARY_ROLE_PRIORITY) {
    if (candidate === 'admin' && rawSet.has('admin')) {
      primaryRole = 'admin';
      break;
    }
    if (candidate !== 'admin' && candidate !== 'none' && stdSet.has(candidate)) {
      primaryRole = candidate;
      break;
    }
  }

  const orderedStdRoles = STANDARD_WORKBENCH_ROLES.filter((code) => stdSet.has(code));

  return {
    standardRoles: orderedStdRoles,
    primaryRole,
    primaryRoleLabel: getStandardRoleLabel(primaryRole),
    isAdmin,
    capabilities,
  };
}

export interface AccessMemberRecord {
  userId: string;
  username: string;
  displayName: string;
  employeeNo: string | null;
  roles: StandardWorkbenchRole[];
  hasProtectedHostRole: boolean;
  status: 'active' | 'disabled';
  lastLoginAt: string | null;
  createdAt: string | null;
}

export interface AccessMembersListResponse {
  items: AccessMemberRecord[];
  total: number;
  page: number;
  pageSize: number;
  roleCounts: Record<StandardWorkbenchRole, number>;
}

export interface AccessMemberRolesUpdateInput {
  userId: string | number;
  roles: string[];
  reason?: string;
}

export interface AccessMemberRolesUpdateResult {
  userId: string;
  roles: StandardWorkbenchRole[];
  addedRoles: StandardWorkbenchRole[];
  removedRoles: StandardWorkbenchRole[];
  auditLogId: string | null;
}

export interface AccessAllowlistRecord {
  id: string;
  identifierType: AllowlistIdentifierType;
  identifierValue: string;
  displayLabel: string;
  defaultRole: StandardWorkbenchRole;
  status: AllowlistStatus;
  note: string;
  lockVersion: number;
  updatedByUserId: string | null;
  updatedByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface AccessAllowlistListResponse {
  items: AccessAllowlistRecord[];
  total: number;
  page: number;
  pageSize: number;
  summary: {
    total: number;
    activeCount: number;
    disabledCount: number;
  };
}

export interface AccessAllowlistEntryInput {
  id?: string | number;
  identifierType: AllowlistIdentifierType;
  identifierValue: string;
  displayLabel?: string;
  defaultRole?: StandardWorkbenchRole | string;
  status?: AllowlistStatus;
  note?: string;
  expectedLockVersion?: number;
  reason?: string;
}

export interface AccessAllowlistUpsertInput extends Partial<AccessAllowlistEntryInput> {
  entries?: AccessAllowlistEntryInput[];
  reason?: string;
}

export interface AccessAllowlistUpsertResult {
  item: AccessAllowlistRecord;
  items: AccessAllowlistRecord[];
  createdCount: number;
  updatedCount: number;
}

export interface AccessAllowlistToggleInput {
  id: string | number;
  status?: AllowlistStatus;
  expectedLockVersion?: number;
  reason?: string;
}

export interface AccessAuditLogRecord {
  id: string;
  eventType: AccessAuditEventType;
  actorUserId: string | null;
  actorRoleLabel: string;
  targetUserId: string | null;
  targetIdentifier: string;
  beforeJson: Record<string, unknown> | null;
  afterJson: Record<string, unknown> | null;
  reason: string;
  createdAt: string;
}

export interface AccessAuditLogsListResponse {
  items: AccessAuditLogRecord[];
  total: number;
  page: number;
  pageSize: number;
}

export const ALLOWLIST_IDENTIFIER_TYPE_LABELS: Readonly<Record<AllowlistIdentifierType, string>> = {
  email: '企业邮箱',
  feishu_open_id: '飞书 ID',
  employee_no: '受控工号',
  department: '部门名称',
};

export const ACCESS_AUDIT_EVENT_LABELS: Readonly<Record<AccessAuditEventType, string>> = {
  role_assigned: '角色授予',
  role_revoked: '角色回收',
  allowlist_added: '白名单新增',
  allowlist_updated: '白名单变更',
  allowlist_disabled: '白名单停用',
  user_status_changed: '状态变更',
  sensitive_action: '敏感操作',
};
