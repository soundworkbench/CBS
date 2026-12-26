import type { OpenProject, ProjectTab } from './projectModel';
import { Alert, Skeleton } from '@soundworkbench/workbench-kit/patterns';
import React from 'react';
import type { APIClientLike } from '@nocobase/client';
import type { CommandSearchItem } from '../../shared/power-ux/index';
import type {
  PlanningBundleResponse,
  PlanningLine,
  PlanningProduct,
  RdSnapshotResponse,
} from '../../shared/types';
import type { WorkboxNavigateTarget } from '../../shared/workbox/index';
import type {
  TechSelection,
  TechSelKind,
  WaistKind,
  WaistSelection,
} from '../lib/ipd';
import type { PlmTabKey } from '../plm/PlmView';
import type { PlmDrawerPayload } from '../plm/PlmDetailContent';
import type { ProductDetailTabKey } from '../product-hub/ProductDetailPage';
import type { EngPrototypesTabKey } from '../engineering-ext/EngPrototypesView';
import type { EngCertsTabKey } from '../engineering-ext/EngCertsView';
import type { EngReuseTabKey } from '../engineering-ext/EngReuseView';
import { VALID_NAVS, type WorkbenchCurrentUser } from './useWorkbenchRouter';
import type { ProjectsListFilterState } from './ProjectsView';
import type { NavKey } from './Sidebar';
import { deferPanel } from '../deferPanel';

const BizOverviewView = deferPanel(() => import('../product-cockpit/productCockpitBundle').then(m => m.BizOverviewView));
const ProductsDirectoryView = deferPanel(() => import('../product-hub/productHubBundle').then(m => m.ProductsDirectoryView));
const ProductDetailPage = deferPanel(() => import('../product-hub/productHubBundle').then(m => m.ProductDetailPage));
const PlanRoadmapView = deferPanel(() => import('../product-hub/productHubBundle').then(m => m.PlanRoadmapView));
const PlanBusinessCaseView = deferPanel(() => import('../product-hub/productHubBundle').then(m => m.PlanBusinessCaseView));
const PlanPortfolioView = deferPanel(() => import('../product-hub/productHubBundle').then(m => m.PlanPortfolioView));
const EngPrototypesView = deferPanel(() => import('../engineering-ext/engineeringExtBundle').then(m => m.EngPrototypesView));
const EngCertsView = deferPanel(() => import('../engineering-ext/engineeringExtBundle').then(m => m.EngCertsView));
const EngReuseView = deferPanel(() => import('../engineering-ext/engineeringExtBundle').then(m => m.EngReuseView));
const TasksWbsView = deferPanel(() => import('../ipd-ops/index').then(m => m.TasksWbsView));
const TimesheetView = deferPanel(() => import('../ipd-ops/index').then(m => m.TimesheetView));
const UnifiedIssuesView = deferPanel(() => import('../ipd-ops/index').then(m => m.UnifiedIssuesView));
const RequirementsView = deferPanel(() => import('../ipd-ops/ipdWave2bBundle').then(m => m.RequirementsView));
const RisksView = deferPanel(() => import('../ipd-ops/ipdWave2bBundle').then(m => m.RisksView));
const ScheduleView = deferPanel(() => import('../ipd-ops/ipdWave2bBundle').then(m => m.ScheduleView));
const ReviewsView = deferPanel(() => import('../ipd-ops/ipdWave2bBundle').then(m => m.ReviewsView));
const PlanChangesPage = deferPanel(() => import('../ipd-ops/ipdWave2bBundle').then(m => m.PlanChangesPage));
const TestMgmtView = deferPanel(() => import('../test-mgmt/testMgmtBundle').then(m => m.TestMgmtView));
const WorkboxView = deferPanel(() => import('../workbox/index').then(m => m.WorkboxView));
const PlanningDomainContainer = deferPanel(() => import('./PlanningDomainContainer').then(m => m.PlanningDomainContainer));
const PreResearchWorkspace = deferPanel(() => import('./PlanningDomainContainer').then(m => m.PreResearchWorkspace));
const ProductTreeView = deferPanel(() => import('./ProductTreeView').then(m => m.ProductTreeView));
const ProjectsView = deferPanel(() => import('./ProjectsView').then(m => m.ProjectsView));
const ProjectMeetingsView = deferPanel(() => import('./ProjectsView').then(m => m.ProjectMeetingsView));
const RdDashboardPage = deferPanel(() => import('./ProjectsView').then(m => m.RdDashboardPage));
const TechTreeView = deferPanel(() => import('./TechTreeView').then(m => m.TechTreeView));

