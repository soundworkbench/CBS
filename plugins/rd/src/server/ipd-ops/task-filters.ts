import type { Database } from '@nocobase/database';
import { z } from 'zod';
import type { IpdTaskListFilter, IpdTaskRecord } from '../../shared/ipd-ops/index';
import type { WorkbenchActor } from '../auth-helpers';
import { projectScope } from '../project-scope';
import { IpdOpsServiceError, toPlain } from './errors';

const productLinesSchema = z.array(z.string().trim().min(1).max(255)).max(100);

export function parseTaskProductLines(input: unknown): string[] | undefined {
  if (input === undefined || input === '') return undefined;
  let values = input;
  if (typeof input === 'string') {
    try {
      values = input.trimStart().startsWith('[') ? JSON.parse(input) : input.split(',');
    } catch {
      throw new IpdOpsServiceError('INVALID_TASK_PRODUCT_LINES', 400, '产品线筛选格式无效');
    }
  }
  const parsed = productLinesSchema.safeParse(values);
  if (!parsed.success) {
    throw new IpdOpsServiceError('INVALID_TASK_PRODUCT_LINES', 400, '产品线筛选值无效');
  }
  return [...new Set(parsed.data)];
}

// Both sides of this lookup use the request's project-scoped models. The native
// project collection stores its product line in line_name.
async function projectsForLines(db: Database, lines: string[], projectId: string) {
  if (projectId) await projectScope(db)?.requireProject(projectId);
  const model = db.getCollection('rd_projects')?.model;
  const ids = new Set<string>();
  if (!model) return ids;
  const attributes = ['work_item_id', 'line_name', 'product_line']
    .filter(key => !model.rawAttributes || Object.hasOwn(model.rawAttributes, key));
  const projects = await model.findAll({
    attributes, raw: true, ...(projectId && { where: { work_item_id: projectId } }),
  });
  for (const row of projects) {
    const project = toPlain(row);
    const id = String(project.work_item_id ?? '').trim();
    const line = String(project.product_line ?? project.line_name ?? '').trim();
    if (id && (!projectId || id === projectId) && lines.includes(line)) ids.add(id);
  }
  return ids;
}

export async function buildTaskFilter(db: Database, filter: IpdTaskListFilter, actor?: WorkbenchActor) {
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

  const where: Record<string, unknown> = {};
  const lineProjects = filter.productLines?.length
    ? await projectsForLines(db, filter.productLines, projectId) : undefined;
  if (lineProjects) where.project_id = [...lineProjects];
  else if (projectId) where.project_id = projectId;
  if (phase) where.phase = phase;
  if (taskType && taskType !== 'ALL') where.task_type = taskType;
  if (priority && priority !== 'ALL') where.priority = priority;
  if (status && status !== 'ALL') where.status = status;
  if (assigneeUserId) where.assignee_user_id = assigneeUserId;
  if (requirementId) where.requirement_id = requirementId;
  if (externalItemType) where.external_item_type = externalItemType;

  const matches = (task: IpdTaskRecord) => {
    if (lineProjects && !lineProjects.has(task.projectId)) return false;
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
  };
  return { where, matches };
}
