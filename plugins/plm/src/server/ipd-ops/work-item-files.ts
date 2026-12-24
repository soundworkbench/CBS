import type { Database } from '@nocobase/database';
import { serverAttachments } from '../../../../workbench-shell/src/shared/server-registry';
import { workItemAttachmentDomain as domain, type WorkItemReferences } from '../../shared/ipd-ops/collaboration';
import type { WorkbenchActor } from '../auth-helpers';
import { resolveSafeUserDisplayName } from '../mcp/key-service';
import { forProjectViewer, projectScope } from '../project-scope';
import { canPlmAction, withPlmPolicy } from '../rbac-policy';
import { IpdOpsServiceError, toPlain } from './errors';

export function registerWorkItemFiles(resourceManager: object, db: Database) {
  const app = { resourceManager };
  return serverAttachments(app).registerDomain(domain, {
    canAccess: (actor, record) => withPlmPolicy(db, async () => {
      const { entityType, entityId, id } = record;
      if (actor.source !== 'session' || !actor.userId || !['task', 'issue'].includes(entityType)
          || record.visibility !== 'domain' || !canPlmAction('ipd.read', actor.roles)) return false;
      const scoped = forProjectViewer(db, { ...actor, loadDisplayName: () => resolveSafeUserDisplayName(db, actor.userId) });
      const project = await scoped.getCollection('rd_projects')!.model.findOne({
        where: { work_item_id: entityId }, attributes: ['work_item_id', 'deleted_at'], transaction: actor.transaction,
      });
      if (!project || toPlain(project).deleted_at) return false;
      if (actor.action === 'register') return canPlmAction('ipd.write', actor.roles);
      if (!id || (actor.action !== 'get' && actor.action !== 'thumbnail')) return false;
      // Staged files are invisible until a project write actually references them.
      const tasks = entityType === 'task';
      const rows = await scoped.getCollection(tasks ? 'rd_ipd_tasks' : 'rd_ipd_issues')!.model.findAll({
        where: { project_id: entityId }, attributes: ['deleted_at', tasks ? 'history_json' : 'attachment_ids'],
      });
      return rows.some(raw => {
        const row = toPlain(raw);
        return !row.deleted_at && (tasks
          ? row.history_json?.some((entry: WorkItemReferences & { projectId: string }) =>
            entry.projectId === entityId && entry.attachmentIds?.includes(id))
          : row.attachment_ids?.includes(id));
      });
    }),
  });
}

export async function validateReferences(db: Database, transaction: unknown, actor: WorkbenchActor,
  entityType: 'task' | 'issue', projectId: string, input: WorkItemReferences & { progress?: string | null },
  existing: string[] = []) {
  if (entityType === 'task' && !input.progress && (input.docLinks?.length || input.attachmentIds?.length)) {
    throw new IpdOpsServiceError('PROGRESS_REQUIRED', 400, '请填写附件或文档对应的任务进展');
  }
  const ids = input.attachmentIds ?? [];
  if (!ids.length) return;
  await projectScope(db)?.requireProject(projectId);
  const files = await db.getCollection('sw_attachments')?.model.findAll({
    where: { id: ids, domain, entity_type: entityType, entity_id: projectId, visibility: 'domain', deleted_at: null },
    attributes: ['id', 'uploaded_by'], transaction, lock: !!transaction,
  });
  const allowed = new Set(files?.map(toPlain).filter(file =>
    existing.includes(file.id) || (actor.userId && String(file.uploaded_by) === actor.userId)).map(file => file.id));
  if (!ids.every(id => allowed.has(id))) {
    throw new IpdOpsServiceError('INVALID_ATTACHMENT', 400, '请使用本项目内有效的工作项附件');
  }
}
