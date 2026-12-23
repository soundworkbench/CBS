import { hasContactData } from '../../../workbench-shell/src/shared/validation-lite';
import {
  PROXY_FORCED_SOURCE,
  SLA_WORKING_HOURS,
  type DedupMatch,
  type LeadGrade,
  type LeadStatus,
  type RegistryStatus,
  type ScoreFactor,
} from '../shared/leads';
import { isCompanyWideActor, type CrmActor } from './access';

const MOBILE_PATTERN = /^1[3-9]\d{9}$/;
const PLACEHOLDER_NAMES = new Set([
  '未知',
  '未知客户',
  '待确认',
  '待补全',
  '新客户',
  '临时客户',
  '测试客户',
  '匿名',
  '散客',
  '个人',
  'tbd',
  'n/a',
  'na',
  'unknown',
  'pending',
  'none',
  '-',
  '--',
]);

const STAGE_TRANSITIONS: Record<LeadStatus, readonly LeadStatus[]> = {
  pending_triage: ['pending_dispatch', 'disqualified'],
  pending_dispatch: ['assigned', 'disqualified'],
  assigned: ['qualified', 'disqualified'],
  qualified: ['assigned', 'disqualified'],
  disqualified: ['pending_triage'],
  converted: [],
};

const ACTIVE_SLA_STATUSES = new Set<LeadStatus>([
  'pending_triage',
  'pending_dispatch',
  'assigned',
  'qualified',
]);

const TZ_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let digits = raw.replace(/[\s\-().]/g, '');
  if (digits.startsWith('+86')) digits = digits.slice(3);
  else if (digits.startsWith('0086')) digits = digits.slice(4);
  else if (digits.startsWith('86') && digits.length === 13) digits = digits.slice(2);
  return MOBILE_PATTERN.test(digits) ? digits : null;
}

export function isPlaceholderCompanyName(name: string): boolean {
  const trimmed = name.trim();
  if (trimmed.length < 2) return true;
  return PLACEHOLDER_NAMES.has(trimmed.toLowerCase());
}

export interface ScoreInput {
  companyName: string;
  contactName?: string | null;
  phoneNormalized?: string | null;
  registryStatus: RegistryStatus;
  intentSummary?: string | null;
  sourceChannel: string;
  nextFollowupAt?: string | null;
  proxyBrand?: string | null;
}

export function calculateExplainableScore(input: ScoreInput): {
  score: number;
  grade: LeadGrade;
  factors: ScoreFactor[];
} {
  const hasPhone = Boolean(input.phoneNormalized);
  const registryVerified = input.registryStatus === 'verified';
  const intentLen = (input.intentSummary ?? '').trim().length;
  const intentEarned = intentLen >= 10 ? 20 : intentLen >= 4 ? 10 : 0;
  const sourceEarned = input.sourceChannel === PROXY_FORCED_SOURCE
    ? 15
    : ['官网', '展会', '渠道'].includes(input.sourceChannel)
      ? 10
      : 5;
  const companyValid = !isPlaceholderCompanyName(input.companyName);
  const hasDetail = Boolean(
    (input.contactName && input.contactName.trim().length > 0)
    || input.nextFollowupAt
    || (input.proxyBrand && input.proxyBrand.trim().length > 0),
  );
  const profileEarned = (companyValid ? 10 : 0) + (hasDetail ? 10 : 0);

  const factors: ScoreFactor[] = [
    {
      key: 'valid_phone',
      label: '有效手机号',
      weight: 20,
      earned: hasPhone ? 20 : 0,
      matched: hasPhone,
      reason: hasPhone ? '已识别有效手机号' : '缺少有效手机号',
    },
    {
      key: 'registry_verified',
      label: '工商登记核验',
      weight: 25,
      earned: registryVerified ? 25 : 0,
      matched: registryVerified,
      reason: registryVerified ? '主体登记核验一致' : '尚未通过主体核验',
    },
    {
      key: 'intent_clarity',
      label: '意向明确度',
      weight: 20,
      earned: intentEarned,
      matched: intentEarned === 20,
      reason: intentEarned === 20 ? '意向描述完整' : intentEarned > 0 ? '意向描述较简略' : '缺少意向描述',
    },
    {
      key: 'source_quality',
      label: '来源质量',
      weight: 15,
      earned: sourceEarned,
      matched: sourceEarned >= 10,
      reason: sourceEarned === 15 ? '高意向推荐来源' : sourceEarned === 10 ? '标准营销来源' : '普通线索来源',
    },
    {
      key: 'profile_completeness',
      label: '主体资料完整度',
      weight: 20,
      earned: profileEarned,
      matched: profileEarned === 20,
      reason: profileEarned === 20 ? '主体与联络信息完整' : profileEarned > 0 ? '部分主体资料待补全' : '主体资料不完整',
    },
  ];

  const score = factors.reduce((sum, factor) => sum + factor.earned, 0);
  const grade: LeadGrade = score >= 85 ? 'S' : score >= 70 ? 'A' : score >= 50 ? 'B' : 'C';
  return { score, grade, factors };
}

