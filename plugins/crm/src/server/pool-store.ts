import { randomUUID } from 'node:crypto';
import { POOL_LOCK_DAYS } from '../shared/account-domain';
import { CLOSED_STAGES } from '../shared/deal-domain';
import { redactContactData, type WorkCalendar } from '../shared/lead-domain';
import { dealBand, DORMANT_DAYS, POOL_REASONS, type PoolEvent, type PoolReason } from '../shared/pool-domain';
import { CrmDenied, scopeKey, type CrmActor } from './access';
import { toAccount, type Account, type AccountStore } from './account-store';
import { LeadError } from './lead-input';
import { Binds, inPool, seesAllRegions, type Row, type Tx } from './lead-store';

export const DAY = 86_400_000;
type Offset = Pick<WorkCalendar, 'utcOffsetMinutes'>;

export const iso = (value: unknown) => (value instanceof Date ? value : new Date(String(value))).toISOString();
export const localDate = (time: number, { utcOffsetMinutes }: Offset) =>
  new Date(time + utcOffsetMinutes * 60_000).toISOString().slice(0, 10);

// A rule of the pool said no. The code is for programs, the message is the sentence a member reads.
export class PoolBlocked extends LeadError {
  constructor(status: 400 | 409 | 503, code: string, message: string, readonly detail: Row = {}) {
    super(status, code);
    this.message = message;
  }
}

// Which regions belong to the domestic market is organization data, kept as enabled routing rules of the type
// pool_market: conditions {"region": code or list of codes}, target {"market": "domestic"}. A region without such a
// rule, or with a contradicting one, is treated as foreign.
const marketRule = (test: string) => "EXISTS (SELECT 1 FROM crm_routing_rules m WHERE m.type = 'pool_market' AND m.enabled = TRUE " +
  "AND m.conditions->'region' @> to_jsonb(crm_accounts.region_code::text) AND " + test + ')';
export const DOMESTIC = '(crm_accounts.has_overseas_deal = FALSE AND ' +
  marketRule("m.target->>'market' = 'domestic' AND m.conditions - 'region' = '{}'::jsonb") + ' AND NOT ' +
  marketRule("m.target->>'market' IS DISTINCT FROM 'domestic'") + ')';

const lockStart = (now: Date) => new Date(now.getTime() - POOL_LOCK_DAYS * DAY).toISOString();

export const recentDeal = (binds: Binds, now: Date) =>
  'COALESCE(crm_accounts.last_deal_at >= ' + binds.add(lockStart(now)) + '::timestamptz, FALSE)';
// The ledger knows about a sale but not about its date, so nobody can tell whether it is protected.
const LEDGER_GAP = '(crm_accounts.last_deal_at IS NULL AND crm_accounts.historical_deal_amount > 0)';
const openDeal = (binds: Binds) => '(crm_accounts.active_deal_count > 0 OR EXISTS (SELECT 1 FROM crm_deals d WHERE ' +
  'd.account_id = crm_accounts.id AND d.deleted_at IS NULL AND d.stage <> ALL(' + binds.add(CLOSED_STAGES) + '::text[])))';

// What a member may browse: an enabled line of their own, their region unless the role covers all, and only
// domestic customers without a recent sale. Every read of the pool carries it in the WHERE clause.
export function poolScope(actor: CrmActor, binds: Binds, now: Date) {
  const parts = [
    'crm_accounts.product_line = ANY(' + binds.add(actor.productLines) + '::text[])', "r.status = 'available'",
    'crm_accounts.owner_id = 0', 'crm_accounts.merged_into_id IS NULL', DOMESTIC, 'NOT ' + recentDeal(binds, now), 'NOT ' + LEDGER_GAP,
  ];
  if (!seesAllRegions(actor)) parts.push('crm_accounts.region_code = ' + binds.add(actor.region));
  return parts.join(' AND ');
}

export const POOL_FROM = ' FROM crm_accounts JOIN crm_pool_records r ON r.account_id = crm_accounts.id WHERE ';
// Listed one by one. No column that could identify a contact is ever read for somebody without a claim.
export const POOL_COLUMNS = 'crm_accounts.id, crm_accounts.account_code, crm_accounts.name, crm_accounts.grade, ' +
  'crm_accounts.ownership_type, crm_accounts.region_code, crm_accounts.product_line, crm_accounts.created_at, ' +
  'crm_accounts.last_follow_at, crm_accounts.last_deal_at, crm_accounts.historical_deal_amount, r.reason, r.entered_at, ' +
  'r.version AS pool_version, (SELECT count(*)::int FROM crm_contacts c WHERE c.account_id = crm_accounts.id) AS contact_count';

