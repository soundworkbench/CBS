import type { CollectionOptions, Database } from '@nocobase/database';
import type { PGlite, Transaction } from '@electric-sql/pglite';
import { vi } from 'vitest';
import { notificationBindings } from '../../../workbench-shell/src/shared/server-registry';
import { notification, type NotificationInput } from '../../../workbench-shell/src/shared/notifications';
import { createSchemaEnforcingMockDb } from '../server-ipd-engine-test-helpers';

export const WORKDAY_CST = '2026-12-28T10:00:00+08:00';
export const WEEK_BOUNDARY_BEFORE_CST = '2026-12-27T23:59:59+08:00';
export const WEEK_BOUNDARY_AFTER_CST = '2026-12-28T00:00:01+08:00';

export function clocks() {
  return {
    workday: new Date(WORKDAY_CST),
    before: new Date(WEEK_BOUNDARY_BEFORE_CST),
    after: new Date(WEEK_BOUNDARY_AFTER_CST),
  };
}

export const projects = { A: 'L0-A', B: 'L0-B' } as const;
export const actors = {
  admin: { userId: '101', role: 'admin' },
  builder: { userId: '102', role: 'rd_builder' },
  member: { userId: '103', role: 'rd_member' },
  approver: { userId: '104', role: 'PMO' },
  viewer: { userId: '105', role: 'rd_viewer' },
  none: { userId: '106', role: '' },
} as const;

export function schemaFixture() {
  const mock = createSchemaEnforcingMockDb();
  const db = mock as unknown as Database;
  const model = (name: string) => mock.getCollection(name).model;
  const rows = (name: string) => mock._tables.get(name)!;
  return { db, mock, model, rows };
}

export function captureOutbound() {
  const app = { resourceManager: {} };
  const send = vi.fn(async (message: NotificationInput) => {
    notification.parse(message);
    return { id: 'fixture-notice', status: 'sent' as const, retryCount: 0 };
  });
  notificationBindings(app).service = {
    send, dispatchDue: vi.fn(), handleApproval: vi.fn(), resolveEffectiveApprover: vi.fn(),
    resolveUserChannelIdentity: vi.fn(), upsertUserChannelIdentity: vi.fn(),
  };
  return { app, send };
}

type Row = Record<string, unknown>;
type Options = { transaction?: Pick<Transaction, 'query'>; where?: Row; lock?: unknown; bind?: unknown[] };

function identifier(name: string) {
  if (!/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(name)) throw new Error('Invalid identifier');
  return '"' + name + '"';
}

// Only the collection operations used by the replay. PostgreSQL executes the locks, CAS and rollback.
function pgModel(pg: PGlite, name: string) {
  const table = identifier(name);
  const filter = (where: Row, offset = 0) => Object.entries(where).map(([key, value], i) => {
    const param = '$' + (offset + i + 1);
    return identifier(key) + (Array.isArray(value) ? ' = ANY(' + param + ')' : ' = ' + param);
  }).join(' AND ') || 'true';
  async function findAll({ transaction = pg, where = {}, lock }: Options = {}) {
    const sql = 'SELECT * FROM ' + table + ' WHERE ' + filter(where) + ' ORDER BY id' + (lock ? ' FOR UPDATE' : '');
    return (await transaction.query<Row>(sql, Object.values(where))).rows;
  }
  return {
    findAll,
    findOne: async (opts: Options) => (await findAll(opts))[0] ?? null,
    async create(values: Row, { transaction = pg }: Options = {}) {
      const columns = Object.keys(values).map(identifier).join(',');
      const sql = `INSERT INTO ${table} (${columns})
        SELECT ${columns} FROM jsonb_populate_record(NULL::${table}, $1::jsonb) RETURNING *`;
      return (await transaction.query<Row>(sql, [JSON.stringify(values)])).rows[0];
    },
    async update(values: Row, { transaction = pg, where = {} }: Options) {
      const columns = Object.keys(values).map(identifier).join(',');
      const sql = `UPDATE ${table} SET (${columns}) =
        (SELECT ${columns} FROM jsonb_populate_record(NULL::${table}, $1::jsonb)) WHERE ${filter(where, 1)}`;
      return [(await transaction.query(sql, [JSON.stringify(values), ...Object.values(where)])).affectedRows];
    },
  };
}

export async function pgFixture(pg: PGlite, definitions: CollectionOptions[]) {
  const { buildCreateTableIfNotExistsStatements } = await import('../../src/server/plugin-schema-bootstrap');
  await pg.exec(definitions.flatMap(buildCreateTableIfNotExistsStatements).join(';\n'));
  const models = new Map(definitions.map(def => [def.name, pgModel(pg, def.name)]));
  const model = (name: string) => models.get(name)!;
  const db = {
    getCollection: (name: string) => models.has(name) ? { name, model: model(name) } : undefined,
    sequelize: {
      getDialect: () => 'postgres',
      transaction: (run: (tx: Transaction) => Promise<unknown>) => pg.transaction(run),
      async query(sql: string, { transaction = pg, bind = [] }: Options = {}) {
        const result = await transaction.query(sql, bind);
        return [result.rows, result];
      },
    },
  } as unknown as Database;
  return { db, model };
}
