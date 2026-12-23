import { readTierYears, isTierScope, TIER_TABLES, TARGET_TIERS, type TierScope } from '../../shared/legacy/target-tiers';
import type { Query } from '../database';
import { sectionConfirmed } from '../section-confirmation';

type TierRows = Parameters<typeof readTierYears>[0];

async function storedTierRows(query: Query, lineIds: string[]) {
  if (!lineIds.length) return [];
  const [company, product, sales] = [TIER_TABLES.company.section, TIER_TABLES.product_line.section, TIER_TABLES.sales.section];
  const rows = await query<{ line_id: string; scope: TierScope; rows: TierRows; confirmed: boolean }>(
    `SELECT l.line_id, c.scope, c.rows, ${sectionConfirmed} AS confirmed
     FROM planning.planning_lines l
     JOIN planning.plan_table_contents c ON c.line_id = l.line_id AND c.table_index = 0
       AND c.scope = CASE WHEN l.status = 'active' THEN 'product_line' ELSE l.status END
       AND c.section_number = CASE c.scope WHEN 'company' THEN $2 WHEN 'product_line' THEN $3 WHEN 'sales' THEN $4 END
     JOIN planning.plan_sections s ON s.scope = c.scope AND s.section_number = c.section_number
     LEFT JOIN planning.plan_section_statuses status ON status.product_line_id = coalesce(l.product_line_id, l.line_id)
       AND status.scope = s.scope AND status.section_number = s.section_number
     LEFT JOIN planning.plan_line_owner_state owner ON owner.product_line_id = coalesce(l.product_line_id, l.line_id)
     WHERE l.is_active AND l.line_id = ANY($1::text[])`, [lineIds, company, product, sales],
  );
  return rows.filter(({ scope }) => isTierScope(scope));
}

export async function currentTargetTiers(query: Query, lineIds: string[], { includeCompanyStandardPrefill = false } = {}) {
  return new Map((await storedTierRows(query, lineIds)).map(({ line_id, rows, confirmed, scope }) => [
    line_id, readTierYears(rows, scope, confirmed, includeCompanyStandardPrefill && scope === 'company' ? '达标' : undefined),
  ]));
}

export async function workbenchTargetTiers(query: Query, lineIds: string[]) {
  return new Map((await storedTierRows(query, lineIds)).map(({ line_id, rows, confirmed, scope }) => [
    line_id, { accepted: readTierYears(rows, scope, confirmed), available: readTierYears(rows, scope, confirmed, true) },
  ]));
}

export function planningYears(value: unknown, lineId: string, defaultBaseYear = 2027) {
  const declared = Array.isArray(value) ? value : value && typeof value === 'object'
    ? ['y1', 'y2', 'y3'].map((key) => (value as Record<string, unknown>)[key]) : [];
  const start = Number(/^PLAN-(\d{4})-/.exec(lineId)?.[1] ?? defaultBaseYear);
  return [0, 1, 2].map((index) => Number(declared[index] ?? (start + index)));
}

export function targetTierList(tiers: ReturnType<typeof readTierYears> | undefined, years: number[]) {
  if (!tiers) return [];
  return TARGET_TIERS.flatMap((tier) => tiers[tier].flatMap((amount, i) =>
    amount === null || !Number.isFinite(years[i]) ? [] : [{ tier, year: years[i], amount, unit: '万元', source: '三年目标表' }]));
}
