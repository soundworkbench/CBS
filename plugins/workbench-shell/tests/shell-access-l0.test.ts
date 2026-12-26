import { expect, it, vi } from 'vitest';
import { serverWorkbenchRegistry, WorkbenchShellPlugin, type HostApp, type HostDatabase } from '../src/server';
import type { AdminDriftAudit } from '../src/shared/admin-drift';
import type { ShellBootstrap, ShellPreferences } from '../src/shared/registration';
import { serverSecurityGuard } from '../src/shared/server-registry';
import { shellFixture } from './shell-fixture';

const key = { namespace: 'platform', module: 'product_lines' };
const restricted = { ...key, module: 'rbac_policies' };
const lines = (label: string) => ({ items: [{ code: 'A', label, enabled: true, order: 1 }] });
const first = { ...key, expectedVersion: 0, payload: lines('First') };
const second = { ...key, expectedVersion: 1, payload: lines('Second') };
const rollback = { ...key, expectedVersion: 2, targetVersion: 1 };
const pin = { favorites: ['/platform/config'], defaultHome: '/platform', theme: 'dark' };
const query = { q: 'Config' };
const hit = { id: 'config', label: 'Config', path: '/platform/config' };
const writes = new Set(['preferences', 'platformConfigChange', 'platformConfigRollback',
  'adminSetMemberRoles', 'adminUpsertRoleException', 'adminRevokeRoleException']);
const exception = () => ({
  userId: '3', roleName: 'planning_reader', reason: 'FixtureJustification',
  expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
});
type Grant = { userId: string; roleName: string; default: boolean };
type ExceptionResult = { id: string; updatedAt: string; status: string };

