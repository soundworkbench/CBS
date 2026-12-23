// Keep the domains' distinct code precedence, dialects and message fallbacks.

export function isUniqueConstraintError(err: unknown): boolean {
  const e = err as Record<string, any> | null | undefined;
  if (!e || typeof e !== 'object') return false;
  const name = String(e.name ?? '');
  const code = String(e.code ?? e.original?.code ?? e.parent?.code ?? '');
  const msg = String(e.message ?? '');
  return (
    name === 'SequelizeUniqueConstraintError' ||
    code === '23505' ||
    code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    /unique constraint|duplicate key/i.test(msg)
  );
}

export function isPgUniqueConstraintCode(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as {
    name?: string;
    code?: string;
    parent?: { code?: string };
    original?: { code?: string };
  };
  if (anyErr.name === 'SequelizeUniqueConstraintError') return true;
  const pgCode = anyErr.code ?? anyErr.parent?.code ?? anyErr.original?.code;
  return pgCode === '23505';
}

export function isPgUniqueConstraintOrDuplicateKeyValue(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as Record<string, any>;
  if (
    e.code === '23505' ||
    e.original?.code === '23505' ||
    e.parent?.code === '23505' ||
    e.name === 'SequelizeUniqueConstraintError'
  ) {
    return true;
  }
  const msg = typeof e.message === 'string' ? e.message.toLowerCase() : '';
  return msg.includes('unique constraint') || msg.includes('duplicate key value');
}

export function isPgUniqueConstraintOrDuplicateKey(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as Record<string, any>;
  if (e.name === 'SequelizeUniqueConstraintError') return true;
  if (e.original?.code === '23505' || e.parent?.code === '23505' || e.code === '23505') return true;
  return typeof e.message === 'string' && /unique constraint|duplicate key/i.test(e.message);
}

export function buildLockTxOpts(transaction: unknown): Record<string, unknown> {
  if (!transaction) return {};
  const tx = transaction as { LOCK?: { UPDATE?: unknown } };
  return {
    transaction,
    lock: tx.LOCK?.UPDATE ?? 'UPDATE',
  };
}

export function extractAffectedCount(updateResult: unknown): number {
  if (typeof updateResult === 'number') return updateResult;
  if (Array.isArray(updateResult) && typeof updateResult[0] === 'number') {
    return updateResult[0];
  }
  return 0;
}

type DomainError = new (
  code: 'OPTIMISTIC_LOCK_CONFLICT',
  status: 409,
  message: string,
  details: Record<string, unknown>,
) => Error;

export function createCasAssertion(ErrorClass: DomainError) {
  return function assertCasAffectedOne(
    updateResult: unknown,
    entityLabel: string,
    expectedLockVersion: number,
  ): void {
    const affected = extractAffectedCount(updateResult);
    if (affected !== 1) {
      throw new ErrorClass(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `${entityLabel} 已被其他工程师并发修改，请刷新后重试`,
        { entityLabel, expectedLockVersion, affectedCount: affected },
      );
    }
  };
}
