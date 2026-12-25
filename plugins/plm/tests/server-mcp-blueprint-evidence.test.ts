import { afterEach, describe, expect, it, vi } from 'vitest';
import { flattenBlueprintTree } from '../../../packages/workbench-kit/src/blueprint/gate';
import { buildRdBlueprintSpec } from '../src/server/blueprint/rd-blueprint-spec';
import { handleMcpProtocolRequest, type McpAuthenticatedContext } from '../src/server/mcp';
import { notificationBindings } from '../../workbench-shell/src/shared/server-registry';
import * as guard from '../src/server/mcp/auth-guard';
import { invalidateMembership } from '../src/server/project-scope';
import { createMockDb } from './ipd-ops-fixture';
import { withAssignmentDirectory } from './assignment-directory-fixture';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

afterEach(() => vi.restoreAllMocks());

type Row = Record<string, any>;

function actor(id: number, role = 'rd_member'): McpAuthenticatedContext {
  return {
    keyId: 'fixture-' + id, keyName: 'fixture', keyPrefix: '', userId: String(id), numericUserId: id,
    displayName: '成员' + id, roles: [role], ...guard.computeMcpCapabilitiesFromRoles([role], true),
  };
}

function project(work_item_id: string, owner_user_id = '7', stage = '开发') {
  return { work_item_id, owner_user_id, stage, source: 'native', lock_version: 3 };
}

async function fixture(seed: Record<string, Row[]>, user = actor(7)) {
  const db = createMockDb([
    'rd_projects', 'rd_workflow_nodes', 'rd_node_deliverables', 'rd_node_audit_logs',
    'rd_ipd_templates', 'rd_ipd_requirements', 'rd_ipd_risks', 'rd_prereview_checklists',
    'rd_products', 'rd_product_versions', 'rd_business_cases', 'rd_post_launch_reviews', 'rd_mcp_audit_logs',
    ...['users', 'rolesUsers', 'rd_ipd_project_team_members'].filter(name => name in seed),
  ]);
  const app = { resourceManager: {} };
  const send = vi.fn(async (_message: Row) => ({ id: 'receipt', status: 'sent', retryCount: 0 }));
  Object.assign(notificationBindings(app), { service: { send } });
  const model = (table: string) => db.getCollection(table).model;
  for (const [table, records] of Object.entries(seed)) {
    for (const record of records) await model(table).create(record);
  }
  const auth = vi.spyOn(guard, 'authenticateMcpBearerRequest').mockResolvedValue(user);
  let id = 0;
  async function rpc(name: string, args: Row) {
    const ctx: any = { request: { method: 'POST', body: {
      jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args },
    } } };
    await handleMcpProtocolRequest(ctx, db, { app });
    return { status: ctx.status, body: ctx.body };
  }

  async function call(name: string, args: Row) {
    const reply = await rpc(name, args);
    expect(reply, name).toMatchObject({ status: 200, body: { result: { isError: false } } });
    return reply.body.result.structuredContent;
  }

  // Domain failures are tool results. Access denials are JSON-RPC errors.
  async function rejects(name: string, args: Row, code: string) {
    const reply = await rpc(name, args);
    expect(reply, name).toMatchObject({ status: 200, body: { result: { isError: true } } });
    expect(JSON.parse(reply.body.result.content[0].text)).toMatchObject({ error: { code } });
  }
  return { db, auth, model, rpc, call, rejects, send };
}

it('leaves zero non-planned blueprint actions without evidence and binds 13 to this suite', () => {
  const leaves = flattenBlueprintTree(buildRdBlueprintSpec().nodes)
    .filter(({ isLeaf, node }) => isLeaf && node.status !== 'planned');
  expect(leaves.filter(({ node }) => !node.evidences?.length).map(({ node }) => node.id)).toEqual([]);
  expect(leaves.filter(({ node }) => node.evidences?.some(e =>
    e.kind === 'unit' && e.artifactRef === 'server-mcp-blueprint-evidence.test.ts'))).toHaveLength(13);
});