export const maskName = (name: unknown) => [...redactContactData(String(name))].slice(0, 2).join('') + '***';
export const poolCompanyName = (name: unknown) => redactContactData(String(name));
export const reasonLabel = (reason: unknown) => POOL_REASONS[String(reason) as PoolReason] ?? '其他原因';

export const publicPoolItem = (row: Row, now: Date, claimableAt?: string | null) => ({
  accountId: String(row.id), accountCode: String(row.account_code), name: poolCompanyName(row.name), grade: String(row.grade),
  ownershipType: String(row.ownership_type), region: String(row.region_code), productLine: String(row.product_line),
  dormantDays: Math.max(0, Math.floor((now.getTime() - Date.parse(iso(row.last_follow_at ?? row.created_at))) / DAY)),
  // The month is enough to judge an old customer.
  lastDealMonth: row.last_deal_at ? iso(row.last_deal_at).slice(0, 7) : null,
  dealBand: dealBand(Number(row.historical_deal_amount)), contactCount: Number(row.contact_count),
  reason: String(row.reason), reasonLabel: reasonLabel(row.reason), enteredAt: iso(row.entered_at), version: Number(row.pool_version),
  claimableAt: claimableAt !== undefined ? claimableAt : (row.claimable_at ? iso(row.claimable_at) : null),
});

export interface PoolFacts {
  account: Account;
  domestic: boolean;
  ledgerGap: boolean;
  openDeal: boolean;
  record: { status: string; version: number } | null;
}

export type Guard = { code: string; message: string; protectedUntil?: string } | null;

// The two fixed locks. They have no switch, no exempt role and no setting.
export function hardLock({ account, domestic, ledgerGap }: PoolFacts, now: Date, offset: Offset): Guard {
  if (!domestic) return { code: 'OVERSEAS_ISOLATED', message: '该客户属于海外市场、有海外成交或市场尚未确认，与国内公海隔离。' };
  const until = account.lastDealAt ? Date.parse(account.lastDealAt) + POOL_LOCK_DAYS * DAY : 0;
  if (account.lastDealAt && until >= now.getTime()) {
    const day = localDate(until, offset);
    return {
      code: 'RECENT_DEAL_PROTECTED', protectedUntil: day,
      message: '该客户近 ' + POOL_LOCK_DAYS + ' 天内有成交，受老客保护，保护截止 ' + day + '。',
    };
  }
  return ledgerGap ? { code: 'LEDGER_INCOMPLETE', message: '该客户的上游成交日期缺失，核对完成前不能进入公海。' } : null;
}

