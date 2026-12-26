import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { DESIGN_SYSTEM_VIEWER, ROLE } from '../src/roles';
import { PluginOntologyCoreServer, RESOURCE, type HostApp } from '../src/server/plugin';
import { RdReadonlyBridge } from '../src/server/rd-readonly-bridge';
import type { HostDatabase } from '../src/server/store';

vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const reader = { id: 'reader-1', roles: [ROLE.reader] };
const admin = { id: 'admin-1', roles: [ROLE.admin] };
const projects = `
  CREATE TABLE rd_projects (id INTEGER PRIMARY KEY, work_item_id TEXT UNIQUE, name TEXT, deleted_at TEXT);
  INSERT INTO rd_projects VALUES
    (1, 'A', 'Alpha', NULL), (2, 'B', 'Beta', NULL), (3, 'C', 'Deleted', '2026-01-01');
`;
const membership = `
  CREATE TABLE rd_ipd_project_team_members (project_id TEXT, user_id TEXT, role_key TEXT);
  INSERT INTO rd_ipd_project_team_members VALUES
    ('A', 'reader-1', 'owner'), ('A', 'reader-1', 'qa'), ('B', 'reader-2', 'owner'),
    ('C', 'reader-1', 'owner'), ('2', 'reader-1', 'qa');
`;

function sqlite(db: DatabaseSync): HostDatabase['sequelize'] {
  return {
    getDialect: () => 'sqlite',
    transaction: vi.fn(),
    query: async (sql, options) => db.prepare(sql).all(options?.replacements as Record<string, string>),
  };
}

async function withBridge(run: (db: DatabaseSync, bridge: RdReadonlyBridge) => Promise<void>) {
  const db = new DatabaseSync(':memory:');
  try {
    await run(db, new RdReadonlyBridge(sqlite(db), 'public'));
  } finally {
    db.close();
  }
}

type EvidenceRequest = { table: string; key: string; value: string };
type GetEvidence = (values: EvidenceRequest, role?: string, userId?: string) => Promise<unknown>;

async function withEvidenceAction(run: (db: DatabaseSync, getRdEvidence: GetEvidence) => Promise<void>) {
  const db = new DatabaseSync(':memory:');
  const plugin = new PluginOntologyCoreServer();
  const define = vi.fn<HostApp['resourceManager']['define']>();
  const grants = new Map([
    [reader.id, [ROLE.reader, ROLE.admin, DESIGN_SYSTEM_VIEWER]],
    ['reader-2', [ROLE.reader]],
  ]);
  const find = vi.fn(async ({ filter }: { filter: { userId: string } }) =>
    (grants.get(filter.userId) ?? []).map(roleName => ({ roleName })));
  Object.assign(plugin, {
    app: { resourceManager: { define, use: vi.fn() }, acl: { allow: vi.fn() } },
    db: {
      collection: () => ({ model: { addHook: vi.fn() } }),
      getRepository: () => ({ find }),
      sequelize: sqlite(db),
    },
  });
  try {
    db.exec(projects + membership);
    await plugin.load();
    const action = define.mock.calls[0]![0].actions.getRdEvidence!;
    await run(db, async (values, currentRole = ROLE.reader, id = reader.id) => {
      const ctx = {
        request: { method: 'POST' }, state: { currentUser: { id }, currentRole },
        action: { resourceName: RESOURCE, actionName: 'getRdEvidence', params: { values } },
        body: undefined as unknown, set: vi.fn(),
        throw(status: number, message: string): never { throw Object.assign(new Error(message), { status }); },
      };
      await action(ctx, async () => undefined);
      expect(ctx.set).toHaveBeenCalledWith('Cache-Control', 'no-store');
      return JSON.parse(JSON.stringify(ctx.body));
    });
  } finally {
    await plugin.disable();
    db.close();
  }
}

