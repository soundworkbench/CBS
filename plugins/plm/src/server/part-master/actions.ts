import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import {
  getQueryString,
  getRequestBody,
  hydrateNocoBaseAuthIfNeeded,
  resolveEffectiveRoleNames,
  sendError,
} from '../auth-helpers.js';
import {
  parseOptionalInt,
  sendJson,
  type ResourcerActionHandler,
} from '../plugin-action-helpers.js';
import {
  bulkEnrichPartsFromRows,
  getPartMasterEnriched,
  listPartAuditLogs,
  PartMasterServiceError,
  sanitizeAuditActorName,
  updatePartEngineeringProps,
  type PartMasterActor,
} from './part-enrichment-service.js';

export const PART_MASTER_ACTION_NAMES = [
  'plmPartMasterDetail',
  'plmPartEngineeringUpdate',
  'plmPartBulkEnrich',
  'plmPartAuditLogs',
] as const;

/**
 * Resolves the authenticated actor strictly from server-verified NocoBase session & DB.
 * - Never falls back to `user.email` (zero-PII audit invariant).
 * - Uses the shared narrow-only `resolveEffectiveRoleNames` contract (fail-closed when
 *   role profile is missing or narrowed to a non-editing role such as `member` / `mcp_readonly`).
 */
async function resolveVerifiedPartMasterActor(
  ctx: ActionContext,
  db: Database,
): Promise<PartMasterActor> {
  await hydrateNocoBaseAuthIfNeeded(ctx);
  const user = ctx.state?.currentUser;
  const userId =
    user && user.id !== undefined && user.id !== null && String(user.id).trim() !== ''
      ? String(user.id).trim()
      : null;

  if (!userId) {
    return { userId: null, name: '未登录用户', roles: [] };
  }

  const roles = await resolveEffectiveRoleNames(ctx, db);

  // Never read `user.email` as audit actor display name
  const rawName =
    (typeof user?.nickname === 'string' && user.nickname.trim()) ||
    (typeof user?.username === 'string' && user.username.trim()) ||
    '';
  const name = sanitizeAuditActorName(rawName, userId, roles);

  return {
    userId,
    name,
    roles,
  };
}

function handlePartMasterActionError(ctx: ActionContext, error: unknown): void {
  if (error instanceof PartMasterServiceError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  const message = error instanceof Error ? error.message : '物料主数据服务内部错误';
  sendError(ctx, 500, 'PART_MASTER_INTERNAL_ERROR', message);
}

/**
 * Factory for Part Master Enrichment NocoBase resourcer actions.
 * All 4 actions enforce fail-closed authentication at the handler boundary.
 */
export function createPartMasterActions(db: Database): Record<string, ResourcerActionHandler> {
  return {
    plmPartMasterDetail: async (ctx, next) => {
      try {
        const actor = await resolveVerifiedPartMasterActor(ctx, db);
        if (!actor.userId) {
          sendError(ctx, 401, 'UNAUTHENTICATED', '请先登录研发工作台后再访问物料主数据');
          await next();
          return;
        }
        const sapCode = String(
          getQueryString(ctx, 'sap_code') ??
            getQueryString(ctx, 'sap') ??
            ctx.action?.params?.filterByTk ??
            '',
        ).trim();
        sendJson(ctx, await getPartMasterEnriched(db, sapCode));
      } catch (err) {
        handlePartMasterActionError(ctx, err);
      }
      await next();
    },

    plmPartEngineeringUpdate: async (ctx, next) => {
      try {
        const body = getRequestBody(ctx);
        const querySap = String(
          getQueryString(ctx, 'sap_code') ??
            getQueryString(ctx, 'sap') ??
            ctx.action?.params?.filterByTk ??
            '',
        ).trim();
        const bodySap = typeof body.sap_code === 'string' ? body.sap_code.trim() : '';
        const sapCode = querySap || bodySap;
        // If query specifies a target sap_code and body supplies a conflicting sap_code,
        // keep sap_code in patch so the domain guard rejects it as a SAP-locked field mutation (400).
        const patch: Record<string, unknown> = { ...body };
        if (!querySap || bodySap === querySap) {
          delete patch.sap_code;
        }
        const actor = await resolveVerifiedPartMasterActor(ctx, db);
        const result = await updatePartEngineeringProps(db, sapCode, patch, actor);
        sendJson(ctx, result);
      } catch (err) {
        handlePartMasterActionError(ctx, err);
      }
      await next();
    },

    plmPartBulkEnrich: async (ctx, next) => {
      try {
        const body = getRequestBody(ctx);
        const actor = await resolveVerifiedPartMasterActor(ctx, db);
        const result = await bulkEnrichPartsFromRows(db, body, actor);
        sendJson(ctx, result);
      } catch (err) {
        handlePartMasterActionError(ctx, err);
      }
      await next();
    },

    plmPartAuditLogs: async (ctx, next) => {
      try {
        const actor = await resolveVerifiedPartMasterActor(ctx, db);
        if (!actor.userId) {
          sendError(ctx, 401, 'UNAUTHENTICATED', '请先登录研发工作台后再查看工程审计记录');
          await next();
          return;
        }
        const sapCode = String(
          getQueryString(ctx, 'sap_code') ??
            getQueryString(ctx, 'sap') ??
            ctx.action?.params?.filterByTk ??
            '',
        ).trim();
        const limit = parseOptionalInt(getQueryString(ctx, 'limit'));
        const offset = parseOptionalInt(getQueryString(ctx, 'offset'));
        sendJson(ctx, await listPartAuditLogs(db, sapCode, { limit, offset }));
      } catch (err) {
        handlePartMasterActionError(ctx, err);
      }
      await next();
    },
  };
}
