import type { LeadGrade, LeadIntent, LeadStatus, ScoreFactor } from '../shared/lead-domain';
import type { CrmRole } from '../shared/roles';

export type LeadView = 'personal' | 'management';

export interface CrmAccess {
  roles: CrmRole[];
  productLines: string[];
  readOnly: boolean;
}

export interface LeadMetadata {
  productLines: string[];
  region: string;
  roles: CrmRole[];
  views: LeadView[];
  stages: ReadonlyArray<{ status: LeadStatus; label: string }>;
  transitions: Record<LeadStatus, LeadStatus[]>;
  grades: readonly LeadGrade[];
  capabilities: {
    registryVerify: boolean;
    convertToDeal: boolean;
    dedupSources: string[];
  };
}

export interface LeadRecord {
  id: string;
  leadCode: string;
  company: string;
  contactName: string | null;
  phone: string | null;
  source: string;
  proxyPurchase: boolean;
  designatedBrand: string | null;
  terminalCompany: string | null;
  region: string;
  productLine: string;
  department: string;
  team: string;
  ownerId: string;
  leaderId: string | null;
  createdBy: string;
  status: LeadStatus;
  intent: LeadIntent | null;
  nextFollowAt: string | null;
  needsConfirmation: string[];
  registryStatus: string;
  score: number;
  grade: LeadGrade;
  factors: ScoreFactor[];
  dealId: string | null;
  accountId?: string | null;
  invalidReason?: string | null;
  voidReason?: string | null;
  version: number;
  statusChangedAt: string;
  createdAt: string;
  updatedAt: string;
  requirementSummary?: string | null;
  recommendedSolution?: string | null;
  firstCallAdvice?: string | null;
  contactTitle?: string | null;
  wechat?: string | null;
  email?: string | null;
  ownerName?: string | null;
  channelCategory?: string | null;
  audioUrl?: string | null;
  entryMethod?: string | null;
  contactId?: string | null;
  overdue?: boolean;
  reviewCount?: number;
}

export interface LeadEventRecord {
  id: string;
  kind: string;
  actorId: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface LeadDetailResponse {
  lead: LeadRecord;
  events: LeadEventRecord[];
}

export interface LeadListResponse {
  view: LeadView;
  page: number;
  pageSize: number;
  total: number;
  emptyReason: 'NO_DATA' | 'NO_MATCH' | null;
  items: LeadRecord[];
}

export interface LeadAnalyticsResponse {
  view: LeadView;
  total: number;
  overdue: number;
  byStatus: Record<string, number>;
  byGrade: Record<string, number>;
  bySource: Record<string, number>;
  overdueRule: {
    workHours: number;
    holidaysConfigured: boolean;
  };
}

export interface StageBoardColumnData {
  status: LeadStatus;
  label: string;
  count: number;
  transitions: LeadStatus[];
  items: LeadRecord[];
}

export interface StageBoardResponse {
  view: LeadView;
  stages: StageBoardColumnData[];
}

export interface DedupSourceMatch {
  source: string;
  status: 'checked' | 'unavailable';
  matched: boolean | null;
  masked: boolean;
  reference: { id?: string; leadCode?: string; company?: string } | string | null;
}

export interface DedupCheckResponse {
  checked: boolean;
  reason?: string;
  duplicate: boolean;
  complete?: boolean;
  sources: DedupSourceMatch[];
}

export interface IntakeResponse {
  created: boolean;
  merged: boolean;
  reviewRequired: boolean;
  eventPersisted: boolean;
  replayed: boolean;
  masked: boolean;
  lead: LeadRecord | null;
  extracted?: {
    company: string | null;
    intent: LeadIntent | null;
    nextFollowAt: string | null;
    confidence: Record<string, number>;
    needsConfirmation: string[];
  };
}

export interface MutationResponse {
  replayed: boolean;
  lead: LeadRecord;
  detail?: Record<string, unknown>;
}

export interface RegistryVerifyResponse extends MutationResponse {
  skipped: boolean;
  reason?: string;
}

export interface ConvertToDealResponse {
  replayed: boolean;
  dealId: string | null;
  lead: LeadRecord;
}

export interface LeadFilterQuery {
  view: LeadView;
  status?: LeadStatus;
  grade?: LeadGrade;
  source?: string;
  keyword?: string;
  overdue?: boolean;
  page?: number;
  pageSize?: number;
}

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: '请先登录后再访问销售工作台',
  CRM_ACCESS_DENIED: '当前账号暂无访问销售线索的权限',
  IMPERSONATE_READONLY: '当前为只读预览会话，禁止写入操作',
  VERSION_CONFLICT: '该线索已被他人更新，已回滚为最新状态，请刷新后重试',
  STATUS_CONFLICT: '当前线索状态不支持此操作，请刷新后确认',
  ILLEGAL_TRANSITION: '目标阶段不在允许流转路径内，已自动回滚',
  REASON_REQUIRED: '请先选择或填写原因再提交',
  LEAD_DELETE_DENIED: '仅销售管理员可以删除线索',
  AUDIT_UNAVAILABLE: '审计服务暂不可用，本次操作未生效，请稍后重试',
  REGISTRY_NOT_CONFIGURED: '主体核验服务暂未配置（503），当前无法在线核验',
  REGISTRY_UNAVAILABLE: '主体核验上游服务暂时不可用（503），请稍后重试',
  DEAL_NOT_READY: '下游商机模块尚未就绪（503），暂不可原地转化',
  COMPANY_OR_PHONE_REQUIRED: '请至少填写公司名称或有效手机号',
  REQUIREMENT_REQUIRED: '请先填写客户需求与应用场景',
  REVEAL_OWNER_ONLY: '仅当前线索跟进人可查看明文联系方式',
  TRANSCRIPT_REQUIRED: '请输入语音转写内容后再预填',
  CONTACT_DATA_FORBIDDEN: '文本字段中不能包含手机号、座机或邮箱，请在手机号栏填写',
  LEADER_NOT_FOUND: '未找到匹配的团队负责人，请手动指定负责人编号',
  LEADER_NOT_ELIGIBLE: '指定的负责人不符合当前产线与区域授权要求',
  OWNER_NOT_ELIGIBLE: '目标跟进人不具备销售承接资格',
  OWNER_OUT_OF_SCOPE: '目标跟进人不在当前线索产线或区域范围内',
  ROUTE_NOT_FOUND: '未匹配到自动路由规则，请手动指派',
  EVENT_KEY_CONFLICT: '重复提交冲突，请刷新后重试',
};

