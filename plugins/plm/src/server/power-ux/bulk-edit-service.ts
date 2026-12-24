import { isClosedStatus, unclosedLinksMessage, unclosedLinksOf } from '../ipd-ops/entity-links';
import { IpdOpsServiceError } from '../ipd-ops/errors';
import { resolvePerson } from '../ipd-ops/responsible-person';
import { recordWorkItem } from '../ipd-ops/work-item-history';
import { notifyAssignees } from '../ipd-ops/work-item-notices';
import { enqueueItem, trackItem } from '../meegle-writeback/item-edits';
import { projectScope } from '../project-scope';
import { enqueueEdits, type Edit } from '../meegle-writeback/enqueue';
import type { Database } from '@nocobase/database';
import {
  IPD_ISSUE_ALLOWED_TRANSITIONS,
  IPD_ISSUE_SEVERITIES,
  IPD_ISSUE_STATUS_LABELS,
  IPD_ISSUE_STATUSES,
  MEEGLE_TASK_PRIORITIES,
  IPD_TASK_STATUSES,
  type IpdIssueSeverity,
  type IpdIssueStatus,
  type IpdTaskPriority,
  type IpdTaskStatus,
} from '../../shared/ipd-ops/index';
import {
  BULK_EDIT_ALLOWED_ROLES,
  BulkEditWorkItemsSchema,
  isValidIssueSeverity,
  isValidIssueStatus,
  isValidTaskPriority,
  isValidTaskStatus,
  MAX_BULK_EDIT_IDS,
  type BulkEditEntityType,
  type BulkEditItemOutcome,
  type BulkEditWorkItemsResult,
} from '../../shared/power-ux/index';
import { mergeLocalEditedFields } from '../../shared/local-edit-fields';
import { isPostgresDb } from '../sap-plm-service';
import {
  assertPowerUxHasRole,
  PowerUxServiceError,
  runInPowerUxTransaction,
  sanitizeZeroPiiText,
  toPlain,
  type PowerUxActor,
} from './errors';

const TABLE_BY_ENTITY: Record<BulkEditEntityType, 'rd_ipd_tasks' | 'rd_ipd_issues'> = {
  tasks: 'rd_ipd_tasks',
  issues: 'rd_ipd_issues',
};

interface NormalizedTaskPatch {
  status?: IpdTaskStatus;
  priority?: (typeof MEEGLE_TASK_PRIORITIES)[number];
  assigneeName?: string;
  assigneeUserId?: string | number | null;
  plannedEnd?: string | null;
}

interface NormalizedIssuePatch {
  status?: IpdIssueStatus;
  severity?: IpdIssueSeverity;
  ownerName?: string;
  assigneeUserId?: string | number | null;
}

