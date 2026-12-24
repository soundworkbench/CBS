import type { Database } from '@nocobase/database';
import type { IpdLinkEntityType } from '../../shared/ipd-ops/links';
import type {
  TaskProgressExtras, WorkItemChange, WorkItemDocLink, WorkItemHistoryEntry, WorkItemHistoryResponse,
  WorkItemHistoryType,
} from '../../shared/ipd-ops/collaboration';
import { parseJsonArray, parseJsonObject } from '../ipd/ipd-error';
import { safeDisplayName } from '../pii-guard';
import { projectScope } from '../project-scope';
import { requireEntity } from './entity-links';
import { toIso, toPlain } from './errors';

type Row = Record<string, any>;
type Actor = { userId?: string | null; name: string; role?: string; sourceChannel?: 'workbench' | 'mcp' };

// History shares the append-only project audit log. The key keeps it apart from workflow nodes.
const historyKey = (type: IpdLinkEntityType, id: unknown) => `work_item:${type}:${id}`;
const actionPrefix = 'work_item_';
const SUMMARY_LENGTH = 200;

const content: Record<IpdLinkEntityType, Record<string, string>> = {
  task: {
    title: '标题', description: '描述', progress: '进展', phase: '阶段', task_type: '类型', priority: '优先级',
    owner_role: '责任角色', planned_start: '计划开始', planned_end: '计划完成', actual_end: '实际完成',
    estimated_hours: '预估工时', logged_hours: '已用工时', project_id: '所属项目', parent_task_id: '父任务',
    requirement_id: '关联需求',
  },
  risk: {
    title: '标题', description: '描述', risk_type: '类型', risk_level: '等级', probability: '发生概率', impact: '影响程度',
    mitigation_plan: '应对措施', owner_role: '责任角色', verification_node: '验证节点', due_date: '截止日期',
    project_id: '所属项目', linked_task_code: '处置任务',
  },
  issue: {
    title: '标题', repro_steps: '现象描述', root_cause: '根因分析', source_type: '来源', severity: '严重等级',
    priority: '优先级', product_code: '关联产品', due_date: '截止日期', project_id: '所属项目',
    linked_ecr_no: '关联变更单', doc_links: '文档链接', attachment_ids: '附件',
  },
};

export const docLinksOf = (value: unknown): WorkItemDocLink[] =>
  parseJsonArray<WorkItemDocLink>(value).map(({ title, url }) => ({ title, url }));
export const attachmentIdsOf = (value: unknown) => parseJsonArray<string>(value).map(String);

function text(field: string, value: unknown): string {
  if (field === 'doc_links') return docLinksOf(value).map(link => link.title + ' ' + link.url).join('\n');
  if (field === 'attachment_ids') return attachmentIdsOf(value).join('\n');
  return value === null || value === undefined ? '' : String(value);
}

function summary(value: string) {
  if (!value) return null;
  return value.length > SUMMARY_LENGTH ? value.slice(0, SUMMARY_LENGTH) + '…' : value;
}

function change(field: string, label: string, before: Row, after: Row): WorkItemChange[] {
  const from = text(field, before[field]);
  const to = text(field, after[field]);
  return from === to ? [] : [{ field, label, before: summary(from), after: summary(to) }];
}

function assigneeChange(type: IpdLinkEntityType, before: Row, after: Row): WorkItemChange[] {
  const prefix = type === 'task' ? 'assignee' : 'owner';
  const name = prefix + '_name';
  // Namesakes differ only by account or department.
  const same = [name, prefix + '_user_id', prefix + '_department_name']
    .every(field => text(field, before[field]) === text(field, after[field]));
  return same ? [] : [{
    field: name, label: type === 'task' ? '执行人' : '负责人',
    before: summary(text(name, before[name])), after: summary(text(name, after[name])),
  }];
}

/**
 * Appends one immutable entry per kind of change, in the caller's transaction.
 * A record without `before` is new.
 */
export async function recordWorkItem(db: Database, transaction: unknown, type: IpdLinkEntityType, actor: Actor,
  before: Row | undefined, after: Row, extras: TaskProgressExtras = {}) {
  // The preceding business write passed the project scope. A risk may have no project at all.
  const model = (projectScope(db)?.source ?? db).getCollection('rd_node_audit_logs')?.model;
  if (!model) return;
  const { docLinks = [], attachmentIds = [] } = extras;
  const progress = type === 'task' ? text('progress', after.progress) : '';
  const entries: { type: WorkItemHistoryType; changes: WorkItemChange[]; extra?: TaskProgressExtras & { progress: string } }[] = [];
  if (before) {
    entries.push({ type: 'status', changes: change('status', '状态', before, after) });
    entries.push({ type: 'assignee', changes: assigneeChange(type, before, after) });
    entries.push({ type: 'content', changes: Object.entries(content[type])
      // New progress has its own entry. Only clearing it is a content change.
      .filter(([field]) => field !== 'progress' || !progress)
      .flatMap(([field, label]) => change(field, label, before, after)) });
  } else {
    entries.push({ type: 'created', changes: [] });
  }
  if (progress && (progress !== text('progress', before?.progress) || docLinks.length || attachmentIds.length)) {
    entries.push({ type: 'progress', changes: [], extra: { progress, docLinks, attachmentIds } });
  }

  const at = new Date().toISOString();
  for (const { type: kind, changes, extra } of entries) {
    if (!changes.length && kind !== 'created' && kind !== 'progress') continue;
    await model.create({
      project_work_item_id: String(after.project_id ?? ''), node_key: historyKey(type, after.id),
      action: actionPrefix + kind, actor_user_id: actor.userId || null, actor_role: actor.role || '工作台成员',
      source_channel: actor.sourceChannel ?? 'workbench',
      before_json: before ? Object.fromEntries(changes.map(item => [item.field, item.before])) : null,
      after_json: {
        at, lockVersion: Number(after.lock_version ?? 1), actorName: safeDisplayName(actor.name) ?? '工作台成员',
        changes, ...extra,
      },
    }, transaction ? { transaction } : {});
  }
}

function entryOf(row: Row): WorkItemHistoryEntry {
  const detail: Row = parseJsonObject<Row>(row.after_json) ?? {};
  return {
    id: Number(row.id), type: String(row.action).slice(actionPrefix.length) as WorkItemHistoryType,
    actorUserId: row.actor_user_id ? String(row.actor_user_id) : null,
    actorName: String(detail.actorName ?? '工作台成员'), lockVersion: Number(detail.lockVersion ?? 1),
    changes: detail.changes ?? [], ...(detail.progress && { progress: String(detail.progress) }),
    docLinks: docLinksOf(detail.docLinks), attachmentIds: attachmentIdsOf(detail.attachmentIds),
    createdAt: toIso(detail.at ?? row.createdAt),
  };
}

/** Newest first. The scoped lookup rejects a record outside the viewer's projects with 403. */
export async function getWorkItemHistory(db: Database, type: IpdLinkEntityType, id: number,
  { limit = 50, offset = 0 }: { limit?: number; offset?: number } = {}): Promise<WorkItemHistoryResponse> {
  await requireEntity(db, type, id);
  const model = (projectScope(db)?.source ?? db).getCollection('rd_node_audit_logs')?.model;
  const rows: Row[] = model ? (await model.findAll({
    where: { node_key: historyKey(type, id) }, order: [['id', 'DESC']], limit: limit + 1, offset,
  })).map(toPlain) : [];
  rows.sort((a, b) => Number(b.id) - Number(a.id));
  return { entityType: type, entityId: id, items: rows.slice(0, limit).map(entryOf), hasMore: rows.length > limit };
}
