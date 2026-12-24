import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotificationInput, UserChannelIdentity } from '../../workbench-shell/src/shared/server-registry';
import { gradeAccount, poolLocks, safeCell } from '../src/shared/account-domain';
import type { CrmRole } from '../src/shared/roles';
import { createActorReader, type CrmActor } from '../src/server/access';
import { createUnionReader } from '../src/server/account-people';
import { createAccountService } from '../src/server/account-service';
import { accountActions, guardResources } from '../src/server/actions';
import { createLeadService } from '../src/server/lead-service';
import { ACCOUNT_COLLECTIONS, buildAccountDdlStatements, ensureCrmSchema, verifyAccountSchema } from '../src/server/schema';

type Row = Record<string, unknown>;

// Contact data is put together at run time, so that the source never contains any.
const phone = (n: number) => ['139', '0000', String(n).padStart(4, '0')].join('');
const mail = (name: string) => [name, 'example.com'].join('@');
const union = (id: unknown) => ['on', 'member-' + String(id)].join('_');
const credit = (n: number) => 'XYXYXYXYXYXY' + String(n).padStart(6, '0');

const members: [id: number, roles: CrmRole[], region: string, department: string, team: string, lines: string[]][] = [
  [1, ['crm_admin'], 'east', 'sales', 'HQ', ['alpha', 'beta']],
  [3, ['crm_team_lead'], 'east', 'sales', 'A', ['alpha']],
  [4, ['crm_sales'], 'east', 'sales', 'A', ['alpha']],
  [5, ['crm_sales'], 'east', 'sales', 'A', ['alpha', 'beta']],
  [6, ['crm_team_lead'], 'east', 'sales', 'B', ['alpha']],
  [7, ['crm_sales'], 'east', 'sales', 'B', ['alpha']],
  [8, ['crm_sales'], 'west', 'field', 'W', ['alpha']],
  [9, ['crm_viewer'], 'east', 'sales', 'A', ['alpha']],
  [10, ['crm_sales'], 'east', 'sales', 'B', ['beta']],
];

const pg = new PGlite();
let tables: Record<string, Row[]>;
let clock: Date;
let sequence = 0;
const statements: string[] = [];
const matches = (row: Row, filter: Row) => Object.entries(filter).every(([name, value]) => {
  const listed = (value as { $in?: unknown[] } | null)?.$in;
  return listed ? listed.map(String).includes(String(row[name])) : String(row[name]) === String(value);
});

const db = {
  getCollection: () => undefined,
  getRepository: (name: string) => ({
    find: async ({ filter }: { filter: Row }) => tables[name].filter(row => matches(row, filter)),
    findOne: async ({ filter }: { filter: Row }) => tables[name].find(row => matches(row, filter)),
    create: async ({ values }: { values: Row }) => tables[name].push(values),
  }),
  sequelize: {
    transaction: (run: (tx: object) => Promise<unknown>) => pg.transaction(tx => run(tx)),
    query: async (sql: string, options: { bind?: unknown[]; transaction?: object }) => {
      statements.push(sql);
      const result = await ((options.transaction ?? pg) as PGlite).query(sql, options.bind);
      return [result.rows, result];
    },
  },
} as unknown as Database;

const identity = async (userId: string): Promise<UserChannelIdentity> =>
  ({ userId, channel: 'feishu', externalId: union(userId), externalIdType: 'union_id', source: 'users' });
const read = createActorReader(db, identity);
const actor = (id: number): Promise<CrmActor> => read(id);
const notify = vi.fn(async (_message: NotificationInput): Promise<unknown> => undefined);
const service = createAccountService(db, read, { now: () => clock, unionId: createUnionReader(db, identity), notify });
const rows = async (sql: string) => (await pg.query<Row>(sql)).rows;
const audits = (action: string) => rows("SELECT * FROM sw_governance_audit_logs WHERE action = 'crm." + action + "' ORDER BY id");
const stored = async (id: string) => (await rows('SELECT * FROM crm_accounts WHERE id = ' + id))[0];
const denied = { status: 403 };
const conflict = (code: string) => ({ status: 409, code });

async function create(by: number, input: Row = {}) {
  return (await service.createAccount(await actor(by), { name: '示例客户' + ++sequence, productLine: 'alpha', ...input })).account;
}

async function contact(by: number, accountId: string, input: Row = {}) {
  return (await service.createContact(await actor(by), { accountId, name: '示例联系人', ...input })).contact;
}

const update = async (by: number, account: { id: string; version: number }, change: Row) =>
  (await service.updateAccount(await actor(by), { accountId: account.id, version: account.version, ...change })).account;

// Two files of one legal entity in the same group.
async function twins(source: Row = {}, target: Row = {}) {
  const group = await create(1);
  const base = { parentGroupId: group.id, legalEntityName: '示例法人' + sequence, ownershipType: 'wholly_owned' };
  const a = await create(1, { ownerId: 4, ...base, ...source });
  const b = await create(1, { ownerId: 5, ...base, ...target });
  return { group, a, b, input: { sourceId: a.id, targetId: b.id } };
}

const mergeInput = async ({ sourceId, targetId }: { sourceId: string; targetId: string }) => ({
  sourceId, targetId, sourceVersion: (await stored(sourceId)).version, targetVersion: (await stored(targetId)).version,
});

// The shared log as the shell creates it, including the trigger that makes it append-only.
const AUDIT_DDL = `CREATE TABLE sw_governance_audit_logs (id SERIAL PRIMARY KEY, actor_user_id BIGINT NOT NULL,
    action VARCHAR(255) NOT NULL, target_type VARCHAR(255) NOT NULL, target_id VARCHAR(255) NOT NULL,
    status VARCHAR(255) NOT NULL, before_json JSON, after_json JSON, created_at TIMESTAMPTZ NOT NULL);
  CREATE FUNCTION reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'append-only'; END; $$;
  CREATE TRIGGER governance_immutable BEFORE UPDATE OR DELETE ON sw_governance_audit_logs
    FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();`;

async function withoutAudit(run: () => Promise<void>) {
  await pg.exec('ALTER TABLE sw_governance_audit_logs RENAME TO audit_offline');
  try {
    await run();
  } finally {
    await pg.exec('ALTER TABLE audit_offline RENAME TO sw_governance_audit_logs');
  }
}

beforeAll(async () => {
  tables = { roles: [] };
  await ensureCrmSchema(db);
  await pg.exec(AUDIT_DDL);
}, 30_000);

