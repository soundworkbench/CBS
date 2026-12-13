import type { Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';
import { toPlain } from './errors';

/**
 * Distinguishes database query health cleanly:
 * - `ok`: table exists and query succeeded
 * - `unregistered`: NocoBase collection not registered in DB instance
 * - `missing_table`: collection registered, but physical table missing (PG 42P01 / no such table)
 * - `error`: genuine runtime DB error (connection/permission/syntax)
 */
export type TableReadState = 'ok' | 'unregistered' | 'missing_table' | 'error';

export interface TableQueryOutcome {
  state: TableReadState;
  isEmptyTable: boolean;
  /** True when the underlying table had more matching rows than the query limit (LIMIT N+1 probe). */
  truncated?: boolean;
  rows: Record<string, unknown>[];
  errorMessage?: string;
}

export interface TableQueryOptions {
  where?: Record<string, unknown>;
  attributes?: string[];
  order?: Array<[string, 'ASC' | 'DESC']>;
  limit?: number;
  offset?: number;
  probeGlobalEmpty?: boolean;
  /** When true and `limit` is set, fetches `limit + 1` rows to detect evidence truncation. */
  detectTruncation?: boolean;
}

function isMissingTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as Record<string, any>;
  const code = String(e.code ?? e.original?.code ?? e.parent?.code ?? '');
  if (code === '42P01') return true;
  const msg = String(e.message ?? e.original?.message ?? '');
  return /relation\s+["']?[\w.]+["']?\s+does not exist|no such table/i.test(msg);
}

async function hasAnyRowInTable(colModel: any, repo: any): Promise<boolean> {
  if (colModel && typeof colModel.findOne === 'function') {
    const anyRow = await colModel.findOne({ attributes: ['id'] });
    return Boolean(anyRow);
  }
  if (colModel && typeof colModel.findAll === 'function') {
    const sample = await colModel.findAll({ attributes: ['id'], limit: 1 });
    return Array.isArray(sample) && sample.length > 0;
  }
  if (repo && typeof repo.find === 'function') {
    const sample = await repo.find({ pageSize: 1, page: 1 });
    return Array.isArray(sample) && sample.length > 0;
  }
  return false;
}

export async function probeTableState(
  db: Database,
  tableName: string,
): Promise<TableQueryOutcome> {
  try {
    const col = db.getCollection?.(tableName);
    if (col?.model && typeof col.model.findAll === 'function') {
      const hasRow = await hasAnyRowInTable(col.model, null);
      return { state: 'ok', isEmptyTable: !hasRow, truncated: false, rows: [] };
    }
    if (typeof db.getRepository === 'function') {
      const repo = db.getRepository(tableName);
      if (repo && typeof repo.find === 'function') {
        const hasRow = await hasAnyRowInTable(null, repo);
        return { state: 'ok', isEmptyTable: !hasRow, truncated: false, rows: [] };
      }
    }
    return { state: 'unregistered', isEmptyTable: true, truncated: false, rows: [] };
  } catch (err) {
    if (isMissingTableError(err)) {
      return { state: 'missing_table', isEmptyTable: true, truncated: false, rows: [] };
    }
    return {
      state: 'error',
      isEmptyTable: false,
      truncated: false,
      rows: [],
      errorMessage: err instanceof Error ? err.message : '数据库查询异常',
    };
  }
}

export async function queryTableRows(
  db: Database,
  tableName: string,
  options: TableQueryOptions = {},
): Promise<TableQueryOutcome> {
  const fetchLimit =
    options.limit !== undefined
      ? options.detectTruncation
        ? options.limit + 1
        : options.limit
      : undefined;

  try {
    const col = db.getCollection?.(tableName);
    if (col?.model && typeof col.model.findAll === 'function') {
      const findOpts: Record<string, unknown> = {};
      if (options.where && Object.keys(options.where).length > 0) {
        findOpts.where = options.where;
      }
      if (options.attributes && options.attributes.length > 0) {
        findOpts.attributes = options.attributes;
      }
      if (options.order && options.order.length > 0) {
        findOpts.order = options.order;
      }
      if (fetchLimit !== undefined) findOpts.limit = fetchLimit;
      if (options.offset !== undefined) findOpts.offset = options.offset;

      const raw = await col.model.findAll(findOpts);
      let rows = Array.isArray(raw) ? raw.map(toPlain) : [];
      let truncated = false;
      if (options.detectTruncation && options.limit !== undefined && rows.length > options.limit) {
        truncated = true;
        rows = rows.slice(0, options.limit);
      }

      let isEmptyTable = false;
      if (rows.length === 0) {
        if (!options.where || Object.keys(options.where).length === 0) {
          isEmptyTable = true;
        } else if (options.probeGlobalEmpty) {
          isEmptyTable = !(await hasAnyRowInTable(col.model, null));
        }
      }
      return { state: 'ok', isEmptyTable, truncated, rows };
    }

    if (typeof db.getRepository === 'function') {
      const repo = db.getRepository(tableName);
      if (repo && typeof repo.find === 'function') {
        const repoOpts: Record<string, unknown> = {};
        if (options.where && Object.keys(options.where).length > 0) {
          repoOpts.filter = options.where;
        }
        if (fetchLimit !== undefined) repoOpts.limit = fetchLimit;
        if (options.offset !== undefined) repoOpts.offset = options.offset;

        const raw = await repo.find(repoOpts);
        let rows = Array.isArray(raw) ? raw.map(toPlain) : [];
        let truncated = false;
        if (options.detectTruncation && options.limit !== undefined && rows.length > options.limit) {
          truncated = true;
          rows = rows.slice(0, options.limit);
        }

        let isEmptyTable = false;
        if (rows.length === 0) {
          if (!options.where || Object.keys(options.where).length === 0) {
            isEmptyTable = true;
          } else if (options.probeGlobalEmpty) {
            isEmptyTable = !(await hasAnyRowInTable(null, repo));
          }
        }
        return { state: 'ok', isEmptyTable, truncated, rows };
      }
    }

    return { state: 'unregistered', isEmptyTable: true, truncated: false, rows: [] };
  } catch (err) {
    if (isMissingTableError(err)) {
      return { state: 'missing_table', isEmptyTable: true, truncated: false, rows: [] };
    }
    return {
      state: 'error',
      isEmptyTable: false,
      truncated: false,
      rows: [],
      errorMessage: err instanceof Error ? err.message : '数据库查询异常',
    };
  }
}

export async function queryTableUnion(
  db: Database,
  tableName: string,
  whereList: Array<Record<string, unknown>>,
  options: Omit<TableQueryOptions, 'where'> = {},
): Promise<TableQueryOutcome> {
  const validWheres = whereList.filter((w) => Object.keys(w).length > 0);
  if (validWheres.length === 0) {
    return probeTableState(db, tableName);
  }
  const outcomes = await Promise.all(
    validWheres.map((where) => queryTableRows(db, tableName, { ...options, where })),
  );
  const firstErr = outcomes.find((o) => o.state === 'error');
  if (firstErr) return firstErr;
  const firstMissing = outcomes.find((o) => o.state === 'missing_table' || o.state === 'unregistered');
  if (firstMissing) return firstMissing;

  const seen = new Set<string>();
  const merged: Record<string, unknown>[] = [];
  let truncated = outcomes.some((o) => o.truncated === true);
  for (const out of outcomes) {
    for (const row of out.rows) {
      const key =
        row.id !== undefined && row.id !== null ? `id:${row.id}` : JSON.stringify(row);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(row);
    }
  }
  if (options.detectTruncation && options.limit !== undefined && merged.length > options.limit) {
    truncated = true;
  }
  const isEmptyTable = merged.length === 0 && outcomes.every((o) => o.isEmptyTable);
  return { state: 'ok', isEmptyTable, truncated, rows: merged };
}

export async function countTableRows(
  db: Database,
  tableName: string,
  where?: Record<string, unknown>,
): Promise<number | null> {
  try {
    const col = db.getCollection?.(tableName);
    if (col?.model && typeof col.model.count === 'function') {
      const cnt = await col.model.count(
        where && Object.keys(where).length > 0 ? { where } : {},
      );
      return typeof cnt === 'number' ? cnt : null;
    }
    return null;
  } catch {
    return null;
  }
}

const ECR_OPEN_STATUSES = ['draft', 'evaluating'] as const;
const ECR_CLOSED_STATUSES = ['approved', 'converted', 'rejected'] as const;

/**
 * Priority-ordered, truncation-aware ECR lookup (`LIMIT N + 1`):
 * - Always prioritizes open/evaluating, safety-impacting, and issue-linked ECRs ahead of
 *   closed/converted ECRs so blocking ECRs are NEVER shadowed by high-volume closed history.
 * - Uses `LIMIT (limit + 1)` to detect truncation (`truncated = true`), blocking green `ready`.
 */
export async function queryEcrsByLinkKeys(
  db: Database,
  params: {
    productCode: string;
    linkedEcrNos: string[];
    attributes: string[];
    limit?: number;
  },
): Promise<TableQueryOutcome> {
  const { productCode, linkedEcrNos, attributes, limit = 200 } = params;
  if (!productCode && linkedEcrNos.length === 0) {
    return probeTableState(db, 'rd_plm_ecrs');
  }

  const col = db.getCollection?.('rd_plm_ecrs');
  if (!col && typeof db.getRepository !== 'function') {
    return { state: 'unregistered', isEmptyTable: true, truncated: false, rows: [] };
  }

  const hasRealPgSequelize =
    isPostgresDb(db) &&
    Boolean(
      db.sequelize &&
        typeof db.sequelize.query === 'function' &&
        typeof (db.sequelize as any).getQueryInterface === 'function',
    );

  if (hasRealPgSequelize) {
    try {
      const sql = `SELECT ${attributes.map((a) => `"${a}"`).join(', ')}
FROM "rd_plm_ecrs"
WHERE (
  ($1::text[] IS NOT NULL AND "ecr_no" = ANY($1::text[]))
  OR ($2::text <> '' AND (
    "affected_products_json" @> jsonb_build_array($2::text)
    OR "affected_products_json" @> jsonb_build_array(jsonb_build_object('material', $2::text))
    OR "affected_products_json" @> jsonb_build_array(jsonb_build_object('sourceSap', $2::text))
    OR "target_materials_json" @> jsonb_build_array($2::text)
    OR "target_materials_json" @> jsonb_build_array(jsonb_build_object('material', $2::text))
  ))
)
ORDER BY
  CASE WHEN "status" NOT IN ('approved', 'converted', 'rejected', 'closed') THEN 0 ELSE 1 END ASC,
  CASE WHEN "safety_impact_flag" = TRUE THEN 0 ELSE 1 END ASC,
  CASE WHEN ($1::text[] IS NOT NULL AND "ecr_no" = ANY($1::text[])) THEN 0 ELSE 1 END ASC,
  "id" DESC
LIMIT $3`;
      const res = await db.sequelize.query(sql, {
        bind: [linkedEcrNos.length > 0 ? linkedEcrNos : null, productCode, limit + 1],
      });
      const rawRows =
        Array.isArray(res) && Array.isArray(res[0]) ? res[0] : Array.isArray(res) ? res : [];
      let rows = (rawRows as unknown[]).map(toPlain);
      const truncated = rows.length > limit;
      if (truncated) rows = rows.slice(0, limit);

      let isEmptyTable = false;
      if (rows.length === 0) {
        const probe = await db.sequelize.query('SELECT 1 FROM "rd_plm_ecrs" LIMIT 1');
        const probeRows = Array.isArray(probe) && Array.isArray(probe[0]) ? probe[0] : [];
        isEmptyTable = probeRows.length === 0;
      }
      return { state: 'ok', isEmptyTable, truncated, rows };
    } catch (err) {
      if (isMissingTableError(err)) {
        return { state: 'missing_table', isEmptyTable: true, truncated: false, rows: [] };
      }
      return {
        state: 'error',
        isEmptyTable: false,
        truncated: false,
        rows: [],
        errorMessage: err instanceof Error ? err.message : 'ECR 数据库查询异常',
      };
    }
  }

  // Model/adapter path: query high-priority blocking ECRs FIRST (linked, open, safety), then closed, with LIMIT N+1
  const wheres: Array<Record<string, unknown>> = [];
  if (linkedEcrNos.length > 0) wheres.push({ ecr_no: linkedEcrNos });
  if (productCode) {
    wheres.push({ status: [...ECR_OPEN_STATUSES] });
    wheres.push({ safety_impact_flag: true });
    wheres.push({ status: [...ECR_CLOSED_STATUSES] });
  }
  const unionRes = await queryTableUnion(db, 'rd_plm_ecrs', wheres, {
    attributes,
    order: [['id', 'DESC']],
    limit,
    detectTruncation: true,
    probeGlobalEmpty: true,
  });
  if (unionRes.state === 'ok' && unionRes.rows.length > limit) {
    return {
      ...unionRes,
      truncated: true,
      rows: unionRes.rows.slice(0, limit),
    };
  }
  return unionRes;
}
