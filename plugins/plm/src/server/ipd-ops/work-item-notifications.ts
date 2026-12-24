import type { Database } from '@nocobase/database';
import { serverNotifications, userId, type NotificationInput } from '../../../../workbench-shell/src/shared/notifications';
import type { IpdLinkEntityType } from '../../shared/ipd-ops/links';
import { isValidCalendarDate } from '../../shared/ipd-ops/types';
import type { WorkbenchActor } from '../auth-helpers';
import { sanitizeEmployeeDisplayName } from '../ipd/employee-directory-service';
import { shanghaiDay } from '../project-release';
import { projectScope } from '../project-scope';
import { plmConstraints } from '../rbac-policy';
import { isClosedStatus, linkTables } from './entity-links';
import { runInIpdOpsTransaction, toPlain } from './errors';
import { temporarilyClosed } from './issue-list';
import { resolvePerson } from './responsible-person';

type App = Parameters<typeof serverNotifications>[0];
type Row = Record<string, any>;
const apps = new WeakMap<Database, App>();
const labels = { task: '研发任务', risk: '项目风险', issue: '问题缺陷' };

export const hasWorkItemNotifications = (db: Database) => apps.has(projectScope(db)?.source ?? db);

export function bindWorkItemNotifications(db: Database, app: App) {
  apps.set(db, app);
  return () => apps.delete(db);
}

function recipient(value: unknown) {
  const id = userId.safeParse(value);
  return id.success ? id.data : undefined;
}

async function notify(app: App, message: Omit<NotificationInput, 'domain' | 'channel'>) {
  try {
    const receipt = await serverNotifications(app).send({ ...message, domain: 'rd', channel: 'feishu' });
    if (receipt.status === 'sent' || receipt.status === 'queued') return true;
  } catch { /* Keep transport errors and message bodies out of logs. */ }
  console.warn('[ipd] 飞书通知未送达', message.objectId);
  return false;
}

function description(kind: IpdLinkEntityType, row: Row) {
  const code = row[kind + '_code'] || '#' + row.id;
  return [row.project_id || '未关联项目', code, row.source_type === 'customer_complaint' ? '客诉' : row.title].join(' · ');
}

export function assignmentNotice(db: Database, transaction: unknown, kind: IpdLinkEntityType,
  old: Row | null, row: Row, actor: WorkbenchActor) {
  const source = projectScope(db)?.source ?? db;
  const app = apps.get(source);
  const field = kind === 'task' ? 'assignee_user_id' : 'owner_user_id';
  const id = recipient(row[field]);
  if (!app || !id || id === actor.userId || id === String(old?.[field]) || row.deleted_at) return;
  const objectId = 'ipd:' + kind + ':' + row.id;
  const send = async () => {
    try {
      const current = toPlain(await source.getCollection(linkTables[kind])!.model.findOne({
        where: { id: row.id }, attributes: [field, 'project_id', 'deleted_at'],
      }));
      if (current.deleted_at || String(current[field]) !== id || current.project_id !== row.project_id) return;
      await notify(app, {
        recipientUserId: id, eventType: 'mention', objectId,
        dedupeKey: objectId + ':assign:' + row.lock_version + ':' + id,
        title: labels[kind] + '已指派给你',
        summary: description(kind, row) + ' · 操作人 ' + (sanitizeEmployeeDisplayName(actor.name) ?? '工作台成员'),
        actionUrl: '/plm/ipd/' + kind + 's?id=' + row.id,
      });
    } catch { console.warn('[ipd] 指派通知检查失败', objectId); }
  };
  const tx = transaction as { afterCommit?: (fn: () => void) => void } | undefined;
  if (tx) tx.afterCommit?.(() => { void send(); });
  else void send();
}

async function manager(db: Database, project: Row) {
  const raw = project.raw_json ?? {};
  const snapshot = raw.project ?? {};
  for (const key of ['project_manager_user_id', 'project_owner_user_id']) {
    const id = project[key] ?? raw[key] ?? snapshot[key];
    if (id) return recipient(id);
  }
  const members = project.project_members ?? raw.project_members ?? snapshot.projectMembers;
  if (Array.isArray(members)) {
    const pm = members.find(item => plmConstraints.projectOwners.includes(item?.role ?? item?.roleCode));
    if (pm) return recipient(pm.userId ?? pm.user_id);
  }
  if (project.source === 'meegle' || project.data_source === 'live') return;
  const name = project.lpdt_role_code ?? snapshot.lpdtRoleCode ?? raw.roadmap?.owner;
  if (!name || plmConstraints.projectOwners.includes(name)) return;
  try {
    return recipient((await resolvePerson(db, undefined, name)).userId);
  } catch { return; } // Ambiguous legacy names never select a recipient.
}

// A deadline defines a single window, including overdue open items. The shell's unique
// dedupe key also covers a restart between successful delivery and the local receipt.
const checks = new WeakMap<Database, Promise<{ sent: number; failed: number }>>();
export function checkIpdIssueDueReminders(db: Database, app: App, now = Date.now()) {
  const pending = checks.get(db);
  if (pending) return pending;
  const run = scanIssues(db, app, now).finally(() => checks.delete(db));
  checks.set(db, run);
  return run;
}

async function scanIssues(db: Database, app: App, now: number) {
  const until = shanghaiDay(now + 3 * 86400000);
  const issues = db.getCollection('rd_ipd_issues')!.model;
  const eligible = (row: Row) => !row.deleted_at && !isClosedStatus('issue', row.status)
    && !temporarilyClosed(row) && isValidCalendarDate(row.due_date) && row.due_date <= until;
  const candidates = await issues.findAll({
    attributes: ['id', 'due_date', 'deleted_at', 'status', 'custom_fields'], raw: true,
  });
  const result = { sent: 0, failed: 0 };
  const managers = new Map<string, string | undefined>();
  for (const candidate of candidates.map(toPlain).filter(eligible)) {
    const id = candidate.id;
    const row = toPlain(await issues.findOne({ where: { id } }));
    if (!eligible(row)) continue;
    const projectId = row.project_id;
    if (projectId && !managers.has(projectId)) {
      const project = toPlain(await db.getCollection('rd_projects')?.model.findOne({ where: { work_item_id: projectId } }));
      managers.set(projectId, project.deleted_at ? undefined : await manager(db, project));
    }
    const objectId = 'ipd:issue:' + id + ':due3:' + row.due_date;
    for (const target of new Set([recipient(row.owner_user_id), managers.get(projectId)])) {
      if (!target) continue;
      const key = objectId + ':' + target;
      if (row.due_reminders?.includes(key)) continue;
      const ok = await notify(app, {
        recipientUserId: target, eventType: 'reminder', objectId, dedupeKey: key,
        // Approval delegation may redirect a reminder. Keep the details behind the project ACL.
        title: '问题截止提醒 · ' + row.due_date, summary: '问题 #' + id + ' 尚未关闭，请进入工作台查看。',
        actionUrl: '/plm/ipd/issues?id=' + id,
      });
      if (!ok) { result.failed++; continue; }
      await runInIpdOpsTransaction(db, 'rd_ipd_issues:' + id, async transaction => {
        const current = toPlain(await issues.findOne({ where: { id }, transaction, lock: !!transaction }));
        if (!current.id || current.deleted_at || current.due_reminders?.includes(key)) return;
        await issues.update({ due_reminders: [...current.due_reminders ?? [], key] },
          { where: { id, lock_version: current.lock_version }, transaction, silent: true });
        result.sent++;
      });
    }
  }
  return result;
}
