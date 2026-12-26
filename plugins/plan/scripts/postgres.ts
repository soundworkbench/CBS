import postgres, { type Sql, type TransactionSql } from 'postgres';
import type { Database, Query } from '../src/server/database';

const query = (sql: Sql | TransactionSql): Query => async <T extends Record<string, unknown>>(statement: string, bind: unknown[] = []) =>
  await sql.unsafe<T[]>(statement, bind as never[]);

export function openDatabase(url: string) {
  const sql = postgres(url, { max: 1, connect_timeout: 10, onnotice: () => {}, debug: false });
  const db: Database = {
    query: query(sql),
    transaction: async (run) => await sql.begin((transaction) => run(query(transaction))) as Awaited<ReturnType<typeof run>>,
  };
  return { db, close: () => sql.end({ timeout: 3 }) };
}
