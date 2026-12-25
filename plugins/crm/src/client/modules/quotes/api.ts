import type {
  ChannelCheckResponse,
  ChannelListResponse,
  ChannelRegistrationInput,
  ChannelRegistrationRecord,
  QuoteDraftPayload,
  QuoteExportDocument,
  QuoteListResponse,
  QuotePreviewResponse,
  QuoteProductListResponse,
  QuoteRecord,
  QuoteSendResponse,
} from './types';

const SAFE_ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: '登录状态已失效，请重新登录',
  CRM_ACCESS_DENIED: '当前账号无权访问该资源或执行此操作',
  INVALID_ARGUMENTS: '请核对必填项、金额或省市字段是否准确有效',
  STALE: '记录版本已更新，请先拉取最新版本对比后再操作',
  BLOCKED: '当前单据状态不允许执行该操作，已刷新最新状态',
  DUPLICATE: '存在重复报备冲突，请重新查重后再操作',
  PRICING_UNAVAILABLE: '当前币种报价计算服务暂不可用，请稍后重试',
  CRM_UNAVAILABLE: '报价服务暂时不可用，请稍后重试',
  AUDIT_UNAVAILABLE: '操作日志记录暂不可用，请稍后重试',
  METHOD_NOT_ALLOWED: '请求方式不受支持，请刷新页面后重试',
};

