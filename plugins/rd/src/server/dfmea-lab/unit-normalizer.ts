/**
 * Case-sensitive SI & domain-compatible unit normalization for hardware type-test comparisons.
 * - Preserves SI prefix case (`m` = 1e-3 vs `M` = 1e6, e.g. `1 mΩ === 0.001 Ω`, `1 MΩ === 1,000,000 Ω`).
 * - Separates absolute value conversion (`convertToTargetUnit`, e.g. `300 K === 26.85 °C`) from
 *   relative difference / margin conversion (`convertDeltaToTargetUnit`, e.g. `1 °C delta === 1 K delta`).
 */

export interface UnitDefinition {
  family: string;
  canonical: string;
  toBase: (v: number) => number;
  fromBase: (v: number) => number;
  /** Linear scaling factor for relative deltas/margins (no zero-point offset) */
  deltaScale: number;
}

const linear = (family: string, canonical: string, factor: number): UnitDefinition => ({
  family,
  canonical,
  toBase: (v) => v * factor,
  fromBase: (v) => v / factor,
  deltaScale: factor,
});

/**
 * Exact case-sensitive lookup table (MUST be checked before any case-insensitive fallback
 * so `m` milli=1e-3 and `M` mega=1e6 never collide).
 */
const CASE_SENSITIVE_UNIT_REGISTRY: Record<string, UnitDefinition> = {
  // Time (base: ms)
  ns: linear('time', 'ns', 1e-6),
  us: linear('time', 'µs', 1e-3),
  'µs': linear('time', 'µs', 1e-3),
  'μs': linear('time', 'µs', 1e-3),
  ms: linear('time', 'ms', 1),
  s: linear('time', 's', 1000),
  sec: linear('time', 's', 1000),
  secs: linear('time', 's', 1000),
  min: linear('time', 'min', 60000),

  // Frequency (base: Hz) — mHz (1e-3) vs MHz (1e6)
  mHz: linear('frequency', 'mHz', 1e-3),
  Hz: linear('frequency', 'Hz', 1),
  kHz: linear('frequency', 'kHz', 1e3),
  MHz: linear('frequency', 'MHz', 1e6),
  GHz: linear('frequency', 'GHz', 1e9),

  // Length (base: mm)
  um: linear('length', 'µm', 1e-3),
  'µm': linear('length', 'µm', 1e-3),
  'μm': linear('length', 'µm', 1e-3),
  mm: linear('length', 'mm', 1),
  cm: linear('length', 'cm', 10),
  m: linear('length', 'm', 1000),
  km: linear('length', 'km', 1e6),

  // Voltage (base: V) — mV (1e-3) vs MV (1e6)
  uV: linear('voltage', 'µV', 1e-6),
  'µV': linear('voltage', 'µV', 1e-6),
  'μV': linear('voltage', 'µV', 1e-6),
  mV: linear('voltage', 'mV', 1e-3),
  V: linear('voltage', 'V', 1),
  kV: linear('voltage', 'kV', 1e3),
  MV: linear('voltage', 'MV', 1e6),

  // Current (base: A) — mA (1e-3) vs MA (1e6)
  uA: linear('current', 'µA', 1e-6),
  'µA': linear('current', 'µA', 1e-6),
  'μA': linear('current', 'µA', 1e-6),
  mA: linear('current', 'mA', 1e-3),
  A: linear('current', 'A', 1),
  kA: linear('current', 'kA', 1e3),

  // Power (base: W) — mW (1e-3) vs MW (1e6)
  uW: linear('power', 'µW', 1e-6),
  'µW': linear('power', 'µW', 1e-6),
  'μW': linear('power', 'µW', 1e-6),
  mW: linear('power', 'mW', 1e-3),
  W: linear('power', 'W', 1),
  kW: linear('power', 'kW', 1e3),
  MW: linear('power', 'MW', 1e6),

  // Resistance (base: Ohm) — STRICT mΩ (1e-3) vs MΩ (1e6)
  'mΩ': linear('resistance', 'mΩ', 1e-3),
  'mω': linear('resistance', 'mΩ', 1e-3),
  mOhm: linear('resistance', 'mΩ', 1e-3),
  mohm: linear('resistance', 'mΩ', 1e-3),
  'Ω': linear('resistance', 'Ω', 1),
  'ω': linear('resistance', 'Ω', 1),
  Ohm: linear('resistance', 'Ω', 1),
  ohm: linear('resistance', 'Ω', 1),
  'kΩ': linear('resistance', 'kΩ', 1e3),
  'kω': linear('resistance', 'kΩ', 1e3),
  kOhm: linear('resistance', 'kΩ', 1e3),
  kohm: linear('resistance', 'kΩ', 1e3),
  'MΩ': linear('resistance', 'MΩ', 1e6),
  'Mω': linear('resistance', 'MΩ', 1e6),
  MOhm: linear('resistance', 'MΩ', 1e6),
  Mohm: linear('resistance', 'MΩ', 1e6),
  'GΩ': linear('resistance', 'GΩ', 1e9),
  'Gω': linear('resistance', 'GΩ', 1e9),
  GOhm: linear('resistance', 'GΩ', 1e9),
  Gohm: linear('resistance', 'GΩ', 1e9),

  // Temperature (base: °C for absolute; deltaScale=1 for relative °C / K differences)
  '°C': { family: 'temperature', canonical: '°C', toBase: (v) => v, fromBase: (v) => v, deltaScale: 1 },
  '℃': { family: 'temperature', canonical: '°C', toBase: (v) => v, fromBase: (v) => v, deltaScale: 1 },
  C: { family: 'temperature', canonical: '°C', toBase: (v) => v, fromBase: (v) => v, deltaScale: 1 },
  K: {
    family: 'temperature',
    canonical: 'K',
    toBase: (v) => v - 273.15,
    fromBase: (v) => v + 273.15,
    deltaScale: 1,
  },

  // Acoustic / RF logarithmic scales
  dB: linear('db', 'dB', 1),
  dBA: linear('dba', 'dBA', 1),
  'dB(A)': linear('dba', 'dBA', 1),
  dBm: linear('dbm', 'dBm', 1),
  dBuV: linear('dbuv', 'dBµV', 1),
  'dBµV': linear('dbuv', 'dBµV', 1),
  'dBμV': linear('dbuv', 'dBµV', 1),

  // Pressure leak rate (base: Pa/min)
  'Pa/min': linear('pressure_rate', 'Pa/min', 1),
  'kPa/min': linear('pressure_rate', 'kPa/min', 1000),

  // Angle (base: deg)
  deg: linear('angle', 'deg', 1),
  '°': linear('angle', 'deg', 1),
  rad: linear('angle', 'rad', 180 / Math.PI),
};

