export type QuoteStatus = 'draft' | 'pending' | 'approved' | 'expired' | 'void';
export type ChannelStatus = 'pending' | 'approved' | 'rejected' | 'expired';
export type ConflictLevel = 'none' | 'soft' | 'hard';

export interface QuoteProduct {
  productCode: string;
  name: string;
  model: string | null;
  line: string;
  category: string;
}

export interface QuoteItemInput {
  productCode: string | null;
  spec: string | null;
  qty: string;
  unitPrice: string;
  discount: string;
  taxRate: string;
}

export interface QuoteItemView extends QuoteItemInput {
  product: QuoteProduct | null;
  subtotal: string;
  net: string;
  gross: string;
}

export interface QuoteSummary {
  id: string;
  quoteNo: string;
  versionNo: number;
  status: QuoteStatus;
  currency: string;
  netTotal: string;
  grossTotal: string;
  expiresAt: string;
  lockVersion?: number;
  dealId?: string;
  dealName?: string;
  accountName?: string;
  taxIncluded?: boolean;
  requiresApproval?: boolean;
  approvalLevel?: number;
  reason?: string | null;
  allowedActions: string[];
}

export interface QuoteDetail extends QuoteSummary {
  items?: QuoteItemView[];
}

export interface QuoteListResponse {
  rows: QuoteSummary[];
  total: number;
  allowedActions: string[];
}

export interface QuotePreviewPayload {
  id?: string;
  lockVersion?: number;
  dealId: string;
  currency: string;
  taxIncluded: boolean;
  expiresAt: string;
  items: QuoteItemInput[];
}

export interface QuotePreviewResult {
  currency: string;
  taxIncluded: boolean;
  items: QuoteItemView[];
  netTotal: string;
  grossTotal: string;
  requiresApproval: boolean;
  approvalLevel: number;
}

export interface QuoteExportDocument {
  id: string;
  quoteNo: string;
  versionNo: number;
  lockVersion: number;
  status: QuoteStatus;
  expiresAt: string;
  currency: string;
  taxIncluded: boolean;
  netTotal: string;
  grossTotal: string;
  items: QuoteItemView[];
}

export interface ChannelRegistration {
  id: string;
  status: ChannelStatus;
  customerName?: string;
  countryCode?: string;
  province?: string;
  city?: string;
  productCode?: string;
  amount?: string;
  ownerId?: string;
  reason?: string | null;
  startsAt?: string | null;
  expiresAt?: string;
  allowedActions: string[];
}

export interface ChannelListResponse {
  rows: ChannelRegistration[];
  total: number;
  allowedActions: string[];
}

export interface ChannelSubmitPayload {
  customerName: string;
  countryCode: string;
  province: string;
  city: string;
  productCode: string;
  amount: string;
  expiresAt: string;
}

export interface AuthorizedDealOption {
  id: string;
  name: string;
  accountName: string;
  productLine?: string;
}

const ERROR_TEXT: Record<string, string> = {
  UNAUTHENTICATED: '登录已失效，请重新登录',
  CRM_ACCESS_DENIED: '当前账号无权访问该资源',
  INVALID_ARGUMENTS: '请检查输入项是否完整且格式正确',
  STALE: '记录已被其他人更新，请拉取最新版本对比后再操作',
  BLOCKED: '当前单据状态不允许执行此操作，已为您刷新最新状态',
  DUPLICATE: '检测到重复渠道报备冲突，请重新查重后再提交',
  PRICING_UNAVAILABLE: '计价服务暂不可用，请稍后重试',
  CRM_UNAVAILABLE: '服务暂时不可用，请稍后重试',
};