export const mainPanels = {
  'biz-overview': BizOverviewView,
  'biz-products': ProductsDirectoryView,
  'plan-roadmap': PlanRoadmapView,
  'plan-business-case': PlanBusinessCaseView,
  'plan-portfolio': PlanPortfolioView,
  'plan-pre-research': PreResearchWorkspace,
  'eng-prototypes': EngPrototypesView,
  'eng-certs': EngCertsView,
  'eng-reuse': EngReuseView,
  tasks: TasksWbsView,
  requirements: RequirementsView,
  risks: RisksView,
  issues: UnifiedIssuesView,
  tests: TestMgmtView,
  timesheet: TimesheetView,
  schedule: ScheduleView,
  reviews: ReviewsView,
  'plan-changes': PlanChangesPage,
  workbox: WorkboxView,
  flow: ProjectsView,
  waist: PlanningDomainContainer,
  ptree: ProductTreeView,
  'rd-dashboard': RdDashboardPage,
  projects: ProjectsView,
  weekly: ProjectMeetingsView,
  ttree: TechTreeView,
};

export interface Wave3NavCallbacks {
  setNav: (nav: NavKey) => void;
  setProjectId: (id: string) => void;
  setIpdOpsProjectId: (id: string) => void;
  setRoleFilter: (role: string) => void;
  setSelectedFlowNodeKey: (nodeKey: string | null) => void;
  closeSheet: (immediate?: boolean) => void;
  handleNavigateToPlm: (target: {
    productId?: string;
    tab?: PlmTabKey | string;
    subTab?: string;
  }) => void;
  showToast: (msg: string) => void;
}

export function navigateFromWorkboxTarget(
  target: WorkboxNavigateTarget,
  cb: Wave3NavCallbacks,
): void {
  cb.closeSheet(true);
  switch (target.kind) {
    case 'project':
      if (target.projectId || target.refId) {
        cb.setProjectId(target.projectId || target.refId);
      }
      cb.setNav('projects');
      return;
    case 'ipd_task':
      if (target.projectId) cb.setIpdOpsProjectId(target.projectId);
      cb.setNav('tasks');
      return;
    case 'ipd_issue':
      if (target.projectId) cb.setIpdOpsProjectId(target.projectId);
      cb.setNav('issues');
      return;
    case 'ipd_node':
    case 'deliverable':
      if (target.projectId) cb.setProjectId(target.projectId);
      cb.setRoleFilter('ALL');
      cb.setNav('projects');
      if (target.nodeKey) cb.setSelectedFlowNodeKey(target.nodeKey);
      return;
    case 'plm_ecr':
      cb.handleNavigateToPlm({ tab: 'ecn', subTab: 'ecr' });
      return;
    case 'plm_ecn':
      cb.handleNavigateToPlm({ tab: 'ecn', subTab: 'ecn' });
      return;
    case 'drawing_pkg':
      cb.handleNavigateToPlm({ tab: 'cad', subTab: 'drawing_packages' });
      return;
    default:
      cb.setNav('projects');
  }
}

export function navigateFromCommandPaletteItem(
  item: CommandSearchItem,
  cb: Wave3NavCallbacks,
): void {
  cb.closeSheet(true);
  if (item.group === 'parts') {
    const sap = String(item.code || item.entityId || '').trim();
    cb.handleNavigateToPlm({ tab: 'parts', productId: sap || undefined });
    return;
  }
  if (item.group === 'projects') {
    const pid = String(item.entityId || item.code || '').trim();
    if (pid) cb.setProjectId(pid);
    cb.setNav('projects');
    return;
  }
  if (item.group === 'tasks') {
    cb.setNav('tasks');
    return;
  }
  if (item.group === 'issues') {
    cb.setNav('issues');
    return;
  }
  if (item.navKey === 'plm') {
    cb.handleNavigateToPlm({ tab: item.plmTab || 'bom' });
    return;
  }
  if (item.navKey && VALID_NAVS.includes(item.navKey as NavKey)) {
    cb.setNav(item.navKey as NavKey);
    if (item.actionKey === 'create:task') {
      cb.showToast('已跳转至研发任务，可点击右上角「+ 新建任务」创建');
    } else if (item.actionKey === 'create:issue') {
      cb.showToast('已跳转至问题与缺陷，可点击右上角「+ 登记问题」创建');
    }
  }
}

