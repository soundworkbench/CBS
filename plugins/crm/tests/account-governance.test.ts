import type { Handler } from '@nocobase/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CRM_ROLES } from '../src/shared/roles';
import { createAccountStore } from '../src/server/account-store';
import { install } from '../src/server/modules/account-governance';
import { defaults } from '../src/server/modules/account-governance/policy';
import { ensureSnapshots, snapshotGuard } from '../src/server/modules/account-governance/schema';
import { csvCell } from '../src/server/modules/account-governance/view';
import { dealFixture, httpContext, policyRules, type DealFixture, type Row } from './deal-fixture';

let f: DealFixture;
let unregister: () => void;
const actions: Record<string, Handler> = {};
const rules = () => [...policyRules(), ...['account.read', 'account.write', 'account.collaborator', 'account.merge',
  'account.export', 'account.reveal', 'account.transfer'].map(action => ({ domain: 'crm', action, allowedRoles: CRM_ROLES }))];
const denied = { status: 403 };
const conflict = { status: 409 };
const get = new Set(['decisionOrgchart', 'listContacts', 'getAccount', 'listAccounts', 'accountTree', 'accountMergeHistory']);
const next = async () => {};

async function call(name: string, id: number, input: Row) {
  const ctx = httpContext(get.has(name) ? 'GET' : 'POST', id,
    id === 1 ? 'crm_admin' : id === 9 ? 'crm_global_viewer' : 'crm_sales', input);
  await actions[name](ctx, next);
  return ctx.body as Row;
}

beforeAll(async () => {
  f = await dealFixture();
  unregister = await install(f.db, { use() {} }, actions, f.accounts, f.deals, f.read,
    async id => ['on', 'member-' + id].join('_'), () => f.state.clock);
}, 30000);

beforeEach(async () => {
  await f.reset();
  f.state.tables.rolesUsers.push({ userId: 9, roleName: 'crm_global_viewer' });
  await f.configure('platform', 'rbac_policies', { rules: rules() });
});
afterAll(async () => {
  unregister();
  await f.pg.close();
});

const contact = async (accountId: string, decisionRole = '决策人', reportsToContactId?: string) => {
  const result = await call('createContact', 1, { name: '合成联系人', accountId, decisionRole, reportsToContactId });
  return String((result.contact as Row).id);
};
const move = (contactId: string, reportsToContactId: string) =>
  call('updateContact', 1, { contactId, version: 1, reportsToContactId });

