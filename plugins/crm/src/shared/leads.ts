export const LEAD_STATUSES = [
  'pending_triage',
  'archived_non_inquiry',
  'pending_dispatch',
  'assigned',
  'contacted',
  'qualified',
  'proposal',
  'converted',
  'lost',
] as const;

export type LeadStatus = typeof LEAD_STATUSES[number];

export const LEAD_BOARD_STAGES = [
  'pending_triage',
  'pending_dispatch',
  'assigned',
  'contacted',
  'qualified',
  'proposal',
  'converted',
  'lost',
] as const;

export const ALLOWED_STAGE_TRANSITIONS: Readonly<Record<LeadStatus, readonly LeadStatus[]>> = {
  pending_triage: ['pending_dispatch', 'archived_non_inquiry'],
  archived_non_inquiry: [],
  pending_dispatch: ['assigned', 'lost'],
  assigned: ['contacted', 'lost'],
  contacted: ['qualified', 'lost'],
  qualified: ['proposal', 'converted', 'lost'],
  proposal: ['converted', 'lost'],
  converted: [],
  lost: [],
};

export const CALLER_ROLES = ['terminal', 'channel_proxy', 'unknown'] as const;
export type CallerRole = typeof CALLER_ROLES[number];

export const SCORE_GRADES = ['S', 'A', 'B', 'C'] as const;
export type ScoreGrade = typeof SCORE_GRADES[number];

export const REGISTRY_STATUSES = [
  'unverified',
  'verified',
  'mismatch',
  'skipped_placeholder',
  'isolated_homonym',
] as const;
export type RegistryStatus = typeof REGISTRY_STATUSES[number];

export const DEDUP_STATUSES = ['clean', 'duplicate_hit', 'review_required'] as const;
export type DedupStatus = typeof DEDUP_STATUSES[number];

export const LEAD_SOURCES = [
  '电话咨询',
  '官网留资',
  '展会收集',
  '名片导入',
  '图文导入',
  '客户介绍',
  '渠道报备',
  '其他',
] as const;

export const ALLOWED_ATTACHMENT_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'text/plain',
]);

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_CAPTURE = 10;
export const CALLBACK_MERGE_WINDOW_MS = 24 * 60 * 60 * 1000;
export const SLA_WORKING_HOURS_LIMIT = 48;

export const LEAD_FIELD_SOURCES = ['asr', 'ocr_card', 'image_text', 'manual', 'callback', 'registry'] as const;
export type LeadFieldSource = typeof LEAD_FIELD_SOURCES[number];

export interface ScoreFactor {
  key: string;
  label: string;
  weight: number;
  points: number;
  matched: boolean;
  rationale: string;
}

export interface LeadRecord {
  id: string;
  leadCode: string;
  phoneNormalized: string | null;
  phoneRaw: string | null;
  terminalCompany: string | null;
  terminalContact: string | null;
  callerCompany: string | null;
  callerContact: string | null;
  callerRole: CallerRole;
  brandModelSpecified: boolean;
  source: string;
  sourceChannel: string | null;
  intentSummary: string | null;
  score: number;
  scoreGrade: ScoreGrade;
  scoreFactors: ScoreFactor[];
  registryStatus: RegistryStatus;
  registrySnapshot: Record<string, unknown> | null;
  dedupStatus: DedupStatus;
  dedupSummary: Record<string, unknown> | null;
  regionCode: string;
  productLine: string;
  department: string;
  team: string;
  leaderId: string | null;
  ownerId: string | null;
  createdBy: string;
  status: LeadStatus;
  stage: LeadStatus;
  nextStep: string | null;
  nextFollowUpAt: string | null;
  lastActivityAt: string;
  externalRef: string | null;
  dealId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  overdue48h?: boolean;
  workingHoursElapsed?: number;
}

