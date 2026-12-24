import React from 'react';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import type { AiPrereviewFinding, AiPrereviewRunRecord, ReviewNodeKey } from '../../shared/ai-prereview/index';
import { DEFAULT_IPD_NODE_REVIEW_ROLES, DEFAULT_IPD_REVIEW_ROLES } from '../../shared/ipd/reviewRoles';
import { Step1DeliverablesView, Step2PrereviewView } from './FormalReviewFlowSteps';
import { FormalReviewSignoffPanel } from './FormalReviewSignoffPanel';
import { FormalReviewStep3RoleSection, type Step3RoleRowDraft } from './FormalReviewStep3RoleSection';
import type {
  FormalReviewDetailResponse,
  FormalReviewNotificationsReceipt,
  IpdAgentDeliverableRecord,
  IpdEmployeeDirectoryItem,
  IpdEmployeeDirectoryResponse,
  IpdFormalReviewOverallDecision,
  IpdPresetRoleReviewers,
  IpdReviewFindingRecord,
  IpdReviewTodoItem,
  IpdRoleAssessment,
  IpdRoleAssessmentDecision,
  IpdRoleReviewerRef,
  SubmitFormalReviewInput,
  SubmitFormalReviewResult,
} from './ipdClientTypes.js';
import { IPD_TOKENS, subtleCardStyle } from './ipdStyles.js';

export type FormalReviewStepId = 'deliverables' | 'prereview' | 'start' | 'signoff' | 'summary';

export function defaultRoleRowsForNode(nodeKey: ReviewNodeKey): Step3RoleRowDraft[] {
  const nameByKey = new Map(DEFAULT_IPD_REVIEW_ROLES.map((r) => [r.roleKey, r.roleName]));
  const keys = DEFAULT_IPD_NODE_REVIEW_ROLES[nodeKey] ?? [];
  return keys.map((roleKey) => ({
    roleKey,
    roleName: nameByKey.get(roleKey) ?? roleKey,
    reviewers: [],
    decision: 'yes' as const,
  }));
}

export function buildRoleRows(
  nodeKey: ReviewNodeKey,
  presetRoleReviewers?: ReadonlyArray<IpdPresetRoleReviewers>,
  savedAssessments?: ReadonlyArray<IpdRoleAssessment> | null,
): Step3RoleRowDraft[] {
  const base: Step3RoleRowDraft[] =
    presetRoleReviewers && presetRoleReviewers.length > 0
      ? presetRoleReviewers.map((p) => ({
          roleKey: p.roleKey,
          roleName: p.roleName,
          reviewers: p.reviewers.map((r) => ({ ...r })),
          decision: 'yes' as const,
        }))
      : defaultRoleRowsForNode(nodeKey);

  if (!savedAssessments?.length) return base;
  const savedByKey = new Map(savedAssessments.map((a) => [a.roleKey, a]));
  return base.map((row) => {
    const saved = savedByKey.get(row.roleKey);
    if (!saved) return row;
    return {
      ...row,
      reviewers: saved.reviewers.length > 0 ? saved.reviewers.map((r) => ({ ...r })) : row.reviewers,
      decision: saved.decision,
    };
  });
}

export function parseTodoLines(text: string): IpdReviewTodoItem[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((t) => ({ text: t }));
}

export function reviewerDedupKey(r: IpdRoleReviewerRef): string {
  if (r.userId) return `u:${r.userId}`;
  if (r.memberId) return `m:${r.memberId}`;
  return `n:${r.displayName.trim().toLowerCase()}`;
}

export interface FormalReviewFlowStepBodyProps {
  activeStep: FormalReviewStepId;
  projectId: string;
  deliverables: ReadonlyArray<IpdAgentDeliverableRecord>;
  step1Readonly: boolean;
  savingDeliverableKey: string | null;
  latestReviewFinding: IpdReviewFindingRecord | null;
  latestRun: AiPrereviewRunRecord | null;
  hasPrereviewRisk: boolean;
  riskFindings: ReadonlyArray<AiPrereviewFinding>;
  retainedTodos: ReadonlyArray<IpdReviewTodoItem>;
  requestingAgent: boolean;
  runningPrereview: boolean;
  nodeCompleted: boolean;
  roundPending: boolean;
  isReadonly: boolean;
  roleRows: ReadonlyArray<Step3RoleRowDraft>;
  selectableReviewers: ReadonlyArray<IpdEmployeeDirectoryItem>;
  onSearchReviewers?: (query: string, signal?: AbortSignal) => Promise<IpdEmployeeDirectoryResponse | null>;
  overallDecision: IpdFormalReviewOverallDecision;
  reviewTodosText: string;
  uniqueReviewerCount: number;
  canSubmitStep3: boolean;
  startingReview: boolean;
  lastReceipt: FormalReviewNotificationsReceipt | null;
  scopedReviewRound: FormalReviewDetailResponse | null;
  maxRoundNo: number;
  reviewerNameMap: ReadonlyMap<string, string>;
  loadingRound: boolean;
  onSelectStep: (step: FormalReviewStepId) => void;
  onUploadDeliverable: (item: IpdAgentDeliverableRecord, file: File) => void;
  onDeleteAttachment: (item: IpdAgentDeliverableRecord, attId: string) => void;
  onVerifyDeliverable: (item: IpdAgentDeliverableRecord, status: 'verified' | 'blocked') => void;
  onDownloadError: (msg: string) => void;
  onRequestAgentPrereview: () => void;
  onRefresh: () => void;
  onRunPrereview: () => void;
  onAddRoleReviewer: (roleKey: string, item: IpdEmployeeDirectoryItem) => void;
  onRemoveRoleReviewer: (roleKey: string, target: IpdRoleReviewerRef) => void;
  onRoleDecisionChange: (roleKey: string, decision: IpdRoleAssessmentDecision) => void;
  onOverallDecisionChange: (decision: IpdFormalReviewOverallDecision) => void;
  onReviewTodosChange: (text: string) => void;
  onStartFormalReview: () => void;
  onSubmitVote: (input: SubmitFormalReviewInput) => Promise<SubmitFormalReviewResult>;
  onSignoffSubmitted: (result: SubmitFormalReviewResult) => Promise<void>;
  onSelectRoundNo: (roundNo: number) => Promise<void>;
}

