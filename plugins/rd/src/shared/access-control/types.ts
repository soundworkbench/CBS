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

export interface StandardRoleDefinition {
  code: StandardWorkbenchRole;
  label: string;
  shortLabel: string;
  summary: string;
  aliases: readonly string[];
  defaultForTrial: boolean;
  responsibilities: readonly string[];
}

export const STANDARD_ROLE_DEFINITIONS: readonly StandardRoleDefinition[] = [
  {
    code: 'rd_builder',
    label: '系统管理员',
    shortLabel: '系统管理',
    summary: '全站配置、成员角色分配、动态试用白名单、权限审计与系统治理',
    aliases: [],
    defaultForTrial: false,
    responsibilities: [
      '成员角色分配与权限治理（不含宿主特权角色 root/admin）',
      '飞书动态试用白名单开通与一键停用',
      '权限与敏感操作不可变审计台账核查',
      '全站能力开关与系统蓝图治理',
    ],
  },
  {
    code: 'rd_pmo',
    label: 'PMO 治理',
    shortLabel: 'PMO',
    summary: 'IPD 阶段预审、PDCP 计划基线冻结、FTE 产能池配置、TRL 卡点治理',
    aliases: ['pmo'],
    defaultForTrial: false,
    responsibilities: [
      'IPD 阶段评审与 AI 预审放行核验',
      'PDCP 计划基线冻结与延期偏差审计',
      '部门 FTE 产能预算池配置与负荷治理',
      '核心技术 TRL 1-9 成熟度卡点维护',
    ],
  },
  {
    code: 'plm_admin',
    label: 'PLM 管理员',
    shortLabel: 'PLM 管理',
    summary: 'ECN 跨整机批量替料、防护禁替锁、参数模板管理与 BOM 工程目标参考价维护',
    aliases: [],
    defaultForTrial: false,
    responsibilities: [
      'ECN 影响穿透与跨整机批量替料执行',
      '本安防护禁替锁与替代合规配置',
      '物料参数化分类模板与属性规范治理',
      'BOM 工程目标参考价与 CBB 复用快照治理',
    ],
  },
  {
    code: 'doc_control',
    label: '文控管理员',
    shortLabel: '文控管理',
    summary: '受控文档模板与自动编号、电子仓发布/作废、外发包签发',
    aliases: [],
    defaultForTrial: false,
    responsibilities: [
      '受控文档编号规则与标准模板维护',
      '受控电子仓图档发布、升版与作废',
      '水印受控外发包签发与先签后下核验',
    ],
  },
  {
    code: 'rd_member',
    label: '研发成员',
    shortLabel: '研发成员',
    summary: '日常项目/任务/缺陷/工时、工程属性编辑、提交新料/ECR/DFMEA/试验报告、受控图档检入下载',
    aliases: [],
    defaultForTrial: true,
    responsibilities: [
      '项目任务、缺陷与工时日常协同录入',
      '物料工程属性维护、新料申请与草稿 EBOM 编辑',
      '提交 ECR、DFMEA 风险分析与实验室试验报告',
      '受控图档检入下载（受制于采购底价脱敏、防护锁与先签后下锁）',
    ],
  },
  {
    code: 'rd_viewer',
    label: '只读观察者',
    shortLabel: '只读观察',
    summary: '跨部门/管理层旁听使用，全站只读浏览、零写入',
    aliases: [],
    defaultForTrial: false,
    responsibilities: [
      '异常监控、规划视图与项目进度只读浏览',
      '受控台账与 BOM 脱敏信息查阅',
      '全站零写入、零审批、零导出涉密底价',
    ],
  },
] as const;

export type MatrixPermissionLevel = 'manage' | 'write' | 'read' | 'masked';

export interface RoleMatrixCell {
  level: MatrixPermissionLevel;
  label: string;
}

export interface RolePermissionMatrixRow {
  moduleKey: string;
  moduleName: string;
  scopeDesc: string;
  permissions: Readonly<Record<StandardWorkbenchRole, RoleMatrixCell>>;
}

const CELL_READ_BLUEPRINT: RoleMatrixCell = { level: 'read', label: '蓝图只读' };

