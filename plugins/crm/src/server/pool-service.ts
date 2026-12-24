import type { Database } from '@nocobase/database';
import { workingHoursBetween } from '../../../workbench-shell/src/shared/platform-config';
import type { NotificationInput } from '../../../workbench-shell/src/shared/server-registry';
import { ACCOUNT_GRADES, POOL_LOCK_DAYS } from '../shared/account-domain';
import { redactContactData } from '../shared/lead-domain';
import {
  dealBand, DORMANT_DAYS, FORCE_REASONS, POOL_EVENTS, POOL_REASONS, RETURN_REASONS, type ForceReason, type PoolReason,
  type ReturnReason,
} from '../shared/pool-domain';
import { CrmDenied, scopeKey, type ActorReader, type CrmActor } from './access';
import { createAccountStore, publicAccount, type Account } from './account-store';
import { createDealSettings } from './deal-settings';
import { LeadError, oneOf, optionalId, optionalText, requiredId, strictInput, versionOf, type Input } from './lead-input';
import { APPROVERS, canAccess, createPeople, recordFor } from './lead-people';
import { createLeadSettings } from './lead-settings';
import { Binds, createLeadStore, seesAllRegions, type Row, type Tx } from './lead-store';
import { createPoolInsights } from './pool-insights';
import { createPoolPolicy, POOL_ACTIONS, readLedgerFeed, type PoolAction } from './pool-settings';
import {
  createPoolStore, DAY, hardLock, iso, localDate, maskName, POOL_COLUMNS, POOL_FROM, PoolBlocked, poolScope, publicPoolItem,
  readExpiring, reasonLabel, type Guard, type PoolFacts,
} from './pool-store';
import { ensurePoolKeys } from './schema';

export interface PoolDependencies {
  now?: () => Date;
  notify: (message: NotificationInput) => Promise<unknown>;
}

const FILTERS = ['keyword', 'region', 'productLine', 'grade', 'reason'];
const SCAN_LIMIT = 500;
const UNNAMED = '未命名成员';

export function pageOf(input: Input) {
  const number = (key: string, fallback: number, max: number) => {
    const value = input[key] === undefined ? fallback : Number(input[key]);
    if (!Number.isInteger(value) || value < 1 || value > max) throw new LeadError(400, 'INVALID_ARGUMENTS');
    return value;
  };
  return { page: number('page', 1, 100_000), pageSize: number('pageSize', 20, 100) };
}

function reasonOf<T extends string>(input: Input, reasons: Record<T, string>): T {
  if (input.reason === undefined || input.reason === null || input.reason === '') {
    throw new PoolBlocked(400, 'REASON_REQUIRED', '请选择进入公海的客观原因。');
  }
  return oneOf(input.reason, Object.keys(reasons) as T[]);
}

const labels = (reasons: Record<string, string>) => Object.entries(reasons).map(([key, label]) => ({ key, label }));

