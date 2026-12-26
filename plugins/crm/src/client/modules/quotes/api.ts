import { fetchDealList } from '../../api';

export type QuoteStatus = 'draft' | 'pending' | 'approved' | 'expired' | 'void';
export type ChannelStatus = 'pending' | 'approved' | 'rejected' | 'expired';
export type ChannelConflictLevel = 'none' | 'soft' | 'hard';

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

export interface QuoteItemRecord extends QuoteItemInput {
  product: QuoteProduct | null;
  subtotal: string;
  net: string;
  gross: string;
}

export interface QuoteRecord {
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
  taxIncluded?: boolean;
  requiresApproval?: boolean;
  approvalLevel?: number;
  reason?: string | null;
  allowedActions: string[];
  items?: QuoteItemRecord[];
}

export interface QuoteListResponse {
  rows: QuoteRecord[];
  total: number;
  allowedActions: string[];
}

export interface QuoteProductListResponse {
  rows: QuoteProduct[];
  total: number;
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

export interface QuotePreviewResponse {
  currency: string;
  taxIncluded: boolean;
  items: QuoteItemRecord[];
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
  items: QuoteItemRecord[];
}

export interface ChannelRegistrationRecord {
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
  conflict?: ChannelConflictLevel;
}

export interface ChannelListResponse {
  rows: ChannelRegistrationRecord[];
  total: number;
  allowedActions: string[];
}

export interface ChannelCheckPayload {
  customerName: string;
  countryCode: string;
  province: string;
  city: string;
  productCode: string;
  amount: string;
  expiresAt: string;
}

export interface ChannelCheckResponse {
  conflict: ChannelConflictLevel;
}

export interface QuoteDealOption {
  id: string;
  name: string;
  accountId: string;
  accountName: string;
  productLine: string;
  amount: number;
  stage: string;
}

const QUOTE_ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: '登录状态已失效，请重新登录',
  CRM_ACCESS_DENIED: '当前账号无权访问报价或渠道报备数据',
  INVALID_ARGUMENTS: '请检查标红字段并补全有效内容后再试',
  STALE: '该报价单已被更新，存在版本冲突，请拉取最新版本对比后再操作',
  BLOCKED: '当前单据状态不允许执行此操作，已为您刷新最新状态',
  DUPLICATE: '检测到重复渠道报备冲突，请重新查重核实后再提交',
  PRICING_UNAVAILABLE: '报价复算服务暂不可用，请稍后重试',
  AUDIT_UNAVAILABLE: '审计记录服务暂不可用，本次操作未生效',
  CRM_UNAVAILABLE: '服务暂不可用，请稍后重试',
};

export class QuoteApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message?: string) {
    super(message || QUOTE_ERROR_MESSAGES[code] || defaultQuoteErrorMessage(status, code));
    this.name = 'QuoteApiError';
    this.status = status;
    this.code = code;
  }
}

function defaultQuoteErrorMessage(status: number, code: string): string {
  if (status === 401) return QUOTE_ERROR_MESSAGES.UNAUTHENTICATED;
  if (status === 403) return QUOTE_ERROR_MESSAGES.CRM_ACCESS_DENIED;
  if (status === 422) return QUOTE_ERROR_MESSAGES.INVALID_ARGUMENTS;
  if (status === 409) {
    if (code === 'STALE') return QUOTE_ERROR_MESSAGES.STALE;
    if (code === 'DUPLICATE') return QUOTE_ERROR_MESSAGES.DUPLICATE;
    return QUOTE_ERROR_MESSAGES.BLOCKED;
  }
  return '操作未能完成，请稍后重试';
}

export function isUnauthorizedError(error: unknown): error is QuoteApiError {
  return error instanceof QuoteApiError && error.status === 401;
}

export function isForbiddenError(error: unknown): error is QuoteApiError {
  return error instanceof QuoteApiError && error.status === 403;
}

export function isStaleConflictError(error: unknown): error is QuoteApiError {
  return error instanceof QuoteApiError && error.status === 409 && error.code === 'STALE';
}

export function isBlockedConflictError(error: unknown): error is QuoteApiError {
  return error instanceof QuoteApiError && error.status === 409 && error.code === 'BLOCKED';
}

export function isDuplicateConflictError(error: unknown): error is QuoteApiError {
  return error instanceof QuoteApiError && error.status === 409 && error.code === 'DUPLICATE';
}

export function isValidationError(error: unknown): error is QuoteApiError {
  return error instanceof QuoteApiError && error.status === 422;
}

