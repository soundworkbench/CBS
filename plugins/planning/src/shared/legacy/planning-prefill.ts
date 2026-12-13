export function isCommittedPath(state: unknown, reviewConclusion: unknown): boolean {
  return ['承诺', '批准', '已批准'].includes(String(state)) || ['承诺', '当年承诺'].includes(String(reviewConclusion));
}

type PrefillLine = {
  parameters?: unknown[];
  targets?: { base: { value: number | null }; stretch: { value: number | null } };
  foundation?: {
    waist: { onsale: { summary: string; items: unknown[] }; planned: { summary: string; items: unknown[] } }[];
    competitors: { rows: unknown[] };
  };
  paths: { rows: { state: string; reviewConclusion: string; revenueRole?: string }[] };
  marketChoices?: { rows: unknown[] };
  requirements?: { sellingPointGroups: { points: { launchTime?: string }[] }[]; technologyRequirements: unknown[] };
  newtypes?: { baselineMetrics?: unknown[]; targets3y?: unknown[]; roadmapItems?: unknown[] };
};

/** Only material actually shown for this line can be confirmed. Shared by reads and mutations. */
export function prefilledSections(line: PrefillLine): Set<string> {
  const result = new Set<string>();
  const add = (section: string, present: boolean) => { if (present) result.add(section); };
  const selling = line.requirements?.sellingPointGroups.flatMap(group => group.points) ?? [];
  const committed = line.paths.rows.filter(path => isCommittedPath(path.state, path.reviewConclusion));
  add('1.6', Boolean(line.parameters?.length));
  add('3.1', line.targets?.base.value != null || line.targets?.stretch.value != null || Boolean(line.newtypes?.baselineMetrics?.length || line.newtypes?.targets3y?.length));
  add('3.2', Boolean(line.foundation?.waist.some(layer => layer.onsale.summary || layer.onsale.items.length || layer.planned.summary || layer.planned.items.length)));
  add('3.3', line.paths.rows.length > 0);
  add('3.4', Boolean(line.marketChoices?.rows.length));
  add('3.9', Boolean(line.foundation?.competitors.rows.length));
  add('3.10', Boolean(line.newtypes?.roadmapItems?.length || selling.some(point => point.launchTime)));
  add('3.11', selling.length > 0);
  add('3.12', Boolean(line.requirements?.technologyRequirements.length));
  add('5.3', committed.length > 0);
  add('5.5', committed.some(path => path.revenueRole !== '渠道归因'));
  return result;
}
