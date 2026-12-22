import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { describe, expect, it, vi } from 'vitest';
import * as selector from '../src/server/part-selector/actions';
import { createV2272Actions } from '../src/server/plugin-wave4-actions';
import type { ExternalPart, PartDetail } from '../src/shared/part-selector';
import { createPartSelectorActions, PART_SELECTOR_ACTION_NAMES } from '../src/server/part-selector/actions';
import { PART_SELECTOR_DDL, ensurePartSelectorSchema } from '../src/server/part-selector/ddl';
import type { ExternalPartCache } from '../src/server/part-selector/external-cache';
import { catalogText, sanitizeEngineeringText } from '../src/server/part-selector/projection';

vi.mock('@nocobase/database', () => ({ defineCollection: (c: any) => c }));

const EXTERNAL: ExternalPart = {
  source: 'external', provider: 'mouser', externalPartNo: 'MS-42', mpn: 'DEV-42',
  manufacturer: 'Murata', packageCode: '0603', lifecycle: 'Active',
  description: '技术规格', parameters: [{ key: 'capacitance_f', value: '10 µF', label: '电容量' }],
  publicTierPrices: [{ provider: 'mouser', currency: 'USD', unitPrice: 0.2, quantity: 1 }],
  stockQty: 42, leadTime: '2 周', datasheetUrl: 'https://manuals.example.org/lit/dev.pdf',
};
const REF = { provider: EXTERNAL.provider, externalPartNo: EXTERNAL.externalPartNo };
const TRANSACTION = { id: 'test-transaction' };
const PART = {
  sap_code: 'SAP-42', name: '被动器件', mpn: 'DEV-42', mfr_brand: 'Murata',
  package_spec: '0603', preferred_grade: 'CBB', owner_name: '研发工程师',
  spec: '采购底价', compliance_tags_json: [], avl_json: [], reuse_count: 2,
};
const ATTR = { sap_code: 'SAP-42', category_code: 'capacitor_mlcc', param_key: 'capacitance_f', raw_display_value: '10 µF' };

type RecordData = Record<string, unknown>;

function fixture(roles: string[] = ['rd_builder'], env: Record<string, string | undefined> = { PART_SELECTOR_CACHE_ALLOWED_PROVIDERS: 'mouser' }) {
  const query = vi.fn(async (_sql: string, _options?: RecordData): Promise<[RecordData[]]> => [[]]);
  const findAll = vi.fn(async (_options?: RecordData) => roles.map((roleName) => ({ roleName })));
  const create = vi.fn(async (_data: RecordData, _options?: RecordData) => ({}));
  const getCollection = vi.fn((name: string) => ({
    model: name === 'rolesUsers' ? { findAll } : { create },
  }));
  const repo = vi.fn();
  const db = {
    getCollection, getRepository: repo,
    sequelize: { getDialect: () => 'postgres', query, transaction: (fn: (tx: object) => Promise<unknown>) => fn(TRANSACTION) },
  } as unknown as Database;
  const cache: ExternalPartCache = {
    search: vi.fn(async () => []), save: vi.fn(async () => undefined), get: vi.fn(async () => EXTERNAL),
  };
  const transport = vi.fn();
  const actions = createPartSelectorActions(db, { cache, env, transport });
  async function invoke(
    action: typeof PART_SELECTOR_ACTION_NAMES[number],
    body: RecordData = {},
    options: { anonymous?: boolean; method?: string } = {},
  ) {
    const ctx = {
      state: { currentUser: options.anonymous ? undefined : { id: 11, roles: ['admin'] }, currentRole: 'admin' },
      headers: { 'X-Role': 'admin' }, request: { body, method: options.method ?? 'POST' },
    } as unknown as ActionContext;
    const next = vi.fn(async () => undefined);
    await actions[action](ctx, next);
    expect(next).toHaveBeenCalledTimes(1);
    return ctx;
  }
  return { query, findAll, create, getCollection, repo, db, cache, transport, invoke };
}

