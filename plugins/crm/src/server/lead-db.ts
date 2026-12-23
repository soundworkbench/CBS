import type { Database } from '@nocobase/database';

type QueryFn = (
  sql: string,
  options?: { transaction?: object; bind?: unknown[] },
) => Promise<unknown>;

export async function queryRows<T extends Record<string, unknown> = Record<string, unknown>>(
  db: Database,
  sql: string,
  bind: unknown[] = [],
  transaction?: object,
): Promise<T[]> {
  const fn = db.sequelize.query as unknown as QueryFn;
  const result = await fn.call(db.sequelize, sql, transaction ? { transaction, bind } : { bind });
  if (Array.isArray(result)) {
    const first = result[0];
    if (Array.isArray(first)) return first as T[];
    return result as T[];
  }
  if (result && typeof result === 'object' && Array.isArray((result as { rows?: unknown }).rows)) {
    return (result as { rows: T[] }).rows;
  }
  return [];
}

export async function withTransaction<T>(
  db: Database,
  run: (tx: object) => Promise<T>,
): Promise<T> {
  return db.sequelize.transaction(run);
}
