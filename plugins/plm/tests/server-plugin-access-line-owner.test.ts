import { describe, expect, it, vi } from 'vitest';
import { notificationBindings } from '../../workbench-shell/src/shared/server-registry';
import { PluginRdWorkbenchServer } from '../src/server/plugin';
import { rounds } from '../src/server/ipd/formal-review-state';
import { createWiringMockApp, createWiringMockDb } from './fixtures/serverWiring';

vi.mock('@nocobase/server', () => ({
  Plugin: class {
    db: unknown;
    constructor(public app: { db: unknown }) { this.db = app.db; }
  },
}));
vi.mock('@nocobase/database', () => ({ defineCollection: (definition: unknown) => definition }));

const target = { projectId: 'NAT-17', nodeKey: 'node_1_13' };
const card = { ...target, cardKind: 'tr_review', dryRun: true, expectedLockVersion: 1 };
const start = { ...target, expectedLockVersion: 1, assignments: [{ itemKey: 'check', reviewerUserIds: ['8'] }] };

// Every request passes the middleware registered by plugin-access before the action itself.
async function fixture(roles: string[], owner: Record<string, unknown> = {}) {
  const db = createWiringMockDb();
  const app = createWiringMockApp(db);
  await new PluginRdWorkbenchServer(app as any).load();
  const send = vi.fn(async () => ({ id: 'notice', status: 'sent' as const, retryCount: 0 }));
  notificationBindings(Object.assign(app, { resourceManager: {} })).service = {
    send, dispatchDue: vi.fn(), handleApproval: vi.fn(), resolveEffectiveApprover: vi.fn(),
    resolveUserChannelIdentity: vi.fn(), upsertUserChannelIdentity: vi.fn(),
  };
  db._rolesUsers.push(...roles.map(roleName => ({ userId: '7', roleName })), { userId: '8', roleName: 'rd_member' });
  db.collection({ name: 'rolesUsers' });
  db._tables.set('rolesUsers', db._rolesUsers);
  db.collection({ name: 'users' });
  db._tables.set('users', [{ id: 7 }, { id: 8 }, { id: 9 }, { id: 10 }]);
  db._tables.set('rd_projects', [{
    id: 17, work_item_id: target.projectId, name: '样例项目', source: 'native', status: 'open',
    project_members: [{ userId: '7' }, { userId: '8' }], raw_json: owner,
  }]);
  const keys = { project_work_item_id: target.projectId, node_key: target.nodeKey };
  db._tables.set('rd_node_deliverables', [{
    ...keys, id: 4, deliverable_name: '产品开发项目任务书', artifact_kind: 'document',
    content_markdown: '任务书正文', last_verified_status: 'pass', bound_by_user_id: '6', lock_version: 1,
  }]);
  db._tables.set('rd_workflow_nodes', [{
    ...keys, id: 1, name: '任务书评审', owner_role: '产品经理', node_type: 'gate', status: 'in_progress', lock_version: 1,
  }]);
  db._tables.set('rd_prereview_checklists', [{ ...keys, id: 2, item_key: 'check', title: '自检', verdict: 'pass' }]);
  db._tables.set('rd_ai_prereview_runs', [{
    id: 3, project_id: 17, project_code: target.projectId, stage_code: target.nodeKey,
    overall_verdict: 'ready', veto_fail_count: 0, readiness_score: 100, created_at: new Date(),
  }]);
  const middlewares = app.resourcer.use.mock.calls.map(([middleware]) => middleware);
  expect(middlewares.length).toBeGreaterThan(0);
  const invoke = async (actionName: string, body: Record<string, unknown>, active = roles[0], state = {}) => {
    const ctx: any = {
      db, headers: { 'X-Role': active }, status: 200, body: undefined, set: vi.fn(),
      state: { currentUser: { id: '7', roles }, currentRole: active, currentRoles: roles, ...state },
      request: actionName === 'ipdFormalReviewGet' ? { method: 'GET', query: body } : { method: 'POST', query: {}, body },
      action: { resourceName: 'plmWorkbench', actionName, params: { values: body } },
    };
    const run = (index: number): Promise<void> => index < middlewares.length
      ? middlewares[index](ctx, () => run(index + 1))
      : app._resources.get('plmWorkbench')![actionName](ctx, async () => {});
    await run(0);
    return ctx;
  };
  const rows = (table: string) => db._tables.get(table)!;
  return { invoke, rows, send };
}

