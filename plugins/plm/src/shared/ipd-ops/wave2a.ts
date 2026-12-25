import { z } from 'zod';
import type { IpdReviewCriterionBinding } from '../ipd/types';
import {
  IPD_ISSUE_SEVERITIES,
  IPD_ISSUE_PRIORITIES,
  IpdTimesheetCreateSchema,
  IPD_ISSUE_STATUSES,
  IPD_TASK_PRIORITIES,
  IPD_TASK_STATUSES,
  IPD_TASK_TYPES,
  taskTextFields,
  isValidCalendarDate,
  type IpdTaskRecord,
  type WritebackCapabilities,
} from './types';

// ==================== Common Wave 2A Types ====================

export const IPD_SOURCE_SYSTEMS = ['native', 'meegle'] as const;
export type IpdSourceSystem = (typeof IPD_SOURCE_SYSTEMS)[number];

const IsoDateStringSchema = z
  .string()
  .trim()
  .refine(isValidCalendarDate, '日期必须为有效的 YYYY-MM-DD 公历日期');

const OptionalDateStringSchema = z
  .union([IsoDateStringSchema, z.literal(''), z.null()])
  .optional()
  .transform((val) => (val === '' || val === undefined ? null : val));

const PartialDateStringSchema = z
  .union([IsoDateStringSchema, z.literal(''), z.null()])
  .optional()
  .transform((val) => (val === undefined ? undefined : val === '' ? null : val));

const OptionalNullableString = (max: number) =>
  z
    .union([z.string().trim().max(max), z.null()])
    .optional()
    .transform((val) => (val === '' || val === undefined ? null : val));

const PartialNullableString = (max: number) =>
  z
    .union([z.string().trim().max(max), z.null()])
    .optional()
    .transform((val) => (val === undefined ? undefined : val === '' ? null : val));

// ==================== 1. IPD Requirements (rd_ipd_requirements) ====================

export const IPD_REQ_LAYERS = ['customer', 'product', 'system'] as const;
export type IpdReqLayer = (typeof IPD_REQ_LAYERS)[number];

export const IPD_REQ_LAYER_LABELS: Record<IpdReqLayer, string> = {
  customer: '客户需求',
  product: '产品需求',
  system: '系统需求',
};

export const IPD_REQ_SOURCES = [
  '客户需求',
  '市场规划',
  '合规标准',
  '内部优化',
  '洞察转化',
  '复盘纠偏',
] as const;
export type IpdReqSource = (typeof IPD_REQ_SOURCES)[number];

export const IPD_REQ_PRIORITIES = ['P0', 'P1', 'P2'] as const;
export type IpdReqPriority = (typeof IPD_REQ_PRIORITIES)[number];

export const IPD_REQ_STATUSES = [
  '待评审',
  '已规划',
  '开发中',
  '已验证',
  'pending_requester_acceptance',
  '已发布',
] as const;
export type IpdReqStatus = (typeof IPD_REQ_STATUSES)[number];

export const pendingAcceptance = 'pending_requester_acceptance';
export function requirementStatusLabel(value: IpdReqStatus) {
  return value === pendingAcceptance ? '待提出人验收' : value;
}

