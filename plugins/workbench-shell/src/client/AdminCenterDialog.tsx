import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pencil, Plus, RefreshCw, Search, ShieldCheck, X } from 'lucide-react';
import {
  Badge, Button, ConfirmDangerDialog, Dialog, DialogClose, DialogContent, DialogDescription,
  DialogHeader, DialogTitle, Input, Label, Select, Table, TableBody, TableCell, TableHead, TableHeader,
  TableRow, WorkbenchEmpty, WorkbenchError, WorkbenchLoading, WorkbenchTabs,
  isRequestCancellation,
} from '@soundworkbench/workbench-kit';
import type { WorkbenchDomain } from '../shared/registration';

export type AllowlistIdentifierType = 'email' | 'feishu_open_id' | 'employee_no' | 'department';
export type AllowlistStatus = 'active' | 'disabled';
export type AllowlistSafeRole = 'rd_member' | 'rd_viewer' | 'rd_builder' | 'rd_pmo' | 'plm_admin' | 'doc_control';
export type AdminAuditCategory = 'governance' | 'mcp';
export type AdminAuditStatus = 'ok' | 'denied' | 'error';

export interface AdminRoleItem {
  name: string;
  title: string;
  domain: string;
  securityLevel: 'privileged' | 'standard';
}

export interface AdminRolesResponse {
  items: AdminRoleItem[];
  groups: Record<string, AdminRoleItem[]>;
}

export interface AdminMemberItem {
  id: string;
  username: string;
  nickname: string;
  active: boolean;
  roles: string[];
  domains: string[];
}

export interface AdminMembersResponse {
  items: AdminMemberItem[];
  total: number;
}

export interface AdminSetRolesRequest {
  userId: string;
  roles?: string[];
  grant?: string[];
  revoke?: string[];
  expectedRoles?: string[];
}

export interface AdminSetRolesResponse {
  userId: string;
  roles: string[];
}

export interface AdminAllowlistItem {
  id: string;
  identifierType: AllowlistIdentifierType;
  identifierValue: string;
  defaultRole: AllowlistSafeRole;
  status: AllowlistStatus;
  lockVersion: number;
}

export interface AdminAllowlistResponse {
  available: boolean;
  items: AdminAllowlistItem[];
  total: number;
}

export interface AdminUpsertAllowlistRequest {
  id?: string;
  identifierType: AllowlistIdentifierType;
  identifierValue: string;
  defaultRole?: AllowlistSafeRole;
  status?: AllowlistStatus;
  lockVersion?: number;
}

export interface AdminToggleAllowlistRequest {
  id: string;
  status: AllowlistStatus;
  lockVersion: number;
}

export interface AdminAuditMetrics {
  activeMembers: number;
  activeAllowlist: number;
  allowlistAvailable: boolean;
  activeMcpKeys: number;
  incidents24h: number;
  registeredDomains: number;
  mcpTools: number;
}

export interface AdminAuditItem {
  category: AdminAuditCategory;
  id: number | string;
  actor_user_id: number | string;
  action: string;
  target_type: string;
  target_id: string;
  status: AdminAuditStatus;
  created_at: string;
  before_json?: unknown;
  after_json?: unknown;
}

export interface AdminAuditOverviewResponse {
  metrics: AdminAuditMetrics;
  items: AdminAuditItem[];
  total: number;
}

export interface ShellAdminApi {
  adminListRoles?(signal?: AbortSignal): Promise<AdminRolesResponse>;
  adminListMembers?(params?: { keyword?: string; role?: string; domain?: string; limit?: number; offset?: number }, signal?: AbortSignal): Promise<AdminMembersResponse>;
  adminSetMemberRoles?(data: AdminSetRolesRequest, signal?: AbortSignal): Promise<AdminSetRolesResponse>;
  adminListAllowlist?(params?: { keyword?: string; identifierType?: AllowlistIdentifierType; status?: AllowlistStatus; limit?: number; offset?: number }, signal?: AbortSignal): Promise<AdminAllowlistResponse>;
  adminUpsertAllowlist?(data: AdminUpsertAllowlistRequest, signal?: AbortSignal): Promise<AdminAllowlistItem>;
  adminToggleAllowlist?(data: AdminToggleAllowlistRequest, signal?: AbortSignal): Promise<AdminAllowlistItem>;
  adminAuditOverview?(params?: { category?: AdminAuditCategory; status?: AdminAuditStatus; limit?: number; offset?: number }, signal?: AbortSignal): Promise<AdminAuditOverviewResponse>;
}

type AdminTab = 'members' | 'allowlist' | 'audit';
type DomainFilter = 'all' | 'platform' | 'rd' | 'qms' | 'planning' | 'insights' | 'hub' | 'system';

const DOMAIN_OPTIONS: readonly Exclude<DomainFilter, 'all'>[] = [
  'platform', 'rd', 'qms', 'planning', 'insights', 'hub', 'system',
];

const ALLOWLIST_TYPES: readonly AllowlistIdentifierType[] = [
  'email', 'feishu_open_id', 'employee_no', 'department',
];

const ALLOWLIST_SAFE_ROLES: readonly AllowlistSafeRole[] = [
  'rd_member', 'rd_viewer', 'rd_builder', 'rd_pmo', 'plm_admin', 'doc_control',
];

const PRIVILEGED_ROLES = new Set(['root', 'admin']);

