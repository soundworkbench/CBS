import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rbacPolicies } from '../../workbench-shell/src/shared/platform-config';
import type { AnnualOperation } from '../src/shared/annual-review';
import type { Chapter, Growth } from '../src/shared/panels';
import { planningApproverRoles, planningRoles } from '../src/shared/workbench';
import type { Query } from '../src/server/database';
import { createPlanningMcpProvider } from '../src/server/mcp/provider';
import { unavailableReferences } from '../src/server/ontology';
import {
  canPlanningAction, DEFAULT_PLANNING_RBAC_POLICIES as defaults, readPlanningRbacPolicies, type PlanningPolicyAction,
} from '../src/server/workbench/access-policy';
import { createWorkbenchActions, type WorkbenchAction } from '../src/server/workbench/routes';
import { postgresFixture } from './postgres-fixture';

type Rules = Partial<Record<PlanningPolicyAction, string[]>>;
const writers = ['root', 'planning_admin', 'planning_editor'];
const matrix: Record<PlanningPolicyAction, string[]> = {
  read: planningRoles, write: writers, 'review.submit': writers,
  'review.approve': planningApproverRoles, 'review.reopen': planningApproverRoles, export: planningRoles,
  'mcp.read': planningRoles, 'mcp.write': [...writers, 'planning_approver'],
};
const policyActions = Object.keys(matrix) as PlanningPolicyAction[];

let fixture: Awaited<ReturnType<typeof postgresFixture>>;
let actions: ReturnType<typeof createWorkbenchActions>;
beforeEach(async () => {
  fixture = await postgresFixture();
  await fixture.pg.exec(`
    INSERT INTO planning.planning_lines(line_id, record_id, product_line_id, name, status, position, mcp_plan)
      VALUES ('P1','UNIT-P1','L1','甲线','active',1,'{}'), ('P2','UNIT-P2','L2','乙线','active',2,'{}');
    INSERT INTO planning.plan_line_owners (product_line_id, union_id) VALUES ('L1','owner');
    INSERT INTO planning.plan_provider_editors (provider, union_id) VALUES ('协作组','helper');
    INSERT INTO planning.plan_sections
      (scope,section_number,title,kind,stage,group_name,position,providers,tables,guidance_markdown,status,source_type,source_path,source_hash)
      VALUES ('product_line','5.1','费用','table','draft','费用',1,'["协作组"]',
          '[{"key":"a","columns":["指标","金额"],"templateRows":[["费用",""]]}]','','待填','fixture','fixture','fixture'),
        ('product_line','5.6','预算','table','draft','预算',2,'[]',
          '[{"key":"b","columns":["指标","金额"],"templateRows":[["费用",""]]}]','','待填','fixture','fixture','fixture');
  `);
  // The user id doubles as the bound identity and the role comes with each request.
  actions = createWorkbenchActions(fixture.db, unavailableReferences, async () => [...planningRoles, 'custom_role', '旧 角色']);
});
afterEach(async () => { await fixture?.close(); });

const createTable = () => fixture.pg.exec('CREATE TABLE IF NOT EXISTS wb_platform_configs (namespace text, module text, payload jsonb)');
async function storeRaw(value: unknown) {
  await createTable();
  await fixture.db.query('DELETE FROM wb_platform_configs');
  await fixture.db.query("INSERT INTO wb_platform_configs VALUES ('platform', 'rbac_policies', $1::text::jsonb)", [JSON.stringify(value)]);
}
const store = (rules: Rules) => storeRaw({
  rules: Object.entries(rules).map(([action, allowedRoles]) => ({ domain: 'planning', action, allowedRoles })),
});

async function call<T = unknown>(name: keyof typeof actions, role: string | string[], values: object = {}, method = 'GET', user = 'owner') {
  const ctx: Parameters<WorkbenchAction>[0] = {
    state: { currentUser: { id: user, unionId: user }, currentRole: Array.isArray(role) ? '__union__' : role,
      currentRoles: Array.isArray(role) ? role : undefined },
    request: { method }, body: null, query: values, action: { params: { values } }, set() {},
    throw(status, message): never { throw Object.assign(new Error(message), { status }); },
  };
  await actions[name](ctx, async () => {});
  return (ctx.body as { data: T }).data;
}
const forbidden = { status: 403 };
const save = (role: string, user = 'owner', section = '5.6', line = 'P1', revision = 0) => call('saveTable', role, {
  line, section, table: 0, revision, edit: { operation: 'set_cells', cells: [{ row: 't0', col: 1, value: String(revision + 1) }] },
}, 'POST', user);

