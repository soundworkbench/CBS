import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { readEmployeeDirectory } from '../ipd/employee-directory-service';
import { guardNativeCreate } from '../meegle-writeback/item-edits';
import { IpdOpsServiceError, isAdminRoles, runInIpdOpsTransaction, toPlain } from './errors';
import { projectScope } from '../project-scope';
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

const projectInput = z.object({
  projectId: z.string().min(1).max(128), confirmName: z.string().min(1).max(160),
  lockVersion: z.number().int().positive(),
}).strict();

export async function deleteIpdProject(db: Database, input: unknown, actor: Options) {
  const role = actor.actorRoles?.find(r => isAdminRoles([r]));
  const actorId = actor.actorId;
  if (!actorId || !role) throw new IpdOpsServiceError('FORBIDDEN', 403, '仅系统管理员可删除项目');
  const parsed = projectInput.safeParse(input);
  if (!parsed.success) throw new IpdOpsServiceError('INVALID_PROJECT', 400, '请填写项目名称和版本');
  const { projectId, confirmName, lockVersion } = parsed.data;
  return runInIpdOpsTransaction(db, 'delete-project:' + projectId, async transaction => {
    if (!transaction) throw new Error('Deletion requires an audited transaction');
    const project = toPlain(await db.getCollection('rd_projects')!.model.findOne({
      where: { work_item_id: projectId }, transaction, lock: true,
    }));
    if (!project.id || project.deleted_at) fail('NOT_FOUND', 404, '项目不存在或已删除');
    if (project.source !== 'native' || project.data_source !== 'native') external();
    if (project.name !== confirmName) fail('NAME_MISMATCH', 400, '输入的项目名称与原名称不一致');
    if (Number(project.lock_version) !== lockVersion) conflict();
    const where = { project_work_item_id: projectId };
    const source = projectScope(db)?.source ?? db;
    const nodes = (await source.getCollection('rd_workflow_nodes')!.model
      .findAll({ where, transaction, lock: true })).map(toPlain);
    const blockers = await projectBlockers(source, project, nodes, transaction);
    if (blockers.length) throw new IpdOpsServiceError('PROJECT_NOT_EMPTY', 409,
      '项目仍关联' + blockers.join('、') + '，无法删除', { blockers });
    const at = new Date();
    await mark(db, 'rd_projects', project, actorId, at, transaction);
    if (nodes.length) await db.getCollection('rd_workflow_nodes')!.model.update({
      archived: true, deleted_by_user_id: actorId, deleted_at: at,
    }, { where, transaction });
    await db.getCollection('rd_node_audit_logs')!.model.create({
      ...where, node_key: '__project__', action: 'project_deleted', actor_user_id: actorId,
      actor_role: role, source_channel: 'workbench', before_json: { lockVersion },
      after_json: { deletedAt: at.toISOString(), hiddenNodes: nodes.length },
    }, { transaction });
    return { projectId, hiddenNodes: nodes.length };
  });
}
