import { describe, expect, it, vi } from 'vitest';
import { INSIGHTS_COLLECTIONS, MIRROR_TABLE_BY_SECTION, WATERMARK_TABLE } from '../src/server/collections';
import { newsCatalogFields, newsReaderFields } from '../src/server/company-mirror';
import { NativeSyncStorage, type NativeDatabase } from '../src/server/sync/native-storage';
import { contentHash, InsightsSyncEngine, type Fetcher } from '../src/server/sync/sync-engine';
import { managedMirrorWrite, protectMirrorModel } from '../src/server/sync/write-boundary';
import { ENV, NEWS, NEXT_PROJECTION, NOW, page, PRODUCT, PROJECTION, respond, TAXONOMY, TENDER } from './fixtures';
import { FakeDatabase } from './native-host-fixture';

const N = 237;
const news = (i: number) => ({ ...NEWS, id: 'article-' + i, publishedAt: PROJECTION, companies: ['example'] });
const changed = (i: number) => ({
  ...news(i), title: '新版资讯 ' + i, publishedAt: NEXT_PROJECTION, companies: ['new-vendor'], changedAt: NEXT_PROJECTION,
});

function fixture() {
  const db = new FakeDatabase();
  for (const definition of INSIGHTS_COLLECTIONS) {
    const { model } = db.collection(definition);
    if (definition.readOnly) protectMirrorModel(model);
  }
  const model = db.getCollection(MIRROR_TABLE_BY_SECTION.news)!.model;
  const marks = db.getCollection(WATERMARK_TABLE)!.model;
  marks.rows.push(new marks({
    section: 'news', as_of: PROJECTION, last_successful_at: new Date(NOW), revision: 7, policy_mode: null,
  }));
  for (let i = 0; i < N; i++) {
    const payload = news(i);
    model.rows.push(new model({
      id: model.nextId++, section: 'news', source_id: payload.id, deleted: false, payload_json: payload,
      content_hash: contentHash(payload), changed_at: PROJECTION, digest_eligible: true,
      ...newsCatalogFields(payload), ...newsReaderFields(payload, payload.id),
    }));
  }

  const fetcher = vi.fn<Fetcher>();
  const storage = new NativeSyncStorage(db as unknown as NativeDatabase);
  const engine = new InsightsSyncEngine({ env: ENV, now: () => new Date(NOW), fetcher, storage });
  const sync = (items: unknown[], forceFullResync = false) => {
    for (let i = 0; i < items.length || i === 0; i += 100) {
      const cursor = i + 100 < items.length ? 'dv1.' + (i + 100) : null;
      fetcher.mockResolvedValueOnce(respond(page('news', items.slice(i, i + 100), cursor, NEXT_PROJECTION)));
    }
    return engine.sync('news', { forceFullResync });
  };
  const reads = vi.spyOn(model, 'findAll');
  const singles = vi.spyOn(model, 'findOne');
  const writes = vi.spyOn(model, 'bulkCreate');
  const guard = vi.fn(model.hooks.get('beforeBulkCreate')!);
  model.hooks.set('beforeBulkCreate', guard);
  return { db, engine, fetcher, sync, model, marks, reads, singles, writes, guard };
}

