export type LeadStatus =
  | 'pending_triage'
  | 'pending_dispatch'
  | 'assigned'
  | 'converted'
  | 'archived';

export type LeadStage = 'to_call' | 'contacting' | 'connected' | 'converted';

export type LeadGrade = 'S' | 'A' | 'B' | 'C';

export type LeadSource =
  | 'direct'
  | 'inbound_call'
  | 'website'
  | 'exhibition'
  | 'partner_bridge'
  | 'customer_referral';

export type FieldProvenance = 'manual' | 'asr' | 'ocr_card' | 'partner_bridge' | 'registry';

export type LeadEventKind =
  | 'create'
  | 'asr_extract'
  | 'callback_merge'
  | 'multimodal_capture'
  | 'registry_verify'
  | 'market_confirm'
  | 'market_archive'
  | 'leader_reassign'
  | 'stage_move'
  | 'convert'
  | 'overdue_48h_remind';

export type LeadAction =
  | 'lead.read'
  | 'lead.create'
  | 'lead.callback_merge'
  | 'lead.market_confirm'
  | 'lead.leader_reassign'
  | 'lead.stage_move'
  | 'lead.convert'
  | 'lead.drilldown'
  | 'lead.dedup'
  | 'lead.remind';

export interface ScoreFactor {
  key: 'scale' | 'model_match' | 'urgency' | 'existing_customer';
  label: string;
  weight: number;
  points: number;
  evidence: string;
}

export interface LeadScoreResult {
  grade: LeadGrade;
  score: number;
  factors: ScoreFactor[];
}

export interface LeadAttachment {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  source: FieldProvenance;
  audioUrl?: string;
}

export interface LeadRecord {
  id: string;
  leadCode: string;
  phoneRaw: string | null;
  phoneNormalized: string | null;
  contactName: string;
  terminalCompany: string;
  terminalCompanyVerified: boolean;
  terminalRegistryStatus: string;
  callerCompany: string;
  isChannelProxy: boolean;
  specifiesBrandOrModel: boolean;
  requirementSummary: string;
  modelInterest: string;
  sourceChannel: LeadSource;
  fieldProvenance: Record<string, FieldProvenance>;
  scoreGrade: LeadGrade;
  scoreValue: number;
  scoreFactors: ScoreFactor[];
  regionCode: string;
  departmentId: string;
  teamId: string;
  productLine: string;
  status: LeadStatus;
  stage: LeadStage;
  ownerId: string;
  leaderId: string | null;
  routeReason: string;
  routeConflict: boolean;
  nextAction: string;
  nextActionAt: string | null;
  assignedAt: string | null;
  lastFollowupAt: string | null;
  externalTicketNo: string | null;
  externalSyncStatus: 'none' | 'synced' | 'failed';
  convertedAccountId: string | null;
  convertedDealId: string | null;
  archivedReason: string | null;
  attachments: LeadAttachment[];
  version: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  overdue48h?: boolean;
  workingHoursSinceAssigned?: number;
}

export interface LeadEventRecord {
  id: string;
  leadId: string;
  eventKey: string;
  kind: LeadEventKind;
  recordingId: string | null;
  actorId: string;
  actorRole: string;
  delta: Record<string, unknown>;
  syncResult: Record<string, unknown>;
  createdAt: string;
}

export interface DedupCandidate {
  source: 'erp_order_source' | 'legacy_crm_adapter' | 'business_ledger' | 'crm_leads';
  matchType: 'phone_exact' | 'phone_over_24h' | 'company_recommend';
  recordId: string;
  leadCode?: string;
  companyName: string;
  ownerId: string;
  ownerName?: string;
  createdAt?: string;
}

export interface DedupResult {
  phoneNormalized: string | null;
  isDuplicate: boolean;
  requiresReview: boolean;
  canCreateNew: boolean;
  recommendedOwnerId: string | null;
  duplicateLeadId: string | null;
  duplicateOwnerId: string | null;
  candidates: DedupCandidate[];
}

export interface DrilldownRow {
  key: string;
  label: string;
  regionCode: string;
  total: number;
  pendingTriage: number;
  pendingDispatch: number;
  assigned: number;
  overdue48h: number;
}

export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  pending_triage: '待分拣',
  pending_dispatch: '待改派',
  assigned: '已分配',
  converted: '已转化',
  archived: '已归档',
};

export const LEAD_STAGE_LABELS: Record<LeadStage, string> = {
  to_call: '待首通',
  contacting: '联系中',
  connected: '已建联',
  converted: '已转化',
};

export const LEAD_STAGE_ORDER: readonly LeadStage[] = [
  'to_call',
  'contacting',
  'connected',
  'converted',
];

export const LEAD_SOURCE_LABELS: Record<LeadSource, string> = {
  direct: '直接来电',
  inbound_call: '呼入录音',
  website: '官网留资',
  exhibition: '展会采集',
  partner_bridge: '伙伴协作',
  customer_referral: '客户介绍',
};

export const PLACEHOLDER_VALUES = new Set([
  '',
  '待核实',
  '待补充',
  '未知',
  '未知公司',
  '未填写',
  '暂无',
  '个人',
]);

export function isPlaceholderValue(value: string | null | undefined): boolean {
  if (!value) return true;
  const trimmed = value.trim();
  return !trimmed || PLACEHOLDER_VALUES.has(trimmed);
}

