import { describe, expect, it, vi } from 'vitest';
import { createMockAccessDb, makeAccessCtx } from './fixtures/access-control-db';
import { createConfigActions } from '../src/server/admin-config/actions';
import { CONFIG, HISTORY, configCollections, MCP_READONLY_CONFIG_TABLES } from '../src/server/admin-config/collections';
import { GIT_VAULT_COLLECTION_NAMES } from '../src/server/git-vault/collections';
import { defaults, optionGuard, runtimeSettings } from '../src/server/admin-config/runtime';
import { adminData, changeConfig, validate } from '../src/server/admin-config/service';
import { locked, modules, policies, PMO_MANAGEABLE_CONFIG_MODULES, type Policy, type Ledger } from '../src/shared/adminConfig';
import { IPD_ISSUE_SOURCE_TYPES } from '../src/shared/ipd-ops/types';

vi.mock('@nocobase/database', () => ({ defineCollection: (c: unknown) => c }));

function fixture(role = 'rd_builder') {
  const { db } = createMockAccessDb({ rolesUsers: [{ userId: 7, roleName: role }] });
  const rows: Record<string, any[]> = { [CONFIG]: [], [HISTORY]: [] };
  const transactions: unknown[] = [];
  for (const def of configCollections) {
    const { model } = db.collection(def);
    const list = rows[def.name];
    const matches = (where: Record<string, unknown>) => (row: any) => Object.entries(where).every(([k, v]) => row[k] === v);
    Object.assign(model, {
      findOne: async ({ where }: any) => list.find(matches(where)),
      findAll: async () => list,
      create: async (values: any, opts: any) => { transactions.push(opts.transaction); list.push(values); },
      update: async (values: any, opts: any) => {
        const index = list.findIndex(matches(opts.where));
        if (index < 0) return [0];
        transactions.push(opts.transaction);
        list[index] = values;
        return [1];
      },
    });
  }
  db.sequelize.query = async () => [[{ code: 'dev', total: '3' }]];
  return { db, rows, transactions };
}

