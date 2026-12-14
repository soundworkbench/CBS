import { parseReviewNodeCommentId } from './reviewNode';
import { z } from 'zod';

export const COLLAB_ENTITY_TYPES = [
  'project',
  'task',
  'issue',
  'review_node',
  'drawing_pkg',
  'ecr',
  'ecn',
] as const;

export type CollabEntityType = (typeof COLLAB_ENTITY_TYPES)[number];

export const ESCALATION_SCAN_ENTITY_TYPES = [
  'task',
  'issue',
  'review_node',
  'compliance_cert',
] as const;

export type EscalationScanEntityType = (typeof ESCALATION_SCAN_ENTITY_TYPES)[number];

export const ESCALATION_ENTITY_TYPES = [
  ...COLLAB_ENTITY_TYPES,
  'timesheet',
  'compliance_cert',
] as const;

export type EscalationEntityType = (typeof ESCALATION_ENTITY_TYPES)[number];

export const ESCALATION_LEVELS = ['L1_soon', 'L2_overdue', 'L3_manager'] as const;

export type EscalationLevel = (typeof ESCALATION_LEVELS)[number];

export const DELIVERY_MODES = [
  'dry_run',
  'allowlist_sent',
  'blocked_non_allowlist',
  'live_sent',
] as const;

export type DeliveryMode = (typeof DELIVERY_MODES)[number];

export const COMMENT_MAX_BODY_LENGTH = 4000;
export const COMMENT_DELETED_PLACEHOLDER = '该评论已撤回';
export const DEFAULT_WORKBENCH_BASE_URL = 'https://app.example.com/rd-workbench';

export const COLLAB_ENTITY_LABELS: Readonly<Record<EscalationEntityType, string>> = {
  project: '研发项目',
  task: '研发任务',
  issue: '缺陷/问题',
  review_node: '阶段评审节点',
  drawing_pkg: '受控图纸包',
  ecr: '工程变更申请 (ECR)',
  ecn: '工程变更单 (ECN)',
  compliance_cert: '合规认证证书',
  timesheet: '每日工时',
};

export const ESCALATION_LEVEL_LABELS: Readonly<Record<EscalationLevel, string>> = {
  L1_soon: 'L1 临期提醒 (≤3天)',
  L2_overdue: 'L2 逾期催办 (1–3天)',
  L3_manager: 'L3 超期升级 (>3天)',
};

export const DELIVERY_MODE_LABELS: Readonly<Record<DeliveryMode, string>> = {
  dry_run: '干跑预演 (dry_run)',
  allowlist_sent: '白名单已直达',
  blocked_non_allowlist: '非白名单已阻断',
  live_sent: '全量已直达',
};

// ==================== Mention & Comment Schemas ====================

export const CommentMentionInputSchema = z.object({
  userId: z
    .union([z.string().trim().min(1).max(64), z.number().int().positive()])
    .transform((v) => String(v)),
  displayName: z.string().trim().min(1).max(80),
  feishuOpenId: z.string().trim().min(1).max(128).nullable().optional(),
});

export interface CommentMention {
  userId: string;
  displayName: string;
  feishuOpenId: string | null;
}

export interface MentionCandidate {
  userId: string;
  displayName: string;
  roleTitle?: string;
  feishuOpenId?: string | null;
}

export const CommentListRequestSchema = z.object({
  entityType: z.enum(COLLAB_ENTITY_TYPES),
  entityId: z.string().trim().min(1).max(528),
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(50),
});

export type CommentListRequest = z.infer<typeof CommentListRequestSchema>;

export const CommentCreateRequestSchema = z.object({
  entityType: z.enum(COLLAB_ENTITY_TYPES),
  entityId: z.string().trim().min(1).max(528),
  parentCommentId: z.coerce.number().int().positive().nullable().optional(),
  body: z
    .string()
    .transform((s) => s.trim())
    .refine((s) => s.length > 0, { message: '评论内容不能为空' })
    .refine((s) => s.length <= COMMENT_MAX_BODY_LENGTH, {
      message: `评论内容不得超过 ${COMMENT_MAX_BODY_LENGTH} 字`,
    }),
  mentions: z.array(CommentMentionInputSchema).max(50).optional().default([]),
  entityTitle: z.string().trim().max(200).optional(),
  projectId: z.string().trim().max(128).optional(),
  dryRun: z.boolean().optional(),
});

export type CommentCreateRequest = z.infer<typeof CommentCreateRequestSchema>;

export const CommentDeleteRequestSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export type CommentDeleteRequest = z.infer<typeof CommentDeleteRequestSchema>;

