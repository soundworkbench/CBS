import { z } from 'zod';
import { cancellableRead, waitForPool } from './search-postgres';
import { urnPrefix } from './organization';
import { productCompanyWhere } from './company-mirror';
import { tenderDeadline, tenderStage } from '../shared/catalog';
import { parseBeijingTime } from '../shared/beijing-time';
import { verifiedSpecCount } from '../shared/product-specs';
import {
  CONVERSION_TABLE, DIGEST_TABLE, EMPLOYEE_TABLES, FOLLOW_TABLE, INSIGHTS_COLLECTIONS,
  MIRROR_TABLE_BY_SECTION, SEARCH_COLUMNS_BY_TABLE, TRIAGE_TABLE, WATERMARK_TABLE,
} from './collections';
import { DENIED_SYNC_SECTIONS, INSIGHTS_SYNC_SECTIONS, SourceIdSchema, SyncSectionSchema, TAXONOMY_GROUPS, type Json, type JsonObject, type SyncSection } from './sync/contracts';
import type { DbTransaction, NativeDatabase } from './sync/native-storage';
import { buildInsightsUrn } from './sync/ontology-bridge';
import { redactPersonalText, safeProjectedId, sanitizeProjectedValue } from './sync/pii-sanitizer';
import { mediaFields, mediaImagePath, productImagePath } from './product-image-path';
import type { InsightsSyncScheduler } from './sync/scheduler';

export class WorkbenchError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

export const cleanText = (max: number) => z.string().trim().min(1).max(max)
  .refine((value) => {
    if (redactPersonalText(value) !== value || /[\p{Cf}\p{Cs}]/u.test(value)) return false;
    try {
      const decoded = decodeURIComponent(value);
      return redactPersonalText(decoded) === decoded;
    } catch {
      return true;
    }
  });
export const businessId = /^(?=.*[0-9])[A-Za-z0-9][A-Za-z0-9._:/-]*$/;
const contactCue = /联\s*(?:系\s*(?:人|方式|电话)|络\s*人)|经\s*(?:办|手)\s*人|负\s*责\s*人|签\s*字\s*人|对\s*接\s*人|接洽人|收件人|姓\s*名|电\s*话|手\s*机|邮箱|微\s*信/iu;
const englishContact = /\b(?:contact|phone|mobile|e-?mail|full\s*name|representative)\b/iu;
const personalContext = /\p{Script=Han}\s*(?:先生|女士|小姐|老师)|\p{Script=Han}{2,4}\s*(?:负责|对接|来电|签收|回复|表示|致电)/u;
const honorific = /\b(?:Mr|Mrs|Ms|Dr)\.\s*\p{L}+/u;
const capitalizedPair = /(?<![\p{L}])\b[A-Z][a-z]{1,25}\s+[A-Z][a-z]{1,25}\b(?!\s+(?:Inc|Ltd|LLC|Corp)\b)/u;
const telephoneShape = /(?<![\p{L}\d])(?:\(?0[1-9]\d{1,2}\)?[ .-]?\d{7,8}|\d{3,4}[ .-]\d{3,4}[ .-]\d{3,4})(?!\d)/u;
const surname = '(?:[赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦许何吕张孔曹严华魏陶姜谢邹苏潘葛彭鲁韦马苗方俞任袁柳史唐高罗林田黄宋梁郭刘徐胡曾肖钟戴叶邓傅程余杜夏江卢石廖贺某]|欧阳|司马)';
const name = surname + '(?:[\\s·]*\\p{Script=Han}){1,2}';
const standaloneName = new RegExp('^' + name + '$', 'u');
const namedContact = new RegExp('找[\\s:「“]*?(?:' + name + '|(?:小|老)' + surname + ')', 'u');
const namedRole = new RegExp('(?:小|老)?' + surname + '(?:[\\s·]*\\p{Script=Han}){0,2}\\s*(?:经理|主管|主任|总监|总工程师|工程师|教授|总(?![额成本价量体结数是])|工(?=$|[^\\p{Script=Han}]|负责|说|表示|确认))', 'u');

export function hasPersonalContext(value: string) {
  let decoded = value;
  try { decoded = decodeURIComponent(value); } catch { /* Unicode checks also cover literal input. */ }
  const normalized = decoded.normalize('NFKC').replace(/[\p{Cf}\p{Cs}]/gu, '');
  return redactPersonalText(normalized) !== normalized || contactCue.test(normalized) ||
    englishContact.test(normalized) || honorific.test(normalized) || capitalizedPair.test(normalized) ||
    personalContext.test(normalized) || namedContact.test(normalized) || namedRole.test(normalized) || telephoneShape.test(normalized) ||
    standaloneName.test(normalized.trim()) || normalized.includes('[已清洗]');
}

export const triageText = (max: number) => cleanText(max).refine((value) => !hasPersonalContext(value));
export const sourceId = z.string().max(2048).pipe(SourceIdSchema);
export const digestEditionKey = z.string().regex(/^(daily|weekly):\d{4}-\d{2}-\d{2}$/).refine((key) => {
  const date = key.split(':')[1];
  const timestamp = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date;
});
export const taxonomyType = z.enum(TAXONOMY_GROUPS);
export const triageStatuses = ['useful', 'noise', 'watchlist', 'converted'] as const;
export const targetTypes = ['company', 'product_family', 'industry', 'application', 'keyword'] as const;

