import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  IPD_ISSUE_PRIORITIES, IPD_ISSUE_SEVERITIES, IPD_TASK_PRIORITIES, isValidCalendarDate,
} from '../../shared/ipd-ops/types';
import { IPD_RISK_LEVELS } from '../../shared/ipd-ops/wave2a';
import type { IpdDeriveResult, IpdLinkEntityType } from '../../shared/ipd-ops/links';
import { mergeLocalEditedFields } from '../../shared/local-edit-fields';
import type { WorkbenchActor } from '../auth-helpers';
import { guardNativeCreate } from '../meegle-writeback/item-edits';
import { projectScope } from '../project-scope';
import { ENTITY_LINKS } from './entity-link-schema';
import { isClosedStatus, linkTables } from './entity-links';
import { IpdOpsServiceError, runInIpdOpsTransaction, toPlain } from './errors';
import { createIpdIssue, mapIssueRow } from './issues-service';
import { resolvePerson } from './responsible-person';
import { createIpdRisk, mapRiskRow } from './risks-service';
import { createIpdTask, mapTaskRow } from './tasks-service';
import { recordWorkItem } from './work-item-history';

type Row = Record<string, any>;
type Route = 'task:issue' | 'risk:issue' | 'issue:risk' | 'issue:task' | 'risk:task';
type Assignee = { assigneeUserId?: string | null; assigneeName?: string; assigneeDepartmentName?: string };

const positive = z.number().int().positive().safe();
const day = z.string().refine(isValidCalendarDate).nullable().optional();
const base = z.object({
  id: positive, lockVersion: positive,
  projectId: z.string().trim().min(1).max(120).optional(),
  title: z.string().trim().min(1).max(240).optional(),
  description: z.string().trim().max(4000).optional(),
  stageName: z.string().trim().min(1).max(64).optional(),
  assigneeUserId: z.string().trim().max(64).nullable().optional(),
  assigneeName: z.string().trim().max(80).optional(),
  assigneeDepartmentName: z.string().trim().min(1).max(80).optional(),
});
const schemas = {
  issue: base.extend({
    severity: z.enum(IPD_ISSUE_SEVERITIES).optional(), priority: z.enum(IPD_ISSUE_PRIORITIES).optional(),
    // Complaints are registered through their own 8D workflow.
    sourceType: z.string().max(32).refine(type => type !== 'customer_complaint').optional(),
    productCode: z.string().trim().max(80).optional(),
  }).strict(),
  risk: base.extend({
    riskLevel: z.enum(IPD_RISK_LEVELS).optional(), mitigationPlan: z.string().trim().max(4000).optional(), dueDate: day,
  }).strict(),
  task: base.extend({
    priority: z.enum(IPD_TASK_PRIORITIES).optional(), taskType: z.string().max(32).optional(),
    plannedStart: day, plannedEnd: day,
  }).strict(),
};

const markedStatus: Partial<Record<Route, string>> = { 'task:issue': 'blocked', 'risk:issue': 'triggered' };
const wording: Record<Route, { title: (title: string) => string; from: string; note: string }> = {
  'task:issue': { title: t => `${t}受阻引发问题`, from: '衍生自研发任务', note: '当前任务进度受阻，需定位根因并整改闭环。' },
  'risk:issue': { title: t => `${t}已实际发生`, from: '由项目风险触发', note: '需制定应急处置与根因修复方案。' },
  'issue:risk': { title: t => `${t}可能扩散或复发`, from: '衍生自问题缺陷', note: '评估扩散、复发或整改措施的影响，纳入风险跟踪。' },
  'issue:task': { title: t => `落实应对措施：${t}`, from: '衍生自问题缺陷', note: '用于落实整改措施并反馈进度。' },
  'risk:task': { title: t => `落实应对措施：${t}`, from: '衍生自项目风险', note: '用于落实缓解措施并反馈进度。' },
};
const riskBySeverity: Row = { S0: 'high', S1: 'high', S2: 'medium', S3: 'low' };
const severityByRisk: Row = { high: 'S1', medium: 'S2', low: 'S3' };
const versionConflict = () => new IpdOpsServiceError('VERSION_CONFLICT', 409, '原单已更新，请刷新后重试');

function sourceFacts(type: IpdLinkEntityType, row: Row) {
  const prefix = type === 'task' ? 'assignee' : 'owner';
  const person = {
    userId: row[prefix + '_user_id'] as string | null, name: row[prefix + '_name'] as string,
    department: row[prefix + '_department_name'] as string | null,
  };
  const detail = type !== 'issue' ? row.description
    // Complaint narratives may identify a customer. Only the reference is copied.
    : row.source_type === 'customer_complaint' ? '' : row.repro_steps;
  const stage = type === 'task' ? row.phase : type === 'risk' ? row.verification_node : row.stage_name;
  return {
    person, detail: String(detail ?? '').trim(), stage: String(stage ?? '').trim(),
    code: String(row[type + '_code'] ?? ''), title: String(row.title ?? ''),
  };
}

