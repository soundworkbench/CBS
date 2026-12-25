import type { Database } from '@nocobase/database';
import type { NotificationInput } from '../../../workbench-shell/src/shared/server-registry';
import { redactContactData, workingHoursBetween, type WorkCalendar } from '../shared/lead-domain';
import type { ActorReader, CrmActor } from './access';
import { requestHash } from './lead-input';
import { canAccess, createPeople } from './lead-people';
import { createLeadSettings } from './lead-settings';
import { CONTACTED, createLeadStore, toLead, WAITING, WriteRace, type Lead } from './lead-store';
import { safeErrorSummary } from './monitor-errors';

const HOUR = 3_600_000;
const SWEEP_INTERVAL_MS = 10 * 60_000;
const QUIET_FROM = 21;
const QUIET_UNTIL = 9;
// A backlog reaches a member in portions instead of all at once.
const DAILY_LIMIT = 10;
const EVENT_KEY_BATCH_SIZE = 1000;
const KINDS = { owner: 'sla_owner_reminder', leader: 'sla_leader_reminder' } as const;
type Level = keyof typeof KINDS;

export function isQuietTime(now: Date, calendar: Pick<WorkCalendar, 'utcOffsetMinutes'>) {
  const hour = new Date(now.getTime() + calendar.utcOffsetMinutes * 60_000).getUTCHours();
  return hour >= QUIET_FROM || hour < QUIET_UNTIL;
}

export interface LeadSlaDependencies {
  notify: (message: NotificationInput) => Promise<unknown>;
  now?: () => Date;
}