export function createPoolStore({ run, updateAccount }: Pick<AccountStore, 'run' | 'updateAccount'>) {
  async function log(event: PoolEvent, key: string, entry: { accountId: string; userId: string; actorId: string; detail?: Row },
    now: Date, tx?: Tx) {
    const [row] = await run('INSERT INTO crm_pool_events (event_key, action, account_id, user_id, actor_id, detail, created_at) VALUES ' +
      '($1, $2, $3::bigint, $4::bigint, $5::bigint, $6::jsonb, $7::timestamptz) ON CONFLICT (event_key) DO NOTHING RETURNING id',
    [key, event, entry.accountId, entry.userId, entry.actorId, JSON.stringify(entry.detail ?? {}), now.toISOString()], tx);
    return !!row;
  }

  return {
    log,

    // Locks first and reads the facts in a statement of its own, so that they are the ones after the wait.
    async lock(accountId: string, tx: Tx): Promise<PoolFacts | null> {
      await run('SELECT id FROM crm_accounts WHERE id = $1::bigint FOR UPDATE', [accountId], tx);
      const binds = new Binds();
      const [row] = await run('SELECT crm_accounts.*, ' + DOMESTIC + ' AS domestic, ' + LEDGER_GAP + ' AS ledger_gap, ' + openDeal(binds) +
        ' AS open_deal, r.status AS pool_status, r.version AS pool_version FROM crm_accounts LEFT JOIN crm_pool_records r ' +
        'ON r.account_id = crm_accounts.id WHERE crm_accounts.id = ' + binds.add(accountId) + '::bigint', binds.values, tx);
      return row ? {
        account: toAccount(row), domestic: row.domestic === true, ledgerGap: row.ledger_gap === true, openDeal: row.open_deal === true,
        record: row.pool_status ? { status: String(row.pool_status), version: Number(row.pool_version) } : null,
      } : null;
    },

    // The receiving member. Everybody who adds to the holdings of the same member waits here, and always before
    // the customer is locked. The scope is read again, since it may have been withdrawn in the meantime.
    async lockReceiver(member: CrmActor, tx: Tx) {
      await run('SELECT user_id FROM crm_user_scope_ext WHERE user_id = $1::bigint FOR UPDATE', [member.id], tx);
      const [scope] = await run('SELECT region, product_lines FROM crm_user_scope_ext WHERE user_id = $1::bigint AND enabled = TRUE', [member.id], tx);
      if (!scope || !Array.isArray(scope.product_lines)) throw new CrmDenied();
      const { region, product_lines: lines } = scope;
      return (account: Pick<Account, 'region' | 'productLine'>) =>
        region === account.region && lines.includes(scopeKey(account.productLine)) && member.productLines.includes(account.productLine);
    },

    // Takes the customer from its owner and everybody who worked on it. The caller holds the lock on the account.
    async enter(facts: PoolFacts, event: 'enter' | 'return' | 'force', reason: PoolReason, actorId: string, now: Date, tx: Tx) {
      const { account } = facts;
      const at = now.toISOString();
      const released = account.ownerId === '0' ? account : await updateAccount(account, { ownerId: '0' }, now, tx);
      await run('DELETE FROM crm_account_collaborators WHERE account_id = $1::bigint', [account.id], tx);
      const [record] = await run('INSERT INTO crm_pool_records (account_id, status, reason, entered_at, entered_by, version, updated_at) ' +
        "VALUES ($1::bigint, 'available', $2, $3::timestamptz, $4::bigint, 1, $3::timestamptz) ON CONFLICT (account_id) DO UPDATE SET " +
        "status = 'available', reason = $2, entered_at = $3::timestamptz, entered_by = $4::bigint, claimed_by = NULL, left_at = NULL, " +
        'version = crm_pool_records.version + 1, updated_at = $3::timestamptz RETURNING version', [account.id, reason, at, actorId], tx);
      const version = Number(record.version);
      if (!await log(event, [event, account.id, version].join(':'), {
        accountId: account.id, userId: account.ownerId, actorId, detail: { reason, version },
      }, now, tx)) throw new LeadError(409, 'WRITE_CONFLICT');
      return { released, version };
    },

    // Nobody claimed it, but it no longer belongs in the pool.
    async release({ account, record }: PoolFacts, code: string, now: Date, tx: Tx) {
      await run("UPDATE crm_pool_records SET status = 'released', left_at = $2::timestamptz, version = version + 1, updated_at = $2::timestamptz " +
        'WHERE account_id = $1::bigint', [account.id, now.toISOString()], tx);
      await log('release', ['release', account.id, record!.version].join(':'), {
        accountId: account.id, userId: '0', actorId: '0', detail: { code },
      }, now, tx);
    },

    // The refused change has been rolled back by now, so this entry commits on its own before the member hears of it.
    async blocked(attempt: string, accountId: string, userId: string, actorId: string, error: PoolBlocked, now: Date) {
      try {
        await log('blocked', 'blocked:' + randomUUID(), { accountId, userId, actorId, detail: { attempt, code: error.code, ...error.detail } }, now);
      } catch {
        throw new LeadError(503, 'AUDIT_UNAVAILABLE');
      }
    },

    async usage(userId: string, now: Date, { utcOffsetMinutes }: Offset, tx?: Tx) {
      const local = new Date(now.getTime() + utcOffsetMinutes * 60_000);
      const month = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - utcOffsetMinutes * 60_000);
      const [row] = await run("SELECT (SELECT count(*)::int FROM crm_accounts WHERE owner_id = $1::bigint AND status = 'active' " +
        "AND merged_into_id IS NULL) AS holding, (SELECT count(*)::int FROM crm_pool_events WHERE user_id = $1::bigint AND action IN " +
        "('claim', 'assign') AND created_at >= $2::timestamptz) AS claimed", [userId, month.toISOString()], tx);
      return { holding: Number(row.holding), claimedThisMonth: Number(row.claimed) };
    },

    async cooldown(accountId: string, userId: string, now: Date, tx?: Tx) {
      const [row] = await run('SELECT claimable_at FROM crm_pool_cooldowns WHERE account_id = $1::bigint AND user_id = $2::bigint ' +
        'AND claimable_at > $3::timestamptz', [accountId, userId, now.toISOString()], tx);
      return row ? iso(row.claimable_at) : null;
    },

    // Customers without an owner that have been quiet for long enough and are open to the pool.
    async dormant(now: Date, limit: number) {
      const binds = new Binds();
      const rows = await run("SELECT id FROM crm_accounts WHERE owner_id = 0 AND status = 'active' AND merged_into_id IS NULL AND " +
        'COALESCE(last_follow_at, created_at) <= ' + binds.add(new Date(now.getTime() - DORMANT_DAYS * DAY).toISOString()) + '::timestamptz AND ' +
        DOMESTIC + ' AND NOT ' + recentDeal(binds, now) + ' AND NOT ' + LEDGER_GAP + ' AND NOT ' + openDeal(binds) + ' AND NOT ' + inPool('crm_accounts.id') +
        ' AND NOT EXISTS (SELECT 1 FROM crm_accounts k WHERE k.parent_group_id = crm_accounts.id AND k.merged_into_id IS NULL) ' +
        'ORDER BY id LIMIT ' + binds.add(limit) + '::int', binds.values);
      return rows.map(row => String(row.id));
    },

    // Customers in the pool that a later import has put under one of the locks or handed to an owner.
    async misplaced(now: Date, limit: number) {
      const binds = new Binds();
      const rows = await run("SELECT crm_accounts.id FROM crm_accounts JOIN crm_pool_records r ON r.account_id = crm_accounts.id WHERE " +
        "r.status = 'available' AND (crm_accounts.owner_id > 0 OR NOT " + DOMESTIC + ' OR ' + recentDeal(binds, now) + ' OR ' + LEDGER_GAP + ') ORDER BY crm_accounts.id LIMIT ' +
        binds.add(limit) + '::int', binds.values);
      return rows.map(row => String(row.id));
    },
  };
}

