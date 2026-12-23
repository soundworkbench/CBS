import type { Database } from '@nocobase/database';
import type { ActionContext, Application } from '@nocobase/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { validConfigValue } from '../../workbench-shell/src/shared/platform-config.js';
import { platformConfigRegistry } from '../../workbench-shell/src/shared/server-registry.js';
import PluginHubWorkbench from '../src/server/index.js';
import stages from '../src/server/stages.json';
import { HUB_READ_ROLES } from '../src/shared/shell-registration.js';

vi.mock('@nocobase/server', () => ({
  Plugin: class {
    db: unknown;
    constructor(public app: Application) { this.db = app.db; }
  },
}));

const POLICY = 'platform/rbac_policies';
const STAGES = 'hub/module_stages';
let payloads: Record<string, unknown>;
let failures: Record<string, unknown>;
let dialect: string;

const query = vi.fn(async (_sql: string, { bind }: { bind: string[] }) => {
  const key = bind.join('/');
  if (failures[key]) throw failures[key];
  return key in payloads ? [{ payload: payloads[key] }] : [];
});

beforeEach(() => {
  payloads = {};
  failures = {};
  dialect = 'postgres';
  query.mockClear();
});

async function load() {
  const db = { sequelize: { query, getDialect: () => dialect } } as unknown as Database;
  const define = vi.fn();
  const allow = vi.fn();
  const app = { db, resourceManager: {}, resourcer: { define }, acl: { allow } } as unknown as Application;
  const plugin = new PluginHubWorkbench(app);
  await plugin.load();
  const { actions } = define.mock.calls[0][0];
  const acl = allow.mock.calls[0][2];
  // The ACL condition and every handler must reach the same decision.
  async function status(state: object) {
    const allowed = await acl({ state });
    const results = new Set<number>();
    for (const action of Object.values<any>(actions)) {
      const ctx = { state, body: { previous: true } } as unknown as ActionContext;
      const next = vi.fn();
      await action(ctx, next);
      results.add(ctx.status);
      expect(next).toHaveBeenCalledTimes(allowed ? 1 : 0);
      if (!allowed) expect(ctx.body).toBeUndefined();
    }
    expect(results.size).toBe(1);
    const [result] = results;
    expect(allowed).toBe(result === 200);
    return result;
  }
  async function build() {
    const ctx = { state: member('admin') } as unknown as ActionContext;
    await actions.build(ctx, async () => {});
    return ctx.body;
  }
  return { plugin, status, build, registry: platformConfigRegistry(db) };
}

const member = (currentRole: string, more: object = {}) => ({ currentUser: { id: 1 }, currentRole, ...more });
const rule = (allowedRoles: string[], domain = 'hub', action = 'read') => ({ domain, action, allowedRoles });

it('replaces the default roles with a stored hub read rule and follows later changes', async () => {
  const { status } = await load();
  expect(await status(member('hub_viewer'))).toBe(200);
  expect(await status(member('member'))).toBe(403);
  payloads[POLICY] = { rules: [rule(['member'])] };
  expect(await status(member('member'))).toBe(200);
  expect(await status(member('hub_viewer'))).toBe(403);
  expect(await status(member('root'))).toBe(403);
  payloads[POLICY] = { rules: [rule([])] };
  expect(await status(member('member'))).toBe(403);
  delete payloads[POLICY];
  expect(await status(member('hub_viewer'))).toBe(200);
});

it('keeps the default roles while no hub read rule is stored', async () => {
  const { status } = await load();
  payloads[POLICY] = { rules: [rule(['member'], 'crm'), rule(['member'], 'hub', 'write')] };
  for (const role of HUB_READ_ROLES) expect(await status(member(role))).toBe(200);
  expect(await status(member('member'))).toBe(403);
});

it('never widens a pinned role, API key, selection or membership through the stored rule', async () => {
  const { status } = await load();
  payloads[POLICY] = { rules: [rule(['member'])] };
  const currentRoles = ['member', 'other_reader'];
  expect(await status(member('member', { authTokenRole: 'other_reader', currentRoles }))).toBe(403);
  expect(await status(member('member', { isApiKey: true, currentRoles }))).toBe(403);
  expect(await status(member('other_reader', { currentRoles }))).toBe(403);
  expect(await status(member('member', { currentUser: { id: 1, roles: ['other_reader'] } }))).toBe(403);
  expect(await status(member('other_reader', { isApiKey: true, authTokenRole: 'member' }))).toBe(200);
  expect(await status(member('__union__', { currentRoles }))).toBe(200);
});

