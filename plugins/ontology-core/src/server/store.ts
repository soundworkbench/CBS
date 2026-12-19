import type { RoleGrant } from '../../../workbench-shell/src/server/roles';
import { ActionError } from './authorization';
import { NATIVE_COLLECTIONS, TABLE, type TableName } from './collections';

type Values = Record<string, unknown>;
type Transaction = object;
interface ModelRow { get(options: { plain: true }): Values }
interface Model {
  count?(options: Values): Promise<number>;
  findOne(options: Values): Promise<ModelRow | null>;
  findAll(options: Values): Promise<ModelRow[]>;
  create(values: Values, options: Values): Promise<ModelRow>;
  update(values: Values, options: Values): Promise<[number]>;
  addHook(event: string, name: string, fn: (...args: unknown[]) => void): void;
}

export interface HostDatabase {
  collection(options: object): { model: Model };
  getCollection(name: string): { model: Model } | undefined;
  getRepository(name: string): {
    find(options: Values): Promise<RoleGrant[]>;
  } | undefined;
  sync(): Promise<unknown>;
  sequelize: {
    transaction<T>(options: Values, fn: (transaction: Transaction) => Promise<T>): Promise<T>;
    query(sql: string, options?: Values): Promise<unknown>;
    getDialect(): string;
    col?(field: string): object;
    fn?(name: string, ...args: unknown[]): object;
    where?(expression: object, comparison: object): object;
  };
}

export interface Reader {
  one<T>(table: TableName, where?: Values, order?: string[][]): Promise<T | null>;
  list<T>(table: TableName, where: Values, order: string[][], limit: number, offset: number, attributes?: readonly string[]): Promise<T[]>;
}

export interface Writer extends Reader {
  insert(table: TableName, values: Values): Promise<void>;
  update(table: TableName, where: Values, values: Values): Promise<boolean>;
}

export async function* scanRows<T>(
  reader: Reader, table: TableName, where: Values, attributes?: readonly string[],
) {
  const size = 500;
  for (let offset = 0; ; offset += size) {
    const rows = await reader.list<T>(table, where, [['id', 'ASC']], size, offset, attributes);
    yield* rows;
    if (rows.length < size) return;
  }
}

export interface Store extends Reader {
  count(table: TableName, where: Values): Promise<number>;
  entitySearch(keyword: string): Values;
  write<T>(callback: (transaction: Writer) => Promise<T>): Promise<T>;
}

export class NativeStore implements Store {
  private readonly writing = new WeakSet<Transaction>();
  private readonly read: Reader;

  constructor(private readonly db: HostDatabase) {
    this.read = this.access();
  }

  protect(table: TableName, model: Model) {
    const assertAction = (options: unknown) => {
      const transaction = (options as { transaction?: Transaction } | undefined)?.transaction;
      if (!transaction || !this.writing.has(transaction)) {
        throw new ActionError(403, 'Use an authorized ontology action');
      }
    };
    const deny = () => { throw new ActionError(403, 'Ontology records cannot be deleted or audit entries edited'); };
    model.addHook('beforeCreate', 'ontology-create', (_row, options) => assertAction(options));
    model.addHook('beforeBulkCreate', 'ontology-bulk-create', (_rows, options) => assertAction(options));
    model.addHook('beforeUpdate', 'ontology-update', (_row, options) => table === TABLE.audit ? deny() : assertAction(options));
    model.addHook('beforeBulkUpdate', 'ontology-bulk-update', (options) => table === TABLE.audit ? deny() : assertAction(options));
    model.addHook('beforeUpsert', 'ontology-upsert', deny);
    model.addHook('beforeDestroy', 'ontology-destroy', deny);
    model.addHook('beforeBulkDestroy', 'ontology-bulk-destroy', deny);
  }

  private model(table: TableName) {
    const model = this.db.getCollection(table)?.model;
    if (!model) throw new Error('Ontology collection is unavailable');
    return model;
  }

  private access(transaction?: Transaction): Writer {
    return {
      one: async <T>(table: TableName, where?: Values, order?: string[][]) => {
        const row = await this.model(table).findOne({ where, order, transaction });
        return row ? row.get({ plain: true }) as T : null;
      },
      list: async <T>(table: TableName, where: Values, order: string[][], limit: number, offset: number, attributes?: readonly string[]) => {
        const rows = await this.model(table).findAll({ where, order, limit, offset, transaction, attributes });
        return rows.map((row) => row.get({ plain: true }) as T);
      },
      insert: async (table, values) => {
        await this.model(table).create(values, { transaction });
      },
      update: async (table, where, values) => {
        const [count] = await this.model(table).update(values, { where, transaction });
        return count === 1;
      },
    };
  }

  one<T>(table: TableName, where?: Values, order?: string[][]) {
    return this.read.one<T>(table, where, order);
  }

  list<T>(table: TableName, where: Values, order: string[][], limit: number, offset: number, attributes?: readonly string[]) {
    return this.read.list<T>(table, where, order, limit, offset, attributes);
  }

  count(table: TableName, where: Values) {
    const model = this.model(table);
    if (!model.count) throw new Error('Model counting unavailable');
    return model.count({ where });
  }

  entitySearch(keyword: string) {
    // Use Sequelize expressions so %, _ and backslashes remain literal search text.
    const sql = this.db.sequelize;
    const position = sql.getDialect() === 'postgres' ? 'strpos' : 'instr';
    const contains = (field: string) => {
      if (!sql.fn || !sql.col || !sql.where) throw new Error('Entity search unavailable');
      return sql.where(sql.fn(position, sql.fn('lower', sql.col(field)), sql.fn('lower', keyword)),
        { [Symbol.for('gt')]: 0 });
    };
    return { [Symbol.for('or')]: [contains('canonical_code'), contains('display_name')] };
  }

  async write<T>(callback: (transaction: Writer) => Promise<T>): Promise<T> {
    const dialect = this.db.sequelize.getDialect();
    if (dialect !== 'postgres' && dialect !== 'sqlite') {
      throw new ActionError(503, 'Ontology writes require PostgreSQL or SQLite');
    }
    const options = dialect === 'sqlite' ? { type: 'IMMEDIATE' } : { isolationLevel: 'READ COMMITTED' };
    return this.db.sequelize.transaction(options, async (transaction) => {
      // Serialize audit heads, first-time identity creation and review writes before reading state.
      if (dialect === 'postgres') {
        await this.db.sequelize.query('SELECT pg_advisory_xact_lock(18247, 74532)', { transaction });
      }
      this.writing.add(transaction);
      try {
        return await callback(this.access(transaction));
      } finally {
        this.writing.delete(transaction);
      }
    });
  }
}

export function isNativeOntologyResource(resourceName: unknown) {
  return typeof resourceName === 'string' && resourceName.split('.').some((part) => NATIVE_COLLECTIONS.has(part));
}