describe('配置中心', () => {
  it.each(['rd_member', 'rd_viewer', 'mcp_readonly'])('denies %s administration even with client admin claims', async role => {
    const { db } = fixture(role);
    const actions = createConfigActions(db);
    for (const handler of [actions.adminConfigChange, actions.adminConfigList]) {
      const ctx = makeAccessCtx(db, { user: { id: 7, roles: ['admin'] }, body: {} });
      await handler(ctx, async () => {});
      expect(ctx.status).toBe(403);
    }
    const ctx = makeAccessCtx(db, { user: { id: 7 } });
    await actions.adminConfigRuntime(ctx, async () => {});
    expect(ctx.status).toBe(role === 'mcp_readonly' ? 403 : 200);
  });
  it('requires a session for every action and rejects protected modules for admins', async () => {
    const { db } = fixture();
    const actions = createConfigActions(db);
    for (const handler of Object.values(actions)) {
      const ctx = makeAccessCtx(db, { user: null });
      await handler(ctx, async () => {});
      expect(ctx.status).toBe(401);
    }
    for (const module of ['sync_status', 'sap_category', 'approval_status', 'constructor']) {
      const ctx = makeAccessCtx(db, { user: { id: 7 }, body: { module, action: 'reset', version: 0 } });
      await actions.adminConfigChange(ctx, async () => {});
      expect(ctx.status).toBe(422);
    }
    expect(configCollections.map(c => c.name)).toEqual(MCP_READONLY_CONFIG_TABLES);
    expect(configCollections.flatMap(c => c.fields).every(f => f.allowNull || f.defaultValue !== undefined)).toBe(true);
  });
  it('preserves built-in order with unregistered or unmigrated tables', async () => {
    const { db } = createMockAccessDb();
    expect((await runtimeSettings(db)).issue_source.map(o => o.option_code)).toEqual(IPD_ISSUE_SOURCE_TYPES);
    const { model } = db.collection(configCollections[0]);
    model.findAll = vi.fn().mockRejectedValue({ original: { code: '42P01' } });
    expect(await runtimeSettings(db)).toEqual(defaults());
    expect(model.findAll).toHaveBeenCalledTimes(1);
  });
  it('provides complete factory settings and safely completes partial database overrides', async () => {
    const { db, rows } = fixture();
    const base = defaults();
    expect(base.sap_material_types.map(t => t.code)).toEqual(Array.from({ length: 12 }, (_, i) => String(9001 + i)));
    expect(base.gtm_policy).toMatchObject({
      appealsLabels: { performance: 'P 核心性能指标 (Performance)' },
      onePagerMinWords: 300, onePagerMaxWords: 500, lighthouseThreshold: 3,
    });
    expect(new Set(base.gtm_policy.readinessChecklistDefaults.map(i => i.domain)).size).toBe(6);
    expect(base.escalation_policy.compliance_cert).toEqual({ warningDays: 90, overdueDays: 30, escalationDays: 7 });
    expect(base.ipd_ai_prereview_policy).toMatchObject({
      autoPrecheckMode: 'regular_pass_only', protectManualChecks: true, vetoAlwaysManual: true,
      maxRegularFailBeforeBlock: 3, writebackMode: 'summary_and_findings',
    });
    expect(base.mcp_role_policy.allowPersonalKeyDirectWrite).toBe(false);
    for (const module of ['test_type', 'product_line'] as const) {
      expect(base[module].length).toBeGreaterThan(0);
      await changeConfig(db, { action: 'save', module, value: base[module], version: 0 }, '7');
    }
    rows[CONFIG].push(
      { module: 'gtm_policy', payload: { appealsLabels: { performance: '性能' } } },
      { module: 'escalation_policy', payload: { issue: { warningDays: 365 } } },
      { module: 'sap_material_types', payload: [{ code: '9001', enabled: false }] },
      { module: 'mcp_role_policy', payload: { toolGroupRoles: { governance_tools: ['guest'] } } },
      { module: 'ipd_ai_prereview_policy', payload: { autoPrecheckMode: 'include_veto' } },
    );
    base.gtm_policy.appealsLabels.performance = '性能';
    base.escalation_policy.issue.warningDays = 365;
    base.sap_material_types[0].enabled = false;
    expect(await runtimeSettings(db)).toEqual(base);
    expect((await adminData(db)).settings).toEqual(base);
  });

  it.each(Object.keys(policies) as Policy[])('versions, resets and rolls back %s', async module => {
    const { db, rows } = fixture();
    const next = defaults();
    next.sap_material_types[1].label = '产品组件';
    next.gtm_policy.lighthouseThreshold = 5;
    next.escalation_policy.review_node.overdueDays = 2;
    next.ipd_ai_prereview_policy.writebackMode = 'summary_only';
    next.mcp_role_policy.toolGroupRoles.read_tools.push('qa_lead');
    const value = next[module];
    await changeConfig(db, { module, version: 0, action: 'save', value }, '7');
    expect((await runtimeSettings(db))[module]).toEqual(value);
    await changeConfig(db, { module, version: 1, action: 'reset' }, '7');
    expect((await runtimeSettings(db))[module]).toEqual(defaults()[module]);
    await changeConfig(db, { module, version: 2, target: 2, action: 'rollback' }, '7');
    expect((await runtimeSettings(db))[module]).toEqual(value);
    expect(rows[HISTORY][2]).toMatchObject({ version: 3, actor: '7', module, payload: value });
  });

  it('rejects unsafe, incomplete or unknown policy fields before persistence', async () => {
    const { db, rows } = fixture();
    const base = defaults();
    async function reject(module: Policy, value: unknown) {
      await expect(changeConfig(db, { module, version: 0, action: 'save', value }, '7'))
        .rejects.toMatchObject({ status: 422 });
    }
    for (const role of ['guest', 'anonymous', 'rd_viewer']) {
      for (const group of ['draft_write_tools', 'prereview_write_tools', 'governance_tools']) {
        const policy = base.mcp_role_policy;
        await reject('mcp_role_policy', { ...policy, toolGroupRoles: { ...policy.toolGroupRoles, [group]: ['admin', role] } });
      }
    }
    await reject('ipd_ai_prereview_policy', { ...base.ipd_ai_prereview_policy, autoPrecheckMode: 'include_veto' });
    for (const warningDays of [-1, 0, 366, 1.5, '3']) {
      await reject('escalation_policy', { ...base.escalation_policy, task: { ...base.escalation_policy.task, warningDays } });
    }
    await reject('gtm_policy', { ...base.gtm_policy, onePagerMinWords: 501 });
    await reject('gtm_policy', { ...base.gtm_policy, unknown: true });
    await reject('gtm_policy', { lighthouseThreshold: 4 });
    await reject('sap_material_types', base.sap_material_types.slice(1));
    base.sap_material_types[0].label = ['sample', 'example.invalid'].join('@');
    await reject('sap_material_types', base.sap_material_types);
    expect(rows[CONFIG]).toEqual([]);
    expect(rows[HISTORY]).toEqual([]);
  });

  it.each(['rd_builder', 'admin', 'root', 'rd_pmo'])('limits %s to verified configuration scope', async role => {
    const { db } = fixture(role);
    const actions = createConfigActions(db);
    const user = { id: 7, roles: ['root'] };
    const allowed = role === 'rd_pmo' ? [...PMO_MANAGEABLE_CONFIG_MODULES] : Object.keys(modules);
    for (const module of Object.keys(modules)) {
      const body = { module, action: 'save', version: 0, value: defaults()[module as keyof ReturnType<typeof defaults>] };
      const ctx = makeAccessCtx(db, { user, body });
      await actions.adminConfigChange(ctx, async () => {});
      expect(ctx.status, module).toBe(allowed.some(k => k === module) ? 200 : 403);
    }
    const list = makeAccessCtx(db, { user });
    await actions.adminConfigList(list, async () => {});
    expect(list.status).toBe(200);
    const { data } = list.body as any;
    expect(Object.keys(data.settings).sort()).toEqual([...allowed].sort());
    expect(Object.keys(data.versions).sort()).toEqual([...allowed].sort());
    expect(data.history.map((row: any) => row.module).sort()).toEqual([...allowed].sort());
    if (role === 'rd_pmo') {
      expect(db.sequelize.query).toBeDefined();
      expect(data.counts).toEqual({});
      for (const action of ['reset', 'rollback']) {
        const ctx = makeAccessCtx(db, { user, body: { action, module: 'mcp_role_policy', version: 0 } });
        await actions.adminConfigChange(ctx, async () => {});
        expect(ctx.status).toBe(403);
      }
    }
  });

  it('locks identifiers and states on every ledger', () => {
    for (const name of Object.keys(locked) as Ledger[]) {
      for (const key of locked[name]) {
        const value = defaults()[name];
        value.columns.find(c => c.key === key)!.visible = false;
        expect(() => validate(name, value, defaults()[name])).toThrow(expect.objectContaining({ status: 422 }));
      }
    }
  });
  it('saves and resets with version checks and restores the pre-change state in a new audited version', async () => {
    const { db, rows, transactions } = fixture();
    const value = defaults().tasks;
    value.columns.reverse();
    value.filters = false;
    value.columns[0].width = 'wide';
    const save = { module: 'tasks', action: 'save', version: 0, value };
    await changeConfig(db, save, '7');
    await expect(changeConfig(db, save, '7')).rejects.toMatchObject({ status: 409 });
    await changeConfig(db, { module: 'tasks', action: 'reset', version: 1 }, '7');
    expect((await runtimeSettings(db)).tasks).toEqual(defaults().tasks);
    await changeConfig(db, { module: 'tasks', action: 'rollback', target: 2, version: 2 }, '7');
    expect((await runtimeSettings(db)).tasks).toEqual(value);
    expect(rows[HISTORY].map(h => h.version)).toEqual([1, 2, 3]);
    expect(rows[HISTORY][1].payload).toEqual(defaults().tasks);
    expect(transactions).toHaveLength(6);
    for (const i of [0, 2, 4]) expect(transactions[i]).toBe(transactions[i + 1]);
  });
  it('counts references, refuses deletion and keeps later codes disabled on rollback', async () => {
    const { db } = fixture();
    const value = [...defaults().task_type, { option_code: 'pilot', label: '中试', tone: 'ok', enabled: true }];
    const module = 'task_type';
    await changeConfig(db, { module, action: 'save', version: 0, value }, '7');
    expect((await adminData(db)).counts.task_type?.dev).toBe(3);
    expect(() => validate(module, value.slice(1), defaults().task_type)).toThrow(/不能删除/);
    (await optionGuard(db, module, 'pilot'))();
    await changeConfig(db, { module, action: 'rollback', version: 1, target: 1 }, '7');
    expect((await runtimeSettings(db)).task_type.at(-1)).toMatchObject({ option_code: 'pilot', enabled: false });
    const check = await optionGuard(db, module, 'pilot');
    expect(() => check()).toThrow(/已停用/);
    expect(() => check('pilot')).not.toThrow();
  });
});

