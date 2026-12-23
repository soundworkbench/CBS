import { createHash } from 'node:crypto';
import { urnPrefix } from './organization';
import { mediaFields } from './product-image-path';
import { z } from 'zod';
import { parseBeijingTime } from '../shared/beijing-time';
import {
  categoryKey, categoryLabels, channels, externalLink, followKey, followTypes, namedRefs, newsChannel, newsFollowTarget, insightFields, newsInsight, newsSearchFields,
  newsTopicFields, newsTopicIds, normalized, readerTabs, SOURCE_FOLLOW_PREFIX, stringValue,
  type Channel, type FollowTarget, type FollowType, type ReaderTab,
} from '../shared/reader';
import { clusterStories, storyTimeline } from './stories';
import { defaultWindowHours, eventWindowHours } from './settings';
import { FOLLOW_TABLE, MIRROR_TABLE_BY_SECTION as tables, SEARCH_COLUMNS_BY_TABLE, TRIAGE_TABLE } from './collections';
import { SourceIdSchema, type JsonObject } from './sync/contracts';
import { buildInsightsUrn } from './sync/ontology-bridge';
import { cleanText, type DatabaseRow, hasPersonalContext, InsightsData, mirrorItem, mirrorPayload, model, sourceId, triageText, WorkbenchError } from './workbench-data';

const identifier = (max: number) => cleanText(max).pipe(SourceIdSchema).refine((value) =>
  !hasPersonalContext(value) && !/[\p{Cc}]/u.test(value));
const targetInput = z.object({ target_type: z.enum(followTypes), target_key: identifier(180) });
const addTarget = targetInput.extend({ label: triageText(100) }).strict();
export const followInput = addTarget.extend({ following: z.boolean().optional() }).strict();
export const batchFollowInput = z.object({
  add: z.array(addTarget).max(100).default([]),
  remove: z.array(targetInput.strict()).max(100).default([]),
}).strict().refine(({ add, remove }) => {
  const removals = new Set(remove.map(followKey));
  return add.length + remove.length > 0 && add.every((target) => !removals.has(followKey(target)));
});

export async function batchFollow(data: InsightsData, user: string, input: z.infer<typeof batchFollowInput>) {
  const follows = model(data.db, FOLLOW_TABLE);
  if (!follows) throw new WorkbenchError(503, 'collection_unavailable');
  const changes = new Map<string, { target: z.infer<typeof targetInput>; label?: string }>();
  for (const target of input.add) changes.set(followKey(target), { target, label: target.label });
  for (const target of input.remove) changes.set(followKey(target), { target });
  return data.db.sequelize.transaction(async (transaction) => {
    let added = 0, removed = 0;
    for (const key of [...changes.keys()].sort()) {
      const { target, label } = changes.get(key)!;
      const { target_type, target_key } = target;
      const where = { user_id: user, target_type, target_key };
      if (label === undefined) {
        removed += await follows.destroy({ where, transaction });
      } else {
        const [record, created] = await follows.findOrCreate({
          where, defaults: { source_urn: urnPrefix + 'follow:' + target_type + ':' + encodeURIComponent(target_key),
            label, created_at: new Date() }, transaction,
        });
        if (!created && record.get({ plain: true }).label !== label) await record.update({ label }, { transaction });
        added += Number(created);
      }
    }
    return { added, removed };
  });
}

export async function personalFollows(data: InsightsData, owner: string) {
  const follows: FollowTarget[] = [];
  for await (const row of data.rows(FOLLOW_TABLE, { user_id: owner }, ['id', 'target_type', 'target_key', 'label'])) {
    const target = addTarget.safeParse({
      target_type: row.target_type, target_key: row.target_key, label: row.label ?? row.target_key,
    });
    if (target.success) follows.push(target.data);
  }
  return follows;
}

const taxonomyTypes: Partial<Record<string, FollowType>> = {
  productFamilies: 'product_family', industries: 'industry', applications: 'application',
};

