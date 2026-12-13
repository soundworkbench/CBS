import { toast, WorkbenchPageShell, Alert } from '@soundworkbench/workbench-kit/patterns';
import { canceled, errorText } from '../api/feedback';
import { confirmedViewer, ViewerContext, useShellViewer } from '../viewer';
import { OverlayHostContext } from '../ui/Overlay';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAPIClient, useCurrentUserContext } from '@nocobase/client';
import type { PlanningLine, PlanningProduct, RdProject, RoadmapItem } from '../../shared/types';
import { AccessControlProvider, useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { GTM_WRITE_ROLES } from '../../shared/gtm';
import { injectAllWorkbenchApiClients } from '../api/injectAllApiClients';
import { useNocoBaseIpdAuth } from '../ipd/useNocoBaseIpdAuth';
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
import { INSIGHTS_SUB_TAB_LABELS, type InsightsSubTab } from './insightNavigation';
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

const panels = {
  ...mainPanels, access: AccessControlPanel, gtm: GtmHubView, plm: PlmView,
  overview: OverviewView, cbb: CbbShelfView, insights: InsightsView,
};

export function preloadRoute(path: string) {
  const route = readInitialRoute(undefined, { pathname: path, hash: '' });
  const panel = panels[route.nav].preload();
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
  const { capabilities, roles, userId } = useWorkbenchCapabilities();
  const injectedApiRef = useRef<unknown>(undefined);
  if (apiClient && injectedApiRef.current !== apiClient) {
    injectedApiRef.current = apiClient;
    injectAllWorkbenchApiClients(apiClient);
  }
  useNocoBaseIpdAuth(apiClient);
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
  const [ovLine, setOvLine] = useState<string>('ALL');
  const [ovTpl, setOvTpl] = useState<'PDP' | 'ALL'>('PDP');
  const [ovStatus, setOvStatus] = useState<'open' | 'done'>('open');
  const [ovShowTest, setOvShowTest] = useState<boolean>(false);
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
    projTab,
    setProjTab,
    flowMode,
    setFlowMode,
    collapsed,
    mobileNavOpen,
    setMobileNavOpen,
    scrolled,
    isMobileCompact,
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
      if (nav === 'tasks' || nav === 'issues') setIpdOpsProjectId(routeQuery.projectId);
    }
    if (nav === 'flow' && routeQuery.node) setSelectedFlowNodeKey(routeQuery.node);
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
    () => (snapshot?.projects ?? []).map((p) => ({ projectId: p.id, projectName: p.n })),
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
  const selectedFlowFallbackNode = useMemo(
    () => (currentWorkflow && selectedFlowNodeKey ? currentWorkflow.nodes.find((n) => n.k === selectedFlowNodeKey) ?? null : null),
    [currentWorkflow, selectedFlowNodeKey],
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

  const handlePlmJumpToFlow = useCallback(
    (pid: string) => {
      setProjectId(pid);
      setRoleFilter('ALL');
      setNav('flow');
      closeSheet(true);
    },
    [closeSheet, setNav],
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

  const handleSelectRoadmapItem = useCallback(
    (item: RoadmapItem) => {
      if (sheet.type === 'roadmap' && sheet.item.id === item.id) {
        closeSheet(false);
        return;
      }
      setImmediateClose(false);
      setSheet({ type: 'roadmap', item });
    },
    [sheet, closeSheet],
  );

  const handleClickProjectRow = useCallback(
    (proj: RdProject) => {
      if (proj.hasWf || snapshot?.workflows[proj.id]) {
        setProjectId(proj.id);
        setRoleFilter('ALL');
        setNav('flow');
        closeSheet(true);
        return;
      }
      const rm = snapshot?.roadmap.find((r) => r.id === proj.id);
      if (rm) {
        setImmediateClose(false);
        setSheet({ type: 'roadmap', item: rm });
      } else {
        showToast('该项目暂未拉取完整流程快照，点击刷新或等待 15 分钟同步后可展开');
      }
    },
    [snapshot, closeSheet, setNav, showToast],
  );

  const openedProject = useRef<string | undefined>(undefined);
  useEffect(() => {
    const projectId = routeQuery.project;
    if (!projectId) {
      openedProject.current = undefined;
      return;
    }
    if (nav !== 'projects' || !snapshot || openedProject.current === projectId) return;
    const project = snapshot.projects.find((item) => item.id === projectId);
    const roadmapItem = snapshot.roadmap.find((item) => item.id === projectId);
    openedProject.current = projectId;
    if (project?.tst || (!project && !roadmapItem)) {
      showToast('未找到可查看的研发项目');
      return;
    }
    if (project && !roadmapItem) {
      const days = Math.ceil((Date.parse(project.rel ?? '') - Date.parse(snapshot.today)) / 86_400_000);
      const doing = project.activeTasks ?? (snapshot.workflows[projectId]?.nodes ?? []).filter((node) => node.s === 'doing').map((node) => node.n);
      setImmediateClose(false);
      setSheet({
        type: 'roadmap',
        item: { ...project, sn: project.n, pvt: null, dvt: null, dlv: null, doing, left: Number.isFinite(days) ? days : null },
      });
      return;
    }
    if (roadmapItem) {
      setImmediateClose(false);
      setSheet({ type: 'roadmap', item: roadmapItem });
    }
  }, [nav, routeQuery.project, snapshot, showToast]);

  const handleSelectFlowPkg = useCallback(
    (pkg: ActivityPackage, _pkgById: Record<string, ActivityPackage>, focusKey: string | null, project = currentProject) => {
      if (!project) return;
      const switching = project.id !== currentProject?.id;
      if (switching) {
        setProjectId(project.id);
        setRoleFilter('ALL');
      }
      const isNativeProject = project.source === 'native' || project.id.startsWith('NAT-');
      if (!isNativeProject) {
        setSelectedFlowNodeKey(null);
        setImmediateClose(false);
        setSheet((prev) =>
          prev.type === 'pkg' &&
          prev.projectId === project.id &&
          prev.pkgId === pkg.id &&
          prev.focusKey === focusKey
            ? { type: 'none' }
            : { type: 'pkg', projectId: project.id, pkgId: pkg.id, focusKey },
        );
        return;
      }
      const targetNodeKey = focusKey ?? pkg.nodes[0]?.k ?? null;
      if (!targetNodeKey) return;
      setSheet({ type: 'none' });
      setSelectedFlowNodeKey((prev) => (!switching && prev === targetNodeKey ? null : targetNodeKey));
    },
    [currentProject],
  );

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
            <h2 className="rd-auth-title">示例研发工作台</h2>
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

  const selectedRmId = sheet.type === 'roadmap' ? sheet.item.id : null;
  const selectedPkgId =
    sheet.type === 'pkg'
      ? sheet.pkgId
      : selectedFlowNodeKey
        ? (currentFlowPackages.pkgList.find((p) => p.nodes.some((n) => n.k === selectedFlowNodeKey))?.id ?? null)
        : null;

  const insightsTab = Object.hasOwn(INSIGHTS_SUB_TAB_LABELS, routeQuery.tab ?? '')
    ? routeQuery.tab as InsightsSubTab : 'issues';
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
                  projects={ipdOpsProjectOptions.map(({ projectId, projectName }) => ({ id: projectId, name: projectName }))}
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
            ) : nav === 'gtm' || nav === 'access' ? (
              <main className="ops-content" id="mainContent">
                {nav === 'gtm' ? (
                  <GtmHubView
                    onToggleMobileNav={inInset ? undefined : handleToggleMobileNav}
                    apiClient={apiClient}
                    activeSubTab={gtmSubTab}
                    navigationInSidebar
                    onSubTabChange={handleSelectGtmTab}
                    canWrite={GTM_WRITE_ROLES.some((role) => roles.includes(role))}
                  />
                ) : capabilities.canManageAccess === true ? (
                  <AccessControlPanel apiClient={apiClient} onToggleMobileNav={inInset ? undefined : handleToggleMobileNav} />
                ) : (
                  <p role="status">仅权限管理员可访问。</p>
                )}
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
            ) : nav === 'overview' ? (
              <OverviewView onToggleMobileNav={inInset ? undefined : handleToggleMobileNav} />
            ) : (
              <DomainPage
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
                  ovLine={ovLine}
                  ovTpl={ovTpl}
                  ovStatus={ovStatus}
                  ovShowTest={ovShowTest}
                  isMobileCompact={isMobileCompact}
                  selectedRmId={selectedRmId}
                  onChangeProjTab={(tab) => {
                    setProjTab(tab);
                    closeSheet(true);
                  }}
                  onChangeRmLevel={setRmLevel}
                  onSelectRoadmapItem={handleSelectRoadmapItem}
                  onChangeOvTpl={setOvTpl}
                  onChangeOvStatus={setOvStatus}
                  onChangeOvLine={setOvLine}
                  onChangeOvShowTest={setOvShowTest}
                  onClickProjectRow={handleClickProjectRow}
                  onOpenCreateProject={capabilities.canWriteWorkbench ? () => setCreateWizardOpen(true) : undefined}
                  currentProject={currentProject}
                  currentWorkflow={currentWorkflow}
                  flowMode={flowMode}
                  roleFilter={roleFilter}
                  selectedPkgId={selectedPkgId}
                  onSelectFlowPkg={handleSelectFlowPkg}
                  onToast={showToast}
                  ipdOpsProjectId={ipdOpsProjectId}
                  ipdOpsProjectOptions={ipdOpsProjectOptions}
                  currentUser={currentUser ?? (userId ? { id: userId, isAdmin: false } : null)}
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
          currentProject={currentProject}
          selectedFlowNodeKey={selectedFlowNodeKey}
          selectedFlowFallbackNode={selectedFlowFallbackNode}
          onCloseFlowNodeDrawer={() => setSelectedFlowNodeKey(null)}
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
