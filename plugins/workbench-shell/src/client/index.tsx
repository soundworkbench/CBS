import React, { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, useState } from 'react';
import { useInRouterContext, useLocation } from 'react-router-dom';
import type { AxiosInstance, AxiosRequestTransformer } from 'axios';
import { WorkbenchError, WorkbenchForbidden, WorkbenchLoading } from '@soundworkbench/workbench-kit';
import styles from '@workbench-shell/style';
import { maintainTitle } from './document-title';
import { clearBootstrapCache, readBootstrapCache, writeBootstrapCache } from './bootstrap-cache';
import { recoverBootstrap, type BootstrapResult, type BootstrapState } from './recovery';
import { roleMatches, sharedMatches, useHostViewer } from './viewer';
import { identityPost, restoreCurrentLogin } from './identity-request';
import { sessionStore } from './session';
import { Plugin, useCurrentUserContext } from '@nocobase/client';
import { inChinese, normalizeEntry, shellOrganization, isBusinessDomain, shellDestination, shellLandingEntry, workbenchScope } from '../shared/catalog';
import type { ShellBootstrap } from '../shared/registration';
import type { AdminDriftAudit } from '../shared/admin-drift';
import type { AdminPlatformOverview } from '../shared/admin-platform';
import { isShellPath, pathWithin } from '../shared/validation-lite';
import { createDisplayIdentity, installDisplayIdentity } from './display-identity';
import { workbenchRegistry } from '../shared/browser-registry';
import { WorkbenchHome, WorkbenchShell, type ShellApi } from './WorkbenchShell';
import type {
  ShellMcpAuditResponse, ShellMcpCatalogResponse, ShellMcpCreateKeyResponse,
  ShellMcpKeysResponse, ShellMcpRevokeKeyResponse,
} from './McpAccessDialog';
import type {
  AdminAllowlistEntry, AdminAllowlistResponse, AdminAuditOverviewResponse,
  AdminMembersResponse, AdminRolesResponse,
} from './AdminCenterDialog';

export { WorkbenchShell, workbenchRegistry };
export { createViewerCache, createViewerDraftStore } from '@soundworkbench/workbench-kit';
export * from '@soundworkbench/workbench-kit/patterns';
export type { WorkbenchIdentityV1, WorkbenchViewer, WorkbenchViewerV1 } from '../shared/browser-registry';

// A domain may have initialized the registry before the shell was loaded.
// Only the shell client owns the confirmation lifecycle.
const displayIdentity = typeof window === 'undefined'
  ? createDisplayIdentity() : installDisplayIdentity(workbenchRegistry);
export { resolveDomainBlueprintMeta, workbenchRegistrationSchema } from '../shared/validation-lite';
export type { WorkbenchRegistration, ShellSearchResult, ShellPendingSummary } from '../shared/registration';

interface ApiClient {
  axios?: AxiosInstance;
  storagePrefix?: string;
  baseStoragePrefix?: string;
  shareToken?: boolean;
  storage?: { storagePrefix?: string; baseStoragePrefix?: string; shareToken?: boolean };
  auth: {
    authenticator?: string | null;
    setRole?(role: string | null): void;
    setAuthenticator?(source: string | null): void;
    setToken?(value: string | null): void;
    syncCookies?(): Promise<unknown>;
    getToken(): string | null;
    getRole(): string | null;
  };
  request(options: { url: string; method: 'get' | 'post'; data?: object; params?: object;
    signal?: AbortSignal; skipNotify?: boolean; skipAuth?: boolean;
    headers?: Record<string, string>; validateStatus?(status: number): boolean;
    transformRequest?: AxiosRequestTransformer | AxiosRequestTransformer[] }):
    Promise<{ data: { data: unknown }; status?: number }>;
}

interface Location { pathname: string; search: string; hash: string }
interface Router {
  navigate(path: string, options: { replace: boolean }): Promise<void>;
  basename?: string;
  state: { location: Location & { key?: string }; navigation?: { location?: { pathname: string } } };
  subscribe(listener: () => void): () => void;
}

