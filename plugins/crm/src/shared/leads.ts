export const LEAD_STATUSES = [
  'pending_triage',
  'pending_dispatch',
  'assigned',
  'converted',
  'archived_non_inquiry',
] as const;

export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const LEAD_STAGES = [
  'new',
  'verified',
  'dispatched',
  'contacted',
  'qualified',
  'converted',
  'archived',
] as const;

export type LeadStage = (typeof LEAD_STAGES)[number];

export const LEAD_GRADES = ['S', 'A', 'B', 'C'] as const;
export type LeadGrade = (typeof LEAD_GRADES)[number];

export const LEAD_MODALITIES = ['voice', 'image', 'text', 'mixed'] as const;
export type LeadIntakeModality = (typeof LEAD_MODALITIES)[number];

export const LEAD_REGISTRY_STATUSES = [
  'unverified',
  'verified',
  'mismatch',
  'skipped_placeholder',
] as const;
export type LeadRegistryStatus = (typeof LEAD_REGISTRY_STATUSES)[number];

export const LEAD_EVENT_KINDS = [
  'asr_extract',
  'callback_merge',
  'multimodal_capture',
  'registry_verify',
  'dedup_check',
  'score',
  'route',
  'market_confirm',
  'leader_reassign',
  'stage_advance',
  'convert',
  'archive',
] as const;
export type LeadEventKind = (typeof LEAD_EVENT_KINDS)[number];

export interface LeadScoreFactor {
  key: string;
  label: string;
  weight: number;
  score: number;
  rule: string;
  reason: string;
}

export interface LeadScoreResult {
  score: number;
  grade: LeadGrade;
  factors: LeadScoreFactor[];
}

