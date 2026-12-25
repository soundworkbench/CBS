import type { DealStage } from '../../../shared/deal-domain';
import { CrmApiError, type DealListQuery, type LeadView } from '../../api';

export type SampleKind = 'loan' | 'demo';
export type SampleStatus = 'loaned' | 'demonstrated' | 'overdue' | 'returned';

export interface DealSampleRecord {
  id: string;
  dealId: string;
  kind: SampleKind;
  model: string;
  quantity: number;
  status: SampleStatus;
  loanDate: string | null;
  expectedReturnDate: string | null;
  demoDate: string | null;
  returnedAt: string | null;
  demonstratedAt: string | null;
  version: number;
  assigneeId?: string;
  reportId?: string | null;
}

export interface DealSamplesListResponse {
  dealId: string;
  items: DealSampleRecord[];
  kinds: Record<SampleKind, string>;
  statuses: Record<SampleStatus, string>;
  configVersion: string;
}

export interface CreateDealSamplePayload {
  dealId: string;
  kind: SampleKind;
  model: string;
  quantity: number;
  assigneeId: string;
  loanDate?: string;
  expectedReturnDate?: string;
  demoDate?: string;
  reportId?: string;
}

export interface SampleAttachmentRecord {
  id: string;
  domain: string;
  entityType: string;
  entityId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export type DealForecastUnit = 'month' | 'quarter';

export interface DealForecastFunnelItem {
  key: DealStage;
  label: string;
  count: number;
  converted: number;
  denominator: number;
  conversionRate: number | null;
  filter: { reachedStage: DealStage };
}

export interface DealForecastPeriodItem {
  period: string;
  count: number;
  amount: string;
  weightedAmount: string | null;
  filter: { period: string };
}

export interface DealForecastResponse {
  view: LeadView;
  filterVersion: string;
  configVersion: string;
  invalidStages: DealStage[];
  warning: string | null;
  unit: DealForecastUnit;
  funnel: DealForecastFunnelItem[];
  periods: DealForecastPeriodItem[];
}

export interface DealForecastQuery extends Omit<DealListQuery, 'page' | 'pageSize'> {
  unit?: DealForecastUnit;
  reachedStage?: DealStage;
  period?: string;
}

export const SAMPLE_REPORT_DOMAIN = 'crm_deal_samples';
export const SAMPLE_REPORT_ENTITY_TYPE = 'deal_report';

const SAMPLE_FORECAST_ERRORS: Record<string, string> = {
  UNAUTHENTICATED: '请先登录后再访问商机样机与预测功能',
  CRM_ACCESS_DENIED: '当前账号暂无访问该商机数据的权限',
  CRM_ACTION_DENIED: '当前账号无权执行该写操作',
  INVALID_SAMPLE: '样机或演示登记字段不合法，请检查数量、日期和承接人后重试',
  VERSION_CONFLICT: '该样机记录已被他人更新，请刷新后重试',
  SAMPLE_RETURNED: '该样机已归还，不可重复变更',
  INVALID_PERIOD: '预测统计区间格式无效',
  INVALID_SAMPLE_CONFIG: '样机或赢率配置异常，请联系管理员核查配置',
};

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

function buildQuery(params?: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams();
  try {
    if (typeof window !== 'undefined' && window.location?.search) {
      const current = new URLSearchParams(window.location.search);
      if (current.has('previewUserId')) {
        sp.set('previewUserId', current.get('previewUserId')?.trim() ?? '');
      }
    }
  } catch {
    // Ignore URL parsing errors in non-browser contexts.
  }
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

async function parseError(response: Response): Promise<CrmApiError> {
  try {
    const payload = (await response.json()) as {
      error?: { code?: string; message?: string };
      errors?: Array<{ code?: string; message?: string }>;
      code?: string;
      message?: string;
    };
    const item = payload?.error ?? payload?.errors?.[0];
    const rawMessage = item?.message ?? payload?.message;
    const code = String(
      item?.code ??
        payload?.code ??
        (rawMessage && SAMPLE_FORECAST_ERRORS[rawMessage] ? rawMessage : 'REQUEST_FAILED'),
    );
    const fallback =
      response.status === 401
        ? SAMPLE_FORECAST_ERRORS.UNAUTHENTICATED
        : response.status === 403
          ? SAMPLE_FORECAST_ERRORS.CRM_ACCESS_DENIED
          : response.status === 409
            ? SAMPLE_FORECAST_ERRORS.VERSION_CONFLICT
            : '请求未能完成，请稍后重试';
    const message =
      SAMPLE_FORECAST_ERRORS[code] ??
      (rawMessage && SAMPLE_FORECAST_ERRORS[rawMessage]) ??
      rawMessage ??
      fallback;
    return new CrmApiError(response.status, code, String(message));
  } catch {
    return new CrmApiError(response.status, 'REQUEST_FAILED');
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

export function fetchDealSamples(
  dealId: string,
  signal?: AbortSignal,
): Promise<DealSamplesListResponse> {
  return requestJson<DealSamplesListResponse>(
    `/api/crmWorkbench:listDealSamples${buildQuery({ dealId })}`,
    { signal },
  );
}

export function createDealSample(
  payload: CreateDealSamplePayload,
): Promise<{ sample: DealSampleRecord }> {
  return requestJson<{ sample: DealSampleRecord }>(
    `/api/crmWorkbench:createDealSample${buildQuery()}`,
    { method: 'POST', body: payload },
  );
}

export function demonstrateDealSample(payload: {
  dealId: string;
  sampleId: string;
  version: number;
  demoDate: string;
}): Promise<{ sample: DealSampleRecord }> {
  return requestJson<{ sample: DealSampleRecord }>(
    `/api/crmWorkbench:demonstrateDealSample${buildQuery()}`,
    { method: 'POST', body: payload },
  );
}

export function rescheduleDealSample(payload: {
  dealId: string;
  sampleId: string;
  version: number;
  expectedReturnDate: string;
}): Promise<{ sample: DealSampleRecord }> {
  return requestJson<{ sample: DealSampleRecord }>(
    `/api/crmWorkbench:rescheduleDealSample${buildQuery()}`,
    { method: 'POST', body: payload },
  );
}

export function bindDealSampleReport(payload: {
  dealId: string;
  sampleId: string;
  version: number;
  reportId: string;
}): Promise<{ sample: DealSampleRecord }> {
  return requestJson<{ sample: DealSampleRecord }>(
    `/api/crmWorkbench:bindDealSampleReport${buildQuery()}`,
    { method: 'POST', body: payload },
  );
}

export function returnDealSample(payload: {
  dealId: string;
  sampleId: string;
  version: number;
}): Promise<{ sample: DealSampleRecord; eventKey: string; replayed: boolean }> {
  return requestJson<{ sample: DealSampleRecord; eventKey: string; replayed: boolean }>(
    `/api/crmWorkbench:returnDealSample${buildQuery()}`,
    { method: 'POST', body: payload },
  );
}

export function fetchDealForecast(
  query: DealForecastQuery,
  signal?: AbortSignal,
): Promise<DealForecastResponse> {
  return requestJson<DealForecastResponse>(
    `/api/crmWorkbench:dealForecast${buildQuery({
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
      reachedStage: query.reachedStage,
      period: query.period,
      unit: query.unit,
    })}`,
    { signal },
  );
}

export function listDealSampleReports(
  dealId: string,
  signal?: AbortSignal,
): Promise<{ items: SampleAttachmentRecord[]; hasMore: boolean }> {
  return requestJson<{ items: SampleAttachmentRecord[]; hasMore: boolean }>(
    `/api/workbenchShell:attachmentsList${buildQuery({
      domain: SAMPLE_REPORT_DOMAIN,
      entityType: SAMPLE_REPORT_ENTITY_TYPE,
      entityId: dealId,
      limit: 50,
    })}`,
    { signal },
  );
}

const ALLOWED_REPORT_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'application/octet-stream',
]);

function resolveReportMime(file: File): string {
  const lower = (file.type || '').toLowerCase();
  if (ALLOWED_REPORT_MIMES.has(lower)) return lower;
  const name = file.name.toLowerCase();
  if (name.endsWith('.pdf')) return 'application/pdf';
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg';
  if (name.endsWith('.webp')) return 'image/webp';
  if (name.endsWith('.txt') || name.endsWith('.md')) return 'text/plain';
  return 'application/octet-stream';
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('无法读取附件内容'));
        return;
      }
      const comma = reader.result.indexOf(',');
      resolve(comma >= 0 ? reader.result.slice(comma + 1) : reader.result);
    };
    reader.onerror = () => reject(new Error('读取附件文件失败'));
    reader.readAsDataURL(file);
  });
}

