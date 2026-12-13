import type { SiParseResult } from './types';

/**
 * Pure deterministic SI unit parser & formatter (ReDoS-safe, linear scanning).
 * Strictly enforces physical dimension matching so cross-dimension inputs
 * (e.g. `10V` or `10%` in an `Ω` field) are rejected rather than mis-stored.
 */

const MAX_INPUT_LENGTH = 128;

export const SI_PREFIX_MULTIPLIERS: Readonly<Record<string, number>> = {
  p: 1e-12,
  n: 1e-9,
  u: 1e-6,
  '\u03bc': 1e-6,
  '\u00b5': 1e-6,
  m: 1e-3,
  k: 1e3,
  K: 1e3,
  M: 1e6,
  G: 1e9,
  T: 1e12,
};

const BINARY_PREFIX_MULTIPLIERS: Readonly<Record<string, number>> = {
  K: 1024,
  k: 1024,
  Ki: 1024,
  M: 1024 * 1024,
  Mi: 1024 * 1024,
  G: 1024 * 1024 * 1024,
  Gi: 1024 * 1024 * 1024,
};

const BASE_UNIT_ALIASES: Readonly<Record<string, string>> = {
  ohm: 'Ω',
  ohms: 'Ω',
  r: 'Ω',
  'ω': 'Ω',
  'Ω': 'Ω',
  'Ω': 'Ω',
  f: 'F',
  h: 'H',
  v: 'V',
  w: 'W',
  a: 'A',
  hz: 'Hz',
  db: 'dB',
  dbv: 'dBV',
  dbspl: 'dBSPL',
  ppm: 'ppm',
  'ppm/℃': 'ppm/℃',
  'ppm/c': 'ppm/℃',
  '%': '%',
  mm: 'mm',
  in: 'in',
  inch: 'in',
  ah: 'Ah',
  b: 'B',
  p: 'P',
  ch: 'ch',
  '层': '层',
};

const SI_SCALABLE_UNITS = new Set(['Ω', 'F', 'H', 'Hz', 'V', 'W', 'A']);
const PURE_NUMERIC_LITERAL_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d{1,3})?$/;
const EXACT_FRACTION_RE = /^([+-]?\d{1,6})\s*\/\s*(\d{1,6})\s*([A-Za-zΩΩωμµ%℃/]{0,12})$/;
const RESISTOR_R_NOTATION_RE = /^(\d{1,4})([RrKkMmGg])(\d{1,4})([ΩΩω]?)$/;
const STANDARD_NUMBER_UNIT_RE =
  /^(?:±|\+\/-|\+-)?\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d{1,3})?)\s*([A-Za-zΩΩωμµ%℃/\u4e00-\u9fff]{0,16})$/;

function isSafeFinite(n: number): boolean {
  return typeof n === 'number' && Number.isFinite(n) && !Number.isNaN(n);
}

function roundClean(n: number): number {
  if (n === 0) return 0;
  return Number(n.toPrecision(12));
}

export function normalizeBaseUnit(unit: string | undefined | null): string {
  const trimmed = String(unit ?? '').trim();
  if (!trimmed) return '';
  const direct = BASE_UNIT_ALIASES[trimmed] ?? BASE_UNIT_ALIASES[trimmed.toLowerCase()];
  return direct ?? trimmed;
}

/**
 * Resolves the conversion factor from `rawUnit` to `expectedBaseUnit` while
 * strictly rejecting cross-dimension mismatches (e.g. `V` or `%` into `Ω`).
 */