export function FormalReviewFlowStepBody({
  activeStep,
  projectId,
  deliverables,
  step1Readonly,
  savingDeliverableKey,
  latestReviewFinding,
  latestRun,
  hasPrereviewRisk,
  riskFindings,
  retainedTodos,
  requestingAgent,
  runningPrereview,
  nodeCompleted,
  roundPending,
  isReadonly,
  roleRows,
  selectableReviewers,
  onSearchReviewers,
  overallDecision,
  reviewTodosText,
  uniqueReviewerCount,
  canSubmitStep3,
  startingReview,
  lastReceipt,
  scopedReviewRound,
  maxRoundNo,
  reviewerNameMap,
  loadingRound,
  onSelectStep,
  onUploadDeliverable,
  onDeleteAttachment,
  onVerifyDeliverable,
  onDownloadError,
  onRequestAgentPrereview,
  onRefresh,
  onRunPrereview,
  onAddRoleReviewer,
  onRemoveRoleReviewer,
  onRoleDecisionChange,
  onOverallDecisionChange,
  onReviewTodosChange,
  onStartFormalReview,
  onSubmitVote,
  onSignoffSubmitted,
  onSelectRoundNo,
}: FormalReviewFlowStepBodyProps) {
  if (activeStep === 'deliverables') {
    return (
      <Step1DeliverablesView
        projectId={projectId}
        deliverables={deliverables}
        readonly={step1Readonly}
        savingKey={savingDeliverableKey}
        onUpload={onUploadDeliverable}
        onDeleteAttachment={onDeleteAttachment}
        onVerify={onVerifyDeliverable}
        onDownloadError={onDownloadError}
        onNext={() => onSelectStep('prereview')}
      />
    );
  }

  if (activeStep === 'prereview') {
    return (
      <Step2PrereviewView
        latestReviewFinding={latestReviewFinding}
        latestRun={latestRun}
        hasRisk={hasPrereviewRisk}
        riskFindings={riskFindings}
        retainedTodos={retainedTodos}
        requestingAgent={requestingAgent}
        running={runningPrereview}
        disabled={nodeCompleted || isReadonly}
        onRequestAgent={onRequestAgentPrereview}
        onRefresh={onRefresh}
        onRun={onRunPrereview}
        onPrev={() => onSelectStep('deliverables')}
        onNext={() => onSelectStep('start')}
      />
    );
  }

  if (activeStep === 'start') {
    return (
      <FormalReviewStep3RoleSection
        roleRows={roleRows}
        selectableReviewers={selectableReviewers}
        onSearchReviewers={onSearchReviewers}
        overallDecision={overallDecision}
        reviewTodosText={reviewTodosText}
        uniqueReviewerCount={uniqueReviewerCount}
        canSubmit={canSubmitStep3}
        disabled={nodeCompleted || roundPending || isReadonly}
        starting={startingReview}
        lastReceipt={lastReceipt}
        onAddReviewer={onAddRoleReviewer}
        onRemoveReviewer={onRemoveRoleReviewer}
        onDecisionChange={onRoleDecisionChange}
        onOverallDecisionChange={onOverallDecisionChange}
        onReviewTodosChange={onReviewTodosChange}
        onStart={onStartFormalReview}
        onPrev={() => onSelectStep('prereview')}
        onGoSignoff={() => onSelectStep('signoff')}
      />
    );
  }

  if (activeStep === 'signoff') {
    return (
      <div data-testid="formal-review-step-signoff" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {scopedReviewRound ? (
          <FormalReviewSignoffPanel
            review={scopedReviewRound}
            mode="signoff"
            maxRoundNo={maxRoundNo}
            reviewerNameMap={reviewerNameMap}
            loadingRound={loadingRound}
            onSubmitVote={onSubmitVote}
            onSubmitted={onSignoffSubmitted}
            onSelectRoundNo={onSelectRoundNo}
          />
        ) : (
          <div style={{ ...subtleCardStyle, padding: '10px 12px', fontSize: '12px', color: IPD_TOKENS.textMuted }}>
            尚未发起正式评审，请先在第 3 步确认评审角色与结论并发起正式评审。
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
          <Button size="sm" variant="outline" onClick={() => onSelectStep('start')}>上一步：发起正式评审</Button>
          <Button size="sm" variant="default" data-testid="step4-next-summary" onClick={() => onSelectStep('summary')}>下一步：汇总与复审</Button>
        </div>
      </div>
    );
  }

  return (
    <div data-testid="formal-review-step-summary" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      {scopedReviewRound ? (
        <FormalReviewSignoffPanel
          review={scopedReviewRound}
          mode="summary"
          maxRoundNo={maxRoundNo}
          reviewerNameMap={reviewerNameMap}
          loadingRound={loadingRound}
          onSelectRoundNo={onSelectRoundNo}
          onStartNextRound={scopedReviewRound.status === 'returned' && !nodeCompleted && !isReadonly ? () => onSelectStep('deliverables') : undefined}
        />
      ) : (
        <div style={{ ...subtleCardStyle, padding: '10px 12px', fontSize: '12px', color: IPD_TOKENS.textMuted }}>
          暂无正式评审汇总记录。
        </div>
      )}
    </div>
  );
}
