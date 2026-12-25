import { createHmac, randomBytes } from 'node:crypto';
import { CrmDenied, type CrmActor } from '../../access';
import { toAccount, type Account, type AccountStore } from '../../account-store';
import { LeadError, requiredId, strictInput, versionOf } from '../../lead-input';
import { Binds, type Row, type Tx } from '../../lead-store';
import { independentAccount, independentScope, type Policy } from './policy';
import { conflict, relations } from './relations';
import type { Team } from './team';

const lifetime = 5 * 60000;
const pickFields = ['creditCode', 'erpBpCode', 'bgName', 'bgRegionFocus', 'buName'] as const;
const identity = (account: Account) => ({ id: account.id, version: account.version });
const latest = (a: string | null, b: string | null) => !a || (b && a < b) ? b : a;

function selections(source: Account, target: Account) {
  const patch: Partial<Account> = {};
  for (const field of pickFields) if (!target[field] && source[field]) patch[field] = source[field];
  patch.lastFollowAt = latest(source.lastFollowAt, target.lastFollowAt);
  patch.lastDealAt = latest(source.lastDealAt, target.lastDealAt);
  patch.activeDealCount = target.activeDealCount + source.activeDealCount;
  patch.historicalDealAmount = target.historicalDealAmount + source.historicalDealAmount;
  patch.hasOverseasDeal = target.hasOverseasDeal || source.hasOverseasDeal;
  const keys = ['name', 'ownerId', ...pickFields, 'lastFollowAt', 'lastDealAt', 'activeDealCount',
    'historicalDealAmount', 'hasOverseasDeal'] as const;
  const differences = keys.filter(field => source[field] !== target[field]).map(field => ({
    field, sourceFilled: source[field] != null, targetFilled: target[field] != null,
    keep: !Object.hasOwn(patch, field) || patch[field] === target[field] ? 'target' :
      patch[field] === source[field] ? 'source' : 'combined',
  }));
  return { patch, differences };
}

type Plan = Awaited<ReturnType<typeof relations>>;

async function migrate(store: AccountStore, source: Account, target: Account, plan: Plan, now: Date, tx: Tx) {
  const { mapping, teamPlan } = plan;
  const both = [source.id, target.id];
  const expectMoved = async (sql: string, args: unknown[], expected: number) => {
    const moved = await store.run(sql + ' RETURNING 1', args, tx);
    if (moved.length !== expected) conflict('REFERENCES_CHANGED');
  };
  // Lead events, recordings, deal attachments and contact links keep their original immutable keys.
  for (const [table, ids] of [['crm_contacts', mapping.contacts], ['crm_leads', mapping.leads], ['crm_deals', mapping.deals]] as const) {
    await expectMoved('UPDATE ' + table + ' SET account_id = $2::bigint, version = version + 1, updated_at = $3::timestamptz ' +
      'WHERE account_id = $1::bigint AND id = ANY($4::bigint[])', [...both, now.toISOString(), ids], ids.length);
  }
  await expectMoved(`UPDATE crm_wp_followup_drafts SET account_id = $2::bigint
    WHERE account_id = $1::bigint AND draft_id = ANY($3::text[])`, [...both, mapping.drafts], mapping.drafts.length);
  if (mapping.files.length) {
    await expectMoved(`UPDATE sw_attachments SET entity_id = $2 WHERE domain = 'crm' AND entity_type = 'account'
      AND entity_id = $1 AND id = ANY($3::text[])`, [...both, mapping.files], mapping.files.length);
  }
  await expectMoved('DELETE FROM crm_account_collaborators WHERE account_id = $1::bigint AND id = ANY($2::bigint[])',
    [source.id, teamPlan.redundant], teamPlan.redundant.length);
  await expectMoved(`UPDATE crm_account_collaborators SET account_id = $2::bigint
    WHERE account_id = $1::bigint AND id = ANY($3::bigint[])`, [...both, mapping.collaborators], teamPlan.additions.length);
  await expectMoved(`UPDATE crm_account_links SET
    account_id = CASE WHEN account_id = $1::bigint THEN $2::bigint ELSE account_id END,
    partner_id = CASE WHEN partner_id = $1::bigint THEN $2::bigint ELSE partner_id END
    WHERE (account_id = $1::bigint OR partner_id = $1::bigint) AND id = ANY($3::bigint[])`,
  [...both, mapping.partnerLinks], mapping.partnerLinks.length);
  // The timeline resolves historical audit entries through merged_into_id. Never rewrite the shared log.
  await expectMoved(`UPDATE crm_accounts SET merged_into_id = $2::bigint, version = version + 1
    WHERE merged_into_id = $1::bigint AND id = ANY($3::bigint[])`, [...both, mapping.aliases], mapping.aliases.length);
  const [remaining] = await store.run(`SELECT 1 WHERE EXISTS (SELECT 1 FROM crm_contacts WHERE account_id = $1::bigint)
    OR EXISTS (SELECT 1 FROM crm_deals WHERE account_id = $1::bigint)
    OR EXISTS (SELECT 1 FROM crm_leads WHERE account_id = $1::bigint)
    OR EXISTS (SELECT 1 FROM crm_wp_followup_drafts WHERE account_id = $1::bigint)
    OR EXISTS (SELECT 1 FROM crm_account_collaborators WHERE account_id = $1::bigint)
    OR EXISTS (SELECT 1 FROM crm_account_links WHERE account_id = $1::bigint OR partner_id = $1::bigint)`, [source.id], tx);
  if (remaining) conflict('REFERENCES_CHANGED');
}

