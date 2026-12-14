import { relevanceField } from './organization';
import type { z } from 'zod';
import { parseBeijingTime } from '../shared/beijing-time';
import {
  records, regionLabels, relationLabels, specBounds, tenderCanceled, tenderDeadline, tenderLabels, tenderStage,
  verificationLabels, type CatalogFacet, type CompanyActivity, type SpecFacet,
} from '../shared/catalog';
import { namedRefs, normalized } from '../shared/reader';
import { verifiedSpecCount } from '../shared/product-specs';
import { companyAliases, companyNameKey, newsCompanyReferences, productCompanyWhere, recentCompanyNewsWhere } from './company-mirror';
import { MIRROR_TABLE_BY_SECTION as tables, TRIAGE_TABLE } from './collections';
import type { JsonObject } from './sync/contracts';
import { mediaFields } from './product-image-path';
import { buildInsightsUrn } from './sync/ontology-bridge';
import { redactPersonalText, safeProjectedId as id, sanitizeTenderContacts } from './sync/pii-sanitizer';
import { highPriorityTender, mirrorItem, mirrorPayload, rowHasImage, storedMirrorPayload, text, type InsightsData, type listInput } from './workbench-data';

type Input = z.infer<typeof listInput>;
type Row = Awaited<ReturnType<InsightsData['findEntity']>>;
const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
const sortFacets = (map: Map<string, CatalogFacet>) => [...map.values()].sort((a, b) => b.count - a.count || collator.compare(a.label, b.label));
const timestamp = (value: unknown) => value instanceof Date ? value.getTime() : parseBeijingTime(text(value)) || 0;
const safeLabel = (value: unknown) => redactPersonalText(text(value)).trim();
const slice = <T>(items: T[], { page, pageSize }: Input) => items.slice((page - 1) * pageSize, page * pageSize);
const resultPage = <T, U>(items: T[], input: Input, project: (row: T) => U) =>
  ({ items: slice(items, input).map(project), total: items.length, page: input.page, pageSize: input.pageSize });
const search = (query: string, ...values: unknown[]) => !query || values.some((value) => normalized(value).includes(query));
const select = (value: string | undefined) => value ? { source_id: value } : {};
const payloadOf = (row: Row) => (row.payload_json as JsonObject | null) ?? {};

// A single selection keeps the original query format, including landing cache keys.
function selected(input: Input, key: keyof NonNullable<Input['facets']>): string[] {
  const single = input[key];
  return input.facets?.[key] ?? (single ? [single] : []);
}

function count(map: Map<string, CatalogFacet>, code: string, label = code) {
  if (!code || !label || !id(code)) return;
  const entry = map.get(code);
  if (entry) entry.count++;
  else map.set(code, { code, label: safeLabel(label), count: 1 });
}

const lineLabels = [
  [/^电声/, '电声'], [/^声像|^声学成像/, '声像'], [/^噪声|^噪音/, '噪声'],
  [/^数采|^数据采集/, '数采'], [/^传感/, '传感'], [/^算法/, '算法'], [/^其他/, '其他'],
] as const;

async function taxonomy(data: InsightsData) {
  const lines = new Map<string, { label: string; order: number }>();
  const lineCodes = new Map<string, string>();
  const families = new Map<string, { label: string; parent: string; mergedInto: string }>();
  const industries = new Map<string, string>();
  const applications = new Map<string, string>();
  const attributes = data.mirrorAttributes(['name', 'order', 'productLineId', 'mergedInto'], ['id', 'node_type', 'source_id']);
  for await (const row of data.liveRows(tables.taxonomy, {}, attributes)) {
    const code = id(row.source_id);
    const payload = mirrorPayload(row);
    const name = text(payload.name).trim();
    if (!code || !name) continue;
    if (row.node_type === 'productLines') {
      const label = lineLabels.find(([prefix]) => prefix.test(name))?.[1] ?? name;
      lines.set(code, { label, order: Number(payload.order) || 0 });
      for (const alias of [code, name, label]) lineCodes.set(normalized(alias), code);
    }
    if (row.node_type === 'productFamilies') {
      families.set(code, { label: name, parent: id(payload.productLineId), mergedInto: id(payload.mergedInto) });
    }
    if (row.node_type === 'industries') industries.set(code, name);
    if (row.node_type === 'applications') applications.set(code, name);
  }
  return { lines, lineCodes, families, industries, applications };
}

