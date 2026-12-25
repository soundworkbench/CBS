import type { Database } from '@nocobase/database';
import { userId } from '../../../../workbench-shell/src/shared/notifications';
import { personName } from '../../shared/ipd-ops/person';
import type { IpdTaskRecord } from '../../shared/ipd-ops/index';
import { readSelectableDirectory } from '../ipd/employee-directory-service';
import type { NotificationApp } from '../ipd/formal-review-materials';
import { toPlainRow } from '../ipd/ipd-error';
import { recordAssignmentSkip, sendAssignmentNotice } from '../ipd-ops/work-item-notices';
import { participatesInProject, projectScope } from '../project-scope';
import { hasMcpReadRole, isUserRecordDisabled } from './auth-guard';
import { McpServiceError, type McpAuthenticatedContext } from './types';

interface Person { name: string; userId: string | null; departmentName?: string }
interface Selection { userId?: string; name?: string }

const statusFields = ['status', 'disabled', 'is_disabled', 'active', 'is_active'];

// Uses the directory that task assignment validates against, minus disabled accounts.
async function activePeople(db: Database): Promise<Person[]> {
  const { entries } = await readSelectableDirectory(db);
  const model = db.getCollection('users')?.model;
  const known = model?.rawAttributes;
  // Contact columns never leave the database.
  const attributes = ['id', ...statusFields.filter(field => !known || field in known)];
  const rows: unknown[] = model ? await model.findAll({ attributes }) : [];
  const active = new Set(rows.map(toPlainRow).filter(row => !isUserRecordDisabled(row)).map(row => String(row.id)));
  return entries.filter(person => personName(person.name) && (!person.userId || active.has(person.userId)));
}

async function rolesByUser(db: Database) {
  const model = db.getCollection('rolesUsers')?.model;
  if (!model) return null;
  const rows: unknown[] = await model.findAll({});
  const roles = new Map<string, string[]>();
  for (const row of rows.map(toPlainRow)) {
    const id = String(row.userId ?? row.user_id ?? '');
    const role = String(row.roleName ?? row.role_name ?? '').trim();
    if (id && role) roles.set(id, [...(roles.get(id) ?? []), role]);
  }
  return roles;
}

async function projectFilter(db: Database, projectId: string) {
  await projectScope(db)?.requireProject(projectId);
  const project = toPlainRow(await db.getCollection('rd_projects')?.model.findOne({ where: { work_item_id: projectId } }));
  if (!project.work_item_id || project.deleted_at) throw new McpServiceError('PROJECT_NOT_FOUND', 404, '项目不存在');
  const rows: unknown[] = await db.getCollection('rd_ipd_project_team_members')?.model
    .findAll({ where: { project_id: projectId } }) ?? [];
  const team = new Set(rows.map(row => String(toPlainRow(row).user_id ?? '')));
  return (id: string, displayName: string, roles: string[]) =>
    team.has(id) || participatesInProject(project, { userId: id, displayName, roles });
}

export async function listMembers(db: Database, filter: { keyword?: string; projectId?: string; limit: number }) {
  const inProject = filter.projectId ? await projectFilter(db, filter.projectId) : undefined;
  const [people, grants] = await Promise.all([activePeople(db), rolesByUser(db)]);
  const keyword = filter.keyword?.toLowerCase() ?? '';
  const items = people.flatMap(({ userId: id, name, departmentName }) => {
    const roles = (id && grants?.get(id)) || [];
    if (!id || !name.toLowerCase().includes(keyword) || (grants && !hasMcpReadRole(roles))) return [];
    if (inProject && !inProject(id, name, roles)) return [];
    return [{ userId: id, displayName: name, department: departmentName ?? '', roles }];
  }).sort((a, b) => a.displayName.localeCompare(b.displayName, 'zh-CN') || a.userId.localeCompare(b.userId));
  return { total: items.length, items: items.slice(0, filter.limit) };
}

function invalid(code: string, message: string): never {
  throw new McpServiceError(code, 400, message);
}

export function parseTaskAssignment(args: Record<string, unknown>) {
  const { assigneeUserId, assigneeName, notifyAssignee = true, ...payload } = args;
  if (typeof notifyAssignee !== 'boolean') return invalid('INVALID_ASSIGNEE', 'notifyAssignee 须为布尔值');
  let selection: Selection | undefined;
  if (assigneeUserId !== undefined || assigneeName !== undefined) {
    const id = assigneeUserId === undefined ? undefined : userId.safeParse(assigneeUserId);
    if (id && !id.success) return invalid('INVALID_ASSIGNEE', 'assigneeUserId 须为数字用户 ID');
    const name = typeof assigneeName === 'string' ? assigneeName.trim() : undefined;
    if (assigneeName !== undefined && !name) return invalid('INVALID_ASSIGNEE', 'assigneeName 须为非空姓名');
    selection = { userId: id?.data, name };
  }
  return { payload, selection, notify: notifyAssignee };
}

export async function resolveTaskAssignee(db: Database, { userId: id, name }: Selection,
  creator?: Pick<McpAuthenticatedContext, 'userId' | 'displayName'>) {
  // Choosing yourself is the same as omitting the assignee on creation.
  if (creator && id === creator.userId && (!name || name === creator.displayName)) return {};
  const matches = (await activePeople(db)).filter(person => (id ? person.userId === id : person.name === name));
  if (matches.length > 1) return invalid('ASSIGNEE_AMBIGUOUS', '存在多名同名成员，请改传 assigneeUserId 指定执行人');
  const [match] = matches;
  if (!match) return invalid('ASSIGNEE_NOT_FOUND', '未找到该启用成员，请用 ipd_member_directory_list 查询后重试');
  if (name && match.name !== name) return invalid('ASSIGNEE_MISMATCH', 'assigneeUserId 与 assigneeName 不是同一成员');
  return match.userId ? { assigneeUserId: match.userId }
    : { assigneeName: match.name, assigneeDepartmentName: match.departmentName };
}

// The task is already committed. Delivery runs in the background so a slow channel cannot time out the tool.
export function notifyTaskAssignee(db: Database, app: NotificationApp | undefined, task: IpdTaskRecord, actorId: string) {
  const recipientUserId = task.assigneeUserId;
  if (recipientUserId === actorId) return;
  const rows = [{ id: task.id, lock_version: task.lockVersion }];
  if (!recipientUserId || !app?.resourceManager) {
    void recordAssignmentSkip(db, 'task', rows, recipientUserId ? 'channel_unavailable' : 'missing_recipient_user_id')
      .catch(() => console.warn('任务指派提醒回执记录失败'));
    return;
  }
  void sendAssignmentNotice(db, app, 'task', rows, {
    channel: 'feishu', domain: 'rd', eventType: 'status_change', objectId: String(task.id), recipientUserId,
    dedupeKey: ['rd:task:assign', task.id, task.lockVersion, recipientUserId].join(':'),
    title: '研发任务指派提醒', summary: '有研发任务指派给你，请登录工作台查看。', actionUrl: '/plm/ipd/tasks',
  }).catch(() => console.warn('任务指派提醒发送失败'));
}