function adminWords(chinese: boolean) {
  return chinese ? {
    title: '工作台管理中心',
    subtitle: '集中管理跨工作台成员权限、准入白名单与安全审计态势。',
    close: '关闭',
    tabsLabel: '管理中心页签',
    tabMembers: '成员权限',
    tabAllowlist: '准入白名单',
    tabAudit: '审计态势',
    refresh: '刷新',
    retry: '重试',
    cancel: '取消',
    save: '保存',
    saving: '保存中…',
    all: '全部',
    // Members tab
    searchMemberLabel: '搜索成员',
    searchMemberPlaceholder: '按姓名、用户名或编号搜索成员',
    domainFilterLabel: '工作台域',
    roleFilterLabel: '角色筛选',
    allDomains: '全部域',
    allRoles: '全部角色',
    colMember: '成员',
    colRoles: '已分配角色',
    colDomains: '覆盖工作台',
    colActions: '操作',
    inactive: '已停用',
    noRoles: '未分配',
    adjustRoles: '调整角色',
    closeEditor: '收起',
    rootProtectedHint: '仅超级管理员可调整该账号',
    editorTitle: '调整成员角色',
    editorHint: '至少保留一个有效角色；回收管理员权限前需二次确认。',
    roleRequired: '请至少选择一个角色。',
    roleUpdateDenied: '当前权限不足，无法执行该角色调整。',
    roleUpdateConflict: '该成员角色已被其他管理员更新，请刷新后重试。',
    roleUpdateFailed: '保存成员角色失败，请稍后重试。',
    loadingMembers: '正在加载成员权限…',
    membersFailed: '成员权限加载失败，请重试。',
    noMembers: '未找到符合条件的成员。',
    revokeAdminTitle: '确认回收管理员权限',
    revokeAdminImpact: '回收管理员角色后，该成员将立即失去对应治理权限。请确认该调整符合岗位要求。',
    revokeAdminConfirm: '确认回收',
    // Allowlist tab
    allowlistFormCreate: '新增白名单',
    allowlistFormEdit: '编辑白名单',
    allowlistCancelEdit: '取消编辑',
    identifierTypeLabel: '标识类型',
    identifierValueLabel: '标识值',
    identifierValuePlaceholder: '例如：user@example.org / E1024',
    defaultRoleLabel: '初始业务角色',
    addEntry: '添加白名单',
    saveEntry: '保存修改',
    submitting: '提交中…',
    statusFilterLabel: '状态筛选',
    typeFilterLabel: '类型筛选',
    searchAllowlistLabel: '搜索白名单',
    searchAllowlistPlaceholder: '按标识值搜索白名单',
    statusActive: '生效中',
    statusDisabled: '已停用',
    colType: '类型',
    colIdentifier: '标识值',
    colDefaultRole: '初始角色',
    colStatus: '状态',
    edit: '编辑',
    enable: '启用',
    disable: '停用',
    disableTitle: '停用准入白名单',
    disableImpact: '停用后，匹配该标识的新成员将无法通过该白名单自动准入，已有会话不受影响。',
    disableConfirm: '确认停用',
    identifierRequired: '请输入标识值。',
    identifierNoWildcard: '标识值不支持通配符。',
    identifierInvalidEmail: '请输入有效的邮箱地址。',
    allowlistDuplicate: '该标识已存在于白名单中，请勿重复添加。',
    allowlistConflict: '白名单条目已被其他管理员修改，请刷新后重试。',
    allowlistSaveFailed: '保存白名单失败，请稍后重试。',
    allowlistToggleFailed: '更新白名单状态失败，请稍后重试。',
    allowlistUnavailable: '当前环境未启用动态准入白名单表。',
    loadingAllowlist: '正在加载准入白名单…',
    allowlistFailed: '准入白名单加载失败，请重试。',
    noAllowlist: '暂无符合条件的白名单记录。',
    typeEmail: '邮箱',
    typeFeishu: '飞书 Open ID',
    typeEmployeeNo: '工号',
    typeDepartment: '部门',
    // Audit tab
    metricActiveMembers: '活跃成员',
    metricActiveAllowlist: '生效白名单',
    metricActiveMcpKeys: '活跃 MCP 密钥',
    metricIncidents24h: '近 24h 拦截异常',
    summaryDomains: '已注册工作台',
    summaryMcpTools: '已注册 MCP 工具',
    categoryFilterLabel: '审计分类',
    auditStatusFilterLabel: '执行状态',
    categoryGovernance: '治理变更',
    categoryMcp: 'MCP 调用',
    auditOk: '成功',
    auditDenied: '已拒绝',
    auditError: '异常',
    colTime: '时间',
    colCategory: '分类',
    colActor: '操作人',
    colAction: '动作',
    colTarget: '目标',
    loadingAudit: '正在加载审计态势…',
    auditFailed: '审计态势加载失败，请重试。',
    noAudit: '暂无符合条件的审计记录。',
    // Domain labels
    domainPlatform: '平台治理',
    domainSystem: '系统基础',
    domainRd: '研发工作台',
    domainQms: '质量管理',
    domainPlanning: '项目计划',
    domainInsights: '数据洞察',
    domainHub: '经营总览',
    // Governance actions
    actSetRoles: '调整成员角色',
    actUpsertAllowlist: '维护准入白名单',
    actToggleAllowlist: '启停准入白名单',
    actListRoles: '查看角色清单',
    actListMembers: '查看成员清单',
    actListAllowlist: '查看准入白名单',
    actAuditOverview: '查看审计态势',
  } : {
    title: 'Admin center',
    subtitle: 'Manage cross-workbench member roles, access allowlist, and security audit posture.',
    close: 'Close',
    tabsLabel: 'Admin center tabs',
    tabMembers: 'Members',
    tabAllowlist: 'Allowlist',
    tabAudit: 'Audit',
    refresh: 'Refresh',
    retry: 'Retry',
    cancel: 'Cancel',
    save: 'Save',
    saving: 'Saving…',
    all: 'All',
    // Members tab
    searchMemberLabel: 'Search members',
    searchMemberPlaceholder: 'Search by name, username, or ID',
    domainFilterLabel: 'Workbench domain',
    roleFilterLabel: 'Filter by role',
    allDomains: 'All domains',
    allRoles: 'All roles',
    colMember: 'Member',
    colRoles: 'Roles',
    colDomains: 'Workbenches',
    colActions: 'Actions',
    inactive: 'Inactive',
    noRoles: 'None',
    adjustRoles: 'Adjust roles',
    closeEditor: 'Collapse',
    rootProtectedHint: 'Only root administrators can edit this account',
    editorTitle: 'Adjust member roles',
    editorHint: 'Keep at least one active role. Removing an administrator role requires confirmation.',
    roleRequired: 'Select at least one role.',
    roleUpdateDenied: 'You do not have permission to apply this role change.',
    roleUpdateConflict: 'Member roles were updated by another administrator. Refresh and try again.',
    roleUpdateFailed: 'Could not save member roles. Please try again.',
    loadingMembers: 'Loading member permissions…',
    membersFailed: 'Could not load members. Please retry.',
    noMembers: 'No matching members found.',
    revokeAdminTitle: 'Confirm administrator role removal',
    revokeAdminImpact: 'Removing an administrator role takes effect immediately and revokes governance access for this account.',
    revokeAdminConfirm: 'Remove role',
    // Allowlist tab
    allowlistFormCreate: 'Add allowlist entry',
    allowlistFormEdit: 'Edit allowlist entry',
    allowlistCancelEdit: 'Cancel edit',
    identifierTypeLabel: 'Identifier type',
    identifierValueLabel: 'Identifier value',
    identifierValuePlaceholder: 'e.g. user@example.org / E1024',
    defaultRoleLabel: 'Default role',
    addEntry: 'Add entry',
    saveEntry: 'Save changes',
    submitting: 'Submitting…',
    statusFilterLabel: 'Status filter',
    typeFilterLabel: 'Type filter',
    searchAllowlistLabel: 'Search allowlist',
    searchAllowlistPlaceholder: 'Search by identifier value',
    statusActive: 'Active',
    statusDisabled: 'Disabled',
    colType: 'Type',
    colIdentifier: 'Identifier',
    colDefaultRole: 'Default role',
    colStatus: 'Status',
    edit: 'Edit',
    enable: 'Enable',
    disable: 'Disable',
    disableTitle: 'Disable allowlist entry',
    disableImpact: 'Disabling this entry prevents new sign-ins matching this identifier from auto-enrolling via the allowlist.',
    disableConfirm: 'Disable entry',
    identifierRequired: 'Enter an identifier value.',
    identifierNoWildcard: 'Wildcards are not allowed in identifiers.',
    identifierInvalidEmail: 'Enter a valid email address.',
    allowlistDuplicate: 'This identifier already exists in the allowlist.',
    allowlistConflict: 'This allowlist entry was updated elsewhere. Refresh and try again.',
    allowlistSaveFailed: 'Could not save allowlist entry. Please try again.',
    allowlistToggleFailed: 'Could not update allowlist status. Please try again.',
    allowlistUnavailable: 'Dynamic access allowlist is not enabled in this environment.',
    loadingAllowlist: 'Loading allowlist…',
    allowlistFailed: 'Could not load allowlist. Please retry.',
    noAllowlist: 'No matching allowlist entries found.',
    typeEmail: 'Email',
    typeFeishu: 'Feishu Open ID',
    typeEmployeeNo: 'Employee No.',
    typeDepartment: 'Department',
    // Audit tab
    metricActiveMembers: 'Active members',
    metricActiveAllowlist: 'Active allowlist',
    metricActiveMcpKeys: 'Active MCP keys',
    metricIncidents24h: '24h blocked / errors',
    summaryDomains: 'Registered workbenches',
    summaryMcpTools: 'Registered MCP tools',
    categoryFilterLabel: 'Audit category',
    auditStatusFilterLabel: 'Outcome',
    categoryGovernance: 'Governance',
    categoryMcp: 'MCP calls',
    auditOk: 'Success',
    auditDenied: 'Denied',
    auditError: 'Error',
    colTime: 'Time',
    colCategory: 'Category',
    colActor: 'Actor',
    colAction: 'Action',
    colTarget: 'Target',
    loadingAudit: 'Loading audit posture…',
    auditFailed: 'Could not load audit posture. Please retry.',
    noAudit: 'No matching audit records found.',
    // Domain labels
    domainPlatform: 'Platform',
    domainSystem: 'System',
    domainRd: 'R&D',
    domainQms: 'Quality',
    domainPlanning: 'Planning',
    domainInsights: 'Insights',
    domainHub: 'Hub',
    // Governance actions
    actSetRoles: 'Set member roles',
    actUpsertAllowlist: 'Upsert allowlist',
    actToggleAllowlist: 'Toggle allowlist',
    actListRoles: 'List roles',
    actListMembers: 'List members',
    actListAllowlist: 'List allowlist',
    actAuditOverview: 'Audit overview',
  };
}

