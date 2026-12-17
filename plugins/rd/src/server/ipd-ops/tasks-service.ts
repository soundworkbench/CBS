import { allocationCodes, projectScope } from '../project-scope';
import { enqueueEdits } from '../meegle-writeback/enqueue';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  IPD_TASK_STATUS_LABELS, MEEGLE_TASK_PRIORITIES, IpdTaskCreateSchema, IpdTaskUpdateSchema,
  type IpdTaskListFilter, type IpdTaskListResponse, type IpdTaskPriority, type IpdTaskRecord,
  type IpdTaskRollupHint, type IpdTaskStatus, type IpdTaskSummary, type IpdTaskTreeNode, type IpdTaskType,
} from '../../shared/ipd-ops/index';
import type { WorkbenchActor } from '../auth-helpers';
import { buildLocalEditTrackingPatch, parseLocalEditedFields, RD_TASK_EDITABLE_COLUMNS } from '../../shared/local-edit-fields';
import { IpdOpsServiceError, isAdminRoles, isUniqueConstraintError, nextSeqNumber, runInIpdOpsTransaction, toIso, toPlain } from './errors';
import { assertZeroPiiWorkItemPayload } from './pii-check';

const OptionalTaskIdStrSchema = z.union([z.string().trim().max(64), z.null()]).optional()
  .transform((v) => (v === '' || v === undefined ? null : v));
const PartialTaskIdStrSchema = z.union([z.string().trim().max(64), z.null()]).optional()
  .transform((v) => (v === undefined ? undefined : v === '' ? null : v));
const OptionalHoursSchema = z.number().finite().min(0).max(10000).nullable().optional();

const IpdTaskCreateServerSchema = IpdTaskCreateSchema.extend({
  estimatedHours: OptionalHoursSchema, loggedHours: OptionalHoursSchema,
  assigneeUserId: OptionalTaskIdStrSchema, requirementId: OptionalTaskIdStrSchema,
}).strict();
const IpdTaskUpdateServerSchema = IpdTaskUpdateSchema.extend({
  priority: z.enum(MEEGLE_TASK_PRIORITIES).optional(),
  estimatedHours: OptionalHoursSchema, loggedHours: OptionalHoursSchema,
  assigneeUserId: PartialTaskIdStrSchema, requirementId: PartialTaskIdStrSchema,
}).strict();

export const MAX_WBS_DEPTH = 16;

function getTasksModel(db: Database) {
  const col = db.getCollection('rd_ipd_tasks');
  if (!col?.model) {
    throw new IpdOpsServiceError(
      'IPD_TASKS_COLLECTION_MISSING',
      500,
      'rd_ipd_tasks 数据表尚未注册',
    );
  }
  return col.model;
}

export function mapTaskRow(raw: Record<string, any>): IpdTaskRecord {
  const localEditedFields = Array.from(parseLocalEditedFields(raw.local_edited_fields)).sort();
  return {
    id: Number(raw.id ?? 0),
    taskCode: String(raw.task_code ?? ''),
    parentTaskId:
      raw.parent_task_id !== null && raw.parent_task_id !== undefined
        ? Number(raw.parent_task_id)
        : null,
    projectId: String(raw.project_id ?? ''),
    phase: String(raw.phase ?? '开发'),
    title: String(raw.title ?? ''),
    taskType: (raw.task_type || 'dev') as IpdTaskType,
    priority: (raw.priority || 'P1') as IpdTaskPriority,
    status: (raw.status || 'todo') as IpdTaskStatus,
    ownerRole: String(raw.owner_role ?? '研发工程师'),
    assigneeName: String(raw.assignee_name ?? ''),
    plannedStart: raw.planned_start ? String(raw.planned_start) : null,
    plannedEnd: raw.planned_end ? String(raw.planned_end) : null,
    actualEnd: raw.actual_end ? String(raw.actual_end) : null,
    estimatedHours:
      raw.estimated_hours !== null && raw.estimated_hours !== undefined && Number.isFinite(Number(raw.estimated_hours))
        ? Number(raw.estimated_hours)
        : null,
    loggedHours:
      raw.logged_hours !== null && raw.logged_hours !== undefined && Number.isFinite(Number(raw.logged_hours))
        ? Number(raw.logged_hours)
        : null,
    assigneeUserId: raw.assignee_user_id ? String(raw.assignee_user_id) : null,
    requirementId: raw.requirement_id ? String(raw.requirement_id) : null,
    sourceSystem: raw.source_system === 'meegle' ? 'meegle' : 'native',
    externalWorkItemId: raw.external_work_item_id ? String(raw.external_work_item_id) : null,
    externalParentWorkItemId: raw.external_parent_work_item_id
      ? String(raw.external_parent_work_item_id)
      : null,
    externalItemType: raw.external_item_type ? String(raw.external_item_type) : null,
    syncedAt: raw.synced_at ? toIso(raw.synced_at) : null,
    ...(localEditedFields.length > 0 ? { localEditedFields } : {}),
    localEditedAt: raw.local_edited_at ? toIso(raw.local_edited_at) : null,
    localEditedBy: raw.local_edited_by ? String(raw.local_edited_by) : null,
    lockVersion: Number(raw.lock_version ?? 1),
    createdAt: toIso(raw.createdAt ?? raw.created_at),
    updatedAt: toIso(raw.updatedAt ?? raw.updated_at),
  };
}

