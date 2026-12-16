import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  WorkbenchShell,
  type ShellApi,
} from '../../plugins/workbench-shell/src/client/WorkbenchShell';
import { sessionStore } from '../../plugins/workbench-shell/src/client/session';
import {
  clearBootstrapCache,
  readBootstrapCache,
  writeBootstrapCache,
} from '../../plugins/workbench-shell/src/client/bootstrap-cache';
import {
  pathWithin,
  type ShellBootstrap,
  type ShellPreferences,
} from '../../plugins/workbench-shell/src/shared/registration';
import {
  Button,
  WorkbenchDataCard,
  WorkbenchFacetFilterBar,
  WorkbenchFormCard,
  WorkbenchForbidden,
  WorkbenchPage,
  WorkbenchPageHeader,
  WorkbenchPageShell,
  WorkbenchPageTabs,
  WorkbenchPagination,
  createViewerDraftStore,
  type ViewerScope,
} from '../../packages/workbench-kit/src';
import { MockUserContext } from './nocobase-mock';
import { SYNTHETIC_PROFILES, buildBootstrapForProfile } from './fixtures.mjs';

declare global {
  interface Window {
    __E2E_INITIAL_SESSION__?: ShellBootstrap;
    __E2E_INITIAL_PROFILE__?: 'admin' | 'member';
    __E2E_SWITCH_ACCOUNT__?: (profileKey: 'admin' | 'member' | null) => void;
    __E2E_PERF__?: {
      navStart: number;
      mountStart: number;
      shellVisibleAt: number;
      switchMetrics: Array<{ from: string; to: string; durationMs: number; blankFrames: number; loadingFrames: number }>;
    };
  }
}

const draftStore = createViewerDraftStore<string>();

function createMockHost() {
  const bus = new EventTarget();
  const auth = {
    authenticator: 'basic' as string | null,
    getToken() {
      return window.localStorage.getItem('NOCOBASE_TOKEN');
    },
    setToken(value: string | null) {
      if (value == null) window.localStorage.removeItem('NOCOBASE_TOKEN');
      else window.localStorage.setItem('NOCOBASE_TOKEN', value);
      bus.dispatchEvent(new Event('auth:tokenChanged'));
    },
    getRole() {
      return window.localStorage.getItem('NOCOBASE_ROLE');
    },
    setRole(value: string | null) {
      if (value == null) window.localStorage.removeItem('NOCOBASE_ROLE');
      else window.localStorage.setItem('NOCOBASE_ROLE', value);
    },
    setAuthenticator(value: string | null) {
      auth.authenticator = value;
    },
  };
  return {
    eventBus: bus,
    apiClient: {
      storagePrefix: 'NOCOBASE_',
      auth,
    },
  };
}

const DOMAIN_SUMMARIES: Record<string, { title: string; subtitle: string; kpis: Array<{ label: string; value: string; delta: string }> }> = {
  hub: {
    title: 'Business Hub Overview',
    subtitle: 'Unified executive metrics, active workflow tasks, and cross-functional briefs.',
    kpis: [
      { label: 'Active Initiatives', value: '24', delta: '+4 this sprint' },
      { label: 'On-Time Delivery', value: '94.2%', delta: '+1.8% QoQ' },
      { label: 'Open Decisions', value: '5', delta: '2 due today' },
    ],
  },
  insights: {
    title: 'Market Insights Briefing',
    subtitle: 'Curated public market signals, tender tracking, and competitive benchmark digests.',
    kpis: [
      { label: 'Signals Reviewed', value: '128', delta: '+18 this week' },
      { label: 'Tracked Tenders', value: '19', delta: '3 closing soon' },
      { label: 'Briefing Coverage', value: '100%', delta: 'Daily cadence' },
    ],
  },
  planning: {
    title: 'Strategy Planning Workspace',
    subtitle: 'Multi-quarter roadmap alignment, portfolio allocation, and capacity balance.',
    kpis: [
      { label: 'Committed Programs', value: '12', delta: 'Q1–Q4 aligned' },
      { label: 'Capacity Utilized', value: '86%', delta: 'Within target' },
      { label: 'Milestones Green', value: '31 / 34', delta: '91% on track' },
    ],
  },
  rd: {
    title: 'R&D Delivery Workspace',
    subtitle: 'Integrated product development projects, gate reviews, specs, and BOM baselines.',
    kpis: [
      { label: 'Active Projects', value: '16', delta: '4 in gate review' },
      { label: 'Spec Readiness', value: '97%', delta: 'Zero blockers' },
      { label: 'Quality Pass Rate', value: '99.1%', delta: '+0.4% MoM' },
    ],
  },
  platform: {
    title: 'Platform Directory',
    subtitle: 'Shared ontology services, data governance, and system audit records.',
    kpis: [
      { label: 'Registered Domains', value: '5', delta: 'All healthy' },
      { label: 'Audit Entries', value: '4,210', delta: 'Verified chain' },
      { label: 'Schema Checks', value: '100%', delta: 'Zero drift' },
    ],
  },
};

