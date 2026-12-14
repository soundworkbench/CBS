import { z } from 'zod';

// ==================== Shared Enums & Constants ====================

export const DEFECT_SOURCE_ORIGINS = ['ipd', 'plm_dvt'] as const;
export type DefectSourceOrigin = (typeof DEFECT_SOURCE_ORIGINS)[number];

export const DEFECT_SOURCE_ORIGIN_LABELS: Readonly<Record<DefectSourceOrigin, string>> = {
  ipd: 'IPD 研发问题',
  plm_dvt: 'PLM DVT 缺陷',
};

export const DEFECT_SYNC_STATUSES = ['unlinked', 'linked', 'synced', 'conflict'] as const;
export type DefectSyncStatus = (typeof DEFECT_SYNC_STATUSES)[number];

export const DEFECT_BRIDGE_PERSISTED_STATUSES = ['linked', 'synced', 'conflict'] as const;
export type DefectBridgePersistedStatus = (typeof DEFECT_BRIDGE_PERSISTED_STATUSES)[number];

export const DEFECT_SYNC_STATUS_LABELS: Readonly<Record<DefectSyncStatus, string>> = {
  unlinked: '单侧台账',
  linked: '已关联',
  synced: '双表同步',
  conflict: '状态差异',
};

export const UNIFIED_DEFECT_SEVERITIES = ['S0', 'S1', 'S2', 'S3'] as const;
export type UnifiedDefectSeverity = (typeof UNIFIED_DEFECT_SEVERITIES)[number];

export const UNIFIED_DEFECT_SEVERITY_LABELS: Readonly<Record<UnifiedDefectSeverity, string>> = {
  S0: 'S0 致命',
  S1: 'S1 严重',
  S2: 'S2 一般',
  S3: 'S3 建议',
};

export const UNIFIED_DEFECT_STATUSES = [
  'open',
  'analyzing',
  'fixing',
  'verifying',
  'closed',
] as const;
export type UnifiedDefectStatus = (typeof UNIFIED_DEFECT_STATUSES)[number];

export const UNIFIED_DEFECT_STATUS_LABELS: Readonly<Record<UnifiedDefectStatus, string>> = {
  open: '待分诊',
  analyzing: '定级/根因分析',
  fixing: '整改/CAPA中',
  verifying: '回归验证中',
  closed: '已闭环',
};

export const FEISHU_APPROVAL_TARGET_TYPES = [
  'ipd_review',
  'plm_ecr',
  'plm_ecn',
  'drawing_signoff',
] as const;
export type FeishuApprovalTargetType = (typeof FEISHU_APPROVAL_TARGET_TYPES)[number];

export const FEISHU_APPROVAL_TARGET_LABELS: Readonly<Record<FeishuApprovalTargetType, string>> = {
  ipd_review: 'IPD 阶段评审',
  plm_ecr: 'PLM 变更申请 (ECR)',
  plm_ecn: 'PLM 变更单 (ECN)',
  drawing_signoff: '图纸发布包会签',
};

export const FEISHU_APPROVAL_CARD_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'expired',
  'cancelled',
] as const;
export type FeishuApprovalCardStatus = (typeof FEISHU_APPROVAL_CARD_STATUSES)[number];

export const FEISHU_APPROVAL_STATUS_LABELS: Readonly<Record<FeishuApprovalCardStatus, string>> = {
  pending: '待审批',
  approved: '已同意',
  rejected: '已驳回',
  expired: '已过期',
  cancelled: '已撤销',
};

export const FEISHU_DELIVERY_MODES = ['dry_run', 'allowlist_sent', 'live_sent'] as const;
export type FeishuDeliveryMode = (typeof FEISHU_DELIVERY_MODES)[number];

export const FEISHU_DELIVERY_MODE_LABELS: Readonly<Record<FeishuDeliveryMode, string>> = {
  dry_run: '干跑演练 (防打扰)',
  allowlist_sent: '白名单实发',
  live_sent: '生产实发',
};

// ==================== Unified Defect Records & Filters ====================

