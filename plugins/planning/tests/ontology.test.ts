import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { Query } from '../src/server/database';
import { directPlanningReferences, ontologyRelations, unavailableReferences } from '../src/server/ontology';
import { postgresFixture } from './postgres-fixture';

let fixture: Awaited<ReturnType<typeof postgresFixture>>;
beforeAll(async () => { fixture = await postgresFixture(); });
afterAll(async () => { await fixture?.close(); });

it('distinguishes an uninstalled suite from no match and notices relations installed later', async () => {
  expect(ontologyRelations).toEqual([
    'ont_product_models', 'ont_product_sku_links', 'ont_entity_urn_crosswalk',
    'ont_entity_conflict_queue', 'ont_action_audit_logs', 'ont_mcp_confirmations',
  ]);
  const refs = directPlanningReferences(fixture.db.query);
  expect(await refs.lookup('ont_product_models', 'planning_node_key', 'plan:test')).toEqual({ available: false, rows: [] });
  expect(await unavailableReferences.lookup('ont_product_models', 'planning_node_key', 'plan:test')).toEqual({ available: false, rows: [] });
  await fixture.pg.exec(`
    CREATE TABLE ont_product_models (planning_node_key text, model_code text, lock_version integer, provenance_json jsonb);
    INSERT INTO ont_product_models VALUES ('plan:test','MODEL-1',1,'{"private":"not returned"}');
    CREATE TABLE rd_parts_source (sap_code text, name text, rev text, owner_name text);
    CREATE VIEW rd_plm_parts AS SELECT * FROM rd_parts_source;
    INSERT INTO rd_parts_source VALUES ('0023','测试物料','A.1','测试角色');
  `);
  expect(await refs.lookup('ont_product_models', 'planning_node_key', 'plan:test')).toEqual({
    available: true, rows: [{ planning_node_key: 'plan:test', model_code: 'MODEL-1', lock_version: 1 }],
  });
  expect(await refs.lookup('rd_plm_parts', 'sap_code', '0023')).toEqual({
    available: true, rows: [{ sap_code: '0023', name: '测试物料', rev: 'A.1' }],
  });
  expect(await refs.lookup('rd_plm_parts', 'sap_code', "0023' or true")).toEqual({ available: true, rows: [] });
});

it('propagates database failures and rejects an unknown lookup before querying', async () => {
  const query = vi.fn().mockRejectedValue({ code: '42501' });
  const refs = directPlanningReferences(query as Query);
  await expect(refs.lookup('rd_plm_parts', 'sap_code', 'A')).rejects.toEqual({ code: '42501' });
  await expect(refs.lookup('rd_plm_parts', 'owner_name' as never, 'A')).rejects.toThrow('Unknown reference key');
  await expect(refs.lookup('ont_product_models', 'entity_id', 'invalid')).rejects.toThrow('Invalid UUID');
  expect(query).toHaveBeenCalledTimes(1);
});

it('resolves project_code through the R&D work_item_id column and identifies when the relation is unavailable', async () => {
  const refs = directPlanningReferences(fixture.db.query);
  expect(await refs.lookup('rd_projects', 'project_code', 'IPD-123')).toEqual({ available: false, rows: [] });
  await fixture.pg.exec(`
    CREATE TABLE rd_projects (work_item_id varchar(255) NOT NULL UNIQUE, name varchar(255) NOT NULL, stage text, status text, deleted_at timestamptz);
    INSERT INTO rd_projects VALUES ('IPD-123', '测试项目', '概念', '进行中', NULL);
  `);
  const row = { work_item_id: 'IPD-123', name: '测试项目', stage: '概念', status: '进行中' };
  expect(await refs.lookup('rd_projects', 'project_code', 'IPD-123')).toEqual({ available: true, rows: [row] });
  expect(await refs.lookup('rd_projects', 'project_code', 'IPD-999')).toEqual({ available: true, rows: [] });
  await fixture.pg.exec("ALTER TABLE rd_projects ADD COLUMN project_code text; UPDATE rd_projects SET project_code = 'PROJ-123';");
  for (const key of ['IPD-123', 'PROJ-123']) {
    expect(await refs.lookup('rd_projects', 'project_code', key)).toEqual({
      available: true, rows: [{ ...row, project_code: 'PROJ-123' }],
    });
  }
});

it('excludes soft-deleted projects from project code, fallback and direct work item lookups', async () => {
  await fixture.pg.exec(`
    CREATE SCHEMA project_lookup;
    CREATE TABLE project_lookup.rd_projects (work_item_id text UNIQUE, project_code text, name text, deleted_at timestamptz);
    INSERT INTO project_lookup.rd_projects VALUES
      ('IPD-1', 'PROJ-1', 'Active', NULL),
      ('IPD-2', 'PROJ-2', 'Deleted', CURRENT_TIMESTAMP);
  `);
  const refs = directPlanningReferences(fixture.db.query, { rdSchema: 'project_lookup' });
  const active = { available: true, rows: [{ work_item_id: 'IPD-1', project_code: 'PROJ-1', name: 'Active' }] };
  const missing = { available: true, rows: [] };
  expect(await refs.lookup('rd_projects', 'work_item_id', 'IPD-1')).toEqual(active);
  expect(await refs.lookup('rd_projects', 'work_item_id', 'IPD-2')).toEqual(missing);
  for (const prefix of ['PROJ', 'IPD']) {
    expect(await refs.lookup('rd_projects', 'project_code', `${prefix}-1`)).toEqual(active);
    expect(await refs.lookup('rd_projects', 'project_code', `${prefix}-2`)).toEqual(missing);
  }
});
