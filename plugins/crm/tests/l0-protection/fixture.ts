import { expect } from 'vitest';
import { workCalendar } from '../../../workbench-shell/src/shared/platform-config';
import { createPoolMonitor } from '../../src/server/pool-monitor';
import { createPoolService } from '../../src/server/pool-service';
import { registerPoolPolicy } from '../../src/server/pool-settings';
import { CRM_ROLES } from '../../src/shared/roles';
import { dealFixture, type DealFixture, type Row } from '../deal-fixture';
import { poolRules } from '../pool-fixture';

export const monday = '2026-12-28T10:00:00+08:00';
export const calendar = workCalendar.parse({
  utcOffsetMinutes: 480, holidays: ['2027-01-01'], workdays: ['2027-01-02'],
});
export const phone = ['139', '0000', '0246'].join('');
export const email = ['synthetic', '@', 'example', '.test'].join('');
export const contact = { name: '合成对接人', phone, email, imHandle: 'synthetic_contact' };
export function masked(value: unknown) {
  const body = JSON.stringify(value);
  for (const secret of Object.values(contact)) expect(body.includes(secret)).toBe(false);
}
export function viewer(f: DealFixture) {
  f.state.tables.rolesUsers.find(row => row.userId === 9)!.roleName = 'crm_global_viewer';
}

export async function businessFixture() {
  const f = await dealFixture();
  const remove = registerPoolPolicy(f.db);
  const deps = { now: () => f.state.clock, notify: f.notify };
  const pool = createPoolService(f.db, f.read, deps);
  const monitor = createPoolMonitor(f.db, f.read, pool, deps);
  const rules = [...poolRules(), ...['read', 'write', 'collaborator', 'merge', 'export', 'reveal', 'transfer']
    .map(key => ({ domain: 'crm', action: 'account.' + key, allowedRoles: [...CRM_ROLES] }))];

  async function resetCase() {
    await f.reset();
    f.state.tables.roles = [];
    f.at(monday);
    viewer(f);
    await f.configure('platform', 'work_calendar', calendar);
    await f.configure('platform', 'rbac_policies', { rules: rules.map(rule => ({
      ...rule, allowedRoles: [...new Set([...rule.allowedRoles, 'crm_global_viewer'])],
    })) });
    await f.pg.exec(`ALTER TABLE crm_pool_events DISABLE TRIGGER USER;
      TRUNCATE crm_pool_events, crm_pool_records, crm_pool_cooldowns, crm_user_scope_ext, crm_routing_rules RESTART IDENTITY;
      ALTER TABLE crm_pool_events ENABLE TRIGGER USER`);
    for (const scope of f.state.tables.crm_user_scope_ext) {
      await f.pg.query(`INSERT INTO crm_user_scope_ext
        (user_id, region, org_path, team_id, product_lines, enabled, version) VALUES ($1,$2,$3,$4,$5,TRUE,1)`,
      [scope.user_id, scope.region, scope.org_path, scope.team_id, JSON.stringify(scope.product_lines)]);
    }
    await f.pg.query(`INSERT INTO crm_routing_rules (code,type,priority,conditions,target,enabled,version)
      VALUES ('market','pool_market',1,$1,$2,TRUE,1)`, [JSON.stringify({ region: ['east', 'west'] }), JSON.stringify({ market: 'domestic' })]);
  }
  async function giveBack(account: { id: string; version: number }, by = 4) {
    return pool.actions.returnToPool(await f.actor(by), { accountId: account.id, version: account.version, reason: 'no_demand' });
  }
  async function claim(by: number, { accountId, version }: { accountId: string; version: number }) {
    return pool.actions.claimPoolAccount(await f.actor(by), { accountId, version });
  }
  async function ownership() {
    return f.rows('SELECT id,owner_id,status,version,merged_into_id FROM crm_accounts ORDER BY id');
  }
  return { ...f, pool, monitor, deps, resetCase, giveBack, claim, ownership,
    async close() { remove(); await f.pg.close(); },
  };
}
export type Business = Awaited<ReturnType<typeof businessFixture>>;

export async function dispatch(f: DealFixture, ownerId = 4, input: Row = {}) {
  const admin = await f.actor(1);
  const lead = (await f.leads.createLead(admin, {
    company: '合成线索企业', productLine: 'alpha', eventKey: f.key(), ...input,
  })).lead!;
  const leadId = lead.id;
  await expect(f.leads.advanceStage(admin, { leadId, eventKey: f.key(), version: lead.version, toStatus: 'assigned' }))
    .rejects.toMatchObject({ status: 409, code: 'ILLEGAL_TRANSITION' });
  const confirmed = await f.leads.marketConfirm(admin, { leadId, eventKey: f.key(), version: lead.version, leaderId: 3 });
  const assigned = await f.leads.leaderReassign(await f.actor(3), {
    leadId, eventKey: f.key(), version: confirmed.lead.version, ownerId, reason: '分派跟进',
  });
  expect(assigned.lead).toMatchObject({ ownerId: String(ownerId), leaderId: '3', status: 'assigned' });
  return assigned.lead;
}