it('passes the active host identity through getRdEvidence and rechecks live team membership', async () => {
  await withEvidenceAction(async (db, getRdEvidence) => {
    db.exec(`
      ALTER TABLE rd_ipd_project_team_members ADD COLUMN revoked_at TEXT;
      ALTER TABLE rd_ipd_project_team_members ADD COLUMN deleted_at TEXT;
      CREATE TABLE rd_plm_files (file_id TEXT, project_work_item_id TEXT, storage_key TEXT);
      INSERT INTO rd_plm_files VALUES ('F', 'A', 'hidden'), ('G', 'B', 'hidden'), ('H', 'C', 'hidden');
    `);
    const project = (value: string) => ({ table: 'rd_projects', key: 'work_item_id', value });
    const file = (value: string) => ({ table: 'rd_plm_files', key: 'file_id', value });
    const empty = { data: [], meta: { truncated: false } };
    const alpha = { data: [{ id: 1, work_item_id: 'A', name: 'Alpha' }], meta: { truncated: false } };
    await expect(getRdEvidence(project('A'))).resolves.toEqual(alpha);
    await expect(getRdEvidence(file('F'))).resolves.toEqual({ data: [{ file_id: 'F' }], meta: { truncated: false } });
    for (const input of [project('B'), project('C'), file('G'), file('H')]) {
      await expect(getRdEvidence(input)).resolves.toEqual(empty);
    }
    await expect(getRdEvidence(project('B'), ROLE.reader, 'reader-2')).resolves.toEqual({
      data: [{ id: 2, work_item_id: 'B', name: 'Beta' }], meta: { truncated: false },
    });
    await expect(getRdEvidence(project('A'), ROLE.reader, 'reader-2')).resolves.toEqual(empty);
    await expect(getRdEvidence(project('A'), DESIGN_SYSTEM_VIEWER)).rejects.toMatchObject({ status: 403 });
    await expect(getRdEvidence(project('B'), ROLE.admin, 'reader-2')).rejects.toMatchObject({ status: 403 });
    const forged = { ...project('B'), actor: admin };
    await expect(getRdEvidence(forged)).rejects.toMatchObject({ status: 400 });

    db.exec("UPDATE rd_ipd_project_team_members SET revoked_at = '2026-01-02' WHERE project_id = 'A' AND role_key = 'owner'");
    await expect(getRdEvidence(project('A'))).resolves.toEqual(alpha);
    db.exec("UPDATE rd_ipd_project_team_members SET deleted_at = '2026-01-03' WHERE project_id = 'A' AND role_key = 'qa'");
    await expect(getRdEvidence(project('A'))).resolves.toEqual(empty);
    await expect(getRdEvidence(file('F'))).resolves.toEqual(empty);
  });
});

it('serializes explicit getRdEvidence meta and row flags at 0, 100 and 101 visible BOM matches', async () => {
  await withEvidenceAction(async (db, getRdEvidence) => {
    db.exec(`
      CREATE TABLE rd_plm_bom_rows (id INTEGER PRIMARY KEY, bom_key TEXT, feishu_proj_id TEXT);
      INSERT INTO rd_plm_bom_rows VALUES (1, 'BOM', 'B'), (2, 'BOM', 'C');
    `);
    const read = () => getRdEvidence({ table: 'rd_plm_bom_rows', key: 'bom_key', value: 'BOM' });
    await expect(read()).resolves.toEqual({ data: [], meta: { truncated: false } });
    db.exec(`
      WITH RECURSIVE ids(n) AS (SELECT 3 UNION ALL SELECT n + 1 FROM ids WHERE n < 102)
      INSERT INTO rd_plm_bom_rows SELECT n, 'BOM', 'A' FROM ids;
    `);
    const data = Array.from({ length: 100 }, (_, i) => ({ id: i + 3, bom_key: 'BOM' }));
    await expect(read()).resolves.toEqual({ data, meta: { truncated: false } });
    db.exec("INSERT INTO rd_plm_bom_rows VALUES (103, 'BOM', 'A')");
    await expect(read()).resolves.toEqual({
      data: data.map(row => ({ ...row, truncated: true, limit: 100 })), meta: { truncated: true },
    });
  });
});

