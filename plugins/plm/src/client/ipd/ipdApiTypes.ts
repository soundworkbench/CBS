import type {
  IpdTemplate, IpdProjectGrade, IpdProjectCategory, IpdProjectRecord, IpdWorkflowNodeRecord,
  IpdNodeAuditLog, IpdNodeStatus, IpdSourceChannel, IpdDeliverableArtifactKind, IpdAutoCheckRule,
  IpdNodeDeliverable, IpdPreReviewVerdict, IpdPreReviewCriterion, IpdNodeComment, IpdTrDecision,
  IpdTrGateVerdict, IpdFeishuDispatchKind,
} from './ipdClientTypes';
import type {
  IpdFormalReviewOverallDecision,
  IpdFormalReviewStepStatus,
  IpdPresetRoleReviewers,
  IpdProjectTeamMember,
  IpdProjectTeamResponse,
  IpdProjectTeamRoleGroup,
  IpdReviewRoleDef,
  IpdReviewRolePolicy,
  IpdReviewerConflictDisclosure,
  IpdReviewerConflictPolicy,
  IpdReviewTodoItem,
  IpdRoleAssessment,
  IpdRoleAssessmentDecision,
  IpdRoleReviewerRef,
} from '../../shared/ipd/reviewRoles';
import type { ReviewNodeKey } from '../../shared/ai-prereview/index';
import type {
  ProjectPlanFields,
  StageDates,
  StageKey,
} from '../../shared/ipd/planCompletionRate';

export type {
  IpdFormalReviewOverallDecision,
  IpdFormalReviewStepStatus,
  IpdPresetRoleReviewers,
  IpdProjectTeamMember,
  IpdProjectTeamResponse,
  IpdProjectTeamRoleGroup,
  IpdReviewRoleDef,
  IpdReviewRolePolicy,
  IpdReviewerConflictDisclosure,
  IpdReviewerConflictPolicy,
  IpdReviewTodoItem,
  IpdRoleAssessment,
  IpdRoleAssessmentDecision,
  IpdRoleReviewerRef,
};

// ==================== Request & Response DTOs (Track A .strict() aligned) ====================

export interface IpdTemplatesResponse {
  templates: IpdTemplate[];
  defaultTemplateKey?: string;
}

export interface IpdEmployeeDirectoryItem {
  userId?: string | null;
  departmentName?: string;
  name: string;
  source: 'directory' | 'project_fallback';
}

export interface IpdEmployeeDirectoryResponse {
  items: IpdEmployeeDirectoryItem[];
  total: number;
  source: 'directory' | 'project_fallback' | 'empty';
}

export interface CreateNativeProjectInput {
  name: string;
  lineName: string;
  grade: IpdProjectGrade;
  templateKey: string;
  planningProductCode?: string | null;
  lpdtRoleCode?: string | null;
  isKeyProject?: boolean;
  projectCategory?: IpdProjectCategory;
  plannedReleaseDate?: string | null;
  milestonePlannedEnds?: Record<string, string>;
  tailoredOutNodeKeys?: string[];
  workItemId?: string;
}

export interface CreateNativeProjectResult {
  project: IpdProjectRecord;
  nodes: IpdWorkflowNodeRecord[];
  activeNodeCount: number;
  tailoredOutNodeCount: number;
  checklistItemCount: number;
  auditLog: IpdNodeAuditLog;
}

export interface UpdateWorkflowNodeInput {
  projectId: string;
  nodeKey: string;
  expectedLockVersion: number;
  status?: IpdNodeStatus;
  ownerRole?: string;
  ownerName?: string | null;
  plannedStart?: string | null;
  plannedEnd?: string | null;
  actualStart?: string | null;
  actualEnd?: string | null;
  isTailoredOut?: boolean;
  note?: string;
  sourceChannel?: IpdSourceChannel;
  idempotencyKey?: string;
}

export interface UpdateWorkflowNodeResult {
  node: IpdWorkflowNodeRecord;
  auditLog: IpdNodeAuditLog;
  idempotentReplay?: boolean;
}

export interface BindNodeDeliverableInput {
  projectId: string;
  nodeKey: string;
  expectedLockVersion?: number;
  deliverableName: string;
  artifactKind: IpdDeliverableArtifactKind;
  artifactRefId: string;
  isRequired?: boolean;
  autoCheckRule?: IpdAutoCheckRule | null;
  note?: string | null;
}

