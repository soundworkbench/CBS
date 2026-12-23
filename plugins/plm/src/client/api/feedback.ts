import { isRequestCancellation } from '@soundworkbench/workbench-kit/viewer';

export function canceled(error: unknown) {
  return isRequestCancellation(typeof error === 'string' ? { message: error } : error);
}

export function errorText(error: unknown, fallback = '操作失败，请稍后重试'): string {
  if (canceled(error)) return '';
  const reason = error as { message?: unknown; status?: number; response?: { status?: number } } | null;
  const message = typeof error === 'string' ? error : reason?.message;
  const status = reason?.response?.status ?? reason?.status;
  if (typeof message === 'string') {
    if (/network error|failed to fetch|networkerror|load failed|fetch failed/i.test(message)) return '网络连接失败，请检查网络后重试';
    if (/timed?\s*out|timeout/i.test(message)) return '请求超时，请稍后重试';
    if (/[\u3400-\u9fff]/.test(message)) return message;
  }
  if (status === 401) return '登录已失效，请重新登录';
  if (status === 403) return '没有权限执行此操作';
  return fallback;
}
