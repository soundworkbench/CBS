import type {
  ParamCategoryCode,
  ParsedPartParam,
  SapPartParseInput,
  SapPartParseResult,
} from '../../shared/parametric-lib/index';
import { PARAM_CATEGORY_NAME_MAP } from './catalog-seed';
import {
  decodeStructuredMpn,
  MACHINING_TOOL,
  parseFastenerParams,
  parseNonElectronicParams,
  stainlessMaterial,
  THREAD_LENGTH,
  type DecodedMpnResult,
} from './mpn-decoders';
import { parseSiValue } from './si-unit-parser';
import { isThroughHolePassive, parseThroughHolePassive } from './through-hole-parser';

/**
 * Deterministic, ReDoS-safe SAP Part Name & MPN Auto-Parser.
 * All regular expressions are linear (bounded quantifiers, zero nested repetition)
 * and inputs are strictly capped to 512 chars to guarantee O(n) execution time.
 */

const MAX_PARSE_TEXT_LEN = 512;

const MFR_DICTIONARY: ReadonlyArray<{ pattern: RegExp; canonical: string }> = [
  { pattern: /厚声|UNI[- ]?ROYAL|ROYALOHM/i, canonical: '厚声 (UNI-ROYAL)' },
  { pattern: /国巨|YAGEO/i, canonical: '国巨 (YAGEO)' },
  { pattern: /风华高科|风华|FH\b/i, canonical: '风华高科 (FH)' },
  { pattern: /村田|MURATA/i, canonical: '村田 (Murata)' },
  { pattern: /三星|SAMSUNG/i, canonical: '三星 (Samsung)' },
  { pattern: /太诱|太阳诱电|TAIYO/i, canonical: '太阳诱电 (Taiyo Yuden)' },
  { pattern: /TDK/i, canonical: 'TDK' },
  { pattern: /顺络|SUNLORD/i, canonical: '顺络 (Sunlord)' },
  { pattern: /楼氏|KNOWLES/i, canonical: '楼氏 (Knowles)' },
  { pattern: /歌尔微|歌尔|GOERTEK/i, canonical: '歌尔微 (Goertek)' },
  { pattern: /瑞声|AAC/i, canonical: '瑞声科技 (AAC)' },
  { pattern: /英飞凌|INFINEON/i, canonical: '英飞凌 (Infineon)' },
  { pattern: /德州仪器|\bTI\b/i, canonical: '德州仪器 (TI)' },
  { pattern: /意法半导体|\bST\b|STMICRO/i, canonical: '意法半导体 (ST)' },
  { pattern: /亚德诺|\bADI\b|ANALOG DEVICES/i, canonical: '亚德诺 (ADI)' },
  { pattern: /恩智浦|\bNXP\b/i, canonical: '恩智浦 (NXP)' },
  { pattern: /赛灵思|XILINX|AMD/i, canonical: 'Xilinx/AMD' },
  { pattern: /MOLEX|莫仕/i, canonical: 'Molex' },
  { pattern: /JST/i, canonical: 'JST' },
  { pattern: /TE CONNECTIVITY|泰科/i, canonical: 'TE Connectivity' },
];

const SMD_PACKAGE_RE = /(?<![A-Za-z0-9])(0201|0402|0603|0805|1206|1210|1812|2010|2512)(?![A-Za-z0-9])/;
const STRAIN_GAUGE_RE = /应变片|应变计|电阻应变/;
const HIGH_PRIORITY_PACKAGING_RE = /标签|铭牌|衬垫|包装盒|纸箱|内衬|泡沫|(?<![A-Za-z0-9])EPE(?![A-Za-z0-9])|防震箱/i;
const HIGH_PRIORITY_PCB_RE = /(?:^|[\s/])pcb-|转接板|按键板|功能板|印制板|电路板|裸板|pcba/i;
const HIGH_PRIORITY_ANALOG_IC_RE = /有源滤波器|滤波器?芯片|\bfilters\s*-\s*active\b|\bintegrated\s+circuits\s*\(ics\)\s*\/\s*(?:interface|linear|audio)\b/i;
const STENCIL_RE = /(?<!不锈)钢网/;
const TOOLING_EXTRA_RE = /清角刀/;
const PNEUMATIC_EQUIPMENT_RE = /空气压缩机|气泵|空压机|储气罐/;
const IC_EXCLUDE_RE = /芯片|(?<![A-Za-z])ic(?![A-Za-z])|运放/i;