it('checks live IPD team grants by work item on every project and child lookup', async () => {
  await withBridge(async (db, bridge) => {
    db.exec(projects + membership + `
      CREATE TABLE rd_plm_bom_rows (id INTEGER PRIMARY KEY, parent_material TEXT, child_material TEXT, feishu_proj_id TEXT);
      INSERT INTO rd_plm_bom_rows VALUES
        (1, 'MAT', 'Part-A', 'A'), (2, 'Other', 'MAT', 'B'), (3, 'MAT', 'Part-C', 'C'),
        (4, 'MAT', 'Master', ''), (5, 'MAT', 'Orphan', 'X');
      CREATE TABLE rd_plm_files (file_id TEXT, project_work_item_id TEXT);
      INSERT INTO rd_plm_files VALUES ('F', 'A'), ('G', 'B');
    `);
    const project = (key: string, value: string) => bridge.lookup({ table: 'rd_projects', key, value }, reader);
    const bom = () => bridge.lookup({ table: 'rd_plm_bom_rows', key: 'sap_code', value: 'MAT' }, reader);
    const file = (value: string) => bridge.lookup({ table: 'rd_plm_files', key: 'file_id', value }, reader);
    const alpha = [{ id: 1, work_item_id: 'A', name: 'Alpha' }];
    await expect(project('project_code', 'A')).resolves.toEqual(alpha);
    await expect(project('work_item_id', 'A')).resolves.toEqual(alpha);
    await expect(project('id', '1')).resolves.toEqual(alpha);
    await expect(project('project_code', 'B')).resolves.toEqual([]);
    await expect(project('id', '2')).resolves.toEqual([]);
    await expect(project('id', '3')).resolves.toEqual([]);
    await expect(project('work_item_id', 'C')).resolves.toEqual([]);
    await expect(bridge.lookup({ table: 'rd_projects', key: 'id', value: '1' })).resolves.toEqual([]);
    await expect(file('F')).resolves.toEqual([{ file_id: 'F' }]);
    await expect(file('G')).resolves.toEqual([]);
    expect((await bom()).map(row => row.id)).toEqual([1, 4]);

    db.exec("DELETE FROM rd_ipd_project_team_members WHERE project_id = 'A'");
    await expect(project('id', '1')).resolves.toEqual([]);
    await expect(file('F')).resolves.toEqual([]);
    expect((await bom()).map(row => row.id)).toEqual([4]);
  });
});

it('fails closed without membership and audits the explicit administrator exception without returning deleted projects', async () => {
  await withBridge(async (db, bridge) => {
    db.exec(projects);
    const input = { table: 'rd_projects', key: 'work_item_id', value: 'A' };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await expect(bridge.lookup(input, reader)).resolves.toEqual([]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('membership unavailable'), { table: input.table });
      await expect(bridge.lookup(input, admin)).resolves.toMatchObject([{ id: 1 }]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('scope exception'), { table: input.table, role: ROLE.admin });
      await expect(bridge.lookup({ ...input, value: 'C' }, admin)).resolves.toEqual([]);
      await expect(bridge.lookup(input, { ...reader, roles: [ROLE.admin, DESIGN_SYSTEM_VIEWER] }))
        .rejects.toMatchObject({ status: 403 });
      await expect(bridge.lookup({ ...input, actor: admin }, reader)).rejects.toMatchObject({ status: 400 });
    } finally {
      warn.mockRestore();
    }
  });
});

