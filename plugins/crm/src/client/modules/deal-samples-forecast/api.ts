import type { ControlLevel, DealStage, PriorityGrade } from '../../../shared/deal-domain';
import type { LeadView } from '../../api';

export type DealSampleKind = 'loan' | 'demo';
export type DealSampleStatus = 'loaned' | 'demonstrated' | 'overdue' | 'returned';

export interface DealSampleRecord {
  id: string;
  dealId: string;
  kind: DealSampleKind;
  model: string;
  quantity: number;
  status: DealSampleStatus;
  loanDate: string | null;
  expectedReturnDate: string | null;
  demoDate: string | null;
  returnedAt: string | null;
  demonstratedAt: string | null;
  version: number;
  assigneeId?: string;
  reportId?: string | null;
}

export interface DealSampleListResponse {
  dealId: string;
  items: DealSampleRecord[];
  kinds: Record<DealSampleKind, string>;
  statuses: Record<DealSampleStatus, string>;
  configVersion: string;
}

export interface CreateDealSamplePayload {
  dealId: string;
  kind: DealSampleKind;
  model: string;
  quantity: number;
  assigneeId: string;
  loanDate?: string | null;
  expectedReturnDate?: string | null;
  demoDate?: string | null;
  reportId?: string | null;
}

export interface DealSampleMutationResponse {
  sample: DealSampleRecord;
  eventKey?: string;
  replayed?: boolean;
}

export type ForecastUnit = 'month' | 'quarter';

export interface ForecastFunnelStage {
  key: DealStage;
  label: string;
  count: number;
  converted: number;
  denominator: number;
  conversionRate: number | null;
  filter: { reachedStage: DealStage };
}

export interface ForecastPeriodBucket {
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
  unit: ForecastUnit;
  funnel: ForecastFunnelStage[];
  periods: ForecastPeriodBucket[];
}

export interface DealForecastQuery {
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
  reachedStage?: DealStage;
  period?: string;
  unit?: ForecastUnit;
}

export const DEFAULT_SAMPLE_KINDS: Record<DealSampleKind, string> = {
  loan: '借测',
  demo: '客户演示',
};

export const DEFAULT_SAMPLE_STATUSES: Record<DealSampleStatus, string> = {
  loaned: '借出中',
  demonstrated: '演示完成',
  overdue: '超期未还',
  returned: '已归还',
};

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: '请先登录后再访问商机数据',
  CRM_ACCESS_DENIED: '当前账号暂无访问该商机数据的权限',
  CRM_ACTION_DENIED: '当前账号暂无执行该操作的权限',
  POLICY_UNAVAILABLE: '权限策略暂未就绪，请联系管理员核对配置',
  INVALID_SAMPLE: '样机或演示信息格式有误，请核对数量、日期与必填项',
  VERSION_CONFLICT: '该样机记录已被他人更新，请刷新后重试',
  SAMPLE_RETURNED: '该样机已归还，无法重复修改',
  INVALID_SAMPLE_CONFIG: '阶段赢率或样机配置异常，请联系管理员核对配置',
  INVALID_PERIOD: '预测统计区间参数无效',
};

export class DealSamplesForecastError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message?: string) {
    super(message || ERROR_MESSAGES[code] || defaultErrorMessage(status));
    this.name = 'DealSamplesForecastError';
    this.status = status;
    this.code = code;
  }
}

function defaultErrorMessage(status: number): string {
  if (status === 401) return ERROR_MESSAGES.UNAUTHENTICATED;
  if (status === 403) return ERROR_MESSAGES.CRM_ACCESS_DENIED;
  if (status === 409) return ERROR_MESSAGES.VERSION_CONFLICT;
  if (status === 400) return ERROR_MESSAGES.INVALID_SAMPLE;
  return '请求失败，请稍后重试';
}

