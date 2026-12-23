import {
  DFMEA_CONTROLLED_OWNER_ROLES,
  isDfmeaHighRisk,
  type DfmeaControlledOwnerRole,
  type DfmeaItemRecord,
  type DfmeaListSummary,
  type DfmeaStatus,
  type DfmeaSubsystem,
} from '../../shared/dfmea-lab/index';
import { toIsoString } from './errors';

const CONTROLLED_ROLE_SET = new Set<string>(DFMEA_CONTROLLED_OWNER_ROLES);

export function toNullableSafeInt(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^-?\d+$/.test(trimmed)) return null;
    const big = BigInt(trimmed);
    if (big < BigInt(Number.MIN_SAFE_INTEGER) || big > BigInt(Number.MAX_SAFE_INTEGER)) {
      return null;
    }
    return Number(big);
  }
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

export function coerceControlledRole(
  raw: unknown,
  fallback: DfmeaControlledOwnerRole = '研发工程师',
): DfmeaControlledOwnerRole {
  const s = String(raw ?? '').trim();
  return CONTROLLED_ROLE_SET.has(s) ? (s as DfmeaControlledOwnerRole) : fallback;
}

export function mapDfmeaRow(raw: Record<string, any>): DfmeaItemRecord {
  const severity_s = Number(raw.severity_s ?? 1);
  const occurrence_o = Number(raw.occurrence_o ?? 1);
  const detection_d = Number(raw.detection_d ?? 1);
  const validSod =
    Number.isInteger(severity_s) &&
    Number.isInteger(occurrence_o) &&
    Number.isInteger(detection_d) &&
    severity_s >= 1 &&
    severity_s <= 10 &&
    occurrence_o >= 1 &&
    occurrence_o <= 10 &&
    detection_d >= 1 &&
    detection_d <= 10;

  const rpn_initial = validSod
    ? severity_s * occurrence_o * detection_d
    : Number(raw.rpn_initial ?? 1);

  const post_s = toNullableSafeInt(raw.post_s);
  const post_o = toNullableSafeInt(raw.post_o);
  const post_d = toNullableSafeInt(raw.post_d);
  const rpn_residual =
    post_s !== null && post_o !== null && post_d !== null
      ? post_s * post_o * post_d
      : toNullableSafeInt(raw.rpn_residual);

  const createdByName = coerceControlledRole(raw.created_by_name, '研发工程师');

  return {
    id: toNullableSafeInt(raw.id) ?? 0,
    dfmea_code: String(raw.dfmea_code ?? ''),
    project_id: toNullableSafeInt(raw.project_id),
    product_sap_code: String(raw.product_sap_code ?? ''),
    subsystem: (raw.subsystem || 'electronics') as DfmeaSubsystem,
    function_desc: String(raw.function_desc ?? ''),
    failure_mode: String(raw.failure_mode ?? ''),
    failure_effect: String(raw.failure_effect ?? ''),
    failure_cause: String(raw.failure_cause ?? ''),
    severity_s,
    occurrence_o,
    detection_d,
    rpn_initial,
    recommended_action: String(raw.recommended_action ?? ''),
    owner_name: coerceControlledRole(raw.owner_name, '研发工程师'),
    post_s,
    post_o,
    post_d,
    rpn_residual,
    status: (raw.status || 'open') as DfmeaStatus,
    linked_task_id: toNullableSafeInt(raw.linked_task_id),
    lock_version: Number(raw.lock_version ?? 1),
    created_by_user_id: toNullableSafeInt(raw.created_by_user_id),
    created_by_name: createdByName,
    updated_by_user_id: toNullableSafeInt(raw.updated_by_user_id),
    updated_by_name: coerceControlledRole(raw.updated_by_name, createdByName),
    created_at: toIsoString(raw.created_at ?? raw.createdAt),
    updated_at: toIsoString(raw.updated_at ?? raw.updatedAt),
    is_high_risk: isDfmeaHighRisk({ rpn_initial, severity_s }),
  };
}

export function summarizeDfmeaRows(rows: DfmeaItemRecord[]): DfmeaListSummary {
  const summary: DfmeaListSummary = {
    total: rows.length,
    highRiskCount: 0,
    openCount: 0,
    actionAssignedCount: 0,
    mitigatedCount: 0,
    acceptedCount: 0,
    maxRpnInitial: 0,
  };
  for (const r of rows) {
    if (r.is_high_risk) summary.highRiskCount += 1;
    if (r.rpn_initial > summary.maxRpnInitial) summary.maxRpnInitial = r.rpn_initial;
    if (r.status === 'open') summary.openCount += 1;
    else if (r.status === 'action_assigned') summary.actionAssignedCount += 1;
    else if (r.status === 'mitigated') summary.mitigatedCount += 1;
    else if (r.status === 'accepted') summary.acceptedCount += 1;
  }
  return summary;
}