it('migrates populated tables twice and enforces snapshot immutability in PostgreSQL', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { buildCreateTableIfNotExistsStatements } = await import('../src/server/plugin-schema-bootstrap');
  const { upgradeConfig } = await import('../src/server/admin-config/collections');
  const pg = new PGlite();
  try {
    await pg.exec(`
      CREATE TABLE rd_ipd_risks(id serial PRIMARY KEY);
      CREATE TABLE rd_plm_ecrs(id serial PRIMARY KEY);
      INSERT INTO rd_ipd_risks DEFAULT VALUES;
      INSERT INTO rd_plm_ecrs DEFAULT VALUES;
    `);
    const db = { sequelize: {
      transaction: (run: any) => pg.transaction(run),
      query: (sql: string, { transaction }: any) => transaction.query(sql),
    } } as any;
    await upgradeConfig(db, buildCreateTableIfNotExistsStatements);
    await pg.query("INSERT INTO rd_admin_config_snapshots(module,version) VALUES ('tasks',1)");
    await upgradeConfig(db, buildCreateTableIfNotExistsStatements);
    expect((await pg.query('SELECT risk_type FROM rd_ipd_risks')).rows).toEqual([{ risk_type: null }]);
    expect((await pg.query('SELECT change_scope FROM rd_plm_ecrs')).rows).toEqual([{ change_scope: null }]);
    await expect(pg.query('DELETE FROM rd_admin_config_snapshots')).rejects.toMatchObject({ code: '42501' });
    await expect(pg.query('UPDATE rd_admin_config_snapshots SET version=2')).rejects.toMatchObject({ code: '42501' });
  } finally {
    await pg.close();
  }
});