beforeEach(async () => {
  clock = new Date('2026-12-16T02:00:00.000Z');
  notify.mockReset();
  await pg.exec('TRUNCATE crm_accounts, crm_contacts, crm_account_collaborators, crm_account_links, crm_leads, crm_lead_events, ' +
    'sw_governance_audit_logs RESTART IDENTITY');
  tables = {
    users: members.map(([id]) => ({ id })),
    rolesUsers: members.flatMap(([userId, roles]) => roles.map(roleName => ({ userId, roleName }))),
    crm_user_scope_ext: members.map(([user_id, , region, department, team_id, product_lines]) =>
      ({ user_id, region, org_path: region + '/' + department, team_id, product_lines, enabled: true })),
    crm_org_norm_rules: [['east', 'sales'], ['west', 'field']].map(([region, dept_id]) =>
      ({ pattern: region + '/' + dept_id, region, dept_id, enabled: true })),
  };
});

afterAll(() => pg.close());

describe('schema', () => {
  it('creates four tables with short lower-case index names, repeatedly and verified', async () => {
    expect(ACCOUNT_COLLECTIONS.map(table => table.name)).toEqual([
      'crm_accounts', 'crm_contacts', 'crm_account_collaborators', 'crm_account_links']);
    for (const sql of buildAccountDdlStatements()) await pg.query(sql);
    await verifyAccountSchema(db);
    const names = (await rows("SELECT indexname FROM pg_indexes WHERE tablename IN ('crm_accounts', 'crm_contacts', " +
      "'crm_account_collaborators', 'crm_account_links')")).map(row => String(row.indexname)).sort();
    expect(names).toEqual([
      'uq_crm_accounts_bp', 'uq_crm_accounts_credit', 'idx_crm_accounts_group', 'uq_crm_accounts_code', 'uq_crm_contacts_phone',
      'idx_crm_contacts_acct', 'uq_crm_acct_collab', 'uq_crm_acct_links',
      'pk_crm_accounts', 'pk_crm_contacts', 'pk_crm_acct_collab', 'pk_crm_acct_links'].sort());
    expect(names.every(name => Buffer.byteLength(name) <= 22 && name === name.toLowerCase())).toBe(true);
    await pg.exec('DROP INDEX uq_crm_accounts_bp; CREATE INDEX uq_crm_accounts_bp ON crm_accounts (erp_bp_code)');
    await expect(verifyAccountSchema(db)).rejects.toThrow('uq_crm_accounts_bp');
    await pg.exec('DROP INDEX uq_crm_accounts_bp');
    for (const sql of buildAccountDdlStatements()) await pg.query(sql);
    await verifyAccountSchema(db);
  });
});

describe('files and scope', () => {
  it('computes the grade, ignores a stated one and stores empty codes as NULL', async () => {
    const account = await create(4, { grade: 'A', erpBpCode: '  ', creditCode: '' });
    expect(account).toMatchObject({ grade: 'D', ownerId: '4', department: 'sales', team: 'A', region: 'east', version: 1, signable: true });
    expect(await stored(account.id)).toMatchObject({ erp_bp_code: null, credit_code: null });
    await create(4, { erpBpCode: '' });
    await pg.exec('UPDATE crm_accounts SET historical_deal_amount = 250000.50 WHERE id = ' + account.id);
    expect(await update(4, account, { grade: 'A', bgName: '示例事业群' })).toMatchObject({ grade: 'B', version: 2 });
    const facts = { historicalDealAmount: 0, activeDealCount: 0, lastDealAt: null, hasOverseasDeal: false };
    expect([1_000_000, 200_000, 1, 0].map(historicalDealAmount => gradeAccount({ ...facts, historicalDealAmount }))).toEqual(['A', 'B', 'C', 'D']);
    for (const field of ['department', 'team', 'historicalDealAmount', 'lastDealAt', 'version', 'mergedIntoId']) {
      await expect(create(4, { [field]: '1' })).rejects.toMatchObject({ status: 400 });
    }
    expect((await audits('account.create')).length).toBe(2);
  });

  it('blocks the domestic pool after a recent or an overseas deal', async () => {
    const account = await create(4);
    const summary = async (set: string) => {
      await pg.exec('UPDATE crm_accounts SET ' + set + ' WHERE id = ' + account.id);
      return (await service.getAccount(await actor(4), { accountId: account.id })).account.erpSummary;
    };
    expect(await summary('last_deal_at = NULL')).toMatchObject({ readOnly: true, domesticPoolAllowed: true, poolLocks: [] });
    expect(await summary("last_deal_at = '2025-01-01T00:00:00Z'")).toMatchObject({ domesticPoolAllowed: false, poolLocks: ['RECENT_DEAL'] });
    expect(await summary("last_deal_at = '2024-01-01T00:00:00Z'")).toMatchObject({ domesticPoolAllowed: true });
    expect(await summary('has_overseas_deal = TRUE')).toMatchObject({ domesticPoolAllowed: false, poolLocks: ['OVERSEAS_DEAL'] });
    const facts = { historicalDealAmount: 1, activeDealCount: 0, hasOverseasDeal: false };
    const daysAgo = (days: number) => ({ ...facts, lastDealAt: new Date(clock.getTime() - days * 86_400_000).toISOString() });
    expect([poolLocks(daysAgo(730), clock).length, poolLocks(daysAgo(731), clock).length]).toEqual([1, 0]);
  });

  it('filters every list row by scope and accepts listed filters only', async () => {
    const own = await create(4);
    const mate = await create(5);
    const other = await create(7);
    const west = await create(8);
    const beta = await create(5, { productLine: 'beta' });
    const ids = async (by: number, input: Row = {}) =>
      (await service.listAccounts(await actor(by), input)).items.map(item => item.id).sort();
    expect(await ids(4)).toEqual([own.id]);
    expect(await ids(3, { view: 'management' })).toEqual([own.id, mate.id].sort());
    expect(await ids(1, { view: 'management' })).toEqual([own.id, mate.id, other.id, west.id, beta.id].sort());
    expect(await ids(1, { view: 'management', productLine: 'beta', grade: 'D', ownerId: '5' })).toEqual([beta.id]);
    expect(await ids(1, { view: 'management', keyword: own.name, pageSize: '5' })).toEqual([own.id]);
    await expect(ids(4, { view: 'management' })).rejects.toMatchObject(denied);
    await expect(ids(4, { ownerName: 'x' })).rejects.toMatchObject({ status: 400 });
    await expect(ids(4, { grade: "A' OR 1=1" })).rejects.toMatchObject({ status: 400 });
  });

  it('counts the quick filters within scope and answers the chosen one', async () => {
    const [key, stale, locked, fresh] = [await create(4), await create(4), await create(4), await create(4)];
    const foreign = await create(7);
    await pg.exec("UPDATE crm_accounts SET grade = 'A' WHERE id IN (" + key.id + ', ' + foreign.id + ')');
    await pg.exec("UPDATE crm_accounts SET last_follow_at = '2026-12-02T02:00:00Z' WHERE id = " + stale.id);
    await pg.exec("UPDATE crm_accounts SET last_follow_at = '2026-12-02T02:00:01Z' WHERE id = " + fresh.id);
    // Exactly 730 days before the clock.
    await pg.exec("UPDATE crm_accounts SET last_deal_at = '2024-12-16T02:00:00Z' WHERE id = " + locked.id);
    const list = async (input: Row = {}) => service.listAccounts(await actor(4), input);
    const counts = { all: 4, key: 1, stale: 1, protected: 1 };
    await expect(list()).resolves.toMatchObject({ total: 4, counts });
    for (const [segment, account] of [['key', key], ['stale', stale], ['protected', locked]] as const) {
      const answer = await list({ segment });
      expect(answer).toMatchObject({ total: 1, counts });
      expect(answer.items.map(item => item.id)).toEqual([account.id]);
    }
    await expect(list({ keyword: key.name })).resolves.toMatchObject({ total: 1, counts: { all: 1, key: 1, stale: 0, protected: 0 } });
    await expect(list({ segment: 'all' })).rejects.toMatchObject({ status: 400 });
    // A customer nobody has ever followed up counts from the day it was filed.
    clock = new Date('2026-12-30T02:00:00.000Z');
    await expect(list({ segment: 'stale' })).resolves.toMatchObject({ total: 4 });
  });

  it('tells the kinds of the linked partners', async () => {
    const [account, partner] = [await create(4), await create(4)];
    await service.linkPartner(await actor(4), { accountId: account.id, partnerId: partner.id, kind: 'integrator' });
    const { items } = await service.listAccounts(await actor(4), {});
    expect(items.find(item => item.id === account.id)).toMatchObject({ partnerKinds: ['integrator'], lastNote: null });
    expect(items.find(item => item.id === partner.id)).toMatchObject({ partnerKinds: [] });
  });

  it('answers a foreign ID and a missing one alike on every action', async () => {
    const own = await create(4);
    const foreign = await create(7);
    const person = await contact(7, foreign.id, { phone: phone(1) });
    const before = [await stored(foreign.id), await rows('SELECT * FROM crm_contacts')];
    const logged = (await rows('SELECT id FROM sw_governance_audit_logs')).length;
    for (const accountId of [foreign.id, '999999']) {
      const contactId = accountId === foreign.id ? person.id : '999999';
      const calls: [keyof typeof service, Row][] = [
        ['getAccount', { accountId }], ['accountTree', { accountId }], ['listContacts', { accountId }],
        ['updateAccount', { accountId, version: 1, bgName: '示例' }], ['createContact', { accountId, name: '示例' }],
        ['updateContact', { contactId, version: 1, name: '示例' }], ['revealContact', { contactId }],
        ['setCollaborator', { accountId, userId: 4, accessLevel: 'collaborate' }], ['removeCollaborator', { accountId, userId: 7 }],
        ['linkPartner', { accountId, partnerId: own.id, kind: 'integrator' }],
        ['linkPartner', { accountId: own.id, partnerId: accountId, kind: 'integrator' }],
        ['updateAccount', { accountId: own.id, version: 1, parentGroupId: accountId }],
        ['previewMergeAccounts', { sourceId: accountId, targetId: own.id }],
        ['mergeAccounts', { sourceId: accountId, targetId: own.id, sourceVersion: 1, targetVersion: 1 }],
        ['batchTransferAccounts', { items: [{ accountId, version: 1 }], ownerId: 5, reason: '交接' }],
      ];
      for (const [name, input] of calls) {
        const call = service[name] as (actor: CrmActor, raw: unknown) => Promise<unknown>;
        for (const by of [4, 8, 9]) await expect(call(await actor(by), input), name).rejects.toMatchObject(denied);
      }
    }
    expect([await stored(foreign.id), await rows('SELECT * FROM crm_contacts')]).toEqual(before);
    expect(await rows('SELECT id FROM sw_governance_audit_logs')).toHaveLength(logged);
  });
});

