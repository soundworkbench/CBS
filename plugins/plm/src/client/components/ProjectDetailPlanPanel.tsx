import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Edit3, FileText, History } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from '@soundworkbench/workbench-kit';
import { Button, EmptyState, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@soundworkbench/workbench-kit/table';
import {
  classifyPlanNode,
  isLevel1PlanMilestone,
  PLAN_REVIEWS,
  resolvePlanLevel,
  type PlanCompletionSummary,
  type StageKey,
} from '../../shared/ipd/planCompletionRate';
import type { RdProject, WorkflowNode } from '../../shared/types';
import {
  fetchIpdStageBaseline,
  updateIpdStageBaseline,
} from '../ipd/ipdEngineApi';
import type { StageBaselineResponse } from '../ipd/ipdApiTypes';
import type { IpdProjectDetailResponse } from '../ipd/index';
import { errorText } from '../api/feedback';
import { buildNodeHierarchy, detailStageSummaries, mapNodeToDetailStageKey } from './projectDetailModel';
import {
  useHasAccessControlProvider,
  useWorkbenchCapabilities,
} from '../access-control/AccessControlContext';
import {
  formatPlanRate,
  getProjectStagesForTemplate,
  PLAN_STAGE_LABELS,
  PRODUCT_DEV_FLOW_STAGES,
  PROJECT_STAGES,
  PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY,
  resolveProjectGradeLabel,
  resolveWarningLevel,
  stageTemplateKey,
  warningLevelMeta,
} from '../../shared/projectStages';

const LazyPlanCompletionAuditDrawer = React.lazy(async () => ({
  default: (await import('./PlanCompletionAuditDrawer')).PlanCompletionAuditDrawer,
}));
const LazyPlanChangeApplyDrawer = React.lazy(async () => ({
  default: (await import('../ipd-ops/ipdWave2bBundle')).PlanChangeApplyDrawer,
}));

export type PlanFilterScope = 'all' | 'mkt_plan' | 'eng_plan' | 'decision_review';

const FILTER_OPTIONS: ReadonlyArray<{ key: PlanFilterScope; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'mkt_plan', label: '营销二级计划' },
  { key: 'eng_plan', label: '研发二级计划' },
  { key: 'decision_review', label: '决策评审' },
];

const PLAN_CATEGORY_META: Record<'mkt_plan' | 'eng_plan' | 'decision_review', { label: string; tone: 'info' | 'warn' | 'quiet' }> = {
  decision_review: { label: '决策评审', tone: 'warn' },
  mkt_plan: { label: '营销二级', tone: 'info' },
  eng_plan: { label: '研发二级', tone: 'quiet' },
};

function nodeStatusMeta(status: WorkflowNode['s']): { label: string; tone: 'ok' | 'info' | 'quiet' | 'warn' } {
  if (status === 'finished') return { label: '已完成', tone: 'ok' };
  if (status === 'doing') return { label: '进行中', tone: 'info' };
  if (status === 'skipped') return { label: '已裁剪', tone: 'quiet' };
  return { label: '未开始', tone: 'quiet' };
}

function diffDays(start?: string | null, end?: string | null): number | null {
  if (!start || !end) return null;
  const s = Date.parse(start);
  const e = Date.parse(end);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return null;
  return Math.max(0, Math.round((e - s) / 86_400_000));
}

function nodeDurationDays(node: WorkflowNode): string {
  if (node.du != null && Number.isFinite(node.du)) return String(node.du);
  const d = diffDays(node.es ?? node.as, node.ef ?? node.af);
  return d != null ? String(d) : '—';
}

const PLAN_REVIEW_BY_STAGE = new Map<string, (typeof PLAN_REVIEWS)[number]>(
  PLAN_REVIEWS.map((r) => [r.stageKey, r]),
);

const EXTRA_STAGE_REVIEW_LABELS: Readonly<Record<string, string>> = {
  pr_charter: '预研立项评审',
  pr_scheme: '技术方案评审',
  pr_prototype: '原型机评审（导入决策）',
};

function isPlanReviewStageKey(stageKey: string): stageKey is StageKey {
  return PLAN_REVIEW_BY_STAGE.has(stageKey);
}

export interface ProjectDetailPlanViewProps {
  project: RdProject;
  workflowNodes: WorkflowNode[];
  ipdDetail: IpdProjectDetailResponse | null;
  templateKey?: string | null;
  canEdit: boolean;
  canEditBaseline?: boolean;
  onSelectNode?: (nodeKey: string) => void;
  onDataChanged?: () => void | Promise<void>;
  onToast?: (msg: string) => void;
}

