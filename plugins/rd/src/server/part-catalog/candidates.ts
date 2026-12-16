import { parseSapPartText } from '../parametric-lib/sap-part-auto-parser';
import { catalogText, normalizeMpn, externalParameters } from '../part-selector/projection';
import { PARAM_TEMPLATE_SEEDS } from '../parametric-lib/catalog-seed';
import { type CatalogItem, type Parameter, parameter } from './providers/mapping';

export function extractLookupCandidate(partName: string) {
  const name = catalogText(partName, 300);
  const parsed = parseSapPartText({ name, spec: '' });
  const mechanical = parsed.category_code === 'fastener_mech';
  const tokens = name.match(/[A-Za-z0-9]+(?:[-._/+][A-Za-z0-9]+)*/g) ?? [];
  const model = tokens.find(t => t.length >= 4 && /[A-Za-z]/.test(t) && /\d/.test(t)
    && !(parsed.category_code === 'capacitor_mlcc' && /^\d{3}[JKM]$/i.test(t))
    && !parsed.params.some(p => p.raw_display_value.toLowerCase().includes(t.toLowerCase())));
  const mpn = mechanical ? '' : normalizeMpn(model);
  const keywords = parsed.params.map(p => p.raw_display_value).join(' ');
  return { mpn, manufacturer: parsed.mfr, query: mpn || keywords, parsed, mechanical };
}

type Candidate = ReturnType<typeof extractLookupCandidate>;
export function ruleProposal(candidate: Candidate, productType: string): CatalogItem | undefined {
  const { parsed, mechanical, mpn } = candidate;
  if (!parsed.params.length || (mechanical && productType !== '9006')) return;
  const parameters_json = parsed.params.map(p => ({
    ...parameter(p.param_key, p.raw_display_value), unit: p.unit, siBaseValue: p.numeric_base_value,
  }));
  return {
    taxonomy_standard: mechanical ? 'gb_iso_mech' : 'digikey_v4',
    cleansing_source: 'rule', mpn, manufacturer: parsed.mfr ?? '', category_path: parsed.category_name ?? '',
    provider_part_id: '', package_case: parsed.params.find(p => p.param_key === 'package_case')?.raw_display_value ?? '',
    mounting_type: '', operating_temp: '', rohs_status: '', lifecycle_status: 'Unknown',
    datasheet_url: null, catalog_photo_url: null, parameters_json,
    spec_normalized: parameters_json.map(p => p.valueText).join(' '),
  };
}

// Preserve original parameter IDs on the revision. Project recognized values into the shared search vocabulary.
export function searchKey(p: Parameter) {
  // Digi-Key distinguishes the supplier designation from the standard case.
  if (p.parameterId != null && /^supplier device package$/i.test(p.parameterText)) return;
  if (PARAM_TEMPLATE_SEEDS.some(t => t.param_key === p.parameterText)) return p.parameterText;
  return externalParameters([[p.parameterText, p.valueText]])[0]?.key;
}

export function evaluate(item: CatalogItem, candidate: Candidate, name: string) {
  const conflicts = new Set<string>();
  const seen = new Map<string, Parameter>();
  const external = !['manual','rule'].includes(item.cleansing_source);
  if (external && (!candidate.mpn || normalizeMpn(item.mpn) !== candidate.mpn)) conflicts.add('型号未精确匹配');
  const hint = candidate.manufacturer?.split(' (')[0];
  if (external && hint && item.manufacturer && !candidate.manufacturer?.toLowerCase().includes(item.manufacturer.toLowerCase())
    && !item.manufacturer.toLowerCase().includes(hint.toLowerCase())) conflicts.add('制造商需确认');
  for (const p of item.parameters_json) {
    const key = searchKey(p) || p.parameterText;
    const prior = seen.get(key);
    if (prior && prior.valueText !== p.valueText) conflicts.add(key + ' 多值');
    seen.set(key, p);
    const known = candidate.parsed.params.find(k => k.param_key === key);
    if (known && (known.numeric_base_value != null
      ? known.numeric_base_value !== p.siBaseValue || known.unit !== p.unit
      : !p.valueText.toUpperCase().startsWith(known.raw_display_value.toUpperCase()))) conflicts.add(key + ' 与原文不符');
  }
  if (candidate.parsed.category_code === 'capacitor_mlcc') {
    const marking = /\b(\d{2})(\d)[JKM]\b/i.exec(name);
    const value = candidate.parsed.params.find(p => p.param_key === 'capacitance_f')?.numeric_base_value;
    if (marking && value && Math.abs(Number(marking[1]) * 10 ** Number(marking[2]) - value * 1e12) > 0.001) {
      conflicts.add('电容编码与标称值不符');
    }
  }
  if (!item.parameters_json.length) conflicts.add('缺少结构化参数');
  const confidence = item.cleansing_source === 'rule' ? candidate.parsed.confidence : external ? 0.98 : 1;
  return { ...item, conflicts_json: [...conflicts], cleansing_confidence: conflicts.size ? 0 : confidence };
}