type Taxonomy = Awaited<ReturnType<typeof taxonomy>>;
function productGroup(payload: JsonObject, tax: Taxonomy) {
  let family = id(payload.familyId);
  const visited = new Set<string>();
  while (tax.families.get(family)?.mergedInto && !visited.has(family)) {
    visited.add(family);
    family = tax.families.get(family)!.mergedInto;
  }
  const node = tax.families.get(family);
  const rawLine = text(payload.productLine);
  const line = node?.parent || tax.lineCodes.get(normalized(rawLine)) || id(rawLine);
  const lineLabel = tax.lines.get(line)?.label ?? lineLabels.find(([prefix]) => prefix.test(rawLine))?.[1] ?? safeLabel(rawLine);
  return { family, line, lineLabel, familyLabel: node?.label ?? safeLabel(payload.familyName) };
}

function numericSpecs(payload: JsonObject) {
  return records(payload.specs).flatMap((spec) => {
    const key = text(spec.key);
    const label = text(spec.label) || key;
    const bounds = specBounds(spec);
    if (!key || !bounds) return [];
    const { unit, min, max } = bounds;
    if ([key, unit].some((value) => redactPersonalText(value) !== value || value.includes('[已清洗]'))) return [];
    return [{ code: JSON.stringify([key, unit]), label: safeLabel([label, unit].filter(Boolean).join(' · ')), min, max }];
  });
}

async function products(data: InsightsData, input: Input, tax: Taxonomy) {
  const lines = selected(input, 'line');
  const families = selected(input, 'family');
  const companies = selected(input, 'companyId');
  const states = selected(input, 'verification');
  const productLines = new Map<string, CatalogFacet>();
  const familiesByLine = new Map<string, Map<string, CatalogFacet>>();
  const familiesFor = (line: string) => {
    let entries = familiesByLine.get(line);
    if (!entries) familiesByLine.set(line, entries = new Map());
    return entries;
  };
  const vendors = new Map<string, CatalogFacet>();
  const verification = new Map<string, CatalogFacet>();
  const specifications = new Map<string, SpecFacet>();
  const ranked = [];
  const query = normalized(input.q);
  for (const [code, { label }] of tax.lines) productLines.set(code, { code, label, count: 0 });
  for (const [code, family] of tax.families) {
    if (!family.mergedInto) familiesFor(family.parent).set(code, { code, label: family.label, count: 0 });
  }
  const attributes = data.productRankAttributes(['familyId', 'familyName', 'productLine', 'companyId', 'companyName',
    'model', 'name', 'imageUrl', 'statusVerifiedAt', ...(query ? ['aliases'] : [])]);
  for await (const row of data.liveRows(tables.products, select(input.sourceId), attributes)) {
    const payload = storedMirrorPayload(row);
    const group = productGroup(payload, tax);
    const company = id(payload.companyId) || id(payload.companyName);
    const vendorLabel = safeLabel(payload.companyName) || company;
    if (!search(query, row.source_id, payload.model, payload.name, vendorLabel, group.lineLabel, group.familyLabel,
      ...(Array.isArray(payload.aliases) ? payload.aliases : []))) continue;
    const total = Array.isArray(payload.specs) ? payload.specs.length : 0;
    const verified = verifiedSpecCount(payload.specs);
    const status = total && verified === total || !total && payload.statusVerifiedAt ? 'verified' : verified ? 'partial' : 'pending';
    const matchesLine = !lines.length || lines.includes(group.line);
    const matchesFamily = !families.length || families.includes(group.family);
    const matchesCompany = !companies.length || companies.includes(company);
    if (matchesLine && matchesFamily && matchesCompany) count(verification, status, verificationLabels[status]);
    if (states.length && !states.includes(status)) continue;
    count(productLines, group.line, group.lineLabel);
    count(familiesFor(group.line), group.family, group.familyLabel);
    if (!matchesLine || !matchesFamily) continue;
    count(vendors, company, vendorLabel);
    if (!matchesCompany) continue;
    const specs = numericSpecs(payload);
    const seen = new Set<string>();
    for (const { code, min, max, label } of specs) {
      if (code.length > 180 || !label) continue;
      const low = min ?? max!;
      const high = max ?? min!;
      const facet = specifications.get(code) ?? { code, label, count: 0, min: low, max: high };
      if (!seen.has(code)) facet.count++;
      facet.min = Math.min(facet.min, low);
      facet.max = Math.max(facet.max, high);
      seen.add(code);
      specifications.set(code, facet);
    }
    if (input.spec && !specs.some(({ code, min, max }) => code === input.spec &&
      (input.min === undefined || max === null || max >= input.min) &&
      (input.max === undefined || min === null || min <= input.max))) continue;
    ranked.push({ row, group, companyId: id(payload.companyId), company: vendorLabel, model: text(payload.model ?? payload.name), verified });
  }
  const items = ranked.map((entry) => ({ ...entry, imageRank: rowHasImage(entry.row) ? (entry.row.image_proxy_url ? 2 : 1) : 0 }));
  items.sort((a, b) => {
    const byModel = collator.compare(a.model, b.model) || collator.compare(a.company, b.company);
    if (input.sort === 'name') return byModel;
    const byImage = b.imageRank - a.imageRank;
    const byEvidence = b.verified - a.verified;
    const byRecency = timestamp(b.row.changed_at) - timestamp(a.row.changed_at);
    return input.sort === 'recent' ? byRecency || byModel : byImage || byEvidence || byRecency || byModel;
  });
  const visible = slice(items, input);
  const full = await data.productPage(visible.map(({ row }) => row));
  const companyIds = [...new Set(visible.map(({ companyId }) => companyId).filter(Boolean))];
  const logos = new Set<string>();
  if (companyIds.length) {
    const brands = await data.readLiveRows(tables.companies, { source_id: { [Symbol.for('in')]: companyIds } },
      { attributes: data.mirrorAttributes(mediaFields.logo, ['id', 'source_id', 'section']) });
    for (const brand of brands) if (mirrorItem(brand).hasLogo) logos.add(brand.source_id!);
  }
  const familyFacets = Object.fromEntries([...familiesByLine].map(([line, entries]) => [line, sortFacets(entries)]));
  return {
    total: items.length, page: input.page, pageSize: input.pageSize,
    items: visible.flatMap(({ row, group, companyId }) => {
      const product = full.get(row.id);
      return product ? [{
        ...mirrorItem(product), productLineLabel: group.lineLabel, familyLabel: group.familyLabel,
        ...(logos.has(companyId) && { logoCompanyId: companyId }),
      }] : [];
    }),
    productFacets: {
      lines: [...productLines.values()].sort((a, b) => (tax.lines.get(a.code)?.order ?? Infinity) - (tax.lines.get(b.code)?.order ?? Infinity)),
      families: lines.length ? lines.flatMap(line => familyFacets[line] ?? []) : Object.values(familyFacets).flat(),
      familiesByLine: familyFacets, vendors: sortFacets(vendors), verification: sortFacets(verification),
      specs: [...specifications.values()].sort((a, b) => b.count - a.count || collator.compare(a.label, b.label)).slice(0, 40),
    },
  };
}