it('counts only visible rows when signalling truncation and keeps the JSON array contract', async () => {
  await withBridge(async (db, bridge) => {
    db.exec(projects + membership + `
      CREATE TABLE rd_plm_bom_rows (id INTEGER PRIMARY KEY, bom_key TEXT, feishu_proj_id TEXT);
      WITH RECURSIVE ids(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM ids WHERE n < 101)
      INSERT INTO rd_plm_bom_rows SELECT n, 'BOM', CASE WHEN n = 1 THEN 'B' ELSE 'A' END FROM ids;
    `);
    const lookup = () => bridge.lookup({ table: 'rd_plm_bom_rows', key: 'bom_key', value: 'BOM' }, reader);
    const complete = await lookup();
    expect(complete).toHaveLength(100);
    expect(complete.truncated).toBe(false);
    expect(complete[0]?.id).toBe(2);
    db.exec("INSERT INTO rd_plm_bom_rows VALUES (102, 'BOM', 'A')");
    const partial = await lookup();
    expect(partial.truncated).toBe(true);
    expect(JSON.parse(JSON.stringify(partial))).toEqual(complete.map(row => ({ ...row, truncated: true, limit: 100 })));
  });
});

it('uses physical PLM keys, limits projections and distinguishes an invalid mapping from a miss', async () => {
  await withBridge(async (db, bridge) => {
    db.exec(`
      CREATE TABLE rd_plm_parts (sap_code TEXT PRIMARY KEY, name TEXT, unit_cost INTEGER);
      INSERT INTO rd_plm_parts VALUES ('MAT', 'Motor', 42);
      CREATE TABLE rd_plm_bom_headers (bom_key TEXT PRIMARY KEY, material TEXT, bom_no TEXT, bom_usage TEXT, bom_version_status TEXT);
      INSERT INTO rd_plm_bom_headers VALUES ('BOM', 'MAT', 'N1', '1', 'current');
      CREATE TABLE rd_plm_files (file_id TEXT PRIMARY KEY, sap_code TEXT, file_category TEXT, version TEXT, lifecycle TEXT, storage_key TEXT);
      INSERT INTO rd_plm_files VALUES ('F', 'MAT', 'CAD', 'V1', 'released', 'hidden');
      CREATE TABLE rd_plm_drawing_packages (package_code TEXT PRIMARY KEY, product_code TEXT, package_name TEXT, version TEXT);
      INSERT INTO rd_plm_drawing_packages VALUES ('PKG', 'P', 'Assembly', 'V2');
      CREATE TABLE rd_insights_issues (issue_code TEXT, model_code TEXT, severity TEXT, description TEXT);
      INSERT INTO rd_insights_issues VALUES ('I', 'M', 'P1', 'hidden');
    `);
    const read = (table: string, key: string, value: string) => bridge.lookup({ table, key, value }, reader);
    await expect(read('rd_plm_parts', 'sap_code', 'MAT')).resolves.toEqual([{ sap_code: 'MAT', name: 'Motor' }]);
    const header = [{ bom_key: 'BOM', material: 'MAT', bom_no: 'N1', bom_usage: '1', bom_version_status: 'current' }];
    await expect(read('rd_plm_bom_headers', 'sap_code', 'MAT')).resolves.toEqual(header);
    await expect(read('rd_plm_bom_headers', 'bom_key', 'BOM')).resolves.toEqual(header);
    await expect(read('rd_plm_files', 'file_id', 'F')).resolves.toEqual([
      { file_id: 'F', sap_code: 'MAT', file_category: 'CAD', version: 'V1', lifecycle: 'released' },
    ]);
    await expect(read('rd_plm_files', 'id', 'F')).resolves.toHaveLength(1);
    await expect(read('rd_plm_drawing_packages', 'sap_code', 'P')).resolves.toEqual([
      { package_code: 'PKG', product_code: 'P', package_name: 'Assembly', version: 'V2' },
    ]);
    await expect(read('rd_plm_drawing_packages', 'package_code', 'PKG')).resolves.toHaveLength(1);
    await expect(read('rd_insights_issues', 'model_code', 'M')).resolves.toEqual([
      { issue_code: 'I', model_code: 'M', severity: 'P1' },
    ]);
    await expect(read('rd_plm_files', 'file_id', 'missing')).resolves.toEqual([]);
    await expect(read('rd_plm_files', 'storage_key', 'hidden')).rejects.toMatchObject({ status: 400 });
    await expect(read('rd_plm_files', 'drawing_package_id', 'PKG')).rejects.toThrow('No matching evidence column');
    await expect(read('rd_plm_files', 'company_code', 'x')).rejects.toMatchObject({ status: 400 });
  });
});

