import { vi } from 'vitest';

type Values = Record<string | symbol, unknown>;
type Options = { where?: Values; transaction?: object; hooks?: boolean; raw?: boolean; limit?: number; offset?: number;
  conflictAttributes?: string[]; updateOnDuplicate?: string[];
  order?: string[][]; attributes?: Array<string | [{ sql: string }, string]> };

function matches(row: Values, where: Values = {}) {
  const conditions = where[Symbol.for('and')];
  if (Array.isArray(conditions) && !conditions.every((filter) => matches(row, filter))) return false;
  const alternatives = where[Symbol.for('or')];
  if (Array.isArray(alternatives) && !alternatives.some((filter) => matches(row, filter))) return false;
  return Object.entries(where).every(([key, value]) => {
    if (value === null) return row[key] === null || row[key] === undefined;
    if (value instanceof Date) return row[key] != null && Number(row[key]) === value.getTime();
    if (value && typeof value === 'object') {
      const operators = value as Record<symbol, unknown>;
      const allowed = operators[Symbol.for('in')];
      const excluded = operators[Symbol.for('notIn')];
      const before = operators[Symbol.for('lt')];
      const after = operators[Symbol.for('gt')];
      const earliest = operators[Symbol.for('gte')];
      const latest = operators[Symbol.for('lte')];
      const pattern = operators[Symbol.for('like')];
      const insensitivePattern = operators[Symbol.for('iLike')];
      if (key === 'payload_json' && value && typeof value === 'object' &&
        !Object.getOwnPropertySymbols(value).length) {
        const payload = (row.payload_json ?? {}) as Values;
        return Object.entries(value).some(([field, condition]) => {
          const nested = condition as Record<symbol, unknown>;
          const nestedPattern = nested[Symbol.for('like')] ?? nested[Symbol.for('iLike')];
          return typeof nestedPattern === 'string' && String(payload[field] ?? '').toLowerCase()
            .includes(nestedPattern.slice(1, -1).toLowerCase());
        });
      }
      if (Array.isArray(allowed)) return allowed.includes(row[key]);
      if (Array.isArray(excluded)) return row[key] != null && !excluded.includes(row[key]);
      if (before !== undefined) {
        if (row[key] == null) return false;
        if (key === 'id') return BigInt(String(row[key])) < BigInt(String(before));
        return key === 'edition_key' ? String(row[key]) < String(before) : Number(row[key]) < Number(before);
      }
      if (after !== undefined) return Number(row[key]) > Number(after);
      if (earliest !== undefined || latest !== undefined) {
        const value = row[key];
        if (value == null) return false;
        const time = typeof value === 'string' ? Date.parse(value) : Number(value);
        return (earliest === undefined || time >= Number(earliest)) && (latest === undefined || time <= Number(latest));
      }
      if (typeof pattern === 'string') return String(row[key]).includes(pattern.slice(1, -1));
      if (typeof insensitivePattern === 'string') return String(row[key]).toLowerCase().includes(insensitivePattern.slice(1, -1).toLowerCase());
    }
    return row[key] === value;
  });
}

function sorted<T extends { values: Values }>(rows: T[], order?: string[][]) {
  if (!order) return rows;
  return rows.sort((a, b) => {
    for (const [field, direction] of order) {
      const first = a.values[field];
      const second = b.values[field];
      if (first === second) continue;
      if (direction.endsWith('NULLS LAST') && (first == null || second == null)) return first == null ? 1 : -1;
      const comparison = typeof first === 'number' || first instanceof Date || field === 'seq_id'
        ? Number(first) - Number(second) : String(first).localeCompare(String(second));
      if (comparison) return direction.startsWith('DESC') ? -comparison : comparison;
    }
    return 0;
  });
}

function projected(values: Values, attributes: Options['attributes']) {
  if (!attributes) return values;
  const row: Values = {};
  for (const field of attributes) {
    if (typeof field === 'string') row[field] = values[field];
    else {
      const [{ sql }, alias] = field;
      const payload = (values[alias] ?? {}) as Values;
      row[alias] = Object.fromEntries([...sql.matchAll(/"([\w]+)" json\b/g)]
        .map(([, key]) => [key, payload[key] ?? null]));
    }
  }
  return row;
}

