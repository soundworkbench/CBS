import type { Database } from '@nocobase/database';
import { z } from 'zod/v4';
import { z as legacy } from 'zod';
import { reviewNodeCommentId } from '../../shared/collab-ops/reviewNode';
import { IpdTaskCreateSchema } from '../../shared/ipd-ops/types';
import { createComment } from '../collab-ops/comments-service';
import { normalizeIpdDomainRoles } from '../ipd/feishu-card-service';
import { updateWorkflowNode } from '../ipd/workflow-node-service';
import { canPlmAction } from '../rbac-policy';
import { transitionIpdIssue, updateIpdIssue } from './issues-service';
import { updateIpdRequirement } from './requirements-service';
import { updateIpdRisk } from './risks-service';
import { createIpdTask, updateIpdTask } from './tasks-service';
import { shanghaiDay } from '../../shared/ipd/calendarDay';
import { weeklyMonday } from '../../shared/weekly';
import { parseJsonArray, runInTransaction } from '../ipd/ipd-error';
import { safeDisplayName } from '../pii-guard';
import { projectScope } from '../project-scope';
import { IpdOpsServiceError, runInIpdOpsTransaction, toPlain } from './errors';
import { assertZeroPiiWorkItemPayload } from './pii-check';
import {
  closed, entity, isItem, itemProject, lineCode, lineProjects, lineScope, parse, projectId, readMarks,
  relatedRows, scoped, settingsRow, standupLines, tables, type Kind, type Lines, type StandupViewer,
} from './standup-data';

export { getStandupBoard, standupQuery } from './standup-board';

const version = z.int().nonnegative();
export const focusInput = z.strictObject({
  lineCode, lockVersion: version, weekStart: z.iso.date().optional(),
  focusItems: z.array(z.string().trim().min(1).max(80)).max(3),
});
const scopeInput = z.strictObject({
  lineCode, lockVersion: version, pinnedProjectIds: z.array(projectId).max(1000),
  excludedProjectIds: z.array(projectId).max(1000),
});
const singleMark = z.strictObject({ ...entity, isMustTalk: z.boolean().optional(), passedToday: z.boolean().optional() })
  .refine(v => v.isMustTalk !== undefined || v.passedToday !== undefined);
export const markInput = z.union([singleMark, z.strictObject({
  action: z.enum(['clean_closed_must_talk', 'reset_today_passed']), lineCode,
})]);
type WriteContext = { transaction?: unknown; lines?: Lines; now?: number };

async function auditStandup(db: Database, transaction: unknown, viewer: StandupViewer, action: string, detail: object) {
  await db.getCollection('rd_workbox_audit_logs')!.model.create({
    action, actor_user_id: viewer.userId, actor_name: safeDisplayName(viewer.displayName ?? '') ?? '工作台成员',
    detail_json: detail, created_at: new Date(),
  }, { transaction });
}

function conflict(): never {
  throw new IpdOpsServiceError('VERSION_CONFLICT', 409, '早会设置或周次已变化，请刷新后重试');
}

