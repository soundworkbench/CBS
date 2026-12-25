import { getStageBaseline, updateStageBaseline } from './ipd/stage-baseline-service';
import { canPlmAction } from './rbac-policy';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { z } from 'zod';
import { getFormalReview, signFormalReview, startFormalReview } from './ipd/formal-review';
import type { IpdActor } from '../shared/ipd/index';
import { listIpdTemplates, loadIpdProjectDetail } from './ipd/ipd-project-queries';
import { checkPolicyGate, type RdPolicyGateRegistry } from './policy-gate';
import { weeklyBoardSnapshots, weeklyHistory } from './weekly';
import { getActorFromContext, getProjectQuery, getQueryString, getRequestBody, sendError } from './auth-helpers';
import { handleActionError, sendJson, type ResourcerActionHandler } from './plugin-action-helpers';
import {
  addNodeComment, approveTrGate, batchSubmitStageDeliverables, bindNodeDeliverable, buildStageDeliverablesZip,
  createNativeProject, evaluateTrGateReadiness, getProjectTeam, getReviewRolePolicy, IpdServiceError,
  listIpdEmployeeDirectory, listProjectDocs, listStageDeliverableReviews, loadNodeAgentDrawer, previewProjectDeliverable,
  rematchLegacyProjectsToTemplate, rollbackProjectTemplateRematch, saveNodeDeliverableContent,
  saveProjectTeam, saveReviewRolePolicy, togglePreReviewItem, triggerNodeAgentEvent,
  updateIpdProject, updateWorkflowNode,
} from './ipd/index';
import { resolveLiveRoleNames } from './auth-helpers';

function setActionHeader(ctx: ActionContext, key: string, value: string): void {
  if (typeof ctx.set === 'function') {
    ctx.set(key, value);
  } else {
    ((ctx as unknown as { responseHeaders?: Record<string, string> }).responseHeaders ??= {})[key] = value;
  }
}

function parseBoolQuery(raw: string | undefined): boolean | undefined {
  if (raw === undefined) return undefined;
  const v = raw.trim().toLowerCase();
  if (v === '1' || v === 'true') return true;
  if (v === '0' || v === 'false') return false;
  return undefined;
}

function rematchActor(ctx: ActionContext): IpdActor {
  const role = ctx.state.rematchRole;
  if (typeof role !== 'string') {
    throw new IpdServiceError('ACTOR_UNAUTHORIZED', 403, '无法核验流程管理员角色');
  }
  return { userId: getActorFromContext(ctx).userId, role };
}