export class CrmApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message?: string) {
    super(message || ERROR_MESSAGES[code] || defaultStatusMessage(status));
    this.name = 'CrmApiError';
    this.status = status;
    this.code = code;
  }
}

function defaultStatusMessage(status: number): string {
  if (status === 401) return ERROR_MESSAGES.UNAUTHENTICATED;
  if (status === 403) return ERROR_MESSAGES.CRM_ACCESS_DENIED;
  if (status === 409) return '数据版本或状态冲突，请刷新后重试';
  if (status === 503) return '关联服务暂不可用（503），请稍后重试';
  return '请求未能完成，请稍后重试';
}

function hostAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const token = window.localStorage.getItem('NOCOBASE_TOKEN')?.trim();
      const authenticator = window.localStorage.getItem('NOCOBASE_AUTH')?.trim();
      if (token) headers.Authorization = `Bearer ${token}`;
      if (authenticator) headers['X-Authenticator'] = authenticator;
    }
  } catch {
    // Host cookie authentication remains available when localStorage is blocked.
  }
  return headers;
}

function readPreviewUserParam(): { present: boolean; value: string } {
  try {
    if (typeof window !== 'undefined' && window.location?.search) {
      const sp = new URLSearchParams(window.location.search);
      if (sp.has('previewUserId')) {
        return { present: true, value: sp.get('previewUserId')?.trim() ?? '' };
      }
    }
  } catch {
    return { present: false, value: '' };
  }
  return { present: false, value: '' };
}

export function isPreviewSession(): boolean {
  return readPreviewUserParam().present;
}

function buildQuery(params?: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams();
  const preview = readPreviewUserParam();
  if (preview.present) sp.set('previewUserId', preview.value);
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') {
        sp.set(key, String(value));
      }
    }
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

async function parseErrorResponse(response: Response): Promise<CrmApiError> {
  try {
    const payload = (await response.json()) as {
      error?: { code?: string; message?: string };
      errors?: Array<{ code?: string; message?: string }>;
      code?: string;
      message?: string;
    };
    const item = payload?.error ?? payload?.errors?.[0];
    const code = String(item?.code ?? payload?.code ?? (item?.message && ERROR_MESSAGES[item.message] ? item.message : 'REQUEST_FAILED'));
    const rawMessage = item?.message ?? payload?.message;
    const message = ERROR_MESSAGES[code] ?? (rawMessage && ERROR_MESSAGES[rawMessage]) ?? rawMessage ?? defaultStatusMessage(response.status);
    return new CrmApiError(response.status, code, String(message));
  } catch {
    return new CrmApiError(response.status, 'REQUEST_FAILED', defaultStatusMessage(response.status));
  }
}