async function saveSettings(db: Database, data: z.infer<typeof focusInput> | z.infer<typeof scopeInput>,
  viewer: StandupViewer, context: WriteContext) {
  const now = context.now ?? Date.now();
  const lines = context.lines ?? await standupLines(db);
  return runInTransaction(db, async transaction => {
    const { lineCode, projects } = await lineProjects(db, lines, data.lineCode, transaction);
    const current = await settingsRow(db, lineCode, transaction);
    if (Number(current.lock_version ?? 0) !== data.lockVersion) conflict();
    let week = current.week_start ?? null;
    let focus = parseJsonArray<string>(current.focus_items_json);
    let pinned = parseJsonArray<string>(current.pinned_project_ids_json);
    let excluded = parseJsonArray<string>(current.excluded_project_ids_json);
    if ('focusItems' in data) {
      week = weeklyMonday(now);
      if (data.weekStart && data.weekStart !== week) conflict();
      focus = data.focusItems;
    } else {
      const ids = [...data.pinnedProjectIds, ...data.excludedProjectIds];
      if (new Set(ids).size !== ids.length || ids.some(id => !projects.has(id))) {
        throw new IpdOpsServiceError('INVALID_SCOPE', 400, '范围仅允许本产线可见项目且不得重复');
      }
      // Partial managers must neither learn nor overwrite other projects' settings.
      pinned = [...pinned.filter(id => !projects.has(id)), ...data.pinnedProjectIds];
      excluded = [...excluded.filter(id => !projects.has(id)), ...data.excludedProjectIds];
    }
    const [rows] = await db.sequelize.query(`
      INSERT INTO rd_standup_line_settings AS s
        (line_code, week_start, focus_items_json, pinned_project_ids_json, excluded_project_ids_json,
         updated_by_user_id, updated_by_name)
      VALUES ($1,$2,$3::jsonb,$4::jsonb,$5::jsonb,$6,$7)
      ON CONFLICT (line_code) DO UPDATE SET
        week_start=EXCLUDED.week_start, focus_items_json=EXCLUDED.focus_items_json,
        pinned_project_ids_json=EXCLUDED.pinned_project_ids_json, excluded_project_ids_json=EXCLUDED.excluded_project_ids_json,
        updated_by_user_id=EXCLUDED.updated_by_user_id, updated_by_name=EXCLUDED.updated_by_name,
        updated_at=NOW(), lock_version=s.lock_version+1
      WHERE s.lock_version=$8 RETURNING *`, {
      transaction, bind: [lineCode, week, JSON.stringify(focus), JSON.stringify(pinned), JSON.stringify(excluded),
        viewer.userId, safeDisplayName(viewer.displayName ?? '') ?? null, data.lockVersion],
    });
    if (!rows.length) conflict();
    const { settings } = lineScope(projects, rows[0], now);
    await auditStandup(db, transaction, viewer, 'focusItems' in data ? 'standup_focus' : 'standup_scope',
      { lineCode, lockVersion: settings.lockVersion });
    return { lineCode, ...settings };
  }, context.transaction);
}

export async function saveStandupFocus(source: Database, input: unknown, viewer: StandupViewer, context: WriteContext = {}) {
  const db = scoped(source, viewer, 'mcp.governance');
  const data = parse(focusInput, input);
  assertZeroPiiWorkItemPayload(data.focusItems, '早会重点');
  return saveSettings(db, data, viewer, context);
}

export async function saveStandupScope(source: Database, input: unknown, viewer: StandupViewer, context: WriteContext = {}) {
  return saveSettings(scoped(source, viewer, 'mcp.governance'), parse(scopeInput, input), viewer, context);
}

async function requireTarget(db: Database, data: { entityType: Kind; entityId: number | string; projectId: string },
  transaction: unknown, lock: boolean) {
  await projectScope(db)?.requireProject(data.projectId, transaction as object);
  const project = await db.getCollection('rd_projects')!.model.findOne({
    where: { work_item_id: data.projectId, deleted_at: null }, transaction,
  });
  if (!project) throw new IpdOpsServiceError('PROJECT_NOT_FOUND', 404, '未找到研发项目');
  const row = toPlain(await db.getCollection(tables[data.entityType])!.model.findOne({
    where: { id: Number(data.entityId) }, transaction, lock,
  }));
  if (!isItem(data.entityType, row) || itemProject(data.entityType, row) !== data.projectId) {
    throw new IpdOpsServiceError('ITEM_NOT_FOUND', 404, '项目内未找到该事项');
  }
  return row;
}

async function writeMark(db: Database, transaction: unknown, viewer: StandupViewer,
  data: z.infer<typeof singleMark>, today: string) {
  // Omitted flags retain their value, including when two attendees mark different flags concurrently.
  const [rows] = await db.sequelize.query(`
    INSERT INTO rd_standup_item_marks AS m
      (entity_type,entity_id,project_id,is_must_talk,passed_day,updated_by_user_id)
    VALUES ($1,$2,$3,COALESCE($4::boolean,FALSE),CASE WHEN $5::boolean THEN $6::varchar END,$7)
    ON CONFLICT (entity_type,entity_id) DO UPDATE SET
      project_id=EXCLUDED.project_id, updated_at=NOW(), updated_by_user_id=EXCLUDED.updated_by_user_id,
      is_must_talk=CASE WHEN $4::boolean IS NULL AND m.project_id=EXCLUDED.project_id THEN m.is_must_talk ELSE EXCLUDED.is_must_talk END,
      passed_day=CASE WHEN $5::boolean IS NULL AND m.project_id=EXCLUDED.project_id THEN m.passed_day ELSE EXCLUDED.passed_day END
    RETURNING is_must_talk, passed_day`, {
    transaction, bind: [data.entityType, String(data.entityId), data.projectId,
      data.isMustTalk ?? null, data.passedToday ?? null, today, viewer.userId],
  });
  return { ...data, entityId: String(data.entityId), isMustTalk: rows[0].is_must_talk === true, passedToday: rows[0].passed_day === today };
}

