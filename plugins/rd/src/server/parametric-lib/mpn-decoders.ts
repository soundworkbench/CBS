import type { ParamCategoryCode, ParsedPartParam } from '../../shared/parametric-lib/index';
import { formatSiValue, parseSiValue } from './si-unit-parser';

export interface DecodedMpnResult {
  category: 'resistor_smd' | 'capacitor_mlcc';
  mpn: string;
  mfr: string;
  params: ParsedPartParam[];
}

// UNI-ROYAL RoyalOhm standard SMD resistor code:
// e.g. `0805W8F6804T5E` -> pkg=0805, watt=W8 (1/8W), tol=F (±1%), res=6804 (6.8MΩ)
// e.g. `0603WAF100JT5E` -> pkg=0603, watt=WA (1/10W), tol=F (±1%), res=100J (10Ω)
// Capture 3-digit + J/K/L BEFORE packaging suffix so J/K/L is never swallowed by suffix.
export const UNIROYAL_RESISTOR_MPN_RE =
  /(?<![A-Za-z0-9])(0201|0402|0603|0805|1206|1210|2010|2512)(W[8423AG]|S[234]|1W|07|WM|WJ)([BDFGJK])(\d{3}[JKL]|[0-9R]{3,4})([A-Z0-9]{1,4})?(?![A-Za-z0-9])/i;

// Yageo RC thick-film SMD resistor:
// e.g. `RC0603FR-0710KL`, `RC0402JR-074K7L`, `RC0603FR07100RL`, `RC0603JR-070RL`
export const YAGEO_RC_RESISTOR_RE =
  /(?<![A-Za-z0-9])RC(0201|0402|0603|0805|1206|1210|2010|2512)([BDFGJ])[RK]-?(?:07|10|13|7W|7T|3W)(0R|\d{1,4}[RKM]\d{0,3})L?(?![A-Za-z0-9])/i;

// The two packing digits precede a literal resistance, not an EIA multiplier code.
const YAGEO_RESISTOR_RE =
  /\b(R[CTLV]|AF|AC|SR)(0201|0402|0603|0805|1206|1210|2010|2512)([BCDFGJ])[RCE]([A-E])?-?\d{2}(\d{1,4}(?:[RKM]\d{0,4}|\.\d{1,4}[RKM]?)?|R\d{1,4})L?\b(?!\.\d)/i;
const RT_TCR_PPM: Readonly<Record<string, number>> = { B: 10, C: 15, D: 25, E: 50 };

// WR uses the first two imperial size digits. The other short codes use a series index.
const WR_SIZE_MAP: Readonly<Record<string, string>> = {
  '04': '0402', '06': '0603', '08': '0805', '12': '1206',
};
const RESISTOR_SIZE_MAP: Readonly<Record<string, string>> = {
  '02': '0402', '03': '0603', '05': '0805', '06': '1206',
};
const WALSIN_RE = /\bWR(04|06|08|12)X(\d{4})([BCDFGJ])T[LPR]\b/i;
const RALEC_RE = /\bRTT(02|03|05|06)(\d{4})([BCDFGJ])T[PLR]\b/i;
const VIKING_RE = /\bCR(?:-(02|03|05|06)|(0402|0603|0805|1206))([BCDFGJ])(?:A|4|L7---)?(\d{4})G?\b/i;
const UNIROYAL_HP_CQ_RE = /\b(?:HP(03|05|06)|CQ(03|05))W[23458AG]([BCDFGJ])(\d{4})(?:T[A-Z0-9]{1,3})?\b/i;

// Samsung CL MLCC: e.g. `CL10B104KB8NNNC`
export const SAMSUNG_CL_MLCC_RE =
  /(?<![A-Za-z0-9])CL(05|10|21|31)([ABCFXY])(\d{3}|\dR\d)([BCDFGJKMZ])([RQPOALBCDEGH])[A-Z0-9]{1,8}(?![A-Za-z0-9])/i;

// Murata GRM MLCC: e.g. `GRM188R71C104KA01D`
export const MURATA_GRM_MLCC_RE =
  /(?<![A-Za-z0-9])GRM(15|18|21|31)[0-9A-Z](5C|R7|R6|C7|C8|F5)(0G|0J|1A|1C|1E|YA|1H|2A|2D|2E|2H|2J)(\d{3}|\dR\d)([BCDFGJKMZ])[A-Z0-9]{1,6}(?![A-Za-z0-9])/i;