describe('Product catalog and commercial decisions', () => {
  it('product_catalog_list keeps namesakes distinct and intersects line and lifecycle', async () => {
    const base = { display_name: '样机', lifecycle_stage: 'developing', planning_line_code: 'L1' };
    const { call } = await fixture({ rd_products: [
      { ...base, product_code: 'A' },
      { ...base, product_code: 'B', planning_line_code: 'L2' },
      { ...base, product_code: 'C', lifecycle_stage: 'planning' },
    ] });
    const filter = { lifecycle_stage: 'developing' };
    const both = await call('product_catalog_list', filter);
    expect(both.items.map((p: Row) => p.product_code).sort()).toEqual(['A', 'B']);
    expect(await call('product_catalog_list', { ...filter, planning_line_code: 'L1' }))
      .toMatchObject({ total: 1, items: [{ ...base, product_code: 'A' }] });
  });

  it('product_versions_list isolates one product, track and status', async () => {
    const base = { product_id: 11, version_track: 'pilot', status: 'active' };
    const { call } = await fixture({ rd_product_versions: [
      { ...base, version_code: 'V1' },
      { ...base, version_code: 'V1', product_id: 12 },
      { ...base, version_code: 'V2', status: 'draft' },
      { ...base, version_code: 'V3', version_track: 'in_dev' },
    ] });
    expect(await call('product_versions_list', base))
      .toMatchObject({ total: 1, items: [{ ...base, version_code: 'V1' }] });
  });

  it('product_version_upsert revises the launch date once and never inserts on conflict', async () => {
    const { call, rejects, model } = await fixture({ rd_products: [{ id: 11, product_code: 'A' }] }, actor(7, 'rd_pmo'));
    const version = { product_id: 11, version_code: 'V1', launch_date: '2027-01-10' };
    const created = await call('product_version_upsert', version);
    expect(created).toMatchObject({ ...version, id: expect.any(Number), lock_version: 1 });
    const patch = { ...version, id: created.id, expected_lock_version: created.lock_version, launch_date: '2027-01-20' };
    const revised = { ...version, id: created.id, lock_version: 2, launch_date: patch.launch_date };
    expect(await call('product_version_upsert', patch)).toMatchObject(revised);
    await rejects('product_version_upsert', { ...patch, launch_date: '2027-01-30' }, 'OPTIMISTIC_LOCK_CONFLICT');
    expect(await model('rd_product_versions').findAll()).toMatchObject([revised]);
  });

  it('product_version_upsert maps release_date alias to launch_date and persists it', async () => {
    const { call } = await fixture({ rd_products: [{ id: 11, product_code: 'A' }] }, actor(7, 'rd_pmo'));
    const created = await call('product_version_upsert', {
      product_id: 11, version_code: 'V2', release_date: '2027-02-01',
    });
    expect(created).toMatchObject({ product_id: 11, version_code: 'V2', launch_date: '2027-02-01', lock_version: 1 });
    expect(await call('product_versions_list', { product_id: 11 })).toMatchObject({
      total: 1,
      items: [{ id: created.id, version_code: 'V2', launch_date: '2027-02-01' }],
    });
  });

  it('biz_case_get requires financial access even with a known case ID', async () => {
    const target = { id: 42, npv_k: 185, irr_pct: 13.5 };
    const { call, rpc, auth } = await fixture({ rd_business_cases: [{ id: 41, npv_k: 90 }, target] },
      actor(9, 'finance_viewer'));
    expect(await call('biz_case_get', { id: 42 })).toMatchObject(target);
    auth.mockResolvedValue(actor(7));
    const denied = await rpc('biz_case_get', { id: 42 });
    expect(denied).toMatchObject({ status: 403, body: { error: { data: { code: 'FORBIDDEN_FINANCIAL_ROLE' } } } });
    expect(denied.body).not.toHaveProperty('result');
    expect(JSON.stringify(denied.body)).not.toMatch(/npv_k|irr_pct/);
  });

  it('biz_plr_list returns actuals and verdict only for the requested case and window', async () => {
    const filter = { business_case_id: 42, review_window: 'day_90' };
    const target = { ...filter, project_id: 1, actual_revenue_k: 35, verdict: 'below_plan' };
    const { call } = await fixture({ rd_post_launch_reviews: [
      target,
      { ...target, review_window: 'day_180', actual_revenue_k: 95, verdict: 'on_track' },
      { ...target, project_id: 2, business_case_id: 43, actual_revenue_k: 20 },
    ] }, actor(9, 'finance_viewer'));
    expect(await call('biz_plr_list', filter)).toMatchObject({ total: 1, items: [target] });
  });
});

