import { quote, relation, tables, type Table } from '../src/server/collections';
import type { Database, Query } from '../src/server/database';
import { migrationOwnerColumn, planningForeignKeys } from '../src/server/migrations/schema';
import { sourceTable } from './source-tables';

export type Reconciliation = {
  table: string;
  source: number;
  target: number | null;
  matched: number | null;
  identical: number | null;
  owned: number | null;
  extra: number | null;
  written: number;
  deleted: number;
  retained: number;
  legacyAdopted: number;
};

export class TransferFault extends Error {
  constructor(readonly stage: string) { super(stage); }
}

const owner = quote(migrationOwnerColumn);

function migrationTable(table: Table) {
  const { columns, sql } = sourceTable(table);
  const updates = columns.filter((name) => !table.key.includes(name));
  return {
    name: table.name,
    dest: relation(table.name),
    incoming: `pg_temp.${quote(`w1_incoming_${table.name}`)}`,
    tempName: quote(`w1_incoming_${table.name}`),
    fields: columns.map(quote).join(', '),
    keyColumns: table.key.map(quote),
    key: table.key.map(quote).join(', '),
    cursor: table.key.map((name) => `${quote(name)}::text`).join(', '),
    bind: table.key.map((_, index) => `$${index + 1}`).join(', '),
    sameKey: table.key.map((name) => `dest.${quote(name)} = src.${quote(name)}`).join(' AND '),
    sameValues: updates.map((name) => `dest.${quote(name)} IS NOT DISTINCT FROM src.${quote(name)}`).join(' AND ') || 'true',
    assignments: updates.map((name) => `${quote(name)} = EXCLUDED.${quote(name)}`),
    sourceSql: sql,
  };
}

type MigrationTable = ReturnType<typeof migrationTable>;
type Matches = { matched: number; identical: number; matched_owned: number; native_edits: number; native_edit_differences: number };

function nativeEdits(table: MigrationTable) {
  if (table.name !== 'plan_table_contents') return 'false';
  return `dest.${owner} = false AND EXISTS (
    SELECT 1 FROM planning.plan_table_content_audit a WHERE a.line_id = dest.line_id
      AND a.scope = dest.scope AND a.section_number = dest.section_number AND a.table_index = dest.table_index
      AND a.revision = dest.revision AND a.source = 'owner' AND a.${owner} = false)`;
}

async function exists(query: Query, name: string) {
  return (await query<{ present: boolean }>('SELECT to_regclass($1) IS NOT NULL AS present', [relation(name)]))[0].present;
}

function populate(table: MigrationTable) {
  return `jsonb_populate_recordset(NULL::${table.dest}, $1::text::jsonb)`;
}

async function matches(query: Query, table: MigrationTable, input: string, bind?: unknown[]) {
  const [result] = await query<Matches>(`SELECT count(*)::int AS matched,
    count(*) FILTER (WHERE ${table.sameValues})::int AS identical,
    count(*) FILTER (WHERE dest.${owner})::int AS matched_owned,
    count(*) FILTER (WHERE ${nativeEdits(table)})::int AS native_edits,
    count(*) FILTER (WHERE (${nativeEdits(table)}) AND NOT (${table.sameValues}))::int AS native_edit_differences
    FROM ${input} AS src JOIN ${table.dest} AS dest ON ${table.sameKey}`, bind);
  return result;
}

async function totals(query: Query, table: MigrationTable, report: Reconciliation, matchedOwned: number, previewAdopted = 0) {
  const [row] = await query<{ total: string; owned: string }>(`SELECT count(*)::text AS total,
    count(*) FILTER (WHERE ${owner})::text AS owned FROM ${table.dest}`);
  report.target = Number(row.total);
  report.owned = Number(row.owned) + previewAdopted;
  report.extra = report.owned - matchedOwned;
}

async function* readBatches(query: Query, table: MigrationTable, fields: string, batchSize: number) {
  let last: string[] = [];
  for (;;) {
    const order = last.length ? `WHERE ROW(${table.key}) > ROW(${table.bind})` : '';
    const batch = await query<{ payload: string; cursor: string[] }>(
      `SELECT row_to_json(page)::text AS payload, ARRAY[${table.cursor}] AS cursor
        FROM (SELECT ${fields} FROM (${table.sourceSql}) AS source
          ${order} ORDER BY ${table.key} LIMIT ${batchSize}) AS page ORDER BY ${table.key}`, last,
    );
    if (!batch.length) return;
    yield batch;
    last = batch.at(-1)!.cursor;
  }
}

function asJsonBatch(batch: { payload: string }[]) {
  return `[${batch.map((row) => row.payload).join(',')}]`;
}

