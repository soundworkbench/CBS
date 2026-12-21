import { isCalendarDate, parseBeijingTime } from '../../shared/beijing-time';
import { normalized } from '../../shared/reader';
import type { EntitySection, Json, JsonObject } from '../sync/contracts';

const filters = {
  news: ['company', 'category', 'published_after', 'published_before'],
  tenders: ['region', 'industry', 'application', 'company', 'published_after', 'published_before', 'deadline_after'],
  companies: ['relation', 'region', 'industry'],
  products: ['company', 'family', 'product_line', 'first_seen_after', 'model', 'status', 'scope'],
  industries: ['parent'], applications: ['parent'],
  exhibitions: ['start_after', 'start_before', 'industry', 'country'],
} satisfies Record<EntitySection, string[]>;
export const sections = Object.keys(filters) as EntitySection[];

export function invalid(): never { throw new Error('invalid_arguments'); }

export function instant(value: string) {
  return isCalendarDate(value.slice(0, 10)) &&
    /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)$/i.test(value) &&
    Number.isFinite(Date.parse(value));
}

type Field = {
  type: 'string' | 'integer' | 'array' | 'object';
  minLength?: number; maxLength?: number; enum?: readonly string[]; default?: unknown;
  minimum?: number; maximum?: number; minItems?: number; maxItems?: number; items?: Field;
  properties?: Record<string, Field>; additionalProperties?: false; format?: string;
};
const text = (minLength = 1, maxLength = 1000): Field => ({ type: 'string', minLength, maxLength });
const choice = (values: string[], fallback?: string): Field =>
  ({ type: 'string', enum: values, ...(fallback && { default: fallback }) });
const limit = (maximum: number, fallback = maximum): Field =>
  ({ type: 'integer', minimum: 1, maximum, default: fallback });
const section = choice(sections);
const q = text(2, 200);
const cursor = text(1, 16384);
const filterSchema = (keys: string[], tender = false): Field => ({
  type: 'object', additionalProperties: false,
  properties: Object.fromEntries(keys.map(key =>
    [key, tender && key === 'region' ? choice(['domestic', 'overseas']) : text()])),
});

function schema(properties: Record<string, Field>, required: string[] = []) {
  return { type: 'object', properties, required, additionalProperties: false };
}

export const schemas = {
  data_list: {
    ...schema({ section, filters: filterSchema([...new Set(Object.values(filters).flat())]), limit: limit(50), cursor }, ['section']),
    allOf: sections.map(key => ({
      if: { properties: { section: { const: key } } },
      then: { properties: { filters: filterSchema(filters[key], key === 'tenders') } },
    })),
  },
  data_get: schema({ section, id: text() }, ['section', 'id']),
  data_search: schema({ q, sections: { type: 'array', minItems: 1, maxItems: 7, items: section, default: sections },
    limit: limit(20) }, ['q']),
  data_updated_since: schema({ section, since: text(), limit: limit(100), cursor }, ['section', 'since']),
  data_taxonomy: schema({}),
  get_latest: schema({ window: choice(['24h', '7d'], '24h'), mode: choice(['selected', 'all'], 'selected'), limit: limit(50, 20) }),
  search: schema({ q, limit: limit(20, 10) }, ['q']),
  get_story: schema({ public_id: text() }, ['public_id']),
  get_daily: schema({ date: { type: 'string', format: 'date' } }),
};
export type Tool = keyof typeof schemas;
export interface Input {
  section: EntitySection; sections: EntitySection[]; filters?: Record<string, string>;
  limit: number; cursor?: string; since: string; id: string; q: string;
  window: '24h' | '7d'; mode: 'selected' | 'all'; public_id: string; date?: string;
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === null || Object.getPrototypeOf(value) === Object.prototype);
}

function valid(field: Field, value: unknown): boolean {
  switch (field.type) {
    case 'string': return typeof value === 'string' && value.trim().length > 0 &&
      value.length >= (field.minLength ?? 1) && value.length <= (field.maxLength ?? Infinity) &&
      (!field.enum || field.enum.includes(value)) && (field.format !== 'date' || isCalendarDate(value));
    case 'integer': return typeof value === 'number' && Number.isInteger(value) &&
      value >= field.minimum! && value <= field.maximum!;
    case 'array': return Array.isArray(value) && value.length >= field.minItems! && value.length <= field.maxItems! &&
      Array.from(value).every(item => valid(field.items!, item));
    case 'object': return object(value) && Object.entries(value).every(([key, entry]) =>
      Object.hasOwn(field.properties!, key) && valid(field.properties![key], entry));
  }
}

export function parse(tool: Tool, args: unknown): Input {
  const { properties, required } = schemas[tool];
  if (!object(args) || required.some(key => !Object.hasOwn(args, key)) ||
    Object.keys(args).some(key => !Object.hasOwn(properties, key))) invalid();
  const input: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(properties)) {
    if (!Object.hasOwn(args, key) && field.default === undefined) continue;
    const value = Object.hasOwn(args, key) ? args[key] : field.default;
    const entry = key === 'q' && typeof value === 'string' ? value.trim() : value;
    if (!valid(field, entry)) invalid();
    input[key] = entry;
  }
  if (input.filters) {
    const key = input.section as EntitySection;
    if (!valid(filterSchema(filters[key], key === 'tenders'), input.filters)) invalid();
    for (const [name, value] of Object.entries(input.filters as Record<string, string>)) {
      if (/_(after|before)$/.test(name) && !isCalendarDate(value) && !instant(value)) invalid();
    }
  }
  if (typeof input.since === 'string' && !['24h', '7d'].includes(input.since) && !instant(input.since)) invalid();
  return input as unknown as Input;
}

const fields: Record<string, string[]> = {
  company: ['companyId', 'companyName', 'companies'], industry: ['industries'], application: ['applications'],
  family: ['familyId', 'familyName'], product_line: ['productLine'], model: ['model', 'aliases'], parent: ['parentId'],
};
const dates: Record<string, string> = {
  published: 'publishedAt', deadline: 'deadline', first_seen: 'firstSeenAt', start: 'startDate',
};

function matches(value: Json, key: string, expected: string): boolean {
  if (Array.isArray(value)) return value.some(entry => matches(entry, key, expected));
  if (value && typeof value === 'object') {
    return ['id', 'name', 'code', 'label', key + 'Id', key + 'Name'].some(name => normalized(value[name]) === expected);
  }
  return normalized(value) === expected;
}

export function accepts(body: JsonObject, criteria: Input['filters']) {
  return Object.entries(criteria ?? {}).every(([key, value]) => {
    const date = dates[key.replace(/_(after|before)$/, '')];
    if (date) {
      const time = parseBeijingTime(String(body[date]));
      const bound = parseBeijingTime(value);
      return key.endsWith('_after') ? time >= bound : time < bound;
    }
    return (fields[key] ?? [key]).some(field => matches(body[field], key, normalized(value)));
  });
}

export function contains(value: Json, query: string): boolean {
  return value && typeof value === 'object'
    ? Object.values(value).some(entry => contains(entry, query)) : normalized(value).includes(query);
}
