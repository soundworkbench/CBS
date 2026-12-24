import type { McpToolActor } from '../../workbench-shell/src/shared/server-registry';
import { createPoolMonitor } from '../src/server/pool-monitor';
import { createPoolService } from '../src/server/pool-service';
import { POOL_ACTIONS, registerPoolPolicy } from '../src/server/pool-settings';
import { DEFAULT_POOL_POLICY, type PoolPolicy } from '../src/shared/pool-domain';
import { dealFixture, policyRules, type Row } from './deal-fixture';

export const mobile = ['138', '0013', '8000'].join('');
export const mail = ['demo', 'example.test'].join('@');
export const handle = 'synthetic_handle';

const EVERYBODY = ['crm_admin', 'crm_mgmt', 'crm_team_lead', 'crm_dept_head', 'crm_sales', 'crm_viewer'];
const OPEN = ['pool.read', 'pool.insights_read', 'pool.mcp_read'];
const SELLING = ['pool.claim', 'pool.return', 'pool.mcp_write'];
export const poolRules = () => [...policyRules(), ...POOL_ACTIONS.map(action => ({
  domain: 'crm', action, allowedRoles: OPEN.includes(action) ? EVERYBODY
    : SELLING.includes(action) ? ['crm_admin', 'crm_team_lead', 'crm_sales'] : ['crm_admin'],
}))];

export async function poolFixture() {
  const f = await dealFixture();
  registerPoolPolicy(f.db);
  await f.pg.exec('CREATE TABLE ont_sync_runs (source_system VARCHAR(255), entity_type VARCHAR(255), status VARCHAR(255), ' +
    'started_at TIMESTAMPTZ, finished_at TIMESTAMPTZ)');
  const now = () => f.state.clock;
  const pool = createPoolService(f.db, f.read, { now, notify: f.notify });
  const monitor = createPoolMonitor(f.db, f.read, pool, { now, notify: f.notify });

  return {
    ...f, pool: pool.actions, service: pool, monitor,

    async synced(status = 'completed', at = f.state.clock.toISOString()) {
      await f.pg.exec('TRUNCATE ont_sync_runs');
      await f.pg.query("INSERT INTO ont_sync_runs VALUES ('erp', 'customer', $1, $2, $2)", [status, at]);
    },

    policy: (figures: Partial<PoolPolicy>) => f.configure('crm', 'pool_policy', { ...DEFAULT_POOL_POLICY, ...figures }),

    async start() {
      await f.reset();
      // The schema bootstrap, which some tests repeat, files the roles.
      f.state.tables.roles = [];
      await f.pg.exec('ALTER TABLE crm_pool_events DISABLE TRIGGER USER; TRUNCATE crm_pool_events, crm_pool_records, crm_pool_cooldowns, ' +
        'crm_user_scope_ext, crm_routing_rules RESTART IDENTITY; ALTER TABLE crm_pool_events ENABLE TRIGGER USER');
      for (const user of f.state.tables.users) user.nickname = '成员' + ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'][Number(user.id) % 10];
      for (const scope of f.state.tables.crm_user_scope_ext) {
        await f.pg.query('INSERT INTO crm_user_scope_ext (user_id, region, org_path, team_id, product_lines, enabled, version) VALUES ($1, $2, $3, $4, $5, TRUE, 1)',
          [scope.user_id, scope.region, scope.org_path, scope.team_id, JSON.stringify(scope.product_lines)]);
      }
      await f.pg.query("INSERT INTO crm_routing_rules (code, type, priority, conditions, target, enabled, version) VALUES " +
        "('market', 'pool_market', 1, $1, $2, TRUE, 1)", [JSON.stringify({ region: ['east', 'west'] }), JSON.stringify({ market: 'domestic' })]);
      await f.configure('platform', 'rbac_policies', { rules: poolRules() });
      await this.synced();
    },

    set: (id: string, values: string) => f.pg.exec('UPDATE crm_accounts SET ' + values + ' WHERE id = ' + id),
    stored: async (id: string) => (await f.rows('SELECT * FROM crm_accounts WHERE id = ' + id))[0],
    events: (action: string) => f.rows("SELECT * FROM crm_pool_events WHERE action = '" + action + "' ORDER BY id"),

    async giveBack(by: number, account: { id: string; version: number }, input: Row = {}) {
      return pool.actions.returnToPool(await f.actor(by), { accountId: account.id, version: account.version, reason: 'no_demand', ...input });
    },

    async claim(by: number, item: { accountId: string; version: number }) {
      return pool.actions.claimPoolAccount(await f.actor(by), { accountId: item.accountId, version: item.version });
    },

    // A customer with a contact that its owner has given back.
    async pooled(by = 4, input: Row = {}) {
      const account = await f.account(by, input);
      const { contact } = await f.accounts.createContact(await f.actor(by), {
        accountId: account.id, name: '示例联系人', phone: mobile, email: mail, imHandle: handle,
      });
      const { version, claimableAt } = await this.giveBack(by, account);
      return { accountId: account.id, version, claimableAt, account, contactId: contact.id };
    },
  };
}

export type PoolFixture = Awaited<ReturnType<typeof poolFixture>>;

export const toolActor = (id: number, roles: string[]): McpToolActor => ({
  userId: String(id), numericUserId: id, displayName: '示例成员', roles, keyId: 'key-' + id, keyPrefix: 'synthetic', keyName: '示例工具',
});