export const ROLE_PERMISSION_MATRIX: readonly RolePermissionMatrixRow[] = [
  {
    moduleKey: 'insights',
    moduleName: '异常监控',
    scopeDesc: '研发效能指标、项目健康度与质量趋势总览',
    permissions: {
      rd_builder: { level: 'manage', label: '管理配置' },
      rd_pmo: { level: 'write', label: '核验/治理' },
      plm_admin: { level: 'read', label: '只读查看' },
      doc_control: { level: 'read', label: '只读查看' },
      rd_member: { level: 'read', label: '只读查看' },
      rd_viewer: { level: 'read', label: '只读查看' },
    },
  },
  {
    moduleKey: 'planning',
    moduleName: '研发规划与产能',
    scopeDesc: '产品路标、FTE 产能池配置、PDCP 基线冻结',
    permissions: {
      rd_builder: { level: 'manage', label: '全权治理' },
      rd_pmo: { level: 'manage', label: '基线冻结/产能' },
      plm_admin: { level: 'read', label: '只读查看' },
      doc_control: { level: 'read', label: '只读查看' },
      rd_member: { level: 'read', label: '只读查看' },
      rd_viewer: { level: 'read', label: '只读查看' },
    },
  },
  {
    moduleKey: 'ipd',
    moduleName: 'IPD 项目协同',
    scopeDesc: '阶段预审、TRL 卡点、任务/缺陷/工时、DFMEA/试验',
    permissions: {
      rd_builder: { level: 'manage', label: '全权治理' },
      rd_pmo: { level: 'manage', label: '预审/TRL 卡点' },
      plm_admin: { level: 'write', label: 'TRL/技术协同' },
      doc_control: { level: 'write', label: '交付物核验' },
      rd_member: { level: 'write', label: '日常提报/编辑' },
      rd_viewer: { level: 'read', label: '只读旁听' },
    },
  },
  {
    moduleKey: 'plm',
    moduleName: 'PLM 物料与 BOM',
    scopeDesc: '新料申请、工程属性、ECN 跨整机批量替料、参数模板',
    permissions: {
      rd_builder: { level: 'manage', label: '全权治理' },
      rd_pmo: { level: 'read', label: '只读查看' },
      plm_admin: { level: 'manage', label: '批量替料/模板' },
      doc_control: { level: 'read', label: '只读查看' },
      rd_member: { level: 'write', label: '属性/新料/ECR' },
      rd_viewer: { level: 'read', label: '只读旁听' },
    },
  },
  {
    moduleKey: 'vault_doc',
    moduleName: '受控电子仓与文控',
    scopeDesc: '受控模板编号、图档发布/作废、水印外发包、检入下载',
    permissions: {
      rd_builder: { level: 'manage', label: '全权治理' },
      rd_pmo: { level: 'read', label: '受控查阅' },
      plm_admin: { level: 'write', label: 'BOM 联动查阅' },
      doc_control: { level: 'manage', label: '发布/作废/外发' },
      rd_member: { level: 'write', label: '检入/先签后下' },
      rd_viewer: { level: 'read', label: '受控只读' },
    },
  },
  {
    moduleKey: 'cost_ex',
    moduleName: '成本与防护护栏',
    scopeDesc: 'BOM 目标参考价、防护禁替锁、采购底价脱敏隔离',
    permissions: {
      rd_builder: { level: 'manage', label: '护栏管理' },
      rd_pmo: { level: 'masked', label: '底价脱敏只读' },
      plm_admin: { level: 'manage', label: '目标价/防护锁' },
      doc_control: { level: 'masked', label: '底价脱敏只读' },
      rd_member: { level: 'masked', label: '底价脱敏/受锁' },
      rd_viewer: { level: 'masked', label: '脱敏只读' },
    },
  },
  {
    moduleKey: 'governance',
    moduleName: '权限治理与系统蓝图',
    scopeDesc: '6 角色分配、飞书试用白名单、不可变审计与系统蓝图',
    permissions: {
      rd_builder: { level: 'manage', label: '治理台全权' },
      rd_pmo: CELL_READ_BLUEPRINT,
      plm_admin: CELL_READ_BLUEPRINT,
      doc_control: CELL_READ_BLUEPRINT,
      rd_member: CELL_READ_BLUEPRINT,
      rd_viewer: CELL_READ_BLUEPRINT,
    },
  },
] as const;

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
  const def = STANDARD_ROLE_DEFINITIONS.find((d) => d.code === role);
  return def ? def.label : role;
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
