import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { z } from 'zod';
import { resolveTrustedAccessActor } from '../access-control/auth-resolver';
import { getQueryString, getRequestBody, WORKBENCH_WRITE_ALLOWED_ROLES } from '../auth-helpers';
import { sendJson, type ResourcerActionHandler } from '../plugin-action-helpers';
import { IpdOpsServiceError } from './errors';
import {
  batchDeleteIpdProjects, deleteIpdIssue, deleteIpdProject, deleteIpdRisk, deleteIpdTask,
  listIpdProjectRecycleBin, restoreIpdProject,
} from './soft-delete';

const positive = z.union([z.number(), z.string().regex(/^[1-9]\d*$/).transform(Number)])
  .pipe(z.number().int().positive().safe());
const item = z.object({ id: positive, lockVersion: positive }).strict();
const task = item.extend({ cascade: z.boolean().optional() });

export function createDeleteActions(db: Database, handle: (ctx: ActionContext, error: unknown) => void) {
  const actions: Record<string, ResourcerActionHandler> = {};
  const operations = { ipdTasksDelete: deleteIpdTask, ipdIssuesDelete: deleteIpdIssue, ipdRisksDelete: deleteIpdRisk };
  const projects = {
    ipdProjectDelete: deleteIpdProject, ipdProjectBatchDelete: batchDeleteIpdProjects,
    ipdProjectRecycleBinList: listIpdProjectRecycleBin, ipdProjectRestore: restoreIpdProject,
  };
  for (const name of [...Object.keys(operations), ...Object.keys(projects)]) {
    actions[name] = async (ctx, next) => {
      try {
        const method = ctx.request.method?.toUpperCase();
        const list = name === 'ipdProjectRecycleBinList';
        if (method !== 'POST' && !(list && method === 'GET')) {
          throw new IpdOpsServiceError('METHOD_NOT_ALLOWED', 405, '该操作不支持此请求方式');
        }
        const projectOperation = Object.hasOwn(projects, name)
          ? projects[name as keyof typeof projects] : undefined;
        if (projectOperation && (ctx.state.sourceChannel === 'mcp' || ctx.state.isApiKey)) {
          throw new IpdOpsServiceError('FORBIDDEN', 403, '仅允许通过工作台管理回收站');
        }
        const actor = await resolveTrustedAccessActor(ctx, db);
        if (!actor.rolesVerifiedFromDb || (!projectOperation && !actor.effectiveRoles.some(r =>
          (WORKBENCH_WRITE_ALLOWED_ROLES as readonly string[]).includes(r)))) {
          throw new IpdOpsServiceError('FORBIDDEN', 403, '无权删除');
        }
        const opts = { actorId: String(actor.userId), actorRoles: actor.effectiveRoles };
        const body = getRequestBody(ctx);
        if (projectOperation) {
          const input = list ? {
            page: getQueryString(ctx, 'page'), pageSize: getQueryString(ctx, 'pageSize'),
            ...(method === 'POST' ? body : {}),
          } : body;
          sendJson(ctx, await projectOperation(db, input, opts));
        } else {
          const parsed = (name === 'ipdTasksDelete' ? task : item).safeParse(body);
          if (!parsed.success) throw new IpdOpsServiceError('INVALID_LOCK_VERSION', 400, '请提交有效记录 ID 和版本');
          const run = operations[name as keyof typeof operations];
          sendJson(ctx, await run(db, parsed.data.id, { ...opts, expectedLockVersion: parsed.data.lockVersion,
            cascade: 'cascade' in parsed.data && parsed.data.cascade === true }));
        }
      } catch (err) {
        handle(ctx, err);
      }
      await next();
    };
  }
  return actions;
}
