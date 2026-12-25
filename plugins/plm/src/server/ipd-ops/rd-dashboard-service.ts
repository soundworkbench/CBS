import { activeRuns } from '../test-mgmt/errors';
import type { Database } from '@nocobase/database';
import { z } from 'zod/v4';
import { shanghaiDay } from '../../shared/ipd/calendarDay';
import { PRODUCT_DEV_FLOW_TEMPLATE_KEY } from '../../shared/ipd/productDevFlowTemplate';
import { parseLocalEditedFields } from '../../shared/local-edit-fields';
import { normalizeProjectStage } from '../../shared/projectStages';
import { runtimeSettings } from '../admin-config/runtime';
import { parseJsonObject } from '../ipd/ipd-error';
import { normalizeProjectCategory } from '../ipd/ipd-mappers';
import { projectPlans } from '../ipd/stage-baseline-service';
import { readPlatformLines } from '../platform-lines';
import { forProjectViewer, projectScope, type ProjectViewer } from '../project-scope';
import { canPlmAction } from '../rbac-policy';
import { IpdOpsServiceError, toPlain } from './errors';
import { anonymousPeople, label, type Dashboard, type Project, type Row } from './rd-dashboard-common';
import { capacityMetrics, reportingWindow, timesheetMetrics } from './rd-dashboard-people';
import { reviewMetrics, testingMetrics } from './rd-dashboard-quality';
import { issueMetrics, overviewMetrics, riskMetrics, taskMetrics } from './rd-dashboard-work';

export const rdDashboardQuery = z.strictObject({
  module: z.enum(['overview', 'issues', 'tasks', 'risks', 'reviews', 'testing', 'capacity', 'timesheets']).optional(),
  productLine: z.string().trim().min(1).max(128).optional(),
  projectScope: z.enum(['all', 'company']).optional(),
});

async function read(db: Database, table: string, fields: string, where: Row = {}): Promise<Row[]> {
  const model = db.getCollection(table)?.model;
  if (!model) return [];
  const attributes = fields.split(' ').filter(key => !model.rawAttributes || Object.hasOwn(model.rawAttributes, key));
  const rows = await model.findAll({ raw: true, attributes, where });
  return rows.map(toPlain).filter((r: Row) => !r.deleted_at && !r.archived);
}

function gradeOf(row: Row, snapshot: Row) {
  if (row.is_key_project) return '公司级';
  if (row.source === 'native' || row.data_source === 'native' ||
    parseLocalEditedFields(row.local_edited_fields).has('is_key_project')) return '部门级';
  return typeof snapshot.lv === 'string' && snapshot.lv.includes('公司') ? '公司级' : '部门级';
}

function categoryOf(row: Row, snapshot: Row, raw: Row | null) {
  const category = [row.project_category, snapshot.category, raw?.projectCategory]
    .find(value => typeof value === 'string' && value.trim())?.trim();
  if (['暂停', 'paused'].includes(category)) return '已暂停';
  if (category === 'maintenance') return '维护中';
  if (category === 'closed') return '已结项';
  if (category === 'in_progress') return '进行中';
  return normalizeProjectCategory(category, row.status, snapshot.fin);
}

function projectSummary(projects: Dashboard['projects'], company: ReturnType<typeof overviewMetrics>['keyProjects'],
  projectScope: 'all' | 'company') {
  const counts = { projectScope, allCount: projects.size, companyCount: company.total,
    departmentCount: projects.size - company.total };
  if (projectScope === 'company') return { ...counts, ...company };
  const all = [...projects.values()];
  const count = (category: string) => all.filter(p => p.category === category).length;
  return {
    ...counts, total: all.length, inProgress: count('进行中'), maintenance: count('维护中'),
    paused: count('已暂停'), closed: count('已结项'),
    stages: company.stages.map(({ key, label }) => {
      const rows = all.filter(p => p.stage === key);
      return { key, label, count: rows.length, projects: rows };
    }),
  };
}

