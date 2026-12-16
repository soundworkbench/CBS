import { PGlite, type Transaction } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { ensurePartCatalog } from '../src/server/part-catalog/schema';
import { ensurePlmOptimization } from '../src/server/plm-optimization/schema';
import { createOptimizationActions } from '../src/server/plm-optimization/actions';
import { PART_MASTER_ADDITIVE_MIGRATION_SQL } from '../src/server/part-master/schema';
import { BOM_SUBSTITUTE_DDL_STATEMENTS } from '../src/server/bom-substitute/collections';
import { RdReadCache } from '../src/server/read-cache';
import { strictPartAudit } from './fixtures/part-audit';

vi.mock('@nocobase/database', () => ({ defineCollection: (definition: unknown) => definition }));
const pg = new PGlite();
const roles = ['rd_engineer','rd_meegle_sync','finance_viewer','rd_viewer'];
const db = {
  sequelize: {
    query: async (sql: string, opts?: { transaction?: Transaction; bind?: unknown[] }) =>
      [(await (opts?.transaction ?? pg).query(sql,opts?.bind)).rows,{}],
    transaction: (cb: (t: Transaction) => Promise<unknown>) => pg.transaction(cb),
  },
  getCollection(name: string) {
    if (name==='rolesUsers') return {model:{findAll: async () => roles.map(roleName => ({roleName}))}};
    if (!['rd_plm_bom_substitutes','rd_plm_substitute_audits','rd_plm_ex_guard_locks'].includes(name)) return;
    return {model:{
      findAll: async ({transaction}: {transaction:Transaction}) => (await transaction.query('SELECT * FROM '+name)).rows,
      create: async (fields: Record<string,unknown>, {transaction}: {transaction?:Transaction} = {}) => {
        const keys = Object.keys(fields);
        return (await (transaction ?? pg).query(`INSERT INTO ${name} (${keys.join(',')})
          VALUES (${keys.map((_,i) => '$'+(i+1)).join(',')}) RETURNING *`,Object.values(fields))).rows[0];
      },
    }};
  },
} as unknown as Database;
const cache = new RdReadCache();
const actions = cache.wrapActions(createOptimizationActions(db),db);
async function call(action: keyof typeof actions, role = 'rd_engineer', params = {}, body?: unknown) {
  const ctx: any = {
    db, state:{currentUser:{id:7,roles},currentRole:role},action:{params},
    request:{method:body ? 'POST' : 'GET',query:params,body},
  };
  await actions[action](ctx,async () => {});
  return {status:ctx.status ?? 200, data:ctx.body?.data,code:ctx.body?.code};
}
const a = { sap_code:'A',total_stock_qty:10,unrestricted_qty:8,quality_qty:2,
  last_movement_date:'2024-01-02',unit_cost:5,currency:'CNY' };
const items = [a,
  {...a,sap_code:'B',last_movement_date:'2024-07-05',unit_cost:3},
  {...a,sap_code:'C',last_movement_date:'2024-07-06',currency:'USD'},
  {...a,sap_code:'D',last_movement_date:null},
  {...a,sap_code:'E',total_stock_qty:0,unrestricted_qty:0,quality_qty:0}];
const batch = { synced_at:'2025-01-01T12:00:00Z',items };
const sync = (body: unknown = batch) => call('syncSapInventory','rd_meegle_sync',{},body);
const rows = async (sql: string) => (await pg.query(sql)).rows;
beforeAll(async () => {
  await pg.exec(`
    CREATE TABLE rd_plm_parts (sap_code text PRIMARY KEY,name text,spec text,base_unit text,unit text,lifecycle text);
    CREATE TABLE rd_plm_bom_headers (bom_key text PRIMARY KEY,material text,plant text,bom_version_status text);
    CREATE TABLE rd_plm_bom_rows (id bigint PRIMARY KEY,bom_key text,child_material text,sap_code text,diff_type text,qty float);
    INSERT INTO rd_plm_parts SELECT k,k,'raw','EA','EA','已发布' FROM unnest(ARRAY['A','B','C','D','E']) k;
    INSERT INTO rd_plm_bom_headers VALUES ('K','P','1000','01'),('X','P2','1000','Inactive');
    INSERT INTO rd_plm_bom_rows VALUES (1,'K','B','B','same',2),(2,'X','A','A','same',2),
      (3,'K','A','A','del',1),(4,'K','C','C','same',1),(5,'K',NULL,'B','same',1);
  `);
  for (const sql of [...PART_MASTER_ADDITIVE_MIGRATION_SQL,...BOM_SUBSTITUTE_DDL_STATEMENTS]) await pg.exec(sql);
  await pg.exec(strictPartAudit);
  await ensurePartCatalog(db);
  await ensurePlmOptimization(db);
  await ensurePlmOptimization(db);
  await pg.exec(`INSERT INTO rd_plm_part_specs (sap_code,revision,taxonomy_standard,category_path,
    lifecycle_status,spec_normalized,cleansing_status,cleansing_source,cleansing_confidence,
    input_hash,proposed_by,approved_by,approved_at)
    SELECT sap_code,1,'digikey_v4','Capacitor','Active','100 nF','approved','manual',1,
      'fixture','1','2',now() FROM rd_plm_parts WHERE sap_code IN ('A','B')`);
});
beforeEach(async () => {
  cache.clear();
  await pg.exec(`TRUNCATE rd_plm_part_inventory,rd_plm_part_normalization_decisions,rd_plm_deadstock_actions,
    rd_plm_part_audit_logs,rd_plm_bom_substitutes,rd_plm_substitute_audits,rd_plm_ex_guard_locks RESTART IDENTITY;
    UPDATE rd_plm_parts SET eng_lock_version=1,preferred_grade=NULL;
    UPDATE rd_plm_bom_headers SET bom_version_status='Inactive' WHERE bom_key='X'`);
});
afterAll(async () => { await pg.close(); });

