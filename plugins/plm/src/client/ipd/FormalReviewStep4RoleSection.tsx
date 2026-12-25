import React, { useEffect, useState } from 'react';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { CheckCircle2, Users } from 'lucide-react';
import { formatReviewerConflict } from '../../shared/ipd/reviewRoles';
import type {
  IpdFormalReviewOverallDecision,
  IpdReviewerConflictDisclosure,
  IpdReviewTodoItem,
  IpdRoleAssessment,
  IpdRoleAssessmentDecision,
} from './ipdClientTypes.js';
import { cardSurfaceStyle, IPD_TOKENS, subtleCardStyle } from './ipdStyles.js';

const ROLE_DECISION_META: Record<
  IpdRoleAssessmentDecision,
  { label: string; tone: 'quiet' | 'ok' | 'danger' }
> = {
  pending: { label: '待表决', tone: 'quiet' },
  yes: { label: '√ 是', tone: 'ok' },
  no: { label: '× 否', tone: 'danger' },
};

/** Neutral record of reviewers who also hold another duty in the round. Never blocks an action. */
export function ReviewerConflictNotice({ items }: { items?: ReadonlyArray<IpdReviewerConflictDisclosure> }) {
  if (!items?.length) return null;
  return (
    <div
      role="note"
      data-testid="formal-review-conflict-notice"
      style={{ ...subtleCardStyle, padding: '8px 12px', fontSize: '12px', color: IPD_TOKENS.textSecondary, overflowWrap: 'anywhere' }}
    >
      兼任留痕：{items.map(formatReviewerConflict).join('、')}
    </div>
  );
}

/** Opinions of every reviewer in a role, visible to anyone who can open the round. */
export function RoleOpinions({ role, reviewerNameMap, testId, showRole = false }: {
  role: IpdRoleAssessment;
  reviewerNameMap?: ReadonlyMap<string, string>;
  testId: string;
  showRole?: boolean;
}) {
  const votes = (role.votes ?? []).filter((v) => v.opinion);
  if (!votes.length) return null;
  return (
    <div
      data-testid={testId}
      style={{
        display: 'flex', flexDirection: 'column', gap: '4px', flex: '1 1 100%', minWidth: 0,
        fontSize: '12px', color: IPD_TOKENS.textSecondary, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
      }}
    >
      {votes.map((v) => (
        <div key={v.reviewerUserId}>
          {showRole ? `${role.roleName} · ` : ''}
          {reviewerNameMap?.get(v.reviewerUserId) || v.displayName || '评审人'}：{v.opinion}
        </div>
      ))}
    </div>
  );
}

export interface FormalReviewStep4RoleSectionProps {
  roundKey: string;
  roleAssessments: ReadonlyArray<IpdRoleAssessment>;
  initialOverallDecision?: IpdFormalReviewOverallDecision | null;
  initialReviewTodos?: ReadonlyArray<IpdReviewTodoItem>;
  roundPending: boolean;
  canConclude: boolean;
  requireFullRoleSignoffWithoutReject?: boolean;
  readonly?: boolean;
  busy?: boolean;
  reviewerNameMap?: ReadonlyMap<string, string>;
  onSubmitRoleVote: (roleKey: string, decision: 'yes' | 'no', opinion?: string) => Promise<void> | void;
  onSubmitConclusion: (
    overallDecision: IpdFormalReviewOverallDecision,
    reviewTodosText: string,
  ) => Promise<void> | void;
}

