import type { Database } from '@nocobase/database';
import { QmsAccessError, toPlainRow } from './access-control/errors';

type RawRow = Record<string, unknown>;

export async function execSql(
  db: Database,
  sql: string,
  bind: unknown[] = [],
  transaction?: unknown,
): Promise<RawRow[]> {
  if (!db?.sequelize || typeof db.sequelize.query !== 'function') {
    throw new QmsAccessError('DB_UNAVAILABLE', 500, '质量工作台数据库连接不可用');
  }
  const result = await db.sequelize.query(sql, {
    bind,
    ...(transaction ? { transaction } : {}),
  } as Record<string, unknown>);
  if (Array.isArray(result)) {
    if (Array.isArray(result[0])) {
      return (result[0] as unknown[]).map((row) => toPlainRow(row));
    }
    return (result as unknown[]).map((row) => toPlainRow(row));
  }
  if (result && typeof result === 'object' && Array.isArray((result as { rows?: unknown[] }).rows)) {
    return ((result as { rows: unknown[] }).rows).map((row) => toPlainRow(row));
  }
  return [];
}

export async function withQmsTransaction<T>(
  db: Database,
  fn: (transaction?: unknown) => Promise<T>,
): Promise<T> {
  const seq = db?.sequelize as
    | { transaction?: <R>(cb: (t: unknown) => Promise<R>) => Promise<R> }
    | undefined;
  if (seq && typeof seq.transaction === 'function') {
    return seq.transaction((t) => fn(t));
  }
  return fn(undefined);
}

export function requireQmsTransaction<T>(db: Database, fn: (tx: unknown) => Promise<T>) {
  return withQmsTransaction(db, tx => {
    if (!tx) throw new QmsAccessError('DB_UNAVAILABLE', 500, '质量工作台事务不可用');
    return fn(tx);
  });
}
