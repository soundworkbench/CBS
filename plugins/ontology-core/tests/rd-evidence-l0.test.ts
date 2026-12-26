import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { ROLE } from '../src/roles';
import { RdReadonlyBridge } from '../src/server/rd-readonly-bridge';

async function withBridge(run: (db: DatabaseSync, bridge: RdReadonlyBridge) => Promise<void>) {
  const db = new DatabaseSync(':memory:');
  try {
    const bridge = new RdReadonlyBridge({
      getDialect: () => 'sqlite',
      transaction: vi.fn(),
      query: async (sql, options) => db.prepare(sql).all(options?.replacements as Record<string, string>),
    }, 'public');
    await run(db, bridge);
  } finally {
    db.close();
  }
}

const table = 'rd_plm_compliance_certs';
const reader = { id: 'reader-1', roles: [ROLE.reader] };

it('resolves the 14 physical evidence sources and leaves the three absent compatibility views closed', async () => {
  await withBridge(async (db, bridge) => {
    db.exec(`
      ATTACH DATABASE ':memory:' AS planning;
      CREATE TABLE rd_ipd_project_team_members (project_id TEXT, user_id TEXT);
      INSERT INTO rd_ipd_project_team_members VALUES ('MAT', 'reader-1');
    `);
    // Each physical row has a real lookup column and an extra column outside the projection.
    const sources = [
      ['rd_plm_parts', 'sap_code', ['sap_code', 'id']],
      ['rd_plm_bom_headers', 'material', ['material', 'sap_code']],
      ['rd_plm_bom_rows', 'child_material', ['child_material', 'sap_code']],
      ['rd_plm_files', 'sap_code', ['sap_code']],
      ['rd_plm_drawing_packages', 'product_code', ['product_code', 'model_code', 'sap_code']],
      ['rd_insights_issues', 'issue_code', ['issue_code', 'id']],
      ['rd_projects', 'work_item_id', ['work_item_id', 'project_code', 'id']],
      ['rd_plm_compliance_certs', 'material', ['material', 'sap_code']],
      ['ins_products', 'source_id', ['source_id', 'model_code', 'sap_code']],
      ['ins_companies', 'source_id', ['source_id', 'company_code']],
      ['ins_markets', 'source_id', ['source_id', 'market_code']],
      ['planning.planning_lines', 'line_id', ['line_id', 'line_code', 'id']],
      ['planning.plan_catalog_versions', '_row_id', ['_row_id', 'id']],
      ['planning.plan_architecture_versions', 'revision', ['revision', 'version_code']],
    ] as const;
    const absent = ['rd_product_tree_nodes', 'rd_plm_boms', 'rd_plm_vault_files'];
    expect(sources).toHaveLength(14);
    expect(new Set([...sources.map(([name]) => name), ...absent]).size).toBe(17);
    for (const [name, column, keys] of sources) {
      db.exec(`
        CREATE TABLE ${name} (${column} TEXT, payload_json TEXT, deleted_at TEXT);
        INSERT INTO ${name} VALUES ('MAT', 'hidden', NULL), ('MAT', 'deleted', '2026-01-01');
      `);
      const expected = name === table
        ? { material: 'MAT', effective_cert_no: null, cert_no_source: 'restricted' }
        : { [column]: 'MAT' };
      for (const key of keys) {
        const lookup = (value: string) => bridge.lookup({ table: name, key, value }, reader);
        await expect(lookup('MAT'), name + '.' + key).resolves.toEqual([expected]);
        await expect(lookup('missing')).resolves.toEqual([]);
      }
      await expect(bridge.lookup({ table: name, key: 'payload_json', value: 'hidden' }, reader))
        .rejects.toMatchObject({ status: 400 });
    }
    // A fallback to existing PLM data would produce a match for each absent view.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (const name of absent) {
        const rows = await bridge.lookup({ table: name, key: 'sap_code', value: 'MAT' }, reader);
        expect(rows).toEqual([]);
        expect(rows.truncated).toBe(false);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('no visible columns'), { table: name });
      }
    } finally {
      warn.mockRestore();
    }
    await expect(bridge.lookup({ table: 'rd_ipd_project_team_members', key: 'project_id', value: 'MAT' }, reader))
      .rejects.toMatchObject({ status: 400 });
  });
});

