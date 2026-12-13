import {
  INSIGHT_PRODUCT_LINES,
  type InsightAllowedSection,
  type InsightProductLine,
} from '../../shared/insight-actions/index';
import { toPlainRow } from './errors';
import { canonicalEvidenceUrl, hasPublicEvidenceUrl, readSourceId } from './evidence-locators';
import { safeBusinessId, safeDate } from './payload-guards';

export const SCENARIOS = {
  energy_storage: { label: '模块储能光学预警', aliases: ['储能', '模块储能', 'energy storage'], line: 'IM' },
  area_imaging: { label: '示例区光学成像', aliases: ['防护光学成像', 'area imaging'], line: 'IM' },
  wind_monitoring: { label: '试验风场监测', aliases: ['海洋风场', '风场', 'wind power'], line: 'DA' },
  optical_imaging: { label: '光学成像', aliases: ['光学相机', 'optical imaging'], line: 'IM' },
  spectral_detection: { label: '光谱检测', aliases: ['缺陷检测', 'spectral detection'], line: 'DA' },
  signal_testing: { label: '信号测试', aliases: ['信号', 'signal testing'], line: 'EL' },
  industrial_monitoring: { label: '工业监测', aliases: ['工位巡检', 'industrial monitoring'], line: 'DA' },
} as const;

export const CERTIFICATIONS = {
  ATEX: { aliases: ['atex'], safetyCritical: true },
  IECEx: { aliases: ['iecex'], safetyCritical: true },
  'Ex认证': { aliases: ['防护', 'ex', '本安', '防护ex'], safetyCritical: true },
  Exd: { aliases: ['ex d'], safetyCritical: true },
  Exib: { aliases: ['ex ib'], safetyCritical: true },
  Exia: { aliases: ['ex ia'], safetyCritical: true },
  SIL2: { aliases: ['sil2', 'sil 2'], safetyCritical: true },
  IP68: { aliases: ['ip68'], safetyCritical: false },
  IP67: { aliases: ['ip67'], safetyCritical: false },
  IP66: { aliases: ['ip66'], safetyCritical: false },
  '计量型式批准': { aliases: ['计量型式批准', 'cpa'], safetyCritical: false },
  CE: { aliases: ['ce', 'ce认证'], safetyCritical: false },
  FCC: { aliases: ['fcc'], safetyCritical: false },
  EMC: { aliases: ['emc'], safetyCritical: false },
  RoHS: { aliases: ['rohs'], safetyCritical: false },
  REACH: { aliases: ['reach'], safetyCritical: false },
} as const;

export const TECHNOLOGIES = {
  sensor_array: { label: '高密度 MEMS 光学阵列', aliases: ['mems', '光学阵列', '128通道', '256通道'] },
  edge_ai_measurement: { label: '边缘 AI 波形诊断算法', aliases: ['edge ai', '边缘ai', '边缘 ai', '波形识别'] },
  sensor_fusion: { label: '光学与红外热成像融合', aliases: ['红外融合', '热成像融合', '光电融合', '多光谱'] },
  spectral_phased_array: { label: '光谱相控阵缺陷检测', aliases: ['相控阵', '缺陷检测', 'pd检测'] },
  low_power_wireless_sensor: { label: '低功耗无线光学传感', aliases: ['无线传感', 'lora', '低功耗传感', '低功耗无线光学传感阵列'] },
  spectral: { label: '光谱检测', aliases: [] },
  ex_proof: { label: '防护与本安技术', aliases: [] },
  pd_detection: { label: '部件缺陷检测', aliases: [] },
  edge_ai_dsp: { label: '边缘 AI 与数字信号处理', aliases: [] },
  thermal_imaging: { label: '红外热成像', aliases: [] },
} as const;

const METRICS = {
  array_size: { alias: '通道数', units: ['', '路', '通道', '个'] },
  dynamic_range: { alias: '动态范围', units: ['', 'dB'] },
  detection_range: { alias: '检漏距离', units: ['', 'm', 'km'] },
  noise_floor: { alias: '本底噪声', units: ['', 'dB', 'dBA'] },
  ingress_protection: { alias: '防护等级', units: ['IP'] },
  frequency: { alias: '频率', units: ['', 'Hz', 'kHz', 'MHz'] },
  resolution: { alias: '分辨率', units: ['', 'px'] },
  sensitivity: { alias: '灵敏度', units: ['', 'dB', 'mV/Pa'] },
} as const;

