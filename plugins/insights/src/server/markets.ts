import { mediaFields } from './product-image-path';
import { parseBeijingTime } from '../shared/beijing-time';
import { dateInBeijing } from '../shared/exhibitions';
import { namedRefs } from '../shared/reader';
import { companyRefs, companyRelation, companyRows } from './catalog';
import { recentCompanyNewsWhere } from './company-mirror';
import { MIRROR_TABLE_BY_SECTION as tables } from './collections';
import { legacyTaxonomyIds } from './market-taxonomy';
import type { JsonObject, SyncSection } from './sync/contracts';
import { redactPersonalText, safeProjectedId } from './sync/pii-sanitizer';
import { mirrorItem, mirrorPayload, storedMirrorPayload, text, type InsightsData } from './workbench-data';

type Reference = { id: string; name: string; hasLogo?: boolean };
type Activity = { sourceId: string; title: string; publishedAt: Date };
interface MarketAssociations {
  item: ReturnType<typeof mirrorItem>;
  directions: Map<string, Reference>;
  segments: Map<string, Reference>;
  companies: Map<string, Reference>;
  products: Map<string, Reference>;
  activity: Activity[];
}

const kinds = ['industries', 'applications'] as const;
const key = (section: string, id: string) => section + ':' + id;
const competitorRelations = new Set(['key', 'future', 'rival']);
const oneOf = Symbol.for('in');
const marketRefs = ['industryId', 'industries', 'applicationId', 'applications'];
const marketBatchSize = 10_000;
const referenceIds = (payload: JsonObject, fields: string[]) => fields.flatMap((field) => {
  const value = payload[field];
  return namedRefs(typeof value === 'string' ? [value] : value).map(({ id }) => id);
});

function threeMonthsAgo(now: number) {
  const [year, month, day] = dateInBeijing(now).split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month - 3, 0)).getUTCDate();
  return parseBeijingTime(new Date(Date.UTC(year, month - 4, Math.min(day, lastDay))).toISOString().slice(0, 10));
}

async function loadMarkets(data: InsightsData, now: number) {
  const markets = new Map<string, MarketAssociations>();
  const parents = new Map<string, string>();
  const byTaxonomy = new Map<string, Set<MarketAssociations>>();
  for await (const row of data.liveRows(tables.industries)) {
    const item = mirrorItem(row);
    if (!item.sourceId) continue;
    const market: MarketAssociations = { item, directions: new Map(), segments: new Map(),
      companies: new Map(), products: new Map(), activity: [] };
    markets.set(key(item.section, item.sourceId), market);
    const explicitIds = referenceIds(item.payload, ['taxonomyId', 'taxonomyIds']);
    const taxonomyIds = explicitIds.length ? explicitIds : legacyTaxonomyIds[key(item.section, item.sourceId)] ?? [item.sourceId];
    for (const id of taxonomyIds) {
      const taxonomyKey = key(item.section, id);
      const entries = byTaxonomy.get(taxonomyKey) ?? new Set();
      entries.add(market);
      byTaxonomy.set(taxonomyKey, entries);
    }
    const parent = safeProjectedId(item.payload.parentId);
    if (parent) parents.set(key(item.section, item.sourceId), key(item.section, parent));
  }
  const taxonomyRows = [];
  for await (const row of data.liveRows(tables.taxonomy, { node_type: { [oneOf]: [...kinds, 'segments'] } },
    data.mirrorAttributes(['name', 'parentId', 'industryId', 'applicationId', 'status'], ['id', 'source_id', 'node_type']))) {
    const id = safeProjectedId(row.source_id);
    const payload = mirrorPayload(row);
    const name = text(payload.name);
    if (!id || !name) continue;
    const type = row.node_type ?? '';
    taxonomyRows.push({ id, name, type, payload });
    const parent = safeProjectedId(payload.parentId);
    if (parent && kinds.some((kind) => kind === type)) parents.set(key(type, id), key(type, parent));
  }

  function related(keys: string[]) {
    const visited = new Set<string>();
    const result = new Set<MarketAssociations>();
    for (const start of keys) {
      let current: string | undefined = start;
      while (current && !visited.has(current)) {
        visited.add(current);
        const displayMarket = markets.get(current);
        if (displayMarket) result.add(displayMarket);
        for (const market of byTaxonomy.get(current) ?? []) result.add(market);
        current = parents.get(current);
      }
    }
    return result;
  }

  for (const { id, name, type, payload } of taxonomyRows) {
    if (type === 'segments') {
      for (const market of related([key('industries', text(payload.industryId)), key('applications', text(payload.applicationId))])) {
        market.directions.set(id, { id, name });
        if (!['archived', 'inactive'].includes(text(payload.status))) market.segments.set(id, { id, name });
      }
    } else {
      const parent = parents.get(key(type, id));
      if (!parent) continue;
      for (const market of related([parent])) market.directions.set(id, { id, name });
    }
  }

  const memberships = new Map<string, Set<MarketAssociations>>();
  const directory = await companyRows(data, data.mirrorAttributes(
    ['name', 'registeredName', 'shortName', 'aliases', 'relation', 'industries', 'markets', 'applications', ...mediaFields.logo]));
  const isCompetitor = (company: string) => competitorRelations.has(companyRelation(directory.companies.get(company)?.payload.relation));
  const nameOf = (company: string) => text(directory.companies.get(company)?.payload.name) || company;
  function addCompany(market: MarketAssociations, company: string) {
    if (!isCompetitor(company)) return;
    market.companies.set(company, { id: company, name: nameOf(company), ...(directory.companies.get(company)?.hasLogo && { hasLogo: true }) });
    const belongs = memberships.get(company) ?? new Set<MarketAssociations>();
    belongs.add(market);
    memberships.set(company, belongs);
  }
  for (const [company, { payload }] of directory.companies) {
    for (const market of related([
      ...referenceIds(payload, ['industries']).map((id) => key('industries', id)),
      ...referenceIds(payload, ['markets', 'applications']).map((id) => key('applications', id)),
    ])) addCompany(market, company);
  }
  for (const market of markets.values()) {
    for (const company of companyRefs({ companies: market.item.payload.topCompanies }, directory)) addCompany(market, company);
  }

  const directMarkets = (payload: JsonObject) => related([
    ...referenceIds(payload, ['industryId', 'industries']).map((id) => key('industries', id)),
    ...referenceIds(payload, ['applicationId', 'applications']).map((id) => key('applications', id)),
  ]);
  function competitorMarkets(payload: JsonObject, companies: Set<string>) {
    const direct = directMarkets(payload);
    const subjects = new Set<MarketAssociations>();
    for (const company of companies) for (const market of memberships.get(company) ?? []) {
      if (!direct.size || direct.has(market)) subjects.add(market);
    }
    return subjects;
  }
  if (!memberships.size) return markets;
  const competitorIds = [...memberships.keys()];
  async function collectProducts() {
    const where = {
      [Symbol.for('or')]: [
        { company_id: { [oneOf]: competitorIds } },
        { company_id: null },
        // Legacy records can carry an alias in the company ID field.
        { company_id: { [Symbol.for('notIn')]: [...directory.companies.keys()] } },
      ],
    };
    const attributes = data.mirrorAttributes(['model', 'name', 'companyId', 'companyName', ...marketRefs], ['id', 'source_id']);
    for await (const row of data.liveRows(tables.products, where, attributes, marketBatchSize)) {
      const payload = storedMirrorPayload(row);
      const companies = companyRefs({ companies: [{ id: text(payload.companyId), name: text(payload.companyName) }] }, directory);
      const subjects = competitorMarkets(payload, companies);
      if (!subjects.size) continue;
      const id = safeProjectedId(row.source_id);
      const name = text(payload.model) || text(payload.name);
      if (!id || !name) continue;
      const product = { id, name };
      for (const market of subjects) market.products.set(id, product);
    }
  }
  async function collectActivity() {
    const where = recentCompanyNewsWhere(now, undefined, threeMonthsAgo(now));
    const attributes = data.mirrorAttributes(['title', 'companyId', 'companies', ...marketRefs], ['id', 'source_id', 'published_at']);
    for await (const row of data.liveRows(tables.news, where, attributes, marketBatchSize)) {
      const payload = storedMirrorPayload(row);
      const subjects = competitorMarkets(payload, companyRefs(payload, directory));
      if (!subjects.size) continue;
      const sourceId = safeProjectedId(row.source_id);
      const title = text(payload.title);
      if (!sourceId || !title || !(row.published_at instanceof Date)) continue;
      const entry = { sourceId, title, publishedAt: row.published_at };
      for (const market of subjects) market.activity.push(entry);
    }
  }
  await Promise.all([collectProducts(), collectActivity()]);
  for (const market of markets.values()) market.activity.sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
  return markets;
}