function refs(payload: JsonObject, fields: string[], labels: Map<string, string> = new Map()) {
  const result = new Map<string, string>();
  for (const field of fields) {
    const value = payload[field];
    for (const entry of namedRefs(typeof value === 'string' ? [value] : value)) {
      const code = id(entry.id || entry.name);
      if (code) result.set(code, labels.get(code) ?? entry.name);
    }
  }
  return result;
}

export async function companyRows(data: InsightsData, attributes?: ReturnType<InsightsData['mirrorAttributes']>) {
  const companies = new Map<string, ReturnType<typeof mirrorItem>>();
  const names = new Map<string, string>();
  const ambiguous = new Set<string>();
  for await (const row of data.liveRows(tables.companies, {}, attributes)) {
    if (!id(row.source_id)) continue;
    const item = mirrorItem(row);
    companies.set(item.sourceId, item);
    for (const name of companyAliases(item.payload)) {
      if (names.has(name) && names.get(name) !== item.sourceId) ambiguous.add(name);
      names.set(name, item.sourceId);
    }
  }
  for (const name of ambiguous) names.delete(name);
  return { companies, names };
}

type CompanyDirectory = Awaited<ReturnType<typeof companyRows>>;

export function companyRefs(payload: JsonObject, { companies, names }: CompanyDirectory) {
  return new Set(newsCompanyReferences(payload).flatMap(({ id: code, name }) => {
    if (companies.has(code)) return [code];
    const safeCode = id(code);
    const match = names.get(companyNameKey(safeCode)) ??
      (safeCode === name ? safeCode : names.get(companyNameKey(name)) ?? safeCode);
    return match ? [match] : [];
  }));
}

