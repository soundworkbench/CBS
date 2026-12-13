import type { Database } from '@nocobase/database';

export class IpdOpsServiceError extends Error {
  code: string;
  status: number;
  details?: Record<string, unknown>;

  constructor(
    code: string,
    status: number,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'IpdOpsServiceError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function toPlain(row: any): Record<string, any> {
  if (!row) return {};
  return typeof row.toJSON === 'function' ? row.toJSON() : { ...row };
}

export function toIso(value: unknown): string {
  if (!value) return new Date().toISOString();
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

export function nextSeqNumber(existingCodes: string[], pattern: RegExp): number {
  let maxSeq = 0;
  for (const code of existingCodes) {
    const match = pattern.exec(code);
    if (!match) continue;
    const num = Number.parseInt(match[1] ?? '0', 10);
    if (Number.isFinite(num) && num > maxSeq) {
      maxSeq = num;
    }
  }
  return maxSeq + 1;
}

export function roundHours(value: number): number {
  return Math.round(value * 100) / 100;
}

export const IPD_OPS_ADMIN_ROLES = ['root', 'admin', 'rd_admin'] as const;

export function isAdminRoles(roles?: readonly string[]): boolean {
  if (!Array.isArray(roles) || roles.length === 0) return false;
  return roles.some((role) =>
    (IPD_OPS_ADMIN_ROLES as readonly string[]).includes(String(role).trim()),
  );
}

export function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as Record<string, any>;
  if (e.name === 'SequelizeUniqueConstraintError') return true;
  if (e.original?.code === '23505' || e.parent?.code === '23505' || e.code === '23505') return true;
  return typeof e.message === 'string' && /unique constraint|duplicate key/i.test(e.message);
}

const localLockQueues = new Map<string, Promise<void>>();

async function withLocalKeyMutex<T>(lockKey: string, fn: () => Promise<T>): Promise<T> {
  const prev = localLockQueues.get(lockKey) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = prev.then(() => gate);
  localLockQueues.set(lockKey, tail);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (localLockQueues.get(lockKey) === tail) {
      localLockQueues.delete(lockKey);
    }
  }
}

/**
 * Runs a critical read-check-write operation inside a DB transaction with
 * Postgres `pg_advisory_xact_lock(hashtext(:lockKey))` serialization (and an
 * in-process per-key mutex fallback when running against SQLite / mock DBs).
 */
export async function runInIpdOpsTransaction<T>(
  db: Database,
  advisoryLockKey: string,
  fn: (transaction?: unknown) => Promise<T>,
): Promise<T> {
  const seq = (db as any)?.sequelize;
  const dialect = typeof seq?.getDialect === 'function' ? String(seq.getDialect()) : '';

  const execute = async () => {
    if (seq && typeof seq.transaction === 'function') {
      return seq.transaction(async (transaction: unknown) => {
        if (dialect === 'postgres' && typeof seq.query === 'function') {
          await seq.query('SELECT pg_advisory_xact_lock(hashtext(:lockKey))', {
            replacements: { lockKey: advisoryLockKey },
            transaction,
          });
        }
        return fn(transaction);
      });
    }
    return fn(undefined);
  };

  // On Postgres, pg_advisory_xact_lock serializes across connections and processes.
  // On non-PG or mock DBs, serialize via local per-key mutex to eliminate TOCTOU races.
  if (dialect === 'postgres') {
    return execute();
  }
  return withLocalKeyMutex(advisoryLockKey, execute);
}
