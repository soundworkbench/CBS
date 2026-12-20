export const QMS_NCR_SOURCE_STAGES = ['iqc', 'ipqc', 'oqc', 'stock'] as const;
export type QmsNcrSourceStage = (typeof QMS_NCR_SOURCE_STAGES)[number];

export const QMS_NCR_STATUSES = [
  'open',
  'containment',
  'mrb_review',
  'rework_verify',
  'closed',
  'voided',
] as const;
export type QmsNcrStatus = (typeof QMS_NCR_STATUSES)[number];

export const QMS_MRB_DECISIONS = [
  'return',
  'rework',
  'sort',
  'scrap',
  'concession',
] as const;
export type QmsMrbDecision = (typeof QMS_MRB_DECISIONS)[number];

export const QMS_CAPA_MODES = ['light_capa', 'standard_8d'] as const;
export type QmsCapaMode = (typeof QMS_CAPA_MODES)[number];

export const QMS_CAPA_STATUSES = ['open', 'in_progress', 'verifying', 'closed'] as const;
export type QmsCapaStatus = (typeof QMS_CAPA_STATUSES)[number];

export const QMS_ECN_STATUSES = ['none', 'draft', 'reviewing', 'released'] as const;
export type QmsEcnStatus = (typeof QMS_ECN_STATUSES)[number];

export const QMS_SCAR_STATUSES = [
  'draft',
  'issued',
  'supplier_replied',
  'sqe_rejected',
  'verifying',
  'closed',
  'cancelled',
] as const;
export type QmsScarStatus = (typeof QMS_SCAR_STATUSES)[number];

export const QMS_SCAR_TARGET_PASS_LOTS = 3;

export const QMS_TRAINING_DOC_SOURCES = ['plm_drawing', 'qms_sop', 'manual'] as const;
export type QmsTrainingDocSource = (typeof QMS_TRAINING_DOC_SOURCES)[number];

export const QMS_TRAINING_TASK_STATUSES = ['pending', 'signed', 'overdue'] as const;
export type QmsTrainingTaskStatus = (typeof QMS_TRAINING_TASK_STATUSES)[number];

export const QMS_NCR_SOURCE_LABELS: Readonly<Record<QmsNcrSourceStage, string>> = {
  iqc: '来料检验 (IQC)',
  ipqc: '过程检验 (IPQC)',
  oqc: '出货检验 (OQC)',
  stock: '在库复检',
};

export const QMS_NCR_STATUS_LABELS: Readonly<Record<QmsNcrStatus, string>> = {
  open: '待受理',
  containment: '隔离围堵',
  mrb_review: 'MRB 评审中',
  rework_verify: '返工验证',
  closed: '已关闭',
  voided: '已作废',
};

export const QMS_MRB_DECISION_LABELS: Readonly<Record<QmsMrbDecision, string>> = {
  return: '退回供应商',
  rework: '返工返修',
  sort: '全检挑选',
  scrap: '报废处置',
  concession: '特采让步',
};

export const QMS_CAPA_MODE_LABELS: Readonly<Record<QmsCapaMode, string>> = {
  light_capa: '轻量 CAPA',
  standard_8d: '标准 8D',
};

export const QMS_CAPA_STATUS_LABELS: Readonly<Record<QmsCapaStatus, string>> = {
  open: '待启动',
  in_progress: '分析整改中',
  verifying: '效果验证中',
  closed: '已结案',
};

export const QMS_ECN_STATUS_LABELS: Readonly<Record<QmsEcnStatus, string>> = {
  none: '未关联',
  draft: '草稿编制',
  reviewing: '工程评审中',
  released: '已发布',
};

export const QMS_SCAR_STATUS_LABELS: Readonly<Record<QmsScarStatus, string>> = {
  draft: '草稿待发',
  issued: '已下发待回复',
  supplier_replied: '供应商已回复',
  sqe_rejected: 'SQE 退回重改',
  verifying: '效果验证中',
  closed: '已结案',
  cancelled: '已作废',
};

export const QMS_TRAINING_DOC_SOURCE_LABELS: Readonly<Record<QmsTrainingDocSource, string>> = {
  plm_drawing: 'PLM 受控图档',
  qms_sop: '质量体系 SOP',
  manual: '手工宣贯',
};