describe('Project membership and workflow', () => {
  it('ipd_projects_list intersects stage with live membership for each caller', async () => {
    const { call, model, auth } = await fixture({
      rd_projects: [project('A'), project('B', '8'), project('C', '7', '计划')],
    });
    const list = () => call('ipd_projects_list', { stage: '开发' });
    expect(await list()).toMatchObject({ total: 1, items: [{ id: 'A', st: '开发' }] });
    auth.mockResolvedValue(actor(8));
    expect(await list()).toMatchObject({ total: 1, items: [{ id: 'B', st: '开发' }] });
    await model('rd_projects').update({ owner_user_id: '7' }, { where: { work_item_id: 'B' } });
    invalidateMembership();
    expect(await list()).toMatchObject({ total: 0, items: [] });
  });

  it('ipd_project_detail switches complete snapshots even for identical node keys and denies outsiders', async () => {
    const ids = ['A', 'B'];
    const link = (project_work_item_id: string) => ({ project_work_item_id, node_key: 'design' });
    const { auth, call, rpc } = await fixture({
      rd_projects: ids.map(id => project(id)),
      rd_workflow_nodes: ids.map((id, i) => ({ ...link(id), lock_version: 5 + i })),
      rd_node_deliverables: ids.map(id => ({ ...link(id), deliverable_name: id + '规格' })),
      rd_node_audit_logs: ids.map(id => ({ ...link(id), action: 'node_updated', after_json: { note: id } })),
    });
    for (const [index, projectId] of ids.entries()) {
      const ref = { projectWorkItemId: projectId, nodeKey: 'design' };
      expect(await call('ipd_project_detail', { projectId })).toMatchObject({
        project: { workItemId: projectId, lockVersion: 3 },
        nodes: [{ ...ref, lockVersion: 5 + index }],
        deliverables: [{ ...ref, deliverableName: projectId + '规格' }],
        auditLogs: [{ ...ref, action: 'node_updated', afterJson: { note: projectId } }],
      });
    }
    auth.mockResolvedValue(actor(8));
    const denied = await rpc('ipd_project_detail', { projectId: 'B' });
    expect(denied).toMatchObject({ status: 403, body: { error: { data: { code: 'PROJECT_FORBIDDEN' } } } });
    expect(denied.body).not.toHaveProperty('result');
  });

  it('ipd_node_update replays the original audit without advancing the node or accepting a stale lock', async () => {
    const { call, rejects, model } = await fixture({
      rd_projects: [project('A')],
      rd_workflow_nodes: [{
        project_work_item_id: 'A', node_key: 'design', source: 'native', owner_role: '研发工程师',
        planned_start: '2027-01-01', lock_version: 4,
      }],
    }, actor(7, 'rd_engineer'));
    const patch = {
      projectId: 'A', nodeKey: 'design', plannedStart: '2027-01-02', expectedLockVersion: 4, idempotencyKey: 'design-start',
    };
    const saved = await call('ipd_node_update', patch);
    expect(saved).toMatchObject({
      idempotentReplay: false, node: { plannedStart: patch.plannedStart, lockVersion: 5 },
      auditLog: { idempotencyKey: patch.idempotencyKey, beforeJson: { lock_version: 4 }, afterJson: { lock_version: 5 } },
    });
    const audits = await model('rd_node_audit_logs').findAll();
    expect(audits.map((r: Row) => r.action)).toEqual(['node_updated', 'mcp_node_updated']);
    expect(await call('ipd_node_update', patch)).toMatchObject({
      idempotentReplay: true, node: saved.node, auditLog: { id: saved.auditLog.id },
    });
    await rejects('ipd_node_update', { ...patch, idempotencyKey: 'second-start', plannedStart: '2027-01-03' },
      'VERSION_CONFLICT');
    expect(await model('rd_node_audit_logs').findAll()).toHaveLength(audits.length);
    expect(await model('rd_workflow_nodes').findAll()).toMatchObject([{ lock_version: 5, planned_start: patch.plannedStart }]);
  });
});