function formatShiftedDate(shiftedMs: number): string {
  const d = new Date(shiftedMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function calculateWorkingHours(
  start: Date,
  end: Date,
  holidays?: ReadonlySet<string>,
): number {
  const startMs = start.getTime();
  const endMs = end.getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return 0;

  let cursor = startMs + TZ_OFFSET_MS;
  const limit = endMs + TZ_OFFSET_MS;
  let workingMs = 0;

  while (cursor < limit) {
    const dayStart = Math.floor(cursor / DAY_MS) * DAY_MS;
    const nextDayStart = dayStart + DAY_MS;
    const segmentEnd = Math.min(limit, nextDayStart);
    const dayOfWeek = new Date(dayStart).getUTCDay();
    const dateKey = formatShiftedDate(dayStart);

    if (dayOfWeek !== 0 && dayOfWeek !== 6 && !holidays?.has(dateKey)) {
      workingMs += segmentEnd - cursor;
    }
    cursor = nextDayStart;
  }

  return Math.round((workingMs / HOUR_MS) * 100) / 100;
}

export function isLeadOverdue(
  status: LeadStatus,
  createdAt: Date,
  now: Date = new Date(),
  holidays?: ReadonlySet<string>,
): { overdue: boolean; workingHoursOpen: number } {
  const workingHoursOpen = calculateWorkingHours(createdAt, now, holidays);
  const overdue = ACTIVE_SLA_STATUSES.has(status) && workingHoursOpen > SLA_WORKING_HOURS;
  return { overdue, workingHoursOpen };
}

export function canTransitionStage(from: LeadStatus, to: LeadStatus): boolean {
  return STAGE_TRANSITIONS[from].includes(to);
}

export function buildScopeWhereClause(
  actor: CrmActor,
  view: 'personal' | 'management',
  startIndex = 1,
): { sql: string; params: unknown[]; nextIndex: number } {
  const params: unknown[] = [actor.productLines];
  let idx = startIndex;
  const pProductLines = `$${idx++}`;
  const clauses: string[] = [`product_line = ANY(${pProductLines}::text[])`];

  if (view === 'personal') {
    params.push(actor.id);
    clauses.push(`owner_id = $${idx++}`);
    return { sql: clauses.join(' AND '), params, nextIndex: idx };
  }

  if (isCompanyWideActor(actor)) {
    return { sql: clauses.join(' AND '), params, nextIndex: idx };
  }

  const roleClauses: string[] = [];
  for (const role of actor.roles) {
    if (role === 'crm_dept_head') {
      params.push(actor.department);
      roleClauses.push(`department = $${idx++}`);
    } else if (role === 'crm_team_lead') {
      params.push(actor.department, actor.team);
      roleClauses.push(`(department = $${idx++} AND team = $${idx++})`);
    } else if (role === 'crm_marketing' || role === 'crm_ops_channel') {
      params.push(actor.region);
      roleClauses.push(`region_code = $${idx++}`);
    } else {
      params.push(actor.id);
      roleClauses.push(`owner_id = $${idx++}`);
    }
  }

  clauses.push(roleClauses.length ? `(${roleClauses.join(' OR ')})` : 'FALSE');
  return { sql: clauses.join(' AND '), params, nextIndex: idx };
}

export function sanitizePublicLabel(value: string | null | undefined, fallback = '受限记录'): string {
  if (!value) return fallback;
  const trimmed = value.trim();
  if (!trimmed || hasContactData(trimmed)) return fallback;
  return trimmed;
}

export function maskCrossScopeDedupItem(
  source: DedupMatch['source'],
  matchType: DedupMatch['matchType'],
): DedupMatch {
  const item: DedupMatch = {
    source,
    matchType,
    masked: true,
    regionHint: 'other_scope',
  };
  if (hasContactData(JSON.stringify(item))) {
    throw new Error('CONTACT_DATA_LEAK_BLOCKED');
  }
  return item;
}

export interface AsrExtractionResult {
  companyName: string;
  contactName: string | null;
  phoneNormalized: string | null;
  intentSummary: string;
  nextFollowupAt: string | null;
  lowConfidenceFields: string[];
}

export function extractFromTranscript(input: {
  transcript: string;
  companyName?: string;
  contactName?: string;
  phone?: string;
  intentSummary?: string;
  nextFollowupAt?: string;
  fieldConfidence?: Record<string, number>;
}): AsrExtractionResult {
  const text = input.transcript.trim();
  const confidence = input.fieldConfidence ?? {};
  const lowConfidenceFields: string[] = [];

  const companyMatch = text.match(/(?:公司|单位|客户)[：:\s]*([^\s，。,.;；]{2,40})/);
  const contactMatch = text.match(/(?:联系人|先生|女士|经理|总)[：:\s]*([^\s，。,.;；]{1,20})/);
  const phoneMatch = text.match(/(?:\+?86[- ]?)?(1[3-9]\d{9})/);

  const companyName = (input.companyName ?? companyMatch?.[1] ?? '待确认').trim();
  const contactName = (input.contactName ?? contactMatch?.[1] ?? null)?.trim() || null;
  const phoneNormalized = normalizePhone(input.phone ?? phoneMatch?.[1] ?? null);
  const intentSummary = (input.intentSummary ?? text.slice(0, 300)).trim();
  const nextFollowupAt = input.nextFollowupAt ?? null;

  if (isPlaceholderCompanyName(companyName) || (confidence.companyName ?? 1) < 0.75) {
    lowConfidenceFields.push('companyName');
  }
  if (!contactName || (confidence.contactName ?? 1) < 0.75) {
    lowConfidenceFields.push('contactName');
  }
  if (!phoneNormalized || (confidence.phone ?? 1) < 0.75) {
    lowConfidenceFields.push('phone');
  }
  if (intentSummary.length < 6 || (confidence.intentSummary ?? 1) < 0.75) {
    lowConfidenceFields.push('intentSummary');
  }

  return {
    companyName,
    contactName,
    phoneNormalized,
    intentSummary,
    nextFollowupAt,
    lowConfidenceFields,
  };
}
