import { createPlanChangeActions, planChangeActions } from './plan-change/actions';
import { canPlmAction, plmConstraints } from './rbac-policy';
import { createIpdProjectActions } from './ipd-project-actions';
import { queryCanonicalDbRoles } from './access-control/auth-resolver';
import { requireReviewInitiator } from './ipd/review-initiator';
import { projectScope } from './project-scope';
import { loadIpdProjectDetail } from './ipd/ipd-project-queries';
import type { RdPolicyGateRegistry } from './policy-gate';
import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { z } from 'zod';
import type { IpdActor, IpdFeishuCardKind } from '../shared/ipd/index';
import {
  resolveLiveRoleNames,
  isPersonalReviewRequest,
  getActorFromContext,
  getHeaderValue,
  getQueryString,
  getRequestBody,
  hydrateNocoBaseAuthIfNeeded,
  sendError,
} from './auth-helpers';
import {
  handleFeishuUrlVerification,
  confirmFeishuResponse,
  resolveFeishuCallbackActor,
  sendFeishuDirectCard,
  verifyCustomDuplexHmac,
} from './collab-ops/feishu-open-client';
import { resolveAntiDisturbDeliveryMode } from './defect-feishu/feishu-card-crypto';
import { liveCardsEnabled } from './wave4-readiness/sunset-controls';
import {
  buildIpdFeishuCard,
  evaluateTrGateReadiness,
  handleFeishuCardCallback,
  IpdServiceError,
  mapAuditRow,
  normalizeIpdDomainRoles,
  resolveServerActorFromDb,
  toPlainRow,
  verifyCardAction,
  verifyFeishuWebhookSignature,
} from './ipd/index';
import {
  handleActionError,
  sendJson,
  type ResourcerActionHandler,
} from './plugin-action-helpers';

export const IPD_LOGGED_IN_ACTION_NAMES = [
  ...planChangeActions,
  'ipdTemplates',
  'ipdEmployeeDirectory',
  'ipdProjectCreate',
  'ipdProjectUpdate',
  'ipdProjectSchedule',
  'ipdStageBaselineGet',
  'ipdStageBaselineUpdate',
  'ipdProjectDetail',
  'ipdProjectRematch',
  'ipdProjectRematchRollback',
  'ipdWeeklyHistory',
  'ipdNodeUpdate',
  'ipdDeliverableBind',
  'ipdNodeAgentDrawer',
  'ipdDeliverableContentSave',
  'ipdNodeAgentEventTrigger',
  'ipdProjectDocsList',
  'ipdStageDeliverableReviews',
  'ipdDeliverablePreview',
  'ipdStageDeliverablesBatchSubmit',
  'ipdStageDeliverablesZip',
  'ipdPreReviewToggle',
  'ipdCommentCreate',
  'ipdTrEvaluate',
  'ipdTrDecide',
  'ipdFormalReviewStart',
  'ipdFormalReviewSubmit',
  'ipdFormalReviewGet',
  'ipdProjectTeamGet',
  'ipdProjectTeamSave',
  'ipdReviewRolePolicyGet',
  'ipdReviewRolePolicySave',
  'ipdFeishuCardPreview',
  'ipdFeishuCardSend',
] as const;

export const IPD_CALLBACK_ACTION_NAMES = ['ipdFeishuCardCallback'] as const;

const SendFeishuCardInputSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120),
    nodeKey: z.string().trim().min(1).max(120),
    cardKind: z.enum(['tr_review', 'node_assignment', 'delay_alert']),
    targetRole: z.string().trim().max(80).optional(),
    targetUserId: z.string().trim().max(120).optional(),
    targetOpenId: z.string().trim().max(120).optional(),
    dryRun: z.boolean().optional(),
    note: z.string().trim().max(600).optional(),
    expectedLockVersion: z.number().int().positive(),
  })
  .strict();