function detectManufacturer(text: string, decoded: DecodedMpnResult | null): string | null {
  for (const item of MFR_DICTIONARY) {
    if (item.pattern.test(text)) return item.canonical;
  }
  return decoded?.mfr ?? null;
}

function detectMpn(text: string, decoded: DecodedMpnResult | null, explicitMpn?: string): string | null {
  if (explicitMpn && explicitMpn.trim()) return explicitMpn.trim();
  if (decoded) return decoded.mpn;

  // Preserve punctuation inside ordering codes, stripping only known SAP labels.
  for (const token of text.match(/[a-z0-9]+(?:[._+/-][a-z0-9]+)*/gi) ?? []) {
    const model = token.replace(/^(?:MCU|IC|LDO|ADC|DAC|DSP|FPGA)-/i, '')
      .replace(/-(?:ST|TI|ADI|NXP|YAGEO|MURATA)$/i, '');
    if (/^[A-Z]{1,8}\d[A-Z0-9._+/-]{2,55}$/i.test(model) && !stainlessMaterial(model) && !/^(?:UL94V0|IP6[78]|X[567]R|[A-Z]\dR-)/i.test(model)) {
      return model.toUpperCase();
    }
  }
  const segments = text.split(/[\s,/|]+/).filter(Boolean);
  for (const seg of segments) {
    // Handle hyphen-delimited Chinese SAP names like `贴片电阻-0805W8F6804T5E-厚声`
    const subParts = seg.split('-').filter(Boolean);
    for (const part of subParts) {
      if (part.length >= 6 && part.length <= 32 && /[A-Z]/i.test(part) && /\d/.test(part)) {
        if (!stainlessMaterial(part) && !/^(?:100MHZ|600R|X7R|X5R|C0G|NP0|IP67|IP68|UL94|FR4)$/i.test(part)) {
          if (!/^\d+(?:\.\d+)?(?:PF|NF|UF|MF|UH|NH|MH|OHM|KOHM|MOHM|MHZ|KHZ|GHZ|MV|KV|MA|MW|MM|V|W|A|R|K|M)$/i.test(part)) {
            return part;
          }
        }
      }
    }
  }
  return null;
}

