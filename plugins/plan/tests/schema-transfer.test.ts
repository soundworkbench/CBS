import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { planningCollections, tables } from '../src/server/collections';
import { applyPlanningSchema } from '../src/server/migrations/schema';
import { auditPlanning } from '../scripts/audit-planning';
import { transferPlanning } from '../scripts/transfer';
import { importCompatibility } from '../scripts/compatibility';
import { postgresFixture } from './postgres-fixture';

const expected = [
  'planning_lines', 'plan_line_owners', 'plan_provider_editors', 'plan_line_owner_state', 'plan_line_owner_audit', 'plan_sections',
  'plan_section_methods', 'plan_method_topics', 'plan_section_revisions', 'plan_section_statuses',
  'plan_table_contents', 'plan_table_content_audit', 'plan_items', 'plan_working_versions', 'plan_assets',
  'plan_architecture_versions', 'plan_architecture_audit', 'plan_catalog_versions', 'plan_catalog_audit',
  'base_sync_runs', 'base_sync_records', 'base_unit_map', 'plan_credentials', 'plan_call_logs',
];

type PgFixture = Awaited<ReturnType<typeof postgresFixture>>;

async function prepareLegacySchema(fixture: PgFixture) {
  await fixture.pg.exec(`
    CREATE TABLE planning.plan_records (record_id text primary key, body jsonb);
    CREATE TABLE planning.planning_line_sources (
      source_record_id text, source_line_id text, source_product_line_id text, line_id text, position integer
    );
    CREATE TABLE planning.planning_line_values (line_id text, body jsonb);
    CREATE TABLE planning.plan_drafts (id bigint, product_line_id text, union_id text, credential_id text,
      status text, resolution_note text, body jsonb, submitted_at timestamptz);
    CREATE TABLE planning.plan_snapshots (id bigint, record_id text, stage text, body jsonb, created_at timestamptz);
    CREATE TABLE planning.plan_documents (doc_key text, title text, markdown text, updated_by text, updated_at timestamptz);
    CREATE TABLE planning.plan_uploads (id bigint, filename text, processed_at timestamptz, created_at timestamptz,
      union_id text, table_key text, template_scope text, product_line_id text, unit_id text, content_type text,
      original_file bytea, status text, processing_note text, transfer_status text, upload_request_id uuid);
    CREATE TABLE public.excluded (id int);
    CREATE SCHEMA workspace_aadkwmrjtbuiu;
    CREATE TABLE workspace_aadkwmrjtbuiu.excluded (id int);
  `);
}

