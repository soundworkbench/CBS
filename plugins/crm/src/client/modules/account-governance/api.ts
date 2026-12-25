import type {
  AccountGrade,
  AccountSegment,
  AccountStatus,
  CollaborationLevel,
  OwnershipType,
} from '../../../shared/account-domain';
import { CrmApiError, type LeadView } from '../../api';

export type GovernanceExportColumn =
  | 'name'
  | 'accountCode'
  | 'grade'
  | 'status'
  | 'productLine'
  | 'ownershipType'
  | 'lastFollowAt'
  | 'lastDealAt'
  | 'historicalDealAmount'
  | 'owner'
  | 'region';

export const DEFAULT_EXPORT_COLUMNS: readonly GovernanceExportColumn[] = [
  'name',
  'grade',
  'status',
  'productLine',
  'ownershipType',
  'lastFollowAt',
  'historicalDealAmount',
  'owner',
];

export interface DecisionOrgchartNode {
  code: string;
  role: string | null;
}

export interface DecisionOrgchartEdge {
  from: string;
  to: string;
}

export interface DecisionOrgchartResponse {
  nodes: DecisionOrgchartNode[];
  edges: DecisionOrgchartEdge[];
  repairRequired: boolean;
}

export interface MaskedCollaborator {
  userId: string | null;
  userName: string;
  accessLevel: CollaborationLevel;
}

export interface SafeMergeDifference {
  field: string;
  sourceFilled: boolean;
  targetFilled: boolean;
  keep: 'target' | 'source' | 'combined';
}

export interface SafeMergeMigrationCounts {
  contacts: number;
  leads: number;
  deals: number;
  drafts: number;
  files: number;
  recordings: number;
  attachments: number;
  collaborators: number;
  partnerLinks: number;
  aliases: number;
}

export interface SafeMergeTeamChange {
  member: string;
  accessLevel: CollaborationLevel;
}

export interface SafeMergePreviewResponse {
  allowed: true;
  source: { id: string; version: number };
  target: { id: string; version: number };
  sourceVersion: number;
  targetVersion: number;
  sourceWillDeactivate: true;
  differences: SafeMergeDifference[];
  migration: SafeMergeMigrationCounts;
  conflicts: string[];
  teamChanges: SafeMergeTeamChange[];
  previewDigest: string;
  expiresAt: number;
}

export interface SafeMergeCommitPayload {
  sourceId: string;
  targetId: string;
  sourceVersion: number;
  targetVersion: number;
  confirmed: true;
  previewDigest: string;
  expiresAt: number;
}

export interface SafeMergeCommitResponse {
  account: { id: string; version: number };
  mergedId: string;
  migrated: SafeMergeMigrationCounts;
}

export interface MergeSnapshotEntry {
  merged_at: string;
  audit_id: string | number;
  snapshot: {
    before?: { source?: { id: string; version: number }; target?: { id: string; version: number } };
    after?: {
      source?: { id: string; version: number };
      target?: { id: string; version: number };
      differences?: SafeMergeDifference[];
      migration?: Partial<SafeMergeMigrationCounts>;
    };
  };
}

export interface GovernedExportPayload {
  view?: LeadView;
  keyword?: string;
  grade?: AccountGrade;
  status?: AccountStatus;
  region?: string;
  productLine?: string;
  ownershipType?: OwnershipType;
  ownerId?: string;
  parentGroupId?: string;
  segment?: AccountSegment;
  sortBy?: string;
  sortDirection?: 'asc' | 'desc';
  visibleColumns: readonly GovernanceExportColumn[];
}

export interface GovernedExportResponse {
  exportId: string;
  columns: string[];
  total: number;
  filename: string;
  csv: string;
}

const ERROR_MESSAGES: Record<string, string> = {
  REPORT_CYCLE: '汇报关系存在自指或循环引用，已拒绝本次保存。',
  REPORT_TARGET_INVALID: '所选上级联系人不属于当前客户，已拒绝跨客户关联。',
  COLLABORATOR_OUT_OF_SCOPE: '目标成员不在当前产线授权范围内，无法加入协作团队。',
  COLLABORATOR_IS_OWNER: '客户主责人已拥有完整权限，无需重复添加为协作成员。',
  COLLABORATOR_IDENTITY_CONFLICT: '协作成员身份标识冲突，请刷新后核对。',
  UNION_ID_UNAVAILABLE: '目标成员缺少统一身份标识，暂无法授予协作权限。',
  LEGAL_ENTITY_UNVERIFIED: '来源或目标法人主体尚未完成核验，禁止合并。',
  LEGAL_ENTITY_MISMATCH: '来源与目标法人名称不一致，禁止合并。',
  CREDIT_CODE_MISMATCH: '统一社会信用代码冲突，禁止合并。',
  ERP_CODE_MISMATCH: 'ERP 客商编码不一致，禁止合并。',
  ENTITY_ISOLATED: '合资、高校科研或已开启实体隔离的客户禁止合并。',
  NO_EQUITY_RELATION: '独立主体间无股权归属关系，同名不足以合并。',
  GROUP_MERGE_FORBIDDEN: '集团母节点存在下属主体，禁止直接合并。',
  CONTACT_DUPLICATE: '两端存在重复联系人记录，请先清理后再合并。',
  REPORT_CONFLICT: '两端联系人存在异常汇报关系，请先修正后再合并。',
  COLLABORATOR_CONFLICT: '两端协作成员权限级别冲突，请先统一后再合并。',
  VERSION_CONFLICT: '客户档案或关联数据版本已变更，请重新预览后再确认。',
  PREVIEW_EXPIRED: '合并预览已过期或数据已变化，请重新生成预览。',
  REFERENCES_CHANGED: '关联对象在合并期间发生变化，已自动回滚，请重新预览。',
  EXPORT_ROW_LIMIT: '当前命中记录超过单次导出上限，请缩小筛选范围后重试。',
  EXPORT_DAILY_LIMIT: '今日个人导出额度已达上限，请明日再试或联系管理员。',
  EXPORT_CHANGED: '导出期间数据快照发生变化，请重试。',
  AUDIT_UNAVAILABLE: '审计写入不可用，本次操作已安全中止且未输出任何数据。',
  POLICY_UNAVAILABLE: '权限策略暂不可用，操作已被安全拒绝。',
};

