import { resolveTrustedWave4Actor } from '../wave4-readiness/actions';
import { Wave4ReadinessError } from '../wave4-readiness/errors';
import { exportAccounting, monthlyAccounting, remindMissing } from './monthly-accounting';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import {
  extractRoleNames,
  getActorFromContext,
  getQueryString,
  getRequestBody,
  sendError,
} from '../auth-helpers';
import {
  parseOptionalBoolean,
  parseOptionalInt,
  sendJson,
  type ResourcerActionHandler,
} from '../plugin-action-helpers';
import { PlmServiceError } from '../plm/common';
import { IpdOpsServiceError, isUniqueConstraintError } from './errors';
import {
  createIpdIssue,
  escalateIpdIssueToEcr,
  listIpdIssues,
  transitionIpdIssue,
  updateIpdIssue,
  type IpdIssueEcrCreateHook,
} from './issues-service';
import { createIpdTask, deleteIpdTask, listIpdTasks, updateIpdTask } from './tasks-service';
import {
  createIpdTimesheet,
  deleteIpdTimesheet,
  listIpdTimesheets,
  summarizeIpdTimesheets,
  updateIpdTimesheet,
} from './timesheet-service';

function handleIpdOpsActionError(ctx: ActionContext, error: unknown): void {
  if (error instanceof IpdOpsServiceError || error instanceof Wave4ReadinessError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (error instanceof PlmServiceError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '记录编号或唯一键冲突，请刷新后重试');
    return;
  }
  // P2-2: Never expose raw database/internal error details to clients on 500.
  console.error('[ipd-ops] internal action error:', error);
  sendError(ctx, 500, 'IPD_OPS_INTERNAL_ERROR', 'IPD 研发协同服务内部错误');
}