describe('planning schema and Neon transfer', () => {
  let source: Awaited<ReturnType<typeof postgresFixture>>;
  let target: Awaited<ReturnType<typeof postgresFixture>>;

  beforeAll(async () => {
    source = await postgresFixture();
    target = await postgresFixture();
    await prepareLegacySchema(source);
    await source.pg.exec(`
      INSERT INTO planning.planning_lines(line_id, record_id, product_line_id, name, aliases, covered_product_line_ids, status, position)
        VALUES ('P1','PLAN-P1','L1','测试产品线','["L1"]','["L1"]','active',1), ('CO','PLAN-CO',null,'公司','[]','[]','company',0);
      INSERT INTO planning.plan_records VALUES ('PLAN-P1','{"owner":"产品线负责人"}');
      INSERT INTO planning.planning_line_sources VALUES ('PLAN-P1','P1','L1','P1',0);
      INSERT INTO planning.planning_line_values VALUES ('P1','{"targets":[]}');
      INSERT INTO planning.plan_line_owners(product_line_id,union_id) VALUES ('L1','test-owner'),('L1','other-owner');
      INSERT INTO planning.plan_drafts VALUES (1,'L1','test-owner','test-credential','待处理',null,'{"draft":true}',now());
      INSERT INTO planning.plan_snapshots VALUES (1,'PLAN-P1','探索稿','{"snapshot":true}',now());
      INSERT INTO planning.plan_documents VALUES ('guidance','指引','说明','产品线负责人',now());
      INSERT INTO planning.plan_uploads VALUES (1,'fixture.csv',null,now(),'test-owner','targets','product_line','L1',
        'P1','text/csv','fixture','待导入','','complete',null);
      INSERT INTO planning.base_sync_runs(id,table_id,started_at,status) VALUES (9007199254740993,'source',now(),'ok');
      INSERT INTO planning.base_sync_records(table_id,record_id,fields,run_id) VALUES ('source','s','{}',9007199254740993);
    `);
  });

  afterAll(async () => { await Promise.allSettled([source?.close(), target?.close()]); });

  it('registers exactly 24 schema-qualified collections with unique native keys', async () => {
    expect(tables.map(({ name }) => name)).toEqual(expected);
    expect(planningCollections.map(({ name }) => name)).toEqual(expected);
    for (const [i, table] of tables.entries()) {
      const collection = planningCollections[i];
      expect(collection.schema).toBe('planning');
      expect(collection.fields.filter((field) => field.primaryKey).map(({ name }) => name)).toEqual([table.primary]);
      if (table.key.length > 1) expect(collection.indexes).toEqual(expect.arrayContaining([expect.objectContaining({ fields: table.key, unique: true })]));
    }
    await applyPlanningSchema(target.db);
    const names = await target.db.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname = 'planning' ORDER BY tablename");
    expect(names.map(({ tablename }) => tablename)).toEqual([...expected].sort());
  });

  it('upgrades the previous item position index and schema in place', async () => {
    await target.pg.exec(`
      ALTER TABLE planning.plan_items DROP CONSTRAINT plan_items_w1_2;
      CREATE UNIQUE INDEX plan_items_w1_2 ON planning.plan_items (record_id, kind, position);
      ALTER TABLE planning.plan_items DROP COLUMN _migration_owned;
      ALTER TABLE planning.base_sync_records ALTER CONSTRAINT w1_base_sync_runs_run_id NOT DEFERRABLE;
      INSERT INTO planning.plan_items (record_id, kind, business_key, position, body, key_order)
        VALUES ('native-test', 'targets', 'item', 0, '{}', '[]');
    `);
    await applyPlanningSchema(target.db);
    expect(await target.db.query(`SELECT conname, condeferrable FROM pg_constraint
      WHERE conname IN ('plan_items_w1_2', 'w1_base_sync_runs_run_id') ORDER BY conname`)).toEqual([
      { conname: 'plan_items_w1_2', condeferrable: true }, { conname: 'w1_base_sync_runs_run_id', condeferrable: true },
    ]);
    expect(await target.db.query("SELECT business_key, _migration_owned FROM planning.plan_items WHERE record_id = 'native-test'"))
      .toEqual([{ business_key: 'item', _migration_owned: null }]);
    await target.db.query("DELETE FROM planning.plan_items WHERE record_id = 'native-test'");
  });

  it('dry-runs twice, upserts once per key, preserves bigint and native attachment links', async () => {
    const dry = () => transferPlanning(source.db, target.db, { dryRun: true, batchSize: 1 });
    const write = () => transferPlanning(source.db, target.db, { dryRun: false, batchSize: 1 });
    const auditBefore = await auditPlanning(source.db, target.db);
    expect(await auditPlanning(source.db, target.db)).toEqual(auditBefore);
    expect(auditBefore.reconciliation).toHaveLength(24);
    expect(auditBefore.reconciliation.find(({ table }) => table === 'plan_assets')).toEqual({
      table: 'plan_assets', source: 2, target: 0, difference: -2,
    });
    expect(auditBefore.businessMetrics.find(({ table }) => table === 'plan_working_versions')?.source).toMatchObject([
      { kind: 'draft', status: '待处理', total: 1 }, { kind: 'snapshot', status: '', total: 1 },
    ]);
    const before = await dry();
    expect(await dry()).toEqual(before);
    expect(before.some(row => row.table.startsWith('plan_catalog_'))).toBe(false);
    expect(before.every((row) => row.target === 0 && row.written === 0)).toBe(true);
    expect(before.find(({ table }) => table === 'plan_assets')?.source).toBe(2);

    const after = await write();
    expect((await auditPlanning(source.db, target.db)).reconciliation.every((row) => row.difference === 0)).toBe(true);
    expect(after.every((row) => row.source === row.matched && row.identical === row.source)).toBe(true);
    expect(after.reduce((sum, row) => sum + row.written, 0)).toBe(10);
    expect(await target.db.query('SELECT run_id::text FROM planning.base_sync_records')).toEqual([{ run_id: '9007199254740993' }]);
    const [attachment] = await target.db.query("SELECT size_bytes, sha256 FROM planning.plan_assets WHERE kind = 'attachment'");
    expect(attachment).toEqual({ size_bytes: 7, sha256: expect.stringMatching(/^[a-f0-9]{64}$/) });

    await target.db.query("UPDATE planning.plan_assets SET attachment_id = 42 WHERE kind = 'attachment'");
    expect((await write()).every((row) => row.written === 0)).toBe(true);
    expect(await target.db.query("SELECT attachment_id::text FROM planning.plan_assets WHERE kind = 'attachment'")).toEqual([{ attachment_id: '42' }]);
    expect((await dry()).every((row) => row.source === row.target && row.source === row.identical)).toBe(true);
    await expect(transferPlanning(source.db, source.db, { dryRun: true })).rejects.toThrow('DESTINATION_IS_LEGACY');
    await expect(applyPlanningSchema(source.db)).rejects.toThrow('separate target database');
  }, 30_000);

  it('rolls back if compatibility capture or import cannot complete', async () => {
    await source.db.query("UPDATE planning.planning_lines SET name = '变更后' WHERE line_id = 'P1'");
    await expect(transferPlanning(source.db, target.db, {
      dryRun: false, afterTransfer: async () => { throw new Error('synthetic upstream failure'); },
    })).rejects.toThrow('IMPORT_COMPATIBILITY');
    expect(await target.db.query("SELECT name FROM planning.planning_lines WHERE line_id = 'P1'")).toEqual([{ name: '测试产品线' }]);
  });

  it('writes only compact MCP compatibility data and keeps its own updates idempotent', async () => {
    await target.pg.exec(`
      ALTER TABLE planning.plan_architecture_versions ALTER COLUMN revision DROP DEFAULT,
        ALTER COLUMN ops DROP DEFAULT, ALTER COLUMN updated_at DROP DEFAULT;
      ALTER TABLE planning.plan_catalog_versions ALTER COLUMN revision DROP DEFAULT,
        ALTER COLUMN ops DROP DEFAULT, ALTER COLUMN updated_at DROP DEFAULT;
      ALTER TABLE planning.plan_assets ALTER COLUMN updated_at DROP DEFAULT;
    `);
    const snapshot = {
      lines: [{ lineId: 'P1' }], plans: [{ line_id: 'P1', scope: 'product_line' }],
      techTree: { domains: [], platforms: [] },
      architecture: { line1: [], line2: [], line3: [], line4: [], line5: [] },
      catalog: { statuses: ['在售'], lines: Object.fromEntries(['L1','L2','L3','L4','L5'].map((line) => [line, { products: [], families: [], series: [] }])) },
      market: [1, 2].map((level) => ({ level, data: { rows: [], units: {}, meta: {}, notice: '测试' } })),
    };
    await target.db.transaction((query) => importCompatibility(query, snapshot));
    const data = () => target.db.query("SELECT legacy_key, updated_at FROM planning.plan_assets WHERE kind = 'compatibility' ORDER BY legacy_key");
    const first = await data();
    await target.db.transaction((query) => importCompatibility(query, snapshot));
    expect(await data()).toEqual(first);
    expect(first).toHaveLength(2);
    expect(await target.db.query('SELECT product_line FROM planning.plan_catalog_versions')).toEqual([]);
    await target.db.transaction(query => importCompatibility(query, snapshot, true));
    expect(await target.db.query('SELECT product_line FROM planning.plan_catalog_versions')).toEqual([{ product_line: 'L1' }]);
    expect(await data()).toContainEqual(expect.objectContaining({ legacy_key: 'tech-tree' }));
    expect(await target.db.query("SELECT view FROM planning.plan_architecture_versions")).toEqual([{ view: 'line1' }]);
  });

  it('removes absent imported keys, reconciles both directions and preserves NocoBase associations', async () => {
    const run = (dryRun: boolean) => transferPlanning(source.db, target.db, { dryRun, batchSize: 1 });
    await run(false);
    await target.pg.exec(`
      INSERT INTO planning.plan_line_owners(product_line_id, union_id) VALUES ('L1', 'native-owner');
      UPDATE planning.plan_assets SET attachment_id = 42 WHERE kind = 'attachment';
      UPDATE planning.plan_working_versions SET workflow_execution_id = 51 WHERE kind = 'draft';
    `);
    await source.pg.exec(`
      DELETE FROM planning.plan_line_owners WHERE union_id = 'test-owner';
      DELETE FROM planning.plan_drafts WHERE id = 1;
      DELETE FROM planning.plan_uploads WHERE id = 1;
    `);
    const [dry, repeated] = [await run(true), await run(true)];
    expect(dry).toEqual(repeated);
    expect(dry.find(({ table }) => table === 'plan_line_owners')).toMatchObject({
      source: 1, target: 3, matched: 1, owned: 2, extra: 1, written: 0, deleted: 0,
    });
    const result = await run(false);
    expect(result.find(({ table }) => table === 'plan_line_owners')).toMatchObject({
      source: 1, target: 2, matched: 1, identical: 1, owned: 1, extra: 0, deleted: 1,
    });
    expect(result.find(({ table }) => table === 'plan_assets')).toMatchObject({ source: 1, owned: 1, extra: 0, retained: 1 });
    expect(result.find(({ table }) => table === 'plan_working_versions')).toMatchObject({ source: 1, owned: 1, extra: 0, retained: 1 });
    expect(await target.db.query("SELECT union_id FROM planning.plan_line_owners ORDER BY union_id")).toEqual([
      { union_id: 'native-owner' }, { union_id: 'other-owner' },
    ]);
    expect(await target.db.query("SELECT attachment_id::text FROM planning.plan_assets WHERE kind = 'attachment'")).toEqual([{ attachment_id: '42' }]);
    expect(await target.db.query("SELECT workflow_execution_id::text FROM planning.plan_working_versions WHERE kind = 'draft'")).toEqual([{ workflow_execution_id: '51' }]);
    expect((await run(false)).every((row) => row.written === 0 && row.deleted === 0 && row.retained === 0 && row.extra === 0)).toBe(true);
  });

  it('replaces an item at the same position and swaps retained items without changing their NocoBase IDs', async () => {
    const run = () => transferPlanning(source.db, target.db, { dryRun: false, batchSize: 1 });
    await source.db.query(`INSERT INTO planning.plan_items(record_id, kind, business_key, position, body, key_order)
      VALUES ('PLAN-P1', 'targets', 'old', 0, '{}', '[]'), ('PLAN-P1', 'targets', 'second', 1, '{}', '[]'),
        ('PLAN-P1', 'targets', 'third', 2, '{}', '[]')`);
    await run();
    const read = () => target.db.query<{ business_key: string; position: number; id: string }>(
      "SELECT business_key, position, _row_id::text AS id FROM planning.plan_items WHERE record_id = 'PLAN-P1' ORDER BY position",
    );
    const before = await read();
    await source.db.transaction(async (query) => {
      await query('SET CONSTRAINTS planning.plan_items_w1_2 DEFERRED');
      await query("DELETE FROM planning.plan_items WHERE business_key = 'old'");
      await query("UPDATE planning.plan_items SET position = 3 - position WHERE business_key IN ('second', 'third')");
      await query(`INSERT INTO planning.plan_items(record_id, kind, business_key, position, body, key_order)
        VALUES ('PLAN-P1', 'targets', 'replacement', 0, '{}', '[]')`);
    });
    expect((await run()).find(({ table }) => table === 'plan_items')).toMatchObject({
      source: 3, target: 3, owned: 3, matched: 3, identical: 3, extra: 0, deleted: 1, written: 3,
    });
    expect(await read()).toEqual([
      { business_key: 'replacement', position: 0, id: expect.any(String) },
      { ...before[2], position: 1 },
      { ...before[1], position: 2 },
    ]);
    expect((await run()).find(({ table }) => table === 'plan_items')).toMatchObject({ deleted: 0, written: 0 });
  });

  it('preserves a W2 fill-in and audit when the corresponding legacy table is imported again', async () => {
    const run = (dryRun: boolean) => transferPlanning(source.db, target.db, { dryRun });
    await source.pg.exec(`
      INSERT INTO planning.plan_sections
        (scope,section_number,title,kind,stage,group_name,position,guidance_markdown,status,source_type,source_path,source_hash)
      VALUES ('product_line','5.7','年度预算','table','draft','年度',1,'','待填','库内填写','fixture','fixture');
      INSERT INTO planning.plan_table_contents (line_id,scope,section_number,table_index,revision,rows)
      VALUES ('P1','product_line','5.7',0,1,'[{"key":"t0","cells":{"3":{"v":"100","src":"owner"}}}]');
    `);
    await run(false);
    await target.pg.exec(`
      UPDATE planning.plan_table_contents SET revision = 2, _migration_owned = false,
        rows = '[{"key":"t0","cells":{"3":{"v":"300","src":"owner"}}}]'
      WHERE line_id = 'P1' AND section_number = '5.7';
      INSERT INTO planning.plan_table_content_audit
        (line_id,scope,section_number,table_index,source,actor_name,operation,before_value,after_value,revision)
      VALUES ('P1','product_line','5.7',0,'owner','W2 editor','set_cells','{}','{}',2);
    `);
    for (const dryRun of [true, false, false]) {
      const report = (await run(dryRun)).find(({ table }) => table === 'plan_table_contents');
      expect(report).toMatchObject({ source: 1, matched: 1, identical: 0, owned: 0, retained: 1, written: 0 });
    }
    expect(await target.db.query("SELECT rows->0->'cells'->'3'->>'v' AS value FROM planning.plan_table_contents")).toEqual([{ value: '300' }]);
  });

  it('removes a replaced sync run and retains a revoked credential referenced by native audit logs', async () => {
    const run = () => transferPlanning(source.db, target.db, { dryRun: false });
    await source.db.query("INSERT INTO planning.plan_credentials (id, union_id, token_hash) VALUES ('credential-qa', 'test-owner', repeat('1', 64))");
    await run();
    await target.db.query(`INSERT INTO planning.plan_call_logs (credential_id, tool, status)
      VALUES ('credential-qa', 'rpc:ping', 'success')`);
    await source.pg.exec(`
      INSERT INTO planning.base_sync_runs (id, table_id, started_at, status) VALUES (15, 'source', now(), 'ok');
      UPDATE planning.base_sync_records SET run_id = 15 WHERE table_id = 'source';
      DELETE FROM planning.base_sync_runs WHERE id = 9007199254740993;
      DELETE FROM planning.plan_credentials WHERE id = 'credential-qa';
    `);
    const reports = await run();
    expect(reports.find(({ table }) => table === 'base_sync_runs')).toMatchObject({ source: 1, owned: 1, extra: 0, deleted: 1 });
    expect(reports.find(({ table }) => table === 'plan_credentials')).toMatchObject({ source: 0, owned: 0, extra: 0, retained: 1 });
    expect(await target.db.query('SELECT run_id::text FROM planning.base_sync_records')).toEqual([{ run_id: '15' }]);
    expect(await target.db.query(`SELECT log.credential_id, credential.revoked_at IS NOT NULL AS revoked
      FROM planning.plan_call_logs AS log JOIN planning.plan_credentials AS credential ON log.credential_id = credential.id`))
      .toEqual([{ credential_id: 'credential-qa', revoked: true }]);
  });
});

