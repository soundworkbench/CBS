import type { Database } from '@nocobase/database';
import type { ActionContext, ActionHandler, Application } from '@nocobase/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/server', () => ({
  Plugin: class {
    constructor(public app: Application) {}
    get db() { return this.app.db; }
  },
}));
vi.mock('@nocobase/database', () => ({ defineCollection: (definition: unknown) => definition }));

import { PluginRdWorkbenchServer } from '../src/server/plugin';
import { STATIC_BLUEPRINT_ACTIONS } from '../src/server/plugin-access';
import {
  DEFAULT_PLM_RBAC_POLICIES, POLICY_CACHED_READS, defaultPolicyRoles, fixedRoles,
  policyAllows, policyCacheKey, policyRoles, readPlmRbacPolicies, withPlmPolicy,
} from '../src/server/rbac-policy';
import { CACHED_READ_ACTION_SPECS, RdReadCache } from '../src/server/read-cache';

type Reply = () => unknown;
const stored = (...rules: object[]): Reply => () => [[{ payload: { rules } }], {}];
const rule = (action: string, allowedRoles: string[], domain = 'plm') => ({ domain, action, allowedRoles });
const fails = (error: object): Reply => () => { throw Object.assign(new Error('query failed'), error); };

function dbWith(reply: Reply) {
  const query = vi.fn(async (sql: string) => sql.includes("'rbac_policies'") ? reply() : [[], {}]);
  return { db: { sequelize: { query } } as unknown as Database, query };
}