export interface CollabCommentRecord {
  id: number;
  entityType: CollabEntityType;
  entityId: string;
  parentCommentId: number | null;
  body: string;
  mentions: CommentMention[];
  authorUserId: string;
  authorName: string;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CommentListResponse {
  mentionCandidates?: MentionCandidate[];
  items: CollabCommentRecord[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

// ==================== Feishu Card & Dispatch Guard Types ====================

export interface FeishuGuardPolicySnapshot {
  liveEnabled: boolean;
  allowAll: boolean;
  allowlistCount: number;
  safeDefaultActive: boolean;
  modeLabel: string;
}

export interface FeishuCardPayload {
  schema: '2.0';
  config: {
    wide_screen_mode: boolean;
    update_multi?: boolean;
  };
  header: {
    template: 'blue' | 'orange' | 'red' | 'indigo' | 'grey';
    title: {
      tag: 'plain_text';
      content: string;
    };
    subtitle?: {
      tag: 'plain_text';
      content: string;
    };
  };
  body: {
    elements: Array<Record<string, unknown>>;
  };
}

export interface FeishuDispatchOutcome {
  deliveryMode: DeliveryMode;
  sent: boolean;
  deduped: boolean;
  logId: number | null;
  dedupeKey: string;
  entityType: EscalationEntityType;
  entityId: string;
  escalationLevel: EscalationLevel;
  recipientName: string;
  recipientOpenId: string | null;
  deepLink: string;
  cardPreview: FeishuCardPayload;
  reason: string;
}

export interface CommentCreateResponse {
  comment: CollabCommentRecord;
  dispatches: FeishuDispatchOutcome[];
  policySnapshot: FeishuGuardPolicySnapshot;
}

export interface CommentDeleteResponse {
  comment: CollabCommentRecord;
  retracted: boolean;
}

// ==================== Escalation Scan & Log Schemas ====================

export const EscalationScanRequestSchema = z.object({
  dryRun: z.boolean().optional().default(true),
  entityTypes: z.array(z.enum(ESCALATION_SCAN_ENTITY_TYPES)).min(1).max(4).optional(),
  asOfDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式必须为 YYYY-MM-DD')
    .optional(),
  limit: z.coerce.number().int().min(1).max(500).optional().default(200),
});

export type EscalationScanRequest = z.infer<typeof EscalationScanRequestSchema>;

export const EscalationLogsListRequestSchema = z.object({
  escalationLevel: z.enum(ESCALATION_LEVELS).optional(),
  deliveryMode: z.enum(DELIVERY_MODES).optional(),
  entityType: z.enum(ESCALATION_ENTITY_TYPES).optional(),
  entityId: z.string().trim().max(128).optional(),
  q: z.string().trim().max(128).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(50),
});

export type EscalationLogsListRequest = z.infer<typeof EscalationLogsListRequestSchema>;

export interface EscalationLogRecord {
  id: number;
  dedupeKey: string;
  entityType: EscalationEntityType;
  entityId: string;
  escalationLevel: EscalationLevel;
  recipientName: string;
  recipientOpenId: string | null;
  deepLink: string;
  deliveryMode: DeliveryMode;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface EscalationDeliveryBreakdown {
  dry_run: number;
  allowlist_sent: number;
  blocked_non_allowlist: number;
  live_sent: number;
}

export interface EscalationLevelBreakdown {
  L1_soon: number;
  L2_overdue: number;
  L3_manager: number;
}

export interface EscalationScanSummary {
  runDate: string;
  dryRunRequested: boolean;
  policySnapshot: FeishuGuardPolicySnapshot;
  scannedCounts: Record<EscalationScanEntityType, number>;
  candidatesFound: number;
  createdLogs: number;
  skippedDuplicateCount: number;
  deliveryBreakdown: EscalationDeliveryBreakdown;
  levelBreakdown: EscalationLevelBreakdown;
  dispatches: FeishuDispatchOutcome[];
}

export interface EscalationLogsListResponse {
  items: EscalationLogRecord[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  policySnapshot: FeishuGuardPolicySnapshot;
  deliveryBreakdown: EscalationDeliveryBreakdown;
  levelBreakdown: EscalationLevelBreakdown;
}

// ==================== Deep Link & Plain Text Helpers ====================

export function buildEntityDeepLink(
  entityType: EscalationEntityType,
  entityId: string,
  options: {
    baseUrl?: string;
    projectId?: string;
    commentId?: number;
  } = {},
): string {
  const base = (options.baseUrl ?? DEFAULT_WORKBENCH_BASE_URL).replace(/\/+$/, '');
  const id = encodeURIComponent(entityId.trim());
  const commentSuffix =
    options.commentId && Number.isInteger(options.commentId)
      ? `&commentId=${options.commentId}`
      : '';

  switch (entityType) {
    case 'project':
      return `${base}#projects?projectId=${id}${commentSuffix}`;
    case 'task':
      return `${base}#tasks?taskId=${id}${commentSuffix}`;
    case 'issue':
      return `${base}#issues?issueId=${id}${commentSuffix}`;
    case 'review_node': {
      const proj = options.projectId
        ? `projectId=${encodeURIComponent(options.projectId.trim())}&`
        : '';
      return `${base}#flow?${proj}node=${encodeURIComponent(parseReviewNodeCommentId(entityId)?.[1] ?? entityId)}${commentSuffix}`;
    }
    case 'drawing_pkg':
      return `${base}#plm/cad?pkgId=${id}${commentSuffix}`;
    case 'ecr':
      return `${base}#plm/ecn?ecrId=${id}${commentSuffix}`;
    case 'ecn':
      return `${base}#plm/ecn?ecnId=${id}${commentSuffix}`;
    case 'timesheet':
      return base + '#timesheet';
    case 'compliance_cert':
      return `${base}#plm/quality?certNo=${id}${commentSuffix}`;
    default:
      return `${base}#projects?ref=${id}${commentSuffix}`;
  }
}

export function buildEscalationDedupeKey(
  runDate: string,
  entityType: EscalationEntityType,
  entityId: string,
  escalationLevel: EscalationLevel,
): string {
  return `${runDate}:${entityType}:${entityId}:${escalationLevel}`;
}
