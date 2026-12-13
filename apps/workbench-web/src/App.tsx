import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { WorkbenchShell, type ShellApi } from '../../../plugins/workbench-shell/src/client/WorkbenchShell';
import {
  clearBootstrapCache,
  credentialFingerprint,
  readBootstrapCache,
  writeBootstrapCache,
} from '../../../plugins/workbench-shell/src/client/bootstrap-cache';
import { installDisplayIdentity } from '../../../plugins/workbench-shell/src/client/display-identity';
import { parseBootstrap } from '../../../plugins/workbench-shell/src/client/recovery';
import { workbenchRegistry } from '../../../plugins/workbench-shell/src/shared/browser-registry';
import { shellDestination } from '../../../plugins/workbench-shell/src/shared/catalog';
import type { ShellBootstrap, ShellPreferences, ShellSearchResult } from '../../../plugins/workbench-shell/src/shared/registration';
import { APIClient, APIClientProvider, CurrentUserProvider, useAPIClient, useCurrentUserContext } from './nocobase-compat';
import { applyRuntimeConfigToBootstrap, RuntimeConfigProvider, useRuntimeConfig } from './runtime-config';

const HubView = lazy(() => import('./views/HubView'));
const PlanningView = lazy(() => import('./views/PlanningView'));
const InsightsView = lazy(() => import('./views/InsightsView'));
const RdView = lazy(() => import('./views/RdView'));

const displayIdentity = installDisplayIdentity(workbenchRegistry);

export function isBackendFallbackPath(pathname: string): boolean {
  return (
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname === '/signin' ||
    pathname.startsWith('/signin/') ||
    pathname === '/oauth' ||
    pathname.startsWith('/oauth/')
  );
}

function BackendFallbackRedirect() {
  const location = useLocation();
  useEffect(() => {
    const target = `${location.pathname}${location.search}${location.hash}`;
    window.location.assign(target);
  }, [location.pathname, location.search, location.hash]);
  return null;
}

function LandingRedirect({ session }: { session: ShellBootstrap | null }) {
  const location = useLocation();
  if (!session) return null;
  const full = `${location.pathname}${location.search}${location.hash}`;
  const destination = shellDestination(full, session);
  if (!destination || destination === full || destination === '/') {
    const fallback = session.defaultLandingPath || session.roleLandingPath || session.domains[0]?.basePath || '/hub';
    if (fallback === location.pathname) return null;
    return <Navigate to={fallback} replace />;
  }
  return <Navigate to={destination} replace />;
}

function DomainRouteFallback() {
  return <div className="sw-route-fallback" data-sw-route-pending="true" style={{ minHeight: '240px' }} />;
}

