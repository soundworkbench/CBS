import type { Database } from '@nocobase/database';
import type { ActionHandler } from '@nocobase/server';
import { z } from 'zod';
import { getQueryString, resolveEffectiveRoleNames, sendError } from '../auth-helpers';
import { sendJson } from '../plugin-action-helpers';
import { isPostgresDb } from '../sap-plm-service';
import { searchCompanyParts } from './company-search';

const filters = z.object({
  keyword: z.string().trim().min(1).max(100),
  packageCode: z.string().trim().max(32).optional(),
  minTemp: z.coerce.number().finite().optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
});

export function catalogActions(db: Database): Record<string, ActionHandler> {
  return {
    async engineeringCatalog(ctx, next) {
      const roles = await resolveEffectiveRoleNames(ctx);
      if (!roles.some(role => ['root', 'plm_admin', 'plm_engineer', 'rd_engineer'].includes(role))) {
        return sendError(ctx, 403, 'FORBIDDEN', '需要物料检索权限');
      }
      const input = filters.safeParse({
        keyword: getQueryString(ctx, 'keyword'),
        packageCode: getQueryString(ctx, 'packageCode'),
        minTemp: getQueryString(ctx, 'minTemp'),
        page: getQueryString(ctx, 'page'),
      });
      if (!input.success) return sendError(ctx, 400, 'INVALID_QUERY', '请核验检索条件');
      if (!isPostgresDb(db)) return sendError(ctx, 501, 'POSTGRES_REQUIRED', '需要 PostgreSQL');
      const { keyword, ...options } = input.data;
      sendJson(ctx, await searchCompanyParts(db, keyword, options));
      await next();
    },
  };
}
