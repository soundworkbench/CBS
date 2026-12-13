import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  DELEGATION_SCOPES,
  WORKBOX_ADMIN_ROLES,
  type DelegationScope,
  type DelegationStatus,
  type WorkboxDelegationRecord,
} from '../../shared/workbox/index.js';
import { parseBigIntUserId, toPlain, WorkboxServiceError, type WorkboxActor } from './errors.js';

export const UpsertDelegationSchema = z
  .object({
    id: z.number().int().positive().optional(),
    delegator_user_id: z.union([z.string(), z.number()]).optional(),
    delegator_name: z.string().trim().max(120).optional(),
    delegate_user_id: z.union([z.string(), z.number()]),
    delegate_name: z.string().trim().min(1, '代理人称谓不能为空').max(120),
    scope: z.enum(DELEGATION_SCOPES).default('all'),
    valid_from: z.string().trim().min(1, '请填写生效开始时间'),
    valid_to: z.string().trim().min(1, '请填写生效截止时间'),
    reason: z.string().trim().max(500).optional().default(''),
    expected_lock_version: z.number().int().min(1).optional(),
  })
  .strict();

export const RevokeDelegationSchema = z
  .object({
    id: z.number().int().positive(),
    expected_lock_version: z.number().int().min(1).optional(),
    reason: z.string().trim().max(500).optional().default(''),
  })
  .strict();

export function isWorkboxAdmin(roles: readonly string[]): boolean {
  return roles.some((r) => (WORKBOX_ADMIN_ROLES as readonly string[]).includes(r));
}

export function assertAuthenticatedActor(actor: WorkboxActor): string {
  if (!actor.userId || !actor.userId.trim()) {
    throw new WorkboxServiceError('UNAUTHENTICATED', 401, '请先登录研发工作台后再操作代理转签');
  }
  return parseBigIntUserId(actor.userId, 'actor_user_id');
}

export function getDelegationsModel(db: Database) {
  const col = db.getCollection?.('rd_approval_delegations');
  if (!col?.model) {
    throw new WorkboxServiceError(
      'COLLECTION_MISSING',
      500,
      '数据表 rd_approval_delegations 尚未注册',
    );
  }
  return col.model;
}

export function getAuditLogsModel(db: Database) {
  const col = db.getCollection?.('rd_workbox_audit_logs');
  return col?.model ?? null;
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
 * Fail-closed transactional runner with per-delegator serialization (P1-1):
 * - On PostgreSQL, acquires `pg_advisory_xact_lock(hashtext(:lockKey))` inside the
 *   transaction so concurrent 0-row creations cannot race past `FOR UPDATE` (empty-set TOCTOU).
 * - On SQLite / mock DBs, serializes via an in-process per-key mutex around the transaction.
 */
export async function runInWorkboxTx<T>(
  db: Database,
  advisoryLockKey: string,
  fn: (transaction: unknown) => Promise<T>,
): Promise<T> {
  const seq = db?.sequelize as any;
  if (!seq || typeof seq.transaction !== 'function') {
    throw new WorkboxServiceError(
      'TRANSACTION_UNAVAILABLE',
      500,
      '数据库事务引擎不可用，拒绝执行非事务代理变更',
    );
  }
  const dialect =
    typeof seq.getDialect === 'function' ? String(seq.getDialect()) : String(seq.options?.dialect ?? '');

  const execute = async () =>
    seq.transaction(async (tx: unknown) => {
      if (dialect === 'postgres' && typeof seq.query === 'function') {
        await seq.query('SELECT pg_advisory_xact_lock(hashtext(:lockKey))', {
          replacements: { lockKey: advisoryLockKey },
          transaction: tx,
        });
      }
      return fn(tx);
    });

  // Always serialize in-process as well when non-PG or mock PG (and on real PG advisory lock serializes cross-process)
  return withLocalKeyMutex(advisoryLockKey, execute);
}

export function buildLockTxOpts(transaction: unknown): Record<string, unknown> {
  if (!transaction) return {};
  const tx = transaction as { LOCK?: { UPDATE?: unknown } };
  return {
    transaction,
    lock: tx.LOCK?.UPDATE ?? 'UPDATE',
  };
}

export function buildTxOpts(transaction: unknown): Record<string, unknown> {
  return transaction ? { transaction } : {};
}

export function extractAffectedCount(updateResult: unknown): number {
  if (typeof updateResult === 'number') return updateResult;
  if (Array.isArray(updateResult) && typeof updateResult[0] === 'number') {
    return updateResult[0];
  }
  return 0;
}

export function toIsoString(val: unknown): string {
  if (val instanceof Date && Number.isFinite(val.getTime())) {
    return val.toISOString();
  }
  if (typeof val === 'string' && val.trim()) {
    const parsed = new Date(val);
    if (Number.isFinite(parsed.getTime())) return parsed.toISOString();
    return val.trim();
  }
  return new Date(0).toISOString();
}

export function mapDelegationRow(
  rawRow: unknown,
  nowMs: number = Date.now(),
): WorkboxDelegationRecord {
  const row = toPlain(rawRow);
  const validFrom = toIsoString(row.valid_from);
  const validTo = toIsoString(row.valid_to);
  const storedStatus = (row.status ?? 'active') as DelegationStatus;
  const validToMs = new Date(validTo).getTime();
  const effectiveStatus: DelegationStatus =
    storedStatus === 'active' && Number.isFinite(validToMs) && validToMs <= nowMs
      ? 'expired'
      : storedStatus;

  return {
    id: Number(row.id),
    delegator_user_id: String(row.delegator_user_id ?? ''),
    delegator_name: String(row.delegator_name ?? ''),
    delegate_user_id: String(row.delegate_user_id ?? ''),
    delegate_name: String(row.delegate_name ?? ''),
    scope: (row.scope ?? 'all') as DelegationScope,
    valid_from: validFrom,
    valid_to: validTo,
    reason: String(row.reason ?? ''),
    status: storedStatus,
    effective_status: effectiveStatus,
    lock_version: Number(row.lock_version ?? 1),
    created_at: toIsoString(row.created_at ?? row.createdAt),
    updated_at: toIsoString(row.updated_at ?? row.updatedAt),
  };
}

export function isDelegationEffectiveAt(
  record: WorkboxDelegationRecord,
  nowMs: number,
): boolean {
  if (record.status !== 'active') return false;
  const fromMs = new Date(record.valid_from).getTime();
  const toMs = new Date(record.valid_to).getTime();
  return Number.isFinite(fromMs) && Number.isFinite(toMs) && fromMs <= nowMs && nowMs < toMs;
}

export async function writeWorkboxAuditLog(
  db: Database,
  entry: {
    delegation_id: number | null;
    action: string;
    actor_user_id: string;
    actor_name: string;
    detail_json: Record<string, unknown>;
    created_at: string;
  },
  tx: unknown,
): Promise<void> {
  const auditModel = getAuditLogsModel(db);
  if (!auditModel) return;
  await auditModel.create(
    {
      delegation_id: entry.delegation_id,
      action: entry.action,
      // Keep exact decimal string for 64-bit BIGINT precision safety
      actor_user_id: entry.actor_user_id,
      actor_name: entry.actor_name,
      detail_json: entry.detail_json,
      created_at: entry.created_at,
    },
    buildTxOpts(tx),
  );
}