type MarketCache = { asOf: number; revision: number; markets: ReturnType<typeof loadMarkets>;
  trends?: ReturnType<InsightsData['marketTrends']> };
const cache = new WeakMap<InsightsData, MarketCache>();

export function marketCatalogAsOf(data: InsightsData) {
  return cache.get(data)?.asOf;
}

function cachedMarkets(data: InsightsData, revision: number, now: number) {
  let entry = cache.get(data);
  if (!entry || entry.revision !== revision || now - entry.asOf >= 30_000) {
    const fresh = { asOf: now, revision, markets: loadMarkets(data, now) };
    cache.set(data, fresh);
    void fresh.markets.catch(() => { if (cache.get(data) === fresh) cache.delete(data); });
    entry = fresh;
  }
  return entry;
}

export function marketTrends(data: InsightsData, revision: number, now = Date.now()) {
  const entry = cachedMarkets(data, revision, now);
  if (!entry.trends) {
    entry.trends = data.marketTrends();
    void entry.trends.catch(() => { if (cache.get(data) === entry) delete entry.trends; });
  }
  return entry.trends;
}

export async function marketCatalog(data: InsightsData, section: SyncSection | undefined, sourceId: string | undefined,
  revision: number, now = Date.now()) {
  const kind = section === 'applications' ? section : 'industries';
  const markets = await cachedMarkets(data, revision, now).markets;
  const items = [];
  for (const { item, directions, segments, companies, products, activity } of markets.values()) {
    if (item.section !== kind || sourceId && item.sourceId !== sourceId) continue;
    items.push({
      ...item, directions: [...directions.values()].slice(0, sourceId ? undefined : 6), directionCount: directions.size,
      companies: [...companies.values()].slice(0, sourceId ? undefined : 4), companyCount: companies.size,
      productCount: products.size, activityCount: activity.length,
      activity: activity.slice(0, sourceId ? undefined : 3).map(({ title, publishedAt, ...entry }) => ({
        ...entry, title: redactPersonalText(title), publishedAt: publishedAt.toISOString(),
      })),
      ...(sourceId ? { products: [...products.values()].map(({ id, name }) => ({ id, name: redactPersonalText(name) })),
        segments: [...segments.values()] } : {}),
    });
  }
  return { items };
}
