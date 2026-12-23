export const LEAD_STAGES = [
  'triage',
  'pending_assign',
  'assigned',
  'qualified',
  'converted',
  'closed_lost',
] as const;

export type LeadStage = (typeof LEAD_STAGES)[number];
export type LeadScoreGrade = 'S' | 'A' | 'B' | 'C';
export type LeadRegistryStatus = 'unverified' | 'matched' | 'mismatch' | 'skipped';
export type LeadEmptyReason = 'no_data' | 'no_match' | null;
export type LeadViewMode = 'personal' | 'management';

export const LEGAL_STAGE_TRANSITIONS: Readonly<Record<LeadStage, readonly LeadStage[]>> = {
  triage: ['pending_assign', 'assigned', 'closed_lost'],
  pending_assign: ['assigned', 'closed_lost'],
  assigned: ['qualified', 'closed_lost'],
  qualified: ['closed_lost'],
  converted: [],
  closed_lost: [],
};

export interface ScoreFactor {
  key: string;
  label: string;
  weight: number;
  score: number;
  matched: boolean;
  rule: string;
}

export interface ExplainableScore {
  total: number;
  grade: LeadScoreGrade;
  factors: ScoreFactor[];
}

export interface LeadAttachmentRef {
  kind: 'image' | 'text' | 'voice';
  refId: string;
  summary?: string;
}

export interface LeadRecord {
  id: string;
  leadCode: string;
  companyName: string;
  companyNameManual: boolean;
  contactName: string;
  phoneRaw: string | null;
  phoneNormalized: string | null;
  sourceChannel: string;
  isProxyPurchase: boolean;
  specifiedBrand: string | null;
  endCustomerName: string | null;
  intentSummary: string;
  nextFollowAt: string | null;
  lowConfidenceFields: string[];
  attachments: LeadAttachmentRef[];
  registryStatus: LeadRegistryStatus;
  registrySnapshot: Record<string, unknown>;
  scoreTotal: number;
  scoreGrade: LeadScoreGrade;
  scoreFactors: ScoreFactor[];
  status: LeadStage;
  regionCode: string;
  productLine: string;
  department: string;
  team: string;
  ownerId: string;
  ownerManual: boolean;
  leaderId: string | null;
  proxyFromOwnerId: string | null;
  routeReason: string;
  convertedDealId: string | null;
  createdBy: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  isOverdue48h?: boolean;
  workingHoursElapsed?: number;
}

export interface LeadEventRecord {
  id: string;
  leadId: string;
  eventKey: string;
  kind: string;
  recordingId: string | null;
  actorId: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export type DedupSourceKind = 'leads' | 'accounts' | 'pool' | 'upstream';

export interface DedupCandidateInScope {
  source: DedupSourceKind;
  inScope: true;
  masked: false;
  id: string;
  leadCode?: string;
  companyName: string;
  matchType: 'phone' | 'company';
  ownerId?: string;
  status?: string;
}

export interface DedupCandidateMasked {
  source: DedupSourceKind;
  inScope: false;
  masked: true;
  matchType: 'phone' | 'company';
}

export type DedupCandidate = DedupCandidateInScope | DedupCandidateMasked;

export interface FourSourceDedupResult {
  phoneNormalized: string | null;
  isPhoneDuplicate: boolean;
  canCreateNew: boolean;
  candidates: DedupCandidate[];
}

export interface StageBoardColumn {
  stage: LeadStage;
  count: number;
  items: LeadRecord[];
}

export interface StageBoardResult {
  total: number;
  columns: StageBoardColumn[];
  emptyReason: LeadEmptyReason;
}

export interface AnalyticsDrilldownResult {
  summary: {
    total: number;
    overdueCount: number;
    byStage: Record<LeadStage, number>;
  };
  items: LeadRecord[];
  emptyReason: LeadEmptyReason;
}

export interface LeadMetadataResponse {
  roles: string[];
  readOnly: boolean;
  productLines: string[];
  region: string;
  department: string;
  team: string;
  stages: readonly LeadStage[];
}

const MOBILE_RE = /^1[3-9]\d{9}$/;
const EMBEDDED_PHONE_RE = /(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)/;
const EMBEDDED_EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let cleaned = raw.trim().replace(/[\s\-()]/g, '');
  if (!cleaned) return null;
  if (cleaned.startsWith('+86')) cleaned = cleaned.slice(3);
  else if (cleaned.startsWith('0086')) cleaned = cleaned.slice(4);
  else if (cleaned.startsWith('86') && cleaned.length === 13) cleaned = cleaned.slice(2);
  return MOBILE_RE.test(cleaned) ? cleaned : null;
}

const PLACEHOLDER_COMPANY_NAMES = new Set([
  '待补充',
  '待确认',
  '未知',
  '未知客户',
  '未知公司',
  '未命名',
  '临时',
  '临时客户',
  '客户',
  '测试',
  '测试客户',
  '无',
  'tbd',
  'n/a',
  'na',
  'unknown',
  'none',
  'null',
  '-',
  '--',
]);

export function isPlaceholderCompanyName(raw: unknown): boolean {
  if (typeof raw !== 'string') return true;
  const trimmed = raw.normalize('NFKC').trim();
  if (trimmed.length < 2) return true;
  if (PLACEHOLDER_COMPANY_NAMES.has(trimmed.toLowerCase())) return true;
  if (/^[\d\s\-_.]+$/.test(trimmed)) return true;
  return false;
}

const CONTACT_FIELD_KEYS = new Set([
  'phone',
  'phoneraw',
  'phonenormalized',
  'phone_raw',
  'phone_normalized',
  'mobile',
  'tel',
  'telephone',
  'contactname',
  'contact_name',
  'email',
  'wechat',
]);