export function isSamplesForecastAuthError(error: unknown): error is DealSamplesForecastError {
  return error instanceof DealSamplesForecastError && (error.status === 401 || error.status === 403);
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

function readPreviewUserId(): string | null {
  try {
    if (typeof window !== 'undefined' && window.location?.search) {
      const sp = new URLSearchParams(window.location.search);
      if (sp.has('previewUserId')) return sp.get('previewUserId')?.trim() ?? '';
    }
  } catch {
    return null;
  }
  return null;
}

function buildQuery(params: Record<string, string | number | boolean | undefined | null> = {}): string {
  const sp = new URLSearchParams();
  const previewUserId = readPreviewUserId();
  if (previewUserId !== null) sp.set('previewUserId', previewUserId);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    sp.set(key, String(value));
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

function unwrapData<T>(payload: unknown): T {
  if (
    payload &&
    typeof payload === 'object' &&
    Object.keys(payload).length === 1 &&
    'data' in payload &&
    (payload as { data: unknown }).data !== null &&
    typeof (payload as { data: unknown }).data === 'object' &&
    !Array.isArray((payload as { data: unknown }).data)
  ) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

async function parseError(response: Response): Promise<DealSamplesForecastError> {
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
        (rawMessage && ERROR_MESSAGES[rawMessage] ? rawMessage : 'REQUEST_FAILED'),
    );
    const message =
      ERROR_MESSAGES[code] ??
      (rawMessage && ERROR_MESSAGES[rawMessage]) ??
      defaultErrorMessage(response.status);
    return new DealSamplesForecastError(response.status, code, message);
  } catch {
    return new DealSamplesForecastError(response.status, 'REQUEST_FAILED');
  }
}

async function requestJson<T>(
  url: string,
  options: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...hostAuthHeaders(),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });
  if (!response.ok) {
    throw await parseError(response);
  }
  const payload: unknown = await response.json();
  return unwrapData<T>(payload);
}

export async function fetchDealSamples(
  dealId: string,
  signal?: AbortSignal,
): Promise<DealSampleListResponse> {
  const raw = await requestJson<Partial<DealSampleListResponse>>(
    `/api/crmWorkbench:listDealSamples${buildQuery({ dealId })}`,
    { signal },
  );
  return {
    dealId: raw?.dealId ?? dealId,
    items: Array.isArray(raw?.items) ? raw.items : [],
    kinds: { ...DEFAULT_SAMPLE_KINDS, ...(raw?.kinds ?? {}) },
    statuses: { ...DEFAULT_SAMPLE_STATUSES, ...(raw?.statuses ?? {}) },
    configVersion: typeof raw?.configVersion === 'string' ? raw.configVersion : '',
  };
}

export function createDealSample(
  payload: CreateDealSamplePayload,
): Promise<DealSampleMutationResponse> {
  return requestJson<DealSampleMutationResponse>(
    `/api/crmWorkbench:createDealSample${buildQuery()}`,
    { method: 'POST', body: payload },
  );
}

export function demonstrateDealSample(payload: {
  dealId: string;
  sampleId: string;
  version: number;
  demoDate: string;
}): Promise<DealSampleMutationResponse> {
  return requestJson<DealSampleMutationResponse>(
    `/api/crmWorkbench:demonstrateDealSample${buildQuery()}`,
    { method: 'POST', body: payload },
  );
}

export function rescheduleDealSample(payload: {
  dealId: string;
  sampleId: string;
  version: number;
  expectedReturnDate: string;
}): Promise<DealSampleMutationResponse> {
  return requestJson<DealSampleMutationResponse>(
    `/api/crmWorkbench:rescheduleDealSample${buildQuery()}`,
    { method: 'POST', body: payload },
  );
}

export function bindDealSampleReport(payload: {
  dealId: string;
  sampleId: string;
  version: number;
  reportId: string;
}): Promise<DealSampleMutationResponse> {
  return requestJson<DealSampleMutationResponse>(
    `/api/crmWorkbench:bindDealSampleReport${buildQuery()}`,
    { method: 'POST', body: payload },
  );
}

export function returnDealSample(payload: {
  dealId: string;
  sampleId: string;
  version: number;
}): Promise<DealSampleMutationResponse> {
  return requestJson<DealSampleMutationResponse>(
    `/api/crmWorkbench:returnDealSample${buildQuery()}`,
    { method: 'POST', body: payload },
  );
}

