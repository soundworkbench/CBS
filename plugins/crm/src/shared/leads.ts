export const LEAD_STATUSES = [
  'pending_triage',
  'pending_dispatch',
  'assigned',
  'qualified',
  'converted',
  'disqualified',
] as const;

export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const SCORE_GRADES = ['S', 'A', 'B', 'C'] as const;
export type ScoreGrade = (typeof SCORE_GRADES)[number];

export const REGISTRY_STATUSES = [
  'unverified',
  'verified',
  'mismatch',
  'skipped_placeholder',
] as const;
export type RegistryStatus = (typeof REGISTRY_STATUSES)[number];

export const LEAD_VIEWS = ['personal', 'team', 'management'] as const;
export type LeadView = (typeof LEAD_VIEWS)[number];

export const ALLOWED_STAGE_TRANSITIONS: Readonly<Record<LeadStatus, readonly LeadStatus[]>> = {
  pending_triage: ['pending_dispatch', 'disqualified'],
  pending_dispatch: ['assigned', 'disqualified'],
  assigned: ['qualified', 'disqualified'],
  qualified: ['disqualified'],
  converted: [],
  disqualified: [],
};

export interface ScoreFactor {
  key: string;
  label: string;
  weight: number;
  score: number;
  matched: boolean;
  reason: string;
}

export interface LeadScoreResult {
  scoreTotal: number;
  scoreGrade: ScoreGrade;
  factors: ScoreFactor[];
}

export interface MultimodalAttachment {
  kind: 'image' | 'text' | 'audio';
  source: string;
  refId: string;
  summary?: string;
  confidence?: number;
}

export interface RegistryDiff {
  field: string;
  leadValue: string | null;
  registryValue: string | null;
}

export interface RegistrySnapshot {
  provider: string;
  registeredName: string | null;
  registrationStatus: string | null;
  matched: boolean;
  diffs: RegistryDiff[];
  checkedAt: string;
}

export interface DedupMatch {
  source: 'crm_leads' | 'accounts' | 'pool' | 'upstream';
  recordId: string | null;
  masked: boolean;
  matchType: 'phone_exact';
  companyName?: string;
  status?: string;
  ownerId?: string | null;
  regionCode?: string;
  productLine?: string;
  reason: string;
}

export interface DedupReport {
  phoneNormalized: string | null;
  hasDuplicate: boolean;
  sameCompanyDifferentPhone: boolean;
  matches: DedupMatch[];
}

