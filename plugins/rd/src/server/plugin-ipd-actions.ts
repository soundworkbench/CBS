import { listIpdTemplates, loadIpdProjectDetail } from './ipd/ipd-project-queries';
import { checkPolicyGate, type RdPolicyGateRegistry } from './policy-gate';
import { weeklyBoardSnapshots, weeklyHistory } from './weekly';
import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { z } from 'zod';
import type { IpdActor, IpdFeishuCardKind } from '../shared/ipd/index';
import {
  extractRoleNames,
  getActorFromContext,
  getHeaderValue,
  getProjectQuery,
  getQueryString,
  getRequestBody,
  hydrateNocoBaseAuthIfNeeded,
  loadUserRolesFromDb,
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
  addNodeComment,
  approveTrGate,
  bindNodeDeliverable,
  buildIpdFeishuCard,
  createNativeProject,
  evaluateTrGateReadiness,
  handleFeishuCardCallback,
  IpdServiceError,
  listIpdEmployeeDirectory,
  loadNodeAgentDrawer,
  mapAuditRow,
  normalizeIpdDomainRoles,
  rematchLegacyProjectsToTemplate,
  resolveServerActorFromDb,
  rollbackProjectTemplateRematch,
  saveNodeDeliverableContent,
  togglePreReviewItem,
  toPlainRow,
  triggerNodeAgentEvent,
  updateIpdProject,
  updateWorkflowNode,
  verifyCardAction,
  verifyFeishuWebhookSignature,
} from './ipd/index';
import {
  handleActionError,
  sendJson,
  type ResourcerActionHandler,
} from './plugin-action-helpers';

export const IPD_LOGGED_IN_ACTION_NAMES = [
  'ipdTemplates',
  'ipdEmployeeDirectory',
  'ipdProjectCreate',
  'ipdProjectUpdate',
  'ipdProjectSchedule',
  'ipdProjectDetail',
  'ipdProjectRematch',
  'ipdProjectRematchRollback',
  'ipdWeeklyHistory',
  'ipdNodeUpdate',
  'ipdDeliverableBind',
  'ipdNodeAgentDrawer',
  'ipdDeliverableContentSave',
  'ipdNodeAgentEventTrigger',
  'ipdPreReviewToggle',
  'ipdCommentCreate',
  'ipdTrEvaluate',
  'ipdTrDecide',
  'ipdFeishuCardPreview',
  'ipdFeishuCardSend',
] as const;

export const IPD_CALLBACK_ACTION_NAMES = ['ipdFeishuCardCallback'] as const;

const IPD_CARD_SEND_ALLOWED_ROLES = new Set([
  'root',
  'admin',
  'rd_admin',
  'rd_builder',
  'rd_pmo',
  'pmo',
  'pdt_manager',
  'lpdt',
]);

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

function normalizeDomainRoles(rawRoles: readonly string[]): string[] {
  return normalizeIpdDomainRoles(rawRoles);
}

async function resolveIpdActorFromContext(ctx: ActionContext, db: Database): Promise<IpdActor> {
  const baseActor = getActorFromContext(ctx);
  let rawRoles = extractRoleNames(ctx);

  if (rawRoles.length === 0 && baseActor.userId) {
    try {
      const rolesUsersCol = db.getCollection('rolesUsers');
      if (rolesUsersCol?.model) {
        const rows = await rolesUsersCol.model.findAll({
          where: { userId: baseActor.userId },
        });
        rawRoles = rows
          .map((r) => {
            const p = toPlainRow(r);
            return String(p.roleName ?? p.role_name ?? '').trim();
          })
          .filter(Boolean);
      } else if (typeof db.getRepository === 'function') {
        const repo = db.getRepository('rolesUsers');
        const rows = (await repo?.find?.({ filter: { userId: baseActor.userId } })) ?? [];
        rawRoles = rows
          .map((r: unknown) => {
            const p = toPlainRow(r);
            return String(p.roleName ?? p.role_name ?? '').trim();
          })
          .filter(Boolean);
      }
    } catch {
      // Fail closed with empty extra role set
    }
  }

  const authorizedRoles = normalizeDomainRoles(rawRoles);
  const preferredOrder = ['PMO', 'PDT经理', 'LPDT', 'TR评审专家'];
  const primaryRole =
    preferredOrder.find((r) => authorizedRoles.includes(r)) ??
    authorizedRoles[0] ??
    '研发工程师';

  return {
    userId: baseActor.userId,
    role: primaryRole,
    authorizedRoles,
  };
}

function rematchActor(ctx: ActionContext): IpdActor {
  const role = ctx.state.rematchRole;
  if (typeof role !== 'string') {
    throw new IpdServiceError('ACTOR_UNAUTHORIZED', 403, '无法核验流程管理员角色');
  }
  return { userId: getActorFromContext(ctx).userId, role };
}

export interface CreateIpdEngineActionsOptions {
  policyGate?: RdPolicyGateRegistry;
  fetchFn?: typeof fetch;
}