describe('part selector action authorization', () => {
  it('passes the server environment into the registered selector actions', () => {
    const { db } = fixture();
    const original = selector.createPartSelectorActions;
    let usesServerEnv = false;
    const spy = vi.spyOn(selector, 'createPartSelectorActions').mockImplementation((database, options) => {
      usesServerEnv = options?.env === process.env;
      return original(database, { env: {} });
    });
    try {
      expect(createV2272Actions(db).partSelectorSearch).toBeTypeOf('function');
      expect(usesServerEnv).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it('requires authentication on all actions and ignores spoofed session and header roles', async () => {
    const f = fixture(['rd_viewer']);
    for (const action of PART_SELECTOR_ACTION_NAMES) {
      expect((await f.invoke(action, {}, { anonymous: true })).status).toBe(401);
    }
    for (const action of ['importAsNewPartRequest', 'importAsAvlCandidate'] as const) {
      expect((await f.invoke(action, { ...REF, sapCode: 'SAP-42', role: 'admin' })).status).toBe(403);
    }
    expect(f.cache.get).not.toHaveBeenCalled();
    expect(f.query).not.toHaveBeenCalled();
    expect(f.create).not.toHaveBeenCalled();
  });

  it('denies guests and missing role grants and fails closed on accessor or query errors', async () => {
    expect((await fixture(['guest']).invoke('partSelectorSearch')).status).toBe(401);
    expect((await fixture([]).invoke('partSelectorSearch')).status).toBe(403);
    const f = fixture(['admin']);
    f.findAll.mockRejectedValueOnce(new Error('database down'));
    expect((await f.invoke('partSelectorSearch')).status).toBe(503);
    f.getCollection.mockImplementationOnce(() => { throw new Error('missing accessor'); });
    expect((await f.invoke('partSelectorSearch')).status).toBe(503);
    expect(f.repo).not.toHaveBeenCalled();
    expect(f.query).not.toHaveBeenCalled();
  });

  it('uses rolesUsers as the only repository and permits viewer search with unconfigured providers', async () => {
    const f = fixture(['rd_member']);
    f.query.mockImplementation(async (sql) => sql.includes('FROM rd_plm_part_params WHERE sap_code = ANY') ? [[ATTR]] : [[PART]]);
    const result = await f.invoke('partSelectorSearch', { keyword: '10uF 0603' });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      company: [{ sapCode: 'SAP-42', reuseCount: 2 }], companyTotal: 1, external: [],
      providers: Array.from({ length: 3 }, () => ({ status: 'unconfigured' })), canImport: false,
    });
    expect(f.getCollection).toHaveBeenCalledExactlyOnceWith('rolesUsers');
    expect(f.transport).not.toHaveBeenCalled();
    expect(f.query.mock.calls.find(([sql]) => sql.includes('AS engineering'))?.[1]).toMatchObject({ bind: { tokens: ['10uf', '0603'] } });
    expect(JSON.stringify(result.body)).not.toMatch(/owner_name|采购底价/);
  });

  it('filters projected package, active status and maximum temperature before ranking and paging', async () => {
    const f = fixture(['rd_viewer']);
    const valid = Array.from({ length: 37 }, (_, n) => ({
      ...PART, sap_code: `QA-MAT-${n.toString().padStart(2, '0')}`, package_spec: '', lifecycle: '已发布',
    }));
    const candidates = [
      ...valid,
      { ...valid[0], sap_code: 'QA-STOPPED', lifecycle: '停产' },
      { ...valid[0], sap_code: 'QA-COLD' },
      { ...valid[0], sap_code: 'QA-OTHER' },
    ];
    const params = candidates.flatMap(({ sap_code }) => [
      { ...ATTR, sap_code, param_key: 'package_case', raw_display_value: sap_code === 'QA-OTHER' ? '0402' : '0603' },
      { ...ATTR, sap_code, param_key: 'operating_temperature', raw_display_value: sap_code === 'QA-COLD' ? '-55 ~ 85°C' : '-55 ~ 125°C' },
    ]);
    f.query.mockImplementation(async (sql, opts) => {
      if (sql.startsWith('SET TRANSACTION')) return [[]];
      const bind = opts?.bind as { sapCodes?: string[]; keys?: string[]; offset?: number };
      if (sql.includes('AS engineering')) return [candidates];
      if (sql.includes('FROM matching')) {
        expect(bind.sapCodes).toEqual(valid.map(({ sap_code }) => sap_code));
        return [valid.slice(bind.offset, (bind.offset ?? 0) + 36)];
      }
      return [params.filter((row) => bind.sapCodes?.includes(row.sap_code))];
    });
    const filters = { keyword: '技规', source: 'company', packageCode: '0603', minTemp: 125, activeOnly: true };
    expect((await f.invoke('partSelectorSearch', filters)).body).toMatchObject({
      companyTotal: 37, companyHasMore: true, company: Array.from({ length: 36 }, () => expect.objectContaining({ packageCode: '0603' })),
      external: [], providers: [], canImport: false,
    });
    const second = await f.invoke('partSelectorSearch', { ...filters, page: 2 });
    expect(second.body).toMatchObject({ companyTotal: 37, companyHasMore: false, company: [{ sapCode: valid[36].sap_code }] });
    expect(JSON.stringify(second.body)).not.toMatch(/采购底价|owner_name/);
    expect((await f.invoke('partSelectorSearch', { ...filters, page: 3 })).body).toMatchObject({
      companyTotal: 37, company: [], companyHasMore: false,
    });
    expect(f.cache.search).not.toHaveBeenCalled();
    expect(f.transport).not.toHaveBeenCalled();
    f.query.mockClear();
    expect((await f.invoke('partSelectorSearch', { keyword: 'DEV-42', source: 'external' })).body).toMatchObject({
      company: [], companyTotal: 0, providers: Array.from({ length: 3 }, () => expect.any(Object)),
    });
    expect(f.query).not.toHaveBeenCalled();
  });

  it('keeps two suppliers live without granting write access or touching supplier storage', async () => {
    const f = fixture(['admin'], {
      DIGIKEY_CLIENT_ID: 'fixture-id', DIGIKEY_CLIENT_SECRET: 'fixture-credential', MOUSER_SEARCH_API_KEY: 'fixture-key',
    });
    f.transport.mockImplementation(async (url: URL) => {
      const result = url.pathname.endsWith('/token') ? { access_token: 'test-credential-153', expires_in: 3600 }
        : url.hostname === 'api.digikey.com' ? {
          Products: [{ ManufacturerProductNumber: 'DEV-42', ProductVariations: [{ DigiKeyProductNumber: 'DK-42' }] }],
        } : { SearchResults: { Parts: [{ ManufacturerPartNumber: 'DEV-42', MouserPartNumber: 'MS-42' }] } };
      return { status: 200, body: (async function* () { yield Buffer.from(JSON.stringify(result)); })() };
    });
    const search = await f.invoke('partSelectorSearch', { keyword: 'DEV-42' });
    expect(search.status).toBe(200);
    expect(search.body).toMatchObject({ external: [{ provider: 'digikey' }, { provider: 'mouser' }] });
    expect(f.cache.save).not.toHaveBeenCalled();
    for (const provider of ['digikey', 'mouser']) {
      for (const action of ['importAsNewPartRequest', 'importAsAvlCandidate'] as const) {
        const result = await f.invoke(action, { provider, externalPartNo: 'DEV-42', sapCode: 'SAP-42' });
        expect(result.status).toBe(403);
        expect(result.body).toMatchObject({ code: 'PROVIDER_PERSISTENCE_NOT_AUTHORIZED' });
      }
    }
    expect(f.transport).toHaveBeenCalledTimes(3);
    expect(f.cache.get).not.toHaveBeenCalled();
    expect(f.create).not.toHaveBeenCalled();
    expect(f.query.mock.calls.some(([sql]) => /INSERT|UPDATE/.test(sql))).toBe(false);
  });

  it('accepts the compatibility alias for writes but honors an explicitly empty canonical setting', async () => {
    const f = fixture(['admin'], { PART_SELECTOR_PERSIST_ALLOWED_PROVIDERS: 'mouser' });
    expect((await f.invoke('importAsNewPartRequest', REF)).body).toMatchObject({ status: 'created' });
    expect(f.create).toHaveBeenCalledTimes(1);
    const denied = fixture(['admin'], { PART_SELECTOR_CACHE_ALLOWED_PROVIDERS: '', PART_SELECTOR_PERSIST_ALLOWED_PROVIDERS: 'mouser' });
    expect((await denied.invoke('importAsNewPartRequest', REF)).status).toBe(403);
  });

  it('requires a POST write and rejects untrusted catalog identifiers', async () => {
    const f = fixture();
    expect((await f.invoke('importAsNewPartRequest', REF, { method: 'GET' })).status).toBe(405);
    expect((await f.invoke('importAsNewPartRequest', { ...REF, provider: 'custom' })).status).toBe(400);
    expect(f.cache.get).not.toHaveBeenCalled();
  });
});

describe('new part and AVL workflow handoff', () => {
  it('returns the duplicate SAP code inside the same transaction and never creates a request', async () => {
    const f = fixture();
    f.query.mockImplementation(async (sql) => sql.includes('SELECT p.sap_code, p.mpn') ? [[PART]] : [[]]);
    expect((await f.invoke('importAsNewPartRequest', REF)).body).toEqual({
      status: 'duplicate', existing: { sapCode: 'SAP-42', name: 'DEV-42' },
    });
    expect(f.query.mock.calls.find(([sql]) => sql.includes('SELECT p.sap_code'))?.[1]).toMatchObject({
      bind: { mpn: 'DEV-42', partCode: 'MS-42' }, transaction: TRANSACTION,
    });
    expect(f.create).not.toHaveBeenCalled();
  });

  it('creates a review-ready, actor-bound request using cached data and ignores client metadata', async () => {
    const f = fixture(['rd_pmo']);
    const body = { ...REF, created_by_user_id: 999, status: 'approved', price: 0.01 };
    const result = await f.invoke('importAsNewPartRequest', body);
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ status: 'created', requestNo: /^PRQ-EXT-[0-9a-f-]{36}$/ });
    expect(f.create).toHaveBeenCalledWith(expect.objectContaining({
      status: 'review', applicant: '研发工程师', applicant_user_id: '11',
      spec: expect.stringContaining('10 µF'),
    }), { transaction: TRANSACTION });
    const update = f.query.mock.calls.find(([sql]) => sql.includes('UPDATE rd_plm_part_requests'))?.[1];
    const bind = update?.bind as RecordData;
    expect(update?.transaction).toBe(TRANSACTION);
    expect(bind.userId).toBe('11');
    expect(JSON.parse(String(bind.snapshot))).toMatchObject({
      mpn: 'DEV-42', datasheetUrl: EXTERNAL.datasheetUrl, manufacturer: 'Murata', packageCode: '0603',
    });
    expect(Object.keys(JSON.parse(String(bind.snapshot))).sort()).toEqual(
      ['datasheetUrl', 'manufacturer', 'mpn', 'packageCode', 'parameters'],
    );
    expect(JSON.stringify(f.create.mock.calls)).not.toMatch(/approved|USD|目录参考价|采购底价/);
  });

  it('reuses open requests and fails if the cached candidate expires', async () => {
    const f = fixture();
    f.query.mockImplementation(async (sql) => sql.includes('FROM rd_plm_part_requests request') ? [[{ request_no: 'PRQ-TEST', catalog_mpn: 'DEV-42' }]] : [[]]);
    expect((await f.invoke('importAsNewPartRequest', REF)).body).toEqual({ status: 'existing_request', requestNo: 'PRQ-TEST' });
    vi.mocked(f.cache.get).mockResolvedValueOnce(null);
    expect((await f.invoke('importAsNewPartRequest', REF)).status).toBe(409);
    expect(f.create).not.toHaveBeenCalled();
  });

  it('uses separate numbering and skips pre-codes already reserved in the master table', async () => {
    const f = fixture();
    f.query.mockImplementation(async (sql) => sql.includes('AS part_seq') ? [[{ part_seq: '9' }]] : [[]]);
    const result = await f.invoke('importAsNewPartRequest', REF);
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ status: 'created', requestNo: /^PRQ-EXT-/ });
    expect(f.create).toHaveBeenCalledWith(expect.objectContaining({
      generated_sap_code: 'ROH-PLM-EXT-0010',
    }), { transaction: TRANSACTION });
    const allocation = f.query.mock.calls.find(([sql]) => sql.includes('AS part_seq'))?.[0];
    expect(allocation).toContain('FROM rd_plm_part_requests');
    expect(allocation).toContain('SELECT sap_code AS code FROM rd_plm_parts');
  });

  it('matches a manually submitted pending request by a normalized whole MPN token', async () => {
    const f = fixture();
    f.query.mockImplementation(async (sql, options) => {
      if (!sql.includes('FROM rd_plm_part_requests request')) return [[]];
      expect(options?.bind).toEqual({ statuses: ['draft', 'review', 'pending'] });
      return [[
        { request_no: 'PRQ-2026-0000', spec: 'MPN DEV-420 / NEW-DEV-42' },
        { request_no: 'PRQ-2026-0001', spec: 'MPN：ＤＥＶ-４２. 封装 0603' },
      ]];
    });
    expect((await f.invoke('importAsNewPartRequest', REF)).body).toEqual({
      status: 'existing_request', requestNo: 'PRQ-2026-0001',
    });
    expect(f.create).not.toHaveBeenCalled();
  });

  it.each(['importAsNewPartRequest', 'importAsAvlCandidate'] as const)(
    'retries an interleaved PostgreSQL unique conflict outside the transaction for %s', async (action) => {
      const f = fixture();
      f.query.mockImplementation(async (sql) => sql.includes('SELECT avl_json') ? [[PART]] : [[]]);
      f.create.mockRejectedValueOnce({ original: { code: '23505' } });
      const response = await f.invoke(action, { ...REF, sapCode: 'SAP-42' });
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ status: 'created' });
      expect(f.create).toHaveBeenCalledTimes(2);
      expect(f.query.mock.calls.filter(([sql]) => sql.includes('SET LOCAL'))).toHaveLength(2);
      const key = action === 'importAsAvlCandidate' ? 'req_no' : 'request_no';
      expect(f.create.mock.calls[0][0][key]).not.toBe(f.create.mock.calls[1][0][key]);
    },
  );

  it.each(['certificate', 'explicit', 'signal'])('blocks whole-company AVL on a %s found upstream', async (guard) => {
    const f = fixture(['plm_admin']);
    f.query.mockImplementation(async (sql) => {
      if (sql.includes('SELECT avl_json')) return [[PART]];
      if (sql.includes('SELECT walk.code AS sap_code')) return [[
        { sap_code: 'SAP-42' }, { sap_code: 'ASM-1' },
        { sap_code: 'FERT-X', name: guard === 'signal' ? '防爆整机' : '整机', finished_product: true },
      ]];
      if (guard === 'explicit' && sql.includes('SELECT parent_sap_code')) return [[{ parent_sap_code: 'ASM-1' }]];
      if (guard === 'certificate' && sql.includes('SELECT cert_no')) return [[{ material: 'FERT-X', cert_type: 'IECEx', status: 'valid' }]];
      return [[]];
    });
    const response = await f.invoke('importAsAvlCandidate', { ...REF, sapCode: 'SAP-42' });
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: 'EX_SUBSTITUTION_LOCKED' });
    expect(f.create).not.toHaveBeenCalled();
  });

  it('checks the target SAP and creates only a pending verification candidate', async () => {
    const f = fixture(['admin']);
    expect((await f.invoke('importAsAvlCandidate', { ...REF, sapCode: 'MISSING' })).status).toBe(404);
    f.query.mockImplementation(async (sql) => sql.includes('SELECT avl_json') ? [[PART]] : [[]]);
    const response = await f.invoke('importAsAvlCandidate', { ...REF, sapCode: 'SAP-42', test_result: 'pass' });
    expect(response.status).toBe(200);
    expect(f.create).toHaveBeenCalledWith(expect.objectContaining({
      record_type: 'avl_qual', material: 'SAP-42', status: 'in_progress', test_result: 'pending',
      created_by_user_id: '11', supplier_name: 'Mouser', note: expect.stringContaining('防护前置核验'),
    }), { transaction: TRANSACTION });
    const bind = f.query.mock.calls.find(([sql]) => sql.includes('UPDATE rd_plm_requirements'))?.[1]?.bind as RecordData;
    const snapshot = JSON.parse(String(bind.snapshot));
    expect(snapshot.exPrecheck).toMatchObject({ status: 'clear', checkedAt: expect.any(String), finishedProductCount: 0 });
    expect(Object.keys(snapshot).sort()).toEqual(
      ['datasheetUrl', 'exPrecheck', 'manufacturer', 'mpn', 'packageCode', 'parameters'],
    );
    expect(JSON.stringify(f.create.mock.calls)).not.toMatch(/USD|目录参考价|采购底价/);
  });

  it('finds the normalized business key of an existing manual AVL candidate', async () => {
    const f = fixture(['plm_admin']);
    const existing = { req_no: 'AVLQ-017', material: 'SAP-42', supplier_name: ' mOuSeR ', mpn: ' dev-42 ' };
    const rows = [existing];
    f.query.mockImplementation(async (sql, options) => {
      if (sql.includes('SELECT avl_json')) return [[PART]];
      if (!sql.includes('SELECT req_no FROM rd_plm_requirements')) return [[]];
      expect(sql).toContain('lower(trim(normalize(supplier_name, NFKC)))');
      expect(sql).toContain('upper(trim(normalize(mpn, NFKC)))');
      const { material, supplier, mpn } = options?.bind as RecordData;
      return [rows.filter((row) => row.material === material && row.supplier_name.trim().toLowerCase() === String(supplier).toLowerCase()
        && row.mpn.trim().toUpperCase() === mpn)];
    });
    f.create.mockImplementation(async (values) => { rows.push(values as typeof existing); return {}; });
    const response = await f.invoke('importAsAvlCandidate', { ...REF, sapCode: 'SAP-42' });
    expect(response.body).toEqual({ status: 'existing_candidate', requestNo: 'AVLQ-017' });
    expect(rows).toEqual([existing]);
  });
});