export type ScenarioCode = keyof typeof SCENARIOS;
export type TechnologyCode = keyof typeof TECHNOLOGIES;
export type CertificationCode = keyof typeof CERTIFICATIONS;
export type MetricCode = keyof typeof METRICS;

const TECHNOLOGY_TEXT: Partial<Record<TechnologyCode, RegExp>> = {
  sensor_array: /\bmems\b|\boptical[ -]+arrays?\b|微机电|光学阵列/i,
  spectral: /\bspectrals?\b|光谱/i,
  ex_proof: /\b(?:atex|iecex|explosion[ -]+proof|intrinsically[ -]+safe)\b|防护|本安/i,
  pd_detection: /\bcomponent[ -]+fault\b|缺陷|部件缺陷/i,
  edge_ai_dsp: /\b(?:edge[ -]+ai|deep[ -]+learning|waveforms?)\b|边缘\s*ai|波形|深度学习/i,
  thermal_imaging: /\b(?:thermal[ -]+imaging|infrared)\b|热成像|红外/i,
  low_power_wireless_sensor: /\blora\b|\bwireless[ -]+sensors?\b|无线传感|低功耗传感/i,
};

const SCENARIO_TEXT: Record<ScenarioCode, RegExp> = {
  energy_storage: /\benergy[ -]+storage\b|模块储能|储能/i,
  area_imaging: /\b(?:hazardous|explosion[ -]+proof)[ -]+(?:optical[ -]+)?imaging\b|示例区光学成像|防护光学成像/i,
  wind_monitoring: /\b(?:offshore[ -]+wind|wind[ -]+(?:power|turbines?))\b|试验风场|风场监测/i,
  optical_imaging: /\boptical[ -]+(?:imaging|cameras?)\b|光学成像|监视器|光学相机/i,
  spectral_detection: /\b(?:spectral[ -]+(?:detection|testing)|component[ -]+fault)\b|光谱检测|缺陷|部件缺陷/i,
  signal_testing: /\b(?:signal|audio)[ -]+testing\b|信号测试|音频测试/i,
  industrial_monitoring: /\bindustrial[ -]+(?:monitoring|inspection)\b|工业监测|工位巡检/i,
};

const EXHIBITION_CERTIFICATION_MENTIONS: Record<CertificationCode, RegExp> = {
  ATEX: /\batex\b/i,
  IECEx: /\biecex\b/i,
  'Ex认证': /\b(?:explosion[ -]+proof|intrinsically[ -]+safe)\b|防护|本安/i,
  Exd: /\bex\s*d\b/i,
  Exib: /\bex\s*ib\b/i,
  Exia: /\bex\s*ia\b/i,
  SIL2: /\bsil\s*2\b/i,
  IP68: /\bip\s*68\b/i,
  IP67: /\bip\s*67\b/i,
  IP66: /\bip\s*66\b/i,
  '计量型式批准': /\bcpa\b|计量型式批准/i,
  CE: /\bce\b/i,
  FCC: /\bfcc\b/i,
  EMC: /\bemc\b/i,
  RoHS: /\brohs\b/i,
  REACH: /\breach[ \t]+(?:compliance|certification|regulation)\b|\breach[ \t]*认证|符合[ \t]*reach\b/i,
};

const PROCUREMENT_TAXONOMY = new Map<string, ScenarioCode>([
  ['a2.1', 'signal_testing'], ['a7.2', 'area_imaging'], ['a7.3', 'spectral_detection'],
  ['a7.6', 'industrial_monitoring'], ['i5.3', 'wind_monitoring'],
]);

const CLASSIFICATION_FIELDS: Partial<Record<InsightAllowedSection, readonly string[]>> = {
  news: ['title', 'summary'],
  tenders: ['title', 'requirement', 'summary'],
  exhibitions: ['nameZh', 'nameEn', 'shortName', 'title', 'summary'],
};