export interface LeadRecord {
  id: string;
  leadCode: string;
  companyName: string;
  companyNameManual: boolean;
  contactName: string | null;
  phoneRaw: string | null;
  phoneNormalized: string | null;
  email: string | null;
  wechat: string | null;
  sourceChannel: string;
  sourceDetail: string | null;
  intentSummary: string | null;
  nextFollowupAt: string | null;
  lowConfidenceFields: string[];
  attachments: MultimodalAttachment[];
  registryStatus: RegistryStatus;
  registrySnapshot: RegistrySnapshot | null;
  dedupSummary: DedupReport | null;
  scoreTotal: number;
  scoreGrade: ScoreGrade;
  scoreFactors: ScoreFactor[];
  regionCode: string;
  productLine: string;
  department: string;
  team: string;
  leaderId: string | null;
  ownerId: string | null;
  ownerManual: boolean;
  proxyFromOwnerId: string | null;
  routingReason: string | null;
  isProxyPurchase: boolean;
  specifiedBrand: boolean;
  status: LeadStatus;
  stage: LeadStatus;
  convertedDealId: string | null;
  convertedAt: string | null;
  lastCallbackAt: string | null;
  createdBy: string;
  updatedBy: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  workingHoursElapsed?: number;
  isOverdue48h?: boolean;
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

export interface LeadListResponse {
  items: LeadRecord[];
  total: number;
  totalInScope: number;
  hasActiveFilters: boolean;
  emptyReason: 'no_data' | 'no_filter_match' | null;
}

export interface LeadBoardColumn {
  stage: LeadStatus;
  count: number;
  items: LeadRecord[];
}

export interface LeadBoardResponse {
  columns: LeadBoardColumn[];
  total: number;
  totalInScope: number;
  hasActiveFilters: boolean;
  emptyReason: 'no_data' | 'no_filter_match' | null;
}

export interface LeadAnalyticsResponse {
  total: number;
  overdue48hCount: number;
  byStatus: Record<LeadStatus, number>;
  byGrade: Record<ScoreGrade, number>;
  items: LeadRecord[];
  totalInScope: number;
  hasActiveFilters: boolean;
  emptyReason: 'no_data' | 'no_filter_match' | null;
}

export interface LeadMetadataResponse {
  roles: string[];
  readOnly: boolean;
  productLines: string[];
  region: string;
  department: string;
  team: string;
  statuses: readonly LeadStatus[];
  grades: readonly ScoreGrade[];
}

const PLACEHOLDER_NAMES = new Set([
  '未知', '未知客户', '未知企业', '未知公司',
  '待确认', '待补充', '未提供', '暂未提供', '待定',
  '个人', '个人客户', '个体', '个体户', '临时客户', '散客',
  '测试', '测试客户', '测试公司',
  'unknown', 'tbd', 'n/a', 'na', 'none', 'null', 'placeholder', 'anonymous', 'test',
]);

export function isPlaceholderCompanyName(raw: unknown): boolean {
  if (typeof raw !== 'string') return true;
  const normalized = raw.normalize('NFKC').trim().toLowerCase();
  if (normalized.length < 2) return true;
  return PLACEHOLDER_NAMES.has(normalized);
}

export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const trimmed = String(raw).normalize('NFKC').trim();
  if (!trimmed) return null;
  const compact = trimmed.replace(/[\s\-().]/g, '');
  if (!compact) return null;
  let candidate = compact;
  if (candidate.startsWith('+86')) candidate = candidate.slice(3);
  else if (candidate.startsWith('0086')) candidate = candidate.slice(4);
  else if (candidate.startsWith('86') && candidate.length === 13) candidate = candidate.slice(2);
  if (/^1[3-9]\d{9}$/.test(candidate)) return candidate;
  if (/^\+[1-9]\d{7,14}$/.test(compact)) return compact;
  return null;
}

export interface ScoreInput {
  companyName: string;
  contactName?: string | null;
  phoneNormalized?: string | null;
  email?: string | null;
  wechat?: string | null;
  sourceChannel: string;
  intentSummary?: string | null;
  intentLevel?: 'high' | 'medium' | 'low';
  nextFollowupAt?: string | null;
  registryStatus: RegistryStatus;
}

