import type { Database } from '@nocobase/database';
import { DraftEbomServiceError } from './errors';
import { toPlain } from './draft-ebom-schemas';

export function getDraftBomsModel(db: Database) {
  const col = db.getCollection('rd_plm_draft_boms');
  if (!col) {
    throw new DraftEbomServiceError('COLLECTION_MISSING', 500, '数据表 rd_plm_draft_boms 尚未注册');
  }
  return col.model;
}

export function getDraftBomRowsModel(db: Database) {
  const col = db.getCollection('rd_plm_draft_bom_rows');
  if (!col) {
    throw new DraftEbomServiceError(
      'COLLECTION_MISSING',
      500,
      '数据表 rd_plm_draft_bom_rows 尚未注册',
    );
  }
  return col.model;
}

/**
 * Fail-closed transactional runner (aligned with `ipd-error.ts`).
 */
export async function runInTransaction<T>(
  db: Database,
  fn: (transaction: unknown) => Promise<T>,
): Promise<T> {
  if (!db.sequelize || typeof db.sequelize.transaction !== 'function') {
    throw new DraftEbomServiceError(
      'TRANSACTION_UNAVAILABLE',
      500,
      '数据库事务引擎不可用，拒绝执行非事务写操作',
    );
  }
  return db.sequelize.transaction(async (t: unknown) => fn(t));
}

/**
 * Builds Sequelize `SELECT ... FOR UPDATE` transaction lock options (P0-1).
 * Uses `tx.LOCK.UPDATE` when exposed by Sequelize or falls back to `'UPDATE'`.
 */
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

/**
 * Verifies atomic conditional CAS update affected exactly 1 row (P0-2).
 */
export function assertCasAffectedOne(
  updateResult: unknown,
  entityLabel: string,
  expectedLockVersion: number,
): void {
  const affected = extractAffectedCount(updateResult);
  if (affected !== 1) {
    throw new DraftEbomServiceError(
      'OPTIMISTIC_LOCK_CONFLICT',
      409,
      `${entityLabel} 已被其他工程师并发修改或状态已冻结，请刷新后重试`,
      { entityLabel, expectedLockVersion, affectedCount: affected },
    );
  }
}

export async function findHeaderOrThrow(
  db: Database,
  idOrCode: number | string,
  options: { transaction?: unknown; forUpdate?: boolean } = {},
): Promise<Record<string, any>> {
  const model = getDraftBomsModel(db);
  const where =
    typeof idOrCode === 'number'
      ? { id: idOrCode }
      : /^\d+$/.test(idOrCode.trim())
        ? { id: Number.parseInt(idOrCode.trim(), 10) }
        : { draft_code: idOrCode.trim() };

  const txOpts = options.forUpdate
    ? buildLockTxOpts(options.transaction)
    : buildTxOpts(options.transaction);
  const found = await model.findOne({ where, ...txOpts });
  if (!found) {
    throw new DraftEbomServiceError('DRAFT_BOM_NOT_FOUND', 404, `未找到草稿 BOM: ${idOrCode}`, {
      idOrCode,
    });
  }
  return toPlain(found);
}

export async function findRowsForDraftBom(
  db: Database,
  draftBomId: number,
  options: { transaction?: unknown; forUpdate?: boolean } = {},
): Promise<Record<string, any>[]> {
  const rowModel = getDraftBomRowsModel(db);
  const txOpts = options.forUpdate
    ? buildLockTxOpts(options.transaction)
    : buildTxOpts(options.transaction);
  const rawRows = await rowModel.findAll({
    where: { draft_bom_id: draftBomId },
    order: [
      ['sort_order', 'ASC'],
      ['id', 'ASC'],
    ],
    ...txOpts,
  });
  return rawRows.map(toPlain);
}

/**
 * Atomic conditional CAS bump on the aggregate root `rd_plm_draft_boms` header.
 * Enforces `WHERE id = :id AND lock_version = :lock AND status = 'draft'` + `affectedCount === 1`.
 */
export async function bumpHeaderLockVersionCas(
  db: Database,
  header: Record<string, any>,
  tx: unknown,
  expectedLockVersion?: number,
): Promise<number> {
  const currentLock = Number(header.lock_version ?? 1);
  if (expectedLockVersion !== undefined && expectedLockVersion !== currentLock) {
    throw new DraftEbomServiceError(
      'OPTIMISTIC_LOCK_CONFLICT',
      409,
      `草稿 BOM ${header.draft_code} 版本已变更（期望 v${expectedLockVersion}，当前 v${currentLock}），请刷新后重试`,
      { expected: expectedLockVersion, actual: currentLock },
    );
  }
  const nextLock = currentLock + 1;
  const res = await getDraftBomsModel(db).update(
    { lock_version: nextLock },
    {
      where: {
        id: Number(header.id),
        lock_version: currentLock,
        status: 'draft',
      },
      ...buildTxOpts(tx),
    },
  );
  assertCasAffectedOne(res, `草稿 BOM ${header.draft_code}`, currentLock);
  return nextLock;
}
