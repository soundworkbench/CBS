import type { Database } from '@nocobase/database';
import type { ActionContext, Plugin } from '@nocobase/server';
import type {
  GtmAudienceScope,
  GtmFirstOrderRecordType,
  GtmFunnelStage,
  GtmIpdGateAnchor,
  GtmLaunchPlanStatus,
  GtmLaunchTier,
  GtmOrderOutcome,
  GtmSalesKitApprovalStatus,
  GtmSalesKitType,
  GtmValuePropItemType,
  GtmValuePropStatus,
} from '../../shared/gtm/index';
import { getQueryString, getRequestBody, sendError } from '../auth-helpers';
import {
  parseOptionalBoolean,
  parseOptionalInt,
  sendJson,
  type ResourcerActionHandler,
} from '../plugin-action-helpers';
import {
  GTM_RESTRICTED_REST_COLLECTION_NAMES,
  registerGtmCollections,
  RESTRICTED_REST_COLLECTION_NAMES,
} from './collections';
import {
  GtmServiceError,
  isUniqueConstraintError,
  requireGtmActor,
  requireGtmFinancialActor,
  sanitizeGtmResponse,
  sanitizeGtmString,
} from './guards';
import {
  listLaunchPlans,
  listValuePropositions,
  updateLaunchPlanStatus,
  updateValuePropositionStatus,
  upsertLaunchPlan,
  upsertValueProposition,
} from './launch-value-service';
import {
  getGtmSummary,
  listFirstOrders,
  upsertFirstOrder,
} from './first-orders-service';
import {
  listSalesKits,
  publishOrTransitionSalesKit,
  upsertSalesKit,
  verifySalesKitExternalShare,
} from './sales-kit-service';

export {
  GTM_RESTRICTED_REST_COLLECTION_NAMES,
  registerGtmCollections,
  RESTRICTED_REST_COLLECTION_NAMES,
};

export const GTM_ACTION_NAMES = [
  'gtmSummary',
  'gtmLaunchList',
  'gtmLaunchUpsert',
  'gtmLaunchStatusUpdate',
  'gtmValuePropList',
  'gtmValuePropUpsert',
  'gtmValuePropStatusUpdate',
  'gtmSalesKitList',
  'gtmSalesKitUpsert',
  'gtmSalesKitPublish',
  'gtmSalesKitExportCheck',
  'gtmFirstOrdersList',
  'gtmFirstOrderUpsert',
] as const;

export type GtmActionName = (typeof GTM_ACTION_NAMES)[number];
export type GtmPluginOrDb = Plugin | { db: Database } | Database;

function resolveDb(pluginOrDb: GtmPluginOrDb): Database {
  if (pluginOrDb && typeof pluginOrDb === 'object' && 'db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  return pluginOrDb as Database;
}

function handleGtmError(ctx: ActionContext, error: unknown): void {
  if (error instanceof GtmServiceError) {
    sendError(ctx, error.status, error.code, sanitizeGtmString(error.message), sanitizeGtmResponse(error.details));
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'GTM_UNIQUE_CONFLICT', '唯一编码冲突，请检查后重试');
    return;
  }
  sendError(ctx, 500, 'GTM_INTERNAL_ERROR', 'GTM 工作台服务内部错误');
}

function wrapAction(
  db: Database,
  mode: 'read' | 'write',
  label: string,
  fn: (ctx: ActionContext, lookupDb: Database, actor: Awaited<ReturnType<typeof requireGtmActor>>) => Promise<unknown>,
): ResourcerActionHandler {
  return async (ctx, next) => {
    try {
      const lookupDb = (ctx.db as Database | undefined) ?? db;
      const actor = await requireGtmActor(ctx, db, mode, label);
      const data = await fn(ctx, lookupDb, actor);
      sendJson(ctx, data);
    } catch (error) {
      handleGtmError(ctx, error);
    }
    await next();
  };
}

function wrapFinancialAction(
  db: Database,
  mode: 'read' | 'write',
  label: string,
  fn: (ctx: ActionContext, lookupDb: Database, actor: Awaited<ReturnType<typeof requireGtmFinancialActor>>) => Promise<unknown>,
): ResourcerActionHandler {
  return async (ctx, next) => {
    try {
      const lookupDb = (ctx.db as Database | undefined) ?? db;
      const actor = await requireGtmFinancialActor(ctx, db, mode, label);
      const data = await fn(ctx, lookupDb, actor);
      sendJson(ctx, data);
    } catch (error) {
      handleGtmError(ctx, error);
    }
    await next();
  };
}

/**
 * Returns all 13 GTM Hub NocoBase `plmWorkbench:*` action handlers with strict DB-only fail-closed RBAC.
 * - Non-financial launch readiness (`gtmLaunch*`) & product value propositions (`gtmValueProp*`) remain readable by engineering roles.
 * - Commercial deal / first-orders (`gtmFirstOrder*`) & restricted sales-kit pricing (`gtmSalesKit*`) fail closed with `403 FORBIDDEN_FINANCIAL_ACCESS` unless caller holds `RD_FINANCIAL_VIEW_ROLES`.
 * - `gtmSummary` strips commercial deal & sales-kit data server-side when `!canViewBusinessFinancials`.
 */