export function resolveUnitMultiplier(
  rawUnit: string,
  expectedBaseUnit?: string,
): { multiplier: number; baseUnit: string; displayUnit: string } | null {
  const unitClean = rawUnit.trim().replace(/Ω/g, 'Ω').replace(/ω/g, 'Ω');
  const lowerClean = unitClean.toLowerCase();
  const targetBase = normalizeBaseUnit(expectedBaseUnit);

  if (!unitClean) {
    return {
      multiplier: 1,
      baseUnit: targetBase,
      displayUnit: targetBase,
    };
  }

  // 1. Length units (mm base supports exact same-dimension conversions: μm/mm/cm/m/in)
  if (
    unitClean === 'mm' ||
    unitClean === 'cm' ||
    unitClean === 'um' ||
    unitClean === 'μm' ||
    unitClean === 'µm' ||
    (unitClean === 'm' && targetBase === 'mm')
  ) {
    if (targetBase && targetBase !== 'mm') return null;
    if (unitClean === 'mm') return { multiplier: 1, baseUnit: 'mm', displayUnit: 'mm' };
    if (unitClean === 'cm') return { multiplier: 10, baseUnit: 'mm', displayUnit: 'cm' };
    if (unitClean === 'm') return { multiplier: 1000, baseUnit: 'mm', displayUnit: 'm' };
    return { multiplier: 1e-3, baseUnit: 'mm', displayUnit: 'μm' };
  }
  if (lowerClean === 'in' || lowerClean === 'inch') {
    if (!targetBase || targetBase === 'in') {
      return { multiplier: 1, baseUnit: 'in', displayUnit: 'in' };
    }
    if (targetBase === 'mm') {
      return { multiplier: 25.4, baseUnit: 'mm', displayUnit: 'in' };
    }
    return null;
  }

  // 2. Battery capacity (Ah / mAh)
  if (lowerClean === 'mah') {
    if (targetBase && targetBase !== 'Ah') return null;
    return { multiplier: 1e-3, baseUnit: 'Ah', displayUnit: 'mAh' };
  }
  if (lowerClean === 'ah') {
    if (targetBase && targetBase !== 'Ah') return null;
    return { multiplier: 1, baseUnit: 'Ah', displayUnit: 'Ah' };
  }

  // 3. Dimensionless / acoustic / discrete units — strict exact dimension match
  if (unitClean === '%') {
    if (targetBase && targetBase !== '%') return null;
    return { multiplier: 1, baseUnit: '%', displayUnit: '%' };
  }
  if (lowerClean === 'ppm') {
    if (targetBase && targetBase !== 'ppm') return null;
    return { multiplier: 1, baseUnit: 'ppm', displayUnit: 'ppm' };
  }
  if (lowerClean === 'ppm/c' || unitClean === 'ppm/℃') {
    if (targetBase && targetBase !== 'ppm/℃') return null;
    return { multiplier: 1, baseUnit: 'ppm/℃', displayUnit: 'ppm/℃' };
  }
  if (lowerClean === 'db' || lowerClean === 'dbv' || lowerClean === 'dbspl') {
    const canonical = lowerClean === 'db' ? 'dB' : lowerClean === 'dbv' ? 'dBV' : 'dBSPL';
    if (targetBase && targetBase !== canonical) return null;
    return { multiplier: 1, baseUnit: canonical, displayUnit: canonical };
  }
  if (unitClean === '层') {
    if (targetBase && targetBase !== '层') return null;
    return { multiplier: 1, baseUnit: '层', displayUnit: '层' };
  }
  if (lowerClean === 'ch') {
    if (targetBase && targetBase !== 'ch') return null;
    return { multiplier: 1, baseUnit: 'ch', displayUnit: 'ch' };
  }
  if (unitClean === 'P' || (lowerClean === 'p' && targetBase === 'P')) {
    if (targetBase && targetBase !== 'P') return null;
    return { multiplier: 1, baseUnit: 'P', displayUnit: 'P' };
  }

  // 4. Binary storage units (B / KB / MB / GB)
  const binaryMatch = /^(Ki|Mi|Gi|[KkMG])?B$/i.exec(unitClean);
  if (binaryMatch && (!targetBase || targetBase === 'B')) {
    const pfx = binaryMatch[1] ?? '';
    const mult = pfx
      ? BINARY_PREFIX_MULTIPLIERS[pfx] ?? BINARY_PREFIX_MULTIPLIERS[pfx.toUpperCase()]
      : 1;
    if (mult) {
      return { multiplier: mult, baseUnit: 'B', displayUnit: unitClean.toUpperCase() };
    }
  }

  // 5. Direct resistance units (Ω / R / ohm)
  if (unitClean === 'Ω' || unitClean === 'R' || unitClean === 'r' || lowerClean === 'ohm' || lowerClean === 'ohms') {
    if (targetBase && targetBase !== 'Ω') return null;
    return { multiplier: 1, baseUnit: 'Ω', displayUnit: 'Ω' };
  }

  // 6. Bare SI prefix (e.g. `10k`, `6.8M`) — ONLY when targetBase is an SI-scalable unit
  if (
    unitClean.length === 1 &&
    SI_PREFIX_MULTIPLIERS[unitClean] !== undefined &&
    targetBase &&
    SI_SCALABLE_UNITS.has(targetBase)
  ) {
    const mult = SI_PREFIX_MULTIPLIERS[unitClean]!;
    const pfxLabel = unitClean === 'K' ? 'k' : unitClean === 'u' ? 'μ' : unitClean;
    return {
      multiplier: mult,
      baseUnit: targetBase,
      displayUnit: `${pfxLabel}${targetBase}`,
    };
  }

  // 7. Prefixed SI unit: <prefix><baseUnit> (e.g. `kΩ`, `nF`, `mV`, `MHz`, `mW`, `mA`)
  const firstChar = unitClean[0]!;
  const rest = unitClean.slice(1);
  if (rest.length > 0 && SI_PREFIX_MULTIPLIERS[firstChar] !== undefined) {
    const mult = SI_PREFIX_MULTIPLIERS[firstChar]!;
    const restBase = normalizeBaseUnit(rest);
    if (SI_SCALABLE_UNITS.has(restBase)) {
      if (targetBase && targetBase !== restBase) return null;
      const pfxLabel = firstChar === 'K' ? 'k' : firstChar === 'u' ? 'μ' : firstChar;
      return {
        multiplier: mult,
        baseUnit: restBase,
        displayUnit: `${pfxLabel}${restBase}`,
      };
    }
  }

  // 8. Unprefixed SI-scalable base unit (F, H, V, W, A, Hz) — strict targetBase match
  const normalizedDirect = normalizeBaseUnit(unitClean);
  if (SI_SCALABLE_UNITS.has(normalizedDirect) && lowerClean === normalizedDirect.toLowerCase()) {
    if (targetBase && targetBase !== normalizedDirect) return null;
    return {
      multiplier: 1,
      baseUnit: normalizedDirect,
      displayUnit: normalizedDirect,
    };
  }

  return null;
}

