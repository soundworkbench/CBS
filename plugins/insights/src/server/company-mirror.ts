import { createHash } from 'node:crypto';
import { parseBeijingTime } from '../shared/beijing-time';
import { categoryKey, namedRefs, newsSearchFields, newsTopicFields, newsTopicIds, normalized } from '../shared/reader';
import type { JsonObject } from './sync/contracts';
import { redactPersonalText, safeProjectedId, sanitizeProjectedValue } from './sync/pii-sanitizer';

const or = Symbol.for('or');
const oneOf = Symbol.for('in');
const like = Symbol.for('like');
const gte = Symbol.for('gte');
const lte = Symbol.for('lte');
const recentDays = 90 * 86_400_000;

export function companyNameKey(value: unknown) {
  return typeof value === 'string' && !value.includes('[已清洗]') && redactPersonalText(value) === value
    ? normalized(value) : '';
}

export function companyAliases(payload: JsonObject) {
  return [payload.name, payload.registeredName, payload.shortName,
    ...(Array.isArray(payload.aliases) ? payload.aliases : [])].map(companyNameKey).filter(Boolean);
}

export function newsCompanyReferences(payload: JsonObject) {
  return [
    ...namedRefs(payload.companies),
    ...namedRefs(typeof payload.companyId === 'string' ? [payload.companyId] : payload.companyId),
  ];
}

// Hash the normalized keys so delimiter and SQL LIKE wildcard characters cannot change token matching.
const refToken = (key: string) => createHash('sha256').update(key).digest('hex');

export function newsCatalogFields(payload: JsonObject | null) {
  if (!payload) return { published_at: null, company_ref_keys: null };
  const time = parseBeijingTime(typeof payload.publishedAt === 'string' ? payload.publishedAt : '');
  const keys = new Set(newsCompanyReferences(payload).flatMap(({ id, name }) =>
    [id, name].map(companyNameKey).filter(Boolean)));
  return {
    published_at: Number.isFinite(time) ? new Date(time) : null,
    company_ref_keys: Array.from(keys, (key) => '|' + refToken(key) + '|').join(''),
  };
}

export function newsReaderFields(payload: JsonObject | null, id: unknown) {
  const reader_visible = Boolean(safeProjectedId(id));
  if (!reader_visible || !payload) return { reader_visible, reader_category: null, reader_search: null };
  const sanitized = (sanitizeProjectedValue(payload) as JsonObject | null) ?? {};
  const companies = namedRefs(sanitized.companies);
  const topicIds = Object.keys(newsTopicFields).flatMap((type) => newsTopicIds(sanitized, type as keyof typeof newsTopicFields));
  return {
    reader_visible,
    reader_category: categoryKey(sanitized.category).replaceAll('\0', '\ufffd'),
    reader_search: [...newsSearchFields(sanitized, companies), ...companies.map(({ id }) => normalized(id)), ...topicIds.map(normalized)]
      .join('\n').replaceAll('\0', '\ufffd'),
  };
}

export function productCatalogFields(payload: JsonObject | null) {
  return {
    company_id: payload ? safeProjectedId(payload.companyId) || null : null,
    company_name_key: payload ? companyNameKey(payload.companyName) : null,
  };
}

export function productCompanyWhere(companyId: string, aliases: string[] = []) {
  return aliases.length ? {
    [or]: [{ company_id: companyId }, { company_id: null, company_name_key: { [oneOf]: aliases } }],
  } : { company_id: companyId };
}

export function recentCompanyNewsWhere(now: number, keys?: string[], start = now - recentDays) {
  return {
    published_at: { [gte]: new Date(start), [lte]: new Date(now) },
    ...(keys && { [or]: [...new Set(keys.map(companyNameKey).filter(Boolean))].map((key) =>
      ({ company_ref_keys: { [like]: '%|' + refToken(key) + '|%' } })) }),
  };
}