describe('bounded native mirror synchronization', () => {
  it('claims only the watermark for an empty delta and reads just one key for one change', async () => {
    const { sync, model, marks, reads, singles, writes } = fixture();
    const lock = vi.spyOn(marks, 'findOne');
    await expect(sync([])).resolves.toMatchObject({ mode: 'incremental', writes: 0 });
    expect(lock.mock.calls[1][0]).toMatchObject({ where: { section: 'news' }, lock: 'UPDATE' });
    expect(marks.rows[0].values).toMatchObject({ revision: 8, as_of: NEXT_PROJECTION });
    expect(reads).not.toHaveBeenCalled();
    expect(singles).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
    expect(model.rows).toHaveLength(N);
    await expect(sync([changed(N - 1)])).resolves.toMatchObject({ updated: 1, writes: 1 });
    expect(reads).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      where: { section: 'news', source_id: { [Symbol.for('in')]: [news(N - 1).id] } },
    }));
    expect(singles).not.toHaveBeenCalled();
    expect(writes).toHaveBeenCalledOnce();
    expect(writes.mock.calls[0][0]).toHaveLength(1);
  });

  it('batches 103 distinct delta keys, updates derived fields and writes nothing on replay', async () => {
    const { sync, model, reads, singles, writes, marks, guard } = fixture();
    const lock = vi.spyOn(marks, 'findOne');
    const items = [
      ...Array.from({ length: 100 }, (_, i) => changed(i)),
      { ...news(100), changedAt: NEXT_PROJECTION },
      { id: news(101).id, deleted: true, section: 'news', changedAt: NEXT_PROJECTION },
      changed(N),
    ];
    const round = [...items, { ...news(0), changedAt: PROJECTION }];
    await expect(sync(round)).resolves.toMatchObject({
      mode: 'incremental', created: 1, updated: 100, deleted: 1, skipped: 1, writes: 102,
    });
    const transaction = lock.mock.calls[1][0].transaction;
    expect(transaction).toBeDefined();
    expect(reads).toHaveBeenCalledTimes(2);
    for (const [i, [options]] of reads.mock.calls.entries()) {
      expect(options.transaction).toBe(transaction);
      expect(options.attributes).toEqual(['source_id', 'content_hash', 'deleted']);
      expect(options.where).toEqual({
        section: 'news', source_id: { [Symbol.for('in')]: items.slice(i * 100, i * 100 + 100).map(item => item.id) },
      });
    }
    expect(writes.mock.calls.map(([batch]) => batch.length)).toEqual([100, 2]);
    expect(guard).toHaveBeenCalledTimes(2);
    for (const [, options] of writes.mock.calls) {
      expect(options.transaction).toBe(transaction);
      expect(options).toMatchObject({ conflictAttributes: ['section', 'source_id'], hooks: true, returning: false });
    }
    expect(model.rows).toHaveLength(N + 1);
    expect(model.rows[0].values).toMatchObject({
      id: 1, payload_json: { title: changed(0).title }, changed_at: NEXT_PROJECTION,
      ...newsCatalogFields(changed(0)), ...newsReaderFields(changed(0), changed(0).id), digest_eligible: true,
    });
    expect(model.rows[100].values.changed_at).toBe(PROJECTION);
    expect(model.rows[101].values).toMatchObject({
      deleted: true, payload_json: null, reader_search: null, reader_category: null,
      company_ref_keys: null, published_at: null, digest_eligible: false,
    });
    writes.mockClear();
    await expect(sync(round)).resolves.toMatchObject({ writes: 0, skipped: 103 });
    expect(reads).toHaveBeenCalledTimes(4);
    expect(singles).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
    expect(marks.rows[0].values.revision).toBe(9);
  });

  it('diffs full pages by primary key, retires missing live rows once and restores tombstones', async () => {
    const { sync, model, reads, singles, writes } = fixture();
    const items = [news(0), changed(100), news(N - 1), news(N)];
    await expect(sync(items, true)).resolves.toMatchObject({
      mode: 'full', deleted: N - 3, updated: 1, created: 1, skipped: 2, writes: N - 1,
    });
    expect(reads).toHaveBeenCalledTimes(3);
    for (const [i, [options]] of reads.mock.calls.entries()) {
      expect(options).toMatchObject({
        limit: 100, order: [['id', 'ASC']], attributes: ['id', 'source_id', 'content_hash', 'deleted'],
      });
      expect(options.where).toEqual(i ? { section: 'news', id: { [Symbol.for('gt')]: i * 100 } } : { section: 'news' });
    }
    expect(writes.mock.calls.map(([batch]) => batch.length)).toEqual([100, 100, 36]);
    expect(model.rows.filter(row => !row.values.deleted).map(row => row.values.source_id)).toEqual(items.map(item => item.id));
    expect(model.rows[200].values).toMatchObject({
      deleted: true, payload_json: null, content_hash: null, changed_at: NEXT_PROJECTION, reader_search: null,
    });
    writes.mockClear();
    await expect(sync(items, true)).resolves.toMatchObject({ writes: 0, skipped: 4 });
    expect(writes).not.toHaveBeenCalled();
    await expect(sync([changed(200)])).resolves.toMatchObject({ created: 1, writes: 1 });
    expect(model.rows[200].values).toMatchObject({ deleted: false, reader_search: expect.stringContaining('新版资讯') });
    expect(singles).not.toHaveBeenCalled();
  });

  it('rolls back the first batch and locked watermark when the second bulk hook fails', async () => {
    const { model, marks, sync, guard, writes } = fixture();
    const before = structuredClone(model.rows.map(row => row.values));
    const watermark = structuredClone(marks.rows[0].values);
    const check = guard.getMockImplementation()!;
    let applied = false;
    guard.mockImplementation((...args) => {
      check(...args);
      if (guard.mock.calls.length === 2) {
        applied = model.rows[0].values.changed_at === NEXT_PROJECTION && marks.rows[0].values.revision === 8;
        throw new Error('synthetic batch failure');
      }
    });
    await expect(sync(Array.from({ length: 101 }, (_, i) => changed(i)))).rejects.toThrow('sync_storage_error');
    expect(writes).toHaveBeenCalledTimes(2);
    expect(applied).toBe(true);
    expect(model.rows.map(row => row.values)).toEqual(before);
    expect(marks.rows[0].values).toEqual(watermark);
  });

  it('rejects a stale revision before touching the partition', async () => {
    const { model, marks, engine, fetcher, reads, writes } = fixture();
    fetcher.mockImplementationOnce(async () => {
      marks.rows[0].values.revision = 8;
      return respond(page('news', [changed(0)]));
    });
    await expect(engine.sync('news')).rejects.toThrow('sync_stale_round');
    expect(reads).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
    expect(model.rows[0].values.changed_at).toBe(PROJECTION);
    expect(marks.rows[0].values.revision).toBe(8);
  });

  it('rejects bulk writes without the matching model and transaction even when hooks are disabled', async () => {
    const { model, marks, sync } = fixture();
    await sync([changed(1)]);
    const tx = { LOCK: { UPDATE: 'UPDATE' } };
    const write = () => model.bulkCreate([{ section: 'news' }], { transaction: tx, hooks: false });
    const denied = 'Insights mirror writes require a managed sync transaction';
    await expect(write()).rejects.toThrow(denied);
    await expect(managedMirrorWrite(marks, tx, write)).rejects.toThrow(denied);
    await expect(managedMirrorWrite(model, { ...tx }, write)).rejects.toThrow(denied);
    expect(() => model.hooks.get('beforeBulkCreate')!([], { transaction: tx })).toThrow(denied);
    expect(model.rows).toHaveLength(N);
  });

  it('keeps taxonomy namespaces separate and updates positions and missing nodes', async () => {
    const { db, engine, fetcher } = fixture();
    const first = TAXONOMY.industries[0];
    const second = { ...first, id: 'other' };
    const snapshot = { ...TAXONOMY, industries: [first, second], applications: [first] };
    fetcher.mockResolvedValueOnce(respond(snapshot));
    await engine.sync('taxonomy');
    fetcher.mockResolvedValueOnce(respond({ ...snapshot, industries: [second, first], applications: [] }));
    await expect(engine.sync('taxonomy')).resolves.toMatchObject({ updated: 2, deleted: 1, skipped: 3 });
    const { rows } = db.getCollection(MIRROR_TABLE_BY_SECTION.taxonomy)!.model;
    expect(rows.filter(row => row.values.source_id === first.id).map(row => row.values)).toMatchObject([
      { node_type: 'industries', snapshot_position: 1, deleted: false },
      { node_type: 'applications', snapshot_position: null, deleted: true },
    ]);
  });

  it('refreshes product lookup and tender digest fields on conflict', async () => {
    const { db, engine, fetcher } = fixture();
    fetcher.mockResolvedValueOnce(respond(page('products', [PRODUCT])));
    await engine.sync('products');
    fetcher.mockResolvedValueOnce(respond(page('products', [{
      ...PRODUCT, companyId: 'vendor', companyName: 'VENDOR', changedAt: NEXT_PROJECTION,
      imageUrl: ENV.INSIGHTS_WORKBENCH_DATA_API_URL + '/products/product%3A1/image',
    }])));
    await engine.sync('products');
    expect(db.getCollection(MIRROR_TABLE_BY_SECTION.products)!.model.rows[0].values).toMatchObject({
      company_id: 'vendor', company_name_key: 'vendor', image_proxy_url: '/api/data/v1/products/product%3A1/image',
    });
    fetcher.mockResolvedValueOnce(respond(page('tenders', [TENDER])));
    await engine.sync('tenders');
    fetcher.mockResolvedValueOnce(respond(page('tenders', [{
      ...TENDER, publishedAt: PROJECTION, status: 'open', deadline: NOW, changedAt: NEXT_PROJECTION,
    }])));
    await engine.sync('tenders');
    expect(db.getCollection(MIRROR_TABLE_BY_SECTION.tenders)!.model.rows[0].values).toMatchObject({
      published_at: new Date(PROJECTION), digest_deadline: new Date(NOW), digest_eligible: true,
    });
  });
});
