import { weeklySchema } from '../weekly-schema';
import { z } from 'zod';

// ==================== Core IPD Enumerations & Schemas ====================

export const IpdProjectSourceSchema = z.enum(['native', 'meegle']);
export type IpdProjectSource = z.infer<typeof IpdProjectSourceSchema>;

export const IpdProjectGradeSchema = z.enum(['S', 'A', 'B']);
export type IpdProjectGrade = z.infer<typeof IpdProjectGradeSchema>;

export const RD_PRODUCT_LINE_OPTIONS = ['数采传感', '声像噪声', '电声异响'] as const;
export type RdProductLine = (typeof RD_PRODUCT_LINE_OPTIONS)[number];

export const RD_PROJECT_LEVEL_OPTIONS = ['公司级', '部门级'] as const;
export type RdProjectLevel = (typeof RD_PROJECT_LEVEL_OPTIONS)[number];

export const RD_PROJECT_CATEGORY_OPTIONS = ['进行中', '维护中', '已结项', '已暂停'] as const;
export type RdProjectCategory = (typeof RD_PROJECT_CATEGORY_OPTIONS)[number];
export const IpdProjectCategorySchema = z.enum(RD_PROJECT_CATEGORY_OPTIONS);

export const IpdPhaseKeySchema = z.enum([
  'charter',
  'concept',
  'plan',
  'develop',
  'verify',
  'pilot',
  'release',
  'design', 'detail_design', 'result1', 'result2', 'result3', 'result4', 'delivery',
  'presales', 'custom_develop', 'custom_verify', 'commercial', 'shipment', 'acceptance', 'closed',
]);
export type IpdPhaseKey = z.infer<typeof IpdPhaseKeySchema>;

export const IpdSwimlaneKeySchema = z.enum(['gate', 'biz', 'eng', 'mfg']);
export type IpdSwimlaneKey = z.infer<typeof IpdSwimlaneKeySchema>;

export const IpdNodeTypeSchema = z.enum(['gate', 'activity']);
export type IpdNodeType = z.infer<typeof IpdNodeTypeSchema>;

export const IpdNodeStatusSchema = z.enum([
  'not_started',
  'in_progress',
  'pre_review',
  'done',
  'blocked',
  'skipped',
]);
export type IpdNodeStatus = z.infer<typeof IpdNodeStatusSchema>;

export const IpdPreReviewStageSchema = z.enum([
  '立项',
  '需求',
  '总设计方案',
  '研发评审',
  '详细设计方案',
  'EVT',
  'DVT',
  'PVT',
  'MP',
]);
export type IpdPreReviewStage = z.infer<typeof IpdPreReviewStageSchema>;

export const IpdDeliverableArtifactKindSchema = z.enum([
  'ebom_baseline',
  'vault_file_3d',
  'dvt_report',
  'release_package',
  'quality_gate',
  'compliance_cert',
  'document',
]);
export type IpdDeliverableArtifactKind = z.infer<typeof IpdDeliverableArtifactKindSchema>;

export const IpdAutoCheckRuleSchema = z.enum([
  'ebom_frozen',
  'markups_closed',
  'dvt_critical_zero',
  'vault_released',
]);
export type IpdAutoCheckRule = z.infer<typeof IpdAutoCheckRuleSchema>;

export const IpdPreReviewCheckModeSchema = z.enum(['auto_plm', 'ai_doc', 'manual']);
export type IpdPreReviewCheckMode = z.infer<typeof IpdPreReviewCheckModeSchema>;

export const IpdPreReviewVerdictSchema = z.enum([
  'pending',
  'pass',
  'fail',
  'conditional_pass',
]);
export type IpdPreReviewVerdict = z.infer<typeof IpdPreReviewVerdictSchema>;

export const IpdSourceChannelSchema = z.enum(['workbench', 'feishu_card', 'system_guard']);
export type IpdSourceChannel = z.infer<typeof IpdSourceChannelSchema>;

