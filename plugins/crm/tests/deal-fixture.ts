import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { vi } from 'vitest';
import type { McpDatabase } from '../../workbench-shell/src/server/mcp-keys';
import { createPlatformConfigService } from '../../workbench-shell/src/server/platform-config/service';
import { syncPlatformConfigs } from '../../workbench-shell/src/server/platform-config/store';
import type { NotificationInput, UserChannelIdentity } from '../../workbench-shell/src/shared/server-registry';
import { createActorReader, createColleagueReader, type CrmActor } from '../src/server/access';
import { createUnionReader } from '../src/server/account-people';
import { createAccountService } from '../src/server/account-service';
import type { Colleague } from '../src/server/deal-blockers';
import { createDealService } from '../src/server/deal-service';
import { DEAL_ACTIONS } from '../src/server/deal-settings';
import { createLeadService } from '../src/server/lead-service';
import { ensureCrmSchema } from '../src/server/schema';

export type Row = Record<string, unknown>;

const members: [id: number, roles: string[], region: string, department: string, team: string, lines: string[]][] = [
  [1, ['crm_admin'], 'east', 'sales', 'HQ', ['alpha', 'beta']],
  [2, ['crm_mgmt'], 'east', 'sales', 'HQ', ['alpha', 'beta']],
  [3, ['crm_team_lead'], 'east', 'sales', 'A', ['alpha']],
  [4, ['crm_sales'], 'east', 'sales', 'A', ['alpha']],
  [5, ['crm_sales'], 'east', 'sales', 'A', ['alpha', 'beta']],
  [6, ['crm_team_lead'], 'east', 'sales', 'B', ['alpha']],
  [7, ['crm_sales'], 'east', 'sales', 'B', ['alpha']],
  [8, ['crm_sales'], 'west', 'field', 'W', ['alpha']],
  [9, ['crm_viewer'], 'east', 'sales', 'A', ['alpha']],
  [10, ['crm_dept_head'], 'east', 'sales', 'HQ', ['alpha']],
  [11, ['crm_marketing'], 'west', 'field', 'W', ['alpha']],
];
// Members of the host without any sales role.
const guests: [id: number, roles: string[]][] = [[20, ['rd_member']], [21, ['rd_member']], [22, ['admin']]];

const EVERYBODY = ['crm_admin', 'crm_mgmt', 'crm_team_lead', 'crm_dept_head', 'crm_sales', 'crm_marketing', 'crm_viewer'];
const LEADERS = ['crm_admin', 'crm_mgmt', 'crm_team_lead', 'crm_dept_head'];
const SELLERS = [...LEADERS, 'crm_sales'];
export const policyRules = () => DEAL_ACTIONS.map(action => ({
  domain: 'crm', action, allowedRoles: action === 'deal.read' || action === 'deal.mcp_read' ? EVERYBODY
    : action === 'deal.mark' || action === 'deal.reopen' ? LEADERS : action === 'deal.blocker_resolve' ? ['rd_member', ...SELLERS] : SELLERS,
}));