// An upstream name can be missing from the directory. The inherited default must not block
// the derivation, so it falls back to the operator. An explicit choice is validated on create.
async function assigneeFor(db: Database, transaction: unknown, data: Assignee, actor: WorkbenchActor,
  { userId, name, department }: ReturnType<typeof sourceFacts>['person']): Promise<Assignee> {
  const { assigneeUserId, assigneeName, assigneeDepartmentName } = data;
  if (assigneeName !== undefined || assigneeUserId !== undefined || assigneeDepartmentName) {
    return { assigneeUserId, assigneeName, assigneeDepartmentName };
  }
  if (!userId && !name) return {};
  try {
    const person = userId ? await resolvePerson(db, transaction, undefined, String(userId), actor)
      : await resolvePerson(db, transaction, name, null, actor, department ?? undefined);
    return { assigneeUserId: person.userId, assigneeName: person.name, assigneeDepartmentName: person.departmentName };
  } catch (error) {
    if (error instanceof IpdOpsServiceError && error.code === 'INVALID_RESPONSIBLE_PERSON') return {};
    throw error;
  }
}

interface Draft {
  projectId: string;
  title: string;
  description: string;
  stage: string;
  assignee: Assignee;
}

async function createTarget(db: Database, transaction: unknown, actor: WorkbenchActor, now: number,
  source: { type: IpdLinkEntityType; row: Row }, target: IpdLinkEntityType, data: Row, draft: Draft) {
  const { projectId, title, description, stage, assignee } = draft;
  const { row } = source;
  const owner = {
    ownerUserId: assignee.assigneeUserId, ownerName: assignee.assigneeName,
    ownerDepartmentName: assignee.assigneeDepartmentName,
  };
  if (target === 'issue') {
    return createIpdIssue(db, {
      projectId, title, reproSteps: description, ...owner, ...(stage && { stageName: stage }),
      severity: data.severity ?? (source.type === 'risk' ? severityByRisk[row.risk_level] : undefined),
      priority: data.priority ?? (source.type === 'task' && row.priority ? row.priority : undefined),
      productCode: data.productCode, sourceType: data.sourceType,
    }, actor, now, transaction, true);
  }
  if (target === 'risk') {
    // Verification nodes accept identifiers only. Drop an inherited label that is not one.
    const node = data.stageName || /^[\p{L}\p{N}_.-]+$/u.test(stage) ? stage : '';
    return createIpdRisk(db, {
      projectId, title, description, ...owner, ...(node && { verificationNode: node }),
      riskLevel: data.riskLevel ?? riskBySeverity[row.severity],
      mitigationPlan: data.mitigationPlan, dueDate: data.dueDate,
    }, actor, now, transaction, true);
  }
  const inheritedDue = isValidCalendarDate(String(row.due_date ?? '')) ? row.due_date : undefined;
  const priority = source.type === 'issue' && row.priority ? (row.priority === 'P3' ? 'P2' : row.priority) : undefined;
  return createIpdTask(db, {
    projectId, title, description, ...assignee, ...(stage && { phase: stage }), taskType: data.taskType,
    priority: data.priority ?? priority, plannedStart: data.plannedStart,
    plannedEnd: data.plannedEnd === undefined ? inheritedDue : data.plannedEnd,
  }, actor, now, { transaction });
}

function mapSource(type: IpdLinkEntityType, row: Row) {
  return type === 'task' ? mapTaskRow(row) : type === 'risk' ? mapRiskRow(row) : mapIssueRow(row);
}

