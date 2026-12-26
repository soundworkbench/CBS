import { expect, it, onTestFinished, vi } from 'vitest';
import { shellFixture, type Issued } from './shell-fixture';

// Load the sibling plugin at runtime so its host declarations stay in its own TS project.
type Row = Record<string, unknown>;
type PlmDb = {
  collection(definition: unknown): void;
  getCollection(name: string): { model: { findAll(): Promise<Row[]> } };
  sequelize: { query(sql: string, options?: object): Promise<unknown> };
  _tables: Map<string, Row[]>;
};
const { createWiringMockApp, createWiringMockDb } = await vi.importActual<{
  createWiringMockApp(db: PlmDb): object;
  createWiringMockDb(): PlmDb;
}>('../../plm/tests/fixtures/serverWiring');
const { PluginRdWorkbenchServer } = await vi.importActual<{
  PluginRdWorkbenchServer: new (app: object, db: PlmDb) => { load(): Promise<void>; afterDisable(): Promise<void> };
}>('../../plm/src/server/plugin');
const { rdMcpAuditLogsCollection } = await vi.importActual<{ rdMcpAuditLogsCollection: object }>(
  '../../plm/src/server/mcp');
const { invalidateMembership } = await vi.importActual<{ invalidateMembership(): void }>(
  '../../plm/src/server/project-scope');

async function mount(userId: string) {
  const shell = await shellFixture();
  const db = createWiringMockDb();
  db.collection(rdMcpAuditLogsCollection);
  const app = { ...createWiringMockApp(db), resourceManager: shell.app.resourceManager };
  const plugin = new PluginRdWorkbenchServer(app, db);
  await plugin.load();
  onTestFinished(() => plugin.afterDisable());

  // Route PLM's platform policy SELECT to the same SQLite store as the shell admin action.
  const query = db.sequelize.query.bind(db.sequelize);
  let policyUnavailable = false;
  db.sequelize.query = async (sql, options) => {
    if (!sql.includes('wb_platform_configs')) return query(sql, options);
    if (policyUnavailable) throw new Error('Policy store unavailable');
    return [shell.sql.prepare(sql).all(), {}];
  };
  const tables = db._tables;
  const projects = [{ id: 1, project_id: 'A' }, { id: 2, project_id: 'B' }];
  tables.set('rd_projects', projects.map(({ id, project_id }) => ({ id, work_item_id: project_id })));
  tables.set('rd_test_plans', projects);
  tables.set('rd_test_cases', projects.map(plan => ({ ...plan, deleted_at: null })));
  tables.set('rd_test_plan_runs', projects.map(({ id }) => ({
    id, plan_id: id, case_id: id, round_no: 1, result: 'untested', lock_version: 1, executed_by: null,
  })));
  function setMembership(member: boolean) {
    tables.set('rd_ipd_project_team_members', member ? [{ project_id: 'A', user_id: userId }] : []);
    // Direct fixture edits bypass the membership invalidation triggered by ipdProjectTeamSave.
    invalidateMembership();
  }
  setMembership(true);
  shell.roles.set(userId, ['member', 'rd_member']);
  const { key, token } = await shell.session<Issued>('mcpCreateKey', { name: 'Local', ttlDays: 30 }, userId);
  let id = 0;
  async function request(method: string, params?: object) {
    // The shell action invokes createMcpGateway through its bearer middleware on every request.
    const envelope = { jsonrpc: '2.0', id: ++id };
    const response = await shell.rpc(token, { ...envelope, method, params });
    expect(response.body).toMatchObject(envelope);
    expect(shell.sql.prepare('SELECT user_id, call_count FROM sw_mcp_api_keys WHERE key_id = ?').get(key.keyId))
      .toEqual({ user_id: Number(userId), call_count: id });
    return response;
  }
  async function list() {
    const { status, body } = await request('tools/list');
    expect(status).toBe(200);
    return (body as { result: { tools: { name: string }[] } }).result.tools.map(tool => tool.name);
  }
  const call = (name: string, args: object) => request('tools/call', { name, arguments: args });
  async function success(name: string, args = {}) {
    const { status, body } = await call(name, args);
    expect(status).toBe(200);
    expect(body).toMatchObject({ result: { content: [{ type: 'text', text: expect.any(String) }] } });
    return JSON.parse((body as { result: { content: [{ text: string }] } }).result.content[0].text);
  }
  const state = () => structuredClone({
    runs: tables.get('rd_test_plan_runs')!, audit: tables.get('rd_mcp_audit_logs')!,
  });
  return { shell, db, key, list, call, success, state, setMembership,
    setPolicyUnavailable(value: boolean) { policyUnavailable = value; } };
}

