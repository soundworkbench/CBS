import { describe, expect, it, vi } from 'vitest';
import { directPlanningReferences, unavailableReferences } from '../src/server/ontology';
import {
  defaultPlanningLines, readPlatformProductLines, resolveArchitectureViews, resolveCatalogLineCodes,
} from '../src/server/workbench/platform-lines';
import { companyArchitecture } from '../src/server/workbench/products';
import { createWorkbenchActions, type WorkbenchAction } from '../src/server/workbench/routes';
import organization from '../src/shared/default-organization.json';
import { postgresFixture } from './postgres-fixture';

const items = [
  { code: 'L1', label: '原甲线', enabled: false, order: -1 },
  { code: 'Z.6:A', label: '新增线', enabled: true, order: 3 },
  { code: 'L2', label: '新乙线', enabled: true, order: 3 },
  { code: 'l4', label: '新丁线', enabled: true, order: 1 },
];
const expected = [
  { code: 'l4', label: '新丁线', view: 'line4', prefix: 'P4' },
  { code: 'L2', label: '新乙线', view: 'line2', prefix: 'P2' },
  { code: 'Z.6:A', label: '新增线', view: 'z.6:a', prefix: 'Z.6:A' },
];
const stored = (payload: unknown) => vi.fn().mockResolvedValue([{ payload }]);

describe('planning product lines', () => {
  it('uses enabled labels, legacy identifiers and order with a code tie-breaker', async () => {
    const query = stored({ items });
    expect(await readPlatformProductLines(query)).toEqual(expected);
    expect(await resolveCatalogLineCodes(query)).toEqual(expected.map(line => line.code));
    expect(await resolveArchitectureViews(query)).toEqual(expected.map(line => line.view));
  });

  it('keeps identifiers unique and reserves disabled legacy links across reordering', async () => {
    const entries = ['LINE1', 'P2', 'L2', 'Alpha', 'alpha'].map((code, order) => ({ code, label: code, enabled: true, order }));
    const lines = await readPlatformProductLines(stored({ items: entries }));
    expect(new Set(lines.map(line => line.view)).size).toBe(entries.length);
    expect(new Set(lines.map(line => line.prefix)).size).toBe(entries.length);
    expect(lines.map(line => line.view)).not.toContain('line1');
    expect(lines[2]).toMatchObject({ view: 'line2', prefix: 'P2' });
    const reversed = entries.map(item => ({ ...item, order: -item.order }));
    expect(await readPlatformProductLines(stored({ items: reversed }))).toEqual([...lines].reverse());
  });

  it('falls back to five default lines for absent data, failed reads, invalid or inactive lists', async () => {
    expect(defaultPlanningLines()).toEqual(organization.lines);
    expect(defaultPlanningLines()).toHaveLength(5);
    for (const query of [
      vi.fn().mockRejectedValue({ code: '42P01' }), vi.fn().mockRejectedValue(new Error('query failed')),
      vi.fn().mockResolvedValue([]), stored(null), stored({ items: [] }), stored({ items: [items[0]] }),
      stored({ items: [...items, items[1]] }), stored({ items: [{ ...items[1], order: 1.5 }] }),
      stored({ items: [{ ...items[1], code: '../invalid' }] }), stored({ items: [{ ...items[1], label: ' padded' }] }),
    ]) {
      expect(await readPlatformProductLines(query)).toEqual(organization.lines);
    }
  });
});

async function invoke(action: WorkbenchAction, query = {}, method = 'GET') {
  const ctx = {
    state: { currentUser: { id: 1 }, currentRole: 'planning_reader' },
    request: { method }, query, body: undefined as unknown, set: vi.fn(),
    throw(status: number, message: string): never { throw Object.assign(new Error(message), { status }); },
  };
  await action(ctx, async () => {});
  expect(ctx.set).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
  return (ctx.body as { data: unknown }).data;
}

it('rejects invalid identifiers before consulting any storage', async () => {
  const query = vi.fn(async () => { throw new Error('unexpected query'); });
  const actions = createWorkbenchActions({ query, transaction: vi.fn() }, directPlanningReferences(query), async () => ['planning_reader']);
  await expect(invoke(actions.productLines, {}, 'POST')).rejects.toMatchObject({ status: 405 });
  for (const value of ['../line1', 'a b', 'x'.repeat(129), ['L2']]) {
    await expect(invoke(actions.catalog, { productLine: value })).rejects.toMatchObject({ status: 400 });
    await expect(invoke(actions.architecture, { view: value })).rejects.toMatchObject({ status: 400 });
  }
  expect(query).not.toHaveBeenCalled();
});