export interface BindNodeDeliverableResult {
  deliverable: IpdNodeDeliverable;
  progressDone?: number;
  nodeLockVersion?: number;
  auditLog: IpdNodeAuditLog;
}

export interface TogglePreReviewItemInput {
  projectId: string;
  nodeKey: string;
  itemKey: string;
  expectedLockVersion?: number;
  verdict?: IpdPreReviewVerdict;
  isChecked?: boolean;
  evidenceNote?: string | null;
}

export interface TogglePreReviewItemResult {
  criterion: IpdPreReviewCriterion;
  nodeLockVersion?: number;
  auditLog: IpdNodeAuditLog;
}

export interface AddNodeCommentInput {
  projectId: string;
  nodeKey: string;
  body: string;
  mentionRoles?: string[];
  sourceChannel?: IpdSourceChannel;
  feishuMessageId?: string | null;
}

export interface AddNodeCommentResult {
  comment: IpdNodeComment;
  auditLog: IpdNodeAuditLog;
}

export interface ApproveTrGateRequest {
  projectId: string;
  nodeKey: string;
  decision: IpdTrDecision;
  expectedLockVersion: number;
  comment?: string;
  sourceChannel?: IpdSourceChannel;
  idempotencyKey?: string;
}

export interface ApproveTrGateResult {
  projectId: string;
  node: IpdWorkflowNodeRecord;
  activatedNextNodeKeys: string[];
  decision: IpdTrDecision;
  verdict: IpdTrGateVerdict;
  auditLog: IpdNodeAuditLog;
  idempotentReplay?: boolean;
}

export interface SendFeishuCardInput {
  projectId: string;
  nodeKey: string;
  cardKind: IpdFeishuDispatchKind;
  targetRole?: string;
  targetUserId?: string;
  note?: string;
  expectedLockVersion: number;
  dryRun?: boolean;
}

export interface SendFeishuCardResult {
  sent: boolean;
  messageId: string;
  cardKind: IpdFeishuDispatchKind;
  sentAt: string;
  deliveryMode?: string;
  auditLog?: IpdNodeAuditLog;
}

// ==================== Node Agent Drawer (Deliverable Markdown & Red-Team Findings) ====================

export type IpdAgentDeliverableStatus = 'pending' | 'draft' | 'submitted' | 'verified' | 'blocked';
export type IpdReviewVerdictSuggestion = 'ready' | 'conditional_pass' | 'veto_blocked';

export interface DeliverableQuickPrecheck {
  passed: boolean;
  summary: string;
  issues: string[];
}

export interface IpdAgentDeliverableRecord {
  referenceTemplate?: import('../../shared/ipd/templateTypes').ReviewReferenceTemplate;
  id: number | string | null;
  projectId: string;
  nodeKey: string;
  deliverableName: string;
  artifactKind: string;
  artifactRefId: string;
  isRequired: boolean;
  status: IpdAgentDeliverableStatus;
  contentMarkdown: string | null;
  artifactUrl: string | null;
  aiDraftMeta: Record<string, unknown> | null;
  lockVersion: number;
  lastVerifiedStatus: string;
  attachments?: { id: string; filename: string }[];
  quickPrecheck?: DeliverableQuickPrecheck;
  verificationSource?: 'auto_precheck' | 'manual';
  uploadedBy?: string;
  uploadedAt?: string;
  rejectionReason?: string;
  updatedAt: string | null;
}

export interface IpdReviewFindingItem {
  id?: string;
  title?: string;
  severity?: string;
  domain?: string;
  discipline?: string;
  evidence?: string;
  quantitative_evidence?: string;
  remediation?: string;
  suggestion?: string;
  description?: string;
  [key: string]: unknown;
}

export interface IpdReviewFindingRecord {
  id: number | string | null;
  projectId: string;
  nodeKey: string;
  runId: string;
  status?: string | null;
  verdictSuggestion: IpdReviewVerdictSuggestion;
  summaryMarkdown: string;
  findings: IpdReviewFindingItem[];
  createdBy: string;
  createdAt: string;
}

export interface IpdNodeAgentDrawerResponse {
  projectId: string;
  nodeKey: string;
  nodeReadonly: boolean;
  deliverables: IpdAgentDeliverableRecord[];
  latestReviewFinding: IpdReviewFindingRecord | null;
}