describe('stored planning policies', () => {
  it('declares a valid default rule for every action', () => {
    expect(rbacPolicies.safeParse(defaults).success).toBe(true);
    expect(defaults.rules.map(({ action }) => action).sort()).toEqual([...policyActions].sort());
    for (const action of policyActions) {
      for (const role of [...planningRoles, 'member']) {
        expect(canPlanningAction([role], defaults, action), action + ' ' + role).toBe(matrix[action].includes(role));
      }
    }
    expect(defaults.rules.filter(({ mcpTier }) => mcpTier).map(({ action, mcpTier }) => [action, mcpTier]))
      .toEqual([['mcp.read', 'read'], ['mcp.write', 'controlled_write']]);
    expect(canPlanningAction([], defaults, 'read')).toBe(false);
    // Unrelated legacy role names must not lock an existing member out.
    expect(canPlanningAction(['旧 角色', 'guest', 'planning_reader', 'planning_reader'], defaults, 'read')).toBe(true);
  });

  it('falls back without a table, row, valid payload or planning rule and keeps transactions usable', async () => {
    const { db } = fixture;
    const read = () => readPlanningRbacPolicies(db.query);
    expect(await read()).toEqual(defaults);
    expect(await db.transaction(async query => [await readPlanningRbacPolicies(query), await query('SELECT 1 AS one')]))
      .toEqual([defaults, [{ one: 1 }]]);
    await createTable();
    expect(await read()).toEqual(defaults);
    const other = { domain: 'quality', action: 'read', allowedRoles: [] };
    const planning = { ...other, domain: 'planning' };
    for (const value of [null, {}, { rules: [] }, { rules: [other] }, { rules: [{ ...planning, extra: 1 }] }, { rules: [planning, planning] }]) {
      await storeRaw(value);
      expect(await read()).toEqual(defaults);
    }
  });

  it('replaces only configured actions, including with an empty role list', async () => {
    await store({ export: [], write: ['planning_approver'] });
    const policies = await readPlanningRbacPolicies(fixture.db.query);
    for (const action of policyActions) {
      const expected = action === 'export' ? [] : action === 'write' ? ['planning_approver'] : matrix[action];
      expect(planningRoles.filter(role => canPlanningAction([role], policies, action)).sort(), action).toEqual([...expected].sort());
    }
  });

  it('tolerates only a missing table when the read fails', async () => {
    const failing = (error: object): Query => async () => { throw error; };
    expect(await readPlanningRbacPolicies(failing({ code: '42P01' }))).toEqual(defaults);
    expect(await readPlanningRbacPolicies(failing({ original: { code: '42P01' } }))).toEqual(defaults);
    await expect(readPlanningRbacPolicies(failing(new Error('unavailable')))).rejects.toThrow('unavailable');
  });
});