export function ProjectDetailPlanView({
  project,
  workflowNodes,
  ipdDetail,
  templateKey,
  canEdit,
  canEditBaseline,
  onSelectNode,
  onDataChanged,
  onToast,
}: ProjectDetailPlanViewProps) {
  const hasAccessProvider = useHasAccessControlProvider();
  const { capabilities } = useWorkbenchCapabilities();
  const canMaintainBaseline =
    canEditBaseline !== undefined
      ? canEditBaseline
      : hasAccessProvider
        ? Boolean(canEdit && capabilities.canFreezeBaseline)
        : canEdit;
  const [baselineData, setBaselineData] = useState<StageBaselineResponse | null>(null);
  const [baselineLoading, setBaselineLoading] = useState(true);
  const [filterScope, setFilterScope] = useState<PlanFilterScope>('all');
  const [collapsedStages, setCollapsedStages] = useState<Record<string, boolean>>({});
  const [expandedParents, setExpandedParents] = useState<Record<string, boolean>>({});
  const [auditDrawer, setAuditDrawer] = useState<{ open: boolean; tab: 'audit' | 'changes' }>({
    open: false,
    tab: 'audit',
  });
  const [applyDrawer, setApplyDrawer] = useState<{
    open: boolean;
    initialNodeKey?: string;
    initialPlannedEnd?: string;
  }>({ open: false });

  // Stage baseline edit modal state
  const [editStageKey, setEditStageKey] = useState<StageKey | null>(null);
  const [editLockVersion, setEditLockVersion] = useState<number | null>(null);
  const [editPlannedEnd, setEditPlannedEnd] = useState('');
  const [editActualEnd, setEditActualEnd] = useState('');
  const [editInitialPlannedEnd, setEditInitialPlannedEnd] = useState('');
  const [editInitialActualEnd, setEditInitialActualEnd] = useState('');
  const [editDirtyFields, setEditDirtyFields] = useState<{ plannedEnd: boolean; actualEnd: boolean }>({
    plannedEnd: false,
    actualEnd: false,
  });
  const [editReason, setEditReason] = useState('');
  const [editApprovalNote, setEditApprovalNote] = useState('');
  const [savingBaseline, setSavingBaseline] = useState(false);
  const [refreshingBaseline, setRefreshingBaseline] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isConflict, setIsConflict] = useState(false);
  const [needPlanChangeApproval, setNeedPlanChangeApproval] = useState(false);

  const loadBaseline = useCallback(
    async (signal?: AbortSignal) => {
      if (!signal?.aborted) setBaselineLoading(true);
      try {
        const res = await fetchIpdStageBaseline(project.id, signal);
        if (!signal?.aborted) setBaselineData(res);
      } catch {
        // Fallback to project snapshot fields when API is unavailable
      } finally {
        if (!signal?.aborted) setBaselineLoading(false);
      }
    },
    [project.id],
  );

  useEffect(() => {
    setBaselineData(null);
    setEditStageKey(null);
    setEditLockVersion(null);
    setCollapsedStages({});
    setExpandedParents({});
    const ctrl = new AbortController();
    void loadBaseline(ctrl.signal);
    return () => ctrl.abort();
  }, [loadBaseline]);

  // Merge workflowNodes with live ipdDetail dates and owners if available
  const mergedNodes = useMemo<WorkflowNode[]>(() => {
    const detailByKey = new Map(
      (ipdDetail?.project.workItemId === project.id ? ipdDetail.nodes : []).map((n) => [n.nodeKey, n]),
    );
    return workflowNodes.map((node) => {
      const detail = detailByKey.get(node.k);
      if (!detail) return node;
      const detailOwners =
        typeof detail.ownerName === 'string' && detail.ownerName.trim()
          ? detail.ownerName.split('、').map((s) => s.trim()).filter(Boolean)
          : null;
      return {
        ...node,
        ef: detail.plannedEnd ?? node.ef,
        af: detail.actualEnd ?? node.af,
        es: detail.plannedStart ?? node.es,
        as: detail.actualStart ?? node.as,
        rl: detail.ownerRole || node.rl,
        ow: detailOwners ?? node.ow,
        planLevel: node.planLevel ?? resolvePlanLevel(node.k, detail.code || node.t),
      };
    });
  }, [workflowNodes, ipdDetail, project.id]);

  // Pre-classify every node using shared/ipd/planCompletionRate.ts
  const nodeCategoryMap = useMemo(() => {
    const map = new Map<string, 'mkt_plan' | 'eng_plan' | 'decision_review'>();
    for (const node of mergedNodes) {
      map.set(node.k, classifyPlanNode(node.k, node.t, node.planLevel));
    }
    return map;
  }, [mergedNodes]);

  const filterCounts = useMemo(() => {
    let mkt = 0;
    let eng = 0;
    let decision = 0;
    for (const node of mergedNodes) {
      const cat = nodeCategoryMap.get(node.k);
      if (cat === 'decision_review') decision++;
      else if (cat === 'mkt_plan') mkt++;
      else eng++;
    }
    return {
      all: mergedNodes.length,
      mkt_plan: mkt,
      eng_plan: eng,
      decision_review: decision,
    };
  }, [mergedNodes, nodeCategoryMap]);

  const resolvedTemplateKey = useMemo(
    () => stageTemplateKey({
      templateKey: templateKey ?? project.templateKey
        ?? (ipdDetail?.project.workItemId === project.id ? ipdDetail.project.templateKey : undefined),
      tpl: project.tpl,
    }),
    [templateKey, project.templateKey, project.tpl, project.id, ipdDetail],
  );

  const publicTask = resolvedTemplateKey === PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY;
  const templateStages = useMemo(() => {
    const raw = getProjectStagesForTemplate(resolvedTemplateKey);
    return raw === PROJECT_STAGES ? PRODUCT_DEV_FLOW_STAGES : raw;
  }, [resolvedTemplateKey]);

  // Group nodes into the current template's actual stages and build hierarchy per stage
  const stageRows = useMemo(() => {
    const validKeys = new Set<string>(templateStages.map((s) => s.key));
    const byStage = new Map<string, WorkflowNode[]>();
    for (const stage of templateStages) byStage.set(stage.key, []);
    for (const node of mergedNodes) {
      const rawStage = mapNodeToDetailStageKey(node, resolvedTemplateKey);
      const normalized = rawStage === 'pilot' && validKeys.has('verify') ? 'verify' : rawStage;
      const stageKey = validKeys.has(normalized) ? normalized : templateStages[0]?.key;
      if (stageKey) byStage.get(stageKey)?.push(node);
    }

    const matchesScope = (node: WorkflowNode): boolean => {
      if (filterScope === 'all') return true;
      return nodeCategoryMap.get(node.k) === filterScope;
    };

    return templateStages.map((stage) => {
      const allStageNodes = byStage.get(stage.key) ?? [];
      const { topLevelNodes, childrenByParent } = buildNodeHierarchy(allStageNodes);

      const visibleTopNodes: WorkflowNode[] = [];
      const visibleChildrenByParent = new Map<string, WorkflowNode[]>();

      for (const top of topLevelNodes) {
        const rawChildren = childrenByParent.get(top.k) ?? [];
        const matchedChildren = rawChildren.filter(matchesScope);
        const topMatches = matchesScope(top);
        if (filterScope === 'all') {
          visibleTopNodes.push(top);
          if (rawChildren.length > 0) visibleChildrenByParent.set(top.k, rawChildren);
        } else if (topMatches) {
          visibleTopNodes.push(top);
          if (matchedChildren.length > 0) visibleChildrenByParent.set(top.k, matchedChildren);
        } else if (matchedChildren.length > 0) {
          // Promote matching descendants directly when parent doesn't match the filter
          for (const child of matchedChildren) visibleTopNodes.push(child);
        }
      }

      const planReview = PLAN_REVIEW_BY_STAGE.get(stage.key);
      const gateNode = allStageNodes.find((n) => n.g === 1 || n.bd === 'gate');
      const reviewLabel = planReview?.label ?? EXTRA_STAGE_REVIEW_LABELS[stage.key] ?? gateNode?.n ?? '—';

      return {
        stageKey: stage.key,
        stageLabel: isPlanReviewStageKey(stage.key) ? PLAN_STAGE_LABELS[stage.key] : stage.label,
        reviewLabel,
        canEditStageBaseline: isPlanReviewStageKey(stage.key),
        topLevelNodes: visibleTopNodes,
        childrenByParent: visibleChildrenByParent,
        totalCount: allStageNodes.length,
      };
    });
  }, [mergedNodes, resolvedTemplateKey, templateStages, filterScope, nodeCategoryMap]);

  const summary: PlanCompletionSummary | null =
    baselineData?.planCompletionSummary ?? project.planCompletionSummary ?? null;
  const stageBaselines = baselineData?.stageBaselines ?? project.stageBaselines ?? [];
  const baselineByNodeKey = useMemo(
    () => new Map<string, (typeof stageBaselines)[number]>(stageBaselines.map((b) => [b.nodeKey, b])),
    [stageBaselines],
  );
  const stageSummaryByKey = useMemo(() => {
    const validKeys = new Set<string>(templateStages.map((s) => s.key));
    const summaries = detailStageSummaries(project, mergedNodes, ipdDetail);
    const map = new Map<string, (typeof summaries)[number]>();
    for (const item of summaries) {
      const key = item.key === 'pilot' && validKeys.has('verify') ? 'verify' : item.key;
      if (!map.has(key)) map.set(key, item);
    }
    return map;
  }, [project, mergedNodes, ipdDetail, templateStages]);
  const rate = baselineData?.planCompletionRate ?? project.planCompletionRate ?? summary?.rate ?? null;
  const warning = baselineData?.warningLevel ?? resolveWarningLevel(project);
  const warningInfo = warningLevelMeta(warning);
  const gradeLabel = baselineData?.projectGradeLabel ?? resolveProjectGradeLabel(project);
  const isCompanyGrade = gradeLabel === '公司级';
  const post322ChangeCount = summary?.changeCount ?? 0;
  const changeFactor = summary?.changeFactor ?? 0.9;
  const effectiveProjectLockVersion =
    baselineData?.lockVersion ?? (typeof project.lockVersion === 'number' ? project.lockVersion : 1);

  const passedCount = summary ? summary.items.filter((i) => i.passed).length : 0;
  const currentItem = summary?.items.find((i) => i.isCurrent) ?? null;
  const overdueDays = useMemo(() => {
    if (!currentItem?.plannedEnd || !summary?.asOf) return 0;
    if (summary.asOf <= currentItem.plannedEnd) return 0;
    return diffDays(currentItem.plannedEnd, summary.asOf) ?? 0;
  }, [currentItem, summary?.asOf]);

  const openEditBaseline = (stageKey: StageKey) => {
    const useBaselineSource = baselineData !== null;
    const sourceBaselines = useBaselineSource ? baselineData.stageBaselines : (project.stageBaselines ?? []);
    const sourceLockVersion = useBaselineSource
      ? baselineData.lockVersion
      : typeof project.lockVersion === 'number'
        ? project.lockVersion
        : null;
    if (sourceLockVersion == null && baselineLoading) return;
    const existing = sourceBaselines.find((b) => b.stageKey === stageKey);
    const initialPlanned = existing?.plannedEnd ?? '';
    const initialActual = existing?.actualEnd ?? '';
    setEditStageKey(stageKey);
    setEditLockVersion(sourceLockVersion);
    setEditPlannedEnd(initialPlanned);
    setEditActualEnd(initialActual);
    setEditInitialPlannedEnd(initialPlanned);
    setEditInitialActualEnd(initialActual);
    setEditDirtyFields({ plannedEnd: false, actualEnd: false });
    setEditReason('');
    setEditApprovalNote('');
    setSaveError(sourceLockVersion == null ? '尚未获取到有效基线版本，请先刷新最新' : null);
    setIsConflict(sourceLockVersion == null);
    setNeedPlanChangeApproval(false);
  };

  const handlePlannedEndChange = (value: string) => {
    setEditPlannedEnd(value);
    const normalizedNext = value.trim() || null;
    const normalizedInitial = editInitialPlannedEnd.trim() || null;
    setEditDirtyFields((prev) => ({
      ...prev,
      plannedEnd: normalizedNext !== normalizedInitial,
    }));
  };

  const handleActualEndChange = (value: string) => {
    setEditActualEnd(value);
    const normalizedNext = value.trim() || null;
    const normalizedInitial = editInitialActualEnd.trim() || null;
    setEditDirtyFields((prev) => ({
      ...prev,
      actualEnd: normalizedNext !== normalizedInitial,
    }));
  };

  const handleRefreshBaseline = async () => {
    if (!editStageKey) return;
    setRefreshingBaseline(true);
    setSaveError(null);
    try {
      const latest = await fetchIpdStageBaseline(project.id);
      setBaselineData(latest);
      setEditLockVersion(latest.lockVersion);
      const latestStage = latest.stageBaselines.find((b) => b.stageKey === editStageKey);
      const nextPlanned = latestStage?.plannedEnd ?? '';
      const nextActual = latestStage?.actualEnd ?? '';
      setEditInitialPlannedEnd(nextPlanned);
      setEditInitialActualEnd(nextActual);
      if (!editDirtyFields.plannedEnd) {
        setEditPlannedEnd(nextPlanned);
      }
      if (!editDirtyFields.actualEnd) {
        setEditActualEnd(nextActual);
      }
      setEditDirtyFields((prev) => ({
        plannedEnd: prev.plannedEnd && (editPlannedEnd.trim() || null) !== (nextPlanned.trim() || null),
        actualEnd: prev.actualEnd && (editActualEnd.trim() || null) !== (nextActual.trim() || null),
      }));
      setIsConflict(false);
      onToast?.('已刷新最新阶段基线，请确认日期后重新保存');
    } catch (err: any) {
      setSaveError(errorText(err, '刷新最新阶段基线失败'));
    } finally {
      setRefreshingBaseline(false);
    }
  };

  const handleSaveBaseline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editStageKey || isConflict || refreshingBaseline) return;
    const trimmedReason = editReason.trim();
    if (!trimmedReason) {
      setSaveError('请填写基线变更原因');
      return;
    }
    const normalizedPlanned = editPlannedEnd.trim() || null;
    const normalizedActual = editActualEnd.trim() || null;
    const initialPlanned = editInitialPlannedEnd.trim() || null;
    const initialActual = editInitialActualEnd.trim() || null;
    const plannedChanged = editDirtyFields.plannedEnd && normalizedPlanned !== initialPlanned;
    const actualChanged = editDirtyFields.actualEnd && normalizedActual !== initialActual;
    if (!plannedChanged && !actualChanged) {
      setSaveError('请至少修改计划完成时间或实际完成时间');
      return;
    }

    const trimmedApprovalNote = editApprovalNote.trim();
    const combinedReason =
      isCompanyGrade && trimmedApprovalNote
        ? `${trimmedReason}（审批说明：${trimmedApprovalNote}）`
        : trimmedReason;

    if (editLockVersion == null) {
      setIsConflict(true);
      setSaveError('尚未获取到有效基线版本，请先刷新最新');
      return;
    }

    const expectedLockVersion = editLockVersion;
    setSavingBaseline(true);
    setSaveError(null);
    setIsConflict(false);
    try {
      const payload: Parameters<typeof updateIpdStageBaseline>[0] = {
        projectId: project.id,
        stageKey: editStageKey,
        expectedLockVersion,
        reason: combinedReason,
        approved: false,
      };
      if (plannedChanged) payload.plannedEnd = normalizedPlanned;
      if (actualChanged) payload.actualEnd = normalizedActual;
      const res = await updateIpdStageBaseline(payload);
      setBaselineData((prev) => ({
        projectId: res.projectId,
        lockVersion: res.lockVersion,
        projectGradeLabel: res.projectGradeLabel,
        planCompletionRate: res.planCompletionRate,
        warningLevel: res.warningLevel,
        planCompletionSummary: res.planCompletionSummary,
        stageBaselines: res.stageBaselines,
        changes: [res.change, ...(prev?.changes ?? [])],
      }));
      setEditStageKey(null);
      setEditLockVersion(null);
      onToast?.(`${PLAN_STAGE_LABELS[editStageKey]}阶段基线已更新`);
      await onDataChanged?.();
    } catch (err: any) {
      if (err?.code === 'PLAN_CHANGE_APPROVAL_REQUIRED') {
        setNeedPlanChangeApproval(true);
      } else if (err?.status === 409 || err?.code === 'VERSION_CONFLICT') {
        setIsConflict(true);
      }
      setSaveError(errorText(err, '保存阶段基线失败'));
    } finally {
      setSavingBaseline(false);
    }
  };

  const toggleStage = (stageKey: string) => {
    setCollapsedStages((prev) => ({ ...prev, [stageKey]: !prev[stageKey] }));
  };

  const toggleParent = (nodeKey: string) => {
    setExpandedParents((prev) => ({ ...prev, [nodeKey]: !prev[nodeKey] }));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} data-project-plan-view="true">
      {/* Compact Plan Completion Rate Summary Bar */}
      <div
        data-plan-summary-bar="true"
        style={{
          background: 'var(--card)',
          border: '1px solid var(--border)',
          borderRadius: 'var(--radius-lg, 10px)',
          padding: '12px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>项目计划完成率</span>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span
                data-plan-summary-rate="true"
                style={{ fontSize: 20, fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: 'var(--foreground)' }}
              >
                {publicTask ? '不计入考核' : formatPlanRate(rate)}
              </span>
              {warningInfo.tone ? (
                <StatusPill tone={warningInfo.tone} data-plan-summary-warning={warning}>
                  {warningInfo.label}
                </StatusPill>
              ) : (
                <span data-plan-summary-warning="none" style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>
                  —
                </span>
              )}
              {!publicTask && post322ChangeCount > 0 && (
                <span data-plan-change-discount-badge="true">
                  <StatusPill tone="warn">
                    3.22 研发评审后变更 {post322ChangeCount} 次 · ×{changeFactor}^{post322ChangeCount}
                  </StatusPill>
                </span>
              )}
            </div>
          </div>

          {!publicTask && <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
            <div data-plan-metric="scored">
              <span style={{ color: 'var(--muted-foreground)' }}>参与计分 </span>
              <strong>{summary ? `${summary.scoredCount}/${summary.totalCount}` : '—'}</strong>
            </div>
            <div data-plan-metric="passed">
              <span style={{ color: 'var(--muted-foreground)' }}>已通过 </span>
              <strong>{summary ? passedCount : '—'}</strong>
            </div>
            <div data-plan-metric="placeholder">
              <span style={{ color: 'var(--muted-foreground)' }}>占位 </span>
              <strong>{summary ? summary.placeholderCount : '—'}</strong>
            </div>
            <div data-plan-metric="current-review">
              <span style={{ color: 'var(--muted-foreground)' }}>当前计分评审 </span>
              <strong>{currentItem ? currentItem.label : summary ? '全部完成' : '—'}</strong>
            </div>
            <div data-plan-metric="planned-overdue">
              <span style={{ color: 'var(--muted-foreground)' }}>计划日 </span>
              <strong>{currentItem?.plannedEnd ?? '—'}</strong>
              <span style={{ color: 'var(--muted-foreground)', marginLeft: 8 }}>逾期 </span>
              <strong style={{ color: overdueDays > 0 ? 'var(--destructive)' : 'var(--foreground)' }}>
                {overdueDays} 天
              </strong>
            </div>
          </div>}
        </div>

        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {canEdit && !publicTask && (
            <Button
              size="sm"
              data-plan-open-apply-change="true"
              onClick={() => setApplyDrawer({ open: true })}
            >
              <span>申请延期变更</span>
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            data-plan-open-audit="true"
            onClick={() => setAuditDrawer({ open: true, tab: 'audit' })}
          >
            <FileText size={13} aria-hidden="true" />
            <span>查看核算明细</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            data-plan-open-changes="true"
            onClick={() => setAuditDrawer({ open: true, tab: 'changes' })}
          >
            <History size={13} aria-hidden="true" />
            <span>变更记录</span>
          </Button>
        </div>
      </div>

      {/* Secondary Plan & 11-Node Decision Review Filter Bar */}
      <div
        role="group"
        aria-label="二级计划与决策评审筛选"
        data-plan-filter-bar="true"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {FILTER_OPTIONS.map((opt) => {
            const active = filterScope === opt.key;
            return (
              <Button
                key={opt.key}
                size="sm"
                variant={active ? 'secondary' : 'outline'}
                aria-pressed={active}
                data-plan-filter={opt.key}
                onClick={() => setFilterScope(opt.key)}
              >
                <span>{opt.label}</span>
                <span style={{ fontVariantNumeric: 'tabular-nums', opacity: 0.8 }}>
                  ({filterCounts[opt.key]})
                </span>
              </Button>
            );
          })}
        </div>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          {canEdit && !canMaintainBaseline && (
            <span
              data-baseline-readonly-hint="true"
              style={{ fontSize: 12, color: 'var(--muted-foreground)' }}
            >
              阶段基线由 PMO 或管理员维护
            </span>
          )}
          <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>
            项目等级：{gradeLabel}
          </span>
        </div>
      </div>

      {/* 6-Stage Collapsible Plan Table (clean indentation + chevrons, NO vertical tree lines) */}
      <div
        style={{
          background: 'var(--card)',
          border: '1px solid var(--border)',
          borderRadius: 'var(--radius-lg, 10px)',
          overflowX: 'auto',
        }}
        data-plan-stage-table="true"
      >
        <Table aria-label="阶段计划主表">
          <TableHeader>
            <TableRow>
              <TableHead scope="col">计划项</TableHead>
              <TableHead scope="col">角色</TableHead>
              <TableHead scope="col">负责人</TableHead>
              <TableHead scope="col">状态</TableHead>
              <TableHead scope="col" align="right">计划完成时间</TableHead>
              <TableHead scope="col" align="right">实际完成时间</TableHead>
              <TableHead scope="col" align="right">工期（天）</TableHead>
              <TableHead scope="col" align="right">计划完成率</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {stageRows.map((group) => {
              const isCollapsed = Boolean(collapsedStages[group.stageKey]);
              const stageBaseline = stageBaselines.find((b) => b.stageKey === group.stageKey);
              const reviewScoreItem = summary?.items.find((i) => i.stageKey === group.stageKey);
              const stageSummary = stageSummaryByKey.get(group.stageKey);
              const isCharter = group.stageKey === 'charter';
              const charterPassed = Boolean(summary?.charter?.passed);
              const stageCompleted = isCharter
                ? charterPassed || stageSummary?.status === 'passed'
                : Boolean(reviewScoreItem?.passed) || stageSummary?.status === 'passed';
              const stageIsCurrent = isCharter
                ? Boolean(summary?.charter?.applicable && !charterPassed && !stageCompleted)
                : Boolean(reviewScoreItem?.isCurrent && !stageCompleted);
              const stageRateText =
                isCharter
                  ? '起点不计分'
                  : reviewScoreItem?.score != null
                    ? `${(Math.round(reviewScoreItem.score * 10) / 10).toFixed(1)}%`
                    : '—';

              return (
                <React.Fragment key={group.stageKey}>
                  {/* Stage Header Row */}
                  <TableRow
                    data-plan-stage-row={group.stageKey}
                    style={{ background: 'var(--muted)' }}
                  >
                    <TableCell>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <button
                          type="button"
                          data-toggle-plan-stage={group.stageKey}
                          aria-expanded={!isCollapsed}
                          onClick={() => toggleStage(group.stageKey)}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            border: 0,
                            background: 'transparent',
                            padding: 0,
                            cursor: 'pointer',
                            color: 'var(--foreground)',
                            fontWeight: 600,
                            fontSize: 13,
                          }}
                        >
                          {isCollapsed ? (
                            <ChevronRight size={15} aria-hidden="true" />
                          ) : (
                            <ChevronDown size={15} aria-hidden="true" />
                          )}
                          <span>{group.stageLabel}阶段</span>
                          <span style={{ fontSize: 12, fontWeight: 400, color: 'var(--muted-foreground)', fontVariantNumeric: 'tabular-nums' }}>
                            ({group.topLevelNodes.length})
                          </span>
                        </button>
                        {canMaintainBaseline && group.canEditStageBaseline && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={baselineData === null && typeof project.lockVersion !== 'number' && baselineLoading}
                            data-edit-stage-baseline={group.stageKey}
                            onClick={() => openEditBaseline(group.stageKey as StageKey)}
                          >
                            <Edit3 size={12} aria-hidden="true" />
                            <span>维护基线</span>
                          </Button>
                        )}
                      </div>
                    </TableCell>
                    <TableCell style={{ color: 'var(--muted-foreground)', fontSize: 12 }}>
                      {group.reviewLabel}
                    </TableCell>
                    <TableCell style={{ color: 'var(--muted-foreground)', fontSize: 12 }}>—</TableCell>
                    <TableCell data-plan-stage-status={group.stageKey}>
                      {stageCompleted ? (
                        <StatusPill tone="ok" className="rd-pill-noshrink">已完成</StatusPill>
                      ) : stageIsCurrent ? (
                        <StatusPill tone="info" className="rd-pill-noshrink">当前阶段</StatusPill>
                      ) : stageSummary && stageSummary.status !== 'not_started' ? (
                        <StatusPill tone={stageSummary.tone} className="rd-pill-noshrink">{stageSummary.label}</StatusPill>
                      ) : (
                        <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>—</span>
                      )}
                    </TableCell>
                    <TableCell align="right" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', fontWeight: 500 }}>
                      {stageBaseline?.plannedEnd ?? '—'}
                    </TableCell>
                    <TableCell align="right" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', fontWeight: 500 }}>
                      {stageBaseline?.actualEnd ?? '—'}
                    </TableCell>
                    <TableCell align="right" style={{ fontVariantNumeric: 'tabular-nums', color: 'var(--muted-foreground)' }}>
                      —
                    </TableCell>
                    <TableCell align="right" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', fontWeight: 500 }}>
                      {stageRateText}
                    </TableCell>
                  </TableRow>

                  {/* Stage Task Rows */}
                  {!isCollapsed && group.topLevelNodes.map((node) => {
                    const children = group.childrenByParent.get(node.k) ?? [];
                    const hasChildren = children.length > 0;
                    const isParentExpanded = Boolean(expandedParents[node.k]);
                    const category = nodeCategoryMap.get(node.k) ?? 'eng_plan';
                    const isLevel1Milestone = category === 'decision_review' && isLevel1PlanMilestone(node.k);
                    const catMeta = isLevel1Milestone
                      ? { label: '一级计划', tone: 'warn' as const }
                      : PLAN_CATEGORY_META[category];
                    const statusInfo = nodeStatusMeta(node.s);
                    const baselineOverride = baselineByNodeKey.get(node.k);
                    const effectiveActualEnd = baselineOverride?.actualEnd ?? node.af ?? null;
                    const effectiveNodeForDuration =
                      effectiveActualEnd !== node.af ? { ...node, af: effectiveActualEnd } : node;

                    return (
                      <React.Fragment key={node.k}>
                        <TableRow data-plan-node-row={node.k} data-plan-category={category}>
                          <TableCell>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, paddingLeft: 18 }}>
                              {hasChildren ? (
                                <button
                                  type="button"
                                  data-toggle-plan-parent={node.k}
                                  aria-expanded={isParentExpanded}
                                  aria-label={`展开 ${node.n} 子任务`}
                                  onClick={() => toggleParent(node.k)}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    width: 18,
                                    height: 18,
                                    flexShrink: 0,
                                    border: 0,
                                    background: 'transparent',
                                    padding: 0,
                                    cursor: 'pointer',
                                    color: 'var(--muted-foreground)',
                                  }}
                                >
                                  {isParentExpanded ? (
                                    <ChevronDown size={13} aria-hidden="true" />
                                  ) : (
                                    <ChevronRight size={13} aria-hidden="true" />
                                  )}
                                </button>
                              ) : (
                                <span style={{ width: 18, display: 'inline-block', flexShrink: 0 }} aria-hidden="true" />
                              )}
                              <button
                                type="button"
                                className="rd-row-link"
                                style={{ textAlign: 'left', fontWeight: 500, minWidth: 0 }}
                                onClick={() => onSelectNode?.(node.k)}
                              >
                                {node.t ? `${node.t} ` : ''}{node.n}
                              </button>
                              <span
                                data-plan-node-badge={isLevel1Milestone ? 'level1_plan' : category}
                                style={{ display: 'inline-flex', flexShrink: 0 }}
                              >
                                <StatusPill
                                  tone={catMeta.tone}
                                  className="rd-pill-noshrink"
                                >
                                  {catMeta.label}
                                </StatusPill>
                              </span>
                            </div>
                          </TableCell>
                          <TableCell style={{ fontSize: 12, color: 'var(--muted-foreground)', whiteSpace: 'nowrap' }}>
                            {node.rl || '—'}
                          </TableCell>
                          <TableCell style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                            {node.ow?.length ? node.ow.join('、') : '待分配'}
                          </TableCell>
                          <TableCell>
                            <StatusPill tone={statusInfo.tone} className="rd-pill-noshrink">{statusInfo.label}</StatusPill>
                          </TableCell>
                          <TableCell align="right" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                            {onSelectNode && canEdit ? (
                              <button
                                type="button"
                                className="rd-row-link"
                                data-plan-schedule-trigger={node.k}
                                title="点击编辑节点排期"
                                style={{
                                  fontVariantNumeric: 'tabular-nums',
                                  color: node.ef ? 'var(--foreground)' : 'var(--muted-foreground)',
                                }}
                                onClick={() => onSelectNode(node.k)}
                              >
                                {node.ef ?? '排期'}
                              </button>
                            ) : (
                              node.ef ?? '—'
                            )}
                          </TableCell>
                          <TableCell
                            align="right"
                            data-plan-node-actual-end={node.k}
                            style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}
                          >
                            {effectiveActualEnd ?? '—'}
                          </TableCell>
                          <TableCell align="right" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                            {nodeDurationDays(effectiveNodeForDuration)}
                          </TableCell>
                          <TableCell align="right" style={{ fontVariantNumeric: 'tabular-nums', color: 'var(--muted-foreground)' }}>
                            —
                          </TableCell>
                        </TableRow>

                        {/* Level-3 Child Subtasks (clean indentation, NO vertical connecting lines) */}
                        {hasChildren && isParentExpanded && children.map((child) => {
                          const childStatus = nodeStatusMeta(child.s);
                          return (
                            <TableRow
                              key={child.k}
                              data-plan-child-row={child.k}
                              data-plan-parent-key={node.k}
                            >
                              <TableCell>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6, paddingLeft: 42 }}>
                                  <button
                                    type="button"
                                    className="rd-row-link"
                                    style={{ textAlign: 'left', fontSize: 12.5, minWidth: 0 }}
                                    onClick={() => onSelectNode?.(child.k)}
                                  >
                                    {child.t ? `${child.t} ` : ''}{child.n}
                                  </button>
                                  <StatusPill tone="quiet" className="rd-pill-noshrink">三级任务</StatusPill>
                                </div>
                              </TableCell>
                              <TableCell style={{ fontSize: 12, color: 'var(--muted-foreground)', whiteSpace: 'nowrap' }}>
                                {child.rl || '—'}
                              </TableCell>
                              <TableCell style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                                {child.ow?.length ? child.ow.join('、') : '待分配'}
                              </TableCell>
                              <TableCell>
                                <StatusPill tone={childStatus.tone} className="rd-pill-noshrink">{childStatus.label}</StatusPill>
                              </TableCell>
                              <TableCell align="right" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                                {onSelectNode && canEdit ? (
                                  <button
                                    type="button"
                                    className="rd-row-link"
                                    data-plan-schedule-trigger={child.k}
                                    title="点击编辑节点排期"
                                    style={{
                                      fontVariantNumeric: 'tabular-nums',
                                      color: child.ef ? 'var(--foreground)' : 'var(--muted-foreground)',
                                    }}
                                    onClick={() => onSelectNode(child.k)}
                                  >
                                    {child.ef ?? '排期'}
                                  </button>
                                ) : (
                                  child.ef ?? '—'
                                )}
                              </TableCell>
                              <TableCell
                                align="right"
                                data-plan-node-actual-end={child.k}
                                style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}
                              >
                                {child.af ?? '—'}
                              </TableCell>
                              <TableCell align="right" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                                {nodeDurationDays(child)}
                              </TableCell>
                              <TableCell align="right" style={{ fontVariantNumeric: 'tabular-nums', color: 'var(--muted-foreground)' }}>
                                —
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </React.Fragment>
                    );
                  })}
                </React.Fragment>
              );
            })}

            {mergedNodes.length === 0 && (
              <TableRow>
                <TableCell colSpan={8}>
                  <EmptyState title="当前项目暂无阶段计划节点" />
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      {/* Shared Plan Completion Audit & Change History Drawer */}
      {auditDrawer.open ? (
        <React.Suspense fallback={null}>
          <LazyPlanCompletionAuditDrawer
            open
            project={project}
            initialTab={auditDrawer.tab}
            baselineData={baselineData}
            onClose={() => setAuditDrawer((prev) => ({ ...prev, open: false }))}
          />
        </React.Suspense>
      ) : null}

      {/* Lazy Plan Change Apply Drawer */}
      {applyDrawer.open ? (
        <React.Suspense fallback={null}>
          <LazyPlanChangeApplyDrawer
            open
            projectId={project.id}
            projectName={project.n}
            projectGradeLabel={gradeLabel}
            projectLockVersion={effectiveProjectLockVersion}
            stageBaselines={stageBaselines}
            currentChangeCount={post322ChangeCount}
            currentBaseRate={summary?.baseRate ?? null}
            initialNodeKey={applyDrawer.initialNodeKey}
            initialPlannedEnd={applyDrawer.initialPlannedEnd}
            onClose={() => setApplyDrawer({ open: false })}
            onSaved={async () => {
              await loadBaseline();
              await onDataChanged?.();
            }}
            onToast={onToast}
          />
        </React.Suspense>
      ) : null}

      {/* Stage Baseline Manual Edit Dialog */}
      <Dialog
        open={Boolean(editStageKey)}
        onOpenChange={(next) => {
          if (!next && !savingBaseline && !refreshingBaseline) {
            setEditStageKey(null);
            setEditLockVersion(null);
          }
        }}
      >
        <DialogContent
          data-stage-baseline-dialog="true"
          style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 480 }}
        >
          <DialogHeader>
            <DialogTitle style={{ margin: 0, fontSize: 16 }}>
              {editStageKey ? `维护「${PLAN_STAGE_LABELS[editStageKey]}」阶段基线` : '维护阶段基线'}
            </DialogTitle>
            <DialogDescription style={{ margin: 0, fontSize: 12.5, color: 'var(--muted-foreground)' }}>
              独立维护当前阶段的计划完成日与实际完成日，提交后立即重新核算计划完成率并记入变更记录。
            </DialogDescription>
          </DialogHeader>

          {isCompanyGrade && (
            <div
              role="status"
              data-company-grade-warning="true"
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--radius-md, 8px)',
                border: '1px solid var(--border)',
                background: 'var(--muted)',
                fontSize: 12.5,
                color: 'var(--foreground)',
              }}
            >
              公司级项目改期须经评审审批，未经审批将标异常
            </div>
          )}

          <form onSubmit={handleSaveBaseline} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
              <span>计划完成时间</span>
              <Input
                type="date"
                aria-label="阶段计划完成时间"
                value={editPlannedEnd}
                onChange={(e) => handlePlannedEndChange(e.target.value)}
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
              <span>实际完成时间</span>
              <Input
                type="date"
                aria-label="阶段实际完成时间"
                value={editActualEnd}
                onChange={(e) => handleActualEndChange(e.target.value)}
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
              <span>变更原因（必填）</span>
              <Input
                aria-label="阶段基线变更原因"
                placeholder="请说明调整计划或实际完成日的原因"
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
              />
            </label>

            {isCompanyGrade && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 4 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
                  <span>审批说明</span>
                  <Input
                    aria-label="审批说明"
                    placeholder="填写评审会议纪要或审批单号（选填）"
                    value={editApprovalNote}
                    onChange={(e) => setEditApprovalNote(e.target.value)}
                  />
                </label>
              </div>
            )}

            {saveError && (
              <div
                role="alert"
                style={{
                  fontSize: 12.5,
                  color: 'var(--destructive)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <span>{saveError}</span>
                {needPlanChangeApproval && editStageKey && (
                  <Button
                    type="button"
                    size="sm"
                    data-open-plan-change-from-409="true"
                    onClick={() => {
                      const reviewNode = PLAN_REVIEW_BY_STAGE.get(editStageKey)?.nodeKey;
                      const nextPlanned = editPlannedEnd.trim() || undefined;
                      setEditStageKey(null);
                      setEditLockVersion(null);
                      setNeedPlanChangeApproval(false);
                      setSaveError(null);
                      setApplyDrawer({
                        open: true,
                        initialNodeKey: reviewNode,
                        initialPlannedEnd: nextPlanned,
                      });
                    }}
                  >
                    前往申请延期变更
                  </Button>
                )}
                {isConflict && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={refreshingBaseline || savingBaseline}
                    data-refresh-stage-baseline="true"
                    onClick={() => void handleRefreshBaseline()}
                  >
                    {refreshingBaseline ? '刷新中…' : '刷新最新'}
                  </Button>
                )}
              </div>
            )}

            <DialogFooter style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
              <Button
                type="button"
                variant="outline"
                disabled={savingBaseline || refreshingBaseline}
                onClick={() => {
                  setEditStageKey(null);
                  setEditLockVersion(null);
                }}
              >
                取消
              </Button>
              <Button
                type="submit"
                disabled={savingBaseline || refreshingBaseline || isConflict}
                data-submit-stage-baseline="true"
              >
                {savingBaseline ? '保存中…' : '保存基线'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
