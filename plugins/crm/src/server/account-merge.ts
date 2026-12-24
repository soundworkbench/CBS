import { requireWritable, type CrmActor } from './access';
import { publicAccount, type Account, type AccountStore } from './account-store';
import { LeadError, requiredId, strictInput, type Input } from './lead-input';
import type { Row, Tx } from './lead-store';

type Blocker = 'ERP_CODE_MISMATCH' | 'CREDIT_CODE_MISMATCH' | 'ENTITY_ISOLATED' | 'LEGAL_ENTITY_MISMATCH' |
  'NO_EQUITY_RELATION' | 'SCOPE_MISMATCH' | 'SOURCE_IS_GROUP' | 'CONTACT_PHONE_CONFLICT';

const plain = (name: string) => name.normalize('NFKC').replace(/\s/g, '').toLowerCase();
const differ = (a: string | null, b: string | null) => !!a && !!b && a !== b;
const later = (a: string | null, b: string | null) => !a || b && b > a ? b : a;

function mergeInput(raw: unknown, versions: boolean) {
  const input = strictInput(raw, ['sourceId', 'targetId', ...(versions ? ['sourceVersion', 'targetVersion'] : [])]);
  const [sourceId, targetId] = [requiredId(input, 'sourceId'), requiredId(input, 'targetId')];
  if (sourceId === targetId) throw new LeadError(400, 'INVALID_ARGUMENTS');
  return { input, sourceId, targetId };
}

function requireVersion(input: Input, key: string, account: Account) {
  if (!Number.isSafeInteger(input[key]) || Number(input[key]) < 1) throw new LeadError(400, 'VERSION_REQUIRED');
  if (account.version !== input[key]) throw new LeadError(409, 'VERSION_CONFLICT');
}

