import { defaultRules } from '../src/server/plan-change/rules';
import type { Database } from '@nocobase/database';
import { afterEach, describe, expect, it, vi } from 'vitest';
import bundled from '../src/server/data/dev-meegle-snapshot.json';
import { createIpdProjectActions } from '../src/server/ipd-project-actions';
import { loadIpdProjectDetail } from '../src/server/ipd/ipd-project-queries';
import { getStageBaseline, updateStageBaseline } from '../src/server/ipd/stage-baseline-service';
import { computeMcpCapabilitiesFromRoles, getMcpToolByName } from '../src/server/mcp';
import { forProjectViewer } from '../src/server/project-scope';
import { buildSnapshotFromDb } from '../src/server/project-snapshot';
import { detailStageSummaries } from '../src/client/components/projectDetailModel';
import { PLAN_REVIEWS } from '../src/shared/ipd/planCompletionRate';
import { createSchemaEnforcingMockDb } from './server-ipd-engine-test-helpers';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const now = Date.parse('2026-10-20T16:00:00Z');
const actor = { userId: '7', role: 'rd_pmo' };
const edit = {
  projectId: 'A', stageKey: 'concept', plannedEnd: '2026-10-24', reason: '调整评审排期',
  expectedLockVersion: 1, approved: false,
};
const dates = ['2026-10-01', '2026-10-11', '2026-11-15', '2026-12-10', '2027-01-02', '2027-02-02'];

async function setup() {
  const mock = createSchemaEnforcingMockDb();
  // Exercise direct edits on non-controlled stages. Controlled delays have separate rejection tests.
  const query = mock.sequelize.query.bind(mock.sequelize);
  mock.sequelize.query = async sql => sql.includes('wb_platform_configs')
    ? [[{ version: 1, payload: { ...defaultRules, controlledReviews: ['node_3_22'] } }], {}] : query(sql);
  const model = (name: string) => mock.getCollection(name).model;
  for (const id of ['A', 'B']) {
    await model('rd_projects').create({
      work_item_id: id, name: '项目' + id, template_name: '产品开发流程', is_key_project: id === 'A',
      source: 'meegle', data_source: 'live', stage: '概念', status: 'open', project_members: [{ userId: id === 'A' ? '7' : '8' }],
    });
    for (const [i, review] of PLAN_REVIEWS.entries()) {
      await model('rd_workflow_nodes').create({
        project_work_item_id: id, node_key: review.nodeKey, stage_key: review.stageKey, source: 'meegle',
        name: i === 2 ? '研发立项（计划决策评审）' : review.label, planned_end: dates[i],
        status: i === 0 ? 'finished' : 'doing', actual_end: i === 0 ? '2026-10-03' : null,
      });
    }
  }
  return { db: mock as unknown as Database, model, mock };
}

afterEach(() => { vi.restoreAllMocks(); });

