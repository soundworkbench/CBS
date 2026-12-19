import { PGlite, type Transaction } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import { beforeAll, beforeEach, afterAll, expect, it, vi } from 'vitest';
import { createBatchSpecActions } from '../src/server/plm-media/actions';
import { PartImages } from '../src/server/plm-media/images';
import { ensurePartMedia } from '../src/server/plm-media/schema';
import { CATALOG_DDL, ensurePartCatalog } from '../src/server/part-catalog/schema';
import { PART_MASTER_ADDITIVE_MIGRATION_SQL } from '../src/server/part-master/schema';
import { Catalog } from '../src/server/part-catalog/lookup';
import type { Http } from '../src/server/plm-media/https';
import { productModels } from '../src/server/plm/product-model';
import { getPartDetail } from '../src/server/plm/parts-service';
import { strictPartAudit } from './fixtures/part-audit';

vi.mock('@nocobase/database', () => ({ defineCollection: (definition: unknown) => definition }));
const pg = new PGlite();
const admins = ['root','admin','rd_admin','rd_builder','plm_admin','doc_control'];
const db = {
  sequelize: {
    getDialect: () => 'postgres',
    query: async (sql: string, opts?: { transaction?: Transaction; bind?: unknown[] }) =>
      [(await (opts?.transaction ?? pg).query(sql,opts?.bind)).rows,{}],
    transaction: (callback: (tx: Transaction) => Promise<unknown>) => pg.transaction(callback),
  },
  getCollection: () => ({ model: { findAll: async () => [] } }),
  getRepository: () => ({ find: async () => [...admins,'rd_member','rd_viewer','rd_engineer'].map(roleName => ({roleName})) }),
} as unknown as Database;
const jpeg = Buffer.from('ffd8ff123456','hex');
const product = {
  ManufacturerProductNumber:'STM32F103CZT0QA', Manufacturer:{ Name:'STMicroelectronics' },
  ProductStatus:{ Status:'NRND' }, Category:{ Name:'Microcontrollers' },
  Parameters:[{ParameterId:1,ParameterText:'Speed',ValueText:'72MHz'},
    {ParameterId:2,ParameterText:'Package / Case',ValueText:'48-LQFP'}],
  DatasheetUrl:'https://datasheets.example.org/demo.pdf',
};
const json = (body: unknown) => ({ status:200,headers:{},bytes:Buffer.from(JSON.stringify(body)) });
const http = vi.fn<Http>(async url => {
  if (url.pathname === '/part.jpg') return {status:200,headers:{'content-type':'image/jpeg'},bytes:jpeg};
  if (url.pathname.endsWith('token')) return json({ access_token:'sample',expires_in:3600 });
  return json({ Products:[{ ...product, PhotoUrl: new URL('/part.jpg', url).href }] });
});
const images = new PartImages(db);
const actor = { userId:'2',name:'工程师',roles:['plm_admin'] };
function actions() {
  const catalog = new Catalog(db,images,{ DIGIKEY_CLIENT_ID:'sample',DIGIKEY_CLIENT_SECRET:'sample' },http);
  return createBatchSpecActions(db,catalog);
}
async function call(body: Record<string,unknown>, enrich = false, role = 'plm_admin', method = 'POST', assigned = role) {
  const ctx: any = { db, state:{currentUser:{id:1,roles:[assigned]},currentRole:role},
    action:{params:{}},request:{method,body,headers:{}} };
  const handlers = actions();
  const action = enrich ? handlers.partSpecsBatchEnrichExternal : handlers.partSpecsBatchParse;
  await action(ctx,async () => {});
  return { status:ctx.status ?? 200, data:ctx.body?.data ?? ctx.body };
}
const snapshot = async () => (await pg.query('SELECT * FROM rd_plm_parts ORDER BY sap_code')).rows;
const apply = { scope:'t1_cbb_electronic', mode:'apply' };
beforeAll(async () => {
  await pg.exec(`CREATE TABLE rd_plm_parts(sap_code text PRIMARY KEY,name text,spec text,product_type text,lifecycle text);
    INSERT INTO rd_plm_parts VALUES
      ('A','贴片单片机芯片-STM32F103CZT0QA-ST','','9005','已发布'),
      ('B','MCU-STM32F103CZT0QA-ST','','9005','已发布'),
      ('C','芯片 LP5907MFX-9.9/NOPB','','9005','已发布'),
      ('D','贴片电容-0402-100nF-16V-X7R','','9005','已发布'),
      ('E','整机 MOD5083 测试','','FERT','已发布');
    CREATE TABLE rd_plm_bom_headers(bom_key text,material text,plant text,bom_version_status text);
    INSERT INTO rd_plm_bom_headers VALUES ('1','P','X','active'),('2','Q','X','01'),('3','R','X','inactive');
    CREATE TABLE rd_plm_bom_rows(id serial,bom_key text,child_material text,sap_code text,diff_type text,qty int,
      data_source text,product_id text,seq int,item_no text,parent_material text,unit text,plant text,note text);
    INSERT INTO rd_plm_bom_rows(bom_key,child_material,diff_type,qty) VALUES
      ('1','A',NULL,1),('2','A',NULL,1),('1','B',NULL,1),('2','B',NULL,1),
      ('1','C',NULL,1),('1','C',NULL,2),('3','C',NULL,1),('2','C','del',1),('2','D',NULL,0);
    CREATE TABLE rd_plm_files(file_id text,sap_code text,file_name text,file_category text,version text,
      mime_type text,lifecycle text,is_latest boolean,uploaded_at timestamptz,size_bytes int,note text);
    CREATE TABLE rd_plm_cad_files(id int,sap_code text);`);
  for (const sql of PART_MASTER_ADDITIVE_MIGRATION_SQL) await pg.exec(sql);
  await pg.exec(strictPartAudit);
  await pg.exec(CATALOG_DDL[0].replace("'pending_review',",''));
  await ensurePartCatalog(db);
  await ensurePartCatalog(db);
  await ensurePartMedia(db);
},90000);
beforeEach(async () => {
  http.mockClear();
  await pg.exec('TRUNCATE rd_plm_part_specs,rd_plm_catalog_cache,rd_plm_part_images,rd_plm_part_audit_logs RESTART IDENTITY');
});
afterAll(() => pg.close());

