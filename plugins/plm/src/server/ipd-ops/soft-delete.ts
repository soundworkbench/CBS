import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { readEmployeeDirectory } from '../ipd/employee-directory-service';
import { guardNativeCreate } from '../meegle-writeback/item-edits';
import { IpdOpsServiceError, isAdminRoles, runInIpdOpsTransaction, toPlain } from './errors';
import { projectScope } from '../project-scope';
import { projectDeletionRole } from '../rbac-policy';
import { safeDisplayName } from '../pii-guard';
import { enqueueProjectRefresh } from '../rd-service';
import { projectBlockers } from './project-blockers';

type Row = Record<string, any>;
type Kind = 'task' | 'risk' | 'issue';
type Options = {
  actorId?: string;
  actorRoles?: readonly string[];
  expectedLockVersion?: number;
  cascade?: boolean;
};
const tables = { task: 'rd_ipd_tasks', risk: 'rd_ipd_risks', issue: 'rd_ipd_issues' };
const fail = (code: string, status: number, message: string): never => {
  throw new IpdOpsServiceError(code, status, message);
};
function external(): never {
  return fail('MEEGLE_RECORD_READONLY', 403, '外部同步记录禁止删除，请改用关闭或取消');
}
function conflict(): never {
  return fail('VERSION_CONFLICT', 409, '记录已变更，请刷新后重试');
}

/** Account of the project manager. Legacy names count only when they are unique in the directory. */
export async function projectManagerId(db: Database, project: Row, transaction?: unknown): Promise<string | null> {
  const managerId = project.project_manager_user_id ?? project.raw_json?.project_manager_user_id;
  if (managerId) return String(managerId);
  // Synced projects fall back lpdt_role_code to the creator when no manager role is set;
  // only trust name-based matching on positively confirmed native projects.
  if (project.source !== 'native' || project.data_source !== 'native') return null;
  // Legacy native project managers are stored as names. Never authorize a namesake or a role label.
  const name = String(project.lpdt_role_code ?? '').trim();
  if (!name || /^(PDT经理|项目经理|LPDT)$/i.test(name)) return null;
  const matches = (await readEmployeeDirectory(db, transaction)).entries.filter(p => p.name === name);
  return matches.length === 1 ? matches[0].userId ?? null : null;
}

async function manages(db: Database, projectId: string, actorId: string, transaction: unknown) {
  if (!projectId) return false;
  const project = toPlain(await db.getCollection('rd_projects')?.model.findOne({
    where: { work_item_id: projectId }, transaction, lock: true,
  }));
  if (!project.id || project.deleted_at) return false;
  return await projectManagerId(db, project, transaction) === actorId;
}

async function mark(db: Database, table: string, row: Row, actor: string, at: Date, transaction: unknown) {
  const version = Number(row.lock_version);
  const result = await db.getCollection(table)!.model.update({
    deleted_by_user_id: actor, deleted_at: at, lock_version: version + 1,
  }, { transaction, where: { id: row.id, lock_version: version } });
  if (Number(Array.isArray(result) ? result[0] : result) !== 1) conflict();
}