export async function markStandupItem(source: Database, input: unknown, viewer: StandupViewer, context: WriteContext = {}) {
  const db = scoped(source, viewer, 'ipd.write');
  const data = parse(markInput, input);
  const now = context.now ?? Date.now();
  const today = shanghaiDay(now);
  if (!('action' in data)) {
    return runInTransaction(db, async transaction => {
      await requireTarget(db, data, transaction, true);
      const result = await writeMark(db, transaction, viewer, data, today);
      await auditStandup(db, transaction, viewer, 'standup_mark', result);
      return result;
    }, context.transaction);
  }
  const lines = context.lines ?? await standupLines(db);
  return runInTransaction(db, async transaction => {
    const { lineCode, projects } = await lineProjects(db, lines, data.lineCode, transaction);
    const { managed } = lineScope(projects, await settingsRow(db, lineCode, transaction), now);
    const { items } = await relatedRows(db, managed, transaction);
    const marks = await readMarks(db, [...managed.keys()], transaction);
    let changed = 0;
    for (const [projectId, entries] of items) for (const { kind, row } of entries) {
      const mark = marks.get(kind + ':' + row.id);
      if (!mark || mark.project_id !== projectId) continue;
      const clean = data.action === 'clean_closed_must_talk';
      if (clean ? !mark.is_must_talk || !closed(kind, row) : mark.passed_day !== today) continue;
      await writeMark(db, transaction, viewer, {
        projectId, entityType: kind, entityId: row.id, ...(clean ? { isMustTalk: false } : { passedToday: false }),
      }, today);
      changed++;
    }
    await auditStandup(db, transaction, viewer, data.action, { lineCode, changed });
    return { lineCode, changed };
  }, context.transaction);
}

const quickInput = z.strictObject({
  ...entity, lockVersion: z.int().positive(), patch: z.record(z.string(), z.unknown()).optional(),
  comment: z.string().trim().min(1).max(4000).optional(),
}).refine(v => !!v.comment || Object.keys(v.patch ?? {}).length > 0);
const editable = {
  task: ['status', 'progress', 'plannedEnd', 'actualEnd', 'priority', 'assigneeName', 'assigneeUserId', 'assigneeDepartmentName'],
  issue: ['status', 'rootCause', 'priority', 'severity', 'dueDate', 'ownerName', 'ownerUserId', 'ownerDepartmentName'],
  risk: ['status', 'mitigationPlan', 'riskLevel', 'dueDate', 'ownerName', 'ownerUserId', 'ownerDepartmentName'],
  requirement: ['status', 'description', 'priority', 'targetVersion', 'ownerName'],
  review: ['note'],
};

function workActor(viewer: StandupViewer) {
  return { ...viewer, name: safeDisplayName(viewer.displayName ?? '') ?? '工作台成员', roles: [...viewer.roles] };
}