// Yageo CC MLCC: e.g. `CC0603KRX7R9BB104`
export const YAGEO_CC_MLCC_RE =
  /(?<![A-Za-z0-9])CC(0402|0603|0805|1206)([BCDFGJKMZ])[RK](NPO|NP0|C0G|X7R|X5R|Y5V|X6S|X7S)([567890ABCYZ])[A-Z]{2}(\d{3}|\dR\d)(?![A-Za-z0-9])/i;

// FH (风华高科) MLCC: e.g. `0603B104K500NT`, `0402CG220J500NT`
export const FH_MLCC_RE =
  /(?<![A-Za-z0-9])(0402|0603|0805|1206)(B|X|CG|N)(\d{3})(K|J|M)(\d{2,3})([A-Z]{0,3})(?![A-Za-z0-9])/i;

const UNIROYAL_WATTAGE_MAP: Readonly<Record<string, { w: number; display: string }>> = {
  WM: { w: 0.05, display: '1/20W' },
  WG: { w: 0.0625, display: '1/16W' },
  WA: { w: 0.1, display: '1/10W' },
  W8: { w: 0.125, display: '1/8W' },
  W4: { w: 0.25, display: '1/4W' },
  W3: { w: 0.333, display: '1/3W' },
  W2: { w: 0.5, display: '1/2W' },
  '07': { w: 0.75, display: '3/4W' },
  '1W': { w: 1, display: '1W' },
  S4: { w: 0.25, display: '1/4W' },
  S3: { w: 0.333, display: '1/3W' },
  S2: { w: 0.5, display: '1/2W' },
};

const TOLERANCE_CODE_MAP: Readonly<Record<string, { pct: number; display: string }>> = {
  B: { pct: 0.1, display: '±0.1%' },
  C: { pct: 0.25, display: '±0.25%' },
  D: { pct: 0.5, display: '±0.5%' },
  F: { pct: 1, display: '±1%' },
  G: { pct: 2, display: '±2%' },
  J: { pct: 5, display: '±5%' },
  K: { pct: 10, display: '±10%' },
  M: { pct: 20, display: '±20%' },
};

const MLCC_TOL_PCT_MAP: Readonly<Record<string, { pct: number; display: string }>> = {
  F: { pct: 1, display: '±1%' },
  G: { pct: 2, display: '±2%' },
  J: { pct: 5, display: '±5%' },
  K: { pct: 10, display: '±10%' },
  M: { pct: 20, display: '±20%' },
};

const SAMSUNG_SIZE_MAP: Readonly<Record<string, string>> = {
  '05': '0402', '10': '0603', '21': '0805', '31': '1206',
};
const SAMSUNG_DIEL_MAP: Readonly<Record<string, string>> = {
  C: 'C0G/NP0', B: 'X7R', A: 'X5R', F: 'Y5V', X: 'X6S', Y: 'X7S',
};
const SAMSUNG_VOLT_MAP: Readonly<Record<string, number>> = {
  R: 4, Q: 6.3, P: 10, O: 16, A: 25, L: 35, B: 50, C: 100, D: 200, E: 250, G: 500, H: 630,
};

const MURATA_SIZE_MAP: Readonly<Record<string, string>> = {
  '15': '0402', '18': '0603', '21': '0805', '31': '1206',
};
const MURATA_DIEL_MAP: Readonly<Record<string, string>> = {
  '5C': 'C0G/NP0', R7: 'X7R', R6: 'X5R', C7: 'X7S', C8: 'X6S', F5: 'Y5V',
};
const MURATA_VOLT_MAP: Readonly<Record<string, number>> = {
  '0G': 4, '0J': 6.3, '1A': 10, '1C': 16, '1E': 25, YA: 35, '1H': 50, '2A': 100, '2D': 200, '2E': 250, '2H': 500, '2J': 630,
};

const YAGEO_CC_VOLT_MAP: Readonly<Record<string, number>> = {
  '5': 6.3, '6': 10, '7': 16, '8': 25, '9': 50, '0': 100, A: 200, Y: 250, B: 500, Z: 630, C: 1000,
};