it('requires active, assigned governance roles and POST for both actions',async () => {
  for (const enrich of [false,true]) {
    const input = enrich ? {} : { scope:'all_electronic' };
    for (const role of ['rd_member','rd_viewer','rd_engineer']) expect((await call(input,enrich,role)).status).toBe(403);
    expect((await call(input,enrich,'admin','POST','rd_member')).status).toBe(403);
    expect((await call(input,enrich,'admin','GET')).status).toBe(405);
    for (const role of admins) expect((await call(input,enrich,role)).status).toBe(200);
  }
  for (const input of [{scope:'sap_codes'},{...apply,offset:-1},{...apply,limit:501},{...apply,mode:'write'}])
    expect((await call(input)).status).toBe(400);
  expect((await call({limit:31},true)).status).toBe(400);
  expect(http).not.toHaveBeenCalled();
});

it('pages distinct active usage, preserves ordering codes, and never mutates SAP or current revisions',async () => {
  const before = await snapshot();
  const preview = await call({scope:'all_electronic'});
  expect(preview.data).toMatchObject({scanned:4,matched:4,written:0,duplicateMpnGroups:1});
  const [a,b,c,d] = preview.data.samples;
  for (const sample of [a,b]) expect(sample).toMatchObject({mpn:'STM32F103CZT0QA',manufacturer:'意法半导体 (ST)',package:'LQFP-48'});
  expect(c).toMatchObject({mpn:'LP5907MFX-9.9/NOPB',package:'SOT-23-5',manufacturer:'德州仪器 (TI)'});
  expect(d).toMatchObject({mpn:'',package:'0402',parameters:expect.arrayContaining([
    expect.objectContaining({siBaseValue:1e-7}),expect.objectContaining({siBaseValue:16}),expect.objectContaining({valueText:'X7R'}),
  ])});
  expect((await call({scope:'active_bom_electronic'})).data.scanned).toBe(3);
  expect((await call({...apply,mode:'dry_run',limit:1,offset:1})).data.samples).toMatchObject([{sap_code:'B'}]);
  expect((await pg.query('SELECT * FROM rd_plm_part_specs')).rows).toHaveLength(0);
  expect((await call(apply)).data).toMatchObject({scanned:2,written:2});
  expect((await call(apply)).data.written).toBe(0);
  expect((await call({scope:'sap_codes',sap_codes:['D'],mode:'apply'})).data.written).toBe(1);
  expect((await pg.query("SELECT * FROM rd_plm_part_specs WHERE cleansing_status='pending_review'")).rows).toHaveLength(3);
  await pg.exec("UPDATE rd_plm_part_specs SET cleansing_status='approved',approved_by='2',approved_at=now() WHERE sap_code='D'");
  expect((await call({scope:'all_electronic',mode:'apply'})).data).toMatchObject({skippedApproved:1,written:1});
  expect((await pg.query('SELECT * FROM rd_plm_part_audit_logs')).rows).toHaveLength(4);
  expect(await snapshot()).toEqual(before);
});

it('rolls back all rows when the audit fails',async () => {
  await pg.exec("ALTER TABLE rd_plm_part_audit_logs ADD CONSTRAINT block_b CHECK (sap_code <> 'B')");
  try {
    expect((await call(apply)).status).toBe(500);
    expect((await pg.query('SELECT * FROM rd_plm_part_specs')).rows).toEqual([]);
  } finally { await pg.exec('ALTER TABLE rd_plm_part_audit_logs DROP CONSTRAINT block_b'); }
});

