import React, { useLayoutEffect, useMemo, useRef } from 'react';
import projectHeaderCss from '../styles/project-header.css?raw';
import projectPanelCss from '../styles/project-detail.css?raw';
import type { RdSnapshotResponse } from '../../shared/types';
import { ChevronLeft, ClipboardCheck, Pencil, Plus, Star, Users } from 'lucide-react';
import { invalidateSwr, pages } from '../api/routeCache';
import {
  PRODUCT_VERSION_TRACK_LABELS,
  PROJECT_DETAIL_TAB_GROUPS,
  detailStageSummaries,
  formatProjectDisplayCode,
  type ProjectDetailStageKey,
  type ProjectDetailTabAlias,
  type ProjectDetailTabKey,
} from './projectDetailModel';
import { useProjectDetail } from './useProjectDetail';
import { preloadProjectDetailPanelTab, ProjectDetailPanel } from './ProjectDetailPanel';
import { ProjectEditDrawer } from './ProjectEditDrawer';
import { extractSnapshotMemberNames } from './projectMemberNames';
import type { APIClientLike } from '@nocobase/client';
import { StatusPill } from '@soundworkbench/workbench-kit/patterns';
import {
  RecordDetailLayout,
  RecordDetailStepper,
  RecordFocusBanner,
  RecordPropertyGroup,
  RecordQuickActions,
  RecordRelatedGroup,
  type RecordDetailStep,
  type RecordDetailStepStatus,
  type RecordDetailTab,
  type RecordMiniMetricItem,
  type RecordQuickActionItem,
  type RecordRelatedItem,
} from '@soundworkbench/workbench-kit';
import { refreshSnapshot } from '../api/overviewCache';
import type { PlmTabKey } from '../plm/PlmView';
import type { WorkbenchCurrentUser } from './useWorkbenchRouter';
import { isReviewNodeKey } from '../../shared/ai-prereview/index';
import { ProjectDetailNodeSheet } from './ProjectDetailNodeSheet';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';

export interface ProjectDetailPageProps {
  projectId: string;
  snapshot: RdSnapshotResponse;
  apiClient: APIClientLike | null;
  currentUser: WorkbenchCurrentUser | null;
  canWrite?: boolean;
  initialTab?: ProjectDetailTabAlias;
  initialNodeKey?: string;
  initialAi?: boolean;
  onBack: () => void;
  onSwitchProject: (nextProjectId: string) => void;
  onNavigateToPlm: (target: { productId?: string; tab?: PlmTabKey | string; subTab?: string }) => void;
  onTabChange?: (tab: ProjectDetailTabKey) => void;
  onDataChanged?: () => void | Promise<void>;
  onToast?: (msg: string) => void;
}

const projectDetailCss = projectHeaderCss + projectPanelCss;
const PROJECT_DETAIL_STYLE_ID = 'swb-rd-project-detail-styles';

function ensureProjectDetailStyles(): void {
  if (typeof document === 'undefined' || !document.head) return;
  const existing = document.getElementById(PROJECT_DETAIL_STYLE_ID);
  if (existing) {
    if (existing.textContent !== projectDetailCss) existing.textContent = projectDetailCss;
    return;
  }
  const style = document.createElement('style');
  style.id = PROJECT_DETAIL_STYLE_ID;
  style.textContent = projectDetailCss;
  document.head.appendChild(style);
}

export function ProjectDetailPage(props: ProjectDetailPageProps) {
  useLayoutEffect(() => {
    ensureProjectDetailStyles();
  }, []);
  return <ProjectDetail key={props.projectId} {...props} />;
}

export async function preloadProjectDetailTab(tab?: string): Promise<void> {
  if (typeof preloadProjectDetailPanelTab === 'function') {
    await preloadProjectDetailPanelTab(tab);
  }
}