function computeAncestorDepth(
  tasksById: Map<number, Pick<IpdTaskRecord, 'id' | 'parentTaskId'>>,
  startParentId: number | null,
): number {
  let depth = 0;
  let cursor = startParentId;
  const seen = new Set<number>();
  while (cursor !== null) {
    if (seen.has(cursor)) break;
    seen.add(cursor);
    depth += 1;
    if (depth > MAX_WBS_DEPTH) return depth;
    const node = tasksById.get(cursor);
    cursor = node ? node.parentTaskId : null;
  }
  return depth;
}

function computeSubtreeHeight(
  tasksById: Map<number, Pick<IpdTaskRecord, 'id' | 'parentTaskId'>>,
  rootId: number,
): number {
  const childrenMap = new Map<number, number[]>();
  for (const t of tasksById.values()) {
    if (t.parentTaskId !== null) {
      const list = childrenMap.get(t.parentTaskId) ?? [];
      list.push(t.id);
      childrenMap.set(t.parentTaskId, list);
    }
  }
  const walk = (id: number, seen: Set<number>): number => {
    const kids = childrenMap.get(id) ?? [];
    let maxH = 0;
    for (const k of kids) {
      if (seen.has(k)) continue;
      const next = new Set(seen);
      next.add(k);
      maxH = Math.max(maxH, 1 + walk(k, next));
    }
    return maxH;
  };
  return walk(rootId, new Set([rootId]));
}

/**
 * Pure cycle & depth validator for parent-child WBS reparenting.
 * Rejects self-parenting and ancestor cycles with 400 TASK_CYCLE_DETECTED,
 * and excessive nesting with 400 TASK_DEPTH_EXCEEDED.
 */
export function assertNoTaskCycle(
  tasksById: Map<number, Pick<IpdTaskRecord, 'id' | 'parentTaskId'>>,
  taskId: number,
  proposedParentId: number | null,
): void {
  if (proposedParentId === null) return;
  if (proposedParentId === taskId) {
    throw new IpdOpsServiceError(
      'TASK_CYCLE_DETECTED',
      400,
      `任务 #${taskId} 不能将自身设为父任务`,
      { taskId, proposedParentId },
    );
  }

  const visited = new Set<number>([taskId]);
  let cursor: number | null = proposedParentId;
  let ancestorHops = 0;

  while (cursor !== null) {
    if (visited.has(cursor)) {
      throw new IpdOpsServiceError(
        'TASK_CYCLE_DETECTED',
        400,
        `检测到 WBS 父子循环依赖（任务 #${taskId} -> 父任务 #${proposedParentId}）`,
        { taskId, proposedParentId, cycleNodeId: cursor },
      );
    }
    visited.add(cursor);
    ancestorHops += 1;
    if (ancestorHops > MAX_WBS_DEPTH) {
      throw new IpdOpsServiceError(
        'TASK_DEPTH_EXCEEDED',
        400,
        `WBS 任务层级超过最大限制（${MAX_WBS_DEPTH} 层）`,
        { taskId, proposedParentId, maxDepth: MAX_WBS_DEPTH },
      );
    }
    const parent = tasksById.get(cursor);
    cursor = parent ? parent.parentTaskId : null;
  }

  const subtreeHeight = computeSubtreeHeight(tasksById, taskId);
  if (ancestorHops + subtreeHeight > MAX_WBS_DEPTH) {
    throw new IpdOpsServiceError(
      'TASK_DEPTH_EXCEEDED',
      400,
      `调整父任务后 WBS 层级将超过最大限制（${MAX_WBS_DEPTH} 层）`,
      { taskId, proposedParentId, maxDepth: MAX_WBS_DEPTH },
    );
  }
}

