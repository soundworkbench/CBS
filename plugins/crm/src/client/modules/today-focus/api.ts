import type {
  TodayFocusChannelGroup,
  TodayFocusChannelItem,
  TodayFocusItemKind,
  TodayFocusPriorityItem,
  TodayFocusResponse,
  TodayFocusScope,
  TodayFocusSeverity,
  TodayFocusWindowDays,
} from '../../../server/modules/today-focus/today-focus-service';

export type {
  TodayFocusChannelGroup,
  TodayFocusChannelItem,
  TodayFocusItemKind,
  TodayFocusPriorityItem,
  TodayFocusResponse,
  TodayFocusScope,
  TodayFocusSeverity,
  TodayFocusWindowDays,
};

export interface TodayFocusQuery {
  scope?: 'self' | 'team';
  windowDays?: TodayFocusWindowDays;
  productLine?: string;
}

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: '请先登录后再访问今日聚焦',
  CRM_ACCESS_DENIED: '当前账号暂无查看该视角数据的权限',
  CRM_ACTION_DENIED: '当前账号暂无查看今日聚焦的权限',
  POLICY_UNAVAILABLE: '权限策略暂未就绪，请联系管理员核对配置',
  PRODUCT_LINE_LOCKED: '当前产线不在授权范围内',
  INVALID_QUERY: '筛选参数无效，请重置后重试',
};

export class TodayFocusApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message?: string) {
    super(message || ERROR_MESSAGES[code] || defaultErrorMessage(status));
    this.name = 'TodayFocusApiError';
    this.status = status;
    this.code = code;
  }
}

function defaultErrorMessage(status: number): string {
  if (status === 401) return ERROR_MESSAGES.UNAUTHENTICATED;
  if (status === 403) return ERROR_MESSAGES.CRM_ACCESS_DENIED;
  return '今日聚焦数据加载失败，请稍后重试';
}

export function isTodayFocusAuthError(error: unknown): error is TodayFocusApiError {
  return error instanceof TodayFocusApiError && (error.status === 401 || error.status === 403);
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

export function readPreviewUserId(): string | null {
  try {
    if (typeof window !== 'undefined' && window.location?.search) {
      const sp = new URLSearchParams(window.location.search);
      if (sp.has('previewUserId')) {
        return sp.get('previewUserId')?.trim() ?? '';
      }
    }
  } catch {
    return null;
  }
  return null;
}

function buildTodayFocusQuery(query: TodayFocusQuery): string {
  const sp = new URLSearchParams();
  const previewUserId = readPreviewUserId();
  if (previewUserId !== null) sp.set('previewUserId', previewUserId);
  if (query.scope) sp.set('scope', query.scope);
  if (query.windowDays) sp.set('windowDays', String(query.windowDays));
  if (query.productLine) sp.set('productLine', query.productLine);
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

async function parseError(response: Response): Promise<TodayFocusApiError> {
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
    return new TodayFocusApiError(response.status, code, message);
  } catch {
    return new TodayFocusApiError(response.status, 'REQUEST_FAILED');
  }
}

export async function fetchTodayFocus(
  query: TodayFocusQuery,
  signal?: AbortSignal,
): Promise<TodayFocusResponse> {
  const response = await fetch(`/api/crmWorkbench:todayFocus${buildTodayFocusQuery(query)}`, {
    method: 'GET',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      ...hostAuthHeaders(),
    },
    signal,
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
    return payload.data as TodayFocusResponse;
  }
  return payload as TodayFocusResponse;
}