export interface WorkbenchMainContentProps {
  initialTaskCode?: string;
  nav: NavKey;
  apiClient: APIClientLike | null;
  loadError: string | null;
  snapshot: RdSnapshotResponse | null;
  planning: PlanningBundleResponse | null;
  onRetryLoad: () => void;
  // Workbox
  onWorkboxNavigate: (target: WorkboxNavigateTarget) => void;
  // Projects
  projTab: ProjectTab;
  rmLevel: 'ALL' | '公司级' | '部门级';
  ovTpl: 'PDP' | 'ALL';
  ovShowTest: boolean;
  projectListFilters?: ProjectsListFilterState;
  onProjectListFiltersChange?: (next: ProjectsListFilterState) => void;
  onChangeProjTab: (tab: ProjectTab) => void;
  onChangeRmLevel: (level: 'ALL' | '公司级' | '部门级') => void;
  onChangeOvTpl: (tpl: 'PDP' | 'ALL') => void;
  onChangeOvShowTest: (show: boolean) => void;
  onClickProjectRow: OpenProject;
  onWeeklySaved?: () => void;
  onOpenCreateProject?: () => void;
  // IPD Ops
  canWrite?: boolean;
  canViewBusinessFinancials?: boolean;
  preResearchAllowed?: boolean;
  preResearchAccessLoading?: boolean;
  preResearchTopicKey?: string;
  preResearchDocKey?: string;
  onOpenPreResearchTopic?: (topicKey: string) => void;
  onOpenPreResearchDoc?: (docKey: string) => void;
  onClosePreResearchDetail?: () => void;
  productDetailId?: string;
  routeQuery?: Record<string, string>;
  onInsightsSummaryChange?: (summary: { openP0P1: number }) => void;
  onNavigateProduct?: (productId: string | number, tab?: string) => void;
  onCloseProductDetail?: () => void;
  onNavigateGrowth?: (productId?: string | number, tab?: string) => void;
  onOpenProject?: (workItemId: string) => void;
  onNavigatePath?: (path: string) => void;
  onNavigateToPlm?: (target: { productId?: string; tab?: PlmTabKey | string; subTab?: string }) => void;
  onOpenPlmDrawer?: (payload: PlmDrawerPayload | null, immediate?: boolean) => void;
  onToast?: (msg: string) => void;
  ipdOpsProjectId: string;
  ipdOpsProjectOptions: Array<{ projectId: string; projectName: string; productLine?: string }>;
  currentUser: WorkbenchCurrentUser | null;
  onOpenProjectReview?: (projectId: string, nodeKey?: string) => void;
  // Planning
  waistSel: WaistSelection | null;
  onSelectWaistNode: (kind: WaistKind, id: string) => void;
  ptLine: string;
  ptFamily: string;
  ptQuery: string;
  selectedProductId: string | null;
  onSelectProduct: (product: PlanningProduct, line: PlanningLine) => void;
  ttStatus: string;
  ttSel: TechSelection | null;
  onSelectTechNode: (kind: TechSelKind, id: string) => void;
}

export function WorkbenchMainContent(props: WorkbenchMainContentProps) {
  const { loadError, onRetryLoad, nav } = props;
  // Direct links have no prior shell hover. Start the panel alongside its
  // snapshot so a cold entry does not wait for a second Suspense round trip.
  React.useLayoutEffect(() => {
    if (nav === 'projects' || nav === 'weekly' || nav === 'flow' || nav === 'biz-overview') {
      void mainPanels[nav].preload().catch(() => {});
    }
  }, [nav]);
  const panel = renderPanel(props);
  return <>
    {loadError && <Alert variant="destructive" onRetry={onRetryLoad}>数据加载失败：{loadError}</Alert>}
    {panel}
  </>;
}

