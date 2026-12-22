import { hasContactData, pathWithin, shellPendingSummarySchema, shellSearchResultSchema,
  type ShellAdapterActor, type ShellPendingItem, type ShellSearchResult, type WorkbenchDomain, type WorkbenchRegistration } from '../shared/registration';
import { inChinese } from '../shared/catalog';
import { hasSensitiveFinancialData, hasSensitivePriceData, isFinancialCaller, isPriceFreeSearchResult } from '../shared/search-privacy';

type Query = (sql: string, options: { bind?: readonly string[]; type: 'SELECT' }) => Promise<Record<string, unknown>[]>;
type Transaction = { query: Query };
type TransactionRunner = {
  (callback: (transaction: Transaction) => Promise<Record<string, unknown>[]>): Promise<Record<string, unknown>[]>;
  (options: { readOnly: true }, callback: (transaction: Transaction) => Promise<Record<string, unknown>[]>): Promise<Record<string, unknown>[]>;
};
export interface SearchDatabase { sequelize: { query: Query; transaction?: TransactionRunner } }

export const DEFAULT_ADAPTER_TIMEOUT_MS = 1_200;
export const DEFAULT_TABLE_TIMEOUT_MS = 800;
export const DEFAULT_TABLE_CONCURRENCY = 2;
export const DEFAULT_ADAPTER_CONCURRENCY = 3;

/** Resolve a promise within a bounded budget and always release its timer. */
export async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Operation timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

const PLATFORM_ROLES = ['root', 'ontology_reader', 'ontology_reviewer', 'ontology_steward', 'ontology_integration'];

function missingTable(error: unknown) {
  const e = error as { code?: string; original?: { code?: string }; parent?: { code?: string } } | null;
  return (e?.code ?? e?.original?.code ?? e?.parent?.code) === '42P01';
}

function missingColumn(error: unknown) {
  const e = error as { code?: string; original?: { code?: string }; parent?: { code?: string } } | null;
  return (e?.code ?? e?.original?.code ?? e?.parent?.code) === '42703';
}

async function select(db: SearchDatabase, sql: string, bind: readonly string[] = []) {
  try {
    return await db.sequelize.query(sql, { type: 'SELECT', bind });
  } catch (error) {
    if (missingTable(error)) return [];
    throw error;
  }
}

async function selectWithBudget(
  db: SearchDatabase, sql: string, bind: readonly string[], timeoutMs: number,
) {
  const run = async () => {
    const transaction = db.sequelize.transaction;
    if (!transaction) return db.sequelize.query(sql, { type: 'SELECT', bind });
    const callback = async (tx: Transaction) => {
      // Keep this transaction read-only even for lightweight test doubles that do not
      // implement Sequelize's readOnly option.
      await tx.query('SET TRANSACTION READ ONLY', { type: 'SELECT' });
      await tx.query(`SET LOCAL statement_timeout = ${DEFAULT_TABLE_TIMEOUT_MS}`, { type: 'SELECT' });
      return tx.query(sql, { type: 'SELECT', bind });
    };
    // Call through the Sequelize instance. Its transaction method uses `this`.
    if (transaction.length >= 2) return db.sequelize.transaction!({ readOnly: true }, callback);
    return db.sequelize.transaction!(callback);
  };
  return withTimeout(run(), timeoutMs);
}

const SOURCES = [
  {
    domainId: 'platform', roles: PLATFORM_ROLES, type: 'model',
    route: '/crosswalk', key: 'entity_id', param: 'entity',
    sql: `SELECT id, entity_id, model_code AS label, product_line AS detail FROM ont_product_models
      WHERE expired_at IS NULL AND (model_code ILIKE $1 OR sap_code ILIKE $1 OR product_line ILIKE $1)
      ORDER BY model_code, id LIMIT 8`,
  },
  {
    domainId: 'platform', roles: PLATFORM_ROLES, type: 'urn',
    route: '/crosswalk', key: 'label', param: 'urn',
    sql: `SELECT id, urn AS label, entity_type AS detail FROM ont_entity_urn_crosswalk
      WHERE urn ILIKE $1 ORDER BY urn, id LIMIT 8`,
  },
  {
    domainId: 'hub', roles: ['root', 'hub-system-owner'], type: 'module',
    route: '', key: 'id', param: 'module',
    sql: `SELECT module_id AS id, name AS label FROM hub_modules
      WHERE name ILIKE $1 OR module_id ILIKE $1 ORDER BY name, module_id LIMIT 8`,
  },
];