export function redirectToLogin(): void {
  if (typeof window === 'undefined') return;
  const current = window.location.pathname + window.location.search;
  const target = `/signin?redirect=${encodeURIComponent(current)}`;
  window.location.assign(target);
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
    // Host cookie authentication remains available when localStorage is unavailable.
  }
  return headers;
}

function toQueryString(params?: Record<string, string | number | undefined | null>): string {
  if (!params) return '';
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      sp.set(key, String(value));
    }
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

async function parseError(response: Response): Promise<QuoteApiError> {
  try {
    const payload = (await response.json()) as {
      error?: { code?: string; message?: string };
      errors?: Array<{ code?: string; message?: string }>;
      code?: string;
      message?: string;
    };
    const item = payload?.error ?? payload?.errors?.[0];
    const rawCode = item?.code ?? payload?.code ?? item?.message ?? payload?.message;
    const code = rawCode && QUOTE_ERROR_MESSAGES[String(rawCode)]
      ? String(rawCode)
      : rawCode && ['STALE', 'BLOCKED', 'DUPLICATE', 'UNAUTHENTICATED', 'CRM_ACCESS_DENIED', 'INVALID_ARGUMENTS'].includes(String(rawCode))
        ? String(rawCode)
        : response.status === 401
          ? 'UNAUTHENTICATED'
          : response.status === 403
            ? 'CRM_ACCESS_DENIED'
            : response.status === 422
              ? 'INVALID_ARGUMENTS'
              : 'REQUEST_FAILED';
    return new QuoteApiError(response.status, code, QUOTE_ERROR_MESSAGES[code] ?? defaultQuoteErrorMessage(response.status, code));
  } catch {
    const code = response.status === 401
      ? 'UNAUTHENTICATED'
      : response.status === 403
        ? 'CRM_ACCESS_DENIED'
        : response.status === 422
          ? 'INVALID_ARGUMENTS'
          : 'REQUEST_FAILED';
    return new QuoteApiError(response.status, code);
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
    throw await parseError(response);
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

export async function listQuotes(
  query: { page?: number; pageSize?: number } = {},
  signal?: AbortSignal,
): Promise<QuoteListResponse> {
  const payload = await requestJson<Partial<QuoteListResponse> & {
    data?: QuoteRecord[] | { rows?: QuoteRecord[]; total?: number };
    meta?: { allowedActions?: string[]; total?: number; count?: number };
  }>(
    `/api/crmQuotes:list${toQueryString({ page: query.page ?? 1, pageSize: query.pageSize ?? 50 })}`,
    { signal },
  );
  const data = payload?.data;
  const list = Array.isArray(data) ? { rows: data, total: payload?.total } : data ?? payload;
  const rows = list?.rows ?? [];
  const allowedActions = payload?.meta?.allowedActions ?? payload?.allowedActions;
  return {
    rows,
    total: payload?.meta?.total ?? payload?.meta?.count ?? list?.total ?? rows.length,
    allowedActions: Array.isArray(allowedActions) ? allowedActions : [],
  };
}

export function getQuote(id: string, signal?: AbortSignal): Promise<QuoteRecord> {
  return requestJson<QuoteRecord>(`/api/crmQuotes:get${toQueryString({ id })}`, { signal });
}

export function listQuoteProducts(
  query: { line?: string; category?: string } = {},
  signal?: AbortSignal,
): Promise<QuoteProductListResponse> {
  return requestJson<QuoteProductListResponse>(
    `/api/crmQuotes:products${toQueryString({ line: query.line, category: query.category })}`,
    { signal },
  );
}

function buildQuoteDraftBody(payload: QuotePreviewPayload): Record<string, unknown> {
  const body: Record<string, unknown> = {
    dealId: payload.dealId,
    currency: payload.currency,
    taxIncluded: payload.taxIncluded,
    expiresAt: payload.expiresAt,
    items: payload.items.map(item => ({
      productCode: item.productCode,
      spec: item.spec,
      qty: item.qty,
      unitPrice: item.unitPrice,
      discount: item.discount,
      taxRate: item.taxRate,
    })),
  };
  if (payload.id !== undefined && payload.lockVersion !== undefined) {
    body.id = payload.id;
    body.lockVersion = payload.lockVersion;
  }
  return body;
}

export function previewQuote(payload: QuotePreviewPayload, signal?: AbortSignal): Promise<QuotePreviewResponse> {
  return requestJson<QuotePreviewResponse>('/api/crmQuotes:preview', {
    method: 'POST',
    body: buildQuoteDraftBody(payload),
    signal,
  });
}

export function saveQuote(payload: QuotePreviewPayload): Promise<QuoteRecord> {
  return requestJson<QuoteRecord>('/api/crmQuotes:save', {
    method: 'POST',
    body: buildQuoteDraftBody(payload),
  });
}

export function submitQuote(payload: { id: string; lockVersion: number }): Promise<QuoteRecord> {
  return requestJson<QuoteRecord>('/api/crmQuotes:submit', {
    method: 'POST',
    body: { id: payload.id, lockVersion: payload.lockVersion },
  });
}

export function reviseQuote(payload: { id: string; lockVersion: number }): Promise<QuoteRecord> {
  return requestJson<QuoteRecord>('/api/crmQuotes:revise', {
    method: 'POST',
    body: { id: payload.id, lockVersion: payload.lockVersion },
  });
}

export function voidQuote(payload: { id: string; lockVersion: number; reason: string }): Promise<QuoteRecord> {
  return requestJson<QuoteRecord>('/api/crmQuotes:void', {
    method: 'POST',
    body: { id: payload.id, lockVersion: payload.lockVersion, reason: payload.reason, confirmed: true },
  });
}

export function exportQuote(payload: { id: string; lockVersion: number }): Promise<QuoteExportDocument> {
  return requestJson<QuoteExportDocument>('/api/crmQuotes:export', {
    method: 'POST',
    body: { id: payload.id, lockVersion: payload.lockVersion },
  });
}

export function sendQuote(payload: { id: string; lockVersion: number }): Promise<{ id: string; status: QuoteStatus; sent: boolean }> {
  return requestJson<{ id: string; status: QuoteStatus; sent: boolean }>('/api/crmQuotes:send', {
    method: 'POST',
    body: { id: payload.id, lockVersion: payload.lockVersion },
  });
}

export function listChannelRegistrations(
  query: { page?: number; pageSize?: number } = {},
  signal?: AbortSignal,
): Promise<ChannelListResponse> {
  return requestJson<ChannelListResponse>(
    `/api/crmChannelRegistrations:list${toQueryString({ page: query.page ?? 1, pageSize: query.pageSize ?? 50 })}`,
    { signal },
  );
}

export function getChannelRegistration(id: string, signal?: AbortSignal): Promise<ChannelRegistrationRecord> {
  return requestJson<ChannelRegistrationRecord>(
    `/api/crmChannelRegistrations:get${toQueryString({ id })}`,
    { signal },
  );
}

export function checkChannelRegistration(
  payload: ChannelCheckPayload,
  signal?: AbortSignal,
): Promise<ChannelCheckResponse> {
  return requestJson<ChannelCheckResponse>('/api/crmChannelRegistrations:check', {
    method: 'POST',
    body: {
      customerName: payload.customerName,
      countryCode: payload.countryCode,
      province: payload.province,
      city: payload.city,
      productCode: payload.productCode,
      amount: payload.amount,
      expiresAt: payload.expiresAt,
    },
    signal,
  });
}

export function submitChannelRegistration(payload: ChannelCheckPayload): Promise<ChannelRegistrationRecord> {
  return requestJson<ChannelRegistrationRecord>('/api/crmChannelRegistrations:submit', {
    method: 'POST',
    body: {
      customerName: payload.customerName,
      countryCode: payload.countryCode,
      province: payload.province,
      city: payload.city,
      productCode: payload.productCode,
      amount: payload.amount,
      expiresAt: payload.expiresAt,
    },
  });
}

export function approveChannelRegistration(id: string): Promise<ChannelRegistrationRecord> {
  return requestJson<ChannelRegistrationRecord>('/api/crmChannelRegistrations:approve', {
    method: 'POST',
    body: { id },
  });
}

export function rejectChannelRegistration(id: string, reason: string): Promise<ChannelRegistrationRecord> {
  return requestJson<ChannelRegistrationRecord>('/api/crmChannelRegistrations:reject', {
    method: 'POST',
    body: { id, reason },
  });
}

export async function listAuthorizedDeals(signal?: AbortSignal): Promise<QuoteDealOption[]> {
  const { items } = await fetchDealList({ view: 'personal', page: 1, pageSize: 100 }, signal);
  return items.map(({ id, name, accountId, account, productLine, amount, stage }) => ({
    id, name, accountId, accountName: account?.masked ? '' : account?.name ?? '', productLine, amount, stage,
  }));
}

export async function refreshAssociatedDeal(dealId: string): Promise<void> {
  try {
    await requestJson(`/api/crmWorkbench:dealGet${toQueryString({ dealId })}`);
  } catch {
    // Non-blocking refresh for associated deal and timeline consumers.
  }
}
