import type { Database } from '@nocobase/database';
import type { EscalationDays, EscalationPolicy } from '../../shared/adminConfig';
import type { EscalationLevel, EscalationScanEntityType } from '../../shared/collab-ops/index';
import { runtimeSettings } from '../admin-config/runtime';

export type EscalationThresholdConfig = EscalationDays;
export type EscalationThresholdsByEntity = EscalationPolicy;

export const DEFAULT_ESCALATION_THRESHOLDS: EscalationThresholdsByEntity = {
  task: { warningDays: 3, overdueDays: 1, escalationDays: 3 },
  issue: { warningDays: 3, overdueDays: 1, escalationDays: 3 },
  review_node: { warningDays: 3, overdueDays: 1, escalationDays: 3 },
  compliance_cert: { warningDays: 90, overdueDays: 30, escalationDays: 7 },
};

export function calendarDayEpoch(yyyyMmDd: string): number {
  const [y, m, d] = yyyyMmDd.split('-').map((v) => Number.parseInt(v, 10));
  return Date.UTC(y!, (m! || 1) - 1, d! || 1);
}

/**
 * Loads escalation thresholds from `rd_admin_configs` (`escalation_policy`),
 * falling back to `DEFAULT_ESCALATION_THRESHOLDS` when unconfigured or unavailable.
 */
export async function loadEscalationThresholds(
  db: Database,
): Promise<EscalationThresholdsByEntity> {
  try {
    const settings = await runtimeSettings(db);
    if (settings?.escalation_policy) {
      return settings.escalation_policy;
    }
  } catch {
    // Fall back to default thresholds when admin config storage is unavailable.
  }
  return {
    task: { ...DEFAULT_ESCALATION_THRESHOLDS.task },
    issue: { ...DEFAULT_ESCALATION_THRESHOLDS.issue },
    review_node: { ...DEFAULT_ESCALATION_THRESHOLDS.review_node },
    compliance_cert: { ...DEFAULT_ESCALATION_THRESHOLDS.compliance_cert },
  };
}

/**
 * Evaluates escalation tier based on due date vs `runDate`:
 * - `compliance_cert` (defaults 90/30/7 days BEFORE expiry):
 *   - `daysUntilExpiry <= escalationDays` (or already expired) => `L3_manager`
 *   - `daysUntilExpiry <= overdueDays`                         => `L2_overdue`
 *   - `daysUntilExpiry <= warningDays`                         => `L1_soon`
 * - `task` / `issue` / `review_node` (defaults 3d before / 1d overdue / >3d overdue):
 *   - `overdueDays > escalationDays`                           => `L3_manager`
 *   - `overdueDays >= overdueDays`                             => `L2_overdue`
 *   - `overdueDays >= -warningDays`                            => `L1_soon`
 */
export function classifyEscalationByDates(
  dueDate: string,
  runDate: string,
  entityType: EscalationScanEntityType = 'task',
  thresholds: EscalationThresholdConfig = DEFAULT_ESCALATION_THRESHOLDS[entityType],
): { level: EscalationLevel; overdueDays: number } | null {
  const diffMs = calendarDayEpoch(runDate) - calendarDayEpoch(dueDate);
  const overdueDays = Math.round(diffMs / (24 * 60 * 60 * 1000));

  if (entityType === 'compliance_cert') {
    const daysUntilExpiry = -overdueDays;
    if (daysUntilExpiry <= thresholds.escalationDays) {
      return { level: 'L3_manager', overdueDays };
    }
    if (daysUntilExpiry <= thresholds.overdueDays) {
      return { level: 'L2_overdue', overdueDays };
    }
    if (daysUntilExpiry <= thresholds.warningDays) {
      return { level: 'L1_soon', overdueDays };
    }
    return null;
  }

  if (overdueDays > thresholds.escalationDays) {
    return { level: 'L3_manager', overdueDays };
  }
  if (overdueDays >= thresholds.overdueDays) {
    return { level: 'L2_overdue', overdueDays };
  }
  if (overdueDays >= -thresholds.warningDays) {
    return { level: 'L1_soon', overdueDays };
  }
  return null;
}