function KitPrimitivesShowcase({ location }: { location: string }) {
  const [tab, setTab] = useState<'overview' | 'records'>('overview');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<string[]>(['active']);
  const [offset, setOffset] = useState(0);

  return (
    <div className="sw-workbench-root platform-main" data-sw-view="platform" style={{ width: '100%' }}>
      <WorkbenchPage>
        <WorkbenchPageHeader
          title="Layout Primitives Reference"
          description={`Canonical kit primitives showcase (${location})`}
          primaryAction={<Button>Create Record</Button>}
        />
        <WorkbenchPageTabs
          label="Showcase Sections"
          value={tab}
          onChange={setTab}
          items={[
            { key: 'overview', label: 'Overview', count: 24 },
            { key: 'records', label: 'Records', count: 12 },
          ]}
        >
          <WorkbenchDataCard
            toolbar={
              <WorkbenchFacetFilterBar
                aria-label="Reference Filters"
                search={{
                  'aria-label': 'Search records',
                  placeholder: 'Search records…',
                  value: query,
                  onChange: (event) => setQuery(event.target.value),
                }}
                facets={[
                  {
                    key: 'status',
                    title: 'Status',
                    value: status,
                    onChange: setStatus,
                    options: [
                      { value: 'active', label: 'Active', count: 16 },
                      { value: 'archived', label: 'Archived', count: 8 },
                    ],
                  },
                ]}
                onReset={() => {
                  setQuery('');
                  setStatus([]);
                }}
              />
            }
            footerSummary={<span>Showing 1–10 of 24 items</span>}
            pagination={
              <WorkbenchPagination
                label="Records pagination"
                previous="Prev"
                next="Next"
                offset={offset}
                nextOffset={offset + 10 < 24 ? offset + 10 : null}
                pageSize={10}
                total={24}
                onChange={setOffset}
              />
            }
          >
            <div style={{ padding: '16px' }}>Active tab: {tab}</div>
          </WorkbenchDataCard>
        </WorkbenchPageTabs>
      </WorkbenchPage>
    </div>
  );
}