export function createLeadSlaMonitor(db: Database, read: ActorReader, deps: LeadSlaDependencies) {
  const store = createLeadStore(db);
  const settings = createLeadSettings(db, store);
  const people = createPeople(db, read);
  const clock = deps.now ?? (() => new Date());
  const open = 'deleted_at IS NULL AND status = ANY($1::text[]) AND NOT ' + CONTACTED;
  let timer: ReturnType<typeof setInterval> | undefined;
  let running = false;

  function message(level: Level, lead: Lead, recipientId: string, hours: number, dedupeKey: string): NotificationInput {
    const facts = [redactContactData(lead.company), redactContactData(lead.source), lead.grade + ' 级'].join(' · ');
    return {
      // A status change goes to exactly this member. Reminders may be redirected to a delegate.
      domain: 'crm', objectId: 'lead-' + lead.id, eventType: 'status_change', channel: 'feishu', dedupeKey,
      recipientUserId: recipientId, actionUrl: '/crm/leads?leadId=' + lead.id,
      title: level === 'owner' ? '线索待首通提醒' : '组员线索超时未跟进',
      summary: level === 'owner'
        ? facts + '。已满 ' + hours + ' 个工作小时未首通，请尽快联系客户并登记结果。'
        : facts + '。已满 ' + hours + ' 个工作小时仍无跟进记录，可协助跟进或打开线索改派。',
    };
  }

  async function sweep() {
    const sent = { owner: 0, leader: 0, failed: 0 };
    if (running) return sent;
    running = true;
    try {
      const now = clock();
      const [calendarFor, sla] = await Promise.all([settings.calendars(), settings.sla()]);
      const rows = await store.run('SELECT * FROM crm_leads WHERE ' + open +
        ' AND status_changed_at <= $2::timestamptz ORDER BY status_changed_at, id',
      [WAITING, new Date(now.getTime() - sla.ownerHours * HOUR).toISOString()]);
      if (!rows.length) return sent;

      const recent = await store.run('SELECT payload->>\'recipientId\' AS recipient, count(*)::int AS total FROM crm_lead_events ' +
        'WHERE kind = ANY($1::text[]) AND created_at > $2::timestamptz GROUP BY 1',
      [Object.values(KINDS), new Date(now.getTime() - 24 * HOUR).toISOString()]);
      const load = new Map(recent.map(row => [String(row.recipient), Number(row.total)]));
      const members = new Map<string, Promise<CrmActor | undefined>>();
      const member = (id: string) => {
        if (!members.has(id)) members.set(id, people.member(id));
        return members.get(id)!;
      };
      const leaders = new Map<string, Promise<CrmActor | undefined>>();
      async function leaderOf(lead: Lead) {
        const assigned = lead.leaderId ? await member(lead.leaderId) : undefined;
        if (assigned && canAccess(assigned, lead)) return assigned;
        const key = JSON.stringify([lead.region, lead.productLine, lead.department, lead.team]);
        if (!leaders.has(key)) leaders.set(key, people.leader(lead, lead));
        return leaders.get(key)!;
      }

      type Candidate = { level: Level; lead: Lead; hours: number; recipient: CrmActor; eventKey: string };
      const candidates: Candidate[] = [];
      for (const lead of rows.map(toLead)) {
        const calendar = calendarFor(lead.region);
        if (isQuietTime(now, calendar)) continue;
        const waited = workingHoursBetween(new Date(lead.statusChangedAt), now, calendar);
        for (const [level, hours] of [['owner', sla.ownerHours], ['leader', sla.leaderHours]] as const) {
          if (waited < hours) continue;
          try {
            const recipient = level === 'owner' ? await member(lead.ownerId) : await leaderOf(lead);
            // Somebody who may no longer open the lead must not read about it either. A leader's own lead needs no second message.
            if (!recipient || !canAccess(recipient, lead) || level === 'leader' && recipient.id === lead.ownerId) continue;
            if ((load.get(recipient.id) ?? 0) >= DAILY_LIMIT) continue;
            // One message per member, level and waiting period. A handover starts a new period.
            const eventKey = ['crm-lead-sla', level, lead.id, recipient.id, Date.parse(lead.statusChangedAt)].join(':');
            candidates.push({ level, lead, hours, recipient, eventKey });
          } catch (error) {
            // Not recorded, so the next round tries this one again.
            sent.failed++;
            console.warn('[crm] lead reminder failed (' + level + ', lead ' + lead.id + '):', safeErrorSummary(error));
          }
        }
      }
      if (!candidates.length) return sent;

      const sentEventKeys = new Set<string>();
      const allEventKeys = Array.from(new Set(candidates.map(candidate => candidate.eventKey)));
      for (let i = 0; i < allEventKeys.length; i += EVENT_KEY_BATCH_SIZE) {
        const existing = await store.run(
          'SELECT event_key FROM crm_lead_events WHERE event_key = ANY($1::text[])',
          [allEventKeys.slice(i, i + EVENT_KEY_BATCH_SIZE)],
        );
        for (const row of existing) sentEventKeys.add(String(row.event_key));
      }

      async function remind({ level, lead, hours, recipient, eventKey }: Candidate) {
        const count = load.get(recipient.id) ?? 0;
        if (count >= DAILY_LIMIT) return;
        if (sentEventKeys.has(eventKey)) return;
        // The round may take a while, so look again whether the lead is still waiting.
        const [current] = await store.run('SELECT id FROM crm_leads WHERE ' + open +
          ' AND id = $2::bigint AND owner_id = $3::bigint AND date_trunc(\'milliseconds\', status_changed_at) = $4::timestamptz',
        [WAITING, lead.id, lead.ownerId, lead.statusChangedAt]);
        if (!current) return;
        // The notification service holds the same key as a lock, so a retry or a second process cannot send twice.
        await deps.notify(message(level, lead, recipient.id, hours, eventKey));
        load.set(recipient.id, count + 1);
        sent[level]++;
        sentEventKeys.add(eventKey);
        const payload = { recipientId: recipient.id, workHours: hours };
        await store.transact(tx => store.insertEvent({
          leadId: lead.id, eventKey, kind: KINDS[level], actorId: '0', recordingId: null,
          requestHash: requestHash(KINDS[level], payload), payload, createdAt: now.toISOString(),
        }, tx).catch(error => {
          // Another process has already recorded it.
          if (!(error instanceof WriteRace)) throw error;
        }));
      }

      for (const candidate of candidates) {
        try {
          await remind(candidate);
        } catch (error) {
          // Not recorded, so the next round tries this one again.
          sent.failed++;
          console.warn('[crm] lead reminder failed (' + candidate.level + ', lead ' + candidate.lead.id + '):', safeErrorSummary(error));
        }
      }
      return sent;
    } finally {
      running = false;
    }
  }

  return {
    sweep,
    start() {
      if (timer) return;
      timer = setInterval(() => {
        void sweep().then(({ failed }) => {
          if (failed) console.warn('[crm] lead reminders not delivered: ' + failed);
        }, error => console.warn('[crm] lead reminder round failed:', safeErrorSummary(error)));
      }, SWEEP_INTERVAL_MS);
      timer.unref?.();
    },
    stop() {
      clearInterval(timer);
      timer = undefined;
    },
  };
}