export function hasContactData(value: unknown, seen = new WeakSet<object>()): boolean {
  if (value == null) return false;
  if (typeof value === 'string') {
    return EMBEDDED_PHONE_RE.test(value) || EMBEDDED_EMAIL_RE.test(value);
  }
  if (typeof value !== 'object') return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.some(item => hasContactData(item, seen));
  }
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (CONTACT_FIELD_KEYS.has(key.toLowerCase())) {
      if (item !== null && item !== undefined && String(item).trim() !== '') return true;
    }
    if (hasContactData(item, seen)) return true;
  }
  return false;
}

export function computeExplainableScore(input: {
  phoneNormalized: string | null;
  registryStatus: LeadRegistryStatus;
  intentSummary: string;
  sourceChannel: string;
  nextFollowAt: string | null;
}): ExplainableScore {
  const phoneValid = Boolean(input.phoneNormalized);
  const registryMatched = input.registryStatus === 'matched';
  const intentLen = input.intentSummary.trim().length;
  const intentScore = intentLen >= 10 ? 25 : intentLen >= 1 ? 12 : 0;
  const source = input.sourceChannel.trim();
  const sourceScore = source === '客户介绍' || source === 'referral'
    ? 20
    : source === 'voice' || source === 'multimodal'
      ? 15
      : 10;
  const hasFollow = Boolean(input.nextFollowAt);

  const factors: ScoreFactor[] = [
    {
      key: 'phone_valid',
      label: '有效联系电话',
      weight: 20,
      score: phoneValid ? 20 : 0,
      matched: phoneValid,
      rule: '存在有效归一化手机号加 20 分',
    },
    {
      key: 'registry_verified',
      label: '登记信息核验',
      weight: 20,
      score: registryMatched ? 20 : 0,
      matched: registryMatched,
      rule: '工商登记核验一致加 20 分，未核验或异常不加分',
    },
    {
      key: 'intent_clarity',
      label: '意向明确度',
      weight: 25,
      score: intentScore,
      matched: intentScore > 0,
      rule: '意向描述满 10 字加 25 分，简短意向加 12 分',
    },
    {
      key: 'source_quality',
      label: '来源质量',
      weight: 20,
      score: sourceScore,
      matched: sourceScore >= 15,
      rule: '客户介绍加 20 分，语音/多模态加 15 分，常规来源加 10 分',
    },
    {
      key: 'follow_schedule',
      label: '跟进计划',
      weight: 15,
      score: hasFollow ? 15 : 0,
      matched: hasFollow,
      rule: '已约定下次跟进时间加 15 分',
    },
  ];

  const total = factors.reduce((sum, factor) => sum + factor.score, 0);
  const grade: LeadScoreGrade = total >= 85 ? 'S' : total >= 70 ? 'A' : total >= 50 ? 'B' : 'C';
  return { total, grade, factors };
}

function formatLocalDate(ms: number, tzOffsetMinutes: number): string {
  const shifted = new Date(ms + tzOffsetMinutes * 60_000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function localDayOfWeek(ms: number, tzOffsetMinutes: number): number {
  return new Date(ms + tzOffsetMinutes * 60_000).getUTCDay();
}

function startOfLocalDayMs(ms: number, tzOffsetMinutes: number): number {
  const offsetMs = tzOffsetMinutes * 60_000;
  const shifted = ms + offsetMs;
  const dayStartShifted = Math.floor(shifted / 86_400_000) * 86_400_000;
  return dayStartShifted - offsetMs;
}

/**
 * Compute elapsed working hours between two timestamps, excluding weekends (Sat/Sun)
 * and any dates listed in `holidays` (YYYY-MM-DD in the target timezone, default UTC+8).
 */
export function computeWorkingHoursElapsed(
  from: Date | string,
  to: Date | string,
  holidays: ReadonlySet<string> = new Set(),
  tzOffsetMinutes = 480,
): number {
  const startMs = typeof from === 'string' ? Date.parse(from) : from.getTime();
  const endMs = typeof to === 'string' ? Date.parse(to) : to.getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return 0;

  let totalMs = 0;
  let cursor = startMs;
  while (cursor < endMs) {
    const dayStart = startOfLocalDayMs(cursor, tzOffsetMinutes);
    const nextDayStart = dayStart + 86_400_000;
    const segmentEnd = Math.min(endMs, nextDayStart);
    const dow = localDayOfWeek(cursor, tzOffsetMinutes);
    const dateKey = formatLocalDate(cursor, tzOffsetMinutes);
    const isWeekend = dow === 0 || dow === 6;
    const isHoliday = holidays.has(dateKey);
    if (!isWeekend && !isHoliday) {
      totalMs += segmentEnd - cursor;
    }
    cursor = segmentEnd;
  }
  return Math.round((totalMs / 3_600_000) * 100) / 100;
}

const OVERDUE_TRACKED_STAGES: ReadonlySet<LeadStage> = new Set([
  'triage',
  'pending_assign',
  'assigned',
]);

export function isLeadOverdue48h(
  lead: { status: LeadStage; createdAt: string },
  now: Date | string,
  holidays: ReadonlySet<string> = new Set(),
  tzOffsetMinutes = 480,
): { isOverdue48h: boolean; workingHoursElapsed: number } {
  const workingHoursElapsed = computeWorkingHoursElapsed(lead.createdAt, now, holidays, tzOffsetMinutes);
  const isOverdue48h = OVERDUE_TRACKED_STAGES.has(lead.status) && workingHoursElapsed > 48;
  return { isOverdue48h, workingHoursElapsed };
}
