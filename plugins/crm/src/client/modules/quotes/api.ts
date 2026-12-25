import { CrmApiError } from '../../api';
import type {
  ChannelListResponse,
  ChannelRegistrationInput,
  ChannelRegistrationRecord,
  ConflictLevel,
  QuoteExportDocument,
  QuoteItemInput,
  QuoteListResponse,
  QuotePreview,
  QuoteProduct,
  QuoteRecord,
  QuoteSendResponse,
} from './types';

const QUOTE_ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: '登录状态已失效，请重新登录',
  CRM_ACCESS_DENIED: '当前账号无权访问报价与渠道报备',
  INVALID_ARGUMENTS: '部分填写内容不符合要求，请核对标注字段后重试',
  STALE: '记录已被更新，请拉取最新版本对比后再操作',
  BLOCKED: '当前单据状态不允许此操作，已刷新最新状态',
  DUPLICATE: '已存在四维重合的有效报备，请修改信息并重新查重',
  PRICING_UNAVAILABLE: '报价试算服务暂不可用，请稍后重试',
  AUDIT_UNAVAILABLE: '审计服务暂不可用，本次操作未生效，请稍后重试',
  CRM_UNAVAILABLE: '报价服务暂不可用，请稍后重试',
};

function statusFallbackMessage(status: number): string {
  if (status === 401) return QUOTE_ERROR_MESSAGES.UNAUTHENTICATED;
  if (status === 403) return QUOTE_ERROR_MESSAGES.CRM_ACCESS_DENIED;
  if (status === 422) return QUOTE_ERROR_MESSAGES.INVALID_ARGUMENTS;
  if (status === 409) return '单据状态或版本冲突，请刷新后确认';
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
    // Cookie authentication remains active when localStorage is unavailable.
  }
  return headers;
}