export async function uploadDealSampleReport(
  dealId: string,
  file: File,
): Promise<SampleAttachmentRecord> {
  const contentBase64 = await fileToBase64(file);
  return requestJson<SampleAttachmentRecord>(
    `/api/workbenchShell:attachmentsRegister${buildQuery()}`,
    {
      method: 'POST',
      body: {
        domain: SAMPLE_REPORT_DOMAIN,
        entityType: SAMPLE_REPORT_ENTITY_TYPE,
        entityId: dealId,
        filename: file.name,
        mimeType: resolveReportMime(file),
        contentBase64,
        visibility: 'domain',
      },
    },
  );
}

export async function downloadDealSampleReport(
  attachmentId: string,
  fallbackName = 'demo-report',
): Promise<void> {
  const response = await fetch(
    `/api/workbenchShell:attachmentsGet${buildQuery({ id: attachmentId })}`,
    {
      method: 'GET',
      credentials: 'include',
      headers: hostAuthHeaders(),
    },
  );
  if (!response.ok) {
    throw await parseError(response);
  }
  const blob = await response.blob();
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fallbackName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function formatPeriodLabel(period: string): string {
  return period === 'undated' ? '未定结单日' : period;
}

export function parseDecimalCents(raw: string | number | null | undefined): number {
  if (raw === null || raw === undefined || raw === '') return 0;
  const text = String(raw).trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(text)) return 0;
  const negative = text.startsWith('-');
  const clean = negative ? text.slice(1) : text;
  const [whole, frac = ''] = clean.split('.');
  const padded = (frac + '00').slice(0, 2);
  const cents = Number(whole) * 100 + Number(padded);
  return negative ? -cents : cents;
}

export function formatCentsMoney(cents: number): string {
  const amount = cents / 100;
  if (!Number.isFinite(amount) || amount === 0) return '¥0';
  if (Math.abs(amount) >= 10_000) {
    const wan = amount / 10_000;
    const fixed = Number.isInteger(wan) ? String(wan) : wan.toFixed(2).replace(/\.?0+$/, '');
    return `¥${fixed}万`;
  }
  return `¥${amount.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;
}