/**
 * Fallback table ONLY for unambiguous case-insensitive units (excludes all `m`/`M` prefix units).
 */
const CASE_INSENSITIVE_FALLBACK: Record<string, UnitDefinition> = {
  hz: CASE_SENSITIVE_UNIT_REGISTRY.Hz!,
  khz: CASE_SENSITIVE_UNIT_REGISTRY.kHz!,
  ghz: CASE_SENSITIVE_UNIT_REGISTRY.GHz!,
  uv: CASE_SENSITIVE_UNIT_REGISTRY.uV!,
  'µv': CASE_SENSITIVE_UNIT_REGISTRY['µV']!,
  'μv': CASE_SENSITIVE_UNIT_REGISTRY['μV']!,
  v: CASE_SENSITIVE_UNIT_REGISTRY.V!,
  kv: CASE_SENSITIVE_UNIT_REGISTRY.kV!,
  ua: CASE_SENSITIVE_UNIT_REGISTRY.uA!,
  'µa': CASE_SENSITIVE_UNIT_REGISTRY['µA']!,
  'μa': CASE_SENSITIVE_UNIT_REGISTRY['μA']!,
  a: CASE_SENSITIVE_UNIT_REGISTRY.A!,
  ka: CASE_SENSITIVE_UNIT_REGISTRY.kA!,
  w: CASE_SENSITIVE_UNIT_REGISTRY.W!,
  kw: CASE_SENSITIVE_UNIT_REGISTRY.kW!,
  '°c': CASE_SENSITIVE_UNIT_REGISTRY['°C']!,
  c: CASE_SENSITIVE_UNIT_REGISTRY.C!,
  k: CASE_SENSITIVE_UNIT_REGISTRY.K!,
  db: CASE_SENSITIVE_UNIT_REGISTRY.dB!,
  dba: CASE_SENSITIVE_UNIT_REGISTRY.dBA!,
  'db(a)': CASE_SENSITIVE_UNIT_REGISTRY['dB(A)']!,
  dbm: CASE_SENSITIVE_UNIT_REGISTRY.dBm!,
  dbuv: CASE_SENSITIVE_UNIT_REGISTRY.dBuV!,
  'dbµv': CASE_SENSITIVE_UNIT_REGISTRY['dBµV']!,
  'dbμv': CASE_SENSITIVE_UNIT_REGISTRY['dBμV']!,
  'pa/min': CASE_SENSITIVE_UNIT_REGISTRY['Pa/min']!,
  'kpa/min': CASE_SENSITIVE_UNIT_REGISTRY['kPa/min']!,
  deg: CASE_SENSITIVE_UNIT_REGISTRY.deg!,
  rad: CASE_SENSITIVE_UNIT_REGISTRY.rad!,
};