it('keeps optional legacy views restricted to their own identifiers and safe display columns', async () => {
  await withBridge(async (db, bridge) => {
    db.exec(`
      CREATE VIEW rd_product_tree_nodes AS SELECT 'N' AS node_key, 'MAT' AS sap_code, 'Node' AS name;
      CREATE VIEW rd_plm_boms AS SELECT 'B' AS bom_key, 'MAT' AS parent_material, 'Plant' AS plant;
      CREATE VIEW rd_plm_vault_files AS SELECT 1 AS id, 'MAT' AS material, 'A' AS rev, 'hidden' AS storage_key;
    `);
    const lookup = (table: string) => bridge.lookup({ table, key: 'sap_code', value: 'MAT' }, reader);
    await expect(lookup('rd_product_tree_nodes')).resolves.toEqual([{ node_key: 'N', sap_code: 'MAT', name: 'Node' }]);
    await expect(lookup('rd_plm_boms')).resolves.toEqual([{ bom_key: 'B', parent_material: 'MAT', plant: 'Plant' }]);
    await expect(lookup('rd_plm_vault_files')).resolves.toEqual([{ id: 1, material: 'MAT', rev: 'A' }]);
  });
});

it('maps mirror identities and planning composite keys without projecting payloads or change sets', async () => {
  await withBridge(async (db, bridge) => {
    for (const [table, alias] of [
      ['ins_products', 'model_code'], ['ins_companies', 'company_code'], ['ins_markets', 'market_code'],
    ] as const) {
      db.exec(`
        CREATE TABLE ${table} (id INTEGER PRIMARY KEY, section TEXT, source_id TEXT, deleted BOOLEAN, payload_json TEXT);
        INSERT INTO ${table} VALUES (1, 'section', 'S', FALSE, 'hidden'), (2, 'other', 'S', TRUE, 'hidden');
      `);
      for (const key of [alias, 'source_id']) {
        await expect(bridge.lookup({ table, key, value: 'S' }, reader)).resolves.toEqual([
          { id: 1, section: 'section', source_id: 'S' },
        ]);
      }
    }
    db.exec(`
      ATTACH DATABASE ':memory:' AS planning;
      CREATE TABLE planning.planning_lines (line_id TEXT PRIMARY KEY, name TEXT, status TEXT);
      INSERT INTO planning.planning_lines VALUES ('L', 'Line', 'active');
      CREATE TABLE planning.plan_catalog_versions (_row_id INTEGER PRIMARY KEY, line_id TEXT, product_line TEXT, revision INTEGER, ops TEXT);
      INSERT INTO planning.plan_catalog_versions VALUES (9, 'L', 'Product', 3, 'hidden');
      CREATE TABLE planning.plan_architecture_versions (_row_id INTEGER PRIMARY KEY, line_id TEXT, view TEXT, revision INTEGER, baseline TEXT);
      INSERT INTO planning.plan_architecture_versions VALUES (10, 'L', 'Design', 4, 'hidden');
    `);
    await expect(bridge.lookup({ table: 'planning.planning_lines', key: 'line_code', value: 'L' }, reader))
      .resolves.toEqual([{ line_id: 'L', name: 'Line', status: 'active' }]);
    await expect(bridge.lookup({ table: 'planning.plan_catalog_versions', key: 'version_code', value: '3' }, reader))
      .resolves.toEqual([{ _row_id: 9, line_id: 'L', product_line: 'Product', revision: 3 }]);
    await expect(bridge.lookup({ table: 'planning.plan_architecture_versions', key: 'id', value: '10' }, reader))
      .resolves.toEqual([{ _row_id: 10, line_id: 'L', view: 'Design', revision: 4 }]);
  });
});
