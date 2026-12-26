import { describe, expect, it, vi } from 'vitest';
import { createWorkbenchActions, type ActionContext } from '../src/server/actions';
import { CONVERSION_TABLE, DIGEST_TABLE, FOLLOW_TABLE, INSIGHTS_COLLECTIONS, TRIAGE_TABLE, WATERMARK_TABLE } from '../src/server/collections';
import { registerSharedInsightsOntologyActions } from '../src/server/ontology-conversions';
import { enforceNativeWriteBoundary } from '../src/server/plugin';
import type { EntitySection } from '../src/server/sync/contracts';
import { NativeSyncStorage, type NativeDatabase } from '../src/server/sync/native-storage';
import { InsightsSyncScheduler } from '../src/server/sync/scheduler';
import { InsightsSyncEngine, type Fetcher } from '../src/server/sync/sync-engine';
import { protectMirrorModel } from '../src/server/sync/write-boundary';
import { InsightsData } from '../src/server/workbench-data';
import { ENV, NEWS, NEXT_PROJECTION, NOW, page, PRODUCT, PROJECTION, respond, TENDER } from './fixtures';
import { FakeDatabase } from './native-host-fixture';

// The separate ontology-core integration in actions.test.ts needs INSIGHTS_ONTOLOGY_CORE_DIR
// plus @nocobase/resourcer and @nocobase/acl. L0 always runs against the in-memory host.
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const admin = { currentUser: { id: 11 }, currentRole: 'insights_admin' };
const reader = { currentUser: { id: 42 }, currentRole: 'insights_reader' };
const viewer = { currentUser: { id: 43 }, currentRole: 'insights_viewer' };
type Action = keyof ReturnType<typeof createWorkbenchActions>;
const reads = new Set<Action>(['list', 'listNews', 'listFollows', 'listDigests', 'productImage', 'overview']);

function reject(status: number, message: string): never {
  throw Object.assign(new Error(message), { status });
}

function fixture() {
  const db = new FakeDatabase();
  for (const { currentUser, currentRole } of [reader, viewer, admin]) {
    db.roleGrants.set(String(currentUser.id), [currentRole]);
  }
  for (const definition of INSIGHTS_COLLECTIONS) {
    const { model } = db.collection(definition);
    if (definition.readOnly) protectMirrorModel(model);
  }
  const native = db as unknown as NativeDatabase;
  const upstream = vi.fn<Fetcher>();
  const images = vi.fn<typeof fetch>();
  const manager = {};
  const engine = new InsightsSyncEngine({
    env: ENV, now: () => new Date(NOW), storage: new NativeSyncStorage(native), fetcher: upstream,
  });
  const scheduler = new InsightsSyncScheduler(() => engine);
  const actions = createWorkbenchActions(new InsightsData(native), scheduler, manager, ENV, images);
  const rows = (table: string) => db.getCollection(table)!.model.rows.map(row => row.values);

  async function request(name: Action, values: Record<string, unknown>, state = reader) {
    const headers = new Headers();
    const ctx: ActionContext = {
      state, action: { params: { values } }, request: { method: reads.has(name) ? 'GET' : 'POST', query: values },
      body: null, set: (key, value) => headers.set(key, value), throw: reject,
    };
    await actions[name](ctx, async () => {});
    return { body: ctx.body, headers };
  }

  async function call(name: Exclude<Action, 'productImage'>, values: Record<string, unknown>, state = reader) {
    const { body } = await request(name, values, state);
    return (body as { data: Record<string, unknown> }).data;
  }

  async function sync(section: EntitySection, items: unknown[]) {
    upstream.mockResolvedValueOnce(respond(page(section, items)));
    await expect(call('syncNow', { section }, admin)).resolves.toMatchObject({
      results: [{ section, mode: 'full', asOf: PROJECTION, created: items.length }],
    });
  }

  return { db, rows, call, request, sync, engine, upstream, images, manager };
}