export class QuoteApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly field?: string;

  constructor(status: number, code: string, message?: string, field?: string) {
    super(message || ERROR_TEXT[code] || (status === 401 ? ERROR_TEXT.UNAUTHENTICATED : status === 403 ? ERROR_TEXT.CRM_ACCESS_DENIED : '请求失败，请稍后重试'));
    this.name = 'QuoteApiError';
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

export function isQuoteAuthError(error: unknown): error is QuoteApiError {
  return error instanceof QuoteApiError && error.status === 401;
}

export function isQuoteForbiddenError(error: unknown): error is QuoteApiError {
  return error instanceof QuoteApiError && error.status === 403;
}

export function redirectToLogin(): void {
  if (typeof window === 'undefined' || !window.location) return;
  const target = `${window.location.pathname || '/crm/quotes'}${window.location.search || ''}`;
  try {
    window.location.assign(`/signin?redirect=${encodeURIComponent(target)}`);
  } catch {
    // Ignore non-navigation environments in unit tests.
  }
}

function hostAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const token = window.localStorage.getItem('NOCOBASE_TOKEN')?.trim();
      const auth = window.localStorage.getItem('NOCOBASE_AUTH')?.trim();
      if (token) headers.Authorization = `Bearer ${token}`;
      if (auth) headers['X-Authenticator'] = auth;
    }
  } catch {
    // Cookie auth remains available.
  }
  return headers;
}

async function parseError(res: Response): Promise<QuoteApiError> {
  let code = res.status === 401 ? 'UNAUTHENTICATED' : res.status === 403 ? 'CRM_ACCESS_DENIED' : 'CRM_UNAVAILABLE';
  let field: string | undefined;
  try {
    const body = (await res.json()) as {
      code?: string;
      field?: string;
      errors?: Array<{ code?: string; message?: string; field?: string }>;
    };
    const first = body?.errors?.[0];
    if (typeof body?.code === 'string' && body.code) code = body.code;
    else if (typeof first?.code === 'string' && first.code) code = first.code;
    else if (typeof first?.message === 'string' && first.message in ERROR_TEXT) code = first.message;
    if (typeof body?.field === 'string') field = body.field;
    else if (typeof first?.field === 'string') field = first.field;
  } catch {
    // Never echo raw backend text.
  }
  if (res.status === 401) redirectToLogin();
  return new QuoteApiError(res.status, code, ERROR_TEXT[code], field);
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...hostAuthHeaders(),
    ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
  };
  const res = await fetch(url, { credentials: 'same-origin', ...init, headers });
  if (!res.ok) throw await parseError(res);
  const payload = (await res.json()) as { data?: T } | T;
  if (payload && typeof payload === 'object' && 'data' in payload && (payload as { data?: T }).data !== undefined) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') sp.set(k, String(v));
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

export function listQuotes(page = 1, pageSize = 50, signal?: AbortSignal): Promise<QuoteListResponse> {
  return requestJson(`/api/crmQuotes:list${buildQuery({ page, pageSize })}`, { method: 'GET', signal });
}

export function getQuote(id: string, signal?: AbortSignal): Promise<QuoteDetail> {
  return requestJson(`/api/crmQuotes:get${buildQuery({ id })}`, { method: 'GET', signal });
}

export function listQuoteProducts(
  filter: { line?: string; category?: string } = {},
  signal?: AbortSignal,
): Promise<{ rows: QuoteProduct[]; total: number }> {
  return requestJson(`/api/crmQuotes:products${buildQuery(filter)}`, { method: 'GET', signal });
}

export function previewQuote(payload: QuotePreviewPayload, signal?: AbortSignal): Promise<QuotePreviewResult> {
  return requestJson('/api/crmQuotes:preview', { method: 'POST', body: JSON.stringify(payload), signal });
}

export function saveQuote(payload: QuotePreviewPayload): Promise<QuoteSummary> {
  return requestJson('/api/crmQuotes:save', { method: 'POST', body: JSON.stringify(payload) });
}

export function submitQuote(id: string, lockVersion: number): Promise<QuoteSummary> {
  return requestJson('/api/crmQuotes:submit', { method: 'POST', body: JSON.stringify({ id, lockVersion }) });
}

