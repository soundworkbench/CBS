export const QMS_INSPECTION_STAGES = ['iqc', 'ipqc', 'oqc'] as const;
export const QMS_INSPECTION_MODES = ['normal', 'tightened', 'reduced'] as const;
export const QMS_PRODUCT_LINES = ['electroacoustic', 'acoustic_imaging', 'noise', 'daq', 'sensor', 'other'] as const;
export const QMS_INSPECTION_VERDICTS = ['pass', 'fail', 'conditional'] as const;
export const QMS_FIRST_LOT_VERDICTS = ['pending', 'passed', 'failed'] as const;
export const QMS_DECISION_TYPES = [
  'mrb_ex_release', 'capa_ecn_close', 'inspection_release', 'rma_external_report', 'supplier_freeze',
] as const;
export const QMS_TRUST_LEVELS = ['constitutional_proven', 'certified_rule', 'empirical_estimate'] as const;
export const QMS_RULE_VERSION = 'qms-rule-v2.0.0';

export type QmsInspectionStage = typeof QMS_INSPECTION_STAGES[number];
export type QmsInspectionMode = typeof QMS_INSPECTION_MODES[number];
export type QmsProductLine = typeof QMS_PRODUCT_LINES[number];
export type QmsInspectionVerdict = typeof QMS_INSPECTION_VERDICTS[number];
export type QmsFirstLotVerdict = typeof QMS_FIRST_LOT_VERDICTS[number];
export type QmsDecisionType = typeof QMS_DECISION_TYPES[number];
export type QmsTrustLevel = typeof QMS_TRUST_LEVELS[number];
export type QmsDecisionVerdict = 'pass' | 'blocked' | 'conditional';
export type QmsSipStatus = 'active' | 'retired';

export const QMS_INSPECTION_STAGE_LABELS: Readonly<Record<QmsInspectionStage, string>> = {
  iqc: '来料检验 (IQC)',
  ipqc: '过程检验 (IPQC)',
  oqc: '出货检验 (OQC)',
};

export const QMS_INSPECTION_MODE_LABELS: Readonly<Record<QmsInspectionMode, string>> = {
  normal: '正常检验',
  tightened: '加严检验',
  reduced: '放宽检验',
};

export const QMS_PRODUCT_LINE_LABELS: Readonly<Record<QmsProductLine, string>> = {
  electroacoustic: '电声',
  acoustic_imaging: '声像',
  noise: '噪声',
  daq: '数采',
  sensor: '传感',
  other: '其他',
};

export const QMS_INSPECTION_VERDICT_LABELS: Readonly<Record<QmsInspectionVerdict, string>> = {
  pass: '合格',
  fail: '不合格',
  conditional: '条件放行',
};

export const QMS_FIRST_LOT_VERDICT_LABELS: Readonly<Record<QmsFirstLotVerdict, string>> = {
  pending: '待验证',
  passed: '验证通过',
  failed: '验证不通过',
};

export const QMS_SIP_STATUS_LABELS: Readonly<Record<QmsSipStatus, string>> = {
  active: '生效中',
  retired: '已停用',
};

export const QMS_DECISION_TYPE_LABELS: Readonly<Record<QmsDecisionType, string>> = {
  mrb_ex_release: '防爆件 MRB 放行',
  capa_ecn_close: 'CAPA 变更结案',
  inspection_release: '检验批次放行',
  rma_external_report: '外部售后报告',
  supplier_freeze: '供应商冻结',
};

export const QMS_TRUST_LEVEL_LABELS: Readonly<Record<QmsTrustLevel, string>> = {
  constitutional_proven: '宪法已证',
  certified_rule: '已认证规则',
  empirical_estimate: '经验参考或估算',
};

export const QMS_DECISION_VERDICT_LABELS: Readonly<Record<QmsDecisionVerdict, string>> = {
  pass: '通过',
  blocked: '已拦截',
  conditional: '条件放行',
};

export interface QmsSipItem {
  name: string;
  spec: string;
  minVal?: number;
  maxVal?: number;
  unit?: string;
}

export interface QmsSipTemplate {
  id: number;
  sipCode: string;
  partCode: string;
  partCategory: string;
  stage: QmsInspectionStage;
  aqlLevel: string;
  inspectionMode: QmsInspectionMode;
  exProofRequired: boolean;
  itemsJson: QmsSipItem[];
  status: 'active' | 'retired';
  createdBy: string;
  rowVersion: number;
}

export interface QmsMeasurement {
  name: string;
  spec: string;
  actual: number | string;
  pass: boolean;
}

export interface QmsInspectionRecord {
  id: number;
  inspectionCode: string;
  stage: QmsInspectionStage;
  sipId: number | null;
  partCode: string;
  partName: string;
  lotNo: string;
  supplierName: string;
  productLine: QmsProductLine;
  sampleQty: number;
  defectQty: number;
  defectCategory: string;
  measurementsJson: QmsMeasurement[];
  verdict: QmsInspectionVerdict;
  ruleMode: QmsInspectionMode;
  exProof: boolean;
  linkedNcrId: number | null;
  linkedNcrCode: string | null;
  proofId: number;
  proofCode: string;
  inspectorName: string;
  inspectedAt: string;
  rowVersion: number;
}

export interface QmsFirstLotTrack {
  id: number;
  trackCode: string;
  ecnCode: string;
  capaId: number | null;
  capaCode: string | null;
  partCode: string;
  lotNo: string;
  inspectionId: number | null;
  inspectionCode: string | null;
  passRatePct: number | null;
  verdict: typeof QMS_FIRST_LOT_VERDICTS[number];
  verifiedBy: string | null;
  verifiedAt: string | null;
  notes: string;
  rowVersion: number;
}

export interface QmsDecisionProof {
  id: number;
  proofCode: string;
  decisionType: QmsDecisionType;
  subjectType: string;
  subjectId: number;
  subjectCode: string;
  ruleVersion: string;
  trustLevel: QmsTrustLevel;
  verdict: 'pass' | 'blocked' | 'conditional';
  inputSnapshotJson: Record<string, unknown>;
  checksJson: Record<string, unknown>;
  canonicalSha256: string;
  issuedBy: string;
  issuedAt: string;
}

export interface QmsProofVerification {
  valid: boolean;
  expectedSha256: string;
  actualSha256: string;
  ruleVersion: string;
  trustLevel: QmsTrustLevel;
}

export interface QmsInspectionSuggestion {
  suggestedMode: QmsInspectionMode;
  sampleSize: number;
  recentFailCount: number;
  trustLevel: QmsTrustLevel;
}

export interface QmsInspectionStats {
  total: number;
  passed: number;
  passRatePct: number | null;
  sampleQty: number;
  defectQty: number;
  yieldPct: number | null;
  trustLevel: QmsTrustLevel;
}

export interface QmsInspectionAnalytics extends QmsInspectionStats {
  byStage: (QmsInspectionStats & { stage: QmsInspectionStage })[];
  monthlyTrend: (QmsInspectionStats & { stage: QmsInspectionStage; month: string })[];
  byProductLine: (QmsInspectionStats & { productLine: QmsProductLine })[];
  pareto: { defectCategory: string; defectQty: number; cumulativePct: number; trustLevel: QmsTrustLevel }[];
}
