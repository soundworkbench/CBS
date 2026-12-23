export type LeadStatus =
  | 'pending_triage'
  | 'pending_dispatch'
  | 'assigned'
  | 'archived'
  | 'converted';

export type LeadStage =
  | 'awaiting_first_call'
  | 'contacting'
  | 'connected'
  | 'converted';

export type ScoreGrade = 'S' | 'A' | 'B' | 'C';

export type RegistryStatus =
  | 'unverified'
  | 'verified'
  | 'skipped_placeholder'
  | 'conflict_isolated';

export type LeadEventKind =
  | 'create'
  | 'asr_extract'
  | 'callback_merge'
  | 'multimodal_capture'
  | 'registry_verify'
  | 'market_confirm'
  | 'market_archive'
  | 'leader_reassign'
  | 'stage_change'
  | 'followup'
  | 'watchdog_remind'
  | 'convert';

export type SyncStatus = 'none' | 'synced' | 'failed' | 'skipped';

export interface ScoreFactor {
  key: 'scale' | 'model_match' | 'urgency' | 'existing_customer';
  label: string;
  score: number;
  maxScore: number;
  basis: string;
}

export interface LeadAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  url?: string;
  source: 'work_partner_bridge' | 'inline_upload' | 'asr_recording';
}

export interface LeadRecord {
  id: string;
  lead_code: string;
  phone_normalized: string | null;
  phone_display: string | null;
  company_name: string;
  company_verified: boolean;
  terminal_company: string | null;
  caller_company: string | null;
  is_channel_proxy: boolean;
  brand_or_model_specified: boolean;
  contact_name: string | null;
  requirement: string | null;
  product_line: string;
  model_hint: string | null;
  region_code: string;
  department: string;
  team_id: string;
  source: string;
  field_sources: Record<string, string>;
  registry_status: RegistryStatus;
  registry_snapshot: Record<string, unknown> | null;
  score_grade: ScoreGrade;
  score_total: number;
  score_factors: ScoreFactor[];
  status: LeadStatus;
  stage: LeadStage;
  owner_id: string | null;
  owner_locked: boolean;
  leader_id: string | null;
  routed_owner_id: string | null;
  route_reason: string | null;
  route_conflict: boolean;
  next_action: string | null;
  next_action_at: string | null;
  external_code: string | null;
  converted_account_id: string | null;
  converted_deal_id: string | null;
  attachments: LeadAttachment[];
  assigned_at: string | null;
  first_followup_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  version: number;
  overdue_48h?: boolean;
  overdue_working_hours?: number;
}

export interface LeadEventRecord {
  id: string;
  lead_id: string;
  event_key: string;
  kind: LeadEventKind;
  recording_id: string | null;
  actor_id: string;
  delta: Record<string, unknown>;
  sync_status: SyncStatus;
  sync_detail: Record<string, unknown> | null;
  created_at: string;
}

export interface DedupMatch {
  source: 'erp_order_source' | 'legacy_crm_adapter' | 'business_ledger' | 'crm_leads';
  matchType: 'phone_exact' | 'phone_out_of_window_review' | 'company_recommend_owner';
  masked?: boolean;
  leadId?: string;
  leadCode?: string;
  companyName?: string;
  ownerId?: string;
  ownerName?: string;
  lastActivityAt?: string;
  canCreateNew: boolean;
  chatTargetOwnerId?: string;
  reason: string;
}

export interface LeadAnalyticsSummary {
  total: number;
  pendingTriage: number;
  pendingDispatch: number;
  assigned: number;
  converted: number;
  overdueCount: number;
  byOwner: Array<{
    ownerId: string;
    label: string;
    total: number;
    overdue: number;
  }>;
  overdueBuckets: Array<{
    key: 'gt_48h' | 'gt_72h';
    label: string;
    count: number;
  }>;
}

export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  pending_triage: '待分拣',
  pending_dispatch: '待改派',
  assigned: '已分配',
  archived: '已归档',
  converted: '已转化',
};