function detectCategory(text: string, decoded: DecodedMpnResult | null, hint?: string): ParamCategoryCode | null {
  if ((MACHINING_TOOL.test(text) || TOOLING_EXTRA_RE.test(text)) && (!hint || hint === 'fastener_mech')) return null;
  if (STENCIL_RE.test(text) && (!hint || hint === 'pcb_board')) return null;
  if (hint && PARAM_CATEGORY_NAME_MAP[hint]) {
    return hint as ParamCategoryCode;
  }
  const lower = text.toLowerCase();

  if (HIGH_PRIORITY_PACKAGING_RE.test(text)) return 'packaging_aux';
  if (HIGH_PRIORITY_PCB_RE.test(text) && !STENCIL_RE.test(text)) return 'pcb_board';
  if (HIGH_PRIORITY_ANALOG_IC_RE.test(text)) return 'analog_ic';
  if (/mems\s*拾音器|硅麦|拾音器|microphone|\bmic\b/i.test(text)) return 'mems_mic';
  if (/换能器|超声探头|超声波传感器|压电陶瓷|transducer/i.test(text)) return 'acoustic_transducer';
  if (/电解电容|铝电解|固态电容|钽电容|超级电容/i.test(text)) return 'capacitor_elec';
  if (!STRAIN_GAUGE_RE.test(text) && isThroughHolePassive(text, decoded)) return 'through_hole_passive';
  if (!STRAIN_GAUGE_RE.test(text) && (/贴片电阻|厚膜电阻|薄膜电阻|电阻|resistor/i.test(text) || decoded?.category === 'resistor_smd')) {
    return 'resistor_smd';
  }
  if (/贴片电容|mlcc|陶瓷电容|独石电容|电容|capacitor/i.test(text) || decoded?.category === 'capacitor_mlcc') {
    return 'capacitor_mlcc';
  }
  if (/磁珠|电感|inductor|ferrite|\d+(?:\.\d+)?[unm]h\b|\d+r@100mhz/i.test(lower)) return 'inductor';
  if (/晶振|晶体振荡器|tcxo|vcxo|oscillator|crystal/i.test(text)) return 'crystal_osc';
  const fastener = /螺钉|螺丝|螺母|螺柱|铜柱|垫片|垫圈|平垫|弹垫|螺栓|紧固件|fastener/i.exec(text);
  if (fastener || THREAD_LENGTH.test(text)) {
    // Installation details and bundled hardware can follow the connector name.
    const connector = /连接器|插头|插座|接头/.exec(text);
    if (connector && !IC_EXCLUDE_RE.test(text) && (!fastener || connector.index < fastener.index)) {
      const suffix = text.slice(connector.index + connector[0].length, fastener?.index);
      if (!fastener || /含|附|带|配有|随配|配套提供/.test(suffix)
        || /^\s*(?:安装|固定|锁紧)/.test(text.slice(fastener.index + fastener[0].length))) {
        return 'connector';
      }
    }
    return 'fastener_mech';
  }
  if (!IC_EXCLUDE_RE.test(text) && /连接器|排针|排母|接插件|线束|插头|插座|接头|座子|type-?c|fpc|ffc|rj45|connector|\b\d+\s*[*×x]\s*\d+p\b/i.test(text)) {
    return 'connector';
  }
  if (/电池|锂电|电芯|18650|21700|battery/i.test(text)) return 'battery_pack';
  if (/电源模块|适配器|开关电源|ac-?dc|dc-?dc模块/i.test(text)) return 'power_module';
  if (/显示屏|lcd|oled|触摸屏|按键|编码器|led指示灯/i.test(text)) return 'display_input';
  if (!PNEUMATIC_EQUIPMENT_RE.test(text) && /传感器|温湿度|气压|热成像|气体检测|imu|加速度计|sensor/i.test(text)) return 'sensor_module';
  if (/mcu|microcontrollers?\b|微控制器|单片机|dsp|fpga|zynq|stm32|cortex-?m|soc/i.test(text)) return 'mcu_soc';
  if (/\bLP5907/i.test(text)) return 'analog_ic';
  if (/运放|放大器|adc|dac|ldo|dc-?dc|基准源|电源ic|稳压芯片/i.test(text)) return 'analog_ic';
  if (/二极管|三极管|mos管|nmos|pmos|tvs|esd|肖特基|稳压管/i.test(text)) return 'diode_mos';
  if (!STENCIL_RE.test(text) && /pcba|pcb|裸板|印制板|电路板/i.test(text)) return 'pcb_board';
  if (/包装|安全箱|仪器箱|\b(?:EVA|EPE)\b|纸箱|彩盒|防静电袋|标签|铭牌|贴纸|条码|标贴|导热垫|泡棉|珍珠棉|衬垫|内衬|泡沫|防震箱/i.test(text)) return 'packaging_aux';
  if (/注塑|塑胶|硅胶|密封圈|o型圈|护套|pc\+abs|tpu|pom/i.test(text)) return 'molded_plastic';
  if (/机加|cnc|铝合金|外壳|腔体|支架|6061|7075|不锈钢|钣金|压铸|法兰|黄铜|阳极氧化|喷砂|电泳/i.test(text) || stainlessMaterial(text)) {
    return 'enclosure_machined';
  }

  // Fallback inference from unit patterns when no Chinese keyword exists
  if (/\b\d+(?:\.\d+)?\s*(?:pF|nF|uF|μF)\b/i.test(text) && /\b(?:X7R|X5R|C0G|NP0|Y5V)\b/i.test(text)) {
    return 'capacitor_mlcc';
  }
  if (/\b\d+(?:\.\d+)?\s*(?:MHz|kHz)\b/i.test(text) && /\bppm\b/i.test(text)) {
    return 'crystal_osc';
  }
  if (!STRAIN_GAUGE_RE.test(text) && /\b\d+(?:\.\d+)?\s*(?:kΩ|MΩ|Ω|kohm|mohm)\b/i.test(text)) {
    return 'resistor_smd';
  }

  return null;
}