export interface ClientHost {
  eventBus?: EventTarget;
  flowEngine?: { context: { user?: { id?: string | number } | null } };
  apiClient: ApiClient;
  router: {
    router?: Router;
    basename?: string;
    add(key: string, definition: { path: string; Component: React.ComponentType }): void;
  };
  addProvider(Component: React.ComponentType<React.PropsWithChildren>): void;
  addComponents(components: Record<string, React.ComponentType>): void;
}

// The standard sign-in form immediately refreshes the host profile after
// Auth.signIn. Drop the last account's selection only on a successful exchange,
// before the SDK publishes the new login. The server selects the new role.
const isSignIn = (location: string) => /^\/signin(?:[/?#]|$)/.test(location);

// A browser POP can change the address before the destination loader settles.
// Conversely, a pending PUSH can leave the old address visible until commit.
export function loginLocationsMatch(router: Router | undefined, pathname: string, base = '/') {
  const prefix = (router?.basename ?? base).replace(/\/+$/, '');
  const browserLogin = (path: string) => path.startsWith(prefix + '/') && isSignIn(path.slice(prefix.length));
  const routeLogin = (path: string) => isSignIn(path) || browserLogin(path);
  const target = router?.state.navigation?.location;
  return browserLogin(pathname) && (!router || routeLogin(router.state.location.pathname)) &&
    (!target || routeLogin(target.pathname));
}

export function isolateFormLogin(client: ApiClient, onForm = () => typeof window === 'undefined' || isSignIn(window.location.pathname)) {
  const responses = client.axios?.interceptors.response;
  if (!responses || !client.auth.setRole) return;
  let active = true;
  const live = () => {
    if (active && !onForm()) active = false;
    return active;
  };
  const id = responses.use(response => {
    if (!live()) return response;
    const { method, url } = response.config ?? {};
    if (method === 'post' && (url === 'auth:signIn' || url === '/auth:signIn') &&
        response.status >= 200 && response.status < 300 &&
        typeof response.data?.data?.token === 'string' && response.data.data.token.trim() && live()) {
      client.auth.setRole?.(null);
    }
    return response;
  });
  return () => {
    active = false;
    responses.eject(id);
  };
}

function shellRequests(client: ApiClient, current: () => boolean): Omit<ShellApi, 'signOut'> & {
  bootstrap(signal: AbortSignal): Promise<unknown>;
} {
  function verify() {
    if (!current()) throw Object.assign(new Error('Expired workbench request'), { code: 'ERR_CANCELED', __CANCEL__: true });
  }
  async function request(options: Parameters<ApiClient['request']>[0]) {
    verify();
    // Preserve Axios' serialization. Check again after async SDK middleware.
    const transforms = client.axios?.defaults.transformRequest;
    if (transforms) options.transformRequest = [
      ...(Array.isArray(transforms) ? transforms : [transforms]),
      body => { verify(); return body; },
    ];
    const response = await client.request({ ...options, skipNotify: true });
    verify();
    return response;
  }
  async function read<T>(name: string, params?: object, signal?: AbortSignal): Promise<T> {
    const response = await request({ url: 'workbenchShell:' + name, method: 'get', params, signal });
    return response.data.data as T;
  }
  return {
    bootstrap: (signal) => read('bootstrap', undefined, signal),
    pending: (signal) => read('pending', undefined, signal),
    search: (q, signal) => read('search', { q }, signal),
    async save(data, signal) {
      const response = await request({ url: 'workbenchShell:preferences', method: 'post', data, signal });
      return response.data.data as Awaited<ReturnType<ShellApi['save']>>;
    },
    mcpListKeys: (params, signal) => read<ShellMcpKeysResponse>('mcpListKeys', params, signal),
    async mcpCreateKey(data, signal) {
      const response = await request({ url: 'workbenchShell:mcpCreateKey', method: 'post', data, signal });
      return response.data.data as ShellMcpCreateKeyResponse;
    },
    async mcpRevokeKey(data, signal) {
      const response = await request({ url: 'workbenchShell:mcpRevokeKey', method: 'post', data, signal });
      return response.data.data as ShellMcpRevokeKeyResponse;
    },
    mcpCatalog: (signal) => read<ShellMcpCatalogResponse>('mcpCatalog', undefined, signal),
    mcpListAudit: (params, signal) => read<ShellMcpAuditResponse>('mcpListAudit', params, signal),
    adminListRoles: (signal) => read<AdminRolesResponse>('adminListRoles', undefined, signal),
    adminListMembers: (params, signal) => read<AdminMembersResponse>('adminListMembers', params, signal),
    async adminSetMemberRoles(data, signal) {
      const response = await request({ url: 'workbenchShell:adminSetMemberRoles', method: 'post', data, signal });
      return response.data.data as { userId: string; roles: string[] };
    },
    adminListAllowlist: (params, signal) => read<AdminAllowlistResponse>('adminListAllowlist', params, signal),
    async adminUpsertAllowlist(data, signal) {
      const response = await request({ url: 'workbenchShell:adminUpsertAllowlist', method: 'post', data, signal });
      return response.data.data as AdminAllowlistEntry;
    },
    async adminToggleAllowlist(data, signal) {
      const response = await request({ url: 'workbenchShell:adminToggleAllowlist', method: 'post', data, signal });
      return response.data.data as AdminAllowlistEntry;
    },
    adminAuditOverview: (params, signal) => read<AdminAuditOverviewResponse>('adminAuditOverview', params, signal),
    adminDriftAudit: (signal) => read<AdminDriftAudit>('adminDriftAudit', undefined, signal),
    adminPlatformOverview: (signal) => read<AdminPlatformOverview>('adminPlatformOverview', undefined, signal),
    current,
  };
}

export function shellApi(client: ApiClient, snapshot = sessionStore({ apiClient: client }).snapshot,
  signedOut = () => window.location.replace('/signin')) {
  let leaving: { generation: number; task: Promise<void> } | undefined;
  async function exit(generation: number) {
    const { auth } = client;
    if (!auth.setToken) throw new Error('Missing host sign-out support');
    try {
      const { status } = await client.request(identityPost(client, 'auth:signOut', () => snapshot() === generation));
      if (typeof status !== 'number' || !Number.isInteger(status) || status < 200 || status >= 300) {
        throw new Error('Sign-out failed');
      }
    } catch {
      if (snapshot() !== generation) return;
      throw new Error('Sign-out failed');
    }
    if (snapshot() !== generation) {
      // A late server response may have expired browser state for the next login.
      await restoreCurrentLogin(client, snapshot);
      return;
    }
    clearBootstrapCache();
    auth.setToken(null);
    if (!auth.getToken()) auth.setRole?.(null);
    if (!auth.getToken()) auth.setAuthenticator?.(null);
    if (!auth.getToken()) signedOut();
  }

  const initial = snapshot();
  const api = {
    ...shellRequests(client, () => snapshot() === initial),
    signOut(expected?: number) {
      const generation = snapshot();
      if (!generation || (expected !== undefined && generation !== expected)) return Promise.resolve();
      if (leaving?.generation === generation) return leaving.task;
      const task = exit(generation).finally(() => {
        if (leaving?.generation === generation) leaving = undefined;
      });
      leaving = { generation, task };
      return task;
    },
  };
  return api;
}

const notices = {
  unauthorized: inChinese ? '登录已失效，请重新登录。' : 'Your session has expired. Please sign in again.',
  forbidden: inChinese ? '你没有访问工作台的权限。' : 'You do not have permission to access this workbench.',
  unavailable: inChinese ? '工作台暂时无法连接，请检查网络后重试。' : 'Workbench unavailable. Check your connection and try again.',
  failed: inChinese ? '工作台加载失败，请重试。' : 'Failed to load the workbench. Please try again.',
};

function BootstrapNotice({ status, retry }: { status: keyof typeof notices; retry(): void }) {
  const message = notices[status];
  useEffect(() => {
    if (typeof document !== 'undefined') return maintainTitle(message + ' - ' + shellOrganization.brandName);
  }, [message]);
  return <div className="sw-bootstrap">
    <style>{styles}</style>
    {status === 'unauthorized' ? <div className="sw-state" role="alert">
      <p>{message}</p><a href="/signin">{inChinese ? '重新登录' : 'Sign in again'}</a>
    </div> : status === 'forbidden' ? <WorkbenchForbidden message={message} /> :
      <WorkbenchError message={message} onRetry={retry} retryLabel={inChinese ? '重试' : 'Retry'} />}
  </div>;
}

function BootstrapLoading() {
  return <div className="sw-bootstrap"><style>{styles}</style>
    <WorkbenchLoading message={inChinese ? '正在加载工作台…' : 'Loading workbench…'} />
  </div>;
}

function ConfirmedShell({ root, host, session, verified, fresh, refresh, children }: React.PropsWithChildren<{
  root: object; host: ClientHost; session: ShellBootstrap; verified: boolean; fresh(): boolean; refresh(): void;
}>) {
  const profile = useCurrentUserContext();
  const owner = useMemo(() => ({}), [session, verified]);
  useLayoutEffect(() => () => displayIdentity.withdraw(root, owner), [root, owner]);
  useLayoutEffect(() => {
    if (!verified) {
      displayIdentity.withdraw(root, owner);
      return;
    }
    displayIdentity.publish(root, owner, () => {
      const expected = session.viewerKey;
      const user = profile?.data?.data;
      return fresh() && !!expected && !!profile && !profile.loading && !profile.error &&
        user?.id != null && String(user.id) === expected && roleMatches(host, user) && sharedMatches(host, expected);
    }, refresh, session);
  });
  return <>{children}</>;
}

// The external router snapshot can advance before React commits its route.
// Never mount the native index (which redirects to /admin) inside a workbench.
function RoutedContent({ children }: React.PropsWithChildren) {
  return useLocation().pathname === '/' ? null : <>{children}</>;
}

function mountProvider(host: ClientHost) {
  const store = sessionStore(host);
  const api = shellApi(host.apiClient, store.check);
  function navigate(path: string, replace = false) {
    const router = host.router.router;
    if (router) void router.navigate(path, { replace });
    else {
      window.history[replace ? 'replaceState' : 'pushState'](window.history.state, '', path);
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    }
  }
  function snapshot() {
    const { pathname, search, hash } = host.router.router?.state.location ?? window.location;
    return pathname + search + hash;
  }
  function subscribe(listener: () => void) {
    const router = host.router.router;
    if (router) return router.subscribe(listener);
    window.addEventListener('popstate', listener);
    return () => window.removeEventListener('popstate', listener);
  }
  return function ShellProvider({ children }: React.PropsWithChildren) {
    const [retired, retire] = useState(false);
    return retired ? null : <OwnedProvider retire={retire}>{children}</OwnedProvider>;
  };
  function OwnedProvider({ retire, children }: React.PropsWithChildren<{ retire(value: boolean): void }>) {
    const routed = useInRouterContext();
    const location = normalizeEntry(useSyncExternalStore(subscribe, snapshot, () => '/'));
    const identity = useSyncExternalStore(store.subscribe, store.snapshot, () => 0);
    const root = useMemo(() => ({}), []);
    useLayoutEffect(() => {
      displayIdentity.claim(root, () => retire(true));
      return () => displayIdentity.dispose(root);
    }, [root, retire]);
    useLayoutEffect(() => {
      if (typeof window === 'undefined' || !host.apiClient.axios) return;
      let detach: (() => void) | undefined;
      let key: string | undefined;
      const onForm = () => displayIdentity.owns(root) &&
        loginLocationsMatch(host.router.router, window.location.pathname, host.router.basename);
      const reconcile = () => {
        const next = host.router.router?.state.location.key;
        if (detach && (!onForm() || key !== next)) {
          detach();
          detach = undefined;
        }
        if (!detach && onForm()) {
          key = next;
          detach = isolateFormLogin(host.apiClient, () => {
            if (onForm() && next === host.router.router?.state.location.key) return true;
            detach?.();
            detach = undefined;
            return false;
          });
        }
      };
      // Observe transitions even if React batches a departure and a return.
      const stop = subscribe(reconcile);
      reconcile();
      return () => { detach?.(); stop(); };
    }, [root]);
    const scopedApi = useMemo(() => ({
      ...shellRequests(host.apiClient, () => !!identity && store.check() === identity),
      fresh: () => store.snapshot() === identity,
      canInvoke: () => displayIdentity.owns(root) && store.check() === identity && displayIdentity.api.capture() !== null,
      signOut: () => api.signOut(identity),
    }), [identity, root]);
    const registrations = useSyncExternalStore(workbenchRegistry.subscribe, workbenchRegistry.getSnapshot,
      workbenchRegistry.getSnapshot);
    const entry = shellLandingEntry(location);
    const scope = entry ? 'landing' : workbenchScope(location, registrations);
    const managed = !!scope;
    useLayoutEffect(() => {
      if (managed) return () => displayIdentity.clear(root);
    }, [managed, root]);
    const [cached, setCached] = useState<{ identity: number; session: ShellBootstrap } | undefined>(() => {
      if (!identity) return undefined;
      const hit = readBootstrapCache(host.apiClient.auth);
      return hit ? { identity, session: hit } : undefined;
    });
    const [result, setResult] = useState<{ identity: number; scope: string; value: BootstrapResult }>();
    const state: BootstrapState = result?.identity === identity && scope &&
      (result.value.status === 'ready' || result.scope === scope) ? result.value : { status: 'loading' };
    const pending = state.status === 'ready' ? state.session : undefined;
    const guard = useMemo(() => ({
      ownsRoot: () => displayIdentity.owns(root),
      repairRole: (selected: string) => store.clearStaleRole(identity, selected),
    }), [root, identity]);
    const viewer = useHostViewer(host, store.check, identity, pending, guard);
    const session = viewer === 'ready' ? pending : undefined;
    const cachedSession = cached?.identity === identity ? cached.session : undefined;
    const viewerMismatch = !!(pending && cachedSession && pending.viewerKey !== cachedSession.viewerKey);
    const cacheInvalidated = !identity ||
      viewerMismatch ||
      (pending && viewer === 'failed') ||
      (state.status !== 'loading' && state.status !== 'ready');
    const optimisticSession = !cacheInvalidated && cachedSession && scope && !entry &&
      cachedSession.domains.some(domain => isBusinessDomain(domain) && pathWithin(location, domain.basePath))
      ? cachedSession : undefined;
    const retry = () => {
      clearBootstrapCache();
      setCached(undefined);
      setResult(undefined);
    };

    useLayoutEffect(() => {
      if (!identity) {
        clearBootstrapCache();
        setCached(undefined);
        return;
      }
      if (cacheInvalidated) {
        clearBootstrapCache();
        setCached(undefined);
      }
    }, [identity, cacheInvalidated]);

    useEffect(() => {
      if (!identity || !scope) { setResult(undefined); return; }
      if (state.status !== 'loading') return;
      const controller = new AbortController();
      recoverBootstrap(scopedApi.bootstrap, controller.signal, value => {
        if (identity !== store.check()) return;
        if (value.status !== 'ready') {
          clearBootstrapCache();
          setCached(undefined);
        }
        setResult({ identity, scope, value });
      });
      return () => controller.abort();
    }, [identity, scope, state.status, scopedApi]);

    const destination = session ? shellDestination(location, session) : location;
    const redirecting = destination !== location && isShellPath(destination) &&
      session?.domains.some(domain => isBusinessDomain(domain) && pathWithin(destination, domain.basePath));
    useEffect(() => {
      if (redirecting && identity === store.check()) navigate(destination, true);
    }, [destination, redirecting, identity]);

    const activeSession = useRef<ShellBootstrap>();
    useEffect(() => {
      if (!redirecting && identity === store.check()) activeSession.current = session;
    }, [session, redirecting, identity]);
    // A concurrent render may finish after the last profile read. Authorize
    // the first mount from layout, then re-read storage on the render that
    // actually includes the shell. Never notify React during render.
    const [confirmed, confirm] = useState<ShellBootstrap>();
    useLayoutEffect(() => {
      const next = store.check() === identity ? session : undefined;
      if (confirmed !== next) confirm(next);
    });
    useEffect(() => {
      if (session && confirmed === session && store.check() === identity) {
        writeBootstrapCache(host.apiClient.auth, session);
        setCached({ identity, session });
      }
    }, [session, confirmed, identity]);

    const verified = !!(session && confirmed === session);
    const shellApiForFrame = useMemo<ShellApi>(() => {
      const base = scopedApi;
      return {
        ...base,
        canInvoke: () => verified && base.canInvoke(),
        async save(changes, signal) {
          if (!verified) throw new Error('Session verification in progress');
          const nextPrefs = await base.save(changes, signal);
          if (session && store.check() === identity) {
            const updated: ShellBootstrap = { ...session, preferences: nextPrefs };
            writeBootstrapCache(host.apiClient.auth, updated);
            setCached({ identity, session: updated });
          }
          return nextPrefs;
        },
      };
    }, [scopedApi, verified, session, identity]);

    if (scope && store.snapshot() !== identity) {
      return <BootstrapLoading />;
    }
    if (!scope || (!identity && !store.hadSession())) return <>{children}</>;
    if (!identity) return <BootstrapNotice status="unauthorized" retry={retry} />;
    if (pending && viewer === 'failed') return <BootstrapNotice status="failed" retry={retry} />;
    if (state.status !== 'loading' && state.status !== 'ready') {
      return <BootstrapNotice status={state.status} retry={retry} />;
    }

    const renderSession = verified ? session : optimisticSession;
    const waitingInitialRedirect = !!(verified && redirecting && session !== activeSession.current && !optimisticSession);
    // On first entry hold the native host index. Subsequent alias redirects
    // retain the live frame and withhold only the obsolete route element.
    if (!renderSession || waitingInitialRedirect) return <BootstrapLoading />;
    const canonical = verified && redirecting ? destination : location;
    // Known business routes can show a denial inside an authorized shell.
    // Landing and personal aliases still require an actual destination.
    const businessRoute = !entry && scope !== 'my';
    if (!renderSession.domains.some(domain => isBusinessDomain(domain) && (businessRoute || pathWithin(canonical, domain.basePath)))) {
      return <BootstrapNotice status="forbidden" retry={retry} />;
    }
    if (!scopedApi.fresh()) return <div role="status" aria-busy="true" />;
    return <ConfirmedShell key={identity} root={root} host={host} session={renderSession} verified={verified}
      fresh={scopedApi.fresh} refresh={() => { if (store.check() === identity) retry(); }}>
      <WorkbenchShell session={renderSession} api={shellApiForFrame} location={canonical} verified={verified}
        navigate={navigate}>{verified && !redirecting
          ? (routed ? <RoutedContent>{children}</RoutedContent> : children)
          : <div className="sw-transition" role="status" aria-busy="true" />}</WorkbenchShell>
    </ConfirmedShell>;
  }
}

export default class WorkbenchShellClient extends Plugin {
  async load() {
    this.app.addComponents({ WorkbenchShellHome: WorkbenchHome });
    this.app.router.add('workbench-shell:home', { path: '/my', Component: WorkbenchHome });
    this.app.router.add('workbench-shell:entry', { path: '/workbench', Component: WorkbenchHome });
    this.app.addProvider(mountProvider(this.app));
  }
}

export { sharedRuntime } from '@soundworkbench/workbench-kit/runtime';
