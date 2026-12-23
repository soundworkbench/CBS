import type {
  DedupMatch,
  LeadAnalyticsSummary,
  LeadEventRecord,
  LeadRecord,
  LeadStage,
  LeadStatus,
} from '../shared/leads';

export interface LeadsListResponse {
  items: LeadRecord[];
  analytics: LeadAnalyticsSummary;
  conversionReady: boolean;
}

export interface LeadDetailResponse {
  lead: LeadRecord;
  timeline: LeadEventRecord[];
  conversionReady: boolean;
}

export interface LeadDedupResponse {
  phoneNormalized: string | null;
  blocked: boolean;
  reviewRequired: boolean;
  recommendedOwnerId: string | null;
  matches: DedupMatch[];
}

export interface LeadCreatePayload {
  companyName: string;
  phone?: string;
  contactName?: string;
  requirement?: string;
  modelHint?: string;
  productLine: string;
  source?: string;
  isChannelProxy?: boolean;
  brandOrModelSpecified?: boolean;
  terminalCompany?: string;
  callerCompany?: string;
  fieldSources?: Record<string, string>;
}

export interface LeadsClientApi {
  list(params?: {
    status?: LeadStatus | 'all';
    stage?: LeadStage | 'all';
    search?: string;
    ownerId?: string;
    overdueOnly?: boolean;
    overdueBucket?: 'gt_48h' | 'gt_72h';
    mineOnly?: boolean;
  }): Promise<LeadsListResponse>;
  getDetail(id: string): Promise<LeadDetailResponse>;
  dedup(payload: { phone?: string; companyName?: string }): Promise<LeadDedupResponse>;
  create(payload: LeadCreatePayload): Promise<{ created: boolean; duplicate?: boolean; reviewRequired?: boolean; lead?: LeadRecord; matches?: DedupMatch[] }>;
  marketConfirm(payload: { leadId: string; decision: 'confirm' | 'archive'; companyName?: string; reason?: string; eventKey?: string }): Promise<{ lead: LeadRecord }>;
  bulkMarketConfirm(payload: { leadIds: string[]; decision: 'confirm' | 'archive'; reason?: string }): Promise<{ processed: number; succeeded: string[]; failed: Array<{ leadId: string; code: string; message: string }> }>;
  leaderReassign(payload: { leadId: string; targetOwnerId: string; version: number; eventKey: string; reason?: string }): Promise<{ lead: LeadRecord }>;
  updateStage(payload: { leadId: string; stage: LeadStage; version: number; nextAction?: string | null }): Promise<{ lead: LeadRecord; gentleHint: string | null }>;
  convertToDeal(payload: { leadId: string; version: number; eventKey?: string }): Promise<{ converted: boolean; lead: LeadRecord; accountId: string; dealId: string }>;
}

export class LeadsApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const data = await res.json().catch(() => ({})) as Record<string, unknown>;
  if (!res.ok) {
    const errObj = Array.isArray(data.errors) ? (data.errors[0] as Record<string, unknown>) : data;
    const code = typeof errObj?.code === 'string' ? errObj.code : 'REQUEST_FAILED';
    const message = res.status === 401
      ? '请先登录后访问销售线索工作区'
      : res.status === 403
        ? '当前账号暂无权限执行此操作，请联系管理员核对范围授权'
        : res.status === 409
          ? '记录已被其他成员更新，已为您刷新最新数据'
          : typeof errObj?.message === 'string'
            ? errObj.message
            : '请求暂时无法完成，请稍后重试';
    throw new LeadsApiError(res.status, code, message);
  }
  return (data.data ?? data) as T;
}

export function createBrowserLeadsApi(): LeadsClientApi {
  return {
    list(params) {
      const qs = new URLSearchParams();
      if (params?.status && params.status !== 'all') qs.set('status', params.status);
      if (params?.stage && params.stage !== 'all') qs.set('stage', params.stage);
      if (params?.search) qs.set('search', params.search);
      if (params?.ownerId) qs.set('ownerId', params.ownerId);
      if (params?.overdueOnly) qs.set('overdueOnly', 'true');
      if (params?.overdueBucket) qs.set('overdueBucket', params.overdueBucket);
      if (params?.mineOnly) qs.set('mineOnly', 'true');
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return requestJson<LeadsListResponse>(`/api/crmLeads:list${suffix}`, { method: 'GET' });
    },
    getDetail(id) {
      return requestJson<LeadDetailResponse>(`/api/crmLeads:get?id=${encodeURIComponent(id)}`, { method: 'GET' });
    },
    dedup(payload) {
      return requestJson<LeadDedupResponse>('/api/crmLeads:dedup', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    create(payload) {
      return requestJson('/api/crmLeads:create', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    marketConfirm(payload) {
      return requestJson('/api/crmLeads:marketConfirm', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    bulkMarketConfirm(payload) {
      return requestJson('/api/crmLeads:bulkMarketConfirm', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    leaderReassign(payload) {
      return requestJson('/api/crmLeads:leaderReassign', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    updateStage(payload) {
      return requestJson('/api/crmLeads:updateStage', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    convertToDeal(payload) {
      return requestJson('/api/crmLeads:convertToDeal', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
  };
}
