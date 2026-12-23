import { registerInsightActionsCollections, type DataApiClientDeps } from '../src/server/insight-actions/index';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (Array.isArray(v)) {
      if (!v.includes(row[k])) return false;
    } else if (row[k] !== v) {
      return false;
    }
  }
  return true;
}

export function createMockDb(
  options: {
    dialect?: 'postgres' | 'sqlite';
    userRoles?: Array<{ userId: number | string; roleName: string }>;
    seedTables?: Record<string, Array<Record<string, any>>>;
    omitRolesCollection?: boolean;
  } = {},
) {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  const executedSql: string[] = [];
  let autoId = 1;
  let txCount = 0;

  if (options.userRoles) {
    tables.set('rolesUsers', options.userRoles.map((r) => ({ ...r })));
  }
  if (options.seedTables) {
    for (const [tName, rows] of Object.entries(options.seedTables)) {
      tables.set(
        tName,
        rows.map((r) => ({ id: r.id ?? autoId++, ...structuredClone(r) })),
      );
    }
  }

  function makeModel(name: string) {
    const getRows = () => {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    };
    const wrap = (row: Record<string, any>) => ({
      ...row,
      toJSON: () => structuredClone(row),
    });

    return {
      async findAll(opts: Record<string, any> = {}) {
        let rows = getRows().filter((r) => matchesWhere(r, opts.where));
        if (Array.isArray(opts.order)) {
          rows = [...rows].sort((a, b) => {
            for (const [field, dir] of opts.order) {
              const av = a[field];
              const bv = b[field];
              const mult = String(dir).toUpperCase() === 'DESC' ? -1 : 1;
              if (av === bv) continue;
              if (av === undefined || av === null) return 1 * mult;
              if (bv === undefined || bv === null) return -1 * mult;
              return (av > bv ? 1 : -1) * mult;
            }
            return 0;
          });
        }
        return rows.map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        const rows = getRows();
        if (name === 'rd_insight_recommendations') {
          if (values.rec_code && rows.some((r) => r.rec_code === values.rec_code)) {
            const e: any = new Error('duplicate key uq_rd_ins_rec_code');
            e.code = '23505';
            throw e;
          }
          if (values.dedup_key && rows.some((r) => r.dedup_key === values.dedup_key)) {
            const e: any = new Error('duplicate key uq_rd_ins_rec_dedup');
            e.code = '23505';
            throw e;
          }
        }
        const key = { rd_plm_requirements: 'req_no', rd_tech_trl_assessments: 'tech_code',
          rd_ipd_tasks: 'task_code', rd_business_cases: 'project_code' }[name];
        if (key && rows.some((row) => row[key] === values[key] && row.scenario === values.scenario)) {
          throw Object.assign(new Error('duplicate target code'), { code: '23505' });
        }
        if (name === 'rd_insight_sync_watermarks') {
          if (values.section && rows.some((r) => r.section === values.section)) {
            const e: any = new Error('duplicate key uq_rd_ins_wm_section');
            e.code = '23505';
            throw e;
          }
        }
        const now = new Date('2026-12-10T08:00:00.000Z');
        const row = { id: autoId++, createdAt: now, updatedAt: now, ...structuredClone(values) };
        rows.push(row);
        return wrap(row);
      },
      async upsert(values: Record<string, any>) {
        const existing = getRows().find((row) => row.section === values.section);
        if (!existing) return [await this.create(values), true];
        Object.assign(existing, structuredClone(values));
        return [wrap(existing), false];
      },
      async update(values: Record<string, any>, opts: Record<string, any> = {}) {
        const rows = getRows();
        let affected = 0;
        for (const r of rows) {
          if (matchesWhere(r, opts.where)) {
            Object.assign(r, structuredClone(values));
            affected += 1;
          }
        }
        return [affected];
      },
    };
  }

  const db: any = {
    collection(def: any) {
      collections.set(def.name, { ...def, model: makeModel(def.name) });
    },
    getCollection(name: string) {
      if (name === 'rolesUsers' && options.omitRolesCollection) return null;
      if (collections.has(name)) return collections.get(name);
      if (tables.has(name) || name === 'rolesUsers') {
        const col = { name, model: makeModel(name) };
        collections.set(name, col);
        return col;
      }
      return null;
    },
    sequelize: {
      getDialect: () => options.dialect ?? 'postgres',
      async query(sql: string) {
        executedSql.push(sql);
        return [[], {}];
      },
      async transaction(fn: (tx: any) => Promise<any>) {
        txCount += 1;
        const snapshot = new Map<string, Array<Record<string, any>>>();
        for (const [k, v] of tables.entries()) snapshot.set(k, structuredClone(v));
        const tx = { LOCK: { UPDATE: 'UPDATE' } };
        try {
          return await fn(tx);
        } catch (err) {
          tables.clear();
          for (const [k, v] of snapshot.entries()) tables.set(k, v);
          throw err;
        }
      },
    },
    _tables: tables,
    _executedSql: executedSql,
    _getTxCount: () => txCount,
  };

  registerInsightActionsCollections(db);
  for (const aux of [
    'rd_intel_signals',
    'rd_plm_parts',
    'rd_projects',
    'rd_rma_feedbacks',
    'rd_plm_compliance_certs',
    'rd_tech_trl_assessments',
    'rd_business_cases',
    'rd_plm_requirements',
    'rd_ipd_tasks',
    'rd_plm_part_params',
  ]) {
    if (!db.getCollection(aux)) {
      db.collection({ name: aux, fields: [] });
    }
  }
  return db;
}

function makeCtx(opts: {
  user?: Record<string, any> | null;
  query?: Record<string, any>;
  body?: Record<string, any>;
  headers?: Record<string, string>;
  state?: Record<string, any>;
}) {
  const ctx: any = {
    status: 200,
    body: null,
    headers: opts.headers ?? {},
    request: { query: opts.query ?? {}, body: opts.body ?? {}, headers: opts.headers ?? {} },
    action: { params: { ...(opts.query ?? {}), values: opts.body } },
    state: {
      ...(opts.state ?? {}),
      ...(opts.user !== undefined ? { currentUser: opts.user } : {}),
    },
  };
  return ctx;
}

export async function callAction(
  actions: Record<string, any>,
  name: string,
  ctxOpts: Parameters<typeof makeCtx>[0],
) {
  const ctx = makeCtx(ctxOpts);
  await actions[name](ctx, async () => {});
  return {
    status: ctx.status as number,
    rawBody: ctx.body,
    body: ctx.body && typeof ctx.body === 'object' && 'data' in ctx.body ? ctx.body.data : ctx.body,
  };
}


export function mockDataApi(
  upstream: Record<string, unknown[]>,
): DataApiClientDeps & { fetchImpl: typeof fetch } {
  return {
    env: { INSIGHT_CENTER_DATA_API_TOKEN: 'test-insight-fixture' },
    dnsLookup: async () => [{ address: '203.0.113.10', family: 4 }],
    fetchImpl: async (url) => {
      const section = new URL(String(url)).pathname.split('/').at(-1)!;
      return Response.json({ items: upstream[section] ?? [] });
    },
  };
}