export async function listFollows(data: InsightsData, owner: string) {
  const [items, companies, taxonomy] = await Promise.all([
    personalFollows(data, owner),
    (async () => {
      const candidates: { target: FollowTarget; score: number }[] = [];
      for await (const row of data.liveRows(tables.companies)) {
        const payload = mirrorPayload(row);
        const target = addTarget.safeParse({ target_type: 'company', target_key: row.source_id, label: payload.name });
        if (!target.success) continue;
        const score = (payload.relation === 'key' ? 10_000 : 0) + (typeof payload.productCount === 'number' ? payload.productCount : 0);
        candidates.push({ target: target.data, score });
      }
      candidates.sort((a, b) => b.score - a.score || a.target.label.localeCompare(b.target.label, 'zh-CN'));
      return candidates.map(({ target }) => target);
    })(),
    (async () => {
      const candidates: (FollowTarget & { group?: string; order: number })[] = [];
      const productLines = new Map<string, string>();
      for await (const row of data.liveRows(tables.taxonomy)) {
        const payload = mirrorPayload(row);
        if (row.node_type === 'productLines' && row.source_id && triageText(100).safeParse(payload.name).success) {
          productLines.set(row.source_id, stringValue(payload.name));
        }
        if (payload.mergedInto || payload.status === 'inactive' || payload.status === 'archived') continue;
        const target = addTarget.safeParse({
          target_type: taxonomyTypes[row.node_type ?? ''], target_key: row.source_id, label: payload.name,
        });
        if (target.success) candidates.push({
          ...target.data, group: stringValue(payload.productLineId), order: Number(payload.order) || 0,
        });
      }
      return candidates.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, 'zh-CN'))
        .map(({ order, group, ...target }) => ({ ...target, ...(group && productLines.has(group) ? { group: productLines.get(group) } : {}) }));
    })(),
  ]);
  const existing = new Set(items.map(followKey));
  const recommendations: (FollowTarget & { group?: string })[] = [];
  for (const type of followTypes) {
    const candidates = type === 'company' ? companies : taxonomy;
    recommendations.push(...candidates.filter((target) => target.target_type === type && !existing.has(followKey(target))).slice(0, 6));
  }
  return { items, recommendations };
}

const channelKeys = Object.keys(channels) as [Channel, ...Channel[]];
const tabKeys = Object.keys(readerTabs) as [ReaderTab, ...ReaderTab[]];
export const newsInput = z.object({
  tab: z.enum(tabKeys).default('all'), channel: z.enum(channelKeys).optional(), category: cleanText(80).optional(),
  q: cleanText(120).optional(), sourceId: sourceId.optional(), companyId: sourceId.optional(),
  cluster: z.literal('1').optional(), storyId: sourceId.optional(),
  cursor: z.string().min(1).max(128).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(15),
}).strict().refine(({ cursor, cluster, storyId, page }) => !cursor || (!cluster && !storyId && page === 1));

type NewsPosition = { time: number | null; id: string };

function position(row: DatabaseRow): NewsPosition {
  const value = row.published_at;
  const time = value == null ? null : value instanceof Date ? value.getTime() : Date.parse(String(value));
  return { time, id: String(row.id) };
}

// Bind the position and initial count to the query without echoing search text or owner IDs.
// This is a checksum only. Every read reapplies visibility and personal filters.
function newsCursor(scope: string, { time, id }: NewsPosition, total: number) {
  const body = `v1.${time}.${id}.${total}`;
  return body + '.' + createHash('sha256').update(scope).update(body).digest('base64url');
}

function parseCursor(scope: string, cursor: string) {
  const match = /^v1\.(null|-?\d{1,16})\.([1-9]\d{0,18})\.([1-9]\d{0,15})\.[\w-]{43}$/.exec(cursor);
  if (!match) throw new WorkbenchError(400, 'invalid_cursor');
  const time = match[1] === 'null' ? null : Number(match[1]);
  const id = match[2], total = Number(match[3]);
  if ((time !== null && !Number.isFinite(new Date(time).getTime())) || !Number.isSafeInteger(total) ||
      BigInt(id) > (1n << 63n) - 1n || newsCursor(scope, { time, id }, total) !== cursor) {
    throw new WorkbenchError(400, 'invalid_cursor');
  }
  return { time, id, total };
}

