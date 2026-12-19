import type { Database } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import type { ExternalPart } from '../src/shared/part-selector';
import { createExternalProviders } from '../src/server/part-selector/external-providers';
import {
  createExternalPartCatalog, DELETE_EXPIRED_PART_CACHE, EXTERNAL_CACHE_TTL_MS, postgresExternalPartCache, storedPublicPrices, type ExternalPartCache,
} from '../src/server/part-selector/external-cache';
import {
  isPublicProviderAddress, MAX_PROVIDER_BYTES, providerJson, providerUrl, type ProviderTransport,
} from '../src/server/part-selector/provider-transport';
import { publicDatasheetUrl } from '../src/server/part-selector/projection';

const ENV = {
  DIGIKEY_CLIENT_ID: 'fixture-client', DIGIKEY_CLIENT_SECRET: 'fixture-secret',
  MOUSER_SEARCH_API_KEY: 'fixture-mouser',
  LCSC_API_KEY: 'fixture-lcsc', LCSC_API_SECRET: 'fixture-lcsc-secret', LCSC_API_BASE_URL: 'https://' + 'api.lcsc.com',
};

function response(data: unknown, status = 200) {
  return { status, body: (async function* () { yield Buffer.from(JSON.stringify(data)); })() };
}

const price = { BreakQuantity: 1, UnitPrice: 0.33 };
const DKEY = { Products: [{
  ManufacturerProductNumber: 'DEV-0603',
  Manufacturer: { Name: 'Murata', contactName: 'IPD角色' },
  ProductStatus: { Status: 'Active' },
  Description: { ProductDescription: '电子器件' },
  DatasheetUrl: 'https://manuals.example.org/lit/dev.pdf',
  ManufacturerLeadWeeks: '4',
  Parameters: [
    { ParameterText: 'Capacitance', ValueText: '10 µF' },
    { ParameterText: 'Package / Case', ValueText: '0603' },
    { ParameterText: 'Contact Name', ValueText: '研发工程师' },
  ],
  ProductVariations: [{
    DigiKeyProductNumber: 'DK-DEV-0603',
    QuantityAvailableforPackageType: 120,
    StandardPricing: [price],
    MyPricing: [{ BreakQuantity: 1, UnitPrice: 0.02 }],
  }],
}] };

const MOUSER = { Errors: [], SearchResults: { Parts: [{
  ManufacturerPartNumber: 'DEV-0603', MouserPartNumber: 'MS-0603', Manufacturer: 'Murata',
  LifecycleStatus: 'Active', Availability: '1,204 In Stock', LeadTime: '2 Weeks',
  DataSheetUrl: 'https://catalog-b.example.org/technical/dev.pdf',
  ProductAttributes: [{ AttributeName: 'Package / Case', AttributeValue: '0603' }],
  PriceBreaks: [{ Quantity: 25, Price: '$1.12', Currency: 'USD', ContractPrice: 0.05 }],
}] } };

const LCSC = { success: true, code: 200, result: { products: [{
  productCode: 'C123', productModel: 'DEV-0603', brandNameEn: 'Murata',
  encapStandard: '0603', stockNumber: 4500, pdfUrl: 'https://datasheets.example.org/dev.pdf',
  paramVOList: [{ paramNameEn: 'Capacitance', paramValueEn: '10 µF' }],
  productPriceList: [{ price: 0.01 }],
}] } };

function localCache(): ExternalPartCache {
  const data = new Map<string, { parts: ExternalPart[]; expiresAt: number }>();
  return {
    search: vi.fn(async (provider, term, now) => {
      const entry = data.get(`${provider}:${term}`);
      return entry && now < entry.expiresAt ? entry.parts : [];
    }),
    save: vi.fn(async (provider, term, parts, now) => {
      data.set(`${provider}:${term}`, { parts, expiresAt: now + EXTERNAL_CACHE_TTL_MS });
    }),
    get: vi.fn(async () => null),
  };
}