describe('group tree', () => {
  it('builds four levels, marks groups as not signable and masks a foreign group', async () => {
    const group = await create(1);
    const parentGroupId = group.id;
    const plant = await create(1, { ownerId: 4, parentGroupId, ownershipType: 'wholly_owned', legalEntityName: '示例法人', bgName: '示例事业群', buName: '示例事业部' });
    const venture = await create(1, { ownerId: 4, parentGroupId, ownershipType: 'joint_venture' });
    const { roots } = await service.accountTree(await actor(1), { accountId: plant.id });
    expect(roots).toMatchObject([{ level: 'group', id: group.id, signable: false, children: [
      { level: 'legal_entity', name: '示例法人', children: [
        { level: 'bg', name: '示例事业群', children: [{ level: 'bu', name: '示例事业部', accounts: [{ id: plant.id, signable: true }] }] },
      ] },
      { level: 'legal_entity', accounts: [{ id: venture.id, entityIsolated: true, isolation: 'joint_venture' }] },
    ] }]);
    const partial = await service.accountTree(await actor(4), {});
    expect(partial.roots).toMatchObject([{ id: null, name: null, masked: true, signable: false }]);
    expect(JSON.stringify(partial)).not.toContain(group.name);
    await expect(service.getAccount(await actor(4), { accountId: plant.id })).resolves.toMatchObject({ parent: { masked: true, name: null } });
    await expect(service.getAccount(await actor(1), { accountId: group.id })).resolves.toMatchObject({ account: { isGroup: true, signable: false } });
  });

  it('refuses cycles, a fifth level and a university as the parent of a company', async () => {
    const [root, child, third] = [await create(1), await create(1), await create(1)];
    const linked = await update(1, child, { parentGroupId: root.id });
    await expect(update(1, root, { parentGroupId: root.id })).rejects.toMatchObject(conflict('ACCOUNT_TREE_CYCLE'));
    await expect(update(1, root, { parentGroupId: child.id })).rejects.toMatchObject(conflict('ACCOUNT_TREE_CYCLE'));
    await expect(update(1, third, { parentGroupId: child.id })).rejects.toMatchObject(conflict('ACCOUNT_TREE_DEPTH'));
    await expect(update(1, root, { parentGroupId: third.id })).rejects.toMatchObject(conflict('ACCOUNT_TREE_DEPTH'));
    const university = await create(1, { ownershipType: 'university_research', entityIsolated: false });
    expect(university).toMatchObject({ entityIsolated: true, isolation: 'university_research' });
    for (const ownershipType of ['independent', 'wholly_owned', 'joint_venture']) {
      await expect(create(1, { parentGroupId: university.id, ownershipType })).rejects.toMatchObject(conflict('UNIVERSITY_PARENT_FORBIDDEN'));
    }
    const lab = await create(1, { parentGroupId: university.id, ownershipType: 'university_research' });
    await expect(update(1, lab, { ownershipType: 'independent' })).rejects.toMatchObject(conflict('UNIVERSITY_PARENT_FORBIDDEN'));
    await expect(update(1, root, { ownershipType: 'university_research' })).rejects.toMatchObject(conflict('UNIVERSITY_PARENT_FORBIDDEN'));
    expect((await stored(linked.id)).parent_group_id).toBe(Number(root.id));
  });
});