export function computeRollupHint(
  node: IpdTaskRecord,
  children: IpdTaskTreeNode[],
): IpdTaskRollupHint | null {
  if (children.length === 0) return null;

  const activeChildren = children.filter((c) => c.status !== 'cancelled');
  const totalChildren = activeChildren.length;
  const doneChildren = activeChildren.filter((c) => c.status === 'done').length;
  const blockedChildren = activeChildren.filter((c) => c.status === 'blocked').length;
  const inProgressChildren = activeChildren.filter((c) => c.status === 'in_progress').length;

  let suggestedStatus: IpdTaskStatus | null = null;
  if (totalChildren === 0) suggestedStatus = 'cancelled';
  else if (doneChildren === totalChildren) suggestedStatus = 'done';
  else if (blockedChildren > 0) suggestedStatus = 'blocked';
  else if (inProgressChildren > 0 || doneChildren > 0) suggestedStatus = 'in_progress';
  else suggestedStatus = 'todo';

  const needsStatusSync =
    suggestedStatus !== null &&
    suggestedStatus !== node.status &&
    node.status !== 'cancelled';

  let message: string | null = null;
  if (needsStatusSync && suggestedStatus) {
    if (suggestedStatus === 'done') {
      message = `全部 ${totalChildren} 项有效子任务已完成，建议同步父任务状态为「已完成」`;
    } else if (suggestedStatus === 'blocked') {
      message = `存在 ${blockedChildren} 项子任务处于阻塞状态，建议将父任务同步为「已阻塞」`;
    } else {
      message = `子任务进度为 ${doneChildren}/${totalChildren}，建议将父任务状态同步为「${IPD_TASK_STATUS_LABELS[suggestedStatus]}」`;
    }
  }

  return {
    totalChildren,
    doneChildren,
    blockedChildren,
    inProgressChildren,
    suggestedStatus,
    needsStatusSync,
    message,
  };
}

export function buildWbsTaskTree(tasks: IpdTaskRecord[]): IpdTaskTreeNode[] {
  const byId = new Map<number, IpdTaskRecord>(tasks.map((t) => [t.id, t]));
  const childrenMap = new Map<number, IpdTaskRecord[]>();
  const roots: IpdTaskRecord[] = [];
  for (const t of tasks) {
    if (t.parentTaskId !== null && byId.has(t.parentTaskId) && t.parentTaskId !== t.id) {
      const list = childrenMap.get(t.parentTaskId) ?? [];
      list.push(t);
      childrenMap.set(t.parentTaskId, list);
    } else {
      roots.push(t);
    }
  }

  const ancestry = new Set<number>();
  const buildNode = (task: IpdTaskRecord, depth: number): IpdTaskTreeNode => {
    ancestry.add(task.id);
    const rawKids = childrenMap.get(task.id);
    const children: IpdTaskTreeNode[] = [];
    if (rawKids) {
      for (const c of rawKids) {
        if (!ancestry.has(c.id)) {
          children.push(buildNode(c, depth + 1));
        }
      }
    }
    ancestry.delete(task.id);

    return {
      ...task,
      depth,
      children,
      rollupHint: computeRollupHint(task, children),
    };
  };

  return roots.map((r) => buildNode(r, 0));
}

