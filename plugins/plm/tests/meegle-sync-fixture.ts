import { vi } from 'vitest';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (v === null) {
      if (row[k] !== null && row[k] !== undefined) return false;
    } else if (Array.isArray(v)) {
      if (!v.includes(row[k])) return false;
    } else if (row[k] !== v) {
      return false;
    }
  }
  return true;
}

export function createHarness() {
  const tables = new Map<string, Array<Record<string, any>>>();
  const collections = new Map<string, any>();
  const rolesUsers: Array<{ userId: string | number; roleName: string }> = [];
  let seqId = 1;

  const ensure = (name: string) => {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name)!;
  };

  function makeModel(name: string) {
    const wrap = (row: Record<string, any>) => ({
      ...row,
      toJSON: () => structuredClone(row),
    });
    return {
      async findAll(opts: Record<string, any> = {}) {
        const list =
          name === 'rolesUsers'
            ? rolesUsers.filter((r) => matchesWhere(r, opts.where))
            : ensure(name).filter((r) => matchesWhere(r, opts.where));
        return list.map((r) => (opts.raw ? structuredClone(r) : wrap(r)));
      },
      async findOne(opts: Record<string, any> = {}) {
        const hit = ensure(name).find((r) => matchesWhere(r, opts.where));
        return hit ? wrap(hit) : null;
      },
      async count(opts: Record<string, any> = {}) {
        return ensure(name).filter((r) => matchesWhere(r, opts.where)).length;
      },
      async create(values: Record<string, any>) {
        const now = new Date('2026-12-16T00:00:00.000Z');
        const row = {
          id: values.id ?? seqId++,
          ...structuredClone(values),
          created_at: values.created_at ?? now,
          updated_at: values.updated_at ?? now,
        };
        ensure(name).push(row);
        return wrap(row);
      },
      async bulkCreate(rows: Array<Record<string, any>>) {
        const out = [];
        for (const r of rows) out.push(await this.create(r));
        return out;
      },
      async update(values: Record<string, any>, opts: Record<string, any> = {}) {
        let affected = 0;
        for (const row of ensure(name)) {
          if (matchesWhere(row, opts.where)) {
            Object.assign(row, structuredClone(values));
            affected += 1;
          }
        }
        return [affected];
      },
      async destroy(opts: Record<string, any> = {}) {
        const list = ensure(name);
        const kept = list.filter((r) => !matchesWhere(r, opts.where));
        const removed = list.length - kept.length;
        tables.set(name, kept);
        return removed;
      },
    };
  }

  const db: any = {
    sequelize: {
      getDialect: () => 'sqlite',
      async transaction(fn: (tx: unknown) => Promise<any>) {
        return fn({ LOCK: { UPDATE: 'UPDATE' } });
      },
    },
    collection(def: any) {
      const col = {
        name: def.name,
        def: { ...def, fields: [...(def.fields ?? [])] },
        model: makeModel(def.name),
        hasField(fieldName: string) {
          return this.def.fields.some((f: any) => f.name === fieldName);
        },
        setField(fieldName: string, fieldDef: any) {
          if (!this.hasField(fieldName)) this.def.fields.push({ ...fieldDef, name: fieldName });
        },
      };
      collections.set(def.name, col);
      return col;
    },
    getCollection(name: string) {
      if (name === 'rolesUsers') {
        return { name, model: makeModel('rolesUsers') };
      }
      return collections.get(name);
    },
    getRepository(name: string) {
      if (name === 'rolesUsers') {
        return {
          async find({ filter }: any = {}) {
            return rolesUsers.filter((r) => matchesWhere(r, filter));
          },
        };
      }
      return null;
    },
  };

  let registeredActions: Record<string, any> = {};
  const app: any = {
    db,
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    resourcer: {
      define(def: { name: string; actions: Record<string, any> }) {
        if (def.name === 'plmWorkbench') registeredActions = def.actions;
      },
    },
    acl: { allow: vi.fn() },
    on: vi.fn(),
  };

  const invokeAction = async (
    name: string,
    opts: {
      method?: string;
      user?: { id: number | string; nickname?: string; roles?: string[] };
      currentRole?: string;
      headers?: Record<string, string>;
      query?: Record<string, string>;
      body?: Record<string, unknown>;
    } = {},
  ) => {
    const handler = registeredActions[name];
    if (!handler) throw new Error(`Action ${name} not registered`);
    const ctx: any = {
      db,
      request: {
        method: opts.method ?? 'GET',
        headers: opts.headers ?? {},
        query: opts.query ?? {},
        body: opts.body ?? {},
      },
      headers: opts.headers ?? {},
      action: { params: { ...(opts.query ?? {}), values: opts.body ?? {} } },
      state: {
        currentUser: opts.user,
        currentRole: opts.currentRole ?? opts.user?.roles?.[0],
        currentRoles: opts.user?.roles,
      },
      status: 200,
      body: undefined,
    };
    await handler(ctx, async () => {});
    const unwrapped =
      ctx.body && typeof ctx.body === 'object' && 'data' in ctx.body && ctx.body.data !== undefined
        ? ctx.body.data
        : ctx.body;
    return { status: ctx.status as number, body: unwrapped, raw: ctx.body };
  };

  return { db, app, rolesUsers, invokeAction };
}
