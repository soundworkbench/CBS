import type { Database } from '@nocobase/database';
import {
  ESCALATION_SCAN_ENTITY_TYPES,
  type EscalationLevel,
  type EscalationScanEntityType,
} from '../../shared/collab-ops/index';
import { toPlainRow } from './errors';

export function calendarDayEpoch(yyyyMmDd: string): number {
  const [y, m, d] = yyyyMmDd.split('-').map((v) => Number.parseInt(v, 10));
  return Date.UTC(y!, (m! || 1) - 1, d! || 1);
}

export interface EscalationThresholdRule {
  /** Minimum overdueDays (negative = days remaining before due) to trigger L1_soon. */
  l1MinOverdueDays: number;
  /** Minimum overdueDays (negative = days remaining before due) to trigger L2_overdue. */
  l2MinOverdueDays: number;
  /** Minimum overdueDays (negative = days remaining before due) to trigger L3_manager. */
  l3MinOverdueDays: number;
}

export type EscalationThresholdsByEntity = Record<
  EscalationScanEntityType,
  EscalationThresholdRule
>;

export const DEFAULT_ESCALATION_THRESHOLDS: EscalationThresholdsByEntity = {
  task: { l1MinOverdueDays: -3, l2MinOverdueDays: 1, l3MinOverdueDays: 4 },
  issue: { l1MinOverdueDays: -3, l2MinOverdueDays: 1, l3MinOverdueDays: 4 },
  review_node: { l1MinOverdueDays: -3, l2MinOverdueDays: 1, l3MinOverdueDays: 4 },
  compliance_cert: { l1MinOverdueDays: -90, l2MinOverdueDays: -30, l3MinOverdueDays: -7 },
};

export function classifyOverdueDays(
  overdueDays: number,
  threshold: EscalationThresholdRule,
): { level: EscalationLevel; overdueDays: number } | null {
  if (overdueDays >= threshold.l3MinOverdueDays) {
    return { level: 'L3_manager', overdueDays };
  }
  if (overdueDays >= threshold.l2MinOverdueDays) {
    return { level: 'L2_overdue', overdueDays };
  }
  if (overdueDays >= threshold.l1MinOverdueDays) {
    return { level: 'L1_soon', overdueDays };
  }
  return null;
}

/**
 * Evaluates escalation tier based on due date vs `runDate` and entity-specific thresholds.
 * Default (`task` / `issue` / `review_node`):
 * - 0..3 days remaining (`-3 <= overdueDays <= 0`) => `L1_soon`
 * - 1..3 days overdue (`1 <= overdueDays <= 3`)    => `L2_overdue`
 * - >3 days overdue (`overdueDays > 3`)            => `L3_manager`
 * For `compliance_cert`:
 * - <=90 days remaining (`-90 <= overdueDays < -30`) => `L1_soon`
 * - <=30 days remaining (`-30 <= overdueDays < -7`)  => `L2_overdue`
 * - <=7 days remaining or expired (`overdueDays >= -7`) => `L3_manager`
 */
export function classifyEscalationByDates(
  dueDate: string,
  runDate: string,
  thresholdOrEntity: EscalationThresholdRule | EscalationScanEntityType = DEFAULT_ESCALATION_THRESHOLDS.task,
): { level: EscalationLevel; overdueDays: number } | null {
  const threshold =
    typeof thresholdOrEntity === 'string'
      ? DEFAULT_ESCALATION_THRESHOLDS[thresholdOrEntity]
      : thresholdOrEntity;
  const diffMs = calendarDayEpoch(runDate) - calendarDayEpoch(dueDate);
  const overdueDays = Math.round(diffMs / (24 * 60 * 60 * 1000));
  return classifyOverdueDays(overdueDays, threshold);
}

export async function loadEscalationThresholds(db: Database): Promise<EscalationThresholdsByEntity> {
  const result: EscalationThresholdsByEntity = {
    task: { ...DEFAULT_ESCALATION_THRESHOLDS.task },
    issue: { ...DEFAULT_ESCALATION_THRESHOLDS.issue },
    review_node: { ...DEFAULT_ESCALATION_THRESHOLDS.review_node },
    compliance_cert: { ...DEFAULT_ESCALATION_THRESHOLDS.compliance_cert },
  };
  try {
    const col = db.getCollection?.('rd_admin_configs');
    if (!col?.model) return result;
    const row =
      typeof col.model.findOne === 'function'
        ? await col.model.findOne({ where: { module: 'escalation_policy' }, raw: true })
        : typeof col.model.findAll === 'function'
          ? (await col.model.findAll({ where: { module: 'escalation_policy' }, raw: true }))?.[0]
          : null;
    if (!row) return result;
    const plain = toPlainRow(row);
    const payload = plain.payload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return result;
    const rawThresholds =
      'thresholds' in payload &&
      payload.thresholds &&
      typeof payload.thresholds === 'object' &&
      !Array.isArray(payload.thresholds)
        ? (payload.thresholds as Record<string, unknown>)
        : (payload as Record<string, unknown>);
    for (const entityType of ESCALATION_SCAN_ENTITY_TYPES) {
      const candidate = rawThresholds[entityType];
      if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue;
      const rec = candidate as Record<string, unknown>;
      const l1 = Number(rec.l1MinOverdueDays);
      const l2 = Number(rec.l2MinOverdueDays);
      const l3 = Number(rec.l3MinOverdueDays);
      if (Number.isFinite(l1) && Number.isFinite(l2) && Number.isFinite(l3) && l1 <= l2 && l2 <= l3) {
        result[entityType] = {
          l1MinOverdueDays: Math.trunc(l1),
          l2MinOverdueDays: Math.trunc(l2),
          l3MinOverdueDays: Math.trunc(l3),
        };
      }
    }
  } catch (error) {
    const e = error as { original?: { code?: string }; code?: string; message?: string };
    if (
      !['42P01', '42703'].includes(e.original?.code ?? e.code ?? '') &&
      !/does not exist|no such (table|column)|not registered|unknown (table|collection)/i.test(
        e.message ?? '',
      )
    ) {
      throw error;
    }
  }
  return result;
}