const FH_DIEL_MAP: Readonly<Record<string, string>> = {
  B: 'X7R', X: 'X5R', CG: 'C0G/NP0', N: 'C0G/NP0',
};

function pushParam(
  list: ParsedPartParam[],
  paramKey: string,
  rawDisplay: string,
  numericBase: number | null,
  unit: string,
  confidence: number,
): void {
  if (!rawDisplay.trim() || list.some((p) => p.param_key === paramKey)) return;
  list.push({
    param_key: paramKey,
    raw_display_value: rawDisplay.trim(),
    numeric_base_value: numericBase,
    unit,
    confidence,
  });
}

export function decodeEiaResistanceCode(codeRaw: string): number | null {
  const code = codeRaw.toUpperCase();
  if (/^0+$/.test(code)) return 0;
  if (/^\d{3}[JKL]$/.test(code)) {
    const sig = Number(code.slice(0, 3));
    const mult = code[3] === 'J' ? 0.1 : code[3] === 'K' ? 0.01 : 0.001;
    const val = sig * mult;
    return Number.isFinite(val) ? Number(val.toPrecision(12)) : null;
  }
  if (code.includes('R')) {
    const num = Number(code.replace('R', '.'));
    return Number.isFinite(num) ? num : null;
  }
  if (/^\d{4}$/.test(code)) {
    const val = Number(code.slice(0, 3)) * 10 ** Number(code[3]);
    return Number.isFinite(val) ? Number(val.toPrecision(12)) : null;
  }
  if (/^\d{3}$/.test(code)) {
    const val = Number(code.slice(0, 2)) * 10 ** Number(code[2]);
    return Number.isFinite(val) ? Number(val.toPrecision(12)) : null;
  }
  return null;
}

function resistorResult(
  mpn: string, mfr: string, pkg: string, tolerance: string, ohms: number | null,
  tcr?: number, wattageCode?: string,
): DecodedMpnResult {
  const params: ParsedPartParam[] = [];
  const tol = TOLERANCE_CODE_MAP[tolerance.toUpperCase()];
  const watt = wattageCode && UNIROYAL_WATTAGE_MAP[wattageCode.toUpperCase()];
  pushParam(params, 'package_case', pkg, null, '', 0.99);
  if (watt) pushParam(params, 'power_w', watt.display, watt.w, 'W', 0.98);
  if (tol) pushParam(params, 'tolerance_pct', tol.display, tol.pct, '%', 0.98);
  if (ohms !== null) pushParam(params, 'resistance_ohm', formatSiValue(ohms, 'Ω'), ohms, 'Ω', 0.99);
  if (tcr !== undefined) pushParam(params, 'tcr_ppm', `±${tcr}ppm/℃`, tcr, 'ppm/℃', 0.98);
  return { category: 'resistor_smd', mpn: mpn.toUpperCase(), mfr, params };
}

function decodeEiaCapacitanceFarads(codeRaw: string): number | null {
  const code = codeRaw.toUpperCase();
  if (/^\dR\d$/.test(code)) {
    const pf = Number(code.replace('R', '.'));
    return Number.isFinite(pf) ? Number((pf * 1e-12).toPrecision(12)) : null;
  }
  if (/^\d{3}$/.test(code)) {
    const pf = Number(code.slice(0, 2)) * 10 ** Number(code[2]);
    return Number.isFinite(pf) ? Number((pf * 1e-12).toPrecision(12)) : null;
  }
  return null;
}

function decodeFhVoltage(codeRaw: string): number | null {
  if (/^\d{3}$/.test(codeRaw)) {
    const v = Number(codeRaw.slice(0, 2)) * 10 ** Number(codeRaw[2]);
    return Number.isFinite(v) && v > 0 ? v : null;
  }
  if (/^\d{2}$/.test(codeRaw)) {
    const v = Number(codeRaw);
    return Number.isFinite(v) && v > 0 ? v : null;
  }
  return null;
}