export interface UnifiedDefectRecord {
  unifiedCode: string;
  bridgeId: number | null;
  sourceOrigin: DefectSourceOrigin;
  bridged: boolean;
  syncStatus: DefectSyncStatus;
  ipdIssueId: number | null;
  ipdIssueCode: string | null;
  ipdSourceType: string | null;
  ipdStatus: string | null;
  ipdLockVersion: number | null;
  plmDefectId: number | null;
  plmIssueNo: string | null;
  plmStatus: string | null;
  stage: string | null;
  title: string;
  severity: UnifiedDefectSeverity;
  status: UnifiedDefectStatus;
  projectId: string;
  materialCode: string;
  rootCause: string;
  capaAction: string;
  ownerName: string;
  linkedEcrNo: string | null;
  linkedEcnNo: string | null;
  lastSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UnifiedDefectListFilter {
  sourceOrigin?: 'all' | DefectSourceOrigin;
  severity?: 'ALL' | UnifiedDefectSeverity;
  status?: 'ALL' | UnifiedDefectStatus;
  projectId?: string;
  material?: string;
  q?: string;
}

export interface UnifiedDefectListResponse {
  total: number;
  openCount: number;
  criticalOpenCount: number;
  bridgedCount: number;
  conflictCount: number;
  countsByOrigin: Record<DefectSourceOrigin, number>;
  countsBySeverity: Record<UnifiedDefectSeverity, number>;
  items: UnifiedDefectRecord[];
}

export interface DefectBridgeLinkRecord {
  id: number;
  ipdIssueId: number | null;
  plmDefectId: number | null;
  unifiedCode: string;
  sourceOrigin: DefectSourceOrigin;
  syncStatus: DefectBridgePersistedStatus;
  lastSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UnifiedDefectStatusAudit {
  beforeIpdStatus: string | null;
  afterIpdStatus: string | null;
  beforePlmStatus: string | null;
  afterPlmStatus: string | null;
  actorUserId: string | null;
  actorName: string;
  syncedAt: string;
  comment: string | null;
}

export interface UnifiedDefectSyncResponse {
  ok: true;
  operation: UnifiedDefectSyncInput['operation'];
  alreadyBridged?: boolean;
  bridge: DefectBridgeLinkRecord | null;
  defect: UnifiedDefectRecord;
  audit?: UnifiedDefectStatusAudit;
}

export const UnifiedDefectSyncSchema = z.discriminatedUnion('operation', [
  z
    .object({
      operation: z.literal('upgrade_to_plm_dvt'),
      ipdIssueId: z.number().int().positive(),
      material: z.string().trim().max(120).optional(),
      stage: z.enum(['EVT', 'DVT', 'PVT', '量产']).optional(),
      capaAction: z.string().trim().max(2000).optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal('bridge_to_ipd'),
      plmDefectId: z.number().int().positive(),
      sourceType: z
        .enum(['hardware_dvt', 'software_bug', 'customer_complaint', 'risk'])
        .optional(),
      projectId: z.string().trim().max(120).optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal('link_existing'),
      ipdIssueId: z.number().int().positive(),
      plmDefectId: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      operation: z.literal('link_ecr'),
      ipdIssueId: z.number().int().positive().optional(),
      plmDefectId: z.number().int().positive().optional(),
      ecrNo: z.string().trim().min(1).max(80),
    })
    .strict(),
  z
    .object({
      operation: z.literal('advance_status'),
      ipdIssueId: z.number().int().positive().optional(),
      plmDefectId: z.number().int().positive().optional(),
      targetStatus: z.enum(UNIFIED_DEFECT_STATUSES),
      rootCause: z.string().trim().max(4000).optional(),
      capaAction: z.string().trim().max(4000).optional(),
      comment: z.string().trim().max(1000).optional(),
    })
    .strict(),
]);

export type UnifiedDefectSyncInput = z.infer<typeof UnifiedDefectSyncSchema>;

// ==================== Feishu Duplex Approval Cards ====================

export interface FeishuApprovalCardRecord {
  id: number;
  cardToken: string;
  targetType: FeishuApprovalTargetType;
  targetId: string;
  title: string;
  approverUserId: number | null;
  approverOpenId: string | null;
  status: FeishuApprovalCardStatus;
  decisionComment: string | null;
  decidedAt: string | null;
  decidedByName: string | null;
  deliveryMode: FeishuDeliveryMode;
  lockVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface FeishuApprovalCardListFilter {
  status?: 'ALL' | FeishuApprovalCardStatus;
  targetType?: 'ALL' | FeishuApprovalTargetType;
  deliveryMode?: 'ALL' | FeishuDeliveryMode;
  q?: string;
}

export interface FeishuApprovalCardListResponse {
  total: number;
  pendingCount: number;
  approvedCount: number;
  rejectedCount: number;
  dryRunCount: number;
  items: FeishuApprovalCardRecord[];
}

export const NumericBigIntIdSchema = z.union([
  z
    .number()
    .int()
    .positive()
    .refine((v) => Number.isSafeInteger(v), '用户 ID 超出安全整数范围'),
  z
    .string()
    .trim()
    .regex(/^\d+$/, '用户 ID 须为正整数')
    .transform((v) => Number(v))
    .refine((v) => Number.isSafeInteger(v) && v > 0, '用户 ID 超出安全整数范围'),
]);

export const FeishuApprovalDispatchSchema = z
  .object({
    targetType: z.enum(FEISHU_APPROVAL_TARGET_TYPES),
    targetId: z.string().trim().min(1, '审批目标 ID 不可为空').max(160),
    title: z.string().trim().min(1, '审批卡片标题不可为空').max(200),
    approverUserId: NumericBigIntIdSchema.nullable().optional(),
    approverOpenId: z.string().trim().max(120).nullable().optional(),
    summaryNote: z.string().trim().max(1000).optional(),
    requestedMode: z.enum(['dry_run', 'auto']).optional(),
  })
  .strict();

export type FeishuApprovalDispatchInput = z.input<typeof FeishuApprovalDispatchSchema>;

export interface FeishuDuplexCardPreview {
  schema: '2.0';
  config: {
    wide_screen_mode: boolean;
    update_multi: boolean;
  };
  header: {
    template: 'blue' | 'green' | 'orange' | 'red' | 'grey';
    title: { tag: 'plain_text'; content: string };
    subtitle: { tag: 'plain_text'; content: string };
  };
  body: {
    elements: Array<Record<string, unknown>>;
  };
}

export interface FeishuApprovalDispatchResponse {
  ok: true;
  card: FeishuApprovalCardRecord;
  delivered: boolean;
  safetyGateReason: string;
  cardPreview: FeishuDuplexCardPreview;
}

export const FeishuApprovalCallbackBodySchema = z
  .object({
    cardToken: z.string().trim().min(8).max(120),
    decision: z.enum(['approve', 'reject']),
    actorUserId: NumericBigIntIdSchema,
    actorName: z.string().trim().min(1).max(120),
    actorOpenId: z.string().trim().min(1).max(120).optional(),
    actorUnionId: z.string().trim().min(1).max(120).optional(),
    operatorUserId: NumericBigIntIdSchema.optional(),
    open_id: z.string().trim().min(1).max(120).optional(),
    union_id: z.string().trim().min(1).max(120).optional(),
    user_id: z.string().trim().min(1).max(120).optional(),
    comment: z.string().trim().max(1000).optional(),
  })
  .strict();

export type FeishuApprovalCallbackBody = z.infer<typeof FeishuApprovalCallbackBodySchema>;

export interface FeishuApprovalCallbackResponse {
  ok: true;
  outcome: 'applied' | 'already_decided';
  idempotent: boolean;
  card: FeishuApprovalCardRecord;
  targetUpdate?: {
    targetType: FeishuApprovalTargetType;
    targetId: string;
    previousStatus: string;
    nextStatus: string;
  };
  message: string;
}

export const DEFECT_FEISHU_ACTION_NAMES = [
  'unifiedDefectsList',
  'unifiedDefectSync',
  'feishuApprovalDispatch',
  'feishuApprovalCallback',
  'feishuApprovalCardsList',
] as const;

export type DefectFeishuActionName = (typeof DEFECT_FEISHU_ACTION_NAMES)[number];