describe('account governance access and reporting lines', () => {
  it('rejects missing identity, foreign IDs, broken policy and native access to snapshots', async () => {
    const accountId = (await f.account(4)).id;
    await expect(call('decisionOrgchart', 0, { accountId })).rejects.toMatchObject({ status: 401 });
    await expect(call('decisionOrgchart', 7, { accountId })).rejects.toMatchObject(denied);
    const ctx = httpContext('GET', 1, 'crm_admin');
    ctx.action = { resourceName: 'crm_account_merge_snapshots' };
    await expect(snapshotGuard(ctx, next)).rejects.toMatchObject(denied);
    await f.configure('platform', 'rbac_policies', { rules: null });
    await expect(call('decisionOrgchart', 1, { accountId })).rejects.toMatchObject(denied);
    await f.pg.exec('DELETE FROM wb_platform_configs');
    await expect(call('listAccounts', 4, {})).rejects.toMatchObject(denied);
  });

  it('isolates historical damage and never emits contact data or traverses another account', async () => {
    const id = (await f.account(4)).id;
    const other = await contact((await f.account(7)).id);
    const a = await contact(id);
    const b = await contact(id, '技术评估', a);
    const c = await contact(id, '商务采购', b);
    await contact(id, '财务付款', a);
    await expect(move(a, a)).rejects.toMatchObject({ status: 400 });
    await expect(move(a, c)).rejects.toMatchObject({ status: 400 });
    await expect(move(a, other)).rejects.toMatchObject(denied);
    const chart = await call('decisionOrgchart', 9, { accountId: id });
    expect(chart).toEqual({
      nodes: ['决策人', '技术', '采购', '财务'].map((role, i) => ({ code: 'C' + (i + 1), role })),
      edges: [{ from: 'C1', to: 'C2' }, { from: 'C2', to: 'C3' }, { from: 'C1', to: 'C4' }], repairRequired: false,
    });
    await f.pg.query('UPDATE crm_contacts SET reports_to_contact_id = $1 WHERE id = $2', [other, a]);
    await expect(call('decisionOrgchart', 4, { accountId: id })).resolves.toMatchObject({ repairRequired: true, edges: chart.edges });
    await f.pg.query('UPDATE crm_contacts SET reports_to_contact_id = $1 WHERE id = $2', [c, a]);
    await expect(call('decisionOrgchart', 4, { accountId: id })).resolves.toMatchObject({
      repairRequired: true, edges: [{ from: 'C1', to: 'C4' }],
    });
  });

  it('serializes opposite changes under the account lock', async () => {
    const account = await f.account(4);
    const a = await contact(account.id);
    const b = await contact(account.id);
    const results = await Promise.allSettled([move(a, b), move(b, a)]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: { status: 400 } });
    expect(await f.rows('SELECT id FROM crm_contacts WHERE version = 2')).toHaveLength(1);
  });

  it('keeps a global reader masked even when the policy includes that role for writes', async () => {
    const accountId = (await f.account(4)).id;
    const contactId = await contact(accountId);
    const before = await f.rows('SELECT id FROM sw_governance_audit_logs');
    expect(JSON.stringify(await call('listContacts', 9, { accountId }))).not.toContain('合成联系人');
    for (const name of ['updateAccount', 'updateContact', 'revealContact', 'setCollaborator', 'removeCollaborator',
      'previewMergeAccounts', 'mergeAccounts', 'exportAccounts', 'addTimelineNote']) {
      const input = name === 'setCollaborator' ? { accountId, userId: 7, accessLevel: 'readonly' }
        : name === 'removeCollaborator' ? { accountId, userId: 7 } : name.includes('erge') ?
          { sourceId: accountId, targetId: '55' } : { accountId, contactId };
      await expect(call(name, 9, input)).rejects.toMatchObject(denied);
    }
    expect(await f.rows('SELECT id FROM sw_governance_audit_logs')).toEqual(before);
  });
});

describe('single-account grants', () => {
  it('changes level idempotently and denies the previously authorized session immediately on revoke', async () => {
    const accountId = (await f.account(4)).id;
    const other = (await f.account(4)).id;
    await contact(accountId);
    const member = { accountId, userId: 7 };
    const grant = (accessLevel: string) => call('setCollaborator', 4, { ...member, accessLevel });
    const old = httpContext('GET', 7, 'crm_sales', { accountId });
    const note = { accountId, note: '合成跟进', eventKey: f.key() };
    await grant('readonly');
    await actions.getAccount(old, next);
    expect(JSON.stringify(await call('listContacts', 7, { accountId }))).not.toContain('合成联系人');
    await expect(call('getAccount', 7, { accountId: other })).rejects.toMatchObject(denied);
    await expect(call('addTimelineNote', 7, note)).rejects.toMatchObject(denied);
    await grant('collaborate');
    await grant('collaborate');
    await expect(call('addTimelineNote', 7, note)).resolves.toMatchObject({ replayed: false });
    await expect(call('updateAccount', 7, { accountId, version: 1, name: '替换' })).rejects.toMatchObject(denied);
    await expect(call('setCollaborator', 7, { accountId, userId: 5, accessLevel: 'readonly' })).rejects.toMatchObject(denied);
    await expect(call('createContact', 7, { accountId, name: '越界' })).rejects.toMatchObject(denied);
    await call('removeCollaborator', 4, member);
    await expect(actions.getAccount(old, next)).rejects.toMatchObject(denied);
    await expect(call('addTimelineNote', 7, { ...note, eventKey: f.key() })).rejects.toMatchObject(denied);
    const audit = await f.rows("SELECT before_json, after_json FROM sw_governance_audit_logs WHERE action LIKE 'crm.account.collaborator%' ORDER BY id");
    expect(audit).toHaveLength(3);
    expect(audit[2]).toMatchObject({ before_json: { accessLevel: 'collaborate' }, after_json: { accessLevel: null } });
  });

  it('rolls back a grant if its audit insert fails', async () => {
    const accountId = (await f.account(4)).id;
    await rejectAudit('crm.account.collaborator_set', async () => {
      await expect(call('setCollaborator', 4, { accountId, userId: 7, accessLevel: 'readonly' })).rejects.toMatchObject({ status: 503 });
    });
    expect(await f.rows('SELECT id FROM crm_account_collaborators')).toEqual([]);
  });
});