export function decodeStructuredMpn(text: string): DecodedMpnResult | null {
  // 1. UNI-ROYAL SMD resistor
  const uni = UNIROYAL_RESISTOR_MPN_RE.exec(text);
  if (uni) {
    return resistorResult(uni[0], '厚声 (UNI-ROYAL)', uni[1], uni[3], decodeEiaResistanceCode(uni[4]), undefined, uni[2]);
  }

  // 2. Yageo, including legacy RC packing codes (K, 7W, 7T, 3W).
  const yageo = YAGEO_RESISTOR_RE.exec(text);
  if (yageo) {
    const [mpn, series, pkg, tol, tempCode, value] = yageo;
    const tcr = series.toUpperCase() === 'RT' && tempCode ? RT_TCR_PPM[tempCode.toUpperCase()] : undefined;
    const ohms = parseSiValue(value.toUpperCase().replace(/^R/, '0R'), 'Ω');
    if (ohms) return resistorResult(mpn, '国巨 (YAGEO)', pkg, tol, ohms.numeric_base_value, tcr);
  }
  const rc = YAGEO_RC_RESISTOR_RE.exec(text);
  if (rc) {
    const ohms = parseSiValue(rc[3].toUpperCase(), 'Ω');
    if (ohms) return resistorResult(rc[0], '国巨 (YAGEO)', rc[1], rc[2], ohms.numeric_base_value);
  }

  const wr = WALSIN_RE.exec(text);
  if (wr) return resistorResult(wr[0], '华新科 (Walsin)', WR_SIZE_MAP[wr[1]], wr[3], decodeEiaResistanceCode(wr[2]));
  const rtt = RALEC_RE.exec(text);
  if (rtt) return resistorResult(rtt[0], '旺诠 (Ralec)', RESISTOR_SIZE_MAP[rtt[1]], rtt[3], decodeEiaResistanceCode(rtt[2]));
  const cr = VIKING_RE.exec(text);
  if (cr) {
    const pkg = cr[2] ?? RESISTOR_SIZE_MAP[cr[1]];
    return resistorResult(cr[0], '光颉 (Viking)', pkg, cr[3], decodeEiaResistanceCode(cr[4]));
  }
  const hpCq = UNIROYAL_HP_CQ_RE.exec(text);
  if (hpCq) {
    const pkg = RESISTOR_SIZE_MAP[hpCq[1] ?? hpCq[2]];
    return resistorResult(hpCq[0], '厚声 (UNI-ROYAL)', pkg, hpCq[3], decodeEiaResistanceCode(hpCq[4]));
  }

  // 3. Samsung CL MLCC
  const sam = SAMSUNG_CL_MLCC_RE.exec(text);
  if (sam) {
    const params: ParsedPartParam[] = [];
    const pkg = SAMSUNG_SIZE_MAP[sam[1]!];
    const diel = SAMSUNG_DIEL_MAP[sam[2]!.toUpperCase()];
    const farads = decodeEiaCapacitanceFarads(sam[3]!);
    const tol = MLCC_TOL_PCT_MAP[sam[4]!.toUpperCase()];
    const volt = SAMSUNG_VOLT_MAP[sam[5]!.toUpperCase()];
    if (farads !== null) pushParam(params, 'capacitance_f', formatSiValue(farads, 'F'), farads, 'F', 0.99);
    if (volt !== undefined) pushParam(params, 'voltage_v', formatSiValue(volt, 'V'), volt, 'V', 0.98);
    if (diel) pushParam(params, 'dielectric', diel, null, '', 0.98);
    if (tol) pushParam(params, 'tolerance_pct', tol.display, tol.pct, '%', 0.98);
    if (pkg) pushParam(params, 'package_case', pkg, null, '', 0.99);
    return { category: 'capacitor_mlcc', mpn: sam[0].toUpperCase(), mfr: '三星 (Samsung)', params };
  }

  // 4. Murata GRM MLCC
  const mur = MURATA_GRM_MLCC_RE.exec(text);
  if (mur) {
    const params: ParsedPartParam[] = [];
    const pkg = MURATA_SIZE_MAP[mur[1]!];
    const diel = MURATA_DIEL_MAP[mur[2]!.toUpperCase()];
    const volt = MURATA_VOLT_MAP[mur[3]!.toUpperCase()];
    const farads = decodeEiaCapacitanceFarads(mur[4]!);
    const tol = MLCC_TOL_PCT_MAP[mur[5]!.toUpperCase()];
    if (farads !== null) pushParam(params, 'capacitance_f', formatSiValue(farads, 'F'), farads, 'F', 0.99);
    if (volt !== undefined) pushParam(params, 'voltage_v', formatSiValue(volt, 'V'), volt, 'V', 0.98);
    if (diel) pushParam(params, 'dielectric', diel, null, '', 0.98);
    if (tol) pushParam(params, 'tolerance_pct', tol.display, tol.pct, '%', 0.98);
    if (pkg) pushParam(params, 'package_case', pkg, null, '', 0.99);
    return { category: 'capacitor_mlcc', mpn: mur[0].toUpperCase(), mfr: '村田 (Murata)', params };
  }

  // 5. Yageo CC MLCC
  const ycc = YAGEO_CC_MLCC_RE.exec(text);
  if (ycc) {
    const params: ParsedPartParam[] = [];
    const pkg = ycc[1]!.toUpperCase();
    const tol = MLCC_TOL_PCT_MAP[ycc[2]!.toUpperCase()];
    const rawDiel = ycc[3]!.toUpperCase();
    const diel = rawDiel === 'NPO' || rawDiel === 'NP0' || rawDiel === 'C0G' ? 'C0G/NP0' : rawDiel;
    const volt = YAGEO_CC_VOLT_MAP[ycc[4]!.toUpperCase()];
    const farads = decodeEiaCapacitanceFarads(ycc[5]!);
    if (farads !== null) pushParam(params, 'capacitance_f', formatSiValue(farads, 'F'), farads, 'F', 0.99);
    if (volt !== undefined) pushParam(params, 'voltage_v', formatSiValue(volt, 'V'), volt, 'V', 0.98);
    pushParam(params, 'dielectric', diel, null, '', 0.98);
    if (tol) pushParam(params, 'tolerance_pct', tol.display, tol.pct, '%', 0.98);
    pushParam(params, 'package_case', pkg, null, '', 0.99);
    return { category: 'capacitor_mlcc', mpn: ycc[0].toUpperCase(), mfr: '国巨 (YAGEO)', params };
  }

  // 6. FH (风华高科) MLCC
  const fh = FH_MLCC_RE.exec(text);
  if (fh) {
    const params: ParsedPartParam[] = [];
    const pkg = fh[1]!.toUpperCase();
    const diel = FH_DIEL_MAP[fh[2]!.toUpperCase()];
    const farads = decodeEiaCapacitanceFarads(fh[3]!);
    const tol = MLCC_TOL_PCT_MAP[fh[4]!.toUpperCase()];
    const volt = decodeFhVoltage(fh[5]!);
    if (farads !== null) pushParam(params, 'capacitance_f', formatSiValue(farads, 'F'), farads, 'F', 0.98);
    if (volt !== null) pushParam(params, 'voltage_v', formatSiValue(volt, 'V'), volt, 'V', 0.97);
    if (diel) pushParam(params, 'dielectric', diel, null, '', 0.97);
    if (tol) pushParam(params, 'tolerance_pct', tol.display, tol.pct, '%', 0.97);
    pushParam(params, 'package_case', pkg, null, '', 0.98);
    return { category: 'capacitor_mlcc', mpn: fh[0].toUpperCase(), mfr: '风华高科 (FH)', params };
  }

  return null;
}