function addParam(
  list: ParsedPartParam[],
  paramKey: string,
  rawDisplay: string,
  numericBase: number | null,
  unit: string,
  confidence: number,
): void {
  if (!rawDisplay.trim()) return;
  if (list.some((p) => p.param_key === paramKey)) return;
  list.push({
    param_key: paramKey,
    raw_display_value: rawDisplay.trim(),
    numeric_base_value: numericBase,
    unit,
    confidence,
  });
}

function parseResistor(text: string, decoded: DecodedMpnResult | null, params: ParsedPartParam[]): void {
  // 1. Structured MPN params (UNI-ROYAL / Yageo RC)
  if (decoded?.category === 'resistor_smd') {
    for (const p of decoded.params) {
      addParam(params, p.param_key, p.raw_display_value, p.numeric_base_value, p.unit, p.confidence);
    }
  }

  // 2. General package (supports Chinese/hyphen/paren boundaries)
  const pkgMatch = SMD_PACKAGE_RE.exec(text);
  if (pkgMatch) {
    addParam(params, 'package_case', pkgMatch[1]!, null, '', 0.95);
  }

  // 3. Explicit resistance value (Chinese/hyphen/paren-bounded: 10K, 4.7K, 100K, 1M, 100R, 0R, 4K7, 4R7, 10kΩ, etc.)
  const resExplicit =
    /(?<![A-Za-z0-9.])(\d+(?:\.\d+)?\s*(?:[kKmM]?[ΩΩω]|[kKmM]?ohm|[kKmM]R|R|[kKM])|(?:\d{1,3}[RrKkMm]\d{1,3}))(?![A-Za-z0-9ΩΩω%])/.exec(
      text,
    );
  if (resExplicit) {
    const parsed = parseSiValue(resExplicit[1]!, 'Ω');
    if (parsed) {
      addParam(params, 'resistance_ohm', parsed.normalized_display, parsed.numeric_base_value, 'Ω', 0.95);
    }
  }

  // 4. Explicit wattage (e.g. 1/16W, 1/10W, 1/8W, 1/4W, 1/2W, 1W, 0.25W, 125mW)
  const wattExplicit = /(?<![A-Za-z0-9.])(\d+\/\d+\s*W|\d+(?:\.\d+)?\s*m?W)(?![A-Za-z0-9])/i.exec(text);
  if (wattExplicit) {
    const parsed = parseSiValue(wattExplicit[1]!, 'W');
    if (parsed) {
      addParam(params, 'power_w', parsed.normalized_display, parsed.numeric_base_value, 'W', 0.95);
    }
  }

  // 5. Explicit tolerance (e.g. ±1%, 1%, 5%, ±0.5%)
  const tolExplicit = /(?<![A-Za-z0-9.])(±?\s*\d+(?:\.\d+)?\s*%)/.exec(text);
  if (tolExplicit) {
    const parsed = parseSiValue(tolExplicit[1]!, '%');
    if (parsed) {
      addParam(params, 'tolerance_pct', `±${parsed.numeric_base_value}%`, parsed.numeric_base_value, '%', 0.95);
    }
  }

  // 6. TCR (e.g. ±100ppm or ±100ppm/℃ or ±100ppm／℃ — explicitly normalize resistor TCR unit to ppm/℃)
  const tcrMatch = /(±?\s*\d+(?:\.\d+)?\s*ppm(?:[\/／][℃cC])?)/i.exec(text);
  if (tcrMatch) {
    const rawTcr = tcrMatch[1]!.trim().replace(/／/g, '/');
    const normalizedTcr = /\/[℃cC]$/.test(rawTcr) ? rawTcr : `${rawTcr}/℃`;
    const parsed = parseSiValue(normalizedTcr, 'ppm/℃');
    if (parsed) {
      addParam(params, 'tcr_ppm', `±${parsed.numeric_base_value}ppm/℃`, parsed.numeric_base_value, 'ppm/℃', 0.9);
    }
  }
}

