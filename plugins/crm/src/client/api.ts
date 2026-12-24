import type { PoolService } from '../server/pool-service';
import type { InsightDrill, PoolEvent, PoolReason, ReturnReason } from '../shared/pool-domain';
import type {
  AccountGrade,
  AccountSegment,
  AccountStatus,
  CollaborationLevel,
  ContactDecision,
  OwnershipType,
  PartnerKind,
} from '../shared/account-domain';
import type {
  BlockerPriority,
  BlockerStatus,
  ControlLevel,
  DealFactor,
  DealSettings,
  DealStage,
  Milestone,
  PriorityGrade,
} from '../shared/deal-domain';
import type { LeadGrade, LeadIntent, LeadStatus, ScoreFactor } from '../shared/lead-domain';
import type { LeadChannels } from '../shared/lead-channels';
import type { MediaInput, MediaResult } from '../shared/lead-media';
import type { CrmRole } from '../shared/roles';

export type LeadView = 'personal' | 'management';

export interface CrmAccess {
  roles: CrmRole[];
  productLines: string[];
  readOnly: boolean;
}

export interface LeadMetadata {
  leadChannels?: LeadChannels;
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

export interface MatchedAccount {
  id: number;
  name: string;
  groupRootName?: string | null;
  accountTier?: string | null;
}

export interface LeadRecord {
  // Only the detail answer carries it. Null means that no visible customer matches.
  matchedAccount?: MatchedAccount | null;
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
  actorName?: string | null;
  receiverName?: string | null;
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
  CHANNEL_UNAVAILABLE: '该渠道已停用或不存在，请刷新后重新选择',
  REQUIREMENT_REQUIRED: '请先填写客户需求与应用场景',
  REVEAL_OWNER_ONLY: '仅当前线索跟进人可查看明文联系方式',
  TRANSCRIPT_REQUIRED: '请输入语音转写内容后再预填',
  CONTACT_DATA_FORBIDDEN: '文本字段中不能包含手机号、座机或邮箱，请在手机号栏填写',
  LEADER_NOT_FOUND: '暂无自动匹配的团队负责人，请选择后再确认',
  PHONE_LOCKED: '该线索已有手机号，不支持直接替换',
  PHONE_DUPLICATE: '该手机号已存在于其他线索，请先查重',
  LEADER_NOT_ELIGIBLE: '指定的负责人不符合当前产线与区域授权要求',
  OWNER_NOT_ELIGIBLE: '目标跟进人不具备销售承接资格',
  OWNER_OUT_OF_SCOPE: '目标跟进人不在当前线索产线或区域范围内',
  ROUTE_NOT_FOUND: '未匹配到自动路由规则，请手动指派',
  EVENT_KEY_CONFLICT: '重复提交冲突，请刷新后重试',
  ACCOUNT_DUPLICATE: '存在重复客户档案（名称、信用代码或 ERP 编码冲突），请核对后再提交',
  ACCOUNT_MERGED: '该客户已合并归档，不支持继续修改',
  ACCOUNT_TREE_CYCLE: '集团层级不能形成循环关联',
  ACCOUNT_TREE_DEPTH: '集团层级超过允许深度，仅支持集团下挂子公司',
  UNIVERSITY_PARENT_FORBIDDEN: '高校/科研主体仅允许关联同类型隔离实体',
  ERP_CODE_LOCKED: '该客户已绑定 ERP 伙伴编码，禁止直接替换',
  INVALID_CREDIT_CODE: '统一社会信用代码格式不正确（需为 18 位有效编码）',
  INVALID_ERP_CODE: 'ERP 伙伴编码格式不正确',
  INVALID_PHONE: '请输入有效的手机号',
  INVALID_EMAIL: '请输入有效的邮箱地址',
  INVALID_IM_HANDLE: '微信号格式不正确（需 2–64 位字母、数字或常用符号）',
  CONTACT_DUPLICATE: '该客户下已存在相同手机号的联系人',
  REPORT_TARGET_INVALID: '指定的上级联系人不在当前客户档案中',
  REPORT_CYCLE: '联系人汇报关系不能形成闭环',
  COLLABORATOR_OUT_OF_SCOPE: '该协作成员不在当前客户的产线授权范围内',
  COLLABORATOR_IS_OWNER: '当前客户负责人无需重复添加为协作成员',
  UNION_ID_UNAVAILABLE: '该成员暂未同步组织标识，无法添加协作权限',
  PARTNER_ALREADY_LINKED: '该合作伙伴已建立同类型关联，请勿重复添加',
  OWNER_UNCHANGED: '目标负责人与当前负责人一致，无需交接',
  EXPORT_DAILY_LIMIT: '今日导出次数已达上限，请明日再试',
  EXPORT_ROW_LIMIT: '单次导出超过 500 条上限，请先缩小筛选范围',
  ERP_CODE_MISMATCH: '源客户与目标客户的 ERP 伙伴编码不一致，禁止合并',
  CREDIT_CODE_MISMATCH: '源客户与目标客户的统一信用代码不一致，禁止合并',
  ENTITY_ISOLATED: '存在隔离主体，禁止跨主体合并',
  LEGAL_ENTITY_MISMATCH: '法人主体名称不一致，禁止合并',
  NO_EQUITY_RELATION: '仅同一集团下的全资主体允许安全合并',
  SCOPE_MISMATCH: '源客户与目标客户的区域或产线不一致，禁止合并',
  SOURCE_IS_GROUP: '源客户为集团节点，禁止直接被合并',
  CONTACT_PHONE_CONFLICT: '源客户与目标客户存在重复手机号联系人，请先处理冲突',
  CRM_ACTION_DENIED: '当前账号无权执行该商机操作',
  DEAL_CLOSED: '已结单商机锁定阶段与金额，如需调整请走特批重启',
  DEAL_ITEMS_REQUIRED: '进入报价及后续阶段前，请先补充至少一项意向产品明细',
  DEAL_AMOUNT_REQUIRED: '进入报价及后续阶段前，请先填写有效商机金额',
  ACCOUNT_NOT_SIGNABLE: '所选客户当前不可签约（非合作中或为集团节点），请改选具体签约主体',
  REASON_INVALID: '所选赢/输单原因不在配置字典内，请重新选择',
  REVIEW_REQUIRED: '结单前必须填写复盘总结并勾选确认',
  CONTRACT_REQUIRED: '赢单结单必须填写签约金额与订单号',
  INVALID_ORDER_NO: '订单号格式不正确（支持字母、数字及 . _ / -，不超过 60 位）',
  SELF_APPROVAL: '不能由商机负责人本人审批重启，请联系管理员或主管处理',
  NUDGE_LIMIT: '24 小时内已催办过该卡点，请稍后再试',
  BLOCKER_NOT_OVERDUE: '该卡点尚未超过约定日期，暂无需超期催办',
  ASSIGNEE_NOT_ELIGIBLE: '所选处理人不具备卡点处理权限',
  DUE_DATE_REQUIRED: '请填写卡点约定解决日期',
  DUE_DATE_PAST: '卡点约定解决日期不能早于今天',
  SPEC_REQUIRED: '非标产品必须填写规格说明',
  INVALID_ITEM: '产品明细数量或单价格式不正确',
  INVALID_AMOUNT: '金额格式不正确，请填写有效的正数金额',
  MILESTONE_NOT_FOUND: '未找到对应的工业六步节点，请刷新后重试',
  PRODUCT_LINE_LOCKED: '存在当前产线授权范围外的产品明细，无法覆盖保存',
  CONTACT_ACCOUNT_MISMATCH: '仅支持关联当前商机归属客户下的联系人',
  NOTE_REQUIRED: '请先输入跟进或评论内容',
  RETRACT_WINDOW_EXPIRED: '超过 30 分钟撤回时限，该留痕已不可撤回',
  NOTE_NOT_FOUND: '未找到对应的跟进留痕',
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

// Keeps a preview session in preview on the way to the customer.
export const accountDetailPath = (accountId: string | number) => `/crm/accounts/${accountId}${buildQuery()}`;
export const dealDetailPath = (dealId: string | number) => `/crm/deals/${dealId}${buildQuery()}`;

async function parseErrorResponse(response: Response): Promise<CrmApiError> {
  try {
    const payload = (await response.json()) as {
      error?: { code?: string; message?: string };
      errors?: Array<{ code?: string; message?: string }>;
      code?: string;
      message?: string;
    };
    const item = payload?.error ?? payload?.errors?.[0];
    const rawMessage = item?.message ?? payload?.message;
    const code = String(item?.code ?? payload?.code ?? (rawMessage && ERROR_MESSAGES[rawMessage] ? rawMessage : 'REQUEST_FAILED'));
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

export interface LeadAssignee {
  id: string;
  name: string;
}

export async function fetchLeadAssignees(leadId: string, purpose: 'owner' | 'leader'): Promise<LeadAssignee[]> {
  const { items } = await requestJson<{ items?: LeadAssignee[] }>(
    `/api/crmWorkbench:leadAssignees${buildQuery({ leadId, purpose })}`);
  return Array.isArray(items) ? items : [];
}

export function checkLeadDedup(phone: string, signal?: AbortSignal): Promise<DedupCheckResponse> {
  return requestJson<DedupCheckResponse>(`/api/crmWorkbench:dedupCheck${buildQuery()}`, {
    method: 'POST',
    body: { phone },
    signal,
  });
}

export function prefillLeadFromMedia(payload: MediaInput, signal?: AbortSignal) {
  return requestJson<MediaResult>(`/api/crmWorkbench:prefillLeadFromMedia${buildQuery()}`, {
    method: 'POST', body: payload, signal,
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

export interface LeadContactPatch {
  contactName?: string | null;
  contactTitle?: string | null;
  phone?: string;
  wechat?: string;
  email?: string;
}

export function updateLead(payload: LeadContactPatch & {
  source?: string;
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

/* -------------------------------------------------------------------------- */
/*  Account & Contact Workbench APIs                                          */
/* -------------------------------------------------------------------------- */

export type AccountPoolLock = 'RECENT_DEAL' | 'OVERSEAS_DEAL';
export type AccountIsolationKind = 'joint_venture' | 'university_research' | 'manual' | null;

export interface AccountErpSummary {
  readOnly: boolean;
  bpCode: string | null;
  historicalDealAmount: number;
  activeDealCount: number;
  lastDealAt: string | null;
  hasOverseasDeal: boolean;
  domesticPoolAllowed: boolean;
  poolLocks: AccountPoolLock[];
  receivable180d?: number;
}

export interface AccountRecord {
  id: string;
  accountCode: string;
  name: string;
  legalEntityName: string;
  creditCode: string | null;
  erpBpCode: string | null;
  parentGroupId: string | null;
  bgName: string | null;
  bgRegionFocus: string | null;
  buName: string | null;
  ownershipType: OwnershipType;
  entityIsolated: boolean;
  grade: AccountGrade;
  status: AccountStatus;
  region: string;
  productLine: string;
  department: string;
  team: string;
  ownerId: string;
  ownerName?: string | null;
  lastFollowAt: string | null;
  version: number;
  mergedIntoId: string | null;
  createdBy: string;
  createdByName?: string | null;
  createdAt: string;
  updatedAt: string;
  isGroup: boolean;
  childCount: number;
  signable: boolean;
  isolation: AccountIsolationKind;
  erpSummary: AccountErpSummary;
  /** Open deals the member may read. Null without access to deals. */
  openDeals?: { count: number; amount: number } | null;
  lastNote?: string | null;
  lastNoteBy?: string | null;
  partnerKinds?: PartnerKind[];
}

export interface AccountListQuery {
  view?: LeadView;
  keyword?: string;
  segment?: AccountSegment;
  grade?: AccountGrade;
  status?: AccountStatus;
  region?: string;
  productLine?: string;
  ownershipType?: OwnershipType;
  ownerId?: string;
  parentGroupId?: string;
  page?: number;
  pageSize?: number;
}

export interface AccountListResponse {
  view: LeadView;
  page: number;
  pageSize: number;
  total: number;
  counts?: Record<'all' | AccountSegment, number>;
  items: AccountRecord[];
}

export interface AccountReference {
  id: string;
  name: string | null;
  masked: boolean;
}

export interface AccountCollaborator {
  userId: string;
  userName?: string | null;
  accessLevel: CollaborationLevel;
}

export interface AccountPartnerLink {
  partnerId: string;
  kind: PartnerKind;
  notes: string | null;
  partner: AccountReference;
}

export interface AccountDetailResponse {
  account: AccountRecord;
  parent: AccountReference | null;
  collaborators: AccountCollaborator[];
  partners: AccountPartnerLink[];
}

export interface AccountTreeLeaf {
  id: string;
  accountCode: string;
  name: string;
  grade: AccountGrade;
  status: AccountStatus;
  ownerId: string;
  ownerName?: string | null;
  ownershipType: OwnershipType;
  entityIsolated: boolean;
  isolation: AccountIsolationKind;
  signable: boolean;
}

export interface AccountTreeNode {
  level: 'group' | 'legal_entity' | 'bg' | 'bu';
  name: string | null;
  accounts: AccountTreeLeaf[];
  children: AccountTreeNode[];
}

export interface AccountTreeRoot extends AccountTreeNode {
  id: string | null;
  masked: boolean;
  signable: boolean;
}

export interface AccountTreeResponse {
  roots: AccountTreeRoot[];
  total: number;
  truncated: boolean;
}

export interface AccountDedupCheck {
  field: string;
  matched: boolean;
  masked: boolean;
  references: Array<{ id: string; accountCode: string; name: string }>;
}

export interface AccountDedupResponse {
  duplicate: boolean;
  checks: AccountDedupCheck[];
}

export interface ContactRecord {
  id: string;
  accountId: string;
  name: string;
  title: string | null;
  department: string | null;
  decisionRole: ContactDecision;
  phoneMasked: string | null;
  emailMasked: string | null;
  imHandleMasked: string | null;
  reportsToContactId: string | null;
  isDeparted: boolean;
  linkedDealIds: string[];
  version: number;
  createdBy: string;
  createdByName?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ContactListResponse {
  accountId: string;
  total: number;
  items: ContactRecord[];
}

export interface CreateAccountPayload {
  name: string;
  legalEntityName?: string;
  creditCode?: string | null;
  erpBpCode?: string | null;
  parentGroupId?: string | null;
  bgName?: string | null;
  bgRegionFocus?: string | null;
  buName?: string | null;
  ownershipType?: OwnershipType;
  entityIsolated?: boolean;
  region?: string;
  productLine?: string;
  ownerId?: string;
}

export interface UpdateAccountPayload {
  accountId: string;
  version: number;
  name?: string;
  legalEntityName?: string;
  creditCode?: string | null;
  erpBpCode?: string | null;
  parentGroupId?: string | null;
  bgName?: string | null;
  bgRegionFocus?: string | null;
  buName?: string | null;
  ownershipType?: OwnershipType;
  entityIsolated?: boolean;
  status?: 'active' | 'inactive';
}

export interface CreateContactPayload {
  accountId: string;
  name: string;
  title?: string | null;
  department?: string | null;
  decisionRole?: ContactDecision;
  phone?: string | null;
  email?: string | null;
  imHandle?: string | null;
  reportsToContactId?: string | null;
  isDeparted?: boolean;
  linkedDealIds?: string[];
}

export interface UpdateContactPayload {
  contactId: string;
  version: number;
  name?: string;
  title?: string | null;
  department?: string | null;
  decisionRole?: ContactDecision;
  phone?: string | null;
  email?: string | null;
  imHandle?: string | null;
  reportsToContactId?: string | null;
  isDeparted?: boolean;
  linkedDealIds?: string[];
}

export interface MergePreviewResponse {
  allowed: boolean;
  blockers: string[];
  conflictingContactIds: string[];
  source: AccountRecord;
  target: AccountRecord;
  result: {
    erpBpCode: string | null;
    creditCode: string | null;
    historicalDealAmount: number;
    activeDealCount: number;
    lastDealAt: string | null;
    lastFollowAt: string | null;
    hasOverseasDeal: boolean;
  };
  migration: {
    contacts: number;
    collaborators: number;
    partnerLinks: number;
    leads: number;
  };
}

export interface MergeAccountsResponse {
  account: AccountRecord;
  mergedId: string;
  migrated: { contacts: number; leads: number };
}

export interface BatchTransferResponse {
  batchId: string;
  transferred: number;
  accountIds: string[];
  notified: boolean;
}

export interface ExportAccountsResponse {
  exportId: string;
  total: number;
  columns: string[];
  filename: string;
  csv: string;
}

export function fetchAccountList(query: AccountListQuery, signal?: AbortSignal): Promise<AccountListResponse> {
  return requestJson<AccountListResponse>(
    `/api/crmWorkbench:listAccounts${buildQuery({
      view: query.view,
      keyword: query.keyword,
      segment: query.segment,
      grade: query.grade,
      status: query.status,
      region: query.region,
      productLine: query.productLine,
      ownershipType: query.ownershipType,
      ownerId: query.ownerId,
      parentGroupId: query.parentGroupId,
      page: query.page,
      pageSize: query.pageSize,
    })}`,
    { signal },
  );
}

export function fetchAccountDetail(accountId: string, signal?: AbortSignal): Promise<AccountDetailResponse> {
  return requestJson<AccountDetailResponse>(`/api/crmWorkbench:getAccount${buildQuery({ accountId })}`, { signal });
}

export function fetchAccountTree(accountId?: string, signal?: AbortSignal): Promise<AccountTreeResponse> {
  return requestJson<AccountTreeResponse>(
    `/api/crmWorkbench:accountTree${buildQuery(accountId ? { accountId } : undefined)}`,
    { signal },
  );
}

export function checkAccountDedup(
  payload: { name?: string; creditCode?: string; erpBpCode?: string; phone?: string },
  signal?: AbortSignal,
): Promise<AccountDedupResponse> {
  return requestJson<AccountDedupResponse>(`/api/crmWorkbench:checkAccountDedup${buildQuery()}`, {
    method: 'POST',
    body: payload,
    signal,
  });
}

export function createAccount(payload: CreateAccountPayload): Promise<{ account: AccountRecord }> {
  return requestJson<{ account: AccountRecord }>(`/api/crmWorkbench:createAccount${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function updateAccount(payload: UpdateAccountPayload): Promise<{ account: AccountRecord }> {
  return requestJson<{ account: AccountRecord }>(`/api/crmWorkbench:updateAccount${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function fetchContacts(accountId: string, signal?: AbortSignal): Promise<ContactListResponse> {
  return requestJson<ContactListResponse>(`/api/crmWorkbench:listContacts${buildQuery({ accountId })}`, { signal });
}

export function createContact(payload: CreateContactPayload): Promise<{ contact: ContactRecord }> {
  return requestJson<{ contact: ContactRecord }>(`/api/crmWorkbench:createContact${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function updateContact(payload: UpdateContactPayload): Promise<{ contact: ContactRecord }> {
  return requestJson<{ contact: ContactRecord }>(`/api/crmWorkbench:updateContact${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function setCollaborator(payload: {
  accountId: string;
  userId: string;
  accessLevel: CollaborationLevel;
}): Promise<{ accountId: string; userId: string; accessLevel: CollaborationLevel }> {
  return requestJson(`/api/crmWorkbench:setCollaborator${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function removeCollaborator(payload: {
  accountId: string;
  userId: string;
}): Promise<{ accountId: string; userId: string; removed: boolean }> {
  return requestJson(`/api/crmWorkbench:removeCollaborator${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function linkPartner(payload: {
  accountId: string;
  partnerId: string;
  kind: PartnerKind;
  notes?: string;
}): Promise<{ accountId: string; partnerId: string; kind: PartnerKind; notes: string | null }> {
  return requestJson(`/api/crmWorkbench:linkPartner${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function previewMergeAccounts(payload: {
  sourceId: string;
  targetId: string;
}): Promise<MergePreviewResponse> {
  return requestJson<MergePreviewResponse>(`/api/crmWorkbench:previewMergeAccounts${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function mergeAccounts(payload: {
  sourceId: string;
  targetId: string;
  sourceVersion: number;
  targetVersion: number;
}): Promise<MergeAccountsResponse> {
  return requestJson<MergeAccountsResponse>(`/api/crmWorkbench:mergeAccounts${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function batchTransferAccounts(payload: {
  items: Array<{ accountId: string; version: number }>;
  ownerId: string;
  reason: string;
}): Promise<BatchTransferResponse> {
  return requestJson<BatchTransferResponse>(`/api/crmWorkbench:batchTransferAccounts${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export interface AccountAiAnswerResponse {
  accountId: string;
  answer: string;
  sources: string[];
  mode: 'gateway' | 'local';
  generatedAt: string;
}

export function askAccountAi(payload: {
  accountId: string;
  question: string;
}): Promise<AccountAiAnswerResponse> {
  return requestJson<AccountAiAnswerResponse>(`/api/crmWorkbench:askAccountAi${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function exportAccounts(
  payload: Omit<AccountListQuery, 'view' | 'page' | 'pageSize'>,
): Promise<ExportAccountsResponse> {
  return requestJson<ExportAccountsResponse>(`/api/crmWorkbench:exportAccounts${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

// ============================================================================
// 3A Deals API
// ============================================================================

export type DealActionKey =
  | 'deal.read'
  | 'deal.write'
  | 'deal.stage'
  | 'deal.mark'
  | 'deal.reopen'
  | 'deal.blocker'
  | 'deal.blocker_resolve'
  | 'deal.nudge'
  | 'deal.mcp_read'
  | 'deal.mcp_write';

export interface DealMetadata {
  stages: ReadonlyArray<{ key: DealStage; label: string }>;
  transitions: Record<DealStage, DealStage[]>;
  controlLevels: readonly ControlLevel[];
  priorityGrades: readonly PriorityGrade[];
  columns: readonly string[];
  settings: DealSettings;
  productLines: string[];
  views: LeadView[];
  actions: DealActionKey[];
}

export interface DealAccountSummary {
  id: string;
  name: string | null;
  masked: boolean;
}

export interface DealHealth {
  stageWorkdays: number;
  stagnant: boolean;
  closing: boolean;
}

export interface DealAttachmentRef {
  reference: string;
  type: string;
  leadId: string;
}

export interface DealRecord {
  id: string;
  dealCode: string;
  name: string;
  accountId: string;
  account?: DealAccountSummary;
  sourceLeadId: string | null;
  ownerId: string;
  ownerName?: string | null;
  department: string;
  team: string;
  region: string;
  productLine: string;
  amount: number;
  weightedAmount: number;
  stage: DealStage;
  probability: number;
  expectedEndDate: string | null;
  stageEnteredAt: string;
  nextAction: string | null;
  nextActionDueAt: string | null;
  controlLevel: ControlLevel;
  priorityGrade: PriorityGrade | null;
  isKeyDeal: boolean;
  strategicTags: string[];
  milestones: Milestone[];
  attachments: DealAttachmentRef[];
  aiScore: number;
  aiScoreFactors: DealFactor[];
  requirementSummary: string | null;
  winLossReason: string | null;
  reviewSummary: string | null;
  contractAmount: number | null;
  orderNo: string | null;
  closedAt: string | null;
  version: number;
  createdBy: string;
  createdByName?: string | null;
  createdAt: string;
  updatedAt: string;
  starred?: boolean;
  health?: DealHealth;
  openBlockerCount?: number;
  primaryContactName?: string | null;
}

export interface DealLineItem {
  id: string;
  productLine: string;
  product: string;
  spec: string | null;
  isNonstandard: boolean;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

export interface DealBlocker {
  id: string;
  dealId: string;
  title: string;
  description: string | null;
  targetDepartment: string;
  assigneeId: string;
  assigneeName?: string | null;
  dueDate: string;
  priority: BlockerPriority;
  status: BlockerStatus;
  resolution: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  nudgedAt: string | null;
  nudgedBy: string | null;
  version: number;
  createdBy: string;
  createdByName?: string | null;
  createdAt: string;
  updatedAt: string;
  pastDue: boolean;
}

export interface DealTimelineEntry {
  eventKey: string;
  source: 'lead' | 'deal' | 'note';
  kind: string;
  dealId: string | null;
  actorId: string;
  actorName?: string | null;
  at: string;
  note: string | null;
  retractable?: boolean;
}

export interface DealDetailResponse {
  deal: DealRecord;
  transitions: DealStage[];
  items: DealLineItem[];
  itemsTotal: number;
  contacts: ContactRecord[];
  blockers: DealBlocker[];
}

export interface DealListQuery {
  view?: LeadView;
  stage?: DealStage;
  controlLevel?: ControlLevel;
  priorityGrade?: PriorityGrade;
  keyDeal?: boolean;
  starred?: boolean;
  health?: 'stagnant' | 'closing';
  accountId?: string;
  ownerId?: string;
  productLine?: string;
  region?: string;
  keyword?: string;
  page?: number;
  pageSize?: number;
}

export interface DealListResponse {
  view: LeadView;
  page: number;
  pageSize: number;
  total: number;
  items: DealRecord[];
}

export interface DealBoardStage {
  key: DealStage;
  label: string;
  probability: number;
  transitions: DealStage[];
  count: number;
  amount: number;
  weightedAmount: number;
  items: DealRecord[];
}

export interface DealBoardResponse {
  view: LeadView;
  stages: DealBoardStage[];
}

export interface DealSearchResponse {
  items: Array<{
    id: string;
    dealCode: string;
    name: string;
    stage: DealStage;
    controlLevel: ControlLevel;
    priorityGrade: PriorityGrade | null;
    isKeyDeal: boolean;
    expectedEndDate: string | null;
    version: number;
  }>;
}

export interface DealTimelineResponse {
  accountId: string;
  dealId?: string | null;
  items: DealTimelineEntry[];
}

export interface CreateDealPayload {
  eventKey: string;
  accountId: string;
  name: string;
  productLine?: string;
  ownerId?: string;
  amount?: number | string;
  expectedEndDate?: string | null;
  nextAction?: string | null;
  nextActionDueAt?: string | null;
  requirementSummary?: string | null;
}

export interface UpdateDealPayload {
  dealId: string;
  version: number;
  name?: string;
  amount?: number | string;
  expectedEndDate?: string | null;
  nextAction?: string | null;
  nextActionDueAt?: string | null;
  requirementSummary?: string | null;
  reviewSummary?: string | null;
}

export interface MarkDealPayload {
  dealId: string;
  version: number;
  priorityGrade?: PriorityGrade | null;
  isKeyDeal?: boolean;
  strategicTags?: string[];
}

export interface DealLineItemInput {
  productLine: string;
  product: string;
  spec?: string | null;
  isNonstandard?: boolean;
  quantity: number;
  unitPrice: number | string;
}

export interface AdvanceDealPayload {
  dealId: string;
  version: number;
  toStage: DealStage;
  reason?: string;
  reviewSummary?: string;
  reviewConfirmed?: boolean;
  contractAmount?: number | string;
  orderNo?: string;
}

export interface ReopenDealPayload {
  dealId: string;
  version: number;
  toStage: DealStage;
  reason: string;
}

export interface CreateBlockerPayload {
  dealId: string;
  title: string;
  description?: string | null;
  targetDepartment: string;
  assigneeId: string;
  assigneeName?: string | null;
  dueDate: string;
  priority?: BlockerPriority;
}

export function fetchDealMetadata(signal?: AbortSignal): Promise<DealMetadata> {
  return requestJson<DealMetadata>(`/api/crmWorkbench:dealMetadata${buildQuery()}`, { signal });
}

export function fetchDealList(query: DealListQuery, signal?: AbortSignal): Promise<DealListResponse> {
  return requestJson<DealListResponse>(
    `/api/crmWorkbench:listDeals${buildQuery({
      view: query.view,
      stage: query.stage,
      controlLevel: query.controlLevel,
      priorityGrade: query.priorityGrade,
      keyDeal: query.keyDeal,
      starred: query.starred,
      health: query.health,
      accountId: query.accountId,
      ownerId: query.ownerId,
      productLine: query.productLine,
      region: query.region,
      keyword: query.keyword,
      page: query.page,
      pageSize: query.pageSize,
    })}`,
    { signal },
  );
}

export function fetchDealBoard(
  query: Omit<DealListQuery, 'page' | 'pageSize'>,
  signal?: AbortSignal,
): Promise<DealBoardResponse> {
  return requestJson<DealBoardResponse>(
    `/api/crmWorkbench:dealBoard${buildQuery({
      view: query.view,
      stage: query.stage,
      controlLevel: query.controlLevel,
      priorityGrade: query.priorityGrade,
      keyDeal: query.keyDeal,
      starred: query.starred,
      health: query.health,
      accountId: query.accountId,
      ownerId: query.ownerId,
      productLine: query.productLine,
      region: query.region,
      keyword: query.keyword,
    })}`,
    { signal },
  );
}

export function fetchDealDetail(dealId: string, signal?: AbortSignal): Promise<DealDetailResponse> {
  return requestJson<DealDetailResponse>(`/api/crmWorkbench:getDeal${buildQuery({ dealId })}`, { signal });
}

export function searchDeals(keyword: string, limit = 10, signal?: AbortSignal): Promise<DealSearchResponse> {
  return requestJson<DealSearchResponse>(`/api/crmWorkbench:searchDeals${buildQuery({ keyword, limit })}`, { signal });
}

export function fetchDealTimeline(
  params: { dealId?: string; accountId?: string },
  signal?: AbortSignal,
): Promise<DealTimelineResponse> {
  return requestJson<DealTimelineResponse>(`/api/crmWorkbench:timeline${buildQuery(params)}`, { signal });
}

export function createDeal(payload: CreateDealPayload): Promise<{ deal: DealRecord; replayed: boolean }> {
  return requestJson(`/api/crmWorkbench:createDeal${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function updateDeal(payload: UpdateDealPayload): Promise<{ deal: DealRecord }> {
  return requestJson(`/api/crmWorkbench:updateDeal${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function markDeal(payload: MarkDealPayload): Promise<{ deal: DealRecord }> {
  return requestJson(`/api/crmWorkbench:markDeal${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function setDealItems(payload: {
  dealId: string;
  version: number;
  items: DealLineItemInput[];
}): Promise<{ deal: DealRecord }> {
  return requestJson(`/api/crmWorkbench:setDealItems${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function setDealContacts(payload: {
  dealId: string;
  version: number;
  contactIds: string[];
}): Promise<{ deal: DealRecord }> {
  return requestJson(`/api/crmWorkbench:setDealContacts${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function updateMilestone(payload: {
  dealId: string;
  version: number;
  key: string;
  done: boolean;
  note?: string | null;
}): Promise<{ deal: DealRecord }> {
  return requestJson(`/api/crmWorkbench:updateMilestone${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function advanceDeal(payload: AdvanceDealPayload): Promise<{ deal: DealRecord }> {
  return requestJson(`/api/crmWorkbench:advanceDeal${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function reopenDeal(payload: ReopenDealPayload): Promise<{ deal: DealRecord }> {
  return requestJson(`/api/crmWorkbench:reopenDeal${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function starDeal(payload: { dealId: string; starred: boolean }): Promise<{ dealId: string; starred: boolean }> {
  return requestJson(`/api/crmWorkbench:starDeal${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function addTimelineNote(payload: {
  dealId?: string;
  accountId?: string;
  eventKey: string;
  note: string;
}): Promise<{ accountId: string; eventKey: string; replayed: boolean }> {
  return requestJson(`/api/crmWorkbench:addTimelineNote${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function retractTimelineNote(payload: {
  accountId: string;
  eventKey: string;
}): Promise<{ accountId: string; eventKey: string; retracted: boolean; replayed: boolean }> {
  return requestJson(`/api/crmWorkbench:retractTimelineNote${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function createBlocker(
  payload: CreateBlockerPayload,
): Promise<{ blocker: DealBlocker; replayed: boolean; notice: { status: string; deliverAt?: string } }> {
  return requestJson(`/api/crmWorkbench:createBlocker${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

export function nudgeBlocker(payload: {
  blockerId: string;
}): Promise<{ blocker: DealBlocker; notice: { status: string; deliverAt?: string } }> {
  return requestJson(`/api/crmWorkbench:nudgeBlocker${buildQuery()}`, {
    method: 'POST',
    body: payload,
  });
}

// Only the types cross this boundary. All pool actions return JSON with ISO timestamps.
type PoolActions = PoolService['actions'];
type PoolResult<K extends keyof PoolActions> = Awaited<ReturnType<PoolActions[K]>>;
export type PoolMetadata = PoolResult<'poolMetadata'>;
export type PoolItem = PoolResult<'listPool'>['items'][number];
type PoolPageQuery = { page?: number; pageSize?: number };
export type PoolQuery = PoolPageQuery & {
  region?: string; productLine?: string; grade?: AccountGrade; reason?: PoolReason; keyword?: string;
};
type PoolWrite = { accountId: string; version: number };

const POOL_MESSAGES: Record<string, string> = {
  RECENT_DEAL_PROTECTED: '最近 730 天内有成交，保护期内不能进入公海。',
  OVERSEAS_ISOLATED: '海外客户或市场尚未确认，与国内公海隔离。',
  OPEN_DEAL: '仍有在途商机，请先登记输赢或转交商机。',
  LEDGER_INCOMPLETE: '成交日期缺失，请先核对上游记录。',
  POOL_ALREADY_CLAIMED: '该客户已被认领，请刷新公海列表。',
  POOL_NOT_AVAILABLE: '该客户已离开公海，请刷新列表。',
  RETURN_OWNER_ONLY: '只有当前客户负责人可以退回公海。',
  CLAIM_COOLDOWN: '退回后仍在冷却期，暂时不能再次认领。',
  HOLDING_LIMIT: '持有客户数已达上限。',
  MONTHLY_CLAIM_LIMIT: '本月认领额度已用完。',
  POOL_ENTRY_PAUSED: '成交数据同步异常，已暂停进入公海。',
  REASON_REQUIRED: '请选择退回原因。',
  VERSION_CONFLICT: '客户状态已更新，请刷新后重试。',
  OWNER_OUT_OF_SCOPE: '接收人不在该客户的产线或区域范围内。',
  CRM_ACTION_DENIED: '当前账号无权执行此公海操作。',
  CRM_ACCESS_DENIED: '当前账号无权访问该公海记录。',
};

async function poolRequest<K extends keyof PoolActions>(
  action: K, query: Parameters<typeof buildQuery>[0], signal?: AbortSignal, body?: PoolWrite,
): Promise<PoolResult<K>> {
  try {
    return await requestJson<PoolResult<K>>(`/api/crmWorkbench:${action}${buildQuery(query)}`,
      body ? { method: 'POST', body } : { signal });
  } catch (error) {
    if (!(error instanceof CrmApiError)) throw error;
    const { status, message } = error;
    const code = Object.hasOwn(POOL_MESSAGES, message) ? message : error.code;
    // PoolBlocked carries the actual deadline, remaining cooldown or quota in its sentence.
    const sentence = /[\u4e00-\u9fff]/.test(message) && message !== defaultStatusMessage(status) &&
      !Object.hasOwn(ERROR_MESSAGES, code) ? message : undefined;
    const fallback = status === 403 ? '当前账号无权执行此公海操作。'
      : status === 409 ? '客户已被认领或状态已变化，请刷新列表。'
      : status === 400 ? '请检查筛选条件或提交内容。' : defaultStatusMessage(status);
    throw new CrmApiError(status, code, sentence ?? POOL_MESSAGES[code] ?? ERROR_MESSAGES[code] ?? fallback);
  }
}

export const poolMetadata = (signal?: AbortSignal) => poolRequest('poolMetadata', {}, signal);
export const listPool = (query: PoolQuery = {}, signal?: AbortSignal) => poolRequest('listPool', query, signal);
export const getPoolAccount = (accountId: string, signal?: AbortSignal) => poolRequest('getPoolAccount', { accountId }, signal);
export const poolReminders = (signal?: AbortSignal) => poolRequest('poolReminders', {}, signal);
export const poolAssignees = (accountId: string, signal?: AbortSignal) => poolRequest('poolAssignees', { accountId }, signal);
export const poolInsights = (query: { from?: string; to?: string; drill?: InsightDrill } = {}, signal?: AbortSignal) =>
  poolRequest('poolInsights', query, signal);
export const listPoolEvents = (query: PoolPageQuery & { accountId?: string; action?: PoolEvent } = {}, signal?: AbortSignal) =>
  poolRequest('listPoolEvents', query, signal);
export const getPoolPolicy = (signal?: AbortSignal) => poolRequest('getPoolPolicy', {}, signal);
export const claimPoolAccount = (body: PoolWrite) => poolRequest('claimPoolAccount', {}, undefined, body);
export const returnToPool = (body: PoolWrite & { reason: ReturnReason }) => poolRequest('returnToPool', {}, undefined, body);
export const assignPoolAccount = (body: PoolWrite & { ownerId: string }) => poolRequest('assignPoolAccount', {}, undefined, body);