export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const compact = raw.trim().replace(/[\s\-().]/g, '');
  if (!compact) return null;
  const withoutPrefix = compact.startsWith('+86')
    ? compact.slice(3)
    : compact.startsWith('0086')
      ? compact.slice(4)
      : compact.startsWith('86') && compact.length === 13
        ? compact.slice(2)
        : compact;
  if (/^1[3-9]\d{9}$/.test(withoutPrefix)) return withoutPrefix;
  if (/^\+[1-9]\d{7,14}$/.test(compact)) return compact;
  return null;
}

const MOBILE_QUERY_RE = /(?:\+?86[\s-]?)?1[3-9]\d[\s-]?\d{4}[\s-]?\d{4}/;
const LANDLINE_QUERY_RE = /\b0\d{2,3}[\s-]?\d{7,8}\b/;
const EMAIL_QUERY_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const WECHAT_OR_TEL_RE = /(?:微信|手机|电话|手机号|座机|邮箱|tel|phone|mobile|email)\s*[:：=]?\s*[A-Za-z0-9_+.-]{5,}/i;

export function hasContactData(input: unknown): boolean {
  if (typeof input !== 'string') return false;
  const text = input.trim();
  if (!text) return false;
  if (normalizePhone(text) !== null) return true;
  return MOBILE_QUERY_RE.test(text)
    || LANDLINE_QUERY_RE.test(text)
    || EMAIL_QUERY_RE.test(text)
    || WECHAT_OR_TEL_RE.test(text);
}

export interface ScoreLeadInput {
  companyScale?: 'enterprise' | 'mid' | 'small' | 'unknown';
  modelInterest?: string;
  matchedModels?: readonly string[];
  urgency?: 'immediate' | 'quarter' | 'exploratory';
  isExistingCustomer?: boolean;
  existingOrderCount?: number;
}

export function scoreLead(input: ScoreLeadInput): LeadScoreResult {
  const scalePoints = input.companyScale === 'enterprise' ? 30
    : input.companyScale === 'mid' ? 20
      : input.companyScale === 'small' ? 10 : 5;
  const scaleEvidence = input.companyScale === 'enterprise' ? '大型/集团主体'
    : input.companyScale === 'mid' ? '中型企业主体'
      : input.companyScale === 'small' ? '小型企业主体' : '主体规模待核实';

  const hasModel = Boolean(input.modelInterest?.trim());
  const exactModelMatch = hasModel && (!input.matchedModels || input.matchedModels.length === 0
    || input.matchedModels.some(m => input.modelInterest!.toLowerCase().includes(m.toLowerCase())));
  const modelPoints = exactModelMatch ? 30 : hasModel ? 18 : 5;
  const modelEvidence = exactModelMatch ? `命中明确型号：${input.modelInterest!.trim()}`
    : hasModel ? `待匹配型号：${input.modelInterest!.trim()}` : '未指明具体型号';

  const urgencyPoints = input.urgency === 'immediate' ? 25
    : input.urgency === 'quarter' ? 15 : 8;
  const urgencyEvidence = input.urgency === 'immediate' ? '近期明确采购窗口'
    : input.urgency === 'quarter' ? '季度内跟进计划' : '初步咨询了解';

  const existingPoints = input.isExistingCustomer
    ? Math.min(15, 10 + Math.min(5, input.existingOrderCount ?? 0))
    : 0;
  const existingEvidence = input.isExistingCustomer
    ? `命中老客信号${input.existingOrderCount ? `（历史单据 ${input.existingOrderCount} 笔）` : ''}`
    : '新客线索';

  const factors: ScoreFactor[] = [
    { key: 'scale', label: '客户规模', weight: 30, points: scalePoints, evidence: scaleEvidence },
    { key: 'model_match', label: '型号匹配', weight: 30, points: modelPoints, evidence: modelEvidence },
    { key: 'urgency', label: '紧迫度', weight: 25, points: urgencyPoints, evidence: urgencyEvidence },
    { key: 'existing_customer', label: '老客信号', weight: 15, points: existingPoints, evidence: existingEvidence },
  ];

  const score = factors.reduce((sum, item) => sum + item.points, 0);
  const grade: LeadGrade = score >= 85 ? 'S' : score >= 65 ? 'A' : score >= 45 ? 'B' : 'C';
  return { grade, score, factors };
}

function formatUtcDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function calculateWorkingHours(
  startIso: string | Date,
  endIso: string | Date,
  holidays: ReadonlySet<string> = new Set(),
): number {
  const start = startIso instanceof Date ? startIso : new Date(startIso);
  const end = endIso instanceof Date ? endIso : new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return 0;

  let totalMs = 0;
  let cursor = start.getTime();
  const endMs = end.getTime();

  while (cursor < endMs) {
    const dayStart = new Date(cursor);
    const nextDay = Date.UTC(
      dayStart.getUTCFullYear(),
      dayStart.getUTCMonth(),
      dayStart.getUTCDate() + 1,
    );
    const sliceEnd = Math.min(endMs, nextDay);
    const dayOfWeek = dayStart.getUTCDay();
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
    const isHoliday = holidays.has(formatUtcDate(dayStart));
    if (!isWeekend && !isHoliday) {
      totalMs += sliceEnd - cursor;
    }
    cursor = sliceEnd;
  }

  return Math.round((totalMs / (60 * 60 * 1000)) * 100) / 100;
}

export const ALLOWED_ATTACHMENT_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
  'audio/mpeg',
  'audio/wav',
  'audio/mp4',
  'audio/ogg',
]);

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
