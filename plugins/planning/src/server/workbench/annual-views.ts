import type { AnnualMaterial, AnnualMy, TargetComparison } from '../../shared/panels';
import type { PlanningLineProjection } from '../../shared/legacy/planning-section-rows';
import { TARGET_TIERS } from '../../shared/legacy/target-tiers';
import type { Query } from '../database';
import { planningYears, workbenchTargetTiers } from '../mcp/target-tiers';
import { listUnits, ownerUsername, readLine, readSections, recordOf, summarize, type Actor } from './annual';
import { annualState } from './annual-state';
import { displayTargetTiers } from './strategy';
import { WorkbenchError } from './errors';

export async function annualMy(query: Query, actor: Actor): Promise<AnnualMy> {
  const [units, owners, providers] = await Promise.all([
    listUnits(query),
    query<{ product_line_id: string; union_id: string }>('SELECT product_line_id, union_id FROM planning.plan_line_owners'),
    query<{ provider: string; union_id: string }>('SELECT provider, union_id FROM planning.plan_provider_editors'),
  ]);
  const mine = (id: string) => actor.unionId ? id === actor.unionId : actor.username === ownerUsername(id);
  const owned = new Set(owners.filter(({ union_id }) => mine(union_id)).map(({ product_line_id }) => product_line_id));
  const assigned = new Set(providers.filter(({ union_id }) => mine(union_id)).map(({ provider }) => provider));
  if (!owned.size && !assigned.size) return { units: [], collaborations: [] };
  const views = await Promise.all(units.map(async (unit) => {
    const line = await readLine(query, unit.id);
    const isOwner = [line.id, line.productLine, ...line.covered].some((key) => key && owned.has(key));
    if (!isOwner && !assigned.size) return { unit, isOwner, chapters: [], collaborations: [] };
    const { state } = await annualState(query, line.recordId);
    const sections = state.status === 'draft' ? await readSections(query, line) : [];
    const pending = sections.filter(({ effective_status, tableCount }) => tableCount > 0 && effective_status !== '已确认');
    const chapters = isOwner ? pending.map(summarize) : [];
    const collaborations = pending.filter(({ providers }) => providers.some((provider) => assigned.has(provider)))
      .map((section) => ({ ...summarize(section), providers: section.providers.filter((provider) => assigned.has(provider)) }));
    return { unit, isOwner, chapters, collaborations };
  }));
  return {
    units: views.filter(({ isOwner }) => isOwner).map(({ unit, chapters }) => ({ unit, chapters })),
    collaborations: views.flatMap(({ unit, collaborations }) => collaborations.map((chapter) => ({ unit, ...chapter }))),
  };
}

export async function targetComparison(query: Query): Promise<TargetComparison> {
  const units = (await listUnits(query)).filter(({ scope }) => scope === 'company' || scope === 'product_line');
  const ids = units.map(({ id }) => id);
  const tiers = await workbenchTargetTiers(query, ids);
  const entries = await Promise.all(units.map(async (unit) => {
    const line = await readLine(query, unit.id);
    const record = recordOf(line);
    const years = planningYears(record.planning_years, line.recordId);
    return { unit, years, targets: displayTargetTiers(record, years, unit.scope, tiers.get(unit.id)) };
  }));
  const years = [...new Set(entries.flatMap((entry) => entry.years))].sort((a, b) => a - b);
  const lines = entries.filter(({ unit }) => unit.scope === 'product_line');
  const company = entries.find(({ unit }) => unit.scope === 'company');
  return { lines: lines.map(({ unit }) => unit), rows: years.flatMap((year) => TARGET_TIERS.map((tier) => {
    const cell = (entry: typeof company) => {
      const target = entry?.targets.find((item) => item.year === year && item.tier === tier);
      return target ? { amount: target.amount, prefill: !!target.prefill } : null;
    };
    const target = cell(company);
    const values = lines.map(cell);
    const total = values.length && values.every((value) => value !== null)
      ? { amount: values.reduce((sum, value) => sum + (value?.amount ?? 0), 0), prefill: values.some((value) => value?.prefill) } : null;
    return { year, tier, company: target, values, total, difference: total && target
      ? { amount: Math.round((total.amount - target.amount) * 1e6) / 1e6, prefill: total.prefill || target.prefill } : null };
  })) };
}

export async function annualMaterials(query: Query): Promise<AnnualMaterial[]> {
  const documents = await query<AnnualMaterial>(`SELECT legacy_key AS id, title, 'document' AS kind, updated_at AS "updatedAt"
    FROM planning.plan_assets WHERE kind = 'document' AND markdown IS NOT NULL ORDER BY title, legacy_key`);
  const foundations = await query<AnnualMaterial>(`SELECT l.line_id AS id, l.name || ' · 家底资料' AS title, 'foundation' AS kind,
    a.updated_at AS "updatedAt" FROM planning.planning_lines l JOIN planning.plan_assets a
      ON a.kind = 'compatibility' AND a.legacy_key = 'line-extra-' || l.line_id
    WHERE l.is_active AND l.status = 'active' AND coalesce(a.projection->'foundation', a.projection#>'{lineProjection,foundation}') IS NOT NULL
    ORDER BY l.position, l.line_id`);
  return [...foundations, ...documents];
}

export async function annualMaterial(query: Query, kind: AnnualMaterial['kind'], id: string) {
  if (kind === 'document') {
    const [row] = await query<{ title: string; markdown: string }>(`SELECT title, markdown FROM planning.plan_assets
      WHERE kind = 'document' AND legacy_key = $1 AND markdown IS NOT NULL`, [id]);
    if (row) return row;
  } else {
    const [row] = await query<{ title: string; foundation: NonNullable<PlanningLineProjection['foundation']> }>(
      `SELECT l.name || ' · 家底资料' AS title, coalesce(a.projection->'foundation', a.projection#>'{lineProjection,foundation}') AS foundation
      FROM planning.planning_lines l JOIN planning.plan_assets a ON a.kind = 'compatibility' AND a.legacy_key = 'line-extra-' || l.line_id
      WHERE l.line_id = $1 AND l.is_active AND l.status = 'active'`, [id],
    );
    if (row?.foundation) return row;
  }
  throw new WorkbenchError(404, '支撑资料不存在');
}
