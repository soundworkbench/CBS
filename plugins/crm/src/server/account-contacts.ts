import { CONTACT_DECISIONS } from '../shared/account-domain';
import { maskPhone, normalizePhone } from '../shared/lead-domain';
import { CrmDenied, requireWritable, type CrmActor } from './access';
import { publicContact, type AccountStore, type Contact } from './account-store';
import {
  LeadError, oneOf, optionalFlag, optionalId, optionalText, requiredId, requiredText, strictInput, versionOf, type Input,
} from './lead-input';

const FIELDS = ['name', 'title', 'department', 'decisionRole', 'phone', 'email', 'imHandle', 'reportsToContactId',
  'isDeparted', 'linkedDealIds'] as const;
type Field = typeof FIELDS[number];

function contactMethod(input: Input, key: string, pattern: RegExp, max: number, code: string) {
  const raw = input[key];
  if (raw === undefined || raw === null) return null;
  const value = typeof raw === 'string' ? raw.normalize('NFKC').trim() : undefined;
  if (value === '') return null;
  if (!value || value.length > max || !pattern.test(value)) throw new LeadError(400, code);
  return value;
}

export function phoneOf(input: Input) {
  const raw = input.phone;
  if (raw === undefined || raw === null || typeof raw === 'string' && !raw.trim()) return null;
  const phone = typeof raw === 'string' && raw.length <= 40 ? normalizePhone(raw) : undefined;
  if (!phone) throw new LeadError(400, 'INVALID_PHONE');
  return phone;
}