function summarizeTasks(tasks: IpdTaskRecord[]): IpdTaskSummary {
  const summary: IpdTaskSummary = {
    total: tasks.length,
    todo: 0,
    inProgress: 0,
    blocked: 0,
    done: 0,
    cancelled: 0,
  };
  for (const t of tasks) {
    if (t.status === 'todo') summary.todo += 1;
    else if (t.status === 'in_progress') summary.inProgress += 1;
    else if (t.status === 'blocked') summary.blocked += 1;
    else if (t.status === 'done') summary.done += 1;
    else if (t.status === 'cancelled') summary.cancelled += 1;
  }
  return summary;
}

function validateTaskDates(plannedStart: string | null, plannedEnd: string | null): void {
  if (plannedStart && plannedEnd && plannedStart > plannedEnd) {
    throw new IpdOpsServiceError(
      'INVALID_TASK_DATES',
      400,
      `计划开始日期（${plannedStart}）不能晚于计划完成日期（${plannedEnd}）`,
      { plannedStart, plannedEnd },
    );
  }
}

export async function listIpdTasks(
  db: Database,
  filter: IpdTaskListFilter = {},
  actor?: WorkbenchActor,
): Promise<IpdTaskListResponse> {
  const projectId = (filter.projectId ?? '').trim();
  const phase = (filter.phase ?? '').trim();
  const taskType = (filter.taskType ?? '').trim();
  const priority = (filter.priority ?? '').trim();
  const status = (filter.status ?? '').trim();
  const assigneeUserId = (filter.assigneeUserId ?? '').trim();
  const requirementId = (filter.requirementId ?? '').trim();
  const sourceSystem = (filter.sourceSystem ?? '').trim();
  const externalItemType = (filter.externalItemType ?? '').trim();
  const mine = filter.mine === true;
  const q = (filter.q ?? '').trim().toLowerCase();

  const col = db.getCollection('rd_ipd_tasks');
  const where: Record<string, unknown> = {};
  if (projectId) where.project_id = projectId;
  if (phase) where.phase = phase;
  if (taskType && taskType !== 'ALL') where.task_type = taskType;
  if (priority && priority !== 'ALL') where.priority = priority;
  if (status && status !== 'ALL') where.status = status;
  if (assigneeUserId) where.assignee_user_id = assigneeUserId;
  if (requirementId) where.requirement_id = requirementId;
  if (externalItemType) where.external_item_type = externalItemType;

  // `raw: true` skips Sequelize model hydration on Postgres (5x+ faster on large WBS tables)
  const rows = col
    ? await col.model.findAll({
        ...(Object.keys(where).length > 0 ? { where } : {}),
        raw: true,
        order: [['id', 'ASC']],
      })
    : [];
  const all = rows.map((r: any) => mapTaskRow(toPlain(r)));

  const filtered = all.filter((task) => {
    if (projectId && task.projectId !== projectId) return false;
    if (phase && task.phase !== phase) return false;
    if (taskType && taskType !== 'ALL' && task.taskType !== taskType) return false;
    if (priority && priority !== 'ALL' && task.priority !== priority) return false;
    if (status && status !== 'ALL' && task.status !== status) return false;
    if (assigneeUserId && task.assigneeUserId !== assigneeUserId) return false;
    if (mine) {
      const uid = actor?.userId?.trim() ?? '';
      const uname = actor?.name?.trim() ?? '';
      const matchesUser =
        (uid && task.assigneeUserId === uid) ||
        (uname && task.assigneeName === uname);
      if (!matchesUser) return false;
    }
    if (requirementId && task.requirementId !== requirementId) return false;
    if (sourceSystem && sourceSystem !== 'ALL' && (task.sourceSystem ?? 'native') !== sourceSystem) {
      return false;
    }
    if (externalItemType && task.externalItemType !== externalItemType) return false;
    if (q) {
      const hit =
        task.taskCode.toLowerCase().includes(q) ||
        task.title.toLowerCase().includes(q) ||
        task.ownerRole.toLowerCase().includes(q) ||
        task.assigneeName.toLowerCase().includes(q) ||
        task.phase.toLowerCase().includes(q) ||
        task.projectId.toLowerCase().includes(q);
      if (!hit) return false;
    }
    return true;
  });

  return {
    total: filtered.length,
    summary: summarizeTasks(filtered),
    flat: filtered,
    tree: buildWbsTaskTree(filtered),
  };
}

