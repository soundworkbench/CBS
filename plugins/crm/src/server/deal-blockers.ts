import type { NotificationInput } from '../../../workbench-shell/src/shared/server-registry';
import { BLOCKER_PRIORITIES, BLOCKER_STATUSES, isClosed } from '../shared/deal-domain';
import { isCrmRole, isReadOnlyCrmRole } from '../shared/roles';
import { CrmDenied, type ActorReader, type CrmActor } from './access';
import type { AccountStore } from './account-store';
import { deliveryTime, isPastDue, type DealSettingsReader } from './deal-settings';
import { assignedBlocker, publicBlocker, toBlocker, type Blocker, type Deal, type DealStore } from './deal-store';
import { LeadError, oneOf, optionalDate, optionalNote, requiredId, requiredText, strictInput, versionOf } from './lead-input';

const HOUR = 3_600_000;
const NUDGE_INTERVAL = 24 * HOUR;
// A message nobody could take for three days is dropped.
const NOTICE_LIFETIME = 72 * HOUR;

// A signed-in member of any department, with the host roles of the current session.
export interface Colleague {
  id: string;
  roles: string[];
  impersonating: boolean;
}

export interface BlockerDependencies {
  notify: (message: NotificationInput) => Promise<unknown>;
  // Host roles of a live member with a working channel identity, or null.
  colleague: (userId: string) => Promise<string[] | null>;
  // The delegate of a member who is away, otherwise the member.
  effective: (userId: string) => Promise<string>;
}

export type NoticeResult = { status: 'sent' | 'queued' | 'none' } | { status: 'deferred'; deliverAt: string };

type NameReader = (ids: readonly (string | null | undefined)[]) => Promise<Map<string, string>>;

