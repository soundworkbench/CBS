import type { Database } from '@nocobase/database';
import { addWorkingDays } from '../../../workbench-shell/src/shared/platform-config';
import type { NotificationInput } from '../../../workbench-shell/src/shared/server-registry';
import { OPEN_STAGES } from '../shared/deal-domain';
import { redactContactData } from '../shared/lead-domain';
import { CrmDenied, type ActorReader } from './access';
import type { DealService } from './deal-service';
import { dealHealth, deliveryTime } from './deal-settings';
import { toDeal } from './deal-store';
import { canAccess, createPeople } from './lead-people';
import { createLeadStore } from './lead-store';
import { safeErrorSummary } from './monitor-errors';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const REPEAT_AFTER = 72 * HOUR;
// A backlog reaches a member in portions instead of all at once.
const DAILY_LIMIT = 10;
const SWEEP_INTERVAL_MS = 5 * 60_000;

export interface DealMonitorDependencies {
  notify: (message: NotificationInput) => Promise<unknown>;
  now?: () => Date;
}

// Hands out the messages that waited for the morning and tells owners about deals that stand still or are due.
export function createDealMonitor(db: Database, read: ActorReader, { settings, blockers }: Pick<DealService, 'settings' | 'blockers'>,
  deps: DealMonitorDependencies) {
  const { run } = createLeadStore(db);
  const people = createPeople(db, read);
  const clock = deps.now ?? (() => new Date());
  let timer: ReturnType<typeof setInterval> | undefined;
  let running = false;

  async function ownerOf(id: string) {
    const member = await people.member(id);
    if (!member) return undefined;
    try {
      return await settings.authorize(member, 'deal.read');
    } catch (error) {
      if (error instanceof CrmDenied) return undefined;
      throw error;
    }
  }

  async function health(now: Date) {
    const sent = { sent: 0, failed: 0 };
    const [config, calendar] = [await settings.deal(), await settings.calendar()];
    if (deliveryTime(now, calendar) > now) return sent;
    const at = (time: number) => new Date(time).toISOString();
    const rows = await run('SELECT * FROM crm_deals WHERE deleted_at IS NULL AND stage = ANY($1::text[]) AND ' +
      '(health_notified_at IS NULL OR health_notified_at <= $2::timestamptz) AND ' +
      '(stage_entered_at <= $3::timestamptz OR expected_end_date <= $4::timestamptz) ORDER BY stage_entered_at, id LIMIT 2000',
    [OPEN_STAGES, at(now.getTime() - REPEAT_AFTER), at(now.getTime() - config.health.stagnantWorkdays * DAY),
      addWorkingDays(now, config.health.closingWorkdays, calendar).toISOString()]);
    if (!rows.length) return sent;
    const recent = await run('SELECT owner_id, count(*)::int AS total FROM crm_deals WHERE health_notified_at > $1::timestamptz GROUP BY owner_id',
      [at(now.getTime() - DAY)]);
    const load = new Map(recent.map(row => [String(row.owner_id), Number(row.total)]));
    const owners = new Map<string, ReturnType<typeof ownerOf>>();

    for (const deal of rows.map(toDeal)) {
      const { stagnant, closing, stageWorkdays } = dealHealth(deal, now, calendar, config.health);
      const count = load.get(deal.ownerId) ?? 0;
      if (!stagnant && !closing || count >= DAILY_LIMIT) continue;
      try {
        if (!owners.has(deal.ownerId)) owners.set(deal.ownerId, ownerOf(deal.ownerId));
        const owner = await owners.get(deal.ownerId);
        // Somebody who may no longer open the deal must not read about it either.
        if (!owner || !canAccess(owner, deal)) continue;
        const reasons = [stagnant && '已在当前阶段停留 ' + stageWorkdays + ' 个工作日', closing && '临近或已过预计成交日'].filter(Boolean);
        await deps.notify({
          // A status change goes to exactly this member, a reminder might follow a delegation. The key stays the
          // same until the message has been recorded, so a retry or a second process cannot send it twice.
          domain: 'crm', objectId: 'deal-' + deal.id, eventType: 'status_change', channel: 'feishu', recipientUserId: deal.ownerId,
          dedupeKey: ['crm-deal-health', deal.id, deal.ownerId, deal.healthNotifiedAt ? Date.parse(deal.healthNotifiedAt) : 0].join(':'),
          title: stagnant ? '商机停滞提醒' : '商机临期提醒', actionUrl: '/crm/deals?dealId=' + deal.id,
          summary: redactContactData(deal.name) + '。' + reasons.join('，') + '，请更新进展或调整计划。',
        });
        await run('UPDATE crm_deals SET health_notified_at = $2::timestamptz WHERE id = $1::bigint', [deal.id, now.toISOString()]);
        load.set(deal.ownerId, count + 1);
        sent.sent++;
      } catch (error) {
        // Not recorded, so the next round tries this one again.
        sent.failed++;
        console.warn('[crm] deal reminder failed (deal ' + deal.id + '):', safeErrorSummary(error));
      }
    }
    return sent;
  }

  async function sweep() {
    const idle = { sent: 0, failed: 0 };
    if (running) return { notices: idle, health: idle };
    running = true;
    try {
      return { notices: await blockers.deliverWaiting(), health: await health(clock()) };
    } finally {
      running = false;
    }
  }

  return {
    sweep,
    start() {
      if (timer) return;
      timer = setInterval(() => {
        void sweep().then(({ notices, health: checked }) => {
          const failed = notices.failed + checked.failed;
          if (failed) console.warn('[crm] deal messages not delivered: ' + failed);
        }, error => console.warn('[crm] deal message round failed:', safeErrorSummary(error)));
      }, SWEEP_INTERVAL_MS);
      timer.unref?.();
    },
    stop() {
      clearInterval(timer);
      timer = undefined;
    },
  };
}
