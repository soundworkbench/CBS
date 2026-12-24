import type { APIClientLike } from '@nocobase/client';

let client: APIClientLike | undefined;
let events: EventTarget | undefined;
let epoch = 0;
let sameLogin: (() => boolean) | undefined;
let signedOut = false;

type UserId = string | number;
let readHostUser: (() => UserId | null | undefined) | undefined;

export function setHubApiClient(value: APIClientLike | undefined, eventBus?: EventTarget, profile?: () => UserId | null | undefined) {
  readHostUser = profile;
  client = value;
  events = eventBus;
  sameLogin = undefined;
  signedOut = false;
}

// A host profile may advance before React delivers the new user context.
// Optional on standalone hosts. An unavailable getter must not authorize a result.
export function currentProfile() {
  try {
    return readHostUser?.();
  } catch {
    return null;
  }
}

export function matchesProfile(owner?: UserId) {
  const live = currentProfile();
  return live !== null && (owner == null || live == null || String(owner) === String(live));
}

// The same auth object and account can span multiple logins. Keep only the
// comparison in memory. React and the visit budget see an opaque counter.
export function sessionEpoch() {
  if (!sameLogin?.()) {
    const auth = client?.auth;
    const token = auth?.getToken?.();
    const role = auth?.getRole?.();
    signedOut = Boolean(sameLogin && auth?.getToken && !token);
    sameLogin = () => client?.auth === auth && auth?.getToken?.() === token && auth?.getRole?.() === role;
    epoch++;
  }
  return epoch;
}

export function isSignedOut() {
  return signedOut;
}

export function subscribeSession(notify: () => void) {
  const bus = events;
  // Sample each event synchronously, including null -> login in one React batch.
  const check = () => {
    sessionEpoch();
    notify();
  };
  bus?.addEventListener('auth:tokenChanged', check);
  window.addEventListener('storage', check);
  window.addEventListener('focus', check);
  window.addEventListener('online', check);
  document.addEventListener('visibilitychange', check);
  return () => {
    bus?.removeEventListener('auth:tokenChanged', check);
    window.removeEventListener('storage', check);
    window.removeEventListener('focus', check);
    window.removeEventListener('online', check);
    document.removeEventListener('visibilitychange', check);
  };
}

export function captureLogout() {
  const owner = sessionEpoch();
  const auth = client?.auth;
  return () => {
    if (sessionEpoch() !== owner) return false;
    auth?.setToken?.(null);
    // A synchronous host listener may already have established a new login.
    return sessionEpoch() === owner || (client?.auth === auth && !auth?.getToken?.());
  };
}

function nativeAction(path: string, method: string, params: URLSearchParams): string {
  if (path === '/api/auth/me') return 'session';
  if (path === '/api/hub/summary') return 'summary';
  if (path === '/api/hub/build') return 'build';

  const detail = /^\/api\/hub\/(insights|planning)\/([a-z]+)$/.exec(path);
  if (detail) {
    params.set('section', detail[2]);
    return detail[1];
  }
  const build = /^\/api\/hub\/build\/(centers|modules|directives|submodules)\/([^/]+)(?:\/(directives|submodules))?$/.exec(path);
  if (build) {
    params.set('id', decodeURIComponent(build[2]));
    if (build[3] === 'directives') return 'createDirective';
    if (build[3] === 'submodules') return 'createSubmodule';
    if (build[1] === 'centers') return 'updateCenter';
    if (build[1] === 'modules') return 'updateModule';
    if (build[1] === 'directives') return method === 'DELETE' ? 'deleteDirective' : 'updateDirective';
    if (build[1] === 'submodules') return method === 'DELETE' ? 'deleteSubmodule' : 'updateSubmodule';
  }
  throw new Error('暂不支持此操作');
}

export class HubReadError extends Error {
  constructor(readonly status: number, readonly accessMode?: string) {
    super('经营数据读取失败');
  }
}