async function remove(db: Database, kind: Kind, id: number, opts: Options) {
  if (!Number.isSafeInteger(id) || id < 1) fail('INVALID_ID', 400, '记录 ID 无效');
  const model = db.getCollection(tables[kind])!.model;
  const pre = toPlain(await model.findOne({ where: { id } }));
  const key = tables[kind] + ':' + (kind === 'task' ? pre.project_id : id);
  return runInIpdOpsTransaction(db, key, async transaction => {
    const query = { transaction, lock: true };
    const target = toPlain(await model.findOne({ ...query, where: { id } }));
    if (!target.id || target.deleted_at) fail('NOT_FOUND', 404, '记录不存在或已删除');
    const rows = [target];
    const ids = new Set([id]);
    const admin = isAdminRoles(opts.actorRoles);
    const actor = opts.actorId;
    const at = new Date();
    let manager: boolean | undefined;
    for (const row of rows) {
      if (row.source_system !== 'native' || row.external_work_item_id || row.external_record_id ||
          row.external_table_key || row.synced_at) external();
      await guardNativeCreate(db, transaction, kind, String(row.id));
      if (row.project_id !== target.project_id || !actor || (!admin &&
        String(row.created_by_user_id ?? row.createdById ?? '') !== actor &&
        !(manager ??= await manages(db, row.project_id, actor, transaction)))) {
        throw new IpdOpsServiceError('FORBIDDEN', 403, '仅创建人、所属项目经理或系统管理员可删除');
      }
      if (row === target && opts.expectedLockVersion !== Number(row.lock_version)) conflict();
      if ((kind === 'task' && row.source_risk_id) || (kind === 'risk' && row.linked_task_id)) {
        fail('RISK_TASK_LINKED', 409, '已关联风险和处置任务，请改用关闭或取消');
      }
      if (kind === 'task') {
        const children = await model.findAll({ ...query, where: { parent_task_id: row.id } });
        for (const child of children.map(toPlain)) {
          if (child.deleted_at || ids.has(Number(child.id))) continue;
          if (!opts.cascade) fail('TASK_HAS_CHILDREN', 409, '请先处理子任务');
          if (!admin && !(manager ??= await manages(db, row.project_id, actor, transaction))) {
            fail('FORBIDDEN', 403, '仅所属项目经理或管理员可级联删除');
          }
          rows.push(child);
          ids.add(Number(child.id));
        }
      }
      if (kind === 'issue' && row.source_type === 'customer_complaint' && db.sequelize.getDialect?.() === 'postgres') {
        const [claims] = await db.sequelize.query('SELECT 1 FROM rd_complaint_claims WHERE issue_id=$1',
          { transaction, bind: [id] });
        if (claims.length) fail('WRITEBACK_PENDING', 409, '客诉正在同步，请稍后刷新');
      }
    }
    if (!transaction || !actor) throw new Error('Deletion requires an audited transaction');
    for (const row of rows) {
      await mark(db, tables[kind], row, actor, at, transaction);
      await db.getCollection('rd_workbox_audit_logs')!.model.create({
        action: 'ipd_' + kind + '_deleted', actor_user_id: actor, actor_name: '工作台成员',
        detail_json: { id: row.id, version: row.lock_version }, created_at: at,
      }, { transaction });
    }
    return [...ids];
  });
}

export async function deleteIpdTask(db: Database, id: number, options: Options = {}) {
  return { deletedIds: await remove(db, 'task', id, options) };
}
export async function deleteIpdRisk(db: Database, id: number, options: Options = {}) {
  await remove(db, 'risk', id, options);
  return { deletedId: id };
}
export async function deleteIpdIssue(db: Database, id: number, options: Options) {
  await remove(db, 'issue', id, options);
  return { deletedId: id };
}

const projectId = z.string().min(1).max(128);
const projectVersion = z.object({ projectId, lockVersion: z.number().int().positive().safe() }).strict();
const projectInput = projectVersion.extend({ confirmName: z.string().min(1).max(200) });
const batchInput = z.object({
  items: z.array(projectInput).min(1).max(20),
  confirmIds: z.array(projectId).min(1).max(20),
}).strict().refine(({ items, confirmIds }) => items.length === confirmIds.length &&
  new Set(items.map(item => item.projectId)).size === items.length &&
  items.every(item => confirmIds.includes(item.projectId)));

function projectActor(actor: Options) {
  const role = projectDeletionRole(actor.actorRoles ?? []);
  if (!actor.actorId || !role) throw new IpdOpsServiceError('FORBIDDEN', 403, '无项目删除或恢复权限');
  return { actorId: actor.actorId, role };
}

function includingDeleted(db: Database, table: string) {
  const model = db.getCollection(table)!.model;
  return (model.unscoped?.() ?? model) as typeof model;
}