export interface SaveDeliverableContentInput {
  projectId: string;
  nodeKey: string;
  deliverableId?: number | string;
  deliverableName?: string;
  contentMarkdown?: string;
  file?: { filename: string; contentBase64: string };
  deleteAttachmentId?: string;
  artifactUrl?: string | null;
  status?: IpdAgentDeliverableStatus;
  rejectionReason?: string;
  expectedLockVersion?: number;
}

export interface SaveDeliverableContentResult {
  quickPrecheck?: DeliverableQuickPrecheck;
  cleanupPending?: boolean;
  deliverable: IpdAgentDeliverableRecord;
  eventEmitted: boolean;
}

// ==================== Project Team & Review Role Policy ====================

export interface SaveProjectTeamMemberInput {
  roleKey: string;
  roleName?: string;
  userId?: string | null;
  memberId?: string | null;
  displayName: string;
  sortOrder?: number;
}

export interface SaveProjectTeamInput {
  projectId: string;
  members: SaveProjectTeamMemberInput[];
}

export interface SaveReviewRolePolicyInput {
  roles: IpdReviewRoleDef[];
  nodePolicies: Record<ReviewNodeKey, string[]>;
  reviewerConflictPolicy?: IpdReviewerConflictPolicy;
  requireFullRoleSignoffWithoutReject?: boolean;
  expectedVersion?: number;
}

// ==================== Formal Review 5-Step Loop ====================

export type FormalReviewVerdict = 'pass' | 'conditional' | 'fail' | 'na';
export type FormalReviewItemVerdict = 'pending' | FormalReviewVerdict;
export type FormalReviewRoundStatus = 'pending' | 'passed' | 'returned';

export interface FormalReviewAssignmentInput {
  itemKey: string;
  reviewerUserIds: string[];
}

export interface StartFormalReviewRoleAssessmentInput {
  roleKey: string;
  roleName?: string;
  reviewerIds?: string[];
  reviewers?: Array<{
    userId?: string | null;
    memberId?: string | null;
    displayName?: string;
  }>;
  decision?: IpdRoleAssessmentDecision;
}

export interface StartFormalReviewInput {
  projectId: string;
  nodeKey: string;
  expectedLockVersion: number;
  assignments?: FormalReviewAssignmentInput[];
  roleAssessments?: StartFormalReviewRoleAssessmentInput[];
  overallDecision?: IpdFormalReviewOverallDecision;
  reviewTodos?: string | IpdReviewTodoItem[];
}

export interface FormalReviewNotificationsReceipt {
  sent: number;
  failed: number;
  queued: number;
  suppressed: number;
}

export interface FormalReviewSnapshotPrereview {
  runId: string;
  verdict: string;
  score: number;
  vetoFailures: number;
  createdAt: string;
  risk: boolean;
  report?: unknown;
  findings?: unknown;
}

export interface FormalReviewSnapshotDeliverable {
  name: string;
  version: number;
  id: number | string | null;
  fileIds: string[];
}

export interface FormalReviewSnapshotCriterion {
  itemKey: string;
  title: string;
  isVeto: boolean;
}

export interface FormalReviewSnapshot {
  prereview: FormalReviewSnapshotPrereview;
  deliverables: FormalReviewSnapshotDeliverable[];
  criteria: FormalReviewSnapshotCriterion[];
  threshold: number;
  reviewerConflictPolicy?: IpdReviewerConflictPolicy;
  conflictDisclosures?: IpdReviewerConflictDisclosure[];
  roleAssessments?: IpdRoleAssessment[];
  overallDecision?: IpdFormalReviewOverallDecision;
  reviewTodos?: IpdReviewTodoItem[];
  reviewStepStatus?: IpdFormalReviewStepStatus;
}

export interface StartFormalReviewResult {
  roundNo: number;
  roundId: string;
  status?: 'pending' | 'returned';
  nodeLockVersion: number;
  snapshot: FormalReviewSnapshot;
  report?: unknown;
  overallDecision?: IpdFormalReviewOverallDecision | null;
  reviewStepStatus?: IpdFormalReviewStepStatus;
  roleAssessments?: IpdRoleAssessment[];
  reviewTodos?: IpdReviewTodoItem[];
  notifications: FormalReviewNotificationsReceipt;
}