function fakeModel(name: string, autoGenId: boolean) {
  return class Model {
    static rows: Model[] = [];
    static nextId = 1;
    static queryInterface = {
      describeTable: vi.fn(async (_table: string) => ({ source_id: { type: 'TEXT' } })),
      changeColumn: vi.fn(),
    };
    static getTableName() { return name; }
    static hooks = new Map<string, (...args: unknown[]) => void>();
    constructor(public values: Values) {}

    static addHook(event: string, _name: string, handler: (...args: unknown[]) => void) {
      this.hooks.set(event, handler);
    }
    static async create(values: Values, options: Options) {
      await Promise.resolve();
      if (options.hooks !== false) this.hooks.get('beforeCreate')?.(values, options);
      const row = new this({ ...(autoGenId ? { id: this.nextId++ } : {}), ...values });
      this.rows.push(row);
      return row;
    }
    static async bulkCreate(rows: Values[], options: Options) {
      if (options.hooks !== false) this.hooks.get('beforeBulkCreate')?.(rows, options);
      const { conflictAttributes, updateOnDuplicate } = options;
      for (const values of rows) {
        const existing = conflictAttributes && this.rows.find(row =>
          conflictAttributes.every(field => row.values[field] === values[field]));
        if (existing) {
          if (!updateOnDuplicate) throw new Error('duplicate key');
          for (const field of updateOnDuplicate) existing.values[field] = values[field];
        } else {
          this.rows.push(new this({ ...(autoGenId ? { id: this.nextId++ } : {}), ...values }));
        }
      }
      return rows;
    }
    static async update(values: Values, options: Options) {
      if (options.hooks !== false) this.hooks.get('beforeBulkUpdate')?.(options);
      const rows = this.rows.filter((row) => matches(row.values, options.where));
      for (const row of rows) Object.assign(row.values, values);
      return [rows.length];
    }
    static async destroy(options: Options) {
      if (options.hooks !== false) this.hooks.get('beforeBulkDestroy')?.(options);
      const count = this.rows.length;
      this.rows = this.rows.filter((row) => !matches(row.values, options.where));
      return count - this.rows.length;
    }
    static async increment(_field: string, _options: Options) {}
    static async findAll(options: Options) {
      const rows = sorted(this.rows.filter((row) => matches(row.values, options.where)), options.order);
      const offset = options.offset ?? 0;
      const page = rows.slice(offset, options.limit === undefined ? undefined : offset + options.limit);
      return options.raw ? page.map((row) => projected(row.get(), options.attributes)) : page;
    }
    static async count(options: Options) {
      return this.rows.filter((row) => matches(row.values, options.where)).length;
    }
    static async findOne(options: Options) {
      return sorted(this.rows.filter((row) => matches(row.values, options.where)), options.order)[0] ?? null;
    }
    static async findOrCreate(options: Options & { defaults: Values }) {
      const found = this.rows.find((row) => matches(row.values, options.where));
      if (found) return [found, false] as const;
      const row = new this({ id: this.nextId++, ...options.where, ...options.defaults });
      this.rows.push(row);
      return [row, true] as const;
    }
    get() { return this.values; }
    async update(values: Values, options: Options) {
      await Promise.resolve();
      if (options.hooks !== false) Model.hooks.get('beforeUpdate')?.(this, options);
      Object.assign(this.values, values);
    }
    async save(options: Options) {
      if (options.hooks !== false) Model.hooks.get('beforeSave')?.(this, options);
    }
  };
}

type Definition = {
  name: string;
  autoGenId?: boolean;
  loadedFromCollectionManager: boolean;
  uiManageable: boolean;
  readOnly: boolean;
  fields: Array<{ name: string; interface: string; uiSchema: unknown }>;
};

function collection(definition: Definition) {
  const model = fakeModel(definition.name, definition.autoGenId !== false);
  return {
    name: definition.name, options: definition, model,
    repository: { update: (values: Values, options: Options) => model.update(values, options) },
    sync: vi.fn(async (_options: unknown) => {}),
  };
}

export class FakeDatabase {
  collections = new Map<string, ReturnType<typeof collection>>();
  enqueueDb2cm = vi.fn();
  sync = vi.fn();
  private listeners: Array<(value: ReturnType<typeof collection>) => void> = [];
  sequelize = {
    getDialect: () => 'postgres',
    literal: (sql: string) => ({ sql }),
    query: vi.fn().mockResolvedValue([]),
    transaction: async <T>(
      options: Values | ((transaction: object) => Promise<T>), callback?: (transaction: object) => Promise<T>,
    ) => {
      const snapshots = [...this.collections.values()].map(({ model }) => ({
        model, sequence: model.nextId, rows: model.rows.map((row) => new model(structuredClone(row.values))),
      }));
      try {
        return await (typeof options === 'function' ? options : callback!)({ LOCK: { UPDATE: 'UPDATE' } });
      } catch (error) {
        for (const { model, sequence, rows } of snapshots) {
          model.rows = rows;
          model.nextId = sequence;
        }
        throw error;
      }
    },
  };
  on(_event: 'afterDefineCollection', listener: (value: ReturnType<typeof collection>) => void) {
    this.listeners.push(listener);
  }
  collection(definition: Definition) {
    const value = collection(definition);
    this.collections.set(definition.name, value);
    if (definition.uiManageable) this.enqueueDb2cm(definition.name);
    for (const listener of this.listeners) listener(value);
    return value;
  }
  roleGrants = new Map<string, string[]>();
  getRepository(name: string) {
    if (name !== 'rolesUsers') return undefined;
    return { find: async ({ filter }: { filter: { userId: string } }) =>
      (this.roleGrants.get(String(filter.userId)) ?? []).map((roleName) => ({ roleName })) };
  }
  getCollection(name: string) { return this.collections.get(name); }
}