export const IpdAuditActionSchema = z.enum([
  'project_created',
  'project_updated',
  'project_scheduled',
  'status_changed',
  'node_updated',
  'deliverable_bound',
  'checklist_toggled',
  'comment_added',
  'tr_approved',
  'tr_rejected',
  'tr_reopened',
  'feishu_callback',
  'template_rematched',
  'template_rematch_rolled_back',
]);
export type IpdAuditAction = z.infer<typeof IpdAuditActionSchema>;

export const IpdTrDecisionSchema = z.enum(['approve', 'reject']);
export type IpdTrDecision = z.infer<typeof IpdTrDecisionSchema>;

// ==================== Actor & Template Models ====================

export interface IpdActor {
  userId: string | null;
  role: string;
  authorizedRoles?: string[];
}

export interface IpdTemplatePhase {
  key: IpdPhaseKey;
  label: string;
  order: number;
}

export interface IpdTemplateLane {
  key: IpdSwimlaneKey;
  label: string;
  order: number;
}

export interface IpdTemplateDeliverableSpec {
  key: string;
  stage: IpdPreReviewStage;
  sortOrder: number;
  name: string;
  isRequired: boolean;
  description?: string | null;
  suggestedArtifactKind: IpdDeliverableArtifactKind;
  autoRule?: IpdAutoCheckRule;
}

export interface IpdTemplateNode {
  nodeKey: string;
  code: string;
  name: string;
  phaseKey: IpdPhaseKey;
  phaseLabel: string;
  laneKey: IpdSwimlaneKey;
  nodeType: IpdNodeType;
  ownerRole: string;
  order: number;
  mandatoryGrades: IpdProjectGrade[];
  preReviewStage?: IpdPreReviewStage;
  autoRules?: IpdAutoCheckRule[];
  predecessors: string[];
  successors: string[];
  foolproofTip?: string;
  parentNodeKey?: string | null;
  isSummary?: boolean;
  planLevel?: string;
  wbsLevel?: number;
  wbsLinked?: boolean;
  isCritical?: boolean;
  reviewType?: 'DCP' | 'TR' | 'PEER_REVIEW' | 'PRE_REVIEW' | null;
  durationDays?: number;
  deliverables?: string[];
}

export interface IpdDevGuardrail {
  key: string;
  sortOrder: number;
  isPinnedTop: boolean;
  applicableStages: IpdPreReviewStage[];
  category: string;
  content: string;
}

export interface IpdTemplate {
  templateKey: string;
  name: string;
  category: 'PDP' | 'TDP';
  version: string;
  isActive: boolean;
  phases: IpdTemplatePhase[];
  lanes: IpdTemplateLane[];
  nodes: IpdTemplateNode[];
  deliverables: IpdTemplateDeliverableSpec[];
  criteria: IpdPreReviewCriterionTemplate[];
  guardrails: IpdDevGuardrail[];
}

// ==================== Domain Entity Interfaces ====================