it('answers 401 before touching the database', async () => {
  const { status } = await load();
  for (const state of [{}, { currentRole: 'root' }, { currentUser: { id: ' ' }, currentRole: 'admin' }]) {
    expect(await status(state)).toBe(401);
  }
  expect(query).not.toHaveBeenCalled();
});

it.each([
  { code: '42P01' },
  { original: { code: '42P01' } },
  { parent: { code: 'SQLITE_ERROR', message: 'SQLITE_ERROR: no such table: wb_platform_configs' } },
])('falls back to the defaults while the table is missing: %j', async details => {
  const { status, build } = await load();
  failures[POLICY] = failures[STAGES] = Object.assign(new Error('missing'), details);
  expect(await status(member('hub_viewer'))).toBe(200);
  expect(await status(member('member'))).toBe(403);
  expect(await build()).toEqual({ stages });
});

it.each([
  {},
  { original: { code: '42501' } },
  { code: 'SQLITE_ERROR', message: 'database is locked' },
])('denies every role on other database errors: %j', async details => {
  const { status } = await load();
  failures[POLICY] = Object.assign(new Error('connection lost'), details);
  expect(await status(member('root'))).toBe(403);
  expect(await status({})).toBe(401);
});

it.each([
  { policy: null }, { policy: 'text' }, { policy: [] }, { policy: {} }, { policy: { rules: 'all' } },
  { policy: { rules: [{ domain: 'hub', action: 'read' }] } },
  { policy: { rules: [rule(['root']), rule(['root'])] } },
  { policy: { rules: [rule(['anonymous'])] } },
  { policy: { rules: [rule(['root'])], extra: 1 } },
])('denies every role on a corrupt $policy', async ({ policy }) => {
  const { status } = await load();
  payloads[POLICY] = policy;
  expect(await status(member('root'))).toBe(403);
});

it('decodes text payloads on SQLite only', async () => {
  const { status, build } = await load();
  payloads[POLICY] = JSON.stringify({ rules: [rule(['admin'])] });
  payloads[STAGES] = JSON.stringify({ orders: '已验收' });
  expect(await status(member('admin'))).toBe(403);
  dialect = 'sqlite';
  expect(await status(member('admin'))).toBe(200);
  expect(await status(member('root'))).toBe(403);
  expect(await build()).toEqual({ stages: { orders: '已验收' } });
  payloads[POLICY] = '{';
  expect(await status(member('admin'))).toBe(403);
});

it('registers the module stages once per load and removes them on disable', async () => {
  const { plugin, registry } = await load();
  expect(registry.get('hub', 'module_stages')).toMatchObject({
    title: '经营模块建设阶段', defaultValue: stages, editableRoles: ['root', 'admin'], readRoles: [...HUB_READ_ROLES],
  });
  await plugin.load();
  expect(registry.list('hub')).toHaveLength(1);
  await plugin.afterDisable();
  expect(registry.get('hub', 'module_stages')).toBeUndefined();
});

const invalidStages = [
  null, [], 'text', { 'unknown-module': '试运行' }, { orders: '' }, { orders: '   ' }, { orders: 1 },
  { orders: '长'.repeat(41) }, { orders: 'demo@example.org' }, { orders: { stage: '试运行' } },
];

it('accepts bounded stages of known modules and rejects everything else', async () => {
  const { registry } = await load();
  const definition = registry.get('hub', 'module_stages')!;
  for (const value of [{}, stages, { orders: '长' }, { orders: '长'.repeat(40) }]) {
    expect(validConfigValue(definition, value)).toBe(true);
  }
  for (const value of invalidStages) expect(validConfigValue(definition, value)).toBe(false);
});

it('serves valid stored stages and falls back to the bundled file otherwise', async () => {
  const { build } = await load();
  expect(await build()).toEqual({ stages });
  payloads[STAGES] = { orders: '已验收' };
  expect(await build()).toEqual({ stages: { orders: '已验收' } });
  payloads[STAGES] = {};
  expect(await build()).toEqual({ stages: {} });
  for (const value of invalidStages) {
    payloads[STAGES] = value;
    expect(await build()).toEqual({ stages });
  }
  failures[STAGES] = new Error('connection lost');
  expect(await build()).toEqual({ stages });
});
