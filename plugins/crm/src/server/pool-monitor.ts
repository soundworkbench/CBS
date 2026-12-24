import type { Database } from '@nocobase/database';
import { workingHoursBetween } from '../../../workbench-shell/src/shared/platform-config';
import type { NotificationInput } from '../../../workbench-shell/src/shared/server-registry';
import { redactContactData } from '../shared/lead-domain';
import { CrmDenied, type ActorReader } from './access';
import { deliveryTime } from './deal-settings';
import { canAccess, createPeople } from './lead-people';
import { createLeadStore } from './lead-store';
import { safeErrorSummary } from './monitor-errors';
import type { PoolService } from './pool-service';
import { DAY, localDate, readExpiring } from './pool-store';

const REPEAT_AFTER = 3 * DAY;
const DAILY_LIMIT = 10;
const SWEEP_INTERVAL_MS = 5 * 60_000;

export interface PoolMonitorDependencies {
  notify: (message: NotificationInput) => Promise<unknown>;
  now?: () => Date;
}

// Tells an owner in private that a customer is about to go dormant, and keeps the pool in step with the ledger.
// The end of the period changes nothing about the ownership.
export function createPoolMonitor(db: Database, read: ActorReader,
  { settings, policy, store, scan }: Pick<PoolService, 'settings' | 'policy' | 'store' | 'scan'>, deps: PoolMonitorDependencies) {
  const { run } = createLeadStore(db);
  const people = createPeople(db, read);
  const clock = deps.now ?? (() => new Date());
  let timer: ReturnType<typeof setInterval> | undefined;
  let running = false;

  async function ownerOf(id: string) {
    const member = await people.member(id);
    if (!member) return undefined;
    try {
      return await settings.authorize(member, 'pool.read');
    } catch (error) {
      if (error instanceof CrmDenied) return undefined;
      throw error;
    }
  }

  async function remind() {
    const sent = { sent: 0, failed: 0 };
    const now = clock();
    const calendar = await settings.calendar();
    // Nothing goes out from 21:00 on, and the morning starts at 09:05 rather than on the hour.
    if ([now, new Date(now.getTime() - 5 * 60_000)].some(time => deliveryTime(time, calendar) > time)) return sent;
    const { value: { reminderDays } } = await policy.current();
    const expiring = await readExpiring(run, now, reminderDays);
    if (!expiring.length) return sent;
    const at = (time: number) => new Date(time).toISOString();
    const recent = await run("SELECT DISTINCT account_id FROM crm_pool_events WHERE action = 'remind' AND created_at > $1::timestamptz",
      [at(now.getTime() - REPEAT_AFTER)]);
    const reminded = new Set(recent.map(row => String(row.account_id)));
    const today = await run("SELECT user_id, count(*)::int AS total FROM crm_pool_events WHERE action = 'remind' AND created_at > $1::timestamptz " +
      'GROUP BY user_id', [at(now.getTime() - DAY)]);
    const load = new Map(today.map(row => [String(row.user_id), Number(row.total)]));
    const owners = new Map<string, ReturnType<typeof ownerOf>>();

    for (const { account, startedAt } of expiring) {
      const { id, ownerId } = account;
      const count = load.get(ownerId) ?? 0;
      if (reminded.has(id) || count >= DAILY_LIMIT) continue;
      try {
        // One message per customer and period.
        const key = ['remind', id, Date.parse(startedAt)].join(':');
        const [known] = await run('SELECT id FROM crm_pool_events WHERE event_key = $1', [key]);
        if (known) continue;
        if (!owners.has(ownerId)) owners.set(ownerId, ownerOf(ownerId));
        const owner = await owners.get(ownerId);
        // Somebody who may no longer open the customer must not read about it either.
        if (!owner || !canAccess(owner, account)) continue;
        // The round may take a while. A note or a handover in the meantime withdraws the message.
        const [current] = await readExpiring(run, clock(), reminderDays, { accountId: id, ownerId });
        if (!current || current.startedAt !== startedAt) continue;
        const { dueAt } = current;
        await deps.notify({
          // A status change goes to exactly this member. The service holds the key, so a retry cannot send twice.
          domain: 'crm', objectId: 'account-' + id, eventType: 'status_change', channel: 'feishu', recipientUserId: ownerId,
          dedupeKey: 'crm-pool-' + key + ':' + ownerId, title: '客户跟进提醒', actionUrl: '/crm/accounts?accountId=' + id,
          summary: redactContactData(account.name) + '。跟进保护期将于 ' + localDate(Date.parse(dueAt), calendar) + ' 到期，还有 ' +
            Math.ceil(workingHoursBetween(now, dueAt, calendar) / 24) + ' 个工作日。补记一次跟进即可续期，到期不会自动收回客户。',
        });
        await store.log('remind', key, { accountId: id, userId: ownerId, actorId: '0', detail: { dueAt } }, now);
        load.set(ownerId, count + 1);
        sent.sent++;
      } catch (error) {
        // Not recorded, so the next round tries this one again.
        sent.failed++;
        console.warn('[crm] pool reminder failed (account ' + id + '):', safeErrorSummary(error));
      }
    }
    return sent;
  }

  async function sweep() {
    if (running) return { scan: { entered: 0, released: 0, paused: false }, reminders: { sent: 0, failed: 0 } };
    running = true;
    try {
      return { scan: await scan(), reminders: await remind() };
    } finally {
      running = false;
    }
  }

  return {
    sweep,
    start() {
      if (timer) return;
      timer = setInterval(() => {
        void sweep().then(({ reminders }) => {
          if (reminders.failed) console.warn('[crm] pool reminders not delivered: ' + reminders.failed);
        }, error => console.warn('[crm] pool round failed:', safeErrorSummary(error)));
      }, SWEEP_INTERVAL_MS);
      timer.unref?.();
    },
    stop() {
      clearInterval(timer);
      timer = undefined;
    },
  };
}
