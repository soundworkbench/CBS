import { createDeleteActions } from './delete-actions';
import { parseTaskProductLines } from './task-filters';
import { complaintActor, createComplaintActions } from './complaint-actions';
import { AccessControlError } from '../access-control/errors';
import { resolveTrustedWave4Actor } from '../wave4-readiness/actions';
import { Wave4ReadinessError } from '../wave4-readiness/errors';
import { exportAccounting, monthlyAccounting, remindMissing } from './monthly-accounting';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import {
  resolveLiveRoleNames,
  WORKBENCH_WRITE_ALLOWED_ROLES,
  getActorFromContext,
  getProjectQuery,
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
import type { IpdLinkEntityType } from '../../shared/ipd-ops/links';
import { deriveWorkItem } from './derive-service';
import { checkUnclosedLinks, getWorkItemLinks, linkTables } from './entity-links';
import { IpdOpsServiceError, isUniqueConstraintError } from './errors';
import {
  createIpdIssue,
  escalateIpdIssueToEcr,
  listIpdIssues,
  transitionIpdIssue,
  updateIpdIssue,
  type IpdIssueEcrCreateHook,
} from './issues-service';
import {
  createIpdRequirement,
  deleteIpdRequirement,
  listIpdRequirements,
  updateIpdRequirement,
} from './requirements-service';
import { listIpdReviewCriteria, listIpdReviewFlows } from './reviews-service';
import { convertIpdRiskToTask } from './risk-conversion';
import { createIpdRisk, listIpdRisks, updateIpdRisk } from './risks-service';
import { getIpdScheduleWeeklyLoad } from './schedule-service';
import { createIpdTask, listIpdTasks, updateIpdTask } from './tasks-service';
import {
  createIpdTimesheet,
  deleteIpdTimesheet,
  extractViewerDepartmentHint,
  listIpdTimesheetDepartments,
  listIpdTimesheets,
  summarizeIpdTimesheets,
  updateIpdTimesheet,
} from './timesheet-service';

export const IPD_WAVE2A_READ_ALLOWED_ROLES = [
  'rd_viewer',
  'rd_member',
  'rd_pmo',
  'rd_builder',
  'rd_admin',
  'rd_engineer',
  'rd_manager',
  'rd_pm',
  'pdt_manager',
  'plm_admin',
  'plm_engineer',
  'doc_control',
  'qa_lead',
  'quality_admin',
  'admin',
  'root',
] as const;

export const IPD_WAVE2A_WRITE_ALLOWED_ROLES = [
  'rd_member',
  'rd_pmo',
  'rd_builder',
  'admin',
  'root',
] as const;

async function requireIpdWave2aRole(
  ctx: ActionContext,
  db: Database,
  allowedRoles: readonly string[],
  actionLabel: string,
  errorCode: 'FORBIDDEN_READ_ROLE' | 'FORBIDDEN_WRITE_ROLE',
) {
  const roles = await resolveLiveRoleNames(ctx, db);
  if (!ctx.state?.currentUser?.id) {
    throw new AccessControlError('UNAUTHORIZED', 401, '请先登录研发工作台');
  }
  if (!roles.some(role => allowedRoles.includes(role))) {
    throw new IpdOpsServiceError(
      errorCode,
      403,
      `当前账号角色无权执行「${actionLabel}」`,
      { requiredRoles: [...allowedRoles] },
    );
  }
  return roles;
}

function handleIpdOpsActionError(ctx: ActionContext, error: unknown): void {
  if (error instanceof AccessControlError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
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

function resolveOptionalLockVersion(
  ctx: ActionContext,
  body: Record<string, unknown>,
): number | undefined {
  const rawQuery = getQueryString(ctx, 'lockVersion');
  const raw = rawQuery !== undefined && rawQuery !== '' ? rawQuery : body.lockVersion;
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw <= 0) {
      throw new IpdOpsServiceError('INVALID_LOCK_VERSION', 400, '乐观锁版本号 lockVersion 必须为正整数');
    }
    return raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^[1-9]\d*$/.test(trimmed)) {
      throw new IpdOpsServiceError('INVALID_LOCK_VERSION', 400, '乐观锁版本号 lockVersion 必须为正整数');
    }
    const parsed = parseOptionalInt(trimmed);
    if (parsed === undefined || parsed <= 0) {
      throw new IpdOpsServiceError('INVALID_LOCK_VERSION', 400, '乐观锁版本号 lockVersion 必须为正整数');
    }
    return parsed;
  }
  throw new IpdOpsServiceError('INVALID_LOCK_VERSION', 400, '乐观锁版本号 lockVersion 必须为正整数');
}

export interface CreateIpdOpsActionsOptions {
  createEcrHook?: IpdIssueEcrCreateHook;
}

