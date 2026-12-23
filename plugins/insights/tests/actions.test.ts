import { tenderDaysLeft, tenderStage } from '../src/shared/catalog';
import type { DigestIssue } from '../src/shared/digests';
import { landingReads } from '../src/shared/landing-reads';
import { buildSync } from 'esbuild';
import { performance as elapsed } from 'node:perf_hooks';
import { createRequire } from 'node:module';
import { runInThisContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorkbenchActions, type ActionContext } from '../src/server/actions';
import { insightsAccess } from '../src/server/roles';
import { eventWindowHours } from '../src/server/settings';
import { CONVERSION_TABLE, DIGEST_TABLE, FOLLOW_TABLE, INSIGHTS_COLLECTIONS, TRIAGE_TABLE } from '../src/server/collections';
import { digestIndexFields } from '../src/server/digest-index';
import { registerSharedInsightsOntologyActions, type SharedInsightsOntologyActions } from '../src/server/ontology-conversions';
import type { JsonObject } from '../src/server/sync/contracts';
import { NativeSyncStorage, type NativeDatabase } from '../src/server/sync/native-storage';
import { newsCatalogFields, newsReaderFields, productCatalogFields } from '../src/server/company-mirror';
import { InsightsSyncScheduler } from '../src/server/sync/scheduler';
import { InsightsSyncEngine, type Fetcher } from '../src/server/sync/sync-engine';
import { mediaImagePath } from '../src/server/product-image-path';
import { InsightsData } from '../src/server/workbench-data';
import { workbenchRegistration } from '../src/server/workbench-registration';
import { ENV, NEWS, NEXT_PROJECTION, NOW, page, PRODUCT, PROJECTION, respond, TAXONOMY, TENDER, TOKEN } from './fixtures';
import { FakeDatabase } from './native-host-fixture';
import { shellProtocol } from './shell-protocol-fixture';

type Values = Record<string, unknown>;
type Name = keyof ReturnType<typeof createWorkbenchActions>;
const root = { currentUser: { id: 11 }, currentRole: 'root' };
const employee = { currentUser: { id: 42 }, currentRole: 'insights_reader' };
const readActions = new Set<Name>(['overview', 'list', 'productImage', 'listNews', 'listFollows', 'listDigests']);
const now = Date.now();
const digestIssues = (response: unknown) => (response as { body: { data: { issues: DigestIssue[] } } }).body.data.issues;

function fixture(manager: object = {}) {
  const db = new FakeDatabase();
  db.roleGrants.set('11', ['root']);
  db.roleGrants.set('42', ['insights_reader']);
  db.roleGrants.set('43', ['insights_reader']);
  for (const collection of INSIGHTS_COLLECTIONS) db.collection(collection);
  const data = new InsightsData(db as unknown as NativeDatabase);
  const engineSync = vi.fn(async (section: string, _options?: { forceFullResync?: boolean; signal?: AbortSignal }) => ({
    section, mode: 'incremental' as const, asOf: PROJECTION, created: 2, updated: 1, deleted: 1, skipped: 0, writes: 4,
  }));
  const scheduler = new InsightsSyncScheduler(() => ({ sync: engineSync as never }));
  const fetcher = vi.fn<typeof fetch>();
  const actions = createWorkbenchActions(data, scheduler, manager, ENV, fetcher);
  function seed(name: string, values: Values) {
    const table = db.getCollection(name) ?? db.collection({
      name, loadedFromCollectionManager: false, readOnly: false, uiManageable: false, fields: [],
    });
    table.model.rows.push(new table.model({ id: table.model.nextId++, ...values }));
  }
  function mirror(name: string, section: string, payload: Values, extra: Values = {}) {
    const catalog = section === 'news' ? { ...newsCatalogFields(payload as JsonObject), ...newsReaderFields(payload as JsonObject, extra.source_id ?? payload.id) }
      : section === 'products' ? productCatalogFields(payload as JsonObject) : {};
    const digest = section === 'news' || section === 'tenders'
      ? digestIndexFields(section, payload as JsonObject, extra.source_id ?? payload.id) : {};
    seed(name, { section, source_id: payload.id, deleted: false, payload_json: payload, ...catalog, ...digest, ...extra });
  }
  async function call(name: Name, values: Values = {}, state: ActionContext['state'] = employee, method?: string) {
    const header = new Headers();
    const read = readActions.has(name);
    const ctx: ActionContext = {
      state, action: { params: { values } }, request: { method: method ?? (read ? 'GET' : 'POST'), query: values }, body: null,
      set: (key, value) => header.set(key, value),
      throw: (status, message) => { throw Object.assign(new Error(message), { status }); },
    };
    let response: { status: number; error: string; headers: Headers } | undefined;
    await actions[name](ctx, async () => {}).catch((error: Error & { status: number }) => {
      if (error.status === 401 || error.status === 403) expect(ctx.body).toBeNull();
      response = { status: error.status, error: error.message, headers: header };
    });
    return response ?? { status: 200, body: ctx.body, headers: header };
  }
  const rows = (name: string) => db.getCollection(name)?.model.rows.map(({ values }) => values);
  return { db, data, engineSync, scheduler, manager, fetcher, actions, seed, mirror, call, rows };
}

describe('news cursor pagination', () => {
  async function read(call: ReturnType<typeof fixture>['call'], query: Values) {
    const result = await call('listNews', query);
    expect(result.status).toBe(200);
    return (result as { body: { data: {
      items: { sourceId: string }[]; total: number; nextCursor: string | null; hasMore: boolean;
    } } }).body.data;
  }

  it('seeks through equal dates and null dates across insertions without repeating the boundary', async () => {
    const { call, db, mirror } = fixture();
    const add = (id: string, publishedAt: string | null) => mirror('ins_news_items', 'news', { ...NEWS, id, publishedAt });
    add('old', PROJECTION);
    add('a', NEXT_PROJECTION);
    add('undated-a', null);
    add('b', NEXT_PROJECTION);
    add('c', NEXT_PROJECTION);
    add('undated-b', null);
    const model = db.getCollection('ins_news_items')!.model;
    const count = vi.spyOn(model, 'count');
    const find = vi.spyOn(model, 'findAll');
    const first = await read(call, { pageSize: 2 });
    expect(first).toMatchObject({ total: 6, hasMore: true, nextCursor: expect.any(String) });
    add('fresh', NOW);
    add('new-tie', NEXT_PROJECTION);
    const second = await read(call, { cursor: first.nextCursor, pageSize: 2 });
    const third = await read(call, { cursor: second.nextCursor, pageSize: 1 });
    const last = await read(call, { cursor: third.nextCursor, pageSize: 1 });
    expect([first, second, third, last].flatMap(p => p.items.map(item => item.sourceId)))
      .toEqual(['c', 'b', 'a', 'old', 'undated-b', 'undated-a']);
    expect(last).toMatchObject({ total: 6, hasMore: false, nextCursor: null });
    expect(count).toHaveBeenCalledOnce();
    expect(find.mock.calls.map(([options]) => [options.limit, options.offset])).toEqual([[2, 0], [3, 0], [2, 0], [2, 0]]);
  });

  it('continues after exact matches across SQL batches with personal and channel filters', async () => {
    const { call, seed, mirror } = fixture();
    seed(FOLLOW_TABLE, { user_id: '42', target_type: 'keyword', target_key: '行业', label: '行业' });
    for (let i = 0; i < 255; i++) mirror('ins_news_items', 'news', {
      ...NEWS, id: 'batch-' + i, publishedAt: PROJECTION, sourceChannel: [0, 2, 254].includes(i) ? 'website' : 'filing',
    });
    const filters = { tab: 'following', channel: 'official', pageSize: 1 };
    const first = await read(call, filters);
    const second = await read(call, { ...filters, cursor: first.nextCursor });
    const last = await read(call, { ...filters, cursor: second.nextCursor });
    expect([first, second, last].flatMap(p => p.items.map(item => item.sourceId)))
      .toEqual(['batch-254', 'batch-2', 'batch-0']);
    expect(last).toMatchObject({ total: 3, hasMore: false, nextCursor: null });
    expect(await read(call, { ...filters, page: 2 })).toMatchObject({ items: second.items, total: 3, hasMore: true });
    expect(await read(call, { tab: 'starred', sourceId: NEWS.id })).toMatchObject({ items: [], hasMore: false, nextCursor: null });
  });

  it('rejects invalid, cross-owner and cross-filter cursors and keeps story and cluster paging separate', async () => {
    const { call, mirror } = fixture();
    for (const id of ['one', 'two']) mirror('ins_news_items', 'news', { ...NEWS, id });
    const query = { q: '行业', pageSize: 1 };
    const { nextCursor: cursor } = await read(call, query);
    expect(cursor).toEqual(expect.any(String));
    for (const change of [
      { cursor: '' }, { cursor: 'bad' }, { cursor: cursor!.replace('.2.', '.1.') }, { cursor: 'x'.repeat(129) },
      { q: '进展' }, { channel: 'media' }, { category: 'industry' }, { tab: 'following' },
      { sourceId: 'one' }, { companyId: 'other' }, { page: 2 }, { cluster: '1' }, { storyId: 'two' },
    ]) {
      expect(await call('listNews', { ...query, cursor, ...change })).toMatchObject({ status: 400 });
    }
    expect(await call('listNews', { ...query, cursor }, root)).toMatchObject({ status: 400 });
    const cluster = await read(call, { cluster: '1', pageSize: 1 });
    expect(cluster).not.toHaveProperty('nextCursor');
    expect(cluster).not.toHaveProperty('hasMore');
  });
});

describe('news and company media projections', () => {
  const base = ENV.INSIGHTS_WORKBENCH_DATA_API_URL;
  const origin = new URL(base).origin;
  const routes = [
    { kind: 'cover', field: 'thumbnailUrl', id: 'post:1', path: '/api/data/v1/news/post%3A1/thumbnail' },
    { kind: 'sourceLogo', field: 'sourceLogoUrl', id: 'post:1', path: '/api/data/v1/news/post%3A1/source-logo' },
    { kind: 'logo', field: 'logoUrl', id: 'company:1', path: '/api/data/v1/companies/company%3A1/logo' },
  ] as const;

  it.each(routes)('accepts only the canonical route for $kind and its entity', ({ kind, field, id, path }) => {
    const parse = (value: string) => mediaImagePath(kind, { [field]: value }, id, true);
    expect(parse(origin + path)).toBe(path);
    expect(parse(path)).toBe(path);
    for (const value of [
      'https://example.org' + path, origin + path + '?extra=1', path + '#fragment', path.replace('%3A1', '%3A2'),
      path.replace('/v1/', '/v1/other/../'), origin + path.replace('/v1/', '/v1/other/../'), path + '/image',
    ]) expect(parse(value)).toBeNull();
  });

  it('syncs and proxies only approved bytes, then clears all three routes on withdrawal', async () => {
    const { db, call, rows, fetcher } = fixture();
    const upstream = vi.fn<Fetcher>();
    const engine = new InsightsSyncEngine({
      env: ENV, now: () => new Date(NOW), fetcher: upstream, storage: new NativeSyncStorage(db as unknown as NativeDatabase),
    });
    const [cover, source, logo] = routes;
    const company = {
      id: logo.id, name: '示例厂商', registeredName: null, shortName: null, aliases: [], region: null, country: null,
      website: null, relation: null, industries: [], markets: [], productCount: null, revenue: null, headcount: null, facts: [],
    };
    const privateText = ['synthetic', 'example.org'].join('@');
    const insight = '测量带宽提升 20%，支持并行采样。';
    const news = {
      ...NEWS, id: cover.id, insight, sourceChannel: 'website', sourceName: 'YouTube', tags: ['private-label'],
      summary: privateText, companies: [{ id: company.id, name: company.name, email: privateText, tags: ['nested-label'] }],
    };
    const filing = { ...NEWS, id: 'post:2', insight, sourceChannel: 'filing', sourceName: '官网' };
    upstream.mockResolvedValueOnce(respond(page('companies', [{ ...company, logoUrl: origin + logo.path }])));
    upstream.mockResolvedValueOnce(respond(page('news', [
      { ...news, thumbnailUrl: origin + cover.path, sourceLogoUrl: source.path }, filing,
    ])));
    await engine.sync('companies');
    await engine.sync('news');
    const stored = () => rows('ins_news_items')!.find(row => row.source_id === news.id)!;
    expect(stored().payload_json).toMatchObject({
      insight, sourceChannel: 'website', thumbnailUrl: cover.path, sourceLogoUrl: source.path,
    });
    expect(rows('ins_companies')![0].payload_json).toMatchObject({ logoUrl: logo.path });
    const list = () => call('listNews', { channel: 'official', q: '测量带宽' });
    const companies = () => call('list', { collection: 'ins_companies', sourceId: company.id });
    const result = await list();
    expect(result).toMatchObject({ body: { data: { total: 1, items: [{
      channel: 'official', hasCover: true, hasLogo: true, logoCompanyId: company.id, payload: { insight, sourceChannel: 'website' },
    }] } } });
    expect(await companies()).toMatchObject({ body: { data: { items: [{ hasLogo: true }] } } });
    expect(await call('listNews', { channel: 'earnings' })).toMatchObject({ body: { data: { total: 1, items: [{
      channel: 'earnings', payload: { insight, sourceChannel: 'filing' },
    }] } } });
    const detail = await call('list', { collection: 'ins_news_items', sourceId: news.id });
    expect(detail).toMatchObject({ body: { data: { items: [{ payload: { insight, sourceChannel: 'website' } }] } } });
    for (const value of [privateText, 'private-label', 'nested-label', '"tags"']) {
      expect(JSON.stringify([stored(), result, detail])).not.toContain(value);
    }
    expect(JSON.stringify([result, detail, await companies()])).not.toContain('/api/data/v1/');
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1]);
    for (const { kind, id, path } of routes) {
      fetcher.mockResolvedValueOnce(new Response(png, { headers: { 'content-type': 'image/png' } }));
      const response = await call('productImage', { kind, source_id: id });
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(fetcher).toHaveBeenLastCalledWith(new URL(origin + path), expect.objectContaining({ redirect: 'error' }));
      const chunks = [];
      for await (const chunk of (response as { body: AsyncIterable<Uint8Array> }).body) chunks.push(chunk);
      expect(Buffer.concat(chunks)).toEqual(Buffer.from(png));
    }
    upstream.mockResolvedValueOnce(respond(page('news', [
      { ...news, changedAt: NEXT_PROJECTION, thumbnailUrl: null, sourceLogoUrl: null },
    ], null, NEXT_PROJECTION)));
    upstream.mockResolvedValueOnce(respond(page('companies', [
      { ...company, changedAt: NEXT_PROJECTION, logoUrl: null },
    ], null, NEXT_PROJECTION)));
    await engine.sync('news');
    await engine.sync('companies');
    expect(stored().payload_json).toMatchObject({ thumbnailUrl: null, sourceLogoUrl: null });
    expect(rows('ins_companies')![0].payload_json).toMatchObject({ logoUrl: null });
    expect(await list()).toMatchObject({ body: { data: { items: [{ hasLogo: false, hasCover: false, logoCompanyId: undefined }] } } });
    expect(await companies()).toMatchObject({ body: { data: { items: [{ hasLogo: false }] } } });
    for (const { kind, id } of routes) {
      expect(await call('productImage', { kind, source_id: id })).toMatchObject({ status: 404 });
    }
    expect(fetcher).toHaveBeenCalledTimes(routes.length);
  });
});

describe('live Insights role checks', () => {
  const digest = { kind: 'daily', period: '2026-12-02' };
  const sync = { sections: 'news' };

  it('keeps legacy database stubs scoped to verified roles without Sequelize', async () => {
    const { db } = fixture();
    const stub = { getRepository: db.getRepository.bind(db) } as unknown as NativeDatabase;
    expect(await insightsAccess(stub, '42', employee)).toEqual({ admin: false });
    expect(await insightsAccess(stub, '42', root)).toBeNull();
    expect(await eventWindowHours(stub)).toBe(72);
  });

  it('applies read and admin overrides independently, including empty rules and cached capabilities', async () => {
    const { call, db, actions, engineSync } = fixture();
    const state = { ...employee, currentRole: 'curator' };
    db.roleGrants.set('42', ['curator', 'admin']);
    const read = { domain: 'insights', action: 'read', allowedRoles: ['curator', 'root'] };
    const admin = { domain: 'insights', action: 'admin', allowedRoles: ['curator'] };
    const setRules = (...rules: typeof read[]) => db.sequelize.query.mockResolvedValue([{ payload: { rules } }]);

    setRules(read);
    expect(await call('listDigests', {}, state)).toMatchObject({ body: { data: { canGenerate: false } } });
    expect(await call('syncNow', sync, state)).toMatchObject({ status: 403 });
    expect(await call('overview', {}, root)).toMatchObject({ body: { data: { canSync: true } } });
    setRules(read, admin);
    expect(await call('listDigests', {}, state)).toMatchObject({ body: { data: { canGenerate: true } } });
    expect(await call('syncNow', sync, state)).toMatchObject({ status: 200 });
    expect(await call('generateDigest', digest, root)).toMatchObject({ status: 403 });
    expect(await call('syncNow', sync, root)).toMatchObject({ status: 403 });
    for (const scope of [
      { currentRole: '__union__', currentRoles: ['admin'] }, { authTokenRole: 'admin' },
      { authTokenRole: '__union__' }, { isApiKey: true },
    ]) expect(await call('overview', {}, { ...state, ...scope })).toMatchObject({ status: 403 });

    setRules({ ...admin, allowedRoles: [] });
    expect(await call('overview', {}, root)).toMatchObject({ body: { data: { canSync: false } } });
    setRules({ ...read, allowedRoles: [] });
    expect(Object.keys(actions)).toHaveLength(12);
    for (const name of Object.keys(actions) as Name[]) {
      expect(await call(name, {}, root)).toMatchObject({ status: 403, error: 'access_denied' });
    }
    expect(engineSync).toHaveBeenCalledOnce();
    expect(db.sequelize.query).toHaveBeenCalledWith(expect.stringContaining('wb_platform_configs'),
      { type: 'SELECT', bind: ['platform', 'rbac_policies'] });
  });

  it('uses defaults only for absent rules or a missing platform table and rejects corrupt policies', async () => {
    const { call, db } = fixture();
    const query = db.sequelize.query;
    const other = { domain: 'other', action: 'read', allowedRoles: [] };
    query.mockResolvedValueOnce([{ payload: { rules: [other] } }])
      .mockRejectedValueOnce({ original: { code: '42P01' } })
      .mockRejectedValueOnce(new Error('SQLITE_ERROR: no such table: wb_platform_configs'));
    for (let i = 0; i < 3; i++) expect(await call('overview', {}, root)).toMatchObject({ status: 200 });
    for (const payload of [null, {}, { rules: [other, other] }, { rules: [{ ...other, allowedRoles: 'root' }] }]) {
      query.mockResolvedValueOnce([{ payload }]);
      expect(await call('overview', {}, root)).toMatchObject({ status: 403 });
    }
    query.mockRejectedValueOnce({ parent: { code: '42501' } }).mockResolvedValueOnce(undefined);
    for (let i = 0; i < 2; i++) expect(await call('overview', {}, root)).toMatchObject({ status: 403 });
  });

  it.each([[], ['rd_viewer'], ['qms_viewer']].map(roles => ({ roles })))(
    'denies all actions before validation or business reads for grants $roles', async ({ roles }) => {
      const { actions, call, db, data, engineSync, fetcher } = fixture();
      db.roleGrants.set('42', roles);
      const overview = vi.spyOn(data, 'overview');
      const state = { ...employee, currentRole: '__union__', currentRoles: [...roles, 'root', 'insights_reader'] };
      for (const name of Object.keys(actions) as Name[]) {
        await expect(call(name, {}, state)).resolves.toMatchObject({ status: 403, error: 'access_denied' });
      }
      expect(overview).not.toHaveBeenCalled();
      expect(engineSync).not.toHaveBeenCalled();
      expect(fetcher).not.toHaveBeenCalled();
    },
  );

  it.each(['insights_reader', 'insights_viewer'])('allows personal actions but denies management for %s', async role => {
    const { call, db, engineSync, rows } = fixture();
    db.roleGrants.set('42', ['member', role]);
    const state = { ...employee, currentRole: role };
    await expect(call('overview', {}, state)).resolves.toMatchObject({ status: 200, body: { data: { canSync: false } } });
    await expect(call('toggleFollow', { target_type: 'keyword', target_key: '声学', label: '声学' }, state))
      .resolves.toMatchObject({ status: 200, body: { data: { following: true } } });
    expect(rows(FOLLOW_TABLE)).toMatchObject([{ user_id: '42' }]);
    await expect(call('generateDigest', digest, state)).resolves.toMatchObject({ status: 403 });
    await expect(call('syncNow', sync, state)).resolves.toMatchObject({ status: 403 });
    expect(engineSync).not.toHaveBeenCalled();
    expect(rows(DIGEST_TABLE)).toEqual([]);
  });

  it.each(['root', 'admin', 'insights_admin'])('allows %s without a base role to generate and sync', async role => {
    const { call, db, mirror } = fixture();
    db.roleGrants.set('42', [role]);
    const state = { ...employee, currentRole: role };
    mirror('ins_news_items', 'news', { ...NEWS, publishedAt: '2026-12-02T09:00:00Z' });
    await expect(call('generateDigest', digest, state)).resolves.toMatchObject({ status: 200, body: { data: { created: true } } });
    await expect(call('syncNow', sync, state)).resolves.toMatchObject({ status: 200 });
  });

  it('rechecks a stale union session before using cached pages, capabilities or management actions', async () => {
    const { call, db } = fixture();
    const state = { ...employee, currentRole: '__union__', currentRoles: ['member', 'admin', 'insights_reader'] };
    db.roleGrants.set('42', ['member', 'admin', 'insights_reader']);
    await expect(call('listDigests', {}, state)).resolves.toMatchObject({ body: { data: { canGenerate: true } } });
    await expect(call('overview', {}, state)).resolves.toMatchObject({ body: { data: { canSync: true } } });
    db.roleGrants.set('42', ['insights_reader']);
    await expect(call('listDigests', {}, state)).resolves.toMatchObject({ body: { data: { canGenerate: false } } });
    await expect(call('overview', {}, state)).resolves.toMatchObject({ body: { data: { canSync: false } } });
    await expect(call('generateDigest', digest, state)).resolves.toMatchObject({ status: 403 });
    await expect(call('syncNow', sync, state)).resolves.toMatchObject({ status: 403 });
    db.roleGrants.delete('42');
    await expect(call('listDigests', {}, state)).resolves.toMatchObject({ status: 403 });
    await expect(call('overview', {}, state)).resolves.toMatchObject({ status: 403 });
  });

  it('narrows DB roles by explicit, union and API key scopes', async () => {
    const { call, db } = fixture();
    db.roleGrants.set('42', ['admin', 'insights_reader', 'rd_viewer']);
    const admin = { ...employee, currentRole: 'admin', currentRoles: ['admin'] };
    for (const state of [
      { ...admin, currentRole: 'rd_viewer' },
      { ...admin, currentRole: '__union__', currentRoles: ['rd_viewer'] },
      { ...admin, authTokenRole: 'rd_viewer' },
      { ...admin, authTokenRole: '__union__' },
      { ...admin, isApiKey: true },
      { currentUser: employee.currentUser },
    ]) {
      await expect(call('overview', {}, state)).resolves.toMatchObject({ status: 403 });
    }
    const reader = { ...admin, authTokenRole: 'insights_reader' };
    await expect(call('overview', {}, reader)).resolves.toMatchObject({ status: 200, body: { data: { canSync: false } } });
    await expect(call('syncNow', sync, reader)).resolves.toMatchObject({ status: 403 });
    await expect(call('generateDigest', digest, reader)).resolves.toMatchObject({ status: 403 });
  });

  it('fails closed when membership is unavailable without exposing lookup errors', async () => {
    const { call, db } = fixture();
    vi.spyOn(db, 'getRepository').mockReturnValueOnce(undefined).mockReturnValueOnce({
      find: async () => { throw new Error('internal lookup detail'); },
    });
    await expect(call('overview', {}, root)).resolves.toMatchObject({ status: 403, error: 'access_denied' });
    await expect(call('syncNow', sync, root)).resolves.toMatchObject({ status: 403, error: 'access_denied' });
  });
});