describe('official catalog adapters', () => {
  it('maps the three API contracts, coalesces DigiKey OAuth and accepts only public pricing', async () => {
    const transport = vi.fn<ProviderTransport>(async (url, options) => {
      if (url.pathname.endsWith('/token')) {
        expect(url.hostname).toBe('api.digikey.com');
        expect(url.pathname).toBe('/v1/oauth2/token');
        expect(options.method).toBe('POST');
        expect(url.search).toBe('');
        expect(new URLSearchParams(options.body).get('client_id')).toBe(ENV.DIGIKEY_CLIENT_ID);
        expect(new URLSearchParams(options.body).get('client_secret')).toBe(ENV.DIGIKEY_CLIENT_SECRET);
        expect(new URLSearchParams(options.body).get('grant_type')).toBe('client_credentials');
        return response({ access_token: 'test-credential-178', expires_in: 3600 });
      }
      if (url.hostname === 'api.digikey.com') {
        expect(url.pathname).toBe('/products/v4/search/keyword');
        expect(options.method).toBe('POST');
        expect(options.headers['X-DIGIKEY-Client-Id']).toBe(ENV.DIGIKEY_CLIENT_ID);
        expect(options.headers['X-DIGIKEY-Locale-Currency']).toBe('USD');
        expect(JSON.stringify(options)).not.toContain(ENV.DIGIKEY_CLIENT_SECRET);
        expect(options.headers.Authorization).toBe('Bearer test-credential-178');
        expect(JSON.parse(options.body ?? '{}').Keywords).toBe('DEV-0603');
        return response(DKEY);
      }
      if (url.hostname === 'api.mouser.com') {
        expect(url.searchParams.get('apiKey')).toBe(ENV.MOUSER_SEARCH_API_KEY);
        expect(JSON.parse(options.body ?? '{}').SearchByKeywordRequest.keyword).toBe('DEV-0603');
        return response(MOUSER);
      }
      expect(url.pathname).toBe('/rest/api/agent/product/v1/keywordsearch');
      expect(options.headers.signature).toMatch(/^[a-f0-9]{64}$/);
      expect(options.headers.key).toBe(ENV.LCSC_API_KEY);
      expect(url.searchParams.has('key')).toBe(false);
      return response(LCSC);
    });
    const [digikey, mouser, lcsc] = createExternalProviders({ env: ENV, transport });
    const [d, , m, l] = await Promise.all([
      digikey.search('DEV-0603'), digikey.search('DEV-0603'), mouser.search('DEV-0603'), lcsc.search('DEV-0603'),
    ]);
    expect(transport.mock.calls.filter(([url]) => url.pathname.endsWith('/token'))).toHaveLength(1);
    expect(d[0]).toMatchObject({ packageCode: '0603', stockQty: 120, datasheetUrl: 'https://manuals.example.org/lit/dev.pdf',
      publicTierPrices: [{ provider: 'digikey', currency: 'USD', quantity: 1, unitPrice: 0.33 }] });
    expect(d[0].parameters.map(({ key }) => key)).toEqual(['capacitance_f', 'package_case']);
    expect(m[0]).toMatchObject({ stockQty: 1204, publicTierPrices: [{ provider: 'mouser', quantity: 25, unitPrice: 1.12 }] });
    expect(l[0]).toMatchObject({ externalPartNo: 'C123', stockQty: 4500, publicTierPrices: [] });
    expect(JSON.stringify([d, m, l])).not.toMatch(/contractprice|mypricing|contactname|fixture-secret/i);
  });

  it('projects each DigiKey offer, caches only public fields and refreshes after 24 hours', async () => {
    const product = DKEY.Products[0];
    const data = { Product: {
      ...product, QuantityAvailable: 400,
      Parameters: [...product.Parameters, { ParameterText: 'Operating Temperature', ValueText: '-40°C ~ 125°C' }],
      ProductVariations: [
        { ...product.ProductVariations[0], QuantityAvailableforPackageType: 0 },
        { DigiKeyProductNumber: 'DK-REEL', StandardPricing: [{ BreakQuantity: 100, UnitPrice: 0.12 }] },
      ],
    } };
    let now = 1000;
    const transport = vi.fn<ProviderTransport>(async url => response(url.pathname.endsWith('/token')
      ? { access_token: 'test-bearer', expires_in: 3600 } : data));
    const cache = localCache();
    const { search } = createExternalPartCatalog(cache, { transport, now: () => now, env: {
      DIGIKEY_CLIENT_ID: ENV.DIGIKEY_CLIENT_ID, DIGIKEY_CLIENT_SECRET: ENV.DIGIKEY_CLIENT_SECRET,
      DIGIKEY_SANDBOX: 'true', PART_SELECTOR_CACHE_ALLOWED_PROVIDERS: 'digikey',
    } });
    const first = await search('DEV-0603');
    expect(first.providers.map(p => p.status)).toEqual(['live', 'unconfigured', 'unconfigured']);
    expect(first.external).toMatchObject([
      { manufacturer: 'Murata', mpn: 'DEV-0603', packageCode: '0603', lifecycle: 'Active',
        externalPartNo: 'DK-DEV-0603', stockQty: 0, publicTierPrices: [{ unitPrice: 0.33 }] },
      { externalPartNo: 'DK-REEL', stockQty: 400, publicTierPrices: [{ quantity: 100, unitPrice: 0.12 }] },
    ]);
    expect(first.external[0].parameters).toContainEqual({
      key: 'operating_temperature', label: '工作温区', value: '-40°C ~ 125°C',
    });
    expect(JSON.stringify([first, vi.mocked(cache.save).mock.calls])).not.toMatch(
      /fixture-client|fixture-secret|test-bearer|mypricing|0\.02|contactname/i);
    now += 86_400_000 - 1;
    expect((await search('dev-0603')).providers[0].status).toBe('cached');
    expect(transport).toHaveBeenCalledTimes(2);
    now += 1;
    expect((await search('DEV-0603')).providers[0].status).toBe('live');
    expect(transport).toHaveBeenCalledTimes(4);
    expect(transport.mock.calls.every(([url]) => url.hostname === 'sandbox-api.digikey.com')).toBe(true);
  });

  it('keeps authorization and upstream errors out of the selector response and cache', async () => {
    const cache = localCache();
    const transport: ProviderTransport = async url => {
      if (url.pathname.endsWith('/token')) return response({ access_token: 'test-bearer', expires_in: 3600 });
      throw new Error('fixture-client fixture-secret test-bearer');
    };
    const catalog = createExternalPartCatalog(cache, { transport, env: {
      DIGIKEY_CLIENT_ID: ENV.DIGIKEY_CLIENT_ID, DIGIKEY_CLIENT_SECRET: ENV.DIGIKEY_CLIENT_SECRET,
      PART_SELECTOR_CACHE_ALLOWED_PROVIDERS: 'digikey',
    } });
    const result = await catalog.search('DEV-0603');
    expect(result.providers[0]).toEqual({ provider: 'digikey', status: 'unavailable', message: '外部接口暂不可用' });
    expect(JSON.stringify(result)).not.toMatch(/fixture-client|fixture-secret|test-bearer/);
    expect(cache.save).not.toHaveBeenCalled();
  });

  it('returns no fabricated parts or external calls when credentials are absent', async () => {
    const transport = vi.fn<ProviderTransport>();
    const cache = localCache();
    const { search } = createExternalPartCatalog(cache, { env: {}, transport });
    expect(await search('DEV-0603')).toMatchObject({
      external: [], providers: [
        { provider: 'digikey', status: 'unconfigured' },
        { provider: 'mouser', status: 'unconfigured' },
        { provider: 'lcsc', status: 'unconfigured' },
      ],
    });
    expect(transport).not.toHaveBeenCalled();
    expect(cache.search).not.toHaveBeenCalled();
  });

  it('shares overlapping requests, keeps 24h cache hits and isolates upstream failures', async () => {
    let now = 1_000_000;
    const cache = localCache();
    const transport = vi.fn<ProviderTransport>(async (url) => {
      return url.hostname === 'api.mouser.com' ? response(MOUSER) : response({ error: true }, 429);
    });
    const { search } = createExternalPartCatalog(cache, {
      env: { ...ENV, PART_SELECTOR_CACHE_ALLOWED_PROVIDERS: 'mouser' }, transport, now: () => now,
    });
    const [first, same] = await Promise.all([search('DEV-0603'), search('dev-0603')]);
    expect(first).toEqual(same);
    expect(first.providers.map(({ status }) => status)).toEqual(['unavailable', 'live', 'unavailable']);
    expect(first.external.map(({ provider }) => provider)).toEqual(['mouser']);
    expect(transport).toHaveBeenCalledTimes(3);
    now += EXTERNAL_CACHE_TTL_MS - 1;
    expect((await search('DEV-0603')).providers[1].status).toBe('cached');
    now += 1;
    expect((await search('DEV-0603')).providers[1].status).toBe('live');
  });

  it('streams DigiKey and Mouser results by default and revalidates imports without touching PostgreSQL', async () => {
    const query = vi.fn();
    const db = { sequelize: { query } } as unknown as Database;
    const transport = vi.fn<ProviderTransport>(async (url) => {
      if (url.pathname.endsWith('/token')) return response({ access_token: 'test-credential-178', expires_in: 3600 });
      if (url.hostname === 'api.digikey.com') return response(DKEY);
      return response(MOUSER);
    });
    const catalog = createExternalPartCatalog(postgresExternalPartCache(db, []), {
      env: { ...ENV, LCSC_API_KEY: '' }, transport,
    });
    const first = await catalog.search('DEV-0603');
    expect(first.external.map(({ provider }) => provider)).toEqual(['digikey', 'mouser']);
    expect(first.providers.map(({ status }) => status)).toEqual(['live', 'live', 'unconfigured']);
    expect((await catalog.search('DEV-0603')).providers[1].status).toBe('live');
    await expect(catalog.resolve({ provider: 'mouser', externalPartNo: 'MS-0603' })).resolves.toMatchObject({ mpn: 'DEV-0603' });
    await expect(catalog.resolve({ provider: 'mouser', externalPartNo: 'MS-UNRELATED' })).rejects.toMatchObject({ status: 409 });
    expect(transport.mock.calls.filter(([url]) => url.hostname === 'api.mouser.com')).toHaveLength(4);
    expect(query).not.toHaveBeenCalled();
  });

  it('writes only an explicitly authorized provider and deletes expired rows before each cache access', async () => {
    let clock = Date.now();
    const rows = new Map<string, { expiresAt: number; payload: Record<string, unknown>[] }>();
    const query = vi.fn(async (sql: string, options?: { bind?: Record<string, string> }) => {
      if (sql === DELETE_EXPIRED_PART_CACHE) {
        for (const [provider, row] of rows) if (row.expiresAt <= clock) rows.delete(provider);
      }
      const bind = options?.bind;
      if (sql.includes('INSERT INTO') && bind) rows.set(bind.provider, { expiresAt: Date.parse(bind.expires), payload: JSON.parse(bind.payload) });
      return [sql.includes('SELECT external_part_no') && bind ? rows.get(bind.provider)?.payload ?? [] : []];
    });
    const db = { sequelize: { query } } as unknown as Database;
    const transport: ProviderTransport = async (url) => {
      if (url.pathname.endsWith('/token')) return response({ access_token: 'test-credential-178', expires_in: 3600 });
      return response(url.hostname === 'api.digikey.com' ? DKEY : MOUSER);
    };
    const cache = postgresExternalPartCache(db, ['mouser']);
    const catalog = createExternalPartCatalog(cache, {
      env: { ...ENV, LCSC_API_KEY: '', PART_SELECTOR_CACHE_ALLOWED_PROVIDERS: ' , MOUSER, invalid ' },
      transport, now: () => clock,
    });
    expect((await catalog.search('DEV-0603')).providers[1].status).toBe('live');
    expect([...rows.keys()]).toEqual(['mouser']);
    expect((await catalog.search('DEV-0603')).providers.map(({ status }) => status)).toEqual(['live', 'cached', 'unconfigured']);
    clock += EXTERNAL_CACHE_TTL_MS;
    await expect(cache.get({ provider: 'mouser', externalPartNo: 'MS-0603' }, clock)).resolves.toBeNull();
    expect(rows.size).toBe(0);
    for (const [index, [sql]] of query.mock.calls.entries()) {
      if (sql !== DELETE_EXPIRED_PART_CACHE) expect(query.mock.calls[index - 1][0]).toBe(DELETE_EXPIRED_PART_CACHE);
    }
    expect(storedPublicPrices('mouser', [
      { quantity: 1, currency: 'USD', unitPrice: 0.25 },
      { quantity: 2, currency: 'USD', unitPrice: 0.01, provider: 'digikey' },
    ])).toEqual([]);
  });

  it('projects technical descriptions without repeating supplier free text', async () => {
    const transport: ProviderTransport = async () => response({ SearchResults: { Parts: [
      { ...MOUSER.SearchResults.Parts[0], Description: 'Ceramic Capacitor assembled by Fictional Visitor' },
    ] } });
    const mouser = createExternalProviders({ env: { MOUSER_SEARCH_API_KEY: ENV.MOUSER_SEARCH_API_KEY }, transport })[1];
    const [part] = await mouser.search('0603');
    expect(part.description).toBe('电容');
    expect(JSON.stringify(part)).not.toContain('Fictional Visitor');
  });

  it('blocks off-list origins, URL credentials, private addresses and redirect responses', async () => {
    const official = 'https://' + 'api.digikey.com';
    for (const value of [
      official + '.unrelated.example.net/a', official.replace('https:', 'http:'), official + ':444/a',
      withUser(official), 'https://catalog-a.example.org/a',
      'https://catalog-a.example.org.unrelated.example.net/a', 'http://catalog-a.example.org',
      'https://catalog-a.example.org:444/a', 'https://fixture@example.org',
      withUser('https://catalog-a.example.org/a'), 'https://127.0.0.1/a', addressFixture('[::1]', '/a', 'https'),
    ]) expect(() => providerUrl('digikey', value)).toThrow();
    for (const [address, family] of [
      ['0.0.0.0', 4], ['172.17.0.1', 4], ['169.254.169.254', 4], [[192, 168,1, 203].join('.'), 4],
      ['::ffff:127.0.0.1', 6], ['fe80::1', 6], ['fd12::1', 6], ['2001:db8::1', 6],
    ] as const) expect(isPublicProviderAddress(address, family)).toBe(false);
    expect(isPublicProviderAddress('93.184.216.34', 4)).toBe(true);
    expect(isPublicProviderAddress('2606:4700::1', 6)).toBe(true);
    for (const value of [
      'https://localhost/dev.pdf', addressFixture('[::1]', '/dev.pdf', 'https'), 'https://manuals.example.org.unrelated.example.net/dev.pdf',
      'https://manuals.example.org/dev.pdf?private=value', withUser('https://manuals.example.org/dev.pdf'),
      'javascript:alert(1)', 'https://manuals.example.org/redirect',
    ]) expect(publicDatasheetUrl(value)).toBeNull();
    const transport = vi.fn<ProviderTransport>(async () => response(null, 302));
    await expect(providerJson('mouser', 'https://' + 'api.mouser.com/test', { method: 'GET', headers: {} }, transport)).rejects.toThrow();
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('enforces the response byte cap and aborts an unresponsive transport', async () => {
    const options = { method: 'GET', headers: {} } as const;
    const url = 'https://' + 'api.mouser.com/test';
    const oversized: ProviderTransport = async () => ({
      status: 200, body: (async function* () {
        yield Buffer.alloc(MAX_PROVIDER_BYTES);
        yield Buffer.alloc(1);
      })(),
    });
    await expect(providerJson('mouser', url, options, oversized)).rejects.toThrow('上限');
    const delayed = vi.fn<ProviderTransport>(() => new Promise(() => undefined));
    await expect(providerJson('mouser', url, options, delayed, 10)).rejects.toThrow('超时');
    expect(delayed.mock.calls[0][1].signal.aborted).toBe(true);
  });
});

function withUser(address: string) {
  const url = new URL(address);
  url.username = 'fixture';
  return url.href;
}

function addressFixture(hostname: string, pathname: string, scheme: string) {
  const url = new URL('https://example.org/');
  url.protocol = scheme;
  url.hostname = hostname;
  url.pathname = pathname;
  return url.href;
}
