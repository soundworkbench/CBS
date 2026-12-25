import type { Database } from '@nocobase/database';
import { isPostgresDb } from './sap-plm-service';

interface ProjectRefTableSpec {
  readonly table: string;
  readonly idCols: readonly string[];
  readonly codeCols: readonly string[];
}

/**
 * Downstream Wave 3C / Wave 4 / Wave 4B tables that reference `rd_projects`
 * (either via PostgreSQL FOREIGN KEY on `id` or logical references on `project_id` / `project_code`).
 * When a Meegle full sync omits a local `rd_projects` row, any match here MUST prevent
 * hard deletion and downgrade to soft-archive (`status = 'archived'`) so the entire
 * Feishu sync transaction never rolls back on FK violations and historical audit records stay intact.
 */
export const PROJECT_DOWNSTREAM_REF_TABLES: readonly ProjectRefTableSpec[] = [
  {
    table: 'rd_project_schedule_baselines',
    idCols: ['project_id'],
    codeCols: ['project_code'],
  },
  {
    table: 'rd_business_cases',
    idCols: ['project_id'],
    codeCols: ['project_code'],
  },
  {
    table: 'rd_post_launch_reviews',
    idCols: ['project_id'],
    codeCols: [],
  },
  {
    table: 'rd_roadmap_dependencies',
    idCols: ['upstream_project_id', 'downstream_project_id'],
    codeCols: [],
  },
  {
    table: 'rd_ai_prereview_runs',
    idCols: ['project_id'],
    codeCols: ['project_code'],
  },
  {
    table: 'rd_pilot_batches',
    idCols: ['project_id'],
    codeCols: [],
  },
  {
    table: 'rd_plm_dfmea_items',
    idCols: ['project_id'],
    codeCols: [],
  },
  {
    table: 'rd_plm_lab_test_metrics',
    idCols: ['project_id'],
    codeCols: [],
  },
  { table: 'rd_plan_change_requests', idCols: [], codeCols: ['project_id'] },
];

function isMissingRelationError(err: unknown): boolean {
  const code =
    (err as { original?: { code?: string }; code?: string })?.original?.code ??
    (err as { code?: string })?.code;
  if (code === '42P01') return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /relation .* does not exist|no such table/i.test(msg);
}

function extractRegclassExists(raw: unknown): boolean {
  const rows = Array.isArray(raw) ? (Array.isArray(raw[0]) ? raw[0] : raw) : [];
  const first = rows[0] as Record<string, unknown> | undefined;
  if (!first || typeof first !== 'object') return false;
  const val = first.rel ?? Object.values(first)[0];
  return Boolean(val);
}

/**
 * Checks whether a physical PostgreSQL table exists using `to_regclass($1)` inside a
 * SAVEPOINT-protected probe when in a transaction, so even if `to_regclass` itself raises
 * a SQL error (e.g. `42501` permission denied), the savepoint rolls back and the outer
 * Meegle sync transaction NEVER enters PostgreSQL `25P02` aborted state.
 */
async function checkPgPhysicalTableExists(
  db: Database,
  tableName: string,
  txOpts: Record<string, unknown>,
): Promise<'exists' | 'missing' | 'unknown'> {
  if (!db.sequelize || typeof db.sequelize.query !== 'function') {
    return 'unknown';
  }
  const probe = await runProbeWithSavepoint(db, true, txOpts, () =>
    db.sequelize.query('SELECT to_regclass($1) AS rel', {
      bind: [tableName],
      ...txOpts,
    }),
  );
  if (!probe.ok) {
    return 'unknown';
  }
  return extractRegclassExists(probe.value) ? 'exists' : 'missing';
}

/**
 * Executes an optional reference probe on PostgreSQL inside a SAVEPOINT when a transaction
 * is active, rolling back ONLY the savepoint on error so the outer Meegle sync transaction
 * NEVER enters PostgreSQL `25P02` aborted state.
 */
async function runProbeWithSavepoint<T>(
  db: Database,
  isPg: boolean,
  txOpts: Record<string, unknown>,
  fn: () => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; missingTable: boolean }> {
  const useSavepoint =
    isPg &&
    Boolean(txOpts.transaction) &&
    Boolean(db.sequelize) &&
    typeof db.sequelize.query === 'function';
  const spName = 'sp_rd_proj_ref_chk';

  if (useSavepoint) {
    try {
      await db.sequelize.query(`SAVEPOINT ${spName}`, txOpts);
    } catch {
      return { ok: false, missingTable: false };
    }
  }

  try {
    const value = await fn();
    if (useSavepoint) {
      await db.sequelize.query(`RELEASE SAVEPOINT ${spName}`, txOpts);
    }
    return { ok: true, value };
  } catch (err) {
    if (useSavepoint) {
      try {
        await db.sequelize.query(`ROLLBACK TO SAVEPOINT ${spName}`, txOpts);
        await db.sequelize.query(`RELEASE SAVEPOINT ${spName}`, txOpts);
      } catch {
        // Ignore cleanup failure; caller treats status as unverifiable and preserves project
      }
    }
    return { ok: false, missingTable: isMissingRelationError(err) };
  }
}

export async function findProjectDownstreamReference(
  db: Database,
  workItemId: string,
  oldRow: Record<string, unknown> | undefined,
  txOpts: Record<string, unknown> = {},
): Promise<{ referenced: boolean; table: string | null }> {
  const rawId = oldRow?.id;
  const parsedId =
    rawId !== undefined && rawId !== null && String(rawId).trim() !== ''
      ? Number(rawId)
      : Number.NaN;
  const numericId = Number.isSafeInteger(parsedId) ? parsedId : null;
  const cleanCode = String(workItemId ?? '').trim();
  const isPg = isPostgresDb(db);

  for (const spec of PROJECT_DOWNSTREAM_REF_TABLES) {
    const col = db.getCollection(spec.table);
    if (!col?.model || typeof col.model.findOne !== 'function') {
      continue;
    }

    // P1-3 PG transaction safety: verify physical table existence via to_regclass BEFORE querying
    if (isPg) {
      const state = await checkPgPhysicalTableExists(db, spec.table, txOpts);
      if (state === 'missing') {
        // Physical table not yet created -> zero rows/FKs possible; skip safely without 42P01/25P02
        continue;
      }
      if (state === 'unknown') {
        // Cannot confirm whether downstream references exist -> fail-closed: soft-archive & preserve!
        return { referenced: true, table: spec.table };
      }
    }

    for (const idCol of spec.idCols) {
      if (numericId === null) continue;
      const probe = await runProbeWithSavepoint(db, isPg, txOpts, () =>
        col.model.findOne({
          where: { [idCol]: numericId },
          ...txOpts,
        }),
      );
      if (!probe.ok) {
        if (probe.missingTable) break;
        // Unverifiable reference status -> conservatively preserve / soft-archive
        return { referenced: true, table: spec.table };
      }
      if (probe.value) {
        return { referenced: true, table: spec.table };
      }
    }

    for (const codeCol of spec.codeCols) {
      if (!cleanCode) continue;
      const probe = await runProbeWithSavepoint(db, isPg, txOpts, () =>
        col.model.findOne({
          where: { [codeCol]: cleanCode },
          ...txOpts,
        }),
      );
      if (!probe.ok) {
        if (probe.missingTable) break;
        // Unverifiable reference status -> conservatively preserve / soft-archive
        return { referenced: true, table: spec.table };
      }
      if (probe.value) {
        return { referenced: true, table: spec.table };
      }
    }
  }

  return { referenced: false, table: null };
}