function createLinkActions(db: Database): Record<string, ResourcerActionHandler> {
  const read = (load: typeof getWorkItemLinks | typeof checkUnclosedLinks): ResourcerActionHandler =>
    async (ctx, next) => {
      try {
        await requireIpdWave2aRole(ctx, db, IPD_WAVE2A_READ_ALLOWED_ROLES, '关联单查询', 'FORBIDDEN_READ_ROLE');
        const type = getQueryString(ctx, 'entityType') ?? '';
        if (!Object.hasOwn(linkTables, type)) {
          throw new IpdOpsServiceError('INVALID_ENTITY_TYPE', 400, '记录类型须为 task、risk 或 issue');
        }
        const id = Number(getQueryString(ctx, 'entityId'));
        sendJson(ctx, await load(db, type as IpdLinkEntityType, id));
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    };
  const derive = (target: IpdLinkEntityType, fixedSource?: IpdLinkEntityType): ResourcerActionHandler =>
    async (ctx, next) => {
      try {
        if (ctx.request?.method?.toUpperCase() !== 'POST') {
          throw new IpdOpsServiceError('METHOD_NOT_ALLOWED', 405, '请使用 POST 提交');
        }
        let input: Record<string, unknown> = getRequestBody(ctx);
        let source = fixedSource;
        if (!source) {
          const { sourceType, ...rest } = input;
          if (sourceType !== 'issue' && sourceType !== 'risk') {
            throw new IpdOpsServiceError('INVALID_DERIVATION', 400, '派生任务的来源须为 issue 或 risk');
          }
          source = sourceType;
          input = rest;
        }
        // Risks have a narrower writer list than tasks and issues.
        const roles = source === 'risk' || target === 'risk'
          ? IPD_WAVE2A_WRITE_ALLOWED_ROLES : WORKBENCH_WRITE_ALLOWED_ROLES;
        await requireIpdWave2aRole(ctx, db, roles, '派生关联单', 'FORBIDDEN_WRITE_ROLE');
        sendJson(ctx, await deriveWorkItem(db, source, target, input, getActorFromContext(ctx)), 201);
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    };
  return {
    ipdWorkItemLinks: read(getWorkItemLinks),
    ipdWorkItemCloseCheck: read(checkUnclosedLinks),
    ipdTaskDeriveIssue: derive('issue', 'task'),
    ipdRiskDeriveIssue: derive('issue', 'risk'),
    ipdIssueDeriveRisk: derive('risk', 'issue'),
    ipdWorkItemDeriveTask: derive('task'),
  };
}

export function createIpdOpsActions(
  db: Database,
  options: CreateIpdOpsActionsOptions = {},
): Record<string, ResourcerActionHandler> {
  return {
    ...createDeleteActions(db, handleIpdOpsActionError),
    ...createLinkActions(db),
    ...createComplaintActions(db, handleIpdOpsActionError),
    // ---- Unified WBS Tasks ----
    ipdTasksList: async (ctx, next) => {
      try {
        const actor = getActorFromContext(ctx);
        sendJson(
          ctx,
          await listIpdTasks(
            db,
            {
              projectId: getQueryString(ctx, 'projectId'),
              productLines: parseTaskProductLines(ctx.action?.params?.productLines ?? ctx.request?.query?.productLines),
              phase: getQueryString(ctx, 'phase'),
              taskType: getQueryString(ctx, 'taskType') as any,
              priority: getQueryString(ctx, 'priority') as any,
              status: getQueryString(ctx, 'status') as any,
              assigneeUserId: getQueryString(ctx, 'assigneeUserId'),
              mine: parseOptionalBoolean(getQueryString(ctx, 'mine')) === true,
              requirementId: getQueryString(ctx, 'requirementId'),
              sourceSystem: getQueryString(ctx, 'sourceSystem') as any,
              externalItemType: getQueryString(ctx, 'externalItemType'),
              q: getQueryString(ctx, 'q'),
            },
            actor,
          ),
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



    // ---- Unified Issues / Defects / Complaints ----
    ipdIssuesList: async (ctx, next) => {
      try {
        const page = getQueryString(ctx, 'page');
        const pageSize = getQueryString(ctx, 'pageSize');
        sendJson(
          ctx,
          await listIpdIssues(db, {
            page: page === undefined ? undefined : Number(page),
            pageSize: pageSize === undefined ? undefined : Number(pageSize),
            complaintSelection: getQueryString(ctx, 'complaintSelection'),
            productLine: getQueryString(ctx, 'productLine'),
            sourceType: getQueryString(ctx, 'sourceType') as any,
            excludeRisk: parseOptionalBoolean(getQueryString(ctx, 'excludeRisk')) === true,
            sourceSystem: getQueryString(ctx, 'sourceSystem') as any,
            externalItemType: getQueryString(ctx, 'externalItemType'),
            severity: getQueryString(ctx, 'severity') as any,
            status: getQueryString(ctx, 'status') as any,
            projectId: getProjectQuery(ctx),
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
          () => complaintActor(ctx, db),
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
        const roles = await requireIpdWave2aRole(
          ctx, db, IPD_WAVE2A_READ_ALLOWED_ROLES, '查询工时', 'FORBIDDEN_READ_ROLE',
        );
        const actor = getActorFromContext(ctx);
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
        await requireIpdWave2aRole(
          ctx, db, IPD_WAVE2A_WRITE_ALLOWED_ROLES, '新增工时', 'FORBIDDEN_WRITE_ROLE',
        );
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
        const roles = await requireIpdWave2aRole(
          ctx, db, WORKBENCH_WRITE_ALLOWED_ROLES, '修改工时', 'FORBIDDEN_WRITE_ROLE',
        );
        const actor = getActorFromContext(ctx);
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
        const roles = await requireIpdWave2aRole(
          ctx, db, WORKBENCH_WRITE_ALLOWED_ROLES, '删除工时', 'FORBIDDEN_WRITE_ROLE',
        );
        const actor = getActorFromContext(ctx);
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
        const month = ctx.action?.params?.month ?? ctx.request?.query?.month;
        if (typeof month !== 'string' || !/^\d{4}-\d{2}$/.test(month)) {
          throw new IpdOpsServiceError('INVALID_MONTH', 400, '月份格式应为 YYYY-MM');
        }
        const { csv } = await exportAccounting(db, actor, month);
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
        const roles = await requireIpdWave2aRole(
          ctx, db, IPD_WAVE2A_READ_ALLOWED_ROLES, '汇总工时', 'FORBIDDEN_READ_ROLE',
        );
        const actor = getActorFromContext(ctx);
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

    ipdTimesheetDepartmentsList: async (ctx, next) => {
      try {
        const actor = getActorFromContext(ctx);
        const viewerDepartmentHint = extractViewerDepartmentHint(
          ctx.state?.currentUser as Record<string, unknown> | undefined,
        );
        sendJson(
          ctx,
          await listIpdTimesheetDepartments(db, actor, { viewerDepartmentHint }),
        );
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    // ---- IPD Requirements (需求分层台账) ----
    ipdRequirementsList: async (ctx, next) => {
      try {
        const verifiedRoles = await requireIpdWave2aRole(
          ctx,
          db,
          IPD_WAVE2A_READ_ALLOWED_ROLES,
          '研发需求查询',
          'FORBIDDEN_READ_ROLE',
        );
        sendJson(
          ctx,
          await listIpdRequirements(db, {
            reqLayer: getQueryString(ctx, 'reqLayer') as any,
            source: getQueryString(ctx, 'source') as any,
            priority: getQueryString(ctx, 'priority') as any,
            status: getQueryString(ctx, 'status') as any,
            projectId: getQueryString(ctx, 'projectId'),
            parentReqId: parseOptionalInt(getQueryString(ctx, 'parentReqId')),
            sourceSystem: getQueryString(ctx, 'sourceSystem') as any,
            search: getQueryString(ctx, 'search') ?? getQueryString(ctx, 'q'),
          }, { userId: getActorFromContext(ctx).userId, verifiedRoles }),
        );
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    ipdRequirementsCreate: async (ctx, next) => {
      try {
        await requireIpdWave2aRole(
          ctx,
          db,
          IPD_WAVE2A_WRITE_ALLOWED_ROLES,
          '新增研发需求',
          'FORBIDDEN_WRITE_ROLE',
        );
        const actor = getActorFromContext(ctx);
        const created = await createIpdRequirement(db, getRequestBody(ctx), actor);
        sendJson(ctx, created, 201);
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    ipdRequirementsUpdate: async (ctx, next) => {
      try {
        const verifiedRoles = await requireIpdWave2aRole(
          ctx,
          db,
          IPD_WAVE2A_WRITE_ALLOWED_ROLES,
          '更新研发需求',
          'FORBIDDEN_WRITE_ROLE',
        );
        const actor = getActorFromContext(ctx);
        const body = getRequestBody(ctx);
        const id = resolveEntityId(ctx, body);
        const updated = await updateIpdRequirement(db, id, omitIdField(body), actor, Date.now(), verifiedRoles);
        sendJson(ctx, updated);
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    ipdRequirementsDelete: async (ctx, next) => {
      try {
        await requireIpdWave2aRole(
          ctx,
          db,
          IPD_WAVE2A_WRITE_ALLOWED_ROLES,
          '删除研发需求',
          'FORBIDDEN_WRITE_ROLE',
        );
        const body = getRequestBody(ctx);
        const id = resolveEntityId(ctx, body);
        const expectedLockVersion = resolveOptionalLockVersion(ctx, body);
        sendJson(ctx, await deleteIpdRequirement(db, id, { expectedLockVersion }));
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    // ---- IPD Risks (项目风险台账) ----
    ipdRisksList: async (ctx, next) => {
      try {
        await requireIpdWave2aRole(
          ctx,
          db,
          IPD_WAVE2A_READ_ALLOWED_ROLES,
          '项目风险查询',
          'FORBIDDEN_READ_ROLE',
        );
        sendJson(
          ctx,
          await listIpdRisks(db, {
            riskLevel: getQueryString(ctx, 'riskLevel') as any,
            status: getQueryString(ctx, 'status') as any,
            projectId: getQueryString(ctx, 'projectId'),
            sourceSystem: getQueryString(ctx, 'sourceSystem') as any,
            search: getQueryString(ctx, 'search') ?? getQueryString(ctx, 'q'),
          }),
        );
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    ipdRisksCreate: async (ctx, next) => {
      try {
        await requireIpdWave2aRole(
          ctx,
          db,
          IPD_WAVE2A_WRITE_ALLOWED_ROLES,
          '新增项目风险',
          'FORBIDDEN_WRITE_ROLE',
        );
        const actor = getActorFromContext(ctx);
        const created = await createIpdRisk(db, getRequestBody(ctx), actor);
        sendJson(ctx, created, 201);
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    ipdRiskConvertToTask: async (ctx, next) => {
      try {
        await requireIpdWave2aRole(ctx, db, IPD_WAVE2A_WRITE_ALLOWED_ROLES, '风险转为处置任务', 'FORBIDDEN_WRITE_ROLE');
        const result = await convertIpdRiskToTask(db, getRequestBody(ctx), getActorFromContext(ctx));
        sendJson(ctx, result);
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    ipdRisksUpdate: async (ctx, next) => {
      try {
        await requireIpdWave2aRole(
          ctx,
          db,
          IPD_WAVE2A_WRITE_ALLOWED_ROLES,
          '更新项目风险',
          'FORBIDDEN_WRITE_ROLE',
        );
        const actor = getActorFromContext(ctx);
        const body = getRequestBody(ctx);
        const id = resolveEntityId(ctx, body);
        const updated = await updateIpdRisk(db, id, omitIdField(body), actor);
        sendJson(ctx, updated);
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },



    // ---- IPD Reviews (评审流聚合 & 6 阶段评审标准库) ----
    ipdReviewFlowsList: async (ctx, next) => {
      try {
        await requireIpdWave2aRole(
          ctx,
          db,
          IPD_WAVE2A_READ_ALLOWED_ROLES,
          '跨项目阶段评审流查询',
          'FORBIDDEN_READ_ROLE',
        );
        sendJson(
          ctx,
          await listIpdReviewFlows(db, {
            stage: getQueryString(ctx, 'stage') as any,
            status: getQueryString(ctx, 'status') as any,
            projectId: getQueryString(ctx, 'projectId'),
            approvalStatus: getQueryString(ctx, 'approvalStatus') as any,
            vetoStatus: getQueryString(ctx, 'vetoStatus') as any,
            search: getQueryString(ctx, 'search') ?? getQueryString(ctx, 'q'),
          }),
        );
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    ipdReviewCriteriaList: async (ctx, next) => {
      try {
        await requireIpdWave2aRole(
          ctx,
          db,
          IPD_WAVE2A_READ_ALLOWED_ROLES,
          '阶段评审标准库查询',
          'FORBIDDEN_READ_ROLE',
        );
        sendJson(
          ctx,
          await listIpdReviewCriteria(db, {
            stage: getQueryString(ctx, 'stage') as any,
            vetoOnly: parseOptionalBoolean(getQueryString(ctx, 'vetoOnly')) === true,
            checkMode: getQueryString(ctx, 'checkMode'),
            search: getQueryString(ctx, 'search') ?? getQueryString(ctx, 'q'),
          }),
        );
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },

    // ---- IPD Schedule (6 周成员/专业组排期负载热力图) ----
    ipdScheduleWeeklyLoad: async (ctx, next) => {
      try {
        await requireIpdWave2aRole(
          ctx,
          db,
          IPD_WAVE2A_READ_ALLOWED_ROLES,
          '6 周排期负载查询',
          'FORBIDDEN_READ_ROLE',
        );
        sendJson(
          ctx,
          await getIpdScheduleWeeklyLoad(db, {
            startDate: getQueryString(ctx, 'startDate'),
            groupBy: (getQueryString(ctx, 'groupBy') as 'member' | 'team' | undefined) ?? 'member',
            projectId: getQueryString(ctx, 'projectId'),
            deptCode: getQueryString(ctx, 'deptCode'),
            search: getQueryString(ctx, 'search') ?? getQueryString(ctx, 'q'),
          }),
        );
      } catch (err) {
        handleIpdOpsActionError(ctx, err);
      }
      await next();
    },
  };
}