async function resolveIpdActorFromContext(ctx: ActionContext, db: Database, ipdNode = false): Promise<IpdActor> {
  const roles = await resolveLiveRoleNames(ctx, db, { ipdNode });
  const authorizedRoles = normalizeIpdDomainRoles(roles);
  if (!authorizedRoles.length && !(ipdNode && roles.includes('root'))) {
    const user = ctx.state.currentUser;
    if (user?.id && !user.isGuest && !/^(guest|anonymous)$/i.test(String(user.username ?? '').trim()) &&
        isPersonalReviewRequest(ctx.action?.actionName ?? '', ctx)) {
      const grants = await queryCanonicalDbRoles(ctx.db ?? db, String(user.id), ctx);
      if (grants.verifiedFromDb && !grants.dbQueryFailed && !grants.hasOnlyGuestRole && !grants.roles.length) {
        return { userId: String(user.id), role: '评审人', roles: [] };
      }
    }
    throw new IpdServiceError('ACTOR_UNAUTHORIZED', 403, '无法核验当前 IPD 角色');
  }
  const baseActor = getActorFromContext(ctx, roles);
  const preferredOrder = plmConstraints.ipdPriority;
  const primaryRole =
    preferredOrder.find((r) => authorizedRoles.includes(r)) ??
    (ipdNode ? baseActor.role : undefined) ?? authorizedRoles[0];

  return {
    userId: baseActor.userId,
    role: primaryRole,
    ...(ipdNode && { roles }),
    authorizedRoles,
  };
}

export interface CreateIpdEngineActionsOptions {
  app?: { resourceManager: object };
  policyGate?: RdPolicyGateRegistry;
  fetchFn?: typeof fetch;
}