describe('L0-I01 partitioned mirrors and read-only access', () => {
  it('replays each delta without rewriting rows or colliding across market partitions', async () => {
    const { rows, sync, engine, upstream } = fixture();
    const market = {
      id: 'shared-1', name: '初始分类', parentId: null, kind: null, description: null, counts: {}, topCompanies: [],
    };
    const partitions = [
      ['news', 'ins_news_items', NEWS, { ...NEWS, title: '新版行业动态' }],
      ['tenders', 'ins_tenders', TENDER, { ...TENDER, budget: 9500 }],
      ['industries', 'ins_markets', market, { ...market, name: '检测行业' }],
      ['applications', 'ins_markets', market, { ...market, name: '测量应用' }],
    ] as const;
    for (const [section, , original] of partitions) await sync(section, [original]);
    for (const [section, table, original, updated] of partitions) {
      const watermark = () => rows(WATERMARK_TABLE).filter(row => row.section === section);
      expect(watermark()).toMatchObject([{ as_of: PROJECTION, revision: 1 }]);
      const batch = page(section, [{ ...updated, changedAt: NEXT_PROJECTION }], null, NEXT_PROJECTION);
      for (const [since, revision, writes] of [[PROJECTION, 2, 1], [NEXT_PROJECTION, 3, 0]] as const) {
        upstream.mockResolvedValueOnce(respond(batch));
        await expect(engine.sync(section)).resolves.toMatchObject({
          mode: 'incremental', asOf: NEXT_PROJECTION, writes, updated: writes, created: 0, deleted: 0, skipped: 1 - writes,
        });
        expect(upstream.mock.calls.at(-1)![0].searchParams.get('updated_since')).toBe(since);
        // Successful replay advances the optimistic revision even with no mirror writes.
        expect(watermark()).toMatchObject([{ as_of: NEXT_PROJECTION, revision }]);
        expect(rows(table).filter(row => row.section === section)).toMatchObject([{
          source_id: original.id, changed_at: NEXT_PROJECTION, deleted: false, payload_json: updated,
        }]);
      }
    }
    expect(rows(WATERMARK_TABLE)).toHaveLength(partitions.length);
    expect(rows('ins_markets')).toMatchObject([
      { section: 'industries', source_id: market.id, payload_json: { name: '检测行业' } },
      { section: 'applications', source_id: market.id, payload_json: { name: '测量应用' } },
    ]);
  });

  it.each([reader, viewer])('rejects sync and direct mirror updates by $currentRole', async state => {
    const { call, sync, upstream, rows } = fixture();
    await expect(call('syncNow', { section: 'news' }, state)).rejects.toMatchObject({ status: 403, message: 'access_denied' });
    expect(upstream).not.toHaveBeenCalled();
    await sync('news', [NEWS]);
    await expect(call('list', { collection: 'ins_news_items' }, state)).resolves.toMatchObject({ total: 1 });
    const next = vi.fn();
    for (const resourceName of [WATERMARK_TABLE, 'ins_news_items', 'ins_tenders', 'ins_markets', 'ins_products']) {
      await expect(enforceNativeWriteBoundary({
        state, action: { resourceName, actionName: 'update' }, throw: reject,
      }, next)).rejects.toMatchObject({ status: 403 });
    }
    expect(next).not.toHaveBeenCalled();
    expect(rows('ins_news_items')).toMatchObject([{ source_id: NEWS.id, payload_json: NEWS }]);
  });

  it('keeps only domestic office details and scrubs personal data before storage and display', async () => {
    const { call, rows, sync } = fixture();
    const email = ['synthetic', 'example.org'].join('@');
    const contacts = { agency: '示例采购中心', contactName: '合成联系人', email };
    await sync('tenders', [
      { ...TENDER, contacts }, { ...TENDER, id: 'global:1', region: 'overseas', contacts },
    ]);
    expect(rows('ins_tenders').map(row => (row.payload_json as { contacts: unknown }).contacts))
      .toEqual([{ agency: contacts.agency }, {}]);
    await sync('news', [{ ...NEWS, summary: email, companies: [{ id: 'vendor', email }] }]);
    await sync('products', [{ ...PRODUCT, name: email, aliases: ['TEST-L2', email] }]);
    for (const [collection, sourceId, field, value] of [
      ['ins_news_items', NEWS.id, 'title', NEWS.title], ['ins_products', PRODUCT.id, 'model', PRODUCT.model],
    ]) {
      const detail = await call('list', { collection, sourceId });
      expect(detail).toMatchObject({ total: 1, items: [{ sourceId, payload: { [field]: value } }] });
      expect(JSON.stringify([rows(collection), detail])).not.toContain(email);
    }
  });
});

