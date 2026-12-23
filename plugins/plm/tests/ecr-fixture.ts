function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (row[k] !== v) return false;
  }
  return true;
}

export function createEcrMockDb() {
  const tables = new Map<string, Array<Record<string, any>>>();
  let autoId = 1;

  function makeModel(name: string) {
    const getRows = () => {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    };
    return {
      async findAll() {
        return [...getRows()];
      },
      async findOne(opts?: { where?: Record<string, any> }) {
        return getRows().find((r) => matchesWhere(r, opts?.where)) ?? null;
      },
      async create(values: Record<string, any>) {
        const now = new Date();
        const row = { id: autoId++, createdAt: now, updatedAt: now, ...values };
        getRows().push(row);
        return row;
      },
      async update(values: Record<string, any>, opts?: { where?: Record<string, any> }) {
        let count = 0;
        for (const r of getRows()) {
          if (matchesWhere(r, opts?.where)) {
            Object.assign(r, values, { updatedAt: new Date() });
            count++;
          }
        }
        return [count];
      },
    };
  }

  tables.set('users', [ACTOR_INIT, ACTOR_DQE, ACTOR_PM, ACTOR_PJM, ACTOR_OTHER, ACTOR_ADMIN]
    .map(actor => ({ id: actor.userId, nickname: actor.name })));
  const collections = new Map<string, any>();
  for (const name of [
    'users',
    'rd_workbox_audit_logs',
    'rd_plm_ecrs',
    'rd_workbox_audit_logs',
    'rd_plm_ecns',
    'rd_plm_parts',
    'rd_plm_bom_headers',
    'rd_plm_bom_rows',
    'rd_plm_compliance_certs',
    'rd_plm_quality_issues',
  ]) {
    collections.set(name, { model: makeModel(name) });
  }

  return {
    getCollection: (name: string) => collections.get(name),
    sequelize: {
      transaction: async <T>(fn: (tx: any) => Promise<T>) => fn({ LOCK: { UPDATE: 'UPDATE' } }),
    },
    tables,
  } as any;
}

export const ACTOR_INIT = { userId: 'u_init', name: '张工' };
export const ACTOR_DQE = { userId: 'u_dqe', name: '李质量' };
export const ACTOR_PM = { userId: 'u_pm', name: '王产品' };
export const ACTOR_PJM = { userId: 'u_pjm', name: '赵项目' };
export const ACTOR_OTHER = { userId: 'u_other', name: '路人甲' };
export const ACTOR_ADMIN = { userId: 'u_admin', name: '管理员' };
