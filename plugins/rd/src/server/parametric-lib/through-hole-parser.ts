import type { ParsedPartParam } from '../../shared/parametric-lib/index';
import type { DecodedMpnResult } from './mpn-decoders';
import { formatSiValue, parseSiValue } from './si-unit-parser';

const TH_RESISTOR_RE =
  /(?:直插|插件|色环|碳膜|金属膜|水泥).{0,6}电阻|电阻.{0,6}(?:直插|插件|色环|碳膜|金属膜|水泥)/;
const CBB_SERIES_RE = /(?<![A-Za-z0-9])CBB(?:21|22|81)(?![A-Za-z0-9])/i;
const CBB_GENERIC_RE = /(?<![A-Za-z0-9])CBB\d*(?![A-Za-z0-9])/i;
const SAFETY_CAP_RE = /安规.{0,6}电容|安规\s*[XY][12]|(?<![A-Za-z0-9])(?:X2|Y1|Y2)(?:安规)?电容/i;
const FILM_POLY_CAP_RE = /(?:薄膜|涤纶).{0,6}电容/;
const TH_GENERIC_CAP_RE = /(?:直插|插件).{0,6}电容|电容.{0,6}(?:直插|插件)/;
const SMD_CAP_OR_ELEC_RE = /贴片电容|mlcc|电解电容|铝电解|固态电容|钽电容|超级电容/i;

const EIA_CAP_CODE_RE = /(?<![A-Za-z0-9.])([1-9]\d[0-6])([FGJKM])?(?![A-Za-z0-9.%])/i;
const EIA_CAP_TOL_PCT: Readonly<Record<string, number>> = {
  F: 1,
  G: 2,
  J: 5,
  K: 10,
  M: 20,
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

export function isThroughHolePassive(text: string, decoded: DecodedMpnResult | null): boolean {
  if (decoded?.category === 'capacitor_mlcc' || decoded?.category === 'resistor_smd') {
    return false;
  }
  if (!/贴片电阻/.test(text) && TH_RESISTOR_RE.test(text)) {
    return true;
  }
  if (SMD_CAP_OR_ELEC_RE.test(text)) {
    return false;
  }
  if (CBB_SERIES_RE.test(text)) return true;
  if (CBB_GENERIC_RE.test(text) && /电容|薄膜/.test(text)) return true;
  if (SAFETY_CAP_RE.test(text)) return true;
  if (FILM_POLY_CAP_RE.test(text)) return true;
  if (TH_GENERIC_CAP_RE.test(text)) return true;
  return false;
}

function detectThroughHoleSubtype(text: string): { label: string; isResistor: boolean; confidence: number } {
  if (!/贴片电阻/.test(text) && TH_RESISTOR_RE.test(text)) {
    return { label: '直插电阻', isResistor: true, confidence: 0.95 };
  }
  if (SAFETY_CAP_RE.test(text)) {
    return { label: '安规X/Y电容', isResistor: false, confidence: 0.95 };
  }
  if (CBB_SERIES_RE.test(text) || (CBB_GENERIC_RE.test(text) && /电容|薄膜/.test(text)) || FILM_POLY_CAP_RE.test(text)) {
    return { label: 'CBB薄膜电容', isResistor: false, confidence: 0.95 };
  }
  if (/瓷片|陶瓷/.test(text)) {
    return { label: '直插瓷片电容', isResistor: false, confidence: 0.94 };
  }
  return { label: '其他直插阻容', isResistor: false, confidence: 0.9 };
}

export function parseThroughHolePassive(text: string, params: ParsedPartParam[]): void {
  const subtype = detectThroughHoleSubtype(text);
  pushParam(params, 'component_subtype', subtype.label, null, '', subtype.confidence);

  if (subtype.isResistor) {
    const resExplicit =
      /(?<![A-Za-z0-9.])(\d+(?:\.\d+)?\s*(?:[kKmM]?[ΩΩω]|[kKmM]?ohm|[kKmM]R|R|[kKM])|(?:\d{1,3}[RrKkMm]\d{1,3}))(?![A-Za-z0-9ΩΩω%])/.exec(
        text,
      );
    if (resExplicit) {
      const parsed = parseSiValue(resExplicit[1]!, 'Ω');
      if (parsed) {
        pushParam(params, 'nominal_value', parsed.normalized_display, null, '', 0.95);
      }
    }
  } else {
    const capMatch = /(\d+(?:\.\d+)?\s*(?:pF|nF|uF|μF|µF|mF))/i.exec(text);
    if (capMatch) {
      const parsed = parseSiValue(capMatch[1]!, 'F');
      if (parsed) {
        pushParam(params, 'nominal_value', parsed.normalized_display, null, '', 0.96);
      }
    } else {
      const eia = EIA_CAP_CODE_RE.exec(text);
      if (eia) {
        const pf = Number(eia[1]!.slice(0, 2)) * 10 ** Number(eia[1]![2]);
        const farads = Number((pf * 1e-12).toPrecision(12));
        if (Number.isFinite(farads) && farads > 0) {
          pushParam(params, 'nominal_value', formatSiValue(farads, 'F'), null, '', 0.94);
        }
        const tolPct = eia[2] ? EIA_CAP_TOL_PCT[eia[2].toUpperCase()] : undefined;
        if (tolPct !== undefined) {
          pushParam(params, 'tolerance_pct', `±${tolPct}%`, tolPct, '%', 0.93);
        }
      }
    }
  }

  const tolExplicit = /(?<![A-Za-z0-9.])(±?\s*\d+(?:\.\d+)?\s*%)/.exec(text);
  if (tolExplicit) {
    const parsed = parseSiValue(tolExplicit[1]!, '%');
    if (parsed) {
      pushParam(params, 'tolerance_pct', `±${parsed.numeric_base_value}%`, parsed.numeric_base_value, '%', 0.95);
    }
  }

  const voltMatch = /(?<![A-Za-z0-9.])(\d+(?:\.\d+)?\s*(?:kV|V))(?:\s*(?:AC|DC))?(?![A-Za-z0-9])/i.exec(text);
  if (voltMatch) {
    const parsed = parseSiValue(voltMatch[1]!, 'V');
    if (parsed) {
      pushParam(params, 'voltage_v', parsed.normalized_display, parsed.numeric_base_value, 'V', 0.96);
    }
  }

  const wattExplicit = /(?<![A-Za-z0-9.])(\d+\/\d+\s*W|\d+(?:\.\d+)?\s*m?W)(?![A-Za-z0-9])/i.exec(text);
  if (wattExplicit) {
    const parsed = parseSiValue(wattExplicit[1]!, 'W');
    if (parsed) {
      pushParam(params, 'power_w', parsed.normalized_display, parsed.numeric_base_value, 'W', 0.95);
    }
  }
}
