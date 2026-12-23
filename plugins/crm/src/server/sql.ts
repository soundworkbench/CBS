import type { Database } from '@nocobase/database';

export class CrmServiceError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
  }
}

export interface SqlQueryResult<T = Record<string, unknown>> {
  rows: T[];
}

export interface SqlRunner {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<SqlQueryResult<T>>;
}

export interface SqlClient extends SqlRunner {
  transaction<T>(fn: (tx: SqlRunner) => Promise<T>): Promise<T>;
}

function normalizeQueryResult<T>(raw: unknown): SqlQueryResult<T> {
  if (raw && typeof raw === 'object') {
    if (Array.isArray(raw)) {
      const first = raw[0];
      if (Array.isArray(first)) return { rows: first as T[] };
      return { rows: raw as T[] };
    }
    if ('rows' in raw && Array.isArray((raw as { rows: unknown }).rows)) {
      return { rows: (raw as { rows: T[] }).rows };
    }
  }
  return { rows: [] };
}

type RawSequelizeQuery = (
  sql: string,
  options: { bind?: unknown[]; transaction?: object },
) => Promise<unknown>;

export function createSequelizeSqlClient(db: Database): SqlClient {
  const exec = db.sequelize.query.bind(db.sequelize) as unknown as RawSequelizeQuery;
  return {
    async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
      const raw = await exec(sql, { bind: params });
      return normalizeQueryResult<T>(raw);
    },
    async transaction<T>(fn: (tx: SqlRunner) => Promise<T>) {
      return db.sequelize.transaction(async transaction => {
        const runner: SqlRunner = {
          async query<R = Record<string, unknown>>(sql: string, params: unknown[] = []) {
            const raw = await exec(sql, { bind: params, transaction });
            return normalizeQueryResult<R>(raw);
          },
        };
        return fn(runner);
      });
    },
  };
}