describe('detail projections and guarded lookup', () => {
  it('shows all 17 approved STM32F103RCT6 parameters without exposing placeholders or private fields', async () => {
    const f = fixture(['rd_viewer']);
    const sapCode = 'QA-MCU';
    const base = { ...PART, sap_code: sapCode, name: 'MCU', mpn: 'STM32F103RCT6', package_spec: '64-LQFP' };
    const extra = [
      ['Core Processor', 'ARM Cortex-M3'], ['Core Size', '32-Bit'], ['Speed', '72MHz'],
      ['Connectivity', 'CAN, SPI, USB'], ['Peripherals', 'DMA, PWM, WDT'], ['Number of I/O', '51'],
      ['Program Memory Size', '256KB (256K x 8)'], ['Program Memory Type', 'FLASH'], ['RAM Size', '48K x 8'],
      ['Voltage - Supply (Vcc/Vdd)', '2V ~ 3.6V'], ['Data Converters', 'A/D 16x12b'],
      ['Oscillator Type', 'Internal'], ['Mounting Type', 'Surface Mount'], ['Supplier Device Package', '64-LQFP (10x10)'],
      ['Series', 'STM32F1'],
    ];
    const marker = ['fixture', 'example.invalid'].join('@');
    const parameters_json = [
      ['Package / Case', '64-LQFP'], ['Operating Temperature', '-40°C ~ 85°C (TA)'], ...extra,
      ['Speed', '72MHz'], ['Status', ' Not Verified '], ['EEPROM Size', '-'], ['Other', '  '], ['', 'empty'],
      ['owner_name', 'fixture'], [marker, 'test'], ['Note', marker], ['采购底价', '1'], ['Contact', 'fixture'],
    ].map(([parameterText, valueText], parameterId) => ({ parameterText, valueText, parameterId }));
    f.query.mockImplementation(async sql => {
      if (sql.includes('p.avl_json') || sql.includes('SELECT sap_code FROM rd_plm_parts WHERE')) return [[base]];
      if (sql.includes('to_regclass')) return [[{ name: 'rd_plm_part_specs' }]];
      if (sql.includes('FROM rd_plm_part_specs')) return [[{
        sap_code: sapCode, cleansing_source: 'digikey_v4', parameters_json: [...parameters_json, null, { valueText: {} }],
      }]];
      if (sql.includes('FROM rd_plm_part_params WHERE sap_code = ANY')) return [[
        { sap_code: sapCode, category_code: 'mcu_soc', param_key: 'package_case', raw_display_value: '64-LQFP' },
        { sap_code: sapCode, category_code: 'mcu_soc', param_key: 'operating_temperature', raw_display_value: '-40°C ~ 85°C (TA)' },
        { sap_code: sapCode, category_code: 'mcu_soc', param_key: 'digikey_v4_4', raw_display_value: '72MHz' },
      ]];
      return [[]];
    });
    const detail = await f.invoke('partSelectorDetail', { sapCode });
    expect(detail.status).toBe(200);
    const { part } = detail.body as PartDetail;
    expect(part.mpn).toBe('STM32F103RCT6');
    expect(part.parameters).toHaveLength(17);
    expect(part.parameters.slice(0, 2).map(p => p.key)).toEqual(['package_case', 'operating_temperature']);
    expect(part.parameters.slice(2)).toMatchObject(extra.map(([label, value]) => ({ label, value, displayOnly: true })));
    const specs = f.query.mock.calls.find(([sql]) => sql.includes('FROM rd_plm_part_specs'))!;
    expect(specs[0]).toContain('parameters_json');
    expect(specs[0]).toContain("cleansing_status = 'approved'");
    expect(specs[0]).toContain('superseded_at IS NULL');
    expect(specs[1]).toMatchObject({ bind: { sapCodes: [sapCode] } });
    expect((await f.invoke('partFindSimilarByParams', { sapCode, parameterKeys: ['package_case'] })).status).toBe(200);
    expect((await f.invoke('partFindSimilarByParams', { sapCode, parameterKeys: ['digikey_v4_4'] })).status).toBe(400);
  });

  it.each([
    { role: 'rd_viewer', ids: ['PUBLIC'] },
    { role: 'admin', ids: ['PUBLIC', 'RESTRICTED'] },
  ])('limits model documents to the verified $role visibility', async ({ role, ids }) => {
    const f = fixture([role]);
    f.query.mockImplementation(async sql => {
      if (sql.includes('p.avl_json')) return [[{ ...PART, name: '整机 DEMO42', product_type: 'FERT' }]];
      if (sql.includes('FROM rd_plm_files')) return [[
        { file_id: 'PUBLIC', file_name: 'sample.step', file_category: 'step_3d' },
        { file_id: 'RESTRICTED', file_name: 'drawing.pdf', file_category: 'pdf_2d', note: '机密' },
      ]];
      return [[]];
    });
    const result = await f.invoke('partSelectorDetail', { sapCode: PART.sap_code });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ files: ids.map(id => ({ id })) });
    expect(f.query.mock.calls.find(([sql]) => sql.includes('FROM rd_plm_files'))?.[1])
      .toMatchObject({ bind: { models: ['DEMO42'] } });
  });

  it.each([
    { name: '张紧轮组件', spec: '耐磨钢轴', keyword: '张紧轮 耐磨钢轴', tokens: ['张紧轮', '耐磨钢轴'] },
    { name: '周转箱', spec: '防静电 PP', keyword: '周转箱 防静电', tokens: ['周转箱', '防静电'] },
    { name: '杜邦线 2.54mm', spec: '双头母座', keyword: '杜邦线 2.54mm', tokens: ['杜邦线', '2.54mm'] },
    { name: '铝合金探头外壳', spec: 'CNC 6061-T6 阳极氧化', keyword: '探头 阳极氧化', tokens: ['探头', '阳极氧化'] },
  ])('returns the engineering name and spec for $name without an MPN in search and detail', async ({ name, spec, keyword, tokens }) => {
    const f = fixture(['rd_viewer']);
    const part = { ...PART, sap_code: '5015001457', name, spec, mpn: null };
    f.query.mockImplementation(async (sql) => sql.includes('FROM matching') || sql.includes('p.avl_json') || sql.includes('AS engineering') ? [[part]] : [[]]);
    const search = await f.invoke('partSelectorSearch', { keyword });
    const detail = await f.invoke('partSelectorDetail', { sapCode: part.sap_code });
    const projected = { sapCode: part.sap_code, name: part.name, description: part.spec, mpn: '' };
    expect(search.status).toBe(200);
    expect(search.body).toMatchObject({ company: [projected] });
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({ part: projected });
    expect(f.query.mock.calls.find(([sql]) => sql.includes('AS engineering'))?.[1]).toMatchObject({ bind: { tokens } });
  });

  it('drops PII and procurement fields from aggregates without losing structured records', async () => {
    const f = fixture(['rd_viewer']);
    const marker = ['fixture', 'invalid.example'].join('@');
    f.query.mockImplementation(async (sql) => {
      if (sql.includes('p.avl_json')) return [[{ ...PART, name: `姓名：${marker}`, avl_json: [{
        vendor: marker, status: 'approved', contract_price: 0.02, owner_name: marker,
      }] }]];
      if (sql.includes('SELECT walk.code AS sap_code')) return [[{ sap_code: 'FERT-X', name: '防爆整机', finished_product: true }]];
      if (sql.includes('SELECT code FROM walk')) return [[{ code: 'FERT-X' }]];
      if (sql.includes('SELECT cert_no')) return [[{ cert_no: 'CERT-01', material: 'FERT-X', cert_type: 'IECEx', status: 'valid' }]];
      if (sql.includes('SELECT rma_code')) return [[{ rma_code: 'RMA-01', product_sap_code: 'FERT-X', customer_phone: marker, symptom: marker }]];
      if (sql.includes('SELECT ecn_no')) return [[{ ecn_no: 'ECN-01', status: '评审中', owner_name: marker, title: marker }]];
      return [[]];
    });
    const result = await f.invoke('partSelectorDetail', { sapCode: 'SAP-42' });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      part: { name: 'DEV-42', reuseCount: 1 }, avl: [{ supplier: '供应商', status: 'approved' }],
      whereUsed: [{ sapCode: 'FERT-X', exLocked: true }], exLocked: true,
      rma: [{ ref: 'RMA-01' }], changes: [{ ref: 'ECN-01' }], compliance: [{ ref: 'CERT-01' }],
    });
    expect(JSON.stringify(result.body)).not.toMatch(/fixture@|customer_phone|contract_price|symptom|owner_name/);
    expect(catalogText(`ID ${['340102', '17800101', '001X'].join('')}`)).toBe('');
  });

  it('omits marked personal data and purchase prices from historical names and specs', async () => {
    const f = fixture(['rd_viewer']);
    const personal = '虚构访客甲';
    const price = '采购实采单价 0.08217';
    const phone = ['138', '0000', '0000'].join('');
    const email = ['test', 'example.com'].join('@');
    const history = {
      ...PART, name: `铝合金外壳，联系人：${personal} ${phone} ${email}`, spec: price, lifecycle: personal,
    };
    f.query.mockImplementation(async (sql) => {
      if (sql.includes('FROM matching') || sql.includes('AS engineering')) {
        return [[history]];
      }
      if (sql.includes('p.avl_json')) return [[history]];
      if (sql.includes('FROM rd_plm_files')) return [[{
        file_id: 'FILE-1', file_name: `${personal}提供的${price}.pdf`, file_category: 'spec', version: personal,
      }]];
      if (sql.includes('SELECT rma_code')) return [[{ rma_code: 'RMA-1', severity: price, root_cause_category: personal, status: personal }]];
      return [[]];
    });
    for (const response of [
      await f.invoke('partSelectorSearch', { keyword: 'DEV-42' }),
      await f.invoke('partSelectorDetail', { sapCode: 'SAP-42' }),
    ]) {
      expect(response.status).toBe(200);
      const serialized = JSON.stringify(response.body);
      for (const sensitive of [personal, phone, email, '0.08217']) expect(serialized).not.toContain(sensitive);
    }
    const detail = await f.invoke('partSelectorDetail', { sapCode: 'SAP-42' });
    expect(detail.body).toMatchObject({
      part: { lifecycle: '未知' }, files: [{ name: '规格书.pdf', version: '' }],
      rma: [{ severity: '未知', category: '未知', status: '未知' }],
    });
  });

  it('returns zero results for sensitive search terms without querying the company database or providers', async () => {
    const f = fixture(['rd_viewer'], { MOUSER_SEARCH_API_KEY: 'fixture-key' });
    for (const keyword of ['负责人：测试角色甲', '虚构访客甲', '采购实采单价 0.08217',
      ['test', 'example.com'].join('@'), ['测试', '示例.测试'].join('@')]) {
      const result = await f.invoke('partSelectorSearch', { keyword });
      expect(result.status).toBe(200);
      expect(result.body).toMatchObject({ company: [], companyTotal: 0, external: [] });
    }
    expect(f.query).not.toHaveBeenCalled();
    expect(f.transport).not.toHaveBeenCalled();
  });

  it('blocks alternate phone formats and descriptions of actual procurement prices', () => {
    for (const input of [
      ['(212)', '555-0198'].join(' '), ['00', '44 20 7946 0999'].join(''),
      ['010', '55550198'].join('-'), ['138', '0000', '1234'].join(' '),
      ['00', '44', '(0)20', '7946', '0999'].join(' '), ['010', '5555', '0198'].join('-'),
      '供应商成交价 2.31', '成本底价 0.67', '采购实采单价 0.25',
    ]) {
      expect(catalogText(`技术说明 ${input}`)).toBe('');
      expect(sanitizeEngineeringText(`技术说明 ${input}`)).toBe('');
    }
    for (const input of [
      ['+1', '(202)', '555-0100'].join(' '), ['340102', '17800101', '001X'].join(''),
      ['ou', 'test'].join('_'), ['on', 'test'].join('_'), '负责人 测试角色甲', '虚构人名甲',
      ['测试', '示例.测试'].join('@'), ['138', '0000', '0000'].join(''), ['7', '0'.repeat(18)].join(''),
    ]) expect(sanitizeEngineeringText(`探头外壳 ${input}`)).toBe('');
    for (const input of ['贴片陶瓷电容 10uF 25V 0603', '监视器外壳铝合金', '数字 MEMS 麦克风']) {
      expect(sanitizeEngineeringText(input)).toBe(input);
    }
  });

  it('rejects spoofed, repeated or out-of-range parameter conditions', async () => {
    const f = fixture(['rd_viewer']);
    f.query.mockImplementation(async (sql) => sql.includes('FROM rd_plm_parts WHERE') ? [[PART]] : [[ATTR]]);
    for (const keys of [[], ['capacitance_f', 'capacitance_f'], ['fake_key'], Array.from({ length: 7 }, () => 'capacitance_f')]) {
      const result = await f.invoke('partFindSimilarByParams', { sapCode: 'SAP-42', parameterKeys: keys });
      expect(result.status).toBe(400);
    }
    expect(f.query.mock.calls.every(([sql]) => !sql.includes('WITH RECURSIVE source'))).toBe(true);
  });

  it('runs idempotent schema statements transactionally and keeps identifiers within PostgreSQL limits', async () => {
    const f = fixture();
    await ensurePartSelectorSchema(f.db);
    await ensurePartSelectorSchema(f.db);
    expect(f.query).toHaveBeenCalledTimes(PART_SELECTOR_DDL.length * 2);
    expect(f.query.mock.calls.every(([, options]) => options?.transaction === TRANSACTION)).toBe(true);
    const sql = PART_SELECTOR_DDL.join('\n');
    expect(sql).toContain("CHECK (provider IN ('digikey', 'mouser', 'lcsc'))");
    expect(sql).toContain('(provider, external_part_no)');
    expect([...sql.matchAll(/\b(?:TABLE|INDEX) IF NOT EXISTS (\w+)/g)].every(([, id]) => Buffer.byteLength(id) <= 63)).toBe(true);
  });
});