export class QuotesApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields?: Record<string, string>;

  constructor(status: number, code: string, message?: string, fields?: Record<string, string>) {
    super(message || SAFE_ERROR_MESSAGES[code] || defaultErrorMessage(status));
    this.name = 'QuotesApiError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

function defaultErrorMessage(status: number): string {
  if (status === 401) return SAFE_ERROR_MESSAGES.UNAUTHENTICATED;
  if (status === 403) return SAFE_ERROR_MESSAGES.CRM_ACCESS_DENIED;
  if (status === 422) return SAFE_ERROR_MESSAGES.INVALID_ARGUMENTS;
  if (status === 409) return SAFE_ERROR_MESSAGES.BLOCKED;
  return '请求未能完成，请稍后重试';
}

export function isQuotesUnauthorized(error: unknown): error is QuotesApiError {
  return error instanceof QuotesApiError && error.status === 401;
}

export function isQuotesForbidden(error: unknown): error is QuotesApiError {
  return error instanceof QuotesApiError && error.status === 403;
}

export function isQuotesConflict(
  error: unknown,
  code?: 'STALE' | 'BLOCKED' | 'DUPLICATE',
): error is QuotesApiError {
  return (
    error instanceof QuotesApiError &&
    error.status === 409 &&
    (code === undefined || error.code === code)
  );
}

export function isQuotesValidationError(error: unknown): error is QuotesApiError {
  return error instanceof QuotesApiError && error.status === 422;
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

function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      sp.set(key, String(value));
    }
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

async function parseError(response: Response): Promise<QuotesApiError> {
  try {
    const payload = (await response.json()) as {
      error?: { code?: string; message?: string; fields?: Record<string, string> };
      errors?: Array<{ code?: string; message?: string; field?: string }>;
      code?: string;
      message?: string;
      fields?: Record<string, string>;
    };
    const item = payload?.error ?? payload?.errors?.[0];
    const rawCode = String(item?.code ?? payload?.code ?? '').trim();
    const rawMessage = String(item?.message ?? payload?.message ?? '').trim();
    const code =
      rawCode || (rawMessage && SAFE_ERROR_MESSAGES[rawMessage] ? rawMessage : 'REQUEST_FAILED');
    const fieldMap: Record<string, string> = {};
    const rawFields = payload?.error?.fields ?? payload?.fields;
    if (rawFields && typeof rawFields === 'object') {
      for (const [k, v] of Object.entries(rawFields)) {
        if (typeof v === 'string' && v.trim()) fieldMap[k] = v.trim();
      }
    }
    if (Array.isArray(payload?.errors)) {
      for (const err of payload.errors) {
        if (err.field && typeof err.field === 'string') {
          fieldMap[err.field] = SAFE_ERROR_MESSAGES.INVALID_ARGUMENTS;
        }
      }
    }
    // Never echo raw backend exceptions or pricing rule diagnostics into the UI.
    const message = SAFE_ERROR_MESSAGES[code] ?? defaultErrorMessage(response.status);
    return new QuotesApiError(
      response.status,
      code,
      message,
      Object.keys(fieldMap).length > 0 ? fieldMap : undefined,
    );
  } catch {
    return new QuotesApiError(response.status, 'REQUEST_FAILED');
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

export function fetchQuoteList(
  params: { page?: number; pageSize?: number } = {},
  signal?: AbortSignal,
): Promise<QuoteListResponse> {
  return requestJson<QuoteListResponse>(
    `/api/crmQuotes:list${buildQuery({ page: params.page ?? 1, pageSize: params.pageSize ?? 50 })}`,
    { signal },
  );
}

export function fetchQuoteDetail(id: string, signal?: AbortSignal): Promise<QuoteRecord> {
  return requestJson<QuoteRecord>(`/api/crmQuotes:get${buildQuery({ id })}`, { signal });
}

export function fetchQuoteProducts(
  params: { line?: string; category?: string } = {},
  signal?: AbortSignal,
): Promise<QuoteProductListResponse> {
  return requestJson<QuoteProductListResponse>(
    `/api/crmQuotes:products${buildQuery({ line: params.line, category: params.category })}`,
    { signal },
  );
}

export function previewQuote(
  payload: QuoteDraftPayload,
  signal?: AbortSignal,
): Promise<QuotePreviewResponse> {
  return requestJson<QuotePreviewResponse>('/api/crmQuotes:preview', {
    method: 'POST',
    body: payload,
    signal,
  });
}

export function saveQuote(payload: QuoteDraftPayload): Promise<QuoteRecord> {
  return requestJson<QuoteRecord>('/api/crmQuotes:save', {
    method: 'POST',
    body: payload,
  });
}

export function submitQuote(payload: { id: string; lockVersion: number }): Promise<QuoteRecord> {
  return requestJson<QuoteRecord>('/api/crmQuotes:submit', {
    method: 'POST',
    body: payload,
  });
}

export function reviseQuote(payload: { id: string; lockVersion: number }): Promise<QuoteRecord> {
  return requestJson<QuoteRecord>('/api/crmQuotes:revise', {
    method: 'POST',
    body: payload,
  });
}

export function voidQuote(payload: {
  id: string;
  lockVersion: number;
  reason: string;
  confirmed: true;
}): Promise<QuoteRecord> {
  return requestJson<QuoteRecord>('/api/crmQuotes:void', {
    method: 'POST',
    body: payload,
  });
}

export function exportQuote(payload: {
  id: string;
  lockVersion: number;
}): Promise<QuoteExportDocument> {
  return requestJson<QuoteExportDocument>('/api/crmQuotes:export', {
    method: 'POST',
    body: payload,
  });
}

export function sendQuote(payload: {
  id: string;
  lockVersion: number;
}): Promise<QuoteSendResponse> {
  return requestJson<QuoteSendResponse>('/api/crmQuotes:send', {
    method: 'POST',
    body: payload,
  });
}

export function fetchChannelList(
  params: { page?: number; pageSize?: number } = {},
  signal?: AbortSignal,
): Promise<ChannelListResponse> {
  return requestJson<ChannelListResponse>(
    `/api/crmChannelRegistrations:list${buildQuery({ page: params.page ?? 1, pageSize: params.pageSize ?? 50 })}`,
    { signal },
  );
}

export function fetchChannelDetail(
  id: string,
  signal?: AbortSignal,
): Promise<ChannelRegistrationRecord> {
  return requestJson<ChannelRegistrationRecord>(
    `/api/crmChannelRegistrations:get${buildQuery({ id })}`,
    { signal },
  );
}

export function checkChannelRegistration(
  payload: ChannelRegistrationInput,
  signal?: AbortSignal,
): Promise<ChannelCheckResponse> {
  return requestJson<ChannelCheckResponse>('/api/crmChannelRegistrations:check', {
    method: 'POST',
    body: payload,
    signal,
  });
}

export function submitChannelRegistration(
  payload: ChannelRegistrationInput,
): Promise<ChannelRegistrationRecord> {
  return requestJson<ChannelRegistrationRecord>('/api/crmChannelRegistrations:submit', {
    method: 'POST',
    body: payload,
  });
}

export function approveChannelRegistration(payload: {
  id: string;
}): Promise<ChannelRegistrationRecord> {
  return requestJson<ChannelRegistrationRecord>('/api/crmChannelRegistrations:approve', {
    method: 'POST',
    body: payload,
  });
}

export function rejectChannelRegistration(payload: {
  id: string;
  reason: string;
}): Promise<ChannelRegistrationRecord> {
  return requestJson<ChannelRegistrationRecord>('/api/crmChannelRegistrations:reject', {
    method: 'POST',
    body: payload,
  });
}
