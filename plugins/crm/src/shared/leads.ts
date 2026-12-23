export const LEAD_STATUSES = [
  'pending_triage',
  'pending_dispatch',
  'assigned',
  'qualified',
  'converted',
  'disqualified',
] as const;

export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  pending_triage: '待分拣',
  pending_dispatch: '待分派',
  assigned: '跟进中',
  qualified: '已确认意向',
  converted: '已转化',
  disqualified: '已关闭',
};

export const LEAD_GRADES = ['S', 'A', 'B', 'C'] as const;
export type LeadGrade = (typeof LEAD_GRADES)[number];

export const REGISTRY_STATUSES = [
  'unverified',
  'verified',
  'mismatch',
  'skipped_placeholder',
] as const;
export type RegistryStatus = (typeof REGISTRY_STATUSES)[number];

export const LEAD_EVENT_KINDS = [
  'create',
  'asr_extract',
  'callback_merge',
  'multimodal_capture',
  'registry_verify',
  'score',
  'route',
  'market_confirm',
  'leader_reassign',
  'stage_change',
  'convert',
] as const;
export type LeadEventKind = (typeof LEAD_EVENT_KINDS)[number];

export const PROXY_FORCED_SOURCE = '客户介绍';
export const SLA_WORKING_HOURS = 48;

export interface ScoreFactor {
  key: string;
  label: string;
  weight: number;
  earned: number;
  matched: boolean;
  reason: string;
}

export interface LeadRecord {
  id: string;
  leadCode: string;
  companyName: string;
  companyNameManual: boolean;
  contactName: string | null;
  phoneNormalized: string | null;
  sourceChannel: string;
  regionCode: string;
  productLine: string;
  department: string;
  team: string;
  status: LeadStatus;
  ownerId: string | null;
  ownerManual: boolean;
  leaderId: string | null;
  isProxyPurchase: boolean;
  proxyBrand: string | null;
  proxyEndCustomer: string | null;
  registryStatus: RegistryStatus;
  registrySnapshot: Record<string, unknown>;
  score: number;
  grade: LeadGrade;
  scoreFactors: ScoreFactor[];
  intentSummary: string | null;
  nextFollowupAt: string | null;
  capturedPayload: Record<string, unknown>;
  convertedDealId: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  overdue?: boolean;
  workingHoursOpen?: number;
}

export interface LeadEventRecord {
  id: string;
  leadId: string;
  eventKey: string;
  kind: LeadEventKind;
  recordingId: string | null;
  actorId: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface DedupMatch {
  source: 'leads' | 'accounts' | 'pool' | 'erp';
  matchType: 'exact_phone' | 'same_company_diff_phone';
  masked: boolean;
  recordId?: string;
  code?: string;
  label?: string;
  status?: string;
  regionHint?: string;
}

export interface DedupResult {
  phoneNormalized: string | null;
  hasBlockingDuplicate: boolean;
  allowCreate: boolean;
  matches: DedupMatch[];
}

export interface LeadMetadata {
  roles: string[];
  productLines: string[];
  region: string;
  department: string;
  team: string;
  readOnly: boolean;
  statuses: Array<{ key: LeadStatus; label: string }>;
  grades: readonly LeadGrade[];
}

export type EmptyFallbackState = 'none' | 'no_data' | 'no_filter_match';

export interface AnalyticsDrilldownResult {
  view: 'personal' | 'management';
  summary: {
    total: number;
    overdueCount: number;
    byStatus: Record<LeadStatus, number>;
    byGrade: Record<LeadGrade, number>;
  };
  items: LeadRecord[];
  emptyState: EmptyFallbackState;
}

export interface StageBoardColumn {
  status: LeadStatus;
  label: string;
  count: number;
  items: LeadRecord[];
}

export interface StageBoardResult {
  view: 'personal' | 'management';
  columns: StageBoardColumn[];
  total: number;
  emptyState: EmptyFallbackState;
}

export function isLeadStatus(value: unknown): value is LeadStatus {
  return typeof value === 'string' && (LEAD_STATUSES as readonly string[]).includes(value);
}