export const LEAD_STATUS_TONES: Record<LeadStatus, 'neutral' | 'info' | 'warn' | 'ok' | 'danger'> = {
  pending_triage: 'warn',
  pending_dispatch: 'info',
  assigned: 'neutral',
  archived: 'neutral',
  converted: 'ok',
};

export const LEAD_STAGE_LABELS: Record<LeadStage, string> = {
  awaiting_first_call: '待首通',
  contacting: '联系中',
  connected: '已建联',
  converted: '已转化',
};

export const LEAD_STAGE_ORDER: readonly LeadStage[] = [
  'awaiting_first_call',
  'contacting',
  'connected',
  'converted',
];

export const SCORE_GRADE_TONES: Record<ScoreGrade, 'ok' | 'info' | 'warn' | 'neutral'> = {
  S: 'ok',
  A: 'info',
  B: 'warn',
  C: 'neutral',
};

export const ALLOWED_ATTACHMENT_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'audio/mpeg',
  'audio/wav',
  'audio/mp4',
]);

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

export const CALLBACK_MERGE_WINDOW_MS = 24 * 60 * 60 * 1000;
export const OVERDUE_WORKING_HOURS_LIMIT = 48;

const PLACEHOLDER_COMPANIES = new Set([
  '', '待核实', '待补充', '未知', '未知公司', '未提供', '暂未提供', '个人', '个人客户', '待确认',
]);

const UNIVERSITY_PATTERN = /(?:大学|学院|研究院|高校|实验室|附属医院|中学|职校)/;
const MOBILE_PATTERN = /^1[3-9]\d{9}$/;
const CONTACT_PHONE_PATTERN = /(?:\+?86[- ]?)?1[3-9]\d{9}/;
const CONTACT_EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const CONTACT_LANDLINE_PATTERN = /\b0\d{2,3}-\d{7,8}\b/;

export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  let digits = String(raw).trim().replace(/[\s\-().]/g, '');
  if (digits.startsWith('+86')) digits = digits.slice(3);
  else if (digits.startsWith('86') && digits.length === 13) digits = digits.slice(2);
  return MOBILE_PATTERN.test(digits) ? digits : null;
}

export function maskPhone(phone: string | null | undefined): string {
  const normalized = normalizePhone(phone);
  if (!normalized) return '无有效号码';
  return normalized.slice(0, 3) + '****' + normalized.slice(7);
}

export function hasContactData(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const text = raw.trim();
  if (!text) return false;
  return (
    CONTACT_PHONE_PATTERN.test(text) ||
    CONTACT_EMAIL_PATTERN.test(text) ||
    CONTACT_LANDLINE_PATTERN.test(text)
  );
}

export function isPlaceholderCompany(raw: unknown): boolean {
  if (typeof raw !== 'string') return true;
  const normalized = raw.trim();
  return PLACEHOLDER_COMPANIES.has(normalized) || normalized.startsWith('待核实');
}

export function isUniversityEntity(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  return UNIVERSITY_PATTERN.test(raw.trim());
}

export function validateAttachment(input: {
  name: string;
  mimeType: string;
  sizeBytes: number;
}): { valid: true } | { valid: false; reason: string } {
  const name = (input.name ?? '').trim();
  if (!name || name.length > 200) {
    return { valid: false, reason: '附件名称不能为空且不超过 200 字符' };
  }
  if (!ALLOWED_ATTACHMENT_MIMES.has(input.mimeType)) {
    return { valid: false, reason: '不支持的附件类型，仅支持常见图片、PDF 与音频文件' };
  }
  if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0 || input.sizeBytes > MAX_ATTACHMENT_BYTES) {
    return { valid: false, reason: '附件大小须在 1 字节至 10MB 之间' };
  }
  return { valid: true };
}

export interface ScoreEvaluationInput {
  companyScale?: 'enterprise' | 'mid' | 'small' | 'unknown';
  modelMatched?: boolean;
  modelHint?: string | null;
  urgency?: 'high' | 'medium' | 'low';
  existingCustomer?: boolean;
}