function queryString(params?: Record<string, string | number | undefined | null>): string {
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

async function parseError(response: Response): Promise<CrmApiError> {
  try {
    const payload = (await response.json()) as {
      error?: { code?: string; message?: string };
      errors?: Array<{ code?: string; message?: string }>;
      code?: string;
      message?: string;
    };
    const item = payload?.error ?? payload?.errors?.[0];
    const rawCode = String(item?.code ?? payload?.code ?? item?.message ?? payload?.message ?? 'REQUEST_FAILED');
    const safeMessage = QUOTE_ERROR_MESSAGES[rawCode] ?? statusFallbackMessage(response.status);
    return new CrmApiError(response.status, rawCode, safeMessage);
  } catch {
    return new CrmApiError(response.status, 'REQUEST_FAILED', statusFallbackMessage(response.status));
  }
}

async function requestQuoteApi<T>(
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

export function describeQuoteError(error: unknown): string {
  if (error instanceof CrmApiError) {
    return QUOTE_ERROR_MESSAGES[error.code] ?? statusFallbackMessage(error.status);
  }
  return '请求未能完成，请稍后重试';
}

export function isUnauthorizedError(error: unknown): error is CrmApiError {
  return error instanceof CrmApiError && error.status === 401;
}

export function isForbiddenError(error: unknown): error is CrmApiError {
  return error instanceof CrmApiError && error.status === 403;
}

export function isConflictCode(error: unknown, code: 'STALE' | 'BLOCKED' | 'DUPLICATE'): error is CrmApiError {
  return error instanceof CrmApiError && error.status === 409 && error.code === code;
}

export function isValidationError(error: unknown): error is CrmApiError {
  return error instanceof CrmApiError && error.status === 422;
}

export interface QuoteDraftPayload {
  id?: string;
  lockVersion?: number;
  dealId: string;
  currency: string;
  taxIncluded: boolean;
  expiresAt: string;
  items: QuoteItemInput[];
}

function serializeDraftPayload(payload: QuoteDraftPayload): Record<string, unknown> {
  const body: Record<string, unknown> = {
    dealId: payload.dealId,
    currency: payload.currency,
    taxIncluded: payload.taxIncluded,
    expiresAt: payload.expiresAt,
    items: payload.items.map(item => ({
      productCode: item.productCode ? item.productCode : null,
      spec: item.spec ? item.spec : null,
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

export function listQuotes(
  params?: { page?: number; pageSize?: number },
  signal?: AbortSignal,
): Promise<QuoteListResponse> {
  return requestQuoteApi<QuoteListResponse>(`/api/crmQuotes:list${queryString(params)}`, { signal });
}

export function getQuote(id: string, signal?: AbortSignal): Promise<QuoteRecord> {
  return requestQuoteApi<QuoteRecord>(`/api/crmQuotes:get${queryString({ id })}`, { signal });
}

export function listQuoteProducts(
  params?: { line?: string; category?: string },
  signal?: AbortSignal,
): Promise<{ rows: QuoteProduct[]; total: number }> {
  return requestQuoteApi<{ rows: QuoteProduct[]; total: number }>(
    `/api/crmQuotes:products${queryString(params)}`,
    { signal },
  );
}

export function previewQuote(payload: QuoteDraftPayload, signal?: AbortSignal): Promise<QuotePreview> {
  return requestQuoteApi<QuotePreview>('/api/crmQuotes:preview', {
    method: 'POST',
    body: serializeDraftPayload(payload),
    signal,
  });
}

export function saveQuote(payload: QuoteDraftPayload): Promise<QuoteRecord> {
  return requestQuoteApi<QuoteRecord>('/api/crmQuotes:save', {
    method: 'POST',
    body: serializeDraftPayload(payload),
  });
}

export function submitQuote(payload: { id: string; lockVersion: number }): Promise<QuoteRecord> {
  return requestQuoteApi<QuoteRecord>('/api/crmQuotes:submit', {
    method: 'POST',
    body: { id: payload.id, lockVersion: payload.lockVersion },
  });
}

export function reviseQuote(payload: { id: string; lockVersion: number }): Promise<QuoteRecord> {
  return requestQuoteApi<QuoteRecord>('/api/crmQuotes:revise', {
    method: 'POST',
    body: { id: payload.id, lockVersion: payload.lockVersion },
  });
}

export function voidQuote(payload: {
  id: string;
  lockVersion: number;
  reason: string;
}): Promise<QuoteRecord> {
  return requestQuoteApi<QuoteRecord>('/api/crmQuotes:void', {
    method: 'POST',
    body: { id: payload.id, lockVersion: payload.lockVersion, reason: payload.reason, confirmed: true },
  });
}

export function exportQuote(payload: { id: string; lockVersion: number }): Promise<QuoteExportDocument> {
  return requestQuoteApi<QuoteExportDocument>('/api/crmQuotes:export', {
    method: 'POST',
    body: { id: payload.id, lockVersion: payload.lockVersion },
  });
}

export function sendQuote(payload: { id: string; lockVersion: number }): Promise<QuoteSendResponse> {
  return requestQuoteApi<QuoteSendResponse>('/api/crmQuotes:send', {
    method: 'POST',
    body: { id: payload.id, lockVersion: payload.lockVersion },
  });
}

export function listChannelRegistrations(
  params?: { page?: number; pageSize?: number },
  signal?: AbortSignal,
): Promise<ChannelListResponse> {
  return requestQuoteApi<ChannelListResponse>(
    `/api/crmChannelRegistrations:list${queryString(params)}`,
    { signal },
  );
}

export function getChannelRegistration(
  id: string,
  signal?: AbortSignal,
): Promise<ChannelRegistrationRecord> {
  return requestQuoteApi<ChannelRegistrationRecord>(
    `/api/crmChannelRegistrations:get${queryString({ id })}`,
    { signal },
  );
}

export function checkChannelRegistration(
  payload: ChannelRegistrationInput,
  signal?: AbortSignal,
): Promise<{ conflict: ConflictLevel }> {
  return requestQuoteApi<{ conflict: ConflictLevel }>('/api/crmChannelRegistrations:check', {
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

export function submitChannelRegistration(
  payload: ChannelRegistrationInput,
): Promise<ChannelRegistrationRecord> {
  return requestQuoteApi<ChannelRegistrationRecord>('/api/crmChannelRegistrations:submit', {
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
  return requestQuoteApi<ChannelRegistrationRecord>('/api/crmChannelRegistrations:approve', {
    method: 'POST',
    body: { id },
  });
}

export function rejectChannelRegistration(payload: {
  id: string;
  reason: string;
}): Promise<ChannelRegistrationRecord> {
  return requestQuoteApi<ChannelRegistrationRecord>('/api/crmChannelRegistrations:reject', {
    method: 'POST',
    body: { id: payload.id, reason: payload.reason },
  });
}