export async function deleteIpdProject(db: Database, input: unknown, actor: Options) {
  const { actorId, role } = projectActor(actor);
  const parsed = projectInput.safeParse(input);
  if (!parsed.success) throw new IpdOpsServiceError('INVALID_PROJECT', 400, '请填写项目名称和版本');
  const { projectId, confirmName, lockVersion } = parsed.data;
  return runInIpdOpsTransaction(db, 'delete-project:' + projectId, async transaction => {
    if (!transaction) throw new Error('Deletion requires an audited transaction');
    const project = toPlain(await db.getCollection('rd_projects')!.model.findOne({
      where: { work_item_id: projectId }, transaction, lock: true,
    }));
    if (!project.id || project.deleted_at) fail('NOT_FOUND', 404, '项目不存在或已删除');
    const native = project.source === 'native' && project.data_source === 'native';
    const meegle = project.source === 'meegle' && ['live', 'seed'].includes(project.data_source);
    if (!native && !meegle) external();
    if (project.name !== confirmName) fail('NAME_MISMATCH', 400, '输入的项目名称与原名称不一致');
    if (Number(project.lock_version) !== lockVersion) conflict();
    const where = { project_work_item_id: projectId };
    const source = projectScope(db)?.source ?? db;
    const nodeModel = source.getCollection('rd_workflow_nodes')!.model;
    const nodes = (await nodeModel.findAll({ where, transaction, lock: true })).map(toPlain);
    const blockers = await projectBlockers(source, project, nodes, transaction);
    if (blockers.length) throw new IpdOpsServiceError('PROJECT_NOT_EMPTY', 409,
      '项目仍关联' + blockers.join('、') + '，无法删除', { blockers });
    // Legacy NULL is active, just as in unarchivedNodes(). Never stamp an existing archive.
    const hiddenNodeIds = nodes.filter(node => !node.archived && !node.deleted_at).map(node => node.id);
    const hiddenNodes = hiddenNodeIds.length;
    const at = new Date();
    await mark(db, 'rd_projects', project, actorId, at, transaction);
    await db.getCollection('rd_node_audit_logs')!.model.create({
      ...where, node_key: '__project__', action: 'project_deleted', actor_user_id: actorId,
      actor_role: role, source_channel: 'workbench', before_json: { lockVersion },
      after_json: { deletedAt: at.toISOString(), hiddenNodes, hiddenNodeIds },
    }, { transaction });
    if (hiddenNodes) {
      const [count] = await nodeModel.update({ archived: true, deleted_by_user_id: actorId, deleted_at: at },
        { where: { ...where, id: hiddenNodeIds }, transaction });
      if (count !== hiddenNodes) conflict();
    }
    return { projectId, hiddenNodes };
  });
}

export async function batchDeleteIpdProjects(db: Database, input: unknown, actor: Options) {
  projectActor(actor);
  const parsed = batchInput.safeParse(input);
  if (!parsed.success) throw new IpdOpsServiceError('INVALID_BATCH', 400, '请确认本批全部项目编号、名称和版本，单批最多 20 个');
  const deleted: { id: string; name: string; hiddenNodes: number }[] = [];
  const failed: { id: string; name: string; code: string; reason: string }[] = [];
  const visible = await projectScope(db)?.visible();
  for (const item of parsed.data.items) {
    const id = item.projectId;
    const name = item.confirmName;
    try {
      // A foreign ID must not invalidate results for other items in the batch.
      if (visible && !visible.codes.has(id)) fail('PROJECT_FORBIDDEN', 403, '无权访问该项目');
      const { hiddenNodes } = await deleteIpdProject(db, item, actor);
      deleted.push({ id, name, hiddenNodes });
    } catch (error) {
      const known = error instanceof IpdOpsServiceError;
      failed.push({ id, name, code: known ? error.code : 'DELETE_FAILED',
        reason: known ? error.message : '删除失败，请刷新后重试' });
    }
  }
  return { deleted, failed };
}

const pageNumber = z.union([z.number(), z.string().regex(/^[1-9]\d*$/).transform(Number)])
  .pipe(z.number().positive().int().safe());
const pagination = z.object({
  page: pageNumber.refine(value => value <= 1_000_000).default(1),
  pageSize: pageNumber.refine(value => value <= 100).default(20),
}).strict();
const binFields = ['id', 'work_item_id', 'name', 'source', 'line_name', 'stage', 'status', 'lock_version',
  'deleted_at', 'deleted_by_user_id'];

