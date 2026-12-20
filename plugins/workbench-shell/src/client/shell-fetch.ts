export function errorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const candidate = error as { status?: unknown; response?: { status?: unknown } };
  if (typeof candidate.status === 'number') return candidate.status;
  if (typeof candidate.response?.status === 'number') return candidate.response.status;
  return undefined;
}

export function readLocalStorageValue(key: string): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const value = localStorage.getItem(key)?.trim();
    return value ? value : null;
  } catch {
    return null;
  }
}

export function shellAuthHeaders() {
  const headers: Record<string, string> = {};
  const token = readLocalStorageValue('NOCOBASE_TOKEN');
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const role = readLocalStorageValue('NOCOBASE_ROLE');
  if (role) {
    headers['X-Role'] = role;
  }
  return headers;
}

export async function shellFallbackFetch<T>(
  action: string,
  method: 'GET' | 'POST',
  payload?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const query = method === 'GET' && payload
    ? '?' + new URLSearchParams(
      Object.entries(payload)
        .filter(([, value]) => value !== undefined && value !== '')
        .map(([key, value]) => [key, String(value)]),
    ).toString()
    : '';
  const url = `/api/workbenchShell:${action}${query === '?' ? '' : query}`;
  const headers = shellAuthHeaders();
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: Object.keys(headers).length > 0 ? headers : undefined,
    body: method === 'POST' ? JSON.stringify(payload ?? {}) : undefined,
    signal,
  });
  if (!response.ok) {
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      // Ignore non-JSON error bodies.
    }
    throw Object.assign(new Error('Request failed'), { status: response.status, data });
  }
  const body = await response.json() as { data?: T };
  return (body.data ?? body) as T;
}

export function formatDateTime(value: string | null | undefined, chinese: boolean, fallback: string): string {
  if (!value) return fallback;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return fallback;
  return parsed.toLocaleString(chinese ? 'zh-CN' : 'en-US', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  });
}
