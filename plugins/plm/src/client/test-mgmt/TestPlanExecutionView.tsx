import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  Alert,
  Button,
  CollectionView,
  StatusPill,
  WorkbenchPage,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionFilterValues,
} from '@soundworkbench/workbench-kit';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import { useListPage } from '../ui/useListPage';
import { TestDrawer } from './TestDrawer';
import { TestPlanAddCasesDrawer } from './TestPlanAddCasesDrawer';
import { TestRunDefectDrawer } from './TestRunDefectDrawer';
import { TestRunStepTable } from './TestRunStepTable';
import {
  computeRunsStats,
  evaluateStepReading,
  findReviewNode,
  PRIORITY_TONE,
  reviewNodeLabel,
  reviewNodeOptions,
  RUN_RESULT_LABELS,
  useProjectReviewNodes,
  useTestTypeDictionary,
  type StepReadingInput,
  type StepResultRecord,
  type TestMgmtApiClient,
  type TestPlanRecord,
  type TestPlanRoundRecord,
  type TestPlanRunCreateIssueResponse,
  type TestPlanRunRecord,
  type TestRunEvidenceItem,
  type TestRunResult,
} from './testMgmtApi';

export interface TestPlanExecutionViewProps {
  api: TestMgmtApiClient;
  plan: TestPlanRecord;
  canWrite: boolean;
  onBack: () => void;
  onPlanChanged?: () => void;
  onOpenProjectReview?: (projectId: string, nodeKey?: string) => void;
  onNavigateToIssues?: (projectId?: string) => void;
  onToast?: (msg: string) => void;
}

const RESULT_CHOICES: ReadonlyArray<{ value: TestRunResult; label: string }> = [
  { value: 'pass', label: '通过' },
  { value: 'fail', label: '失败' },
  { value: 'block', label: '阻塞' },
  { value: 'untested', label: '未测' },
];