async function derive(db: Database, transaction: unknown, sourceType: IpdLinkEntityType, target: IpdLinkEntityType,
  data: Row, actor: WorkbenchActor & { userId: string }) {
  if (!transaction) throw new Error('Derivation requires a transaction');
  const route = `${sourceType}:${target}` as Route;
  const { id, lockVersion } = data;
  const model = db.getCollection(linkTables[sourceType])!.model;
  const row = toPlain(await model.findOne({ where: { id }, transaction, lock: true }));
  if (!row.id || row.deleted_at) throw new IpdOpsServiceError('NOT_FOUND', 404, '原单不存在或已删除');
  const projectId = String(row.project_id ?? '');
  if (!projectId) throw new IpdOpsServiceError('PROJECT_NOT_FOUND', 409, '请先关联有效项目');
  // A direct assignee can read a task without belonging to its project. Deriving needs membership.
  await projectScope(db)?.requireProject(projectId);
  if (data.projectId && data.projectId !== projectId) {
    throw new IpdOpsServiceError('CROSS_PROJECT_FORBIDDEN', 403, '禁止跨项目派生');
  }
  const project = toPlain(await db.getCollection('rd_projects')!.model.findOne({
    where: { work_item_id: projectId }, transaction, attributes: ['work_item_id', 'deleted_at', 'stage'],
  }));
  if (!project.work_item_id || project.deleted_at) {
    throw new IpdOpsServiceError('PROJECT_NOT_FOUND', 409, '请先关联有效项目');
  }
  if (Number(row.lock_version ?? 1) !== lockVersion) throw versionConflict();
  const status = markedStatus[route];
  if (status && isClosedStatus(sourceType, row.status)) {
    throw new IpdOpsServiceError('SOURCE_CLOSED', 409, '原单已关闭，请重新打开后再派生问题');
  }

  const now = new Date();
  const facts = sourceFacts(sourceType, row);
  const text = wording[route];
  const summary = `${text.from} ${facts.code}（${facts.title}）。${text.note}`;
  const created = await createTarget(db, transaction, actor, now.getTime(), { type: sourceType, row }, target, data, {
    projectId,
    title: data.title ?? text.title(facts.title.slice(0, 200)),
    description: data.description ?? [summary, facts.detail].filter(Boolean).join('\n\n').slice(0, 4000),
    stage: data.stageName ?? (facts.stage || String(project.stage ?? '').trim()).slice(0, 64),
    assignee: await assigneeFor(db, transaction, data, actor, facts.person),
  });

  // Every derivation advances the source version, so a double submit conflicts instead of creating twice.
  const patch: Row = { lock_version: lockVersion + 1, ...(sourceType === 'risk' && { updated_at: now }) };
  if (status) {
    patch.status = status;
    if (sourceType === 'task') patch.actual_end = null;
    if (row.source_system === 'meegle') {
      // Protect the mark from the next import even if upstream already had this status. Nothing goes outbound.
      patch.local_edited_fields = mergeLocalEditedFields(row.local_edited_fields, ['status']);
      patch.local_edited_at = now;
      patch.local_edited_by = actor.userId;
    }
  }
  if (row.source_system !== 'meegle') await guardNativeCreate(db, transaction, sourceType, String(id));
  const result = await model.update(patch, { where: { id, lock_version: lockVersion }, transaction });
  if (Number(Array.isArray(result) ? result[0] : result) !== 1) throw versionConflict();
  await recordWorkItem(db, transaction, sourceType, actor, row, { ...row, ...patch });

  const link = toPlain(await db.getCollection(ENTITY_LINKS)!.model.create({
    source_type: sourceType, source_id: id, target_type: target, target_id: created.id,
    relation_type: 'derived', created_by: actor.userId, created_at: now,
  }, { transaction }));
  await db.getCollection('rd_workbox_audit_logs')!.model.create({
    action: 'ipd_item_derived', actor_user_id: actor.userId, actor_name: '工作台成员',
    detail_json: { sourceType, sourceId: id, targetType: target, targetId: created.id, projectId, lockVersion },
    created_at: now,
  }, { transaction });
  return {
    linkId: Number(link.id), relationType: 'derived' as const,
    sourceType, source: mapSource(sourceType, { ...row, ...patch }), targetType: target, target: created,
  };
}

export async function deriveWorkItem<S extends IpdLinkEntityType, T extends IpdLinkEntityType>(
  db: Database, sourceType: S, target: T, input: unknown, actor: WorkbenchActor,
): Promise<IpdDeriveResult<S, T>> {
  const { userId } = actor;
  if (!userId) throw new IpdOpsServiceError('FORBIDDEN_WRITE_ROLE', 403, '无法核验操作人');
  if (!Object.hasOwn(wording, `${sourceType}:${target}`)) {
    throw new IpdOpsServiceError('INVALID_DERIVATION', 400, '不支持此派生方向');
  }
  const parsed = schemas[target].safeParse(input);
  if (!parsed.success) {
    throw new IpdOpsServiceError('INVALID_DERIVATION', 400, '派生参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  // Same lock as the ordinary issue and risk creation, which allocates the business number.
  const key = target === 'task' ? 'rd_ipd_tasks:derive' : linkTables[target] + ':create';
  for (let attempt = 0; ; attempt++) {
    try {
      return await runInIpdOpsTransaction(db, key, transaction =>
        derive(db, transaction, sourceType, target, parsed.data, { ...actor, userId })) as IpdDeriveResult<S, T>;
    } catch (error) {
      // A number conflict aborts the PostgreSQL transaction. Only a fresh one can retry.
      const conflict = error instanceof IpdOpsServiceError && /^DUPLICATE_(TASK|ISSUE|RISK)_CODE$/.test(error.code);
      if (!conflict || attempt >= 2) throw error;
    }
  }
}