export function safeMerge(store: AccountStore, policy: Policy, team: Team, clock: () => Date) {
  const signingKey = randomBytes(32);
  const digest = (value: unknown) => createHmac('sha256', signingKey).update(JSON.stringify(value)).digest('hex');

  async function endpoints(actor: CrmActor, ids: string[], tx: Tx) {
    const binds = new Binds();
    const rows = await store.run('SELECT * FROM crm_accounts WHERE id = ANY(' + binds.add(ids) + '::bigint[]) AND ' +
      independentScope(actor, binds) + ' ORDER BY id FOR UPDATE', binds.values, tx);
    if (rows.length !== 2) throw new CrmDenied();
    return ids.map(id => toAccount(rows.find(row => String(row.id) === id)!));
  }

  async function record(actor: CrmActor, before: Row, after: Row, mapping: Plan['mapping'], target: Account, now: Date, tx: Tx) {
    const at = now.toISOString();
    let audit: Row | undefined;
    try {
      [audit] = await store.run(`INSERT INTO sw_governance_audit_logs
        (actor_user_id, action, target_type, target_id, before_json, after_json, status, created_at)
        VALUES ($1::bigint, 'crm.account.merge', 'crm_account', $2, $3::json, $4::json, 'ok', $5::timestamptz) RETURNING id`,
      [actor.id, target.id, JSON.stringify(before), JSON.stringify(after), at], tx);
    } catch {
      throw new LeadError(503, 'AUDIT_UNAVAILABLE');
    }
    if (!audit) throw new LeadError(503, 'AUDIT_UNAVAILABLE');
    const [snapshot] = await store.run(`INSERT INTO crm_account_merge_snapshots
      (target_account_id, merged_at, audit_id, snapshot) VALUES ($1::bigint, $2::timestamptz, $3::bigint, $4::jsonb) RETURNING id`,
    [target.id, at, audit.id, JSON.stringify({ before, after, mapping })], tx);
    if (!snapshot) throw new LeadError(503, 'SNAPSHOT_UNAVAILABLE');
  }

  async function execute(session: CrmActor, raw: unknown, commit: boolean) {
    const input = strictInput(raw, ['sourceId', 'targetId', ...(commit ?
      ['sourceVersion', 'targetVersion', 'confirmed', 'previewDigest', 'expiresAt'] : [])]);
    const ids = [requiredId(input, 'sourceId'), requiredId(input, 'targetId')];
    if (ids[0] === ids[1]) throw new LeadError(400, 'INVALID_ARGUMENTS');
    const initial = await policy.authorize(session, 'account.merge');
    return store.transact(async tx => {
      await store.lock('account-tree', tx);
      const actor = await policy.authorize(initial, 'account.merge', tx);
      const [source, target] = await endpoints(actor, ids, tx);
      if (commit) {
        if (input.confirmed !== true) conflict('CONFIRMATION_REQUIRED');
        if (versionOf({ version: input.sourceVersion }) !== source.version ||
          versionOf({ version: input.targetVersion }) !== target.version) conflict('VERSION_CONFLICT');
      }
      const [group] = await store.run('SELECT 1 FROM crm_accounts WHERE parent_group_id = ANY($1::bigint[]) ' +
        'AND merged_into_id IS NULL LIMIT 1', [ids], tx);
      if (group) conflict('GROUP_MERGE_FORBIDDEN');
      const plan = await relations(store, actor, team, source, target, tx);
      const { patch, differences } = selections(source, target);
      const before = { source: identity(source), target: identity(target) };
      const now = clock();
      const expiresAt = commit ? input.expiresAt : now.getTime() + lifetime;
      const previewDigest = digest({ actor, source, target, plan, differences, expiresAt });
      if (!commit) return {
        allowed: true, ...before, sourceVersion: source.version, targetVersion: target.version,
        sourceWillDeactivate: true, differences, migration: plan.migration, conflicts: [],
        teamChanges: plan.teamPlan.additions.map((entry, index) => ({ member: 'M' + (index + 1), accessLevel: entry.level })),
        previewDigest, expiresAt,
      };
      if (typeof expiresAt !== 'number' || expiresAt <= now.getTime() || previewDigest !== input.previewDigest) {
        conflict('PREVIEW_EXPIRED');
      }
      await migrate(store, source, target, plan, now, tx);
      const closed = await store.updateAccount(source, {
        status: 'merged', mergedIntoId: target.id, creditCode: null, erpBpCode: null,
      }, now, tx);
      const updated = await store.updateAccount(target, patch, now, tx);
      const after = { source: identity(closed), target: identity(updated), differences, migration: plan.migration };
      await record(actor, before, after, plan.mapping, target, now, tx);
      await endpoints(await policy.authorize(actor, 'account.merge', tx), ids, tx);
      if (plan.teamPlan.additions.length) await team.authorize(actor, target.id, tx);
      return { account: identity(updated), mergedId: source.id, migrated: plan.migration };
    });
  }

  async function history(session: CrmActor, raw: unknown) {
    const actor = await policy.authorize(session, 'account.merge');
    const id = requiredId(strictInput(raw, ['accountId']), 'accountId');
    await independentAccount(store, actor, id);
    const binds = new Binds();
    const items = await store.run('SELECT merged_at, audit_id, snapshot FROM crm_account_merge_snapshots WHERE target_account_id = ' +
      binds.add(id) + '::bigint AND target_account_id IN (SELECT id FROM crm_accounts WHERE ' + independentScope(actor, binds) +
      ') ORDER BY merged_at DESC LIMIT 50', binds.values);
    return { items };
  }

  return { execute, history };
}