export async function hubFetch(url: string, init: RequestInit = {}): Promise<Response> {
  init.signal?.throwIfAborted();
  if (!client) return fetch(url, init);
  const { pathname, searchParams } = new URL(url, 'https://workbench.example.org');
  const logout = pathname === '/api/auth/logout';
  const method = init.method ?? 'GET';
  const action = logout ? 'auth:signOut' : `hubWorkbench:${nativeAction(pathname, method, searchParams)}`;
  function nativeResponse(status: number, body: unknown) {
    // The native client already decoded the denial. Waiting on a second body
    // stream can lose it if the shell replaces the route between tasks.
    if ((status === 401 || status === 403) && method === 'GET' &&
        ['/api/auth/me', '/api/hub/summary', '/api/hub/build'].includes(pathname)) {
      const accessMode = (body as { accessMode?: unknown } | null)?.accessMode;
      throw new HubReadError(status, typeof accessMode === 'string' ? accessMode : undefined);
    }
    return Response.json(body, { status });
  }
  try {
    const result = await client.request({
      url: action,
      skipNotify: true,
      signal: init.signal ?? undefined,
      method: method === 'GET' ? 'GET' : 'POST',
      params: Object.fromEntries(searchParams),
      data: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    init.signal?.throwIfAborted();
    const body = result.data;
    if (logout) {
      const failed = (result.status != null && (result.status < 200 || result.status >= 300)) ||
        [body, body?.data].some((value) => value?.error || value?.errors || value?.ok === false || value?.success === false);
      return Response.json(failed ? { ok: false } : { ok: true, logoutUrl: '/signin' });
    }
    const unwrap = body && Object.hasOwn(body, 'data') && !body.error && !body.errors && body.ok !== false && body.success !== false;
    return nativeResponse(result.status ?? 200, unwrap ? body.data : body);
  } catch (error) {
    init.signal?.throwIfAborted();
    const failure = error as { response?: { status?: number; data?: unknown }; name?: string; code?: string };
    if (failure?.name === 'AbortError' || failure?.name === 'CanceledError' || failure?.code === 'ERR_CANCELED') throw error;
    const response = failure?.response;
    // A missing HTTP response may mean cancellation, parsing or a client error.
    // Preserve the original transport category for the three read operations.
    if (!response?.status) {
      if (method === 'GET') throw error;
      return Response.json({}, { status: 503 });
    }
    return nativeResponse(response.status, response.data ?? {});
  }
}

export type HostReadFn = (
  action: string,
  params: Record<string, string>,
  signal?: AbortSignal,
) => Promise<Response>;

export async function readHostGet(
  action: string,
  params: Record<string, string>,
  signal?: AbortSignal,
): Promise<Response> {
  signal?.throwIfAborted();
  if (!/^[a-zA-Z0-9_-]+:[a-zA-Z0-9_-]+$/.test(action)) {
    throw new Error('不支持的只读接口');
  }
  if (!client) {
    const query = new URLSearchParams(params).toString();
    return fetch(`/api/${action}${query ? `?${query}` : ''}`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      signal,
    });
  }
  try {
    const result = await client.request({
      url: action,
      skipNotify: true,
      signal: signal ?? undefined,
      method: 'GET',
      params,
    });
    signal?.throwIfAborted();
    const body = result.data;
    const unwrap = body && Object.hasOwn(body, 'data') && !body.error && !body.errors && body.ok !== false && body.success !== false;
    return Response.json(unwrap ? body.data : body, { status: result.status ?? 200 });
  } catch (error) {
    signal?.throwIfAborted();
    const failure = error as { response?: { status?: number; data?: unknown }; name?: string; code?: string };
    if (failure?.name === 'AbortError' || failure?.name === 'CanceledError' || failure?.code === 'ERR_CANCELED') throw error;
    const response = failure?.response;
    if (!response?.status) throw error;
    return Response.json(response.data ?? {}, { status: response.status });
  }
}