function renderPanel(props: WorkbenchMainContentProps) {
  const {
    nav,
    apiClient,
    snapshot,
    planning,
    onWorkboxNavigate,
    projTab,
    rmLevel,
    ovTpl,
    ovShowTest,
    onChangeProjTab,
    onChangeRmLevel,
    onChangeOvTpl,
    onChangeOvShowTest,
    onClickProjectRow,
    onOpenCreateProject,
    ipdOpsProjectId,
    ipdOpsProjectOptions,
    currentUser,
    waistSel,
    onSelectWaistNode,
    ptLine,
    ptFamily,
    ptQuery,
    selectedProductId,
    onSelectProduct,
    ttStatus,
    ttSel,
    onSelectTechNode,
  } = props;

  if (nav === 'biz-overview') {
    return (
      <BizOverviewView
        canViewBusinessFinancials={props.canViewBusinessFinancials === true}
        canWrite={props.canWrite}
        onNavigateProduct={(id) => props.onNavigateProduct?.(id)}
        onNavigateGrowth={props.onNavigateGrowth}
        onNavigatePath={props.onNavigatePath}
      />
    );
  }

  if (nav === 'biz-products') {
    if (props.productDetailId) {
      return (
        <ProductDetailPage
          key={props.productDetailId}
          productId={props.productDetailId}
          apiClient={apiClient}
          initialTab={props.routeQuery?.tab as ProductDetailTabKey | undefined}
          canWrite={props.canWrite}
          canViewBusinessFinancials={props.canViewBusinessFinancials === true}
          onBack={() => props.onCloseProductDetail?.()}
          onOpenProject={props.onOpenProject}
          onNavigatePlmBom={(target) =>
            props.onNavigateToPlm?.({
              tab: 'bom',
              productId: target.material ?? target.bomKey ?? undefined,
            })
          }
          onNavigateGrowth={(pid, section) => props.onNavigateGrowth?.(pid, section)}
          onToast={props.onToast}
        />
      );
    }
    return (
      <ProductsDirectoryView
        initialViewMode={props.routeQuery?.tab === 'issues' ? 'issues' : 'list'}
        reconciliation={{
          onSummaryChange: props.onInsightsSummaryChange,
          onOpenDrawer: (payload, immediate) => props.onOpenPlmDrawer?.(payload, immediate),
          onJumpToBom: sap => props.onNavigateToPlm?.({ tab: 'bom', productId: sap }),
          onJumpToFlow: props.onOpenProject,
          onJumpToQualityCerts: () => props.onNavigateToPlm?.({ tab: 'quality', subTab: 'certs' }),
        }}
        apiClient={apiClient}
        canWrite={props.canWrite}
        onOpenProduct={(id) => props.onNavigateProduct?.(id)}
        onOpenProject={props.onOpenProject}
        onToast={props.onToast}
      />
    );
  }

  if (nav === 'plan-roadmap') {
    return (
      <PlanRoadmapView
        apiClient={apiClient}
        onOpenProduct={(id) => props.onNavigateProduct?.(id)}
        onToast={props.onToast}
      />
    );
  }

  if (nav === 'plan-business-case') {
    return (
      <PlanBusinessCaseView
        onOpenProjectReview={props.onOpenProjectReview}
        apiClient={apiClient}
        canViewBusinessFinancials={props.canViewBusinessFinancials === true}
        onToast={props.onToast}
      />
    );
  }

  if (nav === 'plan-portfolio') {
    return (
      <PlanPortfolioView
        apiClient={apiClient}
        canViewBusinessFinancials={props.canViewBusinessFinancials === true}
        onOpenProduct={(id) => props.onNavigateProduct?.(id)}
      />
    );
  }

  if (nav === 'plan-pre-research') {
    return (
      <PreResearchWorkspace
        apiClient={apiClient}
        accessAllowed={props.preResearchAllowed}
        accessLoading={props.preResearchAccessLoading}
        topicKey={props.preResearchTopicKey}
        docKey={props.preResearchDocKey}
        onNavigateTopic={props.onOpenPreResearchTopic}
        onNavigateDoc={props.onOpenPreResearchDoc}
        onNavigateHome={() => props.onClosePreResearchDetail?.()}
      />
    );
  }

  if (nav === 'eng-prototypes') {
    return (
      <EngPrototypesView
        apiClient={apiClient}
        initialTab={props.routeQuery?.tab as EngPrototypesTabKey | undefined}
        defaultProductSapCode={props.routeQuery?.productId}
        projectOptions={ipdOpsProjectOptions.map(({ projectId, projectName }, idx) => ({
          id: Number.isFinite(Number(projectId)) ? Number(projectId) : idx + 1,
          work_item_id: projectId,
          name: projectName,
        }))}
        onToast={props.onToast}
      />
    );
  }

  if (nav === 'eng-certs') {
    return (
      <EngCertsView
        apiClient={apiClient}
        readOnly={props.canWrite === false}
        initialTab={props.routeQuery?.tab as EngCertsTabKey | undefined}
        defaultMaterial={props.routeQuery?.productId}
        initialRequirementNo={props.routeQuery?.reqNo}
        onOpenDrawer={(payload) => props.onOpenPlmDrawer?.(payload)}
        onNavigateToPlm={props.onNavigateToPlm}
        onToast={props.onToast}
      />
    );
  }

  if (nav === 'eng-reuse') {
    return (
      <EngReuseView
        apiClient={apiClient}
        initialTab={props.routeQuery?.tab as EngReuseTabKey | undefined}
        initialProductSapCode={props.routeQuery?.productId}
        onOpenDrawer={props.onOpenPlmDrawer}
        onJumpToBom={(sap) => props.onNavigateToPlm?.({ tab: 'bom', productId: sap })}
        onNavigateToPlm={props.onNavigateToPlm}
        onToast={props.onToast}
      />
    );
  }

  if (nav === 'workbox') {
    return (
      <div data-workbox-mount="true">
        <WorkboxView apiClient={apiClient} onNavigate={onWorkboxNavigate} />
      </div>
    );
  }

  const loading = props.loadError ? null : (
    <section className="rd-overview-loading" aria-busy="true" aria-label="正在同步研发数据">
      <Skeleton /><Skeleton /><Skeleton />
    </section>
  );

  if (nav === 'rd-dashboard') {
    return <RdDashboardPage onOpenProject={props.onOpenProject} />;
  }

  if (nav === 'weekly') {
    if (!snapshot) return loading;
    return (
      <ProjectMeetingsView
        canWrite={props.canWrite}
        onWeeklySaved={props.onWeeklySaved}
        onOpenProject={props.onOpenProject}
        today={snapshot.today}
        workflows={snapshot.workflows}
        roadmap={snapshot.roadmap}
        projects={snapshot.projects}
        rmLevel={rmLevel}
        ovTpl={ovTpl}
        ovShowTest={ovShowTest}
        listFilters={props.projectListFilters}
        onListFiltersChange={props.onProjectListFiltersChange}
        onChangeRmLevel={onChangeRmLevel}
        onChangeOvTpl={onChangeOvTpl}
        onChangeOvShowTest={onChangeOvShowTest}
        onClickProjectRow={onClickProjectRow}
      />
    );
  }

  if (nav === 'projects' || nav === 'flow') {
    if (!snapshot) return loading;
    return (
      <ProjectsView
        canWrite={props.canWrite} onWeeklySaved={props.onWeeklySaved}
        today={snapshot.today}
        workflows={snapshot.workflows}
        roadmap={snapshot.roadmap}
        projects={snapshot.projects}
        projTab={projTab}
        rmLevel={rmLevel}
        ovTpl={ovTpl}
        ovShowTest={ovShowTest}
        listFilters={props.projectListFilters}
        onListFiltersChange={props.onProjectListFiltersChange}
        onChangeProjTab={onChangeProjTab}
        onChangeRmLevel={onChangeRmLevel}
        onChangeOvTpl={onChangeOvTpl}
        onChangeOvShowTest={onChangeOvShowTest}
        onClickProjectRow={onClickProjectRow}
        onOpenCreateProject={onOpenCreateProject}
      />
    );
  }

  if (nav === 'tasks') {
    return (
      <TasksWbsView
        readOnly={props.canWrite === false}
        initialTaskCode={props.initialTaskCode}
        currentUserId={currentUser?.id}
        projectId={props.initialTaskCode ? undefined : ipdOpsProjectId || undefined}
        projectOptions={ipdOpsProjectOptions}
        onNavigatePath={props.onNavigatePath}
      />
    );
  }

  if (nav === 'requirements') {
    return (
      <RequirementsView
        readOnly={props.canWrite === false}
        projectId={ipdOpsProjectId || undefined}
        projectOptions={ipdOpsProjectOptions}
      />
    );
  }

  if (nav === 'risks') {
    return (
      <RisksView
        key={props.routeQuery?.riskId ?? ipdOpsProjectId}
        initialRiskId={props.routeQuery?.riskId}
        readOnly={props.canWrite === false}
        projectId={props.routeQuery?.riskId ? undefined : ipdOpsProjectId || undefined}
        projectOptions={ipdOpsProjectOptions}
        onNavigatePath={props.onNavigatePath}
      />
    );
  }

  if (nav === 'issues') {
    return (
      <UnifiedIssuesView
        readOnly={props.canWrite === false}
        complaintAdmin={currentUser?.isAdmin}
        initialSubTab={props.routeQuery?.tab === 'complaints' ? 'customer_complaint' : 'ALL'}
        complaintId={props.routeQuery?.complaintId}
        initialIssueId={props.routeQuery?.issueId}
        projectId={props.routeQuery?.complaintId || props.routeQuery?.issueId ? undefined : ipdOpsProjectId || undefined}
        projectOptions={ipdOpsProjectOptions}
        onNavigatePath={props.onNavigatePath}
      />
    );
  }

  if (nav === 'tests') {
    return (
      <TestMgmtView
        apiClient={apiClient}
        canWrite={props.canWrite !== false}
        projectId={ipdOpsProjectId || undefined}
        projectOptions={ipdOpsProjectOptions}
        initialTab={props.routeQuery?.tab as 'plans' | 'cases' | 'report' | undefined}
        initialPlanId={props.routeQuery?.planId}
        onOpenProjectReview={props.onOpenProjectReview}
        onNavigateToIssues={(pid) =>
          props.onNavigatePath?.(
            pid ? `/plm/ipd/issues?projectId=${encodeURIComponent(pid)}` : '/plm/ipd/issues',
          )
        }
        onToast={props.onToast}
      />
    );
  }

  if (nav === 'timesheet') {
    // 管理员不带用户筛选会查询全域工时，等待宿主确认身份再发起个人查询。
    if (apiClient && !currentUser?.id) return <p role="status">正在核验当前用户…</p>;
    return (
      <TimesheetView
        readOnly={props.canWrite === false}
        apiClient={apiClient}
        projectOptions={ipdOpsProjectOptions}
        currentUserId={currentUser?.id}
        isAdmin={currentUser?.isAdmin ?? false}
      />
    );
  }

  if (nav === 'schedule') {
    return (
      <ScheduleView
        apiClient={apiClient}
        projectOptions={ipdOpsProjectOptions}
      />
    );
  }

  if (nav === 'reviews') {
    return (
      <ReviewsView
        onNavigatePath={props.onNavigatePath}
        projectOptions={ipdOpsProjectOptions}
        roundId={props.routeQuery?.roundId}
        nodeKey={props.routeQuery?.nodeKey}
        onOpenProjectReview={props.onOpenProjectReview}
      />
    );
  }

  if (nav === 'plan-changes') {
    return (
      <PlanChangesPage
        projectId={props.routeQuery?.projectId || ipdOpsProjectId || undefined}
        initialRequestNo={props.routeQuery?.requestNo}
        projectOptions={ipdOpsProjectOptions}
        currentUserId={currentUser?.id != null ? String(currentUser.id) : undefined}
        canWrite={props.canWrite !== false}
        onOpenProject={props.onOpenProject}
        onToast={props.onToast}
      />
    );
  }

  if (!planning) return loading;
  if (nav === 'waist') {
    return (
      <PlanningDomainContainer
        apiClient={apiClient}
        planning={planning}
        waistSel={waistSel}
        onSelectNode={onSelectWaistNode}
      />
    );
  }

  if (nav === 'ptree') {
    return (
      <ProductTreeView
        planning={planning}
        ptLine={ptLine}
        ptFamily={ptFamily}
        ptQuery={ptQuery}
        selectedProductId={selectedProductId}
        onSelectProduct={onSelectProduct}
      />
    );
  }

  return (
    <TechTreeView
      planning={planning}
      ttStatus={ttStatus}
      ttSel={ttSel}
      onSelectTechNode={onSelectTechNode}
    />
  );
}