export interface FormalReviewReportElement {
  itemKey: string;
  title: string;
  isVeto: boolean;
  verdict: FormalReviewVerdict;
  opinions: string[];
}

export interface FormalReviewReport {
  passed: boolean;
  threshold?: number;
  vetoFailures?: number;
  regularFailures?: number;
  elements?: FormalReviewReportElement[];
  overallDecision?: IpdFormalReviewOverallDecision;
  reviewStepStatus?: IpdFormalReviewStepStatus;
  roleAssessments?: IpdRoleAssessment[];
  reviewTodos?: IpdReviewTodoItem[];
  failedRoles?: string[];
}

export type SubmitFormalReviewInput =
  | {
      projectId: string;
      nodeKey: string;
      roundNo: number;
      itemKey: string;
      verdict: FormalReviewVerdict;
      opinion: string;
    }
  | {
      projectId: string;
      nodeKey: string;
      roundNo: number;
      roleKey: string;
      decision: 'yes' | 'no';
      opinion?: string;
    }
  | {
      projectId: string;
      nodeKey: string;
      roundNo: number;
      overallDecision: IpdFormalReviewOverallDecision;
      reviewTodos?: string | IpdReviewTodoItem[];
    };

export interface SubmitFormalReviewResult {
  roundNo: number;
  status?: FormalReviewRoundStatus;
  overallDecision?: IpdFormalReviewOverallDecision | null;
  reviewStepStatus?: IpdFormalReviewStepStatus;
  roleAssessments?: IpdRoleAssessment[];
  reviewTodos?: IpdReviewTodoItem[];
  report: FormalReviewReport | null;
  nodeLockVersion: number;
}

export interface FormalReviewItemRecord {
  itemKey: string;
  mine: boolean;
  reviewerUserId: string;
  verdict: FormalReviewItemVerdict;
  opinion: string | null;
  submittedAt: string | null;
}

export interface FormalReviewDetailResponse {
  roundId: string | null;
  projectId: string;
  nodeKey: string;
  roundNo: number;
  status: FormalReviewRoundStatus | 'not_started';
  startedAt: string | null;
  closedAt: string | null;
  snapshot: FormalReviewSnapshot | null;
  report: FormalReviewReport | null;
  items: FormalReviewItemRecord[];
  presetRoleReviewers?: IpdPresetRoleReviewers[];
  roleAssessments?: IpdRoleAssessment[] | null;
  overallDecision?: IpdFormalReviewOverallDecision | null;
  reviewTodos?: IpdReviewTodoItem[];
  reviewStepStatus?: IpdFormalReviewStepStatus;
  canConclude?: boolean;
  requireFullRoleSignoffWithoutReject?: boolean;
}

export type GetFormalReviewParams =
  | { roundId: string }
  | { projectId: string; nodeKey: string; roundNo?: number; prefill?: boolean };

export interface TriggerNodeAgentEventInput {
  projectId: string;
  nodeKey: string;
  eventType: 'draft_requested' | 'review_requested';
  deliverableId?: number | string;
  deliverableName?: string;
  note?: string;
}

export interface TriggerNodeAgentEventResult {
  ok: true;
  projectId: string;
  nodeKey: string;
  eventType: 'draft_requested' | 'review_requested';
  createdAt: string;
}

// ==================== Project Docs Workspace & Preview (Batch 2) ====================

export interface ProjectDocAttachmentDto {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  downloadUrl: string;
  previewUrl: string;
}

export interface ProjectDocOwnerDto {
  userId: string | null;
  role: string;
}

export interface ProjectDocItemDto {
  referenceTemplate?: import('../../shared/ipd/templateTypes').ReviewReferenceTemplate;
  id: number | string | null;
  projectId: string;
  nodeKey: string;
  nodeCode: string;
  nodeName: string;
  stageKey: string;
  stageLabel: string;
  nodeType: string;
  deliverableName: string;
  artifactKind: string;
  artifactRefId: string;
  isRequired: boolean;
  status: string;
  lastVerifiedStatus: string;
  lockVersion: number;
  hasContent: boolean;
  hasMarkdown: boolean;
  contentLength: number;
  artifactUrl: string | null;
  previewUrl: string | null;
  attachments: ProjectDocAttachmentDto[];
  updatedAt: string | null;
  owner: ProjectDocOwnerDto;
  quickPrecheck?: DeliverableQuickPrecheck | null;
  verificationSource?: 'auto_precheck' | 'manual';
  uploadedBy?: string | null;
  uploadedAt?: string | null;
  rejectionReason?: string;
  contentMarkdown?: string | null;
  contentTruncated?: boolean;
}