async function rejectAudit(action: string, work: () => Promise<void>) {
  await f.pg.exec(`CREATE OR REPLACE FUNCTION fail_governance_test() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'injected failure'; END; $$;
    CREATE TRIGGER fail_audit BEFORE INSERT ON sw_governance_audit_logs FOR EACH ROW
    WHEN (NEW.action = '${action}') EXECUTE FUNCTION fail_governance_test()`);
  try { await work(); } finally { await f.pg.exec('DROP TRIGGER fail_audit ON sw_governance_audit_logs'); }
}

async function twins() {
  const parentGroupId = (await f.account(4)).id;
  const profile = { parentGroupId, ownershipType: 'wholly_owned', legalEntityName: '合成法人' };
  const sourceId = (await f.account(4, { ...profile, erpBpCode: 'BP-A' })).id;
  const targetId = (await f.account(4, profile)).id;
  return { sourceId, targetId };
}

async function verifiedPair() {
  const pair = await twins();
  for (const accountId of Object.values(pair)) {
    const lead = await f.lead(4);
    await f.pg.query("UPDATE crm_leads SET registry_status = 'verified', company = '合成法人', account_id = $1 WHERE id = $2", [accountId, lead.id]);
    await f.pg.query(`INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, request_hash, payload, created_at)
      VALUES ($1, $2, 'registry_verify', 4, 'synthetic', '{"registryStatus":"verified","registeredName":"合成法人"}', now())`, [lead.id, f.key()]);
  }
  return pair;
}

async function confirm(pair: Row) {
  const { previewDigest, expiresAt, sourceVersion, targetVersion } = await call('previewMergeAccounts', 1, pair);
  return { ...pair, previewDigest, expiresAt, sourceVersion, targetVersion, confirmed: true };
}