describe('L0-I02 personal triage and follows', () => {
  it('restores the pre-star status and isolates both users on the same story and follow target', async () => {
    const { call, sync, rows } = fixture();
    await sync('news', [NEWS]);
    const story = { section: 'news', sourceId: NEWS.id };
    const target = { target_type: 'keyword', target_key: 'source:' + NEWS.sourceName, label: NEWS.sourceName };
    const review = { status: 'useful', note: '核对技术参数', tags: ['技术'] };
    const { sourceUrn } = await call('triage', { ...story, ...review }, reader);
    await call('triage', { ...story, status: 'watchlist' }, reader);
    await call('toggleFollow', { ...target, following: true }, reader);
    // Both native tables store the owner_user_id contract as user_id.
    expect(rows(TRIAGE_TABLE)).toMatchObject([{
      user_id: '42', source_urn: sourceUrn, status: 'watchlist', previous_status: review.status,
    }]);
    const feed = (state: typeof reader) => call('listNews', { tab: 'all' }, state);
    await expect(feed(reader)).resolves.toMatchObject({ items: [{ sourceId: NEWS.id, triage: 'watchlist', followed: true }] });
    await expect(feed(viewer)).resolves.toMatchObject({ items: [{ sourceId: NEWS.id, triage: null, followed: false }] });
    await expect(call('listFollows', {}, viewer)).resolves.toMatchObject({ items: [] });
    await call('triage', { ...story, status: 'noise', note: '重复资讯' }, viewer);
    await call('toggleFollow', { ...target, following: true }, viewer);
    expect(rows(FOLLOW_TABLE)).toMatchObject([{ ...target, user_id: '42' }, { ...target, user_id: '43' }]);
    await expect(call('triage', { ...story, status: null }, reader)).resolves.toMatchObject({ currentStatus: review.status });
    await call('toggleFollow', { ...target, following: false }, viewer);
    expect(rows(TRIAGE_TABLE)).toMatchObject([
      { ...review, user_id: '42', source_urn: sourceUrn, previous_status: null },
      { status: 'noise', note: '重复资讯', user_id: '43', source_urn: sourceUrn },
    ]);
    expect(rows(FOLLOW_TABLE)).toMatchObject([{ ...target, user_id: '42' }]);
    await expect(feed(reader)).resolves.toMatchObject({ items: [{ triage: review.status, followed: true }] });
    await expect(feed(viewer)).resolves.toMatchObject({ items: [{ triage: 'noise', followed: false }] });
    await expect(call('list', { collection: TRIAGE_TABLE }, viewer)).resolves.toMatchObject({
      total: 1, items: [{ status: 'noise', note: '重复资讯' }],
    });
  });
});