describe('landing list cache', () => {
  afterEach(() => vi.useRealTimers());

  it('coalesces default list actions, serves warm pages under 20 ms and expires at 30 s', async () => {
    const { call, mirror } = fixture();
    mirror('ins_news_items', 'news', { ...NEWS, publishedAt: new Date(now - 1000).toISOString() });
    mirror('ins_products', 'products', PRODUCT);
    mirror('ins_tenders', 'tenders', TENDER);
    mirror('ins_markets', 'industries', { id: 'fixture', name: '行业' });
    mirror('ins_companies', 'companies', { id: 'vendor', name: '示例厂商' });
    vi.useFakeTimers({ now });
    const queries = new Map([...landingReads.values()].flat().filter(([action]) =>
      action === 'list' || action === 'listNews' || action === 'listDigests').map(query => [JSON.stringify(query), query]));
    expect(queries.size).toBe(9);
    const medians: number[] = [];
    for (const [key, [name, input]] of queries) {
      const load = async () => {
        const result = await call(name, { ...input });
        if (!('body' in result)) throw new Error(key + ' failed: ' + result.error);
        return (result.body as { data: object }).data;
      };
      const [cold, concurrent] = await Promise.all([load(), load()]);
      expect(concurrent, key).toBe(cold);
      vi.setSystemTime(Date.now() + 29_999);
      const samples = [];
      for (let i = 0; i < 9; i++) {
        const start = elapsed.now();
        const warm = await load();
        samples.push(elapsed.now() - start);
        expect(warm, key).toBe(cold);
      }
      medians.push(samples.sort((a, b) => a - b)[4]);
      vi.setSystemTime(Date.now() + 1);
      expect(await load(), key).not.toBe(cold);
      vi.setSystemTime(Date.now() + 30_000);
    }
    console.info('Slowest warm action median (ms)', Math.max(...medians).toFixed(3));
    expect(Math.max(...medians)).toBeLessThan(20);
  });

  it('scopes hits by owner and capabilities and evicts after writes and scheduled sync', async () => {
    const { call, db, mirror, scheduler } = fixture();
    const reads = vi.spyOn(db.getCollection('ins_news_items')!.model, 'findAll');
    mirror('ins_news_items', 'news', NEWS);
    await call('listNews');
    await call('listNews', { page: '1', tab: 'all' });
    expect(reads).toHaveBeenCalledTimes(1);
    await call('listNews', {}, { ...employee, currentUser: { id: 43 } });
    expect(reads).toHaveBeenCalledTimes(2);
    await expect(call('triage', { section: 'news', sourceId: NEWS.id, status: 'watchlist' }))
      .resolves.toMatchObject({ status: 200 });
    await expect(call('listNews')).resolves.toMatchObject({ body: { data: { items: [{ triage: 'watchlist' }] } } });
    expect(reads).toHaveBeenCalledTimes(3);
    await scheduler.run(['news']);
    await call('listNews');
    expect(reads).toHaveBeenCalledTimes(4);
    db.roleGrants.set('42', ['insights_reader', 'admin']);
    await expect(call('listDigests', {}, { ...employee, currentRole: 'admin' }))
      .resolves.toMatchObject({ body: { data: { canGenerate: true } } });
    await expect(call('listDigests')).resolves.toMatchObject({ body: { data: { canGenerate: false } } });
  });

  it('does not retain failed reads, searches, or later pages', async () => {
    const { call, db } = fixture();
    const reads = vi.spyOn(db.getCollection('ins_news_items')!.model, 'findAll').mockRejectedValueOnce(new Error('fixture'));
    await expect(call('listNews')).resolves.toMatchObject({ status: 500 });
    await expect(call('listNews')).resolves.toMatchObject({ status: 200 });
    for (const input of [{ q: '设备' }, { page: 2 }]) {
      await call('listNews', input);
      await call('listNews', input);
    }
    expect(reads).toHaveBeenCalledTimes(6);
  });
});