export async function quickUpdateStandupItem(source: Database, input: unknown, viewer: StandupViewer) {
  const db = scoped(source, viewer, 'ipd.write');
  const data = parse(quickInput, input);
  const { entityType: kind, projectId, lockVersion, comment, patch = {} } = data;
  const keys = Object.keys(patch);
  if (keys.some(k => !editable[kind].includes(k))) {
    throw new IpdOpsServiceError('INVALID_INPUT', 400, '不支持在早会修改该字段');
  }
  const actor = workActor(viewer);
  const id = Number(data.entityId);
  return runInTransaction(db, async transaction => {
    const row = await requireTarget(db, data, transaction, !keys.length);
    if (Number(row.lock_version ?? 1) !== lockVersion) {
      throw new IpdOpsServiceError('VERSION_CONFLICT', 409, '事项已变化，请刷新后重试');
    }
    const update = { ...patch, lockVersion };
    const now = Date.now();
    async function applyPatch() {
      switch (kind) {
        case 'task': return updateIpdTask(db, id, update, actor, now, true, transaction);
        case 'issue': {
          const { status, rootCause, ...fields } = patch;
          if (status === undefined) return updateIpdIssue(db, id, update, actor, transaction);
          const version = Object.keys(fields).length
            ? (await updateIpdIssue(db, id, { ...fields, lockVersion }, actor, transaction)).lockVersion : lockVersion;
          return transitionIpdIssue(db, id, { targetStatus: status, rootCause, lockVersion: version }, actor, transaction);
        }
        case 'risk': return updateIpdRisk(db, id, update, actor, now, transaction);
        case 'requirement': return updateIpdRequirement(db, id, update, actor, now, actor.roles, transaction);
        case 'review': {
          const role = actor.roles.find(r => canPlmAction('ipd.node.write', [r]));
          if (!role) throw new IpdOpsServiceError('FORBIDDEN_WRITE_ROLE', 403, '无权编辑评审节点');
          const note = parse(z.string().trim().max(500), patch.note);
          const result = await updateWorkflowNode(db, {
            projectId, nodeKey: row.node_key, expectedLockVersion: lockVersion, note,
          }, { userId: viewer.userId, role, roles: actor.roles, authorizedRoles: normalizeIpdDomainRoles(actor.roles) },
          role, transaction);
          return result.node;
        }
      }
    }
    const updated = keys.length ? await applyPatch() : undefined;
    let commentId;
    if (comment) {
      // Risks and requirements have no native comment thread. Keep them on the scoped project.
      const target = kind === 'review'
        ? { entityType: 'review_node', entityId: reviewNodeCommentId(projectId, row.node_key), body: comment }
        : kind === 'task' || kind === 'issue'
          ? { entityType: kind, entityId: String(id), body: comment }
          : { entityType: 'project', entityId: projectId, body: '【' + (kind === 'risk' ? '风险' : '需求') + '#' + id + '】' + comment };
      const result = await createComment(db, { ...target, projectId }, actor, { transaction });
      commentId = result.comment.id;
    }
    const result = { projectId, entityType: kind, entityId: String(id), lockVersion: updated?.lockVersion ?? lockVersion, commentId };
    await auditStandup(db, transaction, viewer, 'standup_quick_update', result);
    return result;
  });
}

const newAction = IpdTaskCreateSchema.pick({
  projectId: true, phase: true, title: true, description: true, priority: true, taskType: true,
  assigneeName: true, assigneeUserId: true, assigneeDepartmentName: true, plannedStart: true, plannedEnd: true,
}).extend({
  projectId: legacy.string().trim().min(1).max(80), isMustTalk: legacy.boolean().default(false),
}).strict();

export async function createStandupAction(source: Database, input: unknown, viewer: StandupViewer) {
  const db = scoped(source, viewer, 'ipd.write');
  const parsed = newAction.safeParse(input);
  if (!parsed.success) throw new IpdOpsServiceError('INVALID_INPUT', 400, '早会行动项参数无效');
  const { isMustTalk, ...task } = parsed.data;
  await projectScope(db)?.requireProject(task.projectId);
  return runInIpdOpsTransaction(db, 'rd_ipd_tasks:' + task.projectId, async transaction => {
    if (!transaction) throw new IpdOpsServiceError('TRANSACTION_UNAVAILABLE', 500, '无法创建早会行动项');
    const project = await db.getCollection('rd_projects')!.model.findOne({
      where: { work_item_id: task.projectId, deleted_at: null }, transaction, lock: true,
    });
    if (!project) throw new IpdOpsServiceError('PROJECT_NOT_FOUND', 404, '未找到研发项目');
    const now = Date.now();
    const created = await createIpdTask(db, task, workActor(viewer), now, { transaction });
    const result = { projectId: task.projectId, entityType: 'task' as const, entityId: String(created.id), isMustTalk };
    if (isMustTalk) await writeMark(db, transaction, viewer, result, shanghaiDay(now));
    await auditStandup(db, transaction, viewer, 'standup_action', result);
    return { ...result, lockVersion: created.lockVersion, title: created.title };
  });
}
