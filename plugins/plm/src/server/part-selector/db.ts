import type { Database } from '@nocobase/database';

export type Row = Record<string, unknown>;
type Bind = Record<string, string | number | null | string[]>;

export type PartSelectorTransaction = object;

export async function selectRows(
  db: Database,
  sql: string,
  bind: Bind = {},
  transaction?: PartSelectorTransaction,
): Promise<Row[]> {
  const [rows] = await db.sequelize.query(sql, { bind, transaction });
  return rows as Row[];
}

export class PartSelectorError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}