describe('verified merge', () => {
  it('installs append-only snapshots without invoking Sequelize bind parsing', async () => {
    const ddl: string[] = [];
    const sequelize = {
      transaction: (work: (tx: object) => Promise<unknown>): Promise<unknown> =>
        f.pg.transaction(tx => work({ sequelize, tx })),
      async query(statement: string, options: {
        transaction: { sequelize: object; tx: Pick<typeof f.pg, 'query'> };
        bind?: unknown[];
      }) {
        if ('bind' in options && statement.includes('$$')) {
          throw Object.assign(new Error('syntax error at or near "$"'), { code: '42601' });
        }
        expect(options).not.toHaveProperty('bind');
        expect(options.transaction.sequelize).toBe(sequelize);
        if (/^CREATE\b/i.test(statement)) {
          expect(statement).not.toContain('$');
          ddl.push(statement);
        }
        const result = await options.transaction.tx.query(statement);
        return [result.rows, result];
      },
    };
    const store = createAccountStore({ sequelize } as unknown as typeof f.db);
    await expect(ensureSnapshots(store)).resolves.toBeUndefined();
    expect(ddl).toEqual([
      expect.stringContaining('CREATE TABLE'), expect.stringContaining('CREATE INDEX'),
      expect.stringContaining('FUNCTION crm_ag_append_only()'), expect.stringContaining('TRIGGER trg_crm_ag_append_only'),
    ]);
    for (const statement of ['UPDATE crm_account_merge_snapshots SET snapshot = snapshot',
      'DELETE FROM crm_account_merge_snapshots', 'TRUNCATE crm_account_merge_snapshots']) {
      await expect(f.pg.exec(statement)).rejects.toMatchObject({ code: '42501', message: 'CRM_MERGE_IMMUTABLE' });
    }
  });

  it('rejects unverified names and independent, isolated or conflicting entities in both phases', async () => {
    const pair = await twins();
    const refuse = async (code: string) => {
      await expect(call('previewMergeAccounts', 1, pair)).rejects.toMatchObject({ ...conflict, code });
      await expect(call('mergeAccounts', 1, { ...pair, sourceVersion: 1, targetVersion: 1, confirmed: true }))
        .rejects.toMatchObject({ ...conflict, code });
    };
    await refuse('LEGAL_ENTITY_UNVERIFIED');
    for (const [change, code] of [["erp_bp_code = 'BP-B'", 'ERP_CODE_MISMATCH'], ["ownership_type = 'joint_venture'", 'ENTITY_ISOLATED'],
      ["ownership_type = 'independent'", 'NO_EQUITY_RELATION'], ["ownership_type = 'university_research'", 'ENTITY_ISOLATED'],
      ['entity_isolated = true', 'ENTITY_ISOLATED'], ["legal_entity_name = '另一法人'", 'LEGAL_ENTITY_MISMATCH']]) {
      await f.pg.query('UPDATE crm_accounts SET ' + change + ' WHERE id = $1', [pair.targetId]);
      await refuse(code);
      await f.pg.query(`UPDATE crm_accounts SET erp_bp_code = NULL, ownership_type = 'wholly_owned',
        legal_entity_name = '合成法人', entity_isolated = false WHERE id = $1`, [pair.targetId]);
    }
    await f.pg.query("UPDATE crm_accounts SET credit_code = repeat('A', 18) WHERE id = $1", [pair.sourceId]);
    await f.pg.query("UPDATE crm_accounts SET credit_code = repeat('B', 18) WHERE id = $1", [pair.targetId]);
    await refuse('CREDIT_CODE_MISMATCH');
    await expect(call('previewMergeAccounts', 7, pair)).rejects.toMatchObject(denied);
  });

  it('rejects duplicate contacts, damaged reporting lines and incompatible team levels without moving either side', async () => {
    const pair = await verifiedPair();
    const a = await contact(pair.sourceId);
    await contact(pair.targetId);
    await f.pg.query('UPDATE crm_contacts SET phone_normalized = $1', [['139', '0000', '0034'].join('')]);
    await expect(call('previewMergeAccounts', 1, pair)).rejects.toMatchObject({ code: 'CONTACT_DUPLICATE' });
    await f.pg.query('UPDATE crm_contacts SET phone_normalized = NULL, reports_to_contact_id = id WHERE id = $1', [a]);
    await expect(call('previewMergeAccounts', 1, pair)).rejects.toMatchObject({ code: 'REPORT_CONFLICT' });
    await f.pg.exec('UPDATE crm_contacts SET reports_to_contact_id = NULL');
    await call('setCollaborator', 4, { accountId: pair.sourceId, userId: 7, accessLevel: 'collaborate' });
    await call('setCollaborator', 4, { accountId: pair.targetId, userId: 7, accessLevel: 'readonly' });
    await expect(call('previewMergeAccounts', 1, pair)).rejects.toMatchObject({ code: 'COLLABORATOR_CONFLICT' });
    expect(await f.rows('SELECT DISTINCT account_id FROM crm_contacts')).toHaveLength(2);
    expect(await f.rows('SELECT DISTINCT account_id FROM crm_account_collaborators')).toHaveLength(2);
  });

  it('binds preview to relation versions and expiry, then migrates once with immutable history', async () => {
    await ensureSnapshots(createAccountStore(f.db));
    const pair = await verifiedPair();
    const { sourceId, targetId } = pair;
    const stale = await confirm(pair);
    const parent = await contact(sourceId);
    await contact(sourceId, '财务付款', parent);
    await expect(call('mergeAccounts', 1, stale)).rejects.toMatchObject(conflict);
    const deal = await f.deal(4, { accountId: sourceId });
    await f.pg.query(`UPDATE crm_deals SET attachments_json = '[{"reference":"original"}]' WHERE id = $1`, [deal.id]);
    await f.pg.query("UPDATE crm_lead_events SET recording_id = 'original-recording' WHERE kind = 'registry_verify' AND lead_id IN " +
      '(SELECT id FROM crm_leads WHERE account_id = $1)', [sourceId]);
    await call('setCollaborator', 4, { accountId: sourceId, userId: 7, accessLevel: 'readonly' });
    await call('addTimelineNote', 4, { accountId: sourceId, eventKey: f.key(), note: '合成时间轴' });
    const expired = await confirm(pair);
    f.state.clock = new Date(f.state.clock.getTime() + 301000);
    await expect(call('mergeAccounts', 1, expired)).rejects.toMatchObject(conflict);
    const valid = await confirm(pair);
    await expect(call('mergeAccounts', 1, { ...valid, confirmed: false })).rejects.toMatchObject(conflict);
    await expect(call('mergeAccounts', 1, { ...valid, previewDigest: 'changed' })).rejects.toMatchObject(conflict);
    await expect(call('mergeAccounts', 1, { ...valid, sourceVersion: 5 })).rejects.toMatchObject(conflict);
    const before = await f.rows('SELECT id, event_key, recording_id FROM crm_lead_events ORDER BY id');
    const result = await call('mergeAccounts', 1, valid);
    expect(result.migrated).toMatchObject({ contacts: 2, deals: 1, collaborators: 1, recordings: 1, attachments: 1, leads: 1 });
    expect(await f.rows('SELECT id, event_key, recording_id FROM crm_lead_events ORDER BY id')).toEqual(before);
    expect(await f.rows('SELECT account_id, attachments_json FROM crm_deals')).toMatchObject([{ account_id: Number(targetId),
      attachments_json: [{ reference: 'original' }] }]);
    expect(await f.rows('SELECT account_id FROM crm_contacts')).toEqual([{ account_id: Number(targetId) }, { account_id: Number(targetId) }]);
    expect(await f.rows('SELECT reports_to_contact_id FROM crm_contacts WHERE reports_to_contact_id IS NOT NULL'))
      .toEqual([{ reports_to_contact_id: Number(parent) }]);
    expect(await f.rows('SELECT DISTINCT account_id FROM crm_leads')).toEqual([{ account_id: Number(targetId) }]);
    expect(await f.rows("SELECT merged_into_id FROM crm_accounts WHERE status = 'merged'")).toEqual([{ merged_into_id: Number(targetId) }]);
    expect(await f.rows('SELECT account_id FROM crm_account_collaborators')).toEqual([{ account_id: Number(targetId) }]);
    expect(await f.rows("SELECT id FROM crm_accounts WHERE erp_bp_code = 'BP-A'")).toEqual([{ id: Number(targetId) }]);
    await expect(call('mergeAccounts', 1, valid)).rejects.toMatchObject(conflict);
    const history = await call('accountMergeHistory', 1, { accountId: targetId });
    expect(history.items).toHaveLength(1);
    expect(JSON.stringify(history)).not.toContain('合成联系人');
    await expect(f.pg.exec('DELETE FROM crm_account_merge_snapshots')).rejects.toThrow();
    await expect(f.pg.exec("UPDATE crm_account_merge_snapshots SET snapshot = '{}'")).rejects.toThrow();
  });

  it('rolls back all references and the audit on a final snapshot failure', async () => {
    const pair = await verifiedPair();
    await contact(pair.sourceId);
    const command = await confirm(pair);
    const before = await f.rows('SELECT id FROM crm_account_merge_snapshots');
    await f.pg.exec(`CREATE OR REPLACE FUNCTION fail_snapshot_test() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'injected failure'; END; $$;
      CREATE TRIGGER fail_snapshot BEFORE INSERT ON crm_account_merge_snapshots FOR EACH ROW EXECUTE FUNCTION fail_snapshot_test()`);
    try { await expect(call('mergeAccounts', 1, command)).rejects.toThrow(); }
    finally { await f.pg.exec('DROP TRIGGER fail_snapshot ON crm_account_merge_snapshots'); }
    expect(await f.rows('SELECT account_id FROM crm_contacts')).toEqual([{ account_id: Number(pair.sourceId) }]);
    expect(await f.rows('SELECT id FROM crm_account_merge_snapshots')).toEqual(before);
    expect(await f.rows("SELECT id FROM sw_governance_audit_logs WHERE action = 'crm.account.merge'")).toEqual([]);
    expect(await f.rows("SELECT id FROM crm_accounts WHERE status = 'merged'")).toEqual([]);
  });
});