async function companyActivity(
  data: InsightsData, directory: CompanyDirectory, selected: Set<string>, now: number, keys?: string[],
) {
  const activity = new Map<string, CompanyActivity>();
  if (!selected.size) return activity;
  const where = recentCompanyNewsWhere(now, keys);
  for await (const row of data.liveRows(tables.news, where)) {
    const payload = payloadOf(row);
    const newsId = id(row.source_id);
    if (!newsId) continue;
    for (const company of companyRefs(payload, directory)) {
      if (!selected.has(company)) continue;
      const entry = activity.get(company) ?? { count: 0, latest: [] };
      entry.count++;
      const title = safeLabel(payload.title);
      if (title) {
        entry.latest.push({ sourceId: newsId, title, publishedAt: text(payload.publishedAt) });
        entry.latest.sort((a, b) => timestamp(b.publishedAt) - timestamp(a.publishedAt));
        if (entry.latest.length > 3) entry.latest.pop();
      }
      activity.set(company, entry);
    }
  }
  return activity;
}

function companyRegion(payload: JsonObject) {
  const region = text(payload.region);
  if (/^(?:domestic|国内|中国)$/i.test(region)) return 'domestic';
  if (/^(?:overseas|海外|国际)$/i.test(region)) return 'overseas';
  const country = text(payload.country);
  if (/^(?:中国|中国大陆|china|cn|prc)$/i.test(country)) return 'domestic';
  return country ? 'overseas' : '';
}

export function companyRelation(value: unknown) {
  const relation = normalized(value);
  if (/^(?:key|key_competitor|重点竞品)$/.test(relation)) return 'key';
  if (/^(?:future|potential|future_competitor|未来竞品|潜在竞品)$/.test(relation)) return 'future';
  if (/^(?:partner|合作伙伴)$/.test(relation)) return 'partner';
  if (/^(?:rival|competitor|竞品)$/.test(relation)) return 'rival';
  return relation;
}

type CompanyProductSummary = { count: number; lines: Map<string, string> };

async function companyProducts(
  data: InsightsData, tax: Taxonomy, names: Map<string, string>, where: Record<string | symbol, unknown>,
) {
  const groups = new Map<string, CompanyProductSummary>();
  for await (const row of data.liveRows(tables.products, where)) {
    const company = text(row.company_id) || names.get(text(row.company_name_key));
    if (!company) continue;
    const entry = groups.get(company) ?? { count: 0, lines: new Map() };
    const { line, lineLabel } = productGroup(payloadOf(row), tax);
    if (line) entry.lines.set(line, lineLabel);
    entry.count++;
    groups.set(company, entry);
  }
  return groups;
}

async function loadCompanyCatalog(data: InsightsData, now: number, directoryRead: Promise<CompanyDirectory>, sourceId?: string) {
  const [tax, directory] = await Promise.all([taxonomy(data), directoryRead]);
  const target = sourceId ? directory.companies.get(sourceId) : undefined;
  const companies = sourceId ? new Map(target ? [[sourceId, target]] : []) : directory.companies;
  const aliases = sourceId && target ? companyAliases(target.payload).filter((name) => directory.names.get(name) === sourceId) : [];
  const productWhere = sourceId ? productCompanyWhere(sourceId, aliases) : {};
  const [productGroups, activity] = await Promise.all([
    companies.size ? companyProducts(data, tax, directory.names, productWhere) : new Map<string, CompanyProductSummary>(),
    companyActivity(data, directory, new Set(companies.keys()), now, sourceId ? [sourceId, ...aliases] : undefined),
  ]);
  return { tax, companies, productGroups, activity };
}

const companyCacheTtl = 30_000;
type CompanyCacheEntry = {
  asOf: number; revision: number; directory: Promise<CompanyDirectory>; list?: ReturnType<typeof loadCompanyCatalog>;
};
const companyCache = new WeakMap<InsightsData, CompanyCacheEntry>();

export function companyCatalogAsOf(data: InsightsData) {
  return companyCache.get(data)?.asOf;
}

function cachedCompanyCatalog(data: InsightsData, now: number, revision: number, sourceId?: string) {
  let entry = companyCache.get(data);
  if (!entry || entry.asOf + companyCacheTtl <= now || entry.revision !== revision) {
    const next = { asOf: now, revision, directory: companyRows(data) };
    companyCache.set(data, next);
    void next.directory.catch(() => { if (companyCache.get(data) === next) companyCache.delete(data); });
    entry = next;
  }
  if (sourceId) return loadCompanyCatalog(data, entry.asOf, entry.directory, sourceId);
  if (entry.list) return entry.list;
  const current = entry;
  const list = loadCompanyCatalog(data, current.asOf, current.directory);
  current.list = list;
  void list.catch(() => { delete current.list; });
  return list;
}

