import type { Database } from '@nocobase/database';
import {
  gradeAccount, maskEmail, maskHandle, poolLocks,
  type AccountGrade, type AccountStatus, type CollaborationLevel, type ContactDecision, type LedgerFacts,
  type OwnershipType, type PartnerKind,
} from '../shared/account-domain';
import { maskPhone } from '../shared/lead-domain';
import type { CrmRole } from '../shared/roles';
import { CrmDenied, requireWritable, type CrmActor, type SalesRecordScope } from './access';
import { LeadError } from './lead-input';
import { APPROVERS, EDITORS, STAGE_ROLES } from './lead-people';
import { Binds, createLeadStore, hasManagementView, inPool, scopeFilter, type LeadView, type Row, type Tx } from './lead-store';

export interface Account extends SalesRecordScope, LedgerFacts {
  id: string;
  accountCode: string;
  name: string;
  legalEntityName: string;
  creditCode: string | null;
  erpBpCode: string | null;
  parentGroupId: string | null;
  bgName: string | null;
  bgRegionFocus: string | null;
  buName: string | null;
  ownershipType: OwnershipType;
  entityIsolated: boolean;
  grade: AccountGrade;
  status: AccountStatus;
  lastFollowAt: string | null;
  version: number;
  mergedIntoId: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface Contact {
  id: string;
  accountId: string;
  name: string;
  title: string | null;
  department: string | null;
  decisionRole: ContactDecision;
  phone: string | null;
  phoneMasked: string | null;
  email: string | null;
  imHandle: string | null;
  reportsToContactId: string | null;
  isDeparted: boolean;
  linkedDealIds: string[];
  version: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

const ACCOUNT_COLUMNS = {
  accountCode: 'account_code', name: 'name', legalEntityName: 'legal_entity_name', creditCode: 'credit_code',
  erpBpCode: 'erp_bp_code', parentGroupId: 'parent_group_id', bgName: 'bg_name', bgRegionFocus: 'bg_region_focus',
  buName: 'bu_name', ownershipType: 'ownership_type', entityIsolated: 'entity_isolated', grade: 'grade', status: 'status',
  region: 'region_code', productLine: 'product_line', department: 'department', team: 'team', ownerId: 'owner_id',
  historicalDealAmount: 'historical_deal_amount', activeDealCount: 'active_deal_count', lastDealAt: 'last_deal_at',
  hasOverseasDeal: 'has_overseas_deal', lastFollowAt: 'last_follow_at', version: 'version', mergedIntoId: 'merged_into_id',
  createdBy: 'created_by', createdAt: 'created_at', updatedAt: 'updated_at',
} satisfies Record<Exclude<keyof Account, 'id'>, string>;

const CONTACT_COLUMNS = {
  accountId: 'account_id', name: 'name', title: 'title', department: 'department', decisionRole: 'decision_role',
  phone: 'phone_normalized', phoneMasked: 'phone_masked', email: 'email', imHandle: 'im_handle',
  reportsToContactId: 'reports_to_contact_id', isDeparted: 'is_departed', linkedDealIds: 'linked_deal_ids',
  version: 'version', createdBy: 'created_by', createdAt: 'created_at', updatedAt: 'updated_at',
} satisfies Record<Exclude<keyof Contact, 'id'>, string>;

const TABLES = { crm_accounts: ACCOUNT_COLUMNS, crm_contacts: CONTACT_COLUMNS } as Record<string, Record<string, string>>;
const DATES = ['lastDealAt', 'lastFollowAt', 'createdAt', 'updatedAt'];
const IDS = ['parentGroupId', 'ownerId', 'mergedIntoId', 'createdBy', 'accountId', 'reportsToContactId'];

function fromRow(columns: Record<string, string>, row: Row) {
  const record: Row = { id: String(row.id) };
  for (const [key, column] of Object.entries(columns)) {
    const value = row[column] ?? null;
    record[key] = value === null ? null : DATES.includes(key)
      ? (value instanceof Date ? value : new Date(String(value))).toISOString()
      : IDS.includes(key) ? String(value) : key === 'historicalDealAmount' ? Number(value) : value;
  }
  return record;
}

export const toAccount = (row: Row) => fromRow(ACCOUNT_COLUMNS, row) as unknown as Account;
export const toContact = (row: Row) => fromRow(CONTACT_COLUMNS, row) as unknown as Contact;

export type AccessLevel = 'read' | 'write' | 'manage' | 'approve';
const GRANTS: Record<Exclude<AccessLevel, 'read'>, readonly CrmRole[]> = {
  write: EDITORS, manage: STAGE_ROLES, approve: APPROVERS,
};

// The one place that decides which accounts a member may touch. Every statement on an account carries it in
// its WHERE clause. Collaborators come on top of the four-way scope but never past the product line.
export function accountScope(actor: CrmActor, level: AccessLevel, binds: Binds, view?: LeadView): string {
  const roles = level === 'read' ? actor.roles : actor.roles.filter(role => GRANTS[level].includes(role));
  const parts: string[] = [];
  if (roles.length) {
    const scoped = { ...actor, roles };
    parts.push('(' + scopeFilter(scoped, view ?? (hasManagementView(scoped) ? 'management' : 'personal'), binds) + ')');
  }
  if (level === 'read' || level === 'write') {
    parts.push('(product_line = ANY(' + binds.add(actor.productLines) + '::text[]) AND EXISTS (SELECT 1 FROM ' +
      'crm_account_collaborators c WHERE c.account_id = crm_accounts.id AND c.user_id = ' + binds.add(actor.id) + '::bigint' +
      (level === 'write' ? " AND c.access_level = 'collaborate'" : '') + '))');
  }
  return parts.length ? '((' + parts.join(' OR ') + ') AND NOT ' + inPool('crm_accounts.id') + ')' : 'FALSE';
}

export const plainName = (sql: string) => "lower(regexp_replace(" + sql + ", '\\s', '', 'g'))";

export interface AuditEntry {
  action: string;
  targetType: 'crm_account' | 'crm_contact' | 'crm_account_export' | 'crm_lead' | 'crm_deal' | 'crm_pool_policy' |
    'crm_wp_followup' | 'crm_wp_bridge';
  targetId: string;
  status?: 'ok' | 'denied' | 'error';
  before?: unknown;
  after?: unknown;
}

export const codeOf = (error: unknown) => {
  const { code, parent, original } = (error ?? {}) as { code?: unknown; parent?: { code?: unknown }; original?: { code?: unknown } };
  return String(parent?.code ?? original?.code ?? code ?? '');
};

export function createAccountStore(db: Database) {
  const { run, transact } = createLeadStore(db);

  function column(key: string, value: unknown, binds: Binds) {
    if (key === 'linkedDealIds') return binds.add(JSON.stringify(value)) + '::jsonb';
    return binds.add(value) + (DATES.includes(key) ? '::timestamptz' : IDS.includes(key) ? '::bigint'
      : key === 'historicalDealAmount' ? '::numeric' : '');
  }

  async function insert(table: string, record: object, tx: Tx) {
    const binds = new Binds();
    const entries = Object.entries(TABLES[table]);
    const values = entries.map(([key]) => column(key, (record as Row)[key], binds));
    const [row] = await run('INSERT INTO ' + table + ' (' + entries.map(([, name]) => name).join(', ') + ') VALUES (' +
      values.join(', ') + ') ON CONFLICT DO NOTHING RETURNING *', binds.values, tx);
    return row;
  }

  async function update(table: string, record: { id: string; version: number }, patch: object, now: Date, tx: Tx) {
    const binds = new Binds();
    const sets = Object.entries({ ...patch, updatedAt: now.toISOString() }).map(([key, value]) =>
      TABLES[table][key] + ' = ' + column(key, value, binds));
    const [row] = await run('UPDATE ' + table + ' SET ' + sets.join(', ') + ', version = version + 1 WHERE id = ' +
      binds.add(record.id) + '::bigint AND version = ' + binds.add(record.version) + '::integer RETURNING *', binds.values, tx);
    if (!row) throw new LeadError(409, 'VERSION_CONFLICT');
    return row;
  }

  return {
    run,

    // A lost race on a unique key or a lock is a conflict for the caller, never a server error.
    async transact<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
      try {
        return await transact(work);
      } catch (error) {
        const code = codeOf(error);
        if (code === '23505') throw new LeadError(409, 'DUPLICATE_RECORD');
        if (code === '40P01' || code === '40001') throw new LeadError(409, 'WRITE_CONFLICT');
        throw error;
      }
    },

    lock: (key: string, tx: Tx) => run('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['crm:' + key], tx),

    // Lock first and check afterwards in a new statement, so that a revoked grant is seen as revoked.
    async account(actor: CrmActor, id: string, level: AccessLevel, tx?: Tx): Promise<Account> {
      if (level !== 'read') requireWritable(actor);
      if (tx && level !== 'read') await run('SELECT id FROM crm_accounts WHERE id = $1::bigint FOR UPDATE', [id], tx);
      const binds = new Binds();
      const [row] = await run('SELECT * FROM crm_accounts WHERE id = ' + binds.add(id) + '::bigint AND ' +
        accountScope(actor, level, binds), binds.values, tx);
      // A missing account answers like a foreign one.
      if (!row) throw new CrmDenied();
      const account = toAccount(row);
      if (level !== 'read' && account.mergedIntoId) throw new LeadError(409, 'ACCOUNT_MERGED');
      return account;
    },

    async contact(actor: CrmActor, id: string, level: AccessLevel, tx: Tx) {
      const [found] = await run('SELECT account_id FROM crm_contacts WHERE id = $1::bigint', [id], tx);
      if (!found) throw new CrmDenied();
      const account = await this.account(actor, String(found.account_id), level, tx);
      const [row] = await run('SELECT * FROM crm_contacts WHERE id = $1::bigint AND account_id = $2::bigint', [id, account.id], tx);
      if (!row) throw new CrmDenied();
      return { account, contact: toContact(row) };
    },

    async contacts(accountId: string, tx?: Tx) {
      const rows = await run('SELECT * FROM crm_contacts WHERE account_id = $1::bigint ORDER BY is_departed, id', [accountId], tx);
      return rows.map(toContact);
    },

    async insertAccount(account: Omit<Account, 'id'>, tx: Tx) {
      const row = await insert('crm_accounts', account, tx);
      if (!row) throw new LeadError(409, 'ACCOUNT_DUPLICATE');
      return toAccount(row);
    },

    // The grade follows the ledger facts in the same statement and has no other way in.
    updateAccount: async (account: Account, patch: Partial<Account>, now: Date, tx: Tx) => toAccount(
      await update('crm_accounts', account, { ...patch, grade: gradeAccount({ ...account, ...patch }) }, now, tx)),

    async insertContact(contact: Omit<Contact, 'id'>, tx: Tx) {
      const row = await insert('crm_contacts', contact, tx);
      if (!row) throw new LeadError(409, 'CONTACT_DUPLICATE');
      return toContact(row);
    },

    updateContact: async (contact: Contact, patch: Partial<Contact>, now: Date, tx: Tx) =>
      toContact(await update('crm_contacts', contact, patch, now, tx)),

    // The shared append-only log. It lives in the same database, so that the entry and the change it
    // describes commit together. Without the entry nothing else happens either.
    async audit(actor: Pick<CrmActor, 'id'>, entry: AuditEntry, now: Date, tx: Tx) {
      let row: Row | undefined;
      try {
        [row] = await run('INSERT INTO sw_governance_audit_logs ' +
          '(actor_user_id, action, target_type, target_id, before_json, after_json, status, created_at) VALUES ' +
          "($1::bigint, $2, $3, $4, $5::json, $6::json, $7, $8::timestamptz) RETURNING id",
        [actor.id, entry.action, entry.targetType, entry.targetId, JSON.stringify(entry.before ?? null),
          JSON.stringify(entry.after ?? null), entry.status ?? 'ok', now.toISOString()], tx);
      } catch {
        throw new LeadError(503, 'AUDIT_UNAVAILABLE');
      }
      if (!row) throw new LeadError(503, 'AUDIT_UNAVAILABLE');
    },

    async auditCount(actor: CrmActor, action: string, since: Date, tx: Tx) {
      try {
        const [row] = await run('SELECT count(*)::int AS total FROM sw_governance_audit_logs WHERE actor_user_id = $1::bigint ' +
          'AND action = $2 AND created_at >= $3::timestamptz', [actor.id, action, since.toISOString()], tx);
        return Number(row.total);
      } catch {
        throw new LeadError(503, 'AUDIT_UNAVAILABLE');
      }
    },
  };
}

export type AccountStore = ReturnType<typeof createAccountStore>;

export interface Collaborator {
  userId: string;
  accessLevel: CollaborationLevel;
}

export interface PartnerLink {
  partnerId: string;
  kind: PartnerKind;
  notes: string | null;
}

export function publicAccount(account: Account, now: Date, childCount = 0) {
  const { historicalDealAmount, activeDealCount, lastDealAt, hasOverseasDeal, ...rest } = account;
  const isGroup = childCount > 0;
  const locks = poolLocks(account, now);
  return {
    ...rest, isGroup, childCount,
    signable: !isGroup && account.status === 'active',
    isolation: account.ownershipType === 'joint_venture' || account.ownershipType === 'university_research'
      ? account.ownershipType : account.entityIsolated ? 'manual' as const : null,
    erpSummary: {
      readOnly: true, bpCode: account.erpBpCode, historicalDealAmount, activeDealCount, lastDealAt, hasOverseasDeal,
      domesticPoolAllowed: !locks.length, poolLocks: locks,
    },
  };
}

export function publicContact({ phone, phoneMasked: _stored, email, imHandle, ...contact }: Contact) {
  return { ...contact, phoneMasked: maskPhone(phone), emailMasked: maskEmail(email), imHandleMasked: maskHandle(imHandle) };
}