export async function searchTables(
  db: SearchDatabase, domains: readonly WorkbenchDomain[], roles: string[], query: string,
  options: { timeoutMs?: number; concurrency?: number } = {},
) {
  const pattern = '%' + query.replace(/[\\%_]/g, '\\$&') + '%';
  const timeoutMs = options.timeoutMs ?? DEFAULT_TABLE_TIMEOUT_MS;
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_TABLE_CONCURRENCY);
  const eligible = SOURCES.filter((source) => {
    const domain = domains.find(({ id }) => id === source.domainId);
    return Boolean(domain && source.roles.some((role) => roles.includes(role)));
  });
  const batches: ShellSearchResult[][] = [];
  const failures: unknown[] = [];
  let completed = 0;
  let cursor = 0;
  const worker = async () => {
    while (cursor < eligible.length) {
      const index = cursor++;
      const source = eligible[index];
      if (!source) return;
      const domain = domains.find(({ id }) => id === source.domainId)!;
      let rows: Record<string, unknown>[];
      try {
        rows = await selectWithBudget(db, source.sql, [pattern], timeoutMs);
        completed++;
      } catch (error) {
        // A missing table is a normal optional-install condition. Other query errors
        // are isolated to this source so one scan cannot take down shell search.
        if (!missingTable(error)) failures.push(error);
        rows = [];
      }
      const financial = isFinancialCaller(roles);
      batches[index] = rows.flatMap((row): ShellSearchResult[] => {
        const term = String(row[source.key] ?? row.label ?? '');
        const title = String(row.label ?? row.detail ?? '');
        const detail = typeof row.detail === 'string' ? row.detail : undefined;
        if ([String(row.id), term, title, detail ?? ''].some((text) =>
          hasContactData(text) || hasSensitivePriceData(text) || (!financial && hasSensitiveFinancialData(text)))) {
          return [];
        }
        const path = domain.basePath + source.route + '?' + new URLSearchParams({ [source.param]: term }).toString();
        const value = shellSearchResultSchema.safeParse({
          id: source.type + ':' + String(row.id), label: title.slice(0, 100), path, detail: detail?.slice(0, 300),
        });
        return value.success && isPriceFreeSearchResult(value.data, { roles }) ? [value.data] : [];
      });
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, eligible.length) }, () => worker()));
  if (completed === 0 && failures.length) throw failures[0];
  return batches.flat();
}

const conflictAssignee = new WeakMap<object, boolean>();

async function hasConflictAssignee(db: SearchDatabase) {
  const cached = conflictAssignee.get(db);
  if (cached !== undefined) return cached;
  try {
    const rows = await db.sequelize.query(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'ont_entity_conflict_queue'
          AND column_name = 'assignee_user_id' LIMIT 1`,
      { type: 'SELECT' },
    );
    if (Array.isArray(rows) && (rows.length === 0 || (rows.length === 1 && rows[0]?.column_name === 'assignee_user_id'))) {
      conflictAssignee.set(db, rows.length === 1);
      return rows.length === 1;
    }
  } catch {
    // Hosts without catalog access still need the scoped query and its 42703 fallback.
  }
  return true;
}

export async function pendingTables(
  db: SearchDatabase, domains: readonly WorkbenchDomain[], roles: string[], userId?: string,
): Promise<ShellPendingItem[]> {
  const domain = domains.find(({ id }) => id === 'platform');
  if (!domain || !roles.some((role) => PLATFORM_ROLES.includes(role))) return [];
  const unscopedSql = `SELECT COUNT(*)::text AS count FROM ont_entity_conflict_queue
    WHERE state IN ('new', 'ack', 'assigned')`;
  const scopedUserId = userId?.trim();
  let rows: Record<string, unknown>[];
  if (scopedUserId && await hasConflictAssignee(db)) {
    try {
      rows = await db.sequelize.query(
        `SELECT COUNT(*)::text AS count FROM ont_entity_conflict_queue
          WHERE state IN ('new', 'ack', 'assigned')
            AND (assignee_user_id IS NULL OR assignee_user_id = '' OR assignee_user_id = $1)`,
        { type: 'SELECT', bind: [scopedUserId] },
      );
    } catch (error) {
      if (missingTable(error)) return [];
      if (!missingColumn(error)) throw error;
      conflictAssignee.set(db, false);
      rows = await select(db, unscopedSql);
    }
  } else {
    rows = await select(db, unscopedSql);
  }
  const [row] = rows;
  const count = Number(row?.count ?? 0);
  return count > 0 ? [{
    id: 'ontology-conflicts',
    label: inChinese ? '实体冲突待处理' : 'Entity conflicts',
    path: domain.basePath + '/conflicts',
    count,
    dedupeKey: 'platform:ontology-conflicts',
  }] : [];
}

export async function adapterResults(
  domains: readonly WorkbenchRegistration[], query: string,
  options: { timeoutMs?: number; concurrency?: number; signal?: AbortSignal; actor?: ShellAdapterActor } = {},
) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_ADAPTER_TIMEOUT_MS;
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_ADAPTER_CONCURRENCY);
  const results: PromiseSettledResult<ShellSearchResult[]>[] = [];
  let cursor = 0;
  const worker = async () => {
    while (cursor < domains.length) {
      const index = cursor++;
      const domain = domains[index];
      if (!domain) return;
      const adapter = domain.searchAdapter;
      try {
        const invoke = () => {
          if (!adapter) return Promise.resolve([]);
          if (options.actor) return adapter(query, options.signal, options.actor);
          if (options.signal) return adapter(query, options.signal);
          return adapter(query);
        };
        const value = await withTimeout(invoke(), timeoutMs);
        const filtered = value.filter((result) =>
          pathWithin(result.path, domain.basePath) &&
          !hasContactData(JSON.stringify(result)) &&
          isPriceFreeSearchResult(result, { roles: options.actor?.roles }));
        results[index] = { status: 'fulfilled', value: filtered };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, domains.length) }, () => worker()));
  return results.flatMap((result) => result.status === 'fulfilled' ? result.value : []);
}

export async function adapterPending(domains: readonly WorkbenchRegistration[], actor?: ShellAdapterActor) {
  const results = await Promise.allSettled(domains.map(async (domain) => {
    const adapter = domain.pendingCountAdapter;
    const value = shellPendingSummarySchema.safeParse(await (actor ? adapter?.(actor) : adapter?.()));
    if (!value.success) return { count: 0, items: [] };
    const items = value.data.items.filter(({ path }) => pathWithin(path, domain.basePath))
      .map((item) => ({ ...item, id: domain.id + ':' + item.id }));
    return { count: items.length === value.data.items.length ? value.data.count : items.reduce((sum, item) => sum + item.count, 0), items };
  }));
  return results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
}