describe('workbench actions', () => {
  it('applies read and export rules to the next request', async () => {
    const unit = { line: 'P1', mode: 'unit' };
    await expect(call('units', 'planning_reader')).resolves.toHaveLength(2);
    await expect(call('units', ['planning_reader', '旧 角色'])).resolves.toHaveLength(2);
    await expect(call('units', 'custom_role')).rejects.toMatchObject(forbidden);
    await expect(call('annualExport', 'planning_reader', unit)).resolves.toBeTruthy();
    await expect(call('aiPackage', 'planning_reader', { line: 'P1' })).resolves.toBeTruthy();
    await store({ export: ['planning_admin'] });
    for (const role of ['planning_reader', 'planning_editor', 'root']) {
      await expect(call('annualExport', role, unit)).rejects.toMatchObject(forbidden);
      await expect(call('aiPackage', role, { line: 'P1' })).rejects.toMatchObject(forbidden);
      await expect(call('units', role)).resolves.toHaveLength(2);
    }
    await expect(call('annualExport', 'planning_admin', unit)).resolves.toBeTruthy();
    await expect(call('annualExport', 'planning_reader', { mode: 'unit' })).rejects.toMatchObject({ status: 400 });
    await store({ read: ['custom_role'] });
    await expect(call('units', 'custom_role')).resolves.toHaveLength(2);
    await expect(call('units', 'root')).rejects.toMatchObject(forbidden);
  });

  it('checks the write rule before ownership and keeps ownership for every granted role', async () => {
    await expect(save('planning_editor')).resolves.toMatchObject({ revision: 1 });
    await expect(save('planning_editor', 'owner', '5.6', 'P2')).rejects.toMatchObject(forbidden);
    await expect(save('planning_editor', 'helper', '5.6', 'P1', 1)).rejects.toMatchObject(forbidden);
    await expect(save('planning_editor', 'helper', '5.1')).resolves.toMatchObject({ revision: 1 });
    await expect(save('planning_approver', 'owner', '5.6', 'P1', 1)).rejects.toMatchObject(forbidden);

    await store({ write: ['planning_admin', 'planning_approver'] });
    await expect(save('planning_editor', 'owner', '5.6', 'P1', 1)).rejects.toMatchObject(forbidden);
    await expect(save('planning_editor', 'helper', '5.1', 'P1', 1)).rejects.toMatchObject(forbidden);
    await expect(save('root', 'owner', '5.6', 'P1', 1)).rejects.toMatchObject(forbidden);
    const editable = async (role: string, user: string) =>
      (await call<Chapter>('chapter', role, { line: 'P1', section: '5.1' }, 'GET', user)).tables[0].editable;
    expect(await editable('planning_editor', 'helper')).toBe(false);
    expect(await editable('planning_approver', 'helper')).toBe(true);
    await expect(save('planning_approver', 'owner', '5.6', 'P2')).rejects.toMatchObject(forbidden);
    await expect(save('planning_approver', 'owner', '5.6', 'P1', 1)).resolves.toMatchObject({ revision: 2 });
    await expect(save('planning_admin', 'other', '5.6', 'P2')).resolves.toMatchObject({ revision: 1 });
  });

  it('does not serve cached editing flags after a policy change', async () => {
    const editable = async () => (await call<Growth>('growth', 'planning_editor', { line: 'P1' })).sections
      .flatMap(({ tables }) => tables).some(table => table.editable);
    expect(await editable()).toBe(true);
    await store({ write: [] });
    expect(await editable()).toBe(false);
  });
});

it('checks submit, approve and reopen rules separately during the review', async () => {
  const transition = (role: string, operation: AnnualOperation, revision: number, line = 'P1') =>
    call('annualTransition', role, { line, operation, revision, reason: '测试原因' }, 'POST');
  const state = (role: string) => call('annualState', role, { line: 'P1' });
  const setState = (status: string) => fixture.db.query(`INSERT INTO planning.plan_working_versions
    (kind, legacy_id, record_id, product_line_id, stage, status, body, created_at)
    VALUES ('draft', 7, 'UNIT-P1', 'L1', 'planning-annual', $1, $2::text::jsonb, now())
    ON CONFLICT (kind, legacy_id) DO UPDATE SET status = EXCLUDED.status, body = EXCLUDED.body`, [status, JSON.stringify({
    state: { status, revision: 1, version: 0, snapshotId: null, summary: null, reason: null }, content: { chapters: [] },
  })]);

  expect(await state('planning_editor')).toMatchObject({ canSubmit: true });
  await store({ 'review.submit': ['planning_approver'] });
  expect(await state('planning_editor')).toMatchObject({ canSubmit: false });
  await expect(transition('planning_editor', 'submit', 0)).rejects.toMatchObject(forbidden);
  await expect(call('annualPreflight', 'planning_editor', { line: 'P1' })).rejects.toMatchObject(forbidden);
  expect(await state('planning_approver')).toMatchObject({ canSubmit: true });
  await expect(transition('planning_approver', 'submit', 0, 'P2')).rejects.toMatchObject(forbidden);
  await expect(call('annualPreflight', 'planning_approver', { line: 'P1' })).resolves.toMatchObject({ revision: 0 });
  // Submitting does not depend on the write rule.
  await store({ write: [] });
  expect(await state('planning_editor')).toMatchObject({ canSubmit: true });

  await setState('in_review');
  await store({ 'review.approve': ['planning_editor'] });
  expect(await state('planning_approver')).toMatchObject({ canReview: false });
  for (const operation of ['approve', 'return'] as const) {
    await expect(transition('planning_approver', operation, 1)).rejects.toMatchObject(forbidden);
    await expect(transition('root', operation, 1)).rejects.toMatchObject(forbidden);
  }
  expect(await transition('planning_editor', 'return', 1)).toMatchObject({ applied: true, state: { status: 'draft' } });

  await setState('locked');
  expect(await state('planning_approver')).toMatchObject({ canReopen: true });
  await store({ 'review.reopen': [] });
  expect(await state('planning_approver')).toMatchObject({ canReopen: false });
  await expect(transition('planning_approver', 'reopen', 1)).rejects.toMatchObject(forbidden);
  await store({ 'review.approve': [] });
  expect(await transition('planning_approver', 'reopen', 1)).toMatchObject({ applied: true, state: { status: 'draft' } });
});