export function computeExplainableScore(input: ScoreInput): LeadScoreResult {
  const factors: ScoreFactor[] = [];

  let contactScore = 0;
  const contactReasons: string[] = [];
  if (input.phoneNormalized) {
    contactScore += 15;
    contactReasons.push('有效手机号');
  }
  if (input.contactName && input.contactName.trim().length > 0) {
    contactScore += 5;
    contactReasons.push('联系人明确');
  }
  if ((input.email && input.email.trim()) || (input.wechat && input.wechat.trim())) {
    contactScore += 5;
    contactReasons.push('补充联络方式');
  }
  factors.push({
    key: 'contact_completeness',
    label: '联络信息完整度',
    weight: 25,
    score: contactScore,
    matched: contactScore > 0,
    reason: contactReasons.length ? contactReasons.join('、') : '缺少有效联系方式',
  });

  const registryVerified = input.registryStatus === 'verified';
  factors.push({
    key: 'registry_verified',
    label: '登记主体核验',
    weight: 20,
    score: registryVerified ? 20 : 0,
    matched: registryVerified,
    reason: registryVerified ? '主体名称与登记状态一致' : `当前核验状态：${input.registryStatus}`,
  });

  let intentScore = 0;
  const summaryLen = input.intentSummary?.trim().length ?? 0;
  if (summaryLen >= 10) intentScore += 15;
  else if (summaryLen > 0) intentScore += 8;
  if (input.intentLevel === 'high') intentScore += 10;
  else if (input.intentLevel === 'medium') intentScore += 5;
  factors.push({
    key: 'intent_clarity',
    label: '意向清晰度',
    weight: 25,
    score: intentScore,
    matched: intentScore >= 15,
    reason: intentScore >= 20 ? '高意向且需求明确' : intentScore > 0 ? '已有初步意向描述' : '缺少意向说明',
  });

  const source = input.sourceChannel.trim();
  const isReferral = source === '客户介绍' || source === 'customer_referral' || source === 'referral';
  const isDirect = source === 'voice' || source === 'exhibition' || source === 'multimodal';
  const sourceScore = isReferral ? 15 : isDirect ? 10 : 5;
  factors.push({
    key: 'source_quality',
    label: '线索来源质量',
    weight: 15,
    score: sourceScore,
    matched: sourceScore >= 10,
    reason: isReferral ? '高转化推荐来源（客户介绍）' : isDirect ? `直采渠道（${source}）` : `常规来源（${source}）`,
  });

  let followupScore = 0;
  if (input.nextFollowupAt) followupScore += 10;
  if (!isPlaceholderCompanyName(input.companyName)) followupScore += 5;
  factors.push({
    key: 'followup_ready',
    label: '跟进就绪度',
    weight: 15,
    score: followupScore,
    matched: followupScore >= 10,
    reason: followupScore === 15 ? '主体明确且已排定下次跟进' : followupScore > 0 ? '部分就绪' : '待补充主体与跟进计划',
  });

  const scoreTotal = factors.reduce((sum, item) => sum + item.score, 0);
  const scoreGrade: ScoreGrade = scoreTotal >= 85 ? 'S' : scoreTotal >= 70 ? 'A' : scoreTotal >= 50 ? 'B' : 'C';
  return { scoreTotal, scoreGrade, factors };
}

function formatDateYmd(ms: number): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Calculates elapsed working hours between start and end, excluding weekends
 * (Saturday, Sunday) and any YYYY-MM-DD dates in `holidays`.
 * Defaults to UTC+8 business calendar.
 */
export function calculateWorkingHours(
  start: Date,
  end: Date,
  holidays?: ReadonlySet<string>,
  tzOffsetMinutes = 480,
): number {
  const startMs = start.getTime();
  const endMs = end.getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return 0;

  const offsetMs = tzOffsetMinutes * 60_000;
  const dayMs = 86_400_000;
  let cursor = startMs + offsetMs;
  const limit = endMs + offsetMs;
  let workingMs = 0;

  while (cursor < limit) {
    const dayStart = Math.floor(cursor / dayMs) * dayMs;
    const nextDayStart = dayStart + dayMs;
    const segmentEnd = Math.min(limit, nextDayStart);
    const weekday = new Date(dayStart).getUTCDay();
    const isWeekend = weekday === 0 || weekday === 6;
    const isHoliday = holidays ? holidays.has(formatDateYmd(dayStart)) : false;
    if (!isWeekend && !isHoliday) {
      workingMs += segmentEnd - cursor;
    }
    cursor = segmentEnd;
  }

  return Math.round((workingMs / 3_600_000) * 100) / 100;
}

export function isLeadOverdue48h(
  lead: Pick<LeadRecord, 'status' | 'createdAt' | 'ownerId'>,
  now: Date,
  holidays?: ReadonlySet<string>,
): { workingHoursElapsed: number; isOverdue48h: boolean } {
  const created = new Date(lead.createdAt);
  const workingHoursElapsed = calculateWorkingHours(created, now, holidays);
  const terminal = lead.status === 'converted' || lead.status === 'disqualified';
  const isOverdue48h = !terminal && (lead.status === 'pending_triage' || lead.status === 'pending_dispatch' || !lead.ownerId)
    && workingHoursElapsed > 48;
  return { workingHoursElapsed, isOverdue48h };
}
