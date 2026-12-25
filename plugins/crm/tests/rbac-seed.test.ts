import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { rbacPolicies } from '../../workbench-shell/src/shared/platform-config';
import { CrmDenied } from '../src/server/access';
import { createAccountStore } from '../src/server/account-store';
import CrmServer from '../src/server/index';
import { governancePolicy } from '../src/server/modules/account-governance/policy';
import { operations, permissions, reads } from '../src/server/modules/quotes/common';
import { seedCrmRbac } from '../src/server/rbac-seed';
import { CRM_ROLES } from '../src/shared/roles';
import { dealFixture, type DealFixture } from './deal-fixture';

vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const phaseOne = ['lead.read', 'deal.read'].map(action => ({
  domain: 'crm', action, allowedRoles: ['crm_admin'], dataScope: 'team',
}));
const accountWrites = ['account.write', 'account.collaborator', 'account.export', 'account.reveal',
  'account.transfer', 'account.merge'] as const;
const approvers = ['crm_admin', 'crm_mgmt', 'crm_dept_head', 'crm_team_lead'];
const writable = CRM_ROLES.filter(role => role !== 'crm_viewer' && role !== 'crm_global_viewer');
const groups: [string[], string[]][] = [
  [['quote.read', 'channel.read', 'account.read'], CRM_ROLES],
  [['quote.products', 'quote.preview', 'quote.save', 'quote.submit', 'quote.revise', 'quote.void',
    'quote.export', 'quote.send', 'channel.check', 'channel.submit', 'account.write', 'account.collaborator'], writable],
  [['quote.approve', 'channel.approve', 'channel.reject', 'account.export', 'account.reveal', 'account.transfer'], approvers],
  [['account.merge'], ['crm_admin', 'crm_mgmt']],
];

let f: DealFixture;
beforeAll(async () => {
  f = await dealFixture();
  await f.reset();
  f.state.tables.roles = [];
  f.state.tables.rolesUsers.push({ userId: 9, roleName: 'crm_global_viewer' });
}, 30_000);
afterAll(async () => { await f.pg.close(); });
beforeEach(async () => {
  await f.pg.exec('DELETE FROM wb_platform_configs');
  f.state.statements.length = 0;
});

// Use distinct versions across cases because platform history is immutable.
async function configure(version: number, payload: unknown) {
  await f.pg.query(`INSERT INTO wb_platform_configs (namespace, module, version, payload)
    VALUES ('platform', 'rbac_policies', $1, $2)`, [version, JSON.stringify(payload)]);
}

const stored = () => f.config.get('platform', 'rbac_policies');
const writes = () => f.state.statements.filter(sql => /^\s*(UPDATE|INSERT|DELETE)\b/i.test(sql));

describe('CRM Phase 2 policy initialization', () => {
  it('upgrades Phase 1 once on plugin load and authorizes all admin operations', async () => {
    await configure(1, { rules: phaseOne });
    const plugin = new CrmServer();
    plugin.db = f.db;
    plugin.app = {
      name: 'crm-seed-test', use() {}, acl: { use() {}, allow() {} }, resourceManager: { use() {}, define() {} },
    } as unknown as CrmServer['app'];
    try {
      await plugin.load();
    } finally {
      await plugin.afterDisable();
    }

    const { version, value } = await stored();
    expect(version).toBe(2);
    const { rules } = rbacPolicies.parse(value);
    expect(rules.slice(0, phaseOne.length)).toEqual(phaseOne);
    expect(rules).toHaveLength(phaseOne.length + 22);
    for (const [actions, allowedRoles] of groups) {
      for (const action of actions) expect(rules).toContainEqual({ domain: 'crm', action, allowedRoles });
    }
    expect(await f.config.history('platform', 'rbac_policies')).toContainEqual(expect.objectContaining({
      version, payload: value, previous: { rules: phaseOne },
    }));

    const admin = await f.actor(1);
    const store = createAccountStore(f.db);
    const policy = governancePolicy(store, f.read);
    for (const kind of ['quote', 'channel'] as const) {
      const grants = await store.transact(tx => permissions(store, admin, kind, tx));
      for (const action of [...operations[kind], 'approve']) expect(grants.require(action)).toEqual(admin);
    }
    for (const action of ['account.read', ...accountWrites] as const) {
      await expect(policy.authorize(admin, action)).resolves.toEqual(admin);
    }

    f.state.statements.length = 0;
    await seedCrmRbac(f.db);
    expect(writes()).toEqual([]);
    expect(await stored()).toMatchObject({ version, value });
  }, 30_000);

  it('keeps restricted and empty grants and distinguishes actions in other domains', async () => {
    const custom = [
      { domain: 'crm', action: 'quote.approve', allowedRoles: ['crm_admin'], mcpTier: 'controlled_write' },
      { domain: 'crm', action: 'account.merge', allowedRoles: [] },
      { domain: 'other', action: 'channel.read', allowedRoles: [] },
    ];
    await configure(7, { rules: custom });
    await seedCrmRbac(f.db);
    const { rules } = rbacPolicies.parse((await stored()).value);
    expect(rules.slice(0, custom.length)).toEqual(custom);
    expect(rules).toHaveLength(23);
    expect(rules).toContainEqual({ domain: 'crm', action: 'channel.read', allowedRoles: CRM_ROLES });
    const policy = governancePolicy(createAccountStore(f.db), f.read);
    await expect(policy.authorize(await f.actor(1), 'account.merge')).rejects.toBeInstanceOf(CrmDenied);
  });

  it('keeps both viewer roles read-only across all three services', async () => {
    await configure(12, { rules: phaseOne });
    await seedCrmRbac(f.db);
    const store = createAccountStore(f.db);
    const policy = governancePolicy(store, f.read);
    for (const role of ['crm_global_viewer', 'crm_viewer']) {
      const actor = await f.read(9, [role]);
      for (const kind of ['quote', 'channel'] as const) {
        const grants = await store.transact(tx => permissions(store, actor, kind, tx));
        expect([...grants.candidates.keys()].sort()).toEqual([...reads].sort());
      }
      await expect(policy.authorize(actor, 'account.read')).resolves.toEqual(actor);
      for (const action of accountWrites) {
        await expect(policy.authorize(actor, action)).rejects.toBeInstanceOf(CrmDenied);
      }
    }
  });

  it('skips missing tables and missing rows without creating a policy', async () => {
    await f.pg.exec('ALTER TABLE wb_platform_configs RENAME TO configs_offline');
    try {
      await seedCrmRbac(f.db);
    } finally {
      await f.pg.exec('ALTER TABLE configs_offline RENAME TO wb_platform_configs');
    }
    await seedCrmRbac(f.db);
    expect(writes()).toEqual([]);
    expect((await stored()).source).toBe('default');
  });

  it('preserves invalid policies and refuses to exceed the schema rule limit', async () => {
    const full = Array.from({ length: 4096 }, (_, i) => ({ domain: 'other', action: 'read.' + i, allowedRoles: [] }));
    for (const payload of [{ rules: null }, { rules: [...phaseOne, ...phaseOne] }, { rules: full }]) {
      await f.configure('platform', 'rbac_policies', payload);
      await seedCrmRbac(f.db);
      expect(writes()).toEqual([]);
      expect(await stored()).toMatchObject({ version: 1, value: payload });
    }
  });
});
