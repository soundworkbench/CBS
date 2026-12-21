import type { Database } from '@nocobase/database';
import type { ActionContext, ActionHandler } from '@nocobase/server';
import { resolveTrustedAccessActor } from '../access-control/auth-resolver';
import { AccessControlError } from '../access-control/errors';
import {
  getActorFromContext,
  getQueryString,
  getRequestBody,
  sendError,
} from '../auth-helpers';
import { remindOnSubmit } from '../plm/signoff-reminders';
import { handleActionError, sendJson } from '../plugin-action-helpers';
import { checkPolicyGate, type RdPolicyGateRegistry } from '../policy-gate';
import {
  getQmsPartSafetyProfile,
  listPlmDocReleasesSince,
  QMS_BRIDGE_READ_ROLES,
  QMS_CAPA_ECR_ALLOWED_ROLES,
  qmsCapaCreateEcr,
  resolveCapaIdempotencyKey,
} from './qms-bridge-service';

import { wave2Actions, type BridgeHooks } from './wave2-actions';

export async function requireQmsBridgeRole(
  ctx: ActionContext,
  db: Database,
  allowedRoles: readonly string[],
  actionLabel: string,
): Promise<{ ok: true; actor: ReturnType<typeof getActorFromContext>; roles: string[] } | { ok: false }> {
  try {
    const trusted = await resolveTrustedAccessActor(ctx, db);
    if (!trusted.rolesVerifiedFromDb || !trusted.effectiveRoles.some((r) => allowedRoles.includes(r))) {
      sendError(ctx, 403, 'FORBIDDEN', `当前角色无权执行「${actionLabel}」`, {
        roles: trusted.effectiveRoles,
      });
      return { ok: false };
    }
    return {
      ok: true,
      actor: getActorFromContext(ctx),
      roles: trusted.effectiveRoles,
    };
  } catch (err) {
    if (err instanceof AccessControlError) {
      sendError(ctx, err.status, err.code, err.message, err.details);
      return { ok: false };
    }
    throw err;
  }
}

export function createQmsBridgeActions(
  db: Database,
  policyGate?: RdPolicyGateRegistry,
  hooks: BridgeHooks = {},
): Record<string, ActionHandler> {
  return {
    ...wave2Actions(db, requireQmsBridgeRole, policyGate, hooks),
    qmsCapaCreateEcr: async (ctx, next) => {
      try {
        const method = ctx.request?.method?.toUpperCase();
        if (method && method !== 'POST') {
          ctx.set?.('Allow', 'POST');
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', 'QMS CAPA 发起 ECR 仅支持 POST 请求');
          await next();
          return;
        }
        const auth = await requireQmsBridgeRole(
          ctx,
          db,
          QMS_CAPA_ECR_ALLOWED_ROLES,
          'QMS CAPA 发起 ECR',
        );
        if (!auth.ok) {
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        const { idempotencyKey } = resolveCapaIdempotencyKey(body);
        if (
          policyGate?.enabled &&
          !(await checkPolicyGate(
            policyGate,
            ctx,
            db,
            'rd.qms.capa_create_ecr',
            idempotencyKey,
            body,
            QMS_CAPA_ECR_ALLOWED_ROLES,
          ))
        ) {
          await next();
          return;
        }
        const result = await qmsCapaCreateEcr(db, body, auth.actor);
        if (result.created) {
          remindOnSubmit(db, result.ecr, ctx.app);
        }
        sendJson(ctx, result, result.created ? 201 : 200);
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    plmDocReleasesSince: async (ctx, next) => {
      try {
        const auth = await requireQmsBridgeRole(
          ctx,
          db,
          QMS_BRIDGE_READ_ROLES,
          'PLM 已发布文档补拉',
        );
        if (!auth.ok) {
          await next();
          return;
        }
        const limitRaw = getQueryString(ctx, 'limit');
        const limit =
          limitRaw !== undefined && limitRaw.trim() !== ''
            ? Number(limitRaw)
            : undefined;
        const result = await listPlmDocReleasesSince(db, {
          since: getQueryString(ctx, 'since'),
          cursor: getQueryString(ctx, 'cursor'),
          sapCode: getQueryString(ctx, 'sapCode') ?? getQueryString(ctx, 'sap_code'),
          fileCategory:
            getQueryString(ctx, 'fileCategory') ?? getQueryString(ctx, 'file_category'),
          limit,
        });
        sendJson(ctx, result);
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    qmsPartSafetyProfile: async (ctx, next) => {
      try {
        const auth = await requireQmsBridgeRole(
          ctx,
          db,
          QMS_BRIDGE_READ_ROLES,
          'QMS 物料安规与防爆画像查询',
        );
        if (!auth.ok) {
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        const sapCode =
          getQueryString(ctx, 'sapCode') ??
          getQueryString(ctx, 'sap_code') ??
          getQueryString(ctx, 'partSapCode') ??
          getQueryString(ctx, 'material') ??
          (typeof body.sapCode === 'string' ? body.sapCode : undefined) ??
          (typeof body.sap_code === 'string' ? body.sap_code : undefined) ??
          (typeof body.partSapCode === 'string' ? body.partSapCode : undefined) ??
          (typeof body.material === 'string' ? body.material : undefined);
        const parentSapCode =
          getQueryString(ctx, 'parentSapCode') ??
          getQueryString(ctx, 'parent_sap_code') ??
          (typeof body.parentSapCode === 'string' ? body.parentSapCode : undefined) ??
          (typeof body.parent_sap_code === 'string' ? body.parent_sap_code : undefined);
        const approvalEcrNo =
          getQueryString(ctx, 'approvalEcrNo') ??
          getQueryString(ctx, 'approval_ecr_no') ??
          (typeof body.approvalEcrNo === 'string' ? body.approvalEcrNo : undefined) ??
          (typeof body.approval_ecr_no === 'string' ? body.approval_ecr_no : undefined);
        const result = await getQmsPartSafetyProfile(db, {
          sapCode,
          parentSapCode,
          approvalEcrNo,
        });
        sendJson(ctx, result);
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },
  };
}
