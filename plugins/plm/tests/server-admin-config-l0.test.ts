import { describe, expect, it, vi } from 'vitest';
import { locked } from '../src/shared/adminConfig';
import { createConfigActions } from '../src/server/admin-config/actions';
import { CONFIG, HISTORY, configCollections } from '../src/server/admin-config/collections';
import { defaults, runtimeSettings } from '../src/server/admin-config/runtime';
import { changeConfig } from '../src/server/admin-config/service';
import { defaultPolicies } from '../src/server/admin-config/policies';
import {
  computeMcpCapabilitiesFromRoles, createPersonalMcpKey, getMcpToolByName, handleMcpProtocolRequest,
  loadRuntimeMcpRolePolicy, rdMcpApiKeysCollection, rdMcpAuditLogsCollection,
} from '../src/server/mcp';
import { evaluateMcpRolePolicyAccess } from '../src/server/mcp/tools/ipd-agent';
import { makeAccessCtx } from './fixtures/access-control-db';
import { actors, projects, schemaFixture } from './helpers/cbs2-l0-fixture';

vi.mock('@nocobase/database', () => ({ defineCollection: (def: unknown) => def }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

async function configFixture() {
  const fixture = schemaFixture();
  const { db, model } = fixture;
  for (const def of configCollections) db.collection(def);
  for (const { userId, role } of [actors.admin, actors.member, actors.viewer]) {
    await model('rolesUsers').create({ userId: Number(userId), roleName: role });
  }
  const { adminConfigChange } = createConfigActions(db);
  async function change(body: Record<string, unknown>, actor: { userId: string } = actors.admin) {
    const ctx = makeAccessCtx(db, {
      user: { id: Number(actor.userId), roles: ['admin'] }, body: { module: 'tasks', ...body },
    });
    await adminConfigChange(ctx, async () => {});
    return ctx.status;
  }
  const value = defaults().tasks;
  value.columns.reverse();
  value.filters = false;
  value.columns[0].width = 'wide';
  return { ...fixture, change, value };
}

describe('P0-R08 / L0-P62 配置版本与快照', () => {
  it('保存、重置、回退到第二次操作之前，旧版写入被拒绝', async () => {
    const { db, rows, change, value } = await configFixture();
    const save = { action: 'save', version: 0, value };
    expect(await change(save)).toBe(200);
    expect(rows(CONFIG)).toMatchObject([{ version: 1, payload: value }]);
    expect(await change(save)).toBe(409);
    expect(await change({ action: 'reset', version: 1 })).toBe(200);
    expect(rows(CONFIG)).toMatchObject([{ version: 2, payload: defaults().tasks }]);
    expect(await change({ action: 'rollback', target: 2, version: 2 })).toBe(200);
    expect(rows(HISTORY).map(h => h.version)).toEqual([1, 2, 3]);
    expect(rows(HISTORY)[1].previous).toEqual(value);
    expect(rows(CONFIG)).toMatchObject([{ version: 3, payload: rows(HISTORY)[1].previous }]);
    const tasks = (await runtimeSettings(db)).tasks;
    expect(tasks).toEqual(value);
    for (const key of locked.tasks) expect(tasks.columns.find(c => c.key === key)?.visible).toBe(true);
  });

  it('快照写入失败时撤销主记录更新', async () => {
    const { db, rows, model, change, value } = await configFixture();
    expect(await change({ action: 'save', version: 0, value })).toBe(200);
    const prior = structuredClone([rows(CONFIG), rows(HISTORY)]);
    vi.spyOn(model(HISTORY), 'create').mockRejectedValueOnce(new Error('snapshot insert failed'));
    await expect(changeConfig(db, { module: 'tasks', action: 'reset', version: 1 }, actors.admin.userId))
      .rejects.toThrow('snapshot insert failed');
    expect([rows(CONFIG), rows(HISTORY)]).toEqual(prior);
  });

  it('按实际成员关系拒绝非管理员，锁定列不可隐藏', async () => {
    const { change, value, rows } = await configFixture();
    for (const actor of [actors.member, actors.viewer, actors.none]) {
      expect(await change({ action: 'save', version: 0, value }, actor)).toBe(403);
    }
    for (const key of locked.tasks) {
      const invalid = structuredClone(value);
      invalid.columns.find(c => c.key === key)!.visible = false;
      expect(await change({ action: 'save', version: 0, value: invalid })).toBe(422);
    }
    expect(rows(CONFIG)).toEqual([]);
    expect(rows(HISTORY)).toEqual([]);
  });
});

it('L0-P63 在线撤销预审写权限，策略计算和协议入口同步拒绝，其他角色不受影响', async () => {
  const { db, model, rows } = await configFixture();
  db.collection(rdMcpApiKeysCollection);
  db.collection(rdMcpAuditLogsCollection);
  const userId = actors.approver.userId;
  const role = 'rd_pmo';
  await model('rolesUsers').create({ userId: Number(userId), roleName: role });
  const session = await createPersonalMcpKey(db, userId, { name: 'l0-session', ttlDays: 30 });
  const base = defaultPolicies().mcp_role_policy;
  const tool = getMcpToolByName('ipd_review_findings_submit')!;
  const allowed = async (caller: string) => {
    const { configured, policy } = await loadRuntimeMcpRolePolicy(db);
    expect(configured).toBe(true);
    return evaluateMcpRolePolicyAccess(tool, {
      roles: [caller], ...computeMcpCapabilitiesFromRoles([caller], true),
    }, policy);
  };
  const setRoles = (version: number, roles: string[]) => changeConfig(db, {
    module: 'mcp_role_policy', action: 'save', version,
    value: { ...base, toolGroupRoles: { ...base.toolGroupRoles, prereview_write_tools: roles } },
  }, actors.admin.userId);
  const retained = ['admin', 'root', actors.builder.role];
  await setRoles(0, [...retained, role]);
  expect(await allowed(role)).toEqual({ allowed: true });
  await setRoles(1, retained);
  expect(await allowed(role)).toMatchObject({ allowed: false, code: 'FORBIDDEN_WRITE_ROLE' });
  expect(await allowed(actors.builder.role)).toEqual({ allowed: true });
  const headers = { authorization: 'Bearer ' + session.token };
  const body = {
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: tool.name, arguments: {
      project_id: projects.A, node_key: 'node_3_10', run_id: 'l0-revoked', verdict_suggestion: 'ready',
      summary_markdown: '测试', findings: [],
    } },
  };
  const ctx = { method: 'POST', request: { method: 'POST', headers, body }, headers,
    query: {}, status: 200, body: undefined, set: vi.fn() };
  await handleMcpProtocolRequest(ctx as unknown as Parameters<typeof handleMcpProtocolRequest>[0], db);
  expect(ctx.status).toBe(403);
  expect(ctx.body).toMatchObject({ error: { code: -32003, data: { code: 'FORBIDDEN_WRITE_ROLE', status: 'denied' } } });
  expect(rows('rd_ipd_review_findings')).toEqual([]);
});