export function WorkbenchAppShell() {
  const apiClient = useAPIClient();
  const runtimeConfig = useRuntimeConfig();
  const currentUser = useCurrentUserContext();
  const location = useLocation();
  const navigate = useNavigate();
  const instanceRef = useRef<object>({});
  const ownerRef = useRef<object>({});

  const fp = credentialFingerprint(apiClient.auth);
  const lastFpRef = useRef<string | null>(fp);

  const [rawSession, setRawSession] = useState<ShellBootstrap | null>(() => {
    if (!fp) return null;
    return readBootstrapCache(apiClient.auth);
  });
  const [refreshTick, setRefreshTick] = useState(0);

  // Synchronously drop stale session state on credential change (0-frame account isolation).
  if (fp !== lastFpRef.current) {
    lastFpRef.current = fp;
    ownerRef.current = {};
    displayIdentity.clear(instanceRef.current);
    clearBootstrapCache();
    if (rawSession !== null) {
      setRawSession(null);
    }
  }

  useLayoutEffect(() => {
    const instance = instanceRef.current;
    displayIdentity.claim(instance);
    return () => {
      displayIdentity.dispose(instance);
    };
  }, []);

  const refreshBootstrap = useCallback(() => {
    setRefreshTick((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!fp) {
      displayIdentity.clear(instanceRef.current);
      setRawSession(null);
      return;
    }
    const controller = new AbortController();
    let active = true;
    const fpAtRequest = fp;
    void apiClient
      .request<{ data?: unknown }>({
        url: 'workbenchShell:bootstrap',
        method: 'get',
        skipNotify: true,
        signal: controller.signal,
      })
      .then((res) => {
        if (!active || credentialFingerprint(apiClient.auth) !== fpAtRequest) return;
        const parsed = parseBootstrap(res.data?.data);
        writeBootstrapCache(apiClient.auth, parsed);
        ownerRef.current = {};
        setRawSession(parsed);
      })
      .catch(() => {
        // 401 is handled by APIClient; transient failures keep SWR cache if valid.
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [apiClient, fp, refreshTick]);

  const effectiveSession = useMemo(() => {
    if (!rawSession) return null;
    const hostUserId = currentUser.data?.data?.id;
    if (hostUserId != null && rawSession.viewerKey && String(hostUserId) !== String(rawSession.viewerKey)) {
      return null;
    }
    return applyRuntimeConfigToBootstrap(rawSession, runtimeConfig);
  }, [rawSession, runtimeConfig, currentUser.data?.data?.id]);

  useLayoutEffect(() => {
    const instance = instanceRef.current;
    if (!fp || !effectiveSession) {
      displayIdentity.clear(instance);
      return;
    }
    const expectedFp = fp;
    displayIdentity.publish(
      instance,
      ownerRef.current,
      () => credentialFingerprint(apiClient.auth) === expectedFp,
      refreshBootstrap,
      effectiveSession,
    );
  }, [apiClient, fp, effectiveSession, refreshBootstrap]);

  const handleNavigate = useCallback(
    (nextPath: string) => {
      if (isBackendFallbackPath(nextPath)) {
        window.location.assign(nextPath);
        return;
      }
      navigate(nextPath);
    },
    [navigate],
  );

  const shellApi = useMemo<ShellApi>(
    () => ({
      current: () => Boolean(fp) && credentialFingerprint(apiClient.auth) === fp,
      fresh: () => Boolean(effectiveSession),
      canInvoke: () => Boolean(fp) && credentialFingerprint(apiClient.auth) === fp,
      async search(query: string, signal: AbortSignal): Promise<ShellSearchResult[]> {
        const res = await apiClient.request<{ data?: ShellSearchResult[] }>({
          url: 'workbenchShell:search',
          method: 'get',
          params: { q: query },
          signal,
          skipNotify: true,
        });
        return Array.isArray(res.data?.data) ? res.data.data : [];
      },
      async save(preferences: Partial<ShellPreferences>, signal?: AbortSignal): Promise<ShellPreferences> {
        const res = await apiClient.request<{ data?: ShellPreferences }>({
          url: 'workbenchShell:preferences',
          method: 'post',
          data: preferences,
          signal,
          skipNotify: true,
        });
        const nextPrefs = res.data?.data;
        if (nextPrefs) {
          setRawSession((prev) => {
            if (!prev) return prev;
            const updated = { ...prev, preferences: nextPrefs };
            writeBootstrapCache(apiClient.auth, updated);
            return updated;
          });
          return nextPrefs;
        }
        return effectiveSession?.preferences ?? { favorites: [], defaultHome: null, theme: 'system' };
      },
      async signOut(): Promise<void> {
        displayIdentity.clear(instanceRef.current);
        setRawSession(null);
        await apiClient.auth.signOut();
        window.location.replace('/signin');
      },
    }),
    [apiClient, fp, effectiveSession],
  );

  const fullLocation = `${location.pathname}${location.search}${location.hash}`;

  if (isBackendFallbackPath(location.pathname)) {
    return <BackendFallbackRedirect />;
  }

  // Zero blocking loader ("正在加载工作台…") and zero AntD spinner.
  if (!effectiveSession) {
    return (
      <div
        className="sw-web-boot"
        data-sw-org={runtimeConfig.organizationId}
        data-sw-brand={runtimeConfig.brandName}
        style={{ minHeight: '100vh' }}
      />
    );
  }

  if (
    location.pathname === '/' ||
    location.pathname === '/my' ||
    location.pathname.startsWith('/my/') ||
    location.pathname === '/workbench' ||
    location.pathname.startsWith('/workbench/')
  ) {
    return <LandingRedirect session={effectiveSession} />;
  }

  const viewerBoundaryKey = `${effectiveSession.viewerKey ?? 'anon'}:${fp ?? 'none'}`;

  return (
    <WorkbenchShell
      key={viewerBoundaryKey}
      session={effectiveSession}
      api={shellApi}
      location={fullLocation}
      navigate={handleNavigate}
      verified
    >
      <Suspense fallback={<DomainRouteFallback />}>
        <Routes>
          <Route path="/hub/*" element={<HubView />} />
          <Route path="/planning/*" element={<PlanningView />} />
          <Route path="/insights/*" element={<InsightsView />} />
          <Route path="/rd/*" element={<RdView />} />
          <Route path="/" element={<LandingRedirect session={effectiveSession} />} />
          <Route path="/my/*" element={<LandingRedirect session={effectiveSession} />} />
          <Route path="/workbench/*" element={<LandingRedirect session={effectiveSession} />} />
          <Route path="/admin/*" element={<BackendFallbackRedirect />} />
          <Route path="/signin/*" element={<BackendFallbackRedirect />} />
          <Route path="/oauth/*" element={<BackendFallbackRedirect />} />
          <Route path="*" element={<LandingRedirect session={effectiveSession} />} />
        </Routes>
      </Suspense>
    </WorkbenchShell>
  );
}

export function WorkbenchWebApp({ client }: { client?: APIClient }) {
  const apiClient = useMemo(() => client ?? new APIClient(), [client]);
  return (
    <APIClientProvider client={apiClient}>
      <RuntimeConfigProvider>
        <CurrentUserProvider>
          <BrowserRouter>
            <WorkbenchAppShell />
          </BrowserRouter>
        </CurrentUserProvider>
      </RuntimeConfigProvider>
    </APIClientProvider>
  );
}

export default WorkbenchWebApp;
