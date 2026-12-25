import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { CheckCircle2, RotateCcw, ShieldAlert } from 'lucide-react';
import {
  AI_PREREVIEW_STAGE_LABELS,
  AI_PREREVIEW_VERDICT_LABELS,
  type AiPrereviewStageCode,
  type AiPrereviewVerdict,
} from '../../shared/ai-prereview/index';
import { errorText } from '../api/feedback';
import { FormalReviewStep4RoleSection, ReviewerConflictNotice, RoleOpinions } from './FormalReviewStep4RoleSection';
import type {
  FormalReviewDetailResponse,
  FormalReviewItemRecord,
  FormalReviewItemVerdict,
  FormalReviewRoundStatus,
  FormalReviewVerdict,
  IpdFormalReviewOverallDecision,
  SubmitFormalReviewInput,
  SubmitFormalReviewResult,
} from './ipdClientTypes.js';
import { submitIpdFormalReview } from './ipdEngineApi.js';
import { cardSurfaceStyle, IPD_TOKENS, subtleCardStyle } from './ipdStyles.js';

export const FORMAL_REVIEW_VERDICT_OPTIONS: ReadonlyArray<{
  value: FormalReviewVerdict;
  label: string;
}> = [
  { value: 'pass', label: '通过' },
  { value: 'conditional', label: '有条件通过' },
  { value: 'fail', label: '不通过' },
  { value: 'na', label: '不适用' },
];

export const FORMAL_REVIEW_VERDICT_META: Record<
  FormalReviewItemVerdict,
  { label: string; tone: 'quiet' | 'ok' | 'warn' | 'danger' }
> = {
  pending: { label: '待会签', tone: 'quiet' },
  pass: { label: '通过', tone: 'ok' },
  conditional: { label: '有条件通过', tone: 'warn' },
  fail: { label: '不通过', tone: 'danger' },
  na: { label: '不适用', tone: 'quiet' },
};

const ROUND_STATUS_META: Record<
  FormalReviewRoundStatus,
  { label: string; tone: 'warn' | 'ok' | 'danger' }
> = {
  pending: { label: '会签中', tone: 'warn' },
  passed: { label: '评审通过', tone: 'ok' },
  returned: { label: '已退回', tone: 'danger' },
};

/**
 * Multi-reviewer aggregation for a single criterion using veto-first semantics:
 * any 'pending' => 'pending'; else 'fail' > 'conditional' > 'pass' > 'na'.
 */
export function aggregateCriterionVerdict(
  items: ReadonlyArray<Pick<FormalReviewItemRecord, 'verdict'>>,
): FormalReviewItemVerdict {
  if (!items.length) return 'pending';
  if (items.some((item) => item.verdict === 'pending')) return 'pending';
  if (items.some((item) => item.verdict === 'fail')) return 'fail';
  if (items.some((item) => item.verdict === 'conditional')) return 'conditional';
  if (items.some((item) => item.verdict === 'pass')) return 'pass';
  return 'na';
}

export interface FormalReviewSignoffPanelProps {
  review: FormalReviewDetailResponse;
  mode?: 'signoff' | 'summary' | 'full';
  maxRoundNo?: number;
  reviewerNameMap?: ReadonlyMap<string, string>;
  readonly?: boolean;
  onSubmitVote?: (input: SubmitFormalReviewInput) => Promise<SubmitFormalReviewResult>;
  onSubmitted?: (result: SubmitFormalReviewResult) => Promise<void> | void;
  onSelectRoundNo?: (roundNo: number) => Promise<void> | void;
  onStartNextRound?: () => void;
  loadingRound?: boolean;
}