async function companies(data: InsightsData, input: Input, now: number, revision: number) {
  const { tax, companies, productGroups, activity } = await cachedCompanyCatalog(data, now, revision, input.sourceId);
  const query = normalized(input.q);
  const marketIds = selected(input, 'market');
  const relations = selected(input, 'relation');
  const regions = selected(input, 'region');
  const lineIds = selected(input, 'line');
  const facets = { relations: new Map<string, CatalogFacet>(), regions: new Map<string, CatalogFacet>(),
    markets: new Map<string, CatalogFacet>(), lines: new Map<string, CatalogFacet>() };
  const items = [];
  for (const item of companies.values()) {
    const { payload, sourceId } = item;
    if (!search(query, payload.name, payload.shortName, payload.registeredName,
      ...(Array.isArray(payload.aliases) ? payload.aliases : []))) continue;
    const lines = productGroups.get(sourceId)?.lines ?? new Map<string, string>();
    const industries = refs(payload, ['industries'], tax.industries);
    const applications = refs(payload, ['markets'], tax.applications);
    const markets = new Map([
      ...[...industries].map(([code, label]) => ['industry:' + code, label] as const),
      ...[...applications].map(([code, label]) => ['application:' + code, label] as const),
    ]);
    const relation = companyRelation(payload.relation);
    const region = companyRegion(payload);
    count(facets.relations, relation, relationLabels[relation] ?? relation);
    count(facets.regions, region, regionLabels[region] ?? region);
    for (const [code, label] of markets) count(facets.markets, code, label);
    for (const [code, label] of lines) count(facets.lines, code, label);
    const marketMatches = !marketIds.length || marketIds.some(market =>
      market.startsWith('industry:') || market.startsWith('application:')
        ? markets.has(market) : industries.has(market) || applications.has(market));
    if (relations.length && !relations.includes(relation) || regions.length && !regions.includes(region) ||
        !marketMatches || lineIds.length && !lineIds.some(code => lines.has(code))) continue;
    const productCount = productGroups.get(sourceId)?.count ?? Number(payload.productCount ?? 0);
    items.push({ ...item, companyRegion: region, companyRelation: relation, marketLabels: [...markets.values()], productCount });
  }
  const enriched = items.map((item) => ({ ...item, activity: activity.get(item.sourceId) ?? { count: 0, latest: [] } }));
  enriched.sort((a, b) => {
    const order = input.sort === 'models' ? b.productCount - a.productCount : input.sort === 'name' ? 0
      : timestamp(b.activity.latest[0]?.publishedAt) - timestamp(a.activity.latest[0]?.publishedAt);
    return order || collator.compare(text(a.payload.name), text(b.payload.name));
  });
  return { ...resultPage(enriched, input, (item) => item), companyFacets: {
    relations: sortFacets(facets.relations), regions: sortFacets(facets.regions),
    markets: sortFacets(facets.markets), lines: sortFacets(facets.lines),
  } };
}

const coreAcoustics = /声学|水声|声像|噪声|噪音|声级|电声|超声|麦克风|听力|声压|振动测试|振动监测|\b(?:acoustic\w*|hydrophones?|microphones?|sound level|noise monitor\w*|noise measur\w*)\b/iu;
function organizationRelevant(payload: JsonObject, applications: Map<string, string>, industries: Map<string, string>, tax: Taxonomy) {
  if (typeof payload[relevanceField] === 'boolean') return payload[relevanceField];
  const lines = [...refs(payload, ['productLines'])].map(([code, label]) => tax.lines.get(code)?.label ?? label);
  return lines.some((line) => lineLabels.some(([prefix, label]) => label !== '其他' && prefix.test(line))) ||
    [...applications.values(), ...industries.values(), payload.title, payload.requirement].some((value) => coreAcoustics.test(text(value)));
}

// The mirror has no procurement method field. Only classify explicit wording in the title.
const procurementMethods = ['公开招标', '邀请招标', '竞争性磋商', '竞争性谈判', '单一来源', '询价', '比选'];