describe('L0-I03 conversion receipts', () => {
  it('rejects an ambiguous model code, then converts to the explicit entity exactly once', async () => {
    const { db, sync, call, manager, rows } = fixture();
    await sync('products', [{
      ...PRODUCT, companyId: 'vendor-1', productLine: '传感器',
      specs: [{
        key: 'frequency', label: '频率', value: 12, unit: 'Hz', condition: null,
        sourceUrl: 'https://example.org/spec', sourceUrls: [], verification: 'verified',
      }],
    }]);
    const catalog = db.collection({
      name: 'ont_product_models', loadedFromCollectionManager: false, uiManageable: false, readOnly: true, fields: [],
    });
    const targetModelId = '00000000-0000-4000-8000-000000000002';
    for (const entity_id of ['00000000-0000-4000-8000-000000000001', targetModelId]) {
      await catalog.model.create({
        entity_id, model_code: 'MODEL-A', valid_at: new Date('2020-01-01'), invalid_at: null, expired_at: null,
      }, {});
    }
    const product = { action: 'product_to_benchmark', sourceId: PRODUCT.id };
    const completed = { status: 'completed' as const, targetRef: 'benchmark-1' };
    const submit = vi.fn(async () => completed);
    const unregister = registerSharedInsightsOntologyActions(manager, {
      product_to_benchmark: submit, tender_to_opportunity: vi.fn(), market_to_planning_gap: vi.fn(),
    });
    try {
      await expect(call('convertToOntology', { ...product, targetModelCode: 'MODEL-A' }))
        .rejects.toMatchObject({ status: 409, message: 'product_model_ambiguous' });
      expect(rows(CONVERSION_TABLE)).toEqual([]);
      expect(submit).not.toHaveBeenCalled();
      const input = { ...product, targetModelId };
      const receipt = await call('convertToOntology', input);
      expect(receipt).toMatchObject({ ...completed, idempotencyKey: expect.any(String) });
      const original = structuredClone(rows(CONVERSION_TABLE));
      expect(original).toMatchObject([{
        action: product.action, user_id: '42', status: completed.status, target_ref: completed.targetRef,
        idempotency_key: receipt.idempotencyKey, payload_json: { targetEntityId: targetModelId },
      }]);
      await expect(call('convertToOntology', input)).rejects.toMatchObject({ status: 409, message: 'duplicate_conversion' });
      expect(submit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        idempotencyKey: receipt.idempotencyKey, payload: expect.objectContaining({ targetEntityId: targetModelId }),
      }));
      expect(rows(CONVERSION_TABLE)).toEqual(original);
    } finally {
      unregister();
    }
  });

  it('returns the same queued tender receipt without claiming completion or creating another order', async () => {
    const { call, sync, rows } = fixture();
    await sync('tenders', [TENDER]);
    const input = { action: 'tender_to_opportunity', sourceId: TENDER.id };
    const queued = await call('convertToOntology', input);
    expect(queued).toMatchObject({ status: 'queued_for_target', idempotencyKey: expect.any(String) });
    expect(queued.targetRef).toBeUndefined();
    const originalId = rows(CONVERSION_TABLE)[0].id;
    await expect(call('convertToOntology', input)).resolves.toEqual(queued);
    expect(rows(CONVERSION_TABLE)).toMatchObject([{
      id: originalId, user_id: '42', action: input.action, idempotency_key: queued.idempotencyKey,
      status: 'queued_for_target', target_ref: null, payload_json: { sourceId: TENDER.id },
    }]);
  });
});