export async function createIpdTask(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<IpdTaskRecord> {
  const parsed = IpdTaskCreateServerSchema.safeParse(input);
  if (!parsed.success) {
    throw new IpdOpsServiceError('INVALID_IPD_TASK', 400, '研发任务参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  validateTaskDates(data.plannedStart ?? null, data.plannedEnd ?? null);
  await projectScope(db)?.requireProject(data.projectId);

  const model = getTasksModel(db);
  const year = new Date(nowMs).toISOString().slice(0, 4);
  const actualEnd =
    data.actualEnd ?? (data.status === 'done' ? new Date(nowMs).toISOString().slice(0, 10) : null);

  // Retry task_code unique constraint conflicts OUTSIDE the Postgres transaction so a 23505
  // violation never leaves the transaction in an aborted (25P02) state on subsequent attempts.
  for (let attempt = 0; attempt < 3; attempt++) {
    let lastAttemptedCode = data.taskCode ?? '';
    try {
      return await runInIpdOpsTransaction(db, `rd_ipd_tasks:${data.projectId}`, async (transaction) => {
        const txOpts = transaction ? { transaction } : {};
        const existingRows = (await model.findAll(txOpts)).map((r: any) => mapTaskRow(toPlain(r)));
        const byId = new Map<number, IpdTaskRecord>(
          existingRows.map((t: IpdTaskRecord) => [t.id, t]),
        );

        if (data.parentTaskId !== null && data.parentTaskId !== undefined) {
          await projectScope(db)?.requireRecord('rd_ipd_tasks', data.parentTaskId);
          const parent = byId.get(data.parentTaskId);
          if (!parent) {
            throw new IpdOpsServiceError(
              'TASK_PARENT_NOT_FOUND',
              404,
              `指定的父任务 #${data.parentTaskId} 不存在`,
              { parentTaskId: data.parentTaskId },
            );
          }
          if (parent.projectId !== data.projectId) {
            throw new IpdOpsServiceError(
              'CROSS_PROJECT_PARENT_FORBIDDEN',
              400,
              `禁止跨项目关联父任务：父任务 #${parent.id} 属于项目 ${parent.projectId}，与当前项目 ${data.projectId} 不一致`,
              {
                parentTaskId: parent.id,
                parentProjectId: parent.projectId,
                projectId: data.projectId,
              },
            );
          }
          const depth = computeAncestorDepth(byId, data.parentTaskId);
          if (depth >= MAX_WBS_DEPTH) {
            throw new IpdOpsServiceError(
              'TASK_DEPTH_EXCEEDED',
              400,
              `WBS 任务层级超过最大限制（${MAX_WBS_DEPTH} 层）`,
              { parentTaskId: data.parentTaskId, maxDepth: MAX_WBS_DEPTH },
            );
          }
        }

        const taskCode =
          data.taskCode ??
          `TSK-${year}-${String(
            nextSeqNumber(
              projectScope(db) ? await allocationCodes(db, 'rd_ipd_tasks', 'task_code', txOpts) : existingRows.map((r: IpdTaskRecord) => r.taskCode),
              /^TSK-\d{4}-(\d+)$/,
            ),
          ).padStart(3, '0')}`;
        lastAttemptedCode = taskCode;

        if (existingRows.some((r: IpdTaskRecord) => r.taskCode === taskCode)) {
          throw new IpdOpsServiceError('DUPLICATE_TASK_CODE', 409, `任务编号已存在：${taskCode}`, {
            taskCode,
          });
        }

        const created = await model.create(
          {
            task_code: taskCode,
            parent_task_id: data.parentTaskId ?? null,
            project_id: data.projectId,
            phase: data.phase,
            title: data.title,
            task_type: data.taskType,
            priority: data.priority,
            status: data.status,
            owner_role: data.ownerRole,
            assignee_name: data.assigneeName || actor.name,
            planned_start: data.plannedStart ?? null,
            planned_end: data.plannedEnd ?? null,
            actual_end: actualEnd,
            estimated_hours: data.estimatedHours ?? null,
            logged_hours: data.loggedHours ?? null,
            assignee_user_id: data.assigneeUserId ?? actor.userId ?? null,
            requirement_id: data.requirementId ?? null,
            source_system: 'native',
            lock_version: 1,
          },
          txOpts,
        );
        const saved = toPlain(created);
        const parent = data.parentTaskId ? byId.get(data.parentTaskId) : undefined;
        if (parent?.sourceSystem === 'meegle' && parent.externalItemType === '04' && parent.externalWorkItemId) {
          await enqueueEdits(db, transaction, actor, [{
            kind: 'create_subtask', row: saved, patch: saved, parentExternalId: parent.externalWorkItemId,
          }]);
        }
        return mapTaskRow(saved);
      });
    } catch (err) {
      const isCodeConflict =
        isUniqueConstraintError(err) ||
        (err instanceof IpdOpsServiceError && err.code === 'DUPLICATE_TASK_CODE');
      if (!data.taskCode && isCodeConflict && attempt < 2) {
        continue;
      }
      if (isUniqueConstraintError(err)) {
        throw new IpdOpsServiceError(
          'DUPLICATE_TASK_CODE',
          409,
          `任务编号已存在：${lastAttemptedCode}`,
          { taskCode: lastAttemptedCode },
        );
      }
      throw err;
    }
  }

  throw new IpdOpsServiceError('DUPLICATE_TASK_CODE', 409, '任务编号分配冲突，请重试');
}

export async function updateIpdTask(
  db: Database,
  id: number,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<IpdTaskRecord> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new IpdOpsServiceError('INVALID_TASK_ID', 400, '任务 ID 无效');
  }
  assertZeroPiiWorkItemPayload(input, '研发任务更新');

  const parsed = IpdTaskUpdateServerSchema.safeParse(input);
  if (!parsed.success) {
    throw new IpdOpsServiceError('INVALID_IPD_TASK_UPDATE', 400, '更新研发任务参数无效', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const model = getTasksModel(db);

  // Resolve project lock scope before opening serialized transaction
  const preRow = await model.findOne({ where: { id } });
  if (!preRow) {
    throw new IpdOpsServiceError('TASK_NOT_FOUND', 404, `未找到研发任务 #${id}`);
  }
  const preExisting = mapTaskRow(toPlain(preRow));
  const lockKey = `rd_ipd_tasks:${preExisting.projectId}`;

  return runInIpdOpsTransaction(db, lockKey, async (transaction) => {
    const txOpts = transaction ? { transaction } : {};
    const row = await model.findOne({ where: { id }, ...txOpts });
    if (!row) {
      throw new IpdOpsServiceError('TASK_NOT_FOUND', 404, `未找到研发任务 #${id}`);
    }
    const existingPlain = toPlain(row);
    const existing = mapTaskRow(existingPlain);

    if (existing.lockVersion !== data.lockVersion) {
      throw new IpdOpsServiceError(
        'VERSION_CONFLICT',
        409,
        `任务 ${existing.taskCode} 已被其他成员更新（当前版本 v${existing.lockVersion}，提交版本 v${data.lockVersion}），请刷新后重试`,
        {
          taskId: id,
          taskCode: existing.taskCode,
          currentLockVersion: existing.lockVersion,
          expectedLockVersion: data.lockVersion,
        },
      );
    }

    if (data.priority === 'P3' && (existing.sourceSystem !== 'meegle' || existing.externalItemType !== '04')) {
      throw new IpdOpsServiceError('INVALID_IPD_TASK_UPDATE', 400, '此任务类型不支持 P3');
    }
    const nextProjectId = data.projectId ?? existing.projectId;
    const nextParentId =
      data.parentTaskId !== undefined ? data.parentTaskId : existing.parentTaskId;
    const projectChanged = nextProjectId !== existing.projectId;
    const parentChanged = nextParentId !== existing.parentTaskId;

    if (projectChanged) await projectScope(db)?.requireProject(nextProjectId);
    if (parentChanged) await projectScope(db)?.requireRecord('rd_ipd_tasks', nextParentId);
    if (projectChanged || parentChanged) {
      const allRows = (await model.findAll(txOpts)).map((r: any) => mapTaskRow(toPlain(r)));
      const byId = new Map<number, IpdTaskRecord>(allRows.map((t: IpdTaskRecord) => [t.id, t]));

      if (projectChanged) {
        const hasChildren = allRows.some((t: IpdTaskRecord) => t.parentTaskId === id);
        if (hasChildren) {
          throw new IpdOpsServiceError(
            'CROSS_PROJECT_PARENT_FORBIDDEN',
            400,
            `任务 ${existing.taskCode} 下存在子任务，禁止直接更改所属项目（${existing.projectId} -> ${nextProjectId}）`,
            { taskId: id, currentProjectId: existing.projectId, nextProjectId },
          );
        }
      }

      if (nextParentId !== null) {
        const parent = byId.get(nextParentId);
        if (!parent) {
          throw new IpdOpsServiceError(
            'TASK_PARENT_NOT_FOUND',
            404,
            `指定的父任务 #${nextParentId} 不存在`,
            { parentTaskId: nextParentId },
          );
        }
        if (parent.projectId !== nextProjectId) {
          throw new IpdOpsServiceError(
            'CROSS_PROJECT_PARENT_FORBIDDEN',
            400,
            `禁止跨项目关联父任务：父任务 #${parent.id} 属于项目 ${parent.projectId}，与目标项目 ${nextProjectId} 不一致`,
            {
              taskId: id,
              parentTaskId: parent.id,
              parentProjectId: parent.projectId,
              projectId: nextProjectId,
            },
          );
        }
        assertNoTaskCycle(byId, id, nextParentId);
      }
    }

    const nextPlannedStart =
      data.plannedStart !== undefined ? data.plannedStart : existing.plannedStart;
    const nextPlannedEnd = data.plannedEnd !== undefined ? data.plannedEnd : existing.plannedEnd;
    validateTaskDates(nextPlannedStart, nextPlannedEnd);

    const nextStatus = data.status ?? existing.status;
    let nextActualEnd = data.actualEnd !== undefined ? data.actualEnd : existing.actualEnd;
    if (data.status === 'done' && !nextActualEnd) {
      nextActualEnd = new Date(nowMs).toISOString().slice(0, 10);
    } else if (data.status && data.status !== 'done' && data.actualEnd === undefined) {
      nextActualEnd = null;
    }

    const nextVersion = existing.lockVersion + 1;
    const updates: Record<string, unknown> = {
      parent_task_id: nextParentId,
      project_id: nextProjectId,
      phase: data.phase ?? existing.phase,
      title: data.title ?? existing.title,
      task_type: data.taskType ?? existing.taskType,
      priority: data.priority ?? existing.priority,
      status: nextStatus,
      owner_role: data.ownerRole ?? existing.ownerRole,
      assignee_name: data.assigneeName ?? existing.assigneeName,
      planned_start: nextPlannedStart,
      planned_end: nextPlannedEnd,
      actual_end: nextActualEnd,
      estimated_hours:
        data.estimatedHours !== undefined ? data.estimatedHours : (existing.estimatedHours ?? null),
      logged_hours:
        data.loggedHours !== undefined ? data.loggedHours : (existing.loggedHours ?? null),
      assignee_user_id:
        data.assigneeUserId !== undefined ? data.assigneeUserId : (existing.assigneeUserId ?? null),
      requirement_id:
        data.requirementId !== undefined ? data.requirementId : (existing.requirementId ?? null),
      lock_version: nextVersion,
    };

    if (existing.sourceSystem === 'meegle') {
      Object.assign(
        updates,
        buildLocalEditTrackingPatch(
          existingPlain,
          updates,
          RD_TASK_EDITABLE_COLUMNS,
          actor.userId?.trim() || actor.name || 'workbench',
          nowMs,
        ),
      );
    }

    const updateRes = await model.update(updates, {
      where: { id, lock_version: data.lockVersion },
      ...txOpts,
    });
    const affected = Array.isArray(updateRes) ? Number(updateRes[0]) : Number(updateRes ?? 0);
    if (affected === 0) {
      throw new IpdOpsServiceError(
        'VERSION_CONFLICT',
        409,
        `任务 ${existing.taskCode} 发生并发更新冲突，请刷新后重试`,
        { taskId: id, expectedLockVersion: data.lockVersion },
      );
    }

    if (existing.sourceSystem === 'meegle') {
      await enqueueEdits(db, transaction, actor, [{ kind: 'task', row: existingPlain, patch: updates }]);
    }
    const refreshed = await model.findOne({ where: { id }, ...txOpts });
    return refreshed ? mapTaskRow(toPlain(refreshed)) : mapTaskRow({ ...toPlain(row), ...updates });
  });
}

export async function deleteIpdTask(
  db: Database,
  id: number,
  options: {
    cascade?: boolean;
    actorRoles?: readonly string[];
    expectedLockVersion?: number;
  } = {},
): Promise<{ deletedIds: number[] }> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new IpdOpsServiceError('INVALID_TASK_ID', 400, '任务 ID 无效');
  }
  const model = getTasksModel(db);
  const preRow = await model.findOne({ where: { id } });
  if (!preRow) {
    throw new IpdOpsServiceError('TASK_NOT_FOUND', 404, `未找到研发任务 #${id}`);
  }
  const preTarget = mapTaskRow(toPlain(preRow));

  if (
    options.cascade &&
    options.actorRoles !== undefined &&
    !isAdminRoles(options.actorRoles) &&
    !options.actorRoles.includes('pdt_manager')
  ) {
    throw new IpdOpsServiceError(
      'FORBIDDEN',
      403,
      '级联删除任务树仅允许管理员或 PDT 经理执行',
      { taskId: id },
    );
  }

  return runInIpdOpsTransaction(db, `rd_ipd_tasks:${preTarget.projectId}`, async (transaction) => {
    const txOpts = transaction ? { transaction } : {};
    const allRows = (await model.findAll(txOpts)).map((r: any) => mapTaskRow(toPlain(r)));
    const target = allRows.find((t: IpdTaskRecord) => t.id === id);
    if (!target) {
      throw new IpdOpsServiceError('TASK_NOT_FOUND', 404, `未找到研发任务 #${id}`);
    }

    if (target.sourceSystem === 'meegle') {
      throw new IpdOpsServiceError(
        'MEEGLE_RECORD_READONLY',
        409,
        `任务 ${target.taskCode} 来自飞书项目只读同步，禁止删除`,
        { taskId: id, taskCode: target.taskCode, sourceSystem: target.sourceSystem },
      );
    }

    if (
      options.expectedLockVersion !== undefined &&
      target.lockVersion !== options.expectedLockVersion
    ) {
      throw new IpdOpsServiceError(
        'VERSION_CONFLICT',
        409,
        `任务 ${target.taskCode} 版本已变更，请刷新后再删除`,
        {
          taskId: id,
          currentLockVersion: target.lockVersion,
          expectedLockVersion: options.expectedLockVersion,
        },
      );
    }

    const directChildren = allRows.filter((t: IpdTaskRecord) => t.parentTaskId === id);
    if (directChildren.length > 0 && !options.cascade) {
      throw new IpdOpsServiceError(
        'TASK_HAS_CHILDREN',
        409,
        `任务 ${target.taskCode} 下存在 ${directChildren.length} 项子任务，请先处理子任务或开启级联删除`,
        { taskId: id, childCount: directChildren.length },
      );
    }

    const toDelete = new Set<number>([id]);
    if (options.cascade) {
      let added = true;
      while (added) {
        added = false;
        for (const task of allRows) {
          if (task.parentTaskId !== null && toDelete.has(task.parentTaskId) && !toDelete.has(task.id)) {
            toDelete.add(task.id);
            added = true;
          }
        }
      }
    }

    const deletedIds = Array.from(toDelete);
    await model.destroy({ where: { id: deletedIds }, ...txOpts });
    return { deletedIds };
  });
}