describe('guarded CSV', () => {
  it('quotes formulas at the original start, including whitespace and embedded delimiters', () => {
    for (const prefix of ['=', '+', '-', '@', '\t', '\r']) {
      for (const padding of ['', '  ']) {
        const text = padding + prefix + 'a,"b"\nc';
        expect(csvCell(text)).toBe('"\'' + text.replace(/"/g, '""') + '"');
      }
    }
    for (const value of [['138', '0000', '0023'].join(''), ['member', '@', 'example.test'].join('')]) {
      expect(csvCell(value)).not.toContain(value);
    }
  });

  it('applies the view, ordering and column intersection before charging the full filtered set', async () => {
    await f.account(4, { name: 'A-one' });
    await f.account(4, { name: 'A-two' });
    await f.account(4, { name: 'B-three' });
    await f.account(7, { name: 'A-four' });
    const input = { visibleColumns: ['grade', 'name'], keyword: 'A-', sortBy: 'name', sortDirection: 'desc', pageSize: 1 };
    await expect(call('listAccounts', 4, { keyword: 'A-', sortBy: 'name', sortDirection: 'desc', pageSize: 1 }))
      .resolves.toMatchObject({ total: 2, items: [{ name: 'A-two' }] });
    const result = await call('exportAccounts', 4, input);
    expect(result.total).toBe(2);
    expect(result.csv).toBe('\uFEFF"分级","客户名称"\r\n"D","A-two"\r\n"D","A-one"');
    await expect(call('exportAccounts', 4, { visibleColumns: ['name', 'notes'] })).rejects.toMatchObject({ status: 400 });
    await f.configure('crm', 'account_governance', { ...defaults, dailyRows: 4 });
    const parallel = await Promise.allSettled([call('exportAccounts', 4, input), call('exportAccounts', 4, input)]);
    expect(parallel.filter(row => row.status === 'fulfilled')).toHaveLength(1);
    expect(parallel.find(row => row.status === 'rejected')).toMatchObject({ reason: { status: 429 } });
  });

  it('exports 500, rejects 501, and emits no data if auditing fails', async () => {
    await f.pg.exec(`INSERT INTO crm_accounts (account_code, name, legal_entity_name, ownership_type, entity_isolated,
      grade, status, region_code, product_line, department, team, owner_id, historical_deal_amount, active_deal_count,
      has_overseas_deal, version, created_by, created_at, updated_at)
      SELECT 'AC-' || n, '样本' || n, '主体' || n, 'independent', false, 'D', 'active', 'east', 'alpha', 'sales', 'A',
      4, 0, 0, false, 1, 4, now(), now() FROM generate_series(1,500) n`);
    const input = { visibleColumns: ['name'] };
    await expect(call('exportAccounts', 4, input)).resolves.toMatchObject({ total: 500 });
    await rejectAudit('crm.account.export', async () => {
      const ctx = httpContext('POST', 4, 'crm_sales', input);
      await expect(actions.exportAccounts(ctx, next)).rejects.toMatchObject({ status: 503 });
      expect(ctx.body).toBeUndefined();
    });
    await f.account(4);
    await expect(call('exportAccounts', 4, input)).rejects.toMatchObject({ status: 429 });
  });
});