export interface ParsedMeasurement {
  numericValue: number | null;
  unit: string;
}

export function extractMeasurementAndUnit(
  rawValue: string | null | undefined,
  explicitUnit?: string | null,
): ParsedMeasurement {
  const unitFallback = String(explicitUnit ?? '').trim();
  if (!rawValue) return { numericValue: null, unit: unitFallback };
  const trimmed = String(rawValue).trim();
  const match = /^([+-]?\d+(?:\.\d+)?)\s*([^\d\s][^]*?)?$/.exec(trimmed);
  if (!match) return { numericValue: null, unit: unitFallback };
  const num = Number.parseFloat(match[1]!);
  if (!Number.isFinite(num)) return { numericValue: null, unit: unitFallback };
  const inlineUnit = (match[2] ?? '').trim();
  return {
    numericValue: num,
    unit: inlineUnit || unitFallback,
  };
}

export function lookupUnitDef(rawUnit: string): UnitDefinition | null {
  const compact = rawUnit.trim().replace(/\s+/g, '');
  if (!compact) return null;
  if (CASE_SENSITIVE_UNIT_REGISTRY[compact]) {
    return CASE_SENSITIVE_UNIT_REGISTRY[compact]!;
  }
  return CASE_INSENSITIVE_FALLBACK[compact.toLowerCase()] ?? null;
}

/**
 * Converts an absolute physical measurement from `fromUnit` to `targetUnit`.
 * Preserves case-sensitive SI prefixes (`mΩ` != `MΩ`) and applies temperature zero-point offset (`K <-> °C`).
 */
export function convertToTargetUnit(
  value: number,
  fromUnit: string,
  targetUnit: string,
): { value: number; unit: string } | null {
  const fromClean = fromUnit.trim();
  const targetClean = targetUnit.trim();

  if (!fromClean && !targetClean) return { value, unit: '' };

  const fromDef = lookupUnitDef(fromClean);
  const targetDef = lookupUnitDef(targetClean);
  if (fromDef && targetDef) {
    if (fromDef.family !== targetDef.family) return null;
    if (fromDef.canonical === targetDef.canonical) {
      return { value, unit: targetDef.canonical };
    }
    const converted = targetDef.fromBase(fromDef.toBase(value));
    return {
      value: Math.round(converted * 1e9) / 1e9,
      unit: targetDef.canonical,
    };
  }
  if (!fromDef && !targetDef && fromClean === targetClean) {
    return { value, unit: targetClean };
  }
  return null;
}

/**
 * Converts a relative difference / margin value (e.g. temperature margin `+3 K` -> `+3 °C`)
 * using pure linear scaling WITHOUT absolute zero-point offset (273.15).
 */
export function convertDeltaToTargetUnit(
  deltaValue: number,
  fromUnit: string,
  targetUnit: string,
): { value: number; unit: string } | null {
  const fromClean = fromUnit.trim();
  const targetClean = targetUnit.trim();

  if (!fromClean && !targetClean) return { value: deltaValue, unit: '' };

  const fromDef = lookupUnitDef(fromClean);
  const targetDef = lookupUnitDef(targetClean);
  if (fromDef && targetDef) {
    if (fromDef.family !== targetDef.family) return null;
    if (fromDef.canonical === targetDef.canonical) {
      return { value: deltaValue, unit: targetDef.canonical };
    }
    const converted = (deltaValue * fromDef.deltaScale) / targetDef.deltaScale;
    return {
      value: Math.round(converted * 1e9) / 1e9,
      unit: targetDef.canonical,
    };
  }
  if (!fromDef && !targetDef && fromClean === targetClean) {
    return { value: deltaValue, unit: targetClean };
  }
  return null;
}

export function roundTrendNumber(val: number): number {
  return Math.round(val * 1000) / 1000;
}
