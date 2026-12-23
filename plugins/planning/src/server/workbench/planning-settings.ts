import { platformConfigRegistry } from '../../../../workbench-shell/src/shared/server-registry';
import type { Query } from '../database';

export interface PlanningAnnualRules {
  /** First planning year of a unit that declares none. */
  defaultBaseYear: number;
  /** Deduplicated path revenue below base target × ratio blocks the submission. */
  minBaseCoverageRatio: number;
  /** Deduplicated path revenue below stretch target × ratio raises a notice. */
  minStretchCoverageRatio: number;
  /** Impact × likelihood from which a risk is flagged. */
  highRiskScoreThreshold: number;
  /** Largest accepted absolute target difference, in units of 10,000 yuan. */
  targetDiffToleranceWan: number;
}

export const DEFAULT_PLANNING_ANNUAL_RULES: Readonly<PlanningAnnualRules> = Object.freeze({
  defaultBaseYear: 2027,
  minBaseCoverageRatio: 1,
  minStretchCoverageRatio: 1,
  highRiskScoreThreshold: 15,
  targetDiffToleranceWan: 0,
});

const limits: Record<keyof PlanningAnnualRules, { min: number; max: number; integer?: boolean }> = {
  defaultBaseYear: { min: 2020, max: 2100, integer: true },
  minBaseCoverageRatio: { min: 0.1, max: 10 },
  minStretchCoverageRatio: { min: 0.1, max: 10 },
  highRiskScoreThreshold: { min: 1, max: 25, integer: true },
  targetDiffToleranceWan: { min: 0, max: 100000 },
};

export function validPlanningAnnualRules(value: unknown): value is PlanningAnnualRules {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== Object.keys(limits).length) return false;
  const rules = value as Record<string, unknown>;
  const inRange = Object.entries(limits).every(([key, { min, max, integer }]) => {
    const entry = rules[key];
    return typeof entry === 'number' && Number.isFinite(entry) && entry >= min && entry <= max &&
      (!integer || Number.isInteger(entry));
  });
  return inRange && Number(rules.minStretchCoverageRatio) >= Number(rules.minBaseCoverageRatio);
}

export function registerPlanningSettings(db: Parameters<typeof platformConfigRegistry>[0]) {
  return platformConfigRegistry(db).register({
    namespace: 'planning', module: 'annual_rules', title: '年度规划与评审参数',
    defaultValue: DEFAULT_PLANNING_ANNUAL_RULES, validate: validPlanningAnnualRules,
    editableRoles: ['root', 'admin', 'planning_admin'],
    readRoles: ['root', 'admin', 'planning_admin', 'planning_approver', 'planning_editor', 'planning_reader'],
  });
}

export async function readPlanningAnnualRules(query: Query): Promise<PlanningAnnualRules> {
  try {
    // Reviews run in a transaction, where selecting from a missing table would abort every later statement.
    const [table] = await query<{ present: boolean }>("SELECT to_regclass('wb_platform_configs') IS NOT NULL AS present");
    if (!table?.present) return DEFAULT_PLANNING_ANNUAL_RULES;
    const [row] = await query<{ payload: unknown }>(
      "SELECT payload FROM wb_platform_configs WHERE namespace = 'planning' AND module = 'annual_rules'");
    const payload = row?.payload;
    return validPlanningAnnualRules(payload) ? payload : DEFAULT_PLANNING_ANNUAL_RULES;
  } catch {
    return DEFAULT_PLANNING_ANNUAL_RULES;
  }
}