async function requestJson<T>(
  url: string,
  options?: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal },
): Promise<T> {
  const method = options?.method ?? 'GET';
  const response = await fetch(url, {
    method,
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
    throw await parseErrorResponse(response);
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

let eventCounter = 0;

export function makeEventKey(prefix: string): string {
  eventCounter += 1;
  const stamp = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${stamp}_${eventCounter}_${rand}`;
}

export function isAuthError(error: unknown): error is CrmApiError {
  return error instanceof CrmApiError && (error.status === 401 || error.status === 403);
}

export function fetchAccess(signal?: AbortSignal): Promise<CrmAccess> {
  return requestJson<CrmAccess>(`/api/crmWorkbench:access${buildQuery()}`, { signal });
}

function isLeadMetadata(value: unknown): value is LeadMetadata {
  if (!value || typeof value !== 'object') return false;
  const meta = value as Record<string, unknown>;
  return (
    ['roles', 'stages', 'productLines', 'views', 'grades'].every(key => Array.isArray(meta[key])) &&
    Boolean(meta.transitions) &&
    typeof meta.transitions === 'object' &&
    !Array.isArray(meta.transitions)
  );
}

export async function fetchLeadMetadata(signal?: AbortSignal): Promise<LeadMetadata> {
  const payload = await requestJson<unknown>(`/api/crmWorkbench:leadMetadata${buildQuery()}`, { signal });
  if (!isLeadMetadata(payload)) {
    throw new CrmApiError(502, 'METADATA_INVALID', '销售线索配置返回不完整，请稍后重试');
  }
  return payload;
}

export function fetchLeadList(query: LeadFilterQuery, signal?: AbortSignal): Promise<LeadListResponse> {
  return requestJson<LeadListResponse>(
    `/api/crmWorkbench:leadList${buildQuery({
      view: query.view,
      status: query.status,
      grade: query.grade,
      source: query.source,
      keyword: query.keyword,
      overdue: query.overdue ? 'true' : undefined,
      page: query.page,
      pageSize: query.pageSize,
    })}`,
    { signal },
  );
}

export function fetchLeadAnalytics(query: Omit<LeadFilterQuery, 'page' | 'pageSize'>, signal?: AbortSignal): Promise<LeadAnalyticsResponse> {
  return requestJson<LeadAnalyticsResponse>(
    `/api/crmWorkbench:leadAnalytics${buildQuery({
      view: query.view,
      status: query.status,
      grade: query.grade,
      source: query.source,
      keyword: query.keyword,
      overdue: query.overdue ? 'true' : undefined,
    })}`,
    { signal },
  );
}

export function fetchStageBoard(query: Omit<LeadFilterQuery, 'page' | 'pageSize'>, signal?: AbortSignal): Promise<StageBoardResponse> {
  return requestJson<StageBoardResponse>(
    `/api/crmWorkbench:stageBoard${buildQuery({
      view: query.view,
      status: query.status,
      grade: query.grade,
      source: query.source,
      keyword: query.keyword,
      overdue: query.overdue ? 'true' : undefined,
    })}`,
    { signal },
  );
}

export function fetchLeadDetail(leadId: string, signal?: AbortSignal): Promise<LeadDetailResponse> {
  return requestJson<LeadDetailResponse>(`/api/crmWorkbench:leadGet${buildQuery({ leadId })}`, { signal });
}

export function checkLeadDedup(phone: string, signal?: AbortSignal): Promise<DedupCheckResponse> {
  return requestJson<DedupCheckResponse>(`/api/crmWorkbench:dedupCheck${buildQuery()}`, {
    method: 'POST',
    body: { phone },
    signal,
  });
}

export interface CreateLeadPayload {
  eventKey: string;
  region?: string;
  productLine?: string;
  company?: string;
  companyName?: string;
  contactName?: string;
  phone?: string;
  source?: string;
  proxyPurchase?: boolean;
  designatedBrand?: string;
  terminalCompany?: string;
  intent?: LeadIntent;
  nextFollowAt?: string;
  requirementSummary?: string;
  recommendedSolution?: string;
  firstCallAdvice?: string;
}

export function createLead(payload: CreateLeadPayload): Promise<IntakeResponse> {
  return requestJson<IntakeResponse>(`/api/crmWorkbench:createLead${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export interface SuggestLeadPayload {
  requirementSummary: string;
  productLine?: string;
  source?: string;
  companyName?: string;
  proxyPurchase?: boolean;
  designatedBrand?: string;
}

export interface LeadSuggestionResponse {
  productLine: string;
  source: string;
  intent: LeadIntent;
  score: number;
  grade: LeadGrade;
  factors: ScoreFactor[];
  nextFollowAt: string;
  requirementSummary: string;
  recommendedSolution: string;
  firstCallAdvice: string;
  fallbackUsed: boolean;
}

export function suggestLead(
  payload: SuggestLeadPayload,
  signal?: AbortSignal,
): Promise<LeadSuggestionResponse> {
  return requestJson<LeadSuggestionResponse>(`/api/crmWorkbench:suggestLead${buildQuery()}`, {
    method: 'POST',
    body: payload,
    signal,
  });
}

export function updateLead(payload: {
  leadId: string;
  eventKey: string;
  version: number;
  requirementSummary?: string;
  recommendedSolution?: string;
  firstCallAdvice?: string;
}): Promise<MutationResponse> {
  return requestJson<MutationResponse>(`/api/crmWorkbench:updateLead${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export interface RevealContactResponse {
  contactId: string;
  phone: string | null;
  email: string | null;
  imHandle: string | null;
}

export function revealContact(contactId: string): Promise<RevealContactResponse> {
  return requestJson<RevealContactResponse>(`/api/crmWorkbench:revealContact${buildQuery()}`, {
    method: 'POST',
    body: { contactId },
  });
}

export interface AsrExtractPayload extends CreateLeadPayload {
  transcript: string;
}

export function asrExtractLead(payload: AsrExtractPayload): Promise<IntakeResponse> {
  return requestJson<IntakeResponse>(`/api/crmWorkbench:asrExtract${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export interface MultimodalCapturePayload extends CreateLeadPayload {
  parts: Array<{ seq: number; type: 'text' | 'image' | 'voice'; text: string; reference?: string }>;
}

export function multimodalCaptureLead(payload: MultimodalCapturePayload): Promise<IntakeResponse> {
  return requestJson<IntakeResponse>(`/api/crmWorkbench:multimodalCapture${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function scoreLeadAction(payload: { leadId: string; eventKey: string }): Promise<MutationResponse> {
  return requestJson<MutationResponse>(`/api/crmWorkbench:scoreLead${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function marketConfirmLead(payload: {
  leadId: string;
  eventKey: string;
  version: number;
  leaderId?: string;
  source?: string;
}): Promise<MutationResponse> {
  return requestJson<MutationResponse>(`/api/crmWorkbench:marketConfirm${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function leaderReassignLead(payload: {
  leadId: string;
  eventKey: string;
  version: number;
  ownerId: string;
  reason: string;
  status?: LeadStatus;
}): Promise<MutationResponse> {
  return requestJson<MutationResponse>(`/api/crmWorkbench:leaderReassign${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function registryVerifyLead(payload: { leadId: string; eventKey: string }): Promise<RegistryVerifyResponse> {
  return requestJson<RegistryVerifyResponse>(`/api/crmWorkbench:registryVerify${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function advanceLeadStage(payload: {
  leadId: string;
  eventKey: string;
  version: number;
  toStatus: LeadStatus;
  reason?: string;
}): Promise<MutationResponse> {
  return requestJson<MutationResponse>(`/api/crmWorkbench:advanceStage${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export const describeError = (code: string) => ERROR_MESSAGES[code] ?? '请求未能完成，请稍后重试';

export function softDeleteLead(payload: {
  leadId: string;
  eventKey: string;
  version: number;
}): Promise<{ replayed: boolean; leadId: string }> {
  return requestJson(`/api/crmWorkbench:softDeleteLead${buildQuery()}`, { method: 'POST', body: payload });
}

export interface SoftDeleteLeadsResponse {
  deleted: string[];
  failed: Array<{ leadId: string; code: string }>;
}

export function softDeleteLeads(payload: {
  eventKey: string;
  leads: Array<{ leadId: string; version: number }>;
}): Promise<SoftDeleteLeadsResponse> {
  return requestJson(`/api/crmWorkbench:softDeleteLeads${buildQuery()}`, { method: 'POST', body: payload });
}

export function convertLeadToDeal(payload: {
  leadId: string;
  eventKey: string;
  version: number;
}): Promise<ConvertToDealResponse> {
  return requestJson<ConvertToDealResponse>(`/api/crmWorkbench:convertToDeal${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}
