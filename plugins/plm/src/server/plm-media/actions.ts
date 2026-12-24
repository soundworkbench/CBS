import { canPlmAction } from '../rbac-policy';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { z } from 'zod';
import { RD_PART_MASTER_EDIT_ROLES } from '../../shared/part-master';
import { getHeaderValue, getQueryString, getRequestBody, loadUserRolesFromDb, resolveEffectiveRoleNames, sendError } from '../auth-helpers';
import { sendJson, type ResourcerActionHandler } from '../plugin-action-helpers';
import { DrawingPkgError } from '../drawing-pkg/drawing-package-helpers';
import { PlmServiceError } from '../plm/common';
import { Catalog } from '../part-catalog/lookup';
import { partSpecsBatchParse, partSpecsBatchEnrichExternal } from '../part-catalog/batch';
import { approve, saveDraft } from '../part-catalog/specs';
import { code, fail, positive, type Actor } from './common';
import { PartImages } from './images';

export const PART_GOVERNANCE_ACTIONS = [
  'plmPartImageList', 'plmPartImageServe', 'plmPartImageUpload', 'plmPartImageBatchImport',
  'plmPartImageSetPrimary', 'plmPartImageDelete', 'plmPartImageDeriveFromVault', 'plmPartCatalogLookup',
  'plmPartSpecSaveDraft', 'plmPartSpecApprove', 'plmPartSpecBatchApprove',
] as const;

function partGuard(db: Database, allowed: readonly string[] | 'part.batch') {
  return function guarded(write: boolean, handler: (actor: Actor, body: unknown, ctx: ActionContext) => Promise<unknown>): ResourcerActionHandler {
    return async (ctx, next) => {
      try {
        const active = await resolveEffectiveRoleNames(ctx, db);
        const user = ctx.state?.currentUser;
        if (!user?.id || user.isGuest) fail(401, 'UNAUTHENTICATED', '请先登录');
        const assigned = await loadUserRolesFromDb(ctx, user.id);
        const roles = active.filter(r => assigned.includes(r) && !['guest','anonymous'].includes(r));
        const permitted = !write || (typeof allowed === 'string'
          ? canPlmAction(allowed, roles) : roles.some(role => allowed.includes(role)));
        if (!roles.length || !permitted) {
          fail(403, 'FORBIDDEN', '当前角色无权执行该操作');
        }
        if (write && ctx.request.method?.toUpperCase() !== 'POST') fail(405, 'POST_REQUIRED', '请使用 POST');
        const result = await handler({ userId: String(user.id), roles, name: '物料工程师' }, getRequestBody(ctx), ctx);
        if (result !== undefined) sendJson(ctx, result);
      } catch (error) {
        if (error instanceof DrawingPkgError) sendError(ctx,403,'SOURCE_RESTRICTED','图档受限');
        else if (error instanceof PlmServiceError) sendError(ctx,error.status,error.code,error.message);
        else if (error instanceof z.ZodError) sendError(ctx,400,'INVALID_INPUT','请核对输入字段及文件大小');
        else sendError(ctx,500,'PART_SERVICE_ERROR','物料服务暂不可用');
      }
      await next();
    };
  };
}

export const BATCH_SPEC_ACTIONS = ['partSpecsBatchParse','partSpecsBatchEnrichExternal'] as const;

export function createBatchSpecActions(db: Database, catalog = new Catalog(db,new PartImages(db))) {
  const guarded = partGuard(db, 'part.batch');
  return {
    partSpecsBatchParse: guarded(true, (actor,body) => partSpecsBatchParse(db,actor,body)),
    partSpecsBatchEnrichExternal: guarded(true, (actor,body) => partSpecsBatchEnrichExternal(db,actor,body,catalog)),
  } satisfies Record<typeof BATCH_SPEC_ACTIONS[number], ResourcerActionHandler>;
}

export function createPartGovernanceActions(db: Database, images = new PartImages(db), catalog = new Catalog(db, images)) {
  const guarded = partGuard(db,RD_PART_MASTER_EDIT_ROLES);
  return {
    plmPartImageList: guarded(false, (actor, _, ctx) => images.list(actor, code.parse(getQueryString(ctx,'sap_code')))),
    plmPartImageServe: guarded(false, async (actor, _, ctx) => {
      const id = getQueryString(ctx,'id');
      const file = await images.serve(actor, id ? { id: positive.parse(Number(id)) } : { sap_code: getQueryString(ctx,'sap_code') });
      const etag = '"' + file.sha + '"';
      const headers = {
        'Content-Type': file.mime, 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': file.restricted ? 'private, no-store' : 'private, max-age=0, must-revalidate',
        ETag: etag, Vary: 'Authorization, Cookie, X-Role',
      };
      ctx.withoutDataWrapping = true;
      for (const [key, value] of Object.entries(headers)) {
        if (ctx.set) ctx.set(key, value);
        else (ctx.responseHeaders ??= {})[key] = value;
      }
      const unchanged = getHeaderValue(ctx, 'if-none-match') === etag;
      ctx.status = unchanged ? 304 : 200;
      ctx.body = unchanged ? null : file.bytes;
    }),
    plmPartImageUpload: guarded(true, (actor, body) => images.upload(actor, body)),
    plmPartImageBatchImport: guarded(true, (actor, body) => images.batch(actor, body)),
    plmPartImageSetPrimary: guarded(true, (actor, body) => images.change(actor, body)),
    plmPartImageDelete: guarded(true, (actor, body) => images.change(actor, body, true)),
    plmPartImageDeriveFromVault: guarded(true, (actor, body) => images.deriveFromVault(actor, body)),
    plmPartCatalogLookup: guarded(true, (actor, body) => catalog.lookup(actor, body)),
    plmPartSpecSaveDraft: guarded(true, (actor, body) => saveDraft(db, actor, body, catalog)),
    plmPartSpecApprove: guarded(true, (actor, body) => approve(db, actor, body, false)),
    plmPartSpecBatchApprove: guarded(true, (actor, body) => approve(db, actor, body, true)),
  } satisfies Record<typeof PART_GOVERNANCE_ACTIONS[number], ResourcerActionHandler>;
}