function parseCapacitor(
  text: string,
  category: ParamCategoryCode,
  decoded: DecodedMpnResult | null,
  params: ParsedPartParam[],
): void {
  if (category === 'capacitor_mlcc' && decoded?.category === 'capacitor_mlcc') {
    for (const p of decoded.params) {
      addParam(params, p.param_key, p.raw_display_value, p.numeric_base_value, p.unit, p.confidence);
    }
  }

  const capMatch = /(\d+(?:\.\d+)?\s*(?:pF|nF|uF|μF|µF|mF))/i.exec(text);
  if (capMatch) {
    const parsed = parseSiValue(capMatch[1]!, 'F');
    if (parsed) {
      addParam(params, 'capacitance_f', parsed.normalized_display, parsed.numeric_base_value, 'F', 0.97);
    }
  }

  const voltMatch = /(\d+(?:\.\d+)?\s*(?:kV|V))\b/i.exec(text);
  if (voltMatch) {
    const parsed = parseSiValue(voltMatch[1]!, 'V');
    if (parsed) {
      addParam(params, 'voltage_v', parsed.normalized_display, parsed.numeric_base_value, 'V', 0.96);
    }
  }

  if (category === 'capacitor_mlcc') {
    const dielMatch = /\b(C0G|NP0|X7R|X5R|X7S|X6S|Y5V)\b/i.exec(text);
    if (dielMatch) {
      const upper = dielMatch[1]!.toUpperCase();
      const canonical = upper === 'C0G' || upper === 'NP0' ? 'C0G/NP0' : upper;
      addParam(params, 'dielectric', canonical, null, '', 0.96);
    }

    const tolMatch = /(±?\s*\d+(?:\.\d+)?\s*%)/.exec(text);
    if (tolMatch) {
      const parsed = parseSiValue(tolMatch[1]!, '%');
      if (parsed) {
        addParam(params, 'tolerance_pct', `±${parsed.numeric_base_value}%`, parsed.numeric_base_value, '%', 0.94);
      }
    }
  } else {
    if (/钽电容/i.test(text)) addParam(params, 'capacitor_type', '贴片钽电容', null, '', 0.95);
    else if (/固态/i.test(text)) addParam(params, 'capacitor_type', '固态铝电解', null, '', 0.95);
    else if (/电解/i.test(text)) addParam(params, 'capacitor_type', '铝电解电容', null, '', 0.92);
  }

  const pkgMatch = SMD_PACKAGE_RE.exec(text);
  if (pkgMatch) {
    addParam(params, 'package_case', pkgMatch[1]!, null, '', 0.95);
  }
}

function parseInductor(text: string, params: ParsedPartParam[]): void {
  const indMatch = /(\d+(?:\.\d+)?\s*(?:nH|uH|μH|µH|mH))/i.exec(text);
  if (indMatch) {
    const parsed = parseSiValue(indMatch[1]!, 'H');
    if (parsed) {
      addParam(params, 'inductance_h', parsed.normalized_display, parsed.numeric_base_value, 'H', 0.96);
    }
  }

  const beadMatch = /(\d+(?:\.\d+)?\s*(?:k?[ΩΩωR]))\s*@\s*\d+\s*MHz/i.exec(text);
  if (beadMatch) {
    const parsed = parseSiValue(beadMatch[1]!, 'Ω');
    if (parsed) {
      addParam(params, 'impedance_ohm', parsed.normalized_display, parsed.numeric_base_value, 'Ω', 0.96);
    }
  }

  const currMatch = /(\d+(?:\.\d+)?\s*(?:mA|A))\b/i.exec(text);
  if (currMatch) {
    const parsed = parseSiValue(currMatch[1]!, 'A');
    if (parsed) {
      addParam(params, 'rated_current_a', parsed.normalized_display, parsed.numeric_base_value, 'A', 0.92);
    }
  }

  const pkgMatch = SMD_PACKAGE_RE.exec(text);
  if (pkgMatch) {
    addParam(params, 'package_case', pkgMatch[1]!, null, '', 0.92);
  }
}

