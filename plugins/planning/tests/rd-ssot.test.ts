import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { invokeTool } from '../src/server/mcp/tools';
import { directPlanningReferences } from '../src/server/ontology';
import { searchPlanning } from '../src/server/workbench/adapters';
import { techTree } from '../src/server/workbench/landscape';
import { catalog, companyArchitecture } from '../src/server/workbench/products';
import { postgresFixture } from './postgres-fixture';

let fixture: Awaited<ReturnType<typeof postgresFixture>>;
let refs: ReturnType<typeof directPlanningReferences>;
const identity = { unionId: 'fixture', credentialId: 'fixture' };
const tool = (name: string, args: object = {}) =>
  invokeTool(fixture.db.query, identity, name, { line_id: 'P1', ...args }, refs);

beforeAll(async () => {
  fixture = await postgresFixture();
  refs = directPlanningReferences(fixture.db.query, { rdSchema: 'trees' });
  await fixture.pg.exec(`
    INSERT INTO planning.planning_lines(line_id, record_id, product_line_id, name, status, position)
      VALUES ('P1','R1','L1','甲线','active',1);
    INSERT INTO planning.plan_catalog_versions(line_id, product_line, baseline)
      SELECT 'P1', code, '{"families":[],"series":[],"products":[{"id":"old","name":"存档型号"}]}'
      FROM unnest(ARRAY['L1','L2']) code;
    INSERT INTO planning.plan_assets(kind, legacy_key, title, projection)
      VALUES ('compatibility','tech-tree','技术树','{"domains":[],"platforms":[{"id":"old","name":"旧平台","technologies":[]}]}');
    INSERT INTO planning.plan_architecture_versions(line_id, view, baseline, ops)
      VALUES ('P1','line1','[
        {"kind":"family","id":"F","name":"旧类","platforms":[]},
        {"kind":"platform","id":"S","name":"旧系列","platforms":[]},
        {"kind":"tech_platform","id":"TP","name":"旧平台","platforms":[]},
        {"kind":"core_tech","id":"T","name":"旧技术","platforms":[]},
        {"kind":"cbb","id":"C","name":"旧部件","platforms":[]},
        {"kind":"industry","id":"I","name":"行业","platforms":[],"estimate":{"value":12,"unit":"万元"}}
      ]','[{"op":"rename","kind":"family","id":"F","name":"历史改名"}]');
    CREATE SCHEMA trees;
    CREATE TABLE trees.rd_product_families(canonical_line_code text, family_code text, display_name text, note text, sort_order int);
    CREATE TABLE trees.rd_product_series(canonical_line_code text, family_code text, series_key text, display_name text, note text, sort_order int);
    CREATE TABLE trees.rd_products(id bigint, planning_line_code text, family_code text, series_key text, product_code text,
      planning_product_id text, display_name text, sort_order int, lifecycle_stage text DEFAULT 'planning', note text DEFAULT '',
      maturity_code text DEFAULT 'M2', primary_sap_code text, tags_json jsonb DEFAULT '["测试"]',
      specs_json jsonb DEFAULT '[]', counterparts_json jsonb DEFAULT '[]');
    CREATE TABLE trees.rd_tech_tree_nodes(node_code text, display_name text, node_kind text, domain_code text,
      parent_code text, trl_tech_code text, statuses_json jsonb DEFAULT '[]', archived_at timestamptz, sort_order int DEFAULT 0);
    CREATE TABLE trees.rd_tech_tree_platforms(platform_code text, display_name text, technical_scope text, archived_at timestamptz, sort_order int);
    CREATE TABLE trees.rd_tech_tree_links(link_type text, source_code text, target_code text);
    CREATE TABLE trees.rd_tech_trl_assessments(tech_code text, current_trl int, linked_project_codes_json jsonb);
    CREATE TABLE trees.rd_product_project_links(product_id bigint, project_work_item_id text);
    CREATE TABLE trees.rd_plm_parts(sap_code text, name text);
  `);
  expect(await catalog(fixture.db.query, 'L1', refs)).toMatchObject({ products: [{ name: '存档型号' }] });
  expect(await techTree(fixture.db.query, refs)).toMatchObject({ platforms: [{ name: '旧平台' }] });
  await fixture.pg.exec(`
    INSERT INTO trees.rd_product_families VALUES ('L1','F','产品类','',1);
    INSERT INTO trees.rd_product_series VALUES ('L1','F','S','系列','',1);
    INSERT INTO trees.rd_products(id,planning_line_code,family_code,series_key,product_code,planning_product_id,display_name,sort_order)
      VALUES (1,'L1','F','S','X-1','A+1','当前型号',1), (2,'L1','F',null,'X-2',null,'直属型号',2),
             (3,'CO',null,null,'X-3',null,'无关型号',3), (4,'L1',null,null,'X-4',null,'private@example.org',0);
    INSERT INTO trees.rd_tech_tree_nodes(node_code,display_name,node_kind,domain_code,parent_code,trl_tech_code)
      VALUES ('D','领域','domain','D',null,null),('T','技术','technology','D','D','TRL'),
        ('U','子技术','subtechnology','D','T',null),('Z','已归档','technology','D','D',null);
    UPDATE trees.rd_tech_tree_nodes SET archived_at = now() WHERE node_code = 'Z';
    INSERT INTO trees.rd_tech_tree_platforms VALUES ('TP','平台','范围',null,1);
    INSERT INTO trees.rd_tech_tree_links VALUES ('platform_tech','TP','T'),('tech_product','U','X-1'),
      ('tech_product','T','X-1'),('tech_cbb','T','C');
    INSERT INTO trees.rd_tech_trl_assessments VALUES ('trl',7,'["project"]');
    INSERT INTO trees.rd_product_project_links VALUES (2,'PROJECT');
    INSERT INTO trees.rd_plm_parts VALUES ('C','部件');
  `);
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => { await fixture?.close(); });

it('uses one catalog for the page, both MCP versions, empty lines and safe search hits', async () => {
  const { query } = fixture.db;
  expect(await catalog(query, 'L2', refs)).toMatchObject({ products: [] });
  for (const version of ['owner', 'baseline']) {
    expect(await tool('planning_get_catalog', { version, family: 'F' })).toMatchObject({
      ssot_owner: 'rd', version: 'ssot', can_edit: false, ops: [], source: 'rd',
      series: [{ id: 'S' }], products: [{ id: 'A+1', code: 'X-1', tags: ['测试'], maturity: 'M2' }, { id: 'X-2', series: null }],
    });
  }
  expect(await tool('planning_diff_catalog')).toMatchObject({
    counts: { added: 0, removed: 0, changed: 0, stale: 0, total: 0 }, changes: [], family_changes: [], series_changes: [], stale: [],
    deprecated_notice: expect.any(String),
  });
  expect(await searchPlanning(query, refs, 'X-', 1)).toEqual([{
    id: 'model:L1:A+1', label: '当前型号', path: '/planning/products/catalog?line=L1&model=A%2B1', detail: 'X-1',
  }]);
  expect(await searchPlanning(query, refs, '存档型号')).toEqual([]);
  expect(await searchPlanning(query, refs, '无关型号')).toEqual([]);
});

it('hydrates architecture and computes distinct product counts from explicit and project links', async () => {
  expect(await techTree(fixture.db.query, refs)).toMatchObject({
    domains: [{ productCount: 2, technologies: [{ id: 'T', trl: 7, productCount: 2, subtechnologies: [{ id: 'U', productCount: 1 }] }] }],
    platforms: [{ name: '平台', technologies: ['技术'], productCount: 2 }],
  });
  const nodes = [{ name: '产品类', productCount: 2 }, { name: '系列', productCount: 1 }, { name: '平台', productCount: 2 },
    { name: '技术', productCount: 2 }, { name: '部件', productCount: 2 }, { name: '行业', estimate: { value: 12 } }];
  expect(await companyArchitecture(fixture.db.query, refs)).toMatchObject([{ architecture: { baseline: nodes, owner: { nodes } } }]);
  expect(await tool('planning_get_architecture', { version: 'owner' })).toMatchObject({ nodes, can_edit: false, ops: [] });
  expect(await tool('planning_diff_architecture')).toMatchObject({ changes: [] });
});

it('allows a read-only rollback and propagates database failures', async () => {
  const denied = directPlanningReferences(async () => { throw { code: '42501' }; });
  await expect(denied.catalog!('L1')).rejects.toEqual({ code: '42501' });
  vi.stubEnv('PLANNING_USE_RD_SSOT', '0');
  expect(await catalog(fixture.db.query, 'L1', refs)).toMatchObject({ products: [{ name: '存档型号' }] });
  expect(await techTree(fixture.db.query, refs)).toMatchObject({ platforms: [{ name: '旧平台' }] });
});