export type PoolStore = ReturnType<typeof createPoolStore>;

// The end of the period in which an owner is expected to follow up. A note starts it anew, and so does a new owner.
// A sale protects for longer than that.
const PERIOD_START = "GREATEST(COALESCE(crm_accounts.last_follow_at, crm_accounts.created_at), CASE WHEN r.status = 'claimed' THEN r.left_at END)";
const PERIOD_END = 'GREATEST(' + PERIOD_START + " + interval '" + DORMANT_DAYS * 24 + " hours', crm_accounts.last_deal_at + interval '" +
  POOL_LOCK_DAYS * 24 + " hours')";

export interface Expiring {
  account: Account;
  startedAt: string;
  dueAt: string;
}

export async function readExpiring(run: AccountStore['run'], now: Date, days: number, only: { accountId?: string; ownerId?: string } = {}):
  Promise<Expiring[]> {
  const binds = new Binds();
  const from = binds.add(now.toISOString()) + '::timestamptz';
  const until = binds.add(new Date(now.getTime() + days * DAY).toISOString()) + '::timestamptz';
  const parts = ['crm_accounts.owner_id > 0', "crm_accounts.status = 'active'", 'crm_accounts.merged_into_id IS NULL', DOMESTIC,
    PERIOD_END + ' > ' + from, PERIOD_END + ' <= ' + until];
  if (only.accountId) parts.push('crm_accounts.id = ' + binds.add(only.accountId) + '::bigint');
  if (only.ownerId) parts.push('crm_accounts.owner_id = ' + binds.add(only.ownerId) + '::bigint');
  const rows = await run('SELECT crm_accounts.*, ' + PERIOD_START + ' AS period_start, ' + PERIOD_END + ' AS period_end FROM crm_accounts ' +
    'LEFT JOIN crm_pool_records r ON r.account_id = crm_accounts.id WHERE ' + parts.join(' AND ') + ' ORDER BY period_end, crm_accounts.id LIMIT 2000',
  binds.values);
  return rows.map(row => ({ account: toAccount(row), startedAt: iso(row.period_start), dueAt: iso(row.period_end) }));
}
