import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CollectionView,
  PropertyGrid,
  SavedViewsBar,
  StageStepper,
  type CollectionFilterValues,
  type CollectionViewPreset,
  type SavedView,
  type StageStep,
} from '@soundworkbench/workbench-kit';
import { Alert, Button, DetailDrawer, StatusPill, WorkbenchPageHeader } from '@soundworkbench/workbench-kit/patterns';
import { ArrowUpRight, FileText } from 'lucide-react';
import { canConfigureGovernance, useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { useLedger } from '../admin-config/runtime';
import { deferPanel } from '../deferPanel';
import { fetchIpdFormalReview, submitIpdFormalReview } from '../ipd/ipdEngineApi';
import type {
  FormalReviewDetailResponse,
  GetFormalReviewParams,
  SubmitFormalReviewInput,
  SubmitFormalReviewResult,
} from '../ipd/ipdClientTypes';
import type {
  IpdReviewCriteriaListFilter,
  IpdReviewCriteriaListResponse,
  IpdReviewFlowRecord,
  IpdReviewFlowsListFilter,
  IpdReviewFlowsListResponse,
  RdDashboardModule,
  RdDashboardResponse,
} from '../../shared/ipd-ops/index';
import { errorText } from '../api/feedback';
import { getCached, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { fetchIpdReviewCriteria, fetchIpdReviewFlows } from './ipdOpsApi';
import { useIpdWave2bStyles } from './ipdWave2bStyles';
import type { IpdProjectOption } from './RequirementsView';
import {
  buildCriteriaRows,
  buildReviewCriteriaColumns,
  buildReviewCriteriaFilters,
  buildReviewFlowColumns,
  buildReviewFlowFilters,
  buildStageSteps,
  getFlowRowId,
  isBlockedFlow,
  REVIEW_APPROVAL_LABELS,
  REVIEW_GATE_STATUS_LABELS,
  REVIEW_GATE_STATUS_TONE,
  REVIEW_VETO_LABELS,
  type ReviewCriteriaRow,
} from './reviewGridColumns';

const FormalReviewSignoffPanel = deferPanel(() => import('../ipd/index').then((m) => m.FormalReviewSignoffPanel));
const RdSubmoduleOverviewBoard = deferPanel(() =>
  import('../components/ProjectsView').then((m) => m.RdSubmoduleOverviewBoard),
);

const PAGE_SIZE = 20;

export interface ReviewsViewProps {
  onNavigatePath?: (path: string) => void;
  projectOptions?: IpdProjectOption[];
  initialFlows?: IpdReviewFlowsListResponse;
  initialCriteria?: IpdReviewCriteriaListResponse;
  roundId?: string;
  nodeKey?: string;
  onFetchFlows?: (filter: IpdReviewFlowsListFilter) => Promise<IpdReviewFlowsListResponse>;
  onFetchCriteria?: (filter: IpdReviewCriteriaListFilter) => Promise<IpdReviewCriteriaListResponse>;
  onFetchFormalReview?: (params: GetFormalReviewParams) => Promise<FormalReviewDetailResponse>;
  onSubmitFormalReview?: (input: SubmitFormalReviewInput) => Promise<SubmitFormalReviewResult>;
  onFetchDashboard?: (params: { module: RdDashboardModule; productLine?: string }) => Promise<RdDashboardResponse>;
  onOpenProjectReview?: (projectId: string, nodeKey?: string) => void;
}

export function ReviewsView({
  onNavigatePath,
  projectOptions = [],
  initialFlows,
  initialCriteria,
  roundId,
  nodeKey,
  onFetchFlows = fetchIpdReviewFlows,
  onFetchCriteria = fetchIpdReviewCriteria,
  onFetchFormalReview = fetchIpdFormalReview,
  onSubmitFormalReview = submitIpdFormalReview,
  onFetchDashboard,
  onOpenProjectReview,
}: ReviewsViewProps) {
  useIpdWave2bStyles();
  const canConfigure = canConfigureGovernance(useWorkbenchCapabilities());
  const swrScopeKey = useSwrScopeKey();
  const useDefaultFlows = onFetchFlows === fetchIpdReviewFlows;
  const useDefaultCriteria = onFetchCriteria === fetchIpdReviewCriteria;
  const cachedFlows = !initialFlows && useDefaultFlows
    ? getCached<IpdReviewFlowsListResponse>(swrScopeKey, 'ipd:review-flows') : undefined;
  const cachedCriteria = !initialCriteria && useDefaultCriteria
    ? getCached<IpdReviewCriteriaListResponse>(swrScopeKey, 'ipd:review-criteria') : undefined;

  const [tab, setTab] = useState<'flows' | 'criteria' | 'board'>('flows');
  const [flowPreset, setFlowPreset] = useState<'flows' | 'blocked'>('flows');
  const [flows, setFlows] = useState<IpdReviewFlowsListResponse | null>(initialFlows ?? cachedFlows ?? null);
  const [criteria, setCriteria] = useState<IpdReviewCriteriaListResponse | null>(initialCriteria ?? cachedCriteria ?? null);
  const [loading, setLoading] = useState(!initialFlows && !cachedFlows);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const hasFlowsRef = useRef(Boolean(initialFlows || cachedFlows));
  hasFlowsRef.current = Boolean(flows);
  const hasCriteriaRef = useRef(Boolean(initialCriteria || cachedCriteria));
  hasCriteriaRef.current = Boolean(criteria);

  const ledger = useLedger('reviews');
  const [query, setQuery] = useState('');
  const [stageFilter, setStageFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [projectFilter, setProjectFilter] = useState<string[]>([]);
  const [flowOffset, setFlowOffset] = useState(0);
  const [activeFlowId, setActiveFlowId] = useState<string | null>(null);

  const [criteriaQuery, setCriteriaQuery] = useState('');
  const [criteriaStageFilter, setCriteriaStageFilter] = useState<string[]>([]);
  const [criteriaKindFilter, setCriteriaKindFilter] = useState<string[]>([]);
  const [criteriaGateFilter, setCriteriaGateFilter] = useState<string[]>([]);
  const [criteriaOffset, setCriteriaOffset] = useState(0);
  const [activeCriteriaId, setActiveCriteriaId] = useState<string | null>(null);

  const resolvedRoundId = useMemo(() => {
    if (roundId?.trim()) return roundId.trim();
    if (typeof window !== 'undefined' && window.location.search) {
      return new URLSearchParams(window.location.search).get('roundId')?.trim() || undefined;
    }
    return undefined;
  }, [roundId]);

  const [directReviewOpen, setDirectReviewOpen] = useState(Boolean(resolvedRoundId));
  const [directReview, setDirectReview] = useState<FormalReviewDetailResponse | null>(null);
  const [directReviewMaxRound, setDirectReviewMaxRound] = useState(0);
  const [directReviewLoading, setDirectReviewLoading] = useState(false);
  const [directReviewError, setDirectReviewError] = useState<string | null>(null);
  const directReviewReqSeqRef = useRef(0);
  const activeDirectRoundIdRef = useRef<string | undefined>(resolvedRoundId);
  activeDirectRoundIdRef.current = resolvedRoundId;

  const loadDirectReview = useCallback(
    async (params: GetFormalReviewParams, options?: { resetCurrent?: boolean; expectedRoundId?: string }) => {
      const expectedRoundId = options?.expectedRoundId ?? activeDirectRoundIdRef.current;
      if (expectedRoundId !== activeDirectRoundIdRef.current) return;
      const reqSeq = ++directReviewReqSeqRef.current;
      setDirectReviewLoading(true);
      setDirectReviewError(null);
      if (options?.resetCurrent) {
        setDirectReview(null);
        setDirectReviewMaxRound(0);
      }
      try {
        const res = await onFetchFormalReview(params);
        if (reqSeq !== directReviewReqSeqRef.current || activeDirectRoundIdRef.current !== expectedRoundId) return;
        if ('roundId' in params && params.roundId && res.roundId && res.roundId !== params.roundId) return;
        if ('projectId' in params && params.projectId && res.projectId !== params.projectId) return;
        if ('nodeKey' in params && params.nodeKey && res.nodeKey !== params.nodeKey) return;
        if ('roundNo' in params && params.roundNo != null && res.roundNo !== params.roundNo) return;
        setDirectReview(res);
        setDirectReviewMaxRound((prev) => Math.max(prev, res.roundNo));
      } catch (err) {
        if (reqSeq !== directReviewReqSeqRef.current || activeDirectRoundIdRef.current !== expectedRoundId) return;
        setDirectReview(null);
        setDirectReviewError(errorText(err, '加载正式评审会签详情失败'));
      } finally {
        if (reqSeq === directReviewReqSeqRef.current && activeDirectRoundIdRef.current === expectedRoundId) {
          setDirectReviewLoading(false);
        }
      }
    },
    [onFetchFormalReview],
  );

  useEffect(() => {
    if (!resolvedRoundId) {
      directReviewReqSeqRef.current += 1;
      setDirectReviewOpen(false);
      setDirectReview(null);
      setDirectReviewMaxRound(0);
      setDirectReviewError(null);
      setDirectReviewLoading(false);
      return;
    }
    setDirectReviewOpen(true);
    void FormalReviewSignoffPanel.preload().catch(() => undefined);
    void loadDirectReview({ roundId: resolvedRoundId }, { resetCurrent: true, expectedRoundId: resolvedRoundId });
    return () => { directReviewReqSeqRef.current += 1; };
  }, [resolvedRoundId, loadDirectReview]);

  const loadFlows = useCallback(async () => {
    if (!hasFlowsRef.current) setLoading(true);
    setErrorMsg(null);
    try {
      const res = useDefaultFlows
        ? await swrFetch(swrScopeKey, 'ipd:review-flows', () => onFetchFlows({}))
        : await onFetchFlows({});
      setFlows(res);
    } catch (err) {
      setErrorMsg(errorText(err, '加载评审流程失败'));
    } finally {
      setLoading(false);
    }
  }, [onFetchFlows, swrScopeKey, useDefaultFlows]);

  const loadCriteria = useCallback(async () => {
    if (!hasCriteriaRef.current) setLoading(true);
    setErrorMsg(null);
    try {
      const res = useDefaultCriteria
        ? await swrFetch(swrScopeKey, 'ipd:review-criteria', () => onFetchCriteria({}))
        : await onFetchCriteria({});
      setCriteria(res);
    } catch (err) {
      setErrorMsg(errorText(err, '加载评审要素标准库失败'));
    } finally {
      setLoading(false);
    }
  }, [onFetchCriteria, swrScopeKey, useDefaultCriteria]);

  useEffect(() => {
    if (tab === 'flows' && !initialFlows) void loadFlows();
    if (tab === 'criteria' && !initialCriteria) void loadCriteria();
  }, [tab, initialFlows, initialCriteria, loadFlows, loadCriteria]);

  const allFlows = flows?.items ?? [];
  const blockedFlowsCount = useMemo(() => allFlows.filter(isBlockedFlow).length, [allFlows]);
  const presetFlows = useMemo(
    () => (flowPreset === 'blocked' ? allFlows.filter(isBlockedFlow) : allFlows),
    [allFlows, flowPreset],
  );

  const filteredFlows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return presetFlows.filter((item) => {
      if (stageFilter.length && !stageFilter.includes(item.stage)) return false;
      if (statusFilter.length && !statusFilter.includes(item.status)) return false;
      if (projectFilter.length && !projectFilter.includes(item.projectId)) return false;
      if (q) {
        const hay = `${item.projectName} ${item.projectId} ${item.stage} ${item.nodeName} ${item.ownerName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [presetFlows, stageFilter, statusFilter, projectFilter, query]);

  const pagedFlows = useMemo(() => filteredFlows.slice(flowOffset, flowOffset + PAGE_SIZE), [filteredFlows, flowOffset]);

  const flowProjectOptions = useMemo(() => {
    const map = new Map<string, string>(
      projectOptions.map((p) => [p.projectId, formatProjectDisplayName(p.projectId, p.projectName)]),
    );
    for (const item of allFlows) {
      if (!map.has(item.projectId)) map.set(item.projectId, formatProjectDisplayName(item.projectId, item.projectName));
    }
    return Array.from(map.entries()).map(([value, label]) => ({
      value, label, count: presetFlows.filter((item) => item.projectId === value).length,
    }));
  }, [allFlows, presetFlows, projectOptions]);

  const stageSteps = useMemo<StageStep[]>(() => {
    const scoped = projectFilter.length ? presetFlows.filter((i) => projectFilter.includes(i.projectId)) : presetFlows;
    return buildStageSteps(scoped);
  }, [presetFlows, projectFilter]);

  const criteriaRows = useMemo(() => buildCriteriaRows(criteria), [criteria]);
  const filteredCriteria = useMemo(() => {
    const q = criteriaQuery.trim().toLowerCase();
    return criteriaRows.filter((row) => {
      if (criteriaStageFilter.length && !criteriaStageFilter.includes(row.stage)) return false;
      if (criteriaKindFilter.length && !criteriaKindFilter.includes(row.kind)) return false;
      if (criteriaGateFilter.length && !criteriaGateFilter.includes(row.strict ? 'strict' : 'normal')) return false;
      if (q) {
        const hay = `${row.stage} ${row.nodeName ?? ''} ${row.title} ${row.detail} ${row.strictLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [criteriaRows, criteriaStageFilter, criteriaKindFilter, criteriaGateFilter, criteriaQuery]);

  const pagedCriteria = useMemo(
    () => filteredCriteria.slice(criteriaOffset, criteriaOffset + PAGE_SIZE),
    [filteredCriteria, criteriaOffset],
  );

  const sharedViews = useMemo<readonly CollectionViewPreset<any>[]>(() => [
    { id: 'flows', label: '评审流程', count: allFlows.length },
    { id: 'blocked', label: '阻断待处理', count: blockedFlowsCount },
    { id: 'criteria', label: '评审要素', count: criteria ? criteriaRows.length : undefined },
    { id: 'board', label: '看板' },
  ], [allFlows.length, blockedFlowsCount, criteria, criteriaRows.length]);
  const boardPresets = useMemo<readonly [SavedView<Record<string, never>>, ...SavedView<Record<string, never>>[]]>(
    () => sharedViews.map((v) => ({ id: v.id, label: v.label, count: v.count, value: {} })) as [
      SavedView<Record<string, never>>,
      ...SavedView<Record<string, never>>[],
    ],
    [sharedViews],
  );

  const handleViewChange = useCallback((view: { id: string }) => {
    if (view.id === 'board') {
      setTab('board');
      setActiveFlowId(null);
      setActiveCriteriaId(null);
      return;
    }
    if (view.id === 'criteria') {
      setTab('criteria');
      setActiveFlowId(null);
      return;
    }
    setTab('flows');
    setActiveCriteriaId(null);
    setFlowPreset(view.id === 'blocked' ? 'blocked' : 'flows');
    setFlowOffset(0);
  }, []);

  const flowFilters = useMemo(
    () => buildReviewFlowFilters(presetFlows, flowProjectOptions),
    [flowProjectOptions, presetFlows],
  );

  const flowFilterValues: CollectionFilterValues = {
    ...(stageFilter.length ? { stage: stageFilter } : {}),
    ...(statusFilter.length ? { status: statusFilter } : {}),
    ...(projectFilter.length ? { project: projectFilter } : {}),
  };

  const flowColumns = useMemo(
    () => buildReviewFlowColumns(ledger.columns, onOpenProjectReview),
    [ledger.columns, onOpenProjectReview],
  );

  const visibleFlowColumnKeys = useMemo(
    () => flowColumns.filter((c) => c.locked || ledger.visibility[c.key] !== false).map((c) => c.key),
    [flowColumns, ledger.visibility],
  );

  const handleVisibleFlowColumnsChange = useCallback((keys: readonly string[]) => {
    const keySet = new Set(keys);
    const next: Record<string, boolean> = {};
    for (const col of flowColumns) next[col.key] = Boolean(col.locked) || keySet.has(col.key);
    ledger.change(next);
  }, [flowColumns, ledger]);

  const criteriaFilters = useMemo(() => buildReviewCriteriaFilters(criteriaRows), [criteriaRows]);

  const criteriaFilterValues: CollectionFilterValues = {
    ...(criteriaStageFilter.length ? { stage: criteriaStageFilter } : {}),
    ...(criteriaKindFilter.length ? { kind: criteriaKindFilter } : {}),
    ...(criteriaGateFilter.length ? { gate: criteriaGateFilter } : {}),
  };

  const criteriaColumns = useMemo(() => buildReviewCriteriaColumns(), []);

  return (
    <section className="rd-ipd-page" data-ipd-view="reviews">
      <WorkbenchPageHeader title="阶段评审" actions={canConfigure && onNavigatePath && (
        <Button variant="secondary" onClick={() => onNavigatePath('/plm/admin?tab=config&section=governance&focus=review-references')}>
          <FileText size={16} aria-hidden="true" />参考模板管理
        </Button>
      )} />

      {resolvedRoundId && (
        <DetailDrawer
          open={directReviewOpen}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) {
              directReviewReqSeqRef.current += 1;
              setDirectReviewOpen(false);
            }
          }}
          size="lg"
          code={directReview?.projectId ?? resolvedRoundId}
          title={`飞书直达正式评审会签（轮次 #${resolvedRoundId}）`}
          description={directReview ? `评审节点 ${directReview.nodeKey} · 第 ${directReview.roundNo} 轮` : (nodeKey ? `评审节点 ${nodeKey}` : undefined)}
          closeLabel="返回评审列表"
        >
          <div
            data-testid="direct-formal-review-panel"
            data-direct-round-id={resolvedRoundId}
            data-direct-node-key={nodeKey ?? directReview?.nodeKey ?? ''}
          >
            {directReviewError && (
              <Alert
                variant="destructive"
                onRetry={() => void loadDirectReview({ roundId: resolvedRoundId }, { resetCurrent: true, expectedRoundId: resolvedRoundId })}
              >
                {directReviewError}
              </Alert>
            )}
            {directReviewLoading && !directReview ? (
              <div style={{ fontSize: 12.5, color: 'var(--muted-foreground)' }}>正在加载正式评审会签详情…</div>
            ) : directReview ? (
              <FormalReviewSignoffPanel
                key={directReview.roundId}
                review={directReview}
                mode="full"
                maxRoundNo={directReviewMaxRound}
                loadingRound={directReviewLoading}
                onSubmitVote={onSubmitFormalReview}
                onSubmitted={async () => {
                  if (activeDirectRoundIdRef.current !== resolvedRoundId || !directReview.roundId) return;
                  await loadDirectReview({ roundId: directReview.roundId }, { expectedRoundId: resolvedRoundId });
                }}
                onSelectRoundNo={async (nextRoundNo) => {
                  if (activeDirectRoundIdRef.current !== resolvedRoundId) return;
                  await loadDirectReview(
                    { projectId: directReview.projectId, nodeKey: directReview.nodeKey, roundNo: nextRoundNo },
                    { expectedRoundId: resolvedRoundId },
                  );
                }}
              />
            ) : null}
          </div>
        </DetailDrawer>
      )}

      {tab === 'board' ? (
        <div className="sw-cv">
          <div className="sw-cv-main">
            <SavedViewsBar<Record<string, never>>
              label="评审流程视图"
              density="compact"
              presets={boardPresets}
              activeId="board"
              currentValue={{}}
              readOnly
              onChange={handleViewChange}
            />
            <RdSubmoduleOverviewBoard module="reviews" onFetchDashboard={onFetchDashboard} />
          </div>
        </div>
      ) : tab === 'flows' ? (
        <CollectionView<IpdReviewFlowRecord>
          key="reviews-flows"
          label="评审流程"
          manual
          items={pagedFlows}
          totalCount={filteredFlows.length}
          getItemId={getFlowRowId}
          views={sharedViews}
          defaultViewId={flowPreset}
          savedViews={[]}
          onViewChange={handleViewChange}
          searchable
          searchPlaceholder="搜索项目、阶段或评审节点…"
          search={query}
          onSearchChange={(next) => { setQuery(next); setFlowOffset(0); }}
          filters={ledger.filters ? flowFilters : []}
          filterValues={flowFilterValues}
          onFilterValuesChange={(next) => {
            setStageFilter([...(next.stage ?? [])]);
            setStatusFilter([...(next.status ?? [])]);
            setProjectFilter([...(next.project ?? [])]);
            setFlowOffset(0);
          }}
          onClearAllFilters={() => { setQuery(''); setStageFilter([]); setStatusFilter([]); setProjectFilter([]); setFlowOffset(0); }}
          columns={flowColumns}
          visibleColumns={visibleFlowColumnKeys}
          onVisibleColumnsChange={handleVisibleFlowColumnsChange}
          pageSize={PAGE_SIZE}
          offset={flowOffset}
          onPageChange={setFlowOffset}
          density="compact"
          tableEngine="grid"
          exportable={{ fileName: '阶段评审流程.csv' }}
          loading={loading && !flows}
          loadingMessage="正在加载跨项目评审流程…"
          error={errorMsg || undefined}
          onRetry={() => void loadFlows()}
          emptyTitle="当前筛选条件下暂无评审流程记录"
          contextBar={
            allFlows.length > 0 ? (
              <StageStepper
                aria-label="6阶段评审进度"
                steps={stageSteps}
                currentStepId={stageFilter.length === 1 ? stageFilter[0] : undefined}
                onSelectStep={(stepId) => {
                  setStageFilter((prev) => (prev.length === 1 && prev[0] === stepId ? [] : [stepId]));
                  setFlowOffset(0);
                }}
              />
            ) : undefined
          }
          activeId={activeFlowId}
          onActiveIdChange={setActiveFlowId}
          getDetailProps={(item) => ({
            code: item.nodeCode || item.projectId,
            title: `${formatProjectDisplayName(item.projectId, item.projectName)} · ${item.nodeName}`,
            description: `${item.stage}阶段 · 负责人 ${item.ownerName || '—'}`,
            status: <StatusPill tone={REVIEW_GATE_STATUS_TONE[item.status]}>{REVIEW_GATE_STATUS_LABELS[item.status]}</StatusPill>,
            fullDetailLabel: onOpenProjectReview ? '直达项目评审' : undefined,
            onOpenFullDetail: onOpenProjectReview ? () => onOpenProjectReview(item.projectId, item.nodeKey) : undefined,
            closeLabel: '关闭抽屉',
          })}
          renderDetail={(item) => {
            const veto = REVIEW_VETO_LABELS[item.prereview.vetoStatus];
            const approval = REVIEW_APPROVAL_LABELS[item.approval.status];
            return (
              <div data-review-detail-drawer={getFlowRowId(item)} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <PropertyGrid
                  title="评审概况"
                  columns={2}
                  items={[
                    { label: '所属项目', value: formatProjectDisplayName(item.projectId, item.projectName) },
                    { label: '产品线', value: item.projectLine || '—' },
                    { label: '所属阶段', value: <StatusPill tone="info">{item.stage}</StatusPill> },
                    { label: '评审节点', value: item.nodeName },
                    { label: '节点状态', value: <StatusPill tone={REVIEW_GATE_STATUS_TONE[item.status]}>{REVIEW_GATE_STATUS_LABELS[item.status]}</StatusPill> },
                    { label: '责任人', value: item.ownerName || item.ownerRole || '—' },
                    { label: '计划完成', value: item.plannedEnd || '—', tabular: true },
                    { label: '实际完成', value: item.actualEnd || '—', tabular: true },
                  ]}
                />
                <PropertyGrid
                  title="准出与审批状态"
                  columns={2}
                  items={[
                    { label: '交付完备度', value: `${item.deliverables.passed}/${item.deliverables.total} (${item.deliverables.completenessPct}%)`, tabular: true },
                    { label: '必交待补齐', value: `${item.deliverables.pending} 项（阻断 ${item.deliverables.blocked} 项）`, tabular: true },
                    { label: '一票否决核验', value: <StatusPill tone={veto.tone}>{veto.label}</StatusPill> },
                    { label: '预审项统计', value: `通过 ${item.prereview.passCount} / 不通过 ${item.prereview.failCount} / 待检 ${item.prereview.pendingCount}`, tabular: true },
                    { label: '审批状态', value: <StatusPill tone={approval.tone}>{approval.label}</StatusPill> },
                    { label: '审批结论人', value: item.approval.decidedByName || '—' },
                  ]}
                />
                {onOpenProjectReview && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <Button size="sm" data-action="drawer-open-project-review" onClick={() => onOpenProjectReview(item.projectId, item.nodeKey)}>
                      进入项目正式评审流
                      <ArrowUpRight size={13} aria-hidden />
                    </Button>
                  </div>
                )}
              </div>
            );
          }}
        />
      ) : (
        <CollectionView<ReviewCriteriaRow>
          key="reviews-criteria"
          label="评审要素"
          manual
          items={pagedCriteria}
          totalCount={filteredCriteria.length}
          getItemId={(row) => row.id}
          views={sharedViews}
          defaultViewId="criteria"
          savedViews={[]}
          onViewChange={handleViewChange}
          searchable
          searchPlaceholder="搜索标准交付物或评审要素…"
          search={criteriaQuery}
          onSearchChange={(next) => { setCriteriaQuery(next); setCriteriaOffset(0); }}
          filters={criteriaFilters}
          filterValues={criteriaFilterValues}
          onFilterValuesChange={(next) => {
            setCriteriaStageFilter([...(next.stage ?? [])]);
            setCriteriaKindFilter([...(next.kind ?? [])]);
            setCriteriaGateFilter([...(next.gate ?? [])]);
            setCriteriaOffset(0);
          }}
          onClearAllFilters={() => { setCriteriaQuery(''); setCriteriaStageFilter([]); setCriteriaKindFilter([]); setCriteriaGateFilter([]); setCriteriaOffset(0); }}
          columns={criteriaColumns}
          pageSize={PAGE_SIZE}
          offset={criteriaOffset}
          onPageChange={setCriteriaOffset}
          density="compact"
          tableEngine="grid"
          exportable={{ fileName: '阶段评审要素标准.csv' }}
          loading={loading && !criteria}
          loadingMessage="正在加载 6 阶段评审要素标准…"
          error={errorMsg || undefined}
          onRetry={() => void loadCriteria()}
          emptyTitle="当前筛选条件下暂无标准要素记录"
          activeId={activeCriteriaId}
          onActiveIdChange={setActiveCriteriaId}
          getDetailProps={(row) => ({
            code: row.stage,
            title: row.title,
            description: `${row.nodeName ? `${row.nodeName} · ` : ''}${row.kind === 'criterion' ? '评审要素' : '标准交付物'}`,
            status: <StatusPill tone={row.strict ? 'danger' : 'quiet'}>{row.strictLabel}</StatusPill>,
            closeLabel: '关闭抽屉',
          })}
          renderDetail={(row) => (
            <PropertyGrid
              title="评审标准详情"
              columns={2}
              items={[
                { label: '所属阶段', value: <StatusPill tone="info">{row.stage}</StatusPill> },
                { label: '标准类别', value: row.kind === 'criterion' ? '评审要素' : '标准交付物' },
                { label: '关联节点', value: row.nodeName || '通用阶段标准' },
                { label: '准出约束', value: <StatusPill tone={row.strict ? 'danger' : 'quiet'}>{row.strictLabel}</StatusPill> },
                { label: '核验方式', value: row.mode },
                { label: '标准说明', value: row.detail, span: 2 },
              ]}
            />
          )}
        />
      )}
    </section>
  );
}
