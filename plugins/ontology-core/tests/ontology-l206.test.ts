import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { DESIGN_SYSTEM_VIEWER, ROLE } from '../src/roles';
import { TABLE, type TableName } from '../src/server/collections';
import { PluginOntologyCoreServer, RESOURCE, type HostApp } from '../src/server/plugin';
import type { Writer } from '../src/server/store';
import { decider, maker, MemoryStore, SELECTED_ID } from './fixtures';

vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const reader = { id: 'fixture-reader', roles: [ROLE.reader] };
const root = { id: 'fixture-root', roles: [ROLE.admin] };
const integration = { id: 'fixture-integration', roles: [ROLE.integration] };
const projectB = '550e8400-e29b-41d4-a716-446655440102';
const projects = [
  { id: 1, work_item_id: 'A', name: 'Alpha' },
  { id: 2, work_item_id: 'B', name: 'Beta' },
];
const entities = projects.map(({ work_item_id, name }) => {
  const id = work_item_id === 'A' ? SELECTED_ID : projectB;
  return {
    id, entity_id: id, entity_type: 'rd_project', canonical_code: work_item_id, display_name: name,
    owner_line: 'catalog', attrs_json: { work_item_id }, expired_at: null, status: 'active',
  };
});
const evidence = (value: string) => ({ table: 'rd_projects', key: 'work_item_id', value });
const draft = (target_entity_id: string) => ({
  target_entity_id, scope: 'entity', snippet_key: 'project-summary', domain_id: 'catalog',
  title: 'Project summary', content: 'Synthetic summary',
});
const metric = { metric_code: 'project_count', dimensions: ['entity_type'] };
const restrictedMetric = { ...metric, metric_code: 'steward_count' };
const empty = { data: [], meta: { truncated: false } };
type Row = Record<string, unknown>;
type ReadOptions = { where: Row; order: string[][]; transaction?: Writer };
type Action = 'getEntity360' | 'proposeDraft' | 'getRdEvidence' | 'queryMetric';

// Adapt the existing transactional fixture to NativeStore's host model interface.
function collection(store: MemoryStore, table: TableName) {
  const modelRow = (row: Row) => ({ get: () => row });
  return { model: {
    addHook: vi.fn(),
    async findOne({ where, order, transaction }: ReadOptions) {
      const row = await (transaction ?? store).one<Row>(table, where, order);
      return row && modelRow(row);
    },
    async findAll({ where, order, limit, offset, transaction }: ReadOptions & { limit: number; offset: number }) {
      return (await (transaction ?? store).list<Row>(table, where, order, limit, offset)).map(modelRow);
    },
    async create(row: Row, { transaction }: { transaction: Writer }) {
      await transaction.insert(table, row);
      return modelRow(row);
    },
  } };
}