export const MACHINING_TOOL = /钻|铣刀|丝锥|铰刀|刀头/;
export const THREAD_LENGTH = /(?<![A-Za-z0-9])(M(?:1\.4|1\.6|2\.5|10|12|[234568]))\s*[*×x]\s*(\d+(?:\.\d+)?)(?:mm)?(?![A-Za-z0-9.]|\s*[°度])/i;

export function stainlessMaterial(text: string): string | undefined {
  const explicit = /(?<![A-Za-z0-9])SUS\s*(201|303|304|316L?|430)(?![A-Za-z0-9])/i.exec(text);
  const grade = explicit ?? (text.includes('不锈钢')
    ? /(?<![A-Za-z0-9.φΦØ*×])(201|303|304|316L?|430)(?![A-Za-z0-9.]|\s*(?:mm|[*×x°度]))/i.exec(text)
    : null);
  return grade ? `SUS${grade[1].toUpperCase()} 不锈钢` : undefined;
}

export function parseFastenerParams(text: string, params: ParsedPartParam[]): void {
  // Standoff notation: e.g. `M3*10+6`, `M2.5×8+4`
  const standoff =
    /(?<![A-Za-z0-9])(M(?:1\.4|1\.6|2\.5|10|12|[234568]))\s*[*×x]\s*(\d+(?:\.\d+)?)\s*\+\s*(\d+(?:\.\d+)?)(?![A-Za-z0-9.]|\s*[°度])/i.exec(text);
  if (standoff) {
    const thread = standoff[1]!.toUpperCase();
    const bodyLen = Number(standoff[2]);
    const studLen = Number(standoff[3]);
    pushParam(params, 'thread_spec', thread, null, '', 0.98);
    if (Number.isFinite(bodyLen)) pushParam(params, 'length_mm', `${bodyLen}mm`, bodyLen, 'mm', 0.98);
    if (Number.isFinite(studLen)) pushParam(params, 'standoff_stud_mm', `${studLen}mm`, studLen, 'mm', 0.96);
  } else {
    const threadLen = THREAD_LENGTH.exec(text);
    if (threadLen) {
      const thread = threadLen[1]!.toUpperCase();
      const len = Number(threadLen[2]);
      pushParam(params, 'thread_spec', thread, null, '', 0.98);
      if (Number.isFinite(len)) pushParam(params, 'length_mm', `${len}mm`, len, 'mm', 0.98);
    } else {
      const threadOnly = /(?<![A-Za-z0-9])(M(?:1\.4|1\.6|2\.5|10|12|[234568]))(?![A-Za-z0-9.])/i.exec(text);
      if (threadOnly) {
        pushParam(params, 'thread_spec', threadOnly[1]!.toUpperCase(), null, '', 0.96);
      }
    }
  }

  const stainless = stainlessMaterial(text);
  if (stainless) pushParam(params, 'material', stainless, null, '', 0.96);
  else if (/黄铜|铜柱/i.test(text)) pushParam(params, 'material', '黄铜', null, '', 0.95);
  else if (/尼龙|PA66/i.test(text)) pushParam(params, 'material', '尼龙', null, '', 0.95);
  else if (/铝合金|6061|7075/i.test(text)) pushParam(params, 'material', '铝合金', null, '', 0.94);
  else if (/发黑/i.test(text)) pushParam(params, 'material', '碳钢发黑', null, '', 0.93);
  else if (/镀锌/i.test(text)) pushParam(params, 'material', '碳钢镀锌', null, '', 0.93);
  else if (/碳钢/i.test(text)) pushParam(params, 'material', '碳钢', null, '', 0.93);

  if (/梅花|torx/i.test(text)) pushParam(params, 'head_type', text.includes('沉头') ? '沉头梅花' : '盘头梅花', null, '', 0.95);
  else if (/沉头/i.test(text)) pushParam(params, 'head_type', '沉头十字', null, '', 0.95);
  else if (/内六角/i.test(text)) pushParam(params, 'head_type', '内六角圆柱头', null, '', 0.95);
  else if (/盘头/i.test(text)) pushParam(params, 'head_type', '盘头十字', null, '', 0.95);
  else if (/垫圈|平垫|弹垫|垫片/i.test(text)) pushParam(params, 'head_type', '垫圈', null, '', 0.95);
  else if (/铜柱|螺柱|螺母/i.test(text) || standoff) pushParam(params, 'head_type', '铜柱/螺母', null, '', 0.95);
}

