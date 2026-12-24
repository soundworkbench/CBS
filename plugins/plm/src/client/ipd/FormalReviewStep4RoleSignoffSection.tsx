import React, { useEffect, useState } from 'react';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { Users } from 'lucide-react';
import type {
  FormalReviewDetailResponse,
  IpdFormalReviewOverallDecision,
  IpdRoleAssessment,
  IpdRoleVoteDecision,
} from './ipdClientTypes.js';
import { cardSurfaceStyle, IPD_TOKENS, subtleCardStyle } from './ipdStyles.js';

export interface FormalReviewStep4RoleSignoffSectionProps {
  review: FormalReviewDetailResponse;
  reviewerNameMap?: ReadonlyMap<string, string>;
  busy: boolean;
  submittingRoleKey: string | null;
  submittingConclusion: boolean;
  onVoteRole: (roleKey: string, decision: IpdRoleVoteDecision) => void;
  onSubmitConclusion: (overallDecision: IpdFormalReviewOverallDecision, reviewTodosText: string) => void;
}

function roleStatusMeta(decision: IpdRoleAssessment['decision']): { label: string; tone: 'quiet' | 'ok' | 'danger' } {
  if (decision === 'yes') return { label: '√ 是', tone: 'ok' };
  if (decision === 'no') return { label: '× 否', tone: 'danger' };
  return { label: '待表决', tone: 'quiet' };
}

function formatReviewerNames(
  role: IpdRoleAssessment,
  reviewerNameMap?: ReadonlyMap<string, string>,
): string[] {
  if (role.reviewers && role.reviewers.length > 0) {
    return role.reviewers.map((r) => r.displayName || (r.userId ? reviewerNameMap?.get(r.userId) ?? r.userId : '未命名'));
  }
  return (role.reviewerIds ?? []).map((uid) => reviewerNameMap?.get(uid) ?? `审核人 #${uid}`);
}