type AdminWords = ReturnType<typeof adminWords>;

function errorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const candidate = error as { status?: unknown; response?: { status?: unknown } };
  if (typeof candidate.status === 'number') return candidate.status;
  if (typeof candidate.response?.status === 'number') return candidate.response.status;
  return undefined;
}

async function fallbackFetch<T>(
  action: string,
  method: 'GET' | 'POST',
  payload?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const query = method === 'GET' && payload
    ? '?' + new URLSearchParams(
      Object.entries(payload)
        .filter(([, value]) => value !== undefined && value !== '')
        .map(([key, value]) => [key, String(value)]),
    ).toString()
    : '';
  const url = `/api/workbenchShell:${action}${query === '?' ? '' : query}`;
  const response = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
    body: method === 'POST' ? JSON.stringify(payload ?? {}) : undefined,
    signal,
  });
  if (!response.ok) {
    throw Object.assign(new Error('Request failed'), { status: response.status });
  }
  const body = await response.json() as { data?: T };
  return (body.data ?? body) as T;
}

function formatDateTime(value: string | null | undefined, chinese: boolean): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleString(chinese ? 'zh-CN' : 'en-US', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  });
}

function domainTitle(id: string, domainLabels: Map<string, string>, words: AdminWords): string {
  const fromRegistry = domainLabels.get(id);
  if (fromRegistry) return fromRegistry;
  switch (id) {
    case 'platform': return words.domainPlatform;
    case 'system': return words.domainSystem;
    case 'rd': return words.domainRd;
    case 'qms': return words.domainQms;
    case 'planning': return words.domainPlanning;
    case 'insights': return words.domainInsights;
    case 'hub': return words.domainHub;
    default: return id;
  }
}

function identifierTypeLabel(type: AllowlistIdentifierType, words: AdminWords): string {
  switch (type) {
    case 'email': return words.typeEmail;
    case 'feishu_open_id': return words.typeFeishu;
    case 'employee_no': return words.typeEmployeeNo;
    case 'department': return words.typeDepartment;
  }
}

function auditActionLabel(action: string, words: AdminWords): string {
  switch (action) {
    case 'adminSetMemberRoles': return words.actSetRoles;
    case 'adminUpsertAllowlist': return words.actUpsertAllowlist;
    case 'adminToggleAllowlist': return words.actToggleAllowlist;
    case 'adminListRoles': return words.actListRoles;
    case 'adminListMembers': return words.actListMembers;
    case 'adminListAllowlist': return words.actListAllowlist;
    case 'adminAuditOverview': return words.actAuditOverview;
    default: return action;
  }
}

export interface AdminCenterDialogProps {
  api: ShellAdminApi;
  domains: readonly WorkbenchDomain[];
  roles?: readonly string[];
  viewerKey?: string;
  chinese: boolean;
  close: () => void;
  trigger: React.RefObject<HTMLButtonElement>;
}

