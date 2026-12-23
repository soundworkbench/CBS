import type {
  DedupResult,
  DrilldownRow,
  FieldProvenance,
  LeadAttachment,
  LeadEventRecord,
  LeadRecord,
  LeadSource,
  LeadStage,
  LeadStatus,
} from '../shared/leads';

export interface LeadActorSummary {
  id: string;
  roles: string[];
  region: string;
  productLines: string[];
  readOnly: boolean;
}

export interface LeadsApiClient {
  list(params?: {
    status?: LeadStatus;
    stage?: LeadStage;
    regionCode?: string;
    overdueOnly?: boolean;
    search?: string;
  }): Promise<{ items: LeadRecord[]; actor: LeadActorSummary }>;
  get(id: string): Promise<{ lead: LeadRecord; events: LeadEventRecord[] }>;
  dedup(input: { phone?: string; companyName?: string }): Promise<DedupResult>;
  create(input: {
    phone?: string;
    contactName?: string;
    terminalCompany?: string;
    callerCompany?: string;
    isChannelProxy?: boolean;
    specifiesBrandOrModel?: boolean;
    requirementSummary?: string;
    modelInterest?: string;
    sourceChannel?: LeadSource;
    fieldProvenance?: Record<string, FieldProvenance>;
    nextAction?: string;
    attachments?: LeadAttachment[];
  }): Promise<{ created: boolean; duplicate?: boolean; lead: LeadRecord; dedup: DedupResult }>;
  asrExtract(input: { recordingId: string; audioUrl?: string }): Promise<{
    deduplicated: boolean;
    mode: 'realtime' | 'offline';
    fields?: {
      requirementSummary: string;
      terminalCompany: string;
      modelInterest: string;
      audioUrl?: string;
      provenance: Record<string, FieldProvenance>;
    };
  }>;
  marketConfirm(input: { leadId: string; version: number; eventKey: string }): Promise<{ lead: LeadRecord; idempotent: boolean }>;
  marketArchive(input: { leadId: string; version: number; eventKey: string; reason: string }): Promise<{ lead: LeadRecord; idempotent: boolean }>;
  leaderReassign(input: { leadId: string; version: number; eventKey: string; targetOwnerId: string; reason?: string }): Promise<{ lead: LeadRecord; idempotent: boolean; syncOk: boolean }>;
  moveStage(input: { leadId: string; version: number; stage: LeadStage; nextAction?: string }): Promise<{ lead: LeadRecord; missingPlanHint: boolean }>;
  convert(input: { leadId: string; version: number; eventKey: string }): Promise<{ lead: LeadRecord; accountId: string; dealId: string; idempotent: boolean }>;
  drilldown(): Promise<{ rows: DrilldownRow[]; totalOverdue48h: number; conversionReady: boolean }>;
  remind(leadId: string): Promise<{ sent: boolean; deduplicated: boolean; recipientUserId: string }>;
}

export class LeadsApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

function friendlyErrorMessage(status: number, code: string): string {
  if (status === 401) return '登录状态已失效，请重新登录后再试。';
  if (status === 403) return '当前账号无权访问线索工作区或执行该操作。';
  if (code === 'VERSION_CONFLICT') return '该线索已被其他成员更新，已为您回退并刷新最新状态。';
  if (code === 'CONVERSION_SERVICE_UNAVAILABLE') return '客户与商机转化接口暂未就绪，请稍后再试。';
  if (code === 'PHONE_DUPLICATE_OUT_OF_SCOPE') return '该手机号已存在线索记录，请联系对应区域负责人核对。';
  if (code === 'UNSUPPORTED_ATTACHMENT_TYPE') return '仅支持常见图片、文档或音频格式附件。';
  if (code === 'ATTACHMENT_SIZE_OUT_OF_RANGE') return '附件大小超出允许范围（最大 10MB）。';
  return '请求未能完成，请检查输入后重试。';
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  let payload: Record<string, unknown> = {};
  try {
    payload = (await res.json()) as Record<string, unknown>;
  } catch {
    payload = {};
  }
  if (!res.ok) {
    const code = String(payload.code ?? payload.message ?? 'REQUEST_FAILED');
    throw new LeadsApiError(res.status, code, friendlyErrorMessage(res.status, code));
  }
  return (payload.data ?? payload) as T;
}

export function createBrowserLeadsApi(base = '/api/crmLeads'): LeadsApiClient {
  return {
    list(params = {}) {
      const qs = new URLSearchParams();
      if (params.status) qs.set('status', params.status);
      if (params.stage) qs.set('stage', params.stage);
      if (params.regionCode) qs.set('regionCode', params.regionCode);
      if (params.overdueOnly) qs.set('overdueOnly', 'true');
      if (params.search) qs.set('search', params.search);
      const query = qs.toString();
      return requestJson(`${base}:list${query ? `?${query}` : ''}`);
    },
    get(id) {
      return requestJson(`${base}:get?id=${encodeURIComponent(id)}`);
    },
    dedup(input) {
      return requestJson(`${base}:dedup`, { method: 'POST', body: JSON.stringify(input) });
    },
    create(input) {
      return requestJson(`${base}:create`, { method: 'POST', body: JSON.stringify(input) });
    },
    asrExtract(input) {
      return requestJson(`${base}:asrExtract`, { method: 'POST', body: JSON.stringify(input) });
    },
    marketConfirm(input) {
      return requestJson(`${base}:marketConfirm`, { method: 'POST', body: JSON.stringify(input) });
    },
    marketArchive(input) {
      return requestJson(`${base}:marketArchive`, { method: 'POST', body: JSON.stringify(input) });
    },
    leaderReassign(input) {
      return requestJson(`${base}:leaderReassign`, { method: 'POST', body: JSON.stringify(input) });
    },
    moveStage(input) {
      return requestJson(`${base}:moveStage`, { method: 'POST', body: JSON.stringify(input) });
    },
    convert(input) {
      return requestJson(`${base}:convert`, { method: 'POST', body: JSON.stringify(input) });
    },
    drilldown() {
      return requestJson(`${base}:drilldown`);
    },
    remind(leadId) {
      return requestJson(`${base}:remind`, { method: 'POST', body: JSON.stringify({ leadId }) });
    },
  };
}
