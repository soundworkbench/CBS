import organization from '../../../../org/default/organization.json';

/**
 * Product line code -> display label mapping injected by private organization
 * assemblies via `organization.json` (`ownerLineLabels`) or runtime
 * `window.__WORKBENCH_ORG__.ownerLineLabels`.
 */
export type OwnerLineLabels = Record<string, string>;

interface WorkbenchOrgRuntime {
  ownerLineLabels?: OwnerLineLabels;
  ontology?: {
    ownerLineLabels?: OwnerLineLabels;
  };
}

declare global {
  interface Window {
    __WORKBENCH_ORG__?: WorkbenchOrgRuntime;
  }
}

const NEUTRAL_OWNER_LINE_FALLBACKS: Record<string, readonly [string, string]> = {
  'line-a': ['产线 A', 'Line A'],
  'line-b': ['产线 B', 'Line B'],
  'line-c': ['产线 C', 'Line C'],
  'line-d': ['产线 D', 'Line D'],
  'line-e': ['产线 E', 'Line E'],
  corp: ['公司级', 'Company-wide'],
  co: ['公司级', 'Company-wide'],
  company: ['公司级', 'Company-wide'],
  global: ['公司级', 'Company-wide'],
  shared: ['公司级', 'Company-wide'],
  platform: ['底座平台', 'Platform'],
  catalog: ['公共目录', 'Catalog'],
};

const BARE_CODE_RE = /^[A-Za-z]{2,4}$/;

function normalizeLineKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s_]+/g, '-');
}

function sanitizeLabels(input: unknown): OwnerLineLabels {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const result: OwnerLineLabels = {};
  for (const [key, value] of Object.entries(input)) {
    const k = key.trim();
    const v = typeof value === 'string' ? value.trim() : '';
    if (k && v) result[k] = v;
  }
  return result;
}

/**
 * Resolves the active `ownerLineLabels` dictionary in priority order:
 * 1. Explicit overrides passed by caller
 * 2. Runtime `window.__WORKBENCH_ORG__.ownerLineLabels` (or `.ontology.ownerLineLabels`)
 * 3. Build-time `organization.json` `ownerLineLabels` (or `.ontology.ownerLineLabels`)
 */
export function resolveOwnerLineLabels(overrides?: OwnerLineLabels): OwnerLineLabels {
  const org = organization as unknown as WorkbenchOrgRuntime;
  const runtime = typeof window !== 'undefined' ? window.__WORKBENCH_ORG__ : undefined;
  return {
    ...sanitizeLabels(org?.ontology?.ownerLineLabels),
    ...sanitizeLabels(org?.ownerLineLabels),
    ...sanitizeLabels(runtime?.ontology?.ownerLineLabels),
    ...sanitizeLabels(runtime?.ownerLineLabels),
    ...sanitizeLabels(overrides),
  };
}

function lookupLabel(raw: string, map: OwnerLineLabels): string | undefined {
  if (Object.hasOwn(map, raw)) return map[raw];
  const target = normalizeLineKey(raw);
  for (const [key, label] of Object.entries(map)) {
    if (normalizeLineKey(key) === target) return label;
  }
  return undefined;
}

/**
 * Formats an entity `owner_line` key into a human-readable label.
 * Never exposes bare 2-4 letter ASCII abbreviations in Chinese UI when unmapped.
 */
export function formatOwnerLine(
  code: string | null | undefined,
  chinese: boolean,
  overrides?: OwnerLineLabels,
): string {
  const trimmed = typeof code === 'string' ? code.trim() : '';
  if (!trimmed) return chinese ? '未指定产线' : 'Unassigned';

  const configured = resolveOwnerLineLabels(overrides);
  const direct = lookupLabel(trimmed, configured);
  if (direct) return direct;

  const normalized = normalizeLineKey(trimmed);
  if (Object.hasOwn(NEUTRAL_OWNER_LINE_FALLBACKS, normalized)) {
    return NEUTRAL_OWNER_LINE_FALLBACKS[normalized]![chinese ? 0 : 1];
  }

  if (chinese && BARE_CODE_RE.test(trimmed)) {
    return '未配置产线';
  }
  return trimmed;
}

/**
 * Builds deduplicated `{ value, label }` options for product line facets
 * combining configured `ownerLineLabels` and observed entity `owner_line` values.
 */
export function buildOwnerLineOptions(
  observed: Iterable<string>,
  chinese: boolean,
  overrides?: OwnerLineLabels,
): Array<{ value: string; label: string }> {
  const configured = resolveOwnerLineLabels(overrides);
  const seen = new Map<string, string>();

  for (const raw of observed) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (!seen.has(trimmed)) {
      seen.set(trimmed, formatOwnerLine(trimmed, chinese, configured));
    }
  }
  for (const [key, label] of Object.entries(configured)) {
    if (!seen.has(key)) {
      seen.set(key, label);
    }
  }
  return Array.from(seen, ([value, label]) => ({ value, label }));
}
