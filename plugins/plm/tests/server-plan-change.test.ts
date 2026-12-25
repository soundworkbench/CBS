import type { Database } from '@nocobase/database';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it, vi } from 'vitest';
import { notificationBindings, platformConfigRegistry } from '../../workbench-shell/src/shared/server-registry';
import { PLAN_REVIEWS } from '../src/shared/ipd/planCompletionRate';
import { createSchemaEnforcingMockDb } from './server-ipd-engine-test-helpers';
import { READONLY_REST_COLLECTION_NAMES, RESTRICTED_REST_COLLECTION_NAMES } from '../src/server/collections';
import { getStageBaseline, updateStageBaseline } from '../src/server/ipd/stage-baseline-service';
import { updateWorkflowNode } from '../src/server/ipd/workflow-node-service';
import { getRdDashboard } from '../src/server/ipd-ops/rd-dashboard-service';
import { getMcpToolByName, computeMcpCapabilitiesFromRoles, rdMcpAuditLogsCollection } from '../src/server/mcp';
import { createPlanChangeActions } from '../src/server/plan-change/actions';
import { ensurePlanChangeTables, planChangeCollection, REQUESTS } from '../src/server/plan-change/collections';
import { runPlanChangeReminders } from '../src/server/plan-change/notifications';
import { defaultRules, registerPlanChangeRules } from '../src/server/plan-change/rules';
import { getPlanChange, listPlanChanges, savePlanDraft, transitionPlanChange } from '../src/server/plan-change/service';
import { forProjectViewer, invalidateMembership } from '../src/server/project-scope';
import { PROJECT_DOWNSTREAM_REF_TABLES } from '../src/server/rd-project-archive-guard';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const actor = (userId: string) => ({ userId, role: 'rd_pmo', roles: ['rd_pmo'] });
const author = actor('7');
const projectId = 'TEST-A';
const proposal = {
  projectId, expectedLockVersion: 1, reason: '延期验证',
  versions: [{ nodeKey: 'node_4_17', plannedEnd: '2027-03-10' }, { nodeKey: 'node_6_15', plannedEnd: '2027-05-01' }],
  impact: { amountCny: 50000, cumulativeDeviationPct: 10 },
  checklist: { cause: '测试复核', impact: '发布延期', correction: '追加复测', correctionDue: '2027-03-05' },
};
const dates = ['2027-01-01', '2027-01-20', '2027-02-12', '2027-03-03', '2027-03-31', '2027-04-11'];

async function setup(company = false) {
  const mock = createSchemaEnforcingMockDb();
  const db = mock as unknown as Database;
  db.collection(planChangeCollection);
  db.collection(rdMcpAuditLogsCollection);
  const model = (name: string) => db.getCollection(name)!.model;
  await model('rd_projects').create({
    work_item_id: projectId, name: '测试项目', source: 'native', is_key_project: company,
    project_members: [{ userId: '7' }], raw_json: { line_owner_user_id: '8' },
  });
  for (const [i, node] of PLAN_REVIEWS.entries()) {
    await model('rd_workflow_nodes').create({
      project_work_item_id: projectId, node_key: node.nodeKey, source: 'native', stage_key: node.stageKey,
      planned_end: dates[i], actual_end: i < 2 ? dates[i] : null, status: i < 2 ? 'done' : 'not_started',
      owner_role: 'PMO', name: node.label,
    });
  }
  await model('rolesUsers').create({ roleName: 'rd_pmo', userId: '9' });
  const member = (role_key: string, user_id: string) => model('rd_ipd_project_team_members')
    .create({ project_id: projectId, role_key, user_id, display_name: '示例审批人' });
  const app = { resourceManager: {} };
  const send = vi.fn().mockResolvedValue({ status: 'sent' });
  Object.assign(notificationBindings(app), { service: { send } });
  async function submit(input = proposal) {
    const draft = await savePlanDraft(db, input, author);
    const key = { projectId, requestNo: draft.requestNo, expectedLockVersion: draft.lockVersion };
    const pending = await transitionPlanChange(db, 'submit', key, author, app);
    return { pending, key: { ...key, expectedLockVersion: pending.lockVersion } };
  }
  const call = async (name: string, args: Record<string, unknown>, role = 'rd_pmo') => {
    const roles = [role];
    const result = await getMcpToolByName(name)!.execute(db, args, {
      ...computeMcpCapabilitiesFromRoles(roles, true), roles, keyId: 'fixture', keyPrefix: '', keyName: 'fixture',
      userId: '7', numericUserId: 7, displayName: '测试成员',
    }, new AbortController().signal);
    return result.data as Record<string, unknown>;
  };
  return { db, model, member, submit, app, send, call };
}