describe('duplicates and locking', () => {
  it('checks name, credit code, ERP code and phone and masks foreign matches', async () => {
    const account = await create(4, { name: '示例 重工', creditCode: credit(1), erpBpCode: 'bp-1' });
    await contact(4, account.id, { phone: phone(2) });
    const probe = { name: '示例重工', creditCode: credit(1), erpBpCode: 'BP-1', phone: '+86 ' + phone(2) };
    const own = await service.checkAccountDedup(await actor(4), probe);
    expect(own.duplicate).toBe(true);
    expect(own.checks.map(item => item.field)).toEqual(['name', 'creditCode', 'erpBpCode', 'phone']);
    expect(own.checks.every(item => item.matched && !item.masked && item.references[0].id === account.id)).toBe(true);
    const foreign = await service.checkAccountDedup(await actor(8), probe);
    expect(foreign.checks.every(item => item.matched && item.masked && !item.references.length)).toBe(true);
    expect(JSON.stringify(foreign)).not.toContain(account.accountCode);
    await expect(service.checkAccountDedup(await actor(4), { name: '示例轻工' })).resolves.toMatchObject({ duplicate: false });
    await expect(service.checkAccountDedup(await actor(4), { phone: '12345' })).rejects.toMatchObject({ code: 'INVALID_PHONE' });
    await expect(service.checkAccountDedup(await actor(4), {})).rejects.toMatchObject({ status: 400 });
    await expect(service.matchPhone(phone(2))).resolves.toMatchObject({ scope: { ownerId: '4' }, reference: account.accountCode });
  });

  it('answers 409 to duplicates, concurrent creation and stale versions', async () => {
    const account = await create(4, { creditCode: credit(2), erpBpCode: 'BP-2' });
    for (const input of [{ name: account.name }, { creditCode: credit(2) }, { erpBpCode: 'bp-2' }]) {
      await expect(create(7, input)).rejects.toMatchObject(conflict('ACCOUNT_DUPLICATE'));
    }
    const race = await Promise.allSettled([4, 7].map(by => create(by, { name: '并发示例客户' })));
    expect(race.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(race.find(result => result.status === 'rejected')).toMatchObject({ reason: conflict('ACCOUNT_DUPLICATE') });
    const edits = await Promise.allSettled(['甲', '乙'].map(bgName => update(4, account, { bgName })));
    expect(edits.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(edits.find(result => result.status === 'rejected')).toMatchObject({ reason: conflict('VERSION_CONFLICT') });
    const current = { id: account.id, version: 2 };
    await expect(update(4, current, { erpBpCode: 'BP-9' })).rejects.toMatchObject(conflict('ERP_CODE_LOCKED'));
    await expect(update(4, current, { erpBpCode: null })).rejects.toMatchObject(conflict('ERP_CODE_LOCKED'));
    const second = await create(4);
    await expect(update(4, second, { creditCode: credit(2) })).rejects.toMatchObject(conflict('ACCOUNT_DUPLICATE'));
    await expect(update(4, second, { creditCode: 'short' })).rejects.toMatchObject({ code: 'INVALID_CREDIT_CODE' });
  });

  it('applies the create scope', async () => {
    for (const [by, input] of [[9, {}], [4, { productLine: 'beta' }], [4, { region: 'west' }], [4, { ownerId: 7 }]] as [number, Row][]) {
      await expect(create(by, input)).rejects.toMatchObject(denied);
    }
    expect(await create(1, { ownerId: 8, region: 'west' })).toMatchObject({ ownerId: '8', department: 'field', region: 'west' });
  });
});

describe('contacts', () => {
  it('masks contact data everywhere and keeps somebody who left', async () => {
    const account = await create(4);
    const person = await contact(4, account.id, {
      phone: phone(3), email: mail('someone'), imHandle: 'handle_3', decisionRole: '决策人', linkedDealIds: ['DEAL-1', 'DEAL-1'],
    });
    expect(person).toMatchObject({ phoneMasked: '139****0003', emailMasked: mail('s***'), imHandleMasked: 'h***', linkedDealIds: ['DEAL-1'] });
    const left = await service.updateContact(await actor(4), { contactId: person.id, version: 1, isDeparted: true });
    expect(left.contact).toMatchObject({ isDeparted: true, version: 2 });
    const list = await service.listContacts(await actor(3), { accountId: account.id });
    expect(list.items).toMatchObject([{ id: person.id, isDeparted: true }]);
    const texts = JSON.stringify([person, left, list, await rows('SELECT * FROM sw_governance_audit_logs')]);
    for (const secret of [phone(3), mail('someone'), 'handle_3']) expect(texts).not.toContain(secret);
  });

  it('validates input, stores an empty phone as NULL and keeps a phone unique within the account', async () => {
    const account = await create(4);
    const first = await contact(4, account.id, { phone: '', email: '' });
    const second = await contact(4, account.id, { phone: phone(4) });
    expect((await rows('SELECT phone_normalized, phone_masked, email FROM crm_contacts WHERE id = ' + first.id))[0])
      .toEqual({ phone_normalized: null, phone_masked: null, email: null });
    await expect(contact(4, account.id, { phone: phone(4) })).rejects.toMatchObject(conflict('CONTACT_DUPLICATE'));
    await expect(service.updateContact(await actor(4), { contactId: first.id, version: 1, phone: phone(4) }))
      .rejects.toMatchObject(conflict('DUPLICATE_RECORD'));
    await contact(4, (await create(4)).id, { phone: phone(4) });
    for (const input of [{ email: 'nobody' }, { phone: '12' }, { decisionRole: '其他' }, { linkedDealIds: [1] }, { name: '电话' + phone(4) }]) {
      await expect(contact(4, account.id, input)).rejects.toMatchObject({ status: 400 });
    }
    await expect(service.updateContact(await actor(4), { contactId: second.id, version: 9, title: '经理' }))
      .rejects.toMatchObject(conflict('VERSION_CONFLICT'));
  });

  it('refuses a reporting cycle and a manager from another account', async () => {
    const account = await create(4);
    const a = await contact(4, account.id);
    const b = await contact(4, account.id, { reportsToContactId: a.id });
    const c = await contact(4, account.id, { reportsToContactId: b.id });
    const report = async (contactId: string, reportsToContactId: string) =>
      service.updateContact(await actor(4), { contactId, version: 1, reportsToContactId });
    await expect(report(a.id, a.id)).rejects.toMatchObject(conflict('REPORT_CYCLE'));
    await expect(report(a.id, c.id)).rejects.toMatchObject(conflict('REPORT_CYCLE'));
    const stranger = await contact(4, (await create(4)).id);
    await expect(report(a.id, stranger.id)).rejects.toMatchObject(conflict('REPORT_TARGET_INVALID'));
    await expect(report(c.id, a.id)).resolves.toMatchObject({ contact: { reportsToContactId: a.id } });
  });

  it('reveals one contact to the owner only, and never without an audit entry', async () => {
    const account = await create(4);
    const person = await contact(4, account.id, { phone: phone(5), email: mail('someone') });
    await service.setCollaborator(await actor(4), { accountId: account.id, userId: 5, accessLevel: 'collaborate' });
    const reveal = async (by: number, change: Partial<CrmActor> = {}) =>
      service.revealContact({ ...await actor(by), ...change }, { contactId: person.id });
    for (const by of [1, 3, 5, 7, 9]) await expect(reveal(by)).rejects.toMatchObject(denied);
    await expect(reveal(4, { impersonating: true })).rejects.toMatchObject({ status: 403, code: 'IMPERSONATE_READONLY' });
    expect(await audits('contact.reveal')).toHaveLength(0);
    await expect(reveal(4)).resolves.toEqual({ contactId: person.id, phone: phone(5), email: mail('someone'), imHandle: null });
    const [entry] = await audits('contact.reveal');
    expect(entry).toMatchObject({ actor_user_id: 4, target_id: person.id, after_json: { fields: ['phone', 'email'] } });
    await expect(pg.exec('DELETE FROM sw_governance_audit_logs')).rejects.toThrow('append-only');
    await withoutAudit(async () => {
      await expect(reveal(4)).rejects.toMatchObject({ status: 503, code: 'AUDIT_UNAVAILABLE' });
    });
  });
});

describe('collaborators and partners', () => {
  it('grants and revokes access at once, inside the product line', async () => {
    const account = await create(4);
    const accountId = account.id;
    const get = async (by: number) => service.getAccount(await actor(by), { accountId });
    const set = async (by: number, userId: number, accessLevel: string) =>
      service.setCollaborator(await actor(by), { accountId, userId, accessLevel });
    await expect(get(7)).rejects.toMatchObject(denied);
    await set(4, 7, 'readonly');
    await expect(get(7)).resolves.toMatchObject({ collaborators: [{ userId: '7', accessLevel: 'readonly' }] });
    expect(JSON.stringify(await get(7))).not.toContain(union(7));
    expect((await service.listAccounts(await actor(7), {})).items.map(item => item.id)).toEqual([accountId]);
    await expect(update(7, account, { bgName: '示例' })).rejects.toMatchObject(denied);
    await set(4, 7, 'collaborate');
    expect(await rows('SELECT user_union_id FROM crm_account_collaborators')).toEqual([{ user_union_id: union(7) }]);
    await expect(update(7, account, { bgName: '示例' })).resolves.toMatchObject({ version: 2 });
    await expect(set(7, 5, 'readonly')).rejects.toMatchObject(denied);
    await expect(set(4, 10, 'readonly')).rejects.toMatchObject({ code: 'COLLABORATOR_OUT_OF_SCOPE' });
    await expect(set(4, 9, 'collaborate')).rejects.toMatchObject(denied);
    await expect(set(4, 404, 'readonly')).rejects.toMatchObject(denied);
    await expect(set(3, 4, 'readonly')).rejects.toMatchObject(conflict('COLLABORATOR_IS_OWNER'));

    tables.crm_user_scope_ext.find(row => row.user_id === 7)!.product_lines = ['beta'];
    await expect(get(7)).rejects.toMatchObject(denied);
    tables.crm_user_scope_ext.find(row => row.user_id === 7)!.product_lines = ['alpha'];
    const remove = async () => service.removeCollaborator(await actor(4), { accountId, userId: 7 });
    await expect(remove()).resolves.toMatchObject({ removed: true });
    await expect(get(7)).rejects.toMatchObject(denied);
    await expect(update(7, { id: accountId, version: 2 }, { bgName: '示例' })).rejects.toMatchObject(denied);
    await expect(remove()).resolves.toMatchObject({ removed: false });
    expect(await audits('account.collaborator_remove')).toHaveLength(1);
  });

  it('never stores an open ID as a union ID', async () => {
    const open = async (userId: string): Promise<UserChannelIdentity> => ({ ...await identity(userId), externalIdType: 'open_id' });
    const host = {
      getCollection: (name: string) => ({ model: { rawAttributes: name === 'users' ? { feishu_union_id: {} } : {} } }),
      getRepository: () => ({ find: async () => [{ id: 5, feishu_union_id: union('host') }] }),
    } as unknown as Database;
    await expect(createUnionReader(db, open)('5')).resolves.toBeNull();
    await expect(createUnionReader(host, open)('5')).resolves.toBe(union('host'));
    const strict = createAccountService(db, read, { now: () => clock, unionId: createUnionReader(db, open), notify });
    const account = await create(4);
    await expect(strict.setCollaborator(await actor(4), { accountId: account.id, userId: 5, accessLevel: 'readonly' }))
      .rejects.toMatchObject(conflict('UNION_ID_UNAVAILABLE'));
  });

  it('links a partner without any effect on the equity tree', async () => {
    const [account, partner] = [await create(4), await create(4)];
    const link = async (kind: string, partnerId = partner.id) =>
      service.linkPartner(await actor(4), { accountId: account.id, partnerId, kind, notes: '示例渠道' });
    await link('integrator');
    await link('distributor');
    await expect(link('integrator')).rejects.toMatchObject(conflict('PARTNER_ALREADY_LINKED'));
    await expect(link('owner')).rejects.toMatchObject({ status: 400 });
    await expect(link('integrator', account.id)).rejects.toMatchObject({ status: 400 });
    const detail = await service.getAccount(await actor(4), { accountId: account.id });
    expect(detail).toMatchObject({ parent: null, account: { isGroup: false } });
    expect(detail.partners.map(item => [item.kind, item.partner.name])).toEqual([['integrator', partner.name], ['distributor', partner.name]]);
    await expect(service.previewMergeAccounts(await actor(3), { sourceId: account.id, targetId: partner.id }))
      .resolves.toMatchObject({ allowed: false, blockers: expect.arrayContaining(['NO_EQUITY_RELATION']) });
  });
});

describe('merge', () => {
  it('moves every reference in one transaction and keeps a snapshot', async () => {
    const { a, b, input } = await twins({ erpBpCode: 'BP-M', creditCode: credit(3) });
    const person = await contact(4, a.id, { phone: phone(6) });
    const admin = await actor(1);
    for (const userId of [5, 7]) await service.setCollaborator(admin, { accountId: a.id, userId, accessLevel: 'collaborate' });
    await service.setCollaborator(admin, { accountId: b.id, userId: 7, accessLevel: 'readonly' });
    const [partner, reseller] = [await create(1), await create(1)];
    await service.linkPartner(admin, { accountId: a.id, partnerId: partner.id, kind: 'integrator' });
    await service.linkPartner(admin, { accountId: reseller.id, partnerId: a.id, kind: 'distributor' });
    const leads = createLeadService(db, read, { now: () => clock });
    const lead = (await leads.createLead(await actor(4), { eventKey: 'lead-0001', productLine: 'alpha', company: '示例公司' })).lead!;
    await pg.exec('UPDATE crm_leads SET account_id = ' + a.id + ' WHERE id = ' + lead.id);
    await pg.exec("UPDATE crm_accounts SET historical_deal_amount = 600000, has_overseas_deal = TRUE, last_deal_at = '2026-01-01T00:00:00Z' WHERE id = " + a.id);
    await pg.exec('UPDATE crm_accounts SET historical_deal_amount = 500000 WHERE id = ' + b.id);

    const preview = await service.previewMergeAccounts(await actor(3), input);
    expect(preview).toMatchObject({ allowed: true, blockers: [], migration: { contacts: 1, collaborators: 2, partnerLinks: 2, leads: 1 } });
    expect((await stored(a.id)).merged_into_id).toBeNull();
    const versions = await mergeInput(input);
    await expect(service.mergeAccounts(await actor(4), versions)).rejects.toMatchObject(denied);
    await expect(service.mergeAccounts(admin, { ...versions, targetVersion: 9 })).rejects.toMatchObject(conflict('VERSION_CONFLICT'));
    const merged = await service.mergeAccounts(admin, versions);
    expect(merged.account).toMatchObject({ id: b.id, grade: 'A', erpBpCode: 'BP-M', creditCode: credit(3), ownerId: '5',
      erpSummary: { historicalDealAmount: 1_100_000, hasOverseasDeal: true } });
    expect(await stored(a.id)).toMatchObject({ status: 'merged', merged_into_id: Number(b.id), erp_bp_code: null, credit_code: null });
    expect(await rows('SELECT account_id FROM crm_contacts WHERE id = ' + person.id)).toEqual([{ account_id: Number(b.id) }]);
    expect(await rows('SELECT account_id FROM crm_leads')).toEqual([{ account_id: Number(b.id) }]);
    expect(await rows('SELECT account_id, user_id, access_level FROM crm_account_collaborators'))
      .toEqual([{ account_id: Number(b.id), user_id: 7, access_level: 'readonly' }]);
    expect(await rows('SELECT account_id, partner_id FROM crm_account_links ORDER BY id')).toEqual([
      { account_id: Number(b.id), partner_id: Number(partner.id) }, { account_id: Number(reseller.id), partner_id: Number(b.id) }]);
    const [entry] = await audits('account.merge');
    expect(entry).toMatchObject({ target_id: b.id, before_json: {
      source: { id: a.id, erpBpCode: 'BP-M' }, target: { id: b.id }, references: { contactIds: [person.id], leadIds: [lead.id] },
    } });
    expect(JSON.stringify(entry)).not.toContain(phone(6));
    await expect(update(1, { id: a.id, version: 2 }, { bgName: '示例' })).rejects.toMatchObject(conflict('ACCOUNT_MERGED'));
    expect((await service.listAccounts(admin, { view: 'management' })).items.map(item => item.id)).not.toContain(a.id);
  });

  it('refuses different ERP codes, isolation, a mere shared name and foreign scopes', async () => {
    const cases: [string, Row, Row][] = [
      ['ERP_CODE_MISMATCH', { erpBpCode: 'BP-X' }, { erpBpCode: 'BP-Y' }],
      ['CREDIT_CODE_MISMATCH', { creditCode: credit(4) }, { creditCode: credit(5) }],
      ['ENTITY_ISOLATED', { ownershipType: 'joint_venture' }, {}],
      ['ENTITY_ISOLATED', {}, { entityIsolated: true }],
      ['LEGAL_ENTITY_MISMATCH', { legalEntityName: '另一示例法人' }, {}],
      ['NO_EQUITY_RELATION', { parentGroupId: null }, { parentGroupId: null }],
      ['NO_EQUITY_RELATION', { ownershipType: 'independent' }, {}],
      ['SCOPE_MISMATCH', {}, { productLine: 'beta' }],
    ];
    for (const [code, source, target] of cases) {
      const { input } = await twins(source, target);
      await expect(service.previewMergeAccounts(await actor(1), input)).resolves.toMatchObject({ allowed: false });
      await expect(service.mergeAccounts(await actor(1), await mergeInput(input)), code).rejects.toMatchObject(conflict(code));
    }
    expect(await audits('account.merge')).toHaveLength(0);
  });

  it('rolls everything back on a contact conflict or a failing audit', async () => {
    const { a, b, input } = await twins();
    await contact(4, a.id, { phone: phone(7) });
    const twin = await contact(5, b.id, { phone: phone(7) });
    await contact(4, a.id, { phone: phone(8) });
    const state = () => Promise.all(['crm_accounts', 'crm_contacts'].map(table => rows('SELECT * FROM ' + table + ' ORDER BY id')));
    const before = await state();
    await expect(service.mergeAccounts(await actor(1), await mergeInput(input))).rejects.toMatchObject(conflict('CONTACT_PHONE_CONFLICT'));
    expect(await state()).toEqual(before);
    await service.updateContact(await actor(5), { contactId: twin.id, version: 1, phone: null });
    const cleared = await state();
    await withoutAudit(async () => {
      await expect(service.mergeAccounts(await actor(1), await mergeInput(input))).rejects.toMatchObject({ status: 503 });
    });
    expect(await state()).toEqual(cleared);
    await expect(service.mergeAccounts(await actor(1), await mergeInput(input))).resolves.toMatchObject({ migrated: { contacts: 2 } });
  });
});

describe('handover and export', () => {
  const transfer = async (by: number, accounts: { id: string; version: number }[], ownerId: number) =>
    service.batchTransferAccounts(await actor(by), {
      items: accounts.map(({ id, version }) => ({ accountId: id, version })), ownerId, reason: '团队调整',
    });

  it('hands over a batch, sends one message and drops the old access', async () => {
    const accounts = [await create(4), await create(4), await create(4)];
    await service.setCollaborator(await actor(4), { accountId: accounts[0].id, userId: 5, accessLevel: 'readonly' });
    await expect(transfer(3, accounts, 5)).resolves.toMatchObject({ transferred: 3, notified: true });
    expect(await rows('SELECT DISTINCT owner_id, team, version FROM crm_accounts')).toEqual([{ owner_id: 5, team: 'A', version: 2 }]);
    expect(await rows('SELECT id FROM crm_account_collaborators')).toHaveLength(0);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toMatchObject({ recipientUserId: '5', eventType: 'status_change', actionUrl: '/crm/accounts' });
    expect(await audits('account.transfer')).toHaveLength(3);
    await expect(service.getAccount(await actor(4), { accountId: accounts[0].id })).rejects.toMatchObject(denied);
    notify.mockRejectedValueOnce(new Error('offline'));
    await expect(transfer(3, accounts.map(({ id }) => ({ id, version: 2 })), 4)).resolves.toMatchObject({ notified: false });
  });

  it('rolls the batch back for a foreign, stale or repeated account and an ineligible receiver', async () => {
    const [own, foreign] = [await create(4), await create(7)];
    await expect(transfer(3, [own, foreign], 5)).rejects.toMatchObject(denied);
    await expect(transfer(3, [own, { ...await create(4), version: 9 }], 5)).rejects.toMatchObject(conflict('VERSION_CONFLICT'));
    await expect(transfer(3, [own, own], 5)).rejects.toMatchObject({ status: 400 });
    await expect(transfer(4, [own], 5)).rejects.toMatchObject(denied);
    for (const receiver of [7, 8, 9, 10, 404]) await expect(transfer(3, [own], receiver)).rejects.toMatchObject(denied);
    tables.crm_user_scope_ext.find(row => row.user_id === 5)!.enabled = false;
    await expect(transfer(3, [own], 5)).rejects.toMatchObject(denied);
    tables.crm_user_scope_ext.find(row => row.user_id === 5)!.enabled = true;
    await withoutAudit(async () => { await expect(transfer(3, [own], 5)).rejects.toMatchObject({ status: 503 }); });
    expect(await stored(own.id)).toMatchObject({ owner_id: 4, version: 1 });
    expect(notify).not.toHaveBeenCalled();
    expect(await audits('account.transfer')).toHaveLength(0);
  });

  it('exports masked columns of the own scope without formulas', async () => {
    const account = await create(4, { name: '=HYPERLINK("x")', creditCode: credit(6) });
    await contact(4, account.id, { phone: phone(9) });
    const foreign = await create(7);
    for (const by of [4, 9]) await expect(service.exportAccounts(await actor(by), {})).rejects.toMatchObject(denied);
    const result = await service.exportAccounts(await actor(3), {});
    expect(result.total).toBe(1);
    expect(result.csv).toContain('"\'=HYPERLINK(""x"")"');
    for (const secret of [credit(6), phone(9), foreign.name]) expect(result.csv).not.toContain(secret);
    await expect(service.exportAccounts(await actor(3), { columns: ['phone'] })).rejects.toMatchObject({ status: 400 });
    for (const text of ['+1', '-1', '@x', '\t=1', ' =1', '＝1']) expect(safeCell(text).startsWith('"\'')).toBe(true);
    expect(safeCell('示例')).toBe('"示例"');
    await withoutAudit(async () => {
      await expect(service.exportAccounts(await actor(3), {})).rejects.toMatchObject({ status: 503 });
    });
  });

  it('answers 429 beyond 500 rows and beyond the daily limit', async () => {
    const lead = await actor(3);
    await create(4);
    const results = await Promise.allSettled(Array.from({ length: 11 }, () => service.exportAccounts(lead, {})));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(10);
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: { status: 429, code: 'EXPORT_DAILY_LIMIT' } });
    await expect(service.exportAccounts(await actor(1), {})).resolves.toMatchObject({ total: 1 });
    clock = new Date('2026-12-16T16:30:00.000Z'); // The next day in the business time zone.
    await expect(service.exportAccounts(lead, {})).resolves.toMatchObject({ total: 1 });

    const columns = 'name, legal_entity_name, ownership_type, entity_isolated, grade, status, region_code, product_line, department, ' +
      'team, owner_id, historical_deal_amount, active_deal_count, has_overseas_deal, version, created_by, created_at, updated_at';
    await pg.exec('INSERT INTO crm_accounts (account_code, ' + columns + ") SELECT 'BULK-' || n, " +
      columns.replace(/^name/, "'批量示例' || n") + ' FROM crm_accounts, generate_series(1, 500) n');
    await expect(service.exportAccounts(lead, {})).rejects.toMatchObject({ status: 429, code: 'EXPORT_ROW_LIMIT' });
  });
});