it('checks MCP rules on execution while listing stays synchronous and ownership still applies', async () => {
  const provider = createPlanningMcpProvider(fixture.db, unavailableReferences, async id => ({ unionId: id }));
  const actor = (role: string, userId = 'owner') => ({
    userId, numericUserId: 1, displayName: '测试', roles: [role], keyId: 'fixture', keyPrefix: 'unit', keyName: 'unit',
  });
  const tool = (name: string) => provider.tools.find(item => item.name === name)!;
  const run = (name: string, args: Record<string, unknown>, role: string, userId?: string) =>
    tool(name).execute(args, { actor: actor(role, userId), signal: new AbortController().signal });
  const write = (role: string, revision: number, userId?: string, section = '5.6', line = 'P1') => run('plan_write_cells', {
    line_id: line, section, table: 0, expected_revision: revision, operation: 'set_cells',
    cells: [{ row: 't0', col: 1, value: String(revision + 1) }],
  }, role, userId);
  const cells = (role: string) => run('plan_get_cells', { line_id: 'P1', section: '5.1' }, role);
  const denied = { code: 'FORBIDDEN' };

  await expect(write('planning_editor', 0)).resolves.toMatchObject({ revision: 1 });
  await expect(write('planning_editor', 0, 'owner', '5.6', 'P2')).rejects.toMatchObject(denied);
  await expect(write('planning_editor', 0, 'helper', '5.1')).resolves.toMatchObject({ revision: 1 });
  await expect(write('planning_editor', 1, 'helper')).rejects.toMatchObject(denied);

  await store({ 'mcp.write': ['planning_admin'] });
  await expect(write('planning_editor', 1)).rejects.toMatchObject(denied);
  await expect(run('plan_submit_draft', { line_id: 'P1', draft: {} }, 'planning_editor')).rejects.toMatchObject(denied);
  await expect(write('planning_admin', 1)).resolves.toMatchObject({ revision: 2 });
  await expect(cells('planning_editor')).resolves.toMatchObject({ line_id: 'P1' });
  expect(tool('plan_write_cells').canAccess!(actor('planning_editor'))).toBe(true);

  // The MCP rule does not widen the workbench write rule, and an added writer stays within its own unit.
  await store({ 'mcp.write': ['planning_approver'] });
  await expect(write('planning_approver', 2)).rejects.toMatchObject(denied);
  await store({ write: ['planning_approver'] });
  await expect(cells('planning_approver')).resolves.toMatchObject({ tables: [{ editable: true }] });
  await expect(write('planning_approver', 0, 'owner', '5.6', 'P2')).rejects.toMatchObject(denied);
  await expect(write('planning_approver', 2)).resolves.toMatchObject({ revision: 3 });

  await store({ 'mcp.read': [] });
  await expect(cells('root')).rejects.toMatchObject(denied);
});
