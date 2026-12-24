import type { Database } from '@nocobase/database';
import type { WorkItemHistoryEntry, WorkItemHistoryResponse, WorkItemReferences } from '../../shared/ipd-ops/collaboration';
import type { IpdLinkEntityType } from '../../shared/ipd-ops/links';
import type { WorkbenchActor } from '../auth-helpers';
import { sanitizeEmployeeDisplayName } from '../ipd/employee-directory-service';
import { projectScope } from '../project-scope';
import { linkTables } from './entity-links';
import { IpdOpsServiceError, toPlain } from './errors';

type Row = Record<string, any>;
type StoredEntry = WorkItemHistoryEntry & { projectId: string };
const assignments = ['assignee_name', 'assignee_user_id', 'assignee_department_name',
  'owner_name', 'owner_user_id', 'owner_department_name'];
const content = ['project_id', 'parent_task_id', 'phase', 'task_type', 'title', 'description', 'priority',
  'planned_start', 'planned_end', 'actual_end', 'estimated_hours', 'logged_hours', 'requirement_id',
  'source_type', 'severity', 'product_code', 'repro_steps', 'root_cause', 'stage_name', 'linked_ecr_no',
  'risk_type', 'risk_level', 'probability', 'impact', 'mitigation_plan', 'verification_node', 'owner_role',
  'due_date', 'doc_links', 'attachment_ids', 'linked_task_code'];

function summary(value: unknown) {
  if (value == null) return null;
  return (Array.isArray(value) ? JSON.stringify(value) : String(value)).slice(0, 240);
}

// Keep the old prefix intact. Write the new suffix in the same version-checked mutation as the item.
export function withHistory<T extends Row>(previous: Row | null, patch: T, actor: WorkbenchActor,
  now = Date.now(), references?: WorkItemReferences): T & { history_json?: StoredEntry[] } {
  const old = previous ?? {};
  const projectId = String((patch.project_id === undefined ? old.project_id : patch.project_id) ?? '');
  const entries: StoredEntry[] = [];
  const complaint = (patch.source_type ?? old.source_type) === 'customer_complaint';
  function append(type: StoredEntry['type'], fields: string[], extra: Partial<WorkItemHistoryEntry> = {}) {
    const before: StoredEntry['before'] = {};
    const after: StoredEntry['after'] = {};
    for (const field of fields) {
      if (patch[field] === undefined || JSON.stringify(old[field] ?? null) === JSON.stringify(patch[field] ?? null)) continue;
      const key = field.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
      const maskedOwner = complaint && field === 'owner_user_id';
      if (previous) before[key] = maskedOwner ? '原责任人' : summary(old[field]);
      after[key] = maskedOwner ? '已重新指派' : summary(patch[field]);
    }
    if (!Object.keys(after).length && !extra.progress) return;
    entries.push({
      projectId, type, occurredAt: new Date(now).toISOString(), version: Number(patch.lock_version),
      actor: { userId: actor.userId, name: sanitizeEmployeeDisplayName(actor.name) ?? '工作台成员' },
      before, after, ...extra,
    });
  }
  const owners = complaint ? ['owner_user_id'] : assignments;
  if (previous) {
    append('status', ['status']);
    append('assignment', owners);
    append('content', content);
  } else {
    append('created', ['title', 'status', 'due_date', ...(complaint ? [] : owners)]);
  }
  if (patch.progress !== undefined && (patch.progress !== (old.progress ?? null) ||
      references?.docLinks !== undefined || references?.attachmentIds !== undefined)) {
    append('progress', ['progress'], patch.progress ? {
      progress: patch.progress, docLinks: references?.docLinks ?? [], attachmentIds: references?.attachmentIds ?? [],
    } : {});
  }
  if (!entries.length) return patch;
  if (old.history_json != null && !Array.isArray(old.history_json)) {
    throw new IpdOpsServiceError('INVALID_HISTORY', 409, '历史记录异常，无法追加');
  }
  return { ...patch, history_json: [...old.history_json ?? [], ...entries] };
}

export async function workItemHistory(db: Database, entityType: IpdLinkEntityType, entityId: number):
Promise<WorkItemHistoryResponse> {
  if (!Object.hasOwn(linkTables, entityType) || !Number.isSafeInteger(entityId) || entityId < 1) {
    throw new IpdOpsServiceError('INVALID_WORK_ITEM', 400, '工作项类型或编号无效');
  }
  const row = toPlain(await db.getCollection(linkTables[entityType])!.model.findOne({
    where: { id: entityId }, attributes: ['project_id', 'id', 'deleted_at', 'history_json'],
  }));
  if (!row.id || row.deleted_at) throw new IpdOpsServiceError('NOT_FOUND', 404, '工作项不存在或已删除');
  const scope = projectScope(db);
  await scope?.requireProject(row.project_id);
  const visible = await scope?.visible();
  const events: StoredEntry[] = row.history_json ?? [];
  // A move does not grant the destination team access to the source project's history.
  const items = events.filter(entry => !visible || (visible.codes.has(entry.projectId)
    && (!entry.before.projectId || visible.codes.has(entry.before.projectId))))
    .map(({ projectId: _, ...entry }) => entry);
  return { entityType, entityId, items };
}