export function TestPlanExecutionView({
  api,
  plan: initialPlan,
  canWrite,
  onBack,
  onPlanChanged,
  onOpenProjectReview,
  onNavigateToIssues,
  onToast,
}: TestPlanExecutionViewProps) {
  const testTypeDict = useTestTypeDictionary();
  const [plan, setPlan] = useState<TestPlanRecord>(initialPlan);
  const [activeRoundNo, setActiveRoundNo] = useState<number>(initialPlan.currentRound ?? 1);
  const [rounds, setRounds] = useState<TestPlanRoundRecord[]>([]);
  const [addCasesOpen, setAddCasesOpen] = useState(false);
  const [runs, setRuns] = useState<TestPlanRunRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [treeCollapsed, setTreeCollapsed] = useState(false);
  const [activeModule, setActiveModule] = useState('全部用例');
  const [search, setSearch] = useState('');
  const [resultFilter, setResultFilter] = useState<string[]>([]);
  const [savingRunId, setSavingRunId] = useState<string | null>(null);
  const [bindingReview, setBindingReview] = useState(false);
  const [pickedReviewNode, setPickedReviewNode] = useState<string | null>(null);

  const reviewNodes = useProjectReviewNodes(api, plan.projectId, canWrite);
  const savedReviewNode = findReviewNode(reviewNodes.nodes, plan.targetReviewNode)?.nodeKey ?? plan.targetReviewNode;
  const targetReviewNode = pickedReviewNode ?? savedReviewNode;
  const reviewBound = plan.reviewBound && targetReviewNode === savedReviewNode;

  // Slide-out Step Execution Detail Drawer
  const [detailRun, setDetailRun] = useState<TestPlanRunRecord | null>(null);
  const [detailNote, setDetailNote] = useState('');
  const [detailResult, setDetailResult] = useState<TestRunResult>('untested');
  const [detailReadings, setDetailReadings] = useState<StepReadingInput[]>([]);
  const [detailEvidence, setDetailEvidence] = useState<TestRunEvidenceItem[]>([]);
  const [detailSaving, setDetailSaving] = useState(false);
  const detailRunIdRef = useRef<string | null>(null);
  const detailEvidenceSeqRef = useRef(0);

  // Slide-out Closed Loop 1: 转问题 Drawer
  const [issueRun, setIssueRun] = useState<TestPlanRunRecord | null>(null);
  const [issueEvidence, setIssueEvidence] = useState<TestRunEvidenceItem[]>([]);
  const [issueStepResults, setIssueStepResults] = useState<StepResultRecord[] | undefined>(undefined);
  const issueRunIdRef = useRef<string | null>(null);
  const issueEvidenceSeqRef = useRef(0);

  useEffect(() => {
    return () => {
      detailRunIdRef.current = null;
      detailEvidenceSeqRef.current += 1;
      issueRunIdRef.current = null;
      issueEvidenceSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    setPlan(initialPlan);
    setActiveRoundNo(initialPlan.currentRound ?? 1);
  }, [initialPlan]);

  useEffect(() => {
    if (typeof api.listTestPlanRounds !== 'function') return;
    let cancelled = false;
    void api
      .listTestPlanRounds(plan.id)
      .then((res) => {
        if (!cancelled) setRounds(res.items);
      })
      .catch(() => {
        if (!cancelled) setRounds([]);
      });
    return () => {
      cancelled = true;
    };
  }, [api, plan.id, plan.currentRound]);

  const loadRuns = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.listPlanRuns({ planId: plan.id, roundNo: activeRoundNo });
      if (res.plan) setPlan(res.plan);
      setRuns(res.items);
    } catch (err) {
      setErrorMsg(errorText(err, '加载测试计划执行列表失败'));
    } finally {
      setLoading(false);
    }
  }, [api, plan.id, activeRoundNo]);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  const roundOptions = useMemo(() => {
    if (rounds.length > 0) {
      return rounds.map((r) => ({
        value: String(r.roundNo),
        label: `R${r.roundNo} · ${r.name}`,
      }));
    }
    const maxRound = Math.max(1, plan.currentRound ?? 1, activeRoundNo);
    return Array.from({ length: maxRound }, (_, idx) => ({
      value: String(idx + 1),
      label: `R${idx + 1} · 第 ${idx + 1} 轮`,
    }));
  }, [rounds, plan.currentRound, activeRoundNo]);

  const existingCaseIds = useMemo(() => new Set(runs.map((r) => String(r.caseId))), [runs]);

  const stats = useMemo(() => computeRunsStats(runs), [runs]);
  const passPct = stats.total > 0 ? (stats.pass / stats.total) * 100 : 0;
  const failPct = stats.total > 0 ? (stats.fail / stats.total) * 100 : 0;
  const blockPct = stats.total > 0 ? (stats.block / stats.total) * 100 : 0;

  const moduleEntries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of runs) {
      const mod = r.suiteName || '未分组';
      counts.set(mod, (counts.get(mod) ?? 0) + 1);
    }
    return [
      { name: '全部用例', count: runs.length },
      ...Array.from(counts.entries()).map(([name, count]) => ({ name, count })),
    ];
  }, [runs]);

  const filteredRuns = useMemo(() => {
    const q = search.trim().toLowerCase();
    return runs.filter((r) => {
      if (activeModule !== '全部用例' && (r.suiteName || '未分组') !== activeModule) return false;
      if (resultFilter.length) {
        const matchesNormal = resultFilter.includes(r.result);
        const matchesRetest = resultFilter.includes('retest') && r.retestRequired;
        if (!matchesNormal && !matchesRetest) return false;
      }
      if (q) {
        const hay = `${r.caseCode} ${r.title} ${r.suiteName} ${r.linkedReqCodes.join(' ')} ${r.linkedIssueCode ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [runs, activeModule, resultFilter, search]);

  const filterKey = JSON.stringify({ activeModule, search, resultFilter });
  const { rows: pagedRuns, offset, pagination } = useListPage(filteredRuns, '执行用例分页', filterKey, 25);
  const hasFilters = Boolean(search.trim() || resultFilter.length);

  const handleRecordResult = async (
    run: TestPlanRunRecord,
    nextResult: TestRunResult,
    nextNote?: string,
    extra?: { stepResults?: StepReadingInput[]; evidenceAttachmentIds?: string[] },
  ) => {
    if (!canWrite) return;
    const key = String(run.id);
    setSavingRunId(key);
    try {
      const updated = await api.recordPlanRun({
        runId: run.id,
        result: nextResult,
        actualNote: nextNote !== undefined ? nextNote : run.actualNote,
        ...(extra?.stepResults !== undefined ? { stepResults: extra.stepResults } : {}),
        ...(extra?.evidenceAttachmentIds !== undefined ? { evidenceAttachmentIds: extra.evidenceAttachmentIds } : {}),
        expectedLockVersion: run.lockVersion,
      });
      setRuns((prev) =>
        prev.map((item) =>
          String(item.id) === key
            ? {
                ...item,
                ...updated,
                result: updated.result || nextResult,
                actualNote: nextNote !== undefined ? nextNote : updated.actualNote || item.actualNote,
                retestRequired: nextResult === 'pass' ? false : updated.retestRequired,
              }
            : item,
        ),
      );
      if (detailRun && String(detailRun.id) === key) {
        setDetailRun((prev) =>
          prev
            ? {
                ...prev,
                ...updated,
                result: updated.result || nextResult,
                actualNote: nextNote !== undefined ? nextNote : updated.actualNote || prev.actualNote,
                retestRequired: nextResult === 'pass' ? false : updated.retestRequired,
              }
            : null,
        );
      }
      onPlanChanged?.();
    } catch (err) {
      onToast?.(errorText(err, '记录执行结果失败'));
    } finally {
      setSavingRunId(null);
    }
  };

  const handleBindReview = async () => {
    if (!canWrite) return;
    if (reviewBound) {
      if (plan.projectId && onOpenProjectReview) {
        onOpenProjectReview(plan.projectId);
      } else {
        onToast?.(`当前计划已关联「${plan.reviewNodeName || plan.targetReviewNode}」`);
      }
      return;
    }
    if (!targetReviewNode) {
      onToast?.('请先选择目标评审节点');
      return;
    }
    setBindingReview(true);
    try {
      const updated = await api.updatePlan({
        id: plan.id,
        reviewBound: true,
        reviewGateKey: targetReviewNode,
        expectedLockVersion: plan.lockVersion,
      });
      if (!updated.reviewBound) throw new Error('关联评审准出未生效，请刷新后重试');
      setPlan((prev) => ({ ...prev, ...updated }));
      setPickedReviewNode(null);
      onPlanChanged?.();
      const node = findReviewNode(reviewNodes.nodes, updated.targetReviewNode);
      const nodeName = updated.reviewNodeName || (node ? reviewNodeLabel(node) : updated.targetReviewNode);
      onToast?.(`已关联至「${nodeName}」，通过率将实时回传评审台`);
    } catch (err) {
      onToast?.(errorText(err, '关联评审准出失败'));
    } finally {
      setBindingReview(false);
    }
  };

  const closeDetailDrawer = useCallback(() => {
    detailRunIdRef.current = null;
    detailEvidenceSeqRef.current += 1;
    setDetailRun(null);
    setDetailEvidence([]);
  }, []);

  const closeIssueDrawer = useCallback(() => {
    issueRunIdRef.current = null;
    issueEvidenceSeqRef.current += 1;
    setIssueRun(null);
    setIssueEvidence([]);
  }, []);

  const handleDetailEvidenceChange = useCallback((next: TestRunEvidenceItem[]) => {
    detailEvidenceSeqRef.current += 1;
    setDetailEvidence(next);
  }, []);

  const openDetailDrawer = (run: TestPlanRunRecord) => {
    const runKey = String(run.id);
    detailRunIdRef.current = runKey;
    const reqSeq = ++detailEvidenceSeqRef.current;
    setDetailRun(run);
    setDetailNote(run.actualNote);
    setDetailResult(run.result);
    setDetailReadings(
      (run.stepResults ?? []).map((s) => ({
        stepIndex: s.stepIndex,
        measuredValue: s.measuredValue ?? null,
        ...(s.minValue !== undefined ? { minValue: s.minValue } : {}),
        ...(s.maxValue !== undefined ? { maxValue: s.maxValue } : {}),
        ...(s.unit ? { unit: s.unit } : {}),
        ...(s.note ? { note: s.note } : {}),
      })),
    );
    const fallbackEvidence: TestRunEvidenceItem[] = (run.evidenceAttachmentIds ?? []).map((id) => ({
      id,
      filename: `证据附件 ${id}`,
      mimeType: 'application/octet-stream',
      sizeBytes: 0,
    }));
    setDetailEvidence(fallbackEvidence);
    if (typeof api.listTestRunEvidence === 'function') {
      void api
        .listTestRunEvidence(run.id)
        .then((items) => {
          if (detailEvidenceSeqRef.current !== reqSeq || detailRunIdRef.current !== runKey) return;
          if (items.length > 0) setDetailEvidence(items);
        })
        .catch(() => {});
    }
  };

  const handleSaveDetail = async () => {
    if (!detailRun || !canWrite) return;
    setDetailSaving(true);
    try {
      const hasStepReadings = detailReadings.length > 0;
      const hasEvidence = detailEvidence.length > 0 || (detailRun.evidenceAttachmentIds?.length ?? 0) > 0;
      await handleRecordResult(detailRun, detailResult, detailNote, {
        ...(hasStepReadings ? { stepResults: detailReadings } : {}),
        ...(hasEvidence ? { evidenceAttachmentIds: detailEvidence.map((e) => e.id) } : {}),
      });
      onToast?.(`已保存 ${detailRun.caseCode} 的实测记录`);
      closeDetailDrawer();
    } finally {
      setDetailSaving(false);
    }
  };

  const openToIssueDrawer = (run: TestPlanRunRecord, fromDetail = false) => {
    if (!canWrite) return;
    const runKey = String(run.id);
    const computedResults: StepResultRecord[] | undefined = fromDetail && detailReadings.length > 0
      ? detailReadings.map((r) => {
          const step = run.steps[r.stepIndex] ?? { no: r.stepIndex + 1, action: '', expected: '' };
          const calc = evaluateStepReading(step, r.measuredValue);
          return { ...r, ...calc };
        })
      : run.stepResults;
    const carriedEvidence = fromDetail && detailRunIdRef.current === runKey ? detailEvidence : [];
    closeDetailDrawer();
    issueRunIdRef.current = runKey;
    const reqSeq = ++issueEvidenceSeqRef.current;
    setIssueRun(run);
    setIssueStepResults(computedResults);
    setIssueEvidence(carriedEvidence);
    if (!fromDetail && typeof api.listTestRunEvidence === 'function') {
      void api
        .listTestRunEvidence(run.id)
        .then((items) => {
          if (issueEvidenceSeqRef.current !== reqSeq || issueRunIdRef.current !== runKey) return;
          setIssueEvidence(items);
        })
        .catch(() => {});
    }
  };

  const handleIssueCreated = (res: TestPlanRunCreateIssueResponse, runId: number | string) => {
    const code = res.issueCode || res.run?.linkedIssueCode || 'ISS-NEW';
    setRuns((prev) =>
      prev.map((item) =>
        String(item.id) === String(runId)
          ? {
              ...item,
              ...(res.run ?? {}),
              linkedIssueCode: code,
              linkedIssueId: res.issueId ?? item.linkedIssueId,
              linkedIssueStatus: res.run?.linkedIssueStatus ?? 'open',
            }
          : item,
      ),
    );
    closeIssueDrawer();
    onPlanChanged?.();
    onToast?.(`已生成问题单 ${code}，并双向关联至「开发 → 问题」`);
  };

  const rangeStart = filteredRuns.length === 0 ? 0 : offset + 1;
  const rangeEnd = Math.min(filteredRuns.length, offset + pagedRuns.length);

  const runById = useMemo(() => new Map(pagedRuns.map((r) => [String(r.id), r])), [pagedRuns]);

  const handleDelegatedRowClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest(
          'button, a, input, select, textarea, label, [role="button"], [role="checkbox"], [role="columnheader"], .ag-header, .ag-selection-checkbox, .sw-cv-toolbar',
        )
      ) {
        return;
      }
      const rowId = target.closest<HTMLElement>('[role="row"][row-id]')?.getAttribute('row-id');
      if (!rowId) return;
      const matched = runById.get(rowId);
      if (matched) openDetailDrawer(matched);
    },
    [runById],
  );

  const collectionFilters = useMemo<CollectionFilterDef<TestPlanRunRecord>[]>(
    () => [
      {
        key: 'result',
        label: '执行结果',
        pinned: true,
        options: [
          { value: 'pass', label: '通过', count: runs.filter((r) => r.result === 'pass').length },
          { value: 'fail', label: '失败', count: runs.filter((r) => r.result === 'fail').length },
          { value: 'block', label: '阻塞', count: runs.filter((r) => r.result === 'block').length },
          { value: 'untested', label: '未测', count: runs.filter((r) => r.result === 'untested').length },
          { value: 'retest', label: '待复测', count: runs.filter((r) => r.retestRequired).length },
        ],
      },
    ],
    [runs],
  );

  const collectionFilterValues: CollectionFilterValues = {
    ...(resultFilter.length ? { result: resultFilter } : {}),
  };

  const handleFilterValuesChange = useCallback((next: CollectionFilterValues) => {
    setResultFilter([...(next.result ?? [])]);
  }, []);

  const columns = useMemo<readonly CollectionColumnOption<TestPlanRunRecord>[]>(
    () => [
      {
        key: 'caseCode',
        label: '用例编号',
        width: 118,
        minWidth: 100,
        filter: 'text',
        filterValueGetter: (run) => run.caseCode,
        render: (run) => <span className="rd-tm-mono">{run.caseCode}</span>,
      },
      {
        key: 'title',
        label: '用例标题',
        primary: true,
        locked: true,
        pinned: 'left',
        minWidth: 240,
        filter: 'text',
        filterValueGetter: (run) => run.title,
        render: (run) => (
          <div>
            <button
              type="button"
              className="rd-tm-cell-link"
              data-open-run-detail={String(run.id)}
              onClick={() => openDetailDrawer(run)}
            >
              {run.title}
            </button>
            <div className="rd-tm-cell-sub">
              {run.suiteName}
              {run.linkedReqCodes.length > 0 ? ` · 关联需求 ${run.linkedReqCodes.join(', ')}` : ''}
            </div>
          </div>
        ),
      },
      {
        key: 'priority',
        label: '优先级',
        width: 78,
        minWidth: 70,
        filter: 'text',
        filterValueGetter: (run) => run.priority,
        render: (run) => <StatusPill tone={PRIORITY_TONE[run.priority]}>{run.priority}</StatusPill>,
      },
      {
        key: 'result',
        label: '执行结果',
        width: 268,
        minWidth: 248,
        filter: 'text',
        filterValueGetter: (run) => RUN_RESULT_LABELS[run.result].label,
        render: (run) => {
          const isBusy = savingRunId === String(run.id);
          const resultMeta = RUN_RESULT_LABELS[run.result];
          return (
            <div className="rd-tm-result-cell" data-exec-run-row={String(run.id)}>
              {canWrite ? (
                <div
                  className="rd-tm-result-switcher"
                  role="group"
                  aria-label={`切换 ${run.caseCode} 执行结果`}
                >
                  {RESULT_CHOICES.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className="rd-tm-res-btn"
                      disabled={isBusy}
                      data-active-result={run.result === opt.value ? opt.value : undefined}
                      data-set-run-result={`${run.id}:${opt.value}`}
                      aria-pressed={run.result === opt.value}
                      onClick={() => void handleRecordResult(run, opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              ) : (
                <StatusPill tone={resultMeta.tone}>{resultMeta.label}</StatusPill>
              )}
              {run.retestRequired && (
                <span data-retest-badge="true">
                  <StatusPill tone="warn">待复测</StatusPill>
                </span>
              )}
            </div>
          );
        },
      },
      {
        key: 'issue',
        label: '缺陷闭环',
        width: 128,
        minWidth: 116,
        filter: 'text',
        filterValueGetter: (run) => run.linkedIssueCode ?? '',
        render: (run) =>
          run.linkedIssueCode ? (
            <StatusPill
              tone="danger"
              title="查看关联缺陷单"
              onClick={() => {
                if (onNavigateToIssues) onNavigateToIssues(plan.projectId || undefined);
                else onToast?.(`问题单 ${run.linkedIssueCode} 已在「开发 → 问题」中跟踪处理`);
              }}
            >
              {run.linkedIssueCode}
            </StatusPill>
          ) : canWrite && (run.result === 'fail' || run.result === 'block') ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-create-issue-from-run={String(run.id)}
              onClick={() => openToIssueDrawer(run)}
            >
              转问题
            </Button>
          ) : (
            <span className="rd-tm-cell-sub">—</span>
          ),
      },
    ],
    [canWrite, onNavigateToIssues, onToast, plan.projectId, savingRunId],
  );

  return (
    <WorkbenchPage className="rd-tm" data-test-execution-view="true" data-plan-id={String(plan.id)}>
      <div className="rd-tm-exec-top">
        <div className="rd-tm-exec-title-row">
          <Button type="button" variant="outline" size="sm" data-back-to-plans="true" onClick={onBack}>
            <ChevronLeft size={14} aria-hidden="true" />
            测试
          </Button>
          <h1 className="rd-tm-exec-title">{plan.name}</h1>
          {plan.projectName && (
            <StatusPill tone="info">
              {plan.projectName} · {plan.stage}
            </StatusPill>
          )}
          <StatusPill tone="neutral">
            {testTypeDict.labelOf(plan.testType)}
          </StatusPill>
        </div>
        <div className="rd-tm-exec-actions">
          <div className="rd-tm-exec-round-select" data-round-switcher="true">
            <RdSelect
              id="tm-exec-round-select"
              aria-label="切换执行轮次"
              value={String(activeRoundNo)}
              onValueChange={(val) => {
                const parsed = Number(val);
                if (Number.isSafeInteger(parsed) && parsed >= 1) setActiveRoundNo(parsed);
              }}
              options={roundOptions}
            />
          </div>
          {canWrite && plan.status !== 'archived' && (
            <Button
              type="button"
              variant="outline"
              data-open-add-cases-drawer="true"
              onClick={() => setAddCasesOpen(true)}
            >
              批量添加用例
            </Button>
          )}
          {canWrite && (
            <>
              <div className="rd-tm-exec-review-select">
                <RdSelect
                  id="tm-exec-review-node"
                  aria-label="目标评审节点"
                  value={targetReviewNode}
                  disabled={bindingReview || reviewNodes.loading || !plan.projectId}
                  onValueChange={setPickedReviewNode}
                  options={reviewNodeOptions(reviewNodes, plan.projectId, targetReviewNode)}
                />
              </div>
              <Button
                type="button"
                variant={reviewBound ? 'outline' : 'default'}
                className={reviewBound ? undefined : 'cs-btn--primary'}
                disabled={bindingReview || (reviewNodes.loading && !reviewBound)}
                data-bind-review-btn="true"
                onClick={() => void handleBindReview()}
              >
                {bindingReview ? '关联中…' : reviewBound ? '已关联评审准出' : '关联评审准出'}
              </Button>
            </>
          )}
        </div>
      </div>

      {errorMsg && <Alert variant="destructive" onRetry={loadRuns}>{errorMsg}</Alert>}

      <div className="rd-tm-card rd-tm-exec-summary" data-exec-summary="true">
        <div className="rd-tm-exec-stats">
          <span>
            已测 <strong className="rd-tm-stat-strong">{stats.executed}/{stats.total}</strong>
          </span>
          <span className="rd-tm-sep" aria-hidden="true">·</span>
          <span>
            通过 <strong className="rd-tm-t-ok">{stats.pass}</strong>
          </span>
          <span className="rd-tm-sep" aria-hidden="true">·</span>
          <span>
            失败 <strong className="rd-tm-t-err">{stats.fail}</strong>
          </span>
          <span className="rd-tm-sep" aria-hidden="true">·</span>
          <span>
            阻塞 <strong className="rd-tm-t-warn">{stats.block}</strong>
          </span>
          <span className="rd-tm-sep" aria-hidden="true">·</span>
          <span>
            待复测 <strong className="rd-tm-t-warn">{stats.retest}</strong>
          </span>
          <span className="rd-tm-sep" aria-hidden="true">·</span>
          <span>
            未测 <strong className="rd-tm-stat-strong">{stats.untested}</strong>
          </span>
          <span className="rd-tm-sep" aria-hidden="true">·</span>
          <span>
            通过率 <strong className="rd-tm-t-brand" data-exec-pass-rate="true">{stats.passRate}%</strong>
          </span>
        </div>
        <div className="rd-tm-exec-prog-wrap">
          <div className="rd-tm-prog-track rd-tm-prog-track--lg">
            <div className="rd-tm-prog-seg rd-tm-prog-seg--pass" style={{ width: `${passPct}%` }} />
            <div className="rd-tm-prog-seg rd-tm-prog-seg--fail" style={{ width: `${failPct}%` }} />
            <div className="rd-tm-prog-seg rd-tm-prog-seg--block" style={{ width: `${blockPct}%` }} />
          </div>
        </div>
      </div>

      <div className="rd-tm-split">
        <div className="rd-tm-card rd-tm-tree-card" data-collapsed={treeCollapsed ? 'true' : undefined}>
          <div className="rd-tm-tree-head">
            {!treeCollapsed && <span>测试模块</span>}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={treeCollapsed ? '展开测试模块树' : '折叠测试模块树'}
              onClick={() => setTreeCollapsed((v) => !v)}
            >
              {treeCollapsed ? <ChevronRight size={14} aria-hidden="true" /> : <ChevronLeft size={14} aria-hidden="true" />}
            </Button>
          </div>
          {!treeCollapsed &&
            moduleEntries.map((mod) => (
              <button
                key={mod.name}
                type="button"
                className="rd-tm-tree-item"
                data-active={activeModule === mod.name ? 'true' : undefined}
                data-exec-module={mod.name}
                onClick={() => setActiveModule(mod.name)}
              >
                <span>{mod.name}</span>
                <span className="rd-tm-tree-cnt">{mod.count}</span>
              </button>
            ))}
        </div>

        <div className="rd-tm-split-main" onClick={handleDelegatedRowClick}>
          <CollectionView<TestPlanRunRecord>
            label="计划执行用例列表"
            manual
            items={pagedRuns}
            getItemId={(run) => String(run.id)}
            totalCount={filteredRuns.length}
            columns={columns}
            modes={['list']}
            defaultDisplayMode="list"
            tableEngine="grid"
            density="compact"
            exportable={{ fileName: `${plan.planCode || '测试计划'}-执行列表.csv` }}
            searchable
            searchPlaceholder="搜索用例编号或标题…"
            search={search}
            onSearchChange={setSearch}
            filters={collectionFilters}
            filterValues={collectionFilterValues}
            onFilterValuesChange={handleFilterValuesChange}
            onClearAllFilters={() => {
              setSearch('');
              setResultFilter([]);
            }}
            activeId={detailRun ? String(detailRun.id) : null}
            loading={loading && runs.length === 0}
            loadingMessage="正在加载计划用例执行记录…"
            emptyTitle={
              runs.length === 0
                ? '当前计划尚未加入测试用例，可前往「用例库」批量加入'
                : '当前筛选条件下无匹配用例'
            }
            footer={
              <div className="rd-tm-footer" data-ledger-footer="true">
                <span>
                  {filteredRuns.length === 0
                    ? '共 0 条'
                    : `显示第 ${rangeStart}–${rangeEnd} 条，共 ${filteredRuns.length} 条`}
                </span>
                {pagination}
              </div>
            }
          />
        </div>
      </div>

      {/* Step Execution Detail Drawer */}
      <TestDrawer
        open={Boolean(detailRun)}
        title={detailRun?.title ?? '执行详情'}
        subtitle={detailRun ? `${plan.name} · 执行详情` : undefined}
        drawerKey="run-detail"
        onClose={closeDetailDrawer}
        footer={
          <>
            <Button type="button" variant="outline" onClick={closeDetailDrawer}>
              关闭
            </Button>
            {detailRun && canWrite && !detailRun.linkedIssueCode && (detailRun.result === 'fail' || detailRun.result === 'block') && (
              <Button
                type="button"
                variant="outline"
                data-drawer-to-issue="true"
                onClick={() => openToIssueDrawer(detailRun, true)}
              >
                转问题
              </Button>
            )}
            {detailRun && canWrite && (
              <Button
                type="button"
                className="cs-btn--primary"
                disabled={detailSaving}
                data-save-run-detail="true"
                onClick={() => void handleSaveDetail()}
              >
                {detailSaving ? '保存中…' : '保存执行记录'}
              </Button>
            )}
          </>
        }
      >
        {detailRun && (
          <>
            <div className="rd-tm-meta-grid">
              <div>
                <div className="rd-tm-meta-label">用例编号</div>
                <div className="rd-tm-meta-val rd-tm-mono">{detailRun.caseCode}</div>
              </div>
              <div>
                <div className="rd-tm-meta-label">所属模块</div>
                <div className="rd-tm-meta-val">{detailRun.suiteName}</div>
              </div>
              <div>
                <div className="rd-tm-meta-label">优先级</div>
                <div className="rd-tm-meta-val">
                  <StatusPill tone={PRIORITY_TONE[detailRun.priority]}>{detailRun.priority}</StatusPill>
                </div>
              </div>
              <div>
                <div className="rd-tm-meta-label">关联需求</div>
                <div className="rd-tm-meta-val rd-tm-mono">
                  {detailRun.linkedReqCodes.length ? detailRun.linkedReqCodes.join(', ') : '—'}
                </div>
              </div>
              <div>
                <div className="rd-tm-meta-label">当前结果</div>
                <div className="rd-tm-meta-val">
                  <StatusPill tone={RUN_RESULT_LABELS[detailRun.result].tone}>
                    {RUN_RESULT_LABELS[detailRun.result].label}
                  </StatusPill>
                  {detailRun.retestRequired && (
                    <span style={{ marginLeft: 6 }}>
                      <StatusPill tone="warn">待复测</StatusPill>
                    </span>
                  )}
                </div>
              </div>
              <div>
                <div className="rd-tm-meta-label">关联问题</div>
                <div className="rd-tm-meta-val">
                  {detailRun.linkedIssueCode ? (
                    <StatusPill tone="danger">{detailRun.linkedIssueCode}</StatusPill>
                  ) : (
                    '无'
                  )}
                </div>
              </div>
            </div>

            <div>
              <div className="rd-tm-section-title">前置条件</div>
              <div className="rd-tm-readonly-box">{detailRun.precondition || '无前置条件'}</div>
            </div>

            <TestRunStepTable
              api={api}
              runId={detailRun.id}
              steps={detailRun.steps}
              readings={detailReadings}
              onReadingsChange={setDetailReadings}
              evidenceItems={detailEvidence}
              onEvidenceChange={handleDetailEvidenceChange}
              canWrite={canWrite}
              onToast={onToast}
            />

            {canWrite && (
              <div className="rd-tm-field">
                <span className="rd-tm-field-label">执行结论</span>
                <div className="rd-tm-choice-group" role="group" aria-label="抽屉内切换执行结果">
                  {RESULT_CHOICES.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className="rd-tm-choice-pill"
                      data-active={detailResult === opt.value ? 'true' : undefined}
                      onClick={() => setDetailResult(opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-run-actual-note">
                本次实测记录
              </label>
              {canWrite ? (
                <textarea
                  id="tm-run-actual-note"
                  className="rd-tm-textarea"
                  value={detailNote}
                  placeholder="记录仪器读数、实测现象或阻塞原因…"
                  onChange={(e) => setDetailNote(e.target.value)}
                />
              ) : (
                <div className="rd-tm-readonly-box">{detailRun.actualNote || '暂无实测记录'}</div>
              )}
            </div>
          </>
        )}
      </TestDrawer>

      {/* Closed Loop 1: 转问题 Slide-Out Drawer */}
      <TestRunDefectDrawer
        open={Boolean(issueRun) && canWrite}
        api={api}
        plan={plan}
        roundNo={activeRoundNo}
        run={issueRun}
        evidenceItems={issueEvidence}
        stepResults={issueStepResults}
        onClose={closeIssueDrawer}
        onCreated={handleIssueCreated}
      />
      <TestPlanAddCasesDrawer
        open={addCasesOpen && canWrite}
        api={api}
        planId={plan.id}
        planName={plan.name}
        roundNo={activeRoundNo}
        existingCaseIds={existingCaseIds}
        onClose={() => setAddCasesOpen(false)}
        onAdded={async () => {
          onPlanChanged?.();
          await loadRuns();
        }}
        onToast={onToast}
      />
    </WorkbenchPage>
  );
}