describe('项目阶段基线', () => {
  it('公司级未批改期留痕，实际完成日独立维护且不代替评审结论', async () => {
    const { db, model, mock } = await setup();
    const saved = await updateStageBaseline(db, edit, actor, now);
    expect(saved).toMatchObject({
      lockVersion: 2, projectGradeLabel: '公司级', planCompletionRate: 100, warningLevel: 'none',
      change: {
        actorUserId: actor.userId, actorRole: actor.role, reason: edit.reason, approved: false, unapprovedChangeAnomaly: true,
        before: { plannedEnd: dates[1], actualEnd: null, score: 50, planCompletionRate: 50 },
        after: { plannedEnd: edit.plannedEnd, actualEnd: null, score: 100, planCompletionRate: 100 },
      },
    });
    expect(mock._locksAcquired).toContainEqual({ table: 'rd_projects', where: { work_item_id: 'A' } });
    await updateStageBaseline(db, {
      projectId: 'A', stageKey: 'concept', actualEnd: '2026-10-15', reason: '补录实际日期', expectedLockVersion: 2,
    }, actor, now);
    await model('rd_workflow_nodes').update({ planned_end: '2026-10-12' },
      { where: { project_work_item_id: 'A', node_key: 'node_2_17' } });
    const result = await getStageBaseline(db, 'A', now);
    expect(result.changes).toHaveLength(2);
    expect(result.changes[0].unapprovedChangeAnomaly).toBe(false);
    expect(result.stageBaselines).toHaveLength(6);
    expect(result.stageBaselines[1]).toMatchObject({ plannedEnd: edit.plannedEnd, actualEnd: '2026-10-15' });
    expect(result.planCompletionSummary.items[0]).toMatchObject({ isPlaceholder: true, passed: false });
    expect(result.planCompletionSummary.anomalies.join()).toContain('未经审批');
    expect(result.planCompletionSummary.items[1].base).toBe(edit.plannedEnd);
    const other = await getStageBaseline(db, 'B', now);
    expect(other).toMatchObject({ changes: [], projectGradeLabel: '部门级', planCompletionRate: 50, warningLevel: 'level1' });
  });

  it('已审批或部门级改期无公司级异常，显式清空与省略字段分开处理', async () => {
    const { db } = await setup();
    const approved = await updateStageBaseline(db, { ...edit, approved: true }, actor, now);
    const department = await updateStageBaseline(db, { ...edit, projectId: 'B' }, actor, now);
    for (const result of [approved, department]) {
      expect(result.planCompletionSummary.unapprovedChangeAnomaly).toBe(false);
    }
    await updateStageBaseline(db, { ...edit, expectedLockVersion: 2, plannedEnd: null, approved: true }, actor, now);
    const cleared = await getStageBaseline(db, 'A', now);
    expect(cleared.stageBaselines[1].plannedEnd).toBeNull();
    expect(cleared.planCompletionRate).toBeNull();
  });

  it('流程尚未生成时仍可维护阶段基线，清单不将缺失节点当作裁剪或占位', async () => {
    const { db, model } = await setup();
    await model('rd_projects').create({ work_item_id: 'C', name: '待排期', source: 'native' });
    await updateStageBaseline(db, { ...edit, projectId: 'C' }, actor, now);
    const list = await buildSnapshotFromDb(db, now, 'projects');
    const project = list.projects.find(p => p.id === 'C')!;
    expect(project.stageBaselines?.[1].plannedEnd).toBe(edit.plannedEnd);
    expect(project.planCompletionSummary).toMatchObject({ totalCount: 5, scoredCount: 0, placeholderCount: 0, rate: null });
    expect(project.planCompletionSummary?.anomalies.join()).toContain('节点缺失');
  });

  it('存量项目版本为空时读写均按 1 处理，保存后正常递增', async () => {
    const { db, model } = await setup();
    await model('rd_projects').update({ lock_version: null }, { where: { work_item_id: 'A' } });
    expect((await getStageBaseline(db, 'A', now)).lockVersion).toBe(1);
    await expect(updateStageBaseline(db, { ...edit, expectedLockVersion: 2 }, actor, now))
      .rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    expect((await updateStageBaseline(db, edit, actor, now)).lockVersion).toBe(2);
    await expect(updateStageBaseline(db, edit, actor, now)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    expect((await getStageBaseline(db, 'A', now)).lockVersion).toBe(2);
  });

  it('单条审计日期异常时沿用上一条有效基线并提示，不影响清单其他项目', async () => {
    const { db, model } = await setup();
    await updateStageBaseline(db, edit, actor, now);
    for (const overrides of [{ plannedEnd: '2026-02-30' }, undefined]) {
      await model('rd_node_audit_logs').create({
        project_work_item_id: 'A', node_key: 'node_2_17', action: 'stage_baseline_updated', after_json: { overrides },
      });
    }
    const { projects } = await buildSnapshotFromDb(db, now, 'projects');
    expect(projects.map(project => project.planCompletionRate)).toEqual([100, 50]);
    expect(projects[0].stageBaselines?.[1].plannedEnd).toBe(edit.plannedEnd);
    const reported = projects.map(project => project.planCompletionSummary!.anomalies
      .filter(text => text.includes('变更记录无效')).length);
    expect(reported).toEqual([1, 0]);
  });

  it('清单仅为可能含正式评审或需推算发布日的项目查询节点', async () => {
    const { db, model } = await setup();
    const legacy = { source: 'native', data_source: 'native', template_key: 'pdp_demo_v1' };
    const projects = model('rd_projects');
    await projects.create({ work_item_id: 'dated', ...legacy, planned_release_date: '2027-01-01' });
    await projects.create({ work_item_id: 'undated', ...legacy });
    await projects.create({ work_item_id: 'flow', ...legacy, planned_release_date: '2027-01-01',
      template_key: 'ipd_product_dev_flow_20260923' });
    await projects.create({ work_item_id: 'seed', source: 'meegle', data_source: 'seed' });
    await projects.create({ work_item_id: 'seed-flow', source: 'meegle', data_source: 'seed',
      template_key: 'ipd_product_dev_flow_20260923' });
    // 随包示例流程不含正式评审节点，跳过查询不会漏算完成率。
    const keys = Object.values(bundled.workflows).flatMap(flow => flow.nodes.map(node => node.k));
    expect(keys.filter(key => PLAN_REVIEWS.some(review => review.nodeKey === key))).toEqual([]);
    await model('rd_workflow_nodes').create({
      project_work_item_id: 'dated', node_key: 'gate_charter', planned_start: dates[0],
    });
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const read = vi.spyOn(model('rd_workflow_nodes'), 'findAll');
    const list = await buildSnapshotFromDb(db, now, 'projects');
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0][0]).toMatchObject({
      where: { project_work_item_id: ['A', 'B', 'undated', 'flow', 'seed-flow'] },
    });
    const detail = await loadIpdProjectDetail(db, 'dated');
    expect(list.projects.find(project => project.id === 'dated')?.planCompletionSummary)
      .toEqual(detail.project.planCompletionSummary);
  });

  it('最新正式轮次优先，按北京时间通过日计算，退回不沿用旧通过日', async () => {
    const { db, model } = await setup();
    const rounds = model('rd_ipd_formal_review_rounds');
    const key = { project_id: 'A', node_key: 'node_2_17' };
    await rounds.create({ ...key, status: 'passed', round_no: 1, closed_at: new Date('2026-10-14T16:00:00Z') });
    const passed = await getStageBaseline(db, 'A', now);
    expect(passed.planCompletionSummary.items[0]).toMatchObject({ passed: true, end: '2026-10-15' });
    expect(passed.planCompletionSummary.scoredCount).toBe(2);
    await rounds.create({ ...key, status: 'returned', round_no: 2, closed_at: new Date(now) });
    await model('rd_workflow_nodes').update({ status: 'done', actual_end: dates[1] },
      { where: { project_work_item_id: 'A', node_key: key.node_key } });
    expect((await getStageBaseline(db, 'A', now)).planCompletionSummary.items[0])
      .toMatchObject({ passed: false, isCurrent: true, end: '2026-10-21', score: 50 });
  });

  it('清单、完整快照、详情、只读 MCP 取相同基线，限定到可见项目', async () => {
    const { db, model } = await setup();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    await model('rd_workflow_nodes').create({
      project_work_item_id: 'A', node_key: 'synced', code: '5.21', source: 'meegle', raw_json: { k: 'synced' },
    });
    await updateStageBaseline(db, edit, actor);
    const expected = await getStageBaseline(db, 'A');
    const roles = ['rd_member'];
    const viewer = { userId: '7', roles };
    const scoped = forProjectViewer(db, viewer);
    const list = await buildSnapshotFromDb(scoped, now, 'projects');
    const full = await buildSnapshotFromDb(scoped, now);
    const detail = await loadIpdProjectDetail(scoped, 'A');
    expect(list.projects.map(project => project.id)).toEqual(['A']);
    expect(detail.nodes.find(node => node.nodeKey === 'synced')?.planLevel).toBe('营销二级计划');
    expect(full.workflows.A.nodes.find(node => node.k === 'synced')?.planLevel).toBe('营销二级计划');
    async function read(name: string, args: Record<string, string>) {
      const tool = getMcpToolByName(name)!;
      expect(tool.actionKind).toBe('read');
      const res = await tool.execute(db, args, {
        ...viewer, keyId: 'fixture', keyPrefix: '', keyName: 'fixture', numericUserId: 7, displayName: '测试成员',
        ...computeMcpCapabilitiesFromRoles(roles, true),
      }, new AbortController().signal);
      return res.data as Record<string, any>;
    }
    const mcpList = await read('ipd_projects_list', {});
    const mcpDetail = await read('ipd_project_detail', { projectId: 'A' });
    expect(mcpList.total).toBe(1);
    for (const data of [list.projects[0], full.projects[0], detail.project, mcpList.items[0], mcpDetail.project]) {
      expect(data).toMatchObject({
        projectGradeLabel: '公司级', planCompletionRate: 100, warningLevel: 'none',
        planCompletionSummary: expected.planCompletionSummary, stageBaselines: expected.stageBaselines,
      });
    }
  });

  it('接口支持 POST 与 PATCH，GET 返回明细、基线与历史，禁止读方法更新', async () => {
    const { db } = await setup();
    const actions = createIpdProjectActions(db, {}, async () => actor);
    async function request(name: string, method: string, body = {}) {
      const ctx: any = {
        request: { method, body, query: { projectId: 'A' } },
        state: { currentUser: { id: actor.userId }, scheduleRole: actor.role },
      };
      await actions[name](ctx, async () => {});
      return ctx;
    }
    expect((await request('ipdStageBaselineUpdate', 'GET', edit)).status).toBe(405);
    expect((await request('ipdStageBaselineUpdate', 'POST', edit)).body.data.lockVersion).toBe(2);
    expect((await request('ipdStageBaselineUpdate', 'PATCH', {
      ...edit, expectedLockVersion: 2, stageKey: 'release', plannedEnd: '2027-02-20',
    })).body.data.lockVersion).toBe(3);
    const { data } = (await request('ipdStageBaselineGet', 'GET')).body;
    expect(data.planCompletionSummary.items).toHaveLength(5);
    expect(data.changes).toHaveLength(2);
    expect(data.stageBaselines[1].plannedEnd).toBe(edit.plannedEnd);
    expect(data.stageBaselines[5].plannedEnd).toBe('2027-02-20');
  });

  it('版本冲突、越权、非法参数与审计失败均不落库', async () => {
    const { db, model } = await setup();
    for (const patch of [{ approved: 'false' }, { actorId: '8' }, { stageKey: 'pilot' }, { plannedEnd: '2026-02-30' },
      { reason: ' ' }, { reason: 'fixture' + '@example.invalid' }]) {
      await expect(updateStageBaseline(db, { ...edit, ...patch }, actor, now)).rejects.toMatchObject({ status: 400 });
    }
    const scoped = forProjectViewer(db, { userId: actor.userId, roles: ['rd_member'] });
    await expect(getStageBaseline(scoped, 'B')).rejects.toMatchObject({ code: 'PROJECT_FORBIDDEN' });
    await expect(updateStageBaseline(db, edit, { ...actor, role: 'rd_member' })).rejects.toMatchObject({ code: 'FORBIDDEN_WRITE_ROLE' });
    await expect(updateStageBaseline(db, { ...edit, expectedLockVersion: 2 }, actor)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    vi.spyOn(model('rd_node_audit_logs'), 'create').mockRejectedValueOnce(new Error('audit unavailable'));
    await expect(updateStageBaseline(db, edit, actor)).rejects.toThrow('audit unavailable');
    expect(await getStageBaseline(db, 'A', now)).toMatchObject({ changes: [], lockVersion: 1, planCompletionRate: 50 });
  });

  it('手填已通过阶段实际完成时间直接重算完成率与预警等级，且不被后续同步覆盖', async () => {
    const { db, model } = await setup();
    await model('rd_workflow_nodes').update(
      { status: 'finished', actual_end: '2026-10-21' },
      { where: { project_work_item_id: 'B', node_key: 'node_2_17' } },
    );
    const before = await getStageBaseline(db, 'B', now);
    expect(before.planCompletionSummary.items[0]).toMatchObject({
      passed: true, rawPassedAt: '2026-10-21', passedAt: '2026-10-21', score: 50,
    });
    expect(before.planCompletionRate).toBe(75);
    expect(before.warningLevel).toBe('level2');

    const updated = await updateStageBaseline(db, {
      projectId: 'B', stageKey: 'concept', actualEnd: '2026-10-10', reason: '修正真实通过日', expectedLockVersion: 1,
    }, actor, now);
    expect(updated.planCompletionSummary.items[0]).toMatchObject({
      passed: true, rawPassedAt: '2026-10-21', passedAt: '2026-10-10', end: '2026-10-10', score: 100,
    });
    expect(updated.planCompletionRate).toBe(100);
    expect(updated.warningLevel).toBe('none');

    // Simulate subsequent sync overwriting node actual_end
    await model('rd_workflow_nodes').update(
      { actual_end: '2026-10-25' },
      { where: { project_work_item_id: 'B', node_key: 'node_2_17' } },
    );
    const reloaded = await getStageBaseline(db, 'B', now);
    expect(reloaded.planCompletionSummary.items[0]).toMatchObject({
      rawPassedAt: '2026-10-25', passedAt: '2026-10-10', score: 100,
    });
    expect(reloaded.planCompletionRate).toBe(100);
    expect(reloaded.planCompletionSummary.charter).toMatchObject({
      stageKey: 'charter', nodeKey: 'node_1_13', passed: true,
    });
  });

  it('六阶段核心关口已完成时直接判定阶段为已完成，不被未手点过程节点或待检预评审清单降级且前后端同源', async () => {
    const { db, model } = await setup();
    await model('rd_projects').update(
      { source: 'native', template_key: 'ipd_product_dev_flow_20260923' },
      { where: { work_item_id: 'A' } },
    );
    await model('rd_workflow_nodes').update(
      { node_type: 'gate', stage_label: '立项', status: 'done' },
      { where: { project_work_item_id: 'A', node_key: 'node_1_13' } },
    );
    await model('rd_workflow_nodes').create({
      project_work_item_id: 'A', node_key: 'node_1_1', stage_key: 'charter', stage_label: '立项',
      node_type: 'activity', source: 'native', status: 'not_started', name: '未手点过程节点',
    });
    await model('rd_prereview_checklists').create({
      project_work_item_id: 'A', node_key: 'node_1_13', item_key: 'auto_pending',
      title: '历史导入自动生成清单', is_veto: true, verdict: 'pending',
    });
    const full = await buildSnapshotFromDb(db, now, 'full');
    const proj = full.projects.find(p => p.id === 'A')!;
    const charterFromSnapshot = proj.stageSummaries?.find(s => s.key === 'charter');
    expect(charterFromSnapshot).toMatchObject({ status: 'passed', tone: 'ok', label: '已完成' });

    const detail = await loadIpdProjectDetail(db, 'A');
    const detailSummaries = detailStageSummaries(proj, full.workflows.A.nodes, detail as any);
    expect(detailSummaries.find(s => s.key === 'charter')).toEqual(charterFromSnapshot);
  });
});