export interface IpdProjectRecord {
  weekly?: Partial<import('../weekly').Weekly>;
  id?: number | string;
  workItemId: string;
  name: string;
  lineName: string;
  templateKey: string;
  templateName: string;
  source: IpdProjectSource;
  grade: IpdProjectGrade;
  planningProductCode: string | null;
  projectMembers?: string[];
  lpdtRoleCode: string | null;
  stage: string;
  status: 'open' | 'done' | 'archived';
  projectCategory?: RdProjectCategory;
  isKeyProject?: boolean;
  plannedReleaseDate: string | null;
  od?: number;
  pvtDate?: string | null;
  lockVersion: number;
  localEditedFields?: string[];
  localEditedAt?: string | null;
  localEditedBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface IpdWorkflowNodeRecord {
  note?: string;
  syncState?: 'synced' | 'local' | 'queued' | 'awaiting_echo' | 'failed';
  syncedEditable?: boolean;
  id?: number | string;
  projectWorkItemId: string;
  nodeKey: string;
  code: string;
  name: string;
  stageKey: IpdPhaseKey;
  stageLabel: string;
  laneKey: IpdSwimlaneKey;
  nodeType: IpdNodeType;
  status: IpdNodeStatus;
  source: IpdProjectSource;
  ownerRole: string;
  isTailoredOut: boolean;
  plannedStart: string | null;
  plannedEnd: string | null;
  actualStart: string | null;
  actualEnd: string | null;
  progressDone: number;
  progressTotal: number;
  lockVersion: number;
  preReviewStage?: IpdPreReviewStage | null;
  autoRules?: IpdAutoCheckRule[];
  parentNodeKey?: string | null;
  isSummary?: boolean;
  planLevel?: string | null;
  wbsLevel?: number;
  wbsLinked?: boolean;
  reviewType?: string | null;
  archived?: boolean;
  legacySnapshotId?: string | null;
}

export interface IpdNodeDeliverable {
  id?: number | string;
  projectWorkItemId: string;
  nodeKey: string;
  deliverableName: string;
  artifactKind: IpdDeliverableArtifactKind;
  artifactRefId: string;
  isRequired: boolean;
  autoCheckRule?: IpdAutoCheckRule | null;
  lastVerifiedStatus: 'pass' | 'block' | 'pending';
  lastVerifiedAt: string | null;
  boundByUserId: string | null;
  boundByRole: string;
  note?: string | null;
}

export interface IpdReviewCriterionBinding {
  nodeKey?: string;
  nodeKeys?: string[];
  nodeCode?: string;
  nodeName?: string;
  category?: string;
}

export interface IpdPreReviewCriterionTemplate extends IpdReviewCriterionBinding {
  itemKey: string;
  stage: IpdPreReviewStage;
  sortOrder: number;
  title: string;
  isVeto: boolean;
  checkMode: IpdPreReviewCheckMode;
  autoRule?: IpdAutoCheckRule;
  crossStageRef?: string;
  relatedDocs: string[];
  criteriaPrompt: string;
}

export interface IpdPreReviewCriterion {
  id?: number | string;
  projectWorkItemId: string;
  nodeKey: string;
  itemKey: string;
  stage: IpdPreReviewStage;
  sortOrder: number;
  title: string;
  isVeto: boolean;
  checkMode: IpdPreReviewCheckMode;
  autoRule?: IpdAutoCheckRule | null;
  crossStageRef?: string | null;
  relatedDocs: string[];
  criteriaPrompt: string;
  verdict: IpdPreReviewVerdict;
  isChecked: boolean;
  checkedByRole: string | null;
  checkedByUserId: string | null;
  checkedAt: string | null;
  evidenceNote: string | null;
}

export interface IpdPreReviewRun {
  id?: number | string;
  runKey: string;
  projectWorkItemId: string;
  nodeKey: string;
  stage: IpdPreReviewStage;
  status: 'running' | 'completed' | 'failed';
  passCount: number;
  failCount: number;
  pendingCount: number;
  vetoFailedCount: number;
  summaryText: string;
  triggerUserId: string | null;
  triggerRole: string;
  resultsSnapshot: Array<{
    itemKey: string;
    title: string;
    isVeto: boolean;
    verdict: IpdPreReviewVerdict;
    evidenceNote?: string | null;
  }>;
  startedAt: string;
  finishedAt: string | null;
}

export interface IpdNodeComment {
  id?: number | string;
  projectWorkItemId: string;
  nodeKey: string;
  authorUserId: string | null;
  authorRole: string;
  mentionRoles: string[];
  body: string;
  sourceChannel: IpdSourceChannel;
  feishuMessageId: string | null;
  createdAt: string;
}

export interface IpdNodeAuditLog {
  id?: number | string;
  projectWorkItemId: string;
  nodeKey: string;
  action: IpdAuditAction;
  actorUserId: string | null;
  actorRole: string;
  sourceChannel: IpdSourceChannel;
  beforeJson: Record<string, unknown> | null;
  afterJson: Record<string, unknown> | null;
  idempotencyKey: string | null;
  createdAt: string;
}

// ==================== TR Gate Verification Types ====================

export interface IpdTrGateCheckItem {
  key: string;
  source: 'plm_auto' | 'prereview_checklist' | 'prereview_run' | 'deliverable';
  label: string;
  status: 'pass' | 'fail' | 'pending';
  isVeto: boolean;
  autoRule?: IpdAutoCheckRule;
  detail: string;
  refIds?: string[];
}

export interface IpdTrGateBlocker {
  code: string;
  source: 'plm_auto' | 'prereview_checklist' | 'prereview_run' | 'deliverable';
  label: string;
  isVeto: boolean;
  detail: string;
  autoRule?: IpdAutoCheckRule;
  refIds?: string[];
}

export interface IpdTrGateVerdict {
  projectId: string;
  nodeKey: string;
  nodeName: string;
  stageName: string;
  canPass: boolean;
  blockers: IpdTrGateBlocker[];
  vetoFailures: IpdTrGateBlocker[];
  checks: IpdTrGateCheckItem[];
  summary: {
    totalChecks: number;
    passedChecks: number;
    failedChecks: number;
    pendingChecks: number;
    vetoFailureCount: number;
  };
  evaluatedAt: string;
}

// ==================== Feishu Interactive Card Action Types ====================

export const IpdFeishuCardKindSchema = z.enum([
  'tr_review',
  'node_assignment',
  'delay_alert',
  'result_notice',
]);
export type IpdFeishuCardKind = z.infer<typeof IpdFeishuCardKindSchema>;

export const IpdFeishuCardActionTypeSchema = z.enum([
  'approve_tr',
  'reject_tr',
  'update_status',
]);
export type IpdFeishuCardActionType = z.infer<typeof IpdFeishuCardActionTypeSchema>;

export const IpdFeishuCardActionPayloadSchema = z
  .object({
    action: IpdFeishuCardActionTypeSchema,
    projectId: z.string().trim().min(1).max(80),
    nodeKey: z.string().trim().min(1).max(80),
    expectedLockVersion: z.number().int().min(1),
    targetUserId: z.string().trim().min(1).max(80),
    decision: IpdTrDecisionSchema.optional(),
    targetStatus: IpdNodeStatusSchema.optional(),
    nonce: z.string().trim().min(8).max(96),
    issuedAt: z.number().int().positive(),
    expiresAt: z.number().int().positive(),
  })
  .strict();
export type IpdFeishuCardActionPayload = z.infer<typeof IpdFeishuCardActionPayloadSchema>;

export const IpdFeishuCardActionSchema = IpdFeishuCardActionPayloadSchema.extend({
  signature: z.string().trim().regex(/^[a-f0-9]{64}$/i),
}).strict();
export type IpdFeishuCardAction = z.infer<typeof IpdFeishuCardActionSchema>;

// ==================== Service Input Zod Schemas ====================

const IsoDateStringSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/, '日期格式须为 ISO-8601');

export const CreateNativeProjectInputSchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    lineName: z.string().trim().min(1).max(80),
    grade: IpdProjectGradeSchema.default('A'),
    templateKey: z.string().trim().min(1).max(80).default('ipd_product_dev_flow_20260923'),
    planningProductCode: z.string().trim().min(1).max(80).nullable().optional(),
    lpdtRoleCode: z.string().trim().min(1).max(80).nullable().optional(),
    isKeyProject: z.boolean().optional(),
    projectCategory: IpdProjectCategorySchema.optional(),
    plannedReleaseDate: IsoDateStringSchema.nullable().optional(),
    tailoredOutNodeKeys: z.array(z.string().trim().min(1).max(64)).max(200).optional(),
    workItemId: z
      .string()
      .trim()
      .regex(/^NAT-[A-Za-z0-9_-]{3,56}$/, '原生项目编号必须以 NAT- 开头且长度 7~60')
      .optional(),
  })
  .strict();
export type CreateNativeProjectInput = z.input<typeof CreateNativeProjectInputSchema>;

const OptionalProjectDateSchema = z
  .union([IsoDateStringSchema, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === '' ? null : v));

const OptionalProjectTextSchema = (maxLen: number) =>
  z
    .union([z.string().trim().max(maxLen), z.null()])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === '' ? null : v));