export interface IpdRequirementRecord extends WritebackCapabilities {
  canAccept?: boolean;
  returnReason?: string;
  id: number;
  reqCode: string;
  parentReqId: number | null;
  projectId: string | null;
  title: string;
  description: string;
  targetVersion?: string;
  reqLayer: IpdReqLayer;
  source: IpdReqSource;
  priority: IpdReqPriority;
  status: IpdReqStatus;
  ownerName: string;
  linkedTaskCount: number;
  sourceSystem: IpdSourceSystem;
  externalWorkItemId: string | null;
  externalItemType: string | null;
  lockVersion: number;
  syncedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IpdRequirementFacets {
  byLayer: Record<IpdReqLayer, number>;
  bySource: Record<IpdReqSource, number>;
  byPriority: Record<IpdReqPriority, number>;
  byStatus: Record<IpdReqStatus, number>;
  bySourceSystem: Record<IpdSourceSystem, number>;
}

export interface IpdRequirementListFilter {
  reqLayer?: IpdReqLayer | 'ALL';
  source?: IpdReqSource | 'ALL';
  priority?: IpdReqPriority | 'ALL';
  status?: IpdReqStatus | 'ALL';
  projectId?: string;
  parentReqId?: number;
  sourceSystem?: IpdSourceSystem | 'ALL';
  search?: string;
  q?: string;
}

export interface IpdRequirementListResponse {
  total: number;
  facets: IpdRequirementFacets;
  items: IpdRequirementRecord[];
}

export const IpdRequirementCreateSchema = z
  .object({
    reqCode: z.string().trim().min(2).max(64).optional(),
    parentReqId: z.number().int().positive().nullable().optional(),
    projectId: OptionalNullableString(120),
    title: z.string().trim().min(1).max(240),
    targetVersion: z.string().trim().max(120).optional(),
    description: z.string().trim().max(4000).default(''),
    reqLayer: z.enum(IPD_REQ_LAYERS).default('product'),
    source: z.enum(IPD_REQ_SOURCES).default('内部优化'),
    priority: z.enum(IPD_REQ_PRIORITIES).default('P1'),
    status: z.enum(IPD_REQ_STATUSES).default('待评审'),
    ownerName: z.string().trim().max(80).optional(),
    linkedTaskCount: z.number().int().min(0).max(10000).optional(),
  })
  .strict();

export type IpdRequirementCreateInput = z.input<typeof IpdRequirementCreateSchema>;

export const IpdRequirementUpdateSchema = z
  .object({
    parentReqId: z.number().int().positive().nullable().optional(),
    projectId: PartialNullableString(120),
    title: z.string().trim().min(1).max(240).optional(),
    targetVersion: z.string().trim().max(120).optional(),
    description: z.string().trim().max(4000).optional(),
    reqLayer: z.enum(IPD_REQ_LAYERS).optional(),
    source: z.enum(IPD_REQ_SOURCES).optional(),
    priority: z.enum(IPD_REQ_PRIORITIES).optional(),
    status: z.enum(IPD_REQ_STATUSES).optional(),
    acceptanceAction: z.enum(['submit', 'accept', 'return']).optional(),
    returnReason: z.string().trim().max(1000).optional(),
    ownerName: z.string().trim().max(80).optional(),
    linkedTaskCount: z.number().int().min(0).max(10000).optional(),
    lockVersion: z.number().int().positive(),
  })
  .strict();

export type IpdRequirementUpdateInput = z.input<typeof IpdRequirementUpdateSchema>;

// ==================== 2. IPD Risks (rd_ipd_risks) ====================

export const IPD_RISK_LEVELS = ['high', 'medium', 'low'] as const;
export type IpdRiskLevel = (typeof IPD_RISK_LEVELS)[number];

export const IPD_RISK_LEVEL_LABELS: Record<IpdRiskLevel, string> = {
  high: '高风险',
  medium: '中风险',
  low: '低风险',
};

export const IPD_RISK_STATUSES = ['monitoring', 'mitigating', 'triggered', 'closed'] as const;
export type IpdRiskStatus = (typeof IPD_RISK_STATUSES)[number];

export const IPD_RISK_STATUS_LABELS: Record<IpdRiskStatus, string> = {
  monitoring: '监控中',
  mitigating: '缓解中',
  triggered: '已触发',
  closed: '已关闭',
};

export interface IpdRiskRecord extends WritebackCapabilities {
  localEditedFields?: string[];
  id: number;
  riskCode: string;
  projectId: string | null;
  title: string;
  description: string;
  riskType?: string;
  riskLevel: IpdRiskLevel;
  probability?: IpdRiskLevel | null;
  impact?: IpdRiskLevel | null;
  readonly linkedTaskId?: number | null;
  readonly linkedTaskCode?: string | null;
  mitigationPlan: string;
  ownerRole?: string;
  verificationNode?: string | null;
  ownerName: string;
  ownerDepartmentName?: string;
  ownerUserId?: string | null;
  dueDate: string | null;
  status: IpdRiskStatus;
  sourceSystem: IpdSourceSystem;
  externalWorkItemId: string | null;
  externalItemType: string | null;
  lockVersion: number;
  syncedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IpdRiskConversion {
  risk: IpdRiskRecord;
  task: IpdTaskRecord;
  alreadyConverted: boolean;
}

export interface IpdRiskFacets {
  byLevel: Record<IpdRiskLevel, number>;
  byStatus: Record<IpdRiskStatus, number>;
  bySourceSystem: Record<IpdSourceSystem, number>;
}

export interface IpdRiskListFilter {
  riskLevel?: IpdRiskLevel | 'ALL';
  status?: IpdRiskStatus | 'ALL';
  projectId?: string;
  sourceSystem?: IpdSourceSystem | 'ALL';
  search?: string;
  q?: string;
}

export interface IpdRiskListResponse {
  total: number;
  openCount: number;
  highRiskCount: number;
  facets: IpdRiskFacets;
  items: IpdRiskRecord[];
}

export const IpdRiskCreateSchema = z
  .object({
    riskCode: z.string().trim().min(2).max(64).optional(),
    projectId: OptionalNullableString(120),
    title: z.string().trim().min(1).max(240),
    description: z.string().trim().max(4000).default(''),
    riskType: z.string().min(1).max(32).optional(),
    riskLevel: z.enum(IPD_RISK_LEVELS).default('medium'),
    probability: z.enum(IPD_RISK_LEVELS).nullish(),
    impact: z.enum(IPD_RISK_LEVELS).nullish(),
    mitigationPlan: z.string().trim().max(4000).default(''),
    ownerRole: z.string().trim().min(1).max(80).regex(/^[\p{L}\p{N}_-]+$/u).optional(),
    verificationNode: z.string().trim().min(1).max(120).regex(/^[\p{L}\p{N}_.-]+$/u).nullish(),
    ownerUserId: PartialNullableString(64),
    ownerName: z.string().trim().max(80).optional(),
    ownerDepartmentName: z.string().trim().min(1).max(80).optional(),
    dueDate: OptionalDateStringSchema,
    status: z.enum(IPD_RISK_STATUSES).default('monitoring'),
  })
  .strict();

export type IpdRiskCreateInput = z.input<typeof IpdRiskCreateSchema>;

export const IpdRiskUpdateSchema = z
  .object({
    projectId: PartialNullableString(120),
    title: z.string().trim().min(1).max(240).optional(),
    description: z.string().trim().max(4000).optional(),
    riskType: z.string().min(1).max(32).optional(),
    riskLevel: z.enum(IPD_RISK_LEVELS).optional(),
    probability: z.enum(IPD_RISK_LEVELS).nullish(),
    impact: z.enum(IPD_RISK_LEVELS).nullish(),
    mitigationPlan: z.string().trim().max(4000).optional(),
    ownerRole: z.string().trim().min(1).max(80).regex(/^[\p{L}\p{N}_-]+$/u).optional(),
    verificationNode: z.string().trim().min(1).max(120).regex(/^[\p{L}\p{N}_.-]+$/u).nullish(),
    ownerUserId: PartialNullableString(64),
    ownerName: z.string().trim().max(80).optional(),
    ownerDepartmentName: z.string().trim().min(1).max(80).optional(),
    dueDate: PartialDateStringSchema,
    status: z.enum(IPD_RISK_STATUSES).optional(),
    forceClose: z.boolean().optional(),
    lockVersion: z.number().int().positive(),
  })
  .strict();

export type IpdRiskUpdateInput = z.input<typeof IpdRiskUpdateSchema>;

// ==================== 3. IPD Reviews (评审) ====================

export const IPD_SIX_CHINESE_STAGES = ['概念', '计划', '开发', '验证', '试产', '发布'] as const;
export type IpdSixChineseStage = (typeof IPD_SIX_CHINESE_STAGES)[number];

export type IpdReviewGateStatus = 'not_started' | 'in_progress' | 'pre_review' | 'done' | 'blocked';
export type IpdReviewVetoStatus = 'pass' | 'veto_blocked' | 'pending';
export type IpdReviewApprovalStatus =
  | 'none'
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'expired'
  | 'cancelled';

export interface IpdReviewFlowRecord {
  projectId: string;
  projectName: string;
  projectLine: string;
  projectSource: IpdSourceSystem;
  nodeKey: string;
  nodeCode: string;
  nodeName: string;
  stage: IpdSixChineseStage | '立项';
  rawStage: string;
  status: IpdReviewGateStatus;
  ownerRole: string;
  ownerName: string;
  plannedEnd: string | null;
  actualEnd: string | null;
  delayDays: number;
  deliverables: {
    total: number;
    requiredTotal: number;
    passed: number;
    blocked: number;
    pending: number;
    completenessPct: number;
  };
  prereview: {
    total: number;
    passCount: number;
    failCount: number;
    pendingCount: number;
    vetoTotal: number;
    vetoFailedCount: number;
    vetoStatus: IpdReviewVetoStatus;
  };
  approval: {
    cardId: number | null;
    status: IpdReviewApprovalStatus;
    decidedAt: string | null;
    decidedByName: string | null;
  };
}

export interface IpdReviewFlowsListFilter {
  stage?: IpdSixChineseStage | '立项' | 'ALL';
  status?: IpdReviewGateStatus | 'ALL';
  projectId?: string;
  approvalStatus?: IpdReviewApprovalStatus | 'ALL';
  vetoStatus?: IpdReviewVetoStatus | 'ALL';
  search?: string;
  q?: string;
}

export interface IpdReviewFlowsListResponse {
  total: number;
  facets: {
    byStage: Record<IpdSixChineseStage, number> & { 立项?: number };
    byStatus: Record<IpdReviewGateStatus, number>;
    byApprovalStatus: Record<IpdReviewApprovalStatus, number>;
    byVetoStatus: Record<IpdReviewVetoStatus, number>;
  };
  items: IpdReviewFlowRecord[];
}

export interface IpdReviewDeliverableStandardItem {
  key: string;
  stage: IpdSixChineseStage;
  rawStage: string;
  sortOrder: number;
  name: string;
  isRequired: boolean;
  suggestedArtifactKind: string;
  autoRule: string | null;
  templateKey: string;
}

export interface IpdReviewCriterionStandardItem extends IpdReviewCriterionBinding {
  itemKey: string;
  stage: IpdSixChineseStage;
  rawStage: string;
  sortOrder: number;
  title: string;
  isVeto: boolean;
  checkMode: string;
  autoRule: string | null;
  crossStageRef: string | null;
  criteriaPrompt: string;
  templateKey: string;
}

export interface IpdReviewStageCriteriaGroup {
  stage: IpdSixChineseStage;
  deliverableCount: number;
  requiredDeliverableCount: number;
  criteriaCount: number;
  vetoCount: number;
  deliverables: IpdReviewDeliverableStandardItem[];
  criteria: IpdReviewCriterionStandardItem[];
}

export interface IpdReviewCriteriaListFilter {
  stage?: IpdSixChineseStage | 'ALL';
  vetoOnly?: boolean;
  checkMode?: string;
  search?: string;
  q?: string;
}

export interface IpdReviewCriteriaListResponse {
  stages: IpdSixChineseStage[];
  totalDeliverables: number;
  totalCriteria: number;
  vetoCriteriaCount: number;
  byStage: IpdReviewStageCriteriaGroup[];
  deliverables: IpdReviewDeliverableStandardItem[];
  criteria: IpdReviewCriterionStandardItem[];
}

// ==================== 4. IPD Weekly Schedule & Load (排期) ====================

export const IPD_SCHEDULE_LOAD_LEVELS = ['normal', 'full', 'overload'] as const;
export type IpdScheduleLoadLevel = (typeof IPD_SCHEDULE_LOAD_LEVELS)[number];

export const IPD_SCHEDULE_LOAD_LABELS: Record<IpdScheduleLoadLevel, string> = {
  normal: '正常',
  full: '满载',
  overload: '超载',
};

export interface IpdScheduleWeekBucket {
  weekKey: string;
  label: string;
  startDate: string;
  endDate: string;
  workdays: number;
}

export interface IpdScheduleCellTask {
  id: number;
  taskCode: string;
  title: string;
  projectId: string;
  projectName: string;
  status: string;
  priority: string;
  allocatedHours: number;
  plannedStart: string | null;
  plannedEnd: string | null;
}

export interface IpdScheduleWeeklyCell {
  weekKey: string;
  allocatedHours: number;
  capacityHours: number;
  utilizationPct: number;
  loadLevel: IpdScheduleLoadLevel;
  taskCount: number;
  tasks: IpdScheduleCellTask[];
}

export interface IpdScheduleRow {
  rowKey: string;
  rowType: 'member' | 'team';
  label: string;
  deptCode: string | null;
  deptName: string;
  budgetConfigured: boolean;
  weeklyCapacityHours: number;
  totalAllocatedHours: number;
  peakUtilizationPct: number;
  overloadWeekCount: number;
  cells: IpdScheduleWeeklyCell[];
}

export interface IpdScheduleWeeklyLoadFilter {
  startDate?: string;
  groupBy?: 'member' | 'team';
  projectId?: string;
  deptCode?: string;
  search?: string;
  q?: string;
}

export interface IpdScheduleWeeklyLoadResponse {
  startDate: string;
  groupBy: 'member' | 'team';
  weeks: IpdScheduleWeekBucket[];
  rows: IpdScheduleRow[];
  summary: {
    totalRows: number;
    normalCells: number;
    fullCells: number;
    overloadCells: number;
    peakUtilizationPct: number;
  };
}

// ==================== 5. Zero-PII Incremental Meegle Work-Item Sync ====================

export const MAX_MEEGLE_WORK_ITEMS_PER_STREAM = 500;
export const MAX_MEEGLE_WORK_ITEMS_TOTAL = 1000;

export const MeegleRequirementSyncItemSchema = z
  .object({
    externalWorkItemId: z.string().trim().min(1).max(128),
    externalItemType: z.literal('02').default('02'),
    reqCode: z.string().trim().min(2).max(64).optional(),
    parentExternalWorkItemId: PartialNullableString(128),
    projectId: PartialNullableString(120),
    title: z.string().trim().min(1).max(240),
    targetVersion: z.string().trim().max(120).optional(),
    description: z.string().trim().max(4000).default(''),
    reqLayer: z.enum(IPD_REQ_LAYERS).default('product'),
    source: z.enum(IPD_REQ_SOURCES).default('客户需求'),
    priority: z.enum(IPD_REQ_PRIORITIES).default('P1'),
    status: z.enum(IPD_REQ_STATUSES).default('待评审'),
    ownerName: z.string().trim().max(80).default(''),
    linkedTaskCount: z.number().int().min(0).max(10000).optional(),
  })
  .strict();

export const MeegleRiskSyncItemSchema = z
  .object({
    externalWorkItemId: z.string().trim().min(1).max(128),
    externalItemType: z.literal('03').default('03'),
    riskCode: z.string().trim().min(2).max(64).optional(),
    projectId: PartialNullableString(120),
    title: z.string().trim().min(1).max(240),
    description: z.string().trim().max(4000).default(''),
    riskType: z.string().trim().min(1).max(32).optional(),
    riskLevel: z.enum(IPD_RISK_LEVELS).default('medium'),
    mitigationPlan: z.string().trim().max(4000).default(''),
    ownerUserId: PartialNullableString(64),
    ownerName: PartialNullableString(80),
    dueDate: OptionalDateStringSchema,
    status: z.enum(IPD_RISK_STATUSES).default('monitoring'),
  })
  .strict();

export const MEEGLE_TASK_PRIORITIES = [...IPD_TASK_PRIORITIES, 'P3'] as const;

export const MeegleTaskSyncItemSchema = z
  .object({
    externalWorkItemId: z.string().trim().min(1).max(128),
    externalItemType: z.enum(['04', '12']).default('04'),
    externalParentWorkItemId: OptionalNullableString(128),
    taskCode: z.string().trim().min(2).max(64).optional(),
    projectId: z.string().trim().min(1).max(120),
    phase: z.string().trim().min(1).max(64).default('开发'),
    title: z.string().trim().min(1).max(240),
    ...taskTextFields,
    taskType: z.enum(IPD_TASK_TYPES).default('dev'),
    priority: z.enum(MEEGLE_TASK_PRIORITIES).default('P1'),
    status: z.enum(IPD_TASK_STATUSES).default('todo'),
    ownerRole: z.string().trim().max(80).default('研发工程师'),
    assigneeName: PartialNullableString(80),
    assigneeUserId: PartialNullableString(64),
    requirementId: OptionalNullableString(64),
    plannedStart: OptionalDateStringSchema,
    plannedEnd: OptionalDateStringSchema,
    actualEnd: OptionalDateStringSchema,
    estimatedHours: z.number().finite().min(0).max(10000).nullable().optional(),
    loggedHours: z.number().finite().min(0).max(10000).nullable().optional(),
  })
  .strict()
  .refine(item => item.externalItemType === '04' || item.priority !== 'P3', { path: ['priority'] });

const OptionalOwnerInputSchema = z
  .union([
    z.string().trim().max(240),
    z.array(z.string().trim().max(80)).max(20),
    z.null(),
  ])
  .optional();

const OptionalMemberKeyListSchema = z
  .union([
    z.string().trim().regex(/^[a-f0-9]{64}$/),
    z.array(z.string().trim().regex(/^[a-f0-9]{64}$/)).max(20),
    z.null(),
  ])
  .optional();

export const MeegleIssueSyncItemSchema = z
  .object({
    externalWorkItemId: z.string().trim().min(1).max(128),
    externalItemType: z.enum(['06', '10', '11']),
    issueCode: z.string().trim().min(2).max(64).optional(),
    sourceType: z.enum(['software_bug', 'hardware_dvt', 'customer_complaint']).optional(),
    priority: z.enum(IPD_ISSUE_PRIORITIES).default('P1'),
    severity: z.enum(IPD_ISSUE_SEVERITIES).default('S1'),
    projectId: z.string().trim().min(1).max(120),
    productCode: z.string().trim().max(80).default(''),
    title: z.string().trim().min(1).max(240),
    reproSteps: z.string().trim().max(4000).default(''),
    rootCause: z.string().trim().max(4000).default(''),
    status: z.enum(IPD_ISSUE_STATUSES).default('open'),
    ownerUserId: PartialNullableString(64),
    ownerName: PartialNullableString(240),
    ownerNames: OptionalOwnerInputSchema,
    currentStatusOperator: OptionalOwnerInputSchema,
    current_status_operator: OptionalOwnerInputSchema,
    currentOwners: OptionalOwnerInputSchema,
    current_owners: OptionalOwnerInputSchema,
    owner: OptionalOwnerInputSchema,
    ownerMemberKey: OptionalMemberKeyListSchema,
    ownerMemberKeys: OptionalMemberKeyListSchema,
  })
  .strict();

export const MeegleTimesheetSyncItemSchema = IpdTimesheetCreateSchema.pick({
  entryDate: true, hours: true, workType: true, category: true, summary: true, projectId: true,
}).partial().extend({
  externalWorkItemId: z.string().trim().min(1).max(128),
  externalItemType: z.literal('05'),
}).strict();
export type MeegleTimesheetSyncItem = z.infer<typeof MeegleTimesheetSyncItemSchema>;

export const MeegleWorkItemsSyncPayloadSchema = z
  .object({
    fetchedAt: z.string().trim().min(8).max(64).optional(),
    batchId: z.string().trim().min(1).max(120).optional(),
    watermark: z.string().trim().min(1).max(120).optional(),
    requirements: z.array(MeegleRequirementSyncItemSchema).max(MAX_MEEGLE_WORK_ITEMS_PER_STREAM).optional(),
    risks: z.array(MeegleRiskSyncItemSchema).max(MAX_MEEGLE_WORK_ITEMS_PER_STREAM).optional(),
    tasks: z.array(MeegleTaskSyncItemSchema).max(MAX_MEEGLE_WORK_ITEMS_PER_STREAM).optional(),
    timesheets: z.array(MeegleTimesheetSyncItemSchema).max(MAX_MEEGLE_WORK_ITEMS_PER_STREAM).optional(),
    issues: z.array(MeegleIssueSyncItemSchema).max(MAX_MEEGLE_WORK_ITEMS_PER_STREAM).optional(),
  })
  .strict();

export type MeegleRequirementSyncItem = z.infer<typeof MeegleRequirementSyncItemSchema>;
export type MeegleRiskSyncItem = z.infer<typeof MeegleRiskSyncItemSchema>;
export type MeegleTaskSyncItem = z.infer<typeof MeegleTaskSyncItemSchema>;
export type MeegleIssueSyncItem = z.infer<typeof MeegleIssueSyncItemSchema>;
export type MeegleWorkItemsSyncPayload = z.infer<typeof MeegleWorkItemsSyncPayloadSchema>;

export interface MeegleStreamSyncCounts {
  deferredExternalWorkItemIds?: string[];
  inserted: number;
  updated: number;
  skipped: number;
}

export interface MeegleWorkItemsSyncResponse {
  ok: true;
  fetchedAt: string;
  batchId?: string;
  watermark?: string;
  streams: {
    requirements: MeegleStreamSyncCounts;
    risks: MeegleStreamSyncCounts;
    tasks: MeegleStreamSyncCounts & { linkedParents: number };
    issues: MeegleStreamSyncCounts;
    timesheets?: MeegleStreamSyncCounts;
  };
  totals: MeegleStreamSyncCounts;
}