it.each([
  { name: 'test_run_record', userId: '1' },
  { name: 'rd_test_run_record', userId: '2' },
])('P0-R09 rechecks live grants and project scope for $name on the original key', async ({ name, userId }) => {
  const { shell, db, key, list, call, success, state, setMembership, setPolicyUnavailable } = await mount(userId);
  const args = { runId: 1, result: 'pass', expectedLockVersion: 1 };
  const initial = state();
  expect(initial).toMatchObject({ runs: [1, 2].map(id => ({ id, result: 'untested', lock_version: 1 })), audit: [] });
  async function rejectWrite(runId: number, reason: string, status = 403) {
    const before = state();
    const response = await call(name, { ...args, runId });
    const error = reason === 'Access denied' ? { code: -32000, message: reason }
      : status === 500 ? { code: -32603, message: reason }
      : { code: -32000, data: { code: reason }, message: expect.stringContaining(reason) };
    expect(response).toMatchObject({ status, body: { error } });
    expect(response.body).not.toHaveProperty('result');
    expect(state()).toEqual(before);
  }

  expect(await list()).toContain('rd_test_run_record');
  expect(await success('test_plans_list')).toMatchObject({ total: 1, items: [{ id: 1, projectId: 'A' }] });
  shell.roles.set(userId, ['member', 'rd_viewer']);
  const readOnly = await list();
  expect(readOnly).toContain('rd_test_plans_list');
  expect(readOnly).not.toContain('rd_test_run_record');
  expect(readOnly).not.toContain('test_run_record');
  await rejectWrite(1, 'Access denied');

  shell.roles.set(userId, ['member', 'rd_member']);
  expect(await list()).toContain('rd_test_run_record');
  setMembership(false);
  await rejectWrite(1, 'PROJECT_FORBIDDEN');
  expect(await success('test_plans_list')).toMatchObject({ total: 0, items: [] });
  setMembership(true);
  await rejectWrite(2, 'PROJECT_FORBIDDEN');

  setPolicyUnavailable(true);
  await rejectWrite(1, 'FORBIDDEN_READ_ROLE');
  setPolicyUnavailable(false);
  const policy = { namespace: 'platform', module: 'rbac_policies' };
  await shell.session('platformConfigChange', { ...policy, expectedVersion: 0,
    payload: { rules: [{ domain: 'rd', action: 'mcp.write', allowedRoles: [] }] } }, '3', 'admin');
  await rejectWrite(1, 'FORBIDDEN_WRITE_ROLE');
  await shell.session('platformConfigChange', { ...policy, expectedVersion: 1, payload: { rules: [] } }, '3', 'admin');

  // The gateway sanitizes PLM's internal policy load failure, while an explicit empty grant is a business denial.
  const configs = db.getCollection('rd_admin_configs').model;
  const read = vi.spyOn(configs, 'findAll').mockRejectedValueOnce(new Error('Policy read failed'));
  await rejectWrite(1, 'Tool failed', 500);
  expect(read).toHaveBeenCalledOnce();
  read.mockRestore();
  db._tables.set('rd_admin_configs', [{ module: 'mcp_role_policy', version: 1, payload: {
    allowPersonalKeyDirectWrite: false,
    toolGroupRoles: { read_tools: ['rd_member'], draft_write_tools: [], prereview_write_tools: [], governance_tools: [] },
  } }]);
  await rejectWrite(1, 'FORBIDDEN_WRITE_ROLE');
  db._tables.set('rd_admin_configs', []);
  expect(state()).toEqual(initial);

  const run = { id: 1, result: 'pass', lockVersion: 2, executedBy: userId };
  expect(await success(name, args)).toMatchObject({ ok: true, run });
  const saved = state();
  expect(saved.runs).toMatchObject([{ id: 1, result: 'pass', lock_version: 2, executed_by: userId }, initial.runs[1]]);
  expect(saved.audit).toMatchObject([{ key_id: key.keyId, user_id: Number(userId), action_kind: 'write',
    tool_name: 'test_run_record', target_entity: 'rd_test_plan_runs', target_id: '1', status: 'ok' }]);
  await rejectWrite(1, 'VERSION_CONFLICT', 409);
  expect(await success('rd_test_plans_list')).toMatchObject({ total: 1, items: [{ id: 1, projectId: 'A' }] });
  expect(await success('rd_test_plans_list', { planId: 1 })).toMatchObject({
    plan: { projectId: 'A' }, total: 1, items: [run],
  });
  expect(state()).toEqual(saved);
});
