import { CrmDenied, requireWritable, type ActorReader, type CrmActor } from '../../access';
import type { Account, AccountStore } from '../../account-store';
import { LeadError, oneOf, requiredId, strictInput } from '../../lead-input';
import { isSeller } from '../../lead-people';
import type { Tx } from '../../lead-store';
import type { Policy } from './policy';

type UnionReader = (id: string) => Promise<string | null>;
export const canManage = (actor: CrmActor, account: Pick<Account, 'ownerId'>) =>
  actor.roles.includes('crm_admin') || (actor.id === account.ownerId && isSeller(actor));

export function governanceTeam(store: AccountStore, policy: Policy, read: ActorReader, unionId: UnionReader, clock: () => Date) {
  async function validateMember(userId: string, level: string, account: Account, tx: Tx) {
    const member = await policy.authorize(await read(userId), level === 'collaborate' ? 'deal.write' : 'account.read', tx);
    oneOf(level, (await policy.settings(tx)).levels);
    if (!member.productLines.includes(account.productLine)) throw new CrmDenied('COLLABORATOR_OUT_OF_SCOPE');
    if (level === 'collaborate') requireWritable(member);
    const union = await unionId(userId);
    if (!union) throw new LeadError(409, 'UNION_ID_UNAVAILABLE');
    return union;
  }

  async function authorize(session: CrmActor, accountId: string, tx: Tx) {
    const actor = await policy.authorize(session, 'account.collaborator', tx);
    const account = await store.account(actor, accountId, 'manage', tx);
    if (!canManage(actor, account)) throw new CrmDenied();
    return account;
  }

  async function change(session: CrmActor, raw: unknown, remove: boolean) {
    const input = strictInput(raw, remove ? ['accountId', 'userId'] : ['accountId', 'userId', 'accessLevel']);
    const accountId = requiredId(input, 'accountId');
    const userId = requiredId(input, 'userId');
    return store.transact(async tx => {
      const account = await authorize(session, accountId, tx);
      if (userId === account.ownerId && !remove) throw new LeadError(409, 'COLLABORATOR_IS_OWNER');
      const level = remove ? null : oneOf(input.accessLevel, (await policy.settings(tx)).levels);
      const union = level ? await validateMember(userId, level, account, tx) : null;
      const found = await store.run(`SELECT id, user_id, user_union_id, access_level FROM crm_account_collaborators
        WHERE account_id = $1::bigint AND (user_id = $2::bigint OR user_union_id = $3) FOR UPDATE`, [accountId, userId, union], tx);
      const before = found[0];
      if (found.length > 1 || before && (String(before.user_id) !== userId || union && before.user_union_id !== union)) {
        throw new LeadError(409, 'COLLABORATOR_IDENTITY_CONFLICT');
      }
      const previous = before?.access_level ?? null;
      if (previous !== level) {
        const now = clock();
        if (remove) {
          await store.run('DELETE FROM crm_account_collaborators WHERE account_id = $1::bigint AND user_id = $2::bigint',
            [accountId, userId], tx);
        } else {
          await store.run(`INSERT INTO crm_account_collaborators
            (account_id, user_id, user_union_id, access_level, granted_by, created_at)
            VALUES ($1::bigint, $2::bigint, $3, $4, $5::bigint, $6::timestamptz)
            ON CONFLICT (account_id, user_union_id) DO UPDATE SET
              access_level = EXCLUDED.access_level, granted_by = EXCLUDED.granted_by, created_at = EXCLUDED.created_at`,
          [accountId, userId, union, level, session.id, now.toISOString()], tx);
        }
        await store.audit(session, {
          action: remove ? 'crm.account.collaborator_remove' : 'crm.account.collaborator_set',
          targetType: 'crm_account', targetId: accountId, before: { userId, accessLevel: previous }, after: { userId, accessLevel: level },
        }, now, tx);
        await authorize(session, accountId, tx);
        // Delivered at commit only. Readers use no stored grant and repeat the scope check before responding.
        if (before) await store.run("SELECT pg_notify('crm_account_access_changed', $1)", [accountId + ':' + userId], tx);
      }
      return remove ? { accountId, userId, removed: !!before } : { accountId, userId, accessLevel: level };
    });
  }

  return { authorize, validateMember, change };
}

export type Team = ReturnType<typeof governanceTeam>;
