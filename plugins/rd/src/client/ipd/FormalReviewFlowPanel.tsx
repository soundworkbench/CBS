import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { StageStepper, type StageStep } from '@soundworkbench/workbench-kit';
import { Alert, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import {
  AI_PREREVIEW_STAGE_LABELS,
  type AiPrereviewHistoryFilter,
  type AiPrereviewHistoryResponse,
  type AiPrereviewRunInput,
  type AiPrereviewRunRecord,
  type AiPrereviewRunResponse,
  type ReviewNodeKey,
} from '../../shared/ai-prereview/index';
import { createAiPrereviewApi } from '../ai-prereview/aiPrereviewApi';
import { errorText } from '../api/feedback';
import { readDeliverable } from './DeliverableActions';
import {
  buildRoleRows,
  defaultRoleRowsForNode,
  FormalReviewFlowStepBody,
  parseTodoLines,
  reviewerDedupKey,
  type FormalReviewStepId,
} from './FormalReviewFlowStepBody';
import type { Step3RoleRowDraft } from './FormalReviewStep3RoleSection';
import type {
  FormalReviewDetailResponse,
  FormalReviewNotificationsReceipt,
  GetFormalReviewParams,
  IpdAgentDeliverableRecord,
  IpdEmployeeDirectoryItem,
  IpdEmployeeDirectoryResponse,
  IpdFormalReviewOverallDecision,
  IpdNodeAgentDrawerResponse,
  IpdNodeStatus,
  IpdPreReviewCriterion,
  IpdReviewTodoItem,
  IpdRoleAssessmentDecision,
  IpdRoleReviewerRef,
  SaveDeliverableContentInput,
  SaveDeliverableContentResult,
  StartFormalReviewInput,
  StartFormalReviewResult,
  SubmitFormalReviewInput,
  SubmitFormalReviewResult,
  TriggerNodeAgentEventInput,
  TriggerNodeAgentEventResult,
} from './ipdClientTypes.js';
import {
  fetchIpdEmployeeDirectory,
  fetchIpdFormalReview,
  fetchIpdNodeAgentDrawer,
  IpdApiError,
  saveIpdDeliverableContent,
  startIpdFormalReview,
  submitIpdFormalReview,
  triggerIpdNodeAgentEvent,
} from './ipdEngineApi.js';
import { IPD_TOKENS, sectionCardStyle, subtleCardStyle } from './ipdStyles.js';

export type { FormalReviewStepId };

export interface FormalReviewFlowApi {
  loadAgentDrawer?: (params: { projectId: string; nodeKey: string }) => Promise<IpdNodeAgentDrawerResponse>;
  saveDeliverableContent?: (input: SaveDeliverableContentInput) => Promise<SaveDeliverableContentResult>;
  triggerAgentEvent?: (input: TriggerNodeAgentEventInput) => Promise<TriggerNodeAgentEventResult>;
  listPrereviewHistory?: (filter?: AiPrereviewHistoryFilter) => Promise<AiPrereviewHistoryResponse>;
  runPrereview?: (input: AiPrereviewRunInput) => Promise<AiPrereviewRunResponse>;
  loadEmployees?: (params?: { search?: string; limit?: number }) => Promise<IpdEmployeeDirectoryResponse>;
  startFormalReview?: (input: StartFormalReviewInput) => Promise<StartFormalReviewResult>;
  submitFormalReview?: (input: SubmitFormalReviewInput) => Promise<SubmitFormalReviewResult>;
  getFormalReview?: (params: GetFormalReviewParams) => Promise<FormalReviewDetailResponse>;
}

export interface FormalReviewFlowPanelProps {
  projectId: string;
  nodeKey: ReviewNodeKey;
  nodeName: string;
  nodeStatus: IpdNodeStatus;
  lockVersion?: number;
  criteria: ReadonlyArray<IpdPreReviewCriterion>;
  isReadonly?: boolean;
  apiClient?: APIClientLike | null;
  api?: FormalReviewFlowApi;
  reviewerOptions?: ReadonlyArray<IpdEmployeeDirectoryItem>;
  onNodeChanged?: () => Promise<void> | void;
}

export function FormalReviewFlowPanel({
  projectId,
  nodeKey,
  nodeName,
  nodeStatus,
  lockVersion,
  isReadonly = false,
  apiClient,
  api,
  reviewerOptions,
  onNodeChanged,
}: FormalReviewFlowPanelProps) {
  const [activeStep, setActiveStep] = useState<FormalReviewStepId>('deliverables');
  const [currentLockVersion, setCurrentLockVersion] = useState(lockVersion);
  const [drawerData, setDrawerData] = useState<IpdNodeAgentDrawerResponse | null>(null);
  const [latestRun, setLatestRun] = useState<AiPrereviewRunRecord | null>(null);
  const [employees, setEmployees] = useState<IpdEmployeeDirectoryItem[]>(
    () => (reviewerOptions ? [...reviewerOptions] : []),
  );
  const [reviewRound, setReviewRound] = useState<FormalReviewDetailResponse | null>(null);
  const [maxRoundNo, setMaxRoundNo] = useState(0);
  const [lastReceipt, setLastReceipt] = useState<FormalReviewNotificationsReceipt | null>(null);

  const [roleRows, setRoleRows] = useState<Step3RoleRowDraft[]>(() => defaultRoleRowsForNode(nodeKey));
  const [overallDecision, setOverallDecision] = useState<IpdFormalReviewOverallDecision>('pass');
  const [reviewTodosText, setReviewTodosText] = useState('');
  const [retainedTodos, setRetainedTodos] = useState<IpdReviewTodoItem[]>([]);

  const [loadingInit, setLoadingInit] = useState(false);
  const [savingDeliverableKey, setSavingDeliverableKey] = useState<string | null>(null);
  const [requestingAgent, setRequestingAgent] = useState(false);
  const [runningPrereview, setRunningPrereview] = useState(false);
  const [startingReview, setStartingReview] = useState(false);
  const [loadingRound, setLoadingRound] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const scopeRef = useRef(`${projectId}::${nodeKey}`);
  scopeRef.current = `${projectId}::${nodeKey}`;
  const roundReqSeqRef = useRef(0);
  const apiRef = useRef(api);
  apiRef.current = api;

  useEffect(() => {
    setCurrentLockVersion(lockVersion);
  }, [lockVersion]);

  const prereviewClient = useMemo(() => createAiPrereviewApi(apiClient), [apiClient]);

  const loadAll = useCallback(async () => {
    const scopeAtStart = `${projectId}::${nodeKey}`;
    const seq = ++roundReqSeqRef.current;
    setLoadingInit(true);
    setErrorMsg(null);

    const loadDrawer = (apiRef.current?.loadAgentDrawer
      ? apiRef.current.loadAgentDrawer({ projectId, nodeKey })
      : fetchIpdNodeAgentDrawer({ projectId, nodeKey })).catch(() => null);
    const loadHistory = (apiRef.current?.listPrereviewHistory
      ? apiRef.current.listPrereviewHistory({ project_code: projectId, stage_code: nodeKey, limit: 5 })
      : prereviewClient.listHistory({ project_code: projectId, stage_code: nodeKey, limit: 5 })).catch(() => null);
    const loadReview = (apiRef.current?.getFormalReview
      ? apiRef.current.getFormalReview({ projectId, nodeKey, prefill: true })
      : fetchIpdFormalReview({ projectId, nodeKey, prefill: true })).catch((err) => (err instanceof IpdApiError && err.status === 404 ? null : null));
    const loadEmployees = reviewerOptions
      ? Promise.resolve({ items: [...reviewerOptions], total: reviewerOptions.length, source: 'directory' as const })
      : (apiRef.current?.loadEmployees
          ? apiRef.current.loadEmployees({ limit: 200 })
          : fetchIpdEmployeeDirectory({ limit: 200 })).catch(() => null);

    const [drawerRes, historyRes, reviewRes, empRes] = await Promise.all([
      loadDrawer,
      loadHistory,
      loadReview,
      loadEmployees,
    ]);
    if (scopeRef.current !== scopeAtStart || roundReqSeqRef.current !== seq) return;

    setDrawerData(drawerRes && drawerRes.projectId === projectId && drawerRes.nodeKey === nodeKey ? drawerRes : null);
    const historyRows = historyRes?.rows ?? [];
    const preferredRun =
      historyRows.find((r) => r.run_mode === 'ai_assisted' || r.snapshot_json?.sourceKind === 'ipd_review_findings') ??
      historyRows[0] ??
      null;
    setLatestRun(preferredRun);
    if (empRes?.items) setEmployees(empRes.items);

    if (reviewRes && reviewRes.projectId === projectId && reviewRes.nodeKey === nodeKey) {
      setRoleRows(buildRoleRows(nodeKey, reviewRes.presetRoleReviewers, reviewRes.roleAssessments));
      const todos = reviewRes.reviewTodos ?? reviewRes.snapshot?.reviewTodos ?? [];
      setRetainedTodos(todos);
      if (todos.length > 0) setReviewTodosText(todos.map((t) => t.text).join('\n'));
      if (reviewRes.overallDecision) setOverallDecision(reviewRes.overallDecision);

      if (reviewRes.status === 'not_started') {
        setReviewRound(null);
        setMaxRoundNo(0);
        if (reviewRes.reviewStepStatus === 'prereview') setActiveStep('prereview');
      } else {
        setReviewRound(reviewRes);
        setMaxRoundNo((prev) => Math.max(prev, reviewRes.roundNo));
        if (reviewRes.status === 'pending') setActiveStep('signoff');
        else if (reviewRes.status === 'returned' && reviewRes.reviewStepStatus === 'prereview') setActiveStep('prereview');
        else if (reviewRes.status === 'passed' || reviewRes.status === 'returned') setActiveStep('summary');
      }
    } else {
      setRoleRows(defaultRoleRowsForNode(nodeKey));
      setRetainedTodos([]);
      setReviewRound(null);
      setMaxRoundNo(0);
    }
    setLoadingInit(false);
  }, [projectId, nodeKey, prereviewClient, reviewerOptions]);

  useEffect(() => {
    roundReqSeqRef.current += 1;
    setActiveStep('deliverables');
    setDrawerData(null);
    setLatestRun(null);
    setReviewRound(null);
    setMaxRoundNo(0);
    setLastReceipt(null);
    setRoleRows(defaultRoleRowsForNode(nodeKey));
    setOverallDecision('pass');
    setReviewTodosText('');
    setRetainedTodos([]);
    setSavingDeliverableKey(null);
    setRunningPrereview(false);
    setStartingReview(false);
    setLoadingRound(false);
    setErrorMsg(null);
    setNoticeMsg(null);
    void loadAll();
    return () => {
      roundReqSeqRef.current += 1;
    };
  }, [loadAll, nodeKey]);

  const scopedReviewRound =
    reviewRound && reviewRound.projectId === projectId && reviewRound.nodeKey === nodeKey && reviewRound.status !== 'not_started'
      ? reviewRound
      : null;

  const nodeCompleted = nodeStatus === 'done' || nodeStatus === 'skipped';
  const roundPending = scopedReviewRound?.status === 'pending';
  const step1Readonly = isReadonly || nodeCompleted || roundPending || Boolean(drawerData?.nodeReadonly);

  const selectableReviewers = useMemo(
    () => employees.filter((e) => typeof e.userId === 'string' && e.userId.trim().length > 0),
    [employees],
  );
  const reviewerNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const emp of selectableReviewers) {
      if (emp.userId) map.set(emp.userId, emp.departmentName ? `${emp.name}（${emp.departmentName}）` : emp.name);
    }
    for (const row of roleRows) {
      for (const rev of row.reviewers) {
        if (rev.userId && rev.displayName && !map.has(rev.userId)) map.set(rev.userId, rev.displayName);
      }
    }
    return map;
  }, [selectableReviewers, roleRows]);

  const uniqueReviewerIds = useMemo(() => {
    const set = new Set<string>();
    for (const row of roleRows) {
      for (const rev of row.reviewers) if (rev.userId) set.add(rev.userId);
    }
    return set;
  }, [roleRows]);

  const hasValidLockVersion =
    typeof currentLockVersion === 'number' && Number.isInteger(currentLockVersion) && currentLockVersion > 0;
  const canSubmitStep3 = hasValidLockVersion && (overallDecision === 'fail' || uniqueReviewerIds.size > 0);

  const latestReviewFinding = useMemo(
    () =>
      drawerData?.latestReviewFinding &&
      drawerData.latestReviewFinding.projectId === projectId &&
      drawerData.latestReviewFinding.nodeKey === nodeKey
        ? drawerData.latestReviewFinding
        : null,
    [drawerData, projectId, nodeKey],
  );
  const hasPrereviewRisk = latestReviewFinding
    ? latestReviewFinding.verdictSuggestion !== 'ready' || latestReviewFinding.status === 'returned_for_fix'
    : Boolean(latestRun && (latestRun.overall_verdict !== 'ready' || latestRun.veto_fail_count > 0 || latestRun.mandatory_missing_count > 0));
  const riskFindings = useMemo(
    () => (latestRun && Array.isArray(latestRun.findings_json)
      ? latestRun.findings_json.filter((f) => f && (f.status === 'fail' || f.status === 'warning' || f.severity === 'veto'))
      : []),
    [latestRun],
  );

  const mutateDeliverable = async (item: IpdAgentDeliverableRecord, patch: Partial<SaveDeliverableContentInput>, successMsg: string) => {
    if (step1Readonly || savingDeliverableKey) return;
    const scopeAtStart = `${projectId}::${nodeKey}`;
    const key = String(item.id ?? item.deliverableName);
    setSavingDeliverableKey(key);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await (apiRef.current?.saveDeliverableContent ?? saveIpdDeliverableContent)({
        projectId,
        nodeKey,
        ...(item.id != null ? { deliverableId: item.id } : { deliverableName: item.deliverableName }),
        ...patch,
        ...(item.lockVersion > 0 ? { expectedLockVersion: item.lockVersion } : {}),
      });
      if (scopeRef.current !== scopeAtStart) return;
      setDrawerData((prev) =>
        prev ? { ...prev, deliverables: prev.deliverables.map((d) => (String(d.id ?? d.deliverableName) === key ? res.deliverable : d)) } : prev,
      );
      setNoticeMsg(successMsg);
      await onNodeChanged?.();
    } catch (err) {
      if (scopeRef.current !== scopeAtStart) return;
      setErrorMsg(errorText(err, '更新交付件附件失败，请刷新后重试。'));
    } finally {
      if (scopeRef.current === scopeAtStart) setSavingDeliverableKey(null);
    }
  };

  const handleUploadDeliverable = async (item: IpdAgentDeliverableRecord, file: File) => {
    const scopeAtStart = `${projectId}::${nodeKey}`;
    try {
      const changes = await readDeliverable(file);
      if (scopeRef.current !== scopeAtStart) return;
      await mutateDeliverable(item, changes, `附件 ${file.name} 已上传（同名文件自动覆盖并递增版本）。`);
    } catch (err) {
      if (scopeRef.current !== scopeAtStart) return;
      setErrorMsg(errorText(err, '读取附件失败。'));
    }
  };

  const handleRequestAgentPrereview = async () => {
    if (requestingAgent || nodeCompleted || isReadonly) return;
    const scopeAtStart = `${projectId}::${nodeKey}`;
    setRequestingAgent(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await (apiRef.current?.triggerAgentEvent ?? triggerIpdNodeAgentEvent)({
        projectId,
        nodeKey,
        eventType: 'review_requested',
      });
      if (scopeRef.current !== scopeAtStart) return;
      setNoticeMsg('已通知 IPD 智能体执行预审，请等待预审结论与问题清单回写。');
    } catch (err) {
      if (scopeRef.current !== scopeAtStart) return;
      setErrorMsg(errorText(err, '触发 IPD 智能体预审失败，请稍后重试。'));
    } finally {
      if (scopeRef.current === scopeAtStart) setRequestingAgent(false);
    }
  };

  const handleRunPrereview = async () => {
    if (runningPrereview || nodeCompleted || isReadonly) return;
    const scopeAtStart = `${projectId}::${nodeKey}`;
    setRunningPrereview(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const req = { project_code: projectId, stage_code: nodeKey, run_mode: 'deterministic_audit' as const };
      const res = apiRef.current?.runPrereview ? await apiRef.current.runPrereview(req) : await prereviewClient.runPrereview(req);
      if (scopeRef.current !== scopeAtStart) return;
      setLatestRun(res.run);
      setNoticeMsg(`AI 预审已完成，得分 ${res.run.readiness_score} 分。`);
    } catch (err) {
      if (scopeRef.current !== scopeAtStart) return;
      setErrorMsg(errorText(err, '执行 AI 预审失败，请稍后重试。'));
    } finally {
      if (scopeRef.current === scopeAtStart) setRunningPrereview(false);
    }
  };

  const handleAddRoleReviewer = (roleKey: string, item: IpdEmployeeDirectoryItem) => {
    const candidate: IpdRoleReviewerRef = {
      userId: item.userId ? String(item.userId).trim() : null,
      memberId: null,
      displayName: item.name.trim(),
    };
    if (!candidate.displayName) return;
    setRoleRows((prev) =>
      prev.map((row) => {
        if (row.roleKey !== roleKey) return row;
        if (row.reviewers.some((r) => reviewerDedupKey(r) === reviewerDedupKey(candidate))) return row;
        return { ...row, reviewers: [...row.reviewers, candidate] };
      }),
    );
  };

  const handleRemoveRoleReviewer = (roleKey: string, target: IpdRoleReviewerRef) => {
    const key = reviewerDedupKey(target);
    setRoleRows((prev) =>
      prev.map((row) =>
        row.roleKey === roleKey
          ? { ...row, reviewers: row.reviewers.filter((r) => reviewerDedupKey(r) !== key) }
          : row,
      ),
    );
  };

  const handleRoleDecisionChange = (roleKey: string, decision: IpdRoleAssessmentDecision) => {
    setRoleRows((prev) => prev.map((row) => (row.roleKey === roleKey ? { ...row, decision } : row)));
  };

  const handleStartFormalReview = async () => {
    if (
      startingReview ||
      nodeCompleted ||
      isReadonly ||
      roundPending ||
      !canSubmitStep3 ||
      typeof currentLockVersion !== 'number' ||
      !Number.isInteger(currentLockVersion) ||
      currentLockVersion <= 0
    ) {
      return;
    }
    const scopeAtStart = `${projectId}::${nodeKey}`;
    setStartingReview(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const roleAssessments = roleRows.map((row) => ({
        roleKey: row.roleKey,
        roleName: row.roleName,
        reviewerIds: row.reviewers.map((r) => r.userId).filter((id): id is string => Boolean(id)),
        reviewers: row.reviewers.map((r) => ({
          userId: r.userId,
          memberId: r.memberId,
          displayName: r.displayName,
        })),
        decision: row.decision,
      }));
      const trimmedTodos = reviewTodosText.trim();
      const res = await (apiRef.current?.startFormalReview ?? startIpdFormalReview)({
        projectId,
        nodeKey,
        expectedLockVersion: currentLockVersion,
        roleAssessments,
        overallDecision,
        ...(trimmedTodos ? { reviewTodos: trimmedTodos } : {}),
      });
      if (scopeRef.current !== scopeAtStart) return;
      setCurrentLockVersion(res.nodeLockVersion);
      setMaxRoundNo((prev) => Math.max(prev, res.roundNo));

      if (overallDecision === 'fail' || res.reviewStepStatus === 'prereview') {
        const savedTodos = res.reviewTodos ?? parseTodoLines(trimmedTodos);
        setRetainedTodos(savedTodos);
        setLastReceipt(null);
        setActiveStep('prereview');
        setNoticeMsg(`第 ${res.roundNo} 轮正式评审结论为「不通过」，已自动回退至「2. 实时预审」并留存评审待办。`);
        await onNodeChanged?.();
        return;
      }

      setLastReceipt(res.notifications);
      const seq = ++roundReqSeqRef.current;
      const detail = await (apiRef.current?.getFormalReview ?? fetchIpdFormalReview)({ roundId: res.roundId });
      if (scopeRef.current !== scopeAtStart || roundReqSeqRef.current !== seq) return;
      if (detail.projectId === projectId && detail.nodeKey === nodeKey) {
        setReviewRound(detail);
      }
      setActiveStep('signoff');
      setNoticeMsg(`第 ${res.roundNo} 轮正式评审已发起，已转入「4. 审核人会签」（已发送 ${res.notifications.sent} · 排队 ${res.notifications.queued} · 失败 ${res.notifications.failed}）。`);
      await onNodeChanged?.();
    } catch (err) {
      if (scopeRef.current !== scopeAtStart) return;
      setErrorMsg(errorText(err, '发起正式评审失败，请检查预审状态与审核人权限。'));
    } finally {
      if (scopeRef.current === scopeAtStart) setStartingReview(false);
    }
  };

  const handleSelectRoundNo = async (roundNo: number) => {
    if (loadingRound) return;
    const scopeAtStart = `${projectId}::${nodeKey}`;
    const seq = ++roundReqSeqRef.current;
    setLoadingRound(true);
    setErrorMsg(null);
    try {
      const detail = await (apiRef.current?.getFormalReview ?? fetchIpdFormalReview)({ projectId, nodeKey, roundNo });
      if (scopeRef.current !== scopeAtStart || roundReqSeqRef.current !== seq) return;
      if (detail.projectId !== projectId || detail.nodeKey !== nodeKey || detail.roundNo !== roundNo) return;
      setReviewRound(detail);
    } catch (err) {
      if (scopeRef.current !== scopeAtStart || roundReqSeqRef.current !== seq) return;
      setErrorMsg(errorText(err, `加载第 ${roundNo} 轮评审记录失败。`));
    } finally {
      if (scopeRef.current === scopeAtStart && roundReqSeqRef.current === seq) {
        setLoadingRound(false);
      }
    }
  };

  const handleSignoffSubmitted = async (result: SubmitFormalReviewResult) => {
    const scopeAtStart = `${projectId}::${nodeKey}`;
    const roundIdAtStart = scopedReviewRound?.roundId;
    if (scopeRef.current !== scopeAtStart) return;
    setCurrentLockVersion(result.nodeLockVersion);
    if (roundIdAtStart) {
      const seq = ++roundReqSeqRef.current;
      const refreshed = await (apiRef.current?.getFormalReview ?? fetchIpdFormalReview)({ roundId: roundIdAtStart });
      if (scopeRef.current !== scopeAtStart || roundReqSeqRef.current !== seq) return;
      if (
        refreshed.projectId !== projectId ||
        refreshed.nodeKey !== nodeKey ||
        (refreshed.roundId && refreshed.roundId !== roundIdAtStart)
      ) {
        return;
      }
      setReviewRound(refreshed);
      if (result.report || refreshed.report) setActiveStep('summary');
    }
    if (scopeRef.current !== scopeAtStart) return;
    await onNodeChanged?.();
  };

  const steps: StageStep[] = useMemo(() => {
    const step1Done = (drawerData?.deliverables ?? []).some((d) => (d.attachments?.length ?? 0) > 0 || Boolean(d.contentMarkdown));
    const hasPrereviewResult = Boolean(latestReviewFinding || latestRun);
    return [
      { id: 'deliverables', label: '1. 交付件', status: activeStep === 'deliverables' ? 'current' : step1Done ? 'completed' : 'upcoming' },
      { id: 'prereview', label: '2. 实时预审', status: activeStep === 'prereview' ? 'current' : hasPrereviewResult ? (hasPrereviewRisk ? 'failed' : 'completed') : 'upcoming' },
      { id: 'start', label: '3. 发起正式评审', status: activeStep === 'start' ? 'current' : scopedReviewRound ? 'completed' : 'upcoming' },
      { id: 'signoff', label: '4. 审核人会签', status: activeStep === 'signoff' ? 'current' : scopedReviewRound?.status === 'passed' ? 'completed' : scopedReviewRound?.status === 'returned' ? 'failed' : 'upcoming' },
      { id: 'summary', label: '5. 汇总与复审', status: activeStep === 'summary' ? 'current' : scopedReviewRound?.status === 'passed' ? 'completed' : scopedReviewRound?.status === 'returned' ? 'failed' : 'upcoming' },
    ];
  }, [activeStep, drawerData, latestReviewFinding, latestRun, hasPrereviewRisk, scopedReviewRound]);

  const stageLabel = AI_PREREVIEW_STAGE_LABELS[nodeKey] ?? nodeName;

  return (
    <section style={sectionCardStyle} data-testid="formal-review-5step-panel" data-review-node-key={nodeKey}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <strong style={{ fontSize: '13px', color: IPD_TOKENS.textPrimary }}>正式评审 5 步闭环 · {stageLabel}</strong>
          {nodeCompleted && <StatusPill tone="ok">节点已完成（只读）</StatusPill>}
          {!nodeCompleted && scopedReviewRound && (
            <StatusPill tone={scopedReviewRound.status === 'passed' ? 'ok' : scopedReviewRound.status === 'returned' ? 'danger' : 'warn'}>
              第 {scopedReviewRound.roundNo} 轮 · {scopedReviewRound.status === 'passed' ? '已通过' : scopedReviewRound.status === 'returned' ? '已退回' : '会签中'}
            </StatusPill>
          )}
        </div>
      </div>

      <StageStepper aria-label="正式评审5步流程" steps={steps} currentStepId={activeStep} onSelectStep={(stepId) => setActiveStep(stepId as FormalReviewStepId)} />

      {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}
      {noticeMsg && (
        <div role="status" data-testid="formal-review-flow-notice" style={{ ...subtleCardStyle, padding: '8px 10px', fontSize: '12px', color: IPD_TOKENS.okText }}>
          {noticeMsg}
        </div>
      )}
      {loadingInit && !drawerData && !scopedReviewRound && (
        <div style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>正在加载正式评审闭环数据…</div>
      )}

      <FormalReviewFlowStepBody
        activeStep={activeStep}
        projectId={projectId}
        deliverables={drawerData?.deliverables ?? []}
        step1Readonly={step1Readonly}
        savingDeliverableKey={savingDeliverableKey}
        latestReviewFinding={latestReviewFinding}
        latestRun={latestRun}
        hasPrereviewRisk={hasPrereviewRisk}
        riskFindings={riskFindings}
        retainedTodos={retainedTodos}
        requestingAgent={requestingAgent}
        runningPrereview={runningPrereview}
        nodeCompleted={nodeCompleted}
        roundPending={roundPending}
        isReadonly={isReadonly}
        roleRows={roleRows}
        selectableReviewers={selectableReviewers}
        overallDecision={overallDecision}
        reviewTodosText={reviewTodosText}
        uniqueReviewerCount={uniqueReviewerIds.size}
        canSubmitStep3={canSubmitStep3}
        startingReview={startingReview}
        lastReceipt={lastReceipt}
        scopedReviewRound={scopedReviewRound}
        maxRoundNo={maxRoundNo}
        reviewerNameMap={reviewerNameMap}
        loadingRound={loadingRound}
        onSelectStep={setActiveStep}
        onUploadDeliverable={(item, file) => void handleUploadDeliverable(item, file)}
        onDeleteAttachment={(item, attId) => void mutateDeliverable(item, { deleteAttachmentId: attId }, '附件已删除。')}
        onVerifyDeliverable={(item, status) =>
          void mutateDeliverable(item, { status }, status === 'verified' ? '交付件已核验通过。' : '交付件已退回。')
        }
        onDownloadError={setErrorMsg}
        onRequestAgentPrereview={() => void handleRequestAgentPrereview()}
        onRefresh={() => void loadAll()}
        onRunPrereview={() => void handleRunPrereview()}
        onAddRoleReviewer={handleAddRoleReviewer}
        onRemoveRoleReviewer={handleRemoveRoleReviewer}
        onRoleDecisionChange={handleRoleDecisionChange}
        onOverallDecisionChange={setOverallDecision}
        onReviewTodosChange={setReviewTodosText}
        onStartFormalReview={() => void handleStartFormalReview()}
        onSubmitVote={apiRef.current?.submitFormalReview ?? submitIpdFormalReview}
        onSignoffSubmitted={handleSignoffSubmitted}
        onSelectRoundNo={handleSelectRoundNo}
      />
    </section>
  );
}
