/**
 * Deterministic 5-Line Product Line Canonicalizer (SSOT).
 *
 * Unifies all upstream/downstream product-line representations (`L1–L5`, `EL/IM/NO/DA/SE`,
 * legacy planning division aliases, and localized names) strictly into the 5 canonical
 * product lines while hard-rejecting company, sales department, research, function, and
 * archived planning units (`CO`, `ES`, `IS`, `OS`, `EC`, `RD`, `FN`).
 */

import { canonical } from '../product-lines.json';

export type CanonicalProductLineCode = 'L1' | 'L2' | 'L3' | 'L4' | 'L5';

export interface CanonicalProductLineSpec {
  readonly code: CanonicalProductLineCode;
  readonly prefix: 'EL' | 'IM' | 'NO' | 'DA' | 'SE';
  readonly shortLabel: string;
  readonly displayName: string;
  readonly sortOrder: number;
  readonly aliases: readonly string[];
}

// Built-in names. The server applies the platform dictionary on top of them.
export const CANONICAL_PRODUCT_LINES = canonical as readonly CanonicalProductLineSpec[];
export const CANONICAL_PRODUCT_LINE_CODES = CANONICAL_PRODUCT_LINES.map((line) => line.code);

export const CANONICAL_LINE_BY_CODE: Readonly<Record<CanonicalProductLineCode, CanonicalProductLineSpec>> =
  Object.freeze(
    Object.fromEntries(CANONICAL_PRODUCT_LINES.map((spec) => [spec.code, spec])) as Record<
      CanonicalProductLineCode,
      CanonicalProductLineSpec
    >,
  );

export const FAMILY_PREFIX_TO_CANONICAL_LINE: Readonly<Record<string, CanonicalProductLineCode>> =
  Object.freeze({
    EL: 'L1',
    L1: 'L1',
    P1: 'L1',
    IM: 'L2',
    L2: 'L2',
    P2: 'L2',
    NO: 'L3',
    L3: 'L3',
    P3: 'L3',
    DA: 'L4',
    L4: 'L4',
    P4: 'L4',
    SE: 'L5',
    L5: 'L5',
    P5: 'L5',
  });

/**
 * Planning/org units that are NEVER product lines:
 * company (`CO`), sales departments (`ES/IS/OS/EC`), shared research (`RD`),
 * functional admin (`FN`), and synthetic/archived buckets.
 */
export const EXCLUDED_PLANNING_UNIT_CODES: ReadonlySet<string> = new Set([
  'CO',
  'COMPANY',
  'ES',
  'IS',
  'OS',
  'EC',
  'RD',
  'FN',
  'SHARED',
  'ARCHIVED',
  'SALES',
  'RESEARCH',
  'FUNCTION',
]);

const EXCLUDED_UNIT_NAME_RE =
  /(?:销售部|公研|职能管理|职能部|公司总部|公司规划|公司级|已归档|（归档）|\(归档\))/;

const EXCLUDED_UNIT_RECORD_RE = /^PLAN-\d{4}-(CO|ES|IS|OS|EC|RD|FN)$/i;

const ALIAS_TO_CANONICAL_LINE: ReadonlyMap<string, CanonicalProductLineCode> = (() => {
  const map = new Map<string, CanonicalProductLineCode>();
  for (const spec of CANONICAL_PRODUCT_LINES) {
    for (const alias of spec.aliases) {
      map.set(alias.trim().toUpperCase(), spec.code);
    }
  }
  return map;
})();

export function isCanonicalProductLineCode(value: unknown): value is CanonicalProductLineCode {
  return (
    typeof value === 'string' &&
    (CANONICAL_PRODUCT_LINE_CODES as readonly string[]).includes(value.trim().toUpperCase())
  );
}

export function getCanonicalLineMeta(code: CanonicalProductLineCode): CanonicalProductLineSpec {
  return CANONICAL_LINE_BY_CODE[code];
}

export function isExcludedPlanningUnit(
  rawCode?: string | null,
  rawName?: string | null,
  rawStatus?: string | null,
): boolean {
  const status = String(rawStatus ?? '')
    .trim()
    .toLowerCase();
  if (status && status !== 'active' && status !== 'formal' && status !== 'draft' && status !== 'candidate') {
    return true;
  }

  const code = String(rawCode ?? '')
    .trim()
    .toUpperCase();
  if (code) {
    if (EXCLUDED_PLANNING_UNIT_CODES.has(code)) return true;
    if (EXCLUDED_UNIT_RECORD_RE.test(code)) return true;
    if (EXCLUDED_UNIT_NAME_RE.test(code)) return true;
  }

  const name = String(rawName ?? '').trim();
  if (name) {
    if (EXCLUDED_PLANNING_UNIT_CODES.has(name.toUpperCase())) return true;
    if (EXCLUDED_UNIT_NAME_RE.test(name)) return true;
  }

  return false;
}