function afterPosition({ time, id }: NewsPosition) {
  const lt = Symbol.for('lt');
  const smallerId = { [lt]: id };
  if (time === null) return { published_at: null, id: smallerId };
  const published = new Date(time);
  return { [Symbol.for('or')]: [
    { published_at: { [lt]: published } }, { published_at: published, id: smallerId }, { published_at: null },
  ] };
}

const highSignal = new Set(['product', 'technology', 'case-study', 'merger', 'standard', 'policy', 'earnings']);
export function newsScore(payload: JsonObject, keyCompany = false) {
  const summary = stringValue(payload.summary).trim();
  return Number(keyCompany) * 3 + Number(highSignal.has(categoryKey(payload.category))) * 2 +
    Number(summary.length >= 45 && summary !== stringValue(payload.title)) + Number(Boolean(newsInsight(payload)));
}

function matchingFollow(payload: JsonObject, follows: FollowTarget[], companyIds: string[], searchable: string[]) {
  return follows.some(({ target_type, target_key, label }) => {
    if (target_type === 'company') return companyIds.includes(target_key);
    if (target_type === 'keyword') {
      return target_key.startsWith(SOURCE_FOLLOW_PREFIX)
        ? normalized(payload.sourceName) === normalized(target_key.slice(SOURCE_FOLLOW_PREFIX.length))
        : searchable.some((value) => value.includes(normalized(target_key)));
    }
    const refs = newsTopicIds(payload, target_type);
    if (refs.length) return refs.includes(target_key);
    const term = normalized(label);
    if (!term || term === normalized(target_key)) return false;
    return searchable.slice(0, 3).some((value) => {
      if (!/^[\x00-\x7F]+$/.test(term)) return value.includes(term);
      return value.split(/[^a-z0-9_-]+/).includes(term) || (term.includes(' ') && (' ' + value + ' ').includes(' ' + term + ' '));
    });
  });
}

const like = Symbol.for('like');
const isSqlSearchTerm = (term: string) => Boolean(term) && !/[\\\0]/.test(term);
const containsSearch = (term: string) => ({ reader_search: { [like]: '%' + term + '%' } });

function followingSearch(follows: FollowTarget[]) {
  const terms = [...new Set(follows.flatMap(({ target_type, target_key, label }) => {
    if (target_type === 'keyword') return [normalized(target_key.startsWith(SOURCE_FOLLOW_PREFIX)
      ? target_key.slice(SOURCE_FOLLOW_PREFIX.length) : target_key)];
    if (target_type === 'company') return [normalized(target_key)];
    return [normalized(target_key), normalized(label)].filter(Boolean);
  }))];
  // The SQL predicate is a superset of the exact owner-specific follow rules.
  return terms.every(isSqlSearchTerm) ? terms.map(containsSearch) : undefined;
}

const clusterCandidates = 500;
const filteredBatchSize = 250;
const newsUrnRoot = urnPrefix + 'news:';
const oneOf = Symbol.for('in');
const cardFields = ['id', 'title', 'summary', ...insightFields, ...mediaFields.cover, ...mediaFields.sourceLogo, 'category', 'companies', 'sourceName', 'sourceChannel',
  'sourceType', 'url', 'siteUrl', 'publishedAt'];