export async function dealFixture() {
  const pg = new PGlite();
  const state = { clock: new Date(), tables: { roles: [] } as Record<string, Row[]>, statements: [] as string[], delegates: new Map<string, string>() };
  const matches = (row: Row, filter: Row) => Object.entries(filter).every(([name, value]) => {
    const listed = (value as { $in?: unknown[] } | null)?.$in;
    return listed ? listed.map(String).includes(String(row[name])) : String(row[name]) === String(value);
  });
  let sequence = 0;
  const key = () => 'event-' + ++sequence;

  const db = {
    getCollection: () => ({ model: { sync: async () => {} } }),
    getRepository: (name: string) => ({
      find: async ({ filter }: { filter: Row }) => state.tables[name].filter(row => matches(row, filter)),
      findOne: async ({ filter }: { filter: Row }) => state.tables[name].find(row => matches(row, filter)),
      create: async ({ values }: { values: Row }) => state.tables[name].push(values),
    }),
    sequelize: {
      getDialect: () => 'postgres',
      transaction: (run: (tx: object) => Promise<unknown>) => pg.transaction(tx => run(tx)),
      query: async (sql: string, options: { bind?: unknown[]; transaction?: object; type?: string } = {}) => {
        state.statements.push(sql);
        const result = await ((options.transaction ?? pg) as PGlite).query(sql, options.bind);
        return options.type === 'SELECT' ? result.rows : [result.rows, result];
      },
    },
  } as unknown as Database;

  await ensureCrmSchema(db);
  await pg.exec(`CREATE TABLE sw_governance_audit_logs (id SERIAL PRIMARY KEY, actor_user_id BIGINT NOT NULL,
      action VARCHAR(255) NOT NULL, target_type VARCHAR(255) NOT NULL, target_id VARCHAR(255) NOT NULL,
      status VARCHAR(255) NOT NULL, before_json JSON, after_json JSON, created_at TIMESTAMPTZ NOT NULL);
    CREATE TABLE wb_platform_configs (id SERIAL PRIMARY KEY, namespace VARCHAR(255) NOT NULL, module VARCHAR(255) NOT NULL,
      version INTEGER NOT NULL, payload JSONB NOT NULL);
    CREATE TABLE wb_platform_config_snapshots (id SERIAL PRIMARY KEY, namespace VARCHAR(255) NOT NULL, module VARCHAR(255) NOT NULL,
      version INTEGER NOT NULL, payload JSONB NOT NULL, previous JSONB NOT NULL, operation VARCHAR(255) NOT NULL,
      actor VARCHAR(255) NOT NULL, time TIMESTAMPTZ NOT NULL);`);
  await syncPlatformConfigs(db as unknown as McpDatabase);

  const union = (id: string) => ['on', 'member-' + id].join('_');
  const identity = async (userId: string): Promise<UserChannelIdentity> =>
    ({ userId, channel: 'feishu', externalId: union(userId), externalIdType: 'union_id', source: 'users' });
  const read = createActorReader(db, identity);
  const colleague = createColleagueReader(db, identity);
  const notify = vi.fn(async (_message: NotificationInput): Promise<unknown> => undefined);
  const now = () => state.clock;
  const accounts = createAccountService(db, read, { now, unionId: createUnionReader(db, identity), notify });
  const deals = createDealService(db, read, {
    now, unionId: createUnionReader(db, identity), notify, colleague, effective: async id => state.delegates.get(id) ?? id,
  });
  const leads = createLeadService(db, read, { now, bindAccount: accounts.bindAccount, prepareDeal: deals.prepareConversion });
  const { actions } = deals;
  const actor = (id: number): Promise<CrmActor> => read(id);
  const rows = async (sql: string) => (await pg.query<Row>(sql)).rows;

  return {
    pg, db, state, key, read, colleague, notify, accounts, deals, leads, actions, actor, rows,
    config: createPlatformConfigService(db as unknown as Parameters<typeof createPlatformConfigService>[0]),
    guest: async (id: number): Promise<Colleague> => ({ id: String(id), roles: await colleague(id) ?? [], impersonating: false }),
    stored: async (id: string) => (await rows('SELECT * FROM crm_deals WHERE id = ' + id))[0],
    audits: (action: string) => rows("SELECT * FROM sw_governance_audit_logs WHERE action = 'crm.deal." + action + "' ORDER BY id"),
    at: (iso: string) => { state.clock = new Date(iso); },

    async configure(namespace: string, module: string, payload: unknown) {
      await pg.query('DELETE FROM wb_platform_configs WHERE namespace = $1 AND module = $2', [namespace, module]);
      await pg.query('INSERT INTO wb_platform_configs (namespace, module, version, payload) VALUES ($1, $2, 1, $3)',
        [namespace, module, JSON.stringify(payload)]);
    },

    async reset() {
      // Wednesday, 10:00 local time.
      state.clock = new Date('2026-12-16T02:00:00.000Z');
      state.delegates.clear();
      notify.mockReset();
      await pg.exec('TRUNCATE crm_accounts, crm_contacts, crm_account_collaborators, crm_account_links, crm_leads, crm_lead_events, crm_deals, ' +
        'crm_deal_line_items, crm_deal_blockers, crm_deal_stars, crm_deal_contacts, sw_governance_audit_logs, wb_platform_configs RESTART IDENTITY');
      state.tables = {
        users: [...members, ...guests].map(([id]) => ({ id })),
        rolesUsers: [...members, ...guests].flatMap(([userId, roles]) => roles.map(roleName => ({ userId, roleName }))),
        crm_user_scope_ext: members.map(([user_id, , region, department, team_id, product_lines]) =>
          ({ user_id, region, org_path: region + '/' + department, team_id, product_lines, enabled: true })),
        crm_org_norm_rules: [['east', 'sales'], ['west', 'field']].map(([region, dept_id]) =>
          ({ pattern: region + '/' + dept_id, region, dept_id, enabled: true })),
      };
      await this.configure('platform', 'rbac_policies', { rules: policyRules() });
    },

    async account(by: number, input: Row = {}) {
      return (await accounts.createAccount(await actor(by), { name: '示例客户' + ++sequence, productLine: 'alpha', ...input })).account;
    },

    async deal(by: number, input: Row = {}) {
      const accountId = input.accountId ?? (await this.account(by, input.productLine ? { productLine: input.productLine } : {})).id;
      return (await actions.createDeal(await actor(by), { name: '示例商机' + ++sequence, eventKey: key(), ...input, accountId })).deal;
    },

    async items(by: number, deal: { id: string; version: number }, items: Row[] = [{ productLine: 'alpha', product: 'MX-100', quantity: 2, unitPrice: '50000' }]) {
      return (await actions.setDealItems(await actor(by), { dealId: deal.id, version: deal.version, items })).deal;
    },

    async advance(by: number, deal: { id: string; version: number }, toStage: string, extra: Row = {}) {
      return (await actions.advanceDeal(await actor(by), { dealId: deal.id, version: deal.version, toStage, ...extra })).deal;
    },

    // A priced deal in negotiation, one step before the end.
    async negotiated(by: number, amount: unknown = 100_000) {
      let deal = await this.items(by, await this.deal(by, { amount }));
      for (const stage of ['solution', 'quote', 'negotiation']) deal = await this.advance(by, deal, stage);
      return deal;
    },

    async lead(by: number, input: Row = {}) {
      const lead = (await leads.createLead(await actor(by), { eventKey: key(), productLine: 'alpha', company: '转化示例公司' + ++sequence, ...input })).lead!;
      await pg.query("UPDATE crm_leads SET status = 'following' WHERE id = $1", [lead.id]);
      return lead;
    },
  };
}

export type DealFixture = Awaited<ReturnType<typeof dealFixture>>;

export const WON = { reason: '技术领先', reviewSummary: '客户认可方案', reviewConfirmed: true, contractAmount: '98000.50', orderNo: 'SO-2026-001' };
export const LOST = { reason: '价格偏高', reviewSummary: '预算差距较大', reviewConfirmed: true };

export function httpContext(method: string, id?: number, role = 'crm_sales', input: Row = {}): ActionContext {
  return {
    state: { currentUser: id ? { id } : undefined, currentRole: role }, headers: {}, set: vi.fn(),
    request: { method, ...(method === 'POST' ? { body: input } : {}) } as ActionContext['request'], query: method === 'GET' ? input : {},
    throw(status, code) { throw Object.assign(new Error(code), { status, code }); },
  };
}