export function inferCanonicalLineFromFamilyCode(
  familyCode?: string | null,
): CanonicalProductLineCode | null {
  const raw = String(familyCode ?? '').trim().toUpperCase();
  if (!raw) return null;
  const prefix = raw.split(/[._\-\s/]/)[0] ?? '';
  return FAMILY_PREFIX_TO_CANONICAL_LINE[prefix] ?? null;
}

function matchExactAliasToken(raw?: string | null): CanonicalProductLineCode | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  if (isExcludedPlanningUnit(trimmed, trimmed)) return null;

  const upper = trimmed.toUpperCase();
  const direct = ALIAS_TO_CANONICAL_LINE.get(upper);
  if (direct) return direct;

  // Handle composite tokens like "L1/EL" or "L2-声像"
  const head = upper.split(/[/_:\-\s]/)[0] ?? '';
  return ALIAS_TO_CANONICAL_LINE.get(head) ?? null;
}

function matchKeywordToken(raw?: string | null): CanonicalProductLineCode | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  if (isExcludedPlanningUnit(trimmed, trimmed)) return null;

  const upper = trimmed.toUpperCase();
  // Specific domain keywords FIRST (声像/声学成像/光测, 噪声, 数采, 传感, 电声/信号)
  if (trimmed.includes('声像') || trimmed.includes('声学成像') || trimmed.includes('光测') || upper.includes('IMAGING')) {
    return 'L2';
  }
  if (trimmed.includes('噪声') || upper.includes('NOISE')) {
    return 'L3';
  }
  if (trimmed.includes('数采') || trimmed.includes('数据采集') || upper.includes('DAQ')) {
    return 'L4';
  }
  if (trimmed.includes('传感') || upper.includes('SENSOR')) {
    return 'L5';
  }
  if (trimmed.includes('电声') || trimmed.includes('信号') || upper.includes('ELECTROACOUSTIC')) {
    return 'L1';
  }
  // Generic acoustic fallback last so "声学成像" on lineName wins over "LINE-ACOUSTIC" on lineCode
  if (trimmed.includes('声学') || upper.includes('ACOUSTIC')) {
    return 'L1';
  }
  return null;
}

export interface CanonicalLineResolveInput {
  lineCode?: string | null;
  lineName?: string | null;
  familyCode?: string | null;
  modelCode?: string | null;
  status?: string | null;
  extraAliases?: Readonly<Record<string, CanonicalProductLineCode>>;
}

/**
 * Deterministically maps any product/line signal into one of the 5 canonical lines
 * (`L1`–`L5`), or `null` when excluded/unmapped.
 *
 * Precedence:
 * 1. Reject excluded non-product units (`CO`, `ES/IS/OS/EC`, `RD`, `FN`, `sales/research/function/archived`)
 *    unless an explicit `familyCode` overrides a division/unit container.
 * 2. Family code prefix (`EL*->L1`, `IM*->L2`, `NO*->L3`, `DA*->L4`, `SE*->L5`) — disambiguates
 *    multi-line planning divisions (`IM` covering `L2+L3`, `DA` covering `L4+L5`).
 * 3. Custom org alias overlay (if supplied).
 * 4. Explicit `lineCode` / `lineName` match against canonical aliases & keywords.
 * 5. `modelCode` prefix (`EL-*`, `IM-*`, `NO-*`, `DA-*`, `SE-*`) fallback.
 */
export function resolveCanonicalLineCode(
  input: CanonicalLineResolveInput,
): CanonicalProductLineCode | null {
  const fromFamily = inferCanonicalLineFromFamilyCode(input.familyCode);
  if (fromFamily) return fromFamily;

  if (isExcludedPlanningUnit(input.lineCode, input.lineName, input.status)) {
    return null;
  }

  if (input.extraAliases) {
    for (const candidate of [input.lineCode, input.lineName]) {
      const key = String(candidate ?? '').trim().toUpperCase();
      if (key && input.extraAliases[key]) {
        return input.extraAliases[key];
      }
    }
  }

  const exactFromCode = matchExactAliasToken(input.lineCode);
  if (exactFromCode) return exactFromCode;

  const exactFromName = matchExactAliasToken(input.lineName);
  if (exactFromName) return exactFromName;

  const kwFromName = matchKeywordToken(input.lineName);
  if (kwFromName) return kwFromName;

  const kwFromCode = matchKeywordToken(input.lineCode);
  if (kwFromCode) return kwFromCode;

  const fromModel = inferCanonicalLineFromFamilyCode(input.modelCode);
  if (fromModel) return fromModel;

  return null;
}