it('projects newly available views in platform order and binds the selected view', async () => {
  const query = vi.fn().mockImplementation((sql: string, [views]: string[][] = []) => {
    if (sql.includes('wb_platform_configs')) return Promise.resolve([{ payload: { items } }]);
    const rows = ['z.6:a', 'line2', 'line4'].filter(view => views.includes(view))
      .map(view => ({ view, baseline: [], ops: [], revision: view === 'z.6:a' ? 7 : 1 }));
    return Promise.resolve(rows);
  });
  const db = { query, transaction: vi.fn() };
  const actions = createWorkbenchActions(db, unavailableReferences, async () => ['planning_reader']);
  expect((await companyArchitecture(db.query)).map(item => item.view)).toEqual(expected.map(item => item.view));
  expect(await invoke(actions.companyArchitecture)).toMatchObject(expected.map(({ view }) => ({ view })));
  expect(query).toHaveBeenLastCalledWith(expect.stringContaining('plan_architecture_versions'), [['line4', 'line2', 'z.6:a']]);
  expect(await invoke(actions.architecture, { view: 'z.6:a' })).toMatchObject({ revision: 7 });
  expect(query).toHaveBeenLastCalledWith(expect.stringContaining('plan_architecture_versions'), [['z.6:a']]);
});

it('reads the platform row for the company, individual views and live catalog, and honors changes immediately', async () => {
  const { db, pg, close } = await postgresFixture();
  try {
    const actions = createWorkbenchActions(db, directPlanningReferences(db.query), async () => ['planning_reader']);
    expect(await invoke(actions.productLines)).toEqual(organization.lines);
    await pg.exec(`
      CREATE TABLE wb_platform_configs (namespace text, module text, payload jsonb);
      INSERT INTO wb_platform_configs VALUES ('other','product_lines','{}'), ('platform','other','{}');
      INSERT INTO planning.planning_lines(line_id,record_id,product_line_id,name,status,position)
        VALUES ('P6','R6','Z.6:A','新增线','active',1);
      INSERT INTO planning.plan_architecture_versions(line_id,view,revision,baseline,ops)
        SELECT 'P6', v, 7, '[]', '[]' FROM unnest(ARRAY['line1','line2','line4']) v;
      CREATE TABLE rd_product_families(canonical_line_code text, family_code text, display_name text, note text, sort_order int);
      CREATE TABLE rd_product_series(canonical_line_code text, series_key text, family_code text, display_name text, note text, sort_order int);
      CREATE TABLE rd_products(id int, planning_line_code text, planning_product_id text, product_code text, display_name text,
        family_code text, series_key text, lifecycle_stage text, primary_sap_code text, maturity_code text,
        tags_json jsonb, note text, specs_json jsonb, counterparts_json jsonb, sort_order int);
      INSERT INTO rd_product_families VALUES ('Z.6:A','F','新增产品类','',1);
    `);
    await db.query("INSERT INTO wb_platform_configs VALUES ('platform','product_lines',$1::jsonb)", [JSON.stringify({ items })]);
    expect(await invoke(actions.productLines)).toEqual(expected);
    // The legacy archive only stores the original views. An enabled view without a baseline is valid.
    expect((await companyArchitecture(db.query)).map(item => item.view)).toEqual(['line4', 'line2']);
    expect(await invoke(actions.companyArchitecture)).toMatchObject([{ view: 'line4' }, { view: 'line2' }]);
    expect(await invoke(actions.architecture, { view: 'line4' })).toMatchObject({ revision: 7 });
    expect(await invoke(actions.architecture, { view: 'z.6:a' })).toBeNull();
    expect(await invoke(actions.catalog, { productLine: 'Z.6:A' })).toMatchObject({ families: [{ name: '新增产品类' }] });
    for (const [productLine, view] of [['L1', 'line1'], ['L3', 'line3'], ['missing', 'missing']]) {
      await expect(invoke(actions.catalog, { productLine })).rejects.toMatchObject({ status: 400 });
      await expect(invoke(actions.architecture, { view })).rejects.toMatchObject({ status: 400 });
    }
    await db.query("UPDATE wb_platform_configs SET payload = $1::jsonb WHERE namespace = 'platform' AND module = 'product_lines'",
      [JSON.stringify({ items: [items[2]] })]);
    await expect(invoke(actions.catalog, { productLine: 'Z.6:A' })).rejects.toMatchObject({ status: 400 });
    expect(await invoke(actions.companyArchitecture)).toMatchObject([{ view: 'line2' }]);
  } finally {
    await close();
  }
});