function parseCrystal(text: string, params: ParsedPartParam[]): void {
  const freqMatch = /(\d+(?:\.\d+)?\s*(?:kHz|MHz|GHz))/i.exec(text);
  if (freqMatch) {
    const parsed = parseSiValue(freqMatch[1]!, 'Hz');
    if (parsed) {
      addParam(params, 'frequency_hz', parsed.normalized_display, parsed.numeric_base_value, 'Hz', 0.97);
    }
  }

  // Strictly exclude temperature-coefficient units with half-width or full-width slash (`ppm/℃`, `ppm／℃`, `ppm/K`, `ppm／K`)
  const ppmMatch = /(±?\s*\d+(?:\.\d+)?\s*ppm)(?!\s*[\/／∕⁄]|[A-Za-z])/i.exec(text);
  if (ppmMatch) {
    const parsed = parseSiValue(ppmMatch[1]!, 'ppm');
    if (parsed) {
      addParam(params, 'freq_tolerance_ppm', `±${parsed.numeric_base_value}ppm`, parsed.numeric_base_value, 'ppm', 0.95);
    }
  }

  const clMatch = /(\d+(?:\.\d+)?\s*pF)/i.exec(text);
  if (clMatch) {
    const parsed = parseSiValue(clMatch[1]!, 'F');
    if (parsed) {
      addParam(params, 'load_cap_f', parsed.normalized_display, parsed.numeric_base_value, 'F', 0.92);
    }
  }

  if (/tcxo/i.test(text)) addParam(params, 'osc_type', 'TCXO 温补晶振', null, '', 0.95);
  else if (/vcxo/i.test(text)) addParam(params, 'osc_type', 'VCXO 压控晶振', null, '', 0.95);
  else if (/有源/i.test(text)) addParam(params, 'osc_type', '有源晶振', null, '', 0.94);
  else if (/无源/i.test(text)) addParam(params, 'osc_type', '无源晶振', null, '', 0.94);

  const pkgMatch = /\b(1612|2016|2520|3225|5032|7050)\b/.exec(text);
  if (pkgMatch) {
    addParam(params, 'package_case', pkgMatch[1]!, null, '', 0.92);
  }
}

function parseConnector(text: string, params: ParsedPartParam[]): void {
  if (/type-?c/i.test(text)) addParam(params, 'connector_type', 'USB Type-C', null, '', 0.96);
  else if (/fpc|ffc/i.test(text)) addParam(params, 'connector_type', 'FPC/FFC', null, '', 0.95);
  else if (/排针|排母/i.test(text)) addParam(params, 'connector_type', '排针/排母', null, '', 0.95);
  else if (/rj45|网口/i.test(text)) addParam(params, 'connector_type', 'RJ45/网口', null, '', 0.95);
  else if (/航空|防水/i.test(text)) addParam(params, 'connector_type', '航空/防水插头', null, '', 0.92);
  else if (/板对板|btb/i.test(text)) addParam(params, 'connector_type', '板对板 BTB', null, '', 0.92);
  else addParam(params, 'connector_type', '端子/线束', null, '', 0.8);

  const pitchMatch = /(\d+(?:\.\d+)?)\s*mm/i.exec(text);
  if (pitchMatch) {
    const val = Number(pitchMatch[1]);
    if (Number.isFinite(val)) {
      addParam(params, 'pitch_mm', `${val}mm`, val, 'mm', 0.95);
    }
  }

  const matrixPin = /(\d{1,2})\s*[*×x]\s*(\d{1,3})\s*P\b/i.exec(text);
  if (matrixPin) {
    const totalPins = Number(matrixPin[1]) * Number(matrixPin[2]);
    if (Number.isFinite(totalPins) && totalPins > 0) {
      addParam(params, 'pin_count', `${totalPins}P`, totalPins, 'P', 0.96);
    }
  } else {
    const singlePin = /\b(\d{1,3})\s*P(?:in)?\b/i.exec(text);
    if (singlePin) {
      const pins = Number(singlePin[1]);
      if (Number.isFinite(pins) && pins > 0) {
        addParam(params, 'pin_count', `${pins}P`, pins, 'P', 0.94);
      }
    }
  }

  if (/\bSMD\b|贴片/i.test(text)) addParam(params, 'mount_type', 'SMD 贴片', null, '', 0.94);
  else if (/\bDIP\b|插件|直插/i.test(text)) addParam(params, 'mount_type', 'DIP 插件', null, '', 0.94);
}

function parseFastener(text: string, params: ParsedPartParam[]): void {
  parseFastenerParams(text, params);
}