export function reviseQuote(id: string, lockVersion: number): Promise<QuoteSummary> {
  return requestJson('/api/crmQuotes:revise', { method: 'POST', body: JSON.stringify({ id, lockVersion }) });
}

export function voidQuote(id: string, lockVersion: number, reason: string): Promise<QuoteSummary> {
  return requestJson('/api/crmQuotes:void', {
    method: 'POST',
    body: JSON.stringify({ id, lockVersion, reason, confirmed: true }),
  });
}

export function exportQuote(id: string, lockVersion: number): Promise<QuoteExportDocument> {
  return requestJson('/api/crmQuotes:export', { method: 'POST', body: JSON.stringify({ id, lockVersion }) });
}

export function sendQuote(id: string, lockVersion: number): Promise<{ id: string; status: QuoteStatus; sent: boolean }> {
  return requestJson('/api/crmQuotes:send', { method: 'POST', body: JSON.stringify({ id, lockVersion }) });
}

export function listChannelRegistrations(page = 1, pageSize = 50, signal?: AbortSignal): Promise<ChannelListResponse> {
  return requestJson(`/api/crmChannelRegistrations:list${buildQuery({ page, pageSize })}`, { method: 'GET', signal });
}

export function getChannelRegistration(id: string, signal?: AbortSignal): Promise<ChannelRegistration> {
  return requestJson(`/api/crmChannelRegistrations:get${buildQuery({ id })}`, { method: 'GET', signal });
}

export function checkChannelConflict(
  payload: ChannelSubmitPayload,
  signal?: AbortSignal,
): Promise<{ conflict: ConflictLevel }> {
  return requestJson('/api/crmChannelRegistrations:check', { method: 'POST', body: JSON.stringify(payload), signal });
}

export function submitChannelRegistration(
  payload: ChannelSubmitPayload,
): Promise<ChannelRegistration & { conflict: ConflictLevel }> {
  return requestJson('/api/crmChannelRegistrations:submit', { method: 'POST', body: JSON.stringify(payload) });
}

export function approveChannelRegistration(id: string): Promise<ChannelRegistration> {
  return requestJson('/api/crmChannelRegistrations:approve', { method: 'POST', body: JSON.stringify({ id }) });
}

export function rejectChannelRegistration(id: string, reason: string): Promise<ChannelRegistration> {
  return requestJson('/api/crmChannelRegistrations:reject', { method: 'POST', body: JSON.stringify({ id, reason }) });
}

export async function listAuthorizedDeals(signal?: AbortSignal): Promise<AuthorizedDealOption[]> {
  try {
    const res = await requestJson<{
      items?: Array<{ id?: string | number; name?: string; accountName?: string; productLine?: string }>;
      rows?: Array<{ id?: string | number; name?: string; accountName?: string; productLine?: string }>;
    }>('/api/crmDeals:list?page=1&pageSize=50', { method: 'GET', signal });
    const list = res.items ?? res.rows ?? [];
    return list
      .filter(d => d.id != null && d.name)
      .map(d => ({
        id: String(d.id),
        name: String(d.name),
        accountName: String(d.accountName ?? ''),
        productLine: d.productLine,
      }));
  } catch {
    return [];
  }
}

export async function refreshDealSummary(dealId: string): Promise<void> {
  try {
    await Promise.allSettled([
      fetch(`/api/crmDeals:get?dealId=${encodeURIComponent(dealId)}`, {
        method: 'GET',
        credentials: 'same-origin',
        headers: { Accept: 'application/json', ...hostAuthHeaders() },
      }),
      fetch(`/api/crmDeals:timeline?dealId=${encodeURIComponent(dealId)}`, {
        method: 'GET',
        credentials: 'same-origin',
        headers: { Accept: 'application/json', ...hostAuthHeaders() },
      }),
    ]);
  } catch {
    // Non-blocking refresh of associated deal amount and timeline.
  }
}