describe('Tasks and requirements', () => {
  it('ipd_tasks_list filters the flat list and child tree by project, phase and priority', async () => {
    const task = { project_id: 'A', phase: '开发', priority: 'P0' };
    const { call } = await fixture({
      rd_projects: [project('A'), project('B'), project('C', '8')],
      rd_ipd_tasks: [
        { ...task, id: 11, title: '设计' },
        { ...task, id: 12, parent_task_id: 11, title: '布线' },
        { ...task, id: 13, priority: 'P2' },
        { ...task, id: 14, phase: '计划' },
        { ...task, id: 15, project_id: 'B' },
        { ...task, id: 16, project_id: 'C', parent_task_id: 11, title: '受限子任务' },
      ],
    });
    const filter = { projectId: 'A', phase: '开发' };
    expect((await call('ipd_tasks_list', filter)).flat.map((t: Row) => t.id)).toEqual([11, 12, 13]);
    const result = await call('ipd_tasks_list', { ...filter, priority: 'P0' });
    expect(result).toMatchObject({
      total: 2, flat: [{ id: 11, priority: 'P0' }, { id: 12, priority: 'P0' }],
      tree: [{ id: 11, children: [{ id: 12, parentTaskId: 11, projectId: 'A' }] }],
    });
    expect(JSON.stringify(await call('ipd_tasks_list', { phase: '开发' }))).not.toContain('受限子任务');
  });

  it('ipd_task_create rejects cross-project parents even when both projects are visible', async () => {
    const { call, rejects, model } = await fixture({
      rd_projects: [project('A'), project('B')],
      rd_ipd_tasks: [{ id: 11, project_id: 'A' }, { id: 12, project_id: 'B' }],
    });
    const child = { projectId: 'A', title: '检查布线', parentTaskId: 11 };
    const saved = await call('ipd_task_create', child);
    expect(saved).toMatchObject({ ...child, id: expect.any(Number) });
    await rejects('ipd_task_create', { ...child, parentTaskId: 12 }, 'CROSS_PROJECT_PARENT_FORBIDDEN');
    expect(await model('rd_ipd_tasks').findAll({ where: { title: child.title } }))
      .toMatchObject([{ id: saved.id, project_id: 'A', parent_task_id: 11 }]);
  });

  const people = () => ({
    users: [
      { id: 7, nickname: '成员7' },
      { id: 8, nickname: '示例乙', email: 'hidden-mail', phone: 'hidden-phone', salary: 'hidden-pay' },
      { id: 9, nickname: '同名' }, { id: 10, nickname: '同名' },
      { id: 11, nickname: '停用成员', status: 'disabled' }, { id: 12, nickname: '示例丙' },
    ],
    rolesUsers: [7, 8, 9, 10, 11].map(userId => ({ userId, roleName: 'rd_member' })),
    rd_projects: [project('A'), project('B', '12')],
  });

  it('ipd_task_create links a unique active nickname once and records unresolved assignments', async () => {
    const { db, call, model, send } = await fixture(people());
    await withAssignmentDirectory(db, ['示例乙', '同名', '未登录', '停用成员'], async pg => {
      const create = (assigneeName: string) => call('ipd_task_create', { projectId: 'A', title: '检查布线', assigneeName });
      const task = await create('示例乙');
      expect(task).toMatchObject({ assigneeUserId: '8', assigneeName: '示例乙' });
      expect(await model('rd_ipd_tasks').findOne({ where: { id: task.id } })).toMatchObject({ assignee_user_id: '8' });
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ recipientUserId: '8', objectId: String(task.id) }));
      expect(await create('示例乙')).toMatchObject({ assigneeUserId: '8' });
      const audit = (action: string) => model('rd_workbox_audit_logs').findAll({ where: { action } });
      expect(await audit('linkOrgDirectoryAccount')).toHaveLength(1);
      for (const name of ['同名', '未登录', '停用成员']) {
        const missing = await create(name);
        expect(missing.assigneeUserId).toBeNull();
        expect(await audit('ipd_task_delivery')).toContainEqual(expect.objectContaining({
          detail_json: expect.objectContaining({ taskId: missing.id, result: 'skipped', reason: 'missing_recipient_user_id' }),
        }));
      }
      expect(send).toHaveBeenCalledTimes(2);
      expect((await pg.query('SELECT linked_user_id FROM rd_org_directory_members ORDER BY member_key')).rows)
        .toEqual([{ linked_user_id: '8' }, { linked_user_id: null }, { linked_user_id: null }, { linked_user_id: null }]);
    });
  });

  it('ipd_task_create assigns by ID or exact active name and keeps the creator by default', async () => {
    const { call, rejects, model, send } = await fixture(people());
    const base = { projectId: 'A', title: '检查布线' };
    expect(await call('ipd_task_create', base)).toMatchObject({ assigneeUserId: '7', assigneeName: '成员7' });
    expect(await call('ipd_task_create', { ...base, assigneeUserId: 7 })).toMatchObject({ assigneeUserId: '7' });
    expect(send).not.toHaveBeenCalled();
    const target = { assigneeUserId: '8', assigneeName: '示例乙' };
    const task = await call('ipd_task_create', { ...base, assigneeUserId: 8 });
    expect(task).toMatchObject(target);
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0]).toMatchObject({
      channel: 'feishu', domain: 'rd', objectId: String(task.id), recipientUserId: '8', actionUrl: '/plm/ipd/tasks',
    });
    expect(await call('ipd_task_create', { ...base, assigneeName: '示例乙', notifyAssignee: false })).toMatchObject(target);
    expect(send).toHaveBeenCalledOnce();
    // The older assignment notice stays off for MCP, so nobody gets two cards.
    expect(await model('rd_workbox_audit_logs').findAll({ where: { action: 'ipd_task_assignment' } })).toEqual([]);

    const count = (await model('rd_ipd_tasks').findAll()).length;
    await rejects('ipd_task_create', { ...base, assigneeName: '同名' }, 'ASSIGNEE_AMBIGUOUS');
    await rejects('ipd_task_create', { ...base, assigneeName: '示例' }, 'ASSIGNEE_NOT_FOUND');
    await rejects('ipd_task_create', { ...base, assigneeName: '停用成员' }, 'ASSIGNEE_NOT_FOUND');
    await rejects('ipd_task_create', { ...base, assigneeUserId: 11 }, 'ASSIGNEE_NOT_FOUND');
    await rejects('ipd_task_create', { ...base, assigneeUserId: 8, assigneeName: '同名' }, 'ASSIGNEE_MISMATCH');
    await rejects('ipd_task_create', { ...base, assigneeUserId: null }, 'INVALID_ASSIGNEE');
    await rejects('ipd_task_create', { ...base, assigneeName: ['someone', 'example.invalid'].join('@') }, 'ZERO_PII_VIOLATION');
    expect(await model('rd_ipd_tasks').findAll()).toHaveLength(count);
    expect(await call('ipd_task_create', { ...base, assigneeUserId: 9 })).toMatchObject({ assigneeUserId: '9' });
  });

  it('ipd_task_update reassigns with project access only and survives a failed reminder', async () => {
    const { auth, call, rpc, rejects, model, send } = await fixture({
      ...people(), rd_ipd_tasks: [
        { id: 21, project_id: 'A', title: '设计', assignee_user_id: '7', assignee_name: '成员7', lock_version: 1, source_system: 'native' },
        { id: 22, project_id: 'B', title: '仿真', assignee_user_id: '7', assignee_name: '成员7', lock_version: 1, source_system: 'native' },
      ],
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    send.mockRejectedValueOnce(new Error('unavailable'));
    expect(await call('ipd_task_update', { id: 21, lockVersion: 1, assigneeName: '示例乙' }))
      .toMatchObject({ assigneeUserId: '8', lockVersion: 2 });
    await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
    // Neither an unchanged assignee nor an unrelated edit sends another reminder.
    await call('ipd_task_update', { id: 21, lockVersion: 2, assigneeUserId: 8 });
    expect(await call('ipd_task_update', { id: 21, lockVersion: 3, title: '设计复核' })).toMatchObject({ assigneeUserId: '8' });
    expect(send).toHaveBeenCalledOnce();
    await rejects('ipd_task_update', { id: 21, lockVersion: 4, assigneeName: '同名' }, 'ASSIGNEE_AMBIGUOUS');

    // Being assigned one task in B does not allow handing it to someone else.
    const forbidden = { status: 403, body: { error: { data: { code: 'PROJECT_FORBIDDEN' } } } };
    expect(await rpc('ipd_task_update', { id: 22, lockVersion: 1, assigneeUserId: 8 })).toMatchObject(forbidden);
    // An outsider gets the same answer whether or not the name exists.
    for (const assigneeName of ['示例乙', '不存在']) {
      expect(await rpc('ipd_task_create', { projectId: 'B', title: '越权', assigneeName })).toMatchObject(forbidden);
    }
    auth.mockResolvedValue(actor(9));
    expect(await rpc('ipd_task_update', { id: 21, lockVersion: 4, assigneeUserId: 9 })).toMatchObject(forbidden);
    expect((await model('rd_ipd_tasks').findAll()).map((t: Row) => t.assignee_user_id)).toEqual(['8', '7']);
    expect(send).toHaveBeenCalledOnce();
  });

  it('ipd_member_directory_list returns four safe fields and respects project access', async () => {
    const seed = people();
    const { auth, call, rpc, rejects } = await fixture({
      ...seed, rd_ipd_project_team_members: [{ project_id: 'A', user_id: '8' }, { project_id: 'B', user_id: '9' }],
    });
    const all = await call('ipd_member_directory_list', {});
    // Disabled accounts and accounts without a workbench role are left out.
    expect(all.items.map((m: Row) => m.userId).sort()).toEqual(['10', '7', '8', '9']);
    for (const item of all.items) expect(Object.keys(item).sort()).toEqual(['department', 'displayName', 'roles', 'userId']);
    expect(JSON.stringify(all)).not.toMatch(/hidden|email|phone|salary/);
    expect(await call('ipd_member_directory_list', { keyword: '例乙' })).toEqual({
      total: 1, items: [{ userId: '8', displayName: '示例乙', department: '', roles: ['rd_member'] }],
    });
    expect(await call('ipd_member_directory_list', { limit: 1 })).toMatchObject({ total: 4, items: [expect.anything()] });
    const team = await call('ipd_member_directory_list', { projectId: 'A' });
    expect(team.items.map((m: Row) => m.userId).sort()).toEqual(['7', '8']);
    const denied = await rpc('ipd_member_directory_list', { projectId: 'B' });
    expect(denied).toMatchObject({ status: 403, body: { error: { data: { code: 'PROJECT_FORBIDDEN' } } } });
    expect(denied.body).not.toHaveProperty('result');
    auth.mockResolvedValue(actor(1, 'admin'));
    await rejects('ipd_member_directory_list', { projectId: 'missing' }, 'PROJECT_NOT_FOUND');
  });

  it('ipd_requirements_list distinguishes same-title requirements by project, layer and source', async () => {
    const req = { project_id: 'A', req_layer: 'system', source: '合规标准', title: '绝缘测试' };
    const { call } = await fixture({
      rd_projects: [project('A'), project('B')],
      rd_ipd_requirements: [
        { ...req, id: 11 }, { ...req, id: 12, req_layer: 'product' },
        { ...req, id: 13, source: '客户需求' }, { ...req, id: 14, project_id: 'B' },
      ],
    });
    const filter = { projectId: 'A', source: '合规标准', reqLayer: 'system' };
    expect(await call('ipd_requirements_list', filter))
      .toMatchObject({ total: 1, items: [{ ...filter, id: 11, title: req.title }] });
  });

  it('ipd_requirement_upsert revises one description and cannot turn a stale update into an insert', async () => {
    const { call, rejects, model } = await fixture({ rd_projects: [project('A')] });
    const input = { projectId: 'A', title: '绝缘测试', description: '初版' };
    const saved = await call('ipd_requirement_upsert', input);
    expect(saved).toMatchObject({ ...input, id: expect.any(Number), lockVersion: 1 });
    const patch = { id: saved.id, lockVersion: saved.lockVersion, description: '修订版' };
    expect(await call('ipd_requirement_upsert', patch)).toMatchObject({ ...patch, lockVersion: 2 });
    await rejects('ipd_requirement_upsert', { ...patch, description: '过期描述' }, 'VERSION_CONFLICT');
    expect(await model('rd_ipd_requirements').findAll())
      .toMatchObject([{ id: saved.id, description: patch.description, lock_version: 2 }]);
  });
});

