import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import projectDetailCss from '../styles/project-detail.css?raw';
import type { APIClientLike } from '@nocobase/client';
import { Checkbox, Input, Sheet, SheetContent, SheetDescription, SheetTitle } from '@soundworkbench/workbench-kit';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  AtSign,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Layers,
  Link2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { RdProject, RdSnapshotResponse, RoadmapItem, WorkflowNode } from '../../shared/types';
import type { RdProductRecord } from '../../shared/product-workbench/types';
import {
  evaluateIpdTr,
  fetchIpdProjectDetail,
  sendIpdFeishuCard,
  toggleIpdPreReview,
  updateIpdProject,
  type IpdProjectDetailResponse,
  type IpdProjectGrade,
  type IpdTrGateVerdict,
  type SendFeishuCardResult,
} from '../ipd/index';
import { fetchIpdIssues, fetchIpdTimesheets } from '../ipd-ops/ipdOpsApi';
import { useHorizontalGlide } from '../hooks/useGliding';
import { errorText } from '../api/feedback';
import { refreshSnapshot } from '../api/overviewCache';
import { getCached, invalidateSwr, pages, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { useViewer } from '../viewer';
import { RdSelect } from '../ui/RdSelect';
import type { PlmTabKey } from '../plm/PlmView';
import type { WorkbenchCurrentUser } from './useWorkbenchRouter';
import { deferPanel } from '../deferPanel';
import {
  buildStageChecklist,
  buildStageSteps,
  fetchProjectProductLinks,
  mapNodeToDetailStageKey,
  PRODUCT_LINK_ROLE_LABELS,
  PRODUCT_VERSION_TRACK_LABELS,
  PROJECT_DETAIL_STAGES,
  PROJECT_DETAIL_TABS,
  resolveCurrentStageIndex,
  resolveProjectDetailTab,
  type ProjectDetailStageKey,
  type ProjectDetailTabAlias,
  type ProjectDetailTabKey,
  type ResolvedProjectProductLink,
  type StageChecklistItem,
} from './projectDetailModel';
import { ProjectDetailNodeSheet } from './ProjectDetailNodeSheet';

const AiPrereviewPanel = deferPanel(() => import('../ai-prereview/index').then(m => m.AiPrereviewPanel));
const TrGatePanel = deferPanel(() => import('../ipd/index').then((m) => m.TrGatePanel));
const RequirementsView = deferPanel(() => import('../ipd-ops/ipdWave2bBundle').then((m) => m.RequirementsView));
const TasksWbsView = deferPanel(() => import('../ipd-ops/index').then((m) => m.TasksWbsView));
const RisksView = deferPanel(() => import('../ipd-ops/ipdWave2bBundle').then((m) => m.RisksView));
const UnifiedIssuesView = deferPanel(() => import('../ipd-ops/index').then((m) => m.UnifiedIssuesView));
const TimesheetView = deferPanel(() => import('../ipd-ops/index').then((m) => m.TimesheetView));
const PlmTrReadinessCard = deferPanel(() => import('../plm/PlmTrReadinessCard').then((m) => m.PlmTrReadinessCard));
const ProjectBomWorkspace = deferPanel(() =>
  import('../engineering-ext/engineeringExtBundle').then((m) => m.ProjectBomWorkspace),
);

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
  onDataChanged?: () => void | Promise<void>;
  onToast?: (msg: string) => void;
}

const GAUGE_RADIUS = 22;
const GAUGE_CIRCUMFERENCE = 2 * Math.PI * GAUGE_RADIUS;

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

function readTabQueryFromWindow(): string | null {
  if (typeof window === 'undefined') return null;
  const searchTab = new URLSearchParams(window.location.search).get('tab');
  if (searchTab) return searchTab;
  const hashQuery = window.location.hash.split('?')[1];
  if (hashQuery) {
    const hashTab = new URLSearchParams(hashQuery).get('tab');
    if (hashTab) return hashTab;
  }
  return null;
}

const apiClientCacheIds = new WeakMap<object, number>();
let nextApiClientCacheId = 1;
function getApiClientCacheId(client?: APIClientLike | null): string {
  if (!client || typeof client !== 'object') return 'default';
  let id = apiClientCacheIds.get(client);
  if (!id) {
    id = nextApiClientCacheId++;
    apiClientCacheIds.set(client, id);
  }
  return String(id);
}