const lineOwner = { line_owner_user_id: '7' };

describe('研发总入口的产线负责人判权', () => {
  it.each(['crm_sales', 'rd_viewer', 'rd_member'])('可指派 root 和项目外 %s，只有本人能投票', async role => {
    const { invoke, rows, send } = await fixture(['rd_pmo']);
    rows('rolesUsers').push({ userId: '9', roleName: 'root' }, { userId: '10', roleName: role });
    const result = await invoke('ipdFormalReviewStart', {
      ...target, expectedLockVersion: 1, roleAssessments: [
        { roleKey: 'general_manager', reviewerIds: ['9'] },
        { roleKey: 'sales', reviewerIds: ['10'], decision: 'yes' },
      ],
    });
    expect(result).toMatchObject({ status: 201, body: { data: { status: 'pending' } } });
    expect(send).toHaveBeenCalledTimes(2);
    const session = { currentUser: { id: '10', roles: [role] }, currentRoles: [role] };
    const get = () => invoke('ipdFormalReviewGet', { roundId: result.body.data.roundId }, role, session);
    expect(await get()).toMatchObject({ status: 200, body: { data: {
      canConclude: false, presetRoleReviewers: [],
      roleAssessments: [{ mine: false }, { mine: true, decision: 'pending' }],
    } } });
    const vote = { ...target, roundNo: 1, roleKey: 'sales', decision: 'yes' };
    const submit = (payload: Record<string, unknown>) => invoke('ipdFormalReviewSubmit', payload, role, session);
    for (const payload of [{ ...vote, roleKey: 'general_manager' }, { ...vote, reviewerUserId: '9' }]) {
      expect(await submit(payload)).toMatchObject({ status: 403, body: {
        code: 'REVIEW_FORBIDDEN', message: '仅允许已授权的本人参与评审',
      } });
    }
    expect(await submit({ ...target, roundNo: 1, overallDecision: 'pass' })).toMatchObject({ status: 403 });
    expect(await submit(vote)).toMatchObject({ status: 200, body: { data: {
      roleAssessments: [{ decision: 'pending' }, { decision: 'yes' }],
    } } });
    expect(await invoke('ipdFormalReviewSubmit', { ...vote, roleKey: 'general_manager', decision: 'no' },
      'root', { currentUser: { id: '9', roles: ['root'] }, currentRoles: ['root'] })).toMatchObject({ status: 200 });
    expect(await get()).toMatchObject({ body: { data: {
      roleAssessments: [{ decision: 'no', mine: false }, { decision: 'yes', mine: true }],
    } } });
    expect(rows('rd_node_audit_logs').map(row => row.actor_user_id)).toEqual(['7', '10', '9']);
    expect(rows('rd_projects')[0].project_members).toEqual([{ userId: '7' }, { userId: '8' }]);
    rows('users').find(row => row.id === 10)!.disabled = true;
    expect(await get()).toMatchObject({ status: 403 });
    expect(await submit({ ...vote, decision: 'no' })).toMatchObject({ status: 403 });
    expect(rows('rd_node_audit_logs')).toHaveLength(3);
  });

  it('纯单角色产线负责人经总入口发卡并发起正式评审', async () => {
    const { invoke, rows, send } = await fixture(['rd_line_owner'], lineOwner);
    expect(await invoke('ipdFeishuCardSend', card)).toMatchObject({ status: 200 });
    expect(await invoke('ipdFeishuCardSend', { ...card, cardKind: 'node_assignment' })).toMatchObject({ status: 200 });
    expect(await invoke('ipdFormalReviewStart', start)).toMatchObject({ status: 201 });
    expect(rows(rounds)).toMatchObject([{ initiator_id: '7', status: 'pending' }]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['完整角色集合', {}],
    ['宿主仅回传当前角色', { currentRoles: undefined }],
    ['联合角色模式', { currentRole: '__union__' }],
  ])('激活角色停在普通角色时按账号全部角色放行：%s', async (_label, state) => {
    for (const active of ['rd_member', 'insights_reader']) {
      const { invoke } = await fixture([active, 'rd_line_owner'], lineOwner);
      const session = 'currentRoles' in state ? { currentRoles: [active] } : state;
      for (const cardKind of ['tr_review', 'node_assignment', 'delay_alert']) {
        expect(await invoke('ipdFeishuCardSend', { ...card, cardKind }, active, session)).toMatchObject({ status: 200 });
      }
      expect(await invoke('ipdFormalReviewStart', start, active, session)).toMatchObject({ status: 201 });
    }
  });

  it.each(['rd_pmo', 'rd_admin', 'admin', 'root'])('激活普通成员角色时持有 %s 仍可发卡和发起评审', async role => {
    const { invoke } = await fixture(['rd_member', role]);
    const session = { currentRoles: ['rd_member'] };
    expect(await invoke('ipdFeishuCardSend', card, 'rd_member', session)).toMatchObject({ status: 200 });
    expect(await invoke('ipdFormalReviewStart', start, 'rd_member', session)).toMatchObject({ status: 201 });
  });

  it('项目负责人放行，无关普通成员仍为 403', async () => {
    const manager = await fixture(['rd_member'], { project_manager_user_id: '7' });
    const member = await fixture(['rd_member'], { project_manager_user_id: '9', line_owner_user_id: '9' });
    for (const cardKind of ['tr_review', 'node_assignment', 'delay_alert']) {
      expect(await manager.invoke('ipdFeishuCardSend', { ...card, cardKind })).toMatchObject({ status: 200 });
      expect(await member.invoke('ipdFeishuCardSend', { ...card, cardKind })).toMatchObject({ status: 403 });
    }
    expect(await manager.invoke('ipdFormalReviewStart', start)).toMatchObject({ status: 201 });
    expect(await member.invoke('ipdFormalReviewStart', start)).toMatchObject({ status: 403 });
    expect(member.rows('rd_node_audit_logs')).toHaveLength(0);
    expect(member.rows(rounds)).toHaveLength(0);
    expect(member.send).not.toHaveBeenCalled();
  });

  it('不放宽只读切换、固定令牌、伪造角色、撤权账号和无研发角色账号', async () => {
    const { invoke, rows } = await fixture(['rd_member', 'rd_viewer', 'rd_line_owner'], lineOwner);
    const denied = async (active: string, state = {}) =>
      expect(await invoke('ipdFeishuCardSend', card, active, state)).toMatchObject({ status: 403 });
    await denied('rd_viewer');
    await denied('rd_member', { authTokenRole: 'rd_member', currentRoles: ['rd_member'] });
    await denied('rd_member', { isApiKey: true, currentRoles: ['rd_member'] });
    await denied('root');
    const grants = rows('rolesUsers');
    grants.splice(grants.findIndex(row => row.userId === '7' && row.roleName === 'rd_line_owner'), 1);
    await denied('rd_member');
    const outsider = await fixture(['insights_reader'], lineOwner);
    expect(await outsider.invoke('ipdFeishuCardSend', card)).toMatchObject({
      status: 403, body: { error: { message: '无研发工作台访问权限' } },
    });
    expect(rows('rd_node_audit_logs')).toHaveLength(0);
  });
});