export const emailOf = (input: Input) => contactMethod(input, 'email',
  /^[^\s@<>,;"']+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/, 160, 'INVALID_EMAIL')?.toLowerCase() ?? null;
export const handleOf = (input: Input, key: string) =>
  contactMethod(input, key, /^[A-Za-z0-9_.@-]{2,64}$/, 64, 'INVALID_IM_HANDLE');

function dealsOf(input: Input): string[] {
  const raw = input.linkedDealIds ?? [];
  if (!Array.isArray(raw) || raw.length > 50 ||
      raw.some(id => typeof id !== 'string' || !/^[A-Za-z0-9._:-]{1,64}$/.test(id))) throw new LeadError(400, 'INVALID_ARGUMENTS');
  return [...new Set(raw as string[])];
}

const parsers: Record<Field, (input: Input) => Partial<Contact>> = {
  name: input => ({ name: requiredText(input, 'name', 80) }),
  title: input => ({ title: optionalText(input, 'title', 80) }),
  department: input => ({ department: optionalText(input, 'department', 80) }),
  decisionRole: input => ({ decisionRole: oneOf(input.decisionRole, CONTACT_DECISIONS) }),
  phone: input => {
    const phone = phoneOf(input);
    return { phone, phoneMasked: maskPhone(phone) };
  },
  email: input => ({ email: emailOf(input) }),
  imHandle: input => ({ imHandle: handleOf(input, 'imHandle') }),
  reportsToContactId: input => ({ reportsToContactId: optionalId(input, 'reportsToContactId') }),
  isDeparted: input => ({ isDeparted: optionalFlag(input, 'isDeparted') }),
  linkedDealIds: input => ({ linkedDealIds: dealsOf(input) }),
};

const parse = (input: Input, fields: readonly Field[]) =>
  Object.assign({}, ...fields.map(field => parsers[field](input))) as Partial<Contact>;

// The account row is locked by now, so no other change to its reporting lines can slip in between.
function requireReportingLine(contacts: Contact[], id: string | null, target: string | null) {
  const managers = new Map(contacts.map(contact => [contact.id, contact.reportsToContactId]));
  if (target && !managers.has(target)) throw new LeadError(409, 'REPORT_TARGET_INVALID');
  const seen = new Set<string>();
  for (let next = target; next; next = managers.get(next) ?? null) {
    if (next === id || seen.has(next)) throw new LeadError(409, 'REPORT_CYCLE');
    seen.add(next);
  }
}

type NameReader = (ids: readonly (string | null | undefined)[]) => Promise<Map<string, string>>;

export function createContactActions(store: AccountStore, clock: () => Date, names: NameReader = async () => new Map()) {
  const withCreator = async <T extends { createdBy: string }>(items: readonly T[]) => {
    const creators = await names(items.map(item => item.createdBy));
    return items.map(item => ({ ...item, createdByName: creators.get(item.createdBy) ?? null }));
  };

  return {
    async listContacts(actor: CrmActor, raw: unknown) {
      const account = await store.account(actor, requiredId(strictInput(raw, ['accountId']), 'accountId'), 'read');
      const contacts = await store.contacts(account.id);
      return { accountId: account.id, total: contacts.length, items: await withCreator(contacts.map(publicContact)) };
    },

    async createContact(actor: CrmActor, raw: unknown) {
      requireWritable(actor);
      const input = strictInput(raw, ['accountId', ...FIELDS]);
      const accountId = requiredId(input, 'accountId');
      const fields = parse({ decisionRole: '日常对接', ...input }, FIELDS);
      const created = await store.transact(async tx => {
        const account = await store.account(actor, accountId, 'write', tx);
        requireReportingLine(await store.contacts(account.id, tx), null, fields.reportsToContactId ?? null);
        const now = clock();
        const at = now.toISOString();
        const contact = await store.insertContact({
          ...fields as Omit<Contact, 'id'>, accountId: account.id, version: 1, createdBy: actor.id, createdAt: at, updatedAt: at,
        }, tx);
        await store.audit(actor, {
          action: 'crm.contact.create', targetType: 'crm_contact', targetId: contact.id,
          after: { accountId: account.id, decisionRole: contact.decisionRole },
        }, now, tx);
        return publicContact(contact);
      });
      return { contact: (await withCreator([created]))[0] };
    },

    // Somebody who left is marked and stays in the list. There is no way to delete a contact.
    async updateContact(actor: CrmActor, raw: unknown) {
      requireWritable(actor);
      const input = strictInput(raw, ['contactId', 'version', ...FIELDS]);
      const contactId = requiredId(input, 'contactId');
      const version = versionOf(input);
      const keys = FIELDS.filter(field => input[field] !== undefined);
      if (!keys.length) throw new LeadError(400, 'INVALID_ARGUMENTS');
      const patch = parse(input, keys);
      const changed = await store.transact(async tx => {
        const { account, contact } = await store.contact(actor, contactId, 'write', tx);
        if (contact.version !== version) throw new LeadError(409, 'VERSION_CONFLICT');
        if (patch.reportsToContactId) {
          requireReportingLine(await store.contacts(account.id, tx), contact.id, patch.reportsToContactId);
        }
        const now = clock();
        const updated = await store.updateContact(contact, patch, now, tx);
        // Names of the changed fields only. The shared log must not become a second copy of contact data.
        await store.audit(actor, {
          action: 'crm.contact.update', targetType: 'crm_contact', targetId: contact.id,
          before: { accountId: account.id, version: contact.version, isDeparted: contact.isDeparted },
          after: { version: updated.version, isDeparted: updated.isDeparted, changed: keys },
        }, now, tx);
        return publicContact(updated);
      });
      return { contact: (await withCreator([changed]))[0] };
    },

    // One contact at a time and only for the owner of the account. The values leave the server after the
    // audit entry has been committed.
    async revealContact(actor: CrmActor, raw: unknown) {
      requireWritable(actor);
      const contactId = requiredId(strictInput(raw, ['contactId']), 'contactId');
      return store.transact(async tx => {
        const { account, contact } = await store.contact(actor, contactId, 'write', tx);
        if (account.ownerId !== actor.id) throw new CrmDenied('REVEAL_OWNER_ONLY');
        const revealed = { phone: contact.phone, email: contact.email, imHandle: contact.imHandle };
        await store.audit(actor, {
          action: 'crm.contact.reveal', targetType: 'crm_contact', targetId: contact.id,
          after: { accountId: account.id, fields: Object.entries(revealed).flatMap(([key, value]) => value ? [key] : []) },
        }, clock(), tx);
        return { contactId: contact.id, ...revealed };
      });
    },
  };
}