export function createIpdProjectActions(
  db: Database,
  options: { policyGate?: RdPolicyGateRegistry; app?: { resourceManager: object } },
  resolveIpdActorFromContext: (ctx: ActionContext, db: Database, ipdNode?: boolean) => Promise<IpdActor>,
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
        const search =
          getQueryString(ctx, 'q') ??
          getQueryString(ctx, 'search') ??
          getQueryString(ctx, 'keyword');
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

    ipdStageBaselineGet: async (ctx, next) => {
      try {
        if (ctx.request.method !== 'GET') throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, '请使用 GET');
        sendJson(ctx, await getStageBaseline(db, getProjectQuery(ctx)));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdStageBaselineUpdate: async (ctx, next) => {
      try {
        if (ctx.request.method !== 'POST' && ctx.request.method !== 'PATCH') {
          throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, '请使用 POST 或 PATCH');
        }
        const role = ctx.state.scheduleRole;
        if (typeof role !== 'string' || ctx.state.sourceChannel === 'mcp') {
          throw new IpdServiceError('FORBIDDEN_WRITE_ROLE', 403, '需要项目基线管理权限');
        }
        sendJson(ctx, await updateStageBaseline(db, getRequestBody(ctx), {
          userId: getActorFromContext(ctx).userId, role,
        }));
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
        const actor = await resolveIpdActorFromContext(ctx, db, true);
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
        const actor = await resolveIpdActorFromContext(ctx, db, true);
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
        sendJson(ctx, await saveNodeDeliverableContent(db, body, actor, ctx));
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

    ipdStageDeliverableReviews: async (ctx, next) => {
      try {
        if (ctx.request.method !== 'GET') throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, '请使用 GET');
        sendJson(ctx, await listStageDeliverableReviews(db, {
          projectId: getProjectQuery(ctx), stageKey: getQueryString(ctx, 'stageKey'), filter: getQueryString(ctx, 'filter'),
        }));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdProjectDocsList: async (ctx, next) => {
      try {
        if (ctx.request?.method && ctx.request.method !== 'GET') {
          throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, '请使用 GET');
        }
        const projectId = String(getProjectQuery(ctx) ?? getQueryString(ctx, 'projectId') ?? '').trim();
        const stage = getQueryString(ctx, 'stage');
        const onlyUploaded = parseBoolQuery(getQueryString(ctx, 'onlyUploaded'));
        const q = getQueryString(ctx, 'q');
        const includeContent = parseBoolQuery(getQueryString(ctx, 'includeContent'));
        sendJson(
          ctx,
          await listProjectDocs(db, {
            projectId,
            ...(stage ? { stage } : {}),
            ...(onlyUploaded !== undefined ? { onlyUploaded } : {}),
            ...(q !== undefined ? { q } : {}),
            ...(includeContent !== undefined ? { includeContent } : {}),
          }),
        );
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdDeliverablePreview: async (ctx, next) => {
      try {
        if (ctx.request?.method && ctx.request.method !== 'GET') {
          throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, '请使用 GET');
        }
        const projectId = String(getProjectQuery(ctx) ?? getQueryString(ctx, 'projectId') ?? '').trim();
        const deliverableId = String(getQueryString(ctx, 'deliverableId') ?? '').trim();
        const attachmentId = getQueryString(ctx, 'attachmentId')?.trim();
        const preview = await previewProjectDeliverable(
          db,
          {
            projectId,
            deliverableId,
            ...(attachmentId ? { attachmentId, download: getQueryString(ctx, 'download') === '1' } : {}),
          },
          ctx,
        );
        const asciiFallback = preview.filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'document';
        setActionHeader(ctx, 'Content-Type', preview.contentType);
        setActionHeader(
          ctx,
          'Content-Disposition',
          `${preview.disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(preview.filename)}`,
        );
        setActionHeader(ctx, 'X-Content-Type-Options', 'nosniff');
        setActionHeader(ctx, 'Cache-Control', 'private, no-store');
        if (preview.sandboxCsp) {
          setActionHeader(ctx, 'Content-Security-Policy', "default-src 'none'; sandbox");
        }
        ctx.withoutDataWrapping = true;
        ctx.status = 200;
        ctx.body = preview.body;
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdStageDeliverablesBatchSubmit: async (ctx, next) => {
      try {
        if (ctx.request?.method !== 'POST') {
          throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, '请使用 POST');
        }
        const body = getRequestBody(ctx);
        const actor = await resolveIpdActorFromContext(ctx, db);
        sendJson(ctx, await batchSubmitStageDeliverables(db, body, actor));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdStageDeliverablesZip: async (ctx, next) => {
      try {
        if (ctx.request?.method && ctx.request.method !== 'GET') {
          throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, '请使用 GET');
        }
        const projectId = String(getProjectQuery(ctx) ?? getQueryString(ctx, 'projectId') ?? '').trim();
        const stage = String(getQueryString(ctx, 'stage') ?? '').trim();
        const result = await buildStageDeliverablesZip(db, { projectId, stage }, ctx);
        setActionHeader(ctx, 'Content-Type', 'application/zip');
        setActionHeader(
          ctx,
          'Content-Disposition',
          `attachment; filename="ipd-stage-docs.zip"; filename*=UTF-8''${encodeURIComponent(result.filename)}`,
        );
        setActionHeader(ctx, 'X-Content-Type-Options', 'nosniff');
        setActionHeader(ctx, 'Cache-Control', 'private, no-store');
        setActionHeader(ctx, 'Content-Length', String(result.buffer.byteLength));
        ctx.withoutDataWrapping = true;
        ctx.status = 200;
        ctx.body = result.buffer;
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdPreReviewToggle: async (ctx, next) => {
      try {
        const body = getRequestBody(ctx);
        const actor = await resolveIpdActorFromContext(ctx, db, true);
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

    ipdFormalReviewStart: async (ctx, next) => {
      try {
        if (ctx.request.method !== 'POST') throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, '请使用 POST');
        const actor = await resolveIpdActorFromContext(ctx, db, true);
        const app = options.app ?? ctx.app;
        if (!app?.resourceManager) throw new IpdServiceError('NOTICE_UNAVAILABLE', 503, '共享通知服务不可用');
        const body = getRequestBody(ctx);
        if (options.policyGate?.enabled && !await checkPolicyGate(options.policyGate, ctx, db,
          'rd.ipd.tr_evaluate', String(body.projectId ?? '').trim(), { nodeKey: body.nodeKey })) return next();
        sendJson(ctx, await startFormalReview(db, body, actor, app), 201);
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdFormalReviewSubmit: async (ctx, next) => {
      try {
        if (ctx.request.method !== 'POST') throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, '请使用 POST');
        const actor = await resolveIpdActorFromContext(ctx, db, true);
        const body = getRequestBody(ctx);
        const gate = options.policyGate;
        sendJson(ctx, await signFormalReview(db, body, actor, gate?.enabled
          ? decision => checkPolicyGate(gate, ctx, db, 'rd.ipd.tr_evaluate',
            String(body.projectId).trim(), { nodeKey: body.nodeKey, decision })
          : undefined, ctx));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdFormalReviewGet: async (ctx, next) => {
      try {
        if (ctx.request.method !== 'GET') throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, '请使用 GET');
        const actor = await resolveIpdActorFromContext(ctx, db, true);
        const roundId = getQueryString(ctx, 'roundId');
        const roundNo = getQueryString(ctx, 'roundNo');
        const prefill = parseBoolQuery(getQueryString(ctx, 'prefill'));
        sendJson(ctx, await getFormalReview(db, roundId ? { roundId } : {
          projectId: getProjectQuery(ctx), nodeKey: getQueryString(ctx, 'nodeKey'),
          roundNo: roundNo === undefined ? undefined : Number(roundNo),
          ...(prefill !== undefined ? { prefill } : {}),
        }, actor));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdProjectTeamGet: async (ctx, next) => {
      try {
        if (ctx.request.method !== 'GET') throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, '请使用 GET');
        const projectId = String(getProjectQuery(ctx) ?? getQueryString(ctx, 'projectId') ?? '').trim();
        sendJson(ctx, await getProjectTeam(db, { projectId }));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdProjectTeamSave: async (ctx, next) => {
      try {
        if (ctx.request.method !== 'POST') throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, '请使用 POST');
        const actor = await resolveIpdActorFromContext(ctx, db, true);
        sendJson(ctx, await saveProjectTeam(db, getRequestBody(ctx), actor));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdReviewRolePolicyGet: async (ctx, next) => {
      try {
        if (ctx.request.method !== 'GET') throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, '请使用 GET');
        const roles = await resolveLiveRoleNames(ctx, db);
        if (!canPlmAction('ipd.read', roles)) {
          throw new IpdServiceError('REVIEW_POLICY_FORBIDDEN', 403, '仅研发成员可查看评审角色配置');
        }
        sendJson(ctx, await getReviewRolePolicy(db));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    ipdReviewRolePolicySave: async (ctx, next) => {
      try {
        if (ctx.request.method !== 'POST') throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, '请使用 POST');
        const actor = await resolveIpdActorFromContext(ctx, db, true);
        sendJson(ctx, await saveReviewRolePolicy(db, getRequestBody(ctx), actor));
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
        const actor = await resolveIpdActorFromContext(ctx, db, true);
        // The readiness query and the actual decision are separate host actions.
        if (options.policyGate?.enabled && !await checkPolicyGate(
          options.policyGate, ctx, db, 'rd.ipd.tr_evaluate', projectId, { ...strictDecisionBody, projectId, nodeKey },
        )) return next();
        sendJson(ctx, await approveTrGate(db, projectId, nodeKey, actor, strictDecisionBody as any, ctx));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },
  };
}