describe('lead conversion', () => {
  async function following(by: number, company: string, n: number) {
    const leads = createLeadService(db, read, { now: () => clock });
    const lead = (await leads.createLead(await actor(by), { eventKey: 'bind-' + n + '-lead', productLine: 'alpha', company })).lead!;
    await pg.exec("UPDATE crm_leads SET status = 'following' WHERE id = " + lead.id);
    return lead;
  }
  const createDeal = vi.fn(async (_lead: { accountId: string | null }) => ({ dealId: 'DEAL-1' }));
  const ready = createLeadService(db, read, { now: () => clock, createDeal, bindAccount: service.bindAccount });
  const convert = async (lead: { id: string }, n: number, extra: Row = {}) =>
    ready.convertToDeal(await actor(4), { leadId: lead.id, version: 1, eventKey: 'convert-' + n, ...extra });
  const matched = async (by: number, lead: { id: string }) =>
    (await ready.leadGet(await actor(by), { leadId: lead.id })).lead.matchedAccount;

  beforeEach(() => { createDeal.mockClear(); });

  it('names the known customer behind a lead, with its group', async () => {
    const group = await create(1, { name: '示例集团' });
    const account = await create(1, { name: '示例 穿透公司', ownerId: 4, parentGroupId: group.id,
      legalEntityName: '示例穿透法人', ownershipType: 'wholly_owned' });
    const lead = await following(4, '示例穿透公司', 11);
    expect(await matched(1, lead)).toEqual({ id: Number(account.id), name: account.name, groupRootName: '示例集团', accountTier: 'D' });
    expect(await matched(4, lead)).toMatchObject({ id: Number(account.id), name: account.name });
    expect(await matched(4, await following(4, '示例全新公司', 12))).toBeNull();
    await pg.exec('UPDATE crm_accounts SET merged_into_id = ' + group.id + ' WHERE id = ' + account.id);
    expect(await matched(4, lead)).toBeNull();
  });

  it('prefers the converted customer and keeps a foreign one to itself', async () => {
    const lead = await following(4, '示例转化前公司', 13);
    expect(await matched(4, lead)).toBeNull();
    const chosen = await create(4);
    await convert(lead, 13, { accountId: chosen.id });
    expect(createDeal).toHaveBeenCalledTimes(1);
    expect(await matched(4, lead)).toMatchObject({ id: Number(chosen.id), name: chosen.name });
    await create(7, { name: '示例他人公司' });
    expect(await matched(4, await following(4, '示例他人公司', 14))).toBeNull();
  });

  it('files or finds the customer in the conversion transaction', async () => {
    const first = await convert(await following(4, '转化示例公司', 1), 1);
    const accountId = first.lead.accountId!;
    expect(await stored(accountId)).toMatchObject({ name: '转化示例公司', owner_id: 4, team: 'A', grade: 'D' });
    expect(createDeal.mock.calls[0][0]).toMatchObject({ accountId });
    await expect(convert(await following(4, '转化示例公司', 2), 2)).resolves.toMatchObject({ lead: { accountId } });
    const chosen = await create(4);
    await expect(convert(await following(4, '另一示例公司', 3), 3, { accountId: chosen.id })).resolves.toMatchObject({ lead: { accountId: chosen.id } });
    expect(await audits('account.bind_lead')).toHaveLength(3);
  });

  it('refuses a foreign customer and leaves nothing behind when the deal fails', async () => {
    const foreign = await create(7, { name: '他人示例公司' });
    const lead = await following(4, '他人示例公司', 4);
    await expect(convert(lead, 4)).rejects.toMatchObject(conflict('ACCOUNT_AMBIGUOUS'));
    await expect(convert(lead, 4, { accountId: foreign.id })).rejects.toMatchObject(denied);
    const fresh = await following(4, '回滚示例公司', 5);
    createDeal.mockRejectedValueOnce(new Error('offline'));
    await expect(convert(fresh, 5)).rejects.toThrow('offline');
    await withoutAudit(async () => { await expect(convert(fresh, 6)).rejects.toMatchObject({ status: 503 }); });
    expect(await rows("SELECT id FROM crm_accounts WHERE name = '回滚示例公司'")).toHaveLength(0);
    expect(await rows("SELECT id FROM crm_leads WHERE status = 'converted'")).toHaveLength(0);
  });
});