describe('L0-I04 published digests, company and exhibition mirrors, and news search', () => {
  it('selects an older published issue by key and hides valid draft content even on direct lookup', async () => {
    const { db, call, rows } = fixture();
    const editions = db.getCollection(DIGEST_TABLE)!.model;
    for (const [date, issue_no, status, title] of [
      ['2026-12-01', 71, 'published', '行业日报首篇'],
      ['2026-12-02', 72, 'published', '行业日报续篇'],
      ['2026-12-03', 73, 'draft', '未发布的草稿内容'],
    ] as const) {
      await editions.create({
        user_id: '11', kind: 'daily', edition_key: 'daily:' + date, issue_no, status, period_label: date,
        published_at: new Date(date), origin: 'upstream', source_count: 1, read_minutes: 1,
        sections_json: [{ title: '技术', items: [{ section: 'news', title }] }],
      }, {});
    }
    const issues = [{ edition_key: 'daily:2026-12-02', issue_no: 72 }, { edition_key: 'daily:2026-12-01', issue_no: 71 }];
    const original = structuredClone(rows(DIGEST_TABLE));
    for (const state of [reader, viewer]) {
      const lookup = (editionKey: string) => call('listDigests', { kind: 'daily', editionKey }, state);
      const published = await lookup(issues[1].edition_key);
      expect(published).toMatchObject({
        canGenerate: false, issues, edition: { ...issues[1], highlights_json: [{ title: '行业日报首篇' }] },
      });
      const draft = await lookup('daily:2026-12-03');
      expect(draft).toMatchObject({ issues, edition: null });
      expect(JSON.stringify([published, draft])).not.toContain('未发布的草稿内容');
      await expect(call('generateDigest', { kind: 'daily', period: '2026-12-03' }, state))
        .rejects.toMatchObject({ status: 403, message: 'access_denied' });
    }
    expect(rows(DIGEST_TABLE)).toEqual(original);
  });

  it('finds companies and exhibitions by keyword and resolves only the requested sourceId', async () => {
    const { call, sync } = fixture();
    const company = {
      id: 'vendor-1', name: '示例仪器厂商', registeredName: null, shortName: null, aliases: [], region: null,
      country: null, website: null, relation: null, industries: [], markets: [], productCount: null,
      revenue: null, headcount: null, facts: [],
    };
    const show = {
      id: 'show-1', nameZh: '仪器技术展', nameEn: null, shortName: null, edition: 2, startDate: '2026-12-01',
      endDate: '2026-12-03', city: null, country: null, venue: null, website: null, lines: [], industries: [],
      applications: [], participants: [{ companyId: company.id, companyName: company.name, booth: 'A1' }],
    };
    await sync('companies', [company, { ...company, id: 'vendor-10', name: '其他厂商' }]);
    await sync('exhibitions', [show, { ...show, id: 'show-10', nameZh: '其他展会', participants: [] }]);
    for (const [collection, payload] of [['ins_companies', company], ['ins_exhibitions', show]] as const) {
      for (const query of [{ q: '仪器' }, { sourceId: payload.id }]) {
        await expect(call('list', { collection, ...query })).resolves.toMatchObject({
          total: 1, items: [{ sourceId: payload.id, payload }],
        });
      }
    }
  });

  it('intersects keyword, channel and category and proxies only the matching approved cover', async () => {
    const { call, sync, request, images } = fixture();
    const article = { ...NEWS, id: 'story:1', title: '精密测量技术发布', category: 'tech', sourceChannel: 'website' };
    const cover = ENV.INSIGHTS_WORKBENCH_DATA_API_URL + '/news/story%3A1/thumbnail';
    await sync('news', [
      { ...article, thumbnailUrl: cover },
      { ...article, id: 'story:10', sourceChannel: 'filing', thumbnailUrl: cover },
      { ...article, id: 'story:2', category: 'event', thumbnailUrl: 'https://example.org/api/data/v1/news/story%3A2/thumbnail' },
      { ...article, id: 'story:3', title: '材料测试技术发布' },
    ]);
    const result = await call('listNews', { q: '精密测量', channel: 'official', category: '技术' });
    expect(result).toMatchObject({ total: 1, items: [{ sourceId: article.id, channel: 'official', hasCover: true }] });
    const detail = await call('list', { collection: 'ins_news_items', sourceId: article.id });
    expect(detail).toMatchObject({ total: 1, items: [{ sourceId: article.id, payload: { title: article.title } }] });
    expect(JSON.stringify([result, detail])).not.toContain('/api/data/v1/');
    const image = (source_id: string) => request('productImage', { kind: 'cover', source_id });
    for (const id of ['story:10', 'story:2']) {
      await expect(image(id)).rejects.toMatchObject({ status: 404, message: 'image_not_found' });
    }
    expect(images).not.toHaveBeenCalled();
    const headers = { 'content-type': 'image/png' };
    const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1]);
    images.mockResolvedValueOnce(new Response(bytes, { headers }));
    const response = await image(article.id);
    expect(images).toHaveBeenCalledExactlyOnceWith(new URL(cover), expect.objectContaining({ redirect: 'error' }));
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    const chunks = [];
    for await (const chunk of response.body as AsyncIterable<Uint8Array>) chunks.push(chunk);
    expect(Buffer.concat(chunks)).toEqual(Buffer.from(bytes));
    images.mockResolvedValueOnce(new Response('<svg/>', { headers }));
    await expect(image(article.id)).rejects.toMatchObject({ status: 415, message: 'image_type_unsupported' });
  });
});