describe('Risk ledger', () => {
  it('ipd_risks_list preserves high severity when comparing monitoring and closed items', async () => {
    const risk = { project_id: 'A', risk_level: 'high', status: 'monitoring' };
    const { call } = await fixture({
      rd_projects: [project('A'), project('B')],
      rd_ipd_risks: [
        { ...risk, id: 11 }, { ...risk, id: 12, status: 'closed' },
        { ...risk, id: 13, risk_level: 'low' }, { ...risk, id: 14, project_id: 'B' },
      ],
    });
    const filter = { projectId: 'A', riskLevel: 'high' };
    expect(await call('ipd_risks_list', { ...filter, status: 'monitoring' })).toMatchObject({
      total: 1, openCount: 1, items: [{ ...filter, id: 11, status: 'monitoring' }],
    });
    expect(await call('ipd_risks_list', { ...filter, status: 'closed' })).toMatchObject({
      total: 1, openCount: 0, items: [{ ...filter, id: 12, status: 'closed' }],
    });
  });

  it('ipd_risk_upsert commits exactly one concurrent mitigation and its matching deadline', async () => {
    const { call, rpc, model } = await fixture({ rd_projects: [project('A')] });
    const saved = await call('ipd_risk_upsert', { projectId: 'A', title: '物料延期', riskLevel: 'high' });
    expect(saved).toMatchObject({ id: expect.any(Number), lockVersion: 1, projectId: 'A' });
    const plans = [
      { mitigationPlan: '增加库存', dueDate: '2027-02-01' },
      { mitigationPlan: '验证替代料', dueDate: '2027-02-15' },
    ];
    const replies = await Promise.all(plans.map(plan => rpc('ipd_risk_upsert', {
      id: saved.id, lockVersion: saved.lockVersion, ...plan,
    })));
    const results = replies.map(reply => reply.body.result);
    expect(results.map(r => r.isError).sort()).toEqual([false, true]);
    const winner = results.findIndex(r => !r.isError);
    const plan = plans[winner];
    expect(results[winner].structuredContent).toMatchObject({ id: saved.id, lockVersion: 2, ...plan });
    expect(JSON.parse(results[1 - winner].content[0].text).error.code).toBe('VERSION_CONFLICT');
    expect(await model('rd_ipd_risks').findAll()).toMatchObject([{
      id: saved.id, lock_version: 2, mitigation_plan: plan.mitigationPlan, due_date: plan.dueDate,
    }]);
  });
});

