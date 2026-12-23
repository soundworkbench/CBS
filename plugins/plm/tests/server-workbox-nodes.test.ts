import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import { registerRdShellDomain } from '../src/server/shell-registration';
import { getWorkboxSummary } from '../src/server/workbox/workbox-service';
import { safeReadTable } from '../src/server/workbox/workbox-query-helpers';
import { IPD_ADDITIVE_MIGRATION_SQL } from '../src/server/ipd/collections';

vi.mock('@nocobase/database', () => ({ defineCollection: (definition: unknown) => definition }));

type Row = Record<string, any>;
const table = 'rd_workflow_nodes';
const actor = { userId: '17', name: '成员甲', roles: ['admin'] };

// Apply the actual Sequelize predicates and projection before returning fixture rows.
function matches(row: Row, where: Record<PropertyKey, any>): boolean {
  return Reflect.ownKeys(where).every(key => {
    const test = where[key];
    if (key === Symbol.for('and')) return test.every((term: Row) => matches(row, term));
    if (key === Symbol.for('or')) return test.some((term: Row) => matches(row, term));
    const value = row[String(key)] ?? null;
    if (Array.isArray(test)) return test.includes(value);
    if (test?.[Symbol.for('notIn')]) return value != null && !test[Symbol.for('notIn')].includes(value);
    return value === test;
  });
}

describe('Workbox workflow node reads', () => {
  it('filters the archived population at query time for workbox, shell and member scope', async () => {
    const gate = { project_work_item_id: 'A', node_type: 'gate', lane_key: 'eng', owner_user_id: '17',
      archived: false, status: 'doing', is_tailored_out: false, raw_json: { payload: 'x'.repeat(4096) } };
    const rows: Row[] = [
      ...Array.from({ length: 19666 }, (_, i) => ({ ...gate, archived: true, node_key: 'old' + i })),
      ...['done', 'finished', 'completed', 'skipped', 'not_applicable', 'not_started'].map(status =>
        ({ ...gate, node_key: status, status })),
      { ...gate, node_key: 'tailored', is_tailored_out: true },
      { ...gate, node_key: 'direct' },
      { ...gate, node_key: 'legacy', archived: null, node_type: 'activity', lane_key: 'gate', status: 'pre_review' },
      { ...gate, node_key: 'other', owner_user_id: '18' },
      { ...gate, node_key: 'activity', node_type: 'activity' },
      { ...gate, node_key: 'hidden', project_work_item_id: 'B', owner_user_id: '18', reviewer_user_id: '17' },
      { ...gate, node_key: 'former', project_work_item_id: 'B', archived: true },
    ];
    const queries: Row[] = [];
    const nodes = {
      rawAttributes: Object.fromEntries([...Object.keys(gate), 'node_key', 'reviewer_user_id'].map(k => [k, {}])),
      findAll: async (options: Row) => {
        const found = rows.filter(row => matches(row, options.where ?? {}));
        queries.push({ ...options, keys: found.map(r => r.node_key) });
        return found.map(row => Object.fromEntries(options.attributes.map((k: string) => [k, row[k]])));
      },
    };
    const deliverables = vi.fn(async () => ['old0', 'done', 'skipped', 'activity'].map(node_key =>
      ({ node_key, project_work_item_id: 'A', bound_by_user_id: '17' })));
    const models: Row = {
      rd_workflow_nodes: nodes, rd_node_deliverables: { findAll: deliverables },
      rd_projects: { findAll: async () => [{ work_item_id: 'A' }, { work_item_id: 'B' }] },
      rd_approval_delegations: { findAll: async () => [] },
    };
    const db = { getCollection: (name: string) => models[name] && { model: models[name] } } as unknown as Database;
    const summary = await getWorkboxSummary(db, actor);
    expect(summary.kpi.pendingApprovals).toBe(3);
    expect(summary.myApprovals.map(item => item.refCode).sort()).toEqual(['direct', 'hidden', 'legacy']);
    expect(summary.dueDeliverables.map(item => item.nodeKey)).toEqual(['activity']);
    expect(queries[0].keys).toEqual(['not_started', 'direct', 'legacy', 'other', 'activity', 'hidden']);

    const runtime = globalThis as any;
    const key = Symbol.for('soundworkbench.shell.registries');
    const previous = runtime[key];
    const manager = {};
    let domain: any;
    runtime[key] = new WeakMap([[manager, {
      getSnapshot: () => [], register: (value: any) => { domain = value; return () => {}; },
    }]]);
    try {
      registerRdShellDomain(manager, db);
      for (const role of ['admin', 'rd_pmo', 'rd_member']) {
        const count = role === 'rd_member' ? 2 : 3;
        const pending = await domain.pendingCountAdapter({ userId: '17', roles: [role] });
        expect(pending).toMatchObject({ count, items: [{ id: 'rd:approvals', count }] });
        expect(queries.at(-1)!.keys).toEqual(role === 'rd_member'
          ? ['direct', 'legacy', 'other'] : ['direct', 'legacy', 'other', 'hidden']);
      }
    } finally {
      if (previous) runtime[key] = previous;
      else delete runtime[key];
    }
    expect(deliverables).toHaveBeenCalledTimes(1);
    expect(queries).toHaveLength(5);
    for (const q of queries) {
      expect(q.raw).toBe(true);
      expect(q.attributes).not.toContain('raw_json');
      expect(q.keys.length).toBeLessThanOrEqual(6);
      expect(q.keys).not.toContain('old0');
    }
  });

  it('upgrades a populated table twice and keeps the SQL fallback filtered and uncapped', async () => {
    const pg = new PGlite();
    try {
      await pg.exec(`
        CREATE TABLE rd_workflow_nodes (id serial PRIMARY KEY, project_work_item_id text, node_key text,
          code text, status text, is_tailored_out boolean, node_type text, lane_key text,
          owner_name text, owner_role text, raw_json jsonb);
        INSERT INTO rd_workflow_nodes (node_key, status, node_type)
          SELECT 'gate' || i, 'doing', 'gate' FROM generate_series(1, 1001) i;`);
      const ddl = IPD_ADDITIVE_MIGRATION_SQL.filter(sql => sql.includes('ADD COLUMN IF NOT EXISTS archived ')
        || sql.includes('idx_rd_workflow_nodes_archived_status'));
      for (const sql of [...ddl, ...ddl]) await pg.exec(sql);
      expect((await pg.query("SELECT indexdef FROM pg_indexes WHERE indexname='idx_rd_workflow_nodes_archived_status'"))
        .rows).toEqual([{ indexdef: expect.stringContaining('(archived, status)') }]);
      await pg.exec(`INSERT INTO rd_workflow_nodes (archived, status, node_type) VALUES
        (true, 'doing', 'gate'), (false, 'finished', 'gate'), (false, 'skipped', 'gate'),
        (false, 'not_started', 'gate'), (false, 'doing', 'activity'), (false, 'doing', 'gate');`);
      const db = { sequelize: {
        getDialect: () => 'postgres',
        query: async (sql: string, opts?: Row) => [(await pg.query(sql, opts?.bind)).rows],
      } } as unknown as Database;
      const degraded: string[] = [];
      const records = await safeReadTable(db, table, [table], degraded, false, true);
      expect(degraded).toEqual([]);
      expect(records).toHaveLength(1002);
      expect(records.every(row => !row.archived && row.status === 'doing' && !('raw_json' in row))).toBe(true);
    } finally {
      await pg.close();
    }
  });
});
