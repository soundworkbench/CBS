import type { Database } from '@nocobase/database';
import type { ActionContext, Plugin } from '@nocobase/server';
import { getQueryString, getRequestBody, sendError } from '../auth-helpers';
import { sendJson, type ResourcerActionHandler } from '../plugin-action-helpers';
import {
  assertProductReadAccess,
  assertProductWriteAccess,
  isUniqueConstraintError,
  ProductWorkbenchError,
  resolveProductWorkbenchActor,
  type ProductWorkbenchActor,
} from '../product-workbench/errors';
import {
  TECH_TREE_COLLECTION_NAMES,
  TECH_TREE_COLLECTIONS,
  TECH_TREE_RESTRICTED_REST_COLLECTION_NAMES,
} from './collections';
import {
  getTechTree,
  linkTechTreeCbb,
  syncTechTreeFromPlanning,
  upsertTechTreeNode,
} from './tech-tree-service';

export {
  TECH_TREE_COLLECTION_NAMES,
  TECH_TREE_COLLECTIONS,
  TECH_TREE_RESTRICTED_REST_COLLECTION_NAMES,
};

export const TECH_TREE_ACTION_NAMES = [
  'techTreeGet',
  'techTreeNodeUpsert',
  'techTreeLinkCbb',
  'techTreeSyncFromPlanning',
] as const;

export type TechTreeActionName = (typeof TECH_TREE_ACTION_NAMES)[number];
export type TechTreePluginLike = Plugin | { db: Database } | Database;

function resolveDb(pluginOrDb: TechTreePluginLike): Database {
  if (pluginOrDb && typeof pluginOrDb === 'object' && 'db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  return pluginOrDb as Database;
}

function handleTechTreeError(ctx: ActionContext, error: unknown): void {
  if (error instanceof ProductWorkbenchError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '技术树编码或关联唯一键冲突，请刷新后重试');
    return;
  }
  sendError(ctx, 500, 'TECH_TREE_INTERNAL_ERROR', '技术树服务内部错误');
}

function wrapGuarded(
  db: Database,
  guard: 'read' | 'write',
  label: string,
  fn: (ctx: ActionContext, lookupDb: Database, actor: ProductWorkbenchActor) => Promise<unknown>,
  successStatus = 200,
): ResourcerActionHandler {
  return async (ctx, next) => {
    try {
      const lookupDb = (ctx.db as Database | undefined) ?? db;
      const actor = await resolveProductWorkbenchActor(ctx, lookupDb);
      if (guard === 'read') assertProductReadAccess(actor, label);
      else assertProductWriteAccess(actor, label);

      const result = await fn(ctx, lookupDb, actor);
      sendJson(ctx, result, successStatus);
    } catch (err) {
      handleTechTreeError(ctx, err);
    }
    await next();
  };
}

export function createTechTreeActions(
  pluginOrDb: TechTreePluginLike,
): Record<TechTreeActionName, ResourcerActionHandler> {
  const db = resolveDb(pluginOrDb);

  return {
    techTreeGet: wrapGuarded(db, 'read', '查看技术树 SSOT', (ctx, lookupDb) =>
      getTechTree(lookupDb, {
        domain_code: getQueryString(ctx, 'domain_code') ?? getQueryString(ctx, 'domainCode'),
        status: getQueryString(ctx, 'status'),
        q: getQueryString(ctx, 'q'),
      }),
    ),

    techTreeNodeUpsert: wrapGuarded(db, 'write', '维护技术树节点', (ctx, lookupDb, actor) =>
      upsertTechTreeNode(lookupDb, getRequestBody(ctx), actor),
    ),

    techTreeLinkCbb: wrapGuarded(db, 'write', '维护技术树与 CBB/TRL/产品关联', (ctx, lookupDb, actor) =>
      linkTechTreeCbb(lookupDb, getRequestBody(ctx), actor),
    ),

    techTreeSyncFromPlanning: wrapGuarded(
      db,
      'write',
      '从规划资产同步技术树基线',
      (ctx, lookupDb, actor) => syncTechTreeFromPlanning(lookupDb, getRequestBody(ctx), actor),
    ),
  };
}