export function AdminCenterDialog({
  api, domains, roles, viewerKey, chinese, close, trigger,
}: AdminCenterDialogProps) {
  const words = useMemo(() => adminWords(chinese), [chinese]);
  const isRoot = useMemo(() => (roles ?? []).includes('root'), [roles]);
  const domainLabels = useMemo(
    () => new Map(domains.map(domain => [domain.id, domain.shortName || domain.displayTitle || domain.id])),
    [domains],
  );

  const [tab, setTab] = useState<AdminTab>('members');

  // Members tab state
  const [rolesData, setRolesData] = useState<AdminRolesResponse | null>(null);
  const [membersState, setMembersState] = useState<{ status: 'loading' | 'ready' | 'error'; data?: AdminMembersResponse }>({ status: 'loading' });
  const [memberKeyword, setMemberKeyword] = useState('');
  const [memberDomain, setMemberDomain] = useState<DomainFilter>('all');
  const [memberRole, setMemberRole] = useState('all');
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [editingBaselineRoles, setEditingBaselineRoles] = useState<string[]>([]);
  const [draftRoles, setDraftRoles] = useState<string[]>([]);
  const [savingRoles, setSavingRoles] = useState(false);
  const [roleSaveError, setRoleSaveError] = useState<string | null>(null);
  const [confirmAdminRevoke, setConfirmAdminRevoke] = useState<{
    member: AdminMemberItem;
    nextRoles: string[];
    expectedRoles: string[];
  } | null>(null);

  // Allowlist tab state
  const [allowlistState, setAllowlistState] = useState<{ status: 'loading' | 'ready' | 'error'; data?: AdminAllowlistResponse }>({ status: 'loading' });
  const [allowlistKeyword, setAllowlistKeyword] = useState('');
  const [allowlistStatusFilter, setAllowlistStatusFilter] = useState<'all' | AllowlistStatus>('all');
  const [allowlistTypeFilter, setAllowlistTypeFilter] = useState<'all' | AllowlistIdentifierType>('all');
  const [editingEntry, setEditingEntry] = useState<AdminAllowlistItem | null>(null);
  const [formType, setFormType] = useState<AllowlistIdentifierType>('email');
  const [formValue, setFormValue] = useState('');
  const [formRole, setFormRole] = useState<AllowlistSafeRole>('rd_member');
  const [submittingAllowlist, setSubmittingAllowlist] = useState(false);
  const [allowlistFormError, setAllowlistFormError] = useState<string | null>(null);
  const [disableTarget, setDisableTarget] = useState<AdminAllowlistItem | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [allowlistActionError, setAllowlistActionError] = useState<string | null>(null);

  // Audit tab state
  const [auditState, setAuditState] = useState<{ status: 'loading' | 'ready' | 'error'; data?: AdminAuditOverviewResponse }>({ status: 'loading' });
  const [auditCategory, setAuditCategory] = useState<'all' | AdminAuditCategory>('all');
  const [auditStatus, setAuditStatus] = useState<'all' | AdminAuditStatus>('all');

  const membersAbort = useRef<AbortController>();
  const allowlistAbort = useRef<AbortController>();
  const auditAbort = useRef<AbortController>();

  const loadRoles = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = api.adminListRoles
        ? await api.adminListRoles(signal)
        : await fallbackFetch<AdminRolesResponse>('adminListRoles', 'GET', undefined, signal);
      if (!signal?.aborted) setRolesData(data);
    } catch (error) {
      if (!isRequestCancellation(error) && !signal?.aborted) {
        // Keep existing roles if already loaded; members error state will handle full failure if needed.
      }
    }
  }, [api]);

  const closeRoleEditor = useCallback(() => {
    setEditingMemberId(null);
    setEditingBaselineRoles([]);
    setDraftRoles([]);
    setRoleSaveError(null);
    setConfirmAdminRevoke(null);
  }, []);

  const loadMembers = useCallback(async () => {
    membersAbort.current?.abort();
    const controller = membersAbort.current = new AbortController();
    setMembersState(previous => ({ status: 'loading', data: previous.data }));
    const params: { keyword?: string; domain?: string; role?: string } = {};
    if (memberKeyword.trim()) params.keyword = memberKeyword.trim();
    if (memberDomain !== 'all') params.domain = memberDomain;
    if (memberRole !== 'all') params.role = memberRole;
    try {
      const data = api.adminListMembers
        ? await api.adminListMembers(params, controller.signal)
        : await fallbackFetch<AdminMembersResponse>('adminListMembers', 'GET', params, controller.signal);
      if (!controller.signal.aborted) {
        setMembersState({ status: 'ready', data });
        closeRoleEditor();
      }
    } catch (error) {
      if (!isRequestCancellation(error) && !controller.signal.aborted) {
        setMembersState(previous => ({ status: 'error', data: previous.data }));
      }
    }
  }, [api, memberKeyword, memberDomain, memberRole, closeRoleEditor]);

  const loadAllowlist = useCallback(async () => {
    allowlistAbort.current?.abort();
    const controller = allowlistAbort.current = new AbortController();
    setAllowlistState(previous => ({ status: 'loading', data: previous.data }));
    const params: { keyword?: string; identifierType?: AllowlistIdentifierType; status?: AllowlistStatus } = {};
    if (allowlistKeyword.trim()) params.keyword = allowlistKeyword.trim();
    if (allowlistTypeFilter !== 'all') params.identifierType = allowlistTypeFilter;
    if (allowlistStatusFilter !== 'all') params.status = allowlistStatusFilter;
    try {
      const data = api.adminListAllowlist
        ? await api.adminListAllowlist(params, controller.signal)
        : await fallbackFetch<AdminAllowlistResponse>('adminListAllowlist', 'GET', params, controller.signal);
      if (!controller.signal.aborted) {
        setAllowlistState({ status: 'ready', data });
      }
    } catch (error) {
      if (!isRequestCancellation(error) && !controller.signal.aborted) {
        setAllowlistState(previous => ({ status: 'error', data: previous.data }));
      }
    }
  }, [api, allowlistKeyword, allowlistTypeFilter, allowlistStatusFilter]);

  const loadAudit = useCallback(async () => {
    auditAbort.current?.abort();
    const controller = auditAbort.current = new AbortController();
    setAuditState(previous => ({ status: 'loading', data: previous.data }));
    const params: { category?: AdminAuditCategory; status?: AdminAuditStatus } = {};
    if (auditCategory !== 'all') params.category = auditCategory;
    if (auditStatus !== 'all') params.status = auditStatus;
    try {
      const data = api.adminAuditOverview
        ? await api.adminAuditOverview(params, controller.signal)
        : await fallbackFetch<AdminAuditOverviewResponse>('adminAuditOverview', 'GET', params, controller.signal);
      if (!controller.signal.aborted) {
        setAuditState({ status: 'ready', data });
      }
    } catch (error) {
      if (!isRequestCancellation(error) && !controller.signal.aborted) {
        setAuditState(previous => ({ status: 'error', data: previous.data }));
      }
    }
  }, [api, auditCategory, auditStatus]);

  useEffect(() => {
    const controller = new AbortController();
    void loadRoles(controller.signal);
    return () => {
      controller.abort();
      membersAbort.current?.abort();
      allowlistAbort.current?.abort();
      auditAbort.current?.abort();
    };
  }, [loadRoles]);

  useEffect(() => {
    if (tab === 'members') void loadMembers();
  }, [tab, loadMembers]);

  useEffect(() => {
    if (tab === 'allowlist') void loadAllowlist();
  }, [tab, loadAllowlist]);

  useEffect(() => {
    if (tab === 'audit') void loadAudit();
  }, [tab, loadAudit]);

  const roleTitleMap = useMemo(
    () => new Map((rolesData?.items ?? []).map(item => [item.name, item.title || item.name])),
    [rolesData],
  );

  const openRoleEditor = (member: AdminMemberItem) => {
    if (editingMemberId === member.id) {
      closeRoleEditor();
      return;
    }
    setEditingMemberId(member.id);
    setEditingBaselineRoles([...member.roles]);
    setDraftRoles([...member.roles]);
    setRoleSaveError(null);
    setConfirmAdminRevoke(null);
  };

  const toggleDraftRole = (roleName: string) => {
    setRoleSaveError(null);
    setDraftRoles(previous =>
      previous.includes(roleName)
        ? previous.filter(item => item !== roleName)
        : [...previous, roleName],
    );
  };

  const commitMemberRoles = async (member: AdminMemberItem, nextRoles: string[], expectedRoles: string[]) => {
    setSavingRoles(true);
    setRoleSaveError(null);
    try {
      const payload: AdminSetRolesRequest = {
        userId: member.id,
        roles: [...nextRoles].sort(),
        expectedRoles: [...expectedRoles].sort(),
      };
      if (api.adminSetMemberRoles) {
        await api.adminSetMemberRoles(payload);
      } else {
        await fallbackFetch<AdminSetRolesResponse>('adminSetMemberRoles', 'POST', payload as unknown as Record<string, unknown>);
      }
      closeRoleEditor();
      await loadMembers();
    } catch (error) {
      if (!isRequestCancellation(error)) {
        setConfirmAdminRevoke(null);
        const status = errorStatus(error);
        if (status === 403) setRoleSaveError(words.roleUpdateDenied);
        else if (status === 409) setRoleSaveError(words.roleUpdateConflict);
        else setRoleSaveError(words.roleUpdateFailed);
      }
    } finally {
      setSavingRoles(false);
    }
  };

  const handleSaveRolesClick = (member: AdminMemberItem) => {
    if (!draftRoles.length) {
      setRoleSaveError(words.roleRequired);
      return;
    }
    const baselineRoles = [...editingBaselineRoles];
    const revokingAdmin = baselineRoles.some(role => PRIVILEGED_ROLES.has(role) && !draftRoles.includes(role));
    if (revokingAdmin) {
      setConfirmAdminRevoke({ member, nextRoles: [...draftRoles], expectedRoles: baselineRoles });
      return;
    }
    void commitMemberRoles(member, draftRoles, baselineRoles);
  };

  const resetAllowlistForm = () => {
    setEditingEntry(null);
    setFormType('email');
    setFormValue('');
    setFormRole('rd_member');
    setAllowlistFormError(null);
  };

  const startEditAllowlist = (entry: AdminAllowlistItem) => {
    setEditingEntry(entry);
    setFormType(entry.identifierType);
    setFormValue(entry.identifierValue);
    setFormRole(ALLOWLIST_SAFE_ROLES.includes(entry.defaultRole) ? entry.defaultRole : 'rd_member');
    setAllowlistFormError(null);
  };

  const handleAllowlistSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = formValue.trim();
    if (!trimmed) {
      setAllowlistFormError(words.identifierRequired);
      return;
    }
    if (trimmed.includes('*')) {
      setAllowlistFormError(words.identifierNoWildcard);
      return;
    }
    if (formType === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setAllowlistFormError(words.identifierInvalidEmail);
      return;
    }
    setSubmittingAllowlist(true);
    setAllowlistFormError(null);
    try {
      const payload: AdminUpsertAllowlistRequest = editingEntry
        ? {
          id: editingEntry.id,
          identifierType: formType,
          identifierValue: trimmed,
          defaultRole: formRole,
          status: editingEntry.status,
          lockVersion: editingEntry.lockVersion,
        }
        : {
          identifierType: formType,
          identifierValue: trimmed,
          defaultRole: formRole,
        };
      if (api.adminUpsertAllowlist) {
        await api.adminUpsertAllowlist(payload);
      } else {
        await fallbackFetch<AdminAllowlistItem>('adminUpsertAllowlist', 'POST', payload as unknown as Record<string, unknown>);
      }
      resetAllowlistForm();
      await loadAllowlist();
    } catch (error) {
      if (!isRequestCancellation(error)) {
        const status = errorStatus(error);
        if (status === 409) setAllowlistFormError(editingEntry ? words.allowlistConflict : words.allowlistDuplicate);
        else setAllowlistFormError(words.allowlistSaveFailed);
      }
    } finally {
      setSubmittingAllowlist(false);
    }
  };

  const commitToggleAllowlist = async (entry: AdminAllowlistItem, nextStatus: AllowlistStatus) => {
    setTogglingId(entry.id);
    setAllowlistActionError(null);
    try {
      const payload: AdminToggleAllowlistRequest = {
        id: entry.id,
        status: nextStatus,
        lockVersion: entry.lockVersion,
      };
      if (api.adminToggleAllowlist) {
        await api.adminToggleAllowlist(payload);
      } else {
        await fallbackFetch<AdminAllowlistItem>('adminToggleAllowlist', 'POST', payload as unknown as Record<string, unknown>);
      }
      setDisableTarget(null);
      if (editingEntry?.id === entry.id) resetAllowlistForm();
      await loadAllowlist();
    } catch (error) {
      if (!isRequestCancellation(error)) {
        const status = errorStatus(error);
        setAllowlistActionError(status === 409 ? words.allowlistConflict : words.allowlistToggleFailed);
      }
    } finally {
      setTogglingId(null);
    }
  };

  const tabItems = useMemo(() => [
    { key: 'members' as const, label: words.tabMembers },
    { key: 'allowlist' as const, label: words.tabAllowlist },
    { key: 'audit' as const, label: words.tabAudit },
  ], [words]);

  const roleGroups = useMemo(() => {
    if (!rolesData) return [];
    return DOMAIN_OPTIONS
      .map(domain => ({ domain, items: rolesData.groups[domain] ?? [] }))
      .filter(group => group.items.length > 0);
  }, [rolesData]);

  return <>
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogContent
        className="sw-admin-dialog"
        showCloseButton={false}
        onCloseAutoFocus={event => {
          event.preventDefault();
          trigger.current?.focus();
        }}
      >
        <DialogHeader className="sw-admin-header">
          <div className="sw-admin-title-row">
            <ShieldCheck size={18} strokeWidth={1.75} aria-hidden />
            <DialogTitle>{words.title}</DialogTitle>
          </div>
          <DialogDescription>{words.subtitle}</DialogDescription>
        </DialogHeader>
        <DialogClose className="sw-modal-close" aria-label={words.close} onClick={close}>
          <X size={16} aria-hidden />
        </DialogClose>

        <div className="sw-admin-tabs">
          <WorkbenchTabs<AdminTab>
            label={words.tabsLabel}
            items={tabItems}
            value={tab}
            onChange={setTab}
          />
        </div>

        <div className="sw-admin-body">
          {tab === 'members' && (
            <div className="sw-admin-section" data-slot="admin-panel-members">
              <div className="sw-admin-filter-bar">
                <div className="sw-admin-search-box">
                  <Search size={15} aria-hidden className="sw-admin-search-icon" />
                  <Input
                    aria-label={words.searchMemberLabel}
                    placeholder={words.searchMemberPlaceholder}
                    value={memberKeyword}
                    onChange={event => setMemberKeyword(event.target.value)}
                  />
                </div>
                <Select
                  label={words.domainFilterLabel}
                  value={memberDomain}
                  options={[
                    { value: 'all', label: words.allDomains },
                    ...DOMAIN_OPTIONS.map(domain => ({ value: domain, label: domainTitle(domain, domainLabels, words) })),
                  ]}
                  onValueChange={value => setMemberDomain(value as DomainFilter)}
                />
                <Select
                  label={words.roleFilterLabel}
                  value={memberRole}
                  options={[
                    { value: 'all', label: words.allRoles },
                    ...(rolesData?.items ?? []).map(role => ({ value: role.name, label: role.title || role.name })),
                  ]}
                  onValueChange={setMemberRole}
                />
                <Button variant="outline" size="sm" onClick={() => void loadMembers()}>
                  <RefreshCw size={14} aria-hidden />
                  <span>{words.refresh}</span>
                </Button>
              </div>

              {membersState.status === 'loading' && !membersState.data ? (
                <WorkbenchLoading message={words.loadingMembers} />
              ) : membersState.status === 'error' ? (
                <WorkbenchError
                  message={words.membersFailed}
                  retryLabel={words.retry}
                  onRetry={() => void loadMembers()}
                />
              ) : !membersState.data?.items.length ? (
                <WorkbenchEmpty message={words.noMembers} />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{words.colMember}</TableHead>
                      <TableHead>{words.colRoles}</TableHead>
                      <TableHead>{words.colDomains}</TableHead>
                      <TableHead>{words.colActions}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {membersState.data.items.map(member => {
                      const isEditing = editingMemberId === member.id;
                      const rootProtected = !isRoot && member.roles.includes('root');
                      return (
                        <React.Fragment key={member.id}>
                          <TableRow data-member-id={member.id}>
                            <TableCell>
                              <div className="sw-admin-member-cell">
                                <strong>{member.nickname || member.username || `#${member.id}`}</strong>
                                <span className="sw-admin-muted">{member.username ? `@${member.username}` : `#${member.id}`}</span>
                                {!member.active && <Badge variant="outline">{words.inactive}</Badge>}
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="sw-admin-badge-list">
                                {member.roles.length ? member.roles.map(role => (
                                  <Badge key={role} variant={PRIVILEGED_ROLES.has(role) ? 'default' : 'secondary'}>
                                    {roleTitleMap.get(role) ?? role}
                                  </Badge>
                                )) : <span className="sw-admin-muted">{words.noRoles}</span>}
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="sw-admin-badge-list">
                                {member.domains.map(domain => (
                                  <Badge key={domain} variant="outline">
                                    {domainTitle(domain, domainLabels, words)}
                                  </Badge>
                                ))}
                              </div>
                            </TableCell>
                            <TableCell>
                              <Button
                                variant={isEditing ? 'secondary' : 'outline'}
                                size="sm"
                                disabled={rootProtected}
                                title={rootProtected ? words.rootProtectedHint : undefined}
                                onClick={() => openRoleEditor(member)}
                              >
                                {isEditing ? words.closeEditor : words.adjustRoles}
                              </Button>
                            </TableCell>
                          </TableRow>
                          {isEditing && (
                            <TableRow data-slot="admin-member-role-editor">
                              <TableCell colSpan={4}>
                                <div className="sw-admin-role-editor">
                                  <div className="sw-admin-editor-head">
                                    <strong>{words.editorTitle}</strong>
                                    <span className="sw-admin-muted">{words.editorHint}</span>
                                  </div>
                                  <div className="sw-admin-role-groups">
                                    {roleGroups.map(group => (
                                      <div key={group.domain} className="sw-admin-role-group">
                                        <span className="sw-admin-label">{domainTitle(group.domain, domainLabels, words)}</span>
                                        <div className="sw-admin-role-checks">
                                          {group.items.map(role => {
                                            const checked = draftRoles.includes(role.name);
                                            const disabled = savingRoles
                                              || (!isRoot && role.name === 'root')
                                              || (viewerKey === member.id && PRIVILEGED_ROLES.has(role.name) && checked);
                                            return (
                                              <label key={role.name} className="sw-admin-role-check">
                                                <input
                                                  type="checkbox"
                                                  checked={checked}
                                                  disabled={disabled}
                                                  onChange={() => toggleDraftRole(role.name)}
                                                />
                                                <span>{role.title || role.name}</span>
                                              </label>
                                            );
                                          })}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                  {roleSaveError && <p className="sw-admin-inline-error" role="alert">{roleSaveError}</p>}
                                  <div className="sw-admin-editor-actions">
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      disabled={savingRoles}
                                      onClick={closeRoleEditor}
                                    >
                                      {words.cancel}
                                    </Button>
                                    <Button
                                      size="sm"
                                      disabled={savingRoles}
                                      onClick={() => handleSaveRolesClick(member)}
                                    >
                                      {savingRoles ? words.saving : words.save}
                                    </Button>
                                  </div>
                                </div>
                              </TableCell>
                            </TableRow>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </div>
          )}

          {tab === 'allowlist' && (
            <div className="sw-admin-section" data-slot="admin-panel-allowlist">
              {allowlistState.status === 'ready' && allowlistState.data && !allowlistState.data.available ? (
                <WorkbenchEmpty message={words.allowlistUnavailable} />
              ) : (
                <>
                  <form className="sw-admin-form-card" onSubmit={handleAllowlistSubmit} noValidate>
                    <div className="sw-admin-form-head">
                      <span className="sw-admin-form-title">
                        {editingEntry ? words.allowlistFormEdit : words.allowlistFormCreate}
                      </span>
                      {editingEntry && (
                        <Button type="button" variant="ghost" size="sm" onClick={resetAllowlistForm}>
                          {words.allowlistCancelEdit}
                        </Button>
                      )}
                    </div>
                    <div className="sw-admin-form-grid">
                      <div className="sw-admin-field">
                        <Label htmlFor="sw-admin-allowlist-type">{words.identifierTypeLabel}</Label>
                        <Select
                          id="sw-admin-allowlist-type"
                          label={words.identifierTypeLabel}
                          value={formType}
                          disabled={submittingAllowlist}
                          options={ALLOWLIST_TYPES.map(type => ({ value: type, label: identifierTypeLabel(type, words) }))}
                          onValueChange={value => {
                            setFormType(value as AllowlistIdentifierType);
                            if (allowlistFormError) setAllowlistFormError(null);
                          }}
                        />
                      </div>
                      <div className="sw-admin-field sw-admin-field-grow">
                        <Label htmlFor="sw-admin-allowlist-value">{words.identifierValueLabel}</Label>
                        <Input
                          id="sw-admin-allowlist-value"
                          value={formValue}
                          placeholder={words.identifierValuePlaceholder}
                          disabled={submittingAllowlist}
                          onChange={event => {
                            setFormValue(event.target.value);
                            if (allowlistFormError) setAllowlistFormError(null);
                          }}
                        />
                      </div>
                      <div className="sw-admin-field">
                        <Label htmlFor="sw-admin-allowlist-role">{words.defaultRoleLabel}</Label>
                        <Select
                          id="sw-admin-allowlist-role"
                          label={words.defaultRoleLabel}
                          value={formRole}
                          disabled={submittingAllowlist}
                          options={ALLOWLIST_SAFE_ROLES.map(role => ({ value: role, label: roleTitleMap.get(role) ?? role }))}
                          onValueChange={value => setFormRole(value as AllowlistSafeRole)}
                        />
                      </div>
                      <div className="sw-admin-form-submit">
                        <Button type="submit" disabled={submittingAllowlist}>
                          <Plus size={14} aria-hidden />
                          <span>
                            {submittingAllowlist
                              ? words.submitting
                              : editingEntry ? words.saveEntry : words.addEntry}
                          </span>
                        </Button>
                      </div>
                    </div>
                    {allowlistFormError && <p className="sw-admin-inline-error" role="alert">{allowlistFormError}</p>}
                  </form>

                  <div className="sw-admin-filter-bar">
                    <div className="sw-admin-search-box">
                      <Search size={15} aria-hidden className="sw-admin-search-icon" />
                      <Input
                        aria-label={words.searchAllowlistLabel}
                        placeholder={words.searchAllowlistPlaceholder}
                        value={allowlistKeyword}
                        onChange={event => setAllowlistKeyword(event.target.value)}
                      />
                    </div>
                    <Select
                      label={words.statusFilterLabel}
                      value={allowlistStatusFilter}
                      options={[
                        { value: 'all', label: words.all },
                        { value: 'active', label: words.statusActive },
                        { value: 'disabled', label: words.statusDisabled },
                      ]}
                      onValueChange={value => setAllowlistStatusFilter(value as 'all' | AllowlistStatus)}
                    />
                    <Select
                      label={words.typeFilterLabel}
                      value={allowlistTypeFilter}
                      options={[
                        { value: 'all', label: words.all },
                        ...ALLOWLIST_TYPES.map(type => ({ value: type, label: identifierTypeLabel(type, words) })),
                      ]}
                      onValueChange={value => setAllowlistTypeFilter(value as 'all' | AllowlistIdentifierType)}
                    />
                    <Button variant="outline" size="sm" onClick={() => void loadAllowlist()}>
                      <RefreshCw size={14} aria-hidden />
                      <span>{words.refresh}</span>
                    </Button>
                  </div>

                  {allowlistActionError && <p className="sw-admin-inline-error" role="alert">{allowlistActionError}</p>}

                  {allowlistState.status === 'loading' && !allowlistState.data ? (
                    <WorkbenchLoading message={words.loadingAllowlist} />
                  ) : allowlistState.status === 'error' ? (
                    <WorkbenchError
                      message={words.allowlistFailed}
                      retryLabel={words.retry}
                      onRetry={() => void loadAllowlist()}
                    />
                  ) : !allowlistState.data?.items.length ? (
                    <WorkbenchEmpty message={words.noAllowlist} />
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{words.colType}</TableHead>
                          <TableHead>{words.colIdentifier}</TableHead>
                          <TableHead>{words.colDefaultRole}</TableHead>
                          <TableHead>{words.colStatus}</TableHead>
                          <TableHead>{words.colActions}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {allowlistState.data.items.map(entry => (
                          <TableRow key={entry.id} data-allowlist-id={entry.id}>
                            <TableCell>{identifierTypeLabel(entry.identifierType, words)}</TableCell>
                            <TableCell><code className="sw-admin-code">{entry.identifierValue}</code></TableCell>
                            <TableCell>
                              <Badge variant="secondary">{roleTitleMap.get(entry.defaultRole) ?? entry.defaultRole}</Badge>
                            </TableCell>
                            <TableCell>
                              <Badge variant={entry.status === 'active' ? 'secondary' : 'outline'}>
                                {entry.status === 'active' ? words.statusActive : words.statusDisabled}
                              </Badge>
                            </TableCell>
                            <TableCell>
                              <div className="sw-admin-row-actions">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={togglingId === entry.id}
                                  onClick={() => startEditAllowlist(entry)}
                                >
                                  <Pencil size={13} aria-hidden />
                                  <span>{words.edit}</span>
                                </Button>
                                {entry.status === 'active' ? (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={togglingId === entry.id}
                                    onClick={() => {
                                      setAllowlistActionError(null);
                                      setDisableTarget(entry);
                                    }}
                                  >
                                    {words.disable}
                                  </Button>
                                ) : (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={togglingId === entry.id}
                                    onClick={() => void commitToggleAllowlist(entry, 'active')}
                                  >
                                    {words.enable}
                                  </Button>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </>
              )}
            </div>
          )}

          {tab === 'audit' && (
            <div className="sw-admin-section" data-slot="admin-panel-audit">
              {auditState.status === 'loading' && !auditState.data ? (
                <WorkbenchLoading message={words.loadingAudit} />
              ) : auditState.status === 'error' ? (
                <WorkbenchError
                  message={words.auditFailed}
                  retryLabel={words.retry}
                  onRetry={() => void loadAudit()}
                />
              ) : auditState.data ? (
                <>
                  <div className="sw-admin-posture-grid" data-slot="admin-posture-grid">
                    <div className="sw-admin-metric-card" data-metric="activeMembers">
                      <span className="sw-admin-label">{words.metricActiveMembers}</span>
                      <strong className="sw-admin-metric-value">{auditState.data.metrics.activeMembers}</strong>
                    </div>
                    <div className="sw-admin-metric-card" data-metric="activeAllowlist">
                      <span className="sw-admin-label">{words.metricActiveAllowlist}</span>
                      <strong className="sw-admin-metric-value">
                        {auditState.data.metrics.allowlistAvailable ? auditState.data.metrics.activeAllowlist : '—'}
                      </strong>
                    </div>
                    <div className="sw-admin-metric-card" data-metric="activeMcpKeys">
                      <span className="sw-admin-label">{words.metricActiveMcpKeys}</span>
                      <strong className="sw-admin-metric-value">{auditState.data.metrics.activeMcpKeys}</strong>
                    </div>
                    <div className="sw-admin-metric-card" data-metric="incidents24h">
                      <span className="sw-admin-label">{words.metricIncidents24h}</span>
                      <strong className="sw-admin-metric-value">{auditState.data.metrics.incidents24h}</strong>
                    </div>
                  </div>

                  <div className="sw-admin-summary-strip" data-slot="admin-posture-summary">
                    <span>{words.summaryDomains}: <strong>{auditState.data.metrics.registeredDomains}</strong></span>
                    <span>{words.summaryMcpTools}: <strong>{auditState.data.metrics.mcpTools}</strong></span>
                  </div>

                  <div className="sw-admin-filter-bar">
                    <Select
                      label={words.categoryFilterLabel}
                      value={auditCategory}
                      options={[
                        { value: 'all', label: words.all },
                        { value: 'governance', label: words.categoryGovernance },
                        { value: 'mcp', label: words.categoryMcp },
                      ]}
                      onValueChange={value => setAuditCategory(value as 'all' | AdminAuditCategory)}
                    />
                    <Select
                      label={words.auditStatusFilterLabel}
                      value={auditStatus}
                      options={[
                        { value: 'all', label: words.all },
                        { value: 'ok', label: words.auditOk },
                        { value: 'denied', label: words.auditDenied },
                        { value: 'error', label: words.auditError },
                      ]}
                      onValueChange={value => setAuditStatus(value as 'all' | AdminAuditStatus)}
                    />
                    <Button variant="outline" size="sm" onClick={() => void loadAudit()}>
                      <RefreshCw size={14} aria-hidden />
                      <span>{words.refresh}</span>
                    </Button>
                  </div>

                  {!auditState.data.items.length ? (
                    <WorkbenchEmpty message={words.noAudit} />
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{words.colTime}</TableHead>
                          <TableHead>{words.colCategory}</TableHead>
                          <TableHead>{words.colActor}</TableHead>
                          <TableHead>{words.colAction}</TableHead>
                          <TableHead>{words.colTarget}</TableHead>
                          <TableHead>{words.colStatus}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {auditState.data.items.map(item => (
                          <TableRow key={`${item.category}:${item.id}`}>
                            <TableCell>{formatDateTime(item.created_at, chinese)}</TableCell>
                            <TableCell>
                              <Badge variant={item.category === 'governance' ? 'secondary' : 'outline'}>
                                {item.category === 'governance' ? words.categoryGovernance : words.categoryMcp}
                              </Badge>
                            </TableCell>
                            <TableCell>
                              <code className="sw-admin-code">#{String(item.actor_user_id)}</code>
                            </TableCell>
                            <TableCell>
                              <code className="sw-admin-code">{auditActionLabel(item.action, words)}</code>
                            </TableCell>
                            <TableCell>
                              <span className="sw-admin-muted">
                                {item.target_type ? `${item.target_type}${item.target_id ? `:${item.target_id}` : ''}` : '—'}
                              </span>
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant={
                                  item.status === 'ok'
                                    ? 'secondary'
                                    : item.status === 'denied'
                                      ? 'outline'
                                      : 'destructive'
                                }
                              >
                                {item.status === 'ok'
                                  ? words.auditOk
                                  : item.status === 'denied'
                                    ? words.auditDenied
                                    : words.auditError}
                              </Badge>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </>
              ) : null}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>

    <ConfirmDangerDialog
      open={confirmAdminRevoke != null}
      onOpenChange={open => { if (!open && !savingRoles) setConfirmAdminRevoke(null); }}
      title={words.revokeAdminTitle}
      description={confirmAdminRevoke
        ? `${confirmAdminRevoke.member.nickname || confirmAdminRevoke.member.username || `#${confirmAdminRevoke.member.id}`}`
        : undefined}
      impactSummary={words.revokeAdminImpact}
      confirmLabel={words.revokeAdminConfirm}
      cancelLabel={words.cancel}
      loading={savingRoles}
      onConfirm={() => {
        if (confirmAdminRevoke) {
          void commitMemberRoles(
            confirmAdminRevoke.member,
            confirmAdminRevoke.nextRoles,
            confirmAdminRevoke.expectedRoles,
          );
        }
      }}
    />

    <ConfirmDangerDialog
      open={disableTarget != null}
      onOpenChange={open => { if (!open && !togglingId) setDisableTarget(null); }}
      title={words.disableTitle}
      description={disableTarget ? `${identifierTypeLabel(disableTarget.identifierType, words)}: ${disableTarget.identifierValue}` : undefined}
      impactSummary={words.disableImpact}
      confirmLabel={words.disableConfirm}
      cancelLabel={words.cancel}
      loading={togglingId != null}
      onConfirm={() => {
        if (disableTarget) void commitToggleAllowlist(disableTarget, 'disabled');
      }}
    />
  </>;
}
