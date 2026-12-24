import type { ActionContext } from '@nocobase/server';
import { describe, expect, it, vi } from 'vitest';
import { notificationBindings } from '../../workbench-shell/src/shared/server-registry';
import { getActorFromContext } from '../src/server/auth-helpers';
import { PluginRdWorkbenchServer } from '../src/server/plugin';
import { rounds, signatures } from '../src/server/ipd/formal-review-state';
import { createWiringMockApp, createWiringMockDb } from './fixtures/serverWiring';

vi.mock('@nocobase/server', () => ({
  Plugin: class {
    db: unknown;
    constructor(public app: { db: unknown }) { this.db = app.db; }
  },
}));
vi.mock('@nocobase/database', () => ({ defineCollection: (definition: unknown) => definition }));

const reader = 'insights_reader';
const target = { projectId: 'NAT-17', nodeKey: 'node_1_13' };
const toggle = { ...target, itemKey: 'check', isChecked: true, expectedLockVersion: 1 };
const update = { ...target, note: '已核对', expectedLockVersion: 2 };
const start = { ...target, expectedLockVersion: 3, assignments: [{ itemKey: 'check', reviewerUserIds: ['8'] }] };

async function fixture(role: string) {
  const db = createWiringMockDb();
  const app = createWiringMockApp(db);
  const plugin = new PluginRdWorkbenchServer(app as any);
  await plugin.load();
  const evaluate = vi.fn(() => ({ passed: true, violatedRules: [], proofHash: 'test' }));
  plugin.registerPolicyGate(evaluate);
  const send = vi.fn(async () => ({ id: 'notice', status: 'sent' as const, retryCount: 0 }));
  notificationBindings(Object.assign(app, { resourceManager: {} })).service = {
    send, dispatchDue: vi.fn(), handleApproval: vi.fn(), resolveEffectiveApprover: vi.fn(),
    resolveUserChannelIdentity: vi.fn(), upsertUserChannelIdentity: vi.fn(),
  };
  const currentRoles = [reader, role];
  db._rolesUsers.push(...currentRoles.map(roleName => ({ userId: '7', roleName })),
    { userId: '8', roleName: 'rd_member' });
  db.collection({ name: 'rolesUsers' });
  db._tables.set('rolesUsers', db._rolesUsers);
  db.collection({ name: 'users' });
  db._tables.set('users', [{ id: 7 }, { id: 8 }]);
  db._tables.set('rd_projects', [{
    id: 17, work_item_id: target.projectId, source: 'native', status: 'open',
    project_members: [{ userId: '7' }, { userId: '8' }],
  }]);
  const keys = { project_work_item_id: target.projectId, node_key: target.nodeKey };
  db._tables.set('rd_node_deliverables', [{
    ...keys, id: 4, deliverable_name: '产品开发项目任务书', artifact_kind: 'document',
    last_verified_status: 'pass', bound_by_user_id: '6', lock_version: 1,
  }]);
  db._tables.set('rd_workflow_nodes', [{
    ...keys, id: 1, owner_role: '产品经理', node_type: 'gate', status: 'in_progress', lock_version: 1,
  }]);
  db._tables.set('rd_prereview_checklists', [{ ...keys, id: 2, item_key: 'check', title: '自检' }]);
  db._tables.set('rd_ai_prereview_runs', [{
    id: 3, project_id: 17, project_code: target.projectId, stage_code: target.nodeKey,
    overall_verdict: 'ready', veto_fail_count: 0, readiness_score: 100, created_at: new Date(),
  }]);
  const rows = (table: string) => db._tables.get(table)!;
  const invoke = async (name: string, body: Record<string, unknown>, state = {}, header = reader) => {
    const ctx = {
      db, headers: { 'X-Role': header }, status: 200, body: undefined, set: vi.fn(),
      state: { currentUser: { id: '7', roles: currentRoles }, currentRole: reader, currentRoles, ...state },
      request: { method: 'POST', query: {}, body }, action: { actionName: name, params: { values: body } },
    };
    await app._resources.get('plmWorkbench')![name](ctx, async () => {});
    return ctx;
  };
  return { invoke, rows, send, evaluate, currentRoles };
}