export type StageDeliverableReviewFilter = 'all' | 'pending_review' | 'auto_verified' | 'rejected';
export type StageDeliverableVerificationStatus = 'pending_review' | 'auto_verified' | 'manual_verified' | 'rejected';

export interface StageDeliverableReviewItemDto extends ProjectDocItemDto {
  nodeStatus?: string;
  verificationStatus: StageDeliverableVerificationStatus;
  quickPrecheck: DeliverableQuickPrecheck | null;
  uploadedBy: string | null;
  uploadedAt: string | null;
}

export interface StageDeliverableReviewsResultDto {
  projectId: string;
  items: StageDeliverableReviewItemDto[];
  total: number;
}

export interface ProjectDocNodeSummaryDto {
  nodeKey: string;
  nodeCode: string;
  nodeName: string;
  stageKey: string;
  stageLabel: string;
  uploadedCount: number;
  totalCount: number;
  primaryDoc: {
    id: number | string | null;
    deliverableName: string;
    status: string;
    hasContent: boolean;
    updatedAt: string | null;
    previewUrl: string | null;
    attachmentCount: number;
  } | null;
}

export interface ProjectDocsStageSummaryDto {
  stageKey: string;
  stageLabel: string;
  nodeCount: number;
  uploadedCount: number;
  totalCount: number;
}

export interface ProjectDocsListResultDto {
  project: {
    projectId: string;
    name: string;
    stage: string;
    status: string;
    source: string;
  };
  stages: ProjectDocsStageSummaryDto[];
  nodes: Array<{
    nodeKey: string;
    code: string;
    name: string;
    stageKey: string;
    stageLabel: string;
    nodeType: string;
    status: string;
    ownerRole: string;
  }>;
  items: ProjectDocItemDto[];
  total: number;
  byNodeSummary: Record<string, ProjectDocNodeSummaryDto>;
}

export interface BatchSubmitSkippedItemDto {
  deliverableId: number | string | null;
  nodeKey?: string;
  deliverableName?: string;
  status?: string;
  reason: string;
}

export interface BatchSubmitStageResultDto {
  projectId: string;
  stage: string | null;
  submittedIds: Array<number | string>;
  submittedCount: number;
  skipped: BatchSubmitSkippedItemDto[];
  skippedCount: number;
  eventsEmitted: number;
}

export interface DeliverablePreviewResult {
  blob: Blob;
  contentType: string;
  disposition: 'inline' | 'attachment';
  filename: string;
  text?: string;
}

// ==================== Stage Baseline & Plan Completion Rate ====================

export interface StageBaselineSnapshotPoint {
  stageKey: StageKey;
  nodeKey: string;
  plannedEnd: string | null;
  actualEnd: string | null;
  lockVersion: number;
  planCompletionRate: number | null;
  score: number | null;
  overrides?: StageDates;
  reason?: string;
  approved?: boolean;
  unapprovedChangeAnomaly?: boolean;
}

export interface StageBaselineChangeRecord {
  id: number | string;
  stageKey: StageKey;
  actorUserId: string | null;
  actorRole: string | null;
  createdAt: string | null;
  reason: string | null;
  approved: boolean;
  unapprovedChangeAnomaly: boolean;
  before: StageBaselineSnapshotPoint | null;
  after: StageBaselineSnapshotPoint | null;
}

export interface StageBaselineResponse extends ProjectPlanFields {
  projectId: string;
  lockVersion: number;
  changes: StageBaselineChangeRecord[];
}

export interface UpdateStageBaselineInput {
  projectId: string;
  stageKey: StageKey;
  expectedLockVersion: number;
  reason: string;
  approved?: boolean;
  plannedEnd?: string | null;
  actualEnd?: string | null;
}

export interface UpdateStageBaselineResult extends ProjectPlanFields {
  projectId: string;
  lockVersion: number;
  change: StageBaselineChangeRecord;
}
