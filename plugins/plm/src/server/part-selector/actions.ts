import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { z } from 'zod';
import { PART_PROVIDERS, type ExternalPartRef } from '../../shared/part-selector';
import { extractRoleNames, getRequestBody, hydrateNocoBaseAuthIfNeeded, sendError } from '../auth-helpers';
import type { ResourcerActionHandler } from '../plugin-action-helpers';
import { searchCompanyParts } from './company-search';
import { PartSelectorError } from './db';
import { getPartDetail, partFindSimilarByParams } from './detail-service';
import { createExternalPartCatalog, postgresExternalPartCache, type ExternalPartCache } from './external-cache';
import type { ExternalProviderOptions } from './external-providers';
import { findDuplicate, importAsAvlCandidate, importAsNewPartRequest } from './import-service';
import { allowedPersistenceProviders, requireProviderPersistence } from './persistence-policy';
import { catalogId, object, sanitizeEngineeringText } from './projection';

const WRITE_ROLES = new Set(['rd_builder', 'rd_pmo', 'plm_admin', 'admin']);
const READ_ROLES = new Set([...WRITE_ROLES, 'rd_member', 'rd_viewer']);
const GUEST_ROLES = new Set(['guest', 'anonymous', 'public']);

async function authorize(ctx: ActionContext, db: Database, write: boolean) {
  const user = ctx.state?.currentUser;
  const userId = user?.id;
  if (user?.isGuest === true || GUEST_ROLES.has(String(user?.username ?? '').trim().toLowerCase())) {
    throw new PartSelectorError(401, 'UNAUTHENTICATED', '请先登录研发工作台');
  }
  if ((typeof userId !== 'string' && typeof userId !== 'number') || !/^\d{1,20}$/.test(String(userId)) || /^0+$/.test(String(userId))) {
    throw new PartSelectorError(401, 'UNAUTHENTICATED', '请先登录研发工作台');
  }

  let roles: string[];
  try {
    const model = db.getCollection?.('rolesUsers')?.model;
    const rows = model
      ? await model.findAll({ where: { userId }, attributes: ['roleName'] })
      : await db.getRepository('rolesUsers').find({ filter: { userId }, fields: ['roleName'] });
    if (!Array.isArray(rows)) throw new Error('Invalid rolesUsers response');
    roles = rows.map((row) => {
      const plain = object(typeof row?.toJSON === 'function' ? row.toJSON() : row);
      const role = plain.roleName ?? plain.role_name;
      if (typeof role !== 'string' || !role.trim()) throw new Error('Invalid rolesUsers role name');
      return role.trim();
    });
  } catch {
    throw new PartSelectorError(503, 'ROLE_LOOKUP_UNAVAILABLE', '角色核验暂不可用');
  }

  if (roles.length && roles.every((role) => GUEST_ROLES.has(role))) {
    throw new PartSelectorError(401, 'UNAUTHENTICATED', '请先登录研发工作台');
  }
  if (!roles.some((role) => (write ? WRITE_ROLES : READ_ROLES).has(role))) {
    throw new PartSelectorError(403, 'FORBIDDEN_ROLE', '当前角色无权执行此操作');
  }
  const activeRoles = extractRoleNames(ctx, { requireActiveRole: true }).filter(role => roles.includes(role));
  return { userId: String(userId), activeRoles, canImport: roles.some((role) => WRITE_ROLES.has(role)) };
}

const identifier = z.string().trim().max(120).refine((value) => Boolean(catalogId(value)));
const companyRef = z.object({ sapCode: identifier });
const externalRef = z.object({ provider: z.enum(PART_PROVIDERS), externalPartNo: identifier });
const keywordInput = z.object({
  keyword: z.string().trim().max(120).default(''),
  source: z.enum(['company', 'external', 'all']).default('all'),
  packageCode: z.string().trim().max(120).optional(),
  activeOnly: z.boolean().optional(),
  minTemp: z.number().finite().min(-273).max(1000).optional(),
  page: z.number().int().min(1).max(100000).default(1),
});
const similarInput = companyRef.extend({ parameterKeys: z.array(z.string().regex(/^[a-z0-9_]{1,80}$/)).min(1).max(6) });

export const PART_SELECTOR_ACTION_NAMES = [
  'partSelectorSearch', 'partSelectorDetail', 'partFindSimilarByParams',
  'partSelectorCheckDuplicate', 'importAsNewPartRequest', 'importAsAvlCandidate',
] as const;

export function createPartSelectorActions(
  db: Database, options: ExternalProviderOptions & { cache?: ExternalPartCache } = {},
): Record<typeof PART_SELECTOR_ACTION_NAMES[number], ResourcerActionHandler> {
  const now = options.now ?? Date.now;
  const allowPersistence = allowedPersistenceProviders(options.env);
  const cache = options.cache ?? postgresExternalPartCache(db, allowPersistence);
  const catalog = createExternalPartCatalog(cache, options);

  function resolveImport(ref: ExternalPartRef) {
    requireProviderPersistence(ref.provider, allowPersistence);
    return catalog.resolve(ref);
  }

  function action<S extends z.ZodTypeAny>(
    schema: S, write: boolean,
    run: (input: z.output<S>, actor: Awaited<ReturnType<typeof authorize>>) => Promise<unknown>,
  ): ResourcerActionHandler {
    return async (ctx, next) => {
      try {
        await hydrateNocoBaseAuthIfNeeded(ctx);
        const actor = await authorize(ctx, db, write);
        if (write && ctx.request?.method !== 'POST') throw new PartSelectorError(405, 'METHOD_NOT_ALLOWED', '请使用 POST 提交');
        const parsed = schema.safeParse(getRequestBody(ctx));
        if (!parsed.success) throw new PartSelectorError(400, 'INVALID_INPUT', '器件选型输入格式无效');
        ctx.withoutDataWrapping = true;
        ctx.body = await run(parsed.data, actor);
        ctx.status = 200;
      } catch (error) {
        if (error instanceof PartSelectorError) sendError(ctx, error.status, error.code, error.message);
        else sendError(ctx, 503, 'PART_SELECTOR_UNAVAILABLE', '器件选型暂不可用，请稍后重试');
      }
      await next();
    };
  }

  return {
    partSelectorSearch: action(keywordInput, false, async ({ keyword, source, ...options }, { canImport }) => {
      const [company, external] = await Promise.all([
        source === 'external' ? { company: [], companyTotal: 0 } : searchCompanyParts(db, keyword, options),
        source === 'company' ? { external: [], providers: [] } : catalog.search(sanitizeEngineeringText(keyword)),
      ]);
      return { ...company, ...external, canImport };
    }),
    partSelectorDetail: action(companyRef, false, ({ sapCode }, { activeRoles }) =>
      getPartDetail(db, sapCode, allowPersistence, activeRoles)),
    partFindSimilarByParams: action(similarInput, false, ({ sapCode, parameterKeys }) => partFindSimilarByParams(db, sapCode, parameterKeys)),
    partSelectorCheckDuplicate: action(externalRef, false, async (ref) => findDuplicate(db, await catalog.resolve(ref))),
    importAsNewPartRequest: action(externalRef, true, async (ref, { userId }) =>
      importAsNewPartRequest(db, await resolveImport(ref), userId, now(), allowPersistence)),
    importAsAvlCandidate: action(externalRef.extend({ sapCode: identifier }), true, async ({ sapCode, ...ref }, { userId }) =>
      importAsAvlCandidate(db, await resolveImport(ref), sapCode, userId, now(), allowPersistence)),
  };
}
