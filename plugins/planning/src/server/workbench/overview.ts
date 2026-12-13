import type { Overview, OverviewUnit } from '../../shared/panels';
import type { Query } from '../database';
import { currentTargetTiers, planningYears, targetTierList } from '../mcp/target-tiers';
import { listUnits, readLine, readSections, recordOf } from './annual';
import { annualState, frozenAnnualChapters } from './annual-state';
import { companyTargetSummary } from './strategy';

export async function overview(query: Query): Promise<Overview> {
  const units = await listUnits(query);
  const productUnits = units.filter(({ scope }) => scope === 'company' || scope === 'product_line');
  const tiers = await currentTargetTiers(query, productUnits.map(({ id }) => id), { includeCompanyStandardPrefill: true });
  const entries = await Promise.all(units.map(async (unit): Promise<OverviewUnit & { years: number[] }> => {
    const line = await readLine(query, unit.id);
    const record = recordOf(line);
    const unitYears = planningYears(record.planning_years, line.recordId);
    const filled = targetTierList(tiers.get(line.id), unitYears);
    const isCompany = line.scope === 'company';
    const { state } = await annualState(query, line.recordId);
    const frozen = state.status === 'draft' ? undefined : await frozenAnnualChapters(query, line.recordId);
    const sections = frozen ?? (await readSections(query, line)).map((section) => ({ ...section, status: section.effective_status }));
    return {
      years: unitYears, id: line.id, name: line.name, scope: line.scope, owner: line.owner || null, status: state.status,
      tiers: isCompany ? companyTargetSummary(record, unitYears, filled) : filled,
      sections: sections.map(({ number, title, group, status }) => ({ number, title, group, status })),
    };
  }));
  const company = entries.find(({ scope }) => scope === 'company');
  const lines = entries.filter(({ scope }) => scope === 'product_line');
  const withoutYears = ({ years: _years, ...unit }: OverviewUnit & { years: number[] }) => unit;
  return {
    years: company?.years ?? lines[0]?.years ?? planningYears(undefined, ''),
    company: company ? withoutYears(company) : null, lines: lines.map(withoutYears),
    support: entries.filter(({ scope }) => scope !== 'company' && scope !== 'product_line').map(withoutYears),
  };
}

// Only the actor-independent projection is shared. Each resource registration
// owns its entry, and the route still checks membership on every request.
export function createOverviewCache(query: Query) {
  type Entry = { result: Promise<Overview>; expires: number };
  let current: Entry | undefined;
  return {
    read() {
      if (current && Date.now() < current.expires) return current.result;
      const entry: Entry = { result: overview(query), expires: Infinity };
      current = entry;
      void entry.result.then(
        () => { entry.expires = Date.now() + 30_000; },
        () => { if (current === entry) current = undefined; },
      );
      return entry.result;
    },
    invalidate() { current = undefined; },
  };
}