export function FormalReviewStep4RoleSection({
  roundKey,
  roleAssessments,
  initialOverallDecision = null,
  initialReviewTodos = [],
  roundPending,
  canConclude,
  requireFullRoleSignoffWithoutReject = true,
  readonly = false,
  busy = false,
  reviewerNameMap,
  onSubmitRoleVote,
  onSubmitConclusion,
}: FormalReviewStep4RoleSectionProps) {
  const [overallDecision, setOverallDecision] = useState<IpdFormalReviewOverallDecision | null>(
    initialOverallDecision ?? null,
  );
  const [reviewTodosText, setReviewTodosText] = useState(() =>
    initialReviewTodos.map((t) => t.text).join('\n'),
  );

  useEffect(() => {
    setOverallDecision(initialOverallDecision ?? null);
    setReviewTodosText(initialReviewTodos.map((t) => t.text).join('\n'));
  }, [roundKey, initialOverallDecision, initialReviewTodos]);

  // Reloading the same round keeps unsent text in the other roles.
  const [opinionDrafts, setOpinionDrafts] = useState<Record<string, string>>({});
  useEffect(() => setOpinionDrafts({}), [roundKey]);

  const conclusionDisabled = !roundPending || !canConclude || readonly || busy;
  const pendingRoleCount = roleAssessments.filter((r) => (r.decision ?? 'pending') === 'pending').length;
  const rejectedRoleCount = roleAssessments.filter((r) => r.decision === 'no').length;
  const strictSignoffBlocked =
    requireFullRoleSignoffWithoutReject &&
    roleAssessments.length > 0 &&
    (pendingRoleCount > 0 || rejectedRoleCount > 0);
  const passDisabled = conclusionDisabled || strictSignoffBlocked;
  const strictSignoffHint = strictSignoffBlocked
    ? pendingRoleCount > 0 && rejectedRoleCount > 0
      ? `尚有 ${pendingRoleCount} 个角色待表决且存在 ${rejectedRoleCount} 个不同意角色，全员表决同意后方可提交通过`
      : rejectedRoleCount > 0
        ? `存在 ${rejectedRoleCount} 个不同意角色，全员表决同意后方可提交通过`
        : `尚有 ${pendingRoleCount} 个角色待表决，全员表决同意后方可提交通过`
    : null;

  useEffect(() => {
    if (strictSignoffBlocked && overallDecision === 'pass') {
      setOverallDecision(null);
    }
  }, [strictSignoffBlocked, overallDecision]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div
        style={{
          ...subtleCardStyle,
          padding: '8px 12px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          flexWrap: 'wrap',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 600 }}>
          <Users size={13} aria-hidden="true" />
          角色会签表决（仅限对应角色本人表决，默认待表决）
        </span>
        <span style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>
          已表决 {roleAssessments.filter((r) => r.decision !== 'pending').length}/{roleAssessments.length} 个角色
        </span>
      </div>

      <div data-testid="step4-role-signoff-list" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        {roleAssessments.map((role) => {
          const decisionMeta = ROLE_DECISION_META[role.decision ?? 'pending'] ?? ROLE_DECISION_META.pending;
          const myVote = role.votes?.find((v) => v.mine);
          const isMine = role.mine === true || Boolean(myVote);
          const myDecision: IpdRoleAssessmentDecision = myVote?.decision ?? (isMine ? role.decision ?? 'pending' : 'pending');
          const canVote = isMine && roundPending && !readonly;
          const savedOpinion = myVote?.opinion ?? '';
          const opinion = opinionDrafts[role.roleKey] ?? savedOpinion;
          const vote = (decision: 'yes' | 'no') => {
            const text = opinion.trim();
            // An empty text is only sent to clear a saved opinion.
            void (text || savedOpinion
              ? onSubmitRoleVote(role.roleKey, decision, text)
              : onSubmitRoleVote(role.roleKey, decision));
          };

          return (
            <div
              key={role.roleKey}
              data-testid={`step4-role-row-${role.roleKey}`}
              data-readonly-reviewer={isMine ? 'false' : 'true'}
              style={{
                ...cardSurfaceStyle,
                padding: '8px 10px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', flex: 1, minWidth: '180px' }}>
                <span style={{ fontSize: '12.5px', fontWeight: 600, color: IPD_TOKENS.textPrimary, minWidth: '84px' }}>
                  {role.roleName}
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                  {role.reviewers.length === 0 ? (
                    <StatusPill tone="quiet">未指定评审人</StatusPill>
                  ) : (
                    role.reviewers.map((rev) => {
                      const uid = rev.userId ?? '';
                      const vote = role.votes?.find((v) => uid && v.reviewerUserId === uid);
                      const label = (uid && reviewerNameMap?.get(uid)) || rev.displayName || uid;
                      const voteMeta = ROLE_DECISION_META[vote?.decision ?? 'pending'] ?? ROLE_DECISION_META.pending;
                      return (
                        <span
                          key={uid || rev.memberId || rev.displayName}
                          style={{
                            ...subtleCardStyle,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            padding: '2px 7px',
                            fontSize: '12px',
                          }}
                        >
                          <span>{label}</span>
                          {vote?.mine ? (
                            <StatusPill tone="info">本人</StatusPill>
                          ) : (
                            <StatusPill tone="quiet">仅查看</StatusPill>
                          )}
                          <StatusPill tone={voteMeta.tone}>{voteMeta.label}</StatusPill>
                        </span>
                      );
                    })
                  )}
                </div>
              </div>

              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                <span data-testid={`step4-role-status-${role.roleKey}`}>
                  <StatusPill tone={decisionMeta.tone}>{decisionMeta.label}</StatusPill>
                </span>
                {canVote && (
                  <div
                    role="group"
                    aria-label={`${role.roleName}本人表决`}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                  >
                    <Button
                      size="sm"
                      variant={myDecision === 'yes' ? 'default' : 'outline'}
                      aria-pressed={myDecision === 'yes'}
                      disabled={busy}
                      data-testid={`step4-role-yes-${role.roleKey}`}
                      onClick={() => vote('yes')}
                    >
                      <span>√ 是</span>
                    </Button>
                    <Button
                      size="sm"
                      variant={myDecision === 'no' ? 'destructive' : 'outline'}
                      aria-pressed={myDecision === 'no'}
                      disabled={busy}
                      data-testid={`step4-role-no-${role.roleKey}`}
                      onClick={() => vote('no')}
                    >
                      <span>× 否</span>
                    </Button>
                  </div>
                )}
              </div>

              <RoleOpinions
                role={role}
                reviewerNameMap={reviewerNameMap}
                testId={`step4-role-opinions-${role.roleKey}`}
              />
              {canVote && (
                <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: '1 1 100%', minWidth: 0 }}>
                  <span style={{ fontSize: '12px', color: IPD_TOKENS.textSecondary }}>
                    评审意见（选填，随表决一并提交，本轮结束前可修改）
                  </span>
                  <textarea
                    aria-label={`${role.roleName}评审意见`}
                    data-testid={`step4-role-opinion-${role.roleKey}`}
                    rows={2}
                    maxLength={2000}
                    disabled={busy}
                    value={opinion}
                    onChange={(e) => {
                      const text = e.target.value;
                      setOpinionDrafts((prev) => ({ ...prev, [role.roleKey]: text }));
                    }}
                    placeholder="填写评审意见，再点击「√ 是」或「× 否」提交"
                    style={{
                      width: '100%',
                      padding: '7px 9px',
                      border: `1px solid ${IPD_TOKENS.border}`,
                      borderRadius: IPD_TOKENS.radius,
                      backgroundColor: IPD_TOKENS.surface,
                      color: IPD_TOKENS.textPrimary,
                      fontSize: '12px',
                      fontFamily: 'inherit',
                      resize: 'vertical',
                      boxSizing: 'border-box',
                    }}
                  />
                </label>
              )}
            </div>
          );
        })}
      </div>

      {/* Overall decision & Review Todos */}
      <div
        data-testid="step4-overall-conclusion-section"
        style={{ ...cardSurfaceStyle, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '8px' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '12.5px', fontWeight: 600, color: IPD_TOKENS.textPrimary }}>评审结论</span>
          <div role="radiogroup" aria-label="评审结论" style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <Button
              size="sm"
              role="radio"
              aria-checked={overallDecision === 'pass'}
              variant={overallDecision === 'pass' ? 'default' : 'outline'}
              disabled={passDisabled}
              data-testid="step4-overall-pass"
              onClick={() => setOverallDecision('pass')}
            >
              通过（进入第 5 步自动归档决议）
            </Button>
            <Button
              size="sm"
              role="radio"
              aria-checked={overallDecision === 'fail'}
              variant={overallDecision === 'fail' ? 'destructive' : 'outline'}
              disabled={conclusionDisabled}
              data-testid="step4-overall-fail"
              onClick={() => setOverallDecision('fail')}
            >
              不通过（携带待办退回第 2 步实时预审）
            </Button>
          </div>
          {roundPending && canConclude && !readonly && strictSignoffHint && (
            <span
              role="status"
              data-testid="step4-strict-signoff-hint"
              style={{ fontSize: '12px', color: IPD_TOKENS.textSecondary }}
            >
              {strictSignoffHint}
            </span>
          )}
        </div>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <span style={{ fontSize: '12px', fontWeight: 600, color: IPD_TOKENS.textPrimary }}>评审待办</span>
          <textarea
            aria-label="评审待办"
            data-testid="step4-review-todos"
            rows={3}
            disabled={conclusionDisabled}
            value={reviewTodosText}
            onChange={(e) => setReviewTodosText(e.target.value)}
            placeholder="每行一条待整改或跟进事项；若选择「不通过」，提交后将携带待办自动退回至「2. 实时预审」并留存展示。"
            style={{
              width: '100%',
              padding: '7px 9px',
              border: `1px solid ${IPD_TOKENS.border}`,
              borderRadius: IPD_TOKENS.radius,
              backgroundColor: IPD_TOKENS.surface,
              color: IPD_TOKENS.textPrimary,
              fontSize: '12px',
              resize: 'vertical',
              boxSizing: 'border-box',
            }}
          />
        </label>

        {roundPending && canConclude && !readonly && (
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button
              size="sm"
              variant={overallDecision === 'fail' ? 'destructive' : 'default'}
              disabled={busy || !overallDecision || (overallDecision === 'pass' && strictSignoffBlocked)}
              data-testid="step4-submit-conclusion"
              onClick={() => {
                if (overallDecision) void onSubmitConclusion(overallDecision, reviewTodosText);
              }}
            >
              <CheckCircle2 size={12} aria-hidden="true" />
              {busy
                ? '提交中…'
                : overallDecision === 'fail'
                  ? '确认不通过并退回预审'
                  : overallDecision === 'pass'
                    ? '确认通过并归档决议'
                    : '提交评审结论'}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
