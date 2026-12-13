// The caller supplies an existing transaction-capable connection. No connection,
// host schema name, dataset or automatic cleanup hook is provided here.
export interface FixtureRecord {
  table: string;
  key: { column: string; value: string };
  provenance: Record<string, string | null>;
}

interface Store {
  transaction<T>(run: (tx: {
    query(sql: string, params: string[]): Promise<{ rows: unknown[] }>;
    rollback(): Promise<void>;
  }) => Promise<T>): Promise<T>;
}

function column(name: string) {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(name)) throw new Error('Invalid identifier');
  return '"' + name + '"';
}

function prepare(row: FixtureRecord) {
  const fields = Object.entries(row.provenance);
  if (!fields.length || !fields.some(([, v]) => typeof v === 'string' && v.trim()) ||
      fields.some(([key]) => key === row.key.column)) throw new Error('Explicit provenance required');
  const params: string[] = [];
  const clauses: [string, string | null][] = [[row.key.column, row.key.value], ...fields];
  const where = clauses.map(([key, value]) => {
    if (value === null && key !== row.key.column) return column(key) + ' IS NULL';
    if (typeof value !== 'string' || !value.trim()) throw new Error('Invalid fingerprint');
    params.push(value);
    return column(key) + ' = $' + params.length;
  });
  return { relation: column(row.table), filter: where.join(' AND '), params };
}

/** Remove only exact matches from a trusted, ordered fixture manifest.
 * Preview never deletes. A rehearsal executes all steps and rolls back.
 * Database errors propagate out of the transaction without continuing.
 */
export async function retireFixtures(
  db: Store,
  records: readonly FixtureRecord[],
  mode: 'preview' | 'rehearse' | 'apply' = 'rehearse',
) {
  if (!['preview', 'rehearse', 'apply'].includes(mode)) throw new Error('Invalid mode');
  const plan = records.map(prepare);
  return db.transaction(async tx => {
    const counts: number[] = [];
    for (const { relation, filter, params } of plan) {
      const query = mode === 'preview'
        ? 'SELECT 1 FROM ' + relation + ' WHERE ' + filter
        : 'DELETE FROM ' + relation + ' WHERE ' + filter + ' RETURNING 1';
      const result = await tx.query(query, params);
      if (result.rows.length > 1) throw new Error('Ambiguous fixture identity');
      counts.push(result.rows.length);
    }
    if (mode !== 'apply') await tx.rollback();
    return { mode, counts };
  });
}