export function createIpdEngineActions(
  db: Database,
  env: Record<string, string | undefined> = process.env,
  options: CreateIpdEngineActionsOptions = {},
): Record<string, ResourcerActionHandler> {
  return {
    ...createPlanChangeActions(db, options.app),
    ...createIpdProjectActions(db, options, resolveIpdActorFromContext),
    ipdFeishuCardPreview: async (ctx, next) => {
      try {
        const body = getRequestBody(ctx);
        const projectId = String(getQueryString(ctx, 'projectId') ?? body.projectId ?? '').trim();
        const nodeKey = String(getQueryString(ctx, 'nodeKey') ?? body.nodeKey ?? '').trim();
        const cardKindRaw = String(
          getQueryString(ctx, 'cardKind') ?? body.cardKind ?? 'tr_review',
        ).trim() as IpdFeishuCardKind;
        if (!projectId || !nodeKey) {
          sendError(ctx, 400, 'INVALID_INPUT', '缺少必填参数 projectId 或 nodeKey');
          await next();
          return;
        }
        const detail = await loadIpdProjectDetail(db, projectId);
        const node = detail.nodes.find((n) => n.nodeKey === nodeKey);
        if (!node) {
          throw new IpdServiceError('NODE_NOT_FOUND', 404, `未找到节点 ${nodeKey}`, {
            projectId,
            nodeKey,
          });
        }
        const verdict =
          cardKindRaw === 'tr_review'
            ? await evaluateTrGateReadiness(db, projectId, nodeKey)
            : undefined;
        const card = buildIpdFeishuCard(cardKindRaw, {
          projectId,
          projectName: detail.project.name,
          nodeKey: node.nodeKey,
          nodeName: node.name,
          stageName: node.stageLabel,
          ownerRole: node.ownerRole,
          lockVersion: node.lockVersion,
          plannedEnd: node.plannedEnd,
          verdict,
          noticeBody: typeof body.note === 'string' ? body.note : undefined,
        });
        sendJson(ctx, { card, verdict: verdict ?? null });
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdFeishuCardSend: async (ctx, next) => {
      try {
        await hydrateNocoBaseAuthIfNeeded(ctx);
        const currentUser = ctx.state?.currentUser;
        if (!currentUser?.id || currentUser.isGuest || !String(currentUser.id).trim()) {
          throw new IpdServiceError('UNAUTHENTICATED', 401, '请先登录后再发送飞书审批卡片');
        }
        const rawBody = getRequestBody(ctx);
        const parsed = SendFeishuCardInputSchema.safeParse(rawBody);
        if (!parsed.success) {
          throw new IpdServiceError(
            'INVALID_INPUT',
            400,
            `飞书审批卡片发送参数无效：${parsed.error.issues[0]?.message ?? '格式错误'}`,
            { issues: parsed.error.issues },
          );
        }
        const input = parsed.data;
        const actor = await resolveIpdActorFromContext(ctx, db, true);
        await projectScope(db)?.requireProject(input.projectId);
        // Review cards always follow the initiator policy; other cards also accept the project owner.
        if (input.cardKind === 'tr_review' ||
            !canPlmAction('ipd.card.send', actor.roles?.map(role => role.toLowerCase()) ?? [])) {
          const project = await db.getCollection('rd_projects')?.model.findOne({
            where: { work_item_id: input.projectId },
          });
          await requireReviewInitiator(db, toPlainRow(project), actor);
        }
        const detail = await loadIpdProjectDetail(db, input.projectId);
        if (detail.project.source !== 'native') {
          throw new IpdServiceError(
            'PROJECT_READONLY_MEEGLE',
            409,
            `项目 ${input.projectId} 为飞书只读同步项目，禁止发送交互审批卡片`,
          );
        }
        const node = detail.nodes.find((n) => n.nodeKey === input.nodeKey);
        if (!node) {
          throw new IpdServiceError('NODE_NOT_FOUND', 404, `未找到节点 ${input.nodeKey}`);
        }
        if (node.lockVersion !== input.expectedLockVersion) {
          throw new IpdServiceError(
            'VERSION_CONFLICT',
            409,
            `节点 ${input.nodeKey} 版本冲突（期望 ${input.expectedLockVersion}，当前 ${node.lockVersion}）`,
            { actualLockVersion: node.lockVersion, expectedLockVersion: input.expectedLockVersion },
          );
        }

        const verdict =
          input.cardKind === 'tr_review'
            ? await evaluateTrGateReadiness(db, input.projectId, input.nodeKey)
            : undefined;
        if (input.cardKind === 'tr_review' && verdict && !verdict.canPass) {
          throw new IpdServiceError(
            'TR_GATE_BLOCKED',
            409,
            `阶段评审 ${node.name} 存在 ${verdict.blockers.length} 项阻断，禁止发出签核卡片`,
            { verdict },
          );
        }

        // Fail-Closed: require rd_node_audit_logs BEFORE any external transmission
        const auditCol = db.getCollection('rd_node_audit_logs');
        if (!auditCol?.model) {
          throw new IpdServiceError(
            'AUDIT_COLLECTION_MISSING',
            500,
            'rd_node_audit_logs 审计表不可用，已 Fail-Closed 阻断飞书审批卡片外发',
          );
        }

        const targetOpenId = input.targetOpenId?.trim() || null;
        const parsedTargetUid =
          input.targetUserId && /^\d+$/.test(input.targetUserId)
            ? Number(input.targetUserId)
            : null;
        const gate = resolveAntiDisturbDeliveryMode({
          requestedMode: input.dryRun || !(await liveCardsEnabled(db)) ? 'dry_run' : 'auto',
          approverUserId: parsedTargetUid,
          approverOpenId: targetOpenId,
          env,
        });

        const hmacSecret = (env.RD_FEISHU_CARD_HMAC_SECRET ?? '').trim();
        const card = buildIpdFeishuCard(
          input.cardKind,
          {
            projectId: input.projectId,
            projectName: detail.project.name,
            nodeKey: node.nodeKey,
            nodeName: node.name,
            stageName: node.stageLabel,
            ownerRole: input.targetRole || node.ownerRole,
            lockVersion: node.lockVersion,
            targetUserId: input.targetUserId,
            plannedEnd: node.plannedEnd,
            verdict,
            noticeBody: input.note,
          },
          hmacSecret.length >= 32 && input.targetUserId ? hmacSecret : undefined,
        );

        const messageId = `fsc_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
        const sentAt = new Date().toISOString();

        // Persist audit entry BEFORE external delivery so audit write failure blocks outbound
        const created = await auditCol.model.create({
          project_work_item_id: input.projectId,
          node_key: input.nodeKey,
          action: 'feishu_callback',
          actor_user_id: actor.userId,
          actor_role: actor.role,
          source_channel: 'workbench',
          before_json: null,
          after_json: {
            event: 'feishu_card_dispatched',
            cardKind: input.cardKind,
            targetRole: input.targetRole || node.ownerRole,
            messageId,
            deliveryMode: gate.mode,
            safetyGateReason: gate.reason,
          },
          idempotency_key: null,
        });
        const auditLog = mapAuditRow(toPlainRow(created));

        const webhookUrl = (env.RD_FEISHU_WEBHOOK_URL ?? '').trim();
        const doFetch = options.fetchFn ?? fetch;
        let delivered = false;
        if (gate.shouldPost) {
          if (gate.channel === 'im_direct' && targetOpenId) {
            await sendFeishuDirectCard({
              receiveId: targetOpenId,
              card,
              env,
              fetchFn: doFetch,
            });
            delivered = true;
          } else if (gate.channel === 'webhook' && webhookUrl) {
            const resp = await doFetch(webhookUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ msg_type: 'interactive', card }),
            });
            await confirmFeishuResponse(resp);
            delivered = true;
          }
        }

        sendJson(ctx, {
          sent: delivered,
          delivered,
          deliveryMode: gate.mode,
          safetyGateReason: gate.reason,
          messageId,
          cardKind: input.cardKind,
          sentAt,
          auditLog,
          card,
        });
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    // ---- Feishu Card Interactive Callback (HMAC-SHA256 + persistent nonce + DB actor resolution) ----
    ipdFeishuCardCallback: async (ctx, next) => {
      try {
        const rawBody =
          typeof (ctx.request as any)?.rawBody === 'string'
            ? String((ctx.request as any).rawBody)
            : '';
        const larkSignature =
          getHeaderValue(ctx, 'x-lark-signature').trim() ||
          getHeaderValue(ctx, 'x-lark-request-signature').trim();
        const feishuSignature = getHeaderValue(ctx, 'x-feishu-signature').trim();
        const signature = larkSignature || feishuSignature;
        const prefix = larkSignature ? 'x-lark-request-' : 'x-feishu-';
        const timestamp = getHeaderValue(ctx, prefix + 'timestamp').trim();
        const nonce = getHeaderValue(ctx, prefix + 'nonce').trim();
        let effectiveBody: Record<string, unknown> | null = null;
        if (rawBody) {
          try {
            const parsed = JSON.parse(rawBody);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) effectiveBody = parsed;
          } catch {
            // Authenticate before reporting malformed signed JSON.
          }
        }

        const urlCheck = handleFeishuUrlVerification({
          body: rawBody ? effectiveBody : getRequestBody(ctx),
          rawBody,
          timestamp,
          nonce,
          signature,
          env,
        });
        if (urlCheck.isUrlVerification) {
          if (!urlCheck.valid) {
            sendError(ctx, urlCheck.status, urlCheck.code, urlCheck.message);
          } else {
            ctx.withoutDataWrapping = true;
            ctx.status = 200;
            ctx.body = { challenge: urlCheck.challenge };
          }
          await next();
          return;
        }

        const secret = (env.RD_FEISHU_CARD_HMAC_SECRET ?? '').trim();
        if (!secret || Buffer.byteLength(secret, 'utf8') < 32) {
          sendError(
            ctx,
            401,
            'CARD_SECRET_MISSING',
            '服务端未配置合规的 RD_FEISHU_CARD_HMAC_SECRET（至少 32 字节），回调入口已 Fail-Closed',
          );
          await next();
          return;
        }

        if (!rawBody) {
          sendError(ctx, 401, 'WEBHOOK_RAW_BODY_MISSING', '飞书回调缺少原始请求体 rawBody');
          await next();
          return;
        }
        const encryptKey = (env.RD_FEISHU_ENCRYPT_KEY ?? '').trim();
        const verified = larkSignature
          ? verifyFeishuWebhookSignature({ timestamp, nonce, encryptKey, rawBody, signature })
          : verifyCustomDuplexHmac({ secret, timestamp, nonce, rawBody, signature });
        if (!verified || (larkSignature && feishuSignature)) {
          sendError(ctx, 401, 'WEBHOOK_SIGNATURE_INVALID', '飞书回调签名校验失败');
          await next();
          return;
        }
        if (!effectiveBody) {
          sendError(ctx, 400, 'INVALID_CALLBACK_JSON', '飞书回调请求体须为有效 JSON 对象');
          await next();
          return;
        }

        const eventObj =
          effectiveBody.event && typeof effectiveBody.event === 'object' && !Array.isArray(effectiveBody.event)
            ? (effectiveBody.event as Record<string, any>)
            : null;
        let sanitizedCallbackBody: Record<string, unknown>;
        if (eventObj) {
          sanitizedCallbackBody = {
            openMessageId:
              effectiveBody.openMessageId ??
              eventObj.context?.open_message_id ??
              eventObj.open_message_id,
            action: eventObj.action?.value,
            ...(typeof effectiveBody.comment === 'string' ? { comment: effectiveBody.comment } : {}),
          };
        } else if (
          effectiveBody.action &&
          typeof effectiveBody.action === 'object' &&
          !Array.isArray(effectiveBody.action) &&
          (effectiveBody.action as Record<string, any>).value &&
          typeof (effectiveBody.action as Record<string, any>).value === 'object'
        ) {
          sanitizedCallbackBody = {
            openMessageId: effectiveBody.openMessageId ?? effectiveBody.open_message_id,
            action: (effectiveBody.action as Record<string, any>).value,
            ...(typeof effectiveBody.comment === 'string' ? { comment: effectiveBody.comment } : {}),
          };
        } else {
          sanitizedCallbackBody = { ...effectiveBody };
          delete sanitizedCallbackBody.operatorUserId;
          delete sanitizedCallbackBody.open_id;
          delete sanitizedCallbackBody.union_id;
          delete sanitizedCallbackBody.user_id;
          delete sanitizedCallbackBody.operator;
        }

        // Pre-verify HMAC action signature before touching DB
        const preCheck = verifyCardAction(sanitizedCallbackBody.action, secret);
        if (!preCheck.valid || !preCheck.payload) {
          const reason = preCheck.reason ?? 'CARD_SIGNATURE_INVALID';
          sendError(ctx, 401, reason, '飞书卡片交互令牌 HMAC-SHA256 验签失败或已过期', { reason });
          await next();
          return;
        }

        await hydrateNocoBaseAuthIfNeeded(ctx);
        const sessionUserId = ctx.state?.currentUser?.id
          ? String(ctx.state.currentUser.id).trim()
          : '';

        const actor = await resolveFeishuCallbackActor(db, effectiveBody, sessionUserId);
        if (!actor.ok) {
          sendError(ctx, 403, actor.code, actor.message);
          await next();
          return;
        }
        const serverActor = await resolveServerActorFromDb(db, actor.userId);
        const result = await handleFeishuCardCallback(
          db,
          sanitizedCallbackBody as any,
          serverActor,
          secret,
        );
        sendJson(ctx, result);
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },
  };
}
