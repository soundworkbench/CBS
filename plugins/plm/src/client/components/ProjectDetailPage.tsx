import React, { useLayoutEffect, useMemo } from 'react';
import projectHeaderCss from '../styles/project-header.css?raw';
import projectPanelCss from '../styles/project-detail.css?raw';
import type { RdSnapshotResponse } from '../../shared/types';
import { AtSign, Calendar, Check, ChevronLeft, Layers, Pencil, Plus, RefreshCw, ShieldCheck, Star } from 'lucide-react';
import { invalidateSwr, pages } from '../api/routeCache';
import { PROJECT_DETAIL_TAB_GROUPS, detailStageSummaries, type ProjectDetailTabAlias, type ProjectDetailTabKey } from './projectDetailModel';
import { useProjectDetail } from './useProjectDetail';
import { preloadProjectDetailPanelTab, ProjectDetailPanel } from './ProjectDetailPanel';
import { ProjectEditDrawer } from './ProjectEditDrawer';
import { extractSnapshotMemberNames } from './projectMemberNames';
import type { APIClientLike } from '@nocobase/client';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { refreshSnapshot } from '../api/overviewCache';
import { RdSelect } from '../ui/RdSelect';
import type { PlmTabKey } from '../plm/PlmView';
import type { WorkbenchCurrentUser } from './useWorkbenchRouter';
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
    activeTabGroup, setActiveTab, ipdDetail, criticalOpenCount, totalHours, hoursScope, setGateKey,
    sheetOpen, setSheetOpen, setCreateRequest, togglingId, sendingFeishu, setFeishuReceipt,
    setFeishuError, loadProjectDetailData, tabGlide, selectedNode, selectedNodeDetail, openInDocsTab,
    projectId, snapshot, apiClient, onBack, onSwitchProject, onDataChanged, onToast,
  } = model;
  const summaries = useMemo(
    () => project ? detailStageSummaries(project, workflowNodes, ipdDetail) : [],
    [project, workflowNodes, ipdDetail],
  );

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
  const fallbackMembers = useMemo(() => extractSnapshotMemberNames(snapshot), [snapshot]);

  const projectOptions = snapshot.projects
    .filter((p) => !p.tst || p.id === project.id)
    .map((p) => ({ value: p.id, label: p.n }));

  return (
    <section
      className="rd-pd"
      data-project-detail-page={project.id}
      data-project-source={isNative ? 'native' : 'meegle'}
    >
      {/* 48px Single-Layer In-Page Topbar */}
      <header className="rd-pd-topbar">
        <div className="rd-pd-topbar-left">
          <button
            type="button"
            className="rd-pd-back-btn"
            data-project-back="true"
            onClick={onBack}
          >
            <ChevronLeft size={14} aria-hidden="true" />
            <span>项目</span>
          </button>
          <span className="rd-pd-divider-v" aria-hidden="true" />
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
        </div>
        <div className="rd-pd-topbar-right">
          {canEditProject && (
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
          )}
        </div>
      </header>

      {/* Compact Project Header */}
      <div className="rd-pd-header">
        <div className="rd-pd-header-main">
          <div className="rd-pd-title-row">
            <h1 className="rd-pd-title">{project.n}</h1>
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
            <StatusPill tone={categoryTone} data-project-category={projectCategory}>
              {projectCategory}
            </StatusPill>
          </div>
          <div className="rd-pd-meta-line">
            <span className="rd-pd-meta-item">
              <AtSign size={13} aria-hidden="true" />
              <span>项目经理</span>
              <strong>{pdtManager}</strong>
            </span>
            <span className="rd-pd-meta-item">
              <Layers size={13} aria-hidden="true" />
              <span>关联料号</span>
              <strong>{linkedPartCode ?? '待关联'}</strong>
            </span>
            <span className="rd-pd-meta-item">
              <Calendar size={13} aria-hidden="true" />
              <span>计划发布日</span>
              <strong>{releaseDate}</strong>
              {project.rel && !project.fin && projectCategory !== '已结项' && project.od > 0 && (
                <StatusPill tone="danger">延期 {project.od} 天</StatusPill>
              )}
            </span>
          </div>
        </div>

        <div className="rd-pd-kpis">
          <div className="rd-pd-kpi" data-kpi="critical-defects">
            <span className="rd-pd-kpi-label">未结严重缺陷</span>
            <span className="rd-pd-kpi-value" title={criticalOpenCount === null ? '缺陷数据加载失败' : undefined}
              data-danger={(criticalOpenCount ?? 0) > 0 ? 'true' : 'false'}>
              {criticalOpenCount ?? '—'}
            </span>
          </div>
          <div className="rd-pd-kpi" data-kpi="total-hours">
            <span className="rd-pd-kpi-label">{hoursScope === 'self' ? '本人累计工时' : '累计工时'}</span>
            <span className="rd-pd-kpi-value" title={totalHours === null ? '工时数据加载失败' : undefined}>
              {totalHours == null ? '—' : `${totalHours} h`}
            </span>
          </div>
        </div>
      </div>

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

      {/* 4 Project-Specific Tab Groups with Sliding Indicator */}
      <div
        className="rd-pd-tabs-bar"
        role="tablist"
        aria-label="研发项目详情页签"
        ref={tabGlide.containerRef}
      >
        {PROJECT_DETAIL_TAB_GROUPS.map((group) => {
          const selected = activeTabGroup.key === group.key;
          const singleTabKey = group.tabs.length === 1 ? group.tabs[0] : undefined;
          return (
            <button
              key={group.key}
              type="button"
              role="tab"
              aria-selected={selected}
              data-project-tab-group={group.key}
              {...(singleTabKey ? { 'data-project-tab': singleTabKey } : {})}
              className="rd-pd-tab-btn"
              onClick={() => {
                if (activeTabGroup.key !== group.key) {
                  const nextTab = group.tabs[0]!;
                  setActiveTab(nextTab);
                  if (nextTab !== 'tasks') setCreateRequest(0);
                }
              }}
            >
              {group.label}
            </button>
          );
        })}
        {tabGlide.rect.ready && (
          <span
            className="rd-pd-tab-indicator"
            aria-hidden="true"
            style={{
              width: tabGlide.rect.width,
              transform: `translate3d(${tabGlide.rect.left}px, 0, 0)`,
            }}
          />
        )}
      </div>

      <ProjectDetailPanel project={project} linkedPartCode={linkedPartCode} model={model} />

      {/* Right-Side Sheet Drawer for Node/Task Details & @Colleague Comments */}
      <ProjectDetailNodeSheet
        open={sheetOpen && Boolean(selectedNode)}
        project={project}
        node={selectedNode}
        nodeDetail={selectedNodeDetail}
        canEditDeliverables={canEditProject}
        availableArtifacts={ipdDetail?.project.workItemId === project.id ? ipdDetail.availableArtifacts : undefined}
        isReadOnly={isReadOnly && !(canEditProject && selectedNodeDetail?.syncedEditable)}
        canEditNode={canEditNodes && selectedNodeDetail?.source !== 'meegle'}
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