describe('registered business actions', () => {
  it('unions selected values within each facet and intersects dimensions before pagination', async () => {
    const { call, mirror } = fixture();
    for (const [id, relation, country] of [
      ['a', 'key', 'CN'], ['b', 'partner', 'CN'], ['c', 'future', 'CN'], ['d', 'key', 'UK'],
    ]) {
      mirror('ins_companies', 'companies', { id, name: id, relation, country, industries: [id] });
      mirror('ins_products', 'products', { ...PRODUCT, id, companyId: id, productLine: 'L' + id });
    }
    const query = { collection: 'ins_companies', catalog: '1', pageSize: 1, sort: 'name', region: 'domestic' };
    const facets = JSON.stringify({ relation: ['key', 'partner'], market: ['industry:a', 'industry:b', 'industry:c', 'industry:d'] });
    await expect(call('list', { ...query, facets, page: 2 })).resolves.toMatchObject({
      body: { data: { total: 2, items: [{ sourceId: 'b' }] } },
    });
    await expect(call('list', { collection: 'ins_products', catalog: '1',
      facets: JSON.stringify({ companyId: ['a', 'b'], line: ['Lb', 'Lc'] }) })).resolves.toMatchObject({
      body: { data: { total: 1, items: [{ sourceId: 'b' }] } },
    });
    for (const invalid of [{ facets, relation: 'key' }, { facets: JSON.stringify({ industry: ['a', 'b'] }) },
      { facets: JSON.stringify({ line: ['a', ''] }) }, { facets, catalog: undefined }, { facets: 'invalid' }]) {
      await expect(call('list', { ...query, ...invalid })).resolves.toMatchObject({ status: 400 });
    }
  });

  it('counts each tender once across overlapping statuses and filters explicit procurement wording', async () => {
    const { call, mirror } = fixture();
    for (const [id, title, status] of [['a', '设备公开招标', 'closed'], ['b', '仪器询价', 'cancelled'],
      ['c', '仪器询价', 'awarded'], ['d', '采购', 'closed']]) {
      mirror('ins_tenders', 'tenders', { ...TENDER, id, title, status });
    }
    await expect(call('list', { collection: 'ins_tenders', catalog: '1',
      facets: JSON.stringify({ status: ['closed', 'canceled'], tenderType: ['公开招标', '询价'] }) }))
      .resolves.toMatchObject({ body: { data: { total: 2, tenderFacets: {
        stages: { all: 3, closed: 2, canceled: 1, awarded: 1 },
        types: expect.arrayContaining([{ code: '询价', label: '询价', count: 2 }]),
      } } } });
  });


  it('counts products by line, merged family and vendor, filters numeric specs, and preserves the evidence chain', async () => {
    const { call, mirror } = fixture();
    const tax = (nodeType: string, payload: Values) => mirror('ins_taxonomy_nodes', 'taxonomy', payload, { node_type: nodeType });
    ['电声', '声像', '噪声', '数采', '传感', '算法', '其他'].forEach((name, i) =>
      tax('productLines', { id: 'L' + (i + 1), name: name + '产品线', order: i }));
    tax('productFamilies', { id: 'FL2', name: '手持声像仪', productLineId: 'L2' });
    tax('productFamilies', { id: 'FL1', name: '旧分类', productLineId: 'L2', mergedInto: 'FL2' });
    const sourceUrl = 'https://example.org/evidence/model';
    const spec = { key: 'microphones', label: '麦克风', value: 112, unit: '个', verification: 'verified',
      normalized: { value: 112, unit: '个' }, sourceUrl, sourceUrls: [sourceUrl, 'https://example.org/spec-sheet', 'javascript:alert(1)'] };
    mirror('ins_products', 'products', { ...PRODUCT, familyId: 'FL1', companyId: 'vendor', companyName: '示例厂商 / DEMOLAB', specs: [spec] },
      { image_proxy_url: '/api/data/v1/products/product%3A1/image' });
    mirror('ins_products', 'products', { ...PRODUCT, id: 'small', familyId: 'FL2', companyId: 'vendor', companyName: '示例厂商 / DEMOLAB',
      specs: [{ ...spec, value: 64, normalized: { value: 64, unit: '个' } }] });
    mirror('ins_products', 'products', { ...PRODUCT, id: 'other', productLine: 'L1', companyId: 'other' });
    const query = { collection: 'ins_products', catalog: '1', line: 'L2', family: 'FL2' };
    await expect(call('list', query)).resolves.toMatchObject({ body: { data: {
      total: 2, items: [{ productLineLabel: '声像', familyLabel: '手持声像仪', hasImage: true }, { sourceId: 'small' }],
      productFacets: { lines: expect.arrayContaining([{ code: 'L2', label: '声像', count: 2 }]),
        families: [{ code: 'FL2', label: '手持声像仪', count: 2 }],
        vendors: [{ code: 'vendor', label: '示例厂商 / DEMOLAB', count: 2 }], specs: [{ min: 64, max: 112, count: 2 }] },
    } } });
    await expect(call('list', { ...query, verification: 'verified', spec: JSON.stringify(['microphones', '个']), min: '100' }))
      .resolves.toMatchObject({ body: { data: { total: 1, items: [{ payload: { specs: [{
        sourceUrl, sourceUrls: [sourceUrl, 'https://example.org/spec-sheet'], normalized: { value: 112, unit: '个' },
      }] } }] } } });
  });

  it('ranks gallery images ahead of verified records without images and respects name sorting', async () => {
    const { call, mirror } = fixture();
    for (const [id, model, picture, vendor] of [
      ['verified', 'A1', false, 'vendor'], ['photo', 'B1', true, 'vendor'], ['outside', 'C1', true, 'other'],
    ] as const) mirror('ins_products', 'products', {
      ...PRODUCT, id, model, companyId: vendor, imageUrl: null,
      specs: picture ? [] : [{ key: 'frequency', verification: 'verified' }],
    }, { image_proxy_url: picture ? '/api/data/v1/products/' + id + '/image' : null });
    const query = { collection: 'ins_products', catalog: '1', companyId: 'vendor', pageSize: 1 };
    const hits = (sourceId: string) => ({ body: { data: { total: 2, items: [{ sourceId }],
      productFacets: { verification: expect.arrayContaining([expect.objectContaining({ code: 'pending', count: 1 })]) },
    } } });
    await expect(call('list', { ...query, sort: 'recommended' })).resolves.toMatchObject(hits('photo'));
    await expect(call('list', { ...query, sort: 'default', page: 2 })).resolves.toMatchObject(hits('verified'));
    await expect(call('list', { ...query, sort: 'name' })).resolves.toMatchObject(hits('verified'));
  });

  it('joins exhibitions only to company follows belonging to the authenticated viewer', async () => {
    const { call, mirror } = fixture();
    mirror('ins_exhibitions', 'exhibitions', { id: 'event-a', nameZh: '展会', participants: [{ companyId: 'vendor', companyName: '示例厂商' }],
      lines: ['L2'], website: 'javascript:alert(1)' });
    mirror('ins_taxonomy_nodes', 'taxonomy', { id: 'L2', name: '声像' }, { node_type: 'productLines' });
    await call('toggleFollow', { target_type: 'company', target_key: 'vendor', label: '示例厂商', following: true });
    const query = { collection: 'ins_exhibitions', report: 'exhibition_calendar' };
    await expect(call('list', query)).resolves.toMatchObject({ body: { data: { items: [{
      hasFollowedCompany: true, participants: [{ id: 'vendor', followed: true }], lines: [{ id: 'L2', name: '声像' }],
      payload: { website: null },
    }] } } });
    await expect(call('list', query, root)).resolves.toMatchObject({ body: { data: { items: [{ hasFollowedCompany: false }] } } });
  });

  it('derives coverage and detail links across market mirrors and taxonomy parents', async () => {
    const { call, mirror } = fixture();
    mirror('ins_markets', 'industries', { id: 'industry-page', taxonomyIds: ['parent', 'sibling'], name: '工业测试' });
    mirror('ins_markets', 'industries', { id: 'partner-page', taxonomyId: 'partners', name: '合作测试',
      topCompanies: ['partner'] });
    mirror('ins_markets', 'applications', { id: 'parent', name: '测试应用' });
    mirror('ins_taxonomy_nodes', 'taxonomy', { id: 'child', parentId: 'parent', name: '环境测试' }, { node_type: 'industries' });
    mirror('ins_taxonomy_nodes', 'taxonomy', { id: 'segment', industryId: 'child', name: '声场评估' }, { node_type: 'segments' });
    mirror('ins_taxonomy_nodes', 'taxonomy', { id: 'extra-segment', industryId: 'sibling', name: '绝缘测试' }, { node_type: 'segments' });
    mirror('ins_companies', 'companies', { id: 'vendor', name: '示例厂商', relation: 'key_competitor', industries: ['child', 'parent'] });
    mirror('ins_companies', 'companies', { id: 'partner', name: '示例合作厂商', relation: '合作伙伴', industries: ['partners'] });
    mirror('ins_products', 'products', { ...PRODUCT, id: 'partner-model', companyId: 'partner', industryId: 'partners' });
    mirror('ins_news_items', 'news', { ...NEWS, id: 'partner-news', companies: ['partner'], industries: ['partners'],
      publishedAt: new Date(now - 1000).toISOString() });
    mirror('ins_products', 'products', { ...PRODUCT, id: 'model-a', companyId: 'vendor' });
    for (const days of [1, 100]) mirror('ins_news_items', 'news', {
      ...NEWS, id: 'market-news-' + days, companies: ['vendor', 'vendor'],
      publishedAt: new Date(now - days * 86_400_000).toISOString(),
    });
    await expect(call('list', { collection: 'ins_markets', report: 'market_trends', section: 'industries' })).resolves.toMatchObject({
      body: { data: { trends: { coverage: [{ code: 'industry-page', count: 1, products: 1, activity: 1 }, { code: 'partner-page', count: 0, products: 0, activity: 0 }] } } },
    });
    await expect(call('list', { collection: 'ins_markets', report: 'market_catalog', section: 'industries', sourceId: 'industry-page' })).resolves.toMatchObject({
      body: { data: { items: [{ directionCount: 3, segments: [{ id: 'extra-segment' }, { id: 'segment' }],
        companyCount: 1, products: [{ id: 'model-a' }],
        activity: [{ sourceId: 'market-news-1' }] }] } },
    });
    await expect(call('list', { collection: 'ins_markets', report: 'market_catalog', section: 'industries', sourceId: 'partner-page' }))
      .resolves.toMatchObject({ body: { data: { items: [{ companies: [], products: [], activity: [] }] } } });
    await expect(call('list', { collection: 'ins_markets', report: 'market_catalog', section: 'applications' })).resolves.toMatchObject({
      body: { data: { items: [{ sourceId: 'parent', companyCount: 0, productCount: 0, activityCount: 0 }] } },
    });
  });

  it('links unmigrated edge display groups and children to authoritative taxonomy identifiers', async () => {
    const { call, mirror } = fixture();
    mirror('ins_markets', 'industries', { id: 'CI-energy', name: '能源行业' });
    mirror('ins_markets', 'industries', { id: 'CI-energy-chemical', parentId: 'CI-energy', name: '流程行业' });
    mirror('ins_markets', 'applications', { id: 'CA-structure-durability', name: '结构与耐久' });
    mirror('ins_taxonomy_nodes', 'taxonomy', { id: 'I6.2', parentId: 'I6', name: '工艺化工' }, { node_type: 'industries' });
    mirror('ins_taxonomy_nodes', 'taxonomy', { id: 'energy-segment', industryId: 'I6.2', applicationId: 'A5', name: '监测' },
      { node_type: 'segments' });
    mirror('ins_companies', 'companies', { id: 'vendor', name: '示例厂商', relation: 'rival', industries: ['I6.2'], markets: ['A5'] });
    for (const [section, sourceId] of [['industries', 'CI-energy'], ['industries', 'CI-energy-chemical'],
      ['applications', 'CA-structure-durability']]) {
      await expect(call('list', { collection: 'ins_markets', report: 'market_catalog', section, sourceId }))
        .resolves.toMatchObject({ body: { data: { items: [{ companyCount: 1, segments: [{ id: 'energy-segment' }] }] } } });
    }
  });

  it('uses the configured window for both clustering and timeline queries, including the exact cutoff', async () => {
    const { call, db, mirror } = fixture();
    for (const hours of [0, 24, 96]) {
      const published_at = new Date(now - hours * 3_600_000);
      mirror('ins_news_items', 'news', { ...NEWS, id: 'story-' + hours, title: '测量仪器设备升级',
        sourceName: '来源' + hours, publishedAt: published_at.toISOString() }, { published_at });
    }
    for (const [eventWindowHours, total, related] of [
      [23, 3, []], [24, 2, [24]], [96, 1, [24, 96]], [337, 2, [24]],
    ] as const) {
      db.sequelize.query.mockImplementation(async (_sql, { bind }) =>
        bind[1] === 'curation_settings' ? [{ payload: { eventWindowHours } }] : []);
      const refs = related.map(hours => ({ sourceId: 'story-' + hours }));
      expect(await call('listNews', { cluster: '1', pageSize: 1 })).toMatchObject({
        body: { data: { total, items: [{ sourceId: 'story-0', related: refs }] } },
      });
      expect(await call('listNews', { storyId: 'story-0' })).toMatchObject({ body: { data: { timeline: refs } } });
    }
    expect(db.sequelize.query).toHaveBeenCalledWith(expect.stringContaining('wb_platform_configs'),
      { type: 'SELECT', bind: ['insights', 'curation_settings'] });
  });

  it('clusters recent multi-source reports and keeps the detailed story timeline sorted', async () => {
    const { call, mirror } = fixture();
    for (const [id, hours, title, siteUrl] of [
      ['lead', 0, 'ExampleLab 发布 ModelSuite TEST-SIM+ 表面重网格器', 'https://example.org/blog'],
      ['same-site', 3, 'ModelSuite TEST-SIM+ 表面重网格器更新', 'https://www.example.org/engineering'],
      ['report', 12, 'ModelSuite TEST-SIM+ 表面重网格器更新', 'https://example.net/'],
      ['report-alias', 16, 'ModelSuite TEST-SIM+ 表面重网格器更新', 'https://www.example.net/posts'],
      ['different', 24, 'ExampleLab 参加轨道交通大会', 'https://example.com/'],
      ['old', 73, 'ExampleLab 发布 ModelSuite TEST-SIM+ 表面重网格器', 'https://example.com/'],
    ] as const) mirror('ins_news_items', 'news', {
      ...NEWS, id, title, siteUrl, sourceName: id, companies: ['examplelab'], publishedAt: new Date(now - hours * 3_600_000).toISOString(),
    });
    await expect(call('listNews', { cluster: '1', pageSize: 1 })).resolves.toMatchObject({
      body: { data: { total: 3, items: [{ sourceId: 'lead', related: [{ sourceId: 'report' }] }] } },
    });
    await expect(call('listNews', { storyId: 'lead' })).resolves.toMatchObject({
      body: { data: { items: [{ sourceId: 'lead' }], timeline: [{ sourceId: 'report' }] } },
    });
  });

  it('keeps distinct events for the same product and year out of both story views', async () => {
    const { call, mirror } = fixture();
    const headlines = [
      ['webinar', 'ExampleLab ModelSuite TEST-SIM+ 2026 电池热设计线上研讨会报名', 'https://example.org/'],
      ['patch', 'ExampleLab ModelSuite TEST-SIM+ 2026 发布安全补丁', 'https://example.net/'],
      ['webinar-report', 'ModelSuite TEST-SIM+ 电池热设计线上研讨会报名 2026', 'https://example.com/'],
    ] as const;
    headlines.forEach(([id, title, siteUrl], index) => mirror('ins_news_items', 'news', {
      ...NEWS, id, title, siteUrl, sourceName: id, companies: [{ id: 'examplelab', name: 'ExampleLab' }],
      publishedAt: new Date(now - index * 3_600_000).toISOString(),
    }));
    await expect(call('listNews', { cluster: '1' })).resolves.toMatchObject({
      body: { data: { total: 2, items: [
        { sourceId: 'webinar', related: [{ sourceId: 'webinar-report' }] },
        { sourceId: 'patch', related: [] },
      ] } },
    });
    await expect(call('listNews', { storyId: 'webinar' })).resolves.toMatchObject({
      body: { data: { timeline: [{ sourceId: 'webinar-report' }] } },
    });
    await expect(call('listNews', { storyId: 'patch' })).resolves.toMatchObject({
      body: { data: { timeline: [] } },
    });
  });

  it('joins each company’s activity once, counts the last 90 days and combines company filters', async () => {
    const { call, mirror } = fixture();
    mirror('ins_taxonomy_nodes', 'taxonomy', { id: 'L2', name: '声像' }, { node_type: 'productLines' });
    mirror('ins_taxonomy_nodes', 'taxonomy', { id: 'market-a', name: '声学研发' }, { node_type: 'applications' });
    mirror('ins_companies', 'companies', { id: 'examplelab', name: 'ExampleLab', aliases: ['示例实验室'], relation: 'key', country: '德国',
      markets: ['market-a'], facts: [{ name: '总部', value: '德国', sourceUrl: 'https://example.org/company' }] });
    mirror('ins_companies', 'companies', { id: 'brand-b', name: 'Brand B', relation: 'future', region: 'domestic', productCount: 5 });
    mirror('ins_products', 'products', { ...PRODUCT, companyId: 'examplelab', productLine: 'L2' });
    const days = [1, 4, 7, 9, 100, -1];
    for (const day of days) mirror('ins_news_items', 'news', { ...NEWS, id: 'news-' + day, title: '动态 ' + day,
      publishedAt: new Date(now - day * 86_400_000).toISOString(), companies: [{ id: 'examplelab' }, '示例实验室'] });
    const query = { collection: 'ins_companies', catalog: '1' };
    await expect(call('list', { ...query, region: 'overseas', relation: 'key', market: 'market-a', line: 'L2' }))
      .resolves.toMatchObject({ body: { data: { total: 1, items: [{ sourceId: 'examplelab', productCount: 1,
        activity: { count: 4, latest: [{ sourceId: 'news-1' }, { sourceId: 'news-4' }, { sourceId: 'news-7' }] },
        payload: { facts: [{ sourceUrl: 'https://example.org/company' }] },
      }], companyFacets: { markets: [{ code: 'application:market-a', label: '声学研发', count: 1 }] } } } });
    await expect(call('list', { ...query, sort: 'models' })).resolves.toMatchObject({ body: { data: {
      items: [{ sourceId: 'brand-b' }, { sourceId: 'examplelab' }],
    } } });
  });

  it('scopes deep-linked company detail and model queries to the target and removes cold news in the database', async () => {
    const { call, db, mirror } = fixture();
    const productModel = db.getCollection('ins_products')!.model;
    const newsModel = db.getCollection('ins_news_items')!.model;
    const products = vi.spyOn(productModel, 'findAll');
    const news = vi.spyOn(newsModel, 'findAll');
    const target = 'examplelab';
    mirror('ins_companies', 'companies', { id: target, name: 'ExampleLab', aliases: ['示例实验室'] });
    mirror('ins_companies', 'companies', { id: 'other', name: 'Other' });
    mirror('ins_products', 'products', { ...PRODUCT, companyId: target });
    mirror('ins_products', 'products', { ...PRODUCT, id: 'old-name-product', companyName: '示例实验室' });
    mirror('ins_products', 'products', { ...PRODUCT, id: 'other-product', companyId: 'other' });
    for (const [id, daysAgo, companies] of [
      ['target-news', 1, [target]], ['alias-news', 2, [{ companyName: '示例实验室' }]],
      ['cold-news', 91, [target]], ['future-news', -1, [target]], ['other-news', 1, ['other']],
    ] as const) mirror('ins_news_items', 'news', {
      ...NEWS, id, companies, publishedAt: new Date(now - daysAgo * 86_400_000).toISOString(),
    });
    await expect(call('list', { collection: 'ins_companies', catalog: '1', sourceId: target }))
      .resolves.toMatchObject({ body: { data: { total: 1, items: [{ sourceId: target, productCount: 2,
        activity: { count: 2, latest: [{ sourceId: 'target-news' }, { sourceId: 'alias-news' }] },
      }] } } });
    expect(products).toHaveBeenCalledTimes(1);
    expect(news).toHaveBeenCalledTimes(1);
    expect(products.mock.calls[0][0].where?.[Symbol.for('or')]).toEqual([
      { company_id: target }, { company_id: null, company_name_key: { [Symbol.for('in')]: [target, '示例实验室'] } },
    ]);
    expect(news.mock.calls[0][0].where).toHaveProperty('published_at');
    expect(news.mock.calls[0][0].where?.[Symbol.for('or')]).toHaveLength(2);
    expect((await products.mock.results[0].value as Values[]).map((row) => row.source_id))
      .toEqual(['old-name-product', PRODUCT.id]);
    expect((await news.mock.results[0].value as Values[]).map((row) => row.source_id))
      .toEqual(['alias-news', 'target-news']);
    await expect(call('list', { collection: 'ins_products', companyId: target }))
      .resolves.toMatchObject({ body: { data: { total: 1, items: [{ sourceId: PRODUCT.id }] } } });
    expect(products.mock.calls[1][0].where).toHaveProperty('company_id', target);
  });

  it('shares unambiguous company attribution and the date window between list and detail', async () => {
    const { call, db, mirror } = fixture();
    const companyReads = vi.spyOn(db.getCollection('ins_companies')!.model, 'findAll');
    mirror('ins_companies', 'companies', { id: 'maker-a', name: 'Maker A', aliases: ['共享别名', '别名 A'] });
    mirror('ins_companies', 'companies', { id: 'maker-b', name: 'Maker B', aliases: ['共享别名', '别名 B', 'maker-a'] });
    const sample = (id: string, companies: unknown[], ago = 1) =>
      mirror('ins_news_items', 'news', { ...NEWS, id, companies, publishedAt: new Date(now - ago).toISOString() });
    sample('ambiguous', ['共享别名']);
    sample('canonical', [{ id: 'maker-a', name: '共享别名' }]);
    sample('unique-a', [{ name: '别名 A' }]);
    sample('unique-b', ['别名 B']);
    sample('boundary', ['别名 A'], 90 * 86_400_000);
    const query = { collection: 'ins_companies', catalog: '1' };
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const list = await call('list', query);
    expect(list).toMatchObject({ body: { data: { items: [
      { sourceId: 'maker-a', activity: { count: 3 } }, { sourceId: 'maker-b', activity: { count: 1 } },
    ] } } });
    vi.setSystemTime(now + 5_000);
    await expect(call('list', { ...query, sourceId: 'maker-a' })).resolves.toMatchObject({ body: { data: {
      items: [{ sourceId: 'maker-a', activity: { count: 3, latest: expect.arrayContaining([{ sourceId: 'boundary', title: NEWS.title,
        publishedAt: new Date(now - 90 * 86_400_000).toISOString() }]) } }],
    } } });
    await expect(call('list', { ...query, sourceId: 'maker-b' })).resolves.toMatchObject({ body: { data: {
      items: [{ sourceId: 'maker-b', activity: { count: 1, latest: [{ sourceId: 'unique-b' }] } }],
    } } });
    expect(companyReads).toHaveBeenCalledTimes(1);
  });

  it('shares recent company aggregates across pages and invalidates on successful sync and expiry', async () => {
    const { call, db, engineSync, mirror } = fixture();
    const products = vi.spyOn(db.getCollection('ins_products')!.model, 'findAll');
    const news = vi.spyOn(db.getCollection('ins_news_items')!.model, 'findAll');
    mirror('ins_companies', 'companies', { id: 'examplelab', name: 'ExampleLab' });
    mirror('ins_companies', 'companies', { id: 'other', name: 'Other' });
    mirror('ins_news_items', 'news', { ...NEWS, companies: ['examplelab'], publishedAt: new Date(now - 2000).toISOString() });
    mirror('ins_news_items', 'news', { ...NEWS, id: 'cold', companies: ['examplelab'], publishedAt: new Date(now - 91 * 86_400_000).toISOString() });
    const query = { collection: 'ins_companies', catalog: '1', pageSize: 1 };
    vi.useFakeTimers();
    vi.setSystemTime(now);
    await Promise.all([call('list', query), call('list', { ...query, page: 2, sort: 'name' })]);
    expect(news).toHaveBeenCalledTimes(1);
    expect(products).toHaveBeenCalledTimes(1);
    expect((await news.mock.results[0].value)).toHaveLength(1);
    engineSync.mockRejectedValueOnce(new Error('fixture sync failure'));
    await call('syncNow', { section: 'news' }, root);
    await call('list', query);
    expect(news).toHaveBeenCalledTimes(1);
    await call('syncNow', { section: 'news' }, root);
    await call('list', query);
    expect(news).toHaveBeenCalledTimes(2);
    vi.setSystemTime(now + 30_001);
    await call('list', query);
    expect(news).toHaveBeenCalledTimes(3);
    expect(products).toHaveBeenCalledTimes(3);
  });

  it('backfills lookup columns for live legacy rows idempotently and leaves tombstones intact', async () => {
    const { db, rows, seed } = fixture();
    const publishedAt = new Date(now - 2000).toISOString();
    const payload = { ...NEWS, publishedAt, companies: ['examplelab'] };
    seed('ins_news_items', { section: 'news', source_id: NEWS.id, deleted: false, payload_json: payload });
    seed('ins_news_items', { section: 'news', source_id: 'tombstone', deleted: true, payload_json: null });
    seed('ins_products', { section: 'products', source_id: PRODUCT.id, deleted: false,
      payload_json: { ...PRODUCT, companyId: 'examplelab', companyName: 'EXAMPLELAB' } });
    const storage = new NativeSyncStorage(db as unknown as NativeDatabase);
    const newsUpdates = vi.spyOn(db.getCollection('ins_news_items')!.model, 'update');
    await storage.backfillCompanyCatalog();
    await storage.backfillCompanyCatalog();
    expect(newsUpdates).toHaveBeenCalledTimes(1);
    expect(rows('ins_news_items')).toEqual([
      expect.objectContaining({ published_at: new Date(publishedAt), company_ref_keys: expect.any(String),
        reader_visible: true, reader_search: expect.stringContaining(NEWS.title), payload_json: payload }),
      { id: 2, section: 'news', source_id: 'tombstone', deleted: true, payload_json: null },
    ]);
    expect(rows('ins_products')).toMatchObject([{ company_id: 'examplelab', company_name_key: 'examplelab' }]);
  });

  it('keeps personal data out of product line labels and specification facets from legacy rows', async () => {
    const { call, mirror } = fixture();
    const email = ['spec-fixture', 'example.org'].join('@');
    const phone = ['138', '000', '00000'].join('-');
    const contact = ['Contact', 'John', 'Smith'].join(' ');
    const namedRole = '王' + '经理';
    mirror('ins_products', 'products', { ...PRODUCT, productLine: `非目录产品线 ${email} ${phone} · ${namedRole}`, specs: [
      { key: email, label: '私有规格键', value: 1, unit: 'Hz' },
      { key: 'encoded', label: '私有规格单位', value: 2, unit: encodeURIComponent(email) },
      { key: 'number', label: '私有规格单位', value: 3, normalized: { value: 3, unit: phone } },
      { key: contact, label: '私有规格键', value: 2, unit: 'Hz' },
      { key: 'public', label: `公开规格 ${contact}`, value: 4, unit: 'Hz' },
    ] });
    const response = await call('list', { collection: 'ins_products', catalog: '1' });
    expect(response).toMatchObject({ body: { data: {
      items: [{ productLineLabel: '非目录产品线 [已清洗] [已清洗] · [已清洗]' }],
      productFacets: { specs: [{ code: JSON.stringify(['public', 'Hz']), label: '公开规格 [已清洗] · Hz' }] },
    } } });
    for (const privateValue of [email, encodeURIComponent(email), phone, contact, namedRole]) expect(JSON.stringify(response)).not.toContain(privateValue);
  });

  it.each([
    ['开标后终止', 'closed'], ['取消', 'closed'], ['流标', 'closed'], ['废标', 'closed'],
    ['待开标', 'active'], ['未开标', 'active'], ['招标中', 'active'], ['已开标', 'awarded'],
  ] as const)('classifies tender status %s as %s', (status, stage) => {
    expect(tenderStage({ status }, now)).toBe(stage);
  });

  it('closes expired open and pending tenders in both the catalog and overview', async () => {
    const { call, mirror } = fixture();
    const deadline = new Date(now - 1000).toISOString();
    for (const [index, status] of ['open', '招标中', '待开标'].entries()) {
      const payload = { ...TENDER, id: 'expired-' + index, status, deadline };
      mirror('ins_tenders', 'tenders', payload);
      expect(tenderStage(payload, now)).toBe('closed');
      expect(tenderDaysLeft(payload, now)).toBeNull();
    }
    expect(tenderStage({ status: '待开标', deadline: new Date(now).toISOString() }, now)).toBe('active');
    expect(tenderStage({ status: '已开标', deadline }, now)).toBe('awarded');
    await expect(call('list', { collection: 'ins_tenders', catalog: '1', status: 'active' }))
      .resolves.toMatchObject({ body: { data: { total: 0, tenderFacets: { stages: { active: 0, closed: 3, awarded: 0, all: 3 } } } } });
    await expect(call('overview')).resolves.toMatchObject({ body: { data: { counts: { tenders: 0 } } } });
  });

  it('groups tender stages, filters relevant leads and keeps bookmarks and office details scoped', async () => {
    const { call, mirror } = fixture();
    mirror('ins_companies', 'companies', { id: 'brand-a', name: '示例采购中心' });
    mirror('ins_taxonomy_nodes', 'taxonomy', { id: 'acoustic-a', name: '水声测量' }, { node_type: 'applications' });
    const date = new Date(now + 3 * 86_400_000 + 8 * 3_600_000).toISOString().slice(0, 10);
    const lead = { ...TENDER, id: 'acoustic-open', buyer: '示例采购中心', status: 'open', deadline: date,
      title: '河流流量测量仪器', applications: ['acoustic-a'], contacts: { organization: '示例采购中心' } };
    mirror('ins_tenders', 'tenders', lead);
    mirror('ins_tenders', 'tenders', { ...TENDER, id: 'unrelated', title: '办公设备采购', status: 'open', deadline: date });
    mirror('ins_tenders', 'tenders', { ...lead, id: 'expired', deadline: '2020-11-01' });
    mirror('ins_tenders', 'tenders', { ...lead, id: 'awarded', status: 'award' });
    mirror('ins_tenders', 'tenders', { ...lead, id: 'canceled', status: 'cancelled' });
    expect(tenderDaysLeft(lead, now)).toBe(3);
    expect(tenderDaysLeft({ ...lead, status: 'award' }, now)).toBeNull();
    expect(tenderDaysLeft({ ...lead, deadline: '2020-11-01' }, now)).toBeNull();
    const catalog = { collection: 'ins_tenders', catalog: '1' };
    const filters = { relevant: '1', application: 'acoustic-a', companyId: 'brand-a' };
    await expect(call('list', { ...catalog, status: 'active', ...filters })).resolves.toMatchObject({ body: { data: {
      total: 1, items: [{ sourceId: lead.id, tenderStatus: '招标中', bookmarked: false }],
      tenderFacets: { stages: { active: 1, closed: 2, awarded: 1, all: 4 } },
    } } });
    await expect(call('list', { ...catalog, status: 'active', relevant: '1' })).resolves.toMatchObject({ body: { data: { total: 1 } } });
    await call('triage', { section: 'tenders', sourceId: lead.id, status: 'watchlist' });
    await expect(call('list', { ...catalog, sourceId: lead.id })).resolves.toMatchObject({ body: { data: {
      items: [{ bookmarked: true, officeContacts: { organization: '示例采购中心' } }],
    } } });
    await expect(call('list', { ...catalog, sourceId: lead.id }, root)).resolves.toMatchObject({ body: { data: {
      items: [{ bookmarked: false }],
    } } });
    await expect(call('triage', { section: 'tenders', sourceId: lead.id, status: null })).resolves.toMatchObject({ status: 200 });
  });

  it('preserves public English brands and abstracts in daily, weekly and previously generated editions', async () => {
    const { call, mirror, seed } = fixture();
    const date = new Date(now - 86_400_000).toISOString().slice(0, 10);
    const publishedAt = date + 'T09:00:00+08:00';
    const news = { ...NEWS, id: 'modelsuite-fixture', publishedAt, title: '示例模型的五种输出格式',
      sourceName: 'ExampleLab ModelSuite 博客', summary: '文章提出用“仿真组件”(Simulation Module)连接 EXAMPLE Multiphysics 与 DemoTools，参考 ISO 3744:2010。' };
    mirror('ins_news_items', 'news', news);
    seed(DIGEST_TABLE, { edition_key: 'daily:' + date, period_label: date, published_at: publishedAt, status: 'published',
      kind: 'daily', origin: 'generated', issue_no: 1, source_count: 1, read_minutes: 1, sections_json: [{
        title: '技术', items: [{ section: 'news', sourceId: news.id, publishedAt, title: '[已清洗]', summary: '[已清洗]', source: '[已清洗]' }],
      }] });
    for (const kind of ['daily', 'weekly']) await expect(call('listDigests', { kind })).resolves.toMatchObject({ body: { data: {
      edition: { highlights_json: [{ title: news.title }], sections_json: [{ items: [{
        title: news.title, source: news.sourceName, summary: news.summary,
      }] }] },
    } } });
  });

  it('removes labeled names and separated phones when recovering stored digest entries from legacy mirrors', async () => {
    const { call, mirror, seed } = fixture();
    const publishedAt = new Date(now - 12 * 3600_000).toISOString();
    const date = new Date(Date.parse(publishedAt) + 8 * 3600_000).toISOString().slice(0, 10);
    const chinese = ['138', '000', '00000'].join('-');
    const international = ['+86', '138', '0000', '0000'].join(' ');
    const directName = ['John', 'Smith'].join(' ');
    const archivedName = ['某', '乙'].join('');
    const role = '张' + '工';
    const news = { ...NEWS, id: 'private-fixture', publishedAt, title: `EXAMPLE Multiphysics · Contact ${directName}`,
      sourceName: `ExampleLab ModelSuite 博客 · ${chinese}`, summary: `Simulation Module · DemoTools · ISO 3744:2010 · ${international} · ${role}` };
    mirror('ins_news_items', 'news', news);
    seed(DIGEST_TABLE, { edition_key: 'daily:' + date, period_label: date, published_at: publishedAt, status: 'published',
      kind: 'daily', origin: 'generated', issue_no: 1, source_count: 1, read_minutes: 1, sections_json: [{
        title: '技术', items: [{ section: 'news', sourceId: news.id, publishedAt, title: `联系人 ${archivedName}`,
          summary: '[已清洗]', source: '[已清洗]' }],
      }] });
    const daily = await call('listDigests');
    const weekly = await call('listDigests', { kind: 'weekly' });
    for (const response of [daily, weekly]) expect(response).toMatchObject({ body: { data: { edition: { sections_json: [{ items: [{
      title: 'EXAMPLE Multiphysics · [已清洗]', source: 'ExampleLab ModelSuite 博客 · [已清洗]',
      summary: 'Simulation Module · DemoTools · ISO 3744:2010 · [已清洗] · [已清洗]',
    }] }] } } } });
    for (const value of [directName, archivedName, chinese, international, role]) {
      expect(JSON.stringify(daily)).not.toContain(value);
      expect(JSON.stringify(weekly)).not.toContain(value);
    }
  });

  it('requires a host login, scopes sync to active administrator roles and enforces HTTP methods', async () => {
    const { call, actions, db } = fixture();
    expect(Object.keys(actions)).toHaveLength(12);
    for (const name of Object.keys(actions) as Name[]) {
      const response = await call(name, {}, {});
      expect(response).toMatchObject({ status: 401 });
      expect(response.headers.get('cache-control')).toBe('private, no-store');
    }
    await expect(call('overview', {}, employee, 'POST')).resolves.toMatchObject({ status: 405 });
    await expect(call('syncNow', { sections: 'news' }, employee)).resolves.toMatchObject({ status: 403 });
    await expect(call('syncNow', { sections: ['people'] }, root)).resolves.toMatchObject({ status: 400 });
    db.roleGrants.set('42', ['insights_reader', 'admin']);
    await expect(call('syncNow', { sections: 'news' }, { ...employee, currentRole: 'admin' })).resolves.toMatchObject({ status: 200 });
  });

  it('bounds overview payload reads at mirror scale and coalesces simultaneous reads by owner', async () => {
    const { data, scheduler, seed, db } = fixture();
    const extra = '示例'.repeat(4096);
    for (let index = 0; index < 7965; index++) {
      const date = new Date(now - index * 60_000);
      seed('ins_news_items', {
        section: 'news', source_id: 'n-' + index, deleted: false, published_at: date,
        payload_json: { ...NEWS, publishedAt: date.toISOString(), extra },
      });
    }
    for (let index = 0; index < 524; index++) {
      const date = new Date(now + index * 60_000);
      seed('ins_tenders', {
        section: 'tenders', source_id: 't-' + index, deleted: false, digest_deadline: date,
        payload_json: { ...TENDER, deadline: date.toISOString(), status: index % 2 ? 'closed' : 'open', extra },
      });
    }
    const news = vi.spyOn(db.getCollection('ins_news_items')!.model, 'findAll');
    const tenders = vi.spyOn(db.getCollection('ins_tenders')!.model, 'findAll');
    const start = elapsed.now();
    const [first, concurrent] = await Promise.all([data.overview('42', scheduler, now), data.overview('42', scheduler, now)]);
    const cold = elapsed.now() - start;
    const hit = elapsed.now();
    const cached = await data.overview('42', scheduler, now + 1);
    console.info('Synthetic overview (FakeDatabase, 7965 news, 524 tenders) cold %s ms, warm %s ms',
      cold.toFixed(2), (elapsed.now() - hit).toFixed(2));
    expect(concurrent.counts).toBe(first.counts);
    expect(cached.counts).toBe(first.counts);
    expect(first.counts).toMatchObject({ news: 7965, news7d: 7965, tenders: 262, pendingTriage: 8227 });
    expect(first.news.map(item => item.sourceId)).toEqual(['n-0', 'n-1', 'n-2', 'n-3', 'n-4', 'n-5']);
    expect(first.tenders.map(item => item.sourceId)).toEqual(['t-0', 't-2', 't-4', 't-6', 't-8', 't-10']);
    expect(news).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ limit: 6, order: data.publicationOrder() }));
    expect(tenders).toHaveBeenCalledTimes(2);
    expect(tenders.mock.calls[0][0].attributes).not.toContain('payload_json');
    expect(tenders.mock.calls[1][0]).toMatchObject({ limit: 6, where: { id: { [Symbol.for('in')]: [1, 3, 5, 7, 9, 11] } } });
  });

  it('expires each owner at 60 seconds and invalidates on follow, review, watermark and sync completion', async () => {
    const { data, scheduler, call, seed, mirror } = fixture();
    mirror('ins_news_items', 'news', NEWS);
    mirror('ins_tenders', 'tenders', TENDER);
    seed(TRIAGE_TABLE, { user_id: '42', source_urn: 'urn:default:ins:news:missing', status: 'useful' });
    const overview = async (user = '42', offset = 0) => (await data.overview(user, scheduler, now + offset)).counts;
    const first = await overview();
    expect(first).toMatchObject({ follows: 0, pendingTriage: 2 });
    expect(await overview('42', 59999)).toBe(first);
    expect(await overview('42', 60000)).not.toBe(first);
    const other = await overview('11');
    const follow = { target_type: 'keyword', target_key: '声学', label: '声学' };
    await expect(call('toggleFollow', follow)).resolves.toMatchObject({ status: 200 });
    expect(await overview()).toMatchObject({ follows: 1 });
    await expect(call('triage', { section: 'tenders', sourceId: TENDER.id, status: 'watchlist' })).resolves.toMatchObject({ status: 200 });
    expect(await overview()).toMatchObject({ pendingTriage: 1 });
    expect(await overview('11')).toBe(other);
    expect(other).toMatchObject({ pendingTriage: 2, follows: 0 });
    await expect(call('batchFollow', { remove: [{ target_type: 'keyword', target_key: '声学' }] })).resolves.toMatchObject({ status: 200 });
    expect(await overview()).toMatchObject({ follows: 0 });
    mirror('ins_news_items', 'news', { ...NEWS, id: 'n-2' });
    seed('ins_sync_watermarks', { section: 'news', revision: 2 });
    expect(await overview()).toMatchObject({ news: 2, pendingTriage: 2 });
    mirror('ins_news_items', 'news', { ...NEWS, id: 'n-3' });
    await scheduler.run(['news']);
    expect(await overview()).toMatchObject({ news: 3, pendingTriage: 3 });
  });

  it('projects product ranking fields and restricts full evidence reads to the returned page', async () => {
    const { call, db, mirror } = fixture();
    for (let index = 1; index <= 5; index++) mirror('ins_products', 'products', {
      ...PRODUCT, id: 'p-' + index, model: '型号' + index, statusEvidence: [{ quote: '证据' + index }],
    });
    const reads = vi.spyOn(db.getCollection('ins_products')!.model, 'findAll');
    await expect(call('list', { collection: 'ins_products', catalog: '1', sort: 'name', page: 2, pageSize: 2 }))
      .resolves.toMatchObject({ body: { data: { total: 5, items: [
        { sourceId: 'p-3', payload: { statusEvidence: [{ quote: '证据3' }] } }, { sourceId: 'p-4' },
      ] } } });
    expect(reads.mock.calls[0][0].attributes).not.toContain('payload_json');
    expect(JSON.stringify(reads.mock.calls[0][0].attributes)).not.toContain('statusEvidence');
    expect(reads.mock.calls[1][0]).toMatchObject({ where: { id: { [Symbol.for('in')]: [3, 4] } }, limit: 2 });
  });

  it('anchors digest reads to the newest usable publication and projects only digest fields', async () => {
    const { call, db, mirror } = fixture();
    for (const days of [180, 300, 301]) mirror('ins_news_items', 'news', {
      ...NEWS, id: 'n-' + days, publishedAt: new Date(now - days * 86_400_000).toISOString(),
    });
    const reads = vi.spyOn(db.getCollection('ins_news_items')!.model, 'findAll');
    const issues = digestIssues(await call('listDigests'));
    expect(issues).toHaveLength(2);
    expect(reads.mock.calls[0][0]).toMatchObject({ attributes: ['published_at'], limit: 1 });
    expect(reads.mock.calls[1][0].where?.published_at).toEqual({
      [Symbol.for('gte')]: expect.any(Date), [Symbol.for('lte')]: expect.any(Date),
    });
    expect(reads.mock.calls[1][0].attributes).not.toContain('payload_json');
    expect(await reads.mock.results[1].value).toHaveLength(2);
  });

  it('calculates the current viewer’s overview from live rows and returns collection filters and compare order', async () => {
    const { call, mirror, seed } = fixture();
    mirror('ins_news_items', 'news', { ...NEWS, publishedAt: new Date(now - 1000).toISOString() });
    mirror('ins_news_items', 'news', { ...NEWS, id: 'deleted' }, { deleted: true });
    mirror('ins_tenders', 'tenders', TENDER);
    mirror('ins_tenders', 'tenders', { ...TENDER, id: 'archived', status: 'closed' });
    mirror('ins_companies', 'companies', { id: 'corp-demo', name: '示例厂商' });
    mirror('ins_products', 'products', PRODUCT);
    mirror('ins_products', 'products', { ...PRODUCT, id: 'second', model: 'DEMO-L2' });
    mirror('ins_markets', 'applications', { id: 'application-1', name: '示例场景' });
    seed(FOLLOW_TABLE, { user_id: '42', target_type: 'keyword', target_key: '仪器', label: '仪器' });
    seed(FOLLOW_TABLE, { user_id: '11', target_type: 'keyword', target_key: '其他' });
    seed(TRIAGE_TABLE, { user_id: '42', source_urn: 'urn:default:ins:news:' + NEWS.id, status: 'useful' });
    seed('ins_sync_watermarks', { section: 'news', last_successful_at: new Date(now), as_of: new Date(now).toISOString() });
    await expect(call('overview')).resolves.toMatchObject({ body: { data: {
      counts: { news: 1, news7d: 1, tenders: 1, companies: 1, products: 2, markets: 1, follows: 1, pendingTriage: 1 },
      news: [{ sourceId: NEWS.id }], tenders: [{ sourceId: TENDER.id }],
      health: expect.arrayContaining([{ section: 'news', status: 'healthy', asOf: expect.any(String), lastSuccessfulAt: expect.any(String) }]),
      canSync: false,
    } } });
    await expect(call('list', { collection: 'ins_news_items', q: '新进展', pageSize: '1' })).resolves.toMatchObject({
      body: { data: { total: 1, items: [{ sourceId: NEWS.id }] } },
    });
    await expect(call('list', { collection: 'ins_tenders', status: 'active', region: 'domestic' })).resolves.toMatchObject({
      body: { data: { total: 1, items: [{ sourceId: TENDER.id }] } },
    });
    await expect(call('list', { collection: 'ins_products', compare: JSON.stringify([PRODUCT.id, 'second']) })).resolves.toMatchObject({
      body: { data: { items: [{ sourceId: PRODUCT.id }, { sourceId: 'second' }] } },
    });
    const follows = await call('list', { collection: FOLLOW_TABLE });
    expect(follows).toMatchObject({ body: { data: { total: 1, items: [{ label: '仪器' }] } } });
    expect(JSON.stringify(follows)).not.toContain('user_id');
    await expect(call('list', { collection: 'ins_' + 'people' })).resolves.toMatchObject({ status: 400 });
    await expect(call('list', { collection: 'ins_markets', report: 'market_trends' })).resolves.toMatchObject({
      body: { data: { trends: { regions: [{ label: '国内', count: 2 }] } } },
    });
  });

  it('filters all four reader tabs and applies channel, category aliases, company IDs and keywords before pagination', async () => {
    const { call, mirror, seed } = fixture();
    const news = (id: string, payload: Values) => mirror('ins_news_items', 'news', {
      ...NEWS, id, category: 'event', summary: null, sourceName: '行业资讯',
      companies: [], url: 'https://example.org/article', publishedAt: '2026-12-07T17:00:00Z', ...payload,
    });
    mirror('ins_companies', 'companies', { id: 'focus-company', name: '示例厂商', relation: 'key', website: 'https://example.org' });
    news('focused', { title: '精密检测技术发布', category: 'tech', companies: [{ id: 'focus-company', name: '示例厂商' }] });
    news('wrong-company', { title: '其他厂商动态', companies: [{ id: 'focus-company-sub', name: '示例厂商' }] });
    news('youtube', { sourceName: 'YouTube', url: 'https://video.example.org/watch?v=fixture', category: 'case-study' });
    news('custom', { title: '特殊分类动态', category: '特殊分类', publishedAt: '2026-12-08' });
    news('source', { title: '来源关联动态', sourceName: '测试协会' });
    news('other-source', { title: '测试协会有关动态', sourceName: '其他协会' });
    news('industry', { title: '阀组监测动态', industries: [{ id: 'industry-demo', name: '检测行业' }] });
    news('wrong-industry', { title: '检测行业另一动态', industries: [{ id: 'another-industry', name: '检测行业' }] });
    seed(FOLLOW_TABLE, { user_id: '42', target_type: 'company', target_key: 'focus-company', label: '示例厂商' });
    seed(FOLLOW_TABLE, { user_id: '42', target_type: 'keyword', target_key: 'source:测试协会', label: '测试协会' });
    seed(FOLLOW_TABLE, { user_id: '42', target_type: 'industry', target_key: 'industry-demo', label: '检测行业' });
    seed(FOLLOW_TABLE, { user_id: '11', target_type: 'company', target_key: 'focus-company-sub', label: '示例厂商' });
    seed(TRIAGE_TABLE, { user_id: '42', source_urn: 'urn:default:ins:news:youtube', status: 'watchlist' });
    seed(TRIAGE_TABLE, { user_id: '42', source_urn: 'urn:default:ins:news:custom', status: 'useful' });
    seed(TRIAGE_TABLE, { user_id: '11', source_urn: 'urn:default:ins:news:focused', status: 'watchlist' });
    await expect(call('listNews', { tab: 'all', pageSize: '1' })).resolves.toMatchObject({ body: { data: { total: 8, items: [{ sourceId: 'wrong-industry' }] } } });
    await expect(call('listNews', { tab: 'featured' })).resolves.toMatchObject({ body: { data: {
      total: 2, items: expect.arrayContaining([expect.objectContaining({ sourceId: 'focused' }), expect.objectContaining({ sourceId: 'youtube' })]),
    } } });
    await expect(call('listNews', { tab: 'following' })).resolves.toMatchObject({ body: { data: {
      total: 3, items: expect.arrayContaining([
        expect.objectContaining({ sourceId: 'focused', followed: true }), expect.objectContaining({ sourceId: 'source' }),
        expect.objectContaining({ sourceId: 'industry' }),
      ]),
    } } });
    await expect(call('listNews', { tab: 'starred' })).resolves.toMatchObject({ body: { data: {
      total: 1, items: [{ sourceId: 'youtube', channel: 'youtube', triage: 'watchlist' }],
    } } });
    await expect(call('listNews', { tab: 'starred' }, root)).resolves.toMatchObject({ body: { data: {
      total: 1, items: [{ sourceId: 'focused' }],
    } } });
    await expect(call('listNews', { channel: 'official', category: '技术', q: '精密检测', companyId: 'focus-company' }))
      .resolves.toMatchObject({ body: { data: { total: 1, items: [{ sourceId: 'focused', channel: 'official' }] } } });
    await expect(call('listNews', { channel: 'youtube', category: 'case-study' })).resolves.toMatchObject({ body: { data: { total: 1 } } });
    await expect(call('listNews', { channel: 'youtube', category: '技术' })).resolves.toMatchObject({ body: { data: { total: 0 } } });
    await expect(call('listNews', { category: '特殊分类' })).resolves.toMatchObject({ body: { data: { total: 1 } } });
    await expect(call('listNews', { user_id: '11' })).resolves.toMatchObject({ status: 400 });
  });

  it('reads only the requested news page at scale with stable publication ordering', async () => {
    const { call, mirror, db } = fixture();
    const results = 2_250;
    for (let i = 0; i < results; i++) mirror('ins_news_items', 'news', {
      ...NEWS, id: 'scale-' + i, publishedAt: new Date(now - i * 60_000).toISOString(),
      internalBlob: 'unused'.repeat(500),
    }, { raw_payload: 'unused'.repeat(500) });
    mirror('ins_news_items', 'news', { ...NEWS, id: 'deleted', publishedAt: new Date(now).toISOString() }, { deleted: true });
    const news = db.getCollection('ins_news_items')!.model;
    const find = vi.spyOn(news, 'findAll');
    const count = vi.spyOn(news, 'count');
    const page = await call('listNews', { page: '3', pageSize: '10' });
    expect(page).toMatchObject({ body: { data: {
      page: 3, total: results, items: Array.from({ length: 10 }, (_, i) => ({ sourceId: 'scale-' + (20 + i) })),
    } } });
    expect(JSON.stringify(page)).not.toContain('unused');
    expect(find).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      where: { deleted: false, section: { [Symbol.for('in')]: ['news'] }, reader_visible: true },
      order: [['published_at', 'DESC NULLS LAST'], ['id', 'DESC']], limit: 10, offset: 20,
      attributes: expect.arrayContaining([
        [expect.objectContaining({ sql: expect.stringContaining('"title" json') }), 'payload_json'],
      ]),
    }));
    expect(count).toHaveBeenCalledTimes(1);
  });

  it('chooses the latest digest period, preferring an archive in the same period', async () => {
    const { call, mirror, db, seed, scheduler } = fixture();
    const news = vi.spyOn(db.getCollection('ins_news_items')!.model, 'findAll');
    const digests = vi.spyOn(db.getCollection(DIGEST_TABLE)!.model, 'findAll');
    for (const days of [5, 1]) mirror('ins_news_items', 'news', {
      ...NEWS, id: 'preview-' + days, title: '资讯 ' + days, publishedAt: new Date(now - days * 86_400_000).toISOString(),
    });
    await expect(call('listDigests', { preview: '1' })).resolves.toMatchObject({ body: { data: {
      edition: null, issues: [{ item_count: 1, highlights_json: [{ title: '资讯 1' }] }],
    } } });
    expect(news).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      limit: 50, attributes: expect.any(Array), where: expect.objectContaining({
        digest_eligible: true, published_at: { [Symbol.for('lte')]: expect.any(Date) },
      }),
    }));
    function archive(days: number, title: string, publicationDays = days) {
      const date = new Date(now + 8 * 3_600_000 - days * 86_400_000).toISOString().slice(0, 10);
      seed(DIGEST_TABLE, { kind: 'daily', edition_key: 'daily:' + date, period_label: date, issue_no: 1,
        published_at: new Date(now - publicationDays * 86_400_000), source_count: 1, read_minutes: 1,
        origin: 'upstream', status: 'published', sections_json: [{ title: '技术', items: [{ title, section: 'news' }] }] });
    }
    archive(4, '较早归档');
    await scheduler.run(['news']);
    await expect(call('listDigests', { preview: '1' })).resolves.toMatchObject({ body: { data: {
      edition: null, issues: [{ origin: 'generated', highlights_json: [{ title: '资讯 1' }] }],
    } } });
    archive(1, '同期归档');
    archive(5, '重发旧刊', 0);
    await scheduler.run(['news']);
    digests.mockClear();
    news.mockClear();
    await expect(call('listDigests', { preview: '1' })).resolves.toMatchObject({ body: { data: {
      edition: null, issues: [{ origin: 'upstream', highlights_json: [{ title: '同期归档' }] }],
    } } });
    expect(digests).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      limit: 1, attributes: expect.any(Array), order: [['edition_key', 'DESC']],
      where: expect.objectContaining({ kind: 'daily', status: 'published' }),
    }));
    expect(news).toHaveBeenCalledTimes(1);
  });

  it('previews the newer tender-only period and skips expired and closed tenders before limiting', async () => {
    const { call, db, mirror, seed, rows } = fixture();
    const publishedAt = new Date(now - 86_400_000).toISOString();
    const older = new Date(now - 10 * 86_400_000).toISOString();
    const key = 'daily:' + older.slice(0, 10);
    seed(DIGEST_TABLE, { kind: 'daily', edition_key: key, period_label: key.slice(6), issue_no: 1,
      published_at: older, source_count: 1, read_minutes: 1, origin: 'upstream', status: 'published',
      sections_json: [{ title: '技术', items: [{ title: '早期日报', section: 'news' }] }] });
    const eligible = { ...TENDER, id: 'legacy-active-tender', title: '新一期招标', status: 'open',
      deadline: new Date(now + 86_400_000).toISOString(), publishedAt };
    seed('ins_tenders', { section: 'tenders', source_id: eligible.id, deleted: false, payload_json: eligible });
    for (let i = 0; i < 51; i++) mirror('ins_tenders', 'tenders', {
      ...TENDER, id: 'expired-' + i, title: '超过截止时间的更新', status: 'open',
      deadline: new Date(now - 1000).toISOString(), publishedAt: new Date(now - i * 1000).toISOString(),
    });
    mirror('ins_tenders', 'tenders', { ...eligible, id: 'closed-update', status: 'cancelled', publishedAt: new Date(now).toISOString() });
    const storage = new NativeSyncStorage(db as unknown as NativeDatabase);
    await storage.backfillCompanyCatalog();
    await storage.backfillCompanyCatalog();
    expect(rows('ins_tenders')?.[0]).toMatchObject({ digest_eligible: true, published_at: new Date(publishedAt) });
    const tenders = vi.spyOn(db.getCollection('ins_tenders')!.model, 'findAll');
    const news = vi.spyOn(db.getCollection('ins_news_items')!.model, 'findAll');
    const preview = await call('listDigests', { preview: '1' });
    expect(preview).toMatchObject({ body: { data: { edition: null, issues: [{
      origin: 'generated', item_count: 1, highlights_json: [{ title: eligible.title }],
    }] } } });
    const publishedWindow = { [Symbol.for('lte')]: expect.any(Date) };
    const order = [['published_at', 'DESC'], ['id', 'DESC']];
    expect(tenders).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      limit: 50, attributes: expect.any(Array), order, where: expect.objectContaining({
        published_at: publishedWindow, digest_eligible: true,
        [Symbol.for('or')]: [{ digest_deadline: null }, { digest_deadline: { [Symbol.for('gte')]: expect.any(Date) } }],
      }),
    }));
    expect(news).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      limit: 50, attributes: expect.any(Array), order, where: expect.objectContaining({ published_at: publishedWindow, digest_eligible: true }),
    }));
    const full = await call('listDigests');
    expect(full).toMatchObject({ body: { data: {
      edition: { item_count: 1, sections_json: [{ title: '招标', items: [{ sourceId: eligible.id }] }] },
    } } });
    expect(preview).toMatchObject({ body: { data: { issues: [digestIssues(full)[0]] } } });
  });

  it('previews the newest unarchived news period even when it is older than three days', async () => {
    const { call, mirror, seed } = fixture();
    const publishedAt = new Date(now - 9 * 86_400_000).toISOString();
    mirror('ins_news_items', 'news', { ...NEWS, publishedAt, title: '多日前的未归档资讯' });
    for (let i = 0; i < 51; i++) mirror('ins_news_items', 'news', {
      ...NEWS, id: 'blank-title-' + i, publishedAt: new Date(now - i * 60_000).toISOString(), title: ' ',
    });
    seed(DIGEST_TABLE, { kind: 'daily', edition_key: 'daily:9999-01-01', period_label: '9999-01-01',
      status: 'published', published_at: new Date(now), sections_json: [] });
    const full = await call('listDigests');
    expect(full).toMatchObject({ body: { data: { edition: { origin: 'generated', item_count: 1 } } } });
    await expect(call('listDigests', { preview: '1' })).resolves.toMatchObject({
      body: { data: { edition: null, issues: [digestIssues(full)[0]] } },
    });
  });

  it('applies keyword, category and personal following before the event candidate cap', async () => {
    const { call, db, mirror, seed } = fixture();
    for (let index = 0; index < 500; index++) mirror('ins_news_items', 'news', {
      ...NEWS, id: 'unrelated-' + index, title: '普通资讯', publishedAt: new Date(now - index * 60_000).toISOString(),
    });
    mirror('ins_news_items', 'news', { ...NEWS, id: 'matching-event', title: 'ＬＡＢ 声场演示',
      category: 'tech', companies: [{ id: 'lab-vendor', name: '声学厂商' }], publishedAt: new Date(now - 600 * 60_000).toISOString() });
    seed(FOLLOW_TABLE, { user_id: '42', target_type: 'company', target_key: 'lab-vendor', label: '声学厂商' });
    const find = vi.spyOn(db.getCollection('ins_news_items')!.model, 'findAll');
    const result = { body: { data: { total: 1, items: [{ sourceId: 'matching-event' }] } } };
    await expect(call('listNews', { cluster: '1', q: 'lab 声场', category: '技术' })).resolves.toMatchObject(result);
    expect(find).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      where: expect.objectContaining({ reader_visible: true, reader_category: 'technology',
        reader_search: { [Symbol.for('like')]: '%lab 声场%' } }),
    }));
    expect(await call('listNews', { q: 'lab\0声场' })).toMatchObject({ body: { data: { total: 0 } } });
    expect(find.mock.calls.at(-1)?.[0].where).not.toHaveProperty('reader_search');
    find.mockClear();
    await expect(call('listNews', { cluster: '1', tab: 'following' })).resolves.toMatchObject(result);
    expect(find).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      where: expect.objectContaining({ [Symbol.for('or')]: [{ reader_search: { [Symbol.for('like')]: '%lab-vendor%' } }] }),
    }));
    await expect(call('listNews', { cluster: '1', tab: 'following' }, root)).resolves.toMatchObject({ body: { data: { total: 0 } } });
  });

  it('backfills legacy source visibility and counts only displayable records before paging', async () => {
    const { call, db, rows, seed } = fixture();
    const rejected = ['private-news', 'example.org'].join('@');
    const writeLegacy = (id: string, age: number) => {
      const payload = { ...NEWS, id, summary: '联系 ' + rejected, publishedAt: new Date(now - age).toISOString() };
      seed('ins_news_items', { ...newsCatalogFields(payload), section: 'news', deleted: false, source_id: id, payload_json: payload });
    };
    writeLegacy(rejected, 0);
    writeLegacy('readable-news', 1000);
    const storage = new NativeSyncStorage(db as unknown as NativeDatabase);
    await storage.backfillCompanyCatalog();
    expect(rows('ins_news_items')).toMatchObject([
      { reader_visible: false, reader_search: null },
      { reader_visible: true, reader_search: expect.stringContaining(NEWS.title) },
    ]);
    expect(rows('ins_news_items')?.[1].reader_search).not.toContain(rejected);
    await expect(call('listNews', { pageSize: 1 })).resolves.toMatchObject({ body: { data: {
      total: 1, items: [{ sourceId: 'readable-news' }],
    } } });
    await expect(call('listNews', { page: 2, pageSize: 1 })).resolves.toMatchObject({ body: { data: {
      total: 1, items: [],
    } } });
  });

  it('distinguishes company industry and application facets with the same code and accepts the legacy filter', async () => {
    const { call, mirror } = fixture();
    const industry = '石油化工、燃气与矿业';
    const application = '设备声成像';
    mirror('ins_taxonomy_nodes', 'taxonomy', { id: 'I6', name: industry }, { node_type: 'industries' });
    mirror('ins_taxonomy_nodes', 'taxonomy', { id: 'I6', name: application }, { node_type: 'applications' });
    mirror('ins_companies', 'companies', { id: 'both', name: '综合设备厂商', industries: ['I6'], markets: ['I6'] });
    mirror('ins_companies', 'companies', { id: 'industry', name: '工艺设备厂商', industries: ['I6'] });
    mirror('ins_companies', 'companies', { id: 'application', name: '成像设备厂商', markets: ['I6'] });
    const catalog = { collection: 'ins_companies', catalog: '1' };
    await expect(call('list', { ...catalog, market: 'industry:I6' })).resolves.toMatchObject({ body: { data: {
      total: 2, items: expect.arrayContaining([{ sourceId: 'both', marketLabels: [industry, application] }, { sourceId: 'industry' }]
        .map((item) => expect.objectContaining(item))),
      companyFacets: { markets: expect.arrayContaining([
        { code: 'industry:I6', label: industry, count: 2 },
        { code: 'application:I6', label: application, count: 2 },
      ]) },
    } } });
    await expect(call('list', { ...catalog, market: 'application:I6' })).resolves.toMatchObject({ body: { data: {
      total: 2, items: expect.arrayContaining([expect.objectContaining({ sourceId: 'application' })]),
    } } });
    await expect(call('list', { ...catalog, market: 'I6' })).resolves.toMatchObject({ body: { data: { total: 3 } } });
  });

  it('uses the authoritative industry taxonomy label for tenders even when reference labels are stale', async () => {
    const { call, mirror } = fixture();
    const label = '石油化工、燃气与矿业';
    const legacyLabel = '[已清洗]、燃气与矿业';
    mirror('ins_taxonomy_nodes', 'taxonomy', { id: 'I6', name: legacyLabel, parentId: null }, { node_type: 'applications' });
    mirror('ins_taxonomy_nodes', 'taxonomy', { id: 'I6', name: label, parentId: null }, { node_type: 'industries' });
    mirror('ins_tenders', 'tenders', { ...TENDER, industries: [{ id: 'I6', name: legacyLabel }] });
    const response = await call('list', { collection: 'ins_tenders', catalog: '1', industry: 'I6' });
    expect(response).toMatchObject({ body: { data: {
      total: 1, tenderFacets: { industries: [{ code: 'I6', label, count: 1 }] },
    } } });
  });

  it('shares projected market reads and invalidates them on market and tender sync or expiry', async () => {
    const { call, mirror, db } = fixture();
    mirror('ins_markets', 'industries', { id: 'I6', name: '能源行业' });
    mirror('ins_companies', 'companies', { id: 'vendor', name: '示例厂商', aliases: ['Vendor Alias'], relation: 'key', industries: ['I6'] });
    mirror('ins_products', 'products', { ...PRODUCT, companyId: 'vendor' });
    mirror('ins_products', 'products', { ...PRODUCT, id: 'alias-model', companyId: 'VENDOR ALIAS' });
    mirror('ins_tenders', 'tenders', { ...TENDER, industries: ['I6'] });
    for (const days of [1, 180]) mirror('ins_news_items', 'news', {
      ...NEWS, id: 'market-' + days, companies: ['vendor'], publishedAt: new Date(now - days * 86_400_000).toISOString(),
    });
    const catalog = { collection: 'ins_markets', report: 'market_catalog', section: 'industries' };
    const trends = { ...catalog, report: 'market_trends' };
    const products = vi.spyOn(db.getCollection('ins_products')!.model, 'findAll');
    const news = vi.spyOn(db.getCollection('ins_news_items')!.model, 'findAll');
    const tenders = vi.spyOn(db.getCollection('ins_tenders')!.model, 'findAll');
    await Promise.all([
      expect(call('list', catalog)).resolves.toMatchObject({
        body: { data: { items: [{ companyCount: 1, productCount: 2, activityCount: 1 }] } },
      }),
      expect(call('list', trends)).resolves.toMatchObject({
        body: { data: { trends: { coverage: [{ products: 2, activity: 1 }], industries: [{ code: 'I6', count: 1 }] } } },
      }),
    ]);
    await call('list', trends);
    expect(products).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      attributes: expect.arrayContaining([
        [expect.objectContaining({ sql: expect.stringContaining('"model" json') }), 'payload_json'],
      ]),
      limit: 10_000, where: expect.objectContaining({
        [Symbol.for('or')]: expect.arrayContaining([{ company_id: { [Symbol.for('in')]: ['vendor'] } }]),
      }),
    }));
    expect(news).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      attributes: expect.any(Array), limit: 10_000, where: expect.objectContaining({
        published_at: { [Symbol.for('gte')]: expect.any(Date), [Symbol.for('lte')]: expect.any(Date) },
      }),
    }));
    expect(tenders).toHaveBeenCalledTimes(1);
    mirror('ins_tenders', 'tenders', { ...TENDER, id: 'updated-tender', industries: ['I6'] });
    await call('syncNow', { section: 'tenders' }, root);
    await expect(call('list', trends)).resolves.toMatchObject({ body: { data: {
      trends: { industries: [{ code: 'I6', count: 2 }] },
    } } });
    await call('syncNow', { section: 'industries' }, root);
    await call('list', catalog);
    expect(news).toHaveBeenCalledTimes(3);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(Date.now() + 60_001);
      await call('list', catalog);
      expect(news).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('batches adds and removals idempotently, keeps owner scope, and rejects personal or conflicting targets', async () => {
    const { call, seed, mirror, rows } = fixture();
    const company = { target_type: 'company', target_key: 'focus-company', label: '示例厂商' };
    const topic = { target_type: 'keyword', target_key: '声学检测', label: '声学检测' };
    const key = { target_type: company.target_type, target_key: company.target_key };
    mirror('ins_companies', 'companies', { id: company.target_key, name: company.label, relation: 'key' });
    mirror('ins_taxonomy_nodes', 'taxonomy', { id: 'acoustics', name: '声学测量' }, { node_type: 'productLines' });
    mirror('ins_taxonomy_nodes', 'taxonomy', { id: 'sound-meters', name: '声级计', productLineId: 'acoustics' }, { node_type: 'productFamilies' });
    seed(FOLLOW_TABLE, { user_id: '11', ...company });
    await expect(call('batchFollow', { add: [company, company, topic] })).resolves.toMatchObject({ body: { data: { added: 2, removed: 0 } } });
    await expect(call('batchFollow', { add: [company, topic] })).resolves.toMatchObject({ body: { data: { added: 0, removed: 0 } } });
    await expect(call('listFollows')).resolves.toMatchObject({ body: { data: {
      items: [topic, company], recommendations: [{ target_type: 'product_family', target_key: 'sound-meters', group: '声学测量' }],
    } } });
    await expect(call('batchFollow', { remove: [key, key] })).resolves.toMatchObject({ body: { data: { added: 0, removed: 1 } } });
    await expect(call('batchFollow', { remove: [key] })).resolves.toMatchObject({ body: { data: { added: 0, removed: 0 } } });
    expect(rows(FOLLOW_TABLE)).toEqual([expect.objectContaining({ user_id: '11', ...company }), expect.objectContaining({ user_id: '42', ...topic })]);
    for (const input of [
      { add: [company], remove: [key] }, { user_id: '11', remove: [key] },
      { add: [{ ...topic, label: '联系人：演示甲' }] },
      { add: [{ ...topic, target_key: ['sample', '%40', 'example.org'].join('') }] },
      { add: [{ ...topic, target_key: ['ou', 'fixture123456'].join('_') }] },
      { add: [{ ...company, user_id: '11' }] },
    ]) await expect(call('batchFollow', input)).resolves.toMatchObject({ status: 400 });
  });

  it('restores the previous review on unstar and preserves another owner and legacy notes', async () => {
    const { call, mirror, rows, seed } = fixture();
    mirror('ins_news_items', 'news', NEWS);
    const source_urn = 'urn:default:ins:news:' + NEWS.id;
    seed(TRIAGE_TABLE, { user_id: '11', source_urn, status: 'watchlist', note: '已补充核验资料' });
    const triage = { section: 'news', sourceId: NEWS.id };
    await call('triage', { ...triage, status: 'useful', note: '核对技术参数', tags: ['技术'] });
    await call('triage', { ...triage, status: 'watchlist' });
    await call('triage', { ...triage, status: 'watchlist' });
    await expect(call('triage', { ...triage, status: null })).resolves.toMatchObject({ status: 200 });
    expect(rows(TRIAGE_TABLE)).toMatchObject([
      { user_id: '11', status: 'watchlist', note: '已补充核验资料' },
      { user_id: '42', status: 'useful', note: '核对技术参数', tags: ['技术'] },
    ]);
    await call('triage', { ...triage, status: null }, root);
    expect(rows(TRIAGE_TABLE)?.[0]).toMatchObject({ status: 'unreviewed', note: '已补充核验资料' });
  });

  it('assembles real dated entries for daily and Monday-based weekly archives', async () => {
    const { call, mirror, rows } = fixture();
    const news = (id: string, publishedAt: string, values: Values = {}) => mirror('ins_news_items', 'news', {
      ...NEWS, id, publishedAt, title: '声学技术动态 ' + id, category: 'technology', url: 'https://example.org/' + id, ...values,
    });
    news('sunday', '2026-11-29T15:55:00Z');
    news('monday', '2026-11-29T16:05:00Z');
    news('midweek', '2026-12-02T09:00:00Z', { url: 'javascript:alert(1)' });
    mirror('ins_tenders', 'tenders', { ...TENDER, id: 'open', status: 'open', deadline: '2099-12-01', publishedAt: '2026-11-30' });
    mirror('ins_tenders', 'tenders', { ...TENDER, id: 'closed', status: 'closed', publishedAt: '2026-11-30' });
    await expect(call('listDigests', { kind: 'daily', editionKey: 'daily:2026-11-30' })).resolves.toMatchObject({ body: { data: {
      canGenerate: false,
      issues: [{ period_label: '2026-12-02' }, { period_label: '2026-11-30' }, { period_label: '2026-11-29' }],
      edition: { item_count: 2, highlights_json: [{ title: '声学技术动态 monday' }, expect.any(Object)], sections_json: [
        { title: '技术', items: [{ sourceId: 'monday', url: 'https://example.org/monday' }] },
        { title: '招标', items: [{ sourceId: 'open' }] },
      ] },
    } } });
    await expect(call('listDigests', { kind: 'weekly' })).resolves.toMatchObject({ body: { data: {
      issues: [{ edition_key: 'weekly:2026-11-30' }, { edition_key: 'weekly:2026-11-23' }],
      edition: { item_count: 3, period_label: '2026-11-30 — 2026-12-06', read_minutes: 1, sections_json: [
        { title: '技术', items: [{ sourceId: 'midweek', url: null }, { sourceId: 'monday' }] }, { title: '招标' },
      ] },
    } } });
    await expect(call('generateDigest', { kind: 'weekly' })).resolves.toMatchObject({ status: 403 });
    await expect(call('generateDigest', { kind: 'weekly', period: '2026-12-02', user_id: '42' }, root)).resolves.toMatchObject({ status: 400 });
    await expect(call('generateDigest', { kind: 'weekly', period: '2026-02-30' }, root)).resolves.toMatchObject({ status: 400 });
    await expect(call('generateDigest', { kind: 'weekly', period: '2026-12-02' }, root)).resolves.toMatchObject({ body: { data: { created: true } } });
    await expect(call('generateDigest', { kind: 'weekly', period: '2026-12-02' }, root)).resolves.toMatchObject({ body: { data: { created: false } } });
    expect(rows(DIGEST_TABLE)).toMatchObject([{ user_id: '11', edition_key: 'weekly:2026-11-30', origin: 'generated' }]);
  });

  it('filters stored entries without an allowed section and clears private text from the edition and previews', async () => {
    const { call, seed } = fixture();
    const address = ['fixture-private', '@', 'example.org'].join('');
    const phone = ['+1', '202', '555', '0100'].join(' ');
    seed(DIGEST_TABLE, {
      user_id: '42', edition_key: 'daily:2026-11-30', status: 'published', kind: 'daily',
      period_label: '2026-11-30 ' + address, issue_no: 14, published_at: '2026-11-30T10:00:00Z',
      title: '往期 ' + address, summary: '某甲负责汇编。', item_count: 4, source_count: 1, read_minutes: 2, origin: 'upstream',
      highlights_json: ['不公开的拒绝栏目条目',
        { title: '不公开的非法栏目条目', section: 'news' },
        { title: '核验后的条目 ' + address, detail: '不公开的独立要点' }],
      sections_json: [
        { title: '技术', items: [
          { title: '核验后的条目 ' + address, summary: '测试设备 ' + phone, section: 'news', url: 'javascript:alert(1)', [['open', 'id'].join('_')]: 'redact' },
          { title: '不公开的缺失来源条目' },
          { title: '不公开的拒绝栏目条目', section: 'people' },
          { title: '不公开的非法栏目条目', section: 'unsupported' },
        ] },
        { title: '无有效来源的分组', items: [{ title: '不公开的空值来源条目', section: null }] },
      ],
    });
    const official = await call('listDigests');
    expect(official).toMatchObject({ body: { data: {
      issues: [{ edition_key: 'daily:2026-11-30', period_label: '2026-11-30 [已清洗]', origin: 'upstream', item_count: 1 }],
      edition: { issue_no: 14, highlights_json: [{ title: '核验后的条目 [已清洗]' }],
        sections_json: [{ items: [{ section: 'news', title: '核验后的条目 [已清洗]', summary: '测试设备 [已清洗]', url: null }] }] },
    } } });
    expect(JSON.stringify(official)).not.toMatch(/user_id|open[_]id|javascript|不公开|无有效来源/);
    expect(JSON.stringify(official)).not.toContain(address);
    expect(JSON.stringify(official)).not.toContain(phone);
    const preview = await call('listDigests', { preview: '1' });
    expect(preview).toMatchObject({ body: { data: {
      issues: [{ period_label: '2026-11-30 [已清洗]', highlights_json: [{ title: '核验后的条目 [已清洗]' }] }],
    } } });
    expect(JSON.stringify(preview)).not.toContain('不公开');
    await expect(call('list', { collection: DIGEST_TABLE })).resolves.toMatchObject({ body: { data: {
      items: [{ title: '往期 [已清洗]', summary: '[已清洗]' }],
    } } });
  });

  it('rejects free-form edition keys and omits issues that have no allowed entries to highlight', async () => {
    const { call, seed } = fixture();
    const base = {
      user_id: '42', kind: 'daily', status: 'published', period_label: '2026-11-30',
      issue_no: 14, published_at: '2026-11-30T10:00:00Z', source_count: 1, read_minutes: 2, origin: 'upstream',
    };
    for (const edition_key of ['某甲的刊期', 'daily:2026-11-30附注', 'daily:2026-02-30', 'daily:2026-11-30\n']) {
      seed(DIGEST_TABLE, { ...base, edition_key, sections_json: [{ title: '技术', items: [{ section: 'news', title: '非法刊期内容' }] }] });
      await expect(call('listDigests', { editionKey: edition_key })).resolves.toMatchObject({ status: 400 });
    }
    seed(DIGEST_TABLE, {
      ...base, edition_key: 'daily:2026-11-30', highlights_json: ['不公开的专题'],
      sections_json: [{ title: '技术', items: [{ section: 'people', title: '不公开的专题' }] }],
    });
    for (const input of [{}, { preview: '1' }, { editionKey: 'daily:2026-11-30' }]) {
      await expect(call('listDigests', input)).resolves.toMatchObject({ body: { data: { issues: [], edition: null } } });
    }
    const raw = await call('list', { collection: DIGEST_TABLE });
    expect(JSON.stringify(raw)).not.toContain('某甲的刊期');
  });

  it('keeps other dates available and savable when an older upstream edition replaces the matching generated key', async () => {
    const { call, mirror, seed, rows } = fixture();
    for (const date of ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']) {
      mirror('ins_news_items', 'news', { ...NEWS, id: 'item-' + date, publishedAt: date, title: '设备进展 ' + date });
    }
    seed(DIGEST_TABLE, {
      user_id: '11', edition_key: 'daily:2026-11-30', status: 'published', kind: 'daily', period_label: '2026-11-30',
      issue_no: 14, published_at: '2026-11-30T10:00:00Z', item_count: 1, source_count: 1, read_minutes: 2, origin: 'upstream',
      highlights_json: ['正式刊期要点'],
      sections_json: [{ title: '技术', items: [{ title: '正式刊期条目', section: 'news' }] }],
    });
    seed(DIGEST_TABLE, { user_id: '11', edition_key: 'daily:2026-12-01', kind: 'daily', status: 'draft', origin: 'generated' });
    seed(DIGEST_TABLE, { user_id: '11', edition_key: 'daily:2026-11-29', kind: 'daily', status: 'draft', origin: 'upstream' });
    await expect(call('listDigests', {}, root)).resolves.toMatchObject({ body: { data: {
      canGenerate: true,
      issues: [
        { edition_key: 'daily:2026-12-02', origin: 'generated' },
        { edition_key: 'daily:2026-12-01', origin: 'generated' },
        { edition_key: 'daily:2026-11-30', origin: 'upstream', highlights_json: [{ title: '正式刊期条目' }] },
        { edition_key: 'daily:2026-11-29', origin: 'generated', save_locked: true },
      ],
      edition: { edition_key: 'daily:2026-12-02', origin: 'generated' },
    } } });
    await expect(call('listDigests', { editionKey: 'daily:2026-12-01' }, root)).resolves.toMatchObject({ body: { data: {
      canGenerate: true, edition: { edition_key: 'daily:2026-12-01', origin: 'generated' },
    } } });
    await expect(call('generateDigest', { period: '2026-12-01' }, root)).resolves.toMatchObject({ body: { data: { created: false } } });
    await expect(call('generateDigest', { period: '2026-12-02' }, root)).resolves.toMatchObject({ body: { data: { created: true } } });
    await expect(call('generateDigest', { period: '2026-11-30' }, root)).resolves.toMatchObject({ body: { data: { created: false, locked: true } } });
    expect(rows(DIGEST_TABLE)).toMatchObject([
      { edition_key: 'daily:2026-11-30', origin: 'upstream', highlights_json: ['正式刊期要点'] },
      { edition_key: 'daily:2026-12-01', origin: 'generated', status: 'published', summary: '设备进展 2026-12-01' },
      { edition_key: 'daily:2026-11-29', origin: 'upstream', status: 'draft' },
      { edition_key: 'daily:2026-12-02', origin: 'generated', status: 'published' },
    ]);
  });

  it('shares a manual and scheduled lock and returns only sanitized per-section statistics', async () => {
    const { call, engineSync, scheduler } = fixture();
    let signalStarted!: () => void;
    const started = new Promise<void>((resolve) => { signalStarted = resolve; });
    let release!: () => void;
    const paused = new Promise<void>((resolve) => { release = resolve; });
    engineSync.mockImplementationOnce(async (section) => {
      signalStarted();
      await paused;
      return { section, mode: 'incremental', asOf: PROJECTION, created: 1, deleted: 1, updated: 1, skipped: 0, writes: 3 };
    }).mockRejectedValueOnce(new Error(TOKEN));
    const work = call('syncNow', { sections: ['news', 'tenders', 'news'], forceFullResync: true }, root);
    await started;
    await expect(scheduler.run(['products'])).resolves.toBeNull();
    await expect(call('syncNow', { section: 'news' }, root)).resolves.toMatchObject({ status: 409 });
    release();
    const result = await work;
    expect(result).toMatchObject({ body: { data: { results: [
      { section: 'news', created: 1, updated: 1, deleted: 1, skipped: 0, mode: 'incremental', asOf: PROJECTION },
      { section: 'tenders', error: 'sync_failed' },
    ] } } });
    const signal = expect.any(AbortSignal);
    expect(engineSync.mock.calls).toEqual([['news', { forceFullResync: true, signal }], ['tenders', { forceFullResync: true, signal }]]);
    expect(JSON.stringify(result)).not.toContain(TOKEN);
    expect(scheduler.hasFailed('tenders')).toBe(true);
    expect(scheduler.busy).toBe(false);
  });

  it('uses the local success time for sync health and gives sync failures precedence', async () => {
    const { call, seed, engineSync, scheduler } = fixture();
    const localSuccess = new Date(now - 23 * 3_600_000);
    const oldProjection = '2026-07-01T00:00:00Z';
    seed('ins_sync_watermarks', { section: 'taxonomy', last_successful_at: localSuccess, as_of: oldProjection });
    seed('ins_sync_watermarks', { section: 'news', last_successful_at: new Date(now - 25 * 3_600_000), as_of: oldProjection });
    seed('ins_sync_watermarks', { section: 'tenders', last_successful_at: localSuccess, as_of: oldProjection });
    engineSync.mockRejectedValueOnce(new Error('sync failed'));
    await scheduler.run(['tenders']);
    await expect(call('overview')).resolves.toMatchObject({ body: { data: { health: expect.arrayContaining([
      { section: 'taxonomy', status: 'healthy', asOf: oldProjection, lastSuccessfulAt: localSuccess.toISOString() },
      expect.objectContaining({ section: 'news', status: 'stale' }),
      expect.objectContaining({ section: 'tenders', status: 'error' }),
      expect.objectContaining({ section: 'companies', status: 'waiting', lastSuccessfulAt: null }),
    ]) } } });
  });

  it('sorts news and tenders by publication time before pagination, including filtered pages', async () => {
    const { call, mirror } = fixture();
    for (const [id, publishedAt] of [
      ['latest', '2026-12-08T23:00:00Z'], ['earlier', '2026-12-09T02:00:00+08:00'], ['undated', null],
    ]) {
      mirror('ins_news_items', 'news', { ...NEWS, id, publishedAt });
      mirror('ins_tenders', 'tenders', { ...TENDER, id, publishedAt });
    }
    mirror('ins_tenders', 'tenders', { ...TENDER, id: 'awarded', status: 'award', publishedAt: '2026-12-10T08:00:00Z' });
    await expect(call('list', { collection: 'ins_news_items', pageSize: 1 })).resolves.toMatchObject({
      body: { data: { total: 3, items: [{ sourceId: 'latest' }] } },
    });
    await expect(call('list', { collection: 'ins_news_items', page: 2, pageSize: 1, category: NEWS.category })).resolves.toMatchObject({
      body: { data: { total: 3, items: [{ sourceId: 'earlier' }] } },
    });
    await expect(call('list', { collection: 'ins_tenders', pageSize: 1 })).resolves.toMatchObject({
      body: { data: { total: 4, items: [{ sourceId: 'awarded' }] } },
    });
    await expect(call('list', { collection: 'ins_tenders', status: 'active', region: 'domestic' })).resolves.toMatchObject({
      body: { data: { total: 3, items: [{ sourceId: 'latest' }, { sourceId: 'earlier' }, { sourceId: 'undated' }] } },
    });
  });

  it('sorts 09:00 and 10:00 as Beijing times alongside explicit offsets on a UTC host', async () => {
    vi.stubEnv('TZ', 'UTC');
    try {
      expect(new Date('2026-12-09T09:00').getTimezoneOffset()).toBe(0);
      const { call, mirror } = fixture();
      for (const [id, publishedAt] of [
        ['later-local', '2026-12-09 10:00'], ['earlier-local', '2026-12-09T09:00'],
        ['between-utc', '2026-12-09T01:30:00Z'], ['date-only', '2026-12-09'], ['previous-evening', '2026-12-08T20:00:00Z'],
      ]) {
        mirror('ins_news_items', 'news', { ...NEWS, id, publishedAt });
        mirror('ins_tenders', 'tenders', { ...TENDER, id, publishedAt });
      }
      for (const collection of ['ins_news_items', 'ins_tenders']) {
        await expect(call('list', { collection })).resolves.toMatchObject({ body: { data: {
          items: ['later-local', 'between-utc', 'earlier-local', 'previous-evening', 'date-only'].map((sourceId) => ({ sourceId })),
        } } });
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('labels market trend industries by live taxonomy and falls back to unmatched codes', async () => {
    const { call, mirror } = fixture();
    mirror('ins_tenders', 'tenders', { ...TENDER, industries: ['I10', 'I7', 'I7', 'I3'] });
    mirror('ins_tenders', 'tenders', { ...TENDER, id: 'second', industries: [{ id: 'I10' }] });
    mirror('ins_taxonomy_nodes', 'taxonomy', { id: 'I10', name: '科研与交通装备' }, { node_type: 'industries' });
    mirror('ins_taxonomy_nodes', 'taxonomy', { id: 'I7', name: '用途示例' }, { node_type: 'applications' });
    mirror('ins_taxonomy_nodes', 'taxonomy', { id: 'I3', name: '已撤下的行业' }, { node_type: 'industries', deleted: true });
    await expect(call('list', { collection: 'ins_markets', report: 'market_trends' })).resolves.toMatchObject({ body: { data: {
      trends: { industries: [{ label: '科研与交通装备', count: 2 }, { label: 'I3', count: 1 }, { label: 'I7', count: 1 }] },
    } } });
  });

  it('keeps counts and codes separate for industries sharing a taxonomy name', async () => {
    const { call, mirror } = fixture();
    const name = '科研机构';
    mirror('ins_taxonomy_nodes', 'taxonomy', { id: 'I10', name }, { node_type: 'industries' });
    mirror('ins_taxonomy_nodes', 'taxonomy', { id: 'I7', name }, { node_type: 'industries' });
    mirror('ins_taxonomy_nodes', 'taxonomy', { id: 'I3', name: '汽车' }, { node_type: 'industries' });
    mirror('ins_tenders', 'tenders', { ...TENDER, industries: [{ id: 'I10', name }, { id: 'I7', name }, 'I3'] });
    mirror('ins_tenders', 'tenders', { ...TENDER, id: 'second', industries: ['I10'] });
    await expect(call('list', { collection: 'ins_markets', report: 'market_trends' })).resolves.toMatchObject({ body: { data: {
      trends: { industries: [
        { code: 'I10', label: '科研机构 (I10)', count: 2 },
        { code: 'I3', label: '汽车', count: 1 },
        { code: 'I7', label: '科研机构 (I7)', count: 1 },
      ] },
    } } });
  });

  it('prioritizes products with verified specs and images before using stable company and model ordering', async () => {
    const { call, mirror } = fixture();
    const specs = [{ key: 'frequency', verification: 'verified' }];
    mirror('ins_products', 'products', { ...PRODUCT, id: 'verified-image', specs }, { image_proxy_url: '/api/data/v1/products/verified-image/image' });
    mirror('ins_products', 'products', { ...PRODUCT, id: 'verified', specs });
    mirror('ins_products', 'products', { ...PRODUCT, id: 'image', imageUrl: 'https://media.example.invalid/api/data/v1/products/image/image' });
    mirror('ins_products', 'products', { ...PRODUCT, id: 'model-2', companyName: 'Alpha', model: 'Demo 2' });
    mirror('ins_products', 'products', { ...PRODUCT, id: 'model-10', companyName: 'Alpha', model: 'Demo 10' });
    mirror('ins_products', 'products', { ...PRODUCT, id: 'other-company', companyName: 'Zeta', model: 'Demo 1' });
    await expect(call('list', { collection: 'ins_products', pageSize: 3 })).resolves.toMatchObject({
      body: { data: { total: 6, items: [{ sourceId: 'verified-image' }, { sourceId: 'verified' }, { sourceId: 'image' }] } },
    });
    await expect(call('list', { collection: 'ins_products', pageSize: 3, page: 2 })).resolves.toMatchObject({
      body: { data: { total: 6, items: [{ sourceId: 'model-2' }, { sourceId: 'model-10' }, { sourceId: 'other-company' }] } },
    });
  });

  it('upserts triage by login and source and refuses PII or unknown entities', async () => {
    const { call, mirror, rows } = fixture();
    mirror('ins_news_items', 'news', NEWS);
    const input = { section: 'news', sourceId: NEWS.id, status: 'useful', note: '适合持续跟踪', tags: ['设备', '设备'] };
    await expect(call('triage', input)).resolves.toMatchObject({ status: 200 });
    await expect(call('triage', { ...input, status: 'noise' })).resolves.toMatchObject({ status: 200 });
    await expect(call('triage', input, root)).resolves.toMatchObject({ status: 200 });
    expect(rows(TRIAGE_TABLE)).toMatchObject([
      { user_id: '42', status: 'noise', note: '适合持续跟踪', tags: ['设备'] }, { user_id: '11', status: 'useful' },
    ]);
    await expect(call('triage', { ...input, note: ['sample', '@', 'example.org'].join('') })).resolves.toMatchObject({ status: 400 });
    await expect(call('triage', { ...input, tags: [['139', '0000', '0000'].join('')] })).resolves.toMatchObject({ status: 400 });
    await expect(call('triage', { ...input, user_id: '11' })).resolves.toMatchObject({ status: 400 });
    await expect(call('triage', { ...input, sourceId: 'missing' })).resolves.toMatchObject({ status: 404 });
    await expect(call('triage', { ...input, note: '联系人演示甲' })).resolves.toMatchObject({ status: 400 });
    await expect(call('triage', { ...input, tags: ['演示甲负责'] })).resolves.toMatchObject({ status: 400 });
    await expect(call('triage', { ...input, note: '电话' + ['010', '00000000'].join('-') })).resolves.toMatchObject({ status: 400 });
    for (const note of ['请找某甲核对', '某先生上午确认', '请某女士确认', '与某总核对', '某经理确认', '对 接 人某甲']) {
      await expect(call('triage', { ...input, note })).resolves.toMatchObject({ status: 400 });
      await expect(call('triage', { ...input, tags: [note] })).resolves.toMatchObject({ status: 400 });
    }
    await expect(call('triage', { ...input, note: '查找资料后核对采购总价' })).resolves.toMatchObject({ status: 200 });
  });

  it('uses stable follow identity with idempotent desired-state writes and scopes removal to the viewer', async () => {
    const { call, rows } = fixture();
    const input = { target_type: 'company', target_key: 'corp-demo', label: '示例厂商' };
    await Promise.all([call('toggleFollow', { ...input, following: true }), call('toggleFollow', { ...input, following: true })]);
    await call('toggleFollow', { ...input, following: true }, root);
    expect(rows(FOLLOW_TABLE)).toHaveLength(2);
    await expect(call('toggleFollow', input)).resolves.toMatchObject({ body: { data: { following: false } } });
    await expect(call('toggleFollow', { ...input, following: false })).resolves.toMatchObject({ body: { data: { following: false } } });
    expect(rows(FOLLOW_TABLE)).toMatchObject([{ user_id: '11', target_key: input.target_key }]);
    await expect(call('toggleFollow', input)).resolves.toMatchObject({ body: { data: { following: true } } });
    await expect(call('toggleFollow', { ...input, target_type: 'people' })).resolves.toMatchObject({ status: 400 });
  });

  it('deduplicates all conversions and reserves structured work through the shared Action boundary', async () => {
    const { call, mirror, seed, manager, db, rows } = fixture();
    mirror('ins_tenders', 'tenders', { ...TENDER, contacts: { contactName: '待清洗' } });
    mirror('ins_tenders', 'tenders', { ...TENDER, id: 'for-target' });
    mirror('ins_products', 'products', {
      ...PRODUCT, companyId: 'vendor-1', productLine: '传感器', specs: [{ key: 'frequency', value: 12, sourceUrl: 'https://example.org/spec' }],
    });
    for (const nodeType of ['segments', 'industries', 'applications'] as const) {
      for (const node of TAXONOMY[nodeType]) mirror('ins_taxonomy_nodes', 'taxonomy', node, { node_type: nodeType });
    }
    const entityId = '1ef68161-ef21-4a13-83e0-8d8d2c81e7cd';
    seed('ont_product_models', {
      model_code: 'OWN-MODEL', entity_id: entityId, expired_at: null, invalid_at: null, valid_at: new Date(now - 1000),
    });
    const calls = vi.spyOn(db, 'getCollection');
    const tender = { action: 'tender_to_opportunity', sourceId: TENDER.id };
    const product = { action: 'product_to_benchmark', sourceId: PRODUCT.id, targetModelCode: 'OWN-MODEL' };
    const market = { action: 'market_to_planning_gap', sourceId: 'SM-1', summary: '补足工况监测覆盖' };
    const completed = (ref: string) => ({ status: 'completed' as const, targetRef: ref });
    const actions = {
      tender_to_opportunity: vi.fn(async () => completed('demo-opportunity')),
      product_to_benchmark: vi.fn(async () => completed('demo-benchmark')),
      market_to_planning_gap: vi.fn(async () => completed('demo-planning')),
    } satisfies SharedInsightsOntologyActions;
    await expect(call('convertToOntology', { ...product, targetModelCode: 'UNKNOWN' })).resolves.toMatchObject({ status: 404 });
    await expect(call('convertToOntology', tender)).resolves.toMatchObject({ body: { data: { status: 'queued_for_target' } } });
    await expect(call('convertToOntology', market)).resolves.toMatchObject({ body: { data: { status: 'queued_for_target' } } });
    const unregister = registerSharedInsightsOntologyActions(manager, actions);
    await expect(call('convertToOntology', { ...tender, sourceId: 'for-target' })).resolves.toMatchObject({
      body: { data: completed('demo-opportunity') },
    });
    await expect(call('convertToOntology', product)).resolves.toMatchObject({ body: { data: completed('demo-benchmark') } });
    await expect(call('convertToOntology', market)).resolves.toMatchObject({ body: { data: completed('demo-planning') } });
    await expect(call('convertToOntology', tender, root)).resolves.toMatchObject({ status: 403 });
    await expect(call('convertToOntology', { ...tender, retry: true })).resolves.toMatchObject({
      body: { data: completed('demo-opportunity') },
    });
    for (const proposed of [tender, product, market]) {
      await expect(call('convertToOntology', proposed, root)).resolves.toMatchObject({ status: 409, error: 'duplicate_conversion' });
    }
    expect(actions.tender_to_opportunity).toHaveBeenCalledWith(expect.objectContaining({
      ownerId: '42', payload: expect.objectContaining({ sourceId: 'for-target', buyerName: TENDER.buyer }),
    }));
    expect(actions.product_to_benchmark).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      ownerId: '42', transaction: expect.any(Object), payload: expect.objectContaining({ targetEntityId: entityId }),
    }));
    expect(actions.market_to_planning_gap).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      payload: expect.objectContaining({ industryNodeId: 'I1', applicationNodeId: 'A1' }),
    }));
    expect(rows(CONVERSION_TABLE)).toMatchObject([
      { action: tender.action, status: 'completed', user_id: '42', payload_json: { buyerName: TENDER.buyer } },
      { action: market.action, status: 'completed', target_ref: 'demo-planning' },
      { action: tender.action, status: 'completed', target_ref: 'demo-opportunity' },
      { action: product.action, status: 'completed', target_ref: 'demo-benchmark' },
    ]);
    expect(JSON.stringify(rows(CONVERSION_TABLE))).not.toContain('contacts');
    expect(calls.mock.calls.map(([name]) => name).filter((name) => !name.startsWith('ins_'))).toEqual(['ont_product_models', 'ont_product_models']);
    unregister();
  });

  it('streams a known product image without redirect or exposed credentials and blocks arbitrary hosts and media types', async () => {
    const { call, fetcher, mirror } = fixture();
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const imageUrl = ENV.INSIGHTS_WORKBENCH_DATA_API_URL + '/products/product%3A1/image';
    mirror('ins_products', 'products', PRODUCT, { image_proxy_url: '/api/data/v1/products/product%3A1/image' });
    mirror('ins_products', 'products', { ...PRODUCT, id: 'other' }, { image_proxy_url: 'https://example.org/api/data/v1/products/other/image' });
    mirror('ins_products', 'products', { ...PRODUCT, id: 'different-origin' }, {
      image_proxy_url: 'https://media.example.invalid/api/data/v1/products/different-origin/image',
    });
    await expect(call('productImage', { source_id: 'missing' })).resolves.toMatchObject({ status: 404 });
    await expect(call('productImage', { source_id: 'other' })).resolves.toMatchObject({ status: 404 });
    expect(fetcher).not.toHaveBeenCalled();
    fetcher.mockResolvedValueOnce(new Response(png, { headers: { 'content-type': 'image/png' } }));
    await expect(call('productImage', { source_id: 'different-origin' })).resolves.toMatchObject({ status: 200 });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(new URL(ENV.INSIGHTS_WORKBENCH_DATA_API_URL + '/products/different-origin/image'),
      expect.objectContaining({ redirect: 'error' }));
    fetcher.mockClear();
    fetcher.mockResolvedValueOnce(new Response(png, { headers: { 'content-type': 'image/png' } }));
    const result = await call('productImage', { source_id: PRODUCT.id });
    expect(result.status).toBe(200);
    expect(result.headers.get('content-type')).toBe('image/png');
    expect(result.headers.get('x-content-type-options')).toBe('nosniff');
    expect(result.headers.get('cache-control')).toBe('private, no-store');
    const chunks = [];
    for await (const chunk of (result as { body: AsyncIterable<Uint8Array> }).body) chunks.push(chunk);
    expect(Buffer.concat(chunks)).toEqual(Buffer.from(png));
    expect([...result.headers.values()].join(' ')).not.toContain(TOKEN);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(new URL(imageUrl), expect.objectContaining({
      redirect: 'error', headers: expect.objectContaining({ Authorization: 'Bearer ' + TOKEN }),
    }));
    fetcher.mockResolvedValueOnce(new Response('blocked', { headers: { 'content-type': 'image/svg+xml' } }));
    await expect(call('productImage', { source_id: PRODUCT.id })).resolves.toMatchObject({ status: 415 });
    fetcher.mockRejectedValueOnce(new Error(TOKEN));
    await expect(call('productImage', { source_id: PRODUCT.id })).resolves.toMatchObject({ status: 502, error: 'image_unavailable' });
  });
  it('projects only same-entity brand and cover availability and rejects disguised SVG', async () => {
    const { call, fetcher, mirror } = fixture();
    const base = ENV.INSIGHTS_WORKBENCH_DATA_API_URL;
    const title = '示范洞察';
    mirror('ins_news_items', 'news', {
      ...NEWS, aiInsight: title, thumbnailUrl: base + '/news/' + encodeURIComponent(NEWS.id) + '/thumbnail',
      sourceLogoUrl: base + '/news/another/logo',
    });
    const news = await call('listNews', { sourceId: NEWS.id });
    expect(news).toMatchObject({ body: { data: { items: [{ hasCover: true, hasLogo: false, payload: { aiInsight: title } }] } } });
    expect(JSON.stringify(news)).not.toContain('thumbnailUrl');
    await expect(call('productImage', { kind: 'sourceLogo', source_id: NEWS.id })).resolves.toMatchObject({ status: 404 });
    expect(fetcher).not.toHaveBeenCalled();
    fetcher.mockResolvedValueOnce(new Response('<svg/>', { headers: { 'content-type': 'image/png' } }));
    await expect(call('productImage', { kind: 'cover', source_id: NEWS.id })).resolves.toMatchObject({ status: 415 });
    expect(fetcher).toHaveBeenCalledWith(new URL(base + '/news/' + encodeURIComponent(NEWS.id) + '/thumbnail'), expect.objectContaining({ redirect: 'error' }));
  });
  it('rejects oversized images before sending headers, including a chunked nine MiB stream', async () => {
    const { call, fetcher, mirror } = fixture();
    mirror('ins_products', 'products', PRODUCT, {
      image_proxy_url: ENV.INSIGHTS_WORKBENCH_DATA_API_URL + '/products/product%3A1/image',
    });
    const chunks = 9;
    const unit = new Uint8Array(1024 * 1024);
    let pulled = 0;
    let cancelled = false;
    fetcher.mockResolvedValueOnce(new Response(unit, {
      headers: { 'content-type': 'image/png', 'content-length': String(chunks * unit.byteLength) },
    }));
    await expect(call('productImage', { source_id: PRODUCT.id })).resolves.toMatchObject({ status: 413 });
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulled === chunks) controller.close();
        else { pulled++; controller.enqueue(unit); }
      },
      cancel() { cancelled = true; },
    });
    fetcher.mockResolvedValueOnce(new Response(stream, { headers: { 'content-type': 'image/webp' } }));
    await expect(call('productImage', { source_id: PRODUCT.id })).resolves.toMatchObject({ status: 413 });
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThan(chunks);
    expect(fetcher.mock.calls.every(([, options]) => options?.signal?.aborted)).toBe(true);
  });

});

