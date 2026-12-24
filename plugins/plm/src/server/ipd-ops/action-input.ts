import type { ActionContext } from '@nocobase/server';
import { getQueryString } from '../auth-helpers';
import { parseOptionalInt } from '../plugin-action-helpers';
import { IpdOpsServiceError } from './errors';

export function resolveEntityId(ctx: ActionContext, body: Record<string, unknown>): number {
  const fromQuery = parseOptionalInt(getQueryString(ctx, 'id'));
  if (fromQuery !== undefined) return fromQuery;
  const rawBodyId = body.id;
  if (typeof rawBodyId === 'number' && Number.isInteger(rawBodyId)) return rawBodyId;
  if (typeof rawBodyId === 'string') {
    const parsed = Number.parseInt(rawBodyId, 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return NaN;
}

export function omitIdField(body: Record<string, unknown>): Record<string, unknown> {
  const { id: _ignored, ...rest } = body;
  return rest;
}

export function resolveOptionalLockVersion(
  ctx: ActionContext,
  body: Record<string, unknown>,
): number | undefined {
  const rawQuery = getQueryString(ctx, 'lockVersion');
  const raw = rawQuery !== undefined && rawQuery !== '' ? rawQuery : body.lockVersion;
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw <= 0) {
      throw new IpdOpsServiceError('INVALID_LOCK_VERSION', 400, '乐观锁版本号 lockVersion 必须为正整数');
    }
    return raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^[1-9]\d*$/.test(trimmed)) {
      throw new IpdOpsServiceError('INVALID_LOCK_VERSION', 400, '乐观锁版本号 lockVersion 必须为正整数');
    }
    const parsed = parseOptionalInt(trimmed);
    if (parsed === undefined || parsed <= 0) {
      throw new IpdOpsServiceError('INVALID_LOCK_VERSION', 400, '乐观锁版本号 lockVersion 必须为正整数');
    }
    return parsed;
  }
  throw new IpdOpsServiceError('INVALID_LOCK_VERSION', 400, '乐观锁版本号 lockVersion 必须为正整数');
}