export function createPoolService(db: Database, read: ActorReader, deps: PoolDependencies) {
  const accounts = createAccountStore(db);
  const { run, transact, audit } = accounts;
  const store = createPoolStore(accounts);
  const settings = createDealSettings(run);
  const catalog = createLeadSettings(db, createLeadStore(db));
  const policy = createPoolPolicy(db);
  const people = createPeople(db, read);
  const clock = deps.now ?? (() => new Date());

  // The shared policy decides who may act, and a line switched off in the shared catalog is out of reach for everybody.
  async function authorize(actor: CrmActor, action: PoolAction): Promise<CrmActor> {
    const scoped = await settings.authorize(actor, action);
    return { ...scoped, productLines: await catalog.enabledLines(scoped.productLines) };
  }

  const inReach = (actor: CrmActor, { region, productLine }: Pick<Account, 'region' | 'productLine'>) =>
    actor.productLines.includes(scopeKey(productLine)) && (seesAllRegions(actor) || actor.region === region);

  async function territoryOf(actor: CrmActor, accountId: string) {
    const [row] = await run('SELECT region_code, product_line FROM crm_accounts WHERE id = $1::bigint AND merged_into_id IS NULL AND ' +
      'product_line = ANY($2::text[]) AND EXISTS (SELECT 1 FROM crm_pool_records r WHERE r.account_id = crm_accounts.id)',
    [accountId, actor.productLines]);
    const territory = row && { region: String(row.region_code), productLine: String(row.product_line) };
    if (!territory || !inReach(actor, territory)) throw new CrmDenied();
    return territory;
  }

  async function guarded<T>(attempt: string, accountId: string, userId: string, actor: CrmActor, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof PoolBlocked) await store.blocked(attempt, accountId, userId, actor.id, error, clock());
      throw error;
    }
  }

  function refuse(status: 400 | 409, guard: Guard, detail: Row = {}) {
    if (!guard) return;
    const { code, message, protectedUntil } = guard;
    throw new PoolBlocked(status, code, message, { ...detail, ...(protectedUntil ? { protectedUntil } : {}) });
  }

  // The one way out of the pool for a member. The receiver is locked before the customer, by a claim and by an
  // assignment alike, so two of them can never wait for each other.
  function handOver(actor: CrmActor, receiver: CrmActor, accountId: string, version: number, event: 'claim' | 'assign') {
    return guarded(event, accountId, receiver.id, actor, async () => {
      const calendar = await settings.calendar();
      await ensurePoolKeys(db);
      return transact(async tx => {
        const covers = await store.lockReceiver(receiver, tx);
        const facts = await store.lock(accountId, tx);
        const now = clock();
        if (!facts?.record || !facts.domestic || facts.account.mergedIntoId || !inReach(actor, facts.account)) throw new CrmDenied();
        const { account, record } = facts;
        if (!covers(account)) throw new CrmDenied('OWNER_OUT_OF_SCOPE');
        if (record.status === 'claimed') throw new PoolBlocked(409, 'POOL_ALREADY_CLAIMED', '该客户已被认领，请刷新公海列表。');
        if (record.status !== 'available' || account.ownerId !== '0') {
          throw new PoolBlocked(409, 'POOL_NOT_AVAILABLE', '该客户已不在公海，请刷新公海列表。');
        }
        if (record.version !== version) throw new LeadError(409, 'VERSION_CONFLICT');
        refuse(400, hardLock(facts, now, calendar));

        const claimableAt = await store.cooldown(account.id, receiver.id, now, tx);
        if (claimableAt) {
          const days = Math.ceil((Date.parse(claimableAt) - now.getTime()) / DAY);
          throw new PoolBlocked(400, 'CLAIM_COOLDOWN', '退回后的冷却期还剩 ' + days + ' 天，' + localDate(Date.parse(claimableAt), calendar) +
            ' 起可再次认领。', { remainingDays: days });
        }
        const { value: { holdingLimit, monthlyClaimLimit } } = await policy.current(tx);
        const used = await store.usage(receiver.id, now, calendar, tx);
        if (used.holding >= holdingLimit) {
          throw new PoolBlocked(400, 'HOLDING_LIMIT', '当前持有 ' + used.holding + ' 个客户，持仓上限 ' + holdingLimit + ' 个，剩余额度 0。',
            { limit: holdingLimit, used: used.holding });
        }
        if (used.claimedThisMonth >= monthlyClaimLimit) {
          throw new PoolBlocked(400, 'MONTHLY_CLAIM_LIMIT', '本月已认领 ' + used.claimedThisMonth + ' 个客户，月上限 ' + monthlyClaimLimit +
            ' 个，剩余额度 0。', { limit: monthlyClaimLimit, used: used.claimedThisMonth });
        }

        const { ownerId, department, team } = recordFor(receiver, account);
        const updated = await accounts.updateAccount(account, { ownerId, department, team }, now, tx);
        const at = now.toISOString();
        await run("UPDATE crm_pool_records SET status = 'claimed', claimed_by = $2::bigint, left_at = $3::timestamptz, version = version + 1, " +
          'updated_at = $3::timestamptz WHERE account_id = $1::bigint', [account.id, ownerId, at], tx);
        // The leads behind the customer carry its numbers and recordings, so they follow and leave the former owner.
        await run('UPDATE crm_leads SET owner_id = $2::bigint, department = $3, team = $4, leader_id = NULL, version = version + 1, ' +
          'updated_at = $5::timestamptz WHERE account_id = $1::bigint AND owner_id <> $2::bigint AND deleted_at IS NULL',
        [account.id, ownerId, department, team, at], tx);
        // The month of the receiver is counted from this entry.
        if (!await store.log(event, [event, account.id, version].join(':'), {
          accountId: account.id, userId: ownerId, actorId: actor.id, detail: { department, team, version },
        }, now, tx)) throw new LeadError(409, 'WRITE_CONFLICT');
        await audit(actor, {
          action: 'crm.pool.' + event, targetType: 'crm_account', targetId: account.id,
          before: { ownerId: account.ownerId, version: account.version }, after: { ownerId, department, team, version: updated.version },
        }, now, tx);
        return {
          account: updated, now,
          quota: {
            holding: used.holding + 1, holdingLimit, claimedThisMonth: used.claimedThisMonth + 1, monthlyClaimLimit,
            holdingLeft: holdingLimit - used.holding - 1, monthlyLeft: monthlyClaimLimit - used.claimedThisMonth - 1,
          },
        };
      });
    });
  }

  // Read before the transaction opens, which must not wait for a second connection.
  async function entryState() {
    await ensurePoolKeys(db);
    return { feed: await readLedgerFeed(run, clock()), calendar: await settings.calendar() };
  }

  // What a voluntary return and a forced entry have in common once the right to do it is settled.
  async function leave(facts: PoolFacts, { feed, calendar }: Awaited<ReturnType<typeof entryState>>, status: 400 | 409,
    event: 'return' | 'force', reason: PoolReason, version: number, actor: CrmActor, now: Date, tx: Tx) {
    const { account } = facts;
    if (account.mergedIntoId) throw new LeadError(409, 'ACCOUNT_MERGED');
    if (account.version !== version) throw new LeadError(409, 'VERSION_CONFLICT');
    // A lock that is known already is a better answer than a pause.
    refuse(status, hardLock(facts, now, calendar));
    if (facts.openDeal) throw new PoolBlocked(status, 'OPEN_DEAL', '该客户仍有在途商机，请先完成输赢登记或转交商机。');
    if (!feed.ready) {
      throw new PoolBlocked(503, 'POOL_ENTRY_PAUSED', '上游成交数据同步中断、缺失或已超过 24 小时，暂停进入公海，恢复后可重试。', { feed: feed.reason });
    }
    const { released, version: poolVersion } = await store.enter(facts, event, reason, actor.id, now, tx);
    await audit(actor, {
      action: 'crm.pool.' + event, targetType: 'crm_account', targetId: account.id,
      before: { ownerId: account.ownerId, version: account.version }, after: { ownerId: '0', version: released.version, reason },
    }, now, tx);
    return poolVersion;
  }

  const insights = createPoolInsights(run, people.names, authorize, clock);

  const actions = {
    ...insights,

    async poolMetadata(actor: CrmActor, raw: unknown) {
      strictInput(raw, []);
      const scoped = await authorize(actor, 'pool.read');
      const now = clock();
      const { value, version } = await policy.current();
      const { reason: _reason, ...figures } = value;
      const [used, feed, granted] = await Promise.all([
        store.usage(actor.id, now, await settings.calendar()), readLedgerFeed(run, now), settings.granted(actor, POOL_ACTIONS),
      ]);
      return {
        policy: figures, policyVersion: version, quota: used, actions: granted, productLines: scoped.productLines,
        // Shown for information. None of the three can be switched off.
        hardLocks: { recentDealDays: POOL_LOCK_DAYS, overseasIsolated: true, maskedBeforeClaim: true }, dormantDays: DORMANT_DAYS,
        entry: { paused: !feed.ready, reason: feed.reason, syncedAt: feed.syncedAt },
        returnReasons: labels(RETURN_REASONS), forceReasons: labels(FORCE_REASONS), grades: ACCOUNT_GRADES,
      };
    },

    async listPool(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, [...FILTERS, 'page', 'pageSize']);
      const { page, pageSize } = pageOf(input);
      // Refuses a phone number or an address outright. The match below covers name and code only.
      const keyword = optionalText(input, 'keyword', 60);
      const scoped = await authorize(actor, 'pool.read');
      const now = clock();
      const binds = new Binds();
      const parts = [poolScope(scoped, binds, now)];
      const equal = (column: string, value: string | null) => { if (value) parts.push(column + ' = ' + binds.add(value)); };
      equal('crm_accounts.region_code', optionalText(input, 'region', 80));
      equal('crm_accounts.product_line', optionalText(input, 'productLine', 80));
      equal('crm_accounts.grade', input.grade === undefined ? null : oneOf(input.grade, ACCOUNT_GRADES));
      equal('r.reason', input.reason === undefined ? null : oneOf(input.reason, Object.keys(POOL_REASONS) as PoolReason[]));
      if (keyword) {
        const pattern = binds.add('%' + keyword.replace(/[\\%_]/g, '\\$&') + '%');
        parts.push('(crm_accounts.name ILIKE ' + pattern + ' OR crm_accounts.account_code ILIKE ' + pattern + ')');
      }
      const where = POOL_FROM + parts.join(' AND ');
      const [count] = await run('SELECT count(*)::int AS total' + where, [...binds.values]);
      const cooldownSql = ', (SELECT c.claimable_at FROM crm_pool_cooldowns c WHERE c.account_id = crm_accounts.id AND c.user_id = ' +
        binds.add(scoped.id) + '::bigint AND c.claimable_at > ' + binds.add(now.toISOString()) + '::timestamptz) AS claimable_at';
      const rows = await run('SELECT ' + POOL_COLUMNS + cooldownSql + where + ' ORDER BY r.entered_at DESC, crm_accounts.id DESC LIMIT ' + binds.add(pageSize) +
        '::int OFFSET ' + binds.add((page - 1) * pageSize) + '::int', binds.values);
      return { page, pageSize, total: Number(count.total), items: rows.map(row => publicPoolItem(row, now)) };
    },

    async getPoolAccount(actor: CrmActor, raw: unknown) {
      const accountId = requiredId(strictInput(raw, ['accountId']), 'accountId');
      const scoped = await authorize(actor, 'pool.read');
      const now = clock();
      const binds = new Binds();
      const where = poolScope(scoped, binds, now);
      const [row] = await run('SELECT ' + POOL_COLUMNS + POOL_FROM + where + ' AND crm_accounts.id = ' + binds.add(accountId) + '::bigint', binds.values);
      if (!row) throw new CrmDenied();
      const events = await run('SELECT action, actor_id, detail, created_at FROM crm_pool_events WHERE account_id = $1::bigint ' +
        "AND action IN ('enter', 'return', 'force', 'claim', 'assign', 'release') ORDER BY id DESC LIMIT 50", [accountId]);
      const names = await people.names(events.map(event => String(event.actor_id)));
      const claimableAt = await store.cooldown(accountId, actor.id, now);
      return {
        item: publicPoolItem(row, now, claimableAt), claimableAt,
        history: events.map(({ action, actor_id: by, detail, created_at: at }) => {
          const { reason } = detail as Row;
          return {
            action: String(action), at: iso(at), actorName: String(by) === '0' ? null : names.get(String(by)) ?? UNNAMED,
            reasonLabel: reason ? reasonLabel(reason) : null,
          };
        }),
      };
    },

    // Customers of the member that come to the end of their period. A note takes them off this list at once.
    async poolReminders(actor: CrmActor, raw: unknown) {
      strictInput(raw, []);
      const scoped = await authorize(actor, 'pool.read');
      const now = clock();
      const [{ value }, calendar] = [await policy.current(), await settings.calendar()];
      const expiring = await readExpiring(run, now, value.reminderDays, { ownerId: actor.id });
      return {
        items: expiring.filter(({ account }) => scoped.productLines.includes(account.productLine)).map(({ account, dueAt }) => ({
          accountId: account.id, accountCode: account.accountCode, name: account.name, dueAt,
          workdaysLeft: Math.ceil(workingHoursBetween(now, dueAt, calendar) / 24),
        })),
      };
    },

    async claimPoolAccount(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, ['accountId', 'version']);
      const accountId = requiredId(input, 'accountId');
      const version = versionOf(input);
      const scoped = await authorize(actor, 'pool.claim');
      const { account, quota, now } = await handOver(scoped, scoped, accountId, version, 'claim');
      return { account: publicAccount(account, now), quota };
    },

    async returnToPool(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, ['accountId', 'version', 'reason']);
      const accountId = requiredId(input, 'accountId');
      const version = versionOf(input);
      const reason = reasonOf<ReturnReason>(input, RETURN_REASONS);
      const scoped = await authorize(actor, 'pool.return');
      return guarded('return', accountId, actor.id, actor, async () => {
        const state = await entryState();
        return transact(async tx => {
          const facts = await store.lock(accountId, tx);
          // Somebody else's customer answers like a missing one, whatever the role.
          if (!facts || facts.account.ownerId !== actor.id || !scoped.productLines.includes(scopeKey(facts.account.productLine))) {
            throw new CrmDenied('RETURN_OWNER_ONLY');
          }
          const now = clock();
          const { value: { cooldownDays } } = await policy.current(tx);
          const poolVersion = await leave(facts, state, 400, 'return', reason, version, actor, now, tx);
          const claimableAt = new Date(now.getTime() + cooldownDays * DAY).toISOString();
          await run('INSERT INTO crm_pool_cooldowns (account_id, user_id, claimable_at, created_at) VALUES ($1::bigint, $2::bigint, ' +
            '$3::timestamptz, $4::timestamptz) ON CONFLICT (account_id, user_id) DO UPDATE SET claimable_at = $3::timestamptz, ' +
            'created_at = $4::timestamptz', [accountId, actor.id, claimableAt, now.toISOString()], tx);
          return { accountId, version: poolVersion, claimableAt };
        });
      });
    },

    // An administrator puts a customer into the pool although it has an owner. The locks apply without exception.
    async forcePoolEntry(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, ['accountId', 'version', 'reason']);
      const accountId = requiredId(input, 'accountId');
      const version = versionOf(input);
      const reason = reasonOf<ForceReason>(input, FORCE_REASONS);
      const scoped = await authorize(actor, 'pool.force');
      return guarded('force', accountId, '0', actor, async () => {
        const state = await entryState();
        return transact(async tx => {
          await accounts.account(scoped, accountId, 'approve', tx);
          const facts = await store.lock(accountId, tx);
          if (!facts) throw new CrmDenied();
          return { accountId, version: await leave(facts, state, 409, 'force', reason, version, actor, clock(), tx) };
        });
      });
    },

    // Who could take this customer, with what they hold already.
    async poolAssignees(actor: CrmActor, raw: unknown) {
      const accountId = requiredId(strictInput(raw, ['accountId']), 'accountId');
      const scoped = await authorize(actor, 'pool.assign');
      const territory = await territoryOf(scoped, accountId);
      const manager = { ...scoped, roles: scoped.roles.filter(role => APPROVERS.includes(role)) };
      const members = (await people.candidates(territory, 'owner')).filter(member => canAccess(manager, recordFor(member, territory)));
      const names = await people.names(members.map(member => member.id));
      const now = clock();
      const [{ value }, calendar] = [await policy.current(), await settings.calendar()];
      const items = [];
      for (const { id, department, team } of members) {
        const { holding, claimedThisMonth } = await store.usage(id, now, calendar);
        items.push({
          id, name: names.get(id) ?? UNNAMED, department, team, holding, holdingLimit: value.holdingLimit, claimedThisMonth,
          monthlyClaimLimit: value.monthlyClaimLimit, claimableAt: await store.cooldown(accountId, id, now),
          available: holding < value.holdingLimit && claimedThisMonth < value.monthlyClaimLimit,
        });
      }
      return { items };
    },

    async assignPoolAccount(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, ['accountId', 'version', 'ownerId']);
      const accountId = requiredId(input, 'accountId');
      const version = versionOf(input);
      const ownerId = requiredId(input, 'ownerId');
      const scoped = await authorize(actor, 'pool.assign');
      // Check the customer before the directory, so that nobody can probe members through this action.
      const receiver = await people.owner(scoped, ownerId, await territoryOf(scoped, accountId), true);
      const { account, quota, now } = await handOver(scoped, receiver, accountId, version, 'assign');
      const quiet = Math.floor((now.getTime() - Date.parse(account.lastFollowAt ?? account.createdAt)) / DAY);
      // The handover is committed by now. A failing message is reported and does not undo it.
      let notified = true;
      try {
        await deps.notify({
          domain: 'crm', objectId: 'account-' + account.id, eventType: 'status_change', channel: 'feishu', recipientUserId: receiver.id,
          dedupeKey: ['crm-pool-assign', account.id, version].join(':'), title: '公海客户交接', actionUrl: '/crm/accounts?accountId=' + account.id,
          summary: redactContactData(account.name) + '，' + account.grade + ' 级，已沉睡 ' + quiet + ' 天，历史成交' +
            dealBand(account.historicalDealAmount) + '。已指派给你，请尽快跟进。',
        });
      } catch {
        notified = false;
      }
      const ownerName = (await people.names([receiver.id])).get(receiver.id) ?? UNNAMED;
      return { accountId, ownerId: receiver.id, ownerName, quota, notified };
    },

    async listPoolEvents(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, ['accountId', 'action', 'page', 'pageSize']);
      const { page, pageSize } = pageOf(input);
      const accountId = optionalId(input, 'accountId');
      const action = input.action === undefined ? null : oneOf(input.action, POOL_EVENTS);
      const scoped = await authorize(actor, 'pool.audit_read');
      const binds = new Binds();
      const parts = ['crm_accounts.product_line = ANY(' + binds.add(scoped.productLines) + '::text[])'];
      if (!seesAllRegions(scoped)) parts.push('crm_accounts.region_code = ' + binds.add(scoped.region));
      if (accountId) parts.push('e.account_id = ' + binds.add(accountId) + '::bigint');
      if (action) parts.push('e.action = ' + binds.add(action));
      const rows = await run('SELECT e.id, e.action, e.account_id, e.user_id, e.actor_id, e.detail, e.created_at, crm_accounts.name FROM crm_pool_events e ' +
        'JOIN crm_accounts ON crm_accounts.id = e.account_id WHERE ' + parts.join(' AND ') + ' ORDER BY e.created_at DESC, e.id DESC LIMIT ' +
        binds.add(pageSize + 1) + '::int OFFSET ' + binds.add((page - 1) * pageSize) + '::int', binds.values);
      const shown = rows.slice(0, pageSize);
      const names = await people.names(shown.flatMap(row => [String(row.user_id), String(row.actor_id)]));
      const nameOf = (id: unknown) => String(id) === '0' ? null : names.get(String(id)) ?? UNNAMED;
      return {
        page, pageSize, hasMore: rows.length > pageSize,
        items: shown.map(row => ({
          id: String(row.id), action: String(row.action), accountId: String(row.account_id), maskedName: maskName(row.name),
          memberName: nameOf(row.user_id), actorName: nameOf(row.actor_id), detail: row.detail as Row, at: iso(row.created_at),
        })),
      };
    },

    async getPoolPolicy(actor: CrmActor, raw: unknown) {
      strictInput(raw, []);
      await authorize(actor, 'pool.read');
      const { value, version } = await policy.current();
      const editable = (await settings.granted(actor, ['pool.policy_write'])).length > 0;
      const entries = editable ? await policy.history() : [];
      const names = await people.names(entries.map(entry => String(entry.actor)));
      return {
        value, version, editable,
        history: entries.map(entry => ({
          version: Number(entry.version), value: entry.payload, operation: String(entry.operation),
          actorName: names.get(String(entry.actor)) ?? UNNAMED, at: iso(entry.time),
        })),
      };
    },

    async updatePoolPolicy(actor: CrmActor, raw: unknown) {
      const change = policy.parseChange(raw);
      const scoped = await authorize(actor, 'pool.policy_write');
      return transact(async tx => {
        const before = await policy.current(tx);
        const { value, version } = await policy.change(scoped, change, tx);
        await audit(actor, {
          action: 'crm.pool.policy_change', targetType: 'crm_pool_policy', targetId: 'pool_policy', before, after: { value, version },
        }, clock(), tx);
        return { value, version };
      });
    },

    async rollbackPoolPolicy(actor: CrmActor, raw: unknown) {
      const { reason, ...target } = policy.parseRollback(raw);
      const scoped = await authorize(actor, 'pool.policy_write');
      return transact(async tx => {
        const before = await policy.current(tx);
        const { value, version } = await policy.rollback(scoped, target, tx);
        await audit(actor, {
          action: 'crm.pool.policy_rollback', targetType: 'crm_pool_policy', targetId: 'pool_policy', before,
          after: { value, version, targetVersion: target.targetVersion, reason },
        }, clock(), tx);
        return { value, version };
      });
    },
  };

  return {
    actions, settings, policy, store, authorize,

    // Takes in dormant customers that have no owner and puts back what a later import has locked. It never touches
    // the customer of a member, however long it has been quiet.
    async scan() {
      const now = clock();
      const result = { entered: 0, released: 0, paused: false };
      await ensurePoolKeys(db);
      const calendar = await settings.calendar();
      for (const id of await store.misplaced(now, SCAN_LIMIT)) {
        await transact(async tx => {
          const facts = await store.lock(id, tx);
          const lock = facts && hardLock(facts, now, calendar);
          if (facts?.record?.status !== 'available' || !lock && facts.account.ownerId === '0') return;
          await store.release(facts, lock?.code ?? 'OWNER_ASSIGNED', now, tx);
          result.released++;
        });
      }
      if (!(await readLedgerFeed(run, now)).ready) return { ...result, paused: true };
      for (const id of await store.dormant(now, SCAN_LIMIT)) {
        await transact(async tx => {
          const facts = await store.lock(id, tx);
          if (!facts || facts.account.ownerId !== '0' || facts.record?.status === 'available' || facts.openDeal ||
              facts.account.mergedIntoId || hardLock(facts, now, calendar)) return;
          await store.enter(facts, 'enter', 'dormant_unowned', '0', now, tx);
          result.entered++;
        });
      }
      return result;
    },
  };
}

export type PoolService = ReturnType<typeof createPoolService>;
