import { z } from 'zod/v4';
import { GTM_FINANCIAL_READ_ROLES, GTM_LAUNCH_PLAN_STATUSES, GTM_READ_ROLES } from '../../../shared/gtm/types';
import { INSIGHT_REC_PRIORITIES, INSIGHT_REC_STATUSES, INSIGHT_REC_TYPES } from '../../../shared/insight-actions/types';
import { listLaunchPlans } from '../../gtm/launch-value-service';
import { listRecommendations } from '../../insight-actions/recommendation-engine';
import { createInsightIssue, INSIGHT_CATEGORIES, INSIGHT_SEVERITIES } from '../../insights-service';
import { getIpdScheduleWeeklyLoad } from '../../ipd-ops/schedule-service';
import { getBizOverviewSummary } from '../../product-workbench/data-gap-and-summary-service';
import { projectScope } from '../../project-scope';
import { buildSnapshotFromDb } from '../../project-snapshot';
import { WRITE_INVALIDATION_NAMESPACES } from '../../read-cache';
import { listTestPlanRuns, listTestPlans, recordTestPlanRun } from '../../test-mgmt/service';
import { TEST_RUN_RESULTS } from '../../test-mgmt/types';
import { bindModel, buildProductActor, id, pageOf, paging, readTool, text, writeTool } from './domain-tool';

export const extendedDomainTools = [
  readTool({
    name: 'biz_overview_summary', description: '查询经营概况，财务指标按当前账号授权展示。', targetEntity: 'rd_products',
  }, z.strictObject({}), (db, _, auth) => getBizOverviewSummary(db, buildProductActor(auth))),

  readTool({
    name: 'gtm_launches_list', description: '按产品线、状态或关键词查询上市计划和就绪度。',
    targetEntity: 'rd_gtm_launch_plans', allowedRoles: [...GTM_READ_ROLES, ...GTM_FINANCIAL_READ_ROLES],
  }, z.strictObject({
    ...paging, q: text.optional(), projectId: id.optional(), productLine: text.optional(),
    status: z.enum(GTM_LAUNCH_PLAN_STATUSES).optional(),
  }), async (db, { page, pageSize, q, projectId, productLine, status }) => {
    const { items } = await listLaunchPlans(db, { q, project_id: projectId, product_line: productLine, status });
    const visible = await projectScope(db)?.visible();
    return pageOf(items.filter(plan => !visible || plan.project_id == null || visible.internal.has(String(plan.project_id))),
      page, pageSize);
  }),

  readTool({
    name: 'insight_actions_list', description: '按类型、优先级或处理状态查询洞察行动建议。',
    targetEntity: 'rd_insight_recommendations',
  }, z.strictObject({
    ...paging, q: text.optional(), rec_type: z.enum(INSIGHT_REC_TYPES).optional(),
    priority: z.enum(INSIGHT_REC_PRIORITIES).optional(), status: z.enum(INSIGHT_REC_STATUSES).optional(),
  }), async (db, args) => {
    const { rows, total, page, pageSize } = await listRecommendations(db, args);
    return { items: rows, total, page, pageSize };
  }),

  readTool({
    name: 'portfolio_matrix_list', description: '按产品线查询产品组合、生命周期分布和在研项目数。',
    targetEntity: 'rd_products',
  }, z.strictObject({ lineCode: text.optional() }), async (db, { lineCode }, auth) => {
    const summary = await getBizOverviewSummary(db, { ...buildProductActor(auth), canViewBusinessFinancials: false });
    const items = summary.lineSummaries.filter(row => !lineCode || row.lineCode === lineCode);
    return { items, total: items.length };
  }),

  readTool({
    name: 'roadmap_list', description: '查询项目路标、阶段和计划发布日期。', targetEntity: 'rd_projects',
  }, z.strictObject({ ...paging, q: text.optional(), lineName: text.optional(), stage: text.optional() }),
  async (db, { page, pageSize, q, lineName, stage }) => {
    const { roadmap } = await buildSnapshotFromDb(db, Date.now(), 'roadmap');
    return pageOf(roadmap.filter(row => (!lineName || row.ln === lineName) && (!stage || row.st === stage)
      && (!q || [row.id, row.n, row.sn].join(' ').toLowerCase().includes(q.toLowerCase()))), page, pageSize);
  }),

  readTool({
    name: 'test_plans_list', description: '查询可见项目的测试计划，指定 planId 时读取执行记录及版本。',
    targetEntity: 'rd_test_plans', policyAction: 'test.read',
  }, z.strictObject({
    ...paging, projectId: text.optional(), stage: text.optional(), status: text.optional(),
    q: text.optional(), planId: id.optional(), roundNo: id.optional(), includeArchived: z.boolean().optional(),
  }), async (db, { q, planId, roundNo, ...filters }) => {
    if (planId) return listTestPlanRuns(db, { planId, roundNo, search: q });
    return listTestPlans(db, { ...filters, search: q });
  }),

  readTool({
    name: 'schedule_capacity_list', description: '查询六周人员或团队排期与可用工时。',
    targetEntity: 'rd_ipd_tasks', policyAction: 'ipd.read',
  }, z.strictObject({
    startDate: z.iso.date().optional(), groupBy: z.enum(['member', 'team']).optional(),
    projectId: text.optional(), deptCode: text.optional(), q: text.optional(),
  }), async (db, args) => {
    await projectScope(db)?.requireProject(args.projectId);
    return getIpdScheduleWeeklyLoad(db, args);
  }),

  writeTool({
    name: 'test_run_record', description: '按执行记录编号和预期版本写入测试结果。',
    targetEntity: 'rd_test_plan_runs', invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.testPlanRunRecord,
  }, z.strictObject({
    runId: id, result: z.enum(TEST_RUN_RESULTS), actualNote: z.string().max(4000).optional(), expectedLockVersion: id,
    stepResults: z.array(z.strictObject({
      stepIndex: z.number().int().min(0).max(99), measuredValue: z.number().nullable().optional(),
      minValue: z.number().optional(), maxValue: z.number().optional(),
      unit: z.string().max(32).optional(), note: z.string().max(1000).optional(),
    })).max(100).optional(),
  }), async (db, args, auth, tx) => {
    const data = await recordTestPlanRun(bindModel(db, 'rd_test_plan_runs', tx), args, {
      userId: auth.userId, roleLabel: auth.roles[0], effectiveRoles: auth.roles, rolesVerifiedFromDb: true,
    }, Date.now(), tx);
    return { data, targetId: String(args.runId) };
  }),

  writeTool({
    name: 'insight_idea_create', description: '登记新的洞察创意及建议行动。', targetEntity: 'rd_insights_issues',
    invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.insightsCreate,
  }, z.strictObject({
    title: z.string().trim().min(2).max(300), category: z.enum(INSIGHT_CATEGORIES), severity: z.enum(INSIGHT_SEVERITIES),
    productLine: text.max(120).optional(), modelCode: text.max(120).optional(), sapCode: text.max(120).optional(),
    description: z.string().max(4000).optional(), suggestedAction: z.string().max(2000).optional(),
  }), async (db, args, auth, tx) => {
    const data = await createInsightIssue(bindModel(db, 'rd_insights_issues', tx), args, {
      id: auth.userId, name: auth.displayName,
    });
    return { data, targetId: data.issueCode };
  }),
];