function ProjectDetail(props: ProjectDetailPageProps) {
  const { capabilities } = useWorkbenchCapabilities();
  const model = useProjectDetail(props);
  const {
    project, roadmapItem, workflowNodes, isNative, canEditProject, canEditNodes, isReadOnly, viewer,
    editDrawerOpen, setEditDrawerOpen, detailStages, activeStageMeta, setSelectedStageKey,
    activeTab, activeTabGroup, setActiveTab, ipdDetail, criticalOpenCount, totalHours, hoursScope,
    teamConfiguredCount, teamTotalRoles, linkedProducts, linkedProductsLoading, checklist,
    setGateKey, sheetOpen, setSheetOpen, setCreateRequest, togglingId, sendingFeishu, setFeishuReceipt,
    setFeishuError, loadProjectDetailData, selectedNode, selectedNodeDetail, openInDocsTab,
    projectId, snapshot, apiClient, onBack, onDataChanged, onToast,
  } = model;
  const rootRef = useRef<HTMLElement | null>(null);
  const summaries = useMemo(
    () => (project ? detailStageSummaries(project, workflowNodes, ipdDetail) : []),
    [project, workflowNodes, ipdDetail],
  );
  const fallbackMembers = useMemo(() => extractSnapshotMemberNames(snapshot), [snapshot]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const backBtn = root.querySelector<HTMLButtonElement>('.sw-rc-identity button');
    if (backBtn) backBtn.setAttribute('data-project-back', 'true');

    const quickBar = root.querySelector<HTMLElement>('[data-slot="record-quick-actions"]');
    if (quickBar) {
      const createBtn = quickBar.querySelector<HTMLButtonElement>('button[aria-label="新建任务"]');
      if (createBtn && canEditProject) createBtn.setAttribute('data-project-create-task', 'true');
      const editBtn = quickBar.querySelector<HTMLButtonElement>('button[aria-label="编辑项目"]');
      if (editBtn && canEditProject) editBtn.setAttribute('data-project-edit', 'true');
    }

    for (const stepEl of root.querySelectorAll<HTMLElement>('[data-slot="record-detail-step"]')) {
      const stepId = stepEl.getAttribute('data-step-id');
      const stepBtn = stepEl.querySelector<HTMLButtonElement>('button');
      if (stepId && stepBtn) {
        stepBtn.setAttribute('data-stage-key', stepId);
        stepBtn.setAttribute('aria-pressed', stepId === activeStageMeta.key ? 'true' : 'false');
      }
    }

    for (const group of PROJECT_DETAIL_TAB_GROUPS) {
      const trigger = root.querySelector<HTMLButtonElement>(
        `.sw-rc-activity [data-slot="tabs-trigger"][data-value="${group.key}"]`,
      );
      if (trigger) {
        trigger.setAttribute('data-project-tab-group', group.key);
        if (group.tabs.length === 1 && group.tabs[0]) {
          trigger.setAttribute('data-project-tab', group.tabs[0]);
        }
      }
    }
    if (activeTab !== activeTabGroup.tabs[0]) {
      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl && root.contains(activeEl) && activeEl.matches('[data-slot="tabs-trigger"]')) {
        const subtabEl = root.querySelector<HTMLElement>(`[data-project-subtab="${activeTab}"]`);
        if (subtabEl) subtabEl.focus();
        else activeEl.blur();
      }
    }
  }, [
    project?.id,
    activeTab,
    activeTabGroup,
    activeStageMeta.key,
    canEditProject,
    detailStages.length,
    sendingFeishu,
    togglingId,
  ]);

  if (!project) {
    return (
      <section className="rd-pd" data-project-detail-page="not-found">
        <header className="rd-pd-topbar">
          <div className="rd-pd-topbar-left">
            <button type="button" className="rd-pd-back-btn" onClick={onBack}>
              <ChevronLeft size={14} aria-hidden="true" />
              <span>项目</span>
            </button>
          </div>
        </header>
        <div className="rd-pd-subview-pad">
          <div className="rd-pd-empty" role="status">
            未找到编号为 {projectId} 的研发项目，请返回项目列表重新选择。
          </div>
        </div>
      </section>
    );
  }

  const displayCode = formatProjectDisplayCode(project, ipdDetail);
  const pdtManager =
    (project.localEditedFields?.includes('lpdt_role_code') ? project.lpdtRoleCode || '待分配' : null) ||
    roadmapItem?.owner ||
    project.lpdtRoleCode ||
    ipdDetail?.project.lpdtRoleCode ||
    workflowNodes.find((n) => /项目经理|LPDT|PDT/i.test(n.rl) && n.ow.length > 0)?.ow.join('、') ||
    '待分配';
  const linkedPartCode =
    project.planningProductCode?.trim() || ipdDetail?.project.planningProductCode?.trim() || undefined;
  const releaseDate = project.rel || '待排期';
  const projectCategory =
    project.category ??
    ipdDetail?.project.projectCategory ??
    (project.fin ? '已结项' : '进行中');
  const categoryTone: 'ok' | 'info' | 'warn' | 'quiet' =
    projectCategory === '已结项'
      ? 'ok'
      : projectCategory === '已暂停'
        ? 'warn'
        : projectCategory === '维护中'
          ? 'quiet'
          : 'info';

  const isOverdue = Boolean(project.rel && !project.fin && projectCategory !== '已结项' && project.od > 0);
  const alertCount =
    (criticalOpenCount ?? 0) + (isOverdue ? 1 : 0) + (checklist.vetoBlockedCount > 0 ? 1 : 0);

  const readinessPct =
    checklist.totalCount > 0 ? Math.round((checklist.passedCount / checklist.totalCount) * 100) : null;
  const stageMetricLabel =
    readinessPct != null ? `${activeStageMeta.shortLabel} · ${readinessPct}%` : activeStageMeta.label;

  const syncStatusLabel = isNative
    ? '原生项目'
    : project.localEditedFields && project.localEditedFields.length > 0
      ? '飞书同步 · 已本地修改'
      : '飞书同步';

  const quickActionItems: RecordQuickActionItem[] = canEditProject
    ? [
        {
          id: 'create-task',
          label: '新建任务',
          icon: <Plus size={15} aria-hidden="true" />,
          tone: 'accent',
          onClick: () => {
            setActiveTab('tasks');
            setCreateRequest((n) => n + 1);
          },
        },
        {
          id: 'reviews',
          label: '发起评审',
          icon: <ClipboardCheck size={15} aria-hidden="true" />,
          active: activeTab === 'reviews',
          onClick: () => setActiveTab('reviews'),
        },
        {
          id: 'team',
          label: '配团队',
          icon: <Users size={15} aria-hidden="true" />,
          active: activeTab === 'team',
          onClick: () => setActiveTab('team'),
        },
        {
          id: 'edit-project',
          label: '编辑项目',
          icon: <Pencil size={15} aria-hidden="true" />,
          onClick: () => setEditDrawerOpen(true),
        },
      ]
    : [
        {
          id: 'reviews',
          label: '发起评审',
          icon: <ClipboardCheck size={15} aria-hidden="true" />,
          active: activeTab === 'reviews',
          onClick: () => setActiveTab('reviews'),
        },
        {
          id: 'team',
          label: '配团队',
          icon: <Users size={15} aria-hidden="true" />,
          active: activeTab === 'team',
          onClick: () => setActiveTab('team'),
        },
      ];

  const miniMetrics: RecordMiniMetricItem[] = [
    {
      id: 'critical-defects',
      label: '未结严重缺陷',
      value: (
        <span
          data-kpi="critical-defects"
          title={criticalOpenCount === null ? '缺陷数据加载失败' : undefined}
        >
          {criticalOpenCount ?? '—'}
        </span>
      ),
      tone: (criticalOpenCount ?? 0) > 0 ? 'danger' : 'default',
    },
    {
      id: 'total-hours',
      label: hoursScope === 'self' ? '本人累计工时' : '累计工时',
      value: (
        <span
          data-kpi="total-hours"
          title={totalHours === null ? '工时数据加载失败' : undefined}
        >
          {totalHours == null ? '—' : `${totalHours} h`}
        </span>
      ),
    },
  ];

  const detailProperties = [
    {
      id: 'project-core-props',
      title: '核心属性',
      content: (
        <RecordPropertyGroup
          items={[
            { id: 'manager', label: '项目经理', value: pdtManager },
            { id: 'release', label: '计划发布日', value: releaseDate, tabular: true },
            {
              id: 'core-team',
              label: '核心团队',
              value: `已配 ${teamConfiguredCount}/${teamTotalRoles} 角色 · 点此配置`,
              editable: true,
              editLabel: '配置项目核心团队',
              onEdit: () => setActiveTab('team'),
            },
            {
              id: 'sync-status',
              label: '飞书同步状态',
              value: (
                <span
                  data-project-source={isNative ? 'native' : 'meegle'}
                  data-project-local-edited={project.localEditedFields?.length ? 'true' : 'false'}
                >
                  {syncStatusLabel}
                </span>
              ),
            },
          ]}
        />
      ),
    },
  ];

  const stepperSteps: RecordDetailStep[] = detailStages.map((stage, idx) => {
    const summary = summaries[idx] ?? {
      key: stage.key,
      stage: stage.label,
      tone: 'quiet' as const,
      label: '未开始',
      done: 0,
      total: 0,
    };
    const status: RecordDetailStepStatus =
      stage.key === activeStageMeta.key
        ? summary.tone === 'danger'
          ? 'blocked'
          : 'current'
        : summary.tone === 'ok'
          ? 'completed'
          : summary.tone === 'danger'
            ? 'blocked'
            : 'upcoming';
    return {
      id: stage.key,
      label: stage.label,
      meta: `${summary.label} ${summary.done}/${summary.total}`,
      status,
    };
  });

  const overviewFocusBanner = (() => {
    if (activeTab !== 'overview') return undefined;
    if (checklist.vetoBlockedCount > 0) {
      return (
        <RecordFocusBanner
          tone="danger"
          title={`${activeStageMeta.shortLabel}阶段存在 ${checklist.vetoBlockedCount} 项一票否决未通过`}
          description="请先在评审清单完成阻断项核验，再发起阶段评审。"
          actionLabel="前往评审"
          onAction={() => setActiveTab('reviews')}
        />
      );
    }
    if (!linkedProductsLoading && linkedProducts.length === 0) {
      return (
        <RecordFocusBanner
          tone="warn"
          title="尚未显式绑定目标受控产品"
          description="请在工程 BOM 中显式绑定受控产品与目标版本，以便打通料号与评审就绪度。"
          actionLabel="前往 BOM 绑定"
          onAction={() => setActiveTab('bom')}
        />
      );
    }
    if (isOverdue) {
      return (
        <RecordFocusBanner
          tone="warn"
          title={`当前项目已延期 ${project.od} 天`}
          description={`计划发布日为 ${releaseDate}，建议尽快核查关键路径节点排期。`}
          actionLabel="查看计划"
          onAction={() => setActiveTab('plan')}
        />
      );
    }
    return undefined;
  })();

  const detailTabs: RecordDetailTab[] = PROJECT_DETAIL_TAB_GROUPS.map((group) => ({
    id: group.key,
    label: group.label,
    count: group.key === 'team' ? teamConfiguredCount : undefined,
    content:
      activeTabGroup.key === group.key ? (
        <ProjectDetailPanel project={project} linkedPartCode={linkedPartCode} model={model} />
      ) : null,
  }));

  const riskSignalItems: RecordRelatedItem[] = [];
  if (checklist.vetoBlockedCount > 0) {
    riskSignalItems.push({
      id: 'signal-veto',
      title: `${activeStageMeta.shortLabel}一票否决未通过`,
      meta: `${checklist.vetoBlockedCount} 项阻断需清零`,
      status: <StatusPill tone="danger">阻断</StatusPill>,
      onClick: () => setActiveTab('reviews'),
    });
  }
  if (isOverdue) {
    riskSignalItems.push({
      id: 'signal-overdue',
      title: `项目延期 ${project.od} 天`,
      meta: `计划发布日 ${releaseDate}`,
      status: <StatusPill tone="warn">延期</StatusPill>,
      onClick: () => setActiveTab('plan'),
    });
  }
  if ((criticalOpenCount ?? 0) > 0) {
    riskSignalItems.push({
      id: 'signal-defects',
      title: `${criticalOpenCount} 项未结严重缺陷`,
      meta: '点击查看问题列表',
      status: <StatusPill tone="danger">严重</StatusPill>,
      onClick: () => setActiveTab('issues'),
    });
  }

  const productBomItems: RecordRelatedItem[] = linkedProducts.map((entry) => ({
    id: `linked-${entry.link.id}`,
    code: entry.product.product_code,
    title: entry.product.display_name,
    meta: entry.targetVersion
      ? `目标版本 ${entry.targetVersion.version_code}（${
          PRODUCT_VERSION_TRACK_LABELS[entry.targetVersion.version_track] ??
          entry.targetVersion.version_track
        }）`
      : '目标版本待绑定',
    status: entry.link.is_primary ? <StatusPill tone="info">主交付</StatusPill> : undefined,
    onClick: () => props.onNavigateToPlm({ productId: entry.product.product_code, tab: 'products' }),
  }));

  const qualityHoursItems: RecordRelatedItem[] = [
    {
      id: 'quick-defects',
      title: '严重缺陷',
      meta:
        criticalOpenCount === null
          ? '缺陷数据加载失败'
          : criticalOpenCount === 0
            ? '当前无未结严重缺陷'
            : '点击核查严重缺陷',
      status: (
        <StatusPill tone={(criticalOpenCount ?? 0) > 0 ? 'danger' : 'quiet'}>
          {criticalOpenCount ?? '—'}
        </StatusPill>
      ),
      onClick: () => setActiveTab('issues'),
    },
    {
      id: 'quick-hours',
      title: hoursScope === 'self' ? '本人工时' : '项目工时',
      meta: totalHours === null ? '工时数据加载失败' : '点击查看工时明细',
      status: <StatusPill tone="quiet">{totalHours == null ? '—' : `${totalHours} h`}</StatusPill>,
      onClick: () => setActiveTab('timesheet'),
    },
  ];

  const relatedPanel = (
    <>
      <RecordRelatedGroup
        title="实时阻断与风险信号"
        items={riskSignalItems}
        emptyText="当前无阻断或延期风险"
      />
      <RecordRelatedGroup
        title="目标受控产品与 BOM"
        items={productBomItems}
        actionLabel="管理 BOM"
        onAction={() => setActiveTab('bom')}
        emptyActionLabel="绑定受控产品"
        onEmptyAction={() => setActiveTab('bom')}
      />
      <RecordRelatedGroup title="质量与工时速览" items={qualityHoursItems} />
    </>
  );

  return (
    <section
      ref={rootRef}
      className="rd-pd"
      data-project-detail-page={project.id}
      data-project-source={isNative ? 'native' : 'meegle'}
    >
      <RecordDetailLayout
        code={displayCode}
        copyableCode
        onCopyCode={async (code) => {
          if (typeof navigator !== 'undefined' && navigator.clipboard) {
            await navigator.clipboard.writeText(code);
          }
          onToast?.(`已复制编号 ${code}`);
        }}
        title={project.n}
        backLabel="项目"
        onBack={onBack}
        subtitle={
          <div className="rd-pd-title-row">
            {project.ln && <span>{project.ln}</span>}
            {project.lv === '公司级' && (
              <StatusPill tone="warn" data-project-company-priority="true">
                <Star size={11} fill="currentColor" aria-hidden="true" style={{ marginRight: 3 }} />
                公司级重点
              </StatusPill>
            )}
          </div>
        }
        status={
          <div className="rd-pd-title-row">
            <StatusPill tone={categoryTone} data-project-category={projectCategory}>
              {projectCategory}
            </StatusPill>
            {isOverdue && <StatusPill tone="danger">延期 {project.od} 天</StatusPill>}
          </div>
        }
        metric={stageMetricLabel}
        actions={<RecordQuickActions items={quickActionItems} />}
        miniMetrics={miniMetrics}
        properties={detailProperties}
        lifecycleBar={
          <RecordDetailStepper
            steps={stepperSteps}
            currentStepId={activeStageMeta.key}
            aria-label={`IPD ${detailStages.length}阶段推进标尺`}
            readonly={sendingFeishu || Boolean(togglingId)}
            onSelectStep={(stepId) => {
              setSelectedStageKey(stepId as ProjectDetailStageKey);
              setGateKey(undefined);
              setFeishuReceipt(null);
              setFeishuError(null);
            }}
          />
        }
        focusBanner={overviewFocusBanner}
        tabs={detailTabs}
        activeTab={activeTabGroup.key}
        onTabChange={(groupKey) => {
          const group = PROJECT_DETAIL_TAB_GROUPS.find((g) => g.key === groupKey);
          if (group && activeTabGroup.key !== group.key) {
            const nextTab = group.tabs[0]!;
            setActiveTab(nextTab);
            if (nextTab !== 'tasks') setCreateRequest(0);
          }
        }}
        rightTitle="关联与风险"
        rightCollapsible
        related={relatedPanel}
        alertCount={alertCount}
      />

      {/* Right-Side Sheet Drawer for Node/Task Details & @Colleague Comments */}
      <ProjectDetailNodeSheet
        open={sheetOpen && Boolean(selectedNode)}
        project={project}
        node={selectedNode}
        nodeDetail={selectedNodeDetail}
        canEditDeliverables={canEditProject}
        availableArtifacts={ipdDetail?.project.workItemId === project.id ? ipdDetail.availableArtifacts : undefined}
        isReadOnly={
          isReadOnly &&
          !canEditNodes &&
          !(canEditProject && (selectedNodeDetail?.syncedEditable || selectedNodeDetail?.source === 'native'))
        }
        canEditNode={
          (canEditNodes || (canEditProject && selectedNodeDetail?.source === 'native')) &&
          selectedNodeDetail?.source !== 'meegle'
        }
        canEditSchedule={
          canEditProject &&
          (canEditNodes ||
            selectedNodeDetail?.source === 'native' ||
            Boolean(selectedNodeDetail?.syncedEditable) ||
            (selectedNode ? isReviewNodeKey(selectedNode.k) : false))
        }
        onClose={() => setSheetOpen(false)}
        onOpenInDocsTab={openInDocsTab}
        onUpdated={async () => {
          await loadProjectDetailData(undefined, true);
          await onDataChanged?.();
        }}
        onToast={onToast}
      />

      {canEditProject && (
        <ProjectEditDrawer
          open={editDrawerOpen}
          project={project}
          roadmapItem={roadmapItem}
          ipdDetail={ipdDetail}
          fallbackMembers={fallbackMembers}
          onClose={() => setEditDrawerOpen(false)}
          onReloadLatest={async () => {
            invalidateSwr('project:');
            pages.tasks.invalidate(viewer);
            if (apiClient) {
              await refreshSnapshot(viewer, apiClient, true).catch(() => undefined);
            }
            await loadProjectDetailData(undefined, true);
            await onDataChanged?.();
          }}
          canDeleteProject={capabilities.canDeleteProject}
          onDeleted={
            capabilities.canDeleteProject
              ? async () => {
                  setEditDrawerOpen(false);
                  invalidateSwr('project:');
                  pages.tasks.invalidate(viewer);
                  pages.issues.invalidate(viewer);
                  onBack();
                  if (apiClient) await refreshSnapshot(viewer, apiClient, true).catch(() => undefined);
                  await onDataChanged?.();
                  onToast?.('项目已移入回收站');
                }
              : undefined
          }
          onSaved={async () => {
            setEditDrawerOpen(false);
            invalidateSwr('project:');
            pages.tasks.invalidate(viewer);
            if (apiClient) {
              await refreshSnapshot(viewer, apiClient, true).catch(() => undefined);
            }
            await loadProjectDetailData(undefined, true);
            await onDataChanged?.();
            onToast?.('项目信息已保存');
          }}
        />
      )}
    </section>
  );
}