export interface MetricValue {
  value: number;
  unit: string;
}

interface SignalMetric {
  metric: MetricCode;
  competitor: MetricValue;
}

export interface StructuredInsightSignal {
  section: InsightAllowedSection;
  source_id: string;
  source_url: string | null;
  published_at: string | null;
  product_line: InsightProductLine;
  scenario: ScenarioCode | null;
  target_code: string | null;
  budget_wan: number | null;
  cert_codes: CertificationCode[];
  cert_codes_origin?: 'upstream_structured';
  tech_codes: TechnologyCode[];
  metrics: SignalMetric[];
}

function token(raw: unknown): string {
  return typeof raw === 'string' && raw.length <= 120 ? raw.trim().toLowerCase() : '';
}

function enumCode<T extends string>(
  values: Record<T, { aliases: readonly string[]; label?: string }>, raw: unknown,
): T | null {
  const normalized = token(raw);
  if (!normalized) return null;
  return (Object.keys(values) as T[]).find((code) =>
    code.toLowerCase() === normalized || values[code].label?.toLowerCase() === normalized ||
    values[code].aliases.includes(normalized)) ?? null;
}

function enumCodes<T extends string>(raw: unknown, read: (value: unknown) => T | null): T[] {
  const values = Array.isArray(raw) ? raw.slice(0, 30) : [raw];
  return [...new Set(values.map(read).filter((value): value is T => value !== null))].sort();
}

function matchClosedCodes<T extends string>(patterns: Partial<Record<T, RegExp>>, text: string): T[] {
  if (!text) return [];
  return (Object.keys(patterns) as T[]).filter((code) => patterns[code]?.test(text));
}

function readClassificationText(section: InsightAllowedSection, row: Record<string, unknown>): string {
  // Only the derived codes persist beyond normalization.
  return (CLASSIFICATION_FIELDS[section] ?? []).flatMap((field) => {
    const value = row[field];
    return typeof value === 'string' ? [value.slice(0, 4096).normalize('NFKC')] : [];
  }).join('\n');
}

function readExhibitionCertificationMentions(text: string): CertificationCode[] {
  const matches = matchClosedCodes(EXHIBITION_CERTIFICATION_MENTIONS, text);
  const hasSpecificEx = matches.some((code) => ['ATEX', 'IECEx', 'Exd', 'Exia', 'Exib'].includes(code));
  return (hasSpecificEx ? matches.filter((code) => code !== 'Ex认证') : matches).sort();
}

export function readScenario(raw: unknown): ScenarioCode | null {
  return enumCode(SCENARIOS, raw);
}

export function readTechnology(raw: unknown): TechnologyCode | null {
  return enumCode(TECHNOLOGIES, raw);
}

export function readCertification(raw: unknown): CertificationCode | null {
  return enumCode(CERTIFICATIONS, raw);
}

export function readProductLine(raw: unknown): InsightProductLine | null {
  return INSIGHT_PRODUCT_LINES.find((line) => line.toLowerCase() === token(raw)) ?? null;
}

export function readModelCode(value: unknown): string | null {
  const code = safeBusinessId(value, 80);
  return code && /^(?=.*\d)[A-Za-z0-9][A-Za-z0-9._-]*$/.test(code) ? code : null;
}

export function readMetricCode(raw: unknown): MetricCode | null {
  const value = token(raw);
  return (Object.keys(METRICS) as MetricCode[]).find((code) =>
    code === value || METRICS[code].alias === value) ?? null;
}