function validateAndNormalizeTaskPatch(
  rawPatch: Record<string, any>,
): NormalizedTaskPatch {
  if (rawPatch.severity !== undefined) {
    throw new PowerUxServiceError(
      'UNSUPPORTED_BULK_FIELD',
      400,
      '研发任务不支持修改 severity 字段，请使用 priority（P0/P1/P2）',
    );
  }
  if (rawPatch.ownerName !== undefined && rawPatch.assigneeName === undefined) {
    rawPatch = { ...rawPatch, assigneeName: rawPatch.ownerName };
  }

  const out: NormalizedTaskPatch = {};
  if (rawPatch.status !== undefined) {
    if (!isValidTaskStatus(rawPatch.status)) {
      throw new PowerUxServiceError(
        'INVALID_STATUS_ENUM',
        400,
        `非法任务状态枚举：${rawPatch.status}`,
        { allowed: [...IPD_TASK_STATUSES] },
      );
    }
    out.status = rawPatch.status;
  }
  if (rawPatch.priority !== undefined) {
    if (rawPatch.priority !== 'P3' && !isValidTaskPriority(rawPatch.priority)) {
      throw new PowerUxServiceError(
        'INVALID_PRIORITY_ENUM',
        400,
        `非法任务优先级枚举：${rawPatch.priority}`,
        { allowed: [...MEEGLE_TASK_PRIORITIES] },
      );
    }
    out.priority = rawPatch.priority;
  }
  if (rawPatch.assigneeName !== undefined) {
    out.assigneeName = sanitizeZeroPiiText(rawPatch.assigneeName);
  }
  if (rawPatch.assigneeUserId !== undefined) {
    out.assigneeUserId = rawPatch.assigneeUserId;
  }
  const hasDueDate = rawPatch.dueDate !== undefined;
  const hasPlannedEnd = rawPatch.plannedEnd !== undefined;
  if (hasDueDate && hasPlannedEnd && rawPatch.dueDate !== rawPatch.plannedEnd) {
    throw new PowerUxServiceError(
      'CONFLICTING_DUE_DATE_FIELDS',
      400,
      'dueDate 与 plannedEnd 不可同时传入不同的日期值',
    );
  }
  if (hasPlannedEnd) {
    out.plannedEnd = rawPatch.plannedEnd;
  } else if (hasDueDate) {
    out.plannedEnd = rawPatch.dueDate;
  }

  if (
    out.status === undefined &&
    out.priority === undefined &&
    out.assigneeName === undefined &&
    out.assigneeUserId === undefined &&
    out.plannedEnd === undefined
  ) {
    throw new PowerUxServiceError('EMPTY_BULK_PATCH', 400, '请至少指定一个要批量修改的字段');
  }
  return out;
}

function validateAndNormalizeIssuePatch(
  rawPatch: Record<string, any>,
): NormalizedIssuePatch {
  if (rawPatch.priority !== undefined) {
    throw new PowerUxServiceError(
      'UNSUPPORTED_BULK_FIELD',
      400,
      '问题与缺陷池不支持 priority 字段，请使用 severity（S0/S1/S2/S3）',
    );
  }
  if (rawPatch.dueDate !== undefined || rawPatch.plannedEnd !== undefined) {
    throw new PowerUxServiceError(
      'UNSUPPORTED_BULK_FIELD',
      400,
      '问题与缺陷池不支持截止日期字段批量修改',
    );
  }

  const out: NormalizedIssuePatch = {};
  if (rawPatch.status !== undefined) {
    if (!isValidIssueStatus(rawPatch.status)) {
      throw new PowerUxServiceError(
        'INVALID_STATUS_ENUM',
        400,
        `非法问题状态枚举：${rawPatch.status}`,
        { allowed: [...IPD_ISSUE_STATUSES] },
      );
    }
    out.status = rawPatch.status;
  }
  if (rawPatch.severity !== undefined) {
    if (!isValidIssueSeverity(rawPatch.severity)) {
      throw new PowerUxServiceError(
        'INVALID_SEVERITY_ENUM',
        400,
        `非法问题严重等级枚举：${rawPatch.severity}`,
        { allowed: [...IPD_ISSUE_SEVERITIES] },
      );
    }
    out.severity = rawPatch.severity;
  }
  const assigneeRaw = rawPatch.ownerName ?? rawPatch.assigneeName;
  if (assigneeRaw !== undefined) {
    out.ownerName = sanitizeZeroPiiText(assigneeRaw);
  }
  if (rawPatch.assigneeUserId !== undefined) {
    out.assigneeUserId = rawPatch.assigneeUserId;
  }

  if (
    out.status === undefined &&
    out.severity === undefined &&
    out.ownerName === undefined &&
    out.assigneeUserId === undefined
  ) {
    throw new PowerUxServiceError('EMPTY_BULK_PATCH', 400, '请至少指定一个要批量修改的字段');
  }
  return out;
}

function extractQueryRows(raw: unknown): Record<string, any>[] {
  if (!Array.isArray(raw)) return [];
  if (raw.length > 0 && Array.isArray(raw[0])) {
    return raw[0] as Record<string, any>[];
  }
  return raw as Record<string, any>[];
}