export const QMS_TRAINING_TASK_STATUS_LABELS: Readonly<Record<QmsTrainingTaskStatus, string>> = {
  pending: '待签收',
  signed: '已签收',
  overdue: '已逾期',
};

export const QMS_8D_STAGES: readonly { readonly stage: number; readonly code: string; readonly label: string }[] = [
  { stage: 1, code: 'D1', label: '团队组建' },
  { stage: 2, code: 'D2', label: '问题描述' },
  { stage: 3, code: 'D3', label: '围堵措施' },
  { stage: 4, code: 'D4', label: '根因分析' },
  { stage: 5, code: 'D5', label: '永久措施' },
  { stage: 6, code: 'D6', label: '措施实施' },
  { stage: 7, code: 'D7', label: '预防再发' },
  { stage: 8, code: 'D8', label: '验证结案' },
];

export interface QmsNcrRecord {
  readonly id: number;
  readonly ncrCode: string;
  readonly title: string;
  readonly sourceStage: QmsNcrSourceStage;
  readonly partCode: string;
  readonly partName: string;
  readonly whereUsedSummary: string;
  readonly lotNo: string;
  readonly defectQty: number;
  readonly plmExLocked?: boolean;
  readonly isExplosionProof: boolean;
  readonly quarantineLocation: string;
  readonly description: string;
  readonly status: QmsNcrStatus;
  readonly linkedCapaId: number | null;
  readonly linkedCapaCode: string | null;
  readonly ownerUserId: string | null;
  readonly ownerName: string;
  readonly voidReason: string;
  readonly rowVersion: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface QmsMrbReviewRecord {
  readonly id: number;
  readonly ncrId: number;
  readonly decision: QmsMrbDecision;
  readonly exDualSigned: boolean;
  readonly dualSignReason: string;
  readonly summary: string;
  readonly reviewerUserId: string | null;
  readonly reviewerRoleLabel: string;
  readonly reviewerName: string;
  readonly reviewedAt: string;
}

export interface QmsPartPlmContext {
  readonly exProof: boolean;
  readonly evidence: string[];
  readonly affectedProducts: string[];
  readonly bomUnavailable?: boolean;
}

export interface QmsCapaRecord {
  readonly serialNo?: string;
  readonly exProof?: boolean;
  readonly linkedPlmIssueCode?: string | null;
  readonly linkedEcrNo?: string;
  readonly id: number;
  readonly capaCode: string;
  readonly title: string;
  readonly mode: QmsCapaMode;
  readonly currentStage: number;
  readonly sourceNcrId: number | null;
  readonly sourceNcrCode: string;
  readonly partCode: string;
  readonly lotNo: string;
  readonly occurrenceCause: string;
  readonly escapeCause: string;
  readonly permanentActions: string;
  readonly effectivenessNote: string;
  readonly requiresEcn: boolean;
  readonly linkedEcnCode: string;
  readonly linkedEcnStatus: QmsEcnStatus;
  readonly status: QmsCapaStatus;
  readonly ownerUserId: string | null;
  readonly ownerName: string;
  readonly rowVersion: number;
  readonly closedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface QmsScarRecord {
  readonly id: number;
  readonly scarCode: string;
  readonly title: string;
  readonly supplierName: string;
  readonly supplierCode: string;
  readonly sourceNcrId: number | null;
  readonly sourceNcrCode: string;
  readonly partCode: string;
  readonly problemDescription: string;
  readonly dueAt: string | null;
  readonly status: QmsScarStatus;
  readonly containmentAction: string;
  readonly rootCause: string;
  readonly correctiveAction: string;
  readonly preventiveAction: string;
  readonly sqeReviewNote: string;
  readonly rejectCount: number;
  readonly consecutivePassLots: number;
  readonly recordedLots?: readonly string[];
  readonly hasActiveReplyToken: boolean;
  readonly tokenExpiresAt: string | null;
  readonly cancelReason: string;
  readonly createdByUserId: string | null;
  readonly createdByName: string;
  readonly ownerUserId: string | null;
  readonly ownerName: string;
  readonly rowVersion: number;
  readonly issuedAt: string | null;
  readonly repliedAt: string | null;
  readonly closedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface QmsPaginatedResult<T> {
  readonly items: T[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

export interface QmsDashboardAlert {
  readonly id: string;
  readonly entityType: 'ncr' | 'capa' | 'scar';
  readonly entityId: number;
  readonly code: string;
  readonly title: string;
  readonly partCode: string;
  readonly severity: 'danger' | 'warn';
  readonly reason: string;
  readonly path: string;
}

export interface QmsEcnGatePulse {
  readonly capaId: number;
  readonly capaCode: string;
  readonly title: string;
  readonly linkedEcnCode: string;
  readonly linkedEcnStatus: QmsEcnStatus;
  readonly status: QmsCapaStatus;
}

export interface QmsTrainingDocRecord {
  readonly id: number;
  readonly docCode: string;
  readonly docName: string;
  readonly docVersion: string;
  readonly source: QmsTrainingDocSource;
  readonly effectiveAt: string;
  readonly changeSummary: string;
  readonly publishedByUserId: string | null;
  readonly publishedByName: string;
  readonly publishedAt: string;
  readonly rowVersion: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface QmsTrainingSubscriptionRecord {
  readonly id: number;
  readonly docPattern: string;
  readonly targetGroup: string;
  readonly assigneeUserIdsJson: string;
  readonly assigneeUserIds: readonly string[];
  readonly isActive: boolean;
  readonly updatedByUserId: string | null;
  readonly updatedByName: string;
  readonly rowVersion: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface QmsTrainingTaskRecord {
  readonly id: number;
  readonly docId: number;
  readonly docCode: string;
  readonly docName: string;
  readonly docVersion: string;
  readonly source: QmsTrainingDocSource;
  readonly effectiveAt: string;
  readonly changeSummary: string;
  readonly publishedByName: string;
  readonly assigneeUserId: string;
  readonly status: QmsTrainingTaskStatus;
  readonly dueAt: string | null;
  readonly signedAt: string | null;
  readonly signedByUserId: string | null;
  readonly signedByName: string;
  readonly ackNote: string;
  readonly rowVersion: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface QmsTrainingMatrixRow {
  readonly docId: number;
  readonly docCode: string;
  readonly docName: string;
  readonly docVersion: string;
  readonly source: QmsTrainingDocSource;
  readonly effectiveAt: string;
  readonly changeSummary: string;
  readonly publishedByName: string;
  readonly publishedAt: string;
  readonly totalAssignees: number;
  readonly signedCount: number;
  readonly pendingCount: number;
  readonly overdueCount: number;
  readonly completionRate: number;
  readonly tasks: readonly QmsTrainingTaskRecord[];
}

export interface QmsTrainingEvidenceItem {
  readonly taskId: number;
  readonly docId: number;
  readonly docCode: string;
  readonly docName: string;
  readonly docVersion: string;
  readonly source: QmsTrainingDocSource;
  readonly effectiveAt: string;
  readonly assigneeUserId: string;
  readonly status: QmsTrainingTaskStatus;
  readonly dueAt: string | null;
  readonly signedAt: string | null;
  readonly signedByName: string;
  readonly ackNote: string;
}

export interface QmsTrainingEvidenceExport {
  readonly exportedAt: string;
  readonly docId: number | null;
  readonly totalRecords: number;
  readonly items: readonly QmsTrainingEvidenceItem[];
}

export interface QmsDashboardSummary {
  readonly openNcrCount: number;
  readonly explosionProofRedCount: number;
  readonly openCapaCount: number;
  readonly pendingEcnCapaCount: number;
  readonly openScarCount: number;
  readonly overdueScarCount: number;
  readonly pendingTrainingCount?: number;
  readonly trainingCompletionRate?: number | null;
  readonly totalNcrCount: number;
  readonly totalCapaCount: number;
  readonly totalScarCount: number;
  readonly highPriorityAlerts: readonly QmsDashboardAlert[];
  readonly ecnGatePulses: readonly QmsEcnGatePulse[];
}

export * from './inspection';
export * from './rma';
export * from './supplierQuality';
export * from './compliance';