describe('PLM RBAC policy', () => {
  it('uses the defaults without a query function, a shell table or a stored row', async () => {
    expect(await readPlmRbacPolicies({} as Database)).toBe(DEFAULT_PLM_RBAC_POLICIES);
    for (const reply of [
      () => [[], {}], fails({ code: '42P01' }), fails({ original: { code: '42P01' } }),
      fails({ message: 'SQLITE_ERROR: no such table: wb_platform_configs' }), stored(rule('read', ['root'], 'planning')),
    ]) expect(await readPlmRbacPolicies(dbWith(reply).db)).toBe(DEFAULT_PLM_RBAC_POLICIES);
  });

  it('keeps the established default boundaries', () => {
    expect([...defaultPolicyRoles('access.manage')]).toEqual(['rd_builder', 'admin']);
    expect([...defaultPolicyRoles('ipd.admin')]).toEqual(['root', 'admin', 'rd_admin']);
    for (const role of ['root', 'rd_pmo', 'pmo', 'plm_admin', 'rd_member', 'rd_viewer']) {
      expect(policyAllows([role], 'access.manage'), role).toBe(false);
    }
    expect(policyAllows(['rd_line_owner'], 'ipd.node-write')).toBe(true);
    expect(policyAllows(['rd_viewer'], 'ipd.read')).toBe(true);
    expect(policyAllows(['rd_viewer'], 'ipd.write')).toBe(false);
    expect(policyAllows(['qms_viewer'], 'qms.read')).toBe(true);
    expect(policyAllows(['qms_viewer'], 'qms.capa-ecr')).toBe(false);
    expect(policyAllows([], 'ipd.read')).toBe(false);
    // An unrelated role name that the platform schema rejects must not lock the account out.
    expect(policyAllows(['旧本地角色', 'rd_member'], 'ipd.write')).toBe(true);
    expect(fixedRoles('gateApprover').has('root')).toBe(false);
  });

  it('replaces only the stored actions, even with an empty list, and only inside the request', async () => {
    const { db } = dbWith(stored(rule('capacity.write', ['rd_member']), rule('ipd.write', []),
      rule('unknown.action', ['rd_viewer']), rule('collab.scan', ['rd_viewer'], 'qms')));
    await withPlmPolicy(db, async () => {
      expect(policyRoles('capacity.write')).toEqual(['rd_member']);
      expect(policyAllows(['rd_builder'], 'capacity.write')).toBe(false);
      expect(policyAllows(['root', 'admin'], 'ipd.write')).toBe(false);
      expect(policyRoles('collab.scan')).toEqual(defaultPolicyRoles('collab.scan'));
      expect(policyCacheKey()).not.toBe('');
    });
    expect(policyAllows(['rd_builder'], 'capacity.write')).toBe(true);
    expect(policyCacheKey()).toBe('');
  });

  it('isolates concurrent requests and reads the policy once per request', async () => {
    const open = dbWith(stored(rule('capacity.write', ['rd_member'])));
    const closed = dbWith(stored(rule('capacity.write', [])));
    const check = async (db: Database) => withPlmPolicy(db, async () => {
      await Promise.resolve();
      return withPlmPolicy(db, () => policyAllows(['rd_member'], 'capacity.write'));
    });
    expect(await Promise.all([check(open.db), check(closed.db)])).toEqual([true, false]);
    expect(open.query).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Reply]>([
    ['a failed query', fails({ code: '08006' })],
    ['a missing unrelated table', fails({ message: 'no such table: other' })],
    ['an invalid payload', () => [[{ payload: { rules: 'all' } }], {}]],
    ['malformed JSON', () => [[{ payload: '{' }], {}]],
    ['a guest grant', stored(rule('ipd.read', ['guest']))],
    ['duplicate rules', stored(rule('ipd.read', ['root']), rule('ipd.read', ['admin']))],
    ['an empty row', () => [[{ payload: null }], {}]],
  ])('denies every configurable action after %s', async (_, reply) => {
    await withPlmPolicy(dbWith(reply).db, () => {
      for (const { action, allowedRoles } of DEFAULT_PLM_RBAC_POLICIES.rules) {
        const name = action as Parameters<typeof policyAllows>[1];
        expect(policyAllows(allowedRoles, name), action).toBe(false);
        expect(policyRoles(name)).toEqual([]);
      }
    });
  });

  it('does not reuse a cached response after the policy changes', async () => {
    let allowedRoles = ['rd_member'];
    const query = vi.fn(async () => [[{ payload: { rules: [rule('ipd.read', allowedRoles)] } }], {}]);
    const findAll = async () => [{ roleName: 'rd_member' }];
    const db = {
      sequelize: { query }, getCollection: (name: string) => name === 'rolesUsers' ? { model: { findAll } } : undefined,
    } as unknown as Database;
    const read = new RdReadCache().wrap('ipdRisksList', async (ctx, next) => {
      ctx.status = 200;
      ctx.body = { data: policyAllows(['rd_member'], 'ipd.read') };
      await next();
    }, db);
    const call = async () => {
      const ctx = {
        db, state: { currentUser: { id: 7, roles: ['rd_member'] } },
        request: { method: 'GET', query: {}, headers: {} }, action: { params: {} },
      } as unknown as ActionContext;
      await withPlmPolicy(db, () => read(ctx, async () => {}));
      return ctx.body;
    };
    expect(await call()).toEqual({ data: true });
    allowedRoles = ['rd_pmo'];
    expect(await call()).toEqual({ data: false });
  });
});

describe('PLM RBAC policy in the plugin', () => {
  async function host(reply: Reply, roleName: string) {
    const collections = new Map<string, object>();
    const { db: { sequelize }, query } = dbWith(reply);
    const actions: Record<string, ActionHandler> = {};
    const db = {
      collection: ({ name }: { name: string }) => collections.set(name, { name, model: {} }),
      getCollection: (name: string) => name === 'rolesUsers'
        ? { model: { findAll: async () => [{ roleName }] } } : collections.get(name),
      getRepository: () => undefined,
      sequelize: Object.assign(sequelize, { getDialect: () => 'postgres' }),
    };
    const app = {
      db, resourceManager: {}, acl: { allow: vi.fn() },
      resourcer: { use: vi.fn(), define: (definition: { actions: object }) => Object.assign(actions, definition.actions) },
    } as unknown as Application;
    await new PluginRdWorkbenchServer(app).load();
    const policyReads = () => query.mock.calls.filter(([sql]) => sql.includes("'rbac_policies'")).length;
    const invoke = async (name: string, user: object | undefined = { id: 7, roles: [roleName] }) => {
      const ctx = {
        db, state: { currentUser: user, currentRole: roleName }, status: 200,
        request: { method: 'POST', body: {}, query: {}, headers: {} }, action: { actionName: name, params: { values: {} } },
      } as unknown as ActionContext;
      await actions[name]!(ctx, async () => {});
      return ctx;
    };
    return { invoke, policyReads };
  }

  it('applies stored grants and revocations to a real action', async () => {
    const byDefault = await host(() => [[], {}], 'rd_builder');
    // Past the role check, the empty body is rejected as invalid input.
    expect((await byDefault.invoke('capacityBudgetUpsert')).status).toBe(400);
    expect((await (await host(() => [[], {}], 'rd_member')).invoke('capacityBudgetUpsert')).status).toBe(403);
    const granted = stored(rule('capacity.write', ['rd_member']));
    expect((await (await host(granted, 'rd_member')).invoke('capacityBudgetUpsert')).status).toBe(400);
    expect((await (await host(granted, 'rd_builder')).invoke('capacityBudgetUpsert')).status).toBe(403);
    expect((await (await host(fails({ code: '08006' }), 'rd_builder')).invoke('capacityBudgetUpsert')).status).toBe(403);
  });

  it('skips the policy query for blueprint pages, summary reads and anonymous calls', async () => {
    const { invoke, policyReads } = await host(() => [[], {}], 'rd_builder');
    for (const name of ['systemOverview', 'bizOverviewSummary']) await invoke(name);
    const anonymous = await invoke('capacityBudgetUpsert', {});
    expect(anonymous.status).toBe(401);
    expect(policyReads()).toBe(0);
    await invoke('capacityBudgetUpsert');
    expect(policyReads()).toBe(1);
  });

  it('lists only real cached reads as policy checks', () => {
    for (const name of POLICY_CACHED_READS) expect(CACHED_READ_ACTION_SPECS, name).toHaveProperty(name);
    for (const name of STATIC_BLUEPRINT_ACTIONS) expect(POLICY_CACHED_READS.has(name)).toBe(false);
  });
});