export async function fetchDealForecast(
  query: DealForecastQuery,
  signal?: AbortSignal,
): Promise<DealForecastResponse> {
  const raw = await requestJson<Partial<DealForecastResponse>>(
    `/api/crmWorkbench:dealForecast${buildQuery({
      view: query.view,
      stage: query.stage,
      controlLevel: query.controlLevel,
      priorityGrade: query.priorityGrade,
      keyDeal: query.keyDeal ? true : undefined,
      starred: query.starred ? true : undefined,
      health: query.health,
      accountId: query.accountId,
      ownerId: query.ownerId,
      productLine: query.productLine,
      region: query.region,
      keyword: query.keyword,
      reachedStage: query.reachedStage,
      period: query.period,
      unit: query.unit ?? 'month',
    })}`,
    { signal },
  );
  return {
    view: raw?.view ?? query.view ?? 'personal',
    filterVersion: typeof raw?.filterVersion === 'string' ? raw.filterVersion : '',
    configVersion: typeof raw?.configVersion === 'string' ? raw.configVersion : '',
    invalidStages: Array.isArray(raw?.invalidStages) ? raw.invalidStages : [],
    warning: typeof raw?.warning === 'string' ? raw.warning : null,
    unit: raw?.unit === 'quarter' ? 'quarter' : 'month',
    funnel: Array.isArray(raw?.funnel) ? raw.funnel : [],
    periods: Array.isArray(raw?.periods) ? raw.periods : [],
  };
}

function readFileBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIndex = result.indexOf(',');
      resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
    };
    reader.onerror = () => reject(new Error('读取报告文件失败'));
    reader.readAsDataURL(file);
  });
}

export async function uploadSampleReportAttachment(
  dealId: string,
  file: File,
  signal?: AbortSignal,
): Promise<{ id: string; filename: string }> {
  const contentBase64 = await readFileBase64(file);
  const record = await requestJson<{ id: string; filename?: string }>(
    '/api/workbenchShell:attachmentsRegister',
    {
      method: 'POST',
      body: {
        domain: 'crm_deal_samples',
        entityType: 'deal_report',
        entityId: dealId,
        filename: file.name || 'demo-report.pdf',
        mimeType: file.type || 'application/octet-stream',
        contentBase64,
        visibility: 'domain',
      },
      signal,
    },
  );
  if (!record?.id) {
    throw new DealSamplesForecastError(500, 'UPLOAD_FAILED', '评估报告上传失败');
  }
  return { id: record.id, filename: record.filename || file.name };
}

export async function downloadSampleReportAttachment(
  reportId: string,
  signal?: AbortSignal,
): Promise<{ blob: Blob; filename: string }> {
  const response = await fetch(
    `/api/workbenchShell:attachmentsGet?id=${encodeURIComponent(reportId)}`,
    {
      method: 'GET',
      credentials: 'include',
      headers: hostAuthHeaders(),
      signal,
    },
  );
  if (!response.ok) {
    throw await parseError(response);
  }
  const blob = await response.blob();
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  const plainMatch = disposition.match(/filename="?([^";]+)"?/i);
  const filename = utf8Match?.[1]
    ? decodeURIComponent(utf8Match[1])
    : plainMatch?.[1] || `sample-report-${reportId}`;
  return { blob, filename };
}

export function formatForecastMoney(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '¥0';
  const num = Number(value);
  if (!Number.isFinite(num)) return '¥0';
  if (Math.abs(num) >= 10_000) {
    const wan = num / 10_000;
    const fixed = Number.isInteger(wan) ? String(wan) : wan.toFixed(2).replace(/\.?0+$/, '');
    return `¥${fixed}万`;
  }
  return `¥${num.toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export function formatConversionRate(
  rate: number | null | undefined,
  denominator: number | null | undefined,
): string {
  if (!denominator || denominator <= 0 || rate === null || rate === undefined || !Number.isFinite(rate)) {
    return '暂无';
  }
  const pct = rate * 100;
  return `${Number.isInteger(pct) ? String(pct) : pct.toFixed(1).replace(/\.0$/, '')}%`;
}

export function formatForecastPeriodLabel(period: string): string {
  return period === 'undated' ? '未定日期' : period;
}