export interface LeadEventRecord {
  id: string;
  leadId: string;
  kind: string;
  eventKey: string | null;
  recordingId: string | null;
  actorId: string;
  payload: Record<string, unknown>;
  syncStatus: string;
  syncResult: Record<string, unknown> | null;
  createdAt: string;
}

export type EmptyReason = 'no_data' | 'no_filter_match' | null;

const PLACEHOLDER_TERMS = new Set([
  '未知',
  '待确认',
  '未提供',
  '待核实',
  '匿名',
  '临时客户',
  '某公司',
  '个人',
  '无',
  '暂无',
  'tbd',
  'n/a',
  'na',
  'unknown',
  'none',
  'placeholder',
]);

export function isPlaceholderValue(value: unknown): boolean {
  if (typeof value !== 'string') return true;
  const trimmed = value.normalize('NFKC').trim();
  if (!trimmed) return true;
  if (PLACEHOLDER_TERMS.has(trimmed.toLowerCase())) return true;
  return /^(?:待(?:确认|核实|补充|填写)|未知|临时|匿名)/.test(trimmed);
}

export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.normalize('NFKC').trim();
  if (!trimmed || isPlaceholderValue(trimmed)) return null;
  const stripped = trimmed.replace(/[\s().-]+/g, '');
  const withoutCnPrefix = stripped.startsWith('+86')
    ? stripped.slice(3)
    : stripped.startsWith('0086')
      ? stripped.slice(4)
      : stripped.startsWith('86') && stripped.length === 13
        ? stripped.slice(2)
        : stripped;
  if (/^1[3-9]\d{9}$/.test(withoutCnPrefix)) return withoutCnPrefix;
  if (/^\+[1-9]\d{7,14}$/.test(stripped)) return stripped;
  return null;
}

export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  if (phone.length >= 7) {
    return phone.slice(0, 3) + '****' + phone.slice(-4);
  }
  return '***';
}

export function isValidLeadStatus(value: unknown): value is LeadStatus {
  return typeof value === 'string' && (LEAD_STATUSES as readonly string[]).includes(value);
}

export function canTransitionStage(from: LeadStatus, to: LeadStatus): boolean {
  return ALLOWED_STAGE_TRANSITIONS[from].includes(to);
}

const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

function formatDateKey(utcMs: number, tzOffsetMinutes: number): string {
  const shifted = new Date(utcMs + tzOffsetMinutes * 60 * 1000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isWeekend(utcMs: number, tzOffsetMinutes: number): boolean {
  const shifted = new Date(utcMs + tzOffsetMinutes * 60 * 1000);
  const day = shifted.getUTCDay();
  return day === 0 || day === 6;
}

/**
 * Calculates elapsed working hours between two timestamps, excluding weekends
 * and configured holiday dates (YYYY-MM-DD in the given timezone offset, default UTC+8).
 */
export function calculateWorkingHours(
  start: Date | string,
  end: Date | string,
  holidays: ReadonlySet<string> = new Set(),
  tzOffsetMinutes = 480,
): number {
  const startMs = typeof start === 'string' ? Date.parse(start) : start.getTime();
  const endMs = typeof end === 'string' ? Date.parse(end) : end.getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return 0;

  const offsetMs = tzOffsetMinutes * 60 * 1000;
  let cursor = startMs;
  let workingMs = 0;

  while (cursor < endMs) {
    const localDayIndex = Math.floor((cursor + offsetMs) / MS_PER_DAY);
    const nextDayStartUtc = (localDayIndex + 1) * MS_PER_DAY - offsetMs;
    const segmentEnd = Math.min(endMs, nextDayStartUtc);
    const key = formatDateKey(cursor, tzOffsetMinutes);
    if (!isWeekend(cursor, tzOffsetMinutes) && !holidays.has(key)) {
      workingMs += segmentEnd - cursor;
    }
    cursor = segmentEnd;
  }

  return Math.round((workingMs / MS_PER_HOUR) * 100) / 100;
}