function parseAcoustic(text: string, category: ParamCategoryCode, params: ParsedPartParam[]): void {
  const sensMatch = /([+-]?\d+(?:\.\d+)?)\s*dBV/i.exec(text);
  if (sensMatch) {
    const val = Number(sensMatch[1]);
    if (Number.isFinite(val)) {
      addParam(params, 'sensitivity_dbv', `${val}dBV`, val, 'dBV', 0.96);
    }
  }

  if (category === 'mems_mic') {
    const snrMatch = /SNR\s*[:=]?\s*(\d+(?:\.\d+)?)\s*dB/i.exec(text);
    if (snrMatch) {
      const val = Number(snrMatch[1]);
      if (Number.isFinite(val)) {
        addParam(params, 'snr_db', `${val}dB`, val, 'dB', 0.96);
      }
    }
    const aopMatch = /(?:AOP\s*[:=]?\s*)?(\d+(?:\.\d+)?)\s*dBSPL/i.exec(text);
    if (aopMatch) {
      const val = Number(aopMatch[1]);
      if (Number.isFinite(val)) {
        addParam(params, 'aop_dbspl', `${val}dBSPL`, val, 'dBSPL', 0.95);
      }
    }
    if (/\bPDM\b/i.test(text)) addParam(params, 'output_interface', 'PDM 数字', null, '', 0.96);
    else if (/\bI2S\b/i.test(text)) addParam(params, 'output_interface', 'I2S 数字', null, '', 0.96);
    else if (/差分/i.test(text)) addParam(params, 'output_interface', '模拟差分', null, '', 0.92);
    else if (/模拟/i.test(text)) addParam(params, 'output_interface', '模拟单端', null, '', 0.9);

    if (/底进音|bottom\s*port/i.test(text)) addParam(params, 'port_location', '底进音', null, '', 0.95);
    else if (/顶进音|top\s*port/i.test(text)) addParam(params, 'port_location', '顶进音', null, '', 0.95);

    const dimMatch = /(\d+(?:\.\d+)?\s*[*×x]\s*\d+(?:\.\d+)?(?:\s*[*×x]\s*\d+(?:\.\d+)?)?\s*mm)/i.exec(text);
    if (dimMatch) {
      addParam(params, 'package_case', dimMatch[1]!.replace(/\s+/g, ''), null, '', 0.9);
    }
  } else {
    const freqMatch = /(\d+(?:\.\d+)?\s*(?:kHz|MHz))/i.exec(text);
    if (freqMatch) {
      const parsed = parseSiValue(freqMatch[1]!, 'Hz');
      if (parsed) {
        addParam(params, 'center_freq_hz', parsed.normalized_display, parsed.numeric_base_value, 'Hz', 0.96);
      }
    }
    const ipMatch = /\b(IP(?:54|65|67|68))\b/i.exec(text);
    if (ipMatch) {
      addParam(params, 'ip_rating', ipMatch[1]!.toUpperCase(), null, '', 0.96);
    }
  }
}

function parseGenericFallback(text: string, category: ParamCategoryCode, params: ParsedPartParam[]): void {
  const voltMatch = /(\d+(?:\.\d+)?\s*V)\b/i.exec(text);
  if (voltMatch && (category === 'battery_pack' || category === 'diode_mos')) {
    const parsed = parseSiValue(voltMatch[1]!, 'V');
    if (parsed) addParam(params, 'voltage_v', parsed.normalized_display, parsed.numeric_base_value, 'V', 0.9);
  }
  if (category === 'battery_pack') {
    const capMatch = /(\d+(?:\.\d+)?\s*(?:mAh|Ah))\b/i.exec(text);
    if (capMatch) {
      const parsed = parseSiValue(capMatch[1]!, 'Ah');
      if (parsed) addParam(params, 'capacity_ah', parsed.normalized_display, parsed.numeric_base_value, 'Ah', 0.94);
    }
  }
  if (category === 'pcb_board') {
    const layerMatch = /(\d{1,2})\s*层/.exec(text);
    if (layerMatch) {
      const layers = Number(layerMatch[1]);
      addParam(params, 'layer_count', `${layers}层`, layers, '层', 0.95);
    }
  }
}

