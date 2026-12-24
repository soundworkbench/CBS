import { canPlmAction } from '../rbac-policy';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { z } from 'zod';
import { hasFinancialViewRole } from '../../shared/access-control/types';
import { BOM_SUBSTITUTE_WRITE_ROLES } from '../../shared/bom-substitute';
import { RD_PART_MASTER_EDIT_ROLES } from '../../shared/part-master';
import { resolveTrustedAccessActor } from '../access-control/auth-resolver';
import { AccessControlError } from '../access-control/errors';
import { getQueryString, getRequestBody, sendError } from '../auth-helpers';
import { BomSubstituteServiceError } from '../bom-substitute/errors';
import { PlmServiceError } from '../plm/common';
import { fail, type Actor } from '../plm-media/common';
import { parseOptionalBoolean, sendJson, type ResourcerActionHandler } from '../plugin-action-helpers';
import { deadstock, options, substitute, summary } from './deadstock';
import { syncInventory } from './inventory';
import { applyDecision, clusters } from './normalization';

export const OPTIMIZATION_ACTIONS = [
  'syncSapInventory','plmOptimizationSummary','plmNormalizationClusters',
  'plmNormalizationApply','plmDeadstockList','plmDeadstockSubstitute',
] as const;

function paging(ctx: ActionContext) {
  return {
    page: z.coerce.number().int().min(1).max(1000000).parse(getQueryString(ctx,'page') ?? 1),
    pageSize: z.coerce.number().int().min(1).max(100).parse(getQueryString(ctx,'pageSize') ?? 20),
    q: z.string().trim().max(100).parse(getQueryString(ctx,'q') ?? ''),
  };
}

function facet(ctx: ActionContext, key: string, choices: [string, ...string[]]) {
  const legacy = getQueryString(ctx,'filter');
  const raw = getQueryString(ctx,key) ?? (legacy && choices.includes(legacy) ? legacy : '');
  return raw ? z.array(z.enum(choices)).max(choices.length).parse(raw.split(',')) : [];
}

function wantsFinancials(ctx: ActionContext) {
  const body = getRequestBody(ctx);
  return ['includeFinancials','financialOnly','includeFinancial'].some(k =>
    parseOptionalBoolean(getQueryString(ctx,k) ?? String(ctx.action?.params?.[k] ?? body[k])) === true) ||
    ['financial','financials'].includes(String(getQueryString(ctx,'section') ?? body.section));
}

export function createOptimizationActions(db: Database) {
  function action(allowed: readonly string[] | 'sync.run' | null, fn: (
    actor: Actor, body: unknown, ctx: ActionContext, financial: boolean,
  ) => Promise<unknown>): ResourcerActionHandler {
    return async (ctx,next) => {
      try {
        const { userId,effectiveRoles: roles } = await resolveTrustedAccessActor(ctx,db);
        const financial = hasFinancialViewRole(roles);
        if (!financial && wantsFinancials(ctx)) fail(403,'FORBIDDEN_FINANCIAL_ACCESS','需要财务查看权限');
        const permitted = !allowed || (typeof allowed === 'string'
          ? canPlmAction(allowed, roles) : roles.some(role => allowed.includes(role)));
        if (!roles.length || !permitted) {
          fail(403,'FORBIDDEN','当前角色无权执行该操作');
        }
        if (allowed && ctx.request.method?.toUpperCase() !== 'POST') fail(405,'POST_REQUIRED','请使用 POST');
        const result = await fn({ userId, roles, name:'物料工程师' },getRequestBody(ctx),ctx,financial);
        sendJson(ctx,result);
      } catch (error) {
        if (error instanceof AccessControlError || error instanceof PlmServiceError || error instanceof BomSubstituteServiceError) {
          sendError(ctx,error.status,error.code,error.message);
        } else if (error instanceof z.ZodError) sendError(ctx,400,'INVALID_INPUT','请核对输入字段和取值');
        else sendError(ctx,500,'OPTIMIZATION_ERROR','物料治理服务暂不可用');
      }
      await next();
    };
  }
  return {
    syncSapInventory: action('sync.run', (actor,body) => syncInventory(db,actor,body)),
    plmOptimizationSummary: action(null, async (_,body,ctx,financial) =>
      ({ canViewFinancials:financial, ...await summary(db,financial) })),
    plmNormalizationClusters: action(null, (_,body,ctx) => clusters(db, paging(ctx),
      facet(ctx,'decisionStatus',['pending','preferred']))),
    plmNormalizationApply: action(RD_PART_MASTER_EDIT_ROLES, (actor,body) => applyDecision(db,actor,body)),
    plmDeadstockList: action(null, async (actor,body,ctx,financial) => {
      const page = paging(ctx);
      const sap = getQueryString(ctx,'sap_code');
      const data = sap ? await options(db,sap,financial,page) : await deadstock(db,page,financial,
        facet(ctx,'deadstockScope',['180d','365d','zero_bom']));
      return { ...data,canViewFinancials:financial };
    }),
    plmDeadstockSubstitute: action(BOM_SUBSTITUTE_WRITE_ROLES, (actor,body) => substitute(db,actor,body)),
  } satisfies Record<typeof OPTIMIZATION_ACTIONS[number], ResourcerActionHandler>;
}
