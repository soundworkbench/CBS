import type { Database } from '@nocobase/database';
import { execSql } from './db';

const timestampColumns = ['created_at', 'updated_at', 'createdAt', 'updatedAt'] as const;
type TimestampColumn = typeof timestampColumns[number];
type TimestampMap = Map<string, TimestampColumn[]>;

// Each plugin database is initialized independently. Refresh the snapshot on every load.
const initialized = new WeakMap<Database, TimestampMap>();

async function readTimestamps(db: Database, transaction?: unknown, table?: string) {
  const rows = await execSql(db, `SELECT c.table_name, c.column_name, c.column_default IS NULL AS needs_default
    FROM information_schema.columns c
    JOIN information_schema.tables t USING (table_schema, table_name)
    WHERE c.table_schema = current_schema() AND t.table_type = 'BASE TABLE'
      AND left(c.table_name, 4) = 'qms_'
      AND c.column_name IN ('created_at', 'updated_at', 'createdAt', 'updatedAt')
      ${table ? 'AND c.table_name = $1' : ''}
    ORDER BY c.table_name, c.ordinal_position`, table ? [table] : [], transaction);
  const columns: TimestampMap = new Map();
  const statements: string[] = [];
  for (const row of rows) {
    const name = String(row.table_name);
    const column = timestampColumns.find(key => key === row.column_name);
    if (!/^qms_[a-z0-9_]+$/.test(name) || !column) continue;
    const names = columns.get(name) ?? [];
    names.push(column);
    columns.set(name, names);
    if (row.needs_default) {
      statements.push(`ALTER TABLE "${name}" ALTER COLUMN "${column}" SET DEFAULT NOW()`);
    }
  }
  return { columns, statements };
}

export async function ensureTimestampDefaults(db: Database) {
  const { columns, statements } = await readTimestamps(db);
  for (const sql of statements) await execSql(db, sql);
  initialized.set(db, columns);
  return statements;
}

// Append only physical columns not already bound by the caller (e.g. RMA's SLA start).
export async function insertTimestamps(
  db: Database, table: string, transaction: unknown, ...provided: TimestampColumn[]
) {
  const schema = initialized.get(db) ?? (await readTimestamps(db, transaction, table)).columns;
  const names = (schema.get(table) ?? []).filter(name => !provided.includes(name));
  return {
    columns: names.map(name => `, "${name}"`).join(''),
    values: ', NOW()'.repeat(names.length),
  };
}