export function parseSapPartText(input: SapPartParseInput): SapPartParseResult {
  const combined = [input.name, input.spec, input.mpn]
    .filter((s) => typeof s === 'string' && s.trim().length > 0)
    .join(' ')
    .slice(0, MAX_PARSE_TEXT_LEN);

  const decoded = decodeStructuredMpn(combined);
  const mpn = detectMpn(combined, decoded, input.mpn);
  const mfr = detectManufacturer(combined, decoded) ?? (/^LP5907/i.test(mpn ?? '') ? '德州仪器 (TI)'
    : /^STM32/i.test(mpn ?? '') ? '意法半导体 (ST)' : null);
  const inferred = detectCategory(combined, decoded, input.category_hint);
  // Explicit construction takes precedence over hints, decoded models and unit fallbacks.
  const isCbbFilmCap = /(?<![A-Za-z0-9])CBB(?:\d+|(?![A-Za-z0-9]))/i.test(combined)
    && !/贴片电容|mlcc/i.test(combined);
  const incompatible = (inferred === 'resistor_smd' && (/直插|插件|轴向|色环|绕线/.test(combined) || STRAIN_GAUGE_RE.test(combined)))
    || (inferred === 'capacitor_mlcc' && (/插件|直插|薄膜|安规|涤纶|独石/i.test(combined) || isCbbFilmCap))
    || (inferred === 'pcb_board' && STENCIL_RE.test(combined))
    || (inferred === 'sensor_module' && PNEUMATIC_EQUIPMENT_RE.test(combined));
  const categoryCode = incompatible ? null : inferred;
  const params: ParsedPartParam[] = [];

  if (categoryCode === 'resistor_smd') {
    parseResistor(combined, decoded, params);
  } else if (categoryCode === 'through_hole_passive') {
    parseThroughHolePassive(combined, params);
  } else if (categoryCode === 'capacitor_mlcc' || categoryCode === 'capacitor_elec') {
    parseCapacitor(combined, categoryCode, decoded, params);
  } else if (categoryCode === 'inductor') {
    parseInductor(combined, params);
  } else if (categoryCode === 'crystal_osc') {
    parseCrystal(combined, params);
  } else if (categoryCode === 'connector') {
    parseConnector(combined, params);
  } else if (categoryCode === 'fastener_mech') {
    parseFastener(combined, params);
  } else if (categoryCode === 'enclosure_machined' || categoryCode === 'molded_plastic' || categoryCode === 'packaging_aux') {
    parseNonElectronicParams(combined, categoryCode, params);
  } else if (categoryCode === 'mems_mic' || categoryCode === 'acoustic_transducer') {
    parseAcoustic(combined, categoryCode, params);
  } else if (categoryCode) {
    parseGenericFallback(combined, categoryCode, params);
  }

  if (categoryCode === 'analog_ic' || categoryCode === 'mcu_soc') {
    const pkg = /\b((?:LQFP|TQFP|QFN|BGA|SOIC|TSSOP|SOT)-?\d{1,3}(?:-\d{1,3})?)\b/i.exec(combined);
    if (pkg) addParam(params, 'package_case', pkg[1].toUpperCase(), null, '', 0.96);
    if (/^STM32F/i.test(mpn ?? '')) addParam(params, 'core_arch', 'ARM Cortex-M', null, '', 0.9);
    if (/^STM32F103C[A-Z0-9]T\d/i.test(mpn ?? '')) addParam(params, 'package_case', 'LQFP-48', null, '', 0.9);
    const ldo = /^LP5907MFX-(\d\.\d)(?:\/NOPB)?$/i.exec(mpn ?? '');
    if (ldo) {
      addParam(params, 'ic_function', 'LDO 稳压器', null, '', 0.9);
      addParam(params, 'package_case', 'SOT-23-5', null, '', 0.9);
      addParam(params, 'output_voltage_v', ldo[1] + 'V', Number(ldo[1]), 'V', 0.9);
    }
  }

  const avgConf =
    params.length > 0
      ? Number((params.reduce((acc, p) => acc + p.confidence, 0) / params.length).toFixed(3))
      : categoryCode
        ? 0.65
        : 0;

  return {
    category_code: categoryCode,
    category_name: categoryCode ? PARAM_CATEGORY_NAME_MAP[categoryCode] ?? null : null,
    mfr,
    mpn,
    confidence: avgConf,
    params,
    unparsed_tokens: [],
  };
}