function DomainContent({
  domainId,
  location,
  viewer,
  profileNickname,
}: {
  domainId: string;
  location: string;
  viewer: ViewerScope;
  profileNickname: string;
}) {
  const meta = DOMAIN_SUMMARIES[domainId] ?? DOMAIN_SUMMARIES.hub;
  const draftKey = `draft:${domainId}`;
  const [draft, setDraft] = useState(() => draftStore.get(viewer, draftKey) ?? '');

  useLayoutEffect(() => {
    setDraft(draftStore.get(viewer, draftKey) ?? '');
  }, [viewer, draftKey]);

  const onDraftChange = (value: string) => {
    draftStore.set(viewer, draftKey, value);
    setDraft(value);
  };

  return (
    <div className={`sw-workbench-root ${domainId}-main`} data-sw-view={domainId} style={{ width: '100%' }}>
      <WorkbenchPageShell>
        <WorkbenchPageHeader
          title={meta.title}
          description={`${meta.subtitle} Active route: ${location}`}
        />
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
            gap: '16px',
            width: '100%',
          }}
        >
          {meta.kpis.map((item) => (
            <WorkbenchFormCard key={item.label}>
              <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--muted-foreground, var(--sw-muted-text))' }}>
                {item.label}
              </div>
              <div style={{ fontSize: '28px', fontWeight: 700, color: 'var(--primary, var(--sw-accent))' }}>
                {item.value}
              </div>
              <div style={{ marginTop: '4px', fontSize: '12px', color: 'var(--muted-foreground, var(--sw-muted-text))' }}>
                {item.delta}
              </div>
            </WorkbenchFormCard>
          ))}
        </div>
        <WorkbenchFormCard>
          <div style={{ fontSize: '14px', fontWeight: 600 }}>Working Draft Note</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%' }}>
            <div data-testid="viewer-badge" style={{ fontSize: '12px', color: 'var(--muted-foreground, var(--sw-muted-text))' }}>
              Signed in as: <strong>{profileNickname}</strong> ({viewer.viewerKey})
            </div>
            <label htmlFor="sw-e2e-draft-input" style={{ fontSize: '13px', fontWeight: 500 }}>
              Session-scoped draft
            </label>
            <textarea
              id="sw-e2e-draft-input"
              data-testid="viewer-draft-input"
              rows={3}
              value={draft}
              onChange={(e) => onDraftChange(e.target.value)}
              placeholder="Write a viewer-scoped working note…"
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '10px 12px',
                borderRadius: '8px',
                border: '1px solid var(--border, var(--sw-border))',
                background: 'var(--background, var(--sw-surface))',
                color: 'var(--foreground, var(--sw-text))',
                font: 'inherit',
              }}
            />
          </div>
        </WorkbenchFormCard>
      </WorkbenchPageShell>
    </div>
  );
}