describe('HTTP actions', () => {
  const actions = accountActions(read, service);
  function context(method: string, id?: number, role = 'crm_sales'): ActionContext {
    return {
      state: { currentUser: id ? { id } : undefined, currentRole: role }, request: { method }, headers: {}, set: vi.fn(),
      throw(status, code) { throw Object.assign(new Error(code), { status, code }); },
    };
  }

  it('fails closed for anonymous, forged and impersonated requests', async () => {
    const next = vi.fn(async () => {});
    expect(Object.keys(actions)).toHaveLength(17);
    for (const [name, handler] of Object.entries(actions)) {
      const method = /^(?:listAccounts|getAccount|accountTree|listContacts)$/.test(name) ? 'GET' : 'POST';
      await expect(handler(context(method), next)).rejects.toMatchObject({ status: 401 });
      await expect(handler(context(method, 4, 'crm_admin'), next)).rejects.toMatchObject(denied);
      await expect(handler(context(method === 'GET' ? 'POST' : 'GET', 4), next)).rejects.toMatchObject({ status: 405 });
      if (method === 'GET') continue;
      const viewed = context('POST', 4);
      viewed.state.impersonating = true;
      await expect(handler(viewed, next)).rejects.toMatchObject({ status: 403, code: 'IMPERSONATE_READONLY' });
      const preview = context('POST', 1, 'crm_admin');
      preview.query = { previewUserId: '4' };
      await expect(handler(preview, next)).rejects.toMatchObject({ status: 403, code: 'IMPERSONATE_READONLY' });
    }
    for (const { name } of ACCOUNT_COLLECTIONS) {
      const direct = context('GET', 1, 'crm_admin');
      direct.action = { resourceName: name };
      await expect(guardResources(direct, next)).rejects.toMatchObject(denied);
    }
    expect(next).not.toHaveBeenCalled();
  });

  it('creates from the body, previews as a member and runs no DDL', async () => {
    const next = vi.fn(async () => {});
    statements.length = 0;
    const post = context('POST', 4);
    Object.assign(post.request, { body: { name: '接口示例客户', grade: 'A' } });
    await actions.createAccount(post, next);
    expect(post.body).toMatchObject({ account: { grade: 'D', productLine: 'alpha' } });
    const preview = context('GET', 1, 'crm_admin');
    preview.query = { previewUserId: '4' };
    await actions.listAccounts(preview, next);
    expect(preview.body).toMatchObject({ total: 1 });
    expect(statements.filter(sql => /^\s*(?:CREATE|ALTER|DROP|DO)\b/i.test(sql))).toEqual([]);
  });

  it('resolves display names for account owners, collaborators, tree leaves, and contact creators', async () => {
    const ownerRow = tables.users.find(row => row.id === 4)!;
    const collabRow = tables.users.find(row => row.id === 5)!;
    ownerRow.nickname = '示例负责人';
    collabRow.username = '示例协作人';

    const sales = await actor(4);
    const created = await service.createAccount(sales, { name: '示例显名客户' });
    expect(created.account.ownerName).toBe('示例负责人');
    expect(created.account.createdByName).toBe('示例负责人');

    await service.setCollaborator(sales, { accountId: created.account.id, userId: '5', accessLevel: 'readonly' });
    await service.createContact(sales, { accountId: created.account.id, name: '示例联系人' });

    const listed = await service.listAccounts(sales, {});
    expect(listed.items[0].ownerName).toBe('示例负责人');

    const detail = await service.getAccount(sales, { accountId: created.account.id });
    expect(detail.account.ownerName).toBe('示例负责人');
    expect(detail.account.createdByName).toBe('示例负责人');
    expect(detail.collaborators[0].userName).toBe('示例协作人');

    const tree = await service.accountTree(sales, {});
    expect(tree.roots[0].accounts[0].ownerName).toBe('示例负责人');

    const contacts = await service.listContacts(sales, { accountId: created.account.id });
    expect(contacts.items[0].createdByName).toBe('示例负责人');
  });

  it('answers askAccountAi from permission-scoped structured facts without 500 when AI gateway is unconfigured', async () => {
    const sales = await actor(4);
    const foreign = await actor(7);
    const created = await service.createAccount(sales, { name: '示例追问客户' });
    await service.createContact(sales, { accountId: created.account.id, name: '示例对接人' });

    const reply = await service.askAccountAi(sales, { accountId: created.account.id, question: '账期与历史成交如何？' });
    expect(reply.accountId).toBe(created.account.id);
    expect(reply.source).toBe('local');
    expect(reply.answer).toContain('历史');
    expect(reply.sourcesCount).toBeGreaterThanOrEqual(2);

    await expect(service.askAccountAi(foreign, { accountId: created.account.id, question: '历史成交' })).rejects.toMatchObject({ status: 403 });
  });
});
