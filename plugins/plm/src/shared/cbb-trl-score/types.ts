/**
 * Whole-Machine CBB Reuse Rate Auto-Scoring Board
 * & Core Technology TRL 1–9 Maturity Readiness Governance.
 *
 * Shared pure types, constants, and deterministic classification helpers.
 */

export const CBB_TRL_MAX_BOM_DEPTH = 8;
export const CBB_TRL_MIN_LEVEL = 1;
export const CBB_TRL_MAX_LEVEL = 9;
export const CBB_TRL_HARD_NPI_BASELINE = 6;
export const CBB_TRL_DEFAULT_NPI_TARGET = CBB_TRL_HARD_NPI_BASELINE;
export const CBB_DEFACTO_CROSS_PRODUCT_THRESHOLD = 2;
export const CBB_TRL_MIN_EVIDENCE_CHARS = 8;

export const TECH_DOMAINS = [
  'signal_processing',
  'imaging',
  'data_processing',
  'embedded_ai',
  'safety',
] as const;

export type TechDomain = (typeof TECH_DOMAINS)[number];

export const TRL_RISK_FLAGS = [
  'ready_for_npi',
  'needs_pre_research',
  'blocked_low_trl',
] as const;

export type TrlRiskFlag = (typeof TRL_RISK_FLAGS)[number];

export const BOM_REUSE_GRADES = [
  'A_excellent',
  'B_good',
  'C_needs_review',
  'D_high_bloat',
] as const;

export type BomReuseGrade = (typeof BOM_REUSE_GRADES)[number];

export const BOM_REUSE_AUDIT_STATUSES = [
  'complete',
  'truncated',
  'cyclic',
  'source_unavailable',
  'non_finished_product',
] as const;

export type BomReuseAuditStatus = (typeof BOM_REUSE_AUDIT_STATUSES)[number];

export type BomPartReuseCategory =
  | 'cbb_and_preferred'
  | 'cbb_reused'
  | 'preferred_standard'
  | 'new_custom';

const allowedTechOwnerTitles = [
  '预研负责人',
  '算法负责人',
  '信号架构师',
  '成像算法负责人',
  '传感前端负责人',
  '嵌入式AI负责人',
  '安全合规负责人',
  '系统架构师',
  '硬件工程师',
  '结构工程师',
  '嵌入式工程师',
  '测试负责人',
  'PDT经理',
  'PMO管理员',
  'PLM管理员',
  '研发架构师',
  '研发工程师',
] as const;

/**
 * Controlled role/position title whitelist for `ownerName` (strict zero-PII enforcement).
 */
export const ALLOWED_TECH_OWNER_ROLES = allowedTechOwnerTitles;

export type AllowedTechOwnerRole = (typeof ALLOWED_TECH_OWNER_ROLES)[number];

export interface TechDomainMeta {
  code: TechDomain;
  label: string;
  shortLabel: string;
}

export const TECH_DOMAIN_META: Record<TechDomain, TechDomainMeta> = {
  signal_processing: {
    code: 'signal_processing',
    label: '信号采集',
    shortLabel: '信号',
  },
  imaging: {
    code: 'imaging',
    label: '机器视觉',
    shortLabel: '成像',
  },
  data_processing: {
    code: 'data_processing',
    label: '数据处理',
    shortLabel: '传感采集',
  },
  embedded_ai: {
    code: 'embedded_ai',
    label: '嵌入式边缘 AI 算法',
    shortLabel: '边缘 AI',
  },
  safety: {
    code: 'safety',
    label: '工业安全',
    shortLabel: '工业安全',
  },
};

export interface TrlLevelMeta {
  level: number;
  label: string;
  phase: string;
  description: string;
}

export const TRL_LEVEL_DEFINITIONS: readonly TrlLevelMeta[] = [
  { level: 1, label: 'TRL 1', phase: '基础原理', description: '基本物理/测量原理观察与报道' },
  { level: 2, label: 'TRL 2', phase: '概念方案', description: '技术概念与应用构想形成' },
  { level: 3, label: 'TRL 3', phase: '原理验证', description: '关键功能分析与实验室原理验证' },
  { level: 4, label: 'TRL 4', phase: '实验室样机', description: '组件或电路板级实验室环境验证' },
  { level: 5, label: 'TRL 5', phase: '模拟环境验证', description: '核心子系统在相关工业模拟环境中验证' },
  { level: 6, label: 'TRL 6', phase: '工程样机达标', description: '工程样机在相关环境中验证（NPI 立项准入硬基线）' },
  { level: 7, label: 'TRL 7', phase: '现场试点验证', description: '系统原型在真实客户工况下运行验证' },
  { level: 8, label: 'TRL 8', phase: '定型试产验证', description: '实际产品完成定型鉴定与可靠性核验' },
  { level: 9, label: 'TRL 9', phase: '批量商用成熟', description: '量产交付并经受规模化现场运行检验' },
] as const;