export function FormalReviewSignoffPanel({
  review,
  mode = 'full',
  maxRoundNo,
  reviewerNameMap,
  readonly = false,
  onSubmitVote = submitIpdFormalReview,
  onSubmitted,
  onSelectRoundNo,
  onStartNextRound,
  loadingRound = false,
}: FormalReviewSignoffPanelProps) {
  const [verdictDrafts, setVerdictDrafts] = useState<Record<string, FormalReviewVerdict>>({});
  const [opinionDrafts, setOpinionDrafts] = useState<Record<string, string>>({});
  const [submittingKey, setSubmittingKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const activeRoundKeyRef = useRef(
    `${review.projectId}::${review.nodeKey}::${review.roundId}::${review.roundNo}`,
  );
  activeRoundKeyRef.current = `${review.projectId}::${review.nodeKey}::${review.roundId}::${review.roundNo}`;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setVerdictDrafts({});
    setOpinionDrafts({});
    setSubmittingKey(null);
    setErrorMsg(null);
    setNoticeMsg(null);
  }, [review.projectId, review.nodeKey, review.roundId, review.roundNo]);

  const effectiveMaxRound = Math.max(maxRoundNo ?? review.roundNo, review.roundNo);
  const roundNumbers = useMemo(
    () => Array.from({ length: effectiveMaxRound }, (_, idx) => idx + 1),
    [effectiveMaxRound],
  );

  const totalVotes = review.items.length;
  const completedVotes = review.items.filter((item) => item.verdict !== 'pending').length;
  const myPendingCount = review.items.filter(
    (item) => item.mine && item.verdict === 'pending',
  ).length;

  const nodeLabel =
    AI_PREREVIEW_STAGE_LABELS[review.nodeKey as AiPrereviewStageCode] ?? review.nodeKey;
  const roundStatus =
    review.status !== 'not_started'
      ? (ROUND_STATUS_META[review.status] ?? ROUND_STATUS_META.pending)
      : ROUND_STATUS_META.pending;
  const prereviewVerdict =
    AI_PREREVIEW_VERDICT_LABELS[review.snapshot?.prereview?.verdict as AiPrereviewVerdict] ??
    review.snapshot?.prereview?.verdict ??
    '待核验';

  const handleSubmit = async (item: FormalReviewItemRecord) => {
    if (
      !item.mine ||
      review.status !== 'pending' ||
      item.verdict !== 'pending' ||
      submittingKey ||
      loadingRound
    ) {
      return;
    }
    const verdict = verdictDrafts[item.itemKey] ?? 'pass';
    const opinion = (opinionDrafts[item.itemKey] ?? '').trim();
    const roundKeyAtStart = `${review.projectId}::${review.nodeKey}::${review.roundId}::${review.roundNo}`;
    setSubmittingKey(item.itemKey);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const result = await onSubmitVote({
        projectId: review.projectId,
        nodeKey: review.nodeKey,
        roundNo: review.roundNo,
        itemKey: item.itemKey,
        verdict,
        opinion,
      });
      if (!mountedRef.current || activeRoundKeyRef.current !== roundKeyAtStart) {
        return;
      }
      setNoticeMsg(
        result.report
          ? result.report.passed
            ? '会签已提交，本轮正式评审已通过，节点已自动置为已完成。'
            : '会签已提交，本轮正式评审已汇总并退回。'
          : '会签意见已提交。',
      );
      await onSubmitted?.(result);
    } catch (err) {
      if (mountedRef.current && activeRoundKeyRef.current === roundKeyAtStart) {
        setErrorMsg(errorText(err, '提交会签失败，请刷新后重试。'));
      }
    } finally {
      if (mountedRef.current && activeRoundKeyRef.current === roundKeyAtStart) {
        setSubmittingKey(null);
      }
    }
  };

  const handleRoleVote = async (roleKey: string, decision: 'yes' | 'no', opinion?: string) => {
    if (review.status !== 'pending' || readonly || submittingKey || loadingRound) return;
    const roundKeyAtStart = `${review.projectId}::${review.nodeKey}::${review.roundId}::${review.roundNo}`;
    setSubmittingKey(`role:${roleKey}`);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const result = await onSubmitVote({
        projectId: review.projectId,
        nodeKey: review.nodeKey,
        roundNo: review.roundNo,
        roleKey,
        decision,
        ...(opinion !== undefined && { opinion }),
      });
      if (!mountedRef.current || activeRoundKeyRef.current !== roundKeyAtStart) return;
      setNoticeMsg(`已提交本人表决：${decision === 'yes' ? '√ 是' : '× 否'}。`);
      await onSubmitted?.(result);
    } catch (err) {
      if (mountedRef.current && activeRoundKeyRef.current === roundKeyAtStart) {
        setErrorMsg(errorText(err, '提交角色表决失败，请刷新后重试。'));
      }
    } finally {
      if (mountedRef.current && activeRoundKeyRef.current === roundKeyAtStart) setSubmittingKey(null);
    }
  };

  const handleSubmitConclusion = async (overallDecision: IpdFormalReviewOverallDecision, reviewTodosText: string) => {
    if (review.status !== 'pending' || readonly || submittingKey || loadingRound) return;
    const roundKeyAtStart = `${review.projectId}::${review.nodeKey}::${review.roundId}::${review.roundNo}`;
    setSubmittingKey('conclusion');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const trimmedTodos = reviewTodosText.trim();
      const result = await onSubmitVote({
        projectId: review.projectId,
        nodeKey: review.nodeKey,
        roundNo: review.roundNo,
        overallDecision,
        ...(trimmedTodos ? { reviewTodos: trimmedTodos } : {}),
      });
      if (!mountedRef.current || activeRoundKeyRef.current !== roundKeyAtStart) return;
      setNoticeMsg(
        overallDecision === 'pass'
          ? '正式评审已通过，决议已自动归档并置节点为已完成。'
          : '正式评审结论为「不通过」，已携带待办退回至「2. 实时预审」。',
      );
      await onSubmitted?.(result);
    } catch (err) {
      if (mountedRef.current && activeRoundKeyRef.current === roundKeyAtStart) {
        setErrorMsg(errorText(err, '提交评审结论失败，请刷新后重试。'));
      }
    } finally {
      if (mountedRef.current && activeRoundKeyRef.current === roundKeyAtStart) setSubmittingKey(null);
    }
  };

  const roleAssessments = review.roleAssessments ?? review.snapshot?.roleAssessments ?? [];
  const hasRoleAssessments = roleAssessments.length > 0;
  const showSignoff = mode === 'signoff' || mode === 'full';
  const showSummary = mode === 'summary' || mode === 'full';

  return (
    <div data-testid="formal-review-signoff-panel" data-round-id={review.roundId} data-round-no={review.roundNo} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div style={{ ...subtleCardStyle, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <strong style={{ fontSize: '13px', color: IPD_TOKENS.textPrimary }}>
              {nodeLabel} · 第 {review.roundNo} 轮正式评审
            </strong>
            <StatusPill tone={roundStatus.tone}>{roundStatus.label}</StatusPill>
          </div>
          <span style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>
            {hasRoleAssessments
              ? `角色表决：${roleAssessments.filter((r) => r.decision !== 'pending').length}/${roleAssessments.length} 个角色`
              : `会签进度：${completedVotes}/${totalVotes} 人次${review.status === 'pending' && myPendingCount > 0 ? ` · 待本人会签 ${myPendingCount} 项` : ''}`}
          </span>
        </div>

        {review.snapshot?.prereview && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', fontSize: '12px', color: IPD_TOKENS.textSecondary }}>
            <span>预审快照：{prereviewVerdict} · {review.snapshot.prereview.score} 分</span>
            <span>否决项失败：{review.snapshot.prereview.vetoFailures}</span>
            <span>常规失败退回阈值：{review.snapshot.threshold} 项</span>
            <span>交付件快照：{review.snapshot.deliverables?.length ?? 0} 项</span>
          </div>
        )}

        {roundNumbers.length > 1 && onSelectRoundNo && (
          <div data-testid="formal-review-round-switcher" style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>历史轮次：</span>
            {roundNumbers.map((no) => (
              <Button key={no} size="sm" variant={no === review.roundNo ? 'default' : 'outline'} disabled={loadingRound || submittingKey !== null} data-testid={`formal-review-round-btn-${no}`} onClick={() => void onSelectRoundNo(no)}>
                第 {no} 轮
              </Button>
            ))}
          </div>
        )}
      </div>

      {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}
      {noticeMsg && (
        <div role="status" data-testid="formal-review-signoff-notice" style={{ ...subtleCardStyle, padding: '8px 10px', fontSize: '12px', color: IPD_TOKENS.okText }}>
          {noticeMsg}
        </div>
      )}

      <ReviewerConflictNotice items={review.snapshot?.conflictDisclosures} />

      {showSignoff && hasRoleAssessments && (
        <FormalReviewStep4RoleSection
          roundKey={`${review.projectId}::${review.nodeKey}::${review.roundId}::${review.roundNo}`}
          roleAssessments={roleAssessments}
          initialOverallDecision={review.overallDecision ?? review.snapshot?.overallDecision ?? null}
          initialReviewTodos={review.reviewTodos ?? review.snapshot?.reviewTodos ?? []}
          roundPending={review.status === 'pending'}
          canConclude={review.canConclude !== false}
          requireFullRoleSignoffWithoutReject={review.requireFullRoleSignoffWithoutReject !== false}
          readonly={readonly}
          busy={submittingKey !== null || loadingRound}
          reviewerNameMap={reviewerNameMap}
          onSubmitRoleVote={handleRoleVote}
          onSubmitConclusion={handleSubmitConclusion}
        />
      )}

      {showSignoff && !hasRoleAssessments && (
        <div data-testid="formal-review-criteria-list" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {(review.snapshot?.criteria ?? []).map((criterion) => {
            const votes = review.items.filter((item) => item.itemKey === criterion.itemKey);
            const aggregated = aggregateCriterionVerdict(votes);
            const aggMeta = FORMAL_REVIEW_VERDICT_META[aggregated];

            return (
              <div
                key={criterion.itemKey}
                data-testid={`formal-review-criterion-${criterion.itemKey}`}
                style={{
                  ...cardSurfaceStyle,
                  padding: '10px 12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '13px', fontWeight: 600, color: IPD_TOKENS.textPrimary }}>
                      {criterion.title}
                    </span>
                    <StatusPill tone={criterion.isVeto ? 'danger' : 'quiet'}>
                      {criterion.isVeto ? '一票否决' : '常规要素'}
                    </StatusPill>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {votes.length > 1 && (
                      <span style={{ fontSize: '11.5px', color: IPD_TOKENS.textMuted }}>
                        多人聚合（一票否决）
                      </span>
                    )}
                    <StatusPill
                      tone={aggMeta.tone}
                      data-testid={`formal-review-agg-${criterion.itemKey}`}
                    >
                      {aggMeta.label}
                    </StatusPill>
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {votes.map((vote) => {
                    const voteMeta = FORMAL_REVIEW_VERDICT_META[vote.verdict];
                    const reviewerLabel =
                      reviewerNameMap?.get(vote.reviewerUserId) ?? `审核人 #${vote.reviewerUserId}`;
                    const canSign =
                      vote.mine && review.status === 'pending' && vote.verdict === 'pending';
                    const selectedVerdict = verdictDrafts[vote.itemKey] ?? 'pass';
                    const opinionDraft = opinionDrafts[vote.itemKey] ?? '';

                    return (
                      <div
                        key={`${vote.itemKey}:${vote.reviewerUserId}`}
                        data-testid={`formal-review-vote-${vote.itemKey}-${vote.reviewerUserId}`}
                        data-readonly-reviewer={vote.mine ? 'false' : 'true'}
                        style={{
                          ...subtleCardStyle,
                          padding: '8px 10px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px',
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '8px',
                            flexWrap: 'wrap',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span style={{ fontSize: '12px', fontWeight: 500 }}>
                              {reviewerLabel}
                            </span>
                            {vote.mine ? (
                              <StatusPill tone="info">本人</StatusPill>
                            ) : (
                              <StatusPill tone="quiet">仅查看</StatusPill>
                            )}
                          </div>
                          <StatusPill tone={voteMeta.tone}>{voteMeta.label}</StatusPill>
                        </div>

                        {vote.opinion && (
                          <div style={{ fontSize: '12px', color: IPD_TOKENS.textSecondary }}>
                            意见：{vote.opinion}
                          </div>
                        )}

                        {canSign && (
                          <div
                            data-testid={`formal-review-editor-${vote.itemKey}`}
                            style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '4px' }}
                          >
                            <div
                              role="group"
                              aria-label={`${criterion.title} 会签结论`}
                              style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}
                            >
                              {FORMAL_REVIEW_VERDICT_OPTIONS.map((opt) => (
                                <Button
                                  key={opt.value}
                                  size="sm"
                                  variant={selectedVerdict === opt.value ? 'default' : 'outline'}
                                  aria-pressed={selectedVerdict === opt.value}
                                  data-testid={`formal-review-verdict-${vote.itemKey}-${opt.value}`}
                                  disabled={submittingKey !== null}
                                  onClick={() =>
                                    setVerdictDrafts((prev) => ({
                                      ...prev,
                                      [vote.itemKey]: opt.value,
                                    }))
                                  }
                                >
                                  {opt.label}
                                </Button>
                              ))}
                            </div>
                            <textarea
                              rows={2}
                              maxLength={2000}
                              aria-label={`${criterion.title} 会签意见`}
                              data-testid={`formal-review-opinion-${vote.itemKey}`}
                              placeholder="填写评审意见或整改建议（选填）"
                              value={opinionDraft}
                              disabled={submittingKey !== null}
                              onChange={(e) =>
                                setOpinionDrafts((prev) => ({
                                  ...prev,
                                  [vote.itemKey]: e.target.value,
                                }))
                              }
                              style={{
                                width: '100%',
                                padding: '6px 8px',
                                border: `1px solid ${IPD_TOKENS.border}`,
                                borderRadius: IPD_TOKENS.radius,
                                backgroundColor: IPD_TOKENS.surface,
                                color: IPD_TOKENS.textPrimary,
                                fontSize: '12px',
                                boxSizing: 'border-box',
                                fontFamily: 'inherit',
                              }}
                            />
                            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                              <Button
                                size="sm"
                                variant="default"
                                data-testid={`formal-review-submit-${vote.itemKey}`}
                                disabled={submittingKey !== null || loadingRound}
                                onClick={() => void handleSubmit(vote)}
                              >
                                {submittingKey === vote.itemKey ? '提交中…' : '提交会签'}
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showSummary && review.report && (
        <div data-testid="formal-review-summary-report" style={{ ...cardSurfaceStyle, padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {review.report.passed ? (
                <CheckCircle2 size={16} style={{ color: IPD_TOKENS.okText }} aria-hidden="true" />
              ) : (
                <ShieldAlert size={16} style={{ color: IPD_TOKENS.errText }} aria-hidden="true" />
              )}
              <strong style={{ fontSize: '13px', color: IPD_TOKENS.textPrimary }}>第 {review.roundNo} 轮汇总结论</strong>
              <StatusPill tone={review.report.passed ? 'ok' : 'danger'}>{review.report.passed ? '通过' : '退回整改'}</StatusPill>
            </div>
            {!review.report.passed && onStartNextRound && (
              <Button size="sm" variant="outline" data-testid="formal-review-next-round-btn" onClick={onStartNextRound}>
                <RotateCcw size={13} aria-hidden="true" />
                返回第 1 步发起下一轮
              </Button>
            )}
          </div>

          <div data-testid="formal-review-summary-banner" style={{ ...subtleCardStyle, padding: '8px 10px', fontSize: '12px', color: review.report.passed ? IPD_TOKENS.okText : IPD_TOKENS.errText }}>
            {review.report.passed
              ? `正式评审通过（否决项失败 0 项，常规项失败 ${review.report.regularFailures ?? 0} 项 < 阈值 ${review.report.threshold ?? 0} 项），节点已自动置为已完成。`
              : `本轮评审未通过（否决项失败 ${review.report.vetoFailures ?? 0} 项，常规项失败 ${review.report.regularFailures ?? 0} 项，退回阈值 ${review.report.threshold ?? 0} 项），请整改交付件后发起下一轮复审。`}
          </div>

          {(review.report.roleAssessments?.length ?? 0) > 0 && (
            <div data-testid="formal-review-report-roles" style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {review.report.roleAssessments!.map((role) => (
                <StatusPill key={role.roleKey} tone={role.decision === 'yes' ? 'ok' : role.decision === 'no' ? 'danger' : 'quiet'}>
                  {role.roleName}：{role.decision === 'yes' ? '√ 是' : role.decision === 'no' ? '× 否' : '待表决'}
                </StatusPill>
              ))}
              {review.report.roleAssessments!.map((role) => (
                <RoleOpinions
                  key={`opinion:${role.roleKey}`}
                  role={role}
                  showRole
                  reviewerNameMap={reviewerNameMap}
                  testId={`formal-review-report-opinions-${role.roleKey}`}
                />
              ))}
            </div>
          )}

          {(review.report.reviewTodos?.length ?? 0) > 0 && (
            <ul data-testid="formal-review-report-todos" style={{ margin: 0, paddingLeft: '18px', fontSize: '12px', color: IPD_TOKENS.textSecondary }}>
              {review.report.reviewTodos!.map((t, idx) => <li key={`${t.text}-${idx}`}>{t.text}</li>)}
            </ul>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {(review.report.elements ?? []).map((el) => {
              const meta = FORMAL_REVIEW_VERDICT_META[el.verdict];
              return (
                <div key={el.itemKey} data-testid={`formal-review-report-el-${el.itemKey}`} style={{ ...subtleCardStyle, padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span style={{ fontSize: '12.5px', fontWeight: 500 }}>{el.title}</span>
                      <StatusPill tone={el.isVeto ? 'danger' : 'quiet'}>{el.isVeto ? '一票否决' : '常规'}</StatusPill>
                    </div>
                    <StatusPill tone={meta.tone}>{meta.label}</StatusPill>
                  </div>
                  {el.opinions.length > 0 && (
                    <div style={{ fontSize: '12px', color: IPD_TOKENS.textSecondary }}>汇总意见：{el.opinions.join('；')}</div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {showSummary && !review.report && (
        <div data-testid="formal-review-summary-pending" style={{ ...subtleCardStyle, padding: '10px 12px', fontSize: '12px', color: IPD_TOKENS.textMuted }}>
          {hasRoleAssessments
            ? '本轮评审尚未提交整体评审结论，请在第 4 步完成角色会签并提交评审结论。'
            : `本轮会签尚未全部完成（已完成 ${completedVotes}/${totalVotes} 人次），全部审核人提交后将自动生成汇总结论。`}
        </div>
      )}
    </div>
  );
}