async function lockRowsAscending(
  db: Database,
  tableName: 'rd_ipd_tasks' | 'rd_ipd_issues',
  model: any,
  sortedIds: number[],
  transaction: unknown,
): Promise<Map<number, Record<string, any>>> {
  const byId = new Map<number, Record<string, any>>();
  const seq = (db as any)?.sequelize;

  if (!projectScope(db) && isPostgresDb(db) && seq && typeof seq.query === 'function') {
    // Strictly parameterized lock acquisition ordered by id ASC to prevent cross-tx deadlocks
    const sql =
      tableName === 'rd_ipd_tasks'
        ? 'SELECT * FROM "rd_ipd_tasks" WHERE deleted_at IS NULL AND "id" = ANY($1::bigint[]) ORDER BY "id" ASC FOR UPDATE'
        : 'SELECT * FROM "rd_ipd_issues" WHERE deleted_at IS NULL AND "id" = ANY($1::bigint[]) ORDER BY "id" ASC FOR UPDATE';
    const raw = await seq.query(sql, {
      bind: [sortedIds],
      transaction,
    });
    for (const row of extractQueryRows(raw)) {
      const plain = toPlain(row);
      const id = Number(plain.id ?? 0);
      if (id > 0) byId.set(id, plain);
    }
    return byId;
  }

  // Non-Postgres / Sequelize model fallback: attach FOR UPDATE lock only when
  // inside an active transaction on a non-SQLite dialect (SQLite does not support FOR UPDATE).
  const dialect =
    typeof seq?.getDialect === 'function' ? String(seq.getDialect()).toLowerCase() : '';
  const lockMode = (transaction as any)?.LOCK?.UPDATE ?? 'UPDATE';
  const rows = await model.findAll({
    where: { id: sortedIds },
    order: [['id', 'ASC']],
    ...(transaction ? { transaction } : {}),
    ...(transaction && dialect !== 'sqlite' ? { lock: lockMode } : {}),
  });

  const allowedSet = new Set(sortedIds);
  for (const row of rows) {
    const plain = toPlain(row);
    const id = Number(plain.id ?? 0);
    if (allowedSet.has(id)) {
      byId.set(id, plain);
    }
  }
  return byId;
}