it('does not grant config REST access when middleware is unavailable', async () => {
  const { registerReadAccess } = await import('../src/server/plugin-access');
  const grantAction = vi.fn();
  const acl = { allow: vi.fn(), getRole: () => ({ grantAction }) };
  registerReadAccess({ app: { acl, resourcer: {} } } as any);
  expect(acl.allow.mock.calls.filter(([table]) => MCP_READONLY_CONFIG_TABLES.includes(table))).toEqual([]);
  expect(grantAction).not.toHaveBeenCalled();
});

it('checks DB membership even when the host has no mcp_readonly role object', async () => {
  const { registerReadAccess } = await import('../src/server/plugin-access');
  const { db } = createMockAccessDb({ rolesUsers: [
    { userId: 7, roleName: 'admin' }, { userId: 8, roleName: 'mcp_readonly' }, { userId: 9, roleName: 'guest' },
  ] });
  const use = vi.fn();
  const acl = { allow: vi.fn(), getRole: vi.fn(() => undefined) };
  registerReadAccess({ db, app: { acl, resourcer: { use } } } as any);
  expect(acl.getRole).toHaveBeenCalledWith('mcp_readonly');
  for (const resourceName of [CONFIG, HISTORY]) {
    expect(acl.allow.mock.calls.filter(([name]) => name === resourceName))
      .toEqual([[resourceName, ['list', 'get'], 'loggedIn']]);
    for (const actionName of ['list', 'get', 'create', 'update', 'destroy', 'upsert']) {
      const read = ['list', 'get'].includes(actionName);
      for (const [user, status] of [
        [null, 401], [{ id: 8, isGuest: true }, 401], [{ id: 'anonymous' }, 401], [{ id: 9 }, 401],
        [{ id: 7, roles: ['mcp_readonly'] }, 403], [{ id: 8 }, read ? 200 : 403],
      ] as const) {
        const ctx = makeAccessCtx(db, { user });
        Object.assign(ctx.action, { resourceName, actionName });
        const next = vi.fn();
        await use.mock.calls[0][0](ctx, next);
        expect(ctx.status).toBe(status);
        expect(next).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
        if (status !== 200) expect(ctx.body).toMatchObject({ code: status === 401 ? 'UNAUTHENTICATED' : 'FORBIDDEN' });
      }
    }
  }
});

it('restricts native REST to list/get with verified mcp_readonly membership', async () => {
  const { registerReadAccess } = await import('../src/server/plugin-access');
  const { db } = createMockAccessDb({ rolesUsers: [
    { userId: 7, roleName: 'rd_member' }, { userId: 8, roleName: 'mcp_readonly' },
  ] });
  const grantAction = vi.fn();
  const use = vi.fn();
  const acl = { allow: vi.fn(), getRole: (name: string) => name === 'mcp_readonly' ? { grantAction } : undefined };
  registerReadAccess({ db, app: { acl, resourcer: { use } } } as any);
  for (const table of MCP_READONLY_CONFIG_TABLES) {
    for (const action of ['list', 'get', 'create', 'update', 'destroy']) {
      for (const id of [7, 8]) {
        const next = vi.fn();
        const ctx = makeAccessCtx(db, { user: { id, roles: ['mcp_readonly'] } });
        Object.assign(ctx.action, { resourceName: table, actionName: action });
        await use.mock.calls[0][0](ctx, next);
        const allowed = id === 8 && ['list', 'get'].includes(action);
        expect(ctx.status).toBe(allowed ? 200 : 403);
        expect(next).toHaveBeenCalledTimes(allowed ? 1 : 0);
      }
    }
  }
  expect(grantAction.mock.calls.map(([action]) => action)).toEqual([
    CONFIG + ':list', CONFIG + ':get', HISTORY + ':list', HISTORY + ':get',
    ...GIT_VAULT_COLLECTION_NAMES.flatMap(table => [table + ':list', table + ':get']),
  ]);
});
