import { headings } from '../../shared/adminConfig';
import { useLedger, columnWidth } from '../admin-config/runtime';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkbenchDataCard,
  WorkbenchFacetedFilter,
  WorkbenchPageHeader,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import { FilterBar, StageStepper, type StageStep } from '@soundworkbench/workbench-kit';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import { deferPanel } from '../deferPanel';
import {
  fetchIpdFormalReview,
  submitIpdFormalReview,
} from '../ipd/ipdEngineApi';
import type {
  FormalReviewDetailResponse,
  GetFormalReviewParams,
  SubmitFormalReviewInput,
  SubmitFormalReviewResult,
} from '../ipd/ipdClientTypes';
import {
  IPD_SIX_CHINESE_STAGES,
  type IpdReviewApprovalStatus,
  type IpdReviewCriteriaListFilter,
  type IpdReviewCriteriaListResponse,
  type IpdReviewFlowsListFilter,
  type IpdReviewFlowsListResponse,
  type IpdReviewGateStatus,
  type IpdReviewVetoStatus,
  type IpdSixChineseStage,
} from '../../shared/ipd-ops/index';
import { errorText } from '../api/feedback';
import { getCached, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { useListPage } from '../ui/useListPage';
import { fetchIpdReviewCriteria, fetchIpdReviewFlows } from './ipdOpsApi';
import { LedgerFooter, useIpdWave2bStyles } from './ipdWave2bStyles';
import type { IpdProjectOption } from './RequirementsView';

const FormalReviewSignoffPanel = deferPanel(() =>
  import('../ipd/index').then((m) => m.FormalReviewSignoffPanel),
);

const REVIEW_GATE_STATUS_LABELS: Record<IpdReviewGateStatus, string> = {
  not_started: '未开始',
  in_progress: '进行中',
  pre_review: '预审中',
  done: '已完成',
  blocked: '已阻塞',
};

const REVIEW_GATE_STATUS_TONE: Record<IpdReviewGateStatus, 'quiet' | 'info' | 'warn' | 'ok' | 'danger'> = {
  not_started: 'quiet',
  in_progress: 'info',
  pre_review: 'warn',
  done: 'ok',
  blocked: 'danger',
};

const REVIEW_VETO_LABELS: Record<IpdReviewVetoStatus, { label: string; tone: 'ok' | 'danger' | 'warn' }> = {
  pass: { label: '已通过', tone: 'ok' },
  veto_blocked: { label: '一票否决阻断', tone: 'danger' },
  pending: { label: '待核验', tone: 'warn' },
};

const REVIEW_APPROVAL_LABELS: Record<IpdReviewApprovalStatus, { label: string; tone: 'quiet' | 'warn' | 'ok' | 'danger' }> = {
  none: { label: '未发起', tone: 'quiet' },
  pending: { label: '审批中', tone: 'warn' },
  approved: { label: '已通过', tone: 'ok' },
  rejected: { label: '已驳回', tone: 'danger' },
  expired: { label: '已过期', tone: 'warn' },
  cancelled: { label: '已撤销', tone: 'quiet' },
};

export interface ReviewsViewProps {
  projectOptions?: IpdProjectOption[];
  initialFlows?: IpdReviewFlowsListResponse;
  initialCriteria?: IpdReviewCriteriaListResponse;
  roundId?: string;
  nodeKey?: string;
  onFetchFlows?: (filter: IpdReviewFlowsListFilter) => Promise<IpdReviewFlowsListResponse>;
  onFetchCriteria?: (filter: IpdReviewCriteriaListFilter) => Promise<IpdReviewCriteriaListResponse>;
  onFetchFormalReview?: (params: GetFormalReviewParams) => Promise<FormalReviewDetailResponse>;
  onSubmitFormalReview?: (input: SubmitFormalReviewInput) => Promise<SubmitFormalReviewResult>;
  onOpenProjectReview?: (projectId: string, nodeKey?: string) => void;
}

export function ReviewsView({
  projectOptions = [],
  initialFlows,
  initialCriteria,
  roundId,
  nodeKey,
  onFetchFlows = fetchIpdReviewFlows,
  onFetchCriteria = fetchIpdReviewCriteria,
  onFetchFormalReview = fetchIpdFormalReview,
  onSubmitFormalReview = submitIpdFormalReview,
  onOpenProjectReview,
}: ReviewsViewProps) {
  useIpdWave2bStyles();
  const swrScopeKey = useSwrScopeKey();
  const useDefaultFlows = onFetchFlows === fetchIpdReviewFlows;
  const useDefaultCriteria = onFetchCriteria === fetchIpdReviewCriteria;
  const cachedFlows = !initialFlows && useDefaultFlows
    ? getCached<IpdReviewFlowsListResponse>(swrScopeKey, 'ipd:review-flows')
    : undefined;
  const cachedCriteria = !initialCriteria && useDefaultCriteria
    ? getCached<IpdReviewCriteriaListResponse>(swrScopeKey, 'ipd:review-criteria')
    : undefined;
  const [tab, setTab] = useState<'flows' | 'criteria'>('flows');
  const [flows, setFlows] = useState<IpdReviewFlowsListResponse | null>(initialFlows ?? cachedFlows ?? null);
  const [criteria, setCriteria] = useState<IpdReviewCriteriaListResponse | null>(
    initialCriteria ?? cachedCriteria ?? null,
  );
  const [loading, setLoading] = useState(!initialFlows && !cachedFlows);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const hasFlowsRef = useRef(Boolean(initialFlows || cachedFlows));
  hasFlowsRef.current = Boolean(flows);
  const hasCriteriaRef = useRef(Boolean(initialCriteria || cachedCriteria));
  hasCriteriaRef.current = Boolean(criteria);

  const [query, setQuery] = useState('');
  const ledger = useLedger('reviews');
  const [stageFilter, setStageFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [projectFilter, setProjectFilter] = useState<string[]>([]);

  const [criteriaQuery, setCriteriaQuery] = useState('');
  const [criteriaStageFilter, setCriteriaStageFilter] = useState<string[]>([]);
  const [criteriaKindFilter, setCriteriaKindFilter] = useState<string[]>([]);
  const [criteriaGateFilter, setCriteriaGateFilter] = useState<string[]>([]);

  const resolvedRoundId = useMemo(() => {
    if (roundId?.trim()) return roundId.trim();
    if (typeof window !== 'undefined' && window.location.search) {
      const sp = new URLSearchParams(window.location.search);
      return sp.get('roundId')?.trim() || undefined;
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
    async (
      params: GetFormalReviewParams,
      options?: { resetCurrent?: boolean; expectedRoundId?: string },
    ) => {
      const expectedRoundId = options?.expectedRoundId ?? activeDirectRoundIdRef.current;
      if (expectedRoundId !== activeDirectRoundIdRef.current) {
        return;
      }
      const reqSeq = ++directReviewReqSeqRef.current;
      setDirectReviewLoading(true);
      setDirectReviewError(null);
      if (options?.resetCurrent) {
        setDirectReview(null);
        setDirectReviewMaxRound(0);
      }
      try {
        const res = await onFetchFormalReview(params);
        if (
          reqSeq !== directReviewReqSeqRef.current ||
          activeDirectRoundIdRef.current !== expectedRoundId
        ) {
          return;
        }
        if ('roundId' in params && params.roundId && res.roundId && res.roundId !== params.roundId) {
          return;
        }
        if ('projectId' in params && params.projectId && res.projectId !== params.projectId) {
          return;
        }
        if ('nodeKey' in params && params.nodeKey && res.nodeKey !== params.nodeKey) {
          return;
        }
        if ('roundNo' in params && params.roundNo != null && res.roundNo !== params.roundNo) {
          return;
        }
        setDirectReview(res);
        setDirectReviewMaxRound((prev) => Math.max(prev, res.roundNo));
      } catch (err) {
        if (
          reqSeq !== directReviewReqSeqRef.current ||
          activeDirectRoundIdRef.current !== expectedRoundId
        ) {
          return;
        }
        setDirectReview(null);
        setDirectReviewError(errorText(err, '加载正式评审会签详情失败'));
      } finally {
        if (
          reqSeq === directReviewReqSeqRef.current &&
          activeDirectRoundIdRef.current === expectedRoundId
        ) {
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
    void loadDirectReview(
      { roundId: resolvedRoundId },
      { resetCurrent: true, expectedRoundId: resolvedRoundId },
    );
    return () => {
      directReviewReqSeqRef.current += 1;
    };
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
  const filteredFlows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allFlows.filter((item) => {
      if (stageFilter.length && !stageFilter.includes(item.stage)) return false;
      if (statusFilter.length && !statusFilter.includes(item.status)) return false;
      if (projectFilter.length && !projectFilter.includes(item.projectId)) return false;
      if (q) {
        const hay = `${item.projectName} ${item.projectId} ${item.stage} ${item.nodeName} ${item.ownerName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allFlows, stageFilter, statusFilter, projectFilter, query]);

  const { rows: pagedFlows, pagination: flowsPagination } = useListPage(
    filteredFlows,
    '评审流程分页',
    JSON.stringify({ query, stageFilter, statusFilter, projectFilter }),
    20,
  );

  const flowProjectOptions = useMemo(() => {
    const map = new Map<string, string>(
      projectOptions.map((p) => [p.projectId, formatProjectDisplayName(p.projectId, p.projectName)]),
    );
    for (const item of allFlows) {
      if (!map.has(item.projectId)) {
        map.set(item.projectId, formatProjectDisplayName(item.projectId, item.projectName));
      }
    }
    return Array.from(map.entries()).map(([value, label]) => ({
      value,
      label,
      count: allFlows.filter((item) => item.projectId === value).length,
    }));
  }, [allFlows, projectOptions]);

  const flowActiveCount =
    Number(Boolean(query.trim())) +
    stageFilter.length +
    statusFilter.length +
    projectFilter.length;
  const resetFlowFilters = () => {
    setQuery('');
    setStageFilter([]);
    setStatusFilter([]);
    setProjectFilter([]);
  };

  const stageScopeFlows = useMemo(
    () => (projectFilter.length ? allFlows.filter((item) => projectFilter.includes(item.projectId)) : allFlows),
    [allFlows, projectFilter],
  );

  const stageSteps = useMemo<StageStep[]>(() => (
    IPD_SIX_CHINESE_STAGES.map((stage) => {
      const items = stageScopeFlows.filter((item) => item.stage === stage);
      const doneCount = items.filter((item) => item.status === 'done').length;
      const blockedCount = items.filter(
        (item) => item.status === 'blocked' || item.prereview.vetoStatus === 'veto_blocked',
      ).length;
      const activeCount = items.filter(
        (item) => item.status === 'in_progress' || item.status === 'pre_review',
      ).length;
      const status: StageStep['status'] = items.length === 0
        ? 'upcoming'
        : blockedCount > 0
          ? 'failed'
          : doneCount === items.length
            ? 'completed'
            : activeCount > 0
              ? 'current'
              : 'upcoming';
      const description = items.length === 0
        ? '暂无'
        : blockedCount > 0
          ? `${doneCount}/${items.length} · ${blockedCount} 阻断`
          : `${doneCount}/${items.length} 完成`;
      return {
        id: stage,
        label: stage,
        description,
        status,
      };
    })
  ), [stageScopeFlows]);

  const criteriaRows = useMemo(() => {
    const out: Array<{
      id: string;
      stage: IpdSixChineseStage;
      kind: 'criterion' | 'deliverable';
      nodeName?: string;
      title: string;
      detail: string;
      strict: boolean;
      strictLabel: string;
      mode: string;
    }> = [];
    for (const c of criteria?.criteria ?? []) {
      out.push({
        id: `c:${c.templateKey}:${c.nodeKeys?.join(',') || c.nodeKey || c.stage}:${c.itemKey}`,
        stage: c.stage,
        kind: 'criterion',
        nodeName: c.nodeName,
        title: c.title,
        detail: c.criteriaPrompt || c.autoRule || '人工评审核验',
        strict: c.isVeto,
        strictLabel: c.isVeto ? '一票否决' : '常规要素',
        mode: c.checkMode || '人工核验',
      });
    }
    for (const d of criteria?.deliverables ?? []) {
      out.push({
        id: `d:${d.templateKey}:${d.stage}:${d.key}`,
        stage: d.stage,
        kind: 'deliverable',
        title: d.name,
        detail: d.suggestedArtifactKind || d.autoRule || '标准交付文档',
        strict: d.isRequired,
        strictLabel: d.isRequired ? '必交交付物' : '可选交付物',
        mode: d.autoRule ? '自动校验' : '文档核验',
      });
    }
    return out;
  }, [criteria]);

  const filteredCriteria = useMemo(() => {
    const q = criteriaQuery.trim().toLowerCase();
    return criteriaRows.filter((row) => {
      if (criteriaStageFilter.length && !criteriaStageFilter.includes(row.stage)) return false;
      if (criteriaKindFilter.length && !criteriaKindFilter.includes(row.kind)) return false;
      if (criteriaGateFilter.length) {
        const key = row.strict ? 'strict' : 'normal';
        if (!criteriaGateFilter.includes(key)) return false;
      }
      if (q) {
        const hay = `${row.stage} ${row.nodeName ?? ''} ${row.title} ${row.detail} ${row.strictLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [criteriaRows, criteriaStageFilter, criteriaKindFilter, criteriaGateFilter, criteriaQuery]);

  const { rows: pagedCriteria, pagination: criteriaPagination } = useListPage(
    filteredCriteria,
    '评审要素分页',
    JSON.stringify({ criteriaQuery, criteriaStageFilter, criteriaKindFilter, criteriaGateFilter }),
    20,
  );

  const criteriaActiveCount =
    Number(Boolean(criteriaQuery.trim())) +
    criteriaStageFilter.length +
    criteriaKindFilter.length +
    criteriaGateFilter.length;
  const resetCriteriaFilters = () => {
    setCriteriaQuery('');
    setCriteriaStageFilter([]);
    setCriteriaKindFilter([]);
    setCriteriaGateFilter([]);
  };

  return (
    <section className="rd-ipd-page" data-ipd-view="reviews">
      <WorkbenchPageHeader title="阶段评审" />

      {directReviewOpen && resolvedRoundId && (
        <WorkbenchDataCard
          className="rd-ledger-card"
          data-testid="direct-formal-review-panel"
          data-direct-round-id={resolvedRoundId}
          data-direct-node-key={nodeKey ?? directReview?.nodeKey ?? ''}
          toolbar={
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
                width: '100%',
                flexWrap: 'wrap',
              }}
            >
              <strong style={{ fontSize: '13.5px' }}>
                飞书直达正式评审会签（轮次 #{resolvedRoundId}）
              </strong>
              <Button
                size="sm"
                variant="outline"
                data-testid="direct-formal-review-close"
                onClick={() => {
                  directReviewReqSeqRef.current += 1;
                  setDirectReviewOpen(false);
                }}
              >
                <ArrowLeft size={13} aria-hidden="true" />
                返回评审列表
              </Button>
            </div>
          }
        >
          <div style={{ padding: '12px' }}>
            {directReviewError && (
              <Alert
                variant="destructive"
                onRetry={() =>
                  void loadDirectReview(
                    { roundId: resolvedRoundId },
                    { resetCurrent: true, expectedRoundId: resolvedRoundId },
                  )
                }
              >
                {directReviewError}
              </Alert>
            )}
            {directReviewLoading && !directReview ? (
              <div style={{ fontSize: '12.5px', color: 'var(--muted-foreground)' }}>
                正在加载正式评审会签详情…
              </div>
            ) : directReview ? (
              <FormalReviewSignoffPanel
                key={directReview.roundId}
                review={directReview}
                mode="full"
                maxRoundNo={directReviewMaxRound}
                loadingRound={directReviewLoading}
                onSubmitVote={onSubmitFormalReview}
                onSubmitted={async () => {
                  if (activeDirectRoundIdRef.current !== resolvedRoundId || !directReview.roundId) {
                    return;
                  }
                  await loadDirectReview(
                    { roundId: directReview.roundId },
                    { expectedRoundId: resolvedRoundId },
                  );
                }}
                onSelectRoundNo={async (nextRoundNo) => {
                  if (activeDirectRoundIdRef.current !== resolvedRoundId) {
                    return;
                  }
                  await loadDirectReview(
                    {
                      projectId: directReview.projectId,
                      nodeKey: directReview.nodeKey,
                      roundNo: nextRoundNo,
                    },
                    { expectedRoundId: resolvedRoundId },
                  );
                }}
              />
            ) : null}
          </div>
        </WorkbenchDataCard>
      )}

      <div className="rd-seg-row">
        <WorkbenchTabs<'flows' | 'criteria'>
          label="评审子视图"
          value={tab}
          onChange={setTab}
          items={[
            { key: 'flows', label: '评审流程' },
            { key: 'criteria', label: '评审要素' },
          ]}
        />
      </div>

      {errorMsg && <Alert variant="destructive" onRetry={tab === 'flows' ? loadFlows : loadCriteria}>{errorMsg}</Alert>}

      {tab === 'flows' ? (
        <>
          {allFlows.length > 0 && (
            <StageStepper
              aria-label="6阶段评审进度"
              steps={stageSteps}
              currentStepId={stageFilter.length === 1 ? stageFilter[0] : undefined}
              onSelectStep={(stepId) => {
                setStageFilter((prev) => (prev.length === 1 && prev[0] === stepId ? [] : [stepId]));
              }}
            />
          )}
          <WorkbenchDataCard
            className="rd-ledger-card"
            toolbar={
              <div className="rd-filterbar-row">
                <FilterBar
                  search={query}
                  searchLabel="搜索评审流程"
                  placeholder="搜索项目、阶段或评审节点…"
                  onSearchChange={setQuery}
                  filters={ledger.filters ? (
                    <>
                      <WorkbenchFacetedFilter
                        title="阶段"
                        value={stageFilter}
                        onChange={setStageFilter}
                        options={IPD_SIX_CHINESE_STAGES.map((stage) => ({
                          value: stage,
                          label: stage,
                          count: allFlows.filter((f) => f.stage === stage).length,
                        }))}
                      />
                      <WorkbenchFacetedFilter
                        title="状态"
                        value={statusFilter}
                        onChange={setStatusFilter}
                        options={(Object.keys(REVIEW_GATE_STATUS_LABELS) as IpdReviewGateStatus[]).map((status) => ({
                          value: status,
                          label: REVIEW_GATE_STATUS_LABELS[status],
                          count: allFlows.filter((f) => f.status === status).length,
                        }))}
                      />
                      {flowProjectOptions.length > 0 && (
                        <WorkbenchFacetedFilter
                          title="项目"
                          value={projectFilter}
                          onChange={setProjectFilter}
                          options={flowProjectOptions}
                        />
                      )}
                    </>
                  ) : undefined}
                  activeCount={flowActiveCount}
                  onReset={resetFlowFilters}
                />
                {ledger.toggle}
              </div>
            }
          >

          <div className="rd-ledger-table-wrap">
            <Table className="rd-ledger-table" aria-label="跨项目评审流程表">
              <TableHeader>
                <TableRow>
                  {ledger.columns.map(c => <TableHead key={c.key} style={{ minWidth: columnWidth(c.width) }}>
                    {headings.reviews[c.key]}
                  </TableHead>)}
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && !flows ? (
                  <TableRow><TableCell colSpan={ledger.columns.length} className="rd-empty-cell">正在加载跨项目评审流程…</TableCell></TableRow>
                ) : pagedFlows.length === 0 ? (
                  <TableRow><TableCell colSpan={ledger.columns.length} className="rd-empty-cell">当前筛选条件下暂无评审流程记录</TableCell></TableRow>
                ) : (
                  pagedFlows.map((item) => {
                    const veto = REVIEW_VETO_LABELS[item.prereview.vetoStatus];
                    const approval = REVIEW_APPROVAL_LABELS[item.approval.status];
                    const pct = item.deliverables.completenessPct;
                    const projectDisplay = formatProjectDisplayName(item.projectId, item.projectName);
                    const cells: Record<string, React.ReactNode> = {
                      project: <span className="rd-col-nowrap" style={{ fontWeight: 500 }} title={projectDisplay}>{projectDisplay}</span>,
                      productLine: <span className="rd-col-nowrap">{item.projectLine || '—'}</span>,
                      stage: <StatusPill tone="info">{item.stage}</StatusPill>,
                      node: <span className="rd-col-nowrap">{item.nodeName}</span>,
                      nodeStatus: <StatusPill tone={REVIEW_GATE_STATUS_TONE[item.status]}>{REVIEW_GATE_STATUS_LABELS[item.status]}</StatusPill>,
                      progress: (
                        <div className="rd-mini-bar-wrap">
                          <div className="rd-mini-bar">
                            <div
                              className="rd-mini-bar-fill"
                              data-tone={pct >= 100 ? 'ok' : pct >= 60 ? 'warn' : 'danger'}
                              style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                            />
                          </div>
                          <span>{item.deliverables.passed}/{item.deliverables.total} ({pct}%)</span>
                        </div>
                      ),
                      veto: <StatusPill tone={veto.tone}>{veto.label}</StatusPill>,
                      status: <StatusPill tone={approval.tone}>{approval.label}</StatusPill>,
                      actions: (
                        <Button
                          size="sm"
                          variant="ghost"
                          data-open-review-detail={`${item.projectId}:${item.nodeKey}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenProjectReview?.(item.projectId, item.nodeKey);
                          }}
                        >
                          直达评审
                          <ArrowUpRight size={13} aria-hidden />
                        </Button>
                      ),
                    };
                    return (
                      <TableRow
                        key={`${item.projectId}:${item.nodeKey}`}
                        data-review-flow-row={`${item.projectId}:${item.nodeKey}`}
                        data-clickable={onOpenProjectReview ? 'true' : undefined}
                        onClick={onOpenProjectReview ? () => onOpenProjectReview(item.projectId, item.nodeKey) : undefined}
                      >
                        {ledger.columns.map(c => <TableCell key={c.key}>{cells[c.key]}</TableCell>)}
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>

          <LedgerFooter
            summary={`共 ${filteredFlows.length} 条评审流程`}
            pagination={flowsPagination}
          />
          </WorkbenchDataCard>
        </>
      ) : (
        <WorkbenchDataCard
          className="rd-ledger-card"
          toolbar={
            <div className="rd-filterbar-row">
              <FilterBar
                search={criteriaQuery}
                searchLabel="搜索评审要素"
                placeholder="搜索标准交付物或评审要素…"
                onSearchChange={setCriteriaQuery}
                filters={
                  <>
                    <WorkbenchFacetedFilter
                      title="阶段"
                      value={criteriaStageFilter}
                      onChange={setCriteriaStageFilter}
                      options={IPD_SIX_CHINESE_STAGES.map((stage) => ({
                        value: stage,
                        label: stage,
                        count: criteriaRows.filter((r) => r.stage === stage).length,
                      }))}
                    />
                    <WorkbenchFacetedFilter
                      title="类别"
                      value={criteriaKindFilter}
                      onChange={setCriteriaKindFilter}
                      options={[
                        { value: 'criterion', label: '评审要素', count: criteriaRows.filter((r) => r.kind === 'criterion').length },
                        { value: 'deliverable', label: '标准交付物', count: criteriaRows.filter((r) => r.kind === 'deliverable').length },
                      ]}
                    />
                    <WorkbenchFacetedFilter
                      title="约束"
                      value={criteriaGateFilter}
                      onChange={setCriteriaGateFilter}
                      options={[
                        { value: 'strict', label: '一票否决 / 必交', count: criteriaRows.filter((r) => r.strict).length },
                        { value: 'normal', label: '常规项', count: criteriaRows.filter((r) => !r.strict).length },
                      ]}
                    />
                  </>
                }
                activeCount={criteriaActiveCount}
                onReset={resetCriteriaFilters}
              />
            </div>
          }
        >

          <div className="rd-ledger-table-wrap">
            <Table className="rd-ledger-table" aria-label="6阶段评审要素标准表">
              <TableHeader>
                <TableRow>
                  <TableHead>阶段</TableHead>
                  <TableHead>类别</TableHead>
                  <TableHead>标准名称</TableHead>
                  <TableHead>说明</TableHead>
                  <TableHead>准出约束</TableHead>
                  <TableHead>核验方式</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && !criteria ? (
                  <TableRow><TableCell colSpan={6} className="rd-empty-cell">正在加载 6 阶段评审要素标准…</TableCell></TableRow>
                ) : pagedCriteria.length === 0 ? (
                  <TableRow><TableCell colSpan={6} className="rd-empty-cell">当前筛选条件下暂无标准要素记录</TableCell></TableRow>
                ) : (
                  pagedCriteria.map((row) => (
                    <TableRow key={row.id} data-review-criterion-row={row.id}>
                      <TableCell className="rd-col-nowrap"><StatusPill tone="info">{row.stage}</StatusPill></TableCell>
                      <TableCell className="rd-col-nowrap">{row.kind === 'criterion' ? '评审要素' : '标准交付物'}</TableCell>
                      <TableCell>
                        <span className="rd-cell-clamp-2" title={row.nodeName ? `${row.nodeName} · ${row.title}` : row.title}>
                          {row.nodeName && <><small>{row.nodeName}</small> · </>}
                          <span style={{ fontWeight: 500 }}>{row.title}</span>
                        </span>
                      </TableCell>
                      <TableCell><span className="rd-cell-clamp-2" title={row.detail}>{row.detail}</span></TableCell>
                      <TableCell className="rd-col-nowrap"><StatusPill tone={row.strict ? 'danger' : 'quiet'}>{row.strictLabel}</StatusPill></TableCell>
                      <TableCell className="rd-col-nowrap">{row.mode}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>

          <LedgerFooter
            summary={`共 ${filteredCriteria.length} 条评审要素与标准交付物`}
            pagination={criteriaPagination}
          />
        </WorkbenchDataCard>
      )}
    </section>
  );
}
