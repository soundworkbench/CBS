import { randomBytes } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import postgres from 'postgres';
import type { Database, Query, Row } from '../src/server/database';
import { applyPlanningSchema } from '../src/server/migrations/schema';
import { openDatabase } from '../scripts/postgres';

async function realPostgresFixture(port: number) {
  const host = { host: '127.0.0.1', port, user: 'postgres', max: 1, onnotice: () => {} };
  const maintenance = postgres({ ...host, database: 'postgres' });
  const database = 'w1_fixture_' + randomBytes(8).toString('hex');
  await maintenance`CREATE DATABASE ${maintenance(database)}`;
  const url = new URL('postgresql://127.0.0.1');
  url.port = String(port);
  url.username = host.user;
  url.pathname = database;
  const { db, close: disconnect } = openDatabase(url.href);
  const close = async () => {
    try {
      await disconnect();
      await maintenance`DROP DATABASE ${maintenance(database)}`;
    } finally { await maintenance.end(); }
  };
  try {
    await applyPlanningSchema(db);
    return { db, pg: { exec: (sql: string) => db.query(sql) }, close };
  } catch (error) {
    await close();
    throw error;
  }
}

export async function postgresFixture() {
  if (process.env.PLANNING_CI_POSTGRES_PORT) {
    return realPostgresFixture(Number(process.env.PLANNING_CI_POSTGRES_PORT));
  }
  const pg = new PGlite();
  const query = (conn: Pick<PGlite, 'query'>): Query => async <T extends Row>(sql: string, params?: unknown[]) =>
    (await conn.query<T>(sql, params)).rows;
  const db: Database = {
    query: query(pg),
    transaction: (run) => pg.transaction((transaction) => run(query(transaction))),
  };
  await applyPlanningSchema(db);
  return { db, pg, close: () => pg.close() };
}