export function evaluateLeadScore(input: ScoreEvaluationInput): {
  grade: ScoreGrade;
  total: number;
  factors: ScoreFactor[];
} {
  const scaleScore = input.companyScale === 'enterprise' ? 30
    : input.companyScale === 'mid' ? 20
      : input.companyScale === 'small' ? 10 : 5;
  const scaleBasis = input.companyScale === 'enterprise' ? '大型/集团企业'
    : input.companyScale === 'mid' ? '中型企业'
      : input.companyScale === 'small' ? '小型企业' : '规模待补充';

  const modelScore = input.modelMatched ? 30 : input.modelHint?.trim() ? 18 : 5;
  const modelBasis = input.modelMatched ? '型号精确匹配主营产品线'
    : input.modelHint?.trim() ? '已提供意向型号线索' : '暂未明确具体型号';

  const urgencyScore = input.urgency === 'high' ? 25
    : input.urgency === 'medium' ? 15 : 6;
  const urgencyBasis = input.urgency === 'high' ? '近期明确采购排期'
    : input.urgency === 'medium' ? '存在中期评估计划' : '常规咨询或暂未定时间';

  const existingScore = input.existingCustomer ? 15 : 0;
  const existingBasis = input.existingCustomer ? '命中老客合作或历史档案信号' : '新客户线索';

  const factors: ScoreFactor[] = [
    { key: 'scale', label: '客户规模', score: scaleScore, maxScore: 30, basis: scaleBasis },
    { key: 'model_match', label: '型号匹配', score: modelScore, maxScore: 30, basis: modelBasis },
    { key: 'urgency', label: '紧迫度', score: urgencyScore, maxScore: 25, basis: urgencyBasis },
    { key: 'existing_customer', label: '老客信号', score: existingScore, maxScore: 15, basis: existingBasis },
  ];

  const total = factors.reduce((sum, item) => sum + item.score, 0);
  const grade: ScoreGrade = total >= 80 ? 'S' : total >= 60 ? 'A' : total >= 40 ? 'B' : 'C';
  return { grade, total, factors };
}

function formatUtcDateKey(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Calculates elapsed working hours between `start` and `end` (UTC calendar days),
 * excluding Saturdays, Sundays, and any YYYY-MM-DD dates in `holidays`.
 */
export function calcWorkingHours(
  start: Date | string,
  end: Date | string,
  holidays: ReadonlySet<string> = new Set(),
): number {
  const from = start instanceof Date ? start : new Date(start);
  const to = end instanceof Date ? end : new Date(end);
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || to <= from) return 0;

  let totalMs = 0;
  let cursor = new Date(from.getTime());
  while (cursor < to) {
    const dayStartUtc = Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), cursor.getUTCDate());
    const nextDayUtc = dayStartUtc + 24 * 60 * 60 * 1000;
    const segmentEnd = Math.min(nextDayUtc, to.getTime());
    const dayOfWeek = cursor.getUTCDay();
    const dateKey = formatUtcDateKey(cursor);
    if (dayOfWeek !== 0 && dayOfWeek !== 6 && !holidays.has(dateKey)) {
      totalMs += segmentEnd - cursor.getTime();
    }
    cursor = new Date(segmentEnd);
  }
  return Math.round((totalMs / (60 * 60 * 1000)) * 100) / 100;
}

export function isOverdue48WorkingHours(
  assignedAt: string | null | undefined,
  firstFollowupAt: string | null | undefined,
  now: Date = new Date(),
  holidays: ReadonlySet<string> = new Set(),
): { overdue: boolean; workingHours: number } {
  if (!assignedAt || firstFollowupAt) return { overdue: false, workingHours: 0 };
  const workingHours = calcWorkingHours(assignedAt, now, holidays);
  return { overdue: workingHours >= OVERDUE_WORKING_HOURS_LIMIT, workingHours };
}