export const IpdProjectStatusSchema = z.enum(['open', 'done', 'archived']);
export type IpdProjectStatus = z.infer<typeof IpdProjectStatusSchema>;

export const ProjectMembersSchema = z.array(
  z.string().trim().min(1).max(80).regex(/^[\p{L}\p{M} .·'’-]+$/u, '请使用成员显示名'),
).max(200).transform(names => [...new Set(names)]);

export const UpdateIpdProjectInputSchema = z
  .object({
    weekly: weeklySchema.optional(),
    projectId: z.string().trim().min(1).max(120),
    expectedLockVersion: z.number().int().min(1),
    name: z.string().trim().min(2).max(160).optional(),
    stage: z.string().trim().min(1).max(60).optional(),
    status: IpdProjectStatusSchema.optional(),
    lineName: z.string().trim().min(1).max(80).optional(),
    plannedReleaseDate: OptionalProjectDateSchema,
    pvtDate: OptionalProjectDateSchema,
    lpdtRoleCode: OptionalProjectTextSchema(80),
    projectMembers: ProjectMembersSchema.optional(),
    isKeyProject: z.boolean().optional(),
    projectCategory: IpdProjectCategorySchema.optional(),
    grade: IpdProjectGradeSchema.optional(),
    planningProductCode: OptionalProjectTextSchema(120),
  })
  .strict();
export type UpdateIpdProjectInput = z.input<typeof UpdateIpdProjectInputSchema>;

export const UpdateWorkflowNodeInputSchema = z
  .object({
    projectId: z.string().trim().min(1).max(80),
    nodeKey: z.string().trim().min(1).max(80),
    expectedLockVersion: z.number().int().min(1),
    status: IpdNodeStatusSchema.optional(),
    ownerRole: z.string().trim().min(1).max(80).optional(),
    plannedStart: IsoDateStringSchema.nullable().optional(),
    plannedEnd: IsoDateStringSchema.nullable().optional(),
    actualStart: IsoDateStringSchema.nullable().optional(),
    actualEnd: IsoDateStringSchema.nullable().optional(),
    isTailoredOut: z.boolean().optional(),
    note: z.string().trim().max(500).optional(),
    sourceChannel: IpdSourceChannelSchema.optional(),
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .strict();
export type UpdateWorkflowNodeInput = z.infer<typeof UpdateWorkflowNodeInputSchema>;

export const BindNodeDeliverableInputSchema = z
  .object({
    projectId: z.string().trim().min(1).max(80),
    nodeKey: z.string().trim().min(1).max(80),
    expectedLockVersion: z.number().int().min(1).optional(),
    deliverableName: z.string().trim().min(1).max(200),
    artifactKind: IpdDeliverableArtifactKindSchema,
    artifactRefId: z.string().trim().min(1).max(120),
    isRequired: z.boolean().default(true),
    autoCheckRule: IpdAutoCheckRuleSchema.nullable().optional(),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .strict();
export type BindNodeDeliverableInput = z.input<typeof BindNodeDeliverableInputSchema>;

export const AddNodeCommentInputSchema = z
  .object({
    projectId: z.string().trim().min(1).max(80),
    nodeKey: z.string().trim().min(1).max(80),
    body: z.string().trim().min(1).max(2000),
    mentionRoles: z.array(z.string().trim().min(1).max(60)).max(12).default([]),
    sourceChannel: IpdSourceChannelSchema.default('workbench'),
    feishuMessageId: z.string().trim().max(128).nullable().optional(),
  })
  .strict();
export type AddNodeCommentInput = z.input<typeof AddNodeCommentInputSchema>;

export const TogglePreReviewItemInputSchema = z
  .object({
    projectId: z.string().trim().min(1).max(80),
    nodeKey: z.string().trim().min(1).max(80),
    itemKey: z.string().trim().min(1).max(120),
    expectedLockVersion: z.number().int().min(1).optional(),
    verdict: IpdPreReviewVerdictSchema.optional(),
    isChecked: z.boolean().optional(),
    evidenceNote: z.string().trim().max(1000).nullable().optional(),
  })
  .strict()
  .refine((val) => val.verdict !== undefined || val.isChecked !== undefined, {
    message: '必须提供 verdict 或 isChecked',
  });
export type TogglePreReviewItemInput = z.infer<typeof TogglePreReviewItemInputSchema>;

export const ApproveTrGateInputSchema = z
  .object({
    decision: IpdTrDecisionSchema,
    expectedLockVersion: z.number().int().min(1),
    comment: z.string().trim().max(1000).optional(),
    sourceChannel: IpdSourceChannelSchema.default('workbench'),
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .strict();
export type ApproveTrGateInput = z.input<typeof ApproveTrGateInputSchema>;

/**
 * Untrusted client payload from Feishu Interactive Card callback.
 * NEVER carries actor roles — the server MUST resolve the authenticated IpdActor separately.
 */
export const FeishuCardCallbackInputSchema = z
  .object({
    openMessageId: z.string().trim().min(1).max(128).optional(),
    action: IpdFeishuCardActionSchema,
    comment: z.string().trim().max(500).optional(),
  })
  .strict();
export type FeishuCardCallbackInput = z.infer<typeof FeishuCardCallbackInputSchema>;

const projectList = z.array(z.string().trim().min(1).max(120)).min(1).max(100).optional();
const templateSelector = z.string().trim().min(1).max(80).optional();

export const RematchProjectsInputSchema = z
  .object({
    projectIds: projectList,
    projectCodes: projectList,
    targetTemplateKey: templateSelector,
    targetTemplate: templateSelector,
    dryRun: z.boolean().optional(),
    dry_run: z.boolean().optional(),
    reason: z.string().trim().max(500).optional(),
    requireTemplateName: z.string().trim().min(1).max(120).optional(),
    excludeTest: z.boolean().default(true),
  })
  .strict()
  .refine(v => Boolean(v.projectIds) !== Boolean(v.projectCodes), { message: '请指定一种项目白名单' })
  .refine(v => !v.targetTemplate || !v.targetTemplateKey, { message: '请仅指定一种目标模板参数' })
  .refine(v => v.dryRun === undefined || v.dry_run === undefined, { message: '请仅指定一种预演参数' })
  .transform(({ dry_run, ...v }) => ({ ...v, dryRun: v.dryRun ?? dry_run ?? true }));
export type RematchProjectsInput = z.input<typeof RematchProjectsInputSchema>;

export const RollbackProjectRematchInputSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120).optional(),
    projectIds: projectList,
    projectCodes: projectList,
    legacySnapshotId: z.string().trim().min(1).max(120).optional(),
    dryRun: z.boolean().optional(),
    dry_run: z.boolean().optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine(v => [v.projectId, v.projectIds, v.projectCodes].filter(Boolean).length === 1, {
    message: '请指定 projectId、projectIds 或 projectCodes 中的一种',
  })
  .refine(v => v.dryRun === undefined || v.dry_run === undefined, { message: '请仅指定一种预演参数' })
  .transform(({ dry_run, ...v }) => ({ ...v, dryRun: v.dryRun ?? dry_run ?? false }));
export type RollbackProjectRematchInput = z.input<typeof RollbackProjectRematchInputSchema>;