export async function listIpdProjectRecycleBin(db: Database, input: unknown, actor: Options) {
  projectActor(actor);
  const parsed = pagination.safeParse(input);
  if (!parsed.success) throw new IpdOpsServiceError('INVALID_PAGE', 400, '分页参数无效');
  const { page, pageSize } = parsed.data;
  const scope = projectScope(db);
  const source = scope?.source ?? db;
  const model = includingDeleted(source, 'rd_projects');
  const where = { deleted_at: { [Symbol.for('ne')]: null } };
  const order = [['deleted_at', 'DESC'], ['id', 'DESC']];
  const offset = (page - 1) * pageSize;
  let rows: Row[];
  let total: number;
  if (!scope && model.findAndCountAll) {
    const result = await model.findAndCountAll({ where, order, attributes: binFields, offset, limit: pageSize });
    rows = result.rows.map(toPlain);
    total = result.count;
  } else {
    const candidates = await model.findAll({ where, order });
    const visible = [];
    for (const row of candidates.map(toPlain)) {
      if (row.deleted_at && (!scope || await scope.allowsDeletedProject(row))) visible.push(row);
    }
    total = visible.length;
    rows = visible.slice(offset, offset + pageSize);
  }
  const ids = [...new Set(rows.map(row => String(row.deleted_by_user_id)).filter(id => /^[1-9]\d{0,18}$/.test(id)))];
  const users = ids.length ? await source.getCollection('users')?.model.findAll({
    where: { id: ids }, attributes: ['id', 'nickname'],
  }) : [];
  const names = new Map((users ?? []).map(toPlain).map(user => [String(user.id), safeDisplayName(user.nickname ?? '')]));
  return { page, pageSize, total, items: rows.map(row => ({
    ...Object.fromEntries(binFields.map(field => [field, row[field] ?? null])),
    deleted_by_nickname: names.get(String(row.deleted_by_user_id)) ?? null,
  })) };
}

export async function restoreIpdProject(db: Database, input: unknown, actor: Options) {
  const { actorId, role } = projectActor(actor);
  const parsed = projectVersion.safeParse(input);
  if (!parsed.success) throw new IpdOpsServiceError('INVALID_PROJECT', 400, '请提交项目编号和版本');
  const { projectId, lockVersion } = parsed.data;
  const scope = projectScope(db);
  const source = scope?.source ?? db;
  const refresh = await runInIpdOpsTransaction(source, 'delete-project:' + projectId, async transaction => {
    if (!transaction) throw new Error('Restore requires an audited transaction');
    const projects = includingDeleted(source, 'rd_projects');
    const project = toPlain(await projects.findOne({ where: { work_item_id: projectId }, transaction, lock: true }));
    if (!project.deleted_at || (scope && !await scope.allowsDeletedProject(project))) {
      fail('NOT_FOUND', 404, '回收站中无此项目');
    }
    if (Number(project.lock_version) !== lockVersion) conflict();
    const audit = source.getCollection('rd_node_audit_logs')!.model;
    const where = { project_work_item_id: projectId };
    const entry = toPlain(await audit.findOne({
      where: { ...where, node_key: '__project__', action: 'project_deleted' }, order: [['id', 'DESC']], transaction,
    }));
    // A legacy count alone cannot distinguish nodes archived before the deletion.
    const snapshot = entry.after_json;
    if (snapshot?.deletedAt !== new Date(project.deleted_at).toISOString() ||
        entry.before_json?.lockVersion !== lockVersion - 1) conflict();
    const ids = snapshot.hiddenNodeIds ?? [];
    const clear = { deleted_at: null, deleted_by_user_id: null };
    const [updated] = await projects.update({ ...clear, lock_version: lockVersion + 1 },
      { where: { id: project.id, lock_version: lockVersion }, transaction });
    if (updated !== 1) conflict();
    if (ids.length) {
      const [count] = await includingDeleted(source, 'rd_workflow_nodes').update({ ...clear, archived: false },
        { where: { ...where, id: ids, archived: true, deleted_by_user_id: project.deleted_by_user_id }, transaction });
      if (count !== ids.length) conflict();
    }
    await audit.create({
      ...where, node_key: '__project__', action: 'project_restored', actor_user_id: actorId,
      actor_role: role, source_channel: 'workbench', before_json: { lockVersion, deletionId: entry.id },
      after_json: { lockVersion: lockVersion + 1, restoredNodeIds: ids },
    }, { transaction });
    return project.source === 'meegle';
  });
  const result = { projectId, lockVersion: lockVersion + 1 };
  if (!refresh) return result;
  try {
    await enqueueProjectRefresh(source, projectId, actorId, Date.now(), true);
    return { ...result, refreshQueued: true };
  } catch {
    // The restore already committed. Do not report it as a failed write.
    return { ...result, refreshQueued: false };
  }
}