it('matches PLM display numbers by material and id without exposing upstream metadata or merging sources', async () => {
  await withBridge(async (db, bridge) => {
    db.exec(`
      CREATE TABLE rd_plm_compliance_certs (
        id INTEGER PRIMARY KEY, material TEXT, cert_no TEXT UNIQUE, external_cert_no TEXT,
        external_table_id TEXT, external_record_id TEXT, attachments_json TEXT, supplier_or_client TEXT
      );
      INSERT INTO rd_plm_compliance_certs VALUES
        (1, 'MAT-1', 'MAN-1', NULL, NULL, NULL, NULL, NULL),
        (2, 'MAT-1', NULL, 'EXT-2', 'source-a', 'row-a', '[]', 'vendor-a'),
        (3, 'MAT-1', NULL, NULL, 'source-a', 'row-b', '[]', 'vendor-b');
    `);
    const byMaterial = () => bridge.lookup({ table, key: 'sap_code', value: 'MAT-1' });
    const byId = (id: number) => bridge.lookup({ table, key: 'id', value: String(id) });
    const rows = await byMaterial();
    expect(rows.map(row => row.effective_cert_no)).toEqual(['MAN-1', 'EXT-2', null]);
    expect(rows).toEqual([
      { id: 1, material: 'MAT-1', cert_no: 'MAN-1', effective_cert_no: 'MAN-1', cert_no_source: 'manual' },
      { id: 2, material: 'MAT-1', cert_no: null, effective_cert_no: 'EXT-2', cert_no_source: 'external' },
      { id: 3, material: 'MAT-1', cert_no: null, effective_cert_no: null, cert_no_source: 'unnumbered' },
    ]);
    for (const id of [1, 2, 3]) await expect(byId(id)).resolves.toEqual([rows[id - 1]]);

    db.exec(`
      INSERT INTO rd_plm_compliance_certs (id, material, cert_no, external_cert_no, external_table_id) VALUES
        (4, 'MAT-1', NULL, 'EXT-2', 'source-b'),
        (5, 'MAT-1', NULL, 'MAN-1', 'source-b'),
        (6, 'MAT-2', 'OLD-6', 'EXT-6', 'source-b');
    `);
    expect((await byMaterial()).map(row => [row.id, row.effective_cert_no, row.cert_no_source])).toEqual([
      [1, 'MAN-1', 'manual'], [2, 'EXT-2', 'external'], [3, null, 'unnumbered'],
      [4, 'EXT-2', 'external'], [5, 'MAN-1', 'external'],
    ]);
    await expect(byId(6)).resolves.toEqual([
      { id: 6, material: 'MAT-2', cert_no: 'OLD-6', effective_cert_no: 'EXT-6', cert_no_source: 'external' },
    ]);
  });
});