export async function bulkEditWorkItems(
  db: Database,
  input: unknown,
  actor: PowerUxActor,
  nowMs = Date.now(),
): Promise<BulkEditWorkItemsResult> {
  assertPowerUxHasRole(actor, BULK_EDIT_ALLOWED_ROLES, '批量修改工作项');

  // Early explicit DoS limit check with dedicated error code
  if (
    input &&
    typeof input === 'object' &&
    Array.isArray((input as any).ids) &&
    (input as any).ids.length > MAX_BULK_EDIT_IDS
  ) {
    throw new PowerUxServiceError(
      'BULK_LIMIT_EXCEEDED',
      400,
      `单次批量修改最多支持 ${MAX_BULK_EDIT_IDS} 条记录，当前提交 ${(input as any).ids.length} 条`,
      { maxIds: MAX_BULK_EDIT_IDS, received: (input as any).ids.length },
    );
  }

  const parsed = BulkEditWorkItemsSchema.safeParse(input);
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message ?? '批量修改参数校验失败';
    throw new PowerUxServiceError('INVALID_BULK_EDIT_INPUT', 400, msg, {
      issues: parsed.error.issues.slice(0, 8),
    });
  }

  const { entityType, ids, patch, expectedVersions, forceClose } = parsed.data;
  const tableName = TABLE_BY_ENTITY[entityType];
  const col = db.getCollection(tableName);
  if (!col?.model) {
    throw new PowerUxServiceError(
      'WORK_ITEM_COLLECTION_MISSING',
      500,
      `${tableName} 数据表尚未注册`,
    );
  }
  const model = col.model;

  const taskPatch =
    entityType === 'tasks' ? validateAndNormalizeTaskPatch(patch) : null;
  const issuePatch =
    entityType === 'issues' ? validateAndNormalizeIssuePatch(patch) : null;

  // Deduplicate and strictly sort IDs ascending for deterministic lock order (deadlock-free)
  const sortedIds = Array.from(new Set(ids)).sort((a, b) => a - b);
  const todayIso = new Date(nowMs).toISOString().slice(0, 10);

  return runInPowerUxTransaction(db, `bulk_edit:${tableName}`, async (transaction) => {
    const txOpts = transaction ? { transaction } : {};
    const name = taskPatch?.assigneeName ?? issuePatch?.ownerName;
    const target = taskPatch ?? issuePatch;
    let department: string | null = null;
    if (target && (name !== undefined || target.assigneeUserId !== undefined)) {
      try {
        const id = target.assigneeUserId;
        const person = await resolvePerson(db, transaction, name, id == null ? id : String(id), undefined, patch.departmentName);
        department = person.departmentName ?? null;
        target.assigneeUserId = person.userId;
        if (taskPatch) taskPatch.assigneeName = person.name;
        if (issuePatch) issuePatch.ownerName = person.name;
      } catch (error) {
        if (!(error instanceof IpdOpsServiceError)) throw error;
        throw new PowerUxServiceError(error.code, error.status, error.message);
      }
    }
    const lockedMap = await lockRowsAscending(db, tableName, model, sortedIds, transaction);

    const edits: Edit[] = [];
    const changes: { before: Record<string, any>; after: Record<string, any> }[] = [];
    const updatedIds: number[] = [];
    const skipped: BulkEditItemOutcome[] = [];
    const failed: BulkEditItemOutcome[] = [];

    // Only a real close reads the link table. Every other bulk edit keeps its single locking query.
    const kind = entityType === 'tasks' ? 'task' as const : 'issue' as const;
    const closing = !forceClose && isClosedStatus(kind, target?.status)
      ? sortedIds.filter(id => {
        const row = lockedMap.get(id);
        return row && row.source_type !== 'customer_complaint' && !isClosedStatus(kind, row.status);
      }) : [];
    const unclosed = closing.length ? await unclosedLinksOf(db, kind, closing, transaction) : undefined;
    const keepOpen = (id: number) => {
      const unclosedLinks = unclosed?.get(id);
      if (!unclosedLinks) return false;
      failed.push({ id, code: 'UNCLOSED_LINKS', reason: unclosedLinksMessage(unclosedLinks.length), unclosedLinks });
      return true;
    };

    for (const id of sortedIds) {
      const existing = lockedMap.get(id);
      if (!existing) {
        failed.push({
          id,
          code: 'NOT_FOUND',
          reason: `未找到记录 #${id}`,
        });
        continue;
      }

      if (entityType === 'issues' && existing.source_type === 'customer_complaint') {
        skipped.push({ id, code: 'COMPLAINT_REQUIRED', reason: '请在客诉 8D 详情中修改' });
        continue;
      }
      const currentLockVersion = Number(existing.lock_version ?? 1);
      const expectedVer = expectedVersions?.[String(id)];
      if (expectedVer !== undefined && expectedVer !== currentLockVersion) {
        failed.push({
          id,
          code: 'VERSION_CONFLICT',
          reason: `记录 #${id} 版本已变更（当前 v${currentLockVersion}，提交 v${expectedVer}）`,
        });
        continue;
      }

      if (entityType === 'tasks' && taskPatch) {
        if (taskPatch.priority === 'P3' && (existing.source_system !== 'meegle' || existing.external_item_type !== '04')) {
          failed.push({ id, code: 'INVALID_PRIORITY_ENUM', reason: '此任务类型不支持 P3' });
          continue;
        }
        const curStatus = String(existing.status ?? 'todo') as IpdTaskStatus;
        const curPriority = String(existing.priority ?? 'P1') as IpdTaskPriority;
        const curAssignee = String(existing.assignee_name ?? '');
        const curPlannedStart = existing.planned_start ? String(existing.planned_start) : null;
        const curPlannedEnd = existing.planned_end ? String(existing.planned_end) : null;
        const curActualEnd = existing.actual_end ? String(existing.actual_end) : null;

        const nextStatus = taskPatch.status ?? curStatus;
        const nextPriority = taskPatch.priority ?? curPriority;
        const nextAssignee =
          taskPatch.assigneeName !== undefined ? taskPatch.assigneeName : curAssignee;
        const nextPlannedEnd =
          taskPatch.plannedEnd !== undefined ? taskPatch.plannedEnd : curPlannedEnd;

        if (curPlannedStart && nextPlannedEnd && curPlannedStart > nextPlannedEnd) {
          failed.push({
            id,
            code: 'INVALID_TASK_DATES',
            reason: `计划开始日期（${curPlannedStart}）晚于目标截止日期（${nextPlannedEnd}）`,
          });
          continue;
        }

        if (keepOpen(id)) continue;

        let nextActualEnd = curActualEnd;
        if (taskPatch.status === 'done' && !nextActualEnd) {
          nextActualEnd = todayIso;
        } else if (taskPatch.status && taskPatch.status !== 'done') {
          nextActualEnd = null;
        }

        const changed =
          nextStatus !== curStatus ||
          nextPriority !== curPriority ||
          nextAssignee !== curAssignee ||
          nextPlannedEnd !== curPlannedEnd ||
          nextActualEnd !== curActualEnd ||
          (taskPatch.assigneeUserId !== undefined &&
            (existing.assignee_user_id !== taskPatch.assigneeUserId || (existing.assignee_department_name ?? null) !== department));

        if (!changed) {
          skipped.push({
            id,
            code: 'NO_CHANGE',
            reason: '目标字段值与当前一致，已跳过',
          });
          continue;
        }

        const updates: Record<string, unknown> = {
          status: nextStatus,
          priority: nextPriority,
          assignee_name: nextAssignee,
          planned_end: nextPlannedEnd,
          actual_end: nextActualEnd,
          lock_version: currentLockVersion + 1,
        };
        if (taskPatch.assigneeUserId !== undefined) {
          updates.assignee_user_id = taskPatch.assigneeUserId;
          updates.assignee_department_name = department;
        }
        if (existing.source_system === 'meegle') {
          const editedCols: string[] = [];
          if (nextStatus !== curStatus) editedCols.push('status');
          if (nextPriority !== curPriority) editedCols.push('priority');
          if (nextAssignee !== curAssignee) editedCols.push('assignee_name');
          if (taskPatch.assigneeUserId !== undefined && (existing.assignee_department_name ?? null) !== department) {
            editedCols.push('assignee_department_name');
          }
          if (nextPlannedEnd !== curPlannedEnd) editedCols.push('planned_end');
          if (nextActualEnd !== curActualEnd) editedCols.push('actual_end');
          if (
            taskPatch.assigneeUserId !== undefined &&
            existing.assignee_user_id !== taskPatch.assigneeUserId
          ) {
            editedCols.push('assignee_user_id');
          }
          if (editedCols.length > 0) {
            updates.local_edited_fields = mergeLocalEditedFields(
              existing.local_edited_fields,
              editedCols,
            );
            updates.local_edited_at = new Date(nowMs);
            updates.local_edited_by = actor.userId?.trim() || actor.name || 'workbench';
          }
        }

        const res = await model.update(updates, {
          where: { id, lock_version: currentLockVersion },
          ...txOpts,
        });
        const affected = Array.isArray(res) ? Number(res[0]) : Number(res ?? 0);
        if (affected === 0) {
          failed.push({
            id,
            code: 'VERSION_CONFLICT',
            reason: `记录 #${id} 发生并发更新冲突`,
          });
          continue;
        }
        if (existing.source_system === 'meegle') edits.push({ kind: 'task', row: existing, patch: updates });
        changes.push({ before: existing, after: { ...existing, ...updates } });
        updatedIds.push(id);
      } else if (entityType === 'issues' && issuePatch) {
        const curStatus = String(existing.status ?? 'open') as IpdIssueStatus;
        const curSeverity = String(existing.severity ?? 'S1') as IpdIssueSeverity;
        const curOwner = String(existing.owner_name ?? '');
        const curRootCause = String(existing.root_cause ?? '');

        const nextStatus = issuePatch.status ?? curStatus;
        const nextSeverity = issuePatch.severity ?? curSeverity;
        const nextOwner = issuePatch.ownerName !== undefined ? issuePatch.ownerName : curOwner;

        if (nextStatus !== curStatus) {
          const allowedNext = IPD_ISSUE_ALLOWED_TRANSITIONS[curStatus] ?? [];
          if (!allowedNext.includes(nextStatus)) {
            failed.push({
              id,
              code: 'INVALID_ISSUE_TRANSITION',
              reason: `问题状态不允许从「${IPD_ISSUE_STATUS_LABELS[curStatus]}」直接流转至「${IPD_ISSUE_STATUS_LABELS[nextStatus]}」`,
            });
            continue;
          }
        }

        if (
          nextStatus === 'closed' &&
          curStatus !== 'closed' &&
          (nextSeverity === 'S0' || nextSeverity === 'S1') &&
          !curRootCause.trim()
        ) {
          failed.push({
            id,
            code: 'ROOT_CAUSE_REQUIRED',
            reason: `关闭 ${nextSeverity} 高危问题前必须填写根因分析（Root Cause）`,
          });
          continue;
        }

        if (keepOpen(id)) continue;

        const changed =
          nextStatus !== curStatus ||
          nextSeverity !== curSeverity ||
          nextOwner !== curOwner ||
          (issuePatch.assigneeUserId !== undefined &&
            (existing.owner_user_id !== issuePatch.assigneeUserId || (existing.owner_department_name ?? null) !== department));

        if (!changed) {
          skipped.push({
            id,
            code: 'NO_CHANGE',
            reason: '目标字段值与当前一致，已跳过',
          });
          continue;
        }

        const updates: Record<string, unknown> = {
          ...(issuePatch.status !== undefined && { status: nextStatus }),
          ...(issuePatch.severity !== undefined && { severity: nextSeverity }),
          lock_version: currentLockVersion + 1,
        };
        if (issuePatch.assigneeUserId !== undefined) {
          updates.owner_name = nextOwner;
          updates.owner_user_id = issuePatch.assigneeUserId;
          updates.owner_department_name = department;
        }

        trackItem('issue', existing, updates, actor);
        const res = await model.update(updates, {
          where: { id, lock_version: currentLockVersion },
          ...txOpts,
        });
        const affected = Array.isArray(res) ? Number(res[0]) : Number(res ?? 0);
        if (affected === 0) {
          failed.push({
            id,
            code: 'VERSION_CONFLICT',
            reason: `记录 #${id} 发生并发更新冲突`,
          });
          continue;
        }
        await enqueueItem(db, transaction, actor, 'issue', existing, updates);
        changes.push({ before: existing, after: { ...existing, ...updates } });
        updatedIds.push(id);
      }
    }

    await enqueueEdits(db, transaction, actor, edits);
    for (const { before, after } of changes) await recordWorkItem(db, transaction, kind, actor, before, after);
    notifyAssignees(db, transaction, kind, actor, changes);
    const unclosedLinks = failed.flatMap(item => item.unclosedLinks ?? []);
    return {
      ...(unclosedLinks.length > 0 && { hasUnclosedLinks: true as const, unclosedLinks }),
      entityType,
      requestedCount: sortedIds.length,
      updatedIds,
      skipped,
      failed,
    };
  });
}