async function fixture() {
  const { sql, db, context } = await shellFixture();
  sql.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, username TEXT, nickname TEXT);
    INSERT INTO users VALUES (1,'primary','One'),(2,'operator','Two'),(3,'legacy','MaskedName'),(4,'regular','Four');
    CREATE TABLE rolesUsers(userId INTEGER, roleName TEXT, "default" INTEGER, PRIMARY KEY(userId,roleName));
    INSERT INTO rolesUsers VALUES (1,'root',1),(2,'admin',1),(2,'member',0),
      (3,'planning_reader',0),(3,'member',1),(4,'member',1);
    CREATE TABLE rd_org_directory_members(linked_user_id TEXT, department_name TEXT, active INTEGER);
    INSERT INTO rd_org_directory_members VALUES ('3','Engineering',1);
  `);
  // The host repository and the admin model must see the same transactional bindings.
  const grants = (id: string) => sql.prepare('SELECT * FROM rolesUsers WHERE userId=? ORDER BY roleName').all(id)
    .map(row => ({ ...row, default: Boolean(row.default) }));
  const rolesUsers = {
    async findAll({ where }: { where?: { userId: string | number[] } }) {
      if (!where) return sql.prepare('SELECT * FROM rolesUsers').all();
      return Array.isArray(where.userId) ? where.userId.flatMap(id => grants(String(id))) : grants(where.userId);
    },
    async create(row: Grant) {
      sql.prepare('INSERT INTO rolesUsers VALUES (?,?,?)').run(row.userId, row.roleName, Number(row.default));
    },
    async destroy({ where }: { where: Grant }) {
      return sql.prepare('DELETE FROM rolesUsers WHERE userId=? AND roleName=?').run(where.userId, where.roleName).changes;
    },
    async update(row: Pick<Grant, 'default'>, { where }: { where: Grant }) {
      sql.prepare('UPDATE rolesUsers SET "default"=? WHERE userId=? AND roleName=?')
        .run(Number(row.default), where.userId, where.roleName);
    },
  };
  const prefs = new Map<string, Partial<ShellPreferences>>();
  const preferences = {
    async findByPk(id: string) { return prefs.get(id) ?? null; },
    async upsert({ user_id, ...values }: Partial<ShellPreferences> & { user_id: string }) {
      prefs.set(user_id, { ...prefs.get(user_id), ...values });
    },
  };
  const host = {
    ...db,
    collection(def: Parameters<typeof db.collection>[0]) {
      return def.name === 'wb_user_shell_prefs' ? { model: preferences } : db.collection(def);
    },
    getCollection(name: string) {
      if (name === 'rolesUsers') return { model: rolesUsers };
      if (name === 'users') return { model: { findAll: async () => sql.prepare('SELECT * FROM users').all() } };
      if (name === 'roles') return { model: { findAll: async () =>
        ['root', 'admin', 'planning_reader', 'member'].map(name => ({ name })) } };
      return db.getCollection(name);
    },
    getRepository(name: string) {
      if (name === 'users') return { findOne: async ({ filterByTk }: { filterByTk: string }) =>
        sql.prepare('SELECT id,nickname FROM users WHERE id=?').get(filterByTk) };
      if (name === 'rolesUsers') return { find: async ({ filter }: { filter: Grant }) => grants(filter.userId) };
      return db.getRepository(name);
    },
  };
  // Load a fresh resource manager over the fixture's installed SQLite schema.
  const define = vi.fn<HostApp['resourceManager']['define']>();
  const use = vi.fn<HostApp['resourceManager']['use']>();
  const app = { resourceManager: { define, use }, acl: { allow: vi.fn() } };
  await Object.assign(new WorkbenchShellPlugin(), { app, db: host as unknown as HostDatabase }).load();
  const actions = define.mock.calls[0]![0].actions;
  const guard = use.mock.calls.find(([, order]) => order.before === 'setCurrentRole')![0];
  const registry = serverWorkbenchRegistry(app);
  const search = vi.fn(async () => [hit]);
  registry.register({ id: 'hub', shortName: 'Hub', group: 'strategy', basePath: '/hub',
    menus: [{ key: 'home', label: 'Home', path: '/hub' }] });
  registry.register({ id: 'platform', shortName: 'Platform', group: 'enabling', basePath: '/platform',
    requiredRoles: ['root', 'admin'], menus: [{ key: 'config', label: hit.label, path: hit.path }],
    searchAdapter: search, pendingCountAdapter: async () => ({ count: 2, items: [] }) });
  const security = serverSecurityGuard(app);
  const logs = () => sql.prepare('SELECT * FROM sw_governance_audit_logs ORDER BY id').all();
  const state = () => ({
    roles: sql.prepare('SELECT * FROM rolesUsers ORDER BY userId,roleName').all(),
    exceptions: sql.prepare('SELECT * FROM sw_role_exception_grants ORDER BY id').all(),
    configs: sql.prepare('SELECT * FROM wb_platform_configs ORDER BY id').all(),
    snapshots: sql.prepare('SELECT * FROM wb_platform_config_snapshots ORDER BY id').all(),
    events: sql.prepare('SELECT * FROM sw_security_guard_events ORDER BY rowid').all(),
    prefs: structuredClone(prefs), searches: search.mock.calls.length,
  });
  function session(id: string, currentRole: string, currentRoles?: string[]) {
    const identity = { currentUser: { id }, currentRole, currentRoles };
    async function call<T = unknown>(name: string, input: Record<string, unknown> = {}) {
      const post = writes.has(name);
      const ctx = { ...context(name, post ? 'POST' : 'GET', post ? input : undefined, id, currentRole),
        state: identity, query: post ? {} : input };
      await guard(ctx, () => actions[name]!(ctx, async () => undefined));
      expect(ctx.set).toHaveBeenCalledWith('Cache-Control', 'no-store');
      return (ctx.body as { data: T }).data;
    }
    async function rejected(name: string, input: Record<string, unknown> = {}, status = 403) {
      const before = state();
      const audit = logs();
      await expect(call(name, input), name).rejects.toThrow(new RegExp('^' + status + '$'));
      expect(state(), name).toEqual(before);
      // Governance denials leave exactly one failure record, never a successful change.
      expect(logs()).toEqual(name.startsWith('admin') ? [...audit, expect.objectContaining({
        actor_user_id: Number(id), action: name, status: status === 500 ? 'error' : 'denied',
        target_id: '', before_json: 'null', after_json: 'null',
      })] : audit);
    }
    const preview = () => security.evaluateResourceAccess({ state: identity },
      { domain: 'platform', resourceType: 'config', resourceId: key.module, actionType: 'preview' });
    return { call, rejected, preview };
  }
  return { sql, state, session, logs, search, root: session('1', 'root'), admin: session('2', 'admin'),
    legacy: session('3', 'member'), member: session('4', 'member') };
}

it('reads the old grants and config, appends rollback history and rechecks the original sessions after revocation', async () => {
  const { root, admin, member, legacy, state, session, logs, search } = await fixture();
  const union = session('2', '__union__', ['admin', 'member', 'root']);
  const old = await admin.call<{ items: { id: string; roles: string[] }[] }>('adminListMembers');
  expect(old.items.map(({ id, roles }) => [id, roles])).toEqual([
    ['1', ['root']], ['2', ['admin', 'member']], ['3', ['member', 'planning_reader']], ['4', ['member']],
  ]);
  const demote = { userId: '2', expectedRoles: old.items[1]!.roles, revoke: ['admin'] };
  for (const actor of [root, admin, legacy, member]) {
    expect(await actor.call('platformConfigRuntime', key)).toEqual({ value: { items: [] }, version: 0, source: 'default' });
  }
  expect(await admin.call('platformConfigHistory', key)).toEqual([]);
  expect(await admin.call('preferences', pin)).toEqual(pin);
  const boot = { includePending: '1' };
  expect(await union.call('bootstrap', boot)).toMatchObject({
    viewerKey: '2', roles: ['admin', 'member'], defaultLandingPath: '/platform', preferences: pin, pending: { count: 2 },
  });
  expect(await admin.call('search', query)).toEqual([hit]);
  expect(search).toHaveBeenCalledWith(query.q, undefined, { userId: '2', roles: ['admin'] });
  expect(await member.call('preferences', { theme: 'light' })).toEqual({ favorites: [], defaultHome: null, theme: 'light' });

  expect(await admin.call('platformConfigChange', first)).toEqual({ value: first.payload, version: 1, source: 'db' });
  const v1 = state().snapshots;
  await root.rejected('platformConfigChange', first, 409);
  expect(await root.call('platformConfigChange', second)).toEqual({ value: second.payload, version: 2, source: 'db' });
  const v2 = state().snapshots;
  expect(v2.slice(0, 1)).toEqual(v1);
  const restored = { value: first.payload, version: 3, source: 'db' };
  expect(await admin.call('platformConfigRollback', rollback)).toEqual(restored);
  expect(state().snapshots.slice(0, 2)).toEqual(v2);
  expect(await root.call('platformConfigHistory', key)).toMatchObject([
    { ...key, version: 3, previous: second.payload, payload: first.payload, operation: 'rollback', actor: '2' },
    { ...key, version: 2, previous: first.payload, payload: second.payload, operation: 'change', actor: '1' },
    { ...key, version: 1, previous: { items: [] }, payload: first.payload, operation: 'change', actor: '2' },
  ]);
  await admin.rejected('platformConfigRollback', rollback, 409);
  expect(await member.call('platformConfigRuntime', key)).toEqual(restored);

  const approved = await admin.call<ExceptionResult>('adminUpsertRoleException', exception());
  const revoke = { id: approved.id, expectedUpdatedAt: approved.updatedAt };
  expect(await root.call('adminSetMemberRoles', demote)).toEqual({ userId: '2', roles: ['member'] });
  expect(state().roles.filter(row => row.userId === 2)).toEqual([{ userId: 2, roleName: 'member', default: 1 }]);
  await root.rejected('adminSetMemberRoles', demote, 409);
  await admin.rejected('adminRevokeRoleException', revoke);
  expect(await root.call('adminRevokeRoleException', revoke)).toMatchObject({ id: approved.id, status: 'revoked' });
  expect(logs().filter(row => row.status === 'ok')).toMatchObject([
    { action: 'adminUpsertRoleException', actor_user_id: 2, target_id: approved.id },
    { action: 'adminSetMemberRoles', actor_user_id: 1, target_id: '2', target_type: 'member',
      before_json: '["admin","member"]', after_json: '["member"]' },
    { action: 'adminRevokeRoleException', actor_user_id: 1, target_id: approved.id, target_type: 'role_exception' },
  ]);
  await admin.rejected('bootstrap', boot);
  await admin.rejected('search', query);
  await admin.rejected('platformConfigRuntime', key);
  for (const actor of [admin, union]) {
    await actor.rejected('preferences', pin);
    await actor.rejected('adminListMembers');
    await actor.rejected('adminDriftAudit');
    await actor.rejected('platformConfigHistory', key);
    await actor.rejected('platformConfigChange', first);
    await actor.rejected('platformConfigRollback', rollback);
  }
  const scoped = await union.call<ShellBootstrap>('bootstrap', boot);
  expect(scoped).toMatchObject({ viewerKey: '2', roles: ['member'], defaultLandingPath: '/hub',
    preferences: { favorites: [], defaultHome: null, theme: 'dark' }, pending: { count: 0, items: [] } });
  expect(scoped.domains.map(domain => domain.id)).not.toContain('platform');
  expect(await union.call('search', query)).toEqual([]);
  expect(search).toHaveBeenCalledOnce();
  expect(await union.call('platformConfigRuntime', key)).toEqual(restored);
  expect(await member.call('bootstrap')).toMatchObject({ viewerKey: '4', preferences: { theme: 'light', favorites: [] } });
  expect(state().prefs.get('2')).toEqual(pin);
});

it.each([
  { id: '2', role: 'member', active: ['admin'], verified: ['member'] },
  { id: '3', role: '__union__', active: ['admin', 'member'], verified: ['member'] },
  { id: '4', role: 'member', active: ['root'], verified: ['member'] },
  { id: '4', role: 'admin', active: ['member'], verified: [] },
])('gives no administrative access to user $id with current role $role', async ({ id, role, active, verified }) => {
  const { root, session, state } = await fixture();
  const actor = session(id, role, active);
  expect(await root.call('bootstrap')).toMatchObject({ viewerKey: '1', roles: ['root'] });
  expect(await root.call('platformConfigRuntime', restricted)).toMatchObject({ value: { rules: [] }, version: 0 });
  const before = state();
  if (verified.length) {
    const boot = await actor.call<ShellBootstrap>('bootstrap');
    expect(boot).toMatchObject({ viewerKey: id, roles: verified });
    expect(boot.domains.map(domain => domain.id)).not.toContain('platform');
    expect(await actor.call('search', query)).toEqual([]);
    expect(await actor.call('platformConfigList')).toMatchObject([{ module: 'product_lines' }, { module: 'work_calendar' }]);
  } else {
    await actor.rejected('bootstrap');
    await actor.rejected('search', query);
    await actor.rejected('platformConfigList');
  }
  await actor.rejected('preferences', pin);
  await actor.rejected('platformConfigRuntime', restricted);
  await actor.rejected('platformConfigHistory', key);
  await actor.rejected('platformConfigChange', first);
  await actor.rejected('platformConfigRollback', { ...rollback, expectedVersion: 0 });
  await actor.rejected('adminListRoles');
  await actor.rejected('adminListMembers');
  await actor.rejected('adminDriftAudit');
  await actor.rejected('adminSetMemberRoles', { userId: id, grant: ['admin'] });
  await actor.rejected('adminUpsertRoleException', exception());
  expect(state()).toEqual(before);
});

it('masks drift and links a versioned exception only to its assigned role without altering grants', async () => {
  const { admin, legacy, root, state, logs } = await fixture();
  const drift = () => admin.call<AdminDriftAudit>('adminDriftAudit');
  const roles = state().roles;
  const before = await drift();
  expect(before.items).toEqual([{ type: 'cross_dept_drift', risk: 'medium', department: 'rd',
    subject: expect.stringMatching(/^#[a-f0-9]{10}$/), permissions: ['planning_reader'] }]);
  expect(before.metrics).toMatchObject({ totalUsers: 4, compliantUsers: 3, complianceRate: 75 });
  const input = exception();
  const saved = await admin.call<ExceptionResult>('adminUpsertRoleException', input);
  expect(saved.status).toBe('active');
  expect(state().exceptions).toMatchObject([{ id: Number(saved.id), status: 'active', approved_by: 2, user_id: 3,
    role_name: input.roleName, reason: input.reason, updated_at: saved.updatedAt, expires_at: input.expiresAt }]);
  const covered = await drift();
  expect(covered.items).toEqual([]);
  expect(covered.exceptions).toEqual([{ id: saved.id, subject: before.items[0]!.subject, roleName: input.roleName,
    updatedAt: saved.updatedAt, expiresAt: input.expiresAt, expiring: false }]);
  expect(JSON.stringify([before, covered, logs()])).not.toMatch(/MaskedName|legacy|Engineering|FixtureJustification/i);
  await legacy.rejected('adminDriftAudit');
  await legacy.rejected('platformConfigChange', first);
  await admin.rejected('adminUpsertRoleException', input, 409);
  const revised = await root.call<ExceptionResult>('adminUpsertRoleException',
    { ...input, expectedUpdatedAt: saved.updatedAt, reason: 'RevisedNote' });
  expect(revised.id).toBe(saved.id);
  expect(Date.parse(revised.updatedAt)).toBeGreaterThan(Date.parse(saved.updatedAt));
  await admin.rejected('adminRevokeRoleException', { id: saved.id, expectedUpdatedAt: saved.updatedAt }, 409);
  const revoke = { id: saved.id, expectedUpdatedAt: revised.updatedAt };
  await legacy.rejected('adminRevokeRoleException', revoke);
  const removed = await admin.call<ExceptionResult>('adminRevokeRoleException', revoke);
  expect(removed.status).toBe('revoked');
  expect(state().exceptions).toMatchObject([{ id: Number(saved.id), approved_by: 1, user_id: 3, role_name: input.roleName,
    status: 'revoked', updated_at: removed.updatedAt }]);
  await admin.rejected('adminRevokeRoleException', revoke, 409);
  expect(await drift()).toEqual(before);
  expect(state().roles).toEqual(roles);
  expect(JSON.stringify(logs())).not.toMatch(/FixtureJustification|RevisedNote/);
});

it('rolls back version, bindings, default role and exception changes when their audit insert fails', async () => {
  const { sql, admin, root, state, logs } = await fixture();
  const initial = await admin.call('platformConfigChange', first);
  const saved = await admin.call<ExceptionResult>('adminUpsertRoleException', exception());
  const before = state();
  sql.exec(`
    CREATE TRIGGER fail_snapshot BEFORE INSERT ON wb_platform_config_snapshots
      BEGIN SELECT RAISE(ABORT,'snapshot unavailable'); END;
    CREATE TRIGGER fail_audit BEFORE INSERT ON sw_governance_audit_logs WHEN NEW.status='ok'
      BEGIN SELECT RAISE(ABORT,'audit unavailable'); END;
  `);
  await expect(admin.call('platformConfigChange', second)).rejects.toThrow('snapshot unavailable');
  expect(state()).toEqual(before);
  expect(await admin.call('platformConfigRuntime', key)).toEqual(initial);
  await root.rejected('adminSetMemberRoles', { userId: '2', revoke: ['admin'], grant: ['planning_reader'] }, 500);
  await root.rejected('adminRevokeRoleException', { id: saved.id, expectedUpdatedAt: saved.updatedAt }, 500);
  expect(await admin.call('adminDriftAudit')).toMatchObject({ exceptions: [{ id: saved.id }] });
  expect(state()).toEqual(before);
  expect(logs().map(row => row.status)).toEqual(['ok', 'error', 'error']);
});

it('preserves guard events and drops the old actor on replay after loss of the active role', async () => {
  const { admin, root, member, state } = await fixture();
  const allowed = await admin.preview();
  expect(allowed.decision).toBe('allow');
  const events = await admin.call('securityGuardEventsList');
  expect(events).toMatchObject({ hasMore: false, items: [{ domain: 'platform', actionType: 'preview', resourceId: key.module,
    actorUserId: '2', actorRoles: ['admin'], decision: 'allow', watermarkDigest: allowed.watermark.watermark_digest }] });
  const original = state().events;
  await member.rejected('securityGuardEventsList');
  await root.call('adminSetMemberRoles', { userId: '2', revoke: ['admin'], expectedRoles: ['admin', 'member'] });
  await admin.rejected('securityGuardEventsList');
  await expect(admin.preview()).rejects.toMatchObject({ status: 403, reason_code: 'VERIFIED_ROLE_REQUIRED' });
  expect(state().events).toEqual([...original, expect.objectContaining({
    domain: 'platform', action_type: 'preview', resource_id: key.module, actor_user_id: null, actor_roles: '[]',
    decision: 'deny', reason_code: 'VERIFIED_ROLE_REQUIRED', watermark_digest: null,
  })]);
  expect(await root.call('securityGuardSummary')).toMatchObject({ byDecision: { allow: 1, deny: 1, rate_limited: 0 } });
});