describe('Issues and reviews', () => {
  it('ipd_issues_list filters product, severity and source and masks the complainant in both outputs', async () => {
    const base = { project_id: 'A', product_code: 'P-A', severity: 'S1', source_type: 'customer_complaint' };
    const { call, rpc } = await fixture({
      rd_projects: [project('A')],
      rd_ipd_issues: [
        { ...base, id: 11, customer_alias: '甲模拟客户', owner_user_id: 'synthetic-owner' },
        { ...base, id: 12, source_type: 'software_bug' },
        { ...base, id: 13, severity: 'S2' },
        { ...base, id: 14, product_code: 'P-B' },
      ],
    });
    const filter = { productCode: 'P-A', severity: 'S1' };
    const complaint = await rpc('ipd_issues_list', { ...filter, sourceType: 'customer_complaint' });
    expect(complaint.body.result.structuredContent).toMatchObject({
      total: 1, items: [{ ...filter, id: 11, sourceType: 'customer_complaint', maskedCustomer: '甲＊＊＊' }],
    });
    expect(JSON.stringify(complaint.body)).not.toMatch(/甲模拟客户|synthetic-owner|customer_alias|ownerUserId/);
    expect(await call('ipd_issues_list', { ...filter, sourceType: 'software_bug' }))
      .toMatchObject({ total: 1, items: [{ ...filter, id: 12, sourceType: 'software_bug' }] });
  });

  it('ipd_issue_create stores reproduction steps under the returned issue ID and leaves risks untouched', async () => {
    const { call, model } = await fixture({ rd_projects: [project('A')] });
    const input = {
      projectId: 'A', title: '切换后无响应', sourceType: 'software_bug', severity: 'S2',
      reproSteps: '打开设置，切换模式，再次打开设置',
    };
    const created = await call('ipd_issue_create', input);
    expect(created).toMatchObject({ ...input, id: expect.any(Number) });
    expect(await model('rd_ipd_issues').findOne({ where: { id: created.id } })).toMatchObject({
      project_id: 'A', source_type: input.sourceType, severity: input.severity, repro_steps: input.reproSteps,
    });
    expect(await model('rd_ipd_risks').findAll()).toEqual([]);
  });

  it('ipd_issue_transition enforces the transition graph, root cause and lock on serious defects', async () => {
    const { rejects, call, model } = await fixture({
      rd_projects: [project('A')],
      rd_ipd_issues: [{
        id: 11, project_id: 'A', source_type: 'software_bug', severity: 'S1',
        status: 'verifying', lock_version: 3, root_cause: '',
      }],
    });
    const close = { id: 11, lockVersion: 3, targetStatus: 'closed' };
    await rejects('ipd_issue_transition', { ...close, targetStatus: 'triaged' }, 'INVALID_ISSUE_TRANSITION');
    await rejects('ipd_issue_transition', { ...close, rootCause: '' }, 'ROOT_CAUSE_REQUIRED');
    expect(await model('rd_ipd_issues').findAll()).toMatchObject([{ status: 'verifying', lock_version: 3 }]);
    const rootCause = '切换时未释放资源';
    expect(await call('ipd_issue_transition', { ...close, rootCause }))
      .toMatchObject({ id: 11, status: 'closed', lockVersion: 4, rootCause });
    await rejects('ipd_issue_transition', { ...close, targetStatus: 'open' }, 'VERSION_CONFLICT');
    expect(await model('rd_ipd_issues').findAll())
      .toMatchObject([{ id: 11, status: 'closed', lock_version: 4, root_cause: rootCause }]);
  });

  it('ipd_reviews_list adds stage deliverables and veto criteria without signing off a pending review', async () => {
    const node = { project_work_item_id: 'A', node_key: 'gate', node_type: 'gate', status: 'pre_review' };
    const stage = '开发';
    const { call } = await fixture({
      rd_projects: [project('A')],
      rd_workflow_nodes: [
        { ...node, stage_label: stage }, { ...node, node_key: 'other', stage_label: '计划' },
      ],
      rd_ipd_templates: [{
        template_key: 'standard', is_active: true,
        deliverables_schema_json: [
          { stage, key: 'spec', name: '设计说明', isRequired: true },
          { stage: '计划', key: 'plan', name: '计划书' },
        ],
        criteria_schema_json: [
          { stage, itemKey: 'coverage', title: '覆盖达标', isVeto: true },
          { stage: '计划', itemKey: 'budget', title: '预算检查', isVeto: true },
        ],
      }],
    });
    const filter = { projectId: 'A', stage };
    const plain = await call('ipd_reviews_list', { ...filter, includeCriteria: false });
    expect(plain).not.toHaveProperty('criteria');
    expect(plain.flows).toMatchObject({ total: 1, items: [{
      ...filter, nodeKey: 'gate', status: 'pre_review', approval: { status: 'none', decidedAt: null },
      prereview: { vetoStatus: 'pending' }, deliverables: { passed: 0 },
    }] });
    const expanded = await call('ipd_reviews_list', { ...filter, includeCriteria: true });
    expect(expanded.flows).toEqual(plain.flows);
    expect(expanded.criteria).toMatchObject({
      deliverables: [{ stage, key: 'spec', name: '设计说明', isRequired: true }],
      criteria: [{ stage, itemKey: 'coverage', title: '覆盖达标', isVeto: true }],
      vetoCriteriaCount: 1,
    });
  });
});