async function setup(actor: { id: string; roles: string[] }, teamProjects = ['A']) {
  const store = new MemoryStore();
  store.tables.set(TABLE.entities, structuredClone(entities));
  store.tables.set(TABLE.crosswalk, entities.map(row => ({
    entity_id: row.entity_id, urn: 'urn:rd:project:' + row.canonical_code, native_id: row.canonical_code,
  })));
  const db = new DatabaseSync(':memory:');
  const plugin = new PluginOntologyCoreServer();
  onTestFinished(async () => {
    await plugin.disable();
    db.close();
  });
  db.exec(`
    CREATE TABLE rd_projects (id INTEGER PRIMARY KEY, work_item_id TEXT, name TEXT, deleted_at TEXT);
    CREATE TABLE rd_ipd_project_team_members (project_id TEXT, user_id TEXT);
    INSERT INTO rd_projects VALUES (1, 'A', 'Alpha', NULL), (2, 'B', 'Beta', NULL);
    INSERT INTO rd_ipd_project_team_members VALUES ('B', 'other-reader');
  `);
  const grant = db.prepare('INSERT INTO rd_ipd_project_team_members VALUES (?, ?)');
  for (const code of teamProjects) grant.run(code, actor.id);
  const define = vi.fn<HostApp['resourceManager']['define']>();
  const query = vi.fn(async (sql: string, options: { replacements: Record<string, string> }) =>
    db.prepare(sql).all(options.replacements));
  const getCollection = vi.fn((name: TableName) => collection(store, name));
  Object.assign(plugin, {
    app: { resourceManager: { define, use: vi.fn() }, acl: { allow: vi.fn() } },
    db: {
      collection: ({ name }: { name: TableName }) => collection(store, name),
      getCollection,
      getRepository: () => ({
        find: async ({ filter }: { filter: { userId: string } }) =>
          filter.userId === actor.id ? actor.roles.map(roleName => ({ roleName })) : [],
      }),
      sequelize: {
        getDialect: () => 'sqlite', query,
        transaction: <T>(_: unknown, run: (tx: Writer) => Promise<T>) => store.write(run),
      },
    },
  });
  const view = {
    display_name: 'Project count', domain_id: 'catalog', source_view_key: 'ontology_entity_counts',
    allowed_dimensions_json: metric.dimensions,
  };
  plugin.metricQueries.registerView({ ...view, metric_code: metric.metric_code });
  plugin.metricQueries.registerView({
    ...view, metric_code: restrictedMetric.metric_code, visibility_roles_json: [ROLE.steward],
  });
  await plugin.load();
  const actions = define.mock.calls[0]![0].actions;
  const call = async (name: Action, values: Row) => {
    const ctx = {
      request: { method: 'POST' },
      state: {
        currentUser: { id: actor.id }, currentRoles: actor.roles,
        currentRole: actor.roles.length > 1 ? '__union__' : actor.roles[0],
      },
      action: { resourceName: RESOURCE, actionName: name, params: { values } },
      set: vi.fn(), body: undefined as unknown,
      throw(status: number, message: string): never { throw Object.assign(new Error(message), { status }); },
    };
    await actions[name]!(ctx, async () => undefined);
    return ctx.body;
  };
  return { call, store, query, getCollection };
}

