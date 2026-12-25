import type { Database } from '@nocobase/database';
import type { Handler } from '@nocobase/server';
import { isReadOnlyCrmRole } from '../../../shared/roles';
import { CrmDenied, withoutReadOnlyRoles, type ActorReader, type CrmActor } from '../../access';
import type { AccountService } from '../../account-service';
import { createAccountStore } from '../../account-store';
import { action, bodyOf, currentActor, queryOf } from '../../actions';
import type { DealService } from '../../deal-service';
import { optionalId, requiredId, type Input } from '../../lead-input';
import { canAccess } from '../../lead-people';
import { createLeadService } from '../../lead-service';
import { governanceContacts } from './contacts';
import { safeMerge } from './merge';
import { governancePolicy, independentAccount, registerSettings } from './policy';
import { governanceReads } from './reads';
import { ensureSnapshots, snapshotGuard } from './schema';
import { governanceTeam } from './team';

export async function install(db: Database, acl: { use(handler: Handler): void }, actions: Record<string, Handler>,
  accounts: AccountService, deals: DealService, read: ActorReader, unionId: (id: string) => Promise<string | null>,
  clock = () => new Date()) {
  const store = createAccountStore(db);
  await ensureSnapshots(store);
  acl.use(snapshotGuard);
  const policy = governancePolicy(store, read);
  const team = governanceTeam(store, policy, read, unionId, clock);
  const merge = safeMerge(store, policy, team, clock);
  const contacts = governanceContacts(store, policy, clock);
  const reads = governanceReads(db, read, accounts, store, policy, clock);
  const conversion = createLeadService(db, read, {
    now: clock, prepareDeal: deals.prepareConversion,
    async bindAccount(session, lead, requested, tx) {
      const actor = await policy.authorize(session, 'account.write', tx);
      const id = await accounts.bindAccount(actor, lead, requested, tx);
      await independentAccount(store, actor, id, tx);
      return id;
    },
  });
  type Operation = (actor: CrmActor, raw: unknown) => Promise<unknown>;
  const get = (run: Operation) => action('GET', async ctx => run(await currentActor(ctx, read), queryOf(ctx)));
  const post = (run: Operation) => action('POST', async ctx => run(await currentActor(ctx, read), bodyOf(ctx)));

  // Replace legacy handlers before the resource's action allowlist is frozen. The MCP provider only
  // exposes policy-scoped read tools and the existing follow-up flow, never merge or export.
  Object.assign(actions, {
    listAccounts: get(reads.listAccounts),
    getAccount: get(reads.getAccount),
    accountTree: get(reads.accountTree),
    listContacts: get(reads.listContacts),
    decisionOrgchart: get(contacts.chart),
    createContact: post((actor, raw) => contacts.save(actor, raw, 'createContact')),
    updateContact: post((actor, raw) => contacts.save(actor, raw, 'updateContact')),
    revealContact: post((actor, raw) => contacts.save(actor, raw, 'revealContact')),
    setCollaborator: post((actor, raw) => team.change(actor, raw, false)),
    removeCollaborator: post((actor, raw) => team.change(actor, raw, true)),
    previewMergeAccounts: post((actor, raw) => merge.execute(actor, raw, false)),
    mergeAccounts: post((actor, raw) => merge.execute(actor, raw, true)),
    accountMergeHistory: get(merge.history),
    exportAccounts: post(reads.exportAccounts),
    convertToDeal: post(conversion.convertToDeal),
    batchTransferAccounts: post(async (actor, raw) => accounts.batchTransferAccounts(await policy.authorize(actor, 'account.transfer'), raw)),
    updateAccount: post(async (session, raw) => {
      const actor = await policy.authorize(session, 'account.write');
      await independentAccount(store, actor, requiredId((raw ?? {}) as Input, 'accountId'));
      return accounts.updateAccount(actor, raw);
    }),
    createDeal: post(async (session, raw) => {
      const actor = await policy.authorize(session, 'deal.write');
      await independentAccount(store, actor, requiredId((raw ?? {}) as Input, 'accountId'));
      return deals.actions.createDeal(actor, raw);
    }),
    getDeal: get(async (session, raw) => {
      const result = await deals.actions.getDeal(session, raw);
      const id = result.deal.accountId;
      try {
        const actor = await policy.authorize(session, 'account.read');
        const account = await store.account(actor, id, 'read');
        if (!actor.impersonating && canAccess(withoutReadOnlyRoles(actor), account)) return result;
      } catch (error) {
        if (!(error instanceof CrmDenied)) throw error;
      }
      return { ...result, contacts: [], deal: { ...result.deal, account: { id, name: null, masked: true } } };
    }),
    askAccountAi: post(async (session, raw) => {
      const actor = await policy.authorize(session, 'account.read');
      const id = requiredId((raw ?? {}) as Input, 'accountId');
      await independentAccount(store, actor, id);
      const answer = await accounts.askAccountAi(actor, raw);
      await independentAccount(store, actor, id);
      return answer;
    }),
    addTimelineNote: post(async (session, raw) => {
      const id = optionalId((raw ?? {}) as Input, 'accountId');
      return deals.actions.addTimelineNote(id ? await policy.authorize(session, 'deal.write') : session, raw);
    }),
    timeline: get(async (session, raw) => {
      const id = optionalId((raw ?? {}) as Input, 'accountId');
      const actor = id ? await policy.authorize(session, 'account.read') : session;
      const result = await deals.actions.timeline(actor, raw);
      const account = id ? await store.account(actor, id, 'read') : null;
      if (actor.impersonating || actor.roles.every(isReadOnlyCrmRole) || account && !canAccess(withoutReadOnlyRoles(actor), account)) {
        return { ...result, items: result.items.map(({ at, kind, source }, i) =>
          ({ eventKey: 'E' + (i + 1), at, kind, source, actorName: null, note: null, canUndo: false })) };
      }
      return result;
    }),
  });
  for (const name of ['createAccount', 'checkAccountDedup', 'linkPartner'] as const) {
    actions[name] = post(async (actor, raw) => accounts[name](await policy.authorize(actor, 'account.write'), raw));
  }
  return () => registerSettings(db);
}
