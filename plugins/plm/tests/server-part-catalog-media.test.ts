import { configCollection } from './fixtures/parametric-config';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import { beforeAll, beforeEach, afterAll, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { createPartGovernanceActions } from '../src/server/plm-media/actions';
import { PartImages } from '../src/server/plm-media/images';
import { detectMime, raster, storage } from '../src/server/plm-media/raster';
import { fetchPhoto, type Http } from '../src/server/plm-media/https';
import { ensurePartMedia } from '../src/server/plm-media/schema';
import { ensurePartCatalog } from '../src/server/part-catalog/schema';
import { PART_MASTER_ADDITIVE_MIGRATION_SQL } from '../src/server/part-master/schema';
import { PARAMETRIC_LIB_DDL_STATEMENTS } from '../src/server/parametric-lib/schema';
import { PARAM_TEMPLATE_SEEDS } from '../src/server/parametric-lib/catalog-seed';
import { listParts } from '../src/server/plm/parts-service';
import { Catalog } from '../src/server/part-catalog/lookup';
import { mapProduct } from '../src/server/part-catalog/providers/mapping';
import { getPartDetail, partFindSimilarByParams } from '../src/server/part-selector/detail-service';
import { DigiKeyV4Provider, MouserProvider, LcscProvider } from '../src/server/part-catalog/providers';
import { extractLookupCandidate, evaluate, ruleProposal } from '../src/server/part-catalog/candidates';
import { isPublicProviderAddress } from '../src/server/part-selector/provider-transport';
import { strictPartAudit } from './fixtures/part-audit';

vi.mock('@nocobase/database', () => ({ defineCollection: (definition: unknown) => definition }));
const pg = new PGlite();
const testDb = {
  getCollection: configCollection,
  sequelize: {
    getDialect: () => 'postgres',
    query: async (sql: string, opts?: { transaction?: Transaction; bind?: unknown[] }) =>
      [(await (opts?.transaction ?? pg).query(sql,opts?.bind)).rows,{}],
    transaction: (cb: (t: Transaction) => Promise<unknown>) => pg.transaction(cb),
  },
  getRepository: () => ({ find: async () => [{ roleName: 'rd_engineer' },{ roleName: 'rd_viewer' }] }),
};
const db = testDb as unknown as Database;
const images = new PartImages(db);
const actor = { userId: '1', roles: ['rd_engineer'], name: '工程师' };
const png = Buffer.from('89504e470d0a1a0a00000000','hex');
const jpeg = Buffer.from('ffd8ff123456','hex');
const input = { sap_code: 'A', mime_type: 'image/png', content_base64: png.toString('base64') };
const env = { DIGIKEY_CLIENT_ID: 'test-id', DIGIKEY_CLIENT_SECRET: 'test-secret', DIGIKEY_SANDBOX: 'true',
  MOUSER_API_KEY: 'test-key', LCSC_APP_KEY: 'test-key', LCSC_APP_SECRET: 'test-secret' };
const product = {
  ManufacturerProductNumber: 'ABC123', Manufacturer: { Name: 'Test manufacturer' },
  ProductVariations: [{ DigiKeyProductNumber: 'ABC123-TR' }], ProductStatus: { Status: 'Active' },
  Category: { Name: 'Capacitors', ChildCategories: [{ Name: 'Ceramic Capacitors' }] },
  PhotoUrl: 'https://' + 'mm.digikey.com/part.jpg', Classifications: { RohsStatus: 'Compliant' },
  Parameters: [{ ParameterId: 1, ParameterText: 'Capacitance', ValueId: '2', ValueText: '100nF' },
    { ParameterId: 3, ParameterText: 'Package / Case', ValueId: '4', ValueText: '0402' },
    { ParameterId: 5, ParameterText: 'Voltage - Rated', ValueId: '6', ValueText: '16V' }],
};
const json = (data: unknown, headers: Record<string,string> = {}) => ({ status: 200, bytes: Buffer.from(JSON.stringify(data)), headers });
const http = vi.fn<Http>(async (url, opts) => {
  if (url.hostname === 'mm.digikey.com') return { status: 200, headers: { 'content-type':'image/jpeg' }, bytes: jpeg };
  if (url.pathname.endsWith('token')) return json({ access_token:'test-token', expires_in:3600 });
  if (opts.headers['If-None-Match']) return { status:304, headers:{}, bytes:Buffer.alloc(0) };
  return json({ Product: product }, { etag: '"one"' });
});
const catalog = new Catalog(db, images, env, http);
const actions = createPartGovernanceActions(db, images, catalog);
async function call(name: keyof typeof actions, body: Record<string,unknown>, id = 1, etag = '', role = 'rd_engineer') {
  const ctx: any = {
    db, state: { currentUser: id ? { id, roles: [role] } : undefined, currentRole: role },
    action: { params: body }, request: { method:'POST',body,headers:{ 'if-none-match':etag } },
  };
  await actions[name](ctx, async () => {});
  return { status: ctx.status ?? 200, data: ctx.body?.data ?? ctx.body, headers: ctx.responseHeaders };
}
const snapshot = async () => (await pg.query('SELECT * FROM rd_plm_parts ORDER BY sap_code')).rows;
let original: unknown;
beforeAll(async () => {
  await pg.exec(`CREATE TABLE rd_plm_parts(sap_code text PRIMARY KEY,name text,spec text,product_type text,lifecycle text,
    rev text, tool text, reuse_grade text, lock_status text, sap_sync_status text, shape text, owner_name text,
    unit text, base_unit text, plants_json jsonb, sap_changed_at text, avl_json jsonb, used_in_json jsonb,
    history_json jsonb, "updatedAt" timestamptz, product_group text,category text,has_bom boolean DEFAULT false,data_source text DEFAULT 'sap_live');
    INSERT INTO rd_plm_parts(sap_code,name,spec,product_type,lifecycle) VALUES
      ('A','ABC123','','9005','已发布'),('B','SUS304 M5*10','','9006','已发布'),('C','0402 106M 100nF X5R 16V','','9005','已发布');
    CREATE TABLE rd_plm_bom_headers (id int);
    CREATE TABLE rd_plm_cad_files (id int, sap_code text);
    CREATE TABLE rd_plm_files (file_id text,sap_code text,file_category text,version text,sha256 text,drawing_package_id text,
      stamped_storage_path text,storage_key text,lifecycle text,is_latest boolean,signoff_locked boolean);`);
  for (const sql of [...PART_MASTER_ADDITIVE_MIGRATION_SQL, ...PARAMETRIC_LIB_DDL_STATEMENTS]) await pg.exec(sql);
  await pg.exec(strictPartAudit);
  // NocoBase can create the parameter table before the additive DDL supplies defaults.
  await pg.exec(`ALTER TABLE rd_plm_part_params
    ALTER COLUMN "createdAt" SET NOT NULL, ALTER COLUMN "createdAt" DROP DEFAULT,
    ALTER COLUMN "updatedAt" SET NOT NULL, ALTER COLUMN "updatedAt" DROP DEFAULT,
    ALTER COLUMN created_at DROP DEFAULT, ALTER COLUMN updated_at DROP DEFAULT,
    ALTER COLUMN lock_version DROP DEFAULT`);
  for (const t of PARAM_TEMPLATE_SEEDS.filter(t => ['capacitor_mlcc','fastener_mech','mcu_soc'].includes(t.category_code))) {
    await pg.query(`INSERT INTO rd_plm_param_templates(category_code,category_name,param_key,param_label,data_type,base_unit,enum_options_json)
      VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,[t.category_code,t.category_name,t.param_key,t.param_label,t.data_type,t.base_unit,JSON.stringify(t.enum_options_json)]);
  }
  for (let i=0;i<2;i++) { await ensurePartCatalog(db); await ensurePartMedia(db); }
  original = await snapshot();
}, 90000);
beforeEach(async () => {
  await pg.exec(`TRUNCATE rd_plm_part_specs,rd_plm_catalog_cache,rd_plm_part_images,rd_plm_part_params,
    rd_plm_part_audit_logs,rd_plm_files RESTART IDENTITY`);
  http.mockClear();
});
afterAll(async () => { await pg.close(); });

it('rejects unauthenticated serves and narrowed writes, verifies magic on upload and every read including 304',async () => {
  expect((await call('plmPartImageUpload',input,1,'','rd_viewer')).status).toBe(403);
  for (const bad of [ { ...input, url:'https://example.org' }, { ...input,mime_type:'image/svg+xml' },
    { ...input,content_base64: Buffer.from('<svg/>').toString('base64') } ]) {
    expect((await call('plmPartImageUpload',bad)).status).toBe(400);
  }
  const added = await call('plmPartImageUpload',input);
  expect(added.data).toMatchObject({status:'created',image:{is_primary:true}});
  const { id } = added.data.image;
  const response = await call('plmPartImageServe',{id});
  expect(response.data).toEqual(png);
  expect(response.headers['X-Content-Type-Options']).toBe('nosniff');
  expect(response.headers['Content-Security-Policy']).toContain('sandbox');
  expect((await call('plmPartImageServe',{id},0,response.headers.ETag)).status).toBe(401);
  expect((await call('plmPartImageServe',{id},1,response.headers.ETag)).status).toBe(304);
  const vault = storage(), key = raster(png,'image/png').key;
  await vault.putObject(key,Buffer.from('<html>'));
  expect((await call('plmPartImageServe',{id},1,response.headers.ETag)).status).toBe(400);
  await vault.putObject(key,png);
});

it('validates only the four raster types and bounds decoded bytes', () => {
  expect(detectMime(jpeg)).toBe('image/jpeg');
  expect(detectMime(Buffer.from('RIFF....WEBP'))).toBe('image/webp');
  expect(detectMime(Buffer.from('000000186674797061766966','hex'))).toBe('image/avif');
  expect(() => raster(Buffer.alloc(5242881),'image/png')).toThrow();
});

it('checks each confirmed filename, batch limits, and idempotent replay',async () => {
  const good = { ...input,filename:'A.png' };
  expect((await images.batch(actor,{items:[good]})).results[0].status).toBe('created');
  const result = await images.batch(actor,{ items:[good,{...good,filename:'B.png'}] });
  expect(result.results.map(i => i.status)).toEqual(['skipped_duplicate','rejected']);
  await expect(images.batch(actor,{items:Array(26).fill(good)})).rejects.toThrow();
  await expect(images.batch(actor,{items:Array(6).fill({...good,content_base64:'A'.repeat(6000000)})})).rejects.toThrow();
});

it('allows only HTTPS official hosts, no private IPs, redirects or disguised markup', async () => {
  const request = vi.fn<Http>(async () => ({status:302,headers:{location:'https://example.org'},bytes:png}));
  for (const invalid of ['http://example.org','https://127.0.0.1/a','https://example.org/digikey.com',
    'https://mm.digikey.com.example.org/a',Object.assign(new URL(product.PhotoUrl), {username:'test'}).href]) {
    await expect(fetchPhoto(invalid,request)).rejects.toThrow();
  }
  expect(request).not.toHaveBeenCalled();
  for (const ip of ['127.0.0.1','10.0.0.1','169.254.1.1','192.168.1.1']) expect(isPublicProviderAddress(ip,4)).toBe(false);
  expect(isPublicProviderAddress('::1',6)).toBe(false);
  await expect(fetchPhoto(product.PhotoUrl,request)).rejects.toThrow();
  await expect(fetchPhoto(product.PhotoUrl, async () => ({ status:200,headers:{'content-type':'image/jpeg'},bytes:Buffer.from('<svg>') }))).rejects.toThrow();
});

it('handles absent credentials with zero requests and extracts only technical lookup terms', async () => {
  const empty = new Catalog(db,images,{},http);
  for (const provider of ['digikey_v4','mouser','lcsc']) {
    expect(await empty.preview(actor,{ sap_code:'A',provider })).toMatchObject({providerStatus:'unconfigured'});
  }
  expect(http).not.toHaveBeenCalled();
  for (const model of ['ABC2832','TE18-NF','CM201','TJC8']) expect(extractLookupCandidate(model).query).toBe(model);
  const cap = extractLookupCandidate('0402 100nF X5R 16V');
  expect(cap.query).toContain('100nF');
  expect(cap.mpn).toBe('');
  const mech = extractLookupCandidate('SUS304 M5*10');
  expect(ruleProposal(mech,'9006')?.taxonomy_standard).toBe('gb_iso_mech');
  const raw = '0402 106M 100nF X5R 16V';
  const candidate = extractLookupCandidate(raw);
  expect(evaluate(ruleProposal(candidate,'9005')!,candidate,raw).conflicts_json.length).toBeGreaterThan(0);
});

it('rolls back new vault blobs while preserving existing shared images', async () => {
  const file = raster(Buffer.concat([png,Buffer.from('rollback')]),'image/png');
  const vault = storage();
  const attach = (sap_code: string) => images.attach(actor,{sap_code,source:'manual'},file);
  const rollback = async (sap: string) => {
    const tx = vi.spyOn(testDb.sequelize,'transaction').mockImplementationOnce(
      async callback => pg.transaction(async transaction => {
        await callback(transaction);
        expect(await vault.exists(file.key)).toBe(true);
        throw new Error('forced rollback');
      }));
    try {
      await expect(attach(sap)).rejects.toThrow('forced rollback');
    } finally { tx.mockRestore(); }
    expect((await images.list(actor,sap)).items).toEqual([]);
  };
  await rollback('A');
  expect(await vault.exists(file.key)).toBe(false);
  await attach('A');
  await rollback('B');
  expect((await images.serve(actor,{sap_code:'A'})).bytes).toEqual(file.bytes);
});

it('persists cachePhoto=true with required audit timestamps and no column defaults', async () => {
  const lookup = new Catalog(db,images,env,http);
  const result = await lookup.preview(actor,{sap_code:'A',provider:'digikey_v4',cachePhoto:true});
  expect(result.photoStatus).toBe('created');
  expect((await images.serve(actor,{sap_code:'A'})).bytes).toEqual(jpeg);
  expect((await pg.query(`SELECT sap_code FROM rd_plm_part_audit_logs WHERE reason='image.attach'
    AND "createdAt"=changed_at AND "updatedAt"=changed_at`)).rows).toEqual([{sap_code:'A'}]);
});

it('maps v4 taxonomy, single-flights identical misses, revalidates ETags and preserves manual primary', async () => {
  await images.upload(actor,input);
  const query = {sap_code:'A',provider:'digikey_v4'};
  const [result] = await Promise.all([catalog.preview(actor,query), catalog.preview(actor,{...query,cachePhoto:false})]);
  expect(result.items[0]).toMatchObject({category_path:'Capacitors / Ceramic Capacitors',mpn:'ABC123',package_case:'0402',
    parameters_json: expect.arrayContaining([expect.objectContaining({parameterId:1,valueId:'2',siBaseValue:1e-7})])});
  expect(result.photoStatus).toBe('created');
  expect(JSON.stringify(result)).not.toContain('digikey.com');
  expect(http.mock.calls.filter(([u])=>u.pathname.endsWith('keyword'))).toHaveLength(1);
  expect(http.mock.calls[0][0].hostname).toBe('sandbox-api.digikey.com');
  expect(http.mock.calls[0][1].body).toContain('grant_type=client_credentials');
  await pg.exec("UPDATE rd_plm_catalog_cache SET expires_at=now()-interval '1 day'");
  expect((await catalog.preview(actor,query)).photoStatus).toBe('skipped_duplicate');
  expect(http.mock.calls.filter(([url]) => url.hostname === 'mm.digikey.com')).toHaveLength(1);
  expect(http.mock.calls.find(([,opts])=>opts.headers['If-None-Match'])?.[1].headers['If-None-Match']).toBe('"one"');
  const { items } = await images.list(actor,'A');
  expect(items.map(i => [i.source,i.is_primary])).toEqual([['manual',true],['catalog_cached',false]]);
  const item = {id:items[0].id,expected_lock_version:1};
  await expect(images.change(actor,{...item,expected_lock_version:5},true)).rejects.toThrow();
  await images.change(actor,item,true);
  expect((await images.list(actor,'A')).items[0].is_primary).toBe(true);
  expect((await call('plmPartImageServe',{id:item.id})).status).toBe(404);
});

it('honors provider quota and the image opt-out, batches Mouser, and signs LCSC', async () => {
  const limited = vi.fn<Http>(async url => url.pathname.endsWith('token') ? json({access_token:'test-token',expires_in:3600})
    : json({Products:[product]}, {'X-RateLimit-Remaining':'0'}));
  const digi = new DigiKeyV4Provider(env,limited);
  await digi.search('ABC123');
  await expect(digi.search('DEF123')).rejects.toThrow();
  expect(limited).toHaveBeenCalledTimes(2);
  const photoOff = new Catalog(db,images,{...env,PLM_CATALOG_IMAGE_CACHE_ENABLED:'false'},http);
  expect((await photoOff.preview(actor,{sap_code:'A',provider:'digikey_v4',cachePhoto:true})).photoStatus).toBe('skipped');
  const mouserHttp = vi.fn<Http>(async () => json({SearchResults:{Parts:[{ManufacturerPartNumber:'ABC123',
    MouserPartNumber:'part',Manufacturer:'demo',ProductAttributes:[{AttributeName:'Capacitance',AttributeValue:'10nF'}]}]}}));
  const mouser = new MouserProvider(env,mouserHttp);
  const response = await mouser.batch(Array(50).fill('ABC123'));
  expect(response.items[0].parameters_json[0].siBaseValue).toBe(1e-8);
  expect(mouserHttp).toHaveBeenCalledTimes(5);
  await expect(mouser.batch(Array(51).fill('ABC123'))).rejects.toThrow();
  for (const algorithm of ['sha256','sha1'] as const) {
    const lcsc = new LcscProvider(env,async (url,{ headers }) => {
      const base = `key=${headers.key}&nonce=${headers.nonce}&secret=${env.LCSC_APP_SECRET}&timestamp=${headers.timestamp}&${url.search.slice(1)}`;
      expect(headers.signature).toBe(createHash(algorithm).update(base).digest('hex'));
      return json({success:true,code:200,result:{products:[{productModel:'ABC123',productCode:'C1',brandName:'demo'}]}});
    },algorithm);
    expect((await lcsc.search('ABC123')).items[0].provider_part_id).toBe('C1');
  }
});

it.each([
  { sap_code: 'Z-MISSING', status: 404, code: 'PART_NOT_FOUND' },
  { sap_code: 'C', status: 409, code: 'STALE_DRAFT' },
])('rolls back batch approval when the second item returns $code', async ({ sap_code, status, code }) => {
  const saved = await call('plmPartSpecSaveDraft', { sap_code: 'B', source: 'rule', expected_revision: 0 });
  expect(saved.status).toBe(200);
  const valid = { sap_code: 'B', id: saved.data.id, expected_lock_version: 1 };
  const items = [valid, { ...valid, sap_code, id: valid.id + 1 }];
  expect(await call('plmPartSpecBatchApprove', { items }, 2)).toMatchObject({ status, data: { code } });
  expect((await pg.query('SELECT * FROM rd_plm_part_params')).rows).toEqual([]);
  expect((await pg.query("SELECT * FROM rd_plm_part_audit_logs WHERE reason='spec.approve'")).rows).toEqual([]);
  expect((await pg.query('SELECT lock_version, approved_at FROM rd_plm_part_specs')).rows)
    .toEqual([{ lock_version: 1, approved_at: null }]);
});

async function saveDigiKeyDraft(tolerance: string, packageCase: string) {
  const item = mapProduct('digikey_v4', {
    ...product, Manufacturer: { Name: '国巨 (YAGEO)' },
    Parameters: [
      { ParameterId: 1, ParameterText: 'Capacitance', ValueText: '2pF' },
      { ParameterId: 2, ParameterText: 'Tolerance', ValueText: tolerance },
      { ParameterId: 3, ParameterText: 'Package / Case', ValueText: packageCase },
    ],
  });
  const cached = vi.spyOn(catalog, 'cached').mockResolvedValueOnce([item]);
  try {
    const saved = await call('plmPartSpecSaveDraft', {
      sap_code: 'A', source: 'digikey_v4', expected_revision: 0, provider_part_id: item.provider_part_id,
    });
    expect(saved.status).toBe(200);
    return { sap_code: 'A', id: saved.data.id, expected_lock_version: 1 };
  } finally {
    cached.mockRestore();
  }
}

it.each([
  ['±0.05pF', 5e-14], ['±0.1pF', 1e-13], ['±0.25pF', 2.5e-13], ['±0.5pF', 5e-13], ['±5%', 5],
] as const)('batch approves %s without mixing absolute and percentage values', async (tolerance, expected) => {
  const ref = await saveDigiKeyDraft(tolerance, '20-SOIC (0.295", 7.50mm Width)');
  expect(await call('plmPartSpecBatchApprove', { items: [ref] }, 2)).toMatchObject({ status: 200 });
  const { rows } = await pg.query('SELECT param_key,raw_display_value,numeric_base_value,unit FROM rd_plm_part_params');
  const percent = tolerance.endsWith('%');
  expect(rows).toContainEqual({
    param_key: percent ? 'tolerance_pct' : 'tolerance_f', raw_display_value: tolerance,
    numeric_base_value: expected, unit: percent ? '%' : 'F',
  });
  expect(rows).toContainEqual(expect.objectContaining({ param_key: 'package_case', raw_display_value: 'SOIC-20' }));
});

it.each([
  ['±0.25V', '0402', 'INVALID_UNIT'], ['±0.25nF', '0402', 'INVALID_UNIT'],
  ['±5%', '20-SOIC (0.295", 7.50mm Width) junk', 'INVALID_ENUM'],
  ['±5%', '20-UNKNOWN (0.295", 7.50mm Width)', 'INVALID_ENUM'],
  ['±5%', '20-SOIC (0.295", 55mm Width)', 'INVALID_ENUM'],
])('rejects invalid tolerance or package %s / %s', async (tolerance, packageCase, code) => {
  const ref = await saveDigiKeyDraft(tolerance, packageCase);
  expect(await call('plmPartSpecBatchApprove', { items: [ref] }, 2)).toMatchObject({ status: 409, data: { code } });
  expect((await pg.query('SELECT * FROM rd_plm_part_params')).rows).toEqual([]);
});

// Exercise the actual approval and template queries. Unrelated detail sections are empty.
function selectorDb(base: { sap_code: string }) {
  return { getCollection: configCollection, sequelize: {
    query: async (sql: string, { bind }: { bind: { sapCodes: string[]; keys: string[] | null } }) => {
      if (sql.includes('p.avl_json') || sql.includes('SELECT sap_code FROM rd_plm_parts')) return [[base]];
      if (sql.includes('to_regclass')) return [(await pg.query(sql)).rows];
      if (sql.includes('FROM rd_plm_part_specs')) {
        return [(await pg.query(sql.replace('$sapCodes', '$1'), [bind.sapCodes])).rows];
      }
      if (sql.includes('FROM rd_plm_part_params WHERE sap_code = ANY')) {
        return [(await pg.query(sql.replace('$sapCodes', '$1').replaceAll('$keys', '$2'), [bind.sapCodes, bind.keys])).rows];
      }
      return [[]];
    },
  } } as unknown as Database;
}

it('projects only current approved identity into detail, preferring each populated SAP field', async () => {
  const ref = await saveDigiKeyDraft('±5%', '0402 (1005 Metric)');
  const base = { sap_code: 'A', mfr_brand: ' ', mpn: '' };
  const detailDb = selectorDb(base);
  const part = async () => (await getPartDetail(detailDb, 'A')).part;
  expect(await part()).toMatchObject({ manufacturer: '', mpn: '' });
  expect((await call('plmPartSpecApprove', ref, 2)).status).toBe(200);
  expect(await part()).toMatchObject({ manufacturer: '国巨', mpn: 'ABC123' });
  base.mfr_brand = 'Murata';
  expect(await part()).toMatchObject({ manufacturer: 'Murata', mpn: 'ABC123' });
  base.mfr_brand = '';
  base.mpn = 'SAP-123';
  expect(await part()).toMatchObject({ manufacturer: '国巨', mpn: 'SAP-123' });
  await pg.exec('UPDATE rd_plm_part_specs SET superseded_at=now()');
  expect(await part()).toMatchObject({ manufacturer: '', mpn: 'SAP-123' });
});

it('shows all 17 approved MCU specifications once and keeps similarity limited to published template values', async () => {
  const fields = [
    ['Core Processor', 'ARM Cortex-M3'], ['Core Size', '32-Bit'], ['Speed', '72MHz'],
    ['Program Memory Size', '256KB (256K x 8)'], ['Program Memory Type', 'FLASH'], ['RAM Size', '48K x 8'],
    ['Connectivity', 'CANbus, I2C, SPI'], ['Peripherals', 'DMA, PWM'], ['Number of I/O', '51'],
    ['Voltage - Supply (Vcc/Vdd)', '2V ~ 3.6V'], ['Data Converters', 'A/D 16x12b'],
    ['Oscillator Type', 'Internal'], ['Mounting Type', 'Surface Mount'], ['Series', 'Demo MCU'],
    ['Supplier Device Package', '64-LQFP (10x10)'], ['Operating Temperature', '-40°C ~ 85°C (TA)'],
    ['Package / Case', '64-LQFP'],
  ];
  const item = mapProduct('digikey_v4', {
    ...product, Category: { Name: 'Microcontrollers' },
    Parameters: fields.map(([ParameterText, ValueText], i) => ({ ParameterId: i + 1, ParameterText, ValueText })),
  });
  const detailDb = selectorDb({ sap_code: 'A' });
  const parameters = async () => (await getPartDetail(detailDb, 'A')).part.parameters;
  const cached = vi.spyOn(catalog, 'cached').mockResolvedValueOnce([item]);
  try {
    const saved = await call('plmPartSpecSaveDraft', {
      sap_code: 'A', source: 'digikey_v4', expected_revision: 0, provider_part_id: item.provider_part_id,
    });
    expect(saved.status).toBe(200);
    expect(await parameters()).toEqual([]);
    const ref = { sap_code: 'A', id: saved.data.id, expected_lock_version: 1 };
    expect((await call('plmPartSpecApprove', ref, 2)).status).toBe(200);
    const values = await parameters();
    expect(values).toHaveLength(17);
    expect(values.filter(p => !p.displayOnly).map(p => p.key)).toEqual(['operating_temperature', 'package_case']);
    for (const [label, value] of fields.slice(0, 15)) {
      expect(values).toContainEqual(expect.objectContaining({ label, value, displayOnly: true }));
    }
    expect(values.map(p => p.value)).toContain('64-LQFP');
    await expect(partFindSimilarByParams(detailDb, 'A', ['package_case'])).resolves.toEqual([]);
    await expect(partFindSimilarByParams(detailDb, 'A', ['digikey_v4_3'])).rejects.toMatchObject({ code: 'INVALID_PARAMETERS' });

    const marker = ['fixture', 'invalid.example'].join('@');
    const junk = [
      null, {}, { parameterText: 'Blank', valueText: ' ' }, { parameterText: 'Invalid', valueText: {} },
      { parameterText: 'Status', valueText: ' Not Verified ' }, { parameterText: 'EEPROM Size', valueText: '-' },
      { parameterText: marker, valueText: 'unrelated' }, { parameterText: 'Note', valueText: marker },
      { parameterText: 'owner_name', valueText: 'unrelated' }, { parameterText: '采购底价', valueText: '0' },
      { parameterText: ' ', valueText: 'empty key' }, { parameterText: ' SPEED ', valueText: '72MHz' },
      { parameterText: 'package_case', valueText: 'duplicate' },
    ];
    await pg.query('UPDATE rd_plm_part_specs SET parameters_json=parameters_json || $1::jsonb', [JSON.stringify(junk)]);
    expect(await parameters()).toEqual(values);
    await pg.exec('UPDATE rd_plm_part_specs SET superseded_at=now()');
    expect(await parameters()).toEqual(values.filter(p => !p.displayOnly));
  } finally { cached.mockRestore(); }
});

async function expectPublishedParameters(parts: string[]) {
  const { rows } = await pg.query(`SELECT sap_code,
    bool_and(lock_version=1 AND created_at=updated_at AND "createdAt"=created_at AND "updatedAt"=updated_at) AS initialized
    FROM rd_plm_part_params GROUP BY sap_code ORDER BY sap_code`);
  expect(rows).toEqual(parts.map(sap_code => ({ sap_code, initialized: true })));
}

const manualCapacitor = {
  sap_code: 'C', source: 'manual', expected_revision: 0,
  manual: {
    taxonomy_standard: 'digikey_v4', category_path: 'capacitor_mlcc', manufacturer: '', mpn: '',
    spec_normalized: '0603 220nF',
    parameters: [{ label: 'package_case', value: '0603' }, { label: 'capacitance_f', value: '220nF' }],
  },
};

it('records all overridden conflicts in spec.draft and still requires a different reviewer', async () => {
  const original = await call('plmPartSpecSaveDraft', manualCapacitor);
  expect(original).toMatchObject({ status: 200, data: { cleansing_status: 'conflict', cleansing_confidence: 0 } });
  const conflicts = original.data.conflicts_json;
  expect(conflicts.length).toBeGreaterThan(1);
  const saved = await call('plmPartSpecSaveDraft', { ...manualCapacitor, expected_revision: 1, override_conflicts: true });
  expect(saved.status).toBe(200);
  const { rows } = await pg.query('SELECT cleansing_status, conflicts_json, cleansing_confidence FROM rd_plm_part_specs WHERE id=$1', [saved.data.id]);
  expect(rows).toEqual([{ cleansing_status: 'external_draft', conflicts_json: [], cleansing_confidence: 1 }]);
  const audit = await pg.query<{ after_json: Record<string, unknown> }>(`SELECT after_json FROM rd_plm_part_audit_logs
    WHERE sap_code='C' AND reason='spec.draft' ORDER BY id`);
  expect(audit.rows).toHaveLength(2);
  expect(audit.rows[0].after_json).not.toHaveProperty('overridden_conflicts');
  expect(audit.rows[1].after_json).toMatchObject({ revision: 2, overridden_conflicts: conflicts });
  const ref = { sap_code: 'C', id: saved.data.id, expected_lock_version: 1 };
  expect(await call('plmPartSpecApprove', ref)).toMatchObject({ status: 403, data: { code: 'DISTINCT_REVIEWER' } });
  expect((await call('plmPartSpecApprove', ref, 2)).status).toBe(200);
  const changed = await call('plmPartSpecSaveDraft', {
    ...manualCapacitor, override_conflicts: true, expected_revision: 2,
    manual: { ...manualCapacitor.manual, spec_normalized: '0805', parameters: [{ label: 'package_case', value: '0805' }] },
  });
  expect(changed.status).toBe(200);
  expect(await call('plmPartSpecApprove', { ...ref, id: changed.data.id }, 2))
    .toMatchObject({ status: 409, data: { code: 'PARAM_CONFLICT' } });
});

it.each(['rule', 'digikey_v4', 'mouser', 'lcsc'])('rejects conflict overrides from %s before provider lookup', async source => {
  const result = await call('plmPartSpecSaveDraft', { sap_code: 'C', source, expected_revision: 0, override_conflicts: true });
  expect(result).toMatchObject({ status: 400, data: { code: 'INVALID_DRAFT' } });
  expect(http).not.toHaveBeenCalled();
  expect((await pg.query('SELECT id FROM rd_plm_part_specs')).rows).toEqual([]);
});

it.each([
  ['package_case', 'unknown', 'INVALID_ENUM'], ['capacitance_f', '10V', 'INVALID_UNIT'],
])('keeps %s template validation after manual override', async (label, value, code) => {
  const saved = await call('plmPartSpecSaveDraft', {
    ...manualCapacitor, override_conflicts: true, manual: { ...manualCapacitor.manual, parameters: [{ label, value }] },
  });
  expect(saved.status).toBe(200);
  expect(await call('plmPartSpecApprove', { sap_code: 'C', id: saved.data.id, expected_lock_version: 1 }, 2))
    .toMatchObject({ status: 409, data: { code } });
});

it('enforces version, conflict and reviewer checks and rolls back an entire batch including projections and audit',async () => {
  const refs = [];
  for (const sap of ['A','B','C']) {
    const result = await call('plmPartSpecSaveDraft',{sap_code:sap,source:sap==='A'?'digikey_v4':'rule',
      expected_revision:0,provider_part_id:sap==='A'?'ABC123-TR':''});
    expect(result.status).toBe(200);
    refs.push({sap_code:sap,id:result.data.id,expected_lock_version:1});
  }
  const preview = await call('plmPartCatalogLookup',{draftIds:refs.slice(0,2).map(r=>r.id)},2);
  expect(preview.data.drafts).toHaveLength(2);
  expect(preview.data.drafts[0]).toMatchObject({own:false,spec_normalized:expect.any(String)});
  expect((await call('plmPartSpecApprove',refs[0])).status).toBe(403);
  expect((await call('plmPartSpecApprove',{...refs[0],expected_lock_version:2},2)).status).toBe(409);
  expect((await call('plmPartSpecBatchApprove',{items:refs},2)).status).toBe(409);
  expect((await pg.query('SELECT * FROM rd_plm_part_params')).rows).toHaveLength(0);
  expect((await pg.query("SELECT * FROM rd_plm_part_audit_logs WHERE reason='spec.approve'")).rows).toHaveLength(0);
  expect((await call('plmPartSpecBatchApprove',{items:refs.slice(0,2)},2)).status).toBe(200);
  await expectPublishedParameters(['A', 'B']);
  expect((await pg.query('SELECT * FROM rd_plm_part_params')).rows.length).toBeGreaterThanOrEqual(5);
  expect((await pg.query("SELECT * FROM rd_plm_part_audit_logs WHERE reason='spec.approve'")).rows).toHaveLength(2);
  const listed = await listParts(db,{cleansingStatus:'approved',q:'100nF'});
  expect(listed.items[0]).toMatchObject({sap:'A',spec:'',specNormalized:expect.stringContaining('100nF')});
  expect((await listParts(db,{cleansingStatus:'review'})).items.map(p=>p.sap)).toEqual(['C']);
  const multi = await listParts(db,{cleansingStatus:'review,approved',productType:'9005,ROH',pageSize:1,page:2});
  expect(multi.total).toBe(2);
  expect(multi.items.map(p=>p.sap)).toEqual(['C']);
  expect((await listParts(db,{productType:'9005,9006',cleansingStatus:'pending,approved'})).total).toBe(2);
  await expect(listParts(db,{cleansingStatus:'pending,invalid'})).rejects.toThrow('清洗状态无效');
  expect(await snapshot()).toEqual(original);
});

it('withdraws released thumbnails when the source is superseded before conditional serve',async () => {
  const source = 'a'.repeat(64);
  await pg.query("INSERT INTO rd_plm_files VALUES ('F','B','pdf_2d','A',$1,NULL,NULL,'drawings/F.pdf','已发布',true,false)",[source]);
  expect(await images.deriveFromVault(actor,{sap_code:'B',file_id:'F'})).toMatchObject({status:'renderer_unconfigured'});
  const attached = await images.attach(actor,{ sap_code:'B',source:'vault_drawing',source_file_id:'F',
    source_version:'A',source_sha256:source,renderer_version:'test' },raster(png,'image/png'));
  const ref = {id:attached.image.id};
  const served = await call('plmPartImageServe',ref);
  expect(served.headers['Cache-Control']).toContain('no-store');
  await pg.exec('UPDATE rd_plm_files SET is_latest=false');
  expect((await images.list(actor,'B')).items).toHaveLength(0);
  expect((await call('plmPartImageServe',ref,1,served.headers.ETag)).status).toBe(404);
});

it('switches primary only with the current version and refuses static vault roots', async () => {
  expect(() => storage({ RD_PLM_VAULT_DIR:'storage/uploads/test' })).toThrow();
  const a = await images.upload(actor,input);
  const b = await images.upload(actor,{ ...input, mime_type:'image/jpeg',content_base64:jpeg.toString('base64') });
  const ref = { id:b.image.id,expected_lock_version:1 };
  expect((await call('plmPartImageSetPrimary',ref)).status).toBe(200);
  expect((await call('plmPartImageSetPrimary',ref)).status).toBe(409);
  expect((await images.list(actor,'A')).items.map(i=>[i.id,i.is_primary])).toEqual([[b.image.id,true],[a.image.id,false]]);
  expect((await call('plmPartImageServe',{sap_code:'A'})).data).toEqual(jpeg);
});

it('protects manual engineering values and rolls back projection if audit persistence fails', async () => {
  const manual = { taxonomy_standard:'whole_machine',category_path:'Instrument',mpn:'ABC123',manufacturer:'',
    parameters:[{label:'Interface',value:'USB'}],spec_normalized:'ABC123 · USB' };
  const body = {sap_code:'A',source:'manual',expected_revision:0,manual};
  expect((await call('plmPartSpecSaveDraft',{...body,cleansing_confidence:1})).status).toBe(400);
  const saved = await call('plmPartSpecSaveDraft',body);
  expect(saved.status).toBe(200);
  const ref = {sap_code:'A',id:saved.data.id,expected_lock_version:1};
  expect((await call('plmPartSpecSaveDraft',body)).status).toBe(409);
  await pg.exec("ALTER TABLE rd_plm_part_audit_logs ADD CONSTRAINT reject_approval CHECK (reason <> 'spec.approve') NOT VALID");
  try {
    expect((await call('plmPartSpecApprove',ref,2)).status).toBe(500);
    expect((await pg.query('SELECT * FROM rd_plm_part_params')).rows).toHaveLength(0);
  } finally { await pg.exec('ALTER TABLE rd_plm_part_audit_logs DROP CONSTRAINT reject_approval'); }
  expect((await call('plmPartSpecApprove',ref,2)).status).toBe(200);
  await expectPublishedParameters(['A']);
  const update = await call('plmPartSpecSaveDraft',{...body,expected_revision:1,
    manual:{...manual,parameters:[{label:'Interface',value:'PCIe'}],spec_normalized:'ABC123 · PCIe'}});
  expect((await call('plmPartSpecApprove',{...ref,id:update.data.id},2)).status).toBe(409);
  expect((await listParts(db,{cleansingStatus:'review'})).items[0].specNormalized).toBe(manual.spec_normalized);
  expect((await pg.query('SELECT raw_display_value FROM rd_plm_part_params')).rows).toEqual([{raw_display_value:'USB'}]);
  expect(await snapshot()).toEqual(original);
});