async function tenders(data: InsightsData, input: Input, tax: Taxonomy, owner: string, now: number) {
  const directory = await companyRows(data);
  const { companies, names } = directory;
  const bookmarks = new Set<string>();
  for await (const record of data.rows(TRIAGE_TABLE, { user_id: owner, status: 'watchlist' })) bookmarks.add(text(record.source_urn));
  const statuses = selected(input, 'status');
  const types = selected(input, 'tenderType');
  const regionIds = selected(input, 'region');
  const industryIds = selected(input, 'industry');
  const applicationIds = selected(input, 'application');
  const companyIds = selected(input, 'companyId');
  const tenderTypes = new Map<string, CatalogFacet>();
  const stages = { active: 0, closed: 0, awarded: 0, all: 0, priority: 0, canceled: 0 };
  const regions = new Map<string, CatalogFacet>();
  const industries = new Map<string, CatalogFacet>();
  const applications = new Map<string, CatalogFacet>();
  const companiesFacet = new Map<string, CatalogFacet>();
  const query = normalized(input.q);
  const ranked = [];
  for await (const row of data.liveRows(tables.tenders, select(input.sourceId))) {
    const payload = payloadOf(row);
    const sourceId = id(row.source_id);
    if (!sourceId || !search(query, payload.title, payload.buyer, payload.requirement, payload.sourceName, payload.projectNo)) continue;
    const stage = tenderStage(payload, now);
    const region = text(payload.region);
    const industryRefs = refs(payload, ['industries'], tax.industries);
    const applicationRefs = refs(payload, ['applications'], tax.applications);
    const linked = companyRefs(payload, directory);
    for (const value of [payload.buyer, ...(Array.isArray(payload.winners) ? payload.winners : [])]) {
      const found = names.get(normalized(value));
      if (found) linked.add(found);
    }
    for (const lot of records(payload.lots)) for (const company of companyRefs(lot, directory)) linked.add(company);
    const tenderType = procurementMethods.find(method => text(payload.title).includes(method)) ?? '其他或未标明';
    count(tenderTypes, tenderType);
    count(regions, region, regionLabels[region] ?? region);
    for (const [code, label] of industryRefs) count(industries, code, label);
    for (const [code, label] of applicationRefs) count(applications, code, label);
    for (const code of linked) count(companiesFacet, code, text(companies.get(code)?.payload.name) || code);
    if (types.length && !types.includes(tenderType) || regionIds.length && !regionIds.includes(region) ||
        industryIds.length && !industryIds.some(code => industryRefs.has(code)) ||
        applicationIds.length && !applicationIds.some(code => applicationRefs.has(code)) ||
        companyIds.length && !companyIds.some(code => linked.has(code)) ||
        input.relevant && !organizationRelevant(payload, applicationRefs, industryRefs, tax)) continue;
    stages[stage]++;
    stages.all++;
    const priority = highPriorityTender(payload, now);
    const canceled = tenderCanceled(payload);
    if (priority) stages.priority++;
    if (canceled) stages.canceled++;
    if (statuses.length && !statuses.some(status => status === 'all' || status === stage ||
      status === 'priority' && priority || status === 'canceled' && canceled)) continue;
    const due = tenderDeadline(payload);
    ranked.push({ row, stage, sourceId, due: Number.isFinite(due) ? due : Infinity, published: timestamp(payload.publishedAt) });
  }
  const byDeadline = statuses.length && statuses.every(status => status === 'active' || status === 'priority');
  ranked.sort((a, b) => (byDeadline ? a.due - b.due : 0) || b.published - a.published);
  return {
    ...resultPage(ranked, input, ({ row, stage, sourceId }) => ({
      ...mirrorItem(row), tenderStage: stage, tenderStatus: tenderCanceled(payloadOf(row)) ? '已取消' : tenderLabels[stage],
      bookmarked: bookmarks.has(buildInsightsUrn('tenders', sourceId, 4096)),
      ...(input.sourceId && { officeContacts: payloadOf(row).region === 'overseas' ? {} : sanitizeTenderContacts(payloadOf(row).contacts) }),
    })),
    tenderFacets: { stages, types: sortFacets(tenderTypes), regions: sortFacets(regions), industries: sortFacets(industries),
      applications: sortFacets(applications), companies: sortFacets(companiesFacet) },
  };
}

export async function listCatalog(data: InsightsData, input: Input, owner: string, now = Date.now(), companyRevision = 0) {
  if (input.collection === tables.companies) return companies(data, input, now, companyRevision);
  const tax = await taxonomy(data);
  if (input.collection === tables.products) return products(data, input, tax);
  return tenders(data, input, tax, owner, now);
}