it('keeps material, sap_code and id aligned across certificate sync replays without returning originals', async () => {
  await withBridge(async (db, bridge) => {
    db.exec(`
      CREATE TABLE rd_plm_compliance_certs (
        id INTEGER PRIMARY KEY, material TEXT, cert_no TEXT UNIQUE, external_cert_no TEXT,
        source_system TEXT, external_table_id TEXT, external_record_id TEXT,
        external_url TEXT DEFAULT 'hidden-link', attachments_json TEXT DEFAULT '["hidden-attachment"]',
        supplier_or_client TEXT DEFAULT 'hidden-vendor', file_id TEXT DEFAULT 'hidden-file',
        report_name TEXT DEFAULT 'hidden-report', note TEXT DEFAULT 'hidden-note',
        UNIQUE (source_system, external_table_id, external_record_id)
      );
      INSERT INTO rd_plm_compliance_certs (id, material, cert_no) VALUES
        (11, 'MAT-1', 'MAN-1'), (12, 'MAT-2', 'OTHER');
    `);
    // Replay the same source identities, including a reused record ID in another table.
    const replay = db.prepare(`
      INSERT INTO rd_plm_compliance_certs
        (material, external_cert_no, source_system, external_table_id, external_record_id)
      VALUES ('MAT-1', ?, 'mirror', 'source-a', 'row-1'),
             ('MAT-1', NULL, 'mirror', 'source-a', 'row-2'),
             ('MAT-1', 'EXT-2', 'mirror', 'source-b', 'row-1'),
             ('MAT-1', 'MAN-1', 'mirror', 'source-b', 'row-2')
      ON CONFLICT (source_system, external_table_id, external_record_id)
      DO UPDATE SET external_cert_no = excluded.external_cert_no
    `);
    const read = (key: string, value: string) => bridge.lookup({ table, key, value }, reader);
    for (const number of ['EXT-2', 'EXT-2', 'EXT-2-revised']) {
      replay.run(number);
      const expected = [
        { id: 11, material: 'MAT-1', cert_no: 'MAN-1', effective_cert_no: 'MAN-1', cert_no_source: 'manual' },
        { id: 13, material: 'MAT-1', cert_no: null, effective_cert_no: number, cert_no_source: 'external' },
        { id: 14, material: 'MAT-1', cert_no: null, effective_cert_no: null, cert_no_source: 'unnumbered' },
        { id: 15, material: 'MAT-1', cert_no: null, effective_cert_no: 'EXT-2', cert_no_source: 'external' },
        { id: 16, material: 'MAT-1', cert_no: null, effective_cert_no: 'MAN-1', cert_no_source: 'external' },
      ];
      for (const key of ['material', 'sap_code']) {
        await expect(read(key, 'MAT-1')).resolves.toEqual(expected);
      }
      for (const row of expected) await expect(read('id', String(row.id))).resolves.toEqual([row]);
    }
    for (const key of ['source_system', 'external_table_id', 'external_cert_no', 'external_record_id',
      'external_url', 'attachments_json', 'file_id', 'supplier_or_client', 'report_name', 'note']) {
      await expect(read(key, 'row-1')).rejects.toMatchObject({ status: 400 });
    }
  });
});

it('preserves legacy manual numbers and flags inconclusive nulls in a restricted projection', async () => {
  await withBridge(async (db, bridge) => {
    db.exec(`
      CREATE VIEW rd_plm_compliance_certs AS
        SELECT 1 AS id, 'MAT-1' AS sap_code, 'MAN-1' AS cert_no
        UNION ALL SELECT 2, 'MAT-1', NULL;
    `);
    await expect(bridge.lookup({ table, key: 'sap_code', value: 'MAT-1' })).resolves.toMatchObject([
      { id: 1, cert_no: 'MAN-1', effective_cert_no: 'MAN-1', cert_no_source: 'manual' },
      { id: 2, cert_no: null, effective_cert_no: null, cert_no_source: 'restricted' },
    ]);
  });
});

it('signals BOM truncation in JSON only when a further matching row exists', async () => {
  await withBridge(async (db, bridge) => {
    db.exec(`
      CREATE TABLE rd_plm_bom_rows (id INTEGER PRIMARY KEY, parent_material TEXT, child_material TEXT);
      WITH RECURSIVE ids(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM ids WHERE n < 100)
      INSERT INTO rd_plm_bom_rows SELECT n, 'MAT-1', 'PART-' || n FROM ids;
    `);
    const lookup = () => bridge.lookup({ table: 'rd_plm_bom_rows', key: 'sap_code', value: 'MAT-1' });
    const complete = await lookup();
    expect(complete).toHaveLength(100);
    expect(complete.some(row => row.truncated)).toBe(false);

    db.exec("INSERT INTO rd_plm_bom_rows VALUES (101, 'MAT-1', 'PART-101')");
    const partial = JSON.parse(JSON.stringify(await lookup()));
    expect(partial).toEqual(complete.map(row => ({ ...row, truncated: true, limit: 100 })));
  });
});