export interface ReuseGradeMeta {
  grade: BomReuseGrade;
  letter: 'A' | 'B' | 'C' | 'D';
  label: string;
  thresholdText: string;
  gatePassRecommended: boolean;
  summary: string;
}

export const REUSE_GRADE_META: Record<BomReuseGrade, ReuseGradeMeta> = {
  A_excellent: {
    grade: 'A_excellent',
    letter: 'A',
    label: 'A 级 · 优秀通用化',
    thresholdText: '≥ 75%',
    gatePassRecommended: true,
    summary: '整机平台化与 CBB 复用度优秀，建议直接通过 TR2/TR3 通用化评审。',
  },
  B_good: {
    grade: 'B_good',
    letter: 'B',
    label: 'B 级 · 良好复用',
    thresholdText: '55% – 74.9%',
    gatePassRecommended: true,
    summary: '整机通用化水平良好，满足阶段评审基线，可持续收敛少量专用件。',
  },
  C_needs_review: {
    grade: 'C_needs_review',
    letter: 'C',
    label: 'C 级 · 需复审收敛',
    thresholdText: '35% – 54.9%',
    gatePassRecommended: false,
    summary: '专用新料偏多，建议在 TR2/TR3 评审前开展 CBB 替代与优选件收敛。',
  },
  D_high_bloat: {
    grade: 'D_high_bloat',
    letter: 'D',
    label: 'D 级 · 高膨胀风险',
    thresholdText: '< 35%',
    gatePassRecommended: false,
    summary: 'BOM 物料膨胀风险高，不建议放行阶段评审，需由架构师与归一化小组专项整改。',
  },
};

export const TRL_RISK_FLAG_META: Record<
  TrlRiskFlag,
  { flag: TrlRiskFlag; label: string; description: string }
> = {
  ready_for_npi: {
    flag: 'ready_for_npi',
    label: '可转量产立项',
    description: '当前成熟度达到 NPI 准入目标且不低于 TRL 6 硬基线',
  },
  needs_pre_research: {
    flag: 'needs_pre_research',
    label: '需继续预研孵化',
    description: '阶段预研目标已达成，但低于 TRL 6 量产硬基线，仍阻断量产 NPI 立项',
  },
  blocked_low_trl: {
    flag: 'blocked_low_trl',
    label: '低 TRL 阻断立项',
    description: '当前 TRL 低于 NPI 准入硬基线或项目目标，严禁直接导入量产 NPI 项目',
  },
};

/**
 * Deterministic whole-machine commonality grade from composite reuse/standardization rate (%).
 */
export function computeReuseGrade(ratePct: number): BomReuseGrade {
  if (!Number.isFinite(ratePct) || ratePct < 35) return 'D_high_bloat';
  if (ratePct >= 75) return 'A_excellent';
  if (ratePct >= 55) return 'B_good';
  return 'C_needs_review';
}

/**
 * Hard NPI admission TRL floor: ALWAYS >= Math.max(6, targetTrlForNpi).
 * Lowering targetTrlForNpi below 6 CANNOT bypass NPI admission blocking.
 */
export function getEffectiveNpiTrlBaseline(
  targetTrlForNpi = CBB_TRL_HARD_NPI_BASELINE,
): number {
  const normalized = Number.isFinite(targetTrlForNpi)
    ? Math.floor(targetTrlForNpi)
    : CBB_TRL_HARD_NPI_BASELINE;
  return Math.max(CBB_TRL_HARD_NPI_BASELINE, normalized);
}

export function isTrlBlockedForNpi(
  currentTrl: number,
  targetTrlForNpi = CBB_TRL_HARD_NPI_BASELINE,
): boolean {
  return currentTrl < getEffectiveNpiTrlBaseline(targetTrlForNpi);
}

/**
 * Deterministic TRL maturity risk classification.
 * - `currentTrl < targetTrlForNpi` => `blocked_low_trl`
 * - `currentTrl >= targetTrlForNpi && currentTrl < 6` => `needs_pre_research` (still NPI-blocked!)
 * - `currentTrl >= Math.max(6, targetTrlForNpi)` => `ready_for_npi`
 */
export function computeTrlRiskFlag(
  currentTrl: number,
  targetTrlForNpi = CBB_TRL_HARD_NPI_BASELINE,
): TrlRiskFlag {
  if (currentTrl < targetTrlForNpi) {
    return 'blocked_low_trl';
  }
  if (currentTrl < CBB_TRL_HARD_NPI_BASELINE) {
    return 'needs_pre_research';
  }
  return 'ready_for_npi';
}

export function roundRatePct(numerator: number, denominator: number): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    return 0;
  }
  return Math.round((numerator / denominator) * 10000) / 100;
}