it('serializes public exact lookups, preserves manual primary and saves warning, PDF, parameters and image',async () => {
  await call(apply);
  await images.upload(actor,{sap_code:'B',mime_type:'image/jpeg',content_base64:jpeg.toString('base64')});
  const results = await Promise.all([call({},true),call({},true)]);
  expect(results.map(x => x.status).sort()).toEqual([200,409]);
  const result = results.find(x => x.status === 200)!;
  expect(result.data).toMatchObject({written:2,images:1,failed:0,warnings:[{lifecycle:'NRND'},{lifecycle:'NRND'}]});
  const current = await pg.query("SELECT * FROM rd_plm_part_specs WHERE superseded_at IS NULL");
  for (const row of current.rows) expect(row).toMatchObject({revision:2,datasheet_url:product.DatasheetUrl,
    cleansing_source:'digikey_v4',parameters_json:[{valueText:'72MHz'},{valueText:'48-LQFP'}],lifecycle_status:'NRND'});
  expect((await images.list(actor,'B')).items).toMatchObject([{is_primary:true,source:'manual'}]);
  expect((await images.serve(actor,{sap_code:'A'})).bytes).toEqual(jpeg);
  expect((await call({},true)).data.scanned).toBe(0);
  expect(http).toHaveBeenCalledTimes(3);
  const [,opts] = http.mock.calls.find(([url]) => url.pathname.endsWith('keyword'))!;
  expect(JSON.parse(opts.body!)).toEqual({Keywords:product.ManufacturerProductNumber,Limit:10});
  expect(Object.keys(opts.headers).join(' ')).not.toMatch(/customer|account|pricing/i);
});

it('stops the batch on quota or timeout, and releases the mutex',async () => {
  await call(apply);
  http.mockResolvedValueOnce({status:429,headers:{'retry-after':'60'},bytes:Buffer.alloc(0)});
  expect((await call({},true)).data).toMatchObject({scanned:1,status:'rate_limited'});
  http.mockRejectedValueOnce(Object.assign(new Error(),{name:'AbortError'}));
  expect((await call({},true)).data).toMatchObject({scanned:1,status:'unavailable'});
  expect(http).toHaveBeenCalledTimes(2);
  expect((await pg.query("SELECT * FROM rd_plm_part_specs WHERE revision>1")).rows).toEqual([]);
});

it('links only released current drawings and STEP by independent model tokens',async () => {
  expect(productModels('MOD5083A XMOD5083 _MOD5083 12345 A123','FERT')).not.toContain('MOD5083');
  expect(productModels('12345 A123','HALB')).toEqual([]);
  expect(productModels('MOD5083','9005')).toEqual([]);
  await pg.exec(`INSERT INTO rd_plm_files(file_id,sap_code,file_name,file_category,version,lifecycle,is_latest) VALUES
    ('1','MOD5083','sample.step','step_3d','A.1','已发布',true),
    ('2','MOD5083','sample.pdf','pdf_2d','A.1','已发布',true),
    ('3','MOD5083','old.pdf','pdf_2d','A.1','已发布',false),
    ('4','MOD5083','draft.pdf','pdf_2d','A.1','WIP',true),
    ('5','MOD508','prefix.pdf','pdf_2d','A.1','已发布',true),
    ('6','MOD5083','drawing.pdf','pdf_2d','A.1','已发布',true),
    ('7','MOD5083','待核.step','step_3d','A.1','已发布',true);
    UPDATE rd_plm_files SET note='{"confidentiality":"secret"}' WHERE file_id='6'`);
  const { part } = await getPartDetail(db,'E');
  expect(part.modelFiles?.map(f => f.fileId)).toEqual(['1','2']);
  expect(part.files).toEqual([]);
  const admin = await getPartDetail(db, 'E', { roles: ['plm_admin'] });
  expect(admin.part.modelFiles?.map(f => f.fileId)).toEqual(['1','2','6','7']);
});

it('moves past cached ambiguous matches and keeps EOL metadata without losing rule values',async () => {
  await call({scope:'all_electronic',mode:'apply'});
  const api = actions();
  const run = async () => {
    const ctx: any = {db,state:{currentUser:{id:1,roles:['root']},currentRole:'root'},
      action:{params:{}},request:{method:'POST',headers:{},body:{limit:1}}};
    await api.partSpecsBatchEnrichExternal(ctx,async () => {});
    return ctx.body.data;
  };
  http.mockResolvedValueOnce(json({access_token:'sample',expires_in:3600}))
    .mockResolvedValueOnce(json({Products:[product,product]}))
    .mockResolvedValueOnce(json({Product:{ManufacturerProductNumber:'LP5907MFX-9.9/NOPB',
      ProductStatus:{Status:'EOL'},Manufacturer:{Name:'Texas Instruments'},DatasheetUrl:product.DatasheetUrl}}));
  expect(await run()).toMatchObject({scanned:1,matched:0,written:0,images:0});
  expect(await run()).toMatchObject({scanned:1,matched:1,written:1,warnings:[{sap_code:'C',lifecycle:'Obsolete'}]});
  expect((await pg.query("SELECT * FROM rd_plm_part_specs WHERE revision=2")).rows).toMatchObject([{
    sap_code:'C',cleansing_status:'pending_review',cleansing_source:'rule',lifecycle_status:'Obsolete',
    parameters_json:expect.arrayContaining([expect.objectContaining({siBaseValue:9.9})]),
  }]);
});