export interface LeadRecord {
  id: string;
  leadCode: string;
  companyName: string;
  companyNameManual: boolean;
  contactName: string | null;
  phoneNormalized: string | null;
  sourceChannel: string;
  intakeModality: LeadIntakeModality;
  regionCode: string;
  productLine: string;
  department: string;
  team: string;
  leaderId: string | null;
  ownerId: string;
  originalOwnerId: string | null;
  status: LeadStatus;
  stage: LeadStage;
  score: number;
  grade: LeadGrade;
  scoreFactors: LeadScoreFactor[];
  registryStatus: LeadRegistryStatus;
  registryPayload: Record<string, unknown>;
  intentSummary: string | null;
  nextFollowupAt: string | null;
  lowConfidenceFields: string[];
  proxyBrandSpecified: boolean;
  archiveReason: string | null;
  convertedDealId: string | null;
  dispatchedAt: string | null;
  firstResponseAt: string | null;
  version: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface LeadEventRecord {
  id: string;
  leadId: string;
  eventKey: string;
  recordingId: string | null;
  kind: LeadEventKind;
  actorId: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface DedupCandidate {
  source: 'leads' | 'accounts' | 'pool' | 'upstream';
  matchType: 'phone' | 'company_diff_phone' | 'company';
  inScope: boolean;
  masked: boolean;
  recordId?: string;
  companyName?: string;
  ownerId?: string;
  reason: string;
}

export interface DedupResult {
  phoneNormalized: string | null;
  hasHardDuplicate: boolean;
  suggestion: 'duplicate_phone' | 'create_new_same_company_diff_phone' | 'create_new';
  candidates: DedupCandidate[];
}

export interface LeadMetadataResponse {
  roles: string[];
  productLines: string[];
  readOnly: boolean;
  statuses: readonly LeadStatus[];
  stages: readonly LeadStage[];
}

const CN_MOBILE_RE = /^1[3-9]\d{9}$/;
const INTL_PHONE_RE = /^\+[1-9]\d{7,14}$/;
const REPEATED_DIGITS_RE = /^(\d)\1{6,}$/;

/**
 * Normalizes a phone input into a canonical form.
 * Returns null for missing, placeholder, or invalid numbers so DB stores NULL.
 */
export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const stripped = trimmed.replace(/[\s\-().]/g, '');
  if (!stripped) return null;

  let candidate = stripped;
  if (candidate.startsWith('+86')) {
    candidate = candidate.slice(3);
  } else if (candidate.startsWith('0086')) {
    candidate = candidate.slice(4);
  } else if (candidate.startsWith('86') && candidate.length === 13) {
    candidate = candidate.slice(2);
  }

  if (CN_MOBILE_RE.test(candidate)) {
    if (REPEATED_DIGITS_RE.test(candidate.slice(3))) return null;
    return candidate;
  }
  if (INTL_PHONE_RE.test(stripped)) {
    const digits = stripped.slice(1);
    if (REPEATED_DIGITS_RE.test(digits)) return null;
    return stripped;
  }
  return null;
}

const PLACEHOLDER_COMPANIES = new Set([
  '待确认',
  '待补充',
  '未知',
  '未知客户',
  '匿名',
  '匿名客户',
  '散客',
  '个人',
  '个人客户',
  '暂无',
  '无',
  '测试',
  '测试客户',
  'tbd',
  'unknown',
  'n/a',
  'na',
  'none',
  'null',
  'pending',
  'anonymous',
  'placeholder',
]);

export function isPlaceholderCompanyName(raw: unknown): boolean {
  if (typeof raw !== 'string') return true;
  const normalized = raw.normalize('NFKC').trim().toLowerCase();
  if (normalized.length < 2) return true;
  return PLACEHOLDER_COMPANIES.has(normalized);
}

export const ALLOWED_STAGE_TRANSITIONS: Readonly<Record<LeadStage, readonly LeadStage[]>> = {
  new: ['verified'],
  verified: ['dispatched'],
  dispatched: ['contacted'],
  contacted: ['qualified'],
  qualified: [],
  converted: [],
  archived: [],
};

export function canTransitionStage(from: LeadStage, to: LeadStage): boolean {
  return ALLOWED_STAGE_TRANSITIONS[from]?.includes(to) ?? false;
}

function formatDayInOffset(ms: number, tzOffsetMs: number): { dateKey: string; dayOfWeek: number; dayStartUtcMs: number } {
  const shifted = new Date(ms + tzOffsetMs);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  const dayOfWeek = shifted.getUTCDay();
  const dayStartUtcMs = Date.UTC(year, shifted.getUTCMonth(), shifted.getUTCDate()) - tzOffsetMs;
  return { dateKey: `${year}-${month}-${day}`, dayOfWeek, dayStartUtcMs };
}

/**
 * Calculates elapsed working hours between start and end, excluding weekends
 * (Saturday/Sunday) and any YYYY-MM-DD holiday in the configured timezone offset.
 */
export function calculateWorkingHours(
  start: Date | string,
  end: Date | string,
  holidays: ReadonlySet<string> = new Set(),
  tzOffsetHours = 8,
): number {
  const startMs = typeof start === 'string' ? Date.parse(start) : start.getTime();
  const endMs = typeof end === 'string' ? Date.parse(end) : end.getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return 0;

  const tzOffsetMs = tzOffsetHours * 3600_000;
  const dayMs = 24 * 3600_000;
  let totalMs = 0;
  let cursor = startMs;

  while (cursor < endMs) {
    const { dateKey, dayOfWeek, dayStartUtcMs } = formatDayInOffset(cursor, tzOffsetMs);
    const nextDayStart = dayStartUtcMs + dayMs;
    const segmentEnd = Math.min(endMs, nextDayStart);
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
    const isHoliday = holidays.has(dateKey);
    if (!isWeekend && !isHoliday) {
      totalMs += segmentEnd - cursor;
    }
    cursor = segmentEnd;
  }

  return Math.round((totalMs / 3600_000) * 100) / 100;
}

export function isLeadOverdue48h(
  dispatchedAt: string | Date | null,
  firstResponseAt: string | Date | null,
  now: Date = new Date(),
  holidays: ReadonlySet<string> = new Set(),
  tzOffsetHours = 8,
): boolean {
  if (!dispatchedAt || firstResponseAt) return false;
  return calculateWorkingHours(dispatchedAt, now, holidays, tzOffsetHours) > 48;
}

export interface LeadScoreInput {
  phoneNormalized: string | null;
  registryStatus: LeadRegistryStatus;
  sourceChannel: string;
  intakeModality: LeadIntakeModality;
  intentSummary: string | null;
  proxyBrandSpecified?: boolean;
  lowConfidenceFields?: readonly string[];
  budgetSignal?: 'high' | 'medium' | 'low';
}

export function computeLeadScore(input: LeadScoreInput): LeadScoreResult {
  const factors: LeadScoreFactor[] = [];

  const phoneScore = input.phoneNormalized ? 25 : 0;
  factors.push({
    key: 'phone_valid',
    label: '有效联系方式',
    weight: 25,
    score: phoneScore,
    rule: 'valid_phone_required',
    reason: input.phoneNormalized ? '已获取规范化有效手机号' : '缺少有效手机号',
  });

  const registryScore = input.registryStatus === 'verified' ? 25
    : input.registryStatus === 'mismatch' ? 10 : 0;
  factors.push({
    key: 'registry_verified',
    label: '主体登记核验',
    weight: 25,
    score: registryScore,
    rule: 'registry_verification',
    reason: input.registryStatus === 'verified'
      ? '工商/主体信息已核验一致'
      : input.registryStatus === 'mismatch'
        ? '主体名称或状态存在差异，需人工复核'
        : '尚未完成有效主体核验',
  });

  const isReferral = input.sourceChannel === '客户介绍' || input.proxyBrandSpecified === true;
  const sourceScore = isReferral ? 20 : input.sourceChannel === 'voice' ? 12 : 8;
  factors.push({
    key: 'source_quality',
    label: '来源渠道质量',
    weight: 20,
    score: sourceScore,
    rule: isReferral ? 'referral_priority' : 'standard_channel',
    reason: isReferral ? '客户介绍或代采指定品牌高意向来源' : `常规来源渠道(${input.sourceChannel})`,
  });

  const intentLen = (input.intentSummary ?? '').trim().length;
  const intentScore = intentLen >= 12 ? 15 : intentLen >= 4 ? 8 : 0;
  factors.push({
    key: 'intent_clarity',
    label: '需求意向清晰度',
    weight: 15,
    score: intentScore,
    rule: 'intent_completeness',
    reason: intentLen >= 12 ? '已明确采购或合作意向描述' : intentLen >= 4 ? '具备初步意向摘要' : '缺少意向描述',
  });

  const budgetScore = input.budgetSignal === 'high' ? 15
    : input.budgetSignal === 'medium' ? 10
      : input.intakeModality === 'mixed' ? 10 : 5;
  factors.push({
    key: 'signal_richness',
    label: '预算与采集完整度',
    weight: 15,
    score: budgetScore,
    rule: 'budget_or_multimodal',
    reason: input.budgetSignal === 'high'
      ? '高预算/明确项目信号'
      : input.intakeModality === 'mixed'
        ? '多模态采集佐证完整'
        : '基础采集信息',
  });

  const lowConfPenalty = Math.min((input.lowConfidenceFields?.length ?? 0) * 5, 15);
  if (lowConfPenalty > 0) {
    factors.push({
      key: 'low_confidence_penalty',
      label: '低置信度字段待确认',
      weight: -15,
      score: -lowConfPenalty,
      rule: 'asr_confidence_guard',
      reason: `存在${input.lowConfidenceFields?.length ?? 0}项低置信度字段待人工确认`,
    });
  }

  const rawScore = factors.reduce((sum, item) => sum + item.score, 0);
  const score = Math.max(0, Math.min(100, rawScore));
  const grade: LeadGrade = score >= 85 ? 'S' : score >= 70 ? 'A' : score >= 50 ? 'B' : 'C';

  return { score, grade, factors };
}