export interface BomReusePartDetail {
  sapCode: string;
  name: string;
  productType: string;
  category: string;
  reuseGradeLabel: string;
  preferredGradeLabel: string | null;
  cbbCode: string | null;
  inPlanningCatalog: boolean;
  isPlanningCbb: boolean;
  planningCbbId: string | null;
  isCbbClaimed: boolean;
  isExplicitCbb: boolean;
  isPreferred: boolean;
  isDeFactoReused: boolean;
  isCbbOrReused: boolean;
  isNewCustom: boolean;
  classification: BomPartReuseCategory;
  crossProductCount: number;
  usedInFinishedProducts: string[];
  minLevel: number;
  totalQtyPerUnit: number;
  unit: string;
  isAssembly: boolean;
  missingMasterData: boolean;
}

export interface BomReuseScoreSummary {
  productSapCode: string;
  productName: string;
  productType: string;
  projectCode: string | null;
  dataSource: 'sap_live';
  resolvedBomKey: string | null;
  resolvedPlant: string | null;
  isFinishedProduct: boolean;
  formalSourceAvailable: boolean;
  auditStatus: BomReuseAuditStatus;
  totalUniqueParts: number;
  preferredPartCount: number;
  cbbPartCount: number;
  planningCbbPartCount: number;
  deFactoReusedPartCount: number;
  newCustomPartCount: number;
  preferredRatePct: number;
  cbbReuseRatePct: number;
  compositeReuseRatePct: number;
  newCustomRatePct: number;
  reuseGrade: BomReuseGrade;
  reuseGradeLabel: string;
  gatePassRecommended: boolean;
  reviewRecommendation: string;
  maxDepthReached: number;
  depthTruncated: boolean;
  cycleDetected: boolean;
  cyclePaths: string[];
  totalBomLines: number;
  scoredAt: string;
}

export interface BomReuseScoreResult {
  summary: BomReuseScoreSummary;
  parts: BomReusePartDetail[];
  newCustomParts: BomReusePartDetail[];
}

export interface BomReuseSnapshotRecord {
  id: number;
  productSapCode: string;
  projectCode: string | null;
  dataSource: string;
  resolvedBomKey: string | null;
  resolvedPlant: string | null;
  depthTruncated: boolean;
  cycleDetected: boolean;
  auditStatus: BomReuseAuditStatus;
  totalUniqueParts: number;
  preferredPartCount: number;
  cbbPartCount: number;
  newCustomPartCount: number;
  preferredRatePct: number;
  cbbReuseRatePct: number;
  reuseGrade: BomReuseGrade;
  gatePassRecommended: boolean;
  snapshotAt: string;
  actorName: string;
  evaluatedByName: string;
  actorUserId: number | null;
  createdAt: string;
}

export interface BomReuseSnapshotSaveInput {
  productSapCode: string;
  projectCode?: string | null;
  maxDepth?: number;
  bomKey?: string;
  plant?: string;
}

export interface BomReuseSnapshotSaveResult {
  snapshot: BomReuseSnapshotRecord;
  score: BomReuseScoreResult;
}

export interface BomReuseSnapshotsListResponse {
  total: number;
  items: BomReuseSnapshotRecord[];
}

export interface TechTrlAssessmentRecord {
  id: number;
  techCode: string;
  techName: string;
  techDomain: TechDomain;
  currentTrl: number;
  targetTrlForNpi: number;
  effectiveNpiMinTrl: number;
  hasValidEvidence: boolean;
  npiBlocked: boolean;
  evidenceSummary: string;
  linkedProjectCodes: string[];
  riskFlag: TrlRiskFlag;
  ownerName: string;
  assessedAt: string;
  lockVersion: number;
  updatedByName: string;
  evaluatedByName: string;
  updatedByUserId: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface TechTrlCreateInput {
  techCode: string;
  techName: string;
  techDomain: TechDomain;
  currentTrl: number;
  targetTrlForNpi?: number;
  evidenceSummary?: string;
  reportRef?: string;
  linkedProjectCodes?: string[];
  ownerName?: string;
  assessedAt?: string;
}

export interface TechTrlUpdateInput {
  id: number;
  techName?: string;
  techDomain?: TechDomain;
  currentTrl?: number;
  targetTrlForNpi?: number;
  evidenceSummary?: string;
  reportRef?: string;
  linkedProjectCodes?: string[];
  ownerName?: string;
  assessedAt?: string;
  expectedLockVersion?: number;
}

export interface TechTrlListResponse {
  total: number;
  summary: {
    total: number;
    readyForNpi: number;
    needsPreResearch: number;
    blockedLowTrl: number;
    avgTrl: number;
  };
  items: TechTrlAssessmentRecord[];
}

export interface ProjectTrlBottleneckResult {
  projectCode: string;
  linkedCount: number;
  minTrl: number | null;
  maxTargetTrl: number | null;
  effectiveNpiBaseline: number;
  npiBlocked: boolean;
  missingRequiredAssessment: boolean;
  overallStatus: TrlRiskFlag | 'no_linked_tech';
  recommendation: string;
  bottleneckTechnologies: TechTrlAssessmentRecord[];
  blockedTechnologies: TechTrlAssessmentRecord[];
  preResearchTechnologies: TechTrlAssessmentRecord[];
  technologies: TechTrlAssessmentRecord[];
}
