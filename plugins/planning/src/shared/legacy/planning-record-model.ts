import type { PlanningScope } from './planning-units.js';
// Raw planning-record readers shared by charts, page tables and server-side checks.
export type Row = Record<string, unknown>;
export type PlanningRecordLike = {
  scope: PlanningScope;
  planning_years: number[] | { base?: number; y1?: number; y2?: number; y3?: number };
  baseline_metrics: Row[]; targets_3y: Row[]; risks: Row[];
  sections: { section?: string; table_rows?: unknown[] }[];
};

export const num = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;
export const text = (value: unknown): string => typeof value === 'string' ? value.trim() : '';
export const planningYears = (record: Pick<PlanningRecordLike, 'planning_years'>): number[] => Array.isArray(record.planning_years)
  ? record.planning_years : [record.planning_years.y1, record.planning_years.y2, record.planning_years.y3].filter((v): v is number => Number.isInteger(v));
export const sectionRows = (record: Pick<PlanningRecordLike, 'sections'>, section: string): Row[] => (record.sections ?? [])
  .filter(item => item.section === section).flatMap(item => item.table_rows ?? [])
  .filter((row): row is Row => row !== null && typeof row === 'object' && !Array.isArray(row));
export function riskModel(record: Pick<PlanningRecordLike, 'risks' | 'sections'>, section: string) {
  return ((record.risks ?? []).length ? record.risks : sectionRows(record, section)).map((raw, index) => {
    const impact = num(raw.impact), likelihood = num(raw.likelihood);
    return { raw, id: text(raw.id) || `risk-${index}`, name: text(raw.name) || '未命名风险', impact, likelihood,
      mitigation: text(raw.mitigation), owner: text(raw.owner),
      valid: Number.isInteger(impact) && Number.isInteger(likelihood) && Number(impact) >= 1 && Number(impact) <= 5 && Number(likelihood) >= 1 && Number(likelihood) <= 5 };
  });
}