export async function getRdDashboard(source: Database, input: unknown, viewer: ProjectViewer, now = Date.now()) {
  const query = rdDashboardQuery.safeParse(input);
  if (!query.success) throw new IpdOpsServiceError('INVALID_DASHBOARD_QUERY', 400, '看板模块、产品线或项目范围参数无效');
  const { module, productLine, projectScope: scope = 'all' } = query.data;
  const canTest = canPlmAction('test.read', viewer.roles);
  if (!viewer.userId.trim() || !canPlmAction('ipd.read', viewer.roles) || (module === 'testing' && !canTest)) {
    throw new IpdOpsServiceError('FORBIDDEN_READ_ROLE', 403, '无权访问该研发看板');
  }
  const db = projectScope(source) ? source : forProjectViewer(source, viewer);
  const [settings, platform, visible] = await Promise.all([
    runtimeSettings(db), readPlatformLines(db),
    read(db, 'rd_projects', 'work_item_id name line_name product_line is_key_project stage status project_category ' +
      'source data_source local_edited_fields template_key template_name lock_version raw_json lpdt_role_code ' +
      'project_manager_user_id project_manager_name deleted_at'),
  ]);
  const lines = platform.length ? platform : settings.product_line.filter(option => option.enabled)
    .map(option => ({ code: option.option_code, label: option.label }));
  const lookup = new Map(lines.flatMap(line => [[line.code, line], [line.label, line]] as const));
  const selected = productLine && (lookup.get(productLine)?.code ?? productLine);
  const counts = new Map<string, number>();
  const projects = new Map<string, Project>();
  const person = anonymousPeople();
  const planRows: Row[] = [];
  const thresholds = settings.rd_dashboard_policy;
  const wants = (name: NonNullable<typeof module>) => !module || module === name;
  for (const row of visible) {
    const id = String(row.work_item_id ?? '');
    if (!id) continue;
    const raw = parseJsonObject<Row>(row.raw_json);
    const snapshot = parseJsonObject<Row>(raw?.project) ?? {};
    const name = String(row.line_name || row.product_line || snapshot.ln || '').trim();
    const line = lookup.get(name);
    const code = line?.code ?? name;
    counts.set(code, (counts.get(code) ?? 0) + 1);
    if (selected && selected !== code) continue;
    const category = categoryOf(row, snapshot, raw);
    projects.set(id, {
      projectId: label(id), projectName: label(row.name), productLine: label(line?.label ?? name),
      category: label(category), projectGradeLabel: gradeOf(row, snapshot),
      stage: normalizeProjectStage(row.stage || snapshot.st || '', '', '', PRODUCT_DEV_FLOW_TEMPLATE_KEY).key,
      projectManager: person(row.project_manager_user_id, row.project_manager_name || row.lpdt_role_code || snapshot.pm),
    });
    if (wants('overview') && (!thresholds.planRateOnlyInProgress || category === '进行中')) planRows.push(row);
  }
  const today = shanghaiDay(now);
  const ctx: Dashboard = { projects, thresholds, today, now, person };
  const productLines = lines.map(line => ({
    code: label(line.code), label: label(line.label), projectCount: counts.get(line.code) ?? 0,
  }));

  // A task assignment or complaint can grant record-level access without granting
  // access to its project. Intersect every list with the selected project set.
  const ids = [...projects.keys()];
  async function related(enabled: boolean, table: string, fields: string, where: Row = {}, key = 'project_id') {
    if (!enabled || !ids.length) return [];
    const rows = await read(db, table, key + ' ' + fields, { ...where, [key]: ids });
    return rows.filter(r => projects.has(String(r[key])));
  }
  const testing = wants('testing') && canTest;
  const needIssues = wants('overview') || wants('issues');
  const owner = canPlmAction('sunset.manage', viewer.roles) || viewer.roles.includes('rd_timesheet_export')
    ? undefined : viewer.userId;
  const [issues, tasks, risks, nodes, rounds, items, plans, team, entries] = await Promise.all([
    related(needIssues || testing, 'rd_ipd_issues', 'id issue_code severity status source_type owner_user_id owner_name ' +
      'owner_department_name createdAt created_at updatedAt updated_at status_changed_at deleted_at'),
    related(wants('tasks') || wants('capacity') || wants('timesheets'), 'rd_ipd_tasks',
      'task_code status phase priority planned_start planned_end estimated_hours assignee_user_id assignee_name ' +
      'assignee_department_name owner_role dept_code deleted_at'),
    related(wants('risks'), 'rd_ipd_risks', 'risk_code risk_level status created_at updated_at createdAt updatedAt deleted_at'),
    related(wants('overview') || wants('reviews') || testing, 'rd_workflow_nodes',
      'node_key node_type lane_key status planned_start planned_end actual_end is_tailored_out raw_json archived deleted_at',
      {}, 'project_work_item_id'),
    related(wants('reviews'), 'rd_ipd_formal_review_rounds', 'node_key round_no started_at status snapshot_json'),
    related(wants('reviews'), 'rd_ipd_formal_review_items', 'node_key round_no reviewer_id verdict', { verdict: 'pending' }),
    related(testing, 'rd_test_plans', 'id plan_code status stage planned_end review_gate_key current_round'),
    related(wants('timesheets'), 'rd_ipd_project_team_members', 'user_id'),
    related(wants('timesheets'), 'rd_ipd_timesheets', 'submitted_by_user_id entry_date total_hours hours transit_hours',
      { entry_date: reportingWindow(today).dates, ...(owner && { submitted_by_user_id: owner }) }),
  ]);
  const planIds = new Set(plans.map(p => String(p.id)));
  const [scores, history, runs] = await Promise.all([
    projectPlans(db, planRows, nodes, now),
    related(needIssues && issues.length > 0, 'rd_node_audit_logs', 'node_key action after_json createdAt created_at',
      { action: 'work_item_status', node_key: issues.map(i => 'work_item:issue:' + i.id) }, 'project_work_item_id'),
    planIds.size ? read(db, 'rd_test_plan_runs', 'plan_id case_id round_no result linked_issue_id', { plan_id: [...planIds] }) : [],
  ]);
  const issueData = needIssues ? issueMetrics(ctx, issues, history) : undefined;
  const overview = wants('overview') ? overviewMetrics(ctx, scores, issueData!) : undefined;
  return {
    asOf: today, thresholds, productLines, projectCount: projects.size,
    // Include projects without an enabled product line in the global tab.
    visibleProjectCount: selected ? [...counts.values()].reduce((sum, n) => sum + n, 0) : projects.size,
    ...(overview && { overview: { ...overview, projects: projectSummary(projects, overview.keyProjects, scope) } }),
    ...(wants('issues') && { issues: issueData }),
    ...(wants('tasks') && { tasks: taskMetrics(ctx, tasks) }),
    ...(wants('risks') && { risks: riskMetrics(ctx, risks) }),
    ...(wants('reviews') && { reviews: reviewMetrics(ctx, nodes, rounds, items) }),
    ...(testing && { testing: testingMetrics(ctx, plans, await activeRuns(db, runs.filter(r => planIds.has(String(r.plan_id)))), issues, nodes) }),
    ...(wants('capacity') && { capacity: capacityMetrics(ctx, tasks) }),
    ...(wants('timesheets') && { timesheets: timesheetMetrics(ctx, tasks, team, entries, owner) }),
  };
}
