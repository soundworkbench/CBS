import type { Database } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import { defaultPolicies, parsePolicy } from '../src/server/admin-config/policies';
import { createIpdOpsActions } from '../src/server/ipd-ops/actions';
import { getRdDashboard } from '../src/server/ipd-ops/rd-dashboard-service';
import { computeMcpCapabilitiesFromRoles, getMcpToolByName } from '../src/server/mcp';
import { scanZeroPiiStrict } from '../src/server/pii-guard';
import { forProjectViewer } from '../src/server/project-scope';
import { PLAN_REVIEWS } from '../src/shared/ipd/planCompletionRate';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const now = Date.parse('2026-10-21T04:00:00Z');
const admin = { userId: '9', roles: ['admin'] };
const member = { userId: '7', roles: ['rd_member'] };
type Row = Record<string, any>;
const project = (id: string, line = '甲线', category = '进行中', key = true) => ({
  work_item_id: id, name: '样例' + id, line_name: line, stage: '概念', is_key_project: key,
  project_category: category, project_members: [{ userId: id === 'A' ? '7' : '8' }],
  lpdt_role_code: 'PrivateManager', raw_json: { budget: 'PrivateCost' },
});
const config = (payload: Row) => ({ module: 'rd_dashboard_policy', payload });

function fixture(extra: Record<string, Row[]> = {}) {
  const tables: Record<string, Row[]> = {
    rd_projects: [project('A')], rolesUsers: [{ userId: '7', roleName: 'rd_member' }],
    ...extra,
  };
  const reads: string[] = [];
  const db = {
    sequelize: { query: async () => [[{ payload: { items: [
      { code: 'beta', label: '乙线', order: 2, enabled: true },
      { code: 'alpha', label: '甲线', order: 1, enabled: true },
      { code: 'off', label: '停用', order: 0, enabled: false },
    ] } }]] },
    getCollection(name: string) {
      const rows = tables[name];
      if (!rows) return undefined;
      return { model: {
        async findAll({ where = {}, attributes }: { where?: Row; attributes?: string[] } = {}) {
          reads.push(name);
          return rows.filter(row => Object.entries(where).every(([k, v]) =>
            (Array.isArray(v) ? v : [v]).some(value => String(value) === String(row[k]))))
            .map(row => attributes ? Object.fromEntries(attributes.map(k => [k, row[k]])) : row);
        },
      } };
    },
  } as unknown as Database;
  return { db, reads, load: (input: Row = {}, viewer = admin) => getRdDashboard(db, input, viewer, now) };
}

function plan(id: string, due: string, passed = false) {
  return ['2026-10-01', due, '2026-11-11'].map((date, i) => ({
    project_work_item_id: id, node_key: PLAN_REVIEWS[i].nodeKey, planned_end: date,
    status: !i || (passed && i === 1) ? 'done' : 'doing',
    actual_end: !i ? date : passed && i === 1 ? '2026-10-21' : null,
  }));
}

