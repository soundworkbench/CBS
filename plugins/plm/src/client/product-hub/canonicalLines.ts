/**
 * Client-side canonical 5-line product tree resolver & hierarchy builder.
 * Co-located strictly inside `product-hub/` so esbuild keeps it inside `product-hub-bundle.js`
 * with zero new chunks and zero initial-bundle expansion.
 */

import { canonical } from '../../shared/product-lines.json';

export type CanonicalLineCode = 'L1' | 'L2' | 'L3' | 'L4' | 'L5';

export interface CanonicalLineSpec {
  readonly lineCode: CanonicalLineCode;
  readonly shortPrefix: 'EL' | 'IM' | 'NO' | 'DA' | 'SE';
  readonly shortName: string;
  readonly displayName: string;
}

// Built-in names. The catalog API supplies names from the platform dictionary.
export const CANONICAL_PRODUCT_LINES = canonical.map((line) => ({
  lineCode: line.code,
  shortPrefix: line.prefix,
  shortName: line.shortLabel,
  displayName: line.displayName,
})) as readonly CanonicalLineSpec[];

export const CANONICAL_LINE_CODES = CANONICAL_PRODUCT_LINES.map((line) => line.lineCode);

export const CANONICAL_LINE_MAP = Object.fromEntries(
  CANONICAL_PRODUCT_LINES.map((line) => [line.lineCode, line]),
) as Readonly<Record<CanonicalLineCode, CanonicalLineSpec>>;

export const EXCLUDED_PLANNING_UNIT_CODES = new Set([
  'CO',
  'ES',
  'IS',
  'OS',
  'EC',
  'RD',
  'FN',
  'SHARED',
  'ARCHIVED',
]);

const EXCLUDED_UNIT_NAME_RE = /(销售部|公研|职能|公司|总部|归档)/;

export function isExcludedPlanningUnit(
  rawCode?: string | null,
  rawName?: string | null,
): boolean {
  const code = (rawCode ?? '').trim().toUpperCase();
  if (code && EXCLUDED_PLANNING_UNIT_CODES.has(code)) return true;
  const name = (rawName ?? '').trim();
  if (name && EXCLUDED_UNIT_NAME_RE.test(name)) return true;
  return false;
}

export function resolveCanonicalLineFromFamily(
  familyCode?: string | null,
): CanonicalLineCode | null {
  const fc = (familyCode ?? '').trim().toUpperCase();
  if (!fc) return null;
  if (fc.startsWith('EL')) return 'L1';
  if (fc.startsWith('IM')) return 'L2';
  if (fc.startsWith('NO')) return 'L3';
  if (fc.startsWith('DA')) return 'L4';
  if (fc.startsWith('SE')) return 'L5';
  return null;
}

export function resolveClientCanonicalLineCode(
  rawCode?: string | null,
  familyCode?: string | null,
  rawName?: string | null,
): CanonicalLineCode | null {
  if (isExcludedPlanningUnit(rawCode, rawName)) return null;

  // Priority 1: Family code prefix disambiguates IM (L2 vs L3) and DA (L4 vs L5)
  const fromFamily = resolveCanonicalLineFromFamily(familyCode);
  if (fromFamily) return fromFamily;

  // Priority 2: Explicit canonical line token or alias
  const token = (rawCode ?? '').trim().toUpperCase();
  if (token) {
    if (
      token === 'L1' ||
      token === 'EL' ||
      token === 'P1' ||
      token === 'LINE1' ||
      token === 'ELECTROACOUSTIC'
    ) {
      return 'L1';
    }
    if (token === 'L2' || token === 'P2' || token === 'LINE2' || token === 'IMAGING') {
      return 'L2';
    }
    if (token === 'L3' || token === 'NO' || token === 'P3' || token === 'LINE3' || token === 'NOISE') {
      return 'L3';
    }
    if (token === 'L4' || token === 'P4' || token === 'LINE4' || token === 'DAQ') {
      return 'L4';
    }
    if (token === 'L5' || token === 'SE' || token === 'P5' || token === 'LINE5' || token === 'SENSOR') {
      return 'L5';
    }
    if (token === 'IM') return 'L2';
    if (token === 'DA') return 'L4';
  }

  // Priority 3: Domain keyword in display name or raw code
  const combined = `${rawCode ?? ''} ${rawName ?? ''}`.trim();
  if (combined) {
    if (/电声/.test(combined)) return 'L1';
    if (/声像/.test(combined)) return 'L2';
    if (/噪声/.test(combined)) return 'L3';
    if (/数采/.test(combined)) return 'L4';
    if (/传感/.test(combined)) return 'L5';
  }

  return null;
}

const LINE_CODE_PREFIX_RE = /^L[1-5]\s*\/\s*[A-Z]{2}\s*/i;

export function formatCanonicalLineLabel(lineCode: CanonicalLineCode, overrideName?: string | null): string {
  const spec = CANONICAL_LINE_MAP[lineCode];
  const raw = (overrideName ?? '').trim().replace(LINE_CODE_PREFIX_RE, '').trim();
  if (
    raw &&
    !EXCLUDED_UNIT_NAME_RE.test(raw) &&
    raw !== lineCode &&
    raw !== spec.shortPrefix &&
    raw !== spec.shortName
  ) {
    return raw;
  }
  return spec.displayName;
}