describe('background sync and shell adapters', () => {
  afterEach(() => vi.useRealTimers());

  it('starts only when enabled, floors the interval, skips overlap and stops further ticks', async () => {
    vi.useFakeTimers();
    const { scheduler, engineSync } = fixture();
    scheduler.start({});
    await vi.advanceTimersByTimeAsync(600_000);
    expect(engineSync).not.toHaveBeenCalled();
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    const normal = engineSync.getMockImplementation()!;
    engineSync.mockImplementationOnce(async (section) => { await waiting; return normal(section); });
    scheduler.start({ INSIGHTS_SYNC_ENABLED: 'true', INSIGHTS_SYNC_INTERVAL_MS: '1' });
    scheduler.start({ INSIGHTS_SYNC_ENABLED: 'true', INSIGHTS_SYNC_INTERVAL_MS: '1' });
    await vi.advanceTimersByTimeAsync(59_999);
    expect(engineSync).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(120_001);
    expect(engineSync).toHaveBeenCalledTimes(1);
    expect(scheduler.busy).toBe(true);
    scheduler.stop();
    expect(engineSync.mock.calls[0][1]?.signal?.aborted).toBe(true);
    release();
    await vi.advanceTimersByTimeAsync(1);
    expect(engineSync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(engineSync).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('emits capped, local, privacy-clean shell results using the frozen schema and degrades on failures', async () => {
    const { data, db, mirror, seed } = fixture();
    for (let i = 0; i < 30; i++) mirror('ins_news_items', 'news', { ...NEWS, id: 'article-' + i, title: '仪器资讯' });
    mirror('ins_tenders', 'tenders', { ...TENDER, deadline: new Date(now + 86_400_000).toISOString() });
    mirror('ins_tenders', 'tenders', { ...TENDER, id: 'closed-1', status: 'awarded' });
    mirror('ins_products', 'products', { ...PRODUCT, model: '仪器型号' });
    mirror('ins_companies', 'companies', { id: 'demo-1', name: '仪器厂商' });
    mirror('ins_markets', 'industries', { id: 'scene-1', name: '仪器场景', description: '演示甲负责' });
    mirror('ins_news_items', 'news', { ...NEWS, id: 'private-1', title: '仪器采购联系人演示甲' });
    mirror('ins_news_items', 'news', { ...NEWS, id: 'private-2', title: '仪器调研演示甲表示支持' });
    mirror('ins_news_items', 'news', { ...NEWS, id: 'private-3', title: '仪器采购找某甲', summary: '不纳入检索' });
    mirror('ins_news_items', 'news', { ...NEWS, id: 'private-4', title: '仪器采购某总最新意向' });
    mirror('ins_tenders', 'tenders', { ...TENDER, id: 'public-5', title: '仪器验收采购', buyer: '某经理采购中心',
      contacts: { organization: '独立联系人线索' }, requirement: '描述内容线索' });
    seed(CONVERSION_TABLE, { status: 'pending' });
    seed(CONVERSION_TABLE, { status: 'queued_for_target' });
    seed(CONVERSION_TABLE, { status: 'completed' });
    const schemas = shellProtocol();
    const reg = schemas.workbenchRegistrationSchema.parse(workbenchRegistration(data));
    expect(reg.menus).toHaveLength(7);
    expect(reg.menus).toContainEqual({ key: 'digests', label: '日报', path: '/insights/digests', icon: 'book' });
    expect(schemas.workbenchRegistrationSchema.safeParse({ ...reg, extra: true }).success).toBe(false);
    expect(schemas.workbenchRegistrationSchema.safeParse({ ...reg, menus: [...reg.menus, {
      key: 'additional', label: '附加', path: '/insights/additional',
    }] }).success).toBe(false);
    expect(schemas.workbenchRegistrationSchema.safeParse({ ...reg, menus: reg.menus.map((menu) => ({
      ...menu, extra: true,
    })) }).success).toBe(false);
    const liveRows = vi.spyOn(data, 'liveRows');
    const finds = ['ins_news_items', 'ins_tenders', 'ins_products', 'ins_companies', 'ins_markets']
      .map((name) => vi.spyOn(db.getCollection(name)!.model, 'findAll'));
    const results = (await reg.searchAdapter!(' 仪器 ')).map((item) => schemas.shellSearchResultSchema.parse(item));
    expect(results.length).toBeLessThanOrEqual(20);
    expect(liveRows).not.toHaveBeenCalled();
    expect(finds.flatMap((spy) => spy.mock.calls).every(([options]) => options.limit && options.limit <= 8)).toBe(true);
    expect(finds.every((spy) => spy.mock.calls.length <= 2)).toBe(true);
    expect(finds.flatMap((spy) => spy.mock.calls).every(([options]) => options.attributes)).toBe(true);
    for (const [name, spy] of ['ins_companies', 'ins_products', 'ins_markets'].map((name) => [name, finds[['ins_news_items', 'ins_tenders', 'ins_products', 'ins_companies', 'ins_markets'].indexOf(name)]] as const)) {
      for (const [options] of spy.mock.calls) {
        const fields = (options.attributes ?? []).filter((field): field is string => typeof field === 'string');
        expect(fields).not.toContain('published_at');
        expect(options.order).toEqual([['changed_at', 'DESC'], ['id', 'DESC']]);
      }
    }
    for (const spy of [finds[0], finds[1]]) {
      expect(spy.mock.calls.every(([options]) => (options.attributes ?? []).includes('published_at'))).toBe(true);
      expect(spy.mock.calls.every(([options]) => options.order?.[0]?.[0] === 'published_at')).toBe(true);
    }
    expect(JSON.stringify(results)).not.toMatch(/演示甲|某总|某甲|某经理/);
    const [approved] = await reg.searchAdapter!('仪器验收');
    expect(approved).toMatchObject({ label: '仪器验收采购' });
    expect(approved).not.toHaveProperty('detail');
    await expect(reg.searchAdapter!('描述内容线索')).resolves.toEqual([]);
    await expect(reg.searchAdapter!('演示甲')).resolves.toEqual([]);
    await expect(reg.searchAdapter!('people')).resolves.toEqual([]);
    expect(results.every(({ path }) => path.startsWith('/insights/'))).toBe(true);
    expect(new Set(results.map(({ path }) => path.split('?')[0]))).toHaveProperty('size', 5);
    expect(results).toContainEqual(expect.objectContaining({
      label: '仪器厂商', path: '/insights/companies?sourceId=demo-1&section=companies',
    }));
    await expect(reg.searchAdapter!('')).resolves.toEqual([]);
    const pending = schemas.shellPendingSummarySchema.parse(await reg.pendingCountAdapter!());
    expect(pending).toMatchObject({ count: 1, items: [{ count: 1, path: '/insights/tenders?status=priority' }] });
    vi.spyOn(db, 'getCollection').mockImplementation(() => { throw new Error(TOKEN); });
    await expect(reg.searchAdapter!('仪器')).resolves.toEqual([]);
    await expect(reg.pendingCountAdapter!()).rejects.toThrow(TOKEN);
  });

  function context(signal = new AbortController().signal, limit = 20, budget = 1200) {
    return Object.freeze({ signal, deadlineAtMs: Date.now() + budget, limit, reportCategory: vi.fn() });
  }

  function ordered(ctx: ReturnType<typeof context>) {
    const keys = ['news', 'tenders', 'companies', 'products', 'markets'];
    return ctx.reportCategory.mock.calls.map(([e]) => e).sort((a, b) => keys.indexOf(a.category) - keys.indexOf(b.category));
  }

  it('reports five source counts before truncation without changing legacy output or exposing result content', async () => {
    const { data, mirror } = fixture();
    for (let n = 0; n < 24; n++) {
      mirror('ins_news_items', 'news', { ...NEWS, id: 'news-' + n, title: '声学设备' + n });
      mirror('ins_tenders', 'tenders', { ...TENDER, id: 'bid-' + n, title: '声学招标' + n });
    }
    mirror('ins_products', 'products', { ...PRODUCT, model: '声学型号' });
    mirror('ins_markets', 'applications', { id: 'market-1', name: '声学应用' });
    mirror('ins_companies', 'companies', { id: 'vendor-1', name: '声学研究院' });
    const search = shellProtocol().workbenchRegistrationSchema.parse(workbenchRegistration(data)).searchAdapter!;
    const ctx = context();
    const results = await search('声学', ctx.signal, ctx);
    expect(results).toEqual(await search('声学'));
    expect(results).toHaveLength(20);
    expect(results.slice(0, 7).map(({ label }) => label)).toEqual([
      '声学设备23', '声学招标23', '声学研究院', '声学型号', '声学应用', '声学设备22', '声学招标22',
    ]);
    const metrics = ordered(ctx);
    expect(metrics.map((c) => c.category)).toEqual(['news', 'tenders', 'companies', 'products', 'markets']);
    expect(metrics.map((c) => c.count)).toEqual([16, 16, 1, 1, 1]);
    expect(metrics.map((c) => !!c.truncated)).toEqual([true, true, false, false, false]);
    for (const event of metrics) {
      expect(event.status).toBe(event.count === 16 ? 'partial' : 'ok');
      expect(Number.isFinite(event.elapsedMs) && event.elapsedMs >= 0).toBe(true);
      expect(Object.keys(event).sort()).toEqual(['category', 'count', 'elapsedMs', ...(event.reason ? ['reason'] : []), 'status', 'truncated']);
    }
    const limited = context(undefined, 2);
    expect(await search('声学', limited.signal, limited)).toEqual(results.slice(0, 2));
    expect(ordered(limited).map((c) => c.count)).toEqual([16, 16, 1, 1, 1]);
    const broken = context();
    broken.reportCategory.mockImplementation(() => { throw new Error(TOKEN); });
    expect(await search('声学', broken.signal, broken)).toEqual(results);
    const empty = context();
    await expect(search('STM32', empty.signal, empty)).resolves.toEqual([]);
    expect(empty.reportCategory.mock.calls.map(([c]) => [c.status, c.count])).toEqual(Array(5).fill(['ok', 0]));
  });

  it('starts only admitted classes once before reads, even with rejected observer promises', async () => {
    const { data, mirror } = fixture();
    for (let i = 0; i < 19; i++) mirror('ins_news_items', 'news', { ...NEWS, id: 'news-' + i, title: '声学设备' + i });
    const starts: string[] = [];
    const ctx = { ...context(), reportCategoryStart: (name: string) => {
      starts.push(name);
      if (name === 'news') throw new Error(TOKEN);
      return Promise.reject(new Error(TOKEN));
    } };
    const actual = data.searchRows.bind(data);
    vi.spyOn(data, 'searchRows').mockImplementation((...args) => {
      expect(starts).toContain(args[0] === 'ins_news_items' ? 'news' : args[0].slice(4));
      return actual(...args);
    });
    const hits = await workbenchRegistration(data).searchAdapter!('声学', ctx.signal, ctx);
    expect(hits).toHaveLength(16);
    expect(starts.sort()).toEqual(['companies', 'markets', 'news', 'products', 'tenders']);
    expect(ordered(ctx)[0]).toMatchObject({ status: 'partial', reason: 'scan_limit', count: 16 });
    expect(ordered(ctx)[0].truncated).toBe(true);
    expect(ctx.reportCategory).toHaveBeenCalledTimes(5);
  });

  it('distinguishes proven scan limits, exhausted result sets and domain-only truncation', async () => {
    const { data, db } = fixture();
    Object.assign(db.sequelize, { escape: (v: string) => "'" + v + "'" });
    const read = vi.spyOn(data, 'searchRows');
    const run = workbenchRegistration(data).searchAdapter!;
    for (const hasMore of [false, true]) {
      read.mockImplementation(async (name) => name !== 'ins_news_items' ? [] :
        Array.from({ length: 16 }, (_, id) => ({ id, section: 'news' as const, source_id: 'news-' + id,
          search_has_more: hasMore, payload_json: { title: hasMore ? '设备' : '声学设备' } })));
      const ctx = context(undefined, 3);
      expect(await run('声学', ctx.signal, ctx)).toHaveLength(hasMore ? 0 : 3);
      expect(ordered(ctx)[0]).toMatchObject(hasMore ?
        { status: 'partial', reason: 'scan_limit', count: 0, truncated: true } :
        { status: 'ok', count: 16, truncated: true });
    }
    expect(read.mock.calls.every((args) => args[3] === 16 && args[4] === 0)).toBe(true);
  });

  it('skips protected terms before scheduling and reports only policy metadata', async () => {
    const { data } = fixture();
    const read = vi.spyOn(data, 'searchRows');
    const ctx = context();
    expect(await workbenchRegistration(data).searchAdapter!('联系人', ctx.signal, ctx)).toEqual([]);
    expect(read).not.toHaveBeenCalled();
    expect(ctx.reportCategory.mock.calls.map(([c]) => [c.status, c.reason, c.count, c.elapsedMs]))
      .toEqual(Array(5).fill(['skipped', 'policy', 0, 0]));
    expect(JSON.stringify(ctx.reportCategory.mock.calls)).not.toContain('联系人');
  });

  it('keeps valid deduplicated first-page hits when a later page fails', async () => {
    const { data, mirror } = fixture();
    mirror('ins_news_items', 'news', { ...NEWS, title: '声学动态' });
    const read = data.searchRows.bind(data);
    vi.spyOn(data, 'searchRows').mockImplementation(async (...args) => {
      if (args[0] !== 'ins_news_items') return [];
      if (args[4]) throw new Error(TOKEN);
      return Array(8).fill((await read(...args))[0]);
    });
    const ctx = context();
    expect(await workbenchRegistration(data).searchAdapter!('声学', ctx.signal, ctx)).toHaveLength(1);
    expect(ordered(ctx)[0]).toMatchObject({ status: 'partial', count: 1, reason: 'source_error' });
  });

  it('isolates faults and timeouts and keeps diagnostic messages free of driver errors', async () => {
    const { data, db, mirror } = fixture();
    mirror('ins_news_items', 'news', { ...NEWS, title: '声学动态' });
    mirror('ins_markets', 'applications', { id: 'market-1', name: '声学应用' });
    vi.spyOn(db.getCollection('ins_tenders')!.model, 'findAll').mockRejectedValue(new Error(TOKEN));
    vi.spyOn(db.getCollection('ins_products')!.model, 'findAll')
      .mockRejectedValue(Object.assign(new Error(TOKEN), { original: { code: '57014' } }));
    const search = workbenchRegistration(data).searchAdapter!;
    const ctx = context();
    const hits = await search('声学', ctx.signal, ctx);
    expect(hits.map(({ label }) => label)).toEqual(['声学动态', '声学应用']);
    expect(ordered(ctx)).toMatchObject([
      { status: 'ok' }, { status: 'error', reason: 'source_error' }, { status: 'ok' },
      { status: 'timeout', reason: 'deadline' }, { status: 'ok' },
    ]);
    vi.spyOn(data, 'searchRows').mockRejectedValue(new Error(TOKEN));
    await expect(search('声学', ctx.signal, ctx)).resolves.toEqual([]);
    expect(ctx.reportCategory.mock.calls.slice(5).map(([c]) => c.status)).toEqual(Array(5).fill('error'));
    expect(JSON.stringify(ctx.reportCategory.mock.calls)).not.toContain(TOKEN);
  });

  it('honours absolute deadlines and rejects mismatched signal references without reading', async () => {
    const { data } = fixture();
    const read = vi.spyOn(data, 'searchRows').mockImplementation(() => new Promise(() => {}));
    const search = workbenchRegistration(data).searchAdapter!;
    const expired = context(undefined, 20, -1);
    await expect(search('声学', expired.signal, expired)).resolves.toEqual([]);
    expect(expired.reportCategory.mock.calls.map(([e]) => e.reason)).toEqual(Array(5).fill('budget'));
    await expect(search('声学', new AbortController().signal, expired)).rejects.toThrow('invalid_search_signal');
    expect(read).not.toHaveBeenCalled();
    const ctx = context(undefined, 20, 35);
    await expect(search('声学', ctx.signal, ctx)).resolves.toEqual([]);
    expect(ordered(ctx).map((e) => e.reason)).toEqual(['deadline', 'budget', 'budget', 'deadline', 'budget']);
    expect(ordered(ctx).every(e => e.truncated)).toBe(true);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('holds two permits across searches until in-flight reads finish and drops cancelled work', async () => {
    const { data } = fixture();
    let release!: () => void;
    const stalled = new Promise<void>((resolve) => { release = resolve; });
    const find = vi.spyOn(data, 'searchRows').mockImplementation(async () => { await stalled; return []; });
    const search = workbenchRegistration(data).searchAdapter!;
    const other = workbenchRegistration(data).searchAdapter!;
    const abort = new AbortController();
    const timeout = new AbortController();
    const firstCtx = context(abort.signal);
    const secondCtx = context(timeout.signal);
    const first = search('声学', abort.signal, firstCtx);
    const second = other('STM32', timeout.signal, secondCtx);
    await Promise.resolve();
    expect(find.mock.calls.map(([name]) => name)).toEqual(['ins_news_items', 'ins_products']);
    abort.abort();
    timeout.abort(new DOMException('deadline', 'TimeoutError'));
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    await expect(second).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(ordered(firstCtx).map((item) => item.status)).toEqual(['aborted', 'skipped', 'skipped', 'aborted', 'skipped']);
    expect(secondCtx.reportCategory.mock.calls.map(([item]) => item.reason)).toEqual(Array(5).fill('deadline'));
    const third = other('声学');
    await Promise.resolve();
    expect(find).toHaveBeenCalledTimes(2);
    release();
    await expect(third).resolves.toEqual([]);
    expect(find).toHaveBeenCalledTimes(7);
  });

  it('does not arm a tiny PostgreSQL timeout that could also interrupt rollback', async () => {
    const { data, db } = fixture();
    Object.assign(db.sequelize, { escape: (s: string) => s });
    const read = vi.spyOn(db.getCollection('ins_news_items')!.model, 'findAll');
    await expect(data.searchRows('ins_news_items', ['title'], '声学', 16, 0, undefined, performance.now() + 5))
      .rejects.toMatchObject({ name: 'TimeoutError' });
    expect(read).not.toHaveBeenCalled();
    expect(db.sequelize.query.mock.calls.some(([sql]) => sql.includes('set_config'))).toBe(false);
  });

  it.each(['ins_news_items', 'ins_tenders'])('preserves the chronological %s window and checks for deeper titles', async (name) => {
    const { data, db } = fixture();
    Object.assign(db.sequelize, { escape: (v: string) => "'" + v.replaceAll("'", "''") + "'" });
    const find = vi.spyOn(db.getCollection(name)!.model, 'findAll');
    await data.searchRows(name, ['title'], "声学'仪器", 16);
    const [opts] = find.mock.calls[0];
    expect(opts.order).toEqual([['published_at', 'DESC NULLS LAST'], ['id', 'DESC']]);
    const sql = (opts.attributes!.at(-1) as [{ sql: string }, string])[0].sql;
    expect(sql).toContain("= '声学''仪器'");
    expect(sql).toContain('bool_or(');
    for (const blank of [' ', '\t', '\r', '\n', '\u00a0', '\u3000', '\ufeff']) expect(sql).toContain(blank);
    expect(opts.limit).toBe(16);
    expect(JSON.stringify(opts.attributes)).toContain('count(*) OVER () > 16');
    expect(find).toHaveBeenCalledOnce();
  });

  it.each(['news', 'tenders'] as const)('only promotes validated, distinct %s titles from the supplement', async (section) => {
    const { data, db } = fixture();
    Object.assign(db.sequelize, { escape: (v: string) => "'" + v + "'" });
    const name = section === 'news' ? 'ins_news_items' : 'ins_tenders';
    const find = vi.spyOn(db.getCollection(name)!.model, 'findAll');
    const row = (id: number, title: string, source = 'note-' + id) => ({
      id, section, source_id: source, search_has_more: true, search_more_titles: true, payload_json: { title },
    });
    const base = Array.from({ length: 16 }, (_, i) => row(i + 1, i === 15 ? 'test equipment模型' : '行业动态'));
    const rejected = [row(17, '　Test Equipment　'), row(18, 'test equipment', 'Dr.Test-18'),
      row(19, 'test equipment', 'missing'), row(20, 'test equipment', 'id-9' + '/'.repeat(170)),
      row(16, 'TEST EQUIPMENT')];
    for (const valid of [false, true]) {
      find.mockClear().mockResolvedValueOnce(base).mockResolvedValueOnce(valid ?
        [...rejected, row(21, '\tTEST EQUIPMENT　'), row(21, 'test equipment')] : rejected);
      const ctx = { ...context(), reportCategoryStart: vi.fn() };
      const hits = await workbenchRegistration(data).searchAdapter!('test equipment', ctx.signal, ctx);
      expect(hits.map(hit => hit.id)).toEqual((valid ? [21, 16] : [16]).map(id => name + ':' + id));
      expect(find).toHaveBeenCalledTimes(2);
      const [first, second] = find.mock.calls.map(([o]) => o);
      expect(second.transaction).toBe(first.transaction);
      expect(JSON.stringify(first.attributes)).toContain('CASE WHEN row_number() OVER');
      expect(JSON.stringify(second.attributes)).not.toContain('CASE WHEN row_number() OVER');
      expect([first.limit, second.limit]).toEqual([16, 16]);
      expect(ctx.reportCategoryStart.mock.calls.filter(([c]) => c === section)).toHaveLength(1);
      expect(ctx.reportCategory.mock.calls.filter(([e]) => e.category === section)).toEqual([
        [expect.objectContaining({ status: 'partial', reason: 'scan_limit', count: valid ? 2 : 1, truncated: true })],
      ]);
    }
  });

  it.each(['news', 'tenders'] as const)('recovers %s only after a failed second read has been cleaned up', async section => {
    const { data, db } = fixture();
    Object.assign(db.sequelize, { escape: (v: string) => "'" + v + "'" });
    const name = section === 'news' ? 'ins_news_items' : 'ins_tenders';
    const find = vi.spyOn(db.getCollection(name)!.model, 'findAll');
    const first = Array.from({ length: 16 }, (_, id) => ({
      id, section, source_id: 'note-' + id, search_has_more: true, search_more_titles: true,
      payload_json: { title: id === 15 ? '声学设备模型' : '行业动态' },
    }));
    const run = workbenchRegistration(data).searchAdapter!;
    for (const code of ['22012', '57014']) {
      const ctx = context();
      find.mockClear().mockResolvedValueOnce(first)
        .mockRejectedValueOnce(Object.assign(new Error(TOKEN), { original: { code } }));
      const hits = await run('声学设备', ctx.signal, ctx);
      expect(hits.map(hit => hit.id)).toEqual([name + ':15']);
      expect(find).toHaveBeenCalledTimes(2);
      expect(ordered(ctx).find(e => e.category === section)).toMatchObject({
        status: 'partial', reason: code === '57014' ? 'deadline' : 'source_error', count: 1, truncated: true,
      });
      expect(JSON.stringify(ctx.reportCategory.mock.calls)).not.toContain(TOKEN);
    }
  });

  it('limits the stable partition of valid distinct results, independent of holes and duplicate rows', async () => {
    const { data, db } = fixture();
    Object.assign(db.sequelize, { escape: (v: string) => "'" + v + "'" });
    const read = vi.spyOn(data, 'searchRows');
    const run = workbenchRegistration(data).searchAdapter!;
    let seed = 76;
    const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
    for (let trial = 0; trial < 64; trial++) {
      const rows = Array.from({ length: 32 }, (_, index) => {
        const id = trial === 0 ? index : next() % 39;
        const type = trial === 0 ? 0 : next() % 7;
        return {
          id, section: 'news' as const, source_id: type === 2 ? 'missing' : 'note-' + id, search_has_more: true,
          payload_json: { title: type === 3 ? '行业动态' : type === 4 ? '声学设备模型' : '声学设备' },
        };
      });
      read.mockImplementation(async table => table === 'ins_news_items' ? rows : []);
      const ctx = context();
      const hits = await run('声学设备', ctx.signal, ctx);
      const valid = rows.filter(r => r.source_id !== 'missing' && r.payload_json.title !== '行业动态');
      const expected = valid.filter((r, i) => valid.findIndex(v => v.id === r.id) === i)
        .sort((a, b) => a.payload_json.title.length - b.payload_json.title.length)
        .slice(0, 16).map(row => 'ins_news_items:' + row.id);
      expect(hits.map(h => h.id)).toEqual(expected);
      expect(ordered(ctx)[0]).toMatchObject({ status: 'partial', count: expected.length, truncated: true });
    }
  });

  it('does not issue a supplemental read after cancellation', async () => {
    const { data, db } = fixture();
    Object.assign(db.sequelize, { escape: (v: string) => "'" + v + "'" });
    const ctrl = new AbortController();
    const find = vi.spyOn(db.getCollection('ins_news_items')!.model, 'findAll').mockImplementation(async () => {
      ctrl.abort();
      return Array.from({ length: 16 }, (_, id) => ({ id, search_more_titles: true, search_has_more: true }));
    });
    await expect(data.searchRows('ins_news_items', ['title'], '声学', 16, 0, ctrl.signal))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(find).toHaveBeenCalledOnce();
  });

  it('checks source eligibility again and trims the title before final display', async () => {
    const { data, mirror } = fixture();
    for (const id of ['item', 'contact-23', 'people-4', 'note-5']) {
      mirror('ins_news_items', 'news', { ...NEWS, id, title: '\t　声学设备　\r' });
    }
    const ctx = context();
    const hits = await workbenchRegistration(data).searchAdapter!(' 　声学设备\t', ctx.signal, ctx);
    expect(hits).toMatchObject([{ label: '声学设备', path: expect.stringContaining('sourceId=note-5') }]);
    expect(ordered(ctx)[0]).toMatchObject({ status: 'ok', count: 1, truncated: false });
  });

  it('only uses invariant fragments as a PG prefilter and leaves ID, reader and field predicates intact', async () => {
    const { data, db } = fixture();
    const escape = vi.fn((s: string) => "'" + s + "'");
    Object.assign(db.sequelize, { escape });
    const find = vi.spyOn(db.getCollection('ins_news_items')!.model, 'findAll');
    for (const term of ['声学', 'stm32', 'test', "a'%_\\"]) {
      await data.searchRows('ins_news_items', ['title'], term);
    }
    for (const [opts] of find.mock.calls) {
      expect(opts.order).toEqual([['published_at', 'DESC NULLS LAST'], ['id', 'DESC']]);
      expect(JSON.stringify(opts.attributes)).toContain('count(*) OVER () > 8');
    }
    expect(escape.mock.calls).toEqual([['声学'], ['声学'], ['32'], ['stm32'], ['test'], ["a'%_\\"]]);
    const predicates = find.mock.calls.map(([o]) => o.where![Symbol.for('or')] as Record<string | symbol, unknown>[]);
    for (const [reader, id] of predicates) {
      expect(reader.reader_visible).toBe(true);
      expect(reader.reader_search).toBeDefined();
      expect(id.source_id).toBeDefined();
    }
    expect(JSON.stringify(predicates[0][2][Symbol.for('and')])).toContain('chr(92)');
    expect(predicates[2][2][Symbol.for('and')]).toBeUndefined();
    expect(db.sequelize.query).toHaveBeenCalledTimes(8);
    expect(db.sequelize.query).toHaveBeenCalledWith('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY', expect.anything());
  });

  it('prefilters single ideographs including astral characters without bypassing the original field check', async () => {
    const { data, db } = fixture();
    Object.assign(db.sequelize, { escape: (v: string) => "'" + v + "'" });
    const find = vi.spyOn(db.getCollection('ins_products')!.model, 'findAll');
    for (const term of ['套', '𠀀']) {
      await data.searchRows('ins_products', ['model'], term, 16);
      const query = find.mock.calls.at(-1)![0];
      const alternatives = query.where![Symbol.for('or')] as Record<symbol, unknown[]>[];
      const [guard, fields] = alternatives[1][Symbol.for('and')];
      expect(JSON.stringify(guard)).toContain("textsend('" + term + "')");
      expect(JSON.stringify(guard)).toContain("chr(92)||'u'");
      expect(fields).toEqual({ [Symbol.for('or')]: [{ payload_json: { model: { [Symbol.for('like')]: '%' + term + '%' } } }] });
      expect(JSON.stringify(query.attributes)).not.toContain('row_number()');
    }
  });

  it('matches source ids, escapes wildcard input, isolates table failures, and aborts immediately', async () => {
    const { data, db, mirror } = fixture();
    mirror('ins_news_items', 'news', { ...NEWS, id: 'source:123', title: '设备记录' });
    const reg = workbenchRegistration(data);
    const original = data.searchRows.bind(data);
    const search = vi.spyOn(data, 'searchRows').mockImplementation(async (...args) => {
      if (args[0] === 'ins_companies') throw new Error(TOKEN);
      return original(...args);
    });
    const sourceResults = await reg.searchAdapter!('source:123');
    expect(sourceResults).toEqual(expect.arrayContaining([expect.objectContaining({ path: expect.stringContaining('sourceId=source%3A123') })]));
    expect(search.mock.calls.filter(([name]) => name === 'ins_companies')).toHaveLength(1);

    const products = vi.spyOn(db.getCollection('ins_products')!.model, 'findAll');
    await data.searchRows('ins_products', ['model'], '%_\\');
    const where = products.mock.calls.at(-1)![0].where as Record<symbol, unknown>;
    const alternatives = where[Symbol.for('or')] as Array<Record<string, unknown>>;
    const patterns = alternatives.flatMap((filter) => Object.values(filter).flatMap((condition) =>
      condition && typeof condition === 'object'
        ? Object.getOwnPropertySymbols(condition).map((symbol) => String((condition as Record<symbol, unknown>)[symbol])) : []));
    expect(patterns).toEqual(expect.arrayContaining(['%\\%\\_\\\\%']));

    const controller = new AbortController();
    search.mockClear();
    search.mockImplementationOnce(async () => {
      controller.abort(new Error('search timeout'));
      return [];
    });
    await expect(reg.searchAdapter!('设备', controller.signal)).rejects.toThrow('search timeout');
    expect(search).toHaveBeenCalledTimes(1);
    const preAborted = new AbortController();
    preAborted.abort();
    search.mockClear();
    await expect(reg.searchAdapter!('设备', preAborted.signal)).resolves.toEqual([]);
    expect(search).not.toHaveBeenCalled();
  });
});

const upstreamOntology = process.env.INSIGHTS_ONTOLOGY_CORE_DIR;

it.skipIf(!upstreamOntology)('uses the real NocoBase resource and ontology-core for confirmation, mappings, conflict review and the audit chain', async () => {
  const hostRequire = createRequire(import.meta.url);
  const { Resourcer } = hostRequire('@nocobase/resourcer');
  const { ACL } = hostRequire('@nocobase/acl');
  const manager = new Resourcer();
  const acl = new ACL();
  manager.use(acl.middleware(), { tag: 'acl' });
  const { db, mirror, seed, call, rows } = fixture(manager);
  db.roleGrants.set('11', ['root']);
  db.roleGrants.set('42', ['member', 'insights_reader']);

  const tender = {
    action: 'tender_to_opportunity', sourceId: TENDER.id,
    candidateAUrn: 'urn:default:customer:demo-a', candidateBUrn: 'urn:default:customer:demo-b',
  };
  mirror('ins_tenders', 'tenders', TENDER);
  await expect(call('convertToOntology', tender, root)).resolves.toMatchObject({
    body: { data: { status: 'queued_for_target' } },
  });

  class HostPlugin {
    app = { resourceManager: manager, acl };
    db = db;
  }
  const { outputFiles } = buildSync({
    stdin: {
      contents: "export { default as Plugin } from './plugin'; export { verifyAudit } from './integrity'; export { statementHash } from './conflict-workflow';",
      resolveDir: upstreamOntology,
    },
    bundle: true, write: false, format: 'cjs', platform: 'node', external: ['@nocobase/server', 'zod'],
  });
  const module = { exports: {} };
  const load = runInThisContext('(function (require, module, exports, process) { ' + outputFiles[0].text + '\n})');
  load((name: string) => name === '@nocobase/server' ? { Plugin: HostPlugin } : hostRequire(name), module, module.exports, { env: {} });
  const core = module.exports as {
    Plugin: new () => { load(): Promise<void> };
    verifyAudit(rows: Values[]): boolean;
    statementHash(row: Values): string;
  };
  await new core.Plugin().load();
  const entityId = '1ef68161-ef21-4a13-83e0-8d8d2c81e7cd';
  seed('ont_product_models', {
    model_code: 'OWN-MODEL', entity_id: entityId, expired_at: null, invalid_at: null, valid_at: new Date(now - 1000),
  });
  mirror('ins_products', 'products', {
    ...PRODUCT, companyId: 'vendor-1', productLine: '传感器', specs: [{ key: 'frequency', value: 12, sourceUrl: 'https://example.org/spec' }],
  });
  const product = { action: 'product_to_benchmark', sourceId: PRODUCT.id, targetModelId: entityId };
  await expect(call('convertToOntology', { ...product, prepareConfirmation: true }, employee)).resolves.toMatchObject({ status: 403 });

  async function confirm(input: Values) {
    const proposal = await call('convertToOntology', { ...input, prepareConfirmation: true, retry: true }, root);
    expect(proposal).toMatchObject({ body: { data: { status: 'confirmation_required' } } });
    const auth = (proposal as { body: { data: { confirmation: string } } }).body.data.confirmation;
    expect(auth).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const result = await call('convertToOntology', { ...input, confirmation: auth, retry: true }, root);
    expect(JSON.stringify(rows('ont_mcp_confirmations'))).not.toContain(auth);
    return result;
  }

  const counterfeit = Buffer.alloc(32, 1).toString('base64url');
  await expect(call('convertToOntology', { ...product, confirmation: counterfeit }, root)).resolves.toMatchObject({
    status: 409, error: 'Confirmation is missing, expired, changed or already used',
  });
  expect(rows(CONVERSION_TABLE)).toEqual(expect.arrayContaining([expect.objectContaining({ action: product.action, status: 'failed' })]));
  await expect(confirm(product)).resolves.toMatchObject({
    body: { data: { status: 'queued_for_target', ontologyRef: expect.any(String) } },
  });
  expect(rows('ont_entity_urn_crosswalk')).toMatchObject([{
    entity_id: entityId, entity_type: 'product_model', source_system: 'insights_workbench', native_id: PRODUCT.id,
  }]);
  const [registeredAlias] = rows('ont_entity_urn_crosswalk')!;
  expect(rows(CONVERSION_TABLE)).toContainEqual(expect.objectContaining({
    action: product.action, status: 'queued_for_target', target_ref: null, ontology_ref: registeredAlias.id,
  }));
  await expect(call('convertToOntology', { ...product, confirmation: counterfeit, retry: true }, root)).resolves.toMatchObject({
    status: 400, error: 'ontology_confirmation_not_expected',
  });
  await expect(call('convertToOntology', { ...product, retry: true }, root)).resolves.toMatchObject({
    body: { data: { status: 'queued_for_target', ontologyRef: registeredAlias.id } },
  });

  const priorProduct = { ...product, sourceId: 'prior-product-2' };
  mirror('ins_products', 'products', {
    ...PRODUCT, id: priorProduct.sourceId, companyId: 'vendor-1', productLine: '传感器',
    specs: [{ key: 'frequency', value: 12, sourceUrl: 'https://example.org/spec' }],
  });
  const priorAlias = {
    ...registeredAlias, id: 'b12923e4-e37c-4e73-9a4d-280d136fb40d',
    urn: 'urn:default:ins:products:' + priorProduct.sourceId, native_id: priorProduct.sourceId,
  };
  seed('ont_entity_urn_crosswalk', priorAlias);
  const getAction = vi.spyOn(manager, 'getAction');
  await expect(call('convertToOntology', { ...priorProduct, confirmation: counterfeit }, root)).resolves.toMatchObject({
    status: 409, error: 'Confirmation is missing, expired, changed or already used',
  });
  expect(getAction).not.toHaveBeenCalledWith('ontologyWorkbench', 'listCrosswalk');
  expect(rows(CONVERSION_TABLE)).toContainEqual(expect.objectContaining({
    source_urn: priorAlias.urn, status: 'failed', ontology_ref: null,
  }));

  const duplicate = Object.assign(new Error('Unique key collision'), { name: 'SequelizeUniqueConstraintError' });
  const insert = vi.spyOn(db.getCollection('ont_entity_urn_crosswalk')!.model, 'create').mockRejectedValueOnce(duplicate);
  await expect(confirm(priorProduct)).resolves.toMatchObject({
    body: { data: { status: 'queued_for_target', ontologyRef: priorAlias.id } },
  });
  expect(getAction).toHaveBeenCalledWith('ontologyWorkbench', 'listCrosswalk');
  insert.mockRestore();

  await expect(confirm(tender)).resolves.toMatchObject({
    body: { data: { status: 'queued_for_target', ontologyRef: expect.any(String) } },
  });
  const [conflict] = rows('ont_entity_conflict_queue')!;
  expect(conflict).toMatchObject({
    entity_type: 'customer', candidate_a_urn: tender.candidateAUrn, candidate_b_urn: tender.candidateBUrn,
    created_by_user_id: '11', statement_hash: core.statementHash(conflict),
  });

  async function nativeAction(name: string, values: Values) {
    const ctx = {
      state: root, app: { db }, request: { method: 'POST' }, action: manager.getAction('ontologyWorkbench', name).clone(),
      body: { data: {} as Values }, set() {},
      throw(status: number, message: string) { throw Object.assign(new Error(message), { status }); },
    };
    ctx.action.resourceName = 'ontologyWorkbench';
    ctx.action.actionName = name;
    ctx.action.mergeParams({ values });
    ctx.action.setContext(ctx);
    await ctx.action.execute(ctx, async () => {});
    return ctx.body.data;
  }
  async function transition(payload: Values) {
    const issued = await nativeAction('issueConfirmation', { operation: 'applyConflictAction', payload });
    return nativeAction('applyConflictAction', { payload, confirmation: issued.token });
  }
  const identity = { id: conflict.id, statement_hash: conflict.statement_hash };
  await transition({ ...identity, transition: 'ack', lock_version: 0 });
  await transition({ ...identity, transition: 'assign', lock_version: 1, assignee_role: 'ontology_steward' });
  await expect(transition({
    ...identity, transition: 'resolve', lock_version: 2, resolution_payload_json: { reason: '核验完成' },
  })).rejects.toThrow('The submitter cannot decide this conflict');

  const deliver = vi.fn(async () => ({ status: 'completed' as const, targetRef: 'demo-opportunity' }));
  const recommend = vi.fn(async () => ({ status: 'completed' as const, targetRef: 'demo-recommendation' }));
  const unregister = registerSharedInsightsOntologyActions(manager, {
    tender_to_opportunity: deliver, product_to_benchmark: recommend, market_to_planning_gap: deliver,
  });
  await expect(call('convertToOntology', { ...product, confirmation: counterfeit, retry: true }, root)).resolves.toMatchObject({
    status: 400, error: 'ontology_confirmation_not_expected',
  });
  expect(recommend).not.toHaveBeenCalled();
  await expect(call('convertToOntology', { ...product, retry: true }, root)).resolves.toMatchObject({
    body: { data: { status: 'completed', ontologyRef: registeredAlias.id, targetRef: 'demo-recommendation' } },
  });
  expect(recommend).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ontologyRef: registeredAlias.id }));
  expect(rows('ont_entity_urn_crosswalk')).toHaveLength(2);
  await expect(call('convertToOntology', { ...product, retry: true }, root)).resolves.toMatchObject({ status: 409, error: 'duplicate_conversion' });
  await expect(call('convertToOntology', { ...tender, retry: true }, root)).resolves.toMatchObject({
    body: { data: { status: 'completed', ontologyRef: conflict.id, targetRef: 'demo-opportunity' } },
  });
  expect(deliver).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ontologyRef: conflict.id }));
  await expect(call('convertToOntology', { ...tender, retry: true }, root)).resolves.toMatchObject({ status: 409, error: 'duplicate_conversion' });
  mirror('ins_tenders', 'tenders', { ...TENDER, id: 'ready-2' });
  await expect(confirm({ ...tender, sourceId: 'ready-2', candidateBUrn: 'urn:default:customer:demo-c' })).resolves.toMatchObject({
    body: { data: { status: 'completed', ontologyRef: expect.any(String), targetRef: 'demo-opportunity' } },
  });
  expect(deliver).toHaveBeenCalledTimes(2);
  expect(rows('ont_mcp_confirmations')!.filter((value) => value.status === 'consumed')).toHaveLength(5);
  const audit = rows('ont_action_audit_logs')!;
  expect(audit.map((value) => value.action_name)).toEqual([
    'issueConfirmation', 'registerCrosswalk', 'issueConfirmation', 'issueConfirmation', 'submitConflict',
    'issueConfirmation', 'applyConflictAction', 'issueConfirmation', 'applyConflictAction', 'issueConfirmation',
    'issueConfirmation', 'submitConflict',
  ]);
  expect(core.verifyAudit(audit)).toBe(true);
  unregister();
});