export function FormalReviewStep4RoleSignoffSection({
  review,
  reviewerNameMap,
  busy,
  submittingRoleKey,
  submittingConclusion,
  onVoteRole,
  onSubmitConclusion,
}: FormalReviewStep4RoleSignoffSectionProps) {
  const roleAssessments = review.roleAssessments ?? [];
  const [overallDecision, setOverallDecision] = useState<IpdFormalReviewOverallDecision>(
    review.overallDecision === 'fail' ? 'fail' : 'pass',
  );
  const [reviewTodosText, setReviewTodosText] = useState<string>(() =>
    (review.reviewTodos ?? []).map((t) => t.text).join('\n'),
  );

  useEffect(() => {
    setOverallDecision(review.overallDecision === 'fail' ? 'fail' : 'pass');
    setReviewTodosText((review.reviewTodos ?? []).map((t) => t.text).join('\n'));
  }, [review.projectId, review.nodeKey, review.roundId, review.roundNo, review.overallDecision, review.reviewTodos]);

  if (roleAssessments.length === 0) return null;

  const votedRolesCount = roleAssessments.filter((r) => r.decision === 'yes' || r.decision === 'no').length;
  const isPending = review.status === 'pending';
  const canConclude = isPending && review.canConclude === true;

  return (
    <div data-testid="step4-role-signoff-section" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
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
          各角色评审人会签表决（仅对应评审人本人可表决，他人只读查看）
        </span>
        <span data-testid="step4-role-vote-progress" style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>
          已表决 {votedRolesCount}/{roleAssessments.length} 个角色
        </span>
      </div>

      <div data-testid="step4-role-signoff-list" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        {roleAssessments.map((role) => {
          const names = formatReviewerNames(role, reviewerNameMap);
          const canVote = isPending && role.mine === true;
          const status = roleStatusMeta(role.decision);
          const myDecision = role.myDecision ?? null;
          const roleBusy = busy || submittingRoleKey === role.roleKey || submittingConclusion;

          return (
            <div
              key={role.roleKey}
              data-testid={`step4-role-row-${role.roleKey}`}
              data-readonly-reviewer={canVote ? 'false' : 'true'}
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
                  {names.length === 0 ? (
                    <StatusPill tone="quiet">未指定评审人</StatusPill>
                  ) : (
                    names.map((name, idx) => (
                      <span
                        key={`${role.roleKey}-${idx}`}
                        style={{
                          ...subtleCardStyle,
                          padding: '2px 7px',
                          fontSize: '12px',
                        }}
                      >
                        {name}
                      </span>
                    ))
                  )}
                  {role.mine ? (
                    <StatusPill tone="info">本人</StatusPill>
                  ) : (
                    <StatusPill tone="quiet">仅查看</StatusPill>
                  )}
                </div>
              </div>

              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                <span data-testid={`step4-role-status-${role.roleKey}`}>
                  <StatusPill tone={status.tone}>{status.label}</StatusPill>
                </span>
                {canVote && (
                  <div
                    role="group"
                    aria-label={`${role.roleName}本人表决`}
                    data-testid={`step4-role-vote-actions-${role.roleKey}`}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                  >
                    <Button
                      size="sm"
                      variant={myDecision === 'yes' ? 'default' : 'outline'}
                      aria-pressed={myDecision === 'yes'}
                      disabled={roleBusy}
                      data-testid={`step4-role-yes-${role.roleKey}`}
                      onClick={() => onVoteRole(role.roleKey, 'yes')}
                    >
                      <span>√ 是</span>
                    </Button>
                    <Button
                      size="sm"
                      variant={myDecision === 'no' ? 'destructive' : 'outline'}
                      aria-pressed={myDecision === 'no'}
                      disabled={roleBusy}
                      data-testid={`step4-role-no-${role.roleKey}`}
                      onClick={() => onVoteRole(role.roleKey, 'no')}
                    >
                      <span>× 否</span>
                    </Button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Overall Conclusion & Review Todos */}
      <div
        data-testid="step4-conclusion-section"
        style={{ ...cardSurfaceStyle, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '8px' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '12.5px', fontWeight: 600, color: IPD_TOKENS.textPrimary }}>评审结论</span>
          {isPending ? (
            <div role="radiogroup" aria-label="评审结论" style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <Button
                size="sm"
                role="radio"
                aria-checked={overallDecision === 'pass'}
                variant={overallDecision === 'pass' ? 'default' : 'outline'}
                disabled={!canConclude || busy || submittingConclusion}
                data-testid="step4-overall-pass"
                onClick={() => setOverallDecision('pass')}
              >
                通过（进入 5. 汇总与复审并自动生成归档评审决议）
              </Button>
              <Button
                size="sm"
                role="radio"
                aria-checked={overallDecision === 'fail'}
                variant={overallDecision === 'fail' ? 'destructive' : 'outline'}
                disabled={!canConclude || busy || submittingConclusion}
                data-testid="step4-overall-fail"
                onClick={() => setOverallDecision('fail')}
              >
                不通过（留存评审待办并回退至 2. 实时预审）
              </Button>
            </div>
          ) : (
            <StatusPill tone={review.status === 'passed' ? 'ok' : 'danger'}>
              {review.status === 'passed' ? '通过' : '不通过（已退回）'}
            </StatusPill>
          )}
        </div>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <span style={{ fontSize: '12px', fontWeight: 600, color: IPD_TOKENS.textPrimary }}>评审待办</span>
          <textarea
            aria-label="评审待办"
            data-testid="step4-review-todos"
            rows={3}
            disabled={!canConclude || busy || submittingConclusion}
            value={reviewTodosText}
            onChange={(e) => setReviewTodosText(e.target.value)}
            placeholder="每行一条待整改或跟进事项；若选择「不通过」，提交后将自动回退至「2. 实时预审」并留存展示。"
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

        {isPending && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '11.5px', color: IPD_TOKENS.textMuted }}>
              {canConclude
                ? '由管理员、PMO、对应产线负责人或项目负责人汇总提交整体评审结论。'
                : '仅管理员、PMO、对应产线负责人或项目负责人可提交整体评审结论收口。'}
            </span>
            {canConclude && (
              <Button
                size="sm"
                variant={overallDecision === 'fail' ? 'destructive' : 'default'}
                disabled={busy || submittingConclusion}
                data-testid="step4-submit-conclusion"
                onClick={() => onSubmitConclusion(overallDecision, reviewTodosText)}
              >
                {submittingConclusion
                  ? '提交中…'
                  : overallDecision === 'fail'
                    ? '提交不通过并退回预审'
                    : '提交通过并生成归档决议'}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