function ProjectDetail({
  projectId,
  snapshot,
  apiClient,
  currentUser,
  canWrite = false,
  initialTab,
  initialNodeKey,
  initialAi = false,
  onBack,
  onSwitchProject,
  onNavigateToPlm,
  onDataChanged,
  onToast,
}: ProjectDetailPageProps) {
  const project: RdProject | undefined = useMemo(
    () => snapshot.projects.find((p) => p.id === projectId),
    [snapshot.projects, projectId],
  );
  const roadmapItem = useMemo(
    () => snapshot.roadmap.find((r) => r.id === projectId),
    [snapshot.roadmap, projectId],
  );
  const workflowNodes = useMemo(
    () => snapshot.workflows[projectId]?.nodes ?? [],
    [snapshot.workflows, projectId],
  );

  const isNative = project?.source === 'native';
  const canEditProject = canWrite;
  const isReadOnly = !isNative || !canWrite;
  const viewer = useViewer();
  const [editDrawerOpen, setEditDrawerOpen] = useState(false);

  const currentStageIndex = useMemo(
    () => (project ? resolveCurrentStageIndex(project, workflowNodes) : 0),
    [project, workflowNodes],
  );

  const resolveInitialStageKey = useCallback((): ProjectDetailStageKey => {
    const initialNode = initialNodeKey ? workflowNodes.find((n) => n.k === initialNodeKey) : undefined;
    return initialNode
      ? mapNodeToDetailStageKey(initialNode)
      : (PROJECT_DETAIL_STAGES[currentStageIndex]?.key ?? 'concept');
  }, [initialNodeKey, workflowNodes, currentStageIndex]);

  const swrScopeKey = useSwrScopeKey();
  const apiTag = getApiClientCacheId(apiClient);
  const detailCacheKey = project ? `project:detail:${apiTag}:${project.id}:${currentUser?.id ?? ''}` : '';
  const linksCacheKey = project ? `project:links:${apiTag}:${project.id}` : '';
  const cachedDetailBundle = project
    ? getCached<{
        ipdDetail: IpdProjectDetailResponse | null;
        criticalOpenCount: number | null;
        totalHours: number | null;
        hoursScope: 'self' | 'all';
      }>(swrScopeKey, detailCacheKey)
    : undefined;
  const cachedLinksBundle = project
    ? getCached<{ links: ResolvedProjectProductLink[]; catalogProducts: RdProductRecord[] }>(
        swrScopeKey,
        linksCacheKey,
      )
    : undefined;

  const [selectedStageKey, setSelectedStageKey] = useState<ProjectDetailStageKey>(resolveInitialStageKey);
  const [activeTab, setActiveTab] = useState<ProjectDetailTabKey>(() => {
    if (initialTab) return resolveProjectDetailTab(initialTab, 'overview');
    const urlTab = readTabQueryFromWindow();
    if (urlTab) return resolveProjectDetailTab(urlTab, 'overview');
    if (initialAi || initialNodeKey) return 'reviews';
    return 'overview';
  });
  const [showAiPrereview, setShowAiPrereview] = useState<boolean>(initialAi);
  const [linkedProducts, setLinkedProducts] = useState<ResolvedProjectProductLink[]>(
    () => cachedLinksBundle?.links ?? [],
  );
  const [catalogProducts, setCatalogProducts] = useState<RdProductRecord[]>(
    () => cachedLinksBundle?.catalogProducts ?? [],
  );
  const [linkedProductsLoading, setLinkedProductsLoading] = useState<boolean>(!cachedLinksBundle);
  const [ipdDetail, setIpdDetail] = useState<IpdProjectDetailResponse | null>(
    () => cachedDetailBundle?.ipdDetail ?? null,
  );
  const [trVerdict, setTrVerdict] = useState<IpdTrGateVerdict | null>(null);
  const [criticalOpenCount, setCriticalOpenCount] = useState<number | null | undefined>(
    () => cachedDetailBundle?.criticalOpenCount,
  );
  const [totalHours, setTotalHours] = useState<number | null | undefined>(
    () => cachedDetailBundle?.totalHours,
  );
  const [hoursScope, setHoursScope] = useState<'self' | 'all'>(
    () => cachedDetailBundle?.hoursScope ?? 'self',
  );
  const [gateKey, setGateKey] = useState(initialNodeKey);
  const [sheetOpen, setSheetOpen] = useState(Boolean(initialNodeKey));
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [createRequest, setCreateRequest] = useState(0);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [sendingFeishu, setSendingFeishu] = useState(false);
  const [feishuReceipt, setFeishuReceipt] = useState<SendFeishuCardResult | null>(null);
  const [feishuError, setFeishuError] = useState<string | null>(null);
  const [selectedNodeKey, setSelectedNodeKey] = useState<string | null>(initialNodeKey ?? null);

  useEffect(() => {
    setSelectedStageKey(resolveInitialStageKey());
    setExpandedSteps({});
    setFeishuReceipt(null);
    setFeishuError(null);
    setSelectedNodeKey(initialNodeKey ?? null);
    setSheetOpen(Boolean(initialNodeKey));
    setGateKey(initialNodeKey);
    setShowAiPrereview(initialAi);
  }, [projectId, resolveInitialStageKey, initialNodeKey, initialAi]);

  const loadLinkedProducts = useCallback(
    async (signal?: AbortSignal, forceRefresh = false) => {
      if (!project) return;
      if (!cachedLinksBundle) setLinkedProductsLoading(true);
      try {
        const res = await swrFetch(
          swrScopeKey,
          linksCacheKey,
          () => fetchProjectProductLinks(project.id, apiClient, signal),
          { forceRefresh },
        );
        if (!signal?.aborted) {
          setLinkedProducts(res.links);
          setCatalogProducts(res.catalogProducts);
        }
      } catch {
        if (!signal?.aborted) {
          setLinkedProducts([]);
          setCatalogProducts([]);
        }
      } finally {
        if (!signal?.aborted) setLinkedProductsLoading(false);
      }
    },
    [apiClient, cachedLinksBundle, linksCacheKey, project, swrScopeKey],
  );

  const loadProjectDetailData = useCallback(
    async (signal?: AbortSignal, forceRefresh = false) => {
      if (!project) return;
      // Execute all 3 project detail reads concurrently (eliminating 3-step sequential waterfall!)
      const bundle = await swrFetch(
        swrScopeKey,
        detailCacheKey,
        async () => {
          const [detailRes, issuesRes, tsRes] = await Promise.all([
            project.source === 'native'
              ? fetchIpdProjectDetail(project.id, signal).catch(() => null)
              : Promise.resolve(null),
            fetchIpdIssues({ projectId: project.id, excludeRisk: true }).catch(() => null),
            fetchIpdTimesheets({ projectId: project.id }).catch(() => null),
          ]);
          return {
            ipdDetail: detailRes?.project?.workItemId === project.id ? detailRes : null,
            criticalOpenCount: Number.isFinite(issuesRes?.criticalOpenCount)
              ? issuesRes!.criticalOpenCount
              : null,
            hoursScope: (tsRes?.scope === 'all' ? 'all' : 'self') as 'self' | 'all',
            totalHours: Number.isFinite(tsRes?.totalHours)
              ? Math.round(tsRes!.totalHours * 10) / 10
              : null,
          };
        },
        { forceRefresh },
      );
      if (signal?.aborted) return;
      setIpdDetail(bundle.ipdDetail);
      setCriticalOpenCount(bundle.criticalOpenCount);
      setHoursScope(bundle.hoursScope);
      setTotalHours(bundle.totalHours);
    },
    [detailCacheKey, project, swrScopeKey],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    void loadProjectDetailData(ctrl.signal);
    void loadLinkedProducts(ctrl.signal);
    return () => ctrl.abort();
  }, [loadProjectDetailData, loadLinkedProducts]);

  const activeStageMeta = useMemo(
    () =>
      PROJECT_DETAIL_STAGES.find((s) => s.key === selectedStageKey) ??
      PROJECT_DETAIL_STAGES[0]!,
    [selectedStageKey],
  );

  const stageSteps = useMemo(
    () => buildStageSteps(activeStageMeta.key, workflowNodes),
    [activeStageMeta.key, workflowNodes],
  );

  const totalStageNodes = useMemo(
    () => stageSteps.reduce((acc, s) => acc + s.totalCount, 0),
    [stageSteps],
  );

  const checklist = useMemo(
    () => buildStageChecklist(activeStageMeta, workflowNodes, ipdDetail, trVerdict, gateKey),
    [activeStageMeta, workflowNodes, ipdDetail, trVerdict, gateKey],
  );

  useEffect(() => {
    setTrVerdict(null);
    if (!project || !ipdDetail || project.source !== 'native' || !checklist.gateNodeKey) {
      return;
    }
    const ctrl = new AbortController();
    evaluateIpdTr({ projectId: project.id, nodeKey: checklist.gateNodeKey }, ctrl.signal)
      .then((res) => {
        if (!ctrl.signal.aborted) setTrVerdict(res);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setTrVerdict(null);
      });
    return () => ctrl.abort();
  }, [project, ipdDetail, checklist.gateNodeKey]);

  const tabGlide = useHorizontalGlide(
    `${projectId}:${activeTab}`,
    '.rd-pd-tab-btn[aria-selected="true"]',
  );

  const isStepExpanded = useCallback(
    (stepId: string, stepState: 'done' | 'active' | 'pending', index: number, hasActive: boolean) => {
      if (Object.prototype.hasOwnProperty.call(expandedSteps, stepId)) {
        return Boolean(expandedSteps[stepId]);
      }
      if (totalStageNodes <= 12) return true;
      if (stepState === 'active') return true;
      if (stepState === 'done') return false;
      return !hasActive && index === 0;
    },
    [expandedSteps, totalStageNodes],
  );

  const handleToggleStep = useCallback(
    (stepId: string, currentlyExpanded: boolean) => {
      setExpandedSteps((prev) => ({ ...prev, [stepId]: !currentlyExpanded }));
    },
    [],
  );

  const handleToggleChecklistItem = useCallback(
    async (item: StageChecklistItem) => {
      const node = ipdDetail?.nodes.find(n => n.nodeKey === item.nodeKey);
      if (isReadOnly || !project || !node || !item.backedByCriterion || togglingId || sendingFeishu) return;
      const nextChecked = !item.checked;
      setTogglingId(item.id);
      setFeishuError(null);
      setFeishuReceipt(null);
      try {
        await toggleIpdPreReview({
          projectId: project.id,
          nodeKey: item.nodeKey,
          itemKey: item.itemKey,
          expectedLockVersion: node.lockVersion,
          isChecked: nextChecked,
          verdict: nextChecked ? 'pass' : 'fail',
        });
        invalidateSwr(`project:detail:${project.id}`);
        await loadProjectDetailData(undefined, true);
        await onDataChanged?.();
      } catch (err) {
        onToast?.(errorText(err, '更新评审清单状态失败'));
      } finally {
        setTogglingId(null);
      }
    },
    [isReadOnly, project, ipdDetail, togglingId, sendingFeishu, loadProjectDetailData, onDataChanged, onToast],
  );

  const handleLaunchFeishuReview = useCallback(async () => {
    if (isReadOnly || !project || !checklist.canLaunchFeishu || !!togglingId || sendingFeishu) return;
    setSendingFeishu(true);
    setFeishuReceipt(null);
    setFeishuError(null);
    try {
      const receipt = await sendIpdFeishuCard({
        projectId: project.id,
        nodeKey: checklist.gateNodeKey,
        cardKind: 'tr_review',
        expectedLockVersion: checklist.gateNodeLockVersion,
        targetRole: checklist.gateOwnerRole,
        dryRun: true,
      });
      setFeishuReceipt(receipt);
      onToast?.(`${activeStageMeta.shortLabel} 飞书评审预演完成，未发送消息`);
    } catch (err) {
      const msg = errorText(err, '发起飞书评审失败');
      setFeishuError(msg);
      onToast?.(msg);
    } finally {
      setSendingFeishu(false);
    }
  }, [
    isReadOnly,
    project,
    togglingId,
    checklist.canLaunchFeishu,
    checklist.gateNodeKey,
    checklist.gateNodeLockVersion,
    checklist.gateOwnerRole,
    sendingFeishu,
    activeStageMeta.shortLabel,
    onToast,
  ]);

  const selectedNode = useMemo(
    () => (selectedNodeKey ? workflowNodes.find((n) => n.k === selectedNodeKey) ?? null : null),
    [selectedNodeKey, workflowNodes],
  );
  const selectedNodeDetail = useMemo(
    () =>
      selectedNodeKey && ipdDetail
        ? ipdDetail.nodes.find((n) => n.nodeKey === selectedNodeKey) ?? null
        : null,
    [selectedNodeKey, ipdDetail],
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

  const progressRatio =
    checklist.totalCount > 0 ? checklist.passedCount / checklist.totalCount : 0;
  const strokeOffset = GAUGE_CIRCUMFERENCE * (1 - progressRatio);
  const hasActiveStep = stageSteps.some((s) => s.state === 'active');

  const projectOptions = snapshot.projects
    .filter((p) => !p.tst || p.id === project.id)
    .map((p) => ({ value: p.id, label: p.n }));
  const singleProjectOption = [
    { projectId: project.id, projectName: project.n, ...(project.ln ? { productLine: project.ln } : {}) },
  ];

  const renderNodeStatusIcon = (node: WorkflowNode) => {
    if (node.s === 'finished') {
      return <CheckCircle2 size={15} aria-hidden="true" style={{ color: 'var(--rd-pd-emerald)' }} />;
    }
    if (node.dl > 0) {
      return <AlertCircle size={15} aria-hidden="true" style={{ color: 'var(--destructive)' }} />;
    }
    if (node.s === 'doing') {
      return <Clock size={15} aria-hidden="true" style={{ color: 'var(--primary)' }} />;
    }
    return <Clock size={15} aria-hidden="true" style={{ color: 'var(--muted-foreground)' }} />;
  };

  const renderNodeStatusText = (node: WorkflowNode) => {
    if (node.s === 'finished') return { label: '已完成', tone: 'ok' as const };
    if (node.dl > 0) return { label: `延期 ${node.dl} 天`, tone: 'danger' as const };
    if (node.s === 'doing') return { label: '进行中', tone: 'active' as const };
    return { label: '未开始', tone: 'quiet' as const };
  };

  const renderChecklistGroup = (title: string, items: StageChecklistItem[], isVetoGroup: boolean) => {
    if (items.length === 0) return null;
    return (
      <div className="rd-pd-check-group" data-checklist-group={isVetoGroup ? 'veto' : 'regular'}>
        <div className="rd-pd-check-group-title">
          <span>{title}</span>
          <span>
            {items.filter((i) => i.checked).length}/{items.length}
          </span>
        </div>
        {items.map((item) => {
          const vetoBlocked = item.isVeto && !item.checked;
          return (
            <button
              key={item.id}
              type="button"
              role="checkbox"
              aria-checked={item.checked}
              disabled={isReadOnly || !item.backedByCriterion || !!togglingId || sendingFeishu}
              className="rd-pd-check-item"
              data-checklist-item={item.itemKey}
              data-checked={item.checked ? 'true' : 'false'}
              data-veto={item.isVeto ? 'true' : 'false'}
              data-veto-blocked={vetoBlocked ? 'true' : 'false'}
              onClick={() => void handleToggleChecklistItem(item)}
            >
              <span className="rd-pd-check-box" aria-hidden="true">
                {item.checked && <Check size={12} strokeWidth={2.5} />}
              </span>
              <span className="rd-pd-check-content">
                <span className="rd-pd-check-title">{item.title}</span>
                <span className="rd-pd-check-note">{item.note}</span>
              </span>
              {vetoBlocked && (
                <span className="rd-pd-veto-tag">阻断</span>
              )}
            </button>
          );
        })}
      </div>
    );
  };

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
          </div>
          <div className="rd-pd-meta-line">
            <span className="rd-pd-meta-item">
              <AtSign size={13} aria-hidden="true" />
              <span>PDT 经理</span>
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
              {project.rel && !project.fin && project.od > 0 && (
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

      {/* 6-Stage Continuous Progress Ruler */}
      <div className="rd-pd-ruler-wrap">
        <div className="rd-pd-ruler" role="group" aria-label="IPD 6阶段推进标尺">
          {PROJECT_DETAIL_STAGES.map((stage, idx) => {
            const stageState =
              idx < currentStageIndex
                ? 'done'
                : idx === currentStageIndex
                  ? 'current'
                  : 'upcoming';
            const connectorState =
              idx < currentStageIndex
                ? 'done'
                : idx === currentStageIndex
                  ? 'probing'
                  : 'upcoming';
            const isSelected = stage.key === activeStageMeta.key;
            return (
              <div className="rd-pd-stage-cell" key={stage.key}>
                {idx < PROJECT_DETAIL_STAGES.length - 1 && (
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
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* 8 Project-Specific Tabs with Sliding Indicator */}
      <div
        className="rd-pd-tabs-bar"
        role="tablist"
        aria-label="研发项目详情页签"
        ref={tabGlide.containerRef}
      >
        {PROJECT_DETAIL_TABS.map((tab) => {
          const selected = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={selected}
              data-project-tab={tab.key}
              className="rd-pd-tab-btn"
              onClick={() => { setActiveTab(tab.key); if (tab.key !== 'tasks') setCreateRequest(0); }}
            >
              {tab.label}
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

      {/* Tab Content Area */}
      <div className="rd-pd-panel" key={activeTab} role="tabpanel" aria-label={PROJECT_DETAIL_TABS.find((t) => t.key === activeTab)?.label}>
        {activeTab === 'overview' && (
          <div data-project-subview="overview">
            {/* Explicit Linked Products & Target Versions Card */}
            <div className="rd-pd-subview-pad" style={{ paddingBottom: 0 }}>
              <div
                data-project-linked-products="true"
                style={{
                  background: 'var(--card)',
                  border: '1px solid var(--border)',
                  borderRadius: 'var(--radius-lg, 10px)',
                  padding: '14px 18px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <Link2 size={15} aria-hidden="true" />
                    <h2 className="rd-pd-section-title" style={{ margin: 0 }}>
                      关联产品与目标版本
                    </h2>
                    {!linkedProductsLoading && linkedProducts.length === 0 && (
                      <span data-unlinked-product-badge="true">
                        <StatusPill tone="warn">未显式关联产品</StatusPill>
                      </span>
                    )}
                    {!linkedProductsLoading && linkedProducts.length > 0 && (
                      <StatusPill tone="ok">已显式关联 {linkedProducts.length} 项</StatusPill>
                    )}
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    data-overview-goto-bom="true"
                    onClick={() => setActiveTab('bom')}
                  >
                    <span>{linkedProducts.length > 0 ? '查看项目 BOM' : '前往 BOM 绑定'}</span>
                    <ArrowRight size={13} aria-hidden="true" />
                  </Button>
                </div>

                {linkedProductsLoading ? (
                  <div className="rd-pd-section-sub" role="status">
                    正在核对产品-项目显式绑定台账…
                  </div>
                ) : linkedProducts.length === 0 ? (
                  <div className="rd-pd-section-sub">
                    当前项目尚未在显式绑定台账中关联受控产品与目标版本（系统不按项目名称或编码自动猜测）。
                  </div>
                ) : (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
                      gap: 10,
                    }}
                  >
                    {linkedProducts.map((entry) => (
                      <div
                        key={entry.link.id}
                        data-linked-product-card={entry.product.product_code}
                        style={{
                          padding: '10px 12px',
                          borderRadius: 'var(--radius-md, 8px)',
                          border: '1px solid var(--border)',
                          background: 'var(--background)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                          <strong style={{ fontSize: 13.5, color: 'var(--foreground)' }}>
                            {entry.product.display_name}
                          </strong>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            {entry.link.is_primary && <StatusPill tone="info">主交付</StatusPill>}
                            <StatusPill tone="quiet">
                              {PRODUCT_LINK_ROLE_LABELS[entry.link.link_role] ?? entry.link.link_role}
                            </StatusPill>
                          </div>
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px', fontSize: 12, color: 'var(--muted-foreground)' }}>
                          <span className="font-mono">{entry.product.product_code}</span>
                          {entry.targetVersion ? (
                            <>
                              <span data-linked-version={entry.targetVersion.version_code}>
                                目标版本：{entry.targetVersion.version_code}（
                                {PRODUCT_VERSION_TRACK_LABELS[entry.targetVersion.version_track] ??
                                  entry.targetVersion.version_track}
                                ）
                              </span>
                              {entry.targetVersion.bom_key && (
                                <span className="font-mono">
                                  BOM：{entry.targetVersion.bom_key}
                                  {entry.targetVersion.bom_plant ? ` / ${entry.targetVersion.bom_plant}` : ''}
                                </span>
                              )}
                            </>
                          ) : (
                            <span>目标版本：待绑定</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Stage Progress Steps + Readiness & KPI Overview */}
            <div className="rd-pd-cockpit">
              <div className="rd-pd-flow-col">
                {stageSteps.length === 0 ? (
                  <div className="rd-pd-empty">
                    当前「{activeStageMeta.label}」阶段暂无流程节点记录。
                  </div>
                ) : (
                  <div className="rd-pd-steps">
                    {stageSteps.map((step, idx) => {
                      const unwrapped = step.nodes.length === 1 || stageSteps.length === 1;
                      const expanded = unwrapped || isStepExpanded(step.id, step.state, idx, hasActiveStep);
                      const taskRows = (
                        <div className={`rd-pd-task-list${unwrapped ? ' rd-pd-task-list--unwrapped' : ''}`}>
                          {step.nodes.map((node) => {
                            const ownerText = node.ow[0] || node.rl || '待分配';
                            const statusText = renderNodeStatusText(node);
                            return (
                              <button
                                key={node.k}
                                type="button"
                                className="rd-pd-task-row"
                                data-task-node={node.k}
                                tabIndex={expanded ? 0 : -1}
                                onClick={() => { setSelectedNodeKey(node.k); setSheetOpen(true); }}
                              >
                                {renderNodeStatusIcon(node)}
                                <span className="rd-pd-task-name">{node.n}</span>
                                <span className="rd-pd-owner">{ownerText}</span>
                                <span className="rd-pd-due">{node.ef || '待排期'}</span>
                                <span className="rd-pd-status-text" data-tone={statusText.tone}>
                                  {statusText.label}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      );
                      return (
                        <div
                          key={step.id}
                          className="rd-pd-step"
                          data-step-id={step.id}
                          data-step-state={step.state}
                        >
                          <div className="rd-pd-step-rail" aria-hidden="true">
                            <span className="rd-pd-step-badge">
                              {step.state === 'done' ? <Check size={12} strokeWidth={2.5} /> : step.order}
                            </span>
                            {idx < stageSteps.length - 1 && <span className="rd-pd-step-line" />}
                          </div>

                          <div className="rd-pd-step-card">
                            {unwrapped ? (
                              taskRows
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="rd-pd-step-header"
                                  aria-expanded={expanded}
                                  data-step-toggle={step.id}
                                  onClick={() => handleToggleStep(step.id, expanded)}
                                >
                                  <span className="rd-pd-step-header-left">
                                    {expanded ? (
                                      <ChevronDown size={15} aria-hidden="true" />
                                    ) : (
                                      <ChevronRight size={15} aria-hidden="true" />
                                    )}
                                    <span className="rd-pd-step-title">{step.title}</span>
                                  </span>
                                  <span className="rd-pd-step-summary">
                                    已完成 {step.doneCount}/{step.totalCount}
                                  </span>
                                </button>

                                <div className="rd-pd-collapse" aria-hidden={!expanded} data-expanded={expanded ? 'true' : 'false'}>
                                  <div className="rd-pd-collapse-inner">
                                    {taskRows}
                                  </div>
                                </div>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <aside className="rd-pd-checklist-col" aria-label={`${activeStageMeta.shortLabel} 概览摘要`}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <h2 className="rd-pd-section-title">
                    {activeStageMeta.shortLabel} 阶段准备度
                  </h2>
                  <Button
                    size="sm"
                    variant="outline"
                    data-overview-goto-reviews="true"
                    onClick={() => setActiveTab('reviews')}
                  >
                    <span>进入评审</span>
                    <ArrowRight size={13} aria-hidden="true" />
                  </Button>
                </div>

                {checklist.totalCount === 0 ? (
                  <div className="rd-pd-empty">当前阶段暂无评审清单项</div>
                ) : (
                  <div className="rd-pd-gauge-card" data-overview-readiness-gauge="true">
                    <svg className="rd-pd-gauge-svg" viewBox="0 0 56 56" aria-hidden="true">
                      <circle className="rd-pd-gauge-track" cx="28" cy="28" r={GAUGE_RADIUS} />
                      <circle
                        className="rd-pd-gauge-fill"
                        cx="28"
                        cy="28"
                        r={GAUGE_RADIUS}
                        strokeDasharray={GAUGE_CIRCUMFERENCE}
                        strokeDashoffset={strokeOffset}
                        data-complete={checklist.allPassed ? 'true' : 'false'}
                        data-blocked={checklist.vetoBlockedCount > 0 ? 'true' : 'false'}
                      />
                    </svg>
                    <div className="rd-pd-gauge-text">
                      <span className="rd-pd-gauge-ratio">
                        {Math.round(progressRatio * 100)}% 准备度
                      </span>
                      <span
                        className="rd-pd-verdict"
                        data-state={
                          checklist.vetoBlockedCount > 0
                            ? 'blocked'
                            : checklist.allPassed
                              ? 'ready'
                              : 'pending'
                        }
                      >
                        {checklist.vetoBlockedCount > 0
                          ? `存在 ${checklist.vetoBlockedCount} 项一票否决未通过`
                          : checklist.allPassed
                            ? '全部准出项已通过'
                            : `还差 ${checklist.totalCount - checklist.passedCount} 项交付件待确认`}
                      </span>
                    </div>
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div className="rd-pd-kpi" data-overview-kpi="critical-defects">
                    <span className="rd-pd-kpi-label">未结严重缺陷</span>
                    <span className="rd-pd-kpi-value" data-danger={(criticalOpenCount ?? 0) > 0 ? 'true' : 'false'}>
                      {criticalOpenCount ?? '—'}
                    </span>
                  </div>
                  <div className="rd-pd-kpi" data-overview-kpi="total-hours">
                    <span className="rd-pd-kpi-label">{hoursScope === 'self' ? '本人累计工时' : '累计工时'}</span>
                    <span className="rd-pd-kpi-value">
                      {totalHours == null ? '—' : `${totalHours} h`}
                    </span>
                  </div>
                </div>
              </aside>
            </div>
          </div>
        )}

        {activeTab === 'requirements' && (
          <div className="rd-pd-subview-pad" data-project-subview="requirements">
            <RequirementsView
              readOnly={isReadOnly}
              projectId={project.id}
              projectOptions={singleProjectOption}
            />
          </div>
        )}

        {activeTab === 'tasks' && (
          <div className="rd-pd-subview-pad" data-project-subview="tasks">
            <TasksWbsView
              readOnly={!canEditProject}
              createRequest={createRequest}
              projectId={project.id}
              currentUserId={currentUser?.id}
              projectOptions={singleProjectOption}
            />
          </div>
        )}

        {activeTab === 'risks' && (
          <div className="rd-pd-subview-pad" data-project-subview="risks">
            <RisksView
              readOnly={isReadOnly}
              projectId={project.id}
              projectOptions={singleProjectOption}
            />
          </div>
        )}

        {activeTab === 'issues' && (
          <div className="rd-pd-subview-pad" data-project-subview="issues">
            <UnifiedIssuesView
              readOnly={isReadOnly}
              projectId={project.id}
              projectOptions={singleProjectOption}
            />
          </div>
        )}

        {activeTab === 'reviews' && (
          <div data-project-subview="reviews">
            <div className="rd-pd-subview-pad" style={{ paddingBottom: 0, display: 'flex', justifyContent: 'flex-end' }}>
              <Button
                size="sm"
                variant={showAiPrereview ? 'secondary' : 'outline'}
                data-toggle-ai-prereview="true"
                aria-pressed={showAiPrereview}
                onClick={() => setShowAiPrereview((prev) => !prev)}
              >
                <Sparkles size={14} aria-hidden="true" />
                <span>{showAiPrereview ? '收起 AI 预审' : '展开 AI 预审'}</span>
              </Button>
            </div>

            {showAiPrereview && (
              <div className="rd-pd-subview-pad" style={{ paddingBottom: 0 }}>
                <AiPrereviewPanel lockedProjectId={project.id} readOnly={isReadOnly} apiClient={apiClient} onToast={onToast} />
              </div>
            )}

            <div className="rd-pd-cockpit">
            {/* Left Column: Vertical Sequential Flow */}
            <div className="rd-pd-flow-col">
              {stageSteps.length === 0 ? (
                <div className="rd-pd-empty">
                  当前「{activeStageMeta.label}」阶段暂无流程节点记录。
                </div>
              ) : (
                <div className="rd-pd-steps">
                  {stageSteps.map((step, idx) => {
                    const unwrapped = step.nodes.length === 1 || stageSteps.length === 1;
                    const expanded = unwrapped || isStepExpanded(step.id, step.state, idx, hasActiveStep);
                    const taskRows = (
                      <div className={`rd-pd-task-list${unwrapped ? ' rd-pd-task-list--unwrapped' : ''}`}>
                        {step.nodes.map((node) => {
                          const ownerText = node.ow[0] || node.rl || '待分配';
                          const statusText = renderNodeStatusText(node);
                          return (
                            <button
                              key={node.k}
                              type="button"
                              className="rd-pd-task-row"
                              data-task-node={node.k}
                              tabIndex={expanded ? 0 : -1}
                              onClick={() => { setSelectedNodeKey(node.k); setSheetOpen(true); }}
                            >
                              {renderNodeStatusIcon(node)}
                              <span className="rd-pd-task-name">{node.n}</span>
                              <span className="rd-pd-owner">{ownerText}</span>
                              <span className="rd-pd-due">{node.ef || '待排期'}</span>
                              <span className="rd-pd-status-text" data-tone={statusText.tone}>
                                {statusText.label}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    );
                    return (
                      <div
                        key={step.id}
                        className="rd-pd-step"
                        data-step-id={step.id}
                        data-step-state={step.state}
                      >
                        <div className="rd-pd-step-rail" aria-hidden="true">
                          <span className="rd-pd-step-badge">
                            {step.state === 'done' ? <Check size={12} strokeWidth={2.5} /> : step.order}
                          </span>
                          {idx < stageSteps.length - 1 && <span className="rd-pd-step-line" />}
                        </div>

                        <div className="rd-pd-step-card">
                          {unwrapped ? (
                            taskRows
                          ) : (
                            <>
                              <button
                                type="button"
                                className="rd-pd-step-header"
                                aria-expanded={expanded}
                                data-step-toggle={step.id}
                                onClick={() => handleToggleStep(step.id, expanded)}
                              >
                                <span className="rd-pd-step-header-left">
                                  {expanded ? (
                                    <ChevronDown size={15} aria-hidden="true" />
                                  ) : (
                                    <ChevronRight size={15} aria-hidden="true" />
                                  )}
                                  <span className="rd-pd-step-title">{step.title}</span>
                                </span>
                                <span className="rd-pd-step-summary">
                                  已完成 {step.doneCount}/{step.totalCount}
                                </span>
                              </button>

                              <div className="rd-pd-collapse" aria-hidden={!expanded} data-expanded={expanded ? 'true' : 'false'}>
                                <div className="rd-pd-collapse-inner">
                                  {taskRows}
                                </div>
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right Column: Stage Review Checklist */}
            <aside className="rd-pd-checklist-col" aria-label={`${activeStageMeta.shortLabel} 评审清单`}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <h2 className="rd-pd-section-title" data-checklist-heading="true">
                  {activeStageMeta.shortLabel} 评审清单
                </h2>
                <span className="rd-pd-section-sub">
                  {checklist.passedCount}/{checklist.totalCount} 通过
                </span>
              </div>

              {checklist.gates.length > 1 && (
                <div role="group" aria-label="评审关口" className="rd-pd-gates">
                  {checklist.gates.map(gate => (
                    <Button key={gate.key} size="sm" variant={checklist.gateNodeKey === gate.key ? 'secondary' : 'outline'}
                      aria-pressed={checklist.gateNodeKey === gate.key} data-review-gate={gate.key}
                      disabled={sendingFeishu || !!togglingId}
                      onClick={() => {
                        setGateKey(gate.key);
                        setFeishuReceipt(null);
                        setFeishuError(null);
                      }}>
                      {gate.name}
                    </Button>
                  ))}
                </div>
              )}
              {checklist.totalCount === 0 ? (
                <div className="rd-pd-empty">当前阶段暂无评审清单项</div>
              ) : (
                <div className="rd-pd-gauge-card">
                  <svg className="rd-pd-gauge-svg" viewBox="0 0 56 56" aria-hidden="true">
                    <circle className="rd-pd-gauge-track" cx="28" cy="28" r={GAUGE_RADIUS} />
                    <circle
                      className="rd-pd-gauge-fill"
                      cx="28"
                      cy="28"
                      r={GAUGE_RADIUS}
                      strokeDasharray={GAUGE_CIRCUMFERENCE}
                      strokeDashoffset={strokeOffset}
                      data-complete={checklist.allPassed ? 'true' : 'false'}
                      data-blocked={checklist.vetoBlockedCount > 0 ? 'true' : 'false'}
                    />
                  </svg>
                  <div className="rd-pd-gauge-text">
                    <span className="rd-pd-gauge-ratio">
                      {Math.round(progressRatio * 100)}% 准备度
                    </span>
                    <span
                      className="rd-pd-verdict"
                      data-state={
                        checklist.vetoBlockedCount > 0
                          ? 'blocked'
                          : checklist.allPassed
                            ? 'ready'
                            : 'pending'
                      }
                    >
                      {checklist.vetoBlockedCount > 0
                        ? `存在 ${checklist.vetoBlockedCount} 项一票否决未通过，暂不可放行`
                        : checklist.allPassed
                          ? checklist.canLaunchFeishu && !isReadOnly ? '全部准出项已通过，可发起飞书评审' : '清单已通过'
                          : `还差 ${checklist.totalCount - checklist.passedCount} 项常规交付件待确认`}
                    </span>
                  </div>
                </div>
              )}

              {isReadOnly && (
                <div className="rd-pd-readonly-box" data-checklist-readonly="true">
                  <Lock size={14} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>{isNative ? '当前账号仅可查看评审清单。' : '飞书存量只读同步：评审清单仅支持查看。'}</span>
                </div>
              )}

              {renderChecklistGroup('一票否决', checklist.vetoItems, true)}
              {renderChecklistGroup('常规交付件', checklist.regularItems, false)}

              {!isReadOnly && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <button
                    type="button"
                    className="rd-pd-feishu-btn"
                    data-launch-feishu-review="true"
                    data-unlocked={checklist.canLaunchFeishu ? 'true' : 'false'}
                    disabled={!checklist.canLaunchFeishu || !!togglingId || sendingFeishu}
                    onClick={() => void handleLaunchFeishuReview()}
                  >
                    <Send size={14} aria-hidden="true" />
                    <span>
                      {sendingFeishu
                        ? '正在发起飞书评审…'
                        : `发起 ${activeStageMeta.shortLabel} 飞书评审`}
                    </span>
                  </button>

                  {feishuError && (
                    <div
                      role="alert"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 12,
                        color: 'var(--destructive)',
                      }}
                    >
                      <AlertTriangle size={14} aria-hidden="true" />
                      <span>{feishuError}</span>
                    </div>
                  )}

                  <div className="rd-pd-receipt-wrap" data-visible={Boolean(feishuReceipt)}>
                    <div>
                      {feishuReceipt && (
                        <div className="rd-pd-receipt" data-feishu-receipt="true" role="status">
                          <div style={{ fontWeight: 600, marginBottom: 4 }}>
                            飞书评审预演回执（{feishuReceipt.deliveryMode ?? 'dry_run'}）
                          </div>
                          <div>消息编号：{feishuReceipt.messageId}</div>
                          <div>审批角色：{checklist.gateOwnerRole}</div>
                          <div>发起时间：{feishuReceipt.sentAt}</div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </aside>
          </div>

          <div className="rd-pd-subview-pad" style={{ paddingTop: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <PlmTrReadinessCard
              readOnly={isReadOnly}
              projectId={project.id}
              material={linkedPartCode}
              onJumpPlm={(target) =>
                onNavigateToPlm({
                  tab: target.tab,
                  subTab: target.subTab,
                  productId: target.productId,
                })
              }
            />
            {checklist.gateNodeKey && (isNative || trVerdict) && (
              <div data-project-tr-gate-panel={checklist.gateNodeKey}>
                <TrGatePanel
                  projectId={project.id}
                  nodeKey={checklist.gateNodeKey}
                  apiClient={apiClient}
                  source={project.source}
                  lockVersion={checklist.gateNodeLockVersion}
                  verdict={trVerdict}
                  onDecisionSubmitted={async () => {
                    await loadProjectDetailData();
                    await onDataChanged?.();
                  }}
                />
              </div>
            )}
          </div>
        </div>
        )}

        {activeTab === 'timesheet' && (
          <div className="rd-pd-subview-pad" data-project-subview="timesheet">
            <TimesheetView
              readOnly={isReadOnly}
              fixedProjectId={project.id}
              apiClient={apiClient}
              projectOptions={singleProjectOption}
              currentUserId={currentUser?.id}
              isAdmin={currentUser?.isAdmin ?? false}
            />
          </div>
        )}

        {activeTab === 'bom' && (
          <div className="rd-pd-subview-pad" data-project-subview="bom">
            <ProjectBomWorkspace
              projectId={project.id}
              projectName={project.n}
              projectSource={project.source}
              readOnly={isReadOnly}
              apiClient={apiClient}
              linkedProducts={linkedProducts}
              linkedProductsLoading={linkedProductsLoading}
              catalogProducts={catalogProducts}
              fallbackPartCode={linkedPartCode}
              onLinkedProductsChanged={() => loadLinkedProducts()}
              onNavigateToPlm={onNavigateToPlm}
              onToast={onToast}
            />
          </div>
        )}
      </div>

      {/* Right-Side Sheet Drawer for Node/Task Details & @Colleague Comments */}
      <ProjectDetailNodeSheet
        open={sheetOpen && Boolean(selectedNode)}
        project={project}
        node={selectedNode}
        nodeDetail={selectedNodeDetail}
        isReadOnly={isReadOnly}
        onClose={() => setSheetOpen(false)}
        onUpdated={async () => {
          await loadProjectDetailData();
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

const PROJECT_STAGE_OPTIONS = ['立项', '概念', '计划', '开发', '验证', '发布'].map((v) => ({
  value: v,
  label: v,
}));

const PROJECT_STATUS_OPTIONS: Array<{ value: 'open' | 'done' | 'archived'; label: string }> = [
  { value: 'open', label: '进行中' },
  { value: 'done', label: '已完成' },
  { value: 'archived', label: '已归档' },
];

const PROJECT_GRADE_OPTIONS: Array<{ value: IpdProjectGrade; label: string }> = [
  { value: 'S', label: 'S 级（全新平台/重点）' },
  { value: 'A', label: 'A 级（标准整机）' },
  { value: 'B', label: 'B 级（衍生/快迭代）' },
];

function ProjectEditDrawer({
  open,
  project,
  roadmapItem,
  ipdDetail,
  onClose,
  onReloadLatest,
  onSaved,
}: {
  open: boolean;
  project: RdProject;
  roadmapItem?: RoadmapItem;
  ipdDetail: IpdProjectDetailResponse | null;
  onClose: () => void;
  onReloadLatest: () => Promise<void>;
  onSaved: () => Promise<void>;
}) {
  const isNative = project.source === 'native';
  const currentLockVersion =
    project.lockVersion ?? roadmapItem?.lockVersion ?? ipdDetail?.project.lockVersion ?? 1;
  const initialStatus: 'open' | 'done' | 'archived' =
    project.status ?? ipdDetail?.project.status ?? (project.fin ? 'done' : 'open');

  const manualRelease = isNative || project.releaseSource === 'manual';
  const initialRel = manualRelease ? project.rel ?? '' : '';
  const initialPvt = project.pvt ?? roadmapItem?.pvt ?? ipdDetail?.project.pvtDate ?? '';
  const initialLpdt = project.lpdtRoleCode ?? ipdDetail?.project.lpdtRoleCode ?? '';
  const initialProdCode =
    project.planningProductCode ?? ipdDetail?.project.planningProductCode ?? '';
  const initialGrade: IpdProjectGrade = project.grade ?? ipdDetail?.project.grade ?? 'A';
  const initialIsKey = project.lv === '公司级';

  const [name, setName] = useState(project.n);
  const [lineName, setLineName] = useState(project.ln);
  const [stage, setStage] = useState(project.st || '开发');
  const [status, setStatus] = useState<'open' | 'done' | 'archived'>(initialStatus);
  const [plannedReleaseDate, setPlannedReleaseDate] = useState(initialRel);
  const [pvtDate, setPvtDate] = useState(initialPvt);
  const [lpdtRoleCode, setLpdtRoleCode] = useState(initialLpdt);
  const [planningProductCode, setPlanningProductCode] = useState(initialProdCode);
  const [grade, setGrade] = useState<IpdProjectGrade>(initialGrade);
  const [isKeyProject, setIsKeyProject] = useState(initialIsKey);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isConflict, setIsConflict] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(project.n);
    setLineName(project.ln);
    setStage(project.st || '开发');
    setStatus(initialStatus);
    setPlannedReleaseDate(initialRel);
    setPvtDate(initialPvt);
    setLpdtRoleCode(initialLpdt);
    setPlanningProductCode(initialProdCode);
    setGrade(initialGrade);
    setIsKeyProject(initialIsKey);
    setErrorMsg(null);
    setIsConflict(false);
  }, [
    open,
    project.n,
    project.ln,
    project.st,
    initialStatus,
    initialRel,
    initialPvt,
    initialLpdt,
    initialProdCode,
    initialGrade,
    initialIsKey,
  ]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const payload: Parameters<typeof updateIpdProject>[0] = {
      projectId: project.id,
      expectedLockVersion: currentLockVersion,
    };
    const nextName = name.trim();
    const nextLine = lineName.trim();
    const nextRel = plannedReleaseDate.trim() || null;
    const nextPvt = pvtDate.trim() || null;
    const nextLpdt = lpdtRoleCode.trim() || null;
    const nextProdCode = planningProductCode.trim() || null;

    if (nextName && nextName !== project.n) payload.name = nextName;
    if (nextLine && nextLine !== project.ln) payload.lineName = nextLine;
    if (stage !== (project.st || '开发')) payload.stage = stage;
    if (status !== initialStatus) payload.status = status;
    if (nextRel !== (initialRel || null)) payload.plannedReleaseDate = nextRel;
    if (nextPvt !== (initialPvt || null)) payload.pvtDate = nextPvt;
    if (nextLpdt !== (initialLpdt || null)) payload.lpdtRoleCode = nextLpdt;
    if (nextProdCode !== (initialProdCode || null)) payload.planningProductCode = nextProdCode;
    if (grade !== initialGrade) payload.grade = grade;
    if (isKeyProject !== initialIsKey) payload.isKeyProject = isKeyProject;

    if (Object.keys(payload).length <= 2) {
      setErrorMsg('未检测到任何字段变更');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    setIsConflict(false);
    try {
      await updateIpdProject(payload);
      await onSaved();
    } catch (err: any) {
      setErrorMsg(errorText(err, '保存项目信息失败'));
      setIsConflict(err?.code === 'VERSION_CONFLICT' || err?.status === 409);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <SheetContent
        side="right"
        className="rd-pd-node-sheet"
        data-project-edit-drawer="true"
        style={{
          width: 'min(520px, 94vw)',
          padding: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxSizing: 'border-box',
        }}
      >
        <div
          data-project-edit-header="true"
          style={{
            padding: '20px 48px 16px 24px',
            borderBottom: '1px solid var(--border)',
            flexShrink: 0,
          }}
        >
          <SheetTitle>编辑项目 · {project.id}</SheetTitle>
          <SheetDescription style={{ marginTop: 4 }}>
            乐观锁版本 v{currentLockVersion}
            {!isNative && project.localEditedFields?.length
              ? ` · 已本地保留 ${project.localEditedFields.length} 项字段`
              : ''}
          </SheetDescription>
        </div>

        <form
          onSubmit={handleSubmit}
          style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}
        >
          <div
            data-project-edit-body="true"
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: '20px 24px',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            {!isNative && (
              <div
                data-meegle-sync-hint="project"
                style={{
                  padding: '8px 10px',
                  border: '1px solid var(--border)',
                  borderRadius: 'var(--radius)',
                  background: 'var(--muted)',
                  color: 'var(--muted-foreground)',
                  fontSize: 12,
                  lineHeight: 1.5,
                }}
              >
                来自飞书项目同步：本地修改字段将在后续增量或全量同步时自动保留，不被覆盖。
              </div>
            )}

            {errorMsg && (
              <div
                role="alert"
                data-project-edit-error="true"
                style={{
                  padding: '8px 10px',
                  borderRadius: 'var(--radius)',
                  border: '1px solid var(--destructive)',
                  color: 'var(--destructive)',
                  fontSize: 12.5,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <span>{errorMsg}</span>
                {isConflict && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-action="reload-latest-project"
                    onClick={() => void onReloadLatest()}
                  >
                    刷新最新
                  </Button>
                )}
              </div>
            )}

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>项目名称</span>
              <Input
                aria-label="项目名称"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                minLength={2}
                maxLength={160}
              />
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>IPD 阶段</span>
                <RdSelect
                  aria-label="IPD 阶段"
                  value={stage}
                  onValueChange={setStage}
                  options={PROJECT_STAGE_OPTIONS}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>项目状态</span>
                <RdSelect
                  aria-label="项目状态"
                  value={status}
                  onValueChange={(v) => setStatus(v as 'open' | 'done' | 'archived')}
                  options={PROJECT_STATUS_OPTIONS}
                />
              </label>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>产品线</span>
                <Input
                  aria-label="产品线"
                  value={lineName}
                  onChange={(e) => setLineName(e.target.value)}
                  maxLength={80}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>PDT 经理 / 负责人</span>
                <Input
                  aria-label="PDT 经理"
                  value={lpdtRoleCode}
                  onChange={(e) => setLpdtRoleCode(e.target.value)}
                  placeholder="例如：PDT经理"
                  maxLength={80}
                />
              </label>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>计划发布日</span>
                <Input
                  type="date"
                  aria-label="计划发布日"
                  value={plannedReleaseDate}
                  onChange={(e) => setPlannedReleaseDate(e.target.value)}
                />
                {!isNative && (
                  <small>{initialRel ? '清空后跟随发布评审排期' : `自动排期 · ${project.rel || '待排期'}，填写后优先使用手动日期`}</small>
                )}
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>PVT 试产日</span>
                <Input
                  type="date"
                  aria-label="PVT 试产日"
                  value={pvtDate}
                  onChange={(e) => setPvtDate(e.target.value)}
                />
              </label>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>项目等级</span>
                <RdSelect
                  aria-label="项目等级"
                  value={grade}
                  onValueChange={(v) => setGrade(v as IpdProjectGrade)}
                  options={PROJECT_GRADE_OPTIONS}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>规划产品编码</span>
                <Input
                  aria-label="规划产品编码"
                  value={planningProductCode}
                  onChange={(e) => setPlanningProductCode(e.target.value)}
                  placeholder="例如：PRD-001"
                  maxLength={120}
                />
              </label>
            </div>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <Checkbox
                aria-label="公司级重点项目"
                checked={isKeyProject}
                onCheckedChange={(checked) => setIsKeyProject(checked === true)}
              />
              <span>设为公司级重点项目</span>
            </label>
          </div>

          <div
            data-project-edit-footer="true"
            style={{
              padding: '16px 24px 20px',
              borderTop: '1px solid var(--border)',
              display: 'flex',
              justifyContent: 'flex-end',
              gap: 8,
              flexShrink: 0,
              background: 'var(--card)',
            }}
          >
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              取消
            </Button>
            <Button type="submit" data-project-edit-submit="true" disabled={saving}>
              {saving ? '保存中…' : '保存变更'}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
