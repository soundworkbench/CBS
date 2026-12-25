export const SAP_RECTIFICATION_CATEGORIES = [
  'qty_1000x',
  'self_reference',
  'unit_mismatch',
  'obsolete_child_in_active_bom',
  'duplicate_or_single_source',
] as const;

export type SapRectificationCategory = (typeof SAP_RECTIFICATION_CATEGORIES)[number];

export const SAP_RECTIFICATION_SEVERITIES = ['P0', 'P1'] as const;
export type SapRectificationSeverity = (typeof SAP_RECTIFICATION_SEVERITIES)[number];

export const SAP_RECTIFICATION_STATUSES = ['open', 'resolved'] as const;
export type SapRectificationStatus = (typeof SAP_RECTIFICATION_STATUSES)[number];

export const SAP_RECTIFICATION_ACTION_NAMES = [
  'sapRectificationList',
  'sapRectificationScan',
] as const;

export interface SapRectificationItem {
  id: number;
  findingKey: string;
  category: SapRectificationCategory;
  severity: SapRectificationSeverity;
  status: SapRectificationStatus;
  parentSap: string | null;
  parentName: string | null;
  childSap: string | null;
  childName: string | null;
  summary: string;
  detail: Record<string, unknown>;
  firstDetectedAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
  lastScanRunId: string;
}

export interface SapRectificationSummary {
  totalOpen: number;
  totalResolved: number;
  p0Open: number;
  p1Open: number;
  byCategory: Record<SapRectificationCategory, number>;
  lastScanAt: string | null;
  lastScanRunId: string | null;
  lastScanDurationMs: number | null;
  weeklyNewCount: number;
  weeklyResolvedCount: number;
}

export interface SapRectificationBomAnomalyEntry {
  sapCode: string;
  count: number;
  p0: number;
  p1: number;
  categories: SapRectificationCategory[];
}

export interface SapRectificationBomAnomalies {
  byParentSap: Record<string, SapRectificationBomAnomalyEntry>;
  byChildSap: Record<string, SapRectificationBomAnomalyEntry>;
}

export interface SapRectificationListResponse {
  items: SapRectificationItem[];
  total: number;
  page: number;
  pageSize: number;
  summary: SapRectificationSummary;
  bomAnomalies: SapRectificationBomAnomalies;
}

export interface SapRectificationRunSummary {
  runId: string;
  triggerSource: 'scheduled' | 'manual';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  totalFindings: number;
  openFindings: number;
  newlyDetected: number;
  reopenedCount: number;
  autoResolved: number;
  byCategory: Record<SapRectificationCategory, number>;
}

export interface SapRectificationScanResponse {
  ok: true;
  run: SapRectificationRunSummary;
}
