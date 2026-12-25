import React, { useLayoutEffect, useMemo, useRef } from 'react';
import projectHeaderCss from '../styles/project-header.css?raw';
import projectPanelCss from '../styles/project-detail.css?raw';
import type { RdSnapshotResponse } from '../../shared/types';
import { Check, ChevronLeft, Pencil, Plus, RefreshCw, ShieldCheck, Star } from 'lucide-react';
import { invalidateSwr, pages } from '../api/routeCache';
import { PROJECT_DETAIL_TAB_GROUPS, detailStageSummaries, type ProjectDetailTabAlias, type ProjectDetailTabKey } from './projectDetailModel';
import { useProjectDetail } from './useProjectDetail';
import { preloadProjectDetailPanelTab, ProjectDetailPanel } from './ProjectDetailPanel';
import { ProjectEditDrawer } from './ProjectEditDrawer';
import { extractSnapshotMemberNames } from './projectMemberNames';
import type { APIClientLike } from '@nocobase/client';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import {
  PropertyGrid,
  RecordDetailLayout,
  RelatedRecordsSection,
  type RecordDetailTab,
} from '@soundworkbench/workbench-kit';
import { refreshSnapshot } from '../api/overviewCache';
import { RdSelect } from '../ui/RdSelect';
import type { PlmTabKey } from '../plm/PlmView';
import type { WorkbenchCurrentUser } from './useWorkbenchRouter';
import { isReviewNodeKey } from '../../shared/ai-prereview/index';
import { ProjectDetailNodeSheet } from './ProjectDetailNodeSheet';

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
  const model = useProjectDetail(props);
  const {
    project, roadmapItem, workflowNodes, isNative, canEditProject, canEditNodes, isReadOnly, viewer,
    editDrawerOpen, setEditDrawerOpen, detailStages, currentStageIndex, activeStageMeta, setSelectedStageKey,
    activeTab, activeTabGroup, setActiveTab, ipdDetail, criticalOpenCount, totalHours, hoursScope, setGateKey,
    sheetOpen, setSheetOpen, setCreateRequest, togglingId, sendingFeishu, setFeishuReceipt,
    setFeishuError, loadProjectDetailData, selectedNode, selectedNodeDetail, openInDocsTab,
    projectId, snapshot, apiClient, onBack, onSwitchProject, onDataChanged, onToast,
  } = model;
  const rootRef = useRef<HTMLElement | null>(null);
  const summaries = useMemo(
    () => project ? detailStageSummaries(project, workflowNodes, ipdDetail) : [],
    [project, workflowNodes, ipdDetail],
  );
  const fallbackMembers = useMemo(() => extractSnapshotMemberNames(snapshot), [snapshot]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const backBtn = root.querySelector<HTMLButtonElement>('.sw-rc-identity button');
    if (backBtn) backBtn.setAttribute('data-project-back', 'true');
    for (const group of PROJECT_DETAIL_TAB_GROUPS) {
      const trigger = root.querySelector<HTMLButtonElement>(`.sw-rc-activity [data-slot="tabs-trigger"][data-value="${group.key}"]`);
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
  }, [project?.id, activeTab, activeTabGroup]);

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

  const projectOptions = snapshot.projects
    .filter((p) => !p.tst || p.id === project.id)
    .map((p) => ({ value: p.id, label: p.n }));
  const isOverdue = Boolean(project.rel && !project.fin && projectCategory !== '已结项' && project.od > 0);
  const alertCount = (criticalOpenCount ?? 0) + (isOverdue ? 1 : 0);

  const stageRuler = (
    <div className="rd-pd-ruler-wrap">
      <div
        className="rd-pd-ruler"
        role="group"
        aria-label={`IPD ${detailStages.length}阶段推进标尺`}
        data-stage-count={detailStages.length}
        style={{ '--stage-count': detailStages.length } as React.CSSProperties}
      >
        {detailStages.map((stage, idx) => {
          const summary = summaries[idx] ?? { key: stage.key, stage: stage.label, tone: 'quiet' as const, label: '未开始', done: 0, total: 0 };
          const stageState = summary.tone === 'ok' ? 'done' : idx === currentStageIndex ? 'current' : 'upcoming';
          const connectorState = stageState === 'current' ? 'probing' : stageState;
          const isSelected = stage.key === activeStageMeta.key;
          return (
            <div className="rd-pd-stage-cell" key={stage.key}>
              {idx < detailStages.length - 1 && (
                <span
                  className="rd-pd-stage-connector"
                  data-state={connectorState}
                  aria-hidden="true"
                />
              )}
              <button
                type="button"
                className="rd-pd-stage-btn"
                disabled={sendingFeishu || !!togglingId}
                data-stage-key={stage.key}
                data-stage-state={stageState}
                data-selected={isSelected ? 'true' : 'false'}
                aria-pressed={isSelected}
                onClick={() => {
                  setSelectedStageKey(stage.key);
                  setGateKey(undefined);
                  setFeishuReceipt(null);
                  setFeishuError(null);
                }}
              >
                <span className="rd-pd-stage-node" aria-hidden="true">
                  {stageState === 'done' ? <Check size={13} strokeWidth={2.5} /> : idx + 1}
                </span>
                <span className="rd-pd-stage-label">{stage.label}</span>
                <StatusPill tone={summary.tone}>{summary.label}</StatusPill>
                <span className="rd-pd-stage-count">节点 {summary.done}/{summary.total}</span>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );

  const detailTabs: RecordDetailTab[] = PROJECT_DETAIL_TAB_GROUPS.map((group) => ({
    id: group.key,
    label: group.label,
    content: activeTabGroup.key === group.key
      ? <ProjectDetailPanel project={project} linkedPartCode={linkedPartCode} model={model} />
      : null,
  }));

  const detailProperties = [
    {
      id: 'project-switch',
      title: '切换项目',
      content: (
        <div className="rd-pd-switcher">
          <RdSelect
            aria-label="快速切换研发项目"
            value={project.id}
            onValueChange={(nextId) => {
              if (nextId && nextId !== project.id) onSwitchProject(nextId);
            }}
            options={projectOptions}
          />
        </div>
      ),
    },
    {
      id: 'project-meta',
      title: '项目摘要',
      content: (
        <PropertyGrid
          columns={1}
          items={[
            { id: 'manager', label: '项目经理', value: pdtManager },
            { id: 'part', label: '关联料号', value: linkedPartCode ?? '待关联', mono: Boolean(linkedPartCode) },
            { id: 'release', label: '计划发布日', value: releaseDate, tabular: true },
            { id: 'stage', label: '当前阶段', value: activeStageMeta.label },
          ]}
        />
      ),
    },
    {
      id: 'project-kpis',
      title: '关键指标',
      content: (
        <div className="rd-pd-kpis min-w-0">
          <div className="rd-pd-kpi min-w-0" data-kpi="critical-defects">
            <span className="rd-pd-kpi-label">未结严重缺陷</span>
            <span
              className="rd-pd-kpi-value"
              title={criticalOpenCount === null ? '缺陷数据加载失败' : undefined}
              data-danger={(criticalOpenCount ?? 0) > 0 ? 'true' : 'false'}
            >
              {criticalOpenCount ?? '—'}
            </span>
          </div>
          <div className="rd-pd-kpi min-w-0" data-kpi="total-hours">
            <span className="rd-pd-kpi-label">{hoursScope === 'self' ? '本人累计工时' : '累计工时'}</span>
            <span className="rd-pd-kpi-value" title={totalHours === null ? '工时数据加载失败' : undefined}>
              {totalHours == null ? '—' : `${totalHours} h`}
            </span>
          </div>
        </div>
      ),
    },
  ];

  const relatedPanel = (
    <>
      <RelatedRecordsSection
        title="关联产品"
        count={linkedPartCode ? 1 : 0}
        emptyText="暂未关联产品料号"
        items={linkedPartCode ? [{
          id: `part-${linkedPartCode}`,
          title: `料号 ${linkedPartCode}`,
          meta: '查看工程 BOM 与 PLM 视图',
          onClick: () => props.onNavigateToPlm({ productId: linkedPartCode, tab: 'products' }),
        }] : []}
      />
      <RelatedRecordsSection
        title="阶段进度"
        count={summaries.length}
        emptyText="暂无阶段节点"
        items={summaries.map((s) => ({
          id: `stage-${s.key}`,
          title: s.stage,
          meta: `节点 ${s.done}/${s.total}`,
          status: { label: s.label, tone: s.tone },
          onClick: () => {
            setSelectedStageKey(s.key);
            setGateKey(undefined);
            setFeishuReceipt(null);
            setFeishuError(null);
          },
        }))}
      />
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
        code={project.id}
        title={project.n}
        backLabel="项目"
        onBack={onBack}
        subtitle={
          <div className="rd-pd-title-row">
            <span
              className="rd-pd-source-pill"
              data-project-source={isNative ? 'native' : 'meegle'}
              data-project-local-edited={project.localEditedFields?.length ? 'true' : 'false'}
            >
              {isNative ? (
                <ShieldCheck size={12} aria-hidden="true" />
              ) : (
                <RefreshCw size={12} aria-hidden="true" />
              )}
              <span>
                {isNative
                  ? '原生项目'
                  : project.localEditedFields && project.localEditedFields.length > 0
                    ? '飞书同步 · 已本地修改'
                    : '飞书同步'}
              </span>
            </span>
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
        metric={activeStageMeta.label}
        actions={canEditProject ? (
          <>
            <Button
              size="sm"
              variant="outline"
              data-project-edit="true"
              onClick={() => setEditDrawerOpen(true)}
            >
              <Pencil size={13} aria-hidden="true" />
              <span>编辑项目</span>
            </Button>
            <Button
              size="sm"
              className="rd-pd-press"
              data-project-create-task="true"
              onClick={() => { setActiveTab('tasks'); setCreateRequest(n => n + 1); }}
            >
              <Plus size={14} aria-hidden="true" />
              <span>新建任务</span>
            </Button>
          </>
        ) : undefined}
        properties={detailProperties}
        composer={stageRuler}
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
        canEditNode={(canEditNodes || (canEditProject && selectedNodeDetail?.source === 'native')) && selectedNodeDetail?.source !== 'meegle'}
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
          onDeleted={viewer?.roles.some(r => ['root', 'admin', 'rd_admin'].includes(r)) ? async () => {
            setEditDrawerOpen(false);
            invalidateSwr('project:');
            pages.tasks.invalidate(viewer);
            pages.issues.invalidate(viewer);
            onBack();
            if (apiClient) await refreshSnapshot(viewer, apiClient, true).catch(() => undefined);
            await onDataChanged?.();
            onToast?.('项目已删除');
          } : undefined}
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