export function createIpdEngineActions(
  db: Database,
  env: Record<string, string | undefined> = process.env,
  options: CreateIpdEngineActionsOptions = {},
): Record<string, ResourcerActionHandler> {
  return {
    ipdTemplates: async (ctx, next) => {
      try {
        sendJson(ctx, await listIpdTemplates(db));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdEmployeeDirectory: async (ctx, next) => {
      try {
        const search = getQueryString(ctx, 'q') ?? getQueryString(ctx, 'search');
        const limitRaw = getQueryString(ctx, 'limit');
        const limit = limitRaw ? Number(limitRaw) : undefined;
        sendJson(ctx, await listIpdEmployeeDirectory(db, { search, limit }));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdProjectCreate: async (ctx, next) => {
      try {
        const body = getRequestBody(ctx);
        const actor = await resolveIpdActorFromContext(ctx, db);
        const result = await createNativeProject(db, body as any, actor);
        sendJson(ctx, result, 201);
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdProjectUpdate: async (ctx, next) => {
      try {
        if (ctx.request.method !== 'POST') {
          throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, '请使用 POST');
        }
        const body = getRequestBody(ctx);
        const actor = await resolveIpdActorFromContext(ctx, db);
        const result = await updateIpdProject(db, body as any, {
          ...actor, sourceChannel: ctx.state.sourceChannel === 'mcp' ? 'mcp' : 'workbench',
        });
        sendJson(ctx, result);
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdProjectSchedule: async (ctx, next) => {
      try {
        if (ctx.request.method !== 'POST') throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, '请使用 POST');
        const input = z.object({
          projectId: z.string().trim().min(1).max(120),
          release: z.string().date(),
          expectedVersion: z.number().int().positive(),
        }).strict().safeParse(getRequestBody(ctx));
        if (!input.success) throw new IpdServiceError('INVALID_INPUT', 400, '项目、排期或版本无效');
        const { projectId, expectedVersion, release } = input.data;
        const actor = getActorFromContext(ctx);
        await db.sequelize.transaction(async transaction => {
          const [count] = await db.getCollection('rd_projects')!.model.update({
            planned_release_date: release, lock_version: expectedVersion + 1,
          }, { transaction, where: {
            work_item_id: projectId, source: 'native', status: 'open',
            planned_release_date: null, lock_version: expectedVersion,
          } });
          if (count !== 1) throw new IpdServiceError('SCHEDULE_CONFLICT', 409, '仅可排期未发布的原生项目，请刷新后重试');
          await db.getCollection('rd_node_audit_logs')!.model.create({
            project_work_item_id: projectId, node_key: '__project__', action: 'project_scheduled',
            actor_user_id: actor.userId, actor_role: ctx.state.scheduleRole, source_channel: 'workbench',
            before_json: { release: null, lockVersion: expectedVersion },
            after_json: { release, lockVersion: expectedVersion + 1 },
          }, { transaction });
        });
        sendJson(ctx, { ok: true });
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdWeeklyHistory: async (ctx, next) => {
      try {
        if (ctx.request.method !== 'GET') throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, '请使用 GET');
        const projectId = z.string().trim().min(1).max(120);
        const weekStart = getQueryString(ctx, 'weekStart');
        if (weekStart !== undefined) {
          const monday = z.string().date().refine(date => new Date(date).getUTCDay() === 1).safeParse(weekStart);
          const raw = getQueryString(ctx, 'projectIds') ?? getQueryString(ctx, 'project_ids');
          let ids: unknown;
          try {
            if (raw && raw.length <= 5000) ids = JSON.parse(raw);
          } catch {
            throw new IpdServiceError('INVALID_INPUT', 400, '项目列表格式错误');
          }
          const parsed = z.array(projectId).min(1).max(40).safeParse(ids);
          if (!monday.success || !parsed.success) throw new IpdServiceError('INVALID_INPUT', 400, '请指定周一和项目列表');
          sendJson(ctx, { items: await weeklyBoardSnapshots(db, monday.data, parsed.data) });
        } else {
          const id = projectId.safeParse(getProjectQuery(ctx));
          if (!id.success) throw new IpdServiceError('INVALID_INPUT', 400, '请指定项目');
          sendJson(ctx, { items: await weeklyHistory(db, id.data) });
        }
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdProjectDetail: async (ctx, next) => {
      try {
        const projectId = String(
          getProjectQuery(ctx) ??
            getQueryString(ctx, 'workItemId') ??
            ctx.action?.params?.filterByTk ??
            '',
        );
        sendJson(ctx, await loadIpdProjectDetail(db, projectId));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdProjectRematch: async (ctx, next) => {
      try {
        if (ctx.request.method !== 'POST') {
          throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, '请使用 POST');
        }
        const body = getRequestBody(ctx);
        sendJson(ctx, await rematchLegacyProjectsToTemplate(db, body as any, rematchActor(ctx)));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdProjectRematchRollback: async (ctx, next) => {
      try {
        if (ctx.request.method !== 'POST') {
          throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, '请使用 POST');
        }
        const body = getRequestBody(ctx);
        sendJson(ctx, await rollbackProjectTemplateRematch(db, body as any, rematchActor(ctx)));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdNodeUpdate: async (ctx, next) => {
      try {
        const body = getRequestBody(ctx);
        const actor = await resolveIpdActorFromContext(ctx, db);
        if (options.policyGate?.enabled && !await checkPolicyGate(
          options.policyGate, ctx, db, 'rd.ipd.node_update', String(body.projectId ?? '').trim(), body,
        )) return next();
        sendJson(ctx, await updateWorkflowNode(db, body as any, actor,
          ctx.request.method === 'POST' && typeof ctx.state.nodeEditRole === 'string'
            ? ctx.state.nodeEditRole : undefined));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdDeliverableBind: async (ctx, next) => {
      try {
        const body = getRequestBody(ctx);
        const actor = await resolveIpdActorFromContext(ctx, db);
        sendJson(ctx, await bindNodeDeliverable(db, body as any, actor));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdNodeAgentDrawer: async (ctx, next) => {
      try {
        const projectId = String(getQueryString(ctx, 'projectId') ?? '').trim();
        const nodeKey = String(getQueryString(ctx, 'nodeKey') ?? '').trim();
        sendJson(ctx, await loadNodeAgentDrawer(db, { projectId, nodeKey }));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdDeliverableContentSave: async (ctx, next) => {
      try {
        if (ctx.request.method !== 'POST') {
          throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, '请使用 POST');
        }
        const body = getRequestBody(ctx);
        const actor = await resolveIpdActorFromContext(ctx, db);
        sendJson(ctx, await saveNodeDeliverableContent(db, body, actor));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdNodeAgentEventTrigger: async (ctx, next) => {
      try {
        if (ctx.request.method !== 'POST') {
          throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, '请使用 POST');
        }
        const body = getRequestBody(ctx);
        const actor = await resolveIpdActorFromContext(ctx, db);
        sendJson(ctx, await triggerNodeAgentEvent(db, body, actor), 201);
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdPreReviewToggle: async (ctx, next) => {
      try {
        const body = getRequestBody(ctx);
        const actor = await resolveIpdActorFromContext(ctx, db);
        sendJson(ctx, await togglePreReviewItem(db, body as any, actor));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdCommentCreate: async (ctx, next) => {
      try {
        const body = getRequestBody(ctx);
        const actor = await resolveIpdActorFromContext(ctx, db);
        sendJson(ctx, await addNodeComment(db, body as any, actor), 201);
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdTrEvaluate: async (ctx, next) => {
      try {
        const projectId = String(getQueryString(ctx, 'projectId') ?? '');
        const nodeKey = String(getQueryString(ctx, 'nodeKey') ?? '');
        if (!projectId.trim() || !nodeKey.trim()) {
          sendError(ctx, 400, 'INVALID_INPUT', '缺少必填查询参数 projectId 或 nodeKey');
          await next();
          return;
        }
        if (options.policyGate?.enabled && !await checkPolicyGate(
          options.policyGate, ctx, db, 'rd.ipd.tr_evaluate', projectId.trim(), { projectId, nodeKey }, null,
        )) return next();
        sendJson(ctx, await evaluateTrGateReadiness(db, projectId, nodeKey));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdTrDecide: async (ctx, next) => {
      try {
        const rawBody = getRequestBody(ctx);
        const projectId = String(
          getQueryString(ctx, 'projectId') ?? rawBody.projectId ?? '',
        ).trim();
        const nodeKey = String(getQueryString(ctx, 'nodeKey') ?? rawBody.nodeKey ?? '').trim();
        if (!projectId || !nodeKey) {
          sendError(ctx, 400, 'INVALID_INPUT', '缺少必填参数 projectId 或 nodeKey');
          await next();
          return;
        }
        const { projectId: _p, nodeKey: _n, ...strictDecisionBody } = rawBody;
        const actor = await resolveIpdActorFromContext(ctx, db);
        // The readiness query and the actual decision are separate host actions.
        if (options.policyGate?.enabled && !await checkPolicyGate(
          options.policyGate, ctx, db, 'rd.ipd.tr_evaluate', projectId, { ...strictDecisionBody, projectId, nodeKey },
        )) return next();
        sendJson(ctx, await approveTrGate(db, projectId, nodeKey, actor, strictDecisionBody as any));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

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
        const userIdStr = String(currentUser.id).trim();
        const dbRoles = await loadUserRolesFromDb(ctx, currentUser.id);
        const canSendCard = dbRoles.some(
          (r) => IPD_CARD_SEND_ALLOWED_ROLES.has(r) || IPD_CARD_SEND_ALLOWED_ROLES.has(r.toLowerCase()),
        );
        if (!canSendCard) {
          throw new IpdServiceError(
            'FORBIDDEN',
            403,
            `当前账号（用户 #${userIdStr}）无权发送 IPD 飞书审批卡片（仅限管理员或 PMO 角色）`,
          );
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
        const actor = await resolveIpdActorFromContext(ctx, db);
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
