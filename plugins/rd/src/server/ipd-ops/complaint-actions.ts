import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { z } from 'zod';
import { resolveTrustedAccessActor } from '../access-control/auth-resolver';
import { getRequestBody, WORKBENCH_WRITE_ALLOWED_ROLES } from '../auth-helpers';
import { sendJson, type ResourcerActionHandler } from '../plugin-action-helpers';
import { projectScope } from '../project-scope';
import { Complaints } from './complaints';
import { IpdOpsServiceError, isAdminRoles, runInIpdOpsTransaction } from './errors';

const operations = {
  complaintGet: (c: Complaints, body: unknown) => c.get(body),
  complaintSave: (c: Complaints, body: unknown) => c.save(body),
  complaintInbound: (c: Complaints, body: unknown) => c.save(body, true),
  complaintDequeue: (c: Complaints, body: unknown) => c.dequeue(body),
  complaintConfirm: (c: Complaints, body: unknown) => c.confirm(body),
  complaintRule: (c: Complaints, body: unknown) => {
    z.object({}).strict().parse(body);
    return c.policy();
  },
  complaintConfigure: (c: Complaints, body: unknown) => c.configure(body),
  complaintScan: (c: Complaints, body: unknown) => c.scan(body),
};
export const complaintActions = Object.keys(operations);
export const complaintSyncActions: readonly string[] = [
  'complaintInbound', 'complaintDequeue', 'complaintConfirm', 'complaintGet', 'complaintRule', 'complaintScan',
];

export async function complaintActor(ctx: ActionContext, db: Database, allowSync = true) {
  const { userId, effectiveRoles: roles, rolesVerifiedFromDb } = await resolveTrustedAccessActor(ctx, db);
  const writer = roles.some(r => (WORKBENCH_WRITE_ALLOWED_ROLES as readonly string[]).includes(r));
  const sync = roles.includes('rd_meegle_sync');
  if (!rolesVerifiedFromDb || !(writer || roles.includes('rd_viewer') || (allowSync && sync))) {
    throw new IpdOpsServiceError('FORBIDDEN', 403, '需要工作台成员权限');
  }
  return { userId, writer, admin: isAdminRoles(roles) || roles.includes('rd_builder'), sync };
}

export function createComplaintActions(db: Database, handle: (ctx: ActionContext, err: unknown) => void, hostEnabled?: boolean) {
  const actions: Record<string, ResourcerActionHandler> = {};
  for (const [name, run] of Object.entries(operations)) {
    actions[name] = async (ctx, next) => {
      try {
        if (ctx.request.method?.toUpperCase() !== 'POST') {
          throw new IpdOpsServiceError('METHOD_NOT_ALLOWED', 405, '客诉接口仅支持 POST');
        }
        const machineAction = complaintSyncActions.includes(name);
        const actor = await complaintActor(ctx, db, machineAction);
        // The worker syncs complaints across projects without joining their teams.
        const store = machineAction && actor.sync ? projectScope(db)?.source ?? db : db;
        const result = await runInIpdOpsTransaction<unknown>(db, 'rd_complaints:' + name, tx =>
          run(new Complaints(store, tx, actor, hostEnabled), getRequestBody(ctx)));
        sendJson(ctx, result);
      } catch (err) {
        handle(ctx, err instanceof z.ZodError
          ? new IpdOpsServiceError('INVALID_COMPLAINT', 400, '请检查客诉字段、日期和成员 ID')
          : err);
      }
      await next();
    };
  }
  return actions;
}