export function describeGovernanceError(error: unknown, fallback: string): string {
  if (error instanceof CrmApiError) {
    if (error.code && ERROR_MESSAGES[error.code]) return ERROR_MESSAGES[error.code];
    if (error.status === 401) return '登录态已失效，请重新登录后访问。';
    if (error.status === 403) return '当前账号无权执行该操作或授权已被撤回。';
    if (error.status === 429) return ERROR_MESSAGES.EXPORT_ROW_LIMIT;
    if (error.message) return error.message;
  }
  return fallback;
}

function hostAuthHeaders(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  const headers: Record<string, string> = {};
  try {
    const token = window.localStorage?.getItem('NOCOBASE_TOKEN');
    if (token) headers.Authorization = `Bearer ${token}`;
    const role = window.localStorage?.getItem('NOCOBASE_ROLE');
    if (role) headers['X-Role'] = role;
  } catch {
    // Ignore storage access errors in restricted environments.
  }
  return headers;
}

function buildQuery(params?: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
    }
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

async function governanceRequest<T>(
  url: string,
  options?: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal },
): Promise<T> {
  const response = await fetch(url, {
    method: options?.method ?? 'GET',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      ...hostAuthHeaders(),
      ...(options?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    signal: options?.signal,
  });

  if (!response.ok) {
    let code: string | undefined;
    let message = `请求失败 (${response.status})`;
    try {
      const parsed = (await response.json()) as {
        code?: string;
        message?: string;
        error?: string | { code?: string; message?: string };
        errors?: Array<{ code?: string; message?: string }>;
      };
      const first = parsed.errors?.[0];
      const errObj = typeof parsed.error === 'object' && parsed.error ? parsed.error : undefined;
      code = parsed.code ?? errObj?.code ?? first?.code;
      message =
        parsed.message ??
        errObj?.message ??
        first?.message ??
        (typeof parsed.error === 'string' ? parsed.error : message);
    } catch {
      // Keep default HTTP status message.
    }
    throw new CrmApiError(response.status, code ?? 'REQUEST_FAILED', message);
  }

  const payload: unknown = await response.json();
  if (
    payload &&
    typeof payload === 'object' &&
    Object.keys(payload).length === 1 &&
    'data' in payload &&
    payload.data !== null &&
    typeof payload.data === 'object' &&
    !Array.isArray(payload.data)
  ) {
    return payload.data as T;
  }
  return payload as T;
}

export function fetchDecisionOrgchart(
  accountId: string,
  signal?: AbortSignal,
): Promise<DecisionOrgchartResponse> {
  return governanceRequest<DecisionOrgchartResponse>(
    `/api/crmWorkbench:decisionOrgchart${buildQuery({ accountId })}`,
    { signal },
  );
}

export function setAccountCollaborator(payload: {
  accountId: string;
  userId: string;
  accessLevel: CollaborationLevel;
}): Promise<{ accountId: string; userId: string; accessLevel: CollaborationLevel }> {
  return governanceRequest(`/api/crmWorkbench:setCollaborator`, {
    method: 'POST',
    body: payload,
  });
}

export function removeAccountCollaborator(payload: {
  accountId: string;
  userId: string;
}): Promise<{ accountId: string; userId: string; removed: boolean }> {
  return governanceRequest(`/api/crmWorkbench:removeCollaborator`, {
    method: 'POST',
    body: payload,
  });
}

export function previewSafeMerge(payload: {
  sourceId: string;
  targetId: string;
}): Promise<SafeMergePreviewResponse> {
  return governanceRequest<SafeMergePreviewResponse>(`/api/crmWorkbench:previewMergeAccounts`, {
    method: 'POST',
    body: payload,
  });
}

export function commitSafeMerge(
  payload: SafeMergeCommitPayload,
): Promise<SafeMergeCommitResponse> {
  return governanceRequest<SafeMergeCommitResponse>(`/api/crmWorkbench:mergeAccounts`, {
    method: 'POST',
    body: payload,
  });
}

export function fetchAccountMergeHistory(
  accountId: string,
  signal?: AbortSignal,
): Promise<{ items: MergeSnapshotEntry[] }> {
  return governanceRequest<{ items: MergeSnapshotEntry[] }>(
    `/api/crmWorkbench:accountMergeHistory${buildQuery({ accountId })}`,
    { signal },
  );
}

export function exportGovernedAccounts(
  payload: GovernedExportPayload,
): Promise<GovernedExportResponse> {
  return governanceRequest<GovernedExportResponse>(`/api/crmWorkbench:exportAccounts`, {
    method: 'POST',
    body: payload,
  });
}