export function createMergeActions(store: AccountStore, clock: () => Date) {
  const { run } = store;

  async function references(source: Account, target: Account, tx: Tx) {
    const ids = [source.id, target.id];
    const contacts = await run('SELECT id, account_id, phone_normalized FROM crm_contacts WHERE account_id = $1::bigint ORDER BY id', [source.id], tx);
    const conflicts = await run('SELECT s.id FROM crm_contacts s JOIN crm_contacts t ON t.phone_normalized = s.phone_normalized ' +
      'WHERE s.account_id = $1::bigint AND t.account_id = $2::bigint ORDER BY s.id', ids, tx);
    const collaborators = await run('SELECT user_id, access_level FROM crm_account_collaborators WHERE account_id = $1::bigint ORDER BY id', [source.id], tx);
    const links = await run('SELECT account_id, partner_id, kind, notes FROM crm_account_links ' +
      'WHERE account_id = $1::bigint OR partner_id = $1::bigint ORDER BY id', [source.id], tx);
    const leads = await run('SELECT id FROM crm_leads WHERE account_id = $1::bigint ORDER BY id', [source.id], tx);
    const deals = await run('SELECT id FROM crm_deals WHERE account_id = $1::bigint ORDER BY id', [source.id], tx);
    const children = await run('SELECT id FROM crm_accounts WHERE parent_group_id = $1::bigint AND merged_into_id IS NULL', [source.id], tx);
    const text = (rows: Row[], key: string) => rows.map(row => String(row[key]));
    return {
      contactIds: text(contacts, 'id'), conflictingContactIds: text(conflicts, 'id'), leadIds: text(leads, 'id'),
      dealIds: text(deals, 'id'),
      childIds: text(children, 'id'),
      collaborators: collaborators.map(row => ({ userId: String(row.user_id), accessLevel: String(row.access_level) })),
      partnerLinks: links.map(row => ({
        accountId: String(row.account_id), partnerId: String(row.partner_id), kind: String(row.kind), notes: row.notes ?? null,
      })),
    };
  }

  type References = Awaited<ReturnType<typeof references>>;

  // A shared name proves nothing. Only wholly owned files of one legal entity in one group are the same customer.
  function blockersOf(source: Account, target: Account, refs: References) {
    const checks: [Blocker, boolean][] = [
      ['ERP_CODE_MISMATCH', differ(source.erpBpCode, target.erpBpCode)],
      ['CREDIT_CODE_MISMATCH', differ(source.creditCode, target.creditCode)],
      ['ENTITY_ISOLATED', source.entityIsolated || target.entityIsolated],
      ['LEGAL_ENTITY_MISMATCH', plain(source.legalEntityName) !== plain(target.legalEntityName)],
      ['NO_EQUITY_RELATION', !source.parentGroupId || source.parentGroupId !== target.parentGroupId ||
        source.ownershipType !== 'wholly_owned' || target.ownershipType !== 'wholly_owned'],
      ['SCOPE_MISMATCH', source.region !== target.region || source.productLine !== target.productLine],
      ['SOURCE_IS_GROUP', refs.childIds.length > 0],
      ['CONTACT_PHONE_CONFLICT', refs.conflictingContactIds.length > 0],
    ];
    return checks.flatMap(([code, hit]) => hit ? [code] : []);
  }

  const mergedFields = (source: Account, target: Account) => ({
    erpBpCode: target.erpBpCode ?? source.erpBpCode, creditCode: target.creditCode ?? source.creditCode,
    historicalDealAmount: target.historicalDealAmount + source.historicalDealAmount,
    activeDealCount: target.activeDealCount + source.activeDealCount,
    lastDealAt: later(target.lastDealAt, source.lastDealAt), lastFollowAt: later(target.lastFollowAt, source.lastFollowAt),
    hasOverseasDeal: target.hasOverseasDeal || source.hasOverseasDeal,
  });

  async function load(actor: CrmActor, sourceId: string, targetId: string, tx: Tx) {
    // One lock order for every multi-account write.
    await store.lock('account-tree', tx);
    await run('SELECT id FROM crm_accounts WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE', [[sourceId, targetId]], tx);
    const source = await store.account(actor, sourceId, 'approve', tx);
    const target = await store.account(actor, targetId, 'approve', tx);
    const refs = await references(source, target, tx);
    return { source, target, refs, blockers: blockersOf(source, target, refs) };
  }

  return {
    async previewMergeAccounts(actor: CrmActor, raw: unknown) {
      requireWritable(actor);
      const { sourceId, targetId } = mergeInput(raw, false);
      return store.transact(async tx => {
        const { source, target, refs, blockers } = await load(actor, sourceId, targetId, tx);
        const now = clock();
        return {
          allowed: !blockers.length, blockers, conflictingContactIds: refs.conflictingContactIds,
          source: publicAccount(source, now, refs.childIds.length), target: publicAccount(target, now),
          result: mergedFields(source, target),
          migration: {
            contacts: refs.contactIds.length, collaborators: refs.collaborators.length,
            partnerLinks: refs.partnerLinks.length, leads: refs.leadIds.length, deals: refs.dealIds.length,
          },
        };
      });
    },

    async mergeAccounts(actor: CrmActor, raw: unknown) {
      requireWritable(actor);
      const { input, sourceId, targetId } = mergeInput(raw, true);
      return store.transact(async tx => {
        const { source, target, refs, blockers } = await load(actor, sourceId, targetId, tx);
        requireVersion(input, 'sourceVersion', source);
        requireVersion(input, 'targetVersion', target);
        if (blockers.length) throw new LeadError(409, blockers[0]);
        const now = clock();
        const both = [source.id, target.id];

        await run('UPDATE crm_contacts SET account_id = $2::bigint, version = version + 1, updated_at = $3::timestamptz ' +
          'WHERE account_id = $1::bigint', [...both, now.toISOString()], tx);
        // A member who already works on the target keeps the level granted there.
        await run('UPDATE crm_account_collaborators s SET account_id = $2::bigint WHERE s.account_id = $1::bigint ' +
          'AND s.user_id <> $3::bigint AND NOT EXISTS (SELECT 1 FROM crm_account_collaborators t WHERE t.account_id = $2::bigint ' +
          'AND (t.user_union_id = s.user_union_id OR t.user_id = s.user_id))', [...both, target.ownerId], tx);
        await run('DELETE FROM crm_account_collaborators WHERE account_id = $1::bigint', [source.id], tx);
        await run('UPDATE crm_account_links s SET account_id = $2::bigint WHERE s.account_id = $1::bigint ' +
          'AND s.partner_id <> $2::bigint AND NOT EXISTS (SELECT 1 FROM crm_account_links t WHERE t.account_id = $2::bigint ' +
          'AND t.partner_id = s.partner_id AND t.kind = s.kind)', both, tx);
        await run('UPDATE crm_account_links s SET partner_id = $2::bigint WHERE s.partner_id = $1::bigint ' +
          'AND s.account_id <> $2::bigint AND NOT EXISTS (SELECT 1 FROM crm_account_links t WHERE t.partner_id = $2::bigint ' +
          'AND t.account_id = s.account_id AND t.kind = s.kind)', both, tx);
        await run('DELETE FROM crm_account_links WHERE account_id = $1::bigint OR partner_id = $1::bigint', [source.id], tx);
        await run('UPDATE crm_leads SET account_id = $2::bigint WHERE account_id = $1::bigint', both, tx);
        await run('UPDATE crm_deals SET account_id = $2::bigint WHERE account_id = $1::bigint', both, tx);
        await run('UPDATE crm_accounts SET merged_into_id = $2::bigint WHERE merged_into_id = $1::bigint', both, tx);

        // The source gives up its unique codes before the target takes them over.
        const closed = await store.updateAccount(source,
          { status: 'merged', mergedIntoId: target.id, erpBpCode: null, creditCode: null }, now, tx);
        const updated = await store.updateAccount(target, mergedFields(source, target), now, tx);
        await store.audit(actor, {
          action: 'crm.account.merge', targetType: 'crm_account', targetId: target.id,
          before: { source, target, references: refs }, after: { source: closed, target: updated },
        }, now, tx);
        return {
          account: publicAccount(updated, now), mergedId: source.id,
          migrated: { contacts: refs.contactIds.length, leads: refs.leadIds.length },
        };
      });
    },
  };
}
