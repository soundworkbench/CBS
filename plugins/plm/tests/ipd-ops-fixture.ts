import { IPD_OPS_COLLECTIONS } from '../src/server/ipd-ops/collections';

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

export function createMockDb(extra: string[] = []) {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  let autoId = 1;
  let txCount = 0;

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
      async findAll(options: Record<string, any> = {}) {
        let rows = getRows().filter((r) => matchesWhere(r, options.where));
        if (Array.isArray(options.order)) {
          rows = [...rows].sort((a, b) => {
            for (const [field, dir] of options.order) {
              const av = a[field];
              const bv = b[field];
              const mult = String(dir).toUpperCase() === 'DESC' ? -1 : 1;
              if (av === bv) continue;
              return (av > bv ? 1 : -1) * mult;
            }
            return 0;
          });
        }
        return rows.map(wrap);
      },
      async findOne(options: Record<string, any> = {}) {
        return (await this.findAll(options))[0] ?? null;
      },
      async create(values: Record<string, any>) {
        const now = new Date('2026-12-10T02:00:00.000Z');
        const row = {
          id: autoId++,
          createdAt: now,
          updatedAt: now,
          ...structuredClone(values),
        };
        getRows().push(row);
        return wrap(row);
      },
      async update(values: Record<string, any>, options: Record<string, any> = {}) {
        let count = 0;
        const rows = getRows();
        for (let i = 0; i < rows.length; i++) {
          if (matchesWhere(rows[i]!, options.where)) {
            rows[i] = { ...rows[i]!, ...structuredClone(values), updatedAt: new Date() };
            count += 1;
          }
        }
        return [count];
      },
      async destroy(options: Record<string, any> = {}) {
        const rows = getRows();
        const remaining = rows.filter((r) => !matchesWhere(r, options.where));
        const removed = rows.length - remaining.length;
        tables.set(name, remaining);
        return removed;
      },
    };
  }

  for (const col of IPD_OPS_COLLECTIONS) {
    const name = String((col as any).name);
    collections.set(name, { name, model: makeModel(name) });
  }
  for (const name of extra) collections.set(name, { name, model: makeModel(name) });
  collections.set('rd_workbox_audit_logs', { model: makeModel('rd_workbox_audit_logs') });
  collections.set('rd_plm_ecrs', { name: 'rd_plm_ecrs', model: makeModel('rd_plm_ecrs') });

  return {
    get txCount() {
      return txCount;
    },
    sequelize: {
      getDialect: () => 'sqlite',
      async transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
        txCount += 1;
        return fn({ id: txCount });
      },
    },
    getCollection(name: string) {
      return collections.get(name) ?? null;
    },
  } as any;
}
