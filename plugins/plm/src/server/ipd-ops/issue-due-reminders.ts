import type { Database } from '@nocobase/database';
import { serverNotifications, userId } from '../../../../workbench-shell/src/shared/notifications';
import type { IssueDueReminderResult } from '../../shared/ipd-ops/collaboration';
import { isValidCalendarDate } from '../../shared/ipd-ops/types';
import { nextReminderDelay } from '../plm/signoff-reminders';
import { shanghaiDay } from '../project-release';
import { projectScope } from '../project-scope';
import { isClosedStatus } from './entity-links';
import { toPlain } from './errors';
import { temporarilyClosed } from './issue-list';
import { projectManagerId } from './soft-delete';
import { projectLabel, workItemPath, workItemSubject, type NotificationApp } from './work-item-notices';

type Row = Record<string, any>;
const WINDOW_DAYS = 3;

function dueText(days: number) {
  if (days < 0) return `已逾期 ${-days} 天`;
  return days === 0 ? '今天到期' : `还有 ${days} 天到期`;
}

/**
 * Reminds the owner and the project manager of every unclosed issue due within three days.
 * Each person gets one reminder per issue and due date, however often this runs.
 */
export async function runIssueDueReminders(db: Database, app: NotificationApp,
  now = Date.now()): Promise<IssueDueReminderResult> {
  const source = projectScope(db)?.source ?? db;
  const notifications = serverNotifications(app);
  const deliveries = source.getCollection('sw_notification_deliveries')?.model;
  const result: IssueDueReminderResult = {
    matched: 0, sent: 0, queued: 0, suppressed: 0, failed: 0, alreadyReminded: 0, missingRecipient: 0,
  };
  const today = Date.parse(shanghaiDay(now));
  const projects = new Map<string, { row: Row; manager: string | null }>();
  async function projectOf(code: string) {
    let project = projects.get(code);
    if (!project) {
      const row = toPlain(await source.getCollection('rd_projects')?.model.findOne({ where: { work_item_id: code } }));
      project = { row, manager: row.id ? await projectManagerId(source, row) : null };
      projects.set(code, project);
    }
    return project;
  }

  const issues: Row[] = (await source.getCollection('rd_ipd_issues')!.model.findAll({
    raw: true, order: [['id', 'ASC']],
    attributes: ['id', 'issue_code', 'title', 'status', 'due_date', 'deleted_at', 'project_id', 'owner_user_id',
      'source_type', 'custom_fields'],
  })).map(toPlain);
  for (const issue of issues) {
    const due = String(issue.due_date ?? '');
    if (issue.deleted_at || !isValidCalendarDate(due) || isClosedStatus('issue', issue.status) ||
        temporarilyClosed(issue)) continue;
    const days = Math.round((Date.parse(due) - today) / 86_400_000);
    if (days > WINDOW_DAYS) continue;
    const { row: project, manager } = await projectOf(String(issue.project_id ?? ''));
    if (project.deleted_at) continue;
    result.matched++;
    const recipients = new Set([issue.owner_user_id, manager].flatMap(value => {
      const id = userId.safeParse(value);
      return id.success ? [id.data] : [];
    }));
    if (!recipients.size) result.missingRecipient++;
    for (const recipientUserId of recipients) {
      const dedupeKey = ['rd:issue:due', issue.id, due, recipientUserId].join(':');
      try {
        // The shared service also deduplicates by key, which covers concurrent runs.
        if (await deliveries?.findOne({ where: { dedupe_key: dedupeKey }, attributes: ['id'] })) {
          result.alreadyReminded++;
          continue;
        }
        const { status } = await notifications.send({
          channel: 'feishu', domain: 'rd', eventType: 'reminder', objectId: 'issue:' + issue.id, dedupeKey, recipientUserId,
          title: '研发问题截止提醒：' + dueText(days),
          summary: ['项目：' + projectLabel(project, issue.project_id), workItemSubject('issue', issue), '截止日期：' + due]
            .join('\n').slice(0, 1000),
          actionUrl: workItemPath('issue', issue),
        });
        result[status]++;
      } catch {
        result.failed++;
      }
    }
  }
  return result;
}

/** Runs at 09:00 Beijing time, weekends included because the window is only three days. */
export function scheduleIssueDueReminders(db: Database, app: NotificationApp, onError: () => void) {
  let timer: ReturnType<typeof setTimeout>;
  function schedule() {
    timer = setTimeout(() => {
      schedule();
      void runIssueDueReminders(db, app).then(({ failed }) => { if (failed) onError(); }, onError);
    }, nextReminderDelay(Date.now(), false));
    timer.unref?.();
  }
  schedule();
  return () => clearTimeout(timer);
}
