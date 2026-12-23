import { productLines } from '../../../../workbench-shell/src/shared/platform-config';
import organization from '../../shared/default-organization.json';
import type { PlanningProductLine } from '../../shared/panels';
import type { Query } from '../database';

export type { PlanningProductLine } from '../../shared/panels';

export function defaultPlanningLines(): PlanningProductLine[] {
  return organization.lines.map(line => ({ ...line }));
}

// Reserve legacy identifiers even when a line is disabled, so old links cannot open another line.
function uniqueIdentifier(base: string, used: Set<string>) {
  let value = base;
  for (let i = 2; used.has(value); i++) {
    const suffix = '-' + i;
    value = base.slice(0, 128 - suffix.length) + suffix;
  }
  used.add(value);
  return value;
}

export async function readPlatformProductLines(query: Query): Promise<PlanningProductLine[]> {
  let payload: unknown;
  try {
    const [row] = await query("SELECT payload FROM wb_platform_configs WHERE namespace = 'platform' AND module = 'product_lines'");
    payload = row?.payload;
  } catch {
    return defaultPlanningLines();
  }
  const parsed = productLines.safeParse(payload);
  if (!parsed.success) return defaultPlanningLines();
  const enabled = parsed.data.items.filter(item => item.enabled);
  if (!enabled.length) return defaultPlanningLines();

  const defaults = defaultPlanningLines();
  const legacy = new Map(defaults.map(line => [line.code.toLowerCase(), line]));
  const views = new Set(defaults.map(line => line.view));
  const prefixes = new Set(defaults.map(line => line.prefix));
  // Assign case-colliding codes consistently across display-order changes.
  enabled.sort((a, b) => a.code < b.code ? -1 : a.code > b.code ? 1 : 0);
  const lines = enabled.map(({ code, label, order }) => {
    const key = code.toLowerCase();
    const existing = legacy.get(key);
    legacy.delete(key);
    const view = existing?.view ?? uniqueIdentifier(key, views);
    const prefix = existing?.prefix ?? uniqueIdentifier(code, prefixes);
    return { order, line: { code, label, view, prefix } };
  });
  return lines.sort((a, b) => a.order - b.order).map(item => item.line);
}

export async function resolveCatalogLineCodes(query: Query) {
  return (await readPlatformProductLines(query)).map(line => line.code);
}

export async function resolveArchitectureViews(query: Query) {
  return (await readPlatformProductLines(query)).map(line => line.view);
}
