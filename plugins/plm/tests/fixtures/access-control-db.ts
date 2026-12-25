import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { vi } from 'vitest';

interface MockDbState {
  users: Array<Record<string, any>>;
  rolesUsers: Array<Record<string, any>>;
  allowlist: Array<Record<string, any>>;
  auditLogs: Array<Record<string, any>>;
}

function matchWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => String(row[k]) === String(v));
}

export function createMockAccessDb(
  seed?: Partial<MockDbState>,
  options?: {
    dialect?: string;
    omitRolesTable?: boolean;
    failRolesQuery?: boolean;
    forceCasZeroAffected?: boolean;
    roleReadDelayMs?: number;
  },
) {
  const state: MockDbState = {
    users: seed?.users ? seed.users.map((u) => ({ ...u })) : [],
    rolesUsers: seed?.rolesUsers ? seed.rolesUsers.map((r) => ({ ...r })) : [],
    allowlist: seed?.allowlist ? seed.allowlist.map((a) => ({ ...a })) : [],
    auditLogs: seed?.auditLogs ? seed.auditLogs.map((l) => ({ ...l })) : [],
  };

  let nextAllowId = 100;
  let nextAuditId = 500;
  const executedSql: string[] = [];

  const usersModel = {
    findAll: vi.fn(async () => state.users.map((u) => ({ ...u }))),
    findOne: vi.fn(async (opts?: { where?: Record<string, any> }) => {
      const found = state.users.find((u) => matchWhere(u, opts?.where));
      return found ? { ...found } : null;
    }),
  };

  const rolesUsersModel = {
    findAll: vi.fn(async (opts?: { where?: Record<string, any> }) => {
      if (options?.failRolesQuery) {
        throw new Error('DB_ROLES_QUERY_FAILED');
      }
      if (options?.roleReadDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, options.roleReadDelayMs));
      }
      return state.rolesUsers.filter((r) => matchWhere(r, opts?.where)).map((r) => ({ ...r }));
    }),
    create: vi.fn(async (values: Record<string, any>) => {
      const row = { ...values };
      state.rolesUsers.push(row);
      return row;
    }),
    destroy: vi.fn(async (opts?: { where?: Record<string, any> }) => {
      const before = state.rolesUsers.length;
      state.rolesUsers = state.rolesUsers.filter((r) => !matchWhere(r, opts?.where));
      return before - state.rolesUsers.length;
    }),
  };

  const allowlistModel = {
    findAll: vi.fn(async (opts?: { where?: Record<string, any> }) =>
      state.allowlist.filter((r) => matchWhere(r, opts?.where)).map((r) => ({ ...r })),
    ),
    findOne: vi.fn(async (opts?: { where?: Record<string, any> }) => {
      const found = state.allowlist.find((r) => matchWhere(r, opts?.where));
      return found ? { ...found } : null;
    }),
    create: vi.fn(async (values: Record<string, any>) => {
      const dup = state.allowlist.find(
        (r) => r.identifier_value === values.identifier_value,
      );
      if (dup) {
        const err = new Error('duplicate key value violates unique constraint');
        (err as any).code = '23505';
        throw err;
      }
      const row = { id: ++nextAllowId, ...values };
      state.allowlist.push(row);
      return { ...row };
    }),
    update: vi.fn(async (patch: Record<string, any>, opts?: { where?: Record<string, any> }) => {
      if (options?.forceCasZeroAffected) {
        return [0];
      }
      let affected = 0;
      for (const row of state.allowlist) {
        if (matchWhere(row, opts?.where)) {
          Object.assign(row, patch);
          affected += 1;
        }
      }
      return [affected];
    }),
  };

  type AuditQuery = { where?: Record<PropertyKey, any>; order?: string[][]; limit?: number; offset?: number };
  function auditRows({ where = {} }: AuditQuery) {
    const conditions = where[Symbol.for('or')] ?? [where];
    return state.auditLogs.filter(row => conditions.some(({ event_type }: Record<string, any>) => {
      const excluded = event_type?.[Symbol.for('notIn')];
      if (excluded) return row.event_type != null && !excluded.includes(row.event_type);
      return event_type === undefined || (row.event_type ?? null) === event_type;
    }));
  }
  const auditModel = {
    count: vi.fn(async (opts: AuditQuery) => auditRows(opts).length),
    findAll: vi.fn(async (opts: AuditQuery = {}) => {
      const rows = auditRows(opts);
      if (opts.order) rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id);
      const start = opts.offset ?? 0;
      return rows.slice(start, opts.limit == null ? undefined : start + opts.limit).map(r => ({ ...r }));
    }),
    create: vi.fn(async (values: Record<string, any>) => {
      const row = { id: ++nextAuditId, ...values };
      state.auditLogs.push(row);
      return { ...row };
    }),
    update: vi.fn(async () => {
      const err = new Error(
        'rd_access_audit_logs is append-only; UPDATE and DELETE are forbidden (op=UPDATE)',
      );
      (err as any).code = '42501';
      throw err;
    }),
    destroy: vi.fn(async () => {
      const err = new Error(
        'rd_access_audit_logs is append-only; UPDATE and DELETE are forbidden (op=DELETE)',
      );
      (err as any).code = '42501';
      throw err;
    }),
  };

  const collections = new Map<string, any>([
    ['users', { name: 'users', model: usersModel }],
    ['rd_access_allowlist', { name: 'rd_access_allowlist', model: allowlistModel }],
    ['rd_access_audit_logs', { name: 'rd_access_audit_logs', model: auditModel }],
  ]);
  if (!options?.omitRolesTable) {
    collections.set('rolesUsers', { name: 'rolesUsers', model: rolesUsersModel });
  }

  const db = {
    sequelize: {
      getDialect: () => options?.dialect ?? 'postgres',
      query: vi.fn(async (sql: string) => {
        executedSql.push(sql);
        return [[], {}];
      }),
      transaction: vi.fn(async <T>(cb: (tx: unknown) => Promise<T>): Promise<T> => {
        const snapshot = {
          users: state.users.map((u) => ({ ...u })),
          rolesUsers: state.rolesUsers.map((r) => ({ ...r })),
          allowlist: state.allowlist.map((a) => ({ ...a })),
          auditLogs: state.auditLogs.map((l) => ({ ...l })),
        };
        try {
          return await cb({ id: 'mock-tx' });
        } catch (err) {
          state.users = snapshot.users;
          state.rolesUsers = snapshot.rolesUsers;
          state.allowlist = snapshot.allowlist;
          state.auditLogs = snapshot.auditLogs;
          throw err;
        }
      }),
    },
    collection: vi.fn((def: { name: string }) => {
      if (!collections.has(def.name)) {
        collections.set(def.name, { name: def.name, model: {} });
      }
      return collections.get(def.name);
    }),
    getCollection: vi.fn((name: string) => collections.get(name)),
    getRepository: vi.fn((name: string) => {
      if (name === 'rolesUsers' && !options?.omitRolesTable) {
        return { find: rolesUsersModel.findAll };
      }
      return undefined;
    }),
  } as unknown as Database;

  return { db, state, executedSql, models: { usersModel, rolesUsersModel, allowlistModel, auditModel } };
}

export function makeAccessCtx(
  db: Database,
  opts: {
    user?: Record<string, any> | null;
    currentRole?: string;
    headers?: Record<string, string>;
    query?: Record<string, string>;
    body?: Record<string, unknown>;
  } = {},
): ActionContext {
  return {
    db,
    status: 200,
    body: undefined,
    headers: opts.headers ?? {},
    request: {
      method: opts.body ? 'POST' : 'GET',
      headers: opts.headers ?? {},
      query: opts.query ?? {},
      body: opts.body ?? {},
    },
    action: {
      params: {
        ...(opts.query ?? {}),
        values: opts.body,
      },
    },
    state: {
      currentUser: opts.user === null ? undefined : (opts.user as any),
      currentRole: opts.currentRole,
    },
  } as unknown as ActionContext;
}