export function createBlockerActions(accounts: AccountStore, store: DealStore, settings: DealSettingsReader, read: ActorReader,
  deps: BlockerDependencies, ready: () => Promise<void>, clock: () => Date, names: NameReader = async () => new Map()) {
  const { run, transact, audit } = accounts;

  async function messageOf(blocker: Blocker): Promise<NotificationInput | null> {
    const kind = blocker.noticeKind!;
    const base = {
      domain: 'crm', objectId: 'blocker-' + blocker.id, channel: 'feishu', actionUrl: '/crm/deals?blockerId=' + blocker.id,
      dedupeKey: ['crm-blocker', kind, blocker.id, Date.parse(blocker.noticeDueAt!)].join(':'),
    };
    if (kind === 'resolved') {
      const [deal] = await run('SELECT owner_id FROM crm_deals WHERE id = $1::bigint AND deleted_at IS NULL', [blocker.dealId]);
      return deal ? {
        ...base, eventType: 'status_change', recipientUserId: String(deal.owner_id), title: '工程卡点已解决',
        summary: blocker.title + '。结论：' + (blocker.resolution ?? '').slice(0, 500),
      } : null;
    }
    if (blocker.status !== 'open') return null;
    return {
      // A reminder follows the delegation of the assignee.
      ...base, eventType: 'reminder', recipientUserId: blocker.assigneeId,
      title: kind === 'nudge' ? '工程卡点超期催办' : '新的工程卡点待处理',
      summary: blocker.title + '。' + (kind === 'nudge' ? '已超过约定日期，请尽快处理并填写结论。' : '请在约定日期前处理并填写结论。'),
    };
  }

  // The row keeps the message until the service has accepted it. The service holds the same key as a lock, so a
  // retry, a second process or another entry point cannot send it twice.
  async function deliver(blocker: Blocker, now: Date): Promise<NoticeResult> {
    if (!blocker.noticeKind || !blocker.noticeDueAt) return { status: 'none' };
    const at = Math.max(Date.parse(blocker.noticeDueAt), deliveryTime(now, await settings.calendar()).getTime());
    if (at > now.getTime()) return { status: 'deferred', deliverAt: new Date(at).toISOString() };
    try {
      const message = await messageOf(blocker);
      if (message) await deps.notify(message);
      await run('UPDATE crm_deal_blockers SET notice_kind = NULL, notice_due_at = NULL WHERE id = $1::bigint ' +
        'AND notice_kind = $2 AND notice_due_at = $3::timestamptz', [blocker.id, blocker.noticeKind, blocker.noticeDueAt]);
      return { status: message ? 'sent' : 'none' };
    } catch {
      return { status: 'queued' };
    }
  }

  async function represents(colleague: Colleague, blocker: Blocker) {
    return blocker.assigneeId === colleague.id || await deps.effective(blocker.assigneeId) === colleague.id;
  }

  // Either the assignee or the delegate, or somebody who may work on the deal itself.
  async function requireResolver(colleague: Colleague, blocker: Blocker) {
    if (await represents(colleague, blocker)) {
      if (!await settings.allows(colleague.roles, 'deal.blocker_resolve')) throw new CrmDenied('CRM_ACTION_DENIED');
      return;
    }
    const actor = await read(colleague.id, colleague.roles.filter(isCrmRole));
    await store.deal(await settings.authorize(actor, 'deal.blocker'), blocker.dealId);
  }

  const present = (blocker: Blocker, now: Date, offset: { utcOffsetMinutes: number }, assigneeName: string | null = null) =>
    ({ ...publicBlocker(blocker), assigneeName, pastDue: blocker.status === 'open' && isPastDue(blocker.dueDate, now, offset) });

  const actions = {
    async createBlocker(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, ['dealId', 'title', 'description', 'targetDepartment', 'assigneeId', 'dueDate', 'priority']);
      const dealId = requiredId(input, 'dealId');
      const assigneeId = requiredId(input, 'assigneeId');
      const title = requiredText(input, 'title', 80);
      const description = optionalNote(input, 'description');
      const targetDepartment = requiredText(input, 'targetDepartment', 80);
      const priority = oneOf(input.priority ?? 'medium', BLOCKER_PRIORITIES);
      const dueDate = optionalDate(input, 'dueDate');
      if (!dueDate) throw new LeadError(400, 'DUE_DATE_REQUIRED');
      const scoped = await settings.authorize(actor, 'deal.blocker');
      // Check the deal before the directory, so that nobody can probe members through this action.
      await store.deal(scoped, dealId);
      const roles = await deps.colleague(assigneeId);
      if (!roles || !await settings.allows(roles, 'deal.blocker_resolve')) throw new CrmDenied('ASSIGNEE_NOT_ELIGIBLE');
      const calendar = await settings.calendar();
      const now = clock();
      if (isPastDue(dueDate, now, calendar)) throw new LeadError(400, 'DUE_DATE_PAST');
      await ready();
      const result = await transact(async tx => {
        const deal = await store.deal(scoped, dealId, tx);
        if (isClosed(deal.stage)) throw new LeadError(409, 'DEAL_CLOSED');
        // The deal is locked. The same open request to the same member is a repeated click.
        const [same] = await run('SELECT * FROM crm_deal_blockers WHERE deal_id = $1::bigint AND assignee_id = $2::bigint ' +
          "AND title = $3 AND status = 'open' ORDER BY id LIMIT 1", [deal.id, assigneeId, title], tx);
        if (same) return { blocker: toBlocker(same), replayed: true };
        const at = now.toISOString();
        const blocker = await store.insertBlocker({
          dealId: deal.id, title, description, targetDepartment, assigneeId, dueDate, priority, status: 'open', resolution: null,
          resolvedBy: null, resolvedAt: null, nudgedAt: null, nudgedBy: null, noticeKind: 'assigned',
          noticeDueAt: deliveryTime(now, calendar).toISOString(), version: 1, createdBy: actor.id, createdAt: at, updatedAt: at,
        }, tx);
        await audit(actor, {
          action: 'crm.deal.blocker_create', targetType: 'crm_deal', targetId: deal.id,
          after: { blockerId: blocker.id, title, targetDepartment, assigneeId, dueDate, priority },
        }, now, tx);
        return { blocker, replayed: false };
      });
      const notice = result.replayed ? { status: 'none' as const } : await deliver(result.blocker, now);
      const assigneeName = (await names([result.blocker.assigneeId])).get(result.blocker.assigneeId) ?? null;
      return { blocker: present(result.blocker, now, calendar, assigneeName), replayed: result.replayed, notice };
    },

    async nudgeBlocker(actor: CrmActor, raw: unknown) {
      const blockerId = requiredId(strictInput(raw, ['blockerId']), 'blockerId');
      const scoped = await settings.authorize(actor, 'deal.nudge');
      const calendar = await settings.calendar();
      await store.deal(scoped, (await store.blocker(blockerId)).dealId);
      const now = clock();
      const claimed = await transact(async tx => {
        const blocker = await store.blocker(blockerId, tx);
        await store.deal(scoped, blocker.dealId, tx);
        if (blocker.status !== 'open') throw new LeadError(409, 'STATUS_CONFLICT');
        if (!isPastDue(blocker.dueDate, now, calendar)) throw new LeadError(409, 'BLOCKER_NOT_OVERDUE');
        // The page, the tools and every process compete for this one statement.
        const [row] = await run("UPDATE crm_deal_blockers SET nudged_at = $2::timestamptz, nudged_by = $3::bigint, notice_kind = 'nudge', " +
          "notice_due_at = $4::timestamptz, updated_at = $2::timestamptz WHERE id = $1::bigint AND status = 'open' " +
          'AND (nudged_at IS NULL OR nudged_at <= $5::timestamptz) RETURNING *',
        [blocker.id, now.toISOString(), actor.id, deliveryTime(now, calendar).toISOString(),
          new Date(now.getTime() - NUDGE_INTERVAL).toISOString()], tx);
        if (!row) throw new LeadError(429, 'NUDGE_LIMIT');
        await audit(actor, {
          action: 'crm.deal.blocker_nudge', targetType: 'crm_deal', targetId: blocker.dealId, after: { blockerId: blocker.id },
        }, now, tx);
        return toBlocker(row);
      });
      const assigneeName = (await names([claimed.assigneeId])).get(claimed.assigneeId) ?? null;
      return { blocker: present(claimed, now, calendar, assigneeName), notice: await deliver(claimed, now) };
    },

    async resolveBlocker(colleague: Colleague, raw: unknown) {
      if (colleague.impersonating) throw new CrmDenied('IMPERSONATE_READONLY');
      if (colleague.roles.length > 0 && colleague.roles.every(isReadOnlyCrmRole)) throw new CrmDenied();
      const input = strictInput(raw, ['blockerId', 'version', 'resolution']);
      const blockerId = requiredId(input, 'blockerId');
      const version = versionOf(input);
      const resolution = optionalNote(input, 'resolution');
      if (!resolution) throw new LeadError(400, 'RESOLUTION_REQUIRED');
      await requireResolver(colleague, await store.blocker(blockerId));
      const calendar = await settings.calendar();
      const now = clock();
      const resolved = await transact(async tx => {
        const blocker = await store.blocker(blockerId, tx);
        if (blocker.version !== version) throw new LeadError(409, 'VERSION_CONFLICT');
        if (blocker.status !== 'open') throw new LeadError(409, 'STATUS_CONFLICT');
        const [deal] = await run('SELECT owner_id FROM crm_deals WHERE id = $1::bigint', [blocker.dealId], tx);
        const own = String(deal?.owner_id) === colleague.id;
        const updated = await store.updateBlocker(blocker, {
          status: 'resolved', resolution, resolvedBy: colleague.id, resolvedAt: now.toISOString(),
          noticeKind: own ? null : 'resolved', noticeDueAt: own ? null : deliveryTime(now, calendar).toISOString(),
        }, now, tx);
        await audit(colleague, {
          action: 'crm.deal.blocker_resolve', targetType: 'crm_deal', targetId: blocker.dealId,
          before: { blockerId: blocker.id, status: blocker.status }, after: { blockerId: blocker.id, status: 'resolved', resolution },
        }, now, tx);
        return updated;
      });
      return { blocker: assignedBlocker(resolved), notice: await deliver(resolved, now) };
    },

    // The tasks of the member and of everybody who has delegated to them, and nothing else about any deal.
    async myBlockers(colleague: Colleague, raw: unknown) {
      const input = strictInput(raw, ['status']);
      const status = oneOf(input.status ?? 'open', BLOCKER_STATUSES);
      if (!await settings.allows(colleague.roles, 'deal.blocker_resolve')) throw new CrmDenied('CRM_ACTION_DENIED');
      const others = await run('SELECT DISTINCT assignee_id FROM crm_deal_blockers WHERE status = $1 AND assignee_id <> $2::bigint',
        [status, colleague.id]);
      const ids = [colleague.id];
      for (const id of others.map(row => String(row.assignee_id))) {
        if (await deps.effective(id) === colleague.id) ids.push(id);
      }
      const rows = await run('SELECT * FROM crm_deal_blockers WHERE assignee_id = ANY($1::bigint[]) AND status = $2 ' +
        'ORDER BY due_date, id LIMIT 200', [ids, status]);
      const calendar = await settings.calendar();
      const now = clock();
      return {
        status, items: rows.map(toBlocker).map(blocker =>
          ({ ...assignedBlocker(blocker), pastDue: blocker.status === 'open' && isPastDue(blocker.dueDate, now, calendar) })),
      };
    },
  };

  return {
    actions,

    // For readers of the deal, who have passed its scope already.
    async ofDeal(deal: Deal) {
      const rows = await run('SELECT * FROM crm_deal_blockers WHERE deal_id = $1::bigint ORDER BY status, due_date, id', [deal.id]);
      const calendar = await settings.calendar();
      const blockers = rows.map(toBlocker);
      const assigneeNames = await names(blockers.map(blocker => blocker.assigneeId));
      const now = clock();
      return blockers.map(blocker => present(blocker, now, calendar, assigneeNames.get(blocker.assigneeId) ?? null));
    },

    async deliverWaiting() {
      const now = clock();
      const counts = { sent: 0, failed: 0 };
      if (deliveryTime(now, await settings.calendar()) > now) return counts;
      const rows = await run('SELECT * FROM crm_deal_blockers WHERE notice_due_at <= $1::timestamptz AND notice_due_at > $2::timestamptz ' +
        'ORDER BY notice_due_at, id LIMIT 200', [now.toISOString(), new Date(now.getTime() - NOTICE_LIFETIME).toISOString()]);
      for (const row of rows) {
        const { status } = await deliver(toBlocker(row), now);
        if (status === 'sent') counts.sent++;
        if (status === 'queued') counts.failed++;
      }
      return counts;
    },
  };
}

export type BlockerActions = ReturnType<typeof createBlockerActions>;