export function parseSiValue(
  rawInput: string | number,
  expectedBaseUnit?: string,
): SiParseResult | null {
  const targetBase = normalizeBaseUnit(expectedBaseUnit);

  if (typeof rawInput === 'number') {
    if (!isSafeFinite(rawInput)) return null;
    const clean = roundClean(rawInput);
    return {
      numeric_base_value: clean,
      base_unit: targetBase,
      display_unit: targetBase,
      normalized_display: formatSiValue(clean, targetBase),
    };
  }

  const trimmed = String(rawInput ?? '').trim();
  if (!trimmed || trimmed.length > MAX_INPUT_LENGTH) return null;
  if (/^(?:[+-]?infinity|nan)$/i.test(trimmed)) return null;

  // 1. Fraction notation: e.g. `1/8W`, `1/10W`
  const fracMatch = EXACT_FRACTION_RE.exec(trimmed);
  if (fracMatch) {
    const num = Number(fracMatch[1]);
    const den = Number(fracMatch[2]);
    const unitPart = fracMatch[3] ?? '';
    if (!isSafeFinite(num) || !isSafeFinite(den) || den === 0) return null;
    const resolved = resolveUnitMultiplier(unitPart, targetBase);
    if (!resolved) return null;
    const baseVal = roundClean((num / den) * resolved.multiplier);
    if (!isSafeFinite(baseVal)) return null;
    return {
      numeric_base_value: baseVal,
      base_unit: resolved.baseUnit,
      display_unit: resolved.displayUnit,
      normalized_display: trimmed.replace(/\s+/g, ''),
    };
  }

  // 2. Resistor inline multiplier shorthand: `4R7` -> 4.7 Ω, `2K2` -> 2200 Ω
  if (!targetBase || targetBase === 'Ω') {
    const rMatch = RESISTOR_R_NOTATION_RE.exec(trimmed);
    if (rMatch) {
      const intPart = rMatch[1]!;
      const letter = rMatch[2]!;
      const fracPart = rMatch[3]!;
      const val = Number(`${intPart}.${fracPart}`);
      if (!isSafeFinite(val)) return null;
      const mult =
        letter === 'R' || letter === 'r'
          ? 1
          : SI_PREFIX_MULTIPLIERS[letter] ?? SI_PREFIX_MULTIPLIERS[letter.toUpperCase()] ?? 1;
      const baseVal = roundClean(val * mult);
      if (!isSafeFinite(baseVal)) return null;
      return {
        numeric_base_value: baseVal,
        base_unit: 'Ω',
        display_unit: 'Ω',
        normalized_display: formatSiValue(baseVal, 'Ω'),
      };
    }
  }

  // 3. Standard number (including scientific notation) + optional SI unit
  const stdMatch = STANDARD_NUMBER_UNIT_RE.exec(trimmed);
  if (!stdMatch) return null;

  const num = Number(stdMatch[1]);
  const unitPart = (stdMatch[2] ?? '').trim();
  if (!isSafeFinite(num)) return null;

  const resolved = resolveUnitMultiplier(unitPart, targetBase);
  if (!resolved) return null;

  const baseVal = roundClean(num * resolved.multiplier);
  if (!isSafeFinite(baseVal)) return null;

  const isTolerance =
    trimmed.startsWith('±') || trimmed.startsWith('+/-') || trimmed.startsWith('+-');
  const display = isTolerance
    ? `±${Math.abs(num)}${resolved.displayUnit}`
    : formatSiValue(baseVal, resolved.baseUnit);

  return {
    numeric_base_value: baseVal,
    base_unit: resolved.baseUnit,
    display_unit: resolved.displayUnit,
    normalized_display: display,
  };
}