const marketId = z.union([sourceId, z.string().max(2060).refine((value) => {
  const match = /^(?:industry|application):(.+)$/s.exec(value);
  return Boolean(match && sourceId.safeParse(match[1]).success);
})]);
const verificationState = z.enum(['verified', 'partial', 'pending']);
const catalogSelections = z.string().max(8192).transform((value, ctx) => {
  try { return JSON.parse(value) as unknown; }
  catch {
    ctx.addIssue({ code: 'custom', message: 'Invalid catalog selections' });
    return z.NEVER;
  }
}).pipe(z.object({
  region: z.array(cleanText(80)).min(2).max(2).optional(),
  relation: z.array(cleanText(80)).min(2).max(16).optional(),
  status: z.array(z.enum(['active', 'closed', 'awarded', 'priority', 'canceled'])).min(2).max(5).optional(),
  tenderType: z.array(cleanText(80)).min(2).max(16).optional(),
  verification: z.array(verificationState).min(2).max(3).optional(),
  line: z.array(sourceId).min(2).max(512).optional(),
  family: z.array(sourceId).min(2).max(512).optional(),
  companyId: z.array(sourceId).min(2).max(512).optional(),
  market: z.array(marketId).min(2).max(512).optional(),
  industry: z.array(sourceId).min(2).max(512).optional(),
  application: z.array(sourceId).min(2).max(512).optional(),
}).strict());

const catalogKeys: Record<string, string[]> = {
  ins_companies: ['relation', 'region', 'market', 'line'],
  ins_tenders: ['status', 'tenderType', 'region', 'industry', 'application', 'companyId'],
  ins_products: ['line', 'family', 'companyId', 'verification'],
};

export const listInput = z.object({
  collection: z.string().refine((name) => INSIGHTS_COLLECTIONS.some((table) => table.name === name)),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  q: cleanText(120).optional(),
  section: SyncSectionSchema.optional(),
  nodeType: taxonomyType.optional(),
  status: cleanText(80).optional(),
  region: cleanText(80).optional(),
  category: cleanText(80).optional(),
  companyId: sourceId.optional(),
  sourceId: sourceId.optional(),
  report: z.enum(['market_trends', 'market_catalog', 'exhibition_calendar']).optional(),
  targetType: z.enum(targetTypes).optional(),
  targetKey: cleanText(180).optional(),
  compare: z.array(sourceId).min(1).max(6).optional(),
  catalog: z.literal('1').optional(),
  line: sourceId.optional(),
  family: sourceId.optional(),
  verification: verificationState.optional(),
  facets: catalogSelections.optional(),
  tenderType: cleanText(80).optional(),
  spec: cleanText(180).optional(),
  min: z.coerce.number().finite().optional(),
  max: z.coerce.number().finite().optional(),
  relation: cleanText(80).optional(),
  market: marketId.optional(),
  sort: z.enum(['recent', 'models', 'name', 'recommended', 'default']).optional(),
  industry: sourceId.optional(),
  application: sourceId.optional(),
  relevant: z.literal('1').optional(),
}).strict().refine((input) =>
  (!(input.targetType || input.targetKey) || input.collection === FOLLOW_TABLE) &&
  (!input.report || input.collection === (input.report === 'exhibition_calendar' ? 'ins_exhibitions' : 'ins_markets')) &&
  (!input.compare || input.collection === MIRROR_TABLE_BY_SECTION.products) &&
  (!input.section || MIRROR_TABLE_BY_SECTION[input.section] === input.collection || input.collection === WATERMARK_TABLE) &&
  (!input.nodeType || input.collection === MIRROR_TABLE_BY_SECTION.taxonomy) &&
  (!input.catalog || ['ins_products', 'ins_companies', 'ins_tenders'].includes(input.collection)) &&
  (!(input.family || input.verification || input.spec) || input.catalog && input.collection === 'ins_products') &&
  (!input.line || input.catalog && ['ins_products', 'ins_companies'].includes(input.collection)) &&
  (!(input.relation || input.market) || input.catalog && input.collection === 'ins_companies') &&
  (!input.sort || input.catalog && (input.collection === 'ins_companies' && ['recent', 'models', 'name'].includes(input.sort) ||
    input.collection === 'ins_products' && input.sort !== 'models')) &&
  (!input.facets || input.catalog && Object.keys(input.facets).every(key =>
    catalogKeys[input.collection]?.includes(key) && !Object.hasOwn(input, key))) &&
  (!(input.industry || input.application || input.relevant || input.tenderType) || input.catalog && input.collection === 'ins_tenders') &&
  ((input.min === undefined && input.max === undefined) || Boolean(input.spec)) &&
  (input.min === undefined || input.max === undefined || input.min <= input.max) &&
  (!input.catalog || !input.compare));

type Values = Record<string | symbol, unknown>;
interface Instance {
  get(options: { plain: true }): Values;
  update(values: Values, options: { transaction: DbTransaction }): Promise<unknown>;
}
export interface WorkbenchModel {
  findAll(options: Values): Promise<Values[]>;
  findOne(options: Values): Promise<Instance | null>;
  findOrCreate(options: Values): Promise<[Instance, boolean]>;
  count(options: Values): Promise<number>;
  destroy(options: Values): Promise<number>;
}

