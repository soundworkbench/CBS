import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BuildOverviewResponse, HubSummaryResponse } from '../../shared/types.js';
import { formatClockTime } from '../components/MetricBadge.js';
import { isRequestCancellation } from '@soundworkbench/workbench-kit';
import { catalog, clearViewer, currentViewer, progress, type HubViewer } from './viewer.js';
import { fetchAuthMe, postLogout } from './api.js';
import { documentActivation, enterHub, checkHubPath, exitHubVisit, isCurrentVisit, ownsVisit, type HubVisit } from './hub-visit.js';
import { captureLogout, currentProfile, sessionEpoch } from './nocobase-api.js';
import { cancelShellReads } from './shell-adapters.js';
import { pageIdentity } from './page-identity.js';
import { useDisplayCheck } from './use-display-check.js';
import { createRead, type ReadPhase } from './read-recovery.js';

type AuthState =
  | { status: 'loading' | 'waiting' | 'failed' | 'forbidden' | 'canceled' }
  | { status: 'authenticated' }
  | { status: 'unauthenticated'; accessMode?: string };

export type DataKey = 'summary' | 'build';
const useLifetime = typeof window === 'undefined' ? useEffect : useLayoutEffect;

export function useHubData(hostRoute: boolean, disabled: boolean, hostUserId?: string | number, page?: string, viewer: HubViewer | null = null) {
  const [authState, setAuthState] = useState<AuthState>({ status: viewer ? 'authenticated' : 'loading' });
  const [summary, setSummary] = useState<HubSummaryResponse | null>(() => viewer && catalog.peek(viewer) || null);
  const [buildData, setBuildData] = useState<BuildOverviewResponse | null>(() => viewer && progress.peek(viewer) || null);
  const [summaryPhase, setSummaryPhase] = useState<ReadPhase>('loading');
  const [buildPhase, setBuildPhase] = useState<ReadPhase>('loading');
  const [justUpdatedAt, setJustUpdatedAt] = useState<string | null>(null);
  const [logoutFailed, setLogoutFailed] = useState(false);
  // HubSession remounts App on actual account/login changes. The initial ID
  // may be missing, then arrive while this same request is still pending.
  const account = useRef(hostUserId);
  const owner = useRef<HubVisit>();
  const ownsWorkspace = useRef<() => boolean>();
  const [checks, setChecks] = useState<Partial<Record<DataKey | 'session', () => boolean>>>({});
  const displayAllowed = useDisplayCheck(() =>
    (!viewer || currentViewer() === viewer) && (ownsWorkspace.current?.() ?? true) && Object.values(checks).every(check => check()), owner);
  function bind(key: DataKey | 'session', check: () => boolean) {
    setChecks(previous => ({ ...previous, [key]: check }));
  }
  const actions = useRef<{
    stop(): void;
    retry(key: DataKey | 'session'): void;
    refresh(): void;
    changePage(): void;
    logout(redirect: (url: string) => void): Promise<void>;
  }>();

  useLifetime(() => {
    account.current = hostUserId;
    const visit = owner.current;
    if (visit && visit.userId == null) visit.userId = hostUserId;
  }, [hostUserId]);

  useLifetime(() => {
    const activation = documentActivation();
    if (disabled || activation == null) return;
    const visit = enterHub(hostRoute, sessionEpoch(), account.current);
    owner.current = visit;
    let disposed = false;
    let signingOut: AbortController | undefined;
    let poll: number | undefined;
    let toast: number | undefined;
    const mounted = () => !disposed && (!hostRoute || isCurrentVisit(visit));
    visit.profile ??= currentProfile() ?? undefined;
    const owns = () => (!viewer || currentViewer() === viewer) && activation === documentActivation() && (!hostRoute || isCurrentVisit(visit)) &&
      visit.identity != null && visit.identity === pageIdentity() && ownsVisit(visit);
    ownsWorkspace.current = owns;
    const active = () => !disposed && owns();

    function stop() {
      if (!disposed && hostRoute) cancelShellReads();
      disposed = true;
      actions.current = undefined;
      signingOut?.abort();
      session.cancel();
      reads.summary.cancel();
      reads.build.cancel();
      window.clearInterval(poll);
      window.clearTimeout(toast);
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', background);
    }

    function unauthorized(accessMode?: string) {
      if (viewer) clearViewer(viewer);
      visit.unauthorized = { accessMode };
      stop();
      setSummary(null);
      setBuildData(null);
      setJustUpdatedAt(null);
      setAuthState({ status: 'unauthenticated', accessMode });
    }

    const reads = {
      summary: createRead((refresh, signal) => catalog.read(viewer, refresh, signal), (data, initial, check) => {
        bind('summary', check);
        setSummary(data);
        if (!initial) {
          setJustUpdatedAt(formatClockTime(new Date()));
          toast = window.setTimeout(() => { if (active()) setJustUpdatedAt(null); }, 2000);
        }
      }, (phase) => {
        if (phase === 'forbidden') setSummary(null);
        if (phase === 'loading') {
          window.clearTimeout(toast);
          setJustUpdatedAt(null);
        }
        setSummaryPhase(phase);
      }, unauthorized, active, visit.summary),
      build: createRead((refresh, signal) => progress.read(viewer, refresh, signal), (data, _, check) => {
        bind('build', check);
        setBuildData(data);
      }, (phase) => {
        if (phase === 'forbidden') setBuildData(null);
        setBuildPhase(phase);
      }, unauthorized, active, visit.build),
    };

    function startData() {
      reads.summary.start('initial');
      reads.build.start('initial');
      poll = window.setInterval(background, 300_000);
      document.addEventListener('visibilitychange', background);
    }

    const session = createRead((_, signal) => fetchAuthMe(signal), (_, initial, check) => {
      bind('session', check);
      setAuthState({ status: 'authenticated' });
      startData();
    }, (phase) => {
      if (phase !== 'ready') setAuthState({ status: phase });
      if (phase === 'forbidden') stop();
    }, unauthorized, active, visit.session);

    function leavePage() {
      if (hostRoute) exitHubVisit();
      stop();
    }
    function checkRoute() {
      if (hostRoute) checkHubPath();
      if (!active()) stop();
    }
    function online() {
      session.online();
      reads.summary.online();
      reads.build.online();
    }
    function background() {
      if (document.visibilityState !== 'visible') return;
      reads.summary.start('background');
      reads.build.start('background');
    }

    actions.current = {
      stop,
      retry: (key) => (key === 'session' ? session : reads[key]).start('retry'),
      changePage() {
        session.changePage();
        reads.summary.changePage();
        reads.build.changePage();
      },
      refresh() {
        reads.summary.start('refresh');
        reads.build.start('refresh');
      },
      async logout(redirect) {
        if (!active() || signingOut) return;
        const controller = new AbortController();
        signingOut = controller;
        setLogoutFailed(false);
        // Keep reads alive until the POST succeeds. A cancellation or rejection
        // must leave the current account able to refresh without replaying logout.
        try {
          const commit = captureLogout();
          const result = await postLogout(controller.signal);
          if (!active() || controller.signal.aborted) return;
          if (result.ok !== true || !commit()) {
            setLogoutFailed(true);
            return;
          }
          if (viewer) clearViewer(viewer);
          if (!mounted()) return;
          leavePage();
          redirect(result.logoutUrl || '/');
        } catch (error) {
          if (active() && !isRequestCancellation(error)) setLogoutFailed(true);
        } finally {
          signingOut = undefined;
        }
      },
    };
    window.addEventListener('pagehide', leavePage);
    window.addEventListener('popstate', checkRoute);
    if (visit.unauthorized) unauthorized(visit.unauthorized.accessMode);
    else {
      window.addEventListener('online', online);
      if (viewer) startData();
      else session.start('initial');
    }
    return () => {
      window.removeEventListener('pagehide', leavePage);
      window.removeEventListener('popstate', checkRoute);
      if (hostRoute) checkHubPath();
      stop();
    };
  }, [disabled, hostRoute, viewer]);

  useLifetime(() => {
    if (!displayAllowed) actions.current?.stop();
  }, [displayAllowed]);

  const previousPage = useRef(page);
  useLifetime(() => {
    if (previousPage.current !== page) actions.current?.changePage();
    previousPage.current = page;
  }, [page]);

  return {
    displayAllowed, authState, summary, buildData, setBuildData, justUpdatedAt, summaryPhase, buildPhase,
    retry: (key: DataKey | 'session') => actions.current?.retry(key),
    refresh: () => actions.current?.refresh(),
    logoutFailed,
    logout: (redirect: (url: string) => void) => actions.current?.logout(redirect),
  };
}
