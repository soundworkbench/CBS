import { describe, expect, it, vi } from 'vitest';
import { contentHash, InsightsSyncEngine, readSyncConfig, TOMBSTONE_RETENTION_MS, type Fetcher } from '../src/server/sync/sync-engine';
import { BEFORE, ENV, MemoryStorage, NEWS, NEXT_PROJECTION, NOW, page, PRODUCT, PROJECTION, respond, TAXONOMY, TENDER, TOKEN } from './fixtures';

const current = { asOf: BEFORE, lastSuccessfulAt: BEFORE, revision: 1, policyMode: null };
const setup = (
  storage = new MemoryStorage(), fetcher = vi.fn<Fetcher>(), env: Record<string, string | undefined> = ENV,
) => {
  const log = vi.fn();
  const engine = new InsightsSyncEngine({ env, storage, fetcher, log, now: () => new Date(NOW) });
  return { storage, fetcher, log, engine };
};

describe('entity sync', () => {
  it('consumes every cursor with the original microsecond watermark and commits the earliest observed projection', async () => {
    const { storage, engine, fetcher } = setup();
    storage.watermarks.set('news', current);
    fetcher.mockResolvedValueOnce(respond(page('news', [{ ...NEWS, changedAt: PROJECTION }], 'dv1.first', NEXT_PROJECTION)));
    fetcher.mockImplementationOnce(async () => {
      expect(storage.watermarks.get('news')).toEqual(current);
      expect(storage.rows.size).toBe(0);
      return respond(page('news', [{ ...NEWS, id: 'news-2', changedAt: PROJECTION }]));
    });
    const result = await engine.sync('news');
    expect(result).toEqual({ section: 'news', mode: 'incremental', asOf: PROJECTION, writes: 2, skipped: 0, created: 2, updated: 0, deleted: 0 });
    expect(fetcher.mock.calls[0][0].searchParams.get('updated_since')).toBe(BEFORE);
    expect(fetcher.mock.calls[1][0].searchParams.get('updated_since')).toBe(BEFORE);
    expect(fetcher.mock.calls[1][0].searchParams.get('cursor')).toBe('dv1.first');
    expect(fetcher.mock.calls[0][1]).toMatchObject({ redirect: 'error', headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(storage.watermarks.get('news')).toEqual({ asOf: PROJECTION, lastSuccessfulAt: NOW, revision: 2, policyMode: null });
    expect(storage.row('news', 'news-2')?.changedAt).toBe(PROJECTION);
  });

  it('redacts a contact and credential before committing the news mirror', async () => {
    const { storage, engine, fetcher } = setup();
    const marker = ['fixture', 'credential', 'marker'].join('-');
    const name = ['alice', 'wang'].join(' ');
    const telephone = Number(['139', '0000', '0000'].join(''));
    fetcher.mockResolvedValueOnce(respond(page('news', [{
      ...NEWS, summary: `公开摘要；contact ${name}；Bearer ${marker}`,
      companies: [{ id: 'vendor', telephone, projectNo: 6 }],
    }])));
    await engine.sync('news');
    expect(storage.row('news', NEWS.id)?.payload).toMatchObject({
      summary: '公开摘要;[已清洗];[已清洗]', companies: [{ id: 'vendor', projectNo: 6 }],
    });
    expect(JSON.stringify(storage.row('news', NEWS.id)?.payload)).not.toContain(String(telephone));
  });

  it('removes Basic credentials from the persisted news summary', async () => {
    const { storage, engine, fetcher } = setup();
    const basic = Buffer.from(['fixture', 'marker-only'].join(':')).toString('base64');
    const summary = ['公开摘要', 'Authorization: Basic ' + basic, 'Basic ' + basic].join('。');
    fetcher.mockResolvedValueOnce(respond(page('news', [{ ...NEWS, summary }])));
    await engine.sync('news');
    const stored = storage.row('news', NEWS.id)?.payload?.summary;
    expect(stored).toBe('公开摘要。[已清洗]。[已清洗]');
    expect(stored).not.toContain(basic);
  });

  it('removes contact facts before persisting a company and keeps comparably sized technical values', async () => {
    const { storage, engine, fetcher } = setup();
    const mobile = Number(['139', '0000', '0000'].join(''));
    const technical = { code: 'frequency', name: '采样频率', value: mobile, period: null, sourceUrl: null };
    fetcher.mockResolvedValueOnce(respond(page('companies', [{
      id: 'fixture-company', name: '公开仪器厂商', registeredName: null, shortName: null, aliases: [],
      region: null, country: null, website: null, relation: 'rival', industries: [], markets: [],
      productCount: null, revenue: null, headcount: null, facts: [
        { ...technical, code: 'telephone', name: '联络渠道' },
        { ...technical, code: 'misc', name: '联系电话' },
        technical,
      ],
    }])));
    await engine.sync('companies');
    expect(storage.row('companies', 'fixture-company')?.payload?.facts).toEqual([technical]);
  });

  it('cancels a pending upstream request without committing a row or watermark', async () => {
    const { storage, engine, fetcher } = setup();
    const controller = new AbortController();
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    let upstreamSignal: AbortSignal | null | undefined;
    fetcher.mockImplementation(async (_, options) => {
      upstreamSignal = options.signal;
      markStarted();
      return new Promise((_, reject) => {
        upstreamSignal!.addEventListener('abort', () => reject(upstreamSignal?.reason), { once: true });
      });
    });
    const task = engine.sync('news', { signal: controller.signal });
    await started;
    controller.abort();
    await expect(task).rejects.toThrow('sync_cancelled');
    expect(upstreamSignal?.aborted).toBe(true);
    expect(storage.rows.size).toBe(0);
    expect(storage.watermarks.size).toBe(0);
  });

  it('leaves the previous state intact after an interrupted page, then retries from the previous since', async () => {
    const { storage, engine, fetcher, log } = setup();
    storage.watermarks.set('news', current);
    fetcher.mockResolvedValueOnce(respond(page('news', [{ ...NEWS, changedAt: PROJECTION }], 'dv1.more')));
    fetcher.mockRejectedValueOnce(new Error(TOKEN));
    await expect(engine.sync('news')).rejects.toThrow('sync_network_error');
    expect(storage.watermarks.get('news')).toEqual(current);
    expect(storage.rows.size).toBe(0);
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
    fetcher.mockResolvedValueOnce(respond(page('news', [{ ...NEWS, changedAt: PROJECTION }])));
    await expect(engine.sync('news')).resolves.toMatchObject({ writes: 1 });
    expect(fetcher.mock.calls[2][0].searchParams.get('updated_since')).toBe(BEFORE);
  });

  it('rolls back both mirror data and watermark when the durable write fails', async () => {
    const { storage, engine, fetcher } = setup();
    storage.watermarks.set('news', current);
    storage.failWrites = true;
    fetcher.mockResolvedValueOnce(respond(page('news', [{ ...NEWS, changedAt: PROJECTION }])));
    await expect(engine.sync('news')).rejects.toThrow('sync_storage_error');
    expect(storage.watermarks.get('news')).toEqual(current);
    expect(storage.rows.size).toBe(0);
  });

  it('rejects a stale run when another run has already moved the revision', async () => {
    const { storage, engine, fetcher } = setup();
    storage.watermarks.set('news', current);
    fetcher.mockImplementationOnce(async () => {
      storage.watermarks.set('news', { ...current, revision: 2 });
      return respond(page('news', [{ ...NEWS, changedAt: PROJECTION }]));
    });
    await expect(engine.sync('news')).rejects.toThrow('sync_stale_round');
    expect(storage.rows.size).toBe(0);
    expect(storage.watermarks.get('news')?.revision).toBe(2);
  });

  it.each(['lastSuccessfulAt', 'asOf'] as const)('rebuilds after the tombstone window using %s and retires missing rows', async (ageField) => {
    const { storage, engine, fetcher } = setup();
    storage.watermarks.set('news', { ...current, [ageField]: new Date(Date.parse(NOW) - TOMBSTONE_RETENTION_MS - 1).toISOString() });
    storage.put({
      section: 'news', sourceId: 'retired', nodeType: '', snapshotPosition: null,
      payload: NEWS, changedAt: BEFORE, contentHash: contentHash(NEWS), deleted: false,
    });
    fetcher.mockResolvedValueOnce(respond(page('news', [NEWS])));
    await expect(engine.sync('news')).resolves.toMatchObject({ mode: 'full', writes: 2 });
    expect([...fetcher.mock.calls[0][0].searchParams]).toEqual([]);
    expect(storage.row('news', 'retired')).toMatchObject({ deleted: true, changedAt: PROJECTION, payload: null, contentHash: null });
  });

  it('starts a full browse without a checkpoint and skips equal content when new pages use a different key order', async () => {
    const { storage, engine, fetcher } = setup();
    fetcher.mockResolvedValueOnce(respond(page('news', [NEWS])));
    await expect(engine.sync('news')).resolves.toMatchObject({ mode: 'full', writes: 1 });
    const reordered = Object.fromEntries(Object.entries(NEWS).reverse());
    fetcher.mockResolvedValueOnce(respond(page('news', [{ ...reordered, changedAt: NEXT_PROJECTION }], null, NEXT_PROJECTION)));
    await expect(engine.sync('news')).resolves.toMatchObject({ writes: 0, skipped: 1 });
    expect(storage.watermarks.get('news')?.asOf).toBe(NEXT_PROJECTION);
    expect(storage.row('news', NEWS.id)?.contentHash).toBe(contentHash(NEWS));
    expect(contentHash({ b: 2, a: 1 })).toBe(contentHash({ a: 1, b: 2 }));
    expect(contentHash({ a: [1, 2] })).not.toBe(contentHash({ a: [2, 1] }));
  });

  it('applies repeated tombstones idempotently and supports restored entities', async () => {
    const { storage, engine, fetcher } = setup();
    fetcher.mockResolvedValueOnce(respond(page('news', [NEWS])));
    await engine.sync('news');
    const tombstone = { id: NEWS.id, section: 'news', deleted: true, changedAt: NEXT_PROJECTION };
    fetcher.mockResolvedValue(respond(page('news', [tombstone], null, NEXT_PROJECTION)));
    await expect(engine.sync('news')).resolves.toMatchObject({ writes: 1 });
    expect(storage.row('news', NEWS.id)).toMatchObject({ deleted: true, payload: null, contentHash: null, changedAt: NEXT_PROJECTION });
    await expect(engine.sync('news')).resolves.toMatchObject({ writes: 0, skipped: 1 });
    fetcher.mockResolvedValueOnce(respond(page('news', [{ ...NEWS, changedAt: NOW }], null, NOW)));
    await engine.sync('news');
    expect(storage.row('news', NEWS.id)).toMatchObject({ deleted: false, payload: NEWS });
  });

  it('accepts a one-time projection asOf regression while keeping exact timestamp precision', async () => {
    const { storage, engine, fetcher } = setup();
    storage.watermarks.set('news', current);
    const regressed = '2026-12-09T12:00:00.123455Z';
    fetcher.mockResolvedValueOnce(respond(page('news', [], null, regressed)));
    await engine.sync('news');
    expect(storage.watermarks.get('news')?.asOf).toBe(regressed);
  });

  it('rejects cursor loops, cross-section pages, and cross-section tombstones', async () => {
    const { storage, engine, fetcher } = setup();
    storage.watermarks.set('news', current);
    fetcher.mockResolvedValueOnce(respond(page('news', [], 'dv1.loop')));
    fetcher.mockResolvedValueOnce(respond(page('news', [], 'dv1.loop')));
    await expect(engine.sync('news')).rejects.toThrow('sync_repeated_cursor');
    fetcher.mockResolvedValueOnce(respond(page('products', [])));
    await expect(engine.sync('news')).rejects.toThrow('sync_response_section');
    fetcher.mockResolvedValueOnce(respond(page('news', [{ section: 'products', id: NEWS.id, deleted: true, changedAt: NOW }])));
    await expect(engine.sync('news')).rejects.toThrow('sync_invalid_tombstone');
    expect(storage.watermarks.get('news')).toEqual(current);
  });

  it('preserves a TED notice identifier and project number in full browse and uses the same key for a tombstone', async () => {
    const { storage, engine, fetcher } = setup();
    const id = 'overseas:ted:notice:123456-2026';
    const projectNo = '123456-2026';
    fetcher.mockResolvedValueOnce(respond(page('tenders', [{ ...TENDER, id, region: 'overseas', projectNo, contacts: [] }])));
    await expect(engine.sync('tenders')).resolves.toMatchObject({ mode: 'full', writes: 1 });
    expect(storage.row('tenders', id)?.payload).toMatchObject({ id, projectNo, contacts: {} });
    const tombstone = { id, section: 'tenders', deleted: true, changedAt: NEXT_PROJECTION };
    fetcher.mockResolvedValueOnce(respond(page('tenders', [tombstone], null, NEXT_PROJECTION)));
    await expect(engine.sync('tenders')).resolves.toMatchObject({ mode: 'incremental', writes: 1 });
    expect(storage.row('tenders', id)).toMatchObject({ deleted: true, sourceId: id, payload: null });
  });

  it('keeps only the authenticated product proxy address and the allowlisted projection keys', async () => {
    const { storage, engine, fetcher } = setup();
    const expected = '/api/data/v1/products/product%3A1/image';
    const allowed = 'https://media.example.invalid' + expected;
    fetcher.mockResolvedValueOnce(respond(page('products', [
      { ...PRODUCT, imageUrl: allowed, privateObject: 'extra' },
      { ...PRODUCT, id: 'product-2', imageUrl: 'https://example.org/object.webp' },
    ])));
    await engine.sync('products');
    expect(storage.row('products', PRODUCT.id)?.payload).toEqual({ ...PRODUCT, imageUrl: expected });
    expect(storage.row('products', 'product-2')?.payload?.imageUrl).toBeNull();
  });

  it('preserves the configured relevance flag and strips unapproved fields', async () => {
    const { storage, engine, fetcher } = setup();
    fetcher.mockResolvedValueOnce(respond(page('tenders', [
      { ...TENDER, relevantToOrganization: false, extraField: true },
    ])));
    await engine.sync('tenders');
    const payload = storage.row('tenders', TENDER.id)?.payload;
    expect(payload?.relevantToOrganization).toBe(false);
    expect(payload).not.toHaveProperty('extraField');
  });

  it('cleans tender contacts before persistence and drops all overseas contacts', async () => {
    const { storage, engine, fetcher } = setup();
    const contacts = { agency: '示例采购中心', contactName: ['甲', '乙'].join('') };
    fetcher.mockResolvedValueOnce(respond(page('tenders', [ { ...TENDER, contacts },
      { ...TENDER, id: 'global:123', region: 'overseas', contacts },
    ])));
    await engine.sync('tenders');
    expect(storage.row('tenders', TENDER.id)?.payload?.contacts).toEqual({ agency: contacts.agency });
    expect(storage.row('tenders', 'global:123')?.payload?.contacts).toEqual({});
  });

  it.each([[401, 'sync_unauthorized'], [403, 'sync_forbidden'], [503, 'sync_unavailable'], [429, 'sync_rate_limited']] as const)(
    'returns a controlled error for HTTP %i without reading the problem response',
    async (status, code) => {
      const { storage, engine, fetcher, log } = setup();
      const json = vi.fn(async () => ({ detail: TOKEN }));
      storage.watermarks.set('news', current);
      fetcher.mockResolvedValueOnce({ ok: false, status, json });
      await expect(engine.sync('news')).rejects.toMatchObject({ code, status });
      expect(json).not.toHaveBeenCalled();
      expect(log.mock.calls).toEqual([[{ section: 'news', code, status }]]);
      expect(storage.watermarks.get('news')).toEqual(current);
    },
  );

  it('rejects prohibited and unknown sections before reading either storage or HTTP', async () => {
    const { storage, engine, fetcher } = setup();
    const read = vi.spyOn(storage, 'readWatermark');
    await expect(engine.sync('people')).rejects.toThrow('Unsupported Insights sync section');
    await expect(engine.sync('../search')).rejects.toThrow('Unsupported Insights sync section');
    expect(read).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('validates nonempty configuration, the URL allowlist, credentials in URLs and no query or fragment', () => {
    expect(readSyncConfig(ENV).base.hostname).toBe('data.example.invalid');
    expect(() => readSyncConfig({})).toThrow('sync_config_missing');
    expect(() => readSyncConfig({ ...ENV, INSIGHTS_WORKBENCH_DATA_API_TOKEN: ' ' })).toThrow('sync_config_missing');
    for (const url of [
      ENV.INSIGHTS_WORKBENCH_DATA_API_URL.replace('https:', 'http:'),
      ENV.INSIGHTS_WORKBENCH_DATA_API_URL.replace('.invalid/', '.invalid.example.org/'),
      ENV.INSIGHTS_WORKBENCH_DATA_API_URL.replace('://', '://user@'),
      ENV.INSIGHTS_WORKBENCH_DATA_API_URL.replace('.invalid/', '.invalid:444/'),
      ENV.INSIGHTS_WORKBENCH_DATA_API_URL + '/news',
      ENV.INSIGHTS_WORKBENCH_DATA_API_URL + '?x=1',
      ENV.INSIGHTS_WORKBENCH_DATA_API_URL + '#x',
    ]) {
      expect(() => readSyncConfig({ ...ENV, INSIGHTS_WORKBENCH_DATA_API_URL: url })).toThrow('sync_config_endpoint');
    }
  });

  it('requires the dedicated endpoint and token even when the other workbench supplies its own', () => {
    const shared = {
      INSIGHT_CENTER_DATA_API_URL: ENV.INSIGHTS_WORKBENCH_DATA_API_URL,
      INSIGHT_CENTER_DATA_API_TOKEN: 'rd-' + TOKEN,
    };
    expect(() => readSyncConfig({ ...shared, INSIGHTS_WORKBENCH_DATA_API_URL: ENV.INSIGHTS_WORKBENCH_DATA_API_URL }))
      .toThrow('sync_config_missing');
    expect(() => readSyncConfig({ ...shared, INSIGHTS_WORKBENCH_DATA_API_TOKEN: TOKEN }))
      .toThrow('sync_config_missing');
    expect(readSyncConfig({ ...shared, ...ENV }).token).toBe(TOKEN);
  });
});

describe('product policy and controlled rebuilds', () => {
  const sourceUrl = 'https://example.org/parameters';
  const evidence = {
    key: 'frequency', label: '频率', value: '20–20000', unit: 'Hz', condition: null,
    sourceUrl, sourceUrls: [sourceUrl], verification: 'verified',
    normalized: { min: 20, max: 20000, unit: 'Hz', minInclusive: true, maxInclusive: false },
  };

  it('persists every projected product field and all parameter evidence fields', async () => {
    const { storage, engine, fetcher } = setup();
    const projected = {
      ...PRODUCT, aliases: ['TEST-A'], role: 'benchmark', scope: 'comparable', status: 'on_sale',
      statusVerifiedAt: BEFORE, launchedAt: '2026', firstSeenAt: PROJECTION,
      officialUrl: 'https://example.org/products/test',
      imageUrl: `${ENV.INSIGHTS_WORKBENCH_DATA_API_URL}/products/product%3A1/image`,
      specs: [evidence],
    };
    fetcher.mockResolvedValueOnce(respond(page('products', [{ ...projected, _verifiedFields: { unused: true } }])));
    await engine.sync('products');
    expect(storage.row('products', PRODUCT.id)?.payload).toEqual({ ...projected, imageUrl: '/api/data/v1/products/product%3A1/image' });
    expect(storage.watermarks.get('products')?.policyMode).toBe('internal');
  });

  it('persists lifecycle status and launch evidence with every public proof field', async () => {
    const { storage, engine, fetcher } = setup();
    const statusEvidence = [
      { sourceUrl: 'https://example.org/catalog', observedAt: BEFORE, quote: '目录标记此型号已下架。' },
      { sourceUrl: 'https://example.org/catalog-archive', observedAt: null, quote: null },
    ];
    const launchEvidence = [
      { sourceUrl: 'https://example.org/launch', observedAt: PROJECTION, quote: '本型号于 2026 年推出。' },
    ];
    const projected = {
      ...PRODUCT, status: 'suspected_discontinued', statusVerifiedAt: BEFORE, launchedAt: '2026',
      statusEvidence, launchEvidence,
    };
    fetcher.mockResolvedValueOnce(respond(page('products', [projected])));
    await expect(engine.sync('products')).resolves.toMatchObject({ writes: 1 });
    expect(storage.row('products', PRODUCT.id)?.payload).toEqual(projected);
  });

  it('rebuilds after policy tightening even when a delta would be empty', async () => {
    const { storage, engine, fetcher } = setup();
    const pendingSpec = { ...evidence, key: 'sensitivity', verification: 'pending' };
    const hiddenProduct = { ...PRODUCT, id: 'old-only' };
    const internal = { ...PRODUCT, aliases: ['TEST-OLD'], role: 'benchmark', scope: 'comparable', specs: [evidence, pendingSpec] };
    fetcher.mockResolvedValueOnce(respond(page('products', [internal, hiddenProduct])));
    await engine.sync('products');
    expect(storage.row('products', PRODUCT.id)?.payload?.specs).toEqual([evidence, pendingSpec]);
    const verified = { ...PRODUCT, specs: [evidence] };
    fetcher.mockImplementation(async (url) => respond(
      page('products', url.searchParams.has('updated_since') ? [] : [verified], null, NEXT_PROJECTION),
    ));
    const strict = setup(storage, fetcher, { ...ENV, INSIGHTS_WORKBENCH_PRODUCT_VERIFIED_ONLY: 'true' }).engine;
    await expect(strict.sync('products')).resolves.toMatchObject({ mode: 'full', writes: 2 });
    expect(fetcher.mock.calls[1][0].searchParams.has('updated_since')).toBe(false);
    expect(storage.row('products', PRODUCT.id)?.payload).toEqual(verified);
    expect(storage.row('products', hiddenProduct.id)).toMatchObject({ deleted: true, payload: null, contentHash: null });
    expect(storage.watermarks.get('products')).toMatchObject({ policyMode: 'verified_only', revision: 2 });
    await expect(strict.sync('products')).resolves.toMatchObject({ mode: 'incremental', writes: 0 });
    expect(fetcher.mock.calls[2][0].searchParams.get('updated_since')).toBe(NEXT_PROJECTION);
  });

  it('rebuilds legacy product watermarks and rejects a response contradicting the expected policy', async () => {
    const storage = new MemoryStorage();
    const { engine, fetcher } = setup(storage, vi.fn<Fetcher>(), { ...ENV, INSIGHTS_WORKBENCH_PRODUCT_VERIFIED_ONLY: 'true' });
    storage.watermarks.set('products', current);
    fetcher.mockResolvedValueOnce(respond(page('products', [{ ...PRODUCT, specs: [{ ...evidence, verification: 'pending' }] }])));
    await expect(engine.sync('products')).rejects.toThrow('sync_product_policy_mismatch');
    expect(storage.watermarks.get('products')).toEqual(current);
    expect(storage.rows.size).toBe(0);
    fetcher.mockResolvedValueOnce(respond(page('products', [])));
    await expect(engine.sync('products')).resolves.toMatchObject({ mode: 'full' });
    expect(storage.watermarks.get('products')?.policyMode).toBe('verified_only');
    for (const [url] of fetcher.mock.calls) expect(url.searchParams.has('updated_since')).toBe(false);
  });

  it('supports a selected rebuild, an explicit per-call flag and a full eight-section rebuild', async () => {
    const { storage, engine, fetcher } = setup();
    storage.watermarks.set('products', { ...current, policyMode: 'internal' });
    storage.watermarks.set('news', current);
    fetcher.mockResolvedValueOnce(respond(page('products', [])));
    await expect(engine.forceFullResync(['products'])).resolves.toMatchObject([{ section: 'products', mode: 'full' }]);
    expect(storage.watermarks.get('news')).toEqual(current);
    fetcher.mockResolvedValueOnce(respond(page('news', [])));
    await expect(engine.sync('news', { forceFullResync: true })).resolves.toMatchObject({ mode: 'full' });
    fetcher.mockImplementation(async (url) => {
      const section = url.pathname.split('/').at(-1);
      expect([...url.searchParams]).toEqual([]);
      if (section === 'taxonomy') return respond(TAXONOMY);
      return respond({ ...page('news', []), section });
    });
    await expect(engine.forceFullResync()).resolves.toMatchObject([
      { section: 'news', mode: 'full' }, { section: 'tenders', mode: 'full' },
      { section: 'companies', mode: 'full' }, { section: 'products', mode: 'full' },
      { section: 'industries', mode: 'full' }, { section: 'applications', mode: 'full' },
      { section: 'exhibitions', mode: 'full' }, { section: 'taxonomy', mode: 'snapshot' },
    ]);
  });
});

describe('taxonomy snapshots', () => {
  it('atomically reconciles five groups with no query and keeps source namespaces and ordering', async () => {
    const { storage, engine, fetcher } = setup();
    fetcher.mockResolvedValueOnce(respond({ ...TAXONOMY, industries: [
      ...TAXONOMY.industries, { id: 'I1.1', name: '子行业', parentId: 'I1' },
    ] }));
    await expect(engine.sync('taxonomy')).resolves.toMatchObject({ mode: 'snapshot', writes: 6 });
    expect(fetcher.mock.calls[0][0].pathname).toBe('/api/data/v1/taxonomy');
    expect(fetcher.mock.calls[0][0].search).toBe('');
    expect(storage.row('taxonomy', 'FL1', 'productFamilies')?.payload?.mergedInto).toBe('FL2');
    expect(storage.row('taxonomy', 'I1.1', 'industries')?.snapshotPosition).toBe(1);
    fetcher.mockResolvedValueOnce(respond({ ...TAXONOMY, industries: [
      { id: 'I1.1', name: '子行业', parentId: 'I1' }, ...TAXONOMY.industries,
    ], applications: [], asOf: NEXT_PROJECTION }));
    await expect(engine.sync('taxonomy')).resolves.toMatchObject({ writes: 3, skipped: 3 });
    expect(storage.row('taxonomy', 'I1.1', 'industries')?.snapshotPosition).toBe(0);
    expect(storage.row('taxonomy', 'A1', 'applications')).toMatchObject({ deleted: true, payload: null });
    expect(storage.watermarks.get('taxonomy')?.asOf).toBe(NEXT_PROJECTION);
  });

  it('retains all rows on malformed or duplicate snapshots', async () => {
    const { storage, engine, fetcher } = setup();
    fetcher.mockResolvedValueOnce(respond(TAXONOMY));
    await engine.sync('taxonomy');
    const before = new Map(storage.rows);
    fetcher.mockResolvedValueOnce(respond({ ...TAXONOMY, productLines: null }));
    await expect(engine.sync('taxonomy')).rejects.toThrow('sync_invalid_response');
    fetcher.mockResolvedValueOnce(respond({ ...TAXONOMY, industries: [...TAXONOMY.industries, ...TAXONOMY.industries] }));
    await expect(engine.sync('taxonomy')).rejects.toThrow('sync_duplicate_taxonomy_node');
    expect(storage.rows).toEqual(before);
    expect(storage.watermarks.get('taxonomy')?.revision).toBe(1);
  });
});