export function model(db: NativeDatabase, name: string): WorkbenchModel | undefined {
  return db.getCollection(name)?.model as WorkbenchModel | undefined;
}

export type DatabaseRow = Values & { id?: number | string; section?: SyncSection; source_id?: string; node_type?: string };
type ReadOptions = { attributes?: readonly unknown[]; order?: unknown[]; limit?: number; offset?: number; signal?: AbortSignal; transaction?: DbTransaction };
const batchSize = 250;
const lt = Symbol.for('lt');
const oneOf = Symbol.for('in');
const or = Symbol.for('or');
const like = Symbol.for('like');
const iLike = Symbol.for('iLike');
const sectionsForTable = (name: string) => INSIGHTS_SYNC_SECTIONS.filter((section) => MIRROR_TABLE_BY_SECTION[section] === name);
const live = (name: string): Values => ({ deleted: false, section: { [oneOf]: sectionsForTable(name) } });
const dayMs = 86_400_000;
const mirrorAttributes = ['id', 'section', 'source_id', 'changed_at'];
const newsOrder = [['published_at', 'DESC NULLS LAST'], ['id', 'DESC']];
const newsRank = 'row_number() OVER (ORDER BY "published_at" DESC NULLS LAST, "id" DESC)';
const changedOrder = [['changed_at', 'DESC'], ['id', 'DESC']];

export function escapeSearchLike(value: string) {
  return value.replace(/[\\%_]/g, (character) => '\\' + character);
}

export function activeTender(payload: JsonObject, now = Date.now()) {
  return tenderStage(payload, now) === 'active';
}

export function highPriorityTender(payload: JsonObject, now = Date.now()) {
  return activeTender(payload, now) && tenderDeadline(payload) <= now + 7 * dayMs;
}

export function text(value: unknown) { return typeof value === 'string' ? value : ''; }

function publicationTime(payload: JsonObject) {
  const timestamp = parseBeijingTime(text(payload.publishedAt));
  return Number.isFinite(timestamp) ? timestamp : Number.MIN_SAFE_INTEGER;
}

