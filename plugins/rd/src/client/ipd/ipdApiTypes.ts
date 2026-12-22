import type {
  IpdTemplate, IpdProjectGrade, IpdProjectCategory, IpdProjectRecord, IpdWorkflowNodeRecord,
  IpdNodeAuditLog, IpdNodeStatus, IpdSourceChannel, IpdDeliverableArtifactKind, IpdAutoCheckRule,
  IpdNodeDeliverable, IpdPreReviewVerdict, IpdPreReviewCriterion, IpdNodeComment, IpdTrDecision,
  IpdTrGateVerdict, IpdFeishuDispatchKind,
} from './ipdClientTypes';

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

export interface IpdAgentDeliverableRecord {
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
  artifactUrl?: string | null;
  status?: IpdAgentDeliverableStatus;
  expectedLockVersion?: number;
}

export interface SaveDeliverableContentResult {
  deliverable: IpdAgentDeliverableRecord;
  eventEmitted: boolean;
}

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