async function stageRows(
  source: Query, target: Query, table: MigrationTable, batchSize: number, dryRun: boolean, ready: boolean,
  legacyKeys?: ReadonlySet<string>,
) {
  const report: Reconciliation = {
    table: table.name, source: 0, target: null, matched: ready ? 0 : null, identical: ready ? 0 : null,
    owned: null, extra: null, written: 0, deleted: 0, retained: 0, legacyAdopted: legacyKeys?.size ?? 0,
  };
  if (!dryRun) {
    await target(`CREATE TEMP TABLE ${table.tempName} ON COMMIT DROP AS
      SELECT ${table.fields} FROM ${table.dest} WITH NO DATA`);
    await target(`CREATE UNIQUE INDEX ON ${table.incoming} (${table.key})`);
  }

  let matchedOwned = 0;
  for await (const batch of readBatches(source, table, table.fields, batchSize)) {
    report.source += batch.length;
    const payload = asJsonBatch(batch);
    if (!dryRun) {
      await target(`INSERT INTO ${table.incoming} (${table.fields}) SELECT ${table.fields} FROM ${populate(table)}`, [payload]);
    } else if (ready) {
      const result = await matches(target, table, populate(table), [payload]);
      report.matched = (report.matched ?? 0) + result.matched;
      report.identical = (report.identical ?? 0) + result.identical;
      matchedOwned += result.matched_owned;
      report.retained += result.native_edits;
      if (legacyKeys) matchedOwned += batch.filter(({ cursor }) => legacyKeys.has(JSON.stringify(cursor))).length;
    }
  }
  if (dryRun && ready) await totals(target, table, report, matchedOwned, report.legacyAdopted);
  return report;
}