function E2EApp() {
  const host = useMemo(() => createMockHost(), []);
  const store = useMemo(() => sessionStore(host), [host]);

  const [profileKey, setProfileKey] = useState<'admin' | 'member' | null>(() => {
    const token = window.localStorage.getItem('NOCOBASE_TOKEN');
    let resolved: 'admin' | 'member';
    if (token === SYNTHETIC_PROFILES.member.token) resolved = 'member';
    else if (token === SYNTHETIC_PROFILES.admin.token) resolved = 'admin';
    else resolved = window.__E2E_INITIAL_PROFILE__ ?? 'admin';
    if (!token) {
      window.localStorage.setItem('NOCOBASE_TOKEN', SYNTHETIC_PROFILES[resolved].token);
      window.localStorage.setItem('NOCOBASE_ROLE', SYNTHETIC_PROFILES[resolved].role);
    }
    return resolved;
  });
  const [preferences, setPreferences] = useState<ShellPreferences>(() => {
    const savedTheme = window.localStorage.getItem('sw.e2e.theme') as ShellPreferences['theme'] | null;
    return { defaultHome: null, favorites: [], theme: savedTheme ?? 'light' };
  });
  const [location, setLocation] = useState<string>(() => {
    const raw = window.location.pathname + window.location.search + window.location.hash;
    return raw === '/' ? '/hub' : raw;
  });

  const viewerAbortRef = useRef<AbortController>(new AbortController());
  const viewerVersionRef = useRef<number>(1);
  const [viewerScope, setViewerScope] = useState<ViewerScope>(() => {
    const active = profileKey ? SYNTHETIC_PROFILES[profileKey] : SYNTHETIC_PROFILES.admin;
    return {
      viewerKey: active.viewerKey,
      signal: viewerAbortRef.current.signal,
      isCurrent: () => viewerVersionRef.current === 1,
    };
  });

  const switchAccount = useCallback((nextProfile: 'admin' | 'member' | null) => {
    // Synchronous 0-frame eviction: clear bootstrap SWR cache & abort previous viewer scope BEFORE React commits
    clearBootstrapCache();
    viewerAbortRef.current.abort();
    const nextController = new AbortController();
    viewerAbortRef.current = nextController;
    const nextVersion = ++viewerVersionRef.current;

    if (nextProfile === null) {
      host.apiClient.auth.setToken(null);
      host.apiClient.auth.setRole(null);
      setProfileKey(null);
      setViewerScope({
        viewerKey: '',
        signal: nextController.signal,
        isCurrent: () => false,
      });
      return;
    }

    const p = SYNTHETIC_PROFILES[nextProfile];
    host.apiClient.auth.setToken(p.token);
    host.apiClient.auth.setRole(p.role);
    setProfileKey(nextProfile);
    setViewerScope({
      viewerKey: p.viewerKey,
      signal: nextController.signal,
      isCurrent: () => viewerVersionRef.current === nextVersion,
    });
  }, [host]);

  useEffect(() => {
    window.__E2E_SWITCH_ACCOUNT__ = switchAccount;
    return () => {
      delete window.__E2E_SWITCH_ACCOUNT__;
    };
  }, [switchAccount]);

  useEffect(() => {
    const onPop = () => {
      const raw = window.location.pathname + window.location.search + window.location.hash;
      setLocation(raw === '/' ? '/hub' : raw);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((nextPath: string) => {
    window.history.pushState(null, '', nextPath);
    setLocation(nextPath);
  }, []);

  const [hydrated] = useState<ShellBootstrap | null>(() => readBootstrapCache(host.apiClient.auth));

  const session: ShellBootstrap | null = useMemo(() => {
    if (!profileKey) return null;
    const fresh = buildBootstrapForProfile(profileKey, preferences) as ShellBootstrap;
    if (hydrated && hydrated.viewerKey === fresh.viewerKey && hydrated.preferences.theme === fresh.preferences.theme) {
      return hydrated;
    }
    return fresh;
  }, [profileKey, preferences, hydrated]);

  useEffect(() => {
    if (!profileKey || !session) {
      clearBootstrapCache();
      return;
    }
    writeBootstrapCache(host.apiClient.auth, session);
  }, [host, profileKey, session]);

  const activeProfile = profileKey ? SYNTHETIC_PROFILES[profileKey] : null;

  const api: ShellApi = useMemo(() => ({
    fresh: () => Boolean(profileKey && store.snapshot() > 0),
    current: () => Boolean(profileKey && store.snapshot() > 0),
    canInvoke: () => Boolean(profileKey && store.snapshot() > 0),
    async search(query: string) {
      const res = await fetch(`/api/workbenchShell:search?q=${encodeURIComponent(query)}`);
      const json = await res.json();
      return json.data ?? [];
    },
    async save(changes: Partial<ShellPreferences>) {
      const next: ShellPreferences = { ...preferences, ...changes };
      if (next.theme) window.localStorage.setItem('sw.e2e.theme', next.theme);
      await fetch('/api/workbenchShell:preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next),
      });
      setPreferences(next);
      return next;
    },
    async signOut() {
      await fetch('/api/auth:signOut', { method: 'POST' });
      switchAccount(null);
    },
  }), [preferences, profileKey, store, switchAccount]);

  useLayoutEffect(() => {
    if (window.__E2E_PERF__ && !window.__E2E_PERF__.shellVisibleAt && session) {
      window.__E2E_PERF__.shellVisibleAt = performance.now();
    }
  }, [session]);

  if (!session || !activeProfile) {
    return (
      <div className="sw-bootstrap" data-testid="signed-out-screen" style={{ padding: '48px' }}>
        <h1>Signed out</h1>
        <p>Your previous session and working drafts were cleared immediately.</p>
      </div>
    );
  }

  const currentDomain = session.domains.find((d) => pathWithin(location, d.basePath));

  if (!currentDomain) {
    return (
      <div className="sw-bootstrap" data-testid="forbidden-screen">
        <WorkbenchForbidden message="You do not have permission to access this workbench." />
      </div>
    );
  }

  return (
    <MockUserContext.Provider
      value={{
        loading: false,
        error: null,
        data: { data: { id: activeProfile.id, nickname: activeProfile.nickname, role: activeProfile.role } },
      }}
    >
      <WorkbenchShell session={session} api={api} location={location} navigate={navigate}>
        {location.startsWith('/platform/primitives') ? (
          <KitPrimitivesShowcase location={location} />
        ) : (
          <DomainContent
            domainId={currentDomain.id}
            location={location}
            viewer={viewerScope}
            profileNickname={activeProfile.nickname}
          />
        )}
      </WorkbenchShell>
    </MockUserContext.Provider>
  );
}

window.__E2E_PERF__ = {
  navStart: 0,
  mountStart: performance.now(),
  shellVisibleAt: 0,
  switchMetrics: [],
};

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(<E2EApp />);
}
