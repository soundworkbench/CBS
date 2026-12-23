import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMcpRegistry, platformConfigRegistry, serverMcpRegistry, type McpToolActor } from '../../workbench-shell/src/shared/server-registry';
import { DIGEST_TABLE, INSIGHTS_COLLECTIONS, MIRROR_TABLE_BY_SECTION, WATERMARK_TABLE } from '../src/server/collections';
import { createInsightsMcpProvider } from '../src/server/mcp';
import { newsScore } from '../src/server/reader';
import type { JsonObject, SyncSection } from '../src/server/sync/contracts';
import { InsightsData, mirrorItem } from '../src/server/workbench-data';
import { NEWS, NOW, PRODUCT, PROJECTION, TAXONOMY, TENDER } from './fixtures';
import { FakeDatabase } from './native-host-fixture';

vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const actor: McpToolActor = {
  userId: '42', numericUserId: 42, displayName: '', roles: ['insights_reader'], keyId: '', keyPrefix: '', keyName: '',
};
const names = ['data_list', 'data_get', 'data_search', 'data_updated_since', 'data_taxonomy',
  'get_latest', 'search', 'get_story', 'get_daily'];
const options = { legacyDataPrefix: 'legacy_data', legacyPublicPrefix: 'legacy_pub' };
function fixture(prefixes = {}) {
  const db = new FakeDatabase();
  db.roleGrants.set(actor.userId, [...actor.roles]);
  for (const table of INSIGHTS_COLLECTIONS) db.collection(table);
  const data = new InsightsData(db as never);
  const provider = createInsightsMcpProvider({ data, project: mirrorItem, score: newsScore }, prefixes);
  const registry = createMcpRegistry();
  const unregister = registry.register(provider);
  function seed(name: string, values: Record<string, unknown>) {
    const model = db.getCollection(name)!.model;
    model.rows.push(new model({ id: model.nextId++, ...values }));
  }
  function mirror(section: SyncSection, body: JsonObject, extra: Record<string, unknown> = {}) {
    seed(MIRROR_TABLE_BY_SECTION[section], {
      section, source_id: body.id, payload_json: body, deleted: false, reader_visible: true,
      published_at: body.publishedAt ? new Date(String(body.publishedAt)) : null, ...extra,
    });
  }
  async function call(name: string, args: Record<string, unknown> = {}) {
    const match = registry.resolveTool(name.startsWith('legacy_') ? name : 'insight_' + name, actor);
    if (match.status !== 'ok') throw new Error(match.status);
    return await match.tool.execute(args, { actor, signal: new AbortController().signal }) as Record<string, unknown>;
  }
  return { db, provider, registry, unregister, seed, mirror, call };
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('Insights MCP', () => {
  it('registers one read-only tool per canonical name, resolves both alias families atomically', async () => {
    const { registry, provider, mirror, call, unregister } = fixture(options);
    const tools = registry.listToolsForActor(actor);
    expect(tools.map(tool => tool.name)).toEqual(names.map(name => 'insight_' + name));
    expect(tools.every(tool => tool.tier === 'read' && tool.domainId === 'insights')).toBe(true);
    expect(fixture().provider.tools.every(tool => tool.legacyAliases?.length === 0)).toBe(true);
    for (const tool of tools) {
      const alias = tool.name.replace(/^insight_data_/, 'legacy_data_').replace(/^insight_/, 'legacy_pub_');
      expect(tool.legacyAliases).toEqual([alias]);
      expect(registry.resolveTool(alias, actor)).toEqual({ status: 'ok', tool });
    }
    expect(() => registry.register(provider)).toThrow(/duplicate/);
    expect(registry.countTools()).toBe(9);
    mirror('news', NEWS);
    expect(await call('legacy_data_get', { section: 'news', id: NEWS.id })).toMatchObject({ items: [NEWS] });
    expect(await call('legacy_pub_get_story', { public_id: NEWS.id })).toMatchObject({ story: NEWS });
    unregister();
    expect(registry.resolveTool('legacy_data_get', actor).status).toBe('not_found');
    expect(registry.countTools()).toBe(0);
    const conflict = createInsightsMcpProvider({ data: new InsightsData(new FakeDatabase() as never),
      project: mirrorItem, score: newsScore }, { legacyDataPrefix: 'same', legacyPublicPrefix: 'same' });
    expect(() => registry.register(conflict)).toThrow(/duplicate/);
    expect(registry.countTools()).toBe(0);
  });

  it('registers once through load and enable, cleans up on disable and re-enables', async () => {
    const { default: Plugin } = await import('../src/server/plugin');
    const plugin = new Plugin();
    const app = { resourceManager: { define: vi.fn(), use: vi.fn() }, acl: { allow: vi.fn() } };
    Object.assign(plugin, { app, db: new FakeDatabase() });
    const registry = serverMcpRegistry(app);
    const config = () => platformConfigRegistry(plugin.db).get('insights', 'curation_settings');
    await plugin.load();
    const entry = config()!;
    expect(entry).toMatchObject({
      title: '资讯聚合与精选参数', defaultValue: { eventWindowHours: 72 },
      editableRoles: ['root', 'admin', 'insights_admin'],
      readRoles: ['root', 'admin', 'insights_admin', 'insights_reader', 'insights_viewer'],
    });
    for (const eventWindowHours of [1, 72, 336]) expect(entry.validate({ eventWindowHours })).toBe(true);
    for (const eventWindowHours of [0, -1, 1.5, 337, '72', true, null, undefined]) {
      expect(entry.validate({ eventWindowHours })).toBe(false);
    }
    expect(entry.validate({ eventWindowHours: 48, email: 'private' })).toBe(false);
    expect(registry.countTools()).toBe(9);
    await plugin.afterEnable();
    expect(config()).toBe(entry);
    expect(registry.countTools()).toBe(9);
    await plugin.afterDisable();
    await plugin.afterDisable();
    expect(config()).toBeUndefined();
    expect(registry.countTools()).toBe(0);
    await plugin.afterEnable();
    expect(config()?.defaultValue).toEqual({ eventWindowHours: 72 });
    expect(registry.countTools()).toBe(9);
    await plugin.afterDisable();
  });

  it('uses the live request policy for discovery and rechecks every previously resolved tool before execution', async () => {
    const { default: Plugin } = await import('../src/server/plugin');
    const plugin = new Plugin();
    const db = new FakeDatabase();
    const app = { resourceManager: { define: vi.fn(), use: vi.fn() }, acl: { allow: vi.fn() } };
    Object.assign(plugin, { app, db });
    await plugin.load();
    const registry = serverMcpRegistry(app);
    const [middleware] = app.resourceManager.use.mock.calls.find(([, opts]) => opts.tag === 'insights-mcp-policy')!;
    const request = (actionName: string, next: () => Promise<unknown>) =>
      middleware({ action: { resourceName: 'workbenchShell', actionName } }, next);
    const curator = { ...actor, roles: ['curator'] };
    db.roleGrants.set(actor.userId, ['curator', 'insights_reader']);
    const context = { actor: curator, signal: new AbortController().signal };
    const policy = (allowedRoles: string[]) => [{ payload: { rules: [{ domain: 'insights', action: 'read', allowedRoles }] } }];
    db.sequelize.query.mockResolvedValue(policy(['curator']));
    const tools = await request('mcpCatalog', async () => {
      expect(registry.listToolsForActor(actor)).toEqual([]);
      return registry.listToolsForActor(curator);
    });
    expect(tools).toHaveLength(9);
    await request('mcp', async () => {
      const match = registry.resolveTool('insight_data_list', curator);
      if (match.status !== 'ok') throw new Error(match.status);
      expect(await match.tool.execute({ section: 'news' }, context)).toMatchObject({ items: [] });
      await expect(match.tool.execute({ section: 'news' }, { ...context, actor })).rejects.toThrow('access_denied');
    });
    db.roleGrants.set(actor.userId, ['insights_reader']);
    await expect(tools[0].execute({ section: 'news' }, context)).rejects.toThrow('access_denied');
    db.roleGrants.set(actor.userId, ['curator']);
    db.sequelize.query.mockResolvedValue(policy([]));
    await request('mcp', async () => {
      expect(registry.listToolsForActor(curator)).toEqual([]);
      for (const tool of tools) await expect(tool.execute({}, context)).rejects.toThrow('access_denied');
    });
    db.sequelize.query.mockRejectedValue(new Error('unavailable'));
    await request('mcpCatalog', async () => {
      expect(registry.listToolsForActor(actor)).toEqual([]);
      expect(registry.listToolsForActor(curator)).toEqual([]);
    });
    await plugin.afterDisable();
  });

  it('denies damaged policy or membership failures and uses defaults for missing rules and tables', async () => {
    const { call, db } = fixture();
    const query = db.sequelize.query;
    query.mockRejectedValueOnce({ parent: { code: '42P01' } })
      .mockResolvedValueOnce([{ payload: { rules: [{ domain: 'insights', action: 'admin', allowedRoles: [] }] } }]);
    for (let i = 0; i < 2; i++) expect(await call('data_list', { section: 'news' })).toMatchObject({ items: [] });
    query.mockResolvedValueOnce([{ payload: { rules: null } }]).mockRejectedValueOnce(new Error('unavailable'));
    for (let i = 0; i < 2; i++) await expect(call('data_list', { section: 'news' })).rejects.toThrow('access_denied');
    vi.spyOn(db, 'getRepository').mockImplementationOnce(() => { throw new Error('unavailable'); });
    await expect(call('data_list', { section: 'news' })).rejects.toThrow('access_denied');
  });

  it('denies missing identities, malformed roles and revoked grants even for a previously resolved alias', async () => {
    const { db, registry } = fixture(options);
    const match = registry.resolveTool('legacy_data_list', actor);
    if (match.status !== 'ok') throw new Error(match.status);
    const reads = vi.spyOn(db, 'getCollection');
    for (const roles of [[], ['anonymous'], ['member'], ['insights_unknown'], ['root', null], ['guest', 'admin'], 'root', null]) {
      const denied = { ...actor, roles } as McpToolActor;
      expect(registry.listToolsForActor(denied)).toEqual([]);
      expect(registry.resolveTool('legacy_data_list', denied).status).toBe('denied');
      await expect(match.tool.execute({ section: 'news' }, { actor: denied, signal: new AbortController().signal }))
        .rejects.toThrow('access_denied');
    }
    for (const userId of ['', 'anonymous', '0']) expect(registry.listToolsForActor({ ...actor, userId })).toEqual([]);
    for (const role of ['root', 'admin', 'insights_viewer', 'insights_admin']) {
      expect(registry.listToolsForActor({ ...actor, roles: ['member', role] })).toHaveLength(9);
    }
    expect(reads).not.toHaveBeenCalled();
  });

  it('rejects forbidden sections, unknown properties and invalid bounds before reading', async () => {
    const { db, call } = fixture();
    const reads = vi.spyOn(db, 'getCollection');
    for (const name of names) await expect(call(name, { section: 'people' })).rejects.toThrow('invalid_arguments');
    for (const args of [
      { section: 'taxonomy' }, { section: 'constructor' }, { section: 'news', filters: { region: 'domestic' } },
      { section: 'tenders', filters: { region: 'invalid' } }, { section: 'products', filters: { model: [] } },
      { section: 'news', limit: 0 }, { section: 'news', limit: 51 }, { section: 'news', limit: '1' },
      { section: 'news', cursor: 'invalid' }, { section: 'companies', owner: 'other' },
    ]) await expect(call('data_list', args)).rejects.toThrow('invalid_arguments');
    for (const args of [{ q: ' x ' }, { q: 'x'.repeat(201) }, { q: 'ab', sections: ['news', 'people'] },
      { q: 'ab', sections: [] }, { q: 'ab', limit: 21 }]) {
      await expect(call('data_search', args)).rejects.toThrow('invalid_arguments');
    }
    await expect(call('data_get', { section: 'news', id: 'a'.repeat(1001) })).rejects.toThrow('invalid_arguments');
    await expect(call('data_updated_since', { section: 'news', since: '2026-02-30T00:00:00Z' })).rejects.toThrow('invalid_arguments');
    await expect(call('data_taxonomy', { limit: 1 })).rejects.toThrow('invalid_arguments');
    await expect(call('get_daily', { date: '2026-02-29' })).rejects.toThrow('invalid_arguments');
    await expect(call('search', { q: '  ' })).rejects.toThrow('invalid_arguments');
    await expect(call('get_latest', { mode: 'invalid' })).rejects.toThrow('invalid_arguments');
    expect(reads).not.toHaveBeenCalled();
  });

  it('filters aliases, paginates using stable IDs, and never returns deleted or private fields', async () => {
    const { seed, mirror, call } = fixture();
    seed(WATERMARK_TABLE, { section: 'products', as_of: PROJECTION });
    for (const id of ['one', 'two', 'removed']) {
      mirror('products', { ...PRODUCT, id, aliases: ['Alias-X'], companyId: 'acme', familyName: 'meters',
        productLine: 'L', scope: 'comparable', firstSeenAt: PROJECTION }, { deleted: id === 'removed' });
    }
    mirror('products', PRODUCT);
    const request = { section: 'products', limit: 1, filters: { company: 'acme', family: 'meters', product_line: 'L',
      model: 'alias-x', status: 'unknown', scope: 'comparable', first_seen_after: '2026-12-01' } };
    const first = await call('data_list', request);
    expect(first).toMatchObject({ items: [{ id: 'two' }], nextCursor: expect.stringMatching(/^dv1/),
      dataLag: 'PT10M', asOf: PROJECTION, _trust: expect.anything() });
    mirror('products', PRODUCT);
    expect(await call('data_list', { ...request, cursor: first.nextCursor }))
      .toMatchObject({ items: [{ id: 'one' }], nextCursor: null });
    await expect(call('data_list', { section: 'news', cursor: first.nextCursor })).rejects.toThrow('invalid_arguments');
    expect(await call('data_get', { section: 'products', id: 'removed' })).toEqual({ error: 'not_found' });
    mirror('tenders', { ...TENDER, contacts: { name: 'private' }, industries: [{ id: 'I', phone: 'private' }],
      companies: ['acme'], applications: ['A'], deadline: NOW });
    const tenders = await call('data_list', { section: 'tenders', filters: { region: 'domestic', industry: 'I',
      company: 'acme', application: 'A', deadline_after: '2026-12-01' } });
    expect(tenders.items).toMatchObject([{ id: TENDER.id, industries: [{ id: 'I' }] }]);
    expect(JSON.stringify(tenders)).not.toContain('private');
  });

  it('separates market sections in the shared table and searches all seven entity types', async () => {
    const { mirror, call } = fixture();
    for (const section of ['industries', 'applications', 'news', 'tenders', 'products', 'companies', 'exhibitions'] as const) {
      mirror(section, { id: section, name: 'Meter', title: 'Meter', parentId: 'p', country: 'CN',
        startDate: '2026-12-08', industries: ['i'], relation: 'key', region: 'east' });
    }
    expect((await call('data_search', { q: ' meter ' })).items).toHaveLength(7);
    expect(await call('data_search', { q: 'meter', sections: ['applications'] }))
      .toMatchObject({ items: [{ section: 'applications', body: { id: 'applications' } }], nextCursor: null });
    for (const [section, filters] of Object.entries({
      industries: { parent: 'p' }, applications: { parent: 'p' }, companies: { relation: 'key', region: 'east', industry: 'i' },
      exhibitions: { start_after: '2026-12-07', start_before: '2026-12-09', country: 'CN', industry: 'i' },
    })) expect((await call('data_list', { section, filters })).items).toMatchObject([{ id: section }]);
  });

  it('continues sub-millisecond updates and tombstones in order with a fixed relative since', async () => {
    vi.useFakeTimers({ now: new Date(NOW) });
    const { seed, mirror, call } = fixture();
    seed(WATERMARK_TABLE, { section: 'news', as_of: NOW });
    const early = '2026-12-10T17:00:00.654321+08:00';
    mirror('news', { ...NEWS, id: 'last' }, { changed_at: '2026-12-10T09:00:00.654322Z' });
    mirror('news', NEWS, { changed_at: early });
    mirror('news', { ...NEWS, id: 'gone' }, { deleted: true, payload_json: null, changed_at: PROJECTION });
    mirror('news', NEWS, { changed_at: '2026-12-08T00:00:00Z' });
    const request = { section: 'news', since: '24h', limit: 1 };
    const first = await call('data_updated_since', request);
    expect(first).toMatchObject({ since: '2026-12-09T12:00:00.000Z', items: [{ ...NEWS, changedAt: early }],
      asOf: NOW, dataLag: 'PT10M' });
    vi.advanceTimersByTime(1000);
    const second = await call('data_updated_since', { ...request, cursor: first.nextCursor });
    expect(second.items).toEqual([{ id: 'gone', section: 'news', changedAt: PROJECTION, deleted: true }]);
    expect(second.since).toBe(first.since);
    expect(await call('data_updated_since', { ...request, cursor: second.nextCursor }))
      .toMatchObject({ items: [{ id: 'last' }], nextCursor: null });
    expect((await call('data_updated_since', { section: 'news', since: PROJECTION })).items).toMatchObject([{ id: 'last' }]);
    expect((await call('data_updated_since', { section: 'news', since: '7d' })).items).toHaveLength(4);
  });

  it('returns the full ordered taxonomy with its own watermark', async () => {
    const { seed, mirror, call } = fixture();
    const { asOf, ...groups } = TAXONOMY;
    seed(WATERMARK_TABLE, { section: 'taxonomy', as_of: asOf });
    for (const [node_type, nodes] of Object.entries(groups)) {
      for (const node of nodes) mirror('taxonomy', node, { node_type, snapshot_position: 0 });
    }
    mirror('taxonomy', { id: 'old' }, { node_type: 'industries', deleted: true });
    expect(await call('data_taxonomy')).toMatchObject(TAXONOMY);
  });

  it('limits news by publication, selection and visibility, falls back and includes related coverage', async () => {
    vi.useFakeTimers({ now: new Date(NOW) });
    const { mirror, call } = fixture();
    const news = { ...NEWS, title: '测量仪器设备升级', publishedAt: PROJECTION, category: 'product' };
    mirror('news', news);
    mirror('news', { ...news, id: 'second', sourceName: '其他来源', publishedAt: '2026-12-08T00:00:00Z', category: 'event' });
    mirror('news', { ...news, id: 'plain', category: 'event', title: '普通展览' });
    mirror('news', { ...news, id: 'old', publishedAt: '2026-11-01T00:00:00Z' });
    mirror('news', { ...news, id: 'hidden' }, { reader_visible: false });
    mirror('news', { ...news, id: 'gone' }, { deleted: true });
    expect(await call('get_latest')).toMatchObject({ window: '24h', mode: 'selected', items: [{ public_id: NEWS.id }] });
    expect((await call('get_latest', { mode: 'all', window: '7d' })).items).toHaveLength(3);
    expect(await call('search', { q: '仪器' })).toMatchObject({ items: [{ public_id: NEWS.id }], mode: 'selected' });
    expect(await call('search', { q: '展览' })).toMatchObject({ items: [{ public_id: 'plain' }], mode: 'all' });
    expect(await call('get_story', { public_id: NEWS.id })).toMatchObject({ story: news, related: [{ public_id: 'second' }] });
    for (const public_id of ['gone', 'hidden', 'missing']) {
      expect(await call('get_story', { public_id })).toEqual({ error: 'not_found' });
    }
  });

  it('expands and narrows the story window at runtime and falls back when the table is missing', async () => {
    const { db, call, mirror } = fixture();
    for (const hours of [0, 48, 96]) {
      const published_at = new Date(Date.parse(NOW) - hours * 3_600_000);
      mirror('news', { ...NEWS, title: '测量仪器设备升级', id: 'n-' + hours, sourceName: '来源' + hours,
        publishedAt: published_at.toISOString() }, { published_at });
    }
    const story = () => call('get_story', { public_id: 'n-0' });
    for (const [eventWindowHours, ids] of [[24, []], [96, ['n-48', 'n-96']]] as const) {
      db.sequelize.query.mockImplementation(async (_sql, { bind }) =>
        bind[1] === 'curation_settings' ? [{ payload: { eventWindowHours } }] : []);
      expect(await story()).toMatchObject({ related: ids.map(public_id => ({ public_id })) });
    }
    db.sequelize.query.mockRejectedValue({ code: '42P01' });
    expect(await story()).toMatchObject({ related: [{ public_id: 'n-48' }] });
  });

  it('reads only published daily summaries and does not expose staff or unrelated tables', async () => {
    const { seed, db, call } = fixture();
    for (const date of ['2026-12-08', '2026-12-09', '2026-12-10']) {
      seed(DIGEST_TABLE, { kind: 'daily', edition_key: 'daily:' + date, status: date.endsWith('10') ? 'draft' : 'published',
        user_id: 'private', title: '日报', summary: '摘要', highlights_json: [{ title: '看点', contact: 'private' }] });
    }
    seed(DIGEST_TABLE, { kind: 'weekly', edition_key: 'weekly:2026-12-11', status: 'published' });
    const reads = vi.spyOn(db, 'getCollection');
    const latest = await call('get_daily');
    expect(latest).toMatchObject({ date: '2026-12-09', highlights: [{ title: '看点' }] });
    expect(JSON.stringify(latest)).not.toContain('private');
    expect(await call('get_daily', { date: '2026-12-08' })).toMatchObject({ date: '2026-12-08' });
    expect(await call('get_daily', { date: '2026-12-10' })).toEqual({ error: 'not_found' });
    expect(reads.mock.calls.every(([name]) => name === DIGEST_TABLE)).toBe(true);
  });
});