describe('IPD 多角色工作台会话', () => {
  it.each(['rd_line_owner', 'rd_member', 'rd_pmo', 'rd_admin', 'admin', 'root'])(
    '默认角色为只读时按已验真的 %s 更新自检和节点并发起评审', async role => {
      const { invoke, rows, send, evaluate, currentRoles } = await fixture(role);
      if (role === 'rd_line_owner') rows('rd_projects')[0].raw_json = { line_owner_user_id: '7' };
      if (role === 'rd_member') rows('rd_projects')[0].raw_json = { project_manager_user_id: '7' };
      expect(await invoke('ipdPreReviewToggle', toggle)).toMatchObject({ status: 200, body: { data: { nodeLockVersion: 2 } } });
      expect(await invoke('ipdNodeUpdate', update)).toMatchObject({ status: 200, body: { data: { node: { lockVersion: 3 } } } });
      expect(await invoke('ipdFormalReviewStart', start)).toMatchObject({ status: 201, body: { data: { nodeLockVersion: 4 } } });
      expect(evaluate).toHaveBeenCalledWith(expect.objectContaining({ actor: { id: '7', roles: currentRoles } }));
      expect(rows('rd_node_audit_logs').map(row => row.actor_role)).toEqual(Array(3).fill(role === 'rd_pmo' ? 'PMO' : role));
      expect(rows(rounds)).toMatchObject([{ initiator_id: '7', status: 'pending' }]);
      expect(rows(signatures)).toMatchObject([{ reviewer_id: '8' }]);
      expect(send).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['rd_member', 'rd_line_owner'])('仅有项目成员关系的 %s 无权发起评审', async role => {
    const { invoke, rows, send } = await fixture(role);
    expect(await invoke('ipdFormalReviewStart', { ...start, expectedLockVersion: 1 })).toMatchObject({
      status: 403, body: { code: 'REVIEW_FORBIDDEN' },
    });
    expect(rows(rounds)).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('只读多角色在写操作前被拒绝', async () => {
    const { invoke, rows, send, evaluate } = await fixture('rd_viewer');
    for (const [name, body] of Object.entries({ ipdPreReviewToggle: toggle, ipdNodeUpdate: update, ipdFormalReviewStart: start })) {
      expect(await invoke(name, { ...body, expectedLockVersion: 1 })).toMatchObject({
        status: 403, body: { code: 'FORBIDDEN_WRITE_ROLE' },
      });
    }
    expect(rows('rd_workflow_nodes')[0].lock_version).toBe(1);
    expect(rows('rd_node_audit_logs')).toHaveLength(0);
    expect(rows(rounds)).toHaveLength(0);
    expect(evaluate).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('不放宽令牌、伪造头、未激活角色、其他动作和撤权后的校验', async () => {
    const { invoke, rows } = await fixture('rd_member');
    expect((await invoke('ipdPreReviewToggle', toggle, { authTokenRole: reader })).status).toBe(403);
    expect((await invoke('ipdPreReviewToggle', toggle, {}, 'root')).status).toBe(403);
    expect((await invoke('ipdPreReviewToggle', toggle, { currentRoles: [reader] })).status).toBe(403);
    expect((await invoke('ipdProjectCreate', {})).status).toBe(403);
    expect((await invoke('ipdTrDecide', { ...target, decision: 'approve', expectedLockVersion: 1 })))
      .toMatchObject({ status: 403, body: { code: 'APPROVER_ROLE_FORBIDDEN' } });
    rows('rolesUsers').splice(rows('rolesUsers').findIndex(r => r.userId === '7' && r.roleName === 'rd_member'), 1);
    expect((await invoke('ipdPreReviewToggle', toggle)).status).toBe(403);
    expect(rows('rd_node_audit_logs')).toHaveLength(0);
  });

  it('默认角色不影响已验真的项目范围，成员不能操作其他项目', async () => {
    const { invoke, rows } = await fixture('rd_member');
    rows('rd_projects')[0].project_members = [{ userId: '8' }];
    expect(await invoke('ipdPreReviewToggle', toggle)).toMatchObject({
      status: 403, body: { code: 'PROJECT_FORBIDDEN' },
    });
    expect(rows('rd_node_audit_logs')).toHaveLength(0);
  });

  it('单角色用户快照不遮蔽已激活且数据库仍授权的角色', async () => {
    const { invoke } = await fixture('rd_member');
    expect(await invoke('ipdPreReviewToggle', toggle, { currentUser: { id: '7', roles: [reader] } }))
      .toMatchObject({ status: 200, body: { data: { nodeLockVersion: 2 } } });
  });

  it('提取去重后的角色集合，按研发权限选择主角色', () => {
    const ctx: ActionContext = {
      db: createWiringMockDb() as unknown as ActionContext['db'],
      headers: {}, status: 200, body: undefined,
      action: { actionName: 'ipdPreReviewToggle', params: {} },
      request: { method: 'POST', query: {}, headers: {} },
      state: {
        currentUser: { id: '7' }, currentRole: reader,
        currentRoles: [reader, { name: 'rd_member' }, { roleName: 'rd_admin' }, 'rd_member'],
      },
    };
    expect(getActorFromContext(ctx)).toMatchObject({ role: 'rd_admin', roles: [reader, 'rd_member', 'rd_admin'] });
  });
});