function resolveEntityId(ctx: ActionContext, body: Record<string, unknown>): number {
  const fromQuery = parseOptionalInt(getQueryString(ctx, 'id'));
  if (fromQuery !== undefined) return fromQuery;
  const rawBodyId = body.id;
  if (typeof rawBodyId === 'number' && Number.isInteger(rawBodyId)) return rawBodyId;
  if (typeof rawBodyId === 'string') {
    const parsed = Number.parseInt(rawBodyId, 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return NaN;
}

function omitIdField(body: Record<string, unknown>): Record<string, unknown> {
  const { id: _ignored, ...rest } = body;
  return rest;
}

export interface CreateIpdOpsActionsOptions {
  createEcrHook?: IpdIssueEcrCreateHook;
}

export function createIpdOpsActions(
  db: Database,
  options: CreateIpdOpsActionsOptions = {},
): Record<string, ResourcerActionHandler> {
  return {
    // ---- Unified WBS Tasks ----
    ipdTasksList: async (ctx, next) => {
      try {
        sendJson(
          ctx,
          await listIpdTasks(db, {
            projectId: getQueryString(ctx, 'projectId'),
            phase: getQueryString(ctx, 'phase'),
            taskType: getQueryString(ctx, 'taskType') as any,
            priority: getQueryString(ctx, 'priority') as any,
            status: getQueryString(ctx, 'status') as any,
            q: getQueryString(ctx, 'q'),
          }),
        );
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    ipdTasksCreate: async (ctx, next) => {
      try {
        const actor = getActorFromContext(ctx);
        const created = await createIpdTask(db, getRequestBody(ctx), actor);
        sendJson(ctx, created, 201);
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    ipdTasksUpdate: async (ctx, next) => {
      try {
        const actor = getActorFromContext(ctx);
        const body = getRequestBody(ctx);
        const id = resolveEntityId(ctx, body);
        const updated = await updateIpdTask(db, id, omitIdField(body), actor);
        sendJson(ctx, updated);
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    ipdTasksDelete: async (ctx, next) => {
      try {
        const roles = extractRoleNames(ctx);
        const body = getRequestBody(ctx);
        const id = resolveEntityId(ctx, body);
        const cascade =
          parseOptionalBoolean(getQueryString(ctx, 'cascade')) === true ||
          body.cascade === true;
        const expectedLockVersion =
          parseOptionalInt(getQueryString(ctx, 'lockVersion')) ??
          (typeof body.lockVersion === 'number' ? body.lockVersion : undefined);
        sendJson(
          ctx,
          await deleteIpdTask(db, id, {
            cascade,
            actorRoles: roles,
            expectedLockVersion,
          }),
        );
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    // ---- Unified Issues / Defects / Complaints ----
    ipdIssuesList: async (ctx, next) => {
      try {
        sendJson(
          ctx,
          await listIpdIssues(db, {
            sourceType: getQueryString(ctx, 'sourceType') as any,
            severity: getQueryString(ctx, 'severity') as any,
            status: getQueryString(ctx, 'status') as any,
            projectId: getQueryString(ctx, 'projectId'),
            productCode: getQueryString(ctx, 'productCode'),
            q: getQueryString(ctx, 'q'),
          }),
        );
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    ipdIssuesCreate: async (ctx, next) => {
      try {
        const actor = getActorFromContext(ctx);
        const created = await createIpdIssue(db, getRequestBody(ctx), actor);
        sendJson(ctx, created, 201);
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    ipdIssuesUpdate: async (ctx, next) => {
      try {
        const actor = getActorFromContext(ctx);
        const body = getRequestBody(ctx);
        const id = resolveEntityId(ctx, body);
        const updated = await updateIpdIssue(db, id, omitIdField(body), actor);
        sendJson(ctx, updated);
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    ipdIssuesTransition: async (ctx, next) => {
      try {
        const actor = getActorFromContext(ctx);
        const body = getRequestBody(ctx);
        const id = resolveEntityId(ctx, body);
        const updated = await transitionIpdIssue(db, id, omitIdField(body), actor);
        sendJson(ctx, updated);
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    ipdIssuesEscalateEcr: async (ctx, next) => {
      try {
        const actor = getActorFromContext(ctx);
        const body = getRequestBody(ctx);
        const id = resolveEntityId(ctx, body);
        const result = await escalateIpdIssueToEcr(
          db,
          id,
          omitIdField(body),
          actor,
          Date.now(),
          options.createEcrHook,
        );
        sendJson(ctx, result);
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    // ---- Lightweight Daily Timesheet (P1-6: read & write isolated by actor/roles) ----
    ipdTimesheetList: async (ctx, next) => {
      try {
        const actor = getActorFromContext(ctx);
        const roles = extractRoleNames(ctx);
        sendJson(
          ctx,
          await listIpdTimesheets(
            db,
            {
              startDate: getQueryString(ctx, 'startDate'),
              endDate: getQueryString(ctx, 'endDate'),
              projectId: getQueryString(ctx, 'projectId'),
              department: getQueryString(ctx, 'department'),
              workType: getQueryString(ctx, 'workType') as any,
              category: getQueryString(ctx, 'category') as any,
              onsiteType: getQueryString(ctx, 'onsiteType') as any,
              submittedByUserId: getQueryString(ctx, 'submittedByUserId'),
              q: getQueryString(ctx, 'q'),
            },
            actor,
            roles,
          ),
        );
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    ipdTimesheetCreate: async (ctx, next) => {
      try {
        const actor = getActorFromContext(ctx);
        const created = await createIpdTimesheet(db, getRequestBody(ctx), actor);
        sendJson(ctx, created, 201);
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    ipdTimesheetUpdate: async (ctx, next) => {
      try {
        const actor = getActorFromContext(ctx);
        const roles = extractRoleNames(ctx);
        const body = getRequestBody(ctx);
        const id = resolveEntityId(ctx, body);
        const updated = await updateIpdTimesheet(db, id, omitIdField(body), actor, roles);
        sendJson(ctx, updated);
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    ipdTimesheetDelete: async (ctx, next) => {
      try {
        const actor = getActorFromContext(ctx);
        const roles = extractRoleNames(ctx);
        const body = getRequestBody(ctx);
        const id = resolveEntityId(ctx, body);
        sendJson(ctx, await deleteIpdTimesheet(db, id, actor, roles));
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    ipdTimesheetMonthly: async (ctx, next) => {
      try {
        const actor = await resolveTrustedWave4Actor(ctx, db);
        sendJson(ctx, await monthlyAccounting(db, actor));
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    ipdTimesheetExport: async (ctx, next) => {
      try {
        const actor = await resolveTrustedWave4Actor(ctx, db);
        const { csv, month } = await exportAccounting(db, actor, getQueryString(ctx, 'month'));
        ctx.withoutDataWrapping = true;
        ctx.set?.('Content-Type', 'text/csv; charset=utf-8');
        ctx.set?.('Content-Disposition', 'attachment; filename="timesheet-' + month + '.csv"');
        ctx.set?.('Cache-Control', 'private, no-store');
        ctx.body = csv;
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    ipdTimesheetRemind: async (ctx, next) => {
      try {
        const actor = await resolveTrustedWave4Actor(ctx, db);
        if (ctx.request?.method?.toUpperCase() !== 'POST') {
          throw new IpdOpsServiceError('METHOD_NOT_ALLOWED', 405, '请使用 POST 提交');
        }
        sendJson(ctx, await remindMissing(db, actor, getRequestBody(ctx)));
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    ipdTimesheetSummary: async (ctx, next) => {
      try {
        const actor = getActorFromContext(ctx);
        const roles = extractRoleNames(ctx);
        sendJson(
          ctx,
          await summarizeIpdTimesheets(
            db,
            {
              period: getQueryString(ctx, 'period') as any,
              anchorDate: getQueryString(ctx, 'anchorDate'),
              startDate: getQueryString(ctx, 'startDate'),
              endDate: getQueryString(ctx, 'endDate'),
              projectId: getQueryString(ctx, 'projectId'),
              department: getQueryString(ctx, 'department'),
              submittedByUserId: getQueryString(ctx, 'submittedByUserId'),
            },
            Date.now(),
            actor,
            roles,
          ),
        );
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },
  };
}