describe('L2-06 native role and project boundaries', () => {
  for (const { actor, team, seesB, canReadRestricted } of [
    { actor: reader, team: ['A'], seesB: false, canReadRestricted: false },
    { actor: maker, team: ['A', 'B'], seesB: true, canReadRestricted: true },
    { actor: decider, team: ['A'], seesB: false, canReadRestricted: false },
    { actor: integration, team: ['A'], seesB: false, canReadRestricted: false },
    { actor: root, team: [], seesB: true, canReadRestricted: true },
  ]) {
    it(`checks all four actions with active ${actor.roles[0]}`, async () => {
      const { call, store } = await setup(actor, team);
      await expect(call('getRdEvidence', evidence('A'))).resolves.toEqual({
        data: [projects[0]], meta: { truncated: false },
      });
      await expect(call('getRdEvidence', evidence('B'))).resolves.toEqual(
        seesB ? { data: [projects[1]], meta: { truncated: false } } : empty,
      );
      await expect(call('getEntity360', { entity_id: SELECTED_ID })).resolves.toMatchObject({
        data: { entity: entities[0], crosswalks: [{ urn: 'urn:rd:project:A' }] },
      });
      const restricted = { ...draft(SELECTED_ID), visibility_roles_json: [ROLE.steward] };
      if (canReadRestricted) {
        await expect(call('queryMetric', restrictedMetric)).resolves.toMatchObject({
          data: { ...restrictedMetric, rows: [{ dimensions: { entity_type: 'rd_project' }, value: 2 }] },
        });
      } else {
        await expect(call('queryMetric', restrictedMetric)).rejects.toMatchObject({ status: 403 });
        await expect(call('proposeDraft', restricted)).rejects.toMatchObject({ status: 403 });
        expect(store.tables.has(TABLE.snippets)).toBe(false);
        expect(store.tables.has(TABLE.audit)).toBe(false);
      }
      const input = canReadRestricted ? restricted : draft(SELECTED_ID);
      await expect(call('proposeDraft', input)).resolves.toMatchObject({
        data: { entity_ref: SELECTED_ID, created_by: actor.id, status: 'draft', layer: 'learned' },
      });
      expect(store.tables.get(TABLE.snippets)).toMatchObject([{ created_by: actor.id, entity_ref: SELECTED_ID }]);
      expect(store.tables.get(TABLE.audit)).toMatchObject([{
        action_name: 'proposeDraft', actor_user_id: actor.id, target_entity_id: store.tables.get(TABLE.snippets)![0]!.id,
      }]);
    });
  }

  for (const { id, roles, status } of [
    { id: '', roles: [ROLE.admin], status: 401 },
    { id: 'fixture-member', roles: ['member'], status: 403 },
    { id: 'fixture-visitor', roles: [DESIGN_SYSTEM_VIEWER], status: 403 },
    { id: 'fixture-union', roles: [DESIGN_SYSTEM_VIEWER, ROLE.admin], status: 403 },
  ]) {
    it(`blocks ${id ? roles.join(' + ') : 'anonymous access'} before any ontology or RD access`, async () => {
      const { call, query, getCollection, store } = await setup({ id, roles });
      await expect(call('getEntity360', { entity_id: SELECTED_ID })).rejects.toMatchObject({ status });
      await expect(call('proposeDraft', draft(SELECTED_ID))).rejects.toMatchObject({ status });
      await expect(call('getRdEvidence', evidence('A'))).rejects.toMatchObject({ status });
      await expect(call('queryMetric', metric)).rejects.toMatchObject({ status });
      expect(query).not.toHaveBeenCalled();
      expect(getCollection).not.toHaveBeenCalled();
      expect(store.tables.has(TABLE.snippets)).toBe(false);
      expect(store.tables.has(TABLE.audit)).toBe(false);
    });
  }
});

// Reproduce each discrepancy independently against the same denied project.
// Batch 1 must replace these observations with project-scoped denial/count assertions.
describe('L2-06 待批次 1 修复 — project B is outside the reader team', () => {
  async function outsideProject() {
    const fixture = await setup(reader);
    await expect(fixture.call('getRdEvidence', evidence('B'))).resolves.toEqual(empty);
    return fixture;
  }

  it('getEntity360 still exposes B by both entity ID and URN', async () => {
    const { call } = await outsideProject();
    for (const input of [{ entity_id: projectB }, { urn: 'urn:rd:project:B' }]) {
      await expect(call('getEntity360', input)).resolves.toMatchObject({
        data: { entity: entities[1], crosswalks: [{ urn: 'urn:rd:project:B', native_id: 'B' }] },
      });
    }
  });

  it('proposeDraft still writes a draft and audit for B', async () => {
    const { call, store } = await outsideProject();
    await expect(call('proposeDraft', draft(projectB))).resolves.toMatchObject({
      data: { entity_ref: projectB, created_by: reader.id, status: 'draft' },
    });
    expect(store.tables.get(TABLE.snippets)).toMatchObject([{ entity_ref: projectB, created_by: reader.id }]);
    expect(store.tables.get(TABLE.audit)).toMatchObject([{ action_name: 'proposeDraft', actor_user_id: reader.id }]);
  });

  it('queryMetric still counts B alongside the one visible project', async () => {
    const { call } = await outsideProject();
    await expect(call('getRdEvidence', evidence('A'))).resolves.toEqual({
      data: [projects[0]], meta: { truncated: false },
    });
    await expect(call('queryMetric', metric)).resolves.toMatchObject({
      data: { ...metric, rows: [{ dimensions: { entity_type: 'rd_project' }, value: 2 }] },
    });
  });
});
