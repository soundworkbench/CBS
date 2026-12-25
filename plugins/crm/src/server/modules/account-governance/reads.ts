import type { Database } from '@nocobase/database';
import { maskCode } from '../../../shared/account-domain';
import { CrmDenied, withoutReadOnlyRoles, type ActorReader, type CrmActor } from '../../access';
import { createAccountDigest } from '../../account-digest';
import type { AccountService } from '../../account-service';
import { accountScope, publicAccount, publicContact, toContact, type AccountStore } from '../../account-store';
import { createDealSettings } from '../../deal-settings';
import { requiredId, strictInput } from '../../lead-input';
import { canAccess, createPeople } from '../../lead-people';
import { Binds } from '../../lead-store';
import type { Policy } from './policy';
import { canManage } from './team';
import { accountView, maskedText } from './view';

export function governanceReads(db: Database, read: ActorReader, accounts: AccountService,
  store: AccountStore, policy: Policy, clock: () => Date) {
  const people = createPeople(db, read);
  const digest = createAccountDigest(store.run, createDealSettings(store.run), people.names);
  const view = accountView(store, policy, clock);
  const restricted = (actor: CrmActor, account: Parameters<typeof canAccess>[1]) =>
    actor.impersonating || !canAccess(withoutReadOnlyRoles(actor), account);

  async function visible(actor: CrmActor, ids: string[]) {
    if (!ids.length) return new Set<string>();
    const binds = new Binds();
    const rows = await store.run('SELECT id FROM crm_accounts WHERE id = ANY(' + binds.add(ids) + '::bigint[]) AND ' +
      accountScope(actor, 'read', binds), binds.values);
    return new Set(rows.map(row => String(row.id)));
  }

  async function present(actor: CrmActor, accounts: ReturnType<typeof publicAccount>[]) {
    if (!accounts.length) return [];
    const ids = accounts.map(account => account.id);
    const binds = new Binds();
    const counts = await store.run('SELECT parent_group_id, count(*)::int AS total FROM crm_accounts WHERE parent_group_id = ANY(' +
      binds.add(ids) + '::bigint[]) AND merged_into_id IS NULL AND ' + accountScope(actor, 'read', binds) +
      ' GROUP BY parent_group_id', binds.values);
    const children = new Map(counts.map(row => [String(row.parent_group_id), Number(row.total)]));
    const parents = await visible(actor, accounts.flatMap(item => item.parentGroupId ? [item.parentGroupId] : []));
    const items = await digest(actor, await people.named(accounts));
    const allowed = await visible(await policy.authorize(actor, 'account.read'), ids);
    if (allowed.size !== ids.length) throw new CrmDenied();
    return items.map(item => {
      const childCount = children.get(item.id) ?? 0;
      const common = { ...item, childCount, isGroup: childCount > 0, signable: !childCount && item.status === 'active',
        parentGroupId: item.parentGroupId && parents.has(item.parentGroupId) ? item.parentGroupId : null };
      if (!restricted(actor, item)) return common;
      return {
        ...common, name: maskedText(item.name), legalEntityName: maskedText(item.legalEntityName),
        ownerName: null, createdBy: null, ownerId: null, lastNote: null, lastNoteBy: null, creditCode: maskCode(item.creditCode),
        erpBpCode: null, erpSummary: { ...item.erpSummary, bpCode: null }, partnerKinds: [], mergedIntoId: null,
        bgName: null, bgRegionFocus: null, buName: null,
      };
    });
  }

  async function listAccounts(session: CrmActor, input: unknown) {
    const actor = await policy.authorize(session, 'account.read');
    const result = await view.list(actor, input);
    return { ...result, items: await present(actor, result.items) };
  }

  async function getAccount(session: CrmActor, raw: unknown) {
    const actor = await policy.authorize(session, 'account.read');
    const id = requiredId(strictInput(raw, ['accountId']), 'accountId');
    const account = await store.account(actor, id, 'read');
    const masked = restricted(actor, account);
    const references = new Binds();
    const partners = masked ? [] : await store.run(`SELECT l.kind, l.notes, crm_accounts.id, crm_accounts.name
      FROM crm_account_links l JOIN crm_accounts ON l.partner_id = crm_accounts.id WHERE l.account_id = ` +
      references.add(id) + '::bigint AND ' + accountScope(actor, 'read', references) + ' ORDER BY l.id', references.values);
    const parentScope = new Binds();
    const [parent] = !masked && account.parentGroupId ? await store.run('SELECT id, name FROM crm_accounts WHERE id = ' +
      parentScope.add(account.parentGroupId) + '::bigint AND ' + accountScope(actor, 'read', parentScope), parentScope.values) : [];
    const creators = await people.names(masked ? [] : [account.createdBy]);
    const binds = new Binds();
    const members = await store.run('SELECT user_id, access_level FROM crm_account_collaborators WHERE account_id = ' +
      binds.add(id) + '::bigint AND account_id IN (SELECT id FROM crm_accounts WHERE ' + accountScope(actor, 'read', binds) +
      ') ORDER BY id', binds.values);
    let manage = false;
    if (!masked && canManage(actor, account)) {
      try {
        manage = canManage(await policy.authorize(actor, 'account.collaborator'), account);
      } catch (error) {
        if (!(error instanceof CrmDenied)) throw error;
      }
    }
    const [summary] = await present(actor, [publicAccount(account, clock())]);
    return {
      account: { ...summary, createdByName: creators.get(account.createdBy) ?? null },
      parent: parent ? { id: String(parent.id), name: parent.name, masked: false } : null,
      partners: partners.map(row => ({
        partnerId: String(row.id), partner: { id: String(row.id), name: row.name, masked: false }, kind: row.kind, notes: row.notes,
      })),
      collaborators: members.map((row, i) => ({
        userId: manage ? String(row.user_id) : null, userName: '成员' + (i + 1), accessLevel: row.access_level,
      })),
      canManageCollaborators: manage,
    };
  }

  async function listContacts(session: CrmActor, raw: unknown) {
    const actor = await policy.authorize(session, 'account.read');
    const id = requiredId(strictInput(raw, ['accountId']), 'accountId');
    const account = await store.account(actor, id, 'read');
    const binds = new Binds();
    const rows = await store.run('SELECT * FROM crm_contacts WHERE account_id = ' + binds.add(id) +
      '::bigint AND account_id IN (SELECT id FROM crm_accounts WHERE ' + accountScope(actor, 'read', binds) +
      ') ORDER BY is_departed, id', binds.values);
    const masked = restricted(actor, account);
    const ids = new Set(rows.map(row => String(row.id)));
    const creators = await people.names(masked ? [] : rows.map(row => String(row.created_by)));
    const items = rows.map((row, i) => {
      const contact = publicContact(toContact(row));
      if (masked) return {
        id: 'C' + (i + 1), name: '联系人' + (i + 1), decisionRole: contact.decisionRole, isDeparted: contact.isDeparted,
        linkedDealIds: [], reportsToContactId: null, phoneMasked: null, emailMasked: null, imHandleMasked: null,
      };
      return { ...contact, createdByName: creators.get(contact.createdBy) ?? null,
        reportsToContactId: contact.reportsToContactId && ids.has(contact.reportsToContactId) ? contact.reportsToContactId : null };
    });
    await store.account(await policy.authorize(actor, 'account.read'), id, 'read');
    return { accountId: id, items, total: items.length };
  }

  async function accountTree(session: CrmActor, raw: unknown) {
    const actor = await policy.authorize(session, 'account.read');
    const result = await accounts.accountTree(actor, raw);
    const ids: string[] = [];
    function visit(node: typeof result.roots[number]['children'][number]) {
      if (node.name) node.name = maskedText(node.name);
      for (const leaf of node.accounts) {
        ids.push(leaf.id);
        leaf.ownerName = null;
        leaf.ownerId = '';
        leaf.name = maskedText(leaf.name);
      }
      node.children.forEach(visit);
    }
    result.roots.forEach(visit);
    if ((await visible(await policy.authorize(actor, 'account.read'), ids)).size !== ids.length) throw new CrmDenied();
    return result;
  }

  return { listAccounts, getAccount, listContacts, accountTree, exportAccounts: view.exportAccounts };
}