describe('研发看板', () => {
  it('公共研发任务计入项目数，即使残留逾期评审也不影响全局、产线、公司级评分或预警', async () => {
    const { load } = fixture({
      rd_projects: [project('A'), { ...project('B'), stage: '执行', template_key: 'ipd_public_rd_task_v1' }],
      rd_workflow_nodes: [...plan('A', '2026-10-11', true), ...plan('B', '2026-10-03')],
    });
    for (const scope of [{}, { productLine: 'alpha', projectScope: 'company' }]) {
      const result = await load({ module: 'overview', ...scope });
      expect(result.projectCount).toBe(2);
      expect(result.overview?.planCompletion).toMatchObject({
        overallAvgRate: 75, companyGradeAvgRate: 75, lowestProjects: [{ projectId: 'A', rate: 75 }],
      });
      expect(result.overview?.warnings.projects.map(p => p.projectId)).toEqual(['A']);
    }
  });
  it('使用底座启用顺序，按编码或名称筛选，保留各线可见计数，按需读取', async () => {
    const { load, reads } = fixture({
      rd_projects: [project('A'), project('B', '乙线'), { ...project('C'), deleted_at: '2026-10-01' }],
      rd_ipd_tasks: [{ project_id: 'B' }, { project_id: 'A', deleted_at: '2026-10-02' }],
      rd_ipd_risks: [], rd_workflow_nodes: [], rd_ipd_issues: [],
    });
    const result = await load({ module: 'tasks', productLine: 'alpha' });
    expect(result).toEqual(await load({ module: 'tasks', productLine: '甲线' }));
    expect(result.productLines).toEqual([
      { code: 'alpha', label: '甲线', projectCount: 1 }, { code: 'beta', label: '乙线', projectCount: 1 },
    ]);
    expect(result.tasks?.summary.total).toBe(0);
    expect(result).not.toHaveProperty('overview');
    expect(new Set(reads)).toEqual(new Set(['rd_projects', 'rd_ipd_tasks']));
    expect((await load({ productLine: 'beta' })).tasks?.summary.total).toBe(1);
    expect((await load({ productLine: 'unknown' })).projectCount).toBe(0);
    await expect(load({ module: 'unknown' })).rejects.toMatchObject({ status: 400 });
    await expect(load({ productLine: ['alpha'] })).rejects.toMatchObject({ status: 400 });
    await expect(load({ projectScope: 'department' })).rejects.toMatchObject({ status: 400 });
  });

  it('标准产线后追加可见的一级产线，筛选子线所属分桶时保持全量计数', async () => {
    const { load } = fixture({ rd_projects: [
      { ...project('A'), product_line: '公研' },
      { ...project('B'), product_line: '公研-声学算法' },
      project('C', '公研-其他'),
      project('D', '公研'),
      ...Array.from({ length: 78 }, (_, i) => project('P' + i, i % 2 ? '甲线' : '乙线-子线')),
      { ...project('E', '其他'), deleted_at: '2026-10-01' },
    ] });
    const all = await load({ module: 'overview' });
    expect(all).toMatchObject({ totalProjectCount: 82, projectCount: 82, visibleProjectCount: 82 });
    expect(all.overview?.projects.allCount).toBe(all.totalProjectCount);
    expect(all.productLines).toEqual([
      { code: 'alpha', label: '甲线', projectCount: 39 },
      { code: 'beta', label: '乙线', projectCount: 39 },
      { code: '公研', label: '公研', projectCount: 4 },
    ]);
    expect(all.productLines.reduce((sum, line) => sum + line.projectCount, 0)).toBe(all.totalProjectCount);
    const filtered = await load({ module: 'overview', productLine: all.productLines[2].code });
    expect(filtered.productLines).toEqual(all.productLines);
    expect(filtered.totalProjectCount).toBe(all.totalProjectCount);
    expect(filtered.projectCount).toBe(4);
    expect(filtered.overview?.projects.stages.flatMap(stage => stage.projects.map(p => p.projectId)))
      .toEqual(['A', 'B', 'C', 'D']);
    const scoped = await load({ module: 'overview' }, member);
    expect(scoped.totalProjectCount).toBe(1);
    expect(scoped.productLines.map(line => line.projectCount)).toEqual([0, 0, 1]);
  });

  it('总览包含未分配产线的可见项目，动作切换公司级只影响当前产线的项目概况', async () => {
    const { db, load } = fixture({
      rolesUsers: [{ userId: admin.userId, roleName: 'admin' }],
      rd_projects: Array.from({ length: 78 }, (_, i) =>
        project('P' + i, i === 77 ? '' : i % 2 ? '乙线' : '甲线', '进行中', i < 11)),
    });
    const all = await load({ module: 'overview' });
    expect(all.projectCount).toBe(78);
    expect(all.productLines[2]).toEqual({ code: '未归类', label: '未归类', projectCount: 1 });
    const unassigned = await load({ module: 'overview', productLine: all.productLines[2].code });
    expect(unassigned).toMatchObject({ totalProjectCount: 78, projectCount: 1 });
    expect(unassigned.overview?.projects.stages.flatMap(stage => stage.projects.map(p => p.projectId)))
      .toEqual(['P77']);
    expect(all.overview?.projects).toMatchObject({
      total: all.visibleProjectCount, allCount: 78, companyCount: 11, departmentCount: 67, projectScope: 'all',
    });
    expect(all.overview?.projects.total).toBe(all.projectCount);
    const ctx: any = { db, state: { currentUser: { id: admin.userId, roles: admin.roles } },
      request: { query: { projectScope: 'company' } }, action: { params: { module: 'overview' } } };
    const action = createIpdOpsActions(db).ipdRdDashboard;
    await action(ctx, async () => {});
    expect(ctx.body.data).toMatchObject({ projectCount: 78, visibleProjectCount: 78, overview: {
      projects: { projectScope: 'company', total: 11, allCount: 78, companyCount: 11, departmentCount: 67 },
    } });
    ctx.action.params = { module: 'overview', productLine: 'alpha', projectScope: 'all' };
    await action(ctx, async () => {});
    expect(ctx.body.data).toMatchObject({ projectCount: 39, visibleProjectCount: 78, overview: {
      projects: { projectScope: 'all', total: 39, allCount: 39, companyCount: 6, departmentCount: 33 },
    } });
    const line = await load({ module: 'overview', productLine: 'alpha', projectScope: 'company' });
    expect(line.overview?.projects).toMatchObject({ total: 6, companyCount: 6, departmentCount: 33 });
  });

  it('同步项目从快照补齐级别和类别，保留原生项目及本地编辑的级别', async () => {
    const synced = { ...project('A', '甲线', ' ', false), source: 'meegle',
      raw_json: { project: { lv: '公司重点' }, projectCategory: ' 维护中 ' } };
    const { load } = fixture({ rd_projects: [
      synced,
      { ...synced, work_item_id: 'B', source: 'native', raw_json: {
        project: { lv: '公司级', category: ' paused ' }, projectCategory: '进行中' } },
      { ...synced, work_item_id: 'C', local_edited_fields: '["is_key_project"]',
        raw_json: JSON.stringify({ project: { lv: '公司级' }, projectCategory: ' 已结项 ' }) },
      { ...synced, work_item_id: 'D', project_category: ' in_progress ', is_key_project: true,
        raw_json: { project: { lv: '部门级' }, projectCategory: '已暂停' } },
    ] });
    const all = (await load()).overview!.projects;
    expect(all).toMatchObject({ total: 4, companyCount: 2, departmentCount: 2,
      inProgress: 1, maintenance: 1, paused: 1, closed: 1 });
    const company = (await load({ projectScope: 'company' })).overview!.projects;
    expect(company).toMatchObject({ total: 2, inProgress: 1, maintenance: 1, paused: 0, closed: 0 });
    expect(company.stages.flatMap(s => s.projects.map(p => p.projectId))).toEqual(['A', 'D']);
  });

  it('同源计入未到期节点，按类别筛选评分和预警，重点项目按六阶段分布', async () => {
    const settings: Row[] = [];
    const { load } = fixture({
      rd_admin_configs: settings,
      rd_projects: [project('A'), project('B', '乙线', '进行中', false), project('C'),
        project('D', '甲线', '已暂停'), project('E', '甲线', '维护中'), project('F', '甲线', '已结项')],
      rd_workflow_nodes: [...plan('A', '2026-10-11', true), ...plan('B', '2026-10-11'),
        ...plan('C', '2026-10-18'), ...plan('D', '2026-10-07')],
    });
    const result = await load({ module: 'overview' });
    expect(result.thresholds).toEqual({ planRateOnlyInProgress: true, criticalIssueStayDays: 3, majorIssueStayDays: 7,
      reviewSignoffOverdueHours: 48, riskStaleDays: 14, testExitPassRatePct: 95, capacityIdlePct: 50 });
    const overview = result.overview!;
    expect(overview.keyProjects).toMatchObject({ total: 5, inProgress: 2, maintenance: 1, paused: 1, closed: 1 });
    expect(overview.keyProjects.stages).toHaveLength(6);
    expect(overview.keyProjects.stages[1].projects).toHaveLength(5);
    expect(overview.projects).toMatchObject({ total: 6, inProgress: 3, maintenance: 1, paused: 1, closed: 1 });
    expect(overview.projects.stages[1]).toMatchObject({ count: 6 });
    expect(overview.projects.stages[1].projects).toHaveLength(6);
    const company = (await load({ module: 'overview', projectScope: 'company' })).overview!;
    expect(company.projects).toMatchObject(overview.keyProjects);
    expect(company.planCompletion).toEqual(overview.planCompletion);
    expect(company.warnings).toEqual(overview.warnings);
    // A = (50 + 100) / 2, C = 85, B = 50.
    expect(overview.planCompletion).toMatchObject({ companyGradeAvgRate: 80, departmentGradeAvgRate: 50, overallAvgRate: 70 });
    expect(overview.warnings).toMatchObject({ level1: 1, level2: 1, level3: 1 });
    expect(overview.warnings.projects.map(p => p.projectId)).toEqual(['B', 'A', 'C']);
    expect(overview.warnings.projects[0]).toMatchObject({ currentReview: '市场评审', overdueDays: 10,
      mainDelayedReview: { label: '市场评审', overdueDays: 10 }, projectManager: '成员1' });
    settings.push(config({ planRateOnlyInProgress: false }));
    expect((await load()).overview?.warnings.level1).toBe(2);
    expect((await load({ projectScope: 'company' })).overview?.warnings.level1).toBe(2);
  });

  it('状态变更按上海自然日计时，覆盖两档升级边界和关闭率', async () => {
    const issue = (id: number, severity: string, createdAt: string, status = 'open') => ({
      id, project_id: 'A', issue_code: 'I' + id, severity, status, createdAt, updatedAt: '2026-10-21',
    });
    const settings: Row[] = [];
    const { load } = fixture({
      rd_admin_configs: settings,
      rd_ipd_issues: [issue(1, 'S0', '2026-10-01', 'fixing'), issue(2, 'S1', '2026-10-14'),
        issue(3, 'S0', '2026-10-19'), issue(4, 'S1', '2026-10-15'), issue(5, 'S1', '2026-10-01', 'closed')],
      rd_node_audit_logs: ['2026-10-01', '2026-10-18T15:59:00Z'].map(at => ({
        project_work_item_id: 'A', node_key: 'work_item:issue:1', action: 'work_item_status',
        after_json: { at, changes: [{ field: 'status', after: 'fixing' }] },
      })),
    });
    const result = await load();
    expect(result.issues?.summary).toMatchObject({ closureRate: 20, criticalMajor: { open: 4, closureRate: 20 } });
    expect(result.issues?.stayRanking.map(i => [i.stayDays, i.exceededEscalationThreshold]))
      .toEqual([[7, true], [6, false], [3, true], [2, false]]);
    expect(result.overview?.issues.topStays.map(i => i.issueCode)).toEqual(['I2', 'I1']);
    settings.push(config({ criticalIssueStayDays: 4, majorIssueStayDays: 8 }));
    expect((await load()).overview?.issues.topStays).toHaveLength(0);
  });

  it('任务临期含第 3 天，排除已完成任务，风险第 14 天未超期', async () => {
    const { load } = fixture({
      rd_ipd_tasks: ['2026-10-20', '2026-10-24', '2026-11-10', '2026-10-21'].map((planned_end, i) => ({
        project_id: 'A', task_code: 'T' + i, planned_end, priority: 'P1', status: ['blocked', 'in_progress', 'todo', 'done'][i],
      })),
      rd_ipd_risks: ['2026-10-07', '2026-10-06', '2026-10-01'].map((updated_at, i) => ({
        project_id: 'A', risk_level: 'high', status: i === 2 ? 'closed' : 'monitoring', created_at: '2026-10-01', updated_at,
      })),
    });
    const { tasks, risks } = await load();
    expect(tasks?.summary).toMatchObject({ total: 4, completed: 1, inProgress: 1, overdueCount: 1, dueSoonCount: 1, blocked: 1 });
    expect(tasks?.dueSoon[0]).toMatchObject({ taskCode: 'T1', remainingDays: 3 });
    expect(risks?.highRisks.map(r => [r.exposureDays, r.staleDays, r.overdue])).toEqual([[20, 15, true], [20, 14, false]]);
    expect(risks?.summary).toMatchObject({ exposed: 2, mitigated: 1 });
  });

  it('按轮次去重未表决者，超过 48 小时才超期，首轮通过率排除未决轮次', async () => {
    const round = (node_key: string, status: string, started_at = new Date(now), round_no = 1) =>
      ({ project_id: 'A', node_key, round_no, status, started_at });
    const { load } = fixture({
      rd_ipd_formal_review_rounds: [round('g1', 'pending', new Date(now - 48 * 3600000)),
        { ...round('g2', 'pending', new Date(now - 49 * 3600000)), snapshot_json: { roleAssessments: [
          { reviewerIds: ['PrivateOne', 'PrivateTwo'], votes: [{ reviewerUserId: 'PrivateOne', decision: 'yes' }] },
        ] } },
        round('g3', 'passed'), round('g4', 'returned'), round('g4', 'passed', new Date(now), 2)],
      rd_ipd_formal_review_items: ['pending', 'pending', 'pass'].map((verdict, i) =>
        ({ project_id: 'A', node_key: 'g1', round_no: 1, reviewer_id: i === 2 ? 'PrivateTwo' : 'PrivateOne', verdict })),
      rd_workflow_nodes: ['2026-11-04', '2026-11-05'].map((planned_end, i) =>
        ({ project_work_item_id: 'A', node_type: 'gate', node_key: 'next' + i, planned_end })),
    });
    const { reviews } = await load({ module: 'reviews' });
    expect(reviews?.summary).toEqual({ signing: 2, passed: 2, pending: 2, firstPassRate: 50 });
    expect(reviews?.signoffs[0].reviewers).toMatchObject([{ stayHours: 48, overdue: false }]);
    expect(reviews?.overdueReviews).toMatchObject([{ nodeKey: 'g2', reviewers: [{ stayHours: 49, overdue: true }] }]);
    expect(reviews?.upcomingGates).toHaveLength(1);
    expect(JSON.stringify(reviews)).not.toContain('Private');
  });

  it('测试按用例计分，恰好 95% 达标，关联未关闭严重缺陷仍阻止准出', async () => {
    const settings: Row[] = [];
    const { load } = fixture({
      rd_admin_configs: settings,
      rd_test_plans: ['EVT', 'DVT', 'PVT'].map((stage, id) =>
        ({ id, stage, project_id: 'A', plan_code: stage, status: 'completed', review_gate_key: 'g' })),
      rd_workflow_nodes: [{ project_work_item_id: 'A', node_key: 'g', planned_end: '2026-10-22' }],
      rd_test_plan_runs: [0, 1, 2].flatMap(plan_id => Array.from({ length: 20 }, (_, i) => ({
        plan_id, result: i < (plan_id === 1 ? 18 : 19) ? 'pass' : 'fail', linked_issue_id: i === 19 ? plan_id + 1 : null,
      }))),
      rd_ipd_issues: [{ id: 1, project_id: 'A', severity: 'S0', status: 'closed' },
        { id: 3, project_id: 'A', severity: 'S1', status: 'open' }],
    });
    const { testing } = await load();
    expect(testing?.summary).toMatchObject({ total: 3, passed: 1, detectedDefects: 2, defectClosureRate: 50 });
    expect(testing?.stages.map(s => s.passRate)).toEqual([95, 90, 95]);
    expect(testing?.notReady.map(p => p.planCode)).toEqual(['DVT', 'PVT']);
    settings.push(config({ testExitPassRatePct: 96 }));
    expect((await load()).testing?.notReady).toHaveLength(3);
  });

  it('负载 50% 和 100% 均正常，按人合并跨项目工时', async () => {
    const { load } = fixture({
      rd_projects: [project('A'), project('B')],
      rd_ipd_tasks: [19, 20, 40, 40, 1].map((estimated_hours, i) => ({
        project_id: i === 4 ? 'B' : 'A', assignee_user_id: 'Private' + Math.min(i, 3),
        assignee_department_name: '硬件组', estimated_hours, planned_end: '2026-10-23', status: 'todo',
      })),
    });
    const { capacity } = await load({ module: 'capacity' });
    expect(capacity?.summary).toEqual({ participants: 4, averageLoadPct: 75, overloaded: 1, idle: 1 });
    expect(capacity?.overloaded).toEqual(capacity?.conflicts);
    expect(capacity?.matrix[0].loads.map(w => w.loadPct)).toEqual([75, 0, 0, 0]);
    expect(JSON.stringify(capacity)).not.toContain('Private');
  });

  it('工时按本周与可见填报人汇总，连续两工作日未填报仅给出匿名提醒', async () => {
    const { load } = fixture({
      rd_ipd_project_team_members: ['7', '8', '9'].map(user_id => ({ user_id, project_id: 'A' })),
      rd_ipd_timesheets: [
        { project_id: 'A', submitted_by_user_id: '7', entry_date: '2026-10-20', total_hours: 6 },
        { project_id: 'A', submitted_by_user_id: '8', entry_date: '2026-10-19', total_hours: 2 },
        { project_id: 'A', submitted_by_user_id: '7', entry_date: '2026-10-18', total_hours: 8 },
      ],
    });
    const { timesheets } = await load();
    expect(timesheets?.summary).toMatchObject({ coverageRate: 66.7, totalHours: 8, missingCount: 2 });
    expect(timesheets?.reminders).toHaveLength(1);
    expect(timesheets?.byProductLine).toEqual([{ group: '甲线', hours: 8, sharePct: 100 }]);
    expect((await load({ module: 'timesheets' }, member)).timesheets).toMatchObject({
      scope: 'self', summary: { totalHours: 6, missingCount: 0, expected: 1 },
    });
  });

  it('策略写入校验范围，已有配置补齐缺省值', async () => {
    const defaults = defaultPolicies().rd_dashboard_policy;
    for (const patch of [{ capacityIdlePct: 101 }, { riskStaleDays: 0 }, { planRateOnlyInProgress: 1 }, { extra: 1 }]) {
      expect(parsePolicy('rd_dashboard_policy', { ...defaults, ...patch })).toBeUndefined();
    }
    const { load } = fixture({ rd_admin_configs: [config({ riskStaleDays: 5 })] });
    expect((await load()).thresholds).toEqual({ ...defaults, riskStaleDays: 5 });
  });

  it('动作和只读 MCP 均按项目隔离，单独获派任务不扩大项目范围，禁止返回身份与财务字段', async () => {
    const { db } = fixture({
      rd_projects: [project('A'), project('Hidden', '乙线')],
      rd_admin_configs: [{ module: 'mcp_role_policy', payload: defaultPolicies().mcp_role_policy }],
      rd_ipd_tasks: [{ project_id: 'Hidden', assignee_user_id: '7', task_code: 'Hidden' }],
      rd_ipd_issues: [{ id: 1, project_id: 'Hidden', severity: 'S0', issue_code: 'Hidden' }],
      rd_ipd_risks: [{ project_id: 'Hidden', risk_level: 'high' }],
      rd_ipd_formal_review_rounds: [{ project_id: 'Hidden', node_key: 'Hidden', status: 'passed', round_no: 1 }],
      rd_test_plans: [{ project_id: 'Hidden', id: 1, plan_code: 'Hidden' }],
      rd_test_plan_runs: [{ plan_id: 1, result: 'pass' }],
      rd_ipd_timesheets: [{ project_id: 'Hidden', submitted_by_user_id: '7', entry_date: '2026-10-20', hours: 5 }],
    });
    const scoped = forProjectViewer(db, member);
    const result = await getRdDashboard(scoped, {}, member, now);
    const ctx: any = { db: scoped, state: { currentUser: { id: '7', roles: member.roles } },
      request: { query: {} }, action: { params: {} } };
    await createIpdOpsActions(scoped).ipdRdDashboard(ctx, async () => {});
    const tool = getMcpToolByName('plm_get_rd_dashboard')!;
    expect(tool.actionKind).toBe('read');
    const response = await tool.execute(db, {}, {
      ...member, keyId: '1', keyPrefix: '', keyName: 'fixture', numericUserId: 7, displayName: 'PrivateViewer',
      ...computeMcpCapabilitiesFromRoles(member.roles, true),
    }, new AbortController().signal);
    for (const data of [result, ctx.body.data, response.data]) {
      expect(data).toMatchObject({ projectCount: 1, productLines: [{ projectCount: 1 }, { projectCount: 0 }],
        visibleProjectCount: 1, overview: { projects: { allCount: 1, companyCount: 1, departmentCount: 0 } },
        tasks: { summary: { total: 0 } }, issues: { summary: { total: 0 } }, risks: { summary: { total: 0 } },
        reviews: { summary: { passed: 0 } }, testing: { summary: { total: 0 } }, timesheets: { summary: { totalHours: 0 } },
        capacity: { summary: { participants: 0 } } });
      expect(JSON.stringify(data)).not.toMatch(/Hidden|Private|budget|reviewer_id|user_id/);
      expect(scanZeroPiiStrict(data)).toEqual([]);
    }
  });
});
