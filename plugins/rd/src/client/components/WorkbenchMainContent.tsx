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
import { VALID_NAVS, type WorkbenchCurrentUser } from './useWorkbenchRouter';
import type { ProjectsListFilterState } from './ProjectsView';
import type { NavKey } from './Sidebar';
import { deferPanel } from '../deferPanel';

const TasksWbsView = deferPanel(() => import('../ipd-ops/index').then(m => m.TasksWbsView));
const TimesheetView = deferPanel(() => import('../ipd-ops/index').then(m => m.TimesheetView));
const UnifiedIssuesView = deferPanel(() => import('../ipd-ops/index').then(m => m.UnifiedIssuesView));
const RequirementsView = deferPanel(() => import('../ipd-ops/ipdWave2bBundle').then(m => m.RequirementsView));
const RisksView = deferPanel(() => import('../ipd-ops/ipdWave2bBundle').then(m => m.RisksView));
const ScheduleView = deferPanel(() => import('../ipd-ops/ipdWave2bBundle').then(m => m.ScheduleView));
const ReviewsView = deferPanel(() => import('../ipd-ops/ipdWave2bBundle').then(m => m.ReviewsView));
const WorkboxView = deferPanel(() => import('../workbox/index').then(m => m.WorkboxView));
const PlanningDomainContainer = deferPanel(() => import('./PlanningDomainContainer').then(m => m.PlanningDomainContainer));
const ProductTreeView = deferPanel(() => import('./ProductTreeView').then(m => m.ProductTreeView));
const ProjectsView = deferPanel(() => import('./ProjectsView').then(m => m.ProjectsView));
const TechTreeView = deferPanel(() => import('./TechTreeView').then(m => m.TechTreeView));

export const mainPanels = {
  tasks: TasksWbsView,
  requirements: RequirementsView,
  risks: RisksView,
  issues: UnifiedIssuesView,
  timesheet: TimesheetView,
  schedule: ScheduleView,
  reviews: ReviewsView,
  workbox: WorkboxView,
  flow: ProjectsView,
  waist: PlanningDomainContainer,
  ptree: ProductTreeView,
  projects: ProjectsView,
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
  rmLevel: 'ALL' | '公司级';
  ovTpl: 'PDP' | 'ALL';
  ovShowTest: boolean;
  projectListFilters?: ProjectsListFilterState;
  onProjectListFiltersChange?: (next: ProjectsListFilterState) => void;
  onChangeProjTab: (tab: ProjectTab) => void;
  onChangeRmLevel: (level: 'ALL' | '公司级') => void;
  onChangeOvTpl: (tpl: 'PDP' | 'ALL') => void;
  onChangeOvShowTest: (show: boolean) => void;
  onClickProjectRow: OpenProject;
  onOpenCreateProject?: () => void;
  // IPD Ops
  canWrite?: boolean;
  ipdOpsProjectId: string;
  ipdOpsProjectOptions: Array<{ projectId: string; projectName: string }>;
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
    if (nav === 'projects' || nav === 'flow') {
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

  if (nav === 'projects' || nav === 'flow') {
    if (!snapshot) return loading;
    return (
      <ProjectsView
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
        readOnly={props.canWrite === false}
        projectId={ipdOpsProjectId || undefined}
        projectOptions={ipdOpsProjectOptions}
      />
    );
  }

  if (nav === 'issues') {
    return (
      <UnifiedIssuesView
        readOnly={props.canWrite === false}
        projectId={ipdOpsProjectId || undefined}
        projectOptions={ipdOpsProjectOptions}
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
        projectOptions={ipdOpsProjectOptions}
        onOpenProjectReview={props.onOpenProjectReview}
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
