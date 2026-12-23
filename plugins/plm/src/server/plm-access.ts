import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { computeWorkbenchCapabilities } from '../shared/access-control';
import { resolveEffectiveRoleNames } from './auth-helpers';
import { PlmServiceError } from './plm/common';

export async function requireBomRead(ctx: ActionContext, db: Database) {
  const roles = await resolveEffectiveRoleNames(ctx, db);
  if (!computeWorkbenchCapabilities(roles).capabilities.canViewBom) {
    throw new PlmServiceError('BOM_READ_DENIED', 403, '无权查看工程 BOM');
  }
  return roles;
}

export function anonymousBomReader(ctx: ActionContext) {
  const user = ctx.state?.currentUser;
  return !user?.id || !String(user.id).trim() || user.isGuest ||
    [user.id, user.username].some(value => /^(guest|anonymous)$/i.test(String(value).trim()));
}

export async function requireBomCatalogRead(ctx: ActionContext, db: Database) {
  if (anonymousBomReader(ctx)) {
    throw new PlmServiceError('UNAUTHENTICATED', 401, '请先登录');
  }
  await requireBomRead(ctx, db);
  if ((ctx.request?.method ?? ctx.method ?? 'GET').toUpperCase() !== 'GET') {
    ctx.set?.('Allow', 'GET');
    throw new PlmServiceError('METHOD_NOT_ALLOWED', 405, '请求方法错误');
  }
}

export function bomCatalogParams(ctx: ActionContext) {
  return Object.fromEntries(['groupKey', 'q', 'page', 'pageSize'].map(key =>
    [key, ctx.action?.params?.[key] ?? ctx.request?.query?.[key]]));
}