export function storedMirrorPayload(row: DatabaseRow): JsonObject {
  let value = row.payload_json;
  // Some drivers return computed JSON columns as text.
  if (typeof value === 'string') {
    try { value = JSON.parse(value) as unknown; } catch { return {}; }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as JsonObject;
}

export function mirrorPayload(row: DatabaseRow): JsonObject {
  const payload = sanitizeProjectedValue(storedMirrorPayload(row)) as JsonObject;
  delete payload.contacts;
  for (const fields of Object.values(mediaFields)) for (const field of fields) delete payload[field];
  return payload;
}

export function rowHasImage(row: DatabaseRow) {
  const value = text(row.image_proxy_url) || text(storedMirrorPayload(row).imageUrl);
  return Boolean(row.source_id && productImagePath(value, row.source_id, true));
}

export function mirrorItem(row: DatabaseRow) {
  const safeSourceId = safeProjectedId(row.source_id);
  const stored = storedMirrorPayload(row);
  const media = safeSourceId && row.section === 'news' ? {
    hasLogo: Boolean(mediaImagePath('sourceLogo', stored, safeSourceId, true)),
    hasCover: Boolean(mediaImagePath('cover', stored, safeSourceId, true)),
  } : safeSourceId && row.section === 'companies' ? {
    hasLogo: Boolean(mediaImagePath('logo', stored, safeSourceId, true)),
  } : {};
  return {
    ...media, id: String(row.id), section: row.section!, sourceId: safeSourceId, nodeType: row.node_type ?? null,
    changedAt: text(row.changed_at) || null, hasImage: row.section === 'products' && Boolean(safeSourceId && rowHasImage(row)),
    payload: mirrorPayload(row),
  };
}

const employeeFields: Record<string, string[]> = {
  [FOLLOW_TABLE]: ['source_urn', 'target_type', 'target_key', 'label', 'created_at'],
  [TRIAGE_TABLE]: ['source_urn', 'status', 'note', 'tags', 'created_at', 'updated_at'],
  [CONVERSION_TABLE]: ['source_urn', 'action', 'status', 'payload_json', 'target_ref', 'ontology_ref', 'created_at', 'updated_at'],
  [DIGEST_TABLE]: ['edition_key', 'title', 'summary', 'status', 'source_urns', 'published_at', 'created_at', 'updated_at'],
  [WATERMARK_TABLE]: ['section', 'as_of', 'last_successful_at', 'revision', 'policy_mode'],
};

function publicRow(collection: string, row: DatabaseRow): JsonObject {
  const item: JsonObject = { id: String(row.id) };
  for (const field of employeeFields[collection]) {
    const value = row[field];
    if (value === undefined) continue;
    if (collection === DIGEST_TABLE && field === 'edition_key' && !digestEditionKey.safeParse(value).success) continue;
    item[field] = value instanceof Date ? value.toISOString() : sanitizeProjectedValue(value as Json);
  }
  return item;
}

function matches(query: string, fields: unknown[]) {
  return fields.some((field) => typeof field === 'string' && field.normalize('NFKC').toLowerCase().includes(query));
}

const productCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

function listRank(row: DatabaseRow) {
  const payload = storedMirrorPayload(row);
  if (row.section !== 'products') return { row, priority: publicationTime(payload), company: '', product: '' };
  return {
    row, priority: 2 * Number(verifiedSpecCount(payload.specs) > 0) + Number(rowHasImage(row)),
    company: text(payload.companyName), product: text(payload.model ?? payload.name),
  };
}

export const searchCollections = [
  { name: MIRROR_TABLE_BY_SECTION.news, menu: 'news', label: 'title', kind: 'title', detail: null, fields: ['title', 'summary', 'sourceName'] },
  { name: MIRROR_TABLE_BY_SECTION.tenders, menu: 'tenders', label: 'title', kind: 'title', detail: 'buyer', fields: ['title', 'buyer', 'projectNo'] },
  { name: MIRROR_TABLE_BY_SECTION.companies, menu: 'companies', label: 'name', kind: 'organization', detail: 'registeredName', fields: ['name', 'registeredName', 'shortName'] },
  { name: MIRROR_TABLE_BY_SECTION.products, menu: 'products', label: 'model', kind: 'model', detail: 'companyName', fields: ['model', 'name', 'companyName'] },
  { name: MIRROR_TABLE_BY_SECTION.industries, menu: 'markets', label: 'name', kind: 'title', detail: null, fields: ['name', 'description'] },
] as const;

// ECMAScript WhiteSpace and LineTerminator, matching String.trim() even
// when a database locale treats tabs, NBSP or ideographic spaces differently.
const trimChars = '\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005' +
  '\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';

// Never infer title eligibility from PostgreSQL regexes. Only demote exact
// matches when the source itself cannot pass searchHit. Within businessId's
// ASCII alphabet these token boundaries are unambiguous, even under COLLATE C.
function titlePriority(exact: string, escape: (value: string) => string) {
  const denied = escape('^(' + [...DENIED_SYNC_SECTIONS, 'ou_', 'on_'].join('|') + ')');
  const overhead = '/insights/?sourceId=&section='.length;
  return `CASE WHEN ${exact} THEN CASE WHEN
    "source_id" COLLATE "C" ~ ${escape(businessId.source)}
    AND "source_id" COLLATE "C" !~* ${denied}
    AND "source_id" COLLATE "C" !~* '(^|[.:/-])(contact|phone|mobile|e-?mail|fullname|representative)($|[.:/-])'
    AND "source_id" COLLATE "C" !~ '(^|[.:/-])(Mr|Mrs|Ms|Dr)[.][A-Za-z]'
    AND length(replace(replace("source_id", ':', '%3A'), '/', '%2F')) + ${overhead} + 2 * length("section") <= 512
    THEN 0 ELSE 2 END ELSE 1 END ASC`;
}

export class SupplementFailure extends Error {
  constructor(readonly first: DatabaseRow[], cause: unknown) {
    super('search_supplement_failed', { cause });
  }
}

export const minimumSearchTransactionMs = 12;

export class InsightsData {
  constructor(readonly db: NativeDatabase) {}

  private table(name: string) {
    const table = model(this.db, name);
    if (!table) throw new WorkbenchError(503, 'collection_unavailable');
    return table;
  }

  mirrorAttributes(fields: readonly string[], columns: readonly string[] = mirrorAttributes, firstPageEnd?: number) {
    const { sequelize } = this.db;
    const dialect = sequelize.getDialect();
    for (const field of fields) {
      if (!/^[a-z][a-zA-Z0-9]*$/.test(field)) throw new Error('Invalid mirror projection field');
    }
    const postgres = dialect === 'postgres';
    if (!postgres && dialect !== 'mysql' && dialect !== 'mariadb' && dialect !== 'sqlite') return [...columns, 'payload_json'];
    const projection = postgres
      ? `(SELECT row_to_json(projected) FROM json_to_record(
          CASE WHEN json_typeof("payload_json"::json) = 'object' THEN "payload_json"::json END
        ) AS projected(${fields.map((field) => `"${field}" json`).join(', ')}))`
      : `JSON_OBJECT(${fields.map((field) => `'${field}', JSON_EXTRACT(payload_json, '$.${field}')`).join(', ')})`;
    // Window aggregates can force PG to project every matching payload before
    // LIMIT. Only the chronological first query uses this guard, never the
    // independently ranked supplement. The aggregates still see every match.
    if (postgres && firstPageEnd !== undefined) {
      if (!Number.isSafeInteger(firstPageEnd)) throw new Error('invalid_search_window');
      const page = `CASE WHEN ${newsRank} <= ${firstPageEnd} THEN ${projection} END`;
      return [...columns, [sequelize.literal(page), 'payload_json']];
    }
    return [...columns, [sequelize.literal(projection), 'payload_json']];
  }

  productRankAttributes(fields: string[]) {
    const columns = [...mirrorAttributes, 'image_proxy_url'];
    const { sequelize } = this.db;
    if (sequelize.getDialect() !== 'postgres') return this.mirrorAttributes([...fields, 'specs'], columns);
    // Evidence URLs and lifecycle histories are needed only for the visible page.
    if (fields.some(field => !/^[a-z][a-zA-Z0-9]*$/.test(field))) throw new Error('Invalid product field');
    const projection = `(SELECT row_to_json(ranked) FROM (
      SELECT ${fields.map(key => `product."${key}"`).join(', ')},
        (SELECT json_agg(json_build_object('key', spec->'key', 'label', spec->'label',
          'normalized', spec->'normalized', 'value', spec->'value', 'unit', spec->'unit',
          'verification', spec->'verification'))
         FROM json_array_elements(CASE WHEN json_typeof(product.specs) = 'array' THEN product.specs END) AS spec) AS specs
      FROM json_to_record(CASE WHEN json_typeof("payload_json"::json) = 'object' THEN "payload_json"::json END)
        AS product(${fields.map(key => `"${key}" json`).join(', ')}, "specs" json)
    ) ranked)`;
    return [...columns, [sequelize.literal(projection), 'payload_json']];
  }

  async productPage(rows: DatabaseRow[]) {
    if (!rows.length) return new Map<DatabaseRow['id'], DatabaseRow>();
    const page = await this.readLiveRows(MIRROR_TABLE_BY_SECTION.products,
      { id: { [oneOf]: rows.map(row => row.id) } }, { limit: rows.length });
    return new Map(page.map(row => [row.id, row]));
  }

  readRows(name: string, where: Values, options: ReadOptions) {
    return this.table(name).findAll({ ...options, where, raw: true }) as Promise<DatabaseRow[]>;
  }

  readLiveRows(name: string, where: Values, options: ReadOptions) {
    return this.readRows(name, { ...live(name), ...where }, options);
  }

  async searchRows(name: string, fields: readonly string[], keyword: string, limit = 8, offset = 0, signal?: AbortSignal,
    deadline = Infinity) {
    function remaining() {
      signal?.throwIfAborted();
      const ms = deadline - performance.now();
      if (!(ms > 0)) throw new DOMException('deadline', 'TimeoutError');
      return Math.max(1, Math.floor(Math.min(400, ms)));
    }
    remaining();
    const { sequelize } = this.db;
    const postgres = sequelize.getDialect() === 'postgres';
    const operator = postgres && !/^[0-9\p{Unified_Ideograph}]+$/u.test(keyword) ? iLike : like;
    const pattern = '%' + escapeSearchLike(keyword) + '%';
    // Digits and unified ideographs are invariant under case folding. A required
    // fragment can reject misses without reparsing JSON for every key. Escaped
    // Unicode must always reach the original predicates, as must other scripts.
    const fragment = keyword.match(/[0-9\p{Unified_Ideograph}]{2,}/u)?.[0] ??
      keyword.match(/^\p{Unified_Ideograph}$/u)?.[0];
    const guard = postgres && fragment && sequelize.escape ? sequelize.escape(fragment) : undefined;
    const payload = { [or]: fields.map((field) => ({ payload_json: { [field]: { [operator]: pattern } } })) };
    const alternatives: unknown[] = [{ source_id: { [operator]: pattern } }, guard ? {
      [Symbol.for('and')]: [
        // OFFSET 0 keeps one detoasted byte string for both containment checks.
        sequelize.literal(`(SELECT position(textsend(${guard}) IN bytes) > 0
          OR position(textsend(chr(92)||'u') IN bytes) > 0
          FROM (SELECT textsend("payload_json"::text) AS bytes OFFSET 0) raw_json)`),
        payload,
      ],
    } : payload];
    if (name === MIRROR_TABLE_BY_SECTION.news) {
      alternatives.unshift({
        reader_visible: true, reader_search: { [operator]: pattern },
        ...(guard && operator === iLike && { [Symbol.for('and')]: sequelize.literal(`strpos("reader_search", ${guard}) > 0`) }),
      });
    }
    // reader_visible gates the maintained reader projection only. The legacy
    // payload and source-ID paths still require the independent result checks.
    const where = { [or]: alternatives };
    const columns: readonly string[] = SEARCH_COLUMNS_BY_TABLE[name as keyof typeof SEARCH_COLUMNS_BY_TABLE] ??
      ['id', 'section', 'source_id', 'changed_at'];
    const order = columns.includes('published_at') ? newsOrder : changedOrder;
    const exact = postgres && sequelize.escape && fields.includes('title')
      ? `lower(normalize(btrim("payload_json"->>'title', '${trimChars}'), NFKC)) = ${sequelize.escape(keyword)}` : undefined;
    const pageAttributes = this.mirrorAttributes(fields, columns, exact && order === newsOrder ? limit + offset : undefined);
    if (postgres && sequelize.escape) {
      if (!Number.isSafeInteger(limit + offset)) throw new Error('invalid_search_window');
      pageAttributes.push([sequelize.literal(`count(*) OVER () > ${limit + offset}`), 'search_has_more']);
      if (exact) {
        // Even a rejected exact title in the first window can hide a later
        // substring match. Request a supplement if either window has a title.
        pageAttributes.push([sequelize.literal(`bool_or(${exact}) OVER ()`), 'search_more_titles']);
      }
    }
    const read = async (transaction?: DbTransaction) => {
      remaining();
      const rows = await this.readLiveRows(name, where, {
        attributes: pageAttributes, limit, offset, signal, transaction, order,
      });
      if (!exact || rows.length !== limit || rows[0]?.search_has_more !== true ||
          rows[0].search_more_titles !== true) return rows;
      remaining();
      // Disjoint bounded windows, one read-only snapshot. Restore chronology
      // within the second window before the adapter performs its stable split.
      try {
        const extra = await this.readLiveRows(name, {
          ...where, id: { [Symbol.for('notIn')]: rows.map(row => row.id) },
        }, {
          attributes: [...this.mirrorAttributes(fields, columns), [sequelize.literal(newsRank), 'search_rank']],
          limit, signal, transaction,
          order: [sequelize.literal(titlePriority(exact, value => sequelize.escape!(value))), ...order],
        });
        return rows.concat(extra.sort((a, b) => Number(a.search_rank) - Number(b.search_rank)));
      } catch (error) {
        // Throw through the managed transaction. It must finish rollback or
        // destroy the connection before any caller can recover these rows.
        throw new SupplementFailure(rows, error);
      }
    };
    // Sequelize 6 ignores AbortSignal on in-flight PG statements. Bound those
    // on the server as well, without changing session settings for pool users.
    const managed = postgres && sequelize.query && sequelize.escape;
    function transactionBudget() {
      const ms = remaining();
      if (ms < minimumSearchTransactionMs) throw new DOMException('deadline', 'TimeoutError');
      return ms;
    }
    // Never queue for a lease that cannot meet the existing statement floor.
    // Pool wait and setup consume real time, so check again at each boundary.
    if (managed) transactionBudget();
    if (postgres && signal) await waitForPool(sequelize, signal, deadline, managed ? minimumSearchTransactionMs : 0);
    if (managed) transactionBudget();
    const rows = managed
      ? await sequelize.transaction(async (transaction) => {
        remaining();
        await sequelize.query!(exact ? 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY' : 'SET TRANSACTION READ ONLY', { transaction });
        // A tiny transaction-local statement timeout also applies to ROLLBACK.
        // Decline the read instead of handing cleanup a sub-millisecond budget.
        const ms = transactionBudget();
        await sequelize.query!(`SELECT set_config('statement_timeout',
          LEAST(NULLIF(extract(epoch FROM current_setting('statement_timeout')::interval) * 1000, 0), ${ms})::int::text, true),
          set_config('lock_timeout',
          LEAST(NULLIF(extract(epoch FROM current_setting('lock_timeout')::interval) * 1000, 0), ${Math.min(ms, 100)})::int::text, true)`, { transaction });
        const page = await cancellableRead(transaction, signal, () => read(transaction));
        remaining();
        return page;
      }) : await read();
    remaining();
    return rows;
  }

  countLiveRows(name: string, where: Values) {
    return this.table(name).count({ where: { ...live(name), ...where } });
  }

  publicationOrder() {
    return this.db.sequelize.getDialect() === 'postgres' ? newsOrder : [['published_at', 'DESC'], ['id', 'DESC']];
  }

  async *rows(name: string, where: Values, attributes?: readonly unknown[], limit = batchSize) {
    const table = this.table(name);
    let lastId: unknown;
    for (;;) {
      const batch = await table.findAll({
        where: lastId === undefined ? where : { ...where, id: { [lt]: lastId } },
        raw: true, limit, order: [['id', 'DESC']], ...(attributes && { attributes }),
      }) as DatabaseRow[];
      for (const row of batch) yield row;
      if (batch.length < limit) return;
      lastId = batch.at(-1)!.id;
    }
  }

  liveRows(name: string, where: Values = {}, attributes?: readonly unknown[], limit = batchSize) {
    return this.rows(name, { ...live(name), ...where }, attributes, limit);
  }

  async findEntity(section: SyncSection, source: string, nodeType?: string, transaction?: DbTransaction) {
    if (section === 'taxonomy' && !nodeType) throw new WorkbenchError(400, 'taxonomy_type_required');
    const name = MIRROR_TABLE_BY_SECTION[section];
    const where = { section, source_id: source, deleted: false, ...(nodeType ? { node_type: nodeType } : {}) };
    const row = await this.table(name).findOne({ where, transaction });
    if (!row) throw new WorkbenchError(404, 'entity_not_found');
    return row.get({ plain: true }) as DatabaseRow;
  }

  async list(input: z.infer<typeof listInput>, owner: string) {
    const { collection, page, pageSize, q, section, nodeType, sourceId, companyId, status, region, category, compare, targetType, targetKey } = input;
    const employee = EMPLOYEE_TABLES.has(collection);
    const watermark = collection === WATERMARK_TABLE;
    const mirror = !employee && !watermark;
    const where: Values = employee ? { user_id: owner } : mirror ? live(collection) : { section: { [oneOf]: INSIGHTS_SYNC_SECTIONS } };
    if (section) where.section = section;
    if (nodeType) where.node_type = nodeType;
    if (sourceId) {
      if (!mirror) throw new WorkbenchError(400, 'unsupported_filter');
      where.source_id = sourceId;
    }
    if (companyId && collection === MIRROR_TABLE_BY_SECTION.products) Object.assign(where, productCompanyWhere(companyId));
    if (compare) where.source_id = { [oneOf]: [...new Set(compare)] };
    if (targetType) where.target_type = targetType;
    if (targetKey) where.target_key = targetKey;
    if (employee && status && collection !== FOLLOW_TABLE) where.status = status;

    const items: (ReturnType<typeof mirrorItem> | JsonObject)[] = [];
    const query = q?.normalize('NFKC').toLowerCase();
    const offset = (page - 1) * pageSize;
    const sorted = !compare && !sourceId && (collection === MIRROR_TABLE_BY_SECTION.news
      || collection === MIRROR_TABLE_BY_SECTION.tenders || collection === MIRROR_TABLE_BY_SECTION.products);
    const filter = query || companyId || region || category || (status && !('status' in where));
    if (!sorted && !compare && !filter) {
      const table = this.table(collection);
      const [total, rows] = await Promise.all([
        table.count({ where }),
        table.findAll({ where, raw: true, limit: pageSize, offset, order: [['id', 'DESC']] }),
      ]);
      return { items: rows.map((row) => mirror ? mirrorItem(row) : publicRow(collection, row)), total, page, pageSize };
    }

    const ranked: ReturnType<typeof listRank>[] = [];
    let total = 0;
    const projectProducts = sorted && collection === MIRROR_TABLE_BY_SECTION.products;
    const attributes = projectProducts ? this.productRankAttributes([
      'model', 'name', 'companyName', 'imageUrl', 'companyId', 'productLine', 'status', 'region', 'category',
      'title', 'summary', 'nameZh', 'nameEn', 'shortName', 'registeredName', 'buyer', 'label', 'note', 'sourceName', 'section',
    ]) : undefined;
    for await (const row of this.rows(collection, where, attributes)) {
      if (filter) {
        const payload = mirror ? mirrorPayload(row) : publicRow(collection, row);
        const matchedStatus = row.section === 'tenders' && status === 'active' ? activeTender(payload)
          : row.section === 'tenders' && status === 'priority' ? highPriorityTender(payload) : payload.status === status;
        if (status && !matchedStatus) continue;
        if (region && payload.region !== region) continue;
        if (category && payload.category !== category) continue;
        if (companyId && payload.companyId !== companyId) continue;
        const searchable = ['title', 'summary', 'name', 'nameZh', 'nameEn', 'shortName', 'registeredName', 'model',
          'companyName', 'productLine', 'buyer', 'label', 'note', 'sourceName', 'section', 'source_urn', 'target_key'];
        if (query && !matches(query, [row.source_id, ...searchable.map((key) => payload[key])])) continue;
      }
      if (sorted) ranked.push(listRank(row));
      else if (compare || (total >= offset && items.length < pageSize)) items.push(mirror ? mirrorItem(row) : publicRow(collection, row));
      total++;
    }
    if (sorted) {
      ranked.sort((a, b) => b.priority - a.priority || productCollator.compare(a.company, b.company)
        || productCollator.compare(a.product, b.product));
      const window = ranked.slice(offset, offset + pageSize).map(({ row }) => row);
      const full = projectProducts ? await this.productPage(window) : undefined;
      const visible = full ? window.map(row => full.get(row.id)).filter((row): row is DatabaseRow => !!row) : window;
      return { items: visible.map(mirrorItem), total, page, pageSize };
    }
    if (compare) items.sort((a, b) => compare.indexOf(String(a.sourceId)) - compare.indexOf(String(b.sourceId)));
    return { items, total, page, pageSize };
  }

  async marketTrends() {
    const regions = new Map<string, number>();
    const industries = new Map<string, number>();
    const industryNames = new Map<string, string>();
    const increment = (map: Map<string, number>, name: string, count = 1) => {
      if (name) map.set(name, (map.get(name) ?? 0) + count);
    };
    const facetKeys = (value: Json) => Array.isArray(value) ? [...new Set(value.map((entry) => {
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const code = text(entry.id) || text(entry.code);
        return safeProjectedId(code) || redactPersonalText(text(entry.name) || text(entry.label));
      }
      return redactPersonalText(text(entry));
    }))] : [];
    const collect = (map: Map<string, number>) => [...map].map(([code, count]) => ({ code, label: code, count }))
      .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code)).slice(0, 10);

    await Promise.all([
      (async () => {
        for await (const row of this.liveRows(MIRROR_TABLE_BY_SECTION.tenders, {},
          this.mirrorAttributes(['region', 'industries'], ['id']))) {
          const item = storedMirrorPayload(row);
          const region = item.region === 'domestic' ? '国内' : item.region === 'overseas' ? '海外' : '未分类';
          increment(regions, region);
          for (const industry of facetKeys(item.industries)) increment(industries, industry);
        }
      })(),
      (async () => {
        for await (const row of this.liveRows(MIRROR_TABLE_BY_SECTION.taxonomy, { node_type: 'industries' },
          this.mirrorAttributes(['name'], ['id', 'source_id']))) {
          const name = text(mirrorPayload(row).name).trim();
          if (row.source_id && name) industryNames.set(row.source_id, name);
        }
      })(),
    ]);
    const industryFacets = collect(industries).map((facet) => ({ ...facet, label: industryNames.get(facet.code) ?? facet.label }));
    const labelCounts = new Map<string, number>();
    for (const { label } of industryFacets) increment(labelCounts, label);
    return {
      regions: collect(regions),
      industries: industryFacets.map(({ code, label, count }) => ({
        code, label: (labelCounts.get(label) ?? 0) > 1 ? `${label} (${code})` : label, count,
      })),
    };
  }

  private readonly overviews = new Map<string, {
    watermark: string; expires: number; value: ReturnType<InsightsData['overviewData']>;
  }>();

  invalidateOverview(owner: string) {
    this.overviews.delete(owner);
  }

  private async reviewedSources(owner: string) {
    const reviewed = { news: new Set<string>(), tenders: new Set<string>() };
    for await (const row of this.rows(TRIAGE_TABLE, { user_id: owner }, ['id', 'status', 'source_urn'])) {
      if (row.status === 'unreviewed') continue;
      const urn = text(row.source_urn);
      for (const section of ['news', 'tenders'] as const) {
        const prefix = urnPrefix + section + ':';
        if (!urn.startsWith(prefix)) continue;
        try {
          const source = decodeURIComponent(urn.slice(prefix.length));
          if (buildInsightsUrn(section, source, 4096) === urn) reviewed[section].add(source);
        } catch { /* Ignore malformed legacy references. */ }
      }
    }
    return reviewed;
  }

  private async overviewData(owner: string, now: number) {
    const { news, tenders, companies, products, industries } = MIRROR_TABLE_BY_SECTION;
    const reviewed = this.reviewedSources(owner);
    const reviewedNews = reviewed.then(({ news: ids }) => ids.size
      ? this.countLiveRows(news, { source_id: { [oneOf]: [...ids] } }) : 0);
    const postgres = this.db.sequelize.getDialect() === 'postgres';
    // Digest eligibility also requires a published title. Untitled active tenders
    // still count here, so test the original status on a narrow projection.
    const openTenders = this.readLiveRows(tenders, {
      [or]: [{ digest_deadline: null }, { digest_deadline: { [Symbol.for('gte')]: new Date(now) } }],
    }, {
      attributes: this.mirrorAttributes(['status'], ['id', 'source_id', 'digest_deadline']),
      order: [['digest_deadline', postgres ? 'ASC NULLS LAST' : 'ASC'], ...this.publicationOrder()],
    }).then(async rows => {
      const active = rows.filter(row => activeTender(storedMirrorPayload(row), now));
      const ordered = postgres ? active : [...active.filter(row => row.digest_deadline != null),
        ...active.filter(row => row.digest_deadline == null)];
      const ids = ordered.slice(0, 6).map(row => row.id);
      const top = ids.length ? await this.readLiveRows(tenders, { id: { [oneOf]: ids } }, { limit: 6 }) : [];
      const seen = (await reviewed).tenders;
      return {
        active: active.length,
        awaiting: active.filter(row => !seen.has(text(row.source_id))).length,
        top: top.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)).map(mirrorItem),
      };
    });
    const [total, recent, seen, latest, bids, companyCount, productCount, markets, follows] = await Promise.all([
      this.countLiveRows(news, {}),
      this.countLiveRows(news, { published_at: { [Symbol.for('gte')]: new Date(now - 7 * dayMs), [Symbol.for('lte')]: new Date(now) } }),
      reviewedNews,
      this.readLiveRows(news, {}, { order: this.publicationOrder(), limit: 6 }),
      openTenders, this.countLiveRows(companies, {}), this.countLiveRows(products, {}), this.countLiveRows(industries, {}),
      this.table(FOLLOW_TABLE).count({ where: { user_id: owner } }),
    ]);
    return {
      counts: { news: total, news7d: recent, tenders: bids.active, companies: companyCount, products: productCount, markets,
        follows, pendingTriage: Math.max(0, total - seen) + bids.awaiting },
      news: latest.map(mirrorItem), tenders: bids.top,
    };
  }

  async overview(owner: string, sync: InsightsSyncScheduler, now = Date.now()) {
    const watermarks = await this.readRows(WATERMARK_TABLE, { section: { [oneOf]: INSIGHTS_SYNC_SECTIONS } }, {
      attributes: employeeFields[WATERMARK_TABLE], order: [['section', 'ASC']],
    });
    const watermark = JSON.stringify([sync.overviewRevision, watermarks]);
    let entry = this.overviews.get(owner);
    if (!entry || entry.watermark !== watermark || entry.expires <= now) {
      if (this.overviews.size >= 128) this.overviews.delete(this.overviews.keys().next().value!);
      entry = { watermark, expires: now + 60_000, value: this.overviewData(owner, now) };
      this.overviews.set(owner, entry);
    }
    const result = await entry.value.catch(error => {
      if (this.overviews.get(owner) === entry) this.invalidateOverview(owner);
      throw error;
    });
    const health = INSIGHTS_SYNC_SECTIONS.map((section) => {
      const row = watermarks.find((item) => item.section === section);
      const last = row?.last_successful_at;
      const lastSuccessfulAt = last instanceof Date ? last.toISOString() : text(last) || null;
      const asOf = text(row?.as_of) || null;
      const status = sync.hasFailed(section) ? 'error' : !lastSuccessfulAt ? 'waiting'
        : now - parseBeijingTime(lastSuccessfulAt) <= dayMs ? 'healthy' : 'stale';
      return { section, asOf, lastSuccessfulAt, status };
    });
    return { ...result, health, syncBusy: sync.busy };
  }
}