it('rejects forged sync roles, unlisted fields and partial or duplicate batches before any write',async () => {
  expect((await call('syncSapInventory','rd_engineer',{},batch)).status).toBe(403);
  expect((await call('syncSapInventory','root',{},batch)).status).toBe(403);
  for (const bad of [{...batch,Customer:'x'},{...batch,items:[a,a]},
    {...batch,items:[a,{...items[1],SalesOrder:'x'}]},
    {...batch,items:[{...a,plant_summary_json:[{plant:'0010',total_stock_qty:10,Supplier:'x'}]}]},
    {...batch,items:[{...a,unrestricted_qty:11}]}]) expect((await sync(bad)).status).toBe(400);
  expect(await rows('SELECT * FROM rd_plm_part_inventory')).toEqual([]);
});

it('syncSapInventory writes required audit timestamps without defaults',async () => {
  expect(await sync()).toMatchObject({status:200,data:{received:5,updated:5}});
  expect(await rows(`SELECT sap_code FROM rd_plm_part_audit_logs
    WHERE "createdAt"=changed_at AND "updatedAt"=changed_at`)).toHaveLength(5);
});

it('uses named multi-value facets before pagination and prefers them to legacy filters',async () => {
  await sync();
  const stocks = (params: object) => call('plmDeadstockList','rd_engineer',params);
  const groups = (params: object) => call('plmNormalizationClusters','rd_engineer',params);
  expect((await stocks({deadstockScope:'365d',filter:'zero_bom'})).data.total).toBe(1);
  expect((await stocks({deadstockScope:'180d,zero_bom',pageSize:1,page:3})).data)
    .toMatchObject({total:3,items:[{sap_code:'D'}]});
  expect((await stocks({deadstockScope:'180d,invalid'})).status).toBe(400);
  expect((await groups({filter:'preferred'})).data.total).toBe(0);
  expect((await groups({decisionStatus:'pending',filter:'preferred'})).data.total).toBe(1);
  expect((await groups({decisionStatus:'preferred'})).data.total).toBe(0);
  expect((await groups({decisionStatus:'pending,preferred'})).data.total).toBe(1);
  expect((await groups({decisionStatus:'invalid'})).status).toBe(400);
});

it('upserts once, recomputes distinct active BOMs, rejects stale snapshots and expires cached pages',async () => {
  const snapshot = await rows('SELECT * FROM rd_plm_parts ORDER BY sap_code');
  expect((await call('plmDeadstockList')).data.total).toBe(0);
  expect((await sync()).data).toEqual({received:5,updated:5});
  expect((await sync()).data.updated).toBe(0);
  expect((await call('plmDeadstockList')).data.items).toMatchObject([
    {sap_code:'A',aging_bucket:'365d',aging_days:365,bom_usage_count:0},
    {sap_code:'B',aging_bucket:'180d',aging_days:180,bom_usage_count:1},
    {sap_code:'D',aging_bucket:'unknown',bom_usage_count:0},
  ]);
  expect((await call('plmDeadstockList','rd_engineer',{filter:'365d'})).data.total).toBe(1);
  expect((await call('plmDeadstockList','rd_engineer',{filter:'zero_bom'})).data.total).toBe(2);
  await pg.exec("UPDATE rd_plm_bom_headers SET bom_version_status='Released' WHERE bom_key='X'");
  expect((await sync()).data.updated).toBe(1);
  expect((await sync({...batch,synced_at:'2024-12-30T00:00:00Z'})).data.updated).toBe(0);
  expect((await call('plmDeadstockList')).data.items[0].bom_usage_count).toBe(1);
  expect(await rows('SELECT * FROM rd_plm_parts ORDER BY sap_code')).toEqual(snapshot);
  expect(await rows('SELECT * FROM rd_plm_part_audit_logs')).toHaveLength(6);
});