function readNumber(raw: unknown, min: number, max: number): number | null {
  const text = token(raw);
  const n = typeof raw === 'number' ? raw : /^-?\d{1,9}(?:\.\d{1,6})?$/.test(text) ? Number(text) : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

export function readMetricValue(metric: MetricCode, raw: unknown): MetricValue | null {
  const units: readonly string[] = METRICS[metric].units;
  const row = toPlainRow(raw);
  const text = token(raw);
  const match = /^(ip)?\s*(-?\d{1,9}(?:\.\d{1,6})?)\s*([a-z/通道路个]*)$/i.exec(text);
  const value = readNumber(typeof raw === 'number' ? raw : row.value ?? match?.[2], -1e9, 1e9);
  const unitToken = token(row.unit ?? (match?.[1] || match?.[3] || ''));
  const unit = units.find((candidate) => candidate.toLowerCase() === unitToken);
  return value !== null && unit !== undefined ? { value, unit } : null;
}

export function formatMetricValue({ value, unit }: MetricValue): string {
  if (!unit) return String(value);
  return unit === 'IP' ? `IP${value}` : `${value} ${unit}`;
}

export function readSignalSourceId(section: InsightAllowedSection, row: Record<string, unknown>): string | null {
  if (row.section !== undefined && row.section !== section) return null;
  return readSourceId(row.source_id ?? row.sourceId ?? row.id ?? row.entityId ??
    row.tender_id ?? row.product_id ?? row.news_id ?? row.exhibition_id, section);
}

export function isDeletedSignal(row: Record<string, unknown>): boolean {
  return row.deleted === true || row.status === 'deleted';
}

export function normalizeStructuredSignal(
  section: InsightAllowedSection, raw: unknown,
): StructuredInsightSignal | null {
  const row = toPlainRow(raw);
  if (isDeletedSignal(row)) return null;
  const sourceId = readSignalSourceId(section, row);
  if (!sourceId) return null;
  const sourceUrl = canonicalEvidenceUrl(section, sourceId);
  const hasCanonicalNewsPath = section === 'news' && row.siteUrl === `/items/${encodeURIComponent(sourceId)}`;
  if (sourceUrl && !hasCanonicalNewsPath && ![row.source_url, row.sourceUrl, row.original_url, row.url, row.link, row.officialUrl, row.website]
    .some(hasPublicEvidenceUrl)) return null;

  const classificationText = readClassificationText(section, row);
  const hasMarketContext = section === 'tenders' || section === 'exhibitions';
  const applications = Array.isArray(row.applications) ? row.applications.slice(0, 30) : [];
  const industries = Array.isArray(row.industries) ? row.industries.slice(0, 30) : [];
  const explicitScenario = [row.scenario, row.scenario_key, row.application_code, row.application, ...applications,
    row.industry_code, row.industry, row.sector, ...industries]
    .map(readScenario).find((value) => value !== null);
  const taxonomyScenario = [...applications, ...industries].map((value) => PROCUREMENT_TAXONOMY.get(token(value))).find(Boolean);
  const scenario = explicitScenario ??
    (hasMarketContext ? matchClosedCodes(SCENARIO_TEXT, classificationText)[0] ?? taxonomyScenario : null) ?? null;
  const structuredCerts = row.cert_codes ?? row.cert_requirements ?? row.certRequirements ?? row.certifications;
  const certCodes = section === 'tenders'
    ? enumCodes(structuredCerts ?? row.required_certs, readCertification)
    : section === 'exhibitions'
    ? enumCodes(structuredCerts ?? row.certification, readCertification)
    : [];
  const techCodes = enumCodes(row.tech_codes ?? row.tech_keywords ?? row.techKeywords ?? row.tags ?? row.category, readTechnology);
  const rawMetrics = row.metrics ?? row.gap_metrics ?? row.gapMetrics ?? row.specs;
  const metrics = new Map<MetricCode, SignalMetric>();
  if (section === 'products' && Array.isArray(rawMetrics)) {
    for (const entry of rawMetrics.slice(0, 20)) {
      const field = toPlainRow(entry);
      const metric = readMetricCode(field.metric ?? field.key);
      const competitor = metric && readMetricValue(metric, field.competitor ?? field);
      if (metric && competitor) metrics.set(metric, { metric, competitor });
    }
  }
  return {
    section,
    source_id: sourceId,
    source_url: sourceUrl,
    published_at: safeDate(row.published_at ?? row.publishedAt ?? row.launchedAt ?? row.startDate),
    product_line: readProductLine(row.product_line ?? row.productLine) ??
      (scenario ? SCENARIOS[scenario].line : 'SHARED'),
    scenario,
    target_code: readModelCode(row.target_code ?? row.sap_code ?? row.material ?? row.material_code ??
      row.targetModelOrSap ?? row.target_model_or_sap ?? row.product_model ?? row.target_model ?? row.benchmark_model ?? row.model),
    budget_wan: section === 'tenders' ? readNumber(row.budget_wan ?? row.budgetWan, 0, 1e9) : null,
    cert_codes: section === 'exhibitions' && !certCodes.length ? readExhibitionCertificationMentions(classificationText) : certCodes,
    ...(section === 'tenders' && certCodes.length > 0 && { cert_codes_origin: 'upstream_structured' as const }),
    tech_codes: !techCodes.length && (section === 'news' || section === 'exhibitions')
      ? matchClosedCodes(TECHNOLOGY_TEXT, classificationText).sort() : techCodes,
    metrics: [...metrics.values()].sort((a, b) => a.metric.localeCompare(b.metric)),
  };
}

export function isProductUpgradeSignal(signal: StructuredInsightSignal): boolean {
  return signal.section === 'products' &&
    (signal.product_line !== 'SHARED' || signal.target_code !== null || signal.metrics.length > 0);
}

function isActionableSignal(signal: StructuredInsightSignal): boolean {
  switch (signal.section) {
    case 'tenders':
      return signal.scenario !== null || signal.cert_codes.length > 0;
    case 'products':
      return isProductUpgradeSignal(signal) || signal.scenario !== null || signal.tech_codes.length > 0;
    case 'news':
    case 'exhibitions':
      return signal.tech_codes.length > 0;
    default:
      return false;
  }
}

export function readPendingSignals(section: InsightAllowedSection, raw: unknown): Map<string, StructuredInsightSignal> {
  const pending = new Map<string, StructuredInsightSignal>();
  if (!Array.isArray(raw)) return pending;
  for (const item of raw) {
    const row = toPlainRow(item);
    // Legacy tender watermarks can contain codes inferred from free text.
    const signal = normalizeStructuredSignal(section,
      section === 'tenders' && row.cert_codes_origin !== 'upstream_structured' ? { ...row, cert_codes: [] } : row);
    if (signal && isActionableSignal(signal)) pending.set(signal.source_id, signal);
  }
  return pending;
}

export function applySignalPage(
  pending: Map<string, StructuredInsightSignal>,
  incoming: StructuredInsightSignal[],
  deletedIds: ReadonlySet<string>,
): void {
  for (const signal of incoming) {
    pending.delete(signal.source_id);
    if (isActionableSignal(signal)) pending.set(signal.source_id, signal);
  }
  for (const id of deletedIds) pending.delete(id);
}

const PENDING_SIGNAL_LIMIT = 200;

function retentionGroup(signal: StructuredInsightSignal): string {
  if (signal.scenario) return `scenario:${signal.scenario}`;
  if (signal.cert_codes[0]) return `cert:${signal.cert_codes[0]}:${signal.product_line}`;
  if (signal.tech_codes[0]) return `tech:${signal.tech_codes[0]}`;
  return `line:${signal.product_line}`;
}

export function retainPendingSignals(signals: StructuredInsightSignal[]): StructuredInsightSignal[] {
  if (signals.length <= PENDING_SIGNAL_LIMIT) return signals;

  const groups = new Map<string, StructuredInsightSignal[]>();
  for (const signal of [...signals].reverse()) {
    const key = retentionGroup(signal);
    const group = groups.get(key) ?? [];
    group.push(signal);
    groups.set(key, group);
  }
  const newestFirst = [...groups.values()];
  const retained = new Set<StructuredInsightSignal>();
  for (let offset = 0; offset < signals.length && retained.size < PENDING_SIGNAL_LIMIT; offset += 1) {
    for (const group of newestFirst) {
      const signal = group[offset];
      if (signal) retained.add(signal);
      if (retained.size === PENDING_SIGNAL_LIMIT) break;
    }
  }
  return signals.filter((signal) => retained.has(signal));
}
