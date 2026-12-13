import type { Json } from '../server/sync/contracts';
import { formatCompanyMetric, specNumber } from './catalog';
import { stringValue } from './reader';

const regions = new Intl.DisplayNames('zh-CN', { type: 'region', fallback: 'none' });
const countryAliases = new Map<string, string>();
for (let first = 65; first <= 90; first++) {
  for (let second = 65; second <= 90; second++) {
    const code = String.fromCharCode(first, second);
    const name = regions.of(code);
    if (name && code !== 'ZZ') countryAliases.set(name, code);
  }
}

export function countryLabel(value: unknown) {
  const parts = stringValue(value).trim().split(/\s*[·・]\s*/u);
  const country = parts[0];
  let code = countryAliases.get(country) ?? country.toUpperCase();
  if (code === 'UK') code = 'GB';
  const name = /^[A-Z]{2}$/.test(code) && code !== 'ZZ' ? regions.of(code) : undefined;
  if (name) parts[0] = String.fromCodePoint(...Array.from(code, (letter) => letter.charCodeAt(0) + 127397)) + ' ' + name;
  return parts.join(' · ');
}

export const referenceCnyRates: Readonly<Record<string, number>> = Object.freeze({
  CNY: 1, USD: 7.2, EUR: 8.1185, JPY: 0.048, GBP: 9.36, CHF: 8.15,
  HKD: 0.92, CAD: 5.18, AUD: 4.72, SGD: 5.52, KRW: 0.0052, INR: 0.083,
  SEK: 0.74, NOK: 0.69, DKK: 1.09, PLN: 1.9, NZD: 4.26, AED: 1.96, SAR: 1.92,
});
const converted = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
const wholeYuan = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 });
const original = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 });

function currencyCode(value: unknown) {
  const code = stringValue(value).trim().toUpperCase();
  return code === 'RMB' || code === '人民币' ? 'CNY' : code;
}

function rateFor(code: string) {
  return Object.hasOwn(referenceCnyRates, code) ? referenceCnyRates[code] : undefined;
}

export function tenderBudget(budget: Json | undefined, currency: unknown, domestic: boolean) {
  const amount = specNumber(typeof budget === 'string' ? budget.replaceAll(',', '') : budget);
  if (amount === null) return undefined;
  const code = currencyCode(currency) || (domestic ? 'CNY' : '');
  const rate = rateFor(code);
  const source = [original.format(amount), code].filter(Boolean).join(' ');
  if (!rate) return { label: source, source };
  const cny = amount * rate;
  const [divisor, unit] = Math.abs(cny) >= 100_000_000 ? [100_000_000, '亿元'] as const
    : Math.abs(cny) >= 10_000 ? [10_000, '万元'] as const : [1, '元'] as const;
  const formatter = unit === '元' && code !== 'CNY' ? (Math.abs(cny) < 1 ? original : wholeYuan) : converted;
  return { label: (code === 'CNY' ? '' : '约 ') + formatter.format(cny / divisor) + ' ' + unit, source, rate };
}

const chineseRevenueUnits = new Map<string, number>([
  ['十亿元', 1_000_000_000], ['十亿', 1_000_000_000],
  ['亿元', 100_000_000], ['亿', 100_000_000],
  ['百万元', 1_000_000], ['百万', 1_000_000],
  ['万元', 10_000], ['万', 10_000], ['千元', 1000], ['元', 1],
]);
const englishRevenueUnits = new Map<string, readonly [number, string]>([
  ['billion', [1_000_000_000, '十亿']], ['million', [1_000_000, '百万']], ['thousand', [1000, '千']],
]);

export function companyRevenue(value: Json | undefined) {
  const source = formatCompanyMetric(value);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { label: source, source };
  const amount = specNumber(value.value);
  const unit = stringValue(value.unit).trim();
  if (amount === null) return { label: source, source };
  const scaled = /^(billion|million|thousand)(?:\s+([A-Z]{3}))?$/i.exec(unit);
  const chineseScale = chineseRevenueUnits.get(unit);
  const englishScale = englishRevenueUnits.get(scaled?.[1].toLowerCase() ?? '');
  const unitCurrency = rateFor(currencyCode(unit)) ? currencyCode(unit) : '';
  if (unit && !chineseScale && !englishScale && !unitCurrency) return { label: source, source };
  const code = currencyCode(value.currency) || currencyCode(scaled?.[2]) || unitCurrency || (chineseScale ? 'CNY' : '');
  const rate = rateFor(code);
  if (!rate) return { label: source, source };
  const multiplier = chineseScale ?? englishScale?.[0] ?? 1;
  const sourceUnit = chineseScale ? unit : englishScale?.[1];
  return {
    label: converted.format(amount * multiplier * rate / 100_000_000) + ' 亿元',
    source: [original.format(amount), sourceUnit, code].filter(Boolean).join(' '), rate, code,
  };
}

const tenderSources = new Map([
  ['find-a-tender', '英国政府招标平台'],
  ['contracts-finder', '英国政府合同查询平台'],
  ['ted', '欧盟电子招标平台'],
  ['ted-europa', '欧盟电子招标平台'],
  ['sam-gov', '美国联邦采购平台'],
  ['canadabuys', '加拿大政府采购平台'],
  ['austender', '澳大利亚政府招标平台'],
  ['ccgp', '中国政府采购网'],
]);

export function tenderSource(value: string) {
  return tenderSources.get(value.trim().toLowerCase().replace(/[_.\s]+/g, '-')) ?? value;
}