it('classifies a 2.2.58 import from its source snapshot before the first deletion and same-position replacement', async () => {
  const fixtures: PgFixture[] = [];
  const open = async () => {
    const fixture = await postgresFixture();
    fixtures.push(fixture);
    return fixture;
  };
  try {
    const previous = await open();
    const current = await open();
    const target = await open();
    await prepareLegacySchema(previous);
    await prepareLegacySchema(current);

    const imported = `
      INSERT INTO planning.plan_line_owners (product_line_id, union_id)
        VALUES ('L1', 'removed-owner'), ('L1', 'retained-owner');
      INSERT INTO planning.plan_items (record_id, business_key, kind, position, body, key_order)
        VALUES ('PLAN-L1', 'stale-item', 'targets', 0, '{}', '[]');
    `;
    await previous.pg.exec(imported);
    await target.pg.exec(`
      ALTER TABLE planning.plan_line_owners DROP COLUMN _migration_owned;
      ALTER TABLE planning.plan_items DROP COLUMN _migration_owned;
      ALTER TABLE planning.plan_items DROP CONSTRAINT plan_items_w1_2;
      CREATE UNIQUE INDEX plan_items_w1_2 ON planning.plan_items (record_id, kind, position);
      ${imported}
      INSERT INTO planning.plan_line_owners (product_line_id, union_id) VALUES ('L1', 'native-owner');
      INSERT INTO planning.plan_items (record_id, business_key, kind, position, body, key_order)
        VALUES ('PLAN-L1', 'native-item', 'targets', 4, '{}', '[]');
    `);
    await current.pg.exec(`
      INSERT INTO planning.plan_line_owners (product_line_id, union_id) VALUES ('L1', 'retained-owner');
      INSERT INTO planning.plan_items (record_id, business_key, kind, position, body, key_order)
        VALUES ('PLAN-L1', 'replacement-item', 'targets', 0, '{}', '[]');
    `);

    await applyPlanningSchema(target.db);
    const write = () => transferPlanning(current.db, target.db, { dryRun: false, batchSize: 1 });
    await expect(write()).rejects.toThrow('LEGACY_IMPORT_SNAPSHOT_REQUIRED');
    await expect(transferPlanning(current.db, target.db, { dryRun: true })).rejects.toThrow('LEGACY_IMPORT_SNAPSHOT_REQUIRED');
    const options = { legacyImport: previous.db, batchSize: 1 };
    const preview = await transferPlanning(current.db, target.db, { ...options, dryRun: true });
    expect(preview.find(({ table }) => table === 'plan_line_owners')).toMatchObject({
      target: 3, source: 1, owned: 2, extra: 1, legacyAdopted: 2, deleted: 0,
    });
    expect(preview.find(({ table }) => table === 'plan_items')).toMatchObject({ target: 2, source: 1, extra: 1, legacyAdopted: 1 });
    expect(await target.db.query('SELECT count(*)::int AS pending FROM planning.plan_items WHERE _migration_owned IS NULL')).toEqual([{ pending: 2 }]);

    await expect(transferPlanning(current.db, target.db, {
      ...options, dryRun: false, afterTransfer: async () => { throw new Error('compatibility write failed'); },
    })).rejects.toThrow('IMPORT_COMPATIBILITY');
    expect(await target.db.query('SELECT count(*)::int AS pending FROM planning.plan_items WHERE _migration_owned IS NULL')).toEqual([{ pending: 2 }]);

    const result = await transferPlanning(current.db, target.db, { ...options, dryRun: false });
    for (const name of ['plan_line_owners', 'plan_items']) {
      expect(result.find(({ table }) => table === name)).toMatchObject({ target: 2, source: 1, matched: 1, identical: 1, owned: 1, extra: 0, deleted: 1 });
    }
    expect(await target.db.query('SELECT union_id, _migration_owned FROM planning.plan_line_owners ORDER BY union_id')).toEqual([
      { union_id: 'native-owner', _migration_owned: false }, { union_id: 'retained-owner', _migration_owned: true },
    ]);
    expect(await target.db.query('SELECT business_key, position, _migration_owned FROM planning.plan_items ORDER BY position')).toEqual([
      { business_key: 'replacement-item', position: 0, _migration_owned: true },
      { business_key: 'native-item', position: 4, _migration_owned: false },
    ]);
    expect((await write()).every(({ written, deleted, extra, legacyAdopted }) => written === 0 && deleted === 0 && extra === 0 && legacyAdopted === 0)).toBe(true);
  } finally {
    await Promise.allSettled(fixtures.map((fixture) => fixture.close()));
  }
}, 60_000);
