import { addWorkingDays } from '../../../../../workbench-shell/src/shared/platform-config';
import {
  notificationBindings, serverNotifications, type NotificationAdapter, type NotificationInput,
} from '../../../../../workbench-shell/src/shared/server-registry';
import type { AccountStore } from '../../account-store';
import type { Row, Tx } from '../../lead-store';
import type { Access } from './access';
import { loadConfig, localDate, type Config } from './config';

const channel = 'crm_sample_due';
const domain = 'crm_samples';
const sent = 'crm.sample.reminded';
const hour = 3600000;
const instant = (value: unknown) => value instanceof Date ? value.getTime() : Date.parse(String(value));

export function reminderTime(due: string, config: Config) {
  const { calendar, reminderWorkdays } = config;
  const midnight = Date.parse(due) - calendar.utcOffsetMinutes * 60000;
  return addWorkingDays(midnight, -reminderWorkdays, calendar);
}

export function releaseTime(now: Date, config: Config) {
  const { calendar, quietStart, quietEnd, releaseMinute } = config;
  const midnight = Date.parse(localDate(now, calendar)) - calendar.utcOffsetMinutes * 60000;
  const elapsed = now.getTime() - midnight;
  if (elapsed >= quietEnd * hour && elapsed < quietStart * hour) return now;
  return new Date(midnight + ((elapsed >= quietStart * hour ? 24 : 0) + quietEnd) * hour + releaseMinute * 60000);
}

function eligible(row: Row, config: Config, now: Date) {
  if (!row.due || row.returned_at) return false;
  const trigger = Math.max(reminderTime(String(row.due), config).getTime(), instant(row.created_at));
  const ready = releaseTime(new Date(trigger), config);
  if (ready > now || releaseTime(now, config) > now) return false;
  // A missed run or a delayed retry that waited overnight also waits through 09:04.
  const start = Date.parse(localDate(now, config.calendar)) - config.calendar.utcOffsetMinutes * 60000 + config.quietEnd * hour;
  return trigger >= start || now.getTime() >= start + config.releaseMinute * 60000;
}

const fields = `s.id,s.deal_id,s.schedule_version,s.created_at,s.returned_at,
  to_char(s.expected_return_date,'YYYY-MM-DD') AS due`;

export function createReminders(app: { resourceManager: object }, store: AccountStore, access: Access, clock: () => Date) {
  const { run, transact, audit } = store;
  const notifications = serverNotifications(app);

  async function denied(dealId: string, sampleId: string) {
    await transact(tx => audit({ id: '0' }, { action: 'crm.sample.reminder_denied', targetType: 'crm_deal',
      targetId: dealId, status: 'denied', after: { sampleId } }, clock(), tx));
  }

  async function recent(sampleId: string, owner: string, config: Config, now: Date, tx?: Tx) {
    const rows = await run(`SELECT id FROM sw_governance_audit_logs WHERE action=$1 AND target_type='crm_deal'
      AND after_json->>'sampleId'=$2 AND actor_user_id=$3::bigint AND created_at>$4::timestamptz LIMIT 1`,
    [sent, sampleId, owner, new Date(now.getTime() - config.cooldownHours * hour).toISOString()], tx);
    return rows.length > 0;
  }

  // The host leases and retries this channel. Recheck on each actual attempt, under the
  // same deal/sample locks as a return or reschedule. Never resolve a delegate.
  const deliver: NotificationAdapter = async message => {
    const { recipientUserId: owner, effectiveRecipientUserId, payload } = message;
    if (message.domain !== domain || message.eventType !== 'status_change' || owner !== effectiveRecipientUserId ||
        !payload || !/^[1-9]\d*$/.test(String(payload.dealId)) || !/^[1-9]\d*$/.test(String(payload.sampleId))) return 'suppressed';
    const dealId = String(payload.dealId);
    const sampleId = String(payload.sampleId);
    let checked = false;
    try {
      const user = await access.member(owner);
      return await transact(async tx => {
        const actor = await access.authorize(user, false, tx);
        const deal = await access.deal(actor, dealId, tx, true);
        if (String(deal.owner_id) !== owner) return 'suppressed' as const;
        const [row] = await run(`SELECT ${fields} FROM crm_deal_samples s
          WHERE s.id=$1 AND s.deal_id=$2 AND s.kind='loan' FOR UPDATE`, [sampleId, dealId], tx);
        const now = clock();
        const config = await loadConfig(store, tx);
        if (!row || row.schedule_version !== payload.revision || row.due !== payload.due ||
            !eligible(row, config, now) || await recent(sampleId, owner, config, now, tx)) return 'suppressed' as const;
        const direct = notificationBindings(app).channels.get('feishu');
        if (!direct) return 'suppressed' as const;
        checked = true;
        const result = await direct(message);
        if (result !== 'suppressed') await audit(actor, {
          action: sent, targetType: 'crm_deal', targetId: dealId, after: { sampleId },
        }, clock(), tx);
        return result;
      });
    } catch (error) {
      if (checked) throw error;
      await denied(dealId, sampleId);
      return 'suppressed';
    }
  };

  async function enqueue(row: Row, now: Date, config: Config) {
    const sampleId = String(row.id);
    const dealId = String(row.deal_id);
    const owner = String(row.owner_id);
    if (!eligible(row, config, now) || await recent(sampleId, owner, config, now)) return;
    try {
      const actor = await access.authorize(await access.member(owner));
      const deal = await access.deal(actor, dealId);
      if (String(deal.owner_id) !== owner) return;
    } catch {
      await denied(dealId, sampleId);
      return;
    }
    const message: NotificationInput = {
      domain, channel, eventType: 'status_change', objectId: 'sample-' + sampleId, recipientUserId: owner,
      dedupeKey: ['sample-due',sampleId,owner,row.schedule_version,localDate(now, config.calendar)].join(':'),
      title: '样机归还提醒', summary: '有借测样机待归还，请登录商机查看。', actionUrl: '/crm/deals?dealId=' + dealId,
      payload: { sampleId, dealId, revision: row.schedule_version, due: row.due },
    };
    return notifications.send(message);
  }

  async function sweep(only?: string) {
    const config = await loadConfig(store);
    const now = clock();
    const today = localDate(now, config.calendar);
    const counts = { sent: 0, failed: 0 };
    await run(`UPDATE crm_deal_samples SET status='overdue',updated_at=$2,version=version+1
      WHERE status IN ('loaned','demonstrated') AND expected_return_date<$1::date AND returned_at IS NULL
      AND ($3::bigint IS NULL OR id=$3)`, [today, now.toISOString(), only ?? null]);
    if (releaseTime(now, config) > now) return counts;
    const horizon = localDate(addWorkingDays(now, config.reminderWorkdays + 1, config.calendar), config.calendar);
    const rows = await run(`SELECT ${fields},d.owner_id FROM crm_deal_samples s JOIN crm_deals d ON d.id=s.deal_id
      WHERE d.deleted_at IS NULL AND s.status IN ('loaned','demonstrated','overdue')
      AND s.expected_return_date<=$1::date AND s.returned_at IS NULL AND ($2::bigint IS NULL OR s.id=$2)
      ORDER BY s.expected_return_date,s.id`, [horizon, only ?? null]);
    for (const row of rows) {
      try {
        if ((await enqueue(row, now, config))?.status === 'sent') counts.sent++;
      } catch { counts.failed++; }
    }
    return counts;
  }

  return { sweep, deliver, register: () => notifications.registerChannelAdapter(channel, deliver) };
}
