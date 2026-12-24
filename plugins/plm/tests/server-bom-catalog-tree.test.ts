import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ActionContext, ActionHandler } from '@nocobase/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPlmCoreActions } from '../src/server/plugin-plm-actions';
import { LOGGED_IN_ACTIONS, PUBLIC_CALLBACK_ACTIONS, TOKEN_OR_ROLE_ACTIONS } from '../src/server/plugin-access';
import { plmBomCatalogTree as tree } from '../src/server/plm/bom-catalog-service';
import { CACHED_READ_ACTION_SPECS, isReadOnlyAction, RdReadCache } from '../src/server/read-cache';
import { SnapshotCache } from '../src/server/snapshot-cache';

vi.mock('@nocobase/database', () => ({ defineCollection: (definition: unknown) => definition }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const pg = new PGlite();
const select = vi.fn(async (sql: string, { bind }: { bind: unknown[] }) => [(await pg.query(sql, bind)).rows]);
const db = {
  sequelize: { query: select, getDialect: () => 'postgres' },
  getCollection(name: string) {
    if (name === 'rolesUsers') return { model: {
      findAll: async ({ where }: { where: { userId: string } }) =>
        [{ roleName: where.userId === 'reader' ? 'pmo' : 'rd_viewer' }],
    } };
  },
} as unknown as Database;
const actionName = 'plmBomCatalogTree';
const action = createPlmCoreActions(db)[actionName];

async function invoke(handler: ActionHandler, id: string, role = 'pmo', method = 'GET',
  query: Record<string, string | string[]> = {}) {
  const ctx = {
    state: { currentUser: id ? { id, roles: [role] } : undefined, currentRole: role || undefined },
    action: { params: {} }, request: { method, query }, db,
  } as unknown as ActionContext;
  await handler(ctx, async () => {});
  return ctx;
}

beforeAll(async () => {
  await pg.exec(`
    CREATE TABLE rd_plm_parts (sap_code text PRIMARY KEY, name text, product_type text, product_group text);
    CREATE TABLE rd_plm_bom_headers (
      bom_key text PRIMARY KEY, material text, material_name text, product_type text, plant text, bom_no text,
      bom_version_status text, item_count int, data_source text
    );
    CREATE TABLE rd_plm_draft_boms (
      id bigint PRIMARY KEY, draft_code text, planning_model_code text, product_name text, version text,
      status text, owner_name text, notes text, frozen_snapshot_json jsonb
    );
    CREATE TABLE rd_plm_draft_bom_rows (draft_bom_id bigint, sort_order int);
    CREATE INDEX draft_lines ON rd_plm_draft_bom_rows(draft_bom_id, sort_order);
    INSERT INTO rd_plm_parts VALUES ('A12', 'Alpha', '9001', 'EL'), ('B23', 'Board', '9003', 'DA-X');
    INSERT INTO rd_plm_bom_headers VALUES
      ('K1','A12','Alpha 主机','9001','F01','R1','Active',8,'sap_live'),
      ('K2','A12','Alpha 主机','9001','F02','R2','Active',5,'sap_live'),
      ('K3','B23',NULL,NULL,'F02','R3','Active',1,NULL),
      ('K4','C34','模块%_X','9006','F03','R4','Active',4,'sap_live'),
      ('K5','D45','工装','9004','F04','R5','Active',2,'sap_live'),
      ('K6','E56','组件',NULL,'F05','R6','Active',3,'sap_live'),
      ('TEST','A12','Alpha 样机','9001','F02','R2','Active',3,'seed');
    INSERT INTO rd_plm_bom_headers
      SELECT 'K-' || n, 'Z' || lpad(n::text,4,'0'), '系列组件', '9001','F07','B','Active',1,'sap_live'
      FROM generate_series(1,5700) n;
    INSERT INTO rd_plm_draft_boms VALUES
      (7,'DBOM-A','MX4','Alpha 原型','EVT-1','draft','private-owner','private-note','{"hidden":true}'),
      (8,'DBOM-B',NULL,'样机','DVT-2','frozen',NULL,NULL,NULL);
    INSERT INTO rd_plm_draft_bom_rows VALUES (7,1),(7,2);
    SET default_transaction_read_only = on;
  `);
});
afterAll(async () => { await pg.close(); });

describe('GET plmBomCatalogTree', () => {
  it('requires a verified active BOM role and keeps the endpoint read-only', async () => {
    expect(LOGGED_IN_ACTIONS).toContain(actionName);
    expect([...PUBLIC_CALLBACK_ACTIONS, ...TOKEN_OR_ROLE_ACTIONS]).not.toContain(actionName);
    expect(isReadOnlyAction(actionName)).toBe(true);
    expect(new SnapshotCache().guard(actionName, action)).toBe(action);
    expect(CACHED_READ_ACTION_SPECS[actionName].namespaces).toEqual(['plm']);
    const before = select.mock.calls.length;
    expect((await invoke(action, '')).status).toBe(401);
    expect((await invoke(action, 'guest')).status).toBe(401);
    expect((await invoke(action, 'viewer', 'rd_viewer')).status).toBe(403);
    expect((await invoke(action, 'viewer', 'admin')).status).toBe(403);
    expect((await invoke(action, 'reader', 'pmo', 'POST')).status).toBe(405);
    expect(select).toHaveBeenCalledTimes(before);
    const response = await invoke(action, 'reader', 'pmo', 'GET', { groupKey: 'finished', pageSize: '1' });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ data: { total: 5702, pageSize: 1 } });
  });

  it('aggregates all families and line nodes in one read, without seed or draft leakage', async () => {
    const before = select.mock.calls.length;
    const result = await tree(db);
    expect(select).toHaveBeenCalledTimes(before + 1);
    expect(result).toMatchObject({ page: 1, pageSize: 50, total: 5706 });
    expect(result.items).toHaveLength(50);
    expect(result.items[0]).toEqual({
      bomKey: 'K1', productId: 'K1', productName: 'Alpha 主机', sapCode: 'A12', productType: '9001',
      plant: 'F01', baseRev: 'R1', lineCount: 8, dataSource: 'sap_live', isDraft: false,
      draftBomId: null, draftStatus: null,
    });
    expect(result.treeCounts).toMatchObject({
      all: 5706, finished: 5702, pcba_semi: 2, drafts: 2, '9001': 5702, '9003': 1, '9006': 1,
      '9004': 1, other: 1, 'line:9001:L1': 2, 'line:9003:L4': 1, 'line:9001:unknown': 5700,
    });
    expect(result.shortcuts.map(s => [s.key, s.count])).toEqual([
      ['all', 5706], ['drafts', 2],
    ]);
    expect(result.groups.map(g => g.id)).toEqual(['9001', '9003', '9006', '9004', 'other']);
    const nodes = [...result.shortcuts, ...result.groups, ...result.groups.flatMap(g => g.children ?? [])];
    expect(new Set(nodes.map(n => n.id)).size).toBe(nodes.length);
    for (const node of nodes) {
      expect(node.hitCount).toBe(node.count);
      expect(result.treeCounts[node.id]).toBe(node.count);
    }
    expect((await tree(db, { groupKey: 'line:9001:L1' })).items.map(i => i.bomKey)).toEqual(['K1', 'K2']);
    expect((await tree(db, { groupKey: 'pcba_semi' })).items.map(i => i.bomKey)).toEqual(['K3', 'K4']);
  });

  it('matches every literal term across fields, preserving zero hits and sibling counts', async () => {
    const match = await tree(db, { q: ' a1   ALPhA\tF02 R2 ' });
    expect(match.items.map(i => i.bomKey)).toEqual(['K2']);
    expect(match.treeCounts).toMatchObject({ all: 1, finished: 1, pcba_semi: 0, drafts: 0 });
    expect(match.groups.find(n => n.id === '9003')).toMatchObject({ count: 1, hitCount: 0 });
    expect(match.shortcuts.find(n => n.key === 'drafts')).toMatchObject({ count: 2, hitCount: 0 });
    const selected = await tree(db, { q: 'alpha', groupKey: '9004' });
    expect(selected).toMatchObject({ total: 0, items: [], treeCounts: { all: 2, drafts: 1, '9004': 0 } });
    expect((await tree(db, { q: 'alpha' })).total).toBe(3);
    expect((await tree(db, { q: 'alpha', groupKey: 'all' })).total).toBe(2);
    expect((await tree(db, { q: '%_' })).items.map(i => i.bomKey)).toEqual(['K4']);
    const empty = await tree(db, { q: "' OR TRUE" });
    expect(empty.total).toBe(0);
    expect(Object.values(empty.treeCounts).every(v => v === 0)).toBe(true);
    expect(select.mock.calls.at(-1)![0]).not.toContain('OR TRUE');
  });

  it('lists every draft, counts rows only for the page, and projects no private fields', async () => {
    const before = select.mock.calls.length;
    const drafts = await tree(db, { groupKey: 'drafts' });
    expect(select).toHaveBeenCalledTimes(before + 1);
    expect(drafts.total).toBe(2);
    expect(drafts.items).toMatchObject([
      { bomKey: 'DBOM-A', isDraft: true, draftBomId: 7, draftStatus: 'draft', lineCount: 2,
        baseRev: 'EVT-1', sapCode: null, dataSource: 'draft' },
      { draftBomId: 8, draftStatus: 'frozen', lineCount: 0 },
    ]);
    expect(JSON.stringify(drafts)).not.toMatch(/private-|hidden|owner|notes|price|cost|snapshot/i);
    expect(drafts.groups.find(g => g.id === 'drafts')).toBeUndefined();
    expect(drafts.shortcuts.find(s => s.key === 'drafts')).toMatchObject({ id: 'shortcut:drafts', count: 2, hitCount: 2 });
    expect((await tree(db, { groupKey: 'draft:8' })).items).toEqual([drafts.items[1]]);
    expect((await tree(db, { q: 'MX4 EVT 原型' })).items).toEqual([drafts.items[0]]);
    expect((await tree(db, { groupKey: 'shortcut:drafts' })).items).toEqual(drafts.items);
  });

  it('caps pages at 100 and preserves totals beyond the last page', async () => {
    const page = await tree(db, { pageSize: '200', page: '58' });
    expect(page).toMatchObject({ total: 5706, page: 58, pageSize: 100 });
    expect(page.items).toHaveLength(6);
    expect(page.items.at(-1)?.sapCode).toBe('Z5700');
    expect(await tree(db, { page: 100000 })).toMatchObject({ total: 5706, items: [] });
    const before = select.mock.calls.length;
    for (const invalid of [
      { page: 0 }, { page: 100001 }, { page: '2x' }, { pageSize: -1 }, { pageSize: '1.5' },
      { groupKey: '__proto__' }, { q: 'a b c d e f g h i' }, { q: 'x'.repeat(513) }, { q: ['x'] },
    ]) await expect(tree(db, invalid)).rejects.toMatchObject({ status: 400 });
    expect(select).toHaveBeenCalledTimes(before);
  });

  it('checks permission and parameters on warm hits and expires after draft and SAP writes', async () => {
    const cache = new RdReadCache();
    const read = cache.wrap(actionName, action, db);
    const before = select.mock.calls.length;
    for (let i = 0; i < 2; i++) expect((await invoke(read, 'reader')).status).toBe(200);
    expect(cache.getStats().hits).toBe(1);
    expect((await invoke(read, 'reader', '')).status).toBe(403);
    expect((await invoke(read, 'reader', 'pmo', 'POST')).status).toBe(405);
    expect((await invoke(read, 'reader', 'pmo', 'GET', { page: '' })).status).toBe(400);
    expect((await invoke(read, 'viewer')).status).toBe(403);
    expect(select).toHaveBeenCalledTimes(before + 1);
    for (const name of ['draftBomsUpdate', 'draftBomRowsCreate', 'syncSapPlm']) {
      await invoke(cache.wrap(name, async (_, next) => next(), db), 'writer', 'rd_member', 'POST');
      expect((await invoke(read, 'reader')).status).toBe(200);
    }
    expect(select).toHaveBeenCalledTimes(before + 4);
  });
});
