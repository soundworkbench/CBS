import type { OpenProject } from './projectModel';
import { Alert, Button, Skeleton, toast, WorkbenchPageShell } from '@soundworkbench/workbench-kit/patterns';
import type { ProjectsListFilterState } from './ProjectsView';
import { canceled, errorText } from '../api/feedback';
import { confirmedViewer, ViewerContext, useShellViewer } from '../viewer';
import { clearSwrCache, clearSwrOnViewerChange, prefetchSwrRoute } from '../api/routeCache';
import { prefetchSidebarItem } from '../api/prefetch';
import { OverlayHostContext } from '../ui/Overlay';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAPIClient, useCurrentUserContext } from '@nocobase/client';
import type { PlanningLine, PlanningProduct, RdProject } from '../../shared/types';
import { AccessControlProvider, useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import type { GrowthHubTab } from '../gtm/GtmHubView';
import type { ProjectDetailTabAlias } from './projectDetailModel';
import { injectAllWorkbenchApiClients } from '../api/injectAllApiClients';
import type { PlanningProductOption } from '../ipd/index';
import {
  buildPackages,
  type ActivityPackage,
  type TechSelection,
  type TechSelKind,
  type WaistKind,
  type WaistSelection,
} from '../lib/ipd';
import type { PlmDrawerPayload } from '../plm/PlmDetailContent';
import { injectWorkbenchStyles } from '../styles/injectStyles';
import { hasRdGovernanceRole } from '../../shared/shell-domain';
import { INSIGHTS_SUB_TAB_LABELS, type InsightsSubTab } from './insightNavigation';
import { WorkbenchPage } from './WorkbenchPage';
import { useInsetShell, useShellNavigation } from './useInsetShell';
import { LegacyNavigation, type NavKey } from './Sidebar';
import { DomainPage } from './TopBar';
import { useWorkbenchData, useWorkbenchDismissListeners } from './useWorkbenchData';
import {
  buildSigninRedirectUrl, readInitialRoute,
  useLegacyRdRedirect,
  useWorkbenchCurrentUser,
  useWorkbenchRouter,
} from './useWorkbenchRouter';
import type { BuildWorkbenchSheetArgs, SheetState } from './WorkbenchDrawers';
import {
  navigateFromCommandPaletteItem,
  navigateFromWorkboxTarget,
  WorkbenchMainContent, mainPanels,
} from './WorkbenchMainContent';
import { WorkbenchOverlays } from './WorkbenchOverlays';
import { deferPanel } from '../deferPanel';

const AccessControlPanel = deferPanel(() => import('../access-control/AccessControlPanel').then(m => m.AccessControlPanel));
const GtmHubView = deferPanel(() => import('../gtm').then(m => m.GtmHubView));
const PlmView = deferPanel(() => import('../plm/PlmView').then(m => m.PlmView));
const OverviewView = deferPanel(() => import('./OverviewView').then(m => m.OverviewView));
const CbbShelfView = deferPanel(() => import('./CbbShelfView').then(m => m.CbbShelfView));
const InsightsView = deferPanel(() => import('./InsightsView').then(m => m.InsightsView));
const ProjectDetailPage = deferPanel(() => import('./ProjectDetailPage').then(m => m.ProjectDetailPage));
const SunsetCommand = deferPanel(() => import('../wave4-readiness/index').then(m => m.SunsetCommand));
const EscalationCenterPanel = deferPanel(() => import('../collab-ops/index').then(m => m.EscalationCenterPanel));
const McpSettingsView = deferPanel(() => import('../mcp/McpSettingsView').then(m => m.McpSettingsView));

const panels = {
  ...mainPanels,
  'biz-growth': GtmHubView,
  access: AccessControlPanel,
  gtm: GtmHubView,
  plm: PlmView,
  overview: OverviewView,
  cbb: CbbShelfView,
  insights: InsightsView,
  sunset: SunsetCommand,
  escalation: EscalationCenterPanel,
  mcp: McpSettingsView,
};

export function preloadRoute(path: string) {
  const route = readInitialRoute(undefined, { pathname: path, hash: '' });
  const panel = panels[route.nav].preload();
  if (route.projectDetailId) {
    return Promise.all([panel, ProjectDetailPage.preload()]);
  }
  if (route.nav !== 'plm') return panel;
  return Promise.all([panel, import('../plm/PlmView').then(m => m.preloadPlmTab(route.plmTab))]);
}

export interface RdWorkbenchAppProps {
  initialNav?: NavKey;
  embedded?: boolean;
}

export function RdWorkbenchApp({ initialNav, embedded = false }: RdWorkbenchAppProps) {
  let apiClient: ReturnType<typeof useAPIClient> | null = null;
  try {
    apiClient = useAPIClient();
  } catch {
    apiClient = null;
  }

  let hostId: string | undefined;
  try {
    const id = useCurrentUserContext?.()?.data?.data?.id;
    if (id != null) hostId = String(id);
  } catch {
    // 旧宿主无用户上下文时仍由 auth:check 和 accessProfileMe 核验。
  }

  const redirect = useLegacyRdRedirect(!embedded && !initialNav);
  const shellViewer = useShellViewer();
  const viewer = embedded && !shellViewer && !/^\/rd(?:\/|$)/.test(window.location.pathname)
    ? undefined : shellViewer;
  // 宿主可在同一个路由组件内切换身份，旧页面的权限、草稿和未完成请求不能沿用。
  const [session, setSession] = useState({ apiClient, hostId, viewer, revision: 0 });
  if (session.apiClient !== apiClient || session.hostId !== hostId || session.viewer !== viewer) {
    setSession({ apiClient, hostId, viewer, revision: session.revision + 1 });
  }
  if (redirect === '/planning') return <p role="status">正在前往<a href={redirect}>产品规划</a>…</p>;
  if (viewer !== undefined && !confirmedViewer(viewer, hostId)) return null;
  return (
    <ViewerContext.Provider key={session.revision} value={viewer}>
      <AccessControlProvider apiClient={apiClient}>
        <RdWorkbenchView initialNav={initialNav} embedded={embedded} apiClient={apiClient} />
      </AccessControlProvider>
    </ViewerContext.Provider>
  );
}

function RdWorkbenchView({
  initialNav,
  embedded,
  apiClient,
}: RdWorkbenchAppProps & { apiClient: ReturnType<typeof useAPIClient> | null }) {
  const { capabilities, roles, userId, loading: accessLoading, loaded: accessLoaded } = useWorkbenchCapabilities();
  const viewer = useShellViewer();
  const effectiveUserId = userId ?? viewer?.viewerKey ?? null;
  const effectiveRoles = useMemo(
    () => (roles.length > 0 ? roles : (viewer?.roles ?? [])),
    [roles, viewer?.roles],
  );
  clearSwrOnViewerChange({ userId: effectiveUserId, roles: effectiveRoles });
  useEffect(() => {
    if (!viewer) return;
    const onAbort = () => clearSwrCache();
    viewer.signal.addEventListener('abort', onAbort, { once: true });
    return () => viewer.signal.removeEventListener('abort', onAbort);
  }, [viewer]);
  const injectedApiRef = useRef<unknown>(undefined);
  if (apiClient && injectedApiRef.current !== apiClient) {
    injectedApiRef.current = apiClient;
    injectAllWorkbenchApiClients(apiClient);
  }
  useEffect(() => { injectAllWorkbenchApiClients(apiClient); }, [apiClient]);

  const currentUser = useWorkbenchCurrentUser(apiClient);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState<boolean>(false);
  const [overlayHost, setOverlayHost] = useState<HTMLDivElement | null>(null);
  const [rootElement, setRootElement] = useState<HTMLDivElement | null>(null);
  const sharedShell = rootElement?.closest('.sw-shell-root');
  const { slot, shellCollapsed, shellTheme } = useInsetShell(sharedShell);
  const shellNavigation = useShellNavigation(embedded ? null : slot, apiClient, currentUser?.id);
  const inInset = slot !== null;
  const enableCommandPalette = rootElement !== null && !sharedShell;
  const openCommandPalette = enableCommandPalette ? () => setCommandPaletteOpen(true) : undefined;

  useLayoutEffect(() => {
    injectWorkbenchStyles();
    if (sharedShell) setCommandPaletteOpen(false);
  }, [sharedShell]);

  // Projects / Flow / Planning view state
  const [rmLevel, setRmLevel] = useState<'ALL' | '公司级'>('ALL');
  const [ovTpl, setOvTpl] = useState<'PDP' | 'ALL'>('ALL');
  const [ovShowTest, setOvShowTest] = useState<boolean>(false);
  const [projectListFilters, setProjectListFilters] = useState<ProjectsListFilterState>({
    query: '',
    lines: [],
    status: [],
    stage: '',
    savedId: null,
  });
  const [detailTarget, setDetailTarget] = useState<{ id: string; nodeKey?: string; ai: boolean }>();
  const [projectId, setProjectId] = useState<string>('7000538562');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [createWizardOpen, setCreateWizardOpen] = useState<boolean>(false);
  const [selectedFlowNodeKey, setSelectedFlowNodeKey] = useState<string | null>(null);
  const [ipdOpsProjectId, setIpdOpsProjectId] = useState<string>('');
  const [waistSel, setWaistSel] = useState<WaistSelection | null>(null);
  const [ptLine, setPtLine] = useState<string>('L2');
  const [ptFamily, setPtFamily] = useState<string>('ALL');
  const [ptQuery, setPtQuery] = useState<string>('');
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [ttStatus, setTtStatus] = useState<string>('ALL');
  const [ttSel, setTtSel] = useState<TechSelection | null>(null);

  // Sheet & Toast state
  const [sheet, setSheet] = useState<SheetState>({ type: 'none' });
  const [immediateClose, setImmediateClose] = useState(false);
  const toasterId = React.useId();
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const showToast = useCallback((message: string) => {
    if (mounted.current && message && !canceled(message)) {
      toast(errorText(message, message), { toasterId, duration: 2600 });
    }
  }, [toasterId]);

  const closeSheet = useCallback((immediate = false) => {
    setImmediateClose(immediate);
    setSheet({ type: 'none' });
    setSelectedProductId(null);
    setSelectedFlowNodeKey(null);
  }, []);

  const {
    nav,
    setNav,
    projectDetailId,
    openProjectDetail,
    closeProjectDetail,
    productDetailId,
    openProductDetail,
    closeProductDetail,
    growthTab,
    navigateGrowth,
    handleSelectGrowthTab,
    navigatePath,
    projTab,
    setProjTab,
    flowMode,
    setFlowMode,
    collapsed,
    mobileNavOpen,
    setMobileNavOpen,
    scrolled,
    plmTarget,
    gtmSubTab,
    routeQuery,
    handleToggleSide,
    handleSelectNav,
    handleSelectPlmTab,
    handleSelectGtmTab,
    handleSelectInsightsTab,
    handleShowParts,
    handleOpenPartDetail,
    handleBackFromPartDetail,
    partListScroll,
    handlePlmTabSync,
    handleBrandHome,
    handleToggleMobileNav,
    handleNavigateToPlm,
  } = useWorkbenchRouter(initialNav, closeSheet);

  const lastRdRouteRef = useRef<{ nav: NavKey; pathname: string; search: string; hash: string } | null>(null);
  useEffect(() => {
    if (nav !== 'overview') {
      lastRdRouteRef.current =
        typeof window !== 'undefined'
          ? {
              nav,
              pathname: window.location.pathname,
              search: window.location.search,
              hash: window.location.hash,
            }
          : { nav, pathname: '', search: '', hash: '' };
    }
  }, [nav, projectDetailId, plmTarget.tab, gtmSubTab, routeQuery]);

  const handleBackFromOverview = useCallback(() => {
    const prev = lastRdRouteRef.current;
    const safePrevNav =
      prev?.nav && prev.nav !== 'overview' && (prev.nav !== 'access' || capabilities.canManageAccess)
        ? prev.nav
        : 'biz-overview';
    if (typeof window !== 'undefined' && /^\/rd(?:\/|$)/i.test(window.location.pathname)) {
      const canRestorePrevPath =
        prev &&
        /^\/rd(?:\/|$)/i.test(prev.pathname) &&
        !/^\/rd\/overview(?:\/|$)/i.test(prev.pathname) &&
        (!/^\/rd\/access(?:\/|$)/i.test(prev.pathname) || capabilities.canManageAccess);
      const targetUrl = canRestorePrevPath
        ? `${prev.pathname}${prev.search}${prev.hash}`
        : '/rd/biz/overview';
      try {
        window.history.pushState(window.history.state, '', targetUrl);
        window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
      } catch {
        handleSelectNav(safePrevNav);
      }
      return;
    }
    handleSelectNav(safePrevNav);
  }, [capabilities.canManageAccess, handleSelectNav]);

  const selectDefaultProject = useCallback((id: string) => {
    setProjectId(current => current === '7000538562' ? id : current);
  }, []);

  const {
    snapshot,
    planning,
    insightsBadgeCount,
    setInsightsBadgeCount,
    loadError,
    authRequired,
    redirectingAuth,
    refreshingProject,
    loadData,
    refreshSnapshotOnly,
    refreshCurrentProject,
  } = useWorkbenchData({
    apiClient, nav, createWizardOpen,
    onDefaultProjectId: selectDefaultProject,
    showToast,
  });

  useEffect(() => {
    if (routeQuery.projectId) {
      setProjectId(routeQuery.projectId);
      if (nav === 'tasks' || nav === 'issues' || nav === 'tests') setIpdOpsProjectId(routeQuery.projectId);
    }
    if (nav === 'projects' && routeQuery.node) setSelectedFlowNodeKey(routeQuery.node);
  }, [nav, routeQuery]);

  const handleCloseMobileNav = useCallback(() => setMobileNavOpen(false), [setMobileNavOpen]);

  useWorkbenchDismissListeners({
    sheetOpen: sheet.type !== 'none',
    onEscapeExtra: handleCloseMobileNav,
  });

  const richProjects = useMemo(
    () => (snapshot ? snapshot.projects.filter((p) => p.hasWf === 1 && Boolean(snapshot.workflows[p.id])) : []),
    [snapshot],
  );
  const currentProject = useMemo(
    () =>
      snapshot
        ? (snapshot.projects.find((p) => p.id === projectId) ?? richProjects[0] ?? snapshot.projects[0])
        : undefined,
    [snapshot, projectId, richProjects],
  );
  const currentWorkflow = useMemo(
    () => (snapshot && currentProject ? snapshot.workflows[currentProject.id] : undefined),
    [snapshot, currentProject],
  );
  const currentFlowPackages = useMemo(
    () => (currentWorkflow ? buildPackages(currentWorkflow) : { pkgList: [], pkgById: {} as Record<string, ActivityPackage> }),
    [currentWorkflow],
  );
  const ipdOpsProjectOptions = useMemo(
    () =>
      (snapshot?.projects ?? []).map((p) => ({
        projectId: p.id,
        projectName: p.n,
        ...(p.ln ? { productLine: p.ln } : {}),
      })),
    [snapshot?.projects],
  );
  const planningProductOptions = useMemo<PlanningProductOption[]>(
    () =>
      (planning?.products ?? []).slice(0, 120).map((p) => ({
        code: p.c || p.id,
        label: p.n ? `${p.c || p.id} · ${p.n}` : p.id,
      })),
    [planning?.products],
  );
  const handlePlmOpenDrawer = useCallback(
    (payload: PlmDrawerPayload | null, immediate = false) => {
      if (payload) {
        setImmediateClose(false);
        setSheet({ type: 'plm', payload });
      } else {
        closeSheet(immediate);
      }
    },
    [closeSheet],
  );

  const handleOpenProjectReview = useCallback((pid: string, nodeKey?: string) => {
    setProjectId(pid);
    setRoleFilter('ALL');
    setDetailTarget({ id: pid, nodeKey, ai: false });
    openProjectDetail(pid);
  }, [openProjectDetail]);

  const handlePlmJumpToFlow = useCallback(
    (pid: string) => {
      setProjectId(pid);
      setRoleFilter('ALL');
      setDetailTarget(undefined);
      openProjectDetail(pid);
    },
    [openProjectDetail],
  );

  const handlePlmJumpToProductTree = useCallback(
    (name: string) => {
      setPtQuery(name);
      setPtFamily('ALL');
      setNav('ptree');
      closeSheet(true);
    },
    [closeSheet, setNav],
  );

  const handleClickProjectRow = useCallback<OpenProject>((project, tab = 'overview', nodeKey) => {
    if (!snapshot) return;
    setProjectId(project.id);
    setDetailTarget({ id: project.id, nodeKey, ai: tab === 'ai' });
    openProjectDetail(project.id);
  }, [snapshot, openProjectDetail]);

  const openedProject = useRef<string | undefined>(undefined);
  useEffect(() => {
    const id = routeQuery.project;
    if (!id) {
      openedProject.current = undefined;
      return;
    }
    if (nav !== 'projects' || !snapshot || openedProject.current === id) return;
    const project = snapshot.projects.find(item => item.id === id);
    openedProject.current = id;
    if (!project || project.tst) showToast('未找到可查看的研发项目');
    else handleClickProjectRow(project);
  }, [nav, routeQuery.project, snapshot, showToast, handleClickProjectRow]);

  useEffect(() => {
    if (nav !== 'projects' || !snapshot || !selectedFlowNodeKey) return;
    const project = snapshot.projects.find(p => p.id === projectId);
    if (project && snapshot.workflows[project.id]?.nodes.some(n => n.k === selectedFlowNodeKey)) {
      handleClickProjectRow(project, 'review', selectedFlowNodeKey);
    }
    setSelectedFlowNodeKey(null);
  }, [nav, snapshot, projectId, selectedFlowNodeKey, handleClickProjectRow]);

  const handleSelectWaistNode = useCallback(
    (kind: WaistKind, id: string) => {
      if (waistSel && waistSel.kind === kind && waistSel.id === id) {
        setWaistSel(null);
        closeSheet(false);
        return;
      }
      setWaistSel({ kind, id });
      setImmediateClose(false);
      setSheet({ type: 'waist', kind, id });
    },
    [waistSel, closeSheet],
  );

  const handleSelectProduct = useCallback((product: PlanningProduct, line: PlanningLine) => {
    setSelectedProductId(product.id);
    setImmediateClose(false);
    setSheet({ type: 'product', product, line });
  }, []);

  const handleSelectTechNode = useCallback(
    (kind: TechSelKind, id: string) => {
      if (ttSel && ttSel.kind === kind && ttSel.id === id) {
        setTtSel(null);
        closeSheet(false);
        return;
      }
      setTtSel({ kind, id });
      setImmediateClose(false);
      setSheet({ type: 'tech', kind, id });
    },
    [ttSel, closeSheet],
  );

  const wave3NavCallbacks = useMemo(
    () => ({
      setNav,
      setProjectId,
      setIpdOpsProjectId,
      setRoleFilter,
      setSelectedFlowNodeKey,
      closeSheet,
      handleNavigateToPlm,
      showToast,
    }),
    [setNav, closeSheet, handleNavigateToPlm, showToast],
  );

  const sheetArgs = useMemo<BuildWorkbenchSheetArgs>(
    () => ({
        sheet,
        snapshot,
        planning,
        currentProject,
        currentFlowPackages,
        onScheduled: capabilities.canFreezeBaseline ? () => { closeSheet(true); void refreshSnapshotOnly(); } : undefined,
        setProjectId,
        setRoleFilter,
        setNav,
        setPtLine,
        setPtFamily,
        setWaistSel,
        setTtSel,
        setSelectedProductId,
        setImmediateClose,
        setSheet,
        closeSheet,
        handleNavigateToPlm,
      }),
    [sheet, snapshot, planning, currentProject, currentFlowPackages, setNav, closeSheet, handleNavigateToPlm, capabilities.canFreezeBaseline, refreshSnapshotOnly],
  );

  const updateBadge = useCallback((summary: { openP0P1: number }) => {
    setInsightsBadgeCount(summary.openP0P1);
  }, [setInsightsBadgeCount]);

  if (redirectingAuth || authRequired) {
    return (
      <div className="sw-workbench-root sw-rd-root cry-rd-root" data-theme={shellTheme}>
        <div className="rd-auth-shell">
          <div className="rd-auth-card">
            <h2 className="rd-auth-title">示例产品工作台</h2>
            <p className="rd-auth-desc">
              {redirectingAuth
                ? '正在跳转至登录页面…'
                : '请先登录 NocoBase 账号（支持飞书统一认证）以访问研发项目与 PLM 数据。'}
            </p>
            {authRequired && (
              <a className="cs-btn cs-btn--primary" href={buildSigninRedirectUrl()}>
                前往登录
              </a>
            )}
          </div>
        </div>
      </div>
    );
  }

  const insightsTab = Object.hasOwn(INSIGHTS_SUB_TAB_LABELS, routeQuery.tab ?? '')
    ? routeQuery.tab as InsightsSubTab : 'recommendations';
  const handlePrefetchItem = useCallback(
    (item: Parameters<typeof prefetchSidebarItem>[0]) => {
      void prefetchSidebarItem(item, {
        viewer: viewer ?? undefined,
        userId: effectiveUserId,
        roles: effectiveRoles,
        canViewFinancials: capabilities.canViewBusinessFinancials,
        client: apiClient,
        preload: preloadRoute,
      });
    },
    [viewer, effectiveUserId, effectiveRoles, capabilities.canViewBusinessFinancials, apiClient],
  );

  useEffect(() => {
    if (!apiClient || !accessLoaded) return;
    const priorityPaths = [
      '/rd/biz/overview',
      '/rd/biz/products',
      '/rd/biz/growth',
      '/rd/plan/roadmap',
      ...(capabilities.canViewBusinessFinancials ? ['/rd/plan/portfolio'] : []),
    ];
    let cancelled = false;
    const runWarm = () => {
      if (cancelled) return;
      for (const path of priorityPaths) {
        void prefetchSwrRoute(
          path,
          { userId: effectiveUserId, roles: effectiveRoles },
          apiClient,
          { canViewFinancials: capabilities.canViewBusinessFinancials, signal: viewer?.signal },
        ).catch(() => undefined);
      }
    };
    const timer = window.setTimeout(() => {
      const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
      if (typeof ric === 'function') ric(runWarm, { timeout: 2500 });
      else runWarm();
    }, 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [apiClient, accessLoaded, effectiveUserId, effectiveRoles, capabilities.canViewBusinessFinancials, viewer]);

  const canAccessGovernance = hasRdGovernanceRole(roles);
  const sidebar = (
    <LegacyNavigation
      slot={slot}
      theme={shellTheme}
      inShell={Boolean(sharedShell)}
      activeNav={nav}
      activePlmTab={plmTarget.tab}
      activeGtmSubTab={gtmSubTab}
      activeInsightsSubTab={insightsTab}
      collapsed={inInset ? shellCollapsed : collapsed}
      insightsBadgeCount={insightsBadgeCount}
      onSelectNav={handleSelectNav}
      onSelectPlmTab={handleSelectPlmTab}
      onSelectGtmTab={handleSelectGtmTab}
      onSelectInsightsTab={handleSelectInsightsTab}
      onPrefetchItem={handlePrefetchItem}
      onBrandHome={handleBrandHome}
      onToggleSide={handleToggleSide}
    />
  );

  return <OverlayHostContext.Provider value={overlayHost}>
    <div ref={setRootElement} data-theme={shellTheme} className={`sw-workbench-root sw-rd-root cry-rd-root ${embedded ? 'sw-rd-embedded cry-rd-embedded' : ''}`}>
      <div
        className={`cs-app ${mobileNavOpen && !inInset ? 'is-mobile-nav' : ''}`}
        id="csApp"
        data-collapsed={(inInset ? shellCollapsed : collapsed) ? 'true' : 'false'}
        data-shell-inset={inInset || undefined}
        data-nav-view={nav}
        data-theme={shellTheme}
      >
        {rootElement && !shellNavigation && sidebar}

        <div className="ops-main">
          <WorkbenchPageShell>
            {nav === 'plm' ? (
              <PlmView
                inset={inInset}
                initialTab={plmTarget.tab}
                initialSubTab={plmTarget.subTab}
                initialProductId={plmTarget.productId}
                partSapCode={plmTarget.partSapCode}
                initialEcrNo={routeQuery.ecrId}
                initialRequirementNo={routeQuery.reqNo}
                apiClient={apiClient}
                partDetailOrigin={plmTarget.partDetailOrigin}
                partListScroll={partListScroll}
                onShowParts={handleShowParts}
                onOpenPartDetail={handleOpenPartDetail}
                onBackFromPartDetail={handleBackFromPartDetail}
                scrolled={scrolled}
                drawerOpen={sheet.type === 'plm'}
                onToggleMobileNav={inInset ? undefined : handleToggleMobileNav}
                onTabChange={handlePlmTabSync}
                onToast={showToast}
                onOpenDrawer={handlePlmOpenDrawer}
                onJumpToFlow={handlePlmJumpToFlow}
                onJumpToProductTree={handlePlmJumpToProductTree}
                onOpenCommandPalette={openCommandPalette}
              />
            ) : nav === 'insights' ? (
              <>
                {loadError && <Alert variant="destructive" onRetry={loadData}>项目列表加载失败：{loadError}</Alert>}
                <InsightsView
                  inset={inInset}
                  scrolled={scrolled}
                  apiClient={apiClient}
                  projects={ipdOpsProjectOptions.map(({ projectId, projectName, productLine }) => ({ id: projectId, name: projectName, productLine }))}
                  initialSubTab={insightsTab}
                  navigationInSidebar={inInset}
                  onSubTabChange={handleSelectInsightsTab}
                  onToggleMobileNav={inInset ? undefined : handleToggleMobileNav}
                  onOpenDrawer={handlePlmOpenDrawer}
                  onSummaryChange={updateBadge}
                  onJumpToBom={(sap) => handleNavigateToPlm({ tab: 'bom', productId: sap })}
                  onJumpToFlow={handlePlmJumpToFlow}
                  onJumpToQualityCerts={() => handleNavigateToPlm({ tab: 'quality', subTab: 'certs' })}
                  onToast={showToast}
                  onOpenCommandPalette={openCommandPalette}
                />
              </>
            ) : nav === 'biz-growth' || nav === 'gtm' || nav === 'access' ? (
              <main className="ops-content" id="mainContent">
                {nav === 'biz-growth' || nav === 'gtm' ? (
                  <GtmHubView
                    onToggleMobileNav={inInset ? undefined : handleToggleMobileNav}
                    apiClient={apiClient}
                    activeSubTab={
                      nav === 'biz-growth'
                        ? ((growthTab ?? routeQuery.tab) as GrowthHubTab | undefined)
                        : ((growthTab ?? gtmSubTab) as GrowthHubTab | typeof gtmSubTab | undefined)
                    }
                    navigationInSidebar={false}
                    onGrowthTabChange={handleSelectGrowthTab}
                    productId={routeQuery.productId ?? null}
                    returnPath={routeQuery.from ?? null}
                    canViewBusinessFinancials={capabilities.canViewBusinessFinancials}
                    actorRoles={roles}
                    onBack={routeQuery.from ? () => navigatePath(routeQuery.from!) : undefined}
                    onNavigatePath={navigatePath}
                  />
                ) : capabilities.canManageAccess === true ? (
                  <AccessControlPanel apiClient={apiClient} onToggleMobileNav={inInset ? undefined : handleToggleMobileNav} />
                ) : (
                  <p role="status">仅权限管理员可访问。</p>
                )}
              </main>
            ) : nav === 'mcp' ? (
              <main className="ops-content" id="mainContent">
                <McpSettingsView
                  apiClient={apiClient}
                  onToggleMobileNav={inInset ? undefined : handleToggleMobileNav}
                  onToast={showToast}
                />
              </main>
            ) : nav === 'cbb' ? (
              <CbbShelfView
                inset={inInset}
                scrolled={scrolled}
                onToggleMobileNav={inInset ? undefined : handleToggleMobileNav}
                onOpenDrawer={handlePlmOpenDrawer}
                onJumpToBom={(sap) => handleNavigateToPlm({ tab: 'bom', productId: sap })}
                onToast={showToast}
              />
            ) : nav === 'sunset' || nav === 'escalation' ? (
              <WorkbenchPage
                inset={inInset}
                scrolled={scrolled}
                onToggleMobileNav={inInset ? undefined : handleToggleMobileNav}
                title={nav === 'sunset' ? '退场指挥' : '催办规则'}
              >
                {accessLoading && !accessLoaded ? (
                  <section className="rd-overview-loading" aria-busy="true" aria-label="正在核验治理访问权限">
                    <Skeleton /><Skeleton />
                  </section>
                ) : canAccessGovernance ? (
                  nav === 'sunset' ? (
                    <SunsetCommand key={currentUser?.id ?? userId ?? ''} apiClient={apiClient} />
                  ) : (
                    <div data-governance-escalation-mount="true">
                      <EscalationCenterPanel />
                    </div>
                  )
                ) : (
                  <section className="rd-forbidden-card" role="alert" data-governance-forbidden={nav}>
                    <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>无权限访问（403）</h2>
                    <p style={{ margin: 0, fontSize: 13.5, color: 'var(--muted-foreground)' }}>
                      「{nav === 'sunset' ? '退场指挥' : '催办规则'}」仅向管理员与 PMO 角色开放，当前账号无访问权限。
                    </p>
                    <div>
                      <Button
                        variant="outline"
                        data-governance-return="true"
                        onClick={() => {
                          if (typeof window !== 'undefined' && /^\/rd(?:\/|$)/i.test(window.location.pathname)) {
                            window.history.pushState(window.history.state, '', '/rd/biz/overview');
                            window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
                          } else {
                            handleSelectNav('biz-overview');
                          }
                        }}
                      >
                        返回产品工作台
                      </Button>
                    </div>
                  </section>
                )}
              </WorkbenchPage>
            ) : nav === 'overview' ? (
              <OverviewView onToggleMobileNav={inInset ? undefined : handleToggleMobileNav} onBack={handleBackFromOverview} />
            ) : nav === 'projects' && projectDetailId ? (
              loadError && !snapshot ? (
                <Alert variant="destructive" onRetry={loadData}>项目加载失败：{loadError}</Alert>
              ) : snapshot ? (
                <ProjectDetailPage
                  key={projectDetailId}
                  projectId={projectDetailId}
                  snapshot={snapshot}
                  apiClient={apiClient}
                  currentUser={currentUser ?? (userId ? { id: userId, isAdmin: false } : null)}
                  canWrite={capabilities.canWriteWorkbench}
                  initialTab={routeQuery.tab as ProjectDetailTabAlias | undefined}
                  initialNodeKey={detailTarget?.id === projectDetailId ? detailTarget.nodeKey : undefined}
                  initialAi={detailTarget?.id === projectDetailId && detailTarget.ai}
                  onBack={() => {
                    setDetailTarget(undefined);
                    closeProjectDetail();
                  }}
                  onSwitchProject={(nextId) => {
                    setProjectId(nextId);
                    setDetailTarget(undefined);
                    openProjectDetail(nextId);
                  }}
                  onNavigateToPlm={handleNavigateToPlm}
                  onDataChanged={refreshSnapshotOnly}
                  onToast={showToast}
                />
              ) : (
                <section className="rd-overview-loading" aria-busy="true" aria-label="正在加载项目详情">
                  <Skeleton /><Skeleton /><Skeleton />
                </section>
              )
            ) : (
              <DomainPage
                onOpenCreateProject={capabilities.canWriteWorkbench ? () => setCreateWizardOpen(true) : undefined}
                inset={inInset}
                nav={nav}
                scrolled={scrolled}
                onToggleMobileNav={inInset ? undefined : handleToggleMobileNav}
                richProjects={richProjects}
                currentProject={currentProject}
                currentWorkflow={currentWorkflow}
                roleFilter={roleFilter}
                flowMode={flowMode}
                refreshingProject={refreshingProject}
                onChangeProject={(id) => {
                  setProjectId(id);
                  setRoleFilter('ALL');
                  closeSheet(true);
                }}
                onRefreshProject={() => void refreshCurrentProject(currentProject)}
                onChangeRoleFilter={setRoleFilter}
                onChangeFlowMode={setFlowMode}
                hasWaistSel={Boolean(waistSel)}
                onClearWaist={() => {
                  setWaistSel(null);
                  closeSheet(true);
                }}
                planning={planning}
                ptLine={ptLine}
                ptFamily={ptFamily}
                ptQuery={ptQuery}
                onChangePtLine={(lineCode) => {
                  setPtLine(lineCode);
                  setPtFamily('ALL');
                  closeSheet(true);
                }}
                onChangePtFamily={setPtFamily}
                onChangePtQuery={setPtQuery}
                ttStatus={ttStatus}
                onChangeTtStatus={(st) => {
                  setTtStatus(st);
                  setTtSel(null);
                  closeSheet(true);
                }}
                allProjects={snapshot?.projects ?? []}
                ipdOpsProjectId={ipdOpsProjectId}
                onChangeIpdOpsProjectId={setIpdOpsProjectId}
                onOpenCommandPalette={openCommandPalette}
              >
                <WorkbenchMainContent
                  initialTaskCode={nav === 'tasks' ? routeQuery.taskCode : undefined}
                  nav={nav}
                  apiClient={apiClient}
                  loadError={loadError}
                  snapshot={snapshot}
                  planning={planning}
                  onRetryLoad={() => void loadData()}
                  onWorkboxNavigate={(target) => navigateFromWorkboxTarget(target, wave3NavCallbacks)}
                  projTab={projTab}
                  rmLevel={rmLevel}
                  ovTpl={ovTpl}
                  ovShowTest={ovShowTest}
                  projectListFilters={projectListFilters}
                  onProjectListFiltersChange={setProjectListFilters}
                  onChangeProjTab={(tab) => {
                    setProjTab(tab);
                    closeSheet(true);
                  }}
                  onChangeRmLevel={setRmLevel}
                  onChangeOvTpl={setOvTpl}
                  onChangeOvShowTest={setOvShowTest}
                  onClickProjectRow={handleClickProjectRow}
                  canWrite={capabilities.canWriteWorkbench}
                  canViewBusinessFinancials={capabilities.canViewBusinessFinancials}
                  productDetailId={productDetailId}
                  routeQuery={routeQuery}
                  onNavigateProduct={(id, tab) => openProductDetail(String(id), tab)}
                  onCloseProductDetail={closeProductDetail}
                  onNavigateGrowth={(pid, tab) =>
                    navigateGrowth(
                      pid,
                      tab,
                      productDetailId ? `/rd/biz/products/${encodeURIComponent(productDetailId)}` : undefined,
                    )
                  }
                  onOpenProject={openProjectDetail}
                  onNavigatePath={navigatePath}
                  onNavigateToPlm={handleNavigateToPlm}
                  onOpenPlmDrawer={handlePlmOpenDrawer}
                  onToast={showToast}
                  ipdOpsProjectId={ipdOpsProjectId}
                  ipdOpsProjectOptions={ipdOpsProjectOptions}
                  currentUser={currentUser ?? (userId ? { id: userId, isAdmin: false } : null)}
                  onOpenProjectReview={handleOpenProjectReview}
                  waistSel={waistSel}
                  onSelectWaistNode={handleSelectWaistNode}
                  ptLine={ptLine}
                  ptFamily={ptFamily}
                  ptQuery={ptQuery}
                  selectedProductId={selectedProductId}
                  onSelectProduct={handleSelectProduct}
                  ttStatus={ttStatus}
                  ttSel={ttSel}
                  onSelectTechNode={handleSelectTechNode}
                />
              </DomainPage>
            )}
          </WorkbenchPageShell>
        </div>

        <WorkbenchOverlays
          nav={nav}
          apiClient={apiClient}
          sheetArgs={sheetArgs}
          immediateClose={immediateClose}
          onRequestCloseSheet={() => {
            if (sheet.type === 'waist') setWaistSel(null);
            if (sheet.type === 'tech') setTtSel(null);
            closeSheet(false);
          }}
          createWizardOpen={createWizardOpen && capabilities.canWriteWorkbench}
          planningProductOptions={planningProductOptions}
          onCloseCreateWizard={() => setCreateWizardOpen(false)}
          onProjectCreated={(workItemId, name) => {
            setCreateWizardOpen(false);
            setProjectId(workItemId);
            setProjTab('list');
            showToast(`已创建原生 IPD 项目「${name}」`);
            void refreshSnapshotOnly();
          }}
          onFlowDataChanged={refreshSnapshotOnly}
          onToast={showToast}
          enableCommandPalette={enableCommandPalette}
          commandPaletteOpen={commandPaletteOpen}
          onCommandPaletteOpenChange={setCommandPaletteOpen}
          onSelectCommandItem={(item) => navigateFromCommandPaletteItem(item, wave3NavCallbacks)}
          toasterId={toasterId} theme={shellTheme}
        />
        <div ref={setOverlayHost} className="rd-overlay-host" />
      </div>
    </div>
  </OverlayHostContext.Provider>;
}