describe('计划变更', () => {
  it('平台配置只接受严格角色链，注销时移除定义', async () => {
    const { db } = await setup();
    const unregister = registerPlanChangeRules(db);
    const registry = platformConfigRegistry(db);
    const config = registry.get('plm', 'plan_change_rules')!;
    expect(config.editableRoles).toEqual(['root', 'admin', 'rd_admin', 'rd_builder', 'rd_pmo']);
    expect(config.defaultValue).toEqual(defaultRules);
    for (const patch of [{ userName: 'fixture' }, { phone: 'fixture' }, { departmentChain: [{ userId: '8' }] },
      { companyChain: ['pmo'] }, { completionFactor: 1.1 }, { specialApproval: { ...defaultRules.specialApproval, userId: 1 } }]) {
      expect(config.validate({ ...defaultRules, ...patch })).toBe(false);
    }
    unregister();
    expect(registry.get('plm', 'plan_change_rules')).toBeUndefined();
  });

  it('重复执行迁移保持时间默认值和每项目唯一待审，隔离原生 REST 并保护归档', async () => {
    expect(RESTRICTED_REST_COLLECTION_NAMES).toContain(REQUESTS);
    expect(READONLY_REST_COLLECTION_NAMES).not.toContain(REQUESTS);
    expect(PROJECT_DOWNSTREAM_REF_TABLES).toContainEqual({ table: REQUESTS, idCols: [], codeCols: ['project_id'] });
    const pg = new PGlite();
    try {
      const db = { sequelize: { query: (sql: string) => pg.exec(sql) } } as unknown as Database;
      await ensurePlanChangeTables(db);
      await pg.exec('ALTER TABLE rd_plan_change_requests ALTER COLUMN created_at DROP DEFAULT, ALTER COLUMN updated_at DROP DEFAULT');
      await ensurePlanChangeTables(db);
      const insert = (no: string, status: string) => pg.query(`INSERT INTO rd_plan_change_requests
        (request_no,project_id,project_grade,status,reason,versions_json,impact_json,checklist_json,rule_version,
         rule_snapshot_json,base_project_lock_version,applicant_user_id)
        VALUES ($1,'A','department',$2,'test','[]','{}','{}',0,'{}',1,'7') RETURNING created_at,updated_at`, [no, status]);
      expect((await insert('a', 'pending')).rows[0]).toMatchObject({ created_at: expect.any(Date), updated_at: expect.any(Date) });
      await expect(insert('b', 'pending')).rejects.toMatchObject({ code: '23505' });
      await insert('b', 'draft');
      await expect(insert('a', 'draft')).rejects.toMatchObject({ code: '23505' });
    } finally { await pg.close(); }
  });

  it('团队缺省采用产线及 PMO，最终批准批量落地，审批时判定研发评审并只升一次项目版本', async () => {
    const { db, model, submit, app, send, call, member } = await setup();
    send.mockRejectedValueOnce(new Error('offline'));
    const { pending, key } = await submit();
    expect(pending).toMatchObject({ status: 'pending', isSpecialApproval: false, impact: { delayPct: 20 },
      approvalSteps: [{ userId: '8' }, { userId: '9' }] });
    await expect(submit()).rejects.toMatchObject({ status: 409 });
    for (const id of ['7', '9']) {
      await expect(transitionPlanChange(db, 'decide', { ...key, decision: 'approve' }, actor(id))).rejects.toMatchObject({ status: 403 });
    }
    const first = await transitionPlanChange(db, 'decide', { ...key, decision: 'approve' }, actor('8'), app);
    expect(first.status).toBe('pending');
    expect((await getStageBaseline(db, projectId)).changes).toHaveLength(0);
    await model('rd_ipd_formal_review_rounds').create({
      project_id: projectId, node_key: 'node_3_22', status: 'passed', closed_at: dates[2], round_no: 1,
    });
    await expect(transitionPlanChange(db, 'decide', { ...key, decision: 'approve' }, actor('9'))).rejects.toMatchObject({ status: 409 });
    const approved = await transitionPlanChange(db, 'decide',
      { ...key, decision: 'approve', expectedLockVersion: 3 }, actor('9'), app);
    expect(approved).toMatchObject({ status: 'approved', isPostDevReview: true });
    expect(send.mock.calls.map(([msg]) => msg.recipientUserId)).toEqual(['8', '9', '7']);
    const plan = await getStageBaseline(db, projectId, Date.parse('2027-02-15'));
    expect(plan).toMatchObject({ lockVersion: 2, planCompletionSummary: { changeCount: 1, changeFactor: 0.9, baseRate: 100, rate: 90 } });
    expect(plan.changes).toHaveLength(2);
    for (const change of plan.changes) expect(change).toMatchObject({ approved: true, after: { requestNo: key.requestNo } });
    for (const v of proposal.versions) {
      const row = await model('rd_workflow_nodes').findOne({ where: { node_key: v.nodeKey } });
      expect(row).toMatchObject({ planned_end: v.plannedEnd, lock_version: 2, local_edited_fields: ['planned_end'] });
    }
    const dashboard = await getRdDashboard(db, { module: 'overview' }, author, Date.parse('2027-02-15'));
    expect(dashboard.overview?.planCompletion.lowestProjects[0]).toMatchObject({ changeCount: 1, rate: 90, baseRate: 100 });
    expect(await call('ipd_project_detail', { projectId })).toMatchObject({ project: { planCompletionSummary: { changeCount: 1 } } });
    const second = { ...proposal, expectedLockVersion: 2, versions: [{ nodeKey: 'node_6_15', plannedEnd: '2027-05-02' }] };
    await expect(submit(second)).rejects.toThrow('上轮复盘');
    await member('general_manager', '10');
    const next = await submit({ ...second, checklist: { ...second.checklist, ...{ retrospective: '已复盘' } } });
    expect(next.pending).toMatchObject({ isSpecialApproval: true, impact: { delayPct: 21 } });
  });

  it.each([true, false])('公司级 %s 严格超过金额或累计偏差时标记一次总经理特批，同人合并，禁止自审', async company => {
    const { db, member, submit, model } = await setup(company);
    const input = { ...proposal, impact: company ? { ...proposal.impact, amountCny: 50001 }
      : { ...proposal.impact, cumulativeDeviationPct: 10.01 } };
    await expect(submit(input)).rejects.toMatchObject({ status: 422 });
    await member('general_manager', '7');
    await expect(submit(input)).rejects.toThrow('自审');
    await member('general_manager', '10');
    await member('pmo', '8');
    const { pending, key } = await submit(input);
    expect(pending.approvalSteps).toEqual([
      { roleKeys: ['product_line_owner', 'pmo'], userId: '8', special: false },
      { roleKeys: ['general_manager'], userId: '10', special: true },
    ]);
    const rejected = await transitionPlanChange(db, 'decide', { ...key, decision: 'reject' }, actor('8'));
    expect(rejected.status).toBe('rejected');
    await expect(transitionPlanChange(db, 'withdraw', { ...key, expectedLockVersion: 3 }, author)).rejects.toMatchObject({ status: 409 });
    expect(await model('rd_node_audit_logs').count({ where: { action: 'stage_baseline_updated' } })).toBe(0);
  });

  it('平台假日和调休影响纠偏期限，规则快照可禁用合并，撤回仅限申请人', async () => {
    const { db, member, submit } = await setup();
    await member('pmo', '8');
    const calendar = { utcOffsetMinutes: 480, holidays: ['2027-03-08'], workdays: [] as string[] };
    db.sequelize.query = async (_, opts) => [[{ version: 4, payload: (opts?.bind as string[])?.[1] === 'work_calendar'
      ? calendar : { ...defaultRules, dedupeSameApprover: false } }]];
    await expect(submit()).rejects.toThrow('工作日不足');
    calendar.workdays.push('2027-03-06');
    const { pending, key } = await submit();
    expect(pending.ruleVersion).toBe(4);
    expect(pending.approvalSteps).toHaveLength(2);
    await expect(transitionPlanChange(db, 'withdraw', key, actor('8'))).rejects.toMatchObject({ status: 403 });
    expect((await transitionPlanChange(db, 'withdraw', key, author)).status).toBe('withdrawn');
  });

  it('项目冲突或审计失败时整批回滚', async () => {
    const { db, member, submit, model } = await setup();
    await member('pmo', '8');
    const { key } = await submit();
    const decide = () => transitionPlanChange(db, 'decide', { ...key, decision: 'approve' }, actor('8'));
    vi.spyOn(model('rd_node_audit_logs'), 'create').mockRejectedValueOnce(new Error('audit unavailable'));
    await expect(decide()).rejects.toThrow('audit unavailable');
    expect((await getStageBaseline(db, projectId)).lockVersion).toBe(1);
    expect(await model('rd_workflow_nodes').findOne({ where: { node_key: 'node_4_17' } })).toMatchObject({ planned_end: dates[3] });
    await model('rd_projects').update({ lock_version: 2 }, { where: { work_item_id: projectId } });
    await expect(decide()).rejects.toMatchObject({ status: 409 });
    expect((await getPlanChange(db, { projectId, requestNo: key.requestNo })).status).toBe('pending');
  });

  it('48 小时仅催当前审批人，身份委托不扩展到 API 或 MCP', async () => {
    const { db, member, submit, app, model, send } = await setup(true);
    await member('general_manager', '10');
    await member('pmo', '8');
    const { key, pending } = await submit();
    const due = Number(pending.updatedAt) + 48 * 3600000;
    await runPlanChangeReminders(db, app, due - 1000);
    expect(send).toHaveBeenCalledTimes(1);
    await runPlanChangeReminders(db, app, due);
    await runPlanChangeReminders(db, app, due + 1000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0]).toMatchObject({ eventType: 'reminder', recipientUserId: '8', channel: 'feishu' });
    await transitionPlanChange(db, 'decide', { ...key, decision: 'approve' }, actor('8'));
    await model('rolesUsers').create({ userId: '10', roleName: 'rd_viewer' });
    const scoped = forProjectViewer(db, { userId: '10', roles: ['rd_viewer'] });
    const action = createPlanChangeActions(scoped).ipdPlanChangeDecide;
    async function decide(extra = {}) {
      const ctx: any = { db: scoped, request: { method: 'POST', body: { ...key, expectedLockVersion: 3, decision: 'approve' } },
        state: { currentUser: { id: '10' }, ...extra } };
      await action(ctx, async () => {});
      return ctx;
    }
    for (const extra of [{ isApiKey: true }, { sourceChannel: 'mcp' }, { authTokenRole: 'admin' }]) {
      expect((await decide(extra)).status).toBe(403);
    }
    expect((await decide()).body.data.status).toBe('approved');
    expect((await listPlanChanges(scoped, { projectId })).total).toBe(1);
    await model('rd_ipd_project_team_members').update({ user_id: '11' }, { where: { project_id: projectId, role_key: 'general_manager' } });
    invalidateMembership();
    await expect(listPlanChanges(scoped, { projectId })).rejects.toMatchObject({ status: 403 });
  });

  it('基线、节点和 MCP 禁止直接延期，首次排期、提前、实际日期允许', async () => {
    const { db, call, model } = await setup();
    const edit = { projectId, expectedLockVersion: 1, plannedEnd: '2027-05-01' };
    const node = { ...edit, nodeKey: 'node_6_15' };
    const required = { status: 409, code: 'PLAN_CHANGE_APPROVAL_REQUIRED' };
    await expect(updateStageBaseline(db, { ...edit, stageKey: 'release', approved: true, reason: '延期' }, author)).rejects.toMatchObject(required);
    await expect(updateWorkflowNode(db, node, author)).rejects.toMatchObject(required);
    await expect(call('ipd_node_update', node)).rejects.toMatchObject(required);
    await updateWorkflowNode(db, { ...node, plannedEnd: '2027-04-10' }, author);
    await updateStageBaseline(db, { projectId, stageKey: 'release', expectedLockVersion: 1, actualEnd: dates[5], reason: '补录' }, author);
    await model('rd_workflow_nodes').update({ planned_end: null }, { where: { node_key: 'node_5_24' } });
    await updateWorkflowNode(db, { ...node, nodeKey: 'node_5_24' }, author);
  });

  it('MCP 只可新建草稿，读写按项目隔离，修改核对申请版本与申请人', async () => {
    const { db, call, model } = await setup();
    const created = await call('ipd_plan_change_draft_create', proposal);
    expect(created).toMatchObject({ status: 'draft', lockVersion: 1 });
    const key = { projectId, requestNo: created.requestNo };
    expect(await call('ipd_plan_changes_list', { projectId, status: 'draft' })).toMatchObject({ total: 1 });
    expect(await call('ipd_plan_change_detail', key)).toMatchObject(key);
    await expect(call('ipd_plan_change_detail', { ...key, projectId: 'OTHER' }, 'rd_member')).rejects.toMatchObject({ status: 403 });
    await expect(call('ipd_plan_change_draft_create', { ...proposal, status: 'pending' })).rejects.toMatchObject({ status: 400 });
    await expect(call('ipd_plan_change_draft_create', proposal, 'rd_viewer')).rejects.toMatchObject({ status: 403 });
    expect(await model('rd_mcp_audit_logs').count()).toBe(1);
    await expect(savePlanDraft(db, { ...proposal, ...key }, actor('8'))).rejects.toMatchObject({ status: 403 });
    expect(await savePlanDraft(db, { ...proposal, ...key }, author)).toMatchObject({ lockVersion: 2 });
    await expect(savePlanDraft(db, { ...proposal, ...key }, author)).rejects.toMatchObject({ status: 409 });
  });
});