export function parseNonElectronicParams(
  text: string,
  category: ParamCategoryCode,
  params: ParsedPartParam[],
): void {
  // Material extraction
  if (category === 'enclosure_machined') {
    const stainless = stainlessMaterial(text);
    if (stainless) pushParam(params, 'material', stainless, null, '', 0.96);
    else if (/7075/i.test(text)) pushParam(params, 'material', '7075 铝合金', null, '', 0.96);
    else if (/6061|铝合金/i.test(text)) pushParam(params, 'material', '6061 铝合金', null, '', 0.95);
    else if (/黄铜/i.test(text)) pushParam(params, 'material', '黄铜 H59', null, '', 0.95);
  } else if (category === 'molded_plastic') {
    if (/PC\s*\+\s*ABS/i.test(text)) pushParam(params, 'material', 'PC+ABS', null, '', 0.96);
    else if (/硅胶|LSR/i.test(text)) pushParam(params, 'material', '硅胶/LSR', null, '', 0.96);
    else if (/TPU/i.test(text)) pushParam(params, 'material', 'TPU 护套', null, '', 0.95);
    else if (/POM/i.test(text)) pushParam(params, 'material', 'POM 赛钢', null, '', 0.95);
    else if (/PA66/i.test(text)) pushParam(params, 'material', 'PA66+GF30', null, '', 0.95);
    else if (/泡棉/i.test(text)) pushParam(params, 'material', '泡棉', null, '', 0.94);
  } else if (category === 'packaging_aux') {
    if (/标签|铭牌|贴纸|条码|标贴/i.test(text)) pushParam(params, 'aux_type', '标签/铭牌', null, '', 0.96);
    else if (/珍珠棉|\bEPE\b/i.test(text)) pushParam(params, 'aux_type', '珍珠棉/EPE', null, '', 0.96);
    else if (/\bEVA\b/i.test(text)) pushParam(params, 'aux_type', 'EVA 内衬', null, '', 0.96);
    else if (/安全箱|仪器箱/i.test(text)) pushParam(params, 'aux_type', '仪器安全箱', null, '', 0.96);
    else if (/纸箱|彩盒/i.test(text)) pushParam(params, 'aux_type', '彩盒/纸箱', null, '', 0.96);
    else if (/防静电袋/i.test(text)) pushParam(params, 'aux_type', '防静电袋', null, '', 0.96);
    else if (/导热垫|硅脂/i.test(text)) pushParam(params, 'aux_type', '导热垫片/硅脂', null, '', 0.96);
    if (/泡棉/i.test(text)) pushParam(params, 'material', '泡棉', null, '', 0.94);
    else if (/硅胶/i.test(text)) pushParam(params, 'material', '硅胶/LSR', null, '', 0.94);
  }

  // Surface finish
  if (/黑(?:色)?阳极氧化|氧化黑/i.test(text)) pushParam(params, 'surface_finish', '黑色阳极氧化', null, '', 0.96);
  else if (/喷砂.{0,4}氧化|硬质氧化/i.test(text)) pushParam(params, 'surface_finish', '喷砂硬质氧化', null, '', 0.96);
  else if (/阳极氧化/i.test(text)) pushParam(params, 'surface_finish', '本色阳极氧化', null, '', 0.96);
  else if (/喷砂/i.test(text)) pushParam(params, 'surface_finish', '喷砂', null, '', 0.95);
  else if (/电泳/i.test(text)) pushParam(params, 'surface_finish', '电泳', null, '', 0.95);
  else if (/镀镍/i.test(text)) pushParam(params, 'surface_finish', '化学镀镍', null, '', 0.96);

  // Dimensions: L*W*H or L*W (mm)
  const dim3 =
    /(?<![A-Za-z0-9.])(\d+(?:\.\d+)?)\s*[*×x]\s*(\d+(?:\.\d+)?)(?:\s*[*×x]\s*(\d+(?:\.\d+)?))?\s*(mm)?(?![A-Za-z0-9])/i.exec(text);
  if (dim3) {
    const parts = [dim3[1]!, dim3[2]!, dim3[3]].filter(Boolean);
    const l = Number(dim3[1]);
    pushParam(params, 'dimensions_mm', `${parts.join('×')}mm`, null, 'mm', 0.95);
    if (Number.isFinite(l)) pushParam(params, 'length_mm', `${l}mm`, l, 'mm', 0.95);
  }

  // Diameter: Φxx / φxx / Øxx (mm)
  const dia = /[ΦφØ]\s*(\d+(?:\.\d+)?)\s*(?:mm)?(?![A-Za-z0-9])/i.exec(text);
  if (dia) {
    const val = Number(dia[1]);
    if (Number.isFinite(val)) {
      pushParam(params, 'diameter_mm', `Φ${val}mm`, val, 'mm', 0.96);
    }
  }
}
