import type { Database } from '@nocobase/database';
import type { ActionContext, ActionHandler } from '@nocobase/server';
import { z } from 'zod';
import { WORKBENCH_WRITE_ALLOWED_ROLES } from '../../shared/access-control/roles';
import { parseOptionalNumericId } from '../access-control/errors';
import { getQueryString, getRequestBody, sendError } from '../auth-helpers';
import { PlmServiceError } from '../plm/common';
import { handleActionError, sendJson } from '../plugin-action-helpers';
import type { RdPolicyGateRegistry } from '../policy-gate';
import type { requireQmsBridgeRole } from './actions';
import { policyRoles } from '../rbac-policy';
import {
  backfillIssue, backfillSchema, escalatedIssuesSince, escalateIssue, escalationSchema,
  RD_ISSUE_ESCALATED_EVENT, riskQuerySchema, riskSchema, sinceSchema, supplierRisks,
  upsertRisk, type WriteContext,
} from './wave2';

export interface BridgeHooks {
  emit?: (event: string, payload: unknown) => Promise<void>;
  onClosure?: () => void;
}

const inboundRoles = ['root', 'admin', 'qms_admin', 'qms_qa_mgr', 'qms_qe', 'qms_sqe'];
type Auth = Extract<Awaited<ReturnType<typeof requireQmsBridgeRole>>, { ok: true }>;

export function wave2Actions(
  db: Database,
  authorize: typeof requireQmsBridgeRole,
  policyGate: RdPolicyGateRegistry | undefined,
  hooks: BridgeHooks,
): Record<string, ActionHandler> {
  function guarded(
    method: 'GET' | 'POST', roles: () => readonly string[], label: string,
    run: (ctx: ActionContext, auth: Auth) => Promise<void>,
  ): ActionHandler {
    return async (ctx, next) => {
      try {
        const actual = ctx.request?.method?.toUpperCase();
        if (actual !== method) {
          ctx.set?.('Allow', method);
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', `${label}仅支持 ${method} 请求`);
        } else {
          const auth = await authorize(ctx, db, roles(), label);
          if (auth.ok) await run(ctx, auth);
        }
      } catch (error) {
        if (error instanceof z.ZodError) {
          sendError(ctx, 400, 'INVALID_QMS_INPUT', 'QMS 参数校验失败', { issues: error.issues.slice(0, 8) });
        } else if (error instanceof PlmServiceError) {
          handleActionError(ctx, error);
        } else if (error instanceof Error && error.name === 'SequelizeUniqueConstraintError') {
          sendError(ctx, 409, 'QMS_CONFLICT', '幂等键冲突');
        } else {
          sendError(ctx, 500, 'QMS_BRIDGE_ERROR', 'QMS 桥接操作失败');
        }
      }
      await next();
    };
  }

  function write<T extends { idempotencyKey: string }>(
    action: string, actionType: string, entityType: string, roles: readonly string[],
    schema: z.ZodType<T>, save: (ctx: WriteContext, input: T) => Promise<{
      idempotent: boolean; event?: unknown;
    }>,
  ) {
    return guarded('POST', () => roles, action, async (ctx, auth) => {
      const payload = schema.parse(getRequestBody(ctx));
      const userId = auth.actor.userId!;
      const actor = { id: userId, roles: auth.roles };
      const entityId = payload.idempotencyKey;
      // The shared registry also supports bridge actions outside the legacy enrichment switch.
      const decision = await policyGate?.evaluate({ actionType, entityType, entityId, actor, payload })
        .catch(() => { throw new PlmServiceError('POLICY_GATE_UNAVAILABLE', 503, '策略校验暂不可用'); });
      const audit = (transaction?: unknown) => db.getCollection('rd_access_audit_logs')!.model.create({
        event_type: 'sensitive_action', actor_user_id: parseOptionalNumericId(userId),
        actor_role_label: 'QMS/RD', target_identifier: action,
        after_json: { actionType, entityId, ...decision },
        reason: decision?.passed === false ? 'denied' : 'allowed', created_at: new Date(),
      }, { transaction });
      if (decision?.passed === false) {
        await audit();
        return sendError(ctx, 422, 'POLICY_GATE_DENIED', '策略校验未通过', { ...decision });
      }
      const { event, ...result } = await db.sequelize.transaction(async transaction => {
        const saved = await save({ db, transaction, userId }, payload);
        if (!saved.idempotent) await audit(transaction);
        return saved;
      });
      if (!result.idempotent && action === 'qmsCapaBackfillIssue') hooks.onClosure?.();
      if (event) await hooks.emit?.(RD_ISSUE_ESCALATED_EVENT, event);
      sendJson(ctx, result, 200);
    });
  }

  return {
    qmsCapaBackfillIssue: write('qmsCapaBackfillIssue', 'rd.qms.capa_backfill_issue', 'quality_issue',
      inboundRoles, backfillSchema, backfillIssue),
    rdIssueEscalateToQms: write('rdIssueEscalateToQms', 'rd.qms.escalate_issue', 'quality_issue',
      WORKBENCH_WRITE_ALLOWED_ROLES, escalationSchema, escalateIssue),
    qmsUpsertSupplierRisk: write('qmsUpsertSupplierRisk', 'rd.qms.upsert_supplier_risk', 'supplier_risk',
      inboundRoles, riskSchema, upsertRisk),
    qmsEscalatedIssuesSince: guarded('GET', () => policyRoles('qms.read'), '拉取升级事件', async ctx => {
      sendJson(ctx, await escalatedIssuesSince(db, sinceSchema.parse({
        since: getQueryString(ctx, 'since'), limit: getQueryString(ctx, 'limit'),
      })));
    }),
    qmsSupplierRisks: guarded('GET', () => policyRoles('qms.read'), '供应商风险查询', async ctx => {
      sendJson(ctx, await supplierRisks(db, riskQuerySchema.parse({
        supplierCode: getQueryString(ctx, 'supplierCode'), partSapCode: getQueryString(ctx, 'partSapCode'),
        riskLevel: getQueryString(ctx, 'riskLevel'), activeOnly: getQueryString(ctx, 'activeOnly'),
      })));
    }),
  };
}
