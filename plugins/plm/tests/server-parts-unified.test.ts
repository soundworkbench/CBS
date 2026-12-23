import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CatalogNode } from '../src/shared/plm/parts-catalog';
import { PARAM_CATEGORY_CODES } from '../src/shared/parametric-lib';
import { LOGGED_IN_ACTIONS, PUBLIC_CALLBACK_ACTIONS, TOKEN_OR_ROLE_ACTIONS } from '../src/server/plugin-access';
import { createPlmCoreActions } from '../src/server/plugin-plm-actions';
import { invalidateCategoryRegistry } from '../src/server/plm/category-registry';
import { CATEGORY_SEEDS, PARAM_TEMPLATE_SEEDS } from '../src/server/parametric-lib/catalog-seed';
import { invalidatePartFacets } from '../src/server/plm/parts-facet-cache';
import { plmPartsCatalogTree as tree, plmPartsUnifiedQuery as query } from '../src/server/plm/parts-unified-service';
import { isReadOnlyAction } from '../src/server/read-cache';

vi.mock('@nocobase/database', () => ({ defineCollection: (definition: unknown) => definition }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const pg = new PGlite();
const select = vi.fn(async (sql: string, { bind }: { bind: unknown[] }) => [(await pg.query(sql, bind)).rows]);
const templates = vi.fn(async (): Promise<Record<string, unknown>[]> => PARAM_TEMPLATE_SEEDS.map(t => ({ ...t })));
const db = {
  sequelize: { query: select, getDialect: () => 'postgres' },
  getCollection(name: string) {
    if (name === 'rd_plm_categories') return { model: { findAll: async () => CATEGORY_SEEDS } };
    if (name === 'rd_plm_param_templates') return { model: { findAll: templates } };
    if (name === 'rolesUsers') return { model: {
      findAll: async ({ where }: { where: { userId: string } }) =>
        [{ roleName: where.userId === 'reader' ? 'rd_viewer' : 'unrelated' }],
    } };
  },
} as unknown as Database;

beforeAll(async () => {
  await pg.exec(`
    CREATE TABLE rd_plm_parts (
      sap_code varchar PRIMARY KEY, product_type text, name text, spec text, mpn text, rev text,
      product_group text, category text, eng_category text, reuse_grade text, preferred_grade text,
      lifecycle text, has_bom boolean, data_source text, tool text, "updatedAt" timestamptz
    );
    CREATE TABLE rd_plm_part_params (
      sap_code varchar, category_code text, param_key text, raw_display_value text,
      numeric_base_value double precision, unit text, source text DEFAULT 'manual'
    );
    CREATE TABLE rd_plm_part_specs (
      sap_code varchar, spec_normalized text, cleansing_status text, superseded_at timestamptz
    );
    CREATE TABLE rd_plm_bom_rows (
      sap_code varchar, parent_material varchar, product_id varchar, child_material varchar, diff_type text
    );
    INSERT INTO rd_plm_parts (sap_code, product_type, name) VALUES
      ('E1','9005','Chip Alpha'), ('E2','9005','Chip Beta'), ('E3','9005','Unknown'),
      ('M1','9007','Chip Frame'), ('M2','9009','Other'), ('M3','9010','Other'),
      ('P','9008','Package'), ('A','9001','Assembly'), ('B','9003','Assembly'),
      ('C','9004','Assembly'), ('F',' fert ','Final'), ('D','9006','Custom'),
      ('S1','9002','Service'), ('S2','9011','Service'), ('S3','9012','Service'), ('S4','SERV','Service'),
      ('U1',NULL,'Other'), ('U2',' ','Other'), ('U3','NEW','Other');
    UPDATE rd_plm_parts SET preferred_grade='优选', spec='precision 1%_x', mpn='ABC-12',
      lifecycle='WIP', data_source='sap_live', "updatedAt"='2026-01-02' WHERE sap_code='E1';
    UPDATE rd_plm_parts SET reuse_grade='CBB 复用', "updatedAt"='2026-01-01' WHERE sap_code='E2';
    INSERT INTO rd_plm_part_params (sap_code, category_code, param_key, raw_display_value, numeric_base_value, unit) VALUES
      ('E1','resistor_smd','resistance_ohm','10kΩ',10000,'Ω'),
      ('E1','resistor_smd','package_case','0603',NULL,''),
      ('E1','capacitor_mlcc','voltage_v','16V',16,'V'),
      ('E2','resistor_smd','resistance_ohm','1kΩ',1000,'Ω'),
      ('E2','resistor_smd','package_case','0402',NULL,''),
      ('E3','unknown','new_key','test',NULL,''),
      ('M1','enclosure_machined','material','Al',NULL,''),
      ('M2','resistor_smd','package_case','0603',NULL,''),
      ('M1','resistor_smd','other','tie',NULL,''),
      ('A','resistor_smd','other','keep',NULL,''),
      ('S4','enclosure_machined','material','keep',NULL,''),
      ('U1','resistor_smd','package_case','0603',NULL,'');
    INSERT INTO rd_plm_part_specs VALUES
      ('E1','ceramic','approved',NULL), ('E1','outdated','approved',now()),
      ('E2','draftOnly','pending_review',NULL);
    INSERT INTO rd_plm_bom_rows VALUES
      ('E2','A','F',NULL,NULL), ('A','F','F',NULL,NULL), ('A','E2','E2',NULL,NULL),
      ('E1','F','F',NULL,'del');
    SET default_transaction_read_only = on;
  `);
});
afterAll(async () => { await pg.close(); });

describe('unified PLM parts catalog', () => {
  it('partitions every SAP type exactly once with 3-level electronics hierarchy, including mixed, missing and incompatible IEC data', async () => {
    const { groups, treeCounts, shortcuts } = await tree(db);
    const collectAllNodes = (nodes: readonly CatalogNode[]): CatalogNode[] =>
      nodes.flatMap(n => [n, ...(n.children ? collectAllNodes(n.children) : [])]);
    const allNodes = collectAllNodes(groups);
    expect(allNodes.map(c => c.categoryCode).filter(Boolean).sort())
      .toEqual([...PARAM_CATEGORY_CODES].sort());
    expect(groups.reduce((sum, g) => sum + g.count, 0)).toBe(19);

    const electronics = groups.find(g => g.key === 'electronics')!;
    expect(electronics.children.map(c => ({ key: c.key, label: c.label }))).toEqual([
      { key: 'electronics_passive', label: '被动元件' },
      { key: 'electronics_semiconductor', label: '半导体与集成电路' },
      { key: 'electronics_measurement_sensor', label: '声学与测量传感' },
      { key: 'electronics_interconnect_power', label: '连接与电源/显示' },
      { key: 'electronics_other', label: '待归类电子件' },
    ]);
    const passive = electronics.children.find(c => c.key === 'electronics_passive')!;
    expect(passive.children?.map(c => c.key)).toEqual([
      'resistor_smd', 'capacitor_mlcc', 'capacitor_elec', 'inductor', 'crystal_osc', 'through_hole_passive',
    ]);
    expect(passive.count).toBe(3);

    expect(treeCounts).toMatchObject({
      all: 19, preferred_cbb: 2,
      electronics: 4, electronics_passive: 3, electronics_semiconductor: 0,
      electronics_measurement_sensor: 0, electronics_interconnect_power: 0,
      resistor_smd: 3, capacitor_mlcc: 0, electronics_other: 1,
      mechanical: 2, enclosure_machined: 1, mechanical_other: 1, packaging: 1, in_house: 4,
      custom: 1, services: 4, other: 3, unclassified: 8,
    });
    for (const node of allNodes.filter(n => n.children?.length)) {
      expect(node.children!.reduce((sum, c) => sum + c.count, 0)).toBe(node.count);
    }
    for (const node of [...groups, ...electronics.children, ...shortcuts]) {
      const page = await query(db, { nodeKey: node.key });
      expect(page.total).toBe(node.count);
      expect(new Set(page.rows.map(row => row.sap_code)).size).toBe(node.count);
    }

    // Mid-level node filtering & backward-compatible leaf node filtering
    const passivePage = await query(db, { nodeKey: 'electronics_passive' });
    expect(passivePage.total).toBe(3);
    expect(passivePage.rows.map(r => r.sap_code).sort()).toEqual(['E1', 'E2', 'M2']);
    expect((await query(db, { nodeKey: 'electronics_semiconductor' })).total).toBe(0);
    expect((await query(db, { nodeKey: 'resistor_smd' })).rows.map(r => r.sap_code).sort()).toEqual(['E1', 'E2', 'M2']);
    expect((await query(db, { nodeKey: 'electronics_other' })).rows.map(r => r.sap_code)).toEqual(['E3']);
  });

  it('uses the live hierarchy and drops disabled votes while retaining protected SAP defaults', async () => {
    const categories = CATEGORY_SEEDS.map(n => ({ ...n, is_enabled: n.code !== 'enclosure_machined' }));
    categories.push({ ...categories.find(n => n.code === 'resistor_smd')!, code: 'unknown', parent_code: 'packaging' });
    const custom = {
      ...db,
      getCollection: (name: string) => name === 'rd_plm_categories'
        ? { model: { findAll: async () => categories } } : db.getCollection(name),
    } as Database;
    const result = await query(custom, { nodeKey: 'packaging' });
    expect(result.rows.map(r => r.sap_code)).toEqual(['E3', 'P']);
    expect(result.treeCounts).toMatchObject({ all: 19, packaging: 2, unknown: 1, in_house: 4,
      mechanical: 1, mechanical_other: 1, electronics: 4, resistor_smd: 4, services: 4 });
    expect(result.treeCounts).not.toHaveProperty('enclosure_machined');
    const { groups, treeCounts } = await tree(custom);
    expect(groups.reduce((sum, g) => sum + g.count, 0)).toBe(treeCounts.all);
    expect(treeCounts).toEqual(result.treeCounts);
  });

  it('binds each literal word across all six sources and excludes drafts and obsolete specs', async () => {
    const result = await query(db, { q: ' E1  ALPHA\tabc-12 precision ceramic 0603 10kΩ 1%_x ' });
    expect(result.rows).toMatchObject([{ sap_code: 'E1', spec_normalized: 'ceramic' }]);
    const [sql, { bind }] = select.mock.calls.at(-1)!;
    expect(sql).not.toContain('abc-12');
    expect(bind).toContain('%abc-12%');
    for (const q of ['outdated', 'draftOnly', 'Alpha 0402', '%_', "'"]) {
      const page = await query(db, { q });
      expect(page.total).toBe(q === '%_' ? 1 : 0);
      expect(page.treeCounts.all).toBe(page.total);
    }
  });

  it('aggregates filtered sibling counts recursively before applying the node and pagination', async () => {
    const page = await query(db, { q: 'chip', nodeKey: 'electronics', page: 2, pageSize: 1, sortBy: 'name' });
    expect(page).toMatchObject({ total: 2, page: 2, pageSize: 1, rows: [{ sap_code: 'E2' }],
      treeCounts: {
        all: 3, electronics: 2, electronics_passive: 2, electronics_semiconductor: 0,
        resistor_smd: 2, mechanical: 1, enclosure_machined: 1, preferred_cbb: 2,
      } });
    expect((await tree(db, { q: 'chip' })).treeCounts).toEqual(page.treeCounts);
    const filters = { productType: '9005,9007', excludeProductTypes: '9007', lifecycle: 'WIP',
      hasBom: false, dataSource: 'sap_live', cleansingStatus: 'approved' };
    expect((await query(db, filters)).rows.map(r => r.sap_code)).toEqual(['E1']);
    expect((await tree(db, filters)).treeCounts.all).toBe(1);
  });

  it('applies template-specific range, in and eq predicates with inclusive SI conversion', async () => {
    const nodeKey = 'resistor_smd';
    const param_key = 'resistance_ohm';
    const result = await query(db, { nodeKey, paramFilters: [
      { param_key, op: 'range', min: 9, max: 10, unit: 'kΩ' },
      { param_key: 'package_case', op: 'in', values: ['0603', '0805'] },
    ] });
    expect(result.paramTemplates.map(t => t.param_key)).toContain(param_key);
    expect(result.rows).toMatchObject([{ sap_code: 'E1', params: { resistance_ohm: { numeric_base_value: 10000 } } }]);
    expect(result.treeCounts).toMatchObject({ all: 1, resistor_smd: 1 });
    const exact = await query(db, { nodeKey, paramFilters: [
      { param_key, op: 'eq', value: '1kΩ' }, { param_key: 'package_case', op: 'eq', value: '0402' },
    ] });
    expect(exact.rows.map(r => r.sap_code)).toEqual(['E2']);
    invalidateCategoryRegistry(db);
    templates.mockResolvedValueOnce([{ category_code: nodeKey, param_key: 'custom_value', data_type: 'text' }]);
    expect((await query(db, { nodeKey })).paramTemplates).toMatchObject([{ param_key: 'custom_value' }]);
    invalidateCategoryRegistry(db);
  });

  it('orders by distinct finished-product reuse, dates and stable SAP ties, preserving totals on empty pages', async () => {
    const options = { nodeKey: 'electronics', sortOrder: 'desc', pageSize: 1 };
    expect((await query(db, { ...options, sortBy: 'reuse_count' })).rows)
      .toMatchObject([{ sap_code: 'E2', reuse_count: 1 }]);
    expect((await query(db, { ...options, sortBy: 'reuse_count', page: 2 })).rows)
      .toMatchObject([{ sap_code: 'E1', reuse_count: 0 }]);
    expect((await query(db, { ...options, sortBy: 'updated_at' })).rows[0].sap_code).toBe('E1');
    expect((await query(db, options)).rows[0].sap_code).toBe('M2');
    expect((await query(db, { ...options, page: 2 })).rows[0].sap_code).toBe('E3');
    expect((await query(db, { ...options, page: 4 })).rows[0].sap_code).toBe('E1');
    expect(await query(db, { ...options, page: 5 })).toMatchObject({ total: 4, rows: [] });
  });

  it('rejects unsupported controls and invalid parameter dimensions before querying parts', async () => {
    const range = { param_key: 'resistance_ohm', op: 'range', min: 2 };
    const count = select.mock.calls.length;
    for (const invalid of [
      { pageSize: 101 }, { page: 0 }, { sortBy: 'spec' }, { sortOrder: 'random' },
      { q: 'a b c d e f g h i' }, { nodeKey: 'nonexistent' }, { paramFilters: [range] },
      ...[{ ...range, max: 1 }, { ...range, unit: 'mm' }, { ...range, param_key: 'bad_key' },
        { ...range, min: undefined }, { ...range, op: 'other' }]
        .map(filter => ({ nodeKey: 'resistor_smd', paramFilters: [filter] })),
    ]) {
      await expect(query(db, invalid)).rejects.toMatchObject({ status: 400 });
    }
    expect(select).toHaveBeenCalledTimes(count);
  });

  it('caches only unfiltered counts for 30 seconds and honors both facet invalidations', async () => {
    invalidatePartFacets();
    const before = select.mock.calls.length;
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      const a = await tree(db);
      a.treeCounts.all = -1;
      expect((await tree(db)).treeCounts.all).toBe(19);
      expect(select).toHaveBeenCalledTimes(before + 1);
      await tree(db, { q: 'Alpha' });
      await tree(db, { q: 'Alpha' });
      expect(select).toHaveBeenCalledTimes(before + 3);
      now.mockReturnValue(31001);
      await tree(db);
      invalidatePartFacets(db);
      await tree(db);
      invalidatePartFacets();
      await tree(db);
      expect(select).toHaveBeenCalledTimes(before + 6);
    } finally {
      now.mockRestore();
      invalidatePartFacets();
    }
  });

  it.each([['plmPartsCatalogTree', 'GET'], ['plmPartsUnifiedQuery', 'POST']])(
    '%s verifies DB membership before reading and enforces its HTTP method', async (name, method) => {
      expect(LOGGED_IN_ACTIONS).toContain(name);
      expect([...PUBLIC_CALLBACK_ACTIONS, ...TOKEN_OR_ROLE_ACTIONS]).not.toContain(name);
      expect(isReadOnlyAction(name)).toBe(true);
      const action = createPlmCoreActions(db)[name];
      async function invoke(id?: string, verb = method) {
        const ctx = {
          state: { currentUser: id ? { id, roles: ['admin'] } : undefined },
          action: { params: {} }, request: { method: verb, query: { q: 'alpha' }, body: { q: 'alpha' } },
        } as unknown as ActionContext;
        await action(ctx, async () => {});
        return ctx;
      }
      const before = select.mock.calls.length;
      expect((await invoke()).status).toBe(401);
      expect((await invoke('outsider')).status).toBe(403);
      expect((await invoke('reader', 'PUT')).status).toBe(405);
      expect(select).toHaveBeenCalledTimes(before);
      expect((await invoke('reader')).body).toMatchObject({ data: { treeCounts: { all: 1 } } });
    });
});
