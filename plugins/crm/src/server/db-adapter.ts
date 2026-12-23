import type { Database } from '@nocobase/database';

export type SqlRow = Record<string, unknown>;

export function extractSqlRows(result: unknown): SqlRow[] {
  if (Array.isArray(result)) {
    const first = result[0];
    if (Array.isArray(first)) return first as SqlRow[];
    if (first && typeof first === 'object' && 'rows' in first && Array.isArray((first as { rows: unknown }).rows)) {
      return (first as { rows: SqlRow[] }).rows;
    }
    return result as SqlRow[];
  }
  if (result && typeof result === 'object' && 'rows' in result && Array.isArray((result as { rows: unknown }).rows)) {
    return (result as { rows: SqlRow[] }).rows;
  }
  return [];
}

export async function queryRows(
  db: Database,
  sql: string,
  bind: unknown[] = [],
  transaction?: object,
): Promise<SqlRow[]> {
  const result = await db.sequelize.query(sql, { bind, transaction });
  return extractSqlRows(result);
}

export async function runTransaction<T>(
  db: Database,
  fn: (transaction: object) => Promise<T>,
  existingTransaction?: object,
): Promise<T> {
  if (existingTransaction) return fn(existingTransaction);
  return db.sequelize.transaction(fn);
}
