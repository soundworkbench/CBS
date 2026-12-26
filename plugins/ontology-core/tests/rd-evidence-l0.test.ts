import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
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