/**
 * Converts a filter bound (numeric or string, including scientific notation like `"1e3"`)
 * into the target SI base unit. Pure numeric literals ALWAYS honor `displayUnit`, while
 * strings carrying an explicit unit validate that unit against `baseUnit`.
 */
export function convertToSiBase(
  value: number | string,
  displayUnit: string | undefined,
  baseUnit: string,
): number | null {
  let numericValue: number;

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > MAX_INPUT_LENGTH) return null;

    if (PURE_NUMERIC_LITERAL_RE.test(trimmed)) {
      const parsedNum = Number(trimmed);
      if (!isSafeFinite(parsedNum)) return null;
      numericValue = parsedNum;
    } else {
      const parsed = parseSiValue(trimmed, baseUnit);
      return parsed ? parsed.numeric_base_value : null;
    }
  } else {
    if (!isSafeFinite(value)) return null;
    numericValue = value;
  }

  if (!displayUnit || !displayUnit.trim()) {
    return roundClean(numericValue);
  }
  const resolved = resolveUnitMultiplier(displayUnit, baseUnit);
  if (!resolved) return null;
  const result = roundClean(numericValue * resolved.multiplier);
  return isSafeFinite(result) ? result : null;
}

const FORMAT_SCALES: ReadonlyArray<{ threshold: number; divisor: number; prefix: string }> = [
  { threshold: 1e9, divisor: 1e9, prefix: 'G' },
  { threshold: 1e6, divisor: 1e6, prefix: 'M' },
  { threshold: 1e3, divisor: 1e3, prefix: 'k' },
  { threshold: 1, divisor: 1, prefix: '' },
  { threshold: 1e-3, divisor: 1e-3, prefix: 'm' },
  { threshold: 1e-6, divisor: 1e-6, prefix: 'μ' },
  { threshold: 1e-9, divisor: 1e-9, prefix: 'n' },
  { threshold: 1e-12, divisor: 1e-12, prefix: 'p' },
];

function trimNumericString(n: number): string {
  const rounded = Number(n.toPrecision(6));
  return String(rounded);
}

export function formatSiValue(numericBaseValue: number, baseUnit: string): string {
  if (!isSafeFinite(numericBaseValue)) return '';
  const unit = normalizeBaseUnit(baseUnit);

  if (numericBaseValue === 0) {
    return unit ? `0${unit}` : '0';
  }

  if (unit === 'W') {
    const fracMap: Array<[number, string]> = [
      [0.0625, '1/16W'],
      [0.1, '1/10W'],
      [0.125, '1/8W'],
      [0.25, '1/4W'],
      [0.5, '1/2W'],
    ];
    for (const [v, label] of fracMap) {
      if (Math.abs(numericBaseValue - v) < 1e-6) return label;
    }
  }

  if (unit === 'Ah' && Math.abs(numericBaseValue) < 1) {
    return `${trimNumericString(numericBaseValue * 1000)}mAh`;
  }

  if (unit === 'B') {
    const abs = Math.abs(numericBaseValue);
    if (abs >= 1024 * 1024 * 1024) return `${trimNumericString(numericBaseValue / 1024 ** 3)}GB`;
    if (abs >= 1024 * 1024) return `${trimNumericString(numericBaseValue / 1024 ** 2)}MB`;
    if (abs >= 1024) return `${trimNumericString(numericBaseValue / 1024)}KB`;
    return `${trimNumericString(numericBaseValue)}B`;
  }

  if (!SI_SCALABLE_UNITS.has(unit)) {
    return unit
      ? `${trimNumericString(numericBaseValue)}${unit}`
      : trimNumericString(numericBaseValue);
  }

  const abs = Math.abs(numericBaseValue);
  for (const scale of FORMAT_SCALES) {
    if (abs >= scale.threshold * 0.999999) {
      const scaled = numericBaseValue / scale.divisor;
      return `${trimNumericString(scaled)}${scale.prefix}${unit}`;
    }
  }

  const smallest = FORMAT_SCALES[FORMAT_SCALES.length - 1]!;
  return `${trimNumericString(numericBaseValue / smallest.divisor)}${smallest.prefix}${unit}`;
}
