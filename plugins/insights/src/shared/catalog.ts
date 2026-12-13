import type { Json, JsonObject } from '../server/sync/contracts';
import { parseBeijingTime } from './beijing-time';
import { stringValue } from './reader';

export interface CatalogFacet { code: string; label: string; count: number }
export interface SpecFacet extends CatalogFacet { min: number; max: number }
export interface CompanyActivity {
  count: number;
  latest: { sourceId: string; title: string; publishedAt: string }[];
}
export const tenderLabels = { active: '招标中', closed: '已截止', awarded: '已开标', all: '全部' } as const;
export type TenderStage = Exclude<keyof typeof tenderLabels, 'all'>;

const canceled = /cancel|terminat|流标|取消|废标|终止/;
const pendingOpening = /待开标|未开标|尚未开标|招标中|pending[_ -]opening|not[_ -]opened|awaiting[_ -]opening/;
export const tenderCanceled = (payload: JsonObject) => canceled.test(stringValue(payload.status).toLowerCase());
export const tenderDeadline = (payload: JsonObject) => parseBeijingTime(stringValue(payload.deadline), true);
export function tenderStage(payload: JsonObject, now = Date.now()): TenderStage {
  const status = stringValue(payload.status).toLowerCase();
  if (tenderCanceled(payload)) return 'closed';
  if (!pendingOpening.test(status) && /award|opened|bid_opening|中标|成交|开标/.test(status)) return 'awarded';
  if (/closed|completed|expired|关闭|截止/.test(status) || tenderDeadline(payload) < now) return 'closed';
  return 'active';
}

export function tenderDaysLeft(payload: JsonObject, now = Date.now()) {
  const due = tenderDeadline(payload);
  if (!Number.isFinite(due) || tenderStage(payload, now) !== 'active' || due < now) return null;
  const offset = 8 * 3_600_000;
  const day = 86_400_000;
  return Math.floor((due + offset) / day) - Math.floor((now + offset) / day);
}

export const relationLabels: Record<string, string> = { key: '重点对标产品', future: '未来对标产品', partner: '合作伙伴', rival: '对标产品' };
export const regionLabels: Record<string, string> = { domestic: '国内', overseas: '海外' };
export const verificationLabels: Record<string, string> = {
  verified: '已核验', partial: '部分核验', pending: '待核验', conflict: '存在冲突', not_disclosed: '未披露', not_applicable: '不适用',
};

export function records(value: Json | undefined): JsonObject[] {
  return Array.isArray(value) ? value.filter((entry): entry is JsonObject =>
    Boolean(entry && typeof entry === 'object' && !Array.isArray(entry))) : [];
}

export function specNumber(value: Json | undefined) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function specBounds(spec: JsonObject) {
  const value = spec.normalized;
  const object = value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  const point = specNumber(object?.value ?? value);
  const min = point ?? specNumber(object?.min);
  const max = point ?? specNumber(object?.max);
  if (min !== null || max !== null) return { min, max, unit: stringValue(object?.unit ?? spec.unit) };
  const raw = specNumber(spec.value);
  return raw === null ? null : { min: raw, max: raw, unit: stringValue(spec.unit) };
}

const metricNumber = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 });
const revenueNumber = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });

export function formatCompanyMetric(value: Json | undefined) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '—';
  const amount = specNumber(value.value);
  if (amount === null) return '—';
  const unit = stringValue(value.unit).trim();
  const currency = stringValue(value.currency).trim().toUpperCase();
  const millions = /^million(?:\s+([A-Z]{3}))?$/i.exec(unit);
  const code = currency || millions?.[1]?.toUpperCase();
  if (millions && code) {
    return Math.abs(amount) >= 100
      ? revenueNumber.format(amount / 100) + (code === 'CNY' ? ' 亿元' : ' 亿 ' + code)
      : revenueNumber.format(amount) + (code === 'CNY' ? ' 百万元' : ' 百万 ' + code);
  }
  if (/^(?:persons?|people|人)$/i.test(unit)) return Math.round(amount).toLocaleString('zh-CN') + ' 人';
  return [metricNumber.format(amount), unit, currency].filter(Boolean).join(' ');
}