export function getGtmActions(pluginOrDb: GtmPluginOrDb): Record<GtmActionName, ResourcerActionHandler> {
  const db = resolveDb(pluginOrDb);

  return {
    gtmSummary: wrapAction(db, 'read', 'GTM 总览指标', async (_ctx, lookupDb, actor) => {
      return getGtmSummary(lookupDb, { canViewBusinessFinancials: actor.canViewBusinessFinancials });
    }),

    gtmLaunchList: wrapAction(db, 'read', '上市计划列表', async (ctx, lookupDb) => {
      return listLaunchPlans(lookupDb, {
        project_id: parseOptionalInt(getQueryString(ctx, 'project_id')),
        product_tree_node_id: getQueryString(ctx, 'product_tree_node_id'),
        product_line: getQueryString(ctx, 'product_line'),
        launch_tier: getQueryString(ctx, 'launch_tier') as GtmLaunchTier | undefined,
        ipd_gate_anchor: getQueryString(ctx, 'ipd_gate_anchor') as GtmIpdGateAnchor | undefined,
        status: getQueryString(ctx, 'status') as GtmLaunchPlanStatus | undefined,
        q: getQueryString(ctx, 'q'),
      });
    }),

    gtmLaunchUpsert: wrapAction(db, 'write', '保存上市计划', async (ctx, lookupDb, actor) => {
      return upsertLaunchPlan(lookupDb, getRequestBody(ctx), actor);
    }),

    gtmLaunchStatusUpdate: wrapAction(db, 'write', '变更上市计划状态', async (ctx, lookupDb, actor) => {
      return updateLaunchPlanStatus(lookupDb, getRequestBody(ctx), actor);
    }),

    gtmValuePropList: wrapAction(db, 'read', '卖点与竞争列表', async (ctx, lookupDb) => {
      return listValuePropositions(lookupDb, {
        project_id: parseOptionalInt(getQueryString(ctx, 'project_id')),
        product_tree_node_id: getQueryString(ctx, 'product_tree_node_id'),
        item_type: getQueryString(ctx, 'item_type') as GtmValuePropItemType | undefined,
        status: getQueryString(ctx, 'status') as GtmValuePropStatus | undefined,
        target_segment: getQueryString(ctx, 'target_segment'),
        q: getQueryString(ctx, 'q'),
      });
    }),

    gtmValuePropUpsert: wrapAction(db, 'write', '保存卖点与竞争条目', async (ctx, lookupDb, actor) => {
      return upsertValueProposition(lookupDb, getRequestBody(ctx), actor);
    }),

    gtmValuePropStatusUpdate: wrapAction(db, 'write', '变更卖点核验状态', async (ctx, lookupDb, actor) => {
      return updateValuePropositionStatus(lookupDb, getRequestBody(ctx), actor);
    }),

    gtmSalesKitList: wrapFinancialAction(db, 'read', '销售工具包列表', async (ctx, lookupDb) => {
      return listSalesKits(lookupDb, {
        project_id: parseOptionalInt(getQueryString(ctx, 'project_id')),
        product_tree_node_id: getQueryString(ctx, 'product_tree_node_id'),
        kit_type: getQueryString(ctx, 'kit_type') as GtmSalesKitType | undefined,
        audience_scope: getQueryString(ctx, 'audience_scope') as GtmAudienceScope | undefined,
        approval_status: getQueryString(ctx, 'approval_status') as
          | GtmSalesKitApprovalStatus
          | undefined,
        q: getQueryString(ctx, 'q'),
      });
    }),

    gtmSalesKitUpsert: wrapFinancialAction(db, 'write', '保存销售工具包', async (ctx, lookupDb, actor) => {
      return upsertSalesKit(lookupDb, getRequestBody(ctx), actor);
    }),

    gtmSalesKitPublish: wrapFinancialAction(db, 'write', '审批发布销售工具包', async (ctx, lookupDb, actor) => {
      return publishOrTransitionSalesKit(lookupDb, getRequestBody(ctx), actor);
    }),

    gtmSalesKitExportCheck: wrapFinancialAction(db, 'read', '工具包外发合规核验', async (ctx, lookupDb) => {
      const body = getRequestBody(ctx);
      const idFromQuery = parseOptionalInt(getQueryString(ctx, 'id'));
      const idFromBody =
        typeof body.id === 'number'
          ? body.id
          : typeof body.id === 'string'
            ? parseOptionalInt(body.id)
            : undefined;
      return verifySalesKitExternalShare(lookupDb, idFromQuery ?? idFromBody ?? Number.NaN);
    }),

    gtmFirstOrdersList: wrapFinancialAction(db, 'read', '前三单样板点与复盘列表', async (ctx, lookupDb) => {
      return listFirstOrders(lookupDb, {
        project_id: parseOptionalInt(getQueryString(ctx, 'project_id')),
        product_tree_node_id: getQueryString(ctx, 'product_tree_node_id'),
        record_type: getQueryString(ctx, 'record_type') as GtmFirstOrderRecordType | undefined,
        funnel_stage: getQueryString(ctx, 'funnel_stage') as GtmFunnelStage | undefined,
        outcome: getQueryString(ctx, 'outcome') as GtmOrderOutcome | undefined,
        product_line: getQueryString(ctx, 'product_line'),
        is_existing_customer: parseOptionalBoolean(getQueryString(ctx, 'is_existing_customer')),
        q: getQueryString(ctx, 'q'),
      });
    }),

    gtmFirstOrderUpsert: wrapFinancialAction(db, 'write', '保存前三单样板点或复盘', async (ctx, lookupDb, actor) => {
      return upsertFirstOrder(lookupDb, getRequestBody(ctx), actor);
    }),
  };
}

/**
 * Alias matching Wave 4 `create*Actions` wiring convention.
 */
export const createGtmActions = getGtmActions;
