import { CrmDenied, type CrmActor } from '../../access';
import { createContactActions } from '../../account-contacts';
import { accountScope, type AccountStore } from '../../account-store';
import { LeadError, oneOf, requiredId, strictInput, type Input } from '../../lead-input';
import { Binds, type Row } from '../../lead-store';
import { independentAccount, type Policy } from './policy';

const labels = new Map([
  ['决策人', '决策人'], ['技术评估', '技术'], ['商务采购', '采购'], ['财务付款', '财务'],
]);

// Resolve edges in this account's map only. A corrupt component cannot trigger a lookup by a foreign ID.
export function decisionChart(rows: Row[]) {
  const codes = new Map(rows.map((row, i) => [String(row.id), 'C' + (i + 1)]));
  const parents = new Map<string, string>();
  let repairRequired = false;
  for (const row of rows) {
    if (row.reports_to_contact_id == null) continue;
    const parent = String(row.reports_to_contact_id);
    if (codes.has(parent)) parents.set(String(row.id), parent);
    else repairRequired = true;
  }
  const visited = new Set<string>();
  for (const id of codes.keys()) {
    const path = new Set<string>();
    let current: string | undefined = id;
    while (current && !visited.has(current)) {
      if (path.has(current)) {
        repairRequired = true;
        let member: string = current;
        do {
          const next: string = parents.get(member)!;
          parents.delete(member);
          member = next;
        } while (member !== current);
        break;
      }
      path.add(current);
      current = parents.get(current);
    }
    for (const key of path) visited.add(key);
  }
  const nodes = rows.map(row => ({ code: codes.get(String(row.id))!, role: labels.get(String(row.decision_role)) ?? null }));
  const edges = [...parents].map(([child, parent]) => ({ from: codes.get(parent)!, to: codes.get(child)! }));
  return { nodes, edges, repairRequired };
}

export function governanceContacts(store: AccountStore, policy: Policy, clock: () => Date) {
  const guarded: AccountStore = {
    ...store,
    async account(actor, id, level, tx) {
      await independentAccount(store, actor, id, tx);
      return store.account(actor, id, level, tx);
    },
    async contact(actor, id, level, tx) {
      const binds = new Binds();
      const [row] = await store.run('SELECT account_id FROM crm_contacts WHERE id = ' + binds.add(id) +
        '::bigint AND account_id IN (SELECT id FROM crm_accounts WHERE ' + accountScope(actor, 'read', binds) + ')', binds.values, tx);
      if (!row) throw new CrmDenied();
      const account = await this.account(actor, String(row.account_id), level, tx);
      const result = await store.contact(actor, id, level, tx);
      if (account.id !== result.account.id) throw new CrmDenied();
      return result;
    },
  };

  async function save(session: CrmActor, raw: unknown, name: 'createContact' | 'updateContact' | 'revealContact') {
    const permission = name === 'revealContact' ? 'account.reveal' : 'account.write';
    const actor = await policy.authorize(session, permission);
    const input = (raw ?? {}) as Input;
    const scoped: AccountStore = {
      ...guarded,
      async contacts(accountId, tx) {
        const people = await store.contacts(accountId, tx);
        const parents = new Map(people.map(person => [person.id, person.reportsToContactId]));
        const visited = new Set<string>();
        for (let id = input.reportsToContactId ? String(input.reportsToContactId) : null; id; id = parents.get(id) ?? null) {
          if (!parents.has(id)) throw new CrmDenied('REPORT_TARGET_INVALID');
          if (visited.has(id) || id === String(input.contactId)) throw new LeadError(400, 'REPORT_CYCLE');
          visited.add(id);
        }
        return people;
      },
      async audit(subject, entry, now, tx) {
        const current = await policy.authorize(actor, permission, tx);
        const id = String((entry.after as Row)?.accountId ?? (entry.before as Row)?.accountId);
        await independentAccount(store, current, id, tx);
        if (name !== 'revealContact') {
          const settings = await policy.settings(tx);
          const decision = input.decisionRole ?? (name === 'createContact' ? '日常对接' : undefined);
          if (decision !== undefined) oneOf(decision, settings.decisionRoles);
        }
        await store.audit(subject, entry, now, tx);
      },
    };
    return createContactActions(scoped, clock)[name](actor, raw);
  }

  async function chart(session: CrmActor, raw: unknown) {
    const actor = await policy.authorize(session, 'account.read');
    const id = requiredId(strictInput(raw, ['accountId']), 'accountId');
    const binds = new Binds();
    const rows = await store.run(`SELECT c.id, c.decision_role, c.reports_to_contact_id
      FROM crm_accounts LEFT JOIN (SELECT id, account_id, decision_role, reports_to_contact_id FROM crm_contacts) c
        ON c.account_id = crm_accounts.id
      WHERE crm_accounts.id = ` + binds.add(id) + '::bigint AND ' +
      accountScope(actor, 'read', binds) + ' ORDER BY c.id', binds.values);
    if (!rows.length) throw new CrmDenied();
    const result = decisionChart(rows.filter(row => row.id != null));
    const check = new Binds();
    const [allowed] = await store.run('SELECT id FROM crm_accounts WHERE id = ' + check.add(id) +
      '::bigint AND ' + accountScope(await policy.authorize(actor, 'account.read'), 'read', check), check.values);
    if (!allowed) throw new CrmDenied();
    return result;
  }

  return { chart, save };
}