it('isolates cached valuations, explicit financial reads and drawer savings for one user switching roles',async () => {
  await sync();
  const finance = 'finance_viewer';
  const stats = await call('plmOptimizationSummary',finance);
  expect(stats.data).toMatchObject({total:3,aged180:2,aged365:1,zeroBom:2,
    valuations:[{currency:'CNY',totalDeadstockValue:130,substitutableValue:40}]});
  expect((await call('plmDeadstockList',finance)).data.items[0]).toMatchObject({unit_cost:'5',stock_value:'50'});
  expect(Number((await call('plmDeadstockList',finance,{sap_code:'A'})).data.items[0].savings)).toBe(6);
  const hits = cache.getStats().hits;
  await call('plmOptimizationSummary',finance);
  expect(cache.getStats().hits).toBe(hits+1);
  for (const response of [await call('plmOptimizationSummary'),await call('plmDeadstockList'),
    await call('plmDeadstockList','rd_engineer',{sap_code:'A'})]) {
    expect(response.data.canViewFinancials).toBe(false);
    expect(JSON.stringify(response.data)).not.toMatch(/unit_cost|stock_value|currency|totalDeadstockValue|substitutableValue|savings/);
  }
  for (const query of [{includeFinancials:'true'},{financialOnly:'1'},{section:'financials'}]) {
    expect(await call('plmOptimizationSummary','rd_engineer',query)).toMatchObject({status:403,code:'FORBIDDEN_FINANCIAL_ACCESS'});
  }
});

it('applies a complete versioned cluster using engineering fields only and records both decisions',async () => {
  const result = await call('plmNormalizationClusters');
  expect(result.data.total).toBe(1);
  const {cluster_key,version} = result.data.items[0];
  const body = {cluster_key,version,preferred_sap_code:'B'};
  expect((await call('plmNormalizationApply','rd_viewer',{},body)).status).toBe(403);
  expect((await call('plmNormalizationApply','rd_engineer',{},body)).data).toEqual({preferred:'B',nrnd:1});
  expect((await call('plmNormalizationApply','rd_engineer',{},body)).status).toBe(409);
  expect(await rows('SELECT sap_code,decision FROM rd_plm_part_normalization_decisions ORDER BY sap_code'))
    .toEqual([{sap_code:'A',decision:'NRND'},{sap_code:'B',decision:'Preferred'}]);
  expect(await rows("SELECT spec,preferred_grade FROM rd_plm_parts WHERE sap_code='B'")).toEqual([{spec:'raw',preferred_grade:'优选'}]);
  expect(await rows('SELECT * FROM rd_plm_part_audit_logs')).toHaveLength(2);
});

it('rechecks BOM targets, persists native local substitutes and audits atomically without updating the SAP row',async () => {
  await sync();
  const before = await rows('SELECT * FROM rd_plm_bom_rows ORDER BY id');
  const {version,bom_row_id} = (await call('plmDeadstockList','rd_engineer',{sap_code:'A'})).data.items[0];
  const body = {sap_code:'A',version,bom_row_id,expected_lock_version:1};
  const save = (input = body) => call('plmDeadstockSubstitute','rd_engineer',{},input);
  expect((await save({...body,expected_lock_version:2})).status).toBe(409);
  await pg.exec("INSERT INTO rd_plm_ex_guard_locks(part_sap_code) VALUES ('B')");
  expect((await save()).code).toBe('EX_PROOF_SUBSTITUTION_BLOCKED');
  await pg.exec('TRUNCATE rd_plm_ex_guard_locks');
  expect(await rows('SELECT * FROM rd_plm_deadstock_actions')).toHaveLength(0);
  expect((await save()).status).toBe(200);
  expect((await save()).status).toBe(409);
  expect(await rows('SELECT * FROM rd_plm_bom_substitutes')).toMatchObject([
    {scope:'local_row',parent_sap_code:'P',primary_sap_code:'B',substitute_sap_code:'A'},
  ]);
  expect(await rows('SELECT * FROM rd_plm_deadstock_actions')).toHaveLength(1);
  expect(await rows('SELECT * FROM rd_plm_bom_rows ORDER BY id')).toEqual(before);
});