export async function listNews(data: InsightsData, owner: string, input: z.infer<typeof newsInput>) {
  const { tab, channel, category, q, page, pageSize, sourceId, companyId, cluster, storyId } = input;
  const scope = JSON.stringify([owner, tab, channel, category, q, sourceId, companyId]);
  const cursor = input.cursor ? parseCursor(scope, input.cursor) : undefined;
  const emptyPage = { items: [], total: 0, page, pageSize, ...(!cluster && { hasMore: false, nextCursor: null }) };
  const where: Record<string, unknown> = { reader_visible: true, ...(sourceId && !storyId && { source_id: sourceId }) };
  const query = normalized(q);
  const requestedCategory = categoryKey(category);
  if (category && !requestedCategory.includes('\0')) where.reader_category = requestedCategory;
  // LIKE only narrows the SQL batch; the exact normalized substring check still runs below.
  if (isSqlSearchTerm(query)) Object.assign(where, containsSearch(query));
  if (companyId && !query && isSqlSearchTerm(normalized(companyId))) Object.assign(where, containsSearch(normalized(companyId)));
  const offset = (page - 1) * pageSize;
  const attributes = data.mirrorAttributes(tab === 'following'
    ? [...cardFields, ...new Set(Object.values(newsTopicFields).flat())] : cardFields, SEARCH_COLUMNS_BY_TABLE[tables.news]);
  const order = data.publicationOrder();
  const readPage = (limit: number, offset = 0, after?: NewsPosition) => data.readLiveRows(tables.news,
    after ? { ...where, [Symbol.for('and')]: [afterPosition(after)] } : where, { attributes, order, limit, offset });
  const filtered = tab !== 'all' || Boolean(channel || category || q || companyId);
  const dbPage = !filtered && !cluster && !storyId;
  const hours = storyId || cluster ? await eventWindowHours(data.db) : defaultWindowHours;
  let focus: Awaited<ReturnType<InsightsData['findEntity']>> | undefined;
  if (storyId) {
    try {
      focus = await data.findEntity('news', storyId);
    } catch (error) {
      if (!(error instanceof WorkbenchError) || error.status !== 404) throw error;
      return { items: [], timeline: [] };
    }
    const time = parseBeijingTime(stringValue(mirrorPayload(focus).publishedAt));
    if (Number.isFinite(time)) {
      const storyWindow = hours * 3_600_000;
      where.published_at = { [Symbol.for('gte')]: new Date(time - storyWindow), [Symbol.for('lte')]: new Date(time + storyWindow) };
    } else where.source_id = storyId;
  }
  const watched = new Set<string>();
  if (tab === 'starred') {
    for await (const row of data.rows(TRIAGE_TABLE, { user_id: owner, status: 'watchlist' }, ['id', 'source_urn'])) {
      const urn = stringValue(row.source_urn);
      if (!urn.startsWith(newsUrnRoot)) continue;
      try { watched.add(decodeURIComponent(urn.slice(newsUrnRoot.length))); } catch { continue; }
    }
    if (sourceId && !storyId && !watched.has(sourceId)) return emptyPage;
    if (!where.source_id) where.source_id = { [oneOf]: [...watched] };
  }

  const followsRead = personalFollows(data, owner);
  if (tab === 'following') {
    const followed = await followsRead;
    if (!followed.length) return storyId ? { items: [], timeline: [] } : emptyPage;
    const matches = followingSearch(followed);
    if (matches) Object.assign(where, { [Symbol.for('or')]: matches });
  }
  const companies = new Map<string, ReturnType<typeof mirrorItem>>();
  const [follows, latest, total] = await Promise.all([
    followsRead,
    dbPage ? readPage(cursor ? pageSize + 1 : pageSize, offset, cursor) : storyId || cluster && !filtered ? readPage(clusterCandidates) : undefined,
    dbPage && !cursor ? data.countLiveRows(tables.news, where) : undefined,
  ]);
  const loadCompanies = async (ids?: string[]) => {
    if (ids?.length === 0) return;
    for await (const row of data.liveRows(tables.companies, ids ? { source_id: { [oneOf]: ids } } : {},
      data.mirrorAttributes(['website', 'relation', ...mediaFields.logo], ['id', 'source_id', 'section']))) {
      if (row.source_id) companies.set(row.source_id, mirrorItem(row));
    }
  };
  if (channel || tab === 'featured') await loadCompanies();

  const channelFor = (payload: JsonObject, ids: string[]) => {
    const hosts = new Set(ids.flatMap((id) => {
      const href = externalLink(companies.get(id)?.payload.website);
      return href ? [new URL(href).hostname.replace(/^www\./, '')] : [];
    }));
    return newsChannel(payload, hosts);
  };
  const candidates: { item: ReturnType<typeof mirrorItem>; ids: string[] }[] = [];
  let matched = 0;
  let last: NewsPosition | undefined;
  function collect(rows: Awaited<ReturnType<typeof readPage>>) {
    for (const row of rows) {
      if (cluster && !storyId && candidates.length >= clusterCandidates) break;
      const item = mirrorItem(row);
      if (!item.sourceId) continue;
      const { payload } = item;
      const refs = namedRefs(payload.companies);
      const ids = refs.map(({ id }) => id).filter(Boolean);
      if (companyId && !ids.includes(companyId)) continue;
      if (category && (Object.hasOwn(categoryLabels, requestedCategory)
        ? categoryKey(payload.category) !== requestedCategory : payload.category !== category)) continue;
      if (channel && channelFor(payload, ids) !== channel) continue;
      const searchable = query || tab === 'following' ? newsSearchFields(payload, refs) : [];
      if (query && !searchable.some((value) => value.includes(query))) continue;
      if (tab === 'starred' && !watched.has(item.sourceId)) continue;
      if (tab === 'following' && !matchingFollow(payload, follows, ids, searchable)) continue;
      if (tab === 'featured' && newsScore(payload, ids.some((id) => companies.get(id)?.payload.relation === 'key')) < 1) continue;
      if (storyId || cluster || (dbPage || matched >= offset) && candidates.length < pageSize) {
        candidates.push({ item, ids });
        last = position(row);
      }
      matched++;
      if (cursor && matched > pageSize) break;
    }
  }
  if (latest) {
    collect(latest);
    if (focus && !latest.some((row) => row.source_id === storyId)) collect([focus]);
  } else {
    let after: NewsPosition | undefined = cursor;
    for (;;) {
      const batch = await readPage(filteredBatchSize, 0, after);
      collect(batch);
      if (batch.length < filteredBatchSize || cluster && candidates.length >= clusterCandidates || cursor && matched > pageSize) break;
      after = position(batch.at(-1)!);
    }
  }

  const statuses = new Map<string, string>();
  const urnBySource = new Map(candidates.flatMap(({ item }) => {
    try { return [[item.sourceId, buildInsightsUrn('news', item.sourceId, 4096)] as const]; } catch { return []; }
  }));
  await Promise.all([
    !channel && tab !== 'featured' ? loadCompanies([...new Set(candidates.flatMap(({ ids }) => ids))]) : undefined,
    (async () => {
      if (!urnBySource.size) return;
      for await (const row of data.rows(TRIAGE_TABLE, { user_id: owner, source_urn: { [oneOf]: [...urnBySource.values()] } },
        ['id', 'source_urn', 'status'])) {
        statuses.set(stringValue(row.source_urn), stringValue(row.status));
      }
    })(),
  ]);
  const followKeys = new Set(follows.map(followKey));
  const items = candidates.map(({ item, ids }) => {
    const triage = statuses.get(urnBySource.get(item.sourceId) ?? '') ?? null;
    const parsedTarget = addTarget.safeParse(newsFollowTarget(item.payload));
    const target = parsedTarget.success ? parsedTarget.data : undefined;
    const logoCompanyId = ids.find((id) => companies.get(id)?.hasLogo);
    return { ...item, logoCompanyId, channel: channelFor(item.payload, ids), triage, target, followed: Boolean(target && followKeys.has(followKey(target))) };
  });
  if (storyId) return storyTimeline(items, storyId, hours);
  if (cluster) {
    const stories = clusterStories(items, hours);
    return { items: stories.slice(offset, offset + pageSize).map(({ primary, related }) => ({ ...primary, related })),
      total: stories.length, page, pageSize };
  }
  // Legacy pages count all matches. Continuations only need one more exact match.
  const count = cursor?.total ?? total ?? matched;
  const hasMore = Boolean(last) && (cursor ? matched > pageSize : offset + items.length < count);
  return { items, total: count, page, pageSize, hasMore, nextCursor: hasMore && last ? newsCursor(scope, last, count) : null };
}