async function classifyLegacyRows(
  target: Query, work: MigrationTable[], legacyImport: Database | undefined, dryRun: boolean, batchSize: number,
) {
  const pending: MigrationTable[] = [];
  for (const table of work) {
    const [row] = await target<{ pending: boolean }>(`SELECT EXISTS(SELECT 1 FROM ${table.dest} WHERE ${owner} IS NULL) AS pending`);
    if (row.pending) pending.push(table);
  }
  const previewKeys = new Map<string, ReadonlySet<string>>();
  const writtenCounts = new Map<string, number>();
  if (!pending.length) return { previewKeys, writtenCounts };
  if (!legacyImport) throw new TransferFault('LEGACY_IMPORT_SNAPSHOT_REQUIRED');
  await legacyImport.transaction(async (snapshot) => {
    await snapshot('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    if (!await exists(snapshot, 'plan_records')) throw new TransferFault('LEGACY_IMPORT_SNAPSHOT_INVALID');
    for (const table of pending) {
      const keys = new Set<string>();
      let adopted = 0;
      const cursor = table.keyColumns.map((name) => `src.${name}::text`).join(', ');
      const matching = `dest.${owner} IS NULL AND ${table.sameKey}`;
      for await (const batch of readBatches(snapshot, table, table.key, batchSize)) {
        if (dryRun) {
          const rows = await target<{ cursor: string[] }>(`SELECT ARRAY[${cursor}] AS cursor
            FROM ${populate(table)} AS src JOIN ${table.dest} AS dest ON ${matching}`, [asJsonBatch(batch)]);
          for (const row of rows) keys.add(JSON.stringify(row.cursor));
        } else {
          const [row] = await target<{ count: number }>(`WITH adopted AS (
            UPDATE ${table.dest} AS dest SET ${owner} = true FROM ${populate(table)} AS src
            WHERE ${matching} RETURNING 1) SELECT count(*)::int AS count FROM adopted`, [asJsonBatch(batch)]);
          adopted += row.count;
        }
      }
      if (dryRun) previewKeys.set(table.name, keys);
      else {
        await target(`UPDATE ${table.dest} SET ${owner} = false WHERE ${owner} IS NULL`);
        writtenCounts.set(table.name, adopted);
      }
    }
  });
  return { previewKeys, writtenCounts };
}

async function affected(query: Query, statement: string) {
  const [result] = await query<{ count: number }>(`WITH affected AS (${statement} RETURNING 1)
    SELECT count(*)::int AS count FROM affected`);
  return result.count;
}

const catalogArchive = new Set(['plan_catalog_versions', 'plan_catalog_audit']);

async function removeStaleRows(query: Query, table: MigrationTable, report: Reconciliation) {
  const stale = `dest.${owner} AND NOT EXISTS (SELECT 1 FROM ${table.incoming} AS src WHERE ${table.sameKey})`;
  const linked = table.name === 'plan_assets' ? 'dest.attachment_id IS NOT NULL'
    : table.name === 'plan_working_versions' ? 'dest.workflow_execution_id IS NOT NULL' : undefined;
  const hostLinks = linked ? [linked] : [];
  for (const [child, columns, parent, keys] of planningForeignKeys) {
    if (parent !== table.name) continue;
    const parentColumns = keys.split(', ');
    const join = columns.split(', ').map((name, i) => `child.${quote(name)} = dest.${quote(parentColumns[i])}`).join(' AND ');
    hostLinks.push(`EXISTS (SELECT 1 FROM ${relation(child)} AS child WHERE ${catalogArchive.has(child) ? 'TRUE' : 'NOT child.' + owner} AND ${join})`);
  }
  if (hostLinks.length) {
    const deactivate = table.name === 'planning_lines' ? ', is_active = false'
      : table.name === 'plan_credentials' ? ', revoked_at = coalesce(revoked_at, CURRENT_TIMESTAMP)' : '';
    report.retained = await affected(query, `UPDATE ${table.dest} AS dest SET ${owner} = false${deactivate}
      WHERE ${stale} AND (${hostLinks.join(' OR ')})`);
  }
  report.deleted = await affected(query, `DELETE FROM ${table.dest} AS dest WHERE ${stale}`);
}

async function upsertRows(query: Query, table: MigrationTable) {
  const set = [...table.assignments, `${owner} = true`].join(', ');
  const sameValues = table.sameValues.replaceAll('src.', 'EXCLUDED.');
  return affected(query, `INSERT INTO ${table.dest} AS dest (${table.fields}, ${owner})
    SELECT ${table.fields}, true FROM ${table.incoming}
    ON CONFLICT (${table.key}) DO UPDATE SET ${set} WHERE NOT (${nativeEdits(table)}) AND NOT (dest.${owner} AND ${sameValues})`);
}

export async function transferPlanning(
  source: Database, target: Database, options: {
    dryRun: boolean;
    batchSize?: number;
    legacyImport?: Database;
    importCatalog?: boolean;
    afterTransfer?: (source: Query, target: Query) => Promise<void>;
    beforeTransfer?: (source: Query, target: Query) => Promise<void>;
  },
) {
  if (source === target) throw new TransferFault('DESTINATION_IS_LEGACY');
  if (options.legacyImport === source || options.legacyImport === target) throw new TransferFault('LEGACY_IMPORT_SNAPSHOT_INVALID');
  const batchSize = options.batchSize ?? 250;
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000) throw new TransferFault('INVALID_BATCH_SIZE');
  let stage = 'CONNECT';
  try {
    return await source.transaction(async (sourceQuery) => {
      await sourceQuery('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      return target.transaction(async (targetQuery) => {
        if (options.dryRun) await targetQuery('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
        else await targetQuery("SELECT pg_advisory_xact_lock(hashtextextended('planning-workbench-import', 0))");
        stage = 'VERIFY_TARGET';
        if (await exists(targetQuery, 'plan_records')) throw new TransferFault('DESTINATION_IS_LEGACY');
        if (options.beforeTransfer) {
          stage = 'PREPARE_COMPATIBILITY';
          await options.beforeTransfer(sourceQuery, targetQuery);
        }
        stage = 'VERIFY_TARGET';
        const work = tables.filter(table => options.importCatalog || !catalogArchive.has(table.name)).map(migrationTable);
        const ready = new Set<string>();
        for (const table of work) {
          if (await exists(targetQuery, table.name)) ready.add(table.name);
          else if (!options.dryRun) throw new TransferFault('DESTINATION_SCHEMA_MISSING');
        }
        if (!options.dryRun) {
          await targetQuery(`LOCK TABLE ${work.map(({ dest }) => dest).join(', ')} IN SHARE ROW EXCLUSIVE MODE`);
        }
        stage = 'CLASSIFY_LEGACY_IMPORT';
        const { previewKeys, writtenCounts } = await classifyLegacyRows(
          targetQuery, work.filter(({ name }) => ready.has(name)), options.legacyImport, options.dryRun, batchSize,
        );
        const reports: Reconciliation[] = [];
        for (const table of work) {
          stage = table.name;
          const report = await stageRows(sourceQuery, targetQuery, table, batchSize, options.dryRun, ready.has(table.name), previewKeys.get(table.name));
          reports.push(report);
        }

        if (!options.dryRun) {
          // Validate references and item positions against the completed source snapshot.
          await targetQuery('SET CONSTRAINTS ALL DEFERRED');
          for (const [i, table] of [...work.entries()].reverse()) {
            stage = table.name;
            await removeStaleRows(targetQuery, table, reports[i]);
          }
          for (const [i, table] of work.entries()) {
            stage = table.name;
            reports[i].written = await upsertRows(targetQuery, table);
          }
          stage = 'VERIFY_CONSTRAINTS';
          await targetQuery('SET CONSTRAINTS ALL IMMEDIATE');
        }

        if (options.afterTransfer) {
          stage = 'IMPORT_COMPATIBILITY';
          await options.afterTransfer(sourceQuery, targetQuery);
        }
        if (!options.dryRun) {
          for (const [i, table] of work.entries()) {
            stage = table.name;
            const report = reports[i];
            const result = await matches(targetQuery, table, table.incoming);
            report.matched = result.matched;
            report.identical = result.identical;
            report.retained += result.native_edits;
            await totals(targetQuery, table, report, result.matched_owned);
            report.legacyAdopted = writtenCounts.get(table.name) ?? 0;
            if (report.matched !== report.source || report.identical + result.native_edit_differences !== report.source
              || result.matched_owned + result.native_edits !== report.source || report.extra !== 0) {
              throw new TransferFault('RECONCILIATION_FAILED');
            }
          }
        }
        return reports;
      });
    });
  } catch (error) {
    if (error instanceof TransferFault) throw error;
    const code = (error as { code?: unknown } | null)?.code;
    throw new TransferFault(typeof code === 'string' && /^[A-Z0-9]{5}$/.test(code) ? `${stage} (${code})` : stage);
  }
}
