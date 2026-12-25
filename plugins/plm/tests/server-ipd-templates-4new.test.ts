import type { Database } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import {
  CBB_FLOW_TEMPLATE, CUSTOMER_FLOW_TEMPLATE, PRE_RESEARCH_FLOW_TEMPLATE as research,
  PRODUCT_DEV_FLOW_TEMPLATE, PRODUCT_IMPROVEMENT_FLOW_TEMPLATE as improvement,
  SOFTWARE_FLOW_TEMPLATE, TREND_DEV_FLOW_TEMPLATE as trend, createNativeProject, evaluateTrGateReadiness,
  BUILTIN_IPD_TEMPLATES, PUBLIC_RD_TASK_FLOW_TEMPLATE, mapProjectRow, mapTemplateRow, seedIpdTemplatesAndPreReview,
  updateWorkflowNode,
} from '../src/server/ipd';
import { assertUpstreamReviews, rounds } from '../src/server/ipd/formal-review-state';
import { loadIpdProjectDetail } from '../src/server/ipd/ipd-project-queries';
import { projectPlans } from '../src/server/ipd/stage-baseline-service';
import { buildSnapshotFromDb } from '../src/server/project-snapshot';
import { calculatePlanCompletionRate, PLAN_REVIEWS } from '../src/shared/ipd/planCompletionRate';
import { isReviewNodeKey } from '../src/shared/ai-prereview';
import { IpdPhaseKeySchema } from '../src/shared/ipd/types';
import {
  getProjectStagesForTemplate, normalizeProjectStage, PRODUCT_DEV_CORE_GATE_KEYS, stageTemplateKey,
} from '../src/shared/projectStages';
import { createSchemaEnforcingMockDb, PDT_ACTOR } from './server-ipd-engine-test-helpers';

vi.mock('@nocobase/database', () => ({ defineCollection: (def: unknown) => def }));

function fixture() {
  const mock = createSchemaEnforcingMockDb();
  const db = mock as unknown as Database;
  return { db, rows: (table: string) => mock._tables.get(table)! };
}
const input = { name: '合成模板项目', lineName: '合成产品线', grade: 'S' as const };
const start = '2027-01-01';
const end = '2027-09-01';
const variants = [
  { template: trend, name: '趋势开发流程', key: 'ipd_trend_dev_v1', offset: 1, count: 131, gates: 16 },
  { template: improvement, name: '产品改进流程', key: 'ipd_product_improvement_v1', offset: 2, count: 114, gates: 15 },
];

it.each([
  { key: PRODUCT_DEV_FLOW_TEMPLATE.templateKey, offset: 0 },
  { key: null, offset: 0 },
  { key: 'legacy', offset: 0 },
  ...variants,
])('requires upstream reviews with sparse workflow rows for $key', async ({ key, offset }) => {
  const { db } = fixture();
  await db.getCollection('rd_projects')!.model.create({ work_item_id: 'A', template_key: key });
  const missing = PLAN_REVIEWS.slice(offset, 3).map(r => r.nodeKey);
  const check = (target: { nodeKey: string } | { slotKey: string }) => assertUpstreamReviews(db, 'A', target, undefined);
  await expect(check({ slotKey: 'C3' })).rejects.toMatchObject({ status: 409, details: { missing } });
  const nodes = db.getCollection('rd_workflow_nodes')!.model;
  await nodes.create({ project_work_item_id: 'A', node_key: missing[0], is_tailored_out: true });
  if (offset === 0) await nodes.create({ project_work_item_id: 'A', node_key: missing[1], archived: true });
  for (const target of [{ nodeKey: 'node_4_1' }, { slotKey: 'C3' }]) {
    if (missing.length === 1) await expect(check(target)).resolves.toBeUndefined();
    else await expect(check(target)).rejects.toMatchObject({ status: 409, details: { missing: missing.slice(1) } });
  }
});

describe.each(variants)('$name', ({ template, name, key, offset, count, gates }) => {
  const reviews = PLAN_REVIEWS.slice(offset);
  const first = reviews[0];
  it('keeps only the selected phases, linked nodes, rules and review decisions', () => {
    expect(template).toMatchObject({ name, templateKey: key });
    expect(stageTemplateKey({ tpl: name })).toBe(key);
    expect(template.phases.map(p => p.key)).toEqual(reviews.map(r => r.stageKey));
    expect(getProjectStagesForTemplate(key).map(p => p.key)).toEqual(reviews.map(r => r.stageKey));
    expect(normalizeProjectStage('立项', '', '', key).key).toBe(first.stageKey);
    expect(normalizeProjectStage('试产PVT', '', '', key).key).toBe('release');
    expect(template.nodes).toHaveLength(count);
    expect(template.nodes.filter(n => n.nodeType === 'gate')).toHaveLength(gates);
    expect(template.nodes.filter(n => PRODUCT_DEV_CORE_GATE_KEYS.has(n.nodeKey)).map(n => n.nodeKey))
      .toEqual(reviews.map(r => r.nodeKey));
    const keys = new Set(template.nodes.map(n => n.nodeKey));
    for (const node of template.nodes) {
      expect([...node.predecessors, ...node.successors, node.parentNodeKey].every(k => !k || keys.has(k))).toBe(true);
    }
    const omitted = ['立项', '需求'].slice(0, offset);
    expect(template.criteria).toHaveLength(PRODUCT_DEV_FLOW_TEMPLATE.criteria.length - 13 * offset);
    expect(template.criteria.every(c => !omitted.includes(c.stage) && !omitted.includes(c.crossStageRef?.split(':')[0] ?? ''))).toBe(true);
    expect(template.deliverables.every(d => !omitted.includes(d.stage))).toBe(true);
    const old = mapTemplateRow({ template_key: key,
      deliverables_schema_json: template.deliverables.map(d => ({ ...d, deliveryTiming: undefined })) });
    expect(old.deliverables.find(d => d.name === '研发评审决议')?.deliveryTiming).toBe('post_review_auto_archive');
    expect(PRODUCT_DEV_FLOW_TEMPLATE.nodes).toHaveLength(144);
  });

  it('starts at its first phase and requires real upstream approvals for nodes and C slots', async () => {
    const { db, rows } = fixture();
    await seedIpdTemplatesAndPreReview(db);
    const options = { ...input, templateKey: key };
    await expect(createNativeProject(db, { ...options, milestonePlannedEnds: { node_1_13: end } }, PDT_ACTOR))
      .rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(rows('rd_projects')).toHaveLength(0);
    const created = await createNativeProject(db, { ...options, milestonePlannedEnds: { node_6_15: end } }, PDT_ACTOR);
    const id = created.project.workItemId;
    expect(created.project).toMatchObject({ stage: template.phases[0].label, plannedReleaseDate: end });
    expect(created.nodes).toHaveLength(count);
    expect((await buildSnapshotFromDb(db)).projects[0].stageSummaries?.map(s => s.key))
      .toEqual(reviews.map(r => r.stageKey));
    const check = (target: { nodeKey: string } | { slotKey: string }) => assertUpstreamReviews(db, id, target, undefined);
    await expect(check(first)).resolves.toBeUndefined();
    await expect(check({ slotKey: 'C' + offset })).resolves.toBeUndefined();
    for (const target of [reviews[1], { slotKey: 'C' + (offset + 1) }]) {
      await expect(check(target)).rejects.toMatchObject({ status: 409, details: { missing: [first.nodeKey] } });
    }
    const node = rows('rd_workflow_nodes').find(n => n.node_key === first.nodeKey)!;
    for (const field of ['archived', 'is_tailored_out']) {
      node[field] = true;
      await expect(check(reviews[1])).resolves.toBeUndefined();
      node[field] = false;
    }
    await db.getCollection(rounds)!.model.create({ project_id: id, node_key: first.nodeKey, round_no: 1, status: 'passed' });
    await expect(check(reviews[1])).resolves.toBeUndefined();
    await expect(check({ slotKey: 'C6' })).rejects.toMatchObject({ details: { missing: reviews.slice(1).map(r => r.nodeKey) } });
  });

  it('scores from project start by key and by legacy name in the shared engine and baseline service', async () => {
    const { db } = fixture();
    const nodes = reviews.map(({ nodeKey }, i) => ({
      nodeKey, status: 'done', plannedEnd: '2027-0' + (i + 2) + '-01', actualEnd: '2027-0' + (i + 2) + '-01',
    }));
    for (const identity of [{ templateKey: key }, { templateName: name }, { templateName: offset === 1 ? '趋势项目' : '老产品改进' }]) {
      const expected = { rate: 100, t0: start, scoredCount: reviews.length, totalCount: reviews.length, anomalies: [] };
      const summary = calculatePlanCompletionRate({ nodes, scheduledStart: start, asOf: end, ...identity });
      expect(summary).toMatchObject(expected);
      expect(summary.items.filter(item => item.applicable)[0]).toMatchObject({ base: start, nodeKey: first.nodeKey });
      const open = calculatePlanCompletionRate({ nodes: nodes.map(n => ({ ...n, status: 'not_started' })),
        scheduledStart: start, asOf: '2027-03-04', ...identity });
      expect(open).toMatchObject({ scoredCount: 1, rate: 50, anomalies: [] });
      const plans = await projectPlans(db, [{ work_item_id: 'A', template_name: identity.templateName,
        template_key: identity.templateKey, stage: '发布', raw_json: { roadmap: { start } } }],
      nodes.map(n => ({ project_work_item_id: 'A', node_key: n.nodeKey, planned_end: n.plannedEnd,
        actual_end: n.actualEnd, status: n.status })));
      expect(plans.get('A')?.planCompletionSummary).toMatchObject(expected);
    }
  });
});

describe('预研及轻量流程', () => {
  it('存量库仅补入公共研发任务流程，重复启动保留已有模板配置', async () => {
    const { db, rows } = fixture();
    const key = 'ipd_public_rd_task_v1';
    await seedIpdTemplatesAndPreReview(db, BUILTIN_IPD_TEMPLATES.filter(t => t.templateKey !== key));
    const templates = rows('rd_ipd_templates');
    templates[0].name = '已配置的流程名称';
    const previous = structuredClone(templates);
    expect(previous).toHaveLength(8);
    expect(await seedIpdTemplatesAndPreReview(db)).toMatchObject({ insertedTemplates: 1, skippedTemplates: 8 });
    expect(templates.filter(t => t.template_key !== key)).toEqual(previous);
    expect(templates.find(t => t.template_key === key)).toMatchObject({
      name: '公共研发任务流程', deliverables_schema_json: [], criteria_schema_json: [], guardrails_json: [],
    });
    expect(await seedIpdTemplatesAndPreReview(db)).toMatchObject({ insertedTemplates: 0, skippedTemplates: 9 });
    expect(templates).toHaveLength(9);
  });

  it('公共研发任务可不排期建项，三个普通节点无需交付件或评审，收尾可跳过', async () => {
    const { db, rows } = fixture();
    await seedIpdTemplatesAndPreReview(db);
    const created = await createNativeProject(db, { ...input, templateKey: 'ipd_public_rd_task_v1' }, PDT_ACTOR);
    expect(created).toMatchObject({ activeNodeCount: 3, tailoredOutNodeCount: 0, checklistItemCount: 0,
      project: { stage: '启动', plannedReleaseDate: null, templateName: '公共研发任务流程' } });
    expect(created.nodes.map(n => [n.nodeKey, n.code, n.name, n.stageLabel, n.status])).toEqual([
      ['node_pub_1', '1.1', '任务范围确认', '启动', 'in_progress'],
      ['node_pub_2', '2.1', '日常研发任务与工时归集', '执行', 'not_started'],
      ['node_pub_3', '3.1', '总结与归档', '收尾', 'not_started'],
    ]);
    expect(rows('rd_projects')[0].missing_deliverables_count).toBe(0);
    const projectId = created.project.workItemId;
    const detail = await loadIpdProjectDetail(db, projectId);
    expect(detail.nodes).toHaveLength(3);
    for (const node of detail.nodes) {
      expect(node).toMatchObject({ ownerRole: '项目经理', nodeType: 'activity', criteria: [], deliverables: [] });
      expect(isReviewNodeKey(node.nodeKey)).toBe(false);
      expect(node.preReviewStage).toBeFalsy();
      expect(node.autoRules ?? []).toEqual([]);
      const status = node.nodeKey === 'node_pub_3' ? 'skipped' : 'done';
      const updated = await updateWorkflowNode(db, { projectId, nodeKey: node.nodeKey, status,
        expectedLockVersion: node.lockVersion }, { userId: 'test-pm', role: '项目经理' });
      expect(updated.node.status).toBe(status);
    }
    const snap = await buildSnapshotFromDb(db);
    expect(snap.projects[0].stageSummaries?.map(s => [s.stage, s.status])).toEqual([
      ['启动', 'passed'], ['执行', 'passed'], ['收尾', 'not_applicable'],
    ]);
  });

  it('preserves the serial graph, owners and required flags from creation through detail and snapshot', async () => {
    const { db, rows } = fixture();
    expect(research).toMatchObject({ templateKey: 'ipd_pre_research_v1', name: '预研开发流程' });
    expect(research.phases.map(p => IpdPhaseKeySchema.parse(p.key))).toEqual(['pr_charter', 'pr_scheme', 'pr_prototype']);
    expect(research.nodes.map(n => n.nodeKey)).toEqual(['pr_1_0', 'pr_1_1', 'pr_1_2', 'pr_1_3', 'pr_2_0', 'pr_2_1',
      'pr_2_2', 'pr_3_0', 'pr_3_1', 'pr_3_2', 'pr_3_3', 'pr_3_4']);
    expect(research.nodes.filter(n => n.nodeType === 'gate').map(n => n.nodeKey)).toEqual(['pr_1_3', 'pr_2_2', 'pr_3_3']);
    expect(research.nodes.filter(n => n.isSummary).map(n => n.nodeKey)).toEqual(['pr_1_0', 'pr_2_0', 'pr_3_0']);
    research.nodes.forEach((n, i, all) => {
      expect(n.predecessors).toEqual(i ? [all[i - 1].nodeKey] : []);
      expect(n.successors).toEqual(i + 1 < all.length ? [all[i + 1].nodeKey] : []);
      expect(n.ownerRole).toBe([0, 3, 6, 10, 11].includes(i) ? '项目经理' : '系统工程师');
      expect(normalizeProjectStage(n.phaseLabel, n.code, n.name, research.templateKey).key).toBe(n.phaseKey);
    });
    const required = ['预研任务书（基线）', '技术路线（基线）', '预研方案导入决策'];
    expect(research.deliverables.filter(d => d.isRequired).map(d => d.name)).toEqual(required);
    await seedIpdTemplatesAndPreReview(db);
    const { project } = await createNativeProject(db, { ...input, templateKey: research.templateKey,
      milestonePlannedEnds: { pr_1_3: start, pr_3_3: end } }, PDT_ACTOR);
    expect(project.plannedReleaseDate).toBe(end);
    expect(rows('rd_projects')[0].missing_deliverables_count).toBe(3);
    const detail = await loadIpdProjectDetail(db, project.workItemId);
    expect(detail.nodes.map(n => n.deliverables.filter(d => !d.isRequired).length)).toEqual([0, 6, 2, 1, 0, 10, 0, 0, 7, 7, 0, 1]);
    expect(detail.nodes.find(n => n.nodeKey === 'pr_1_1')?.status).toBe('in_progress');
    const verdict = await evaluateTrGateReadiness(db, project.workItemId, 'pr_1_3');
    expect(verdict.blockers.map(b => b.label)).toEqual(['必交交付件：预研任务书（基线）']);
    const snap = await buildSnapshotFromDb(db);
    expect(snap.projects[0].stageSummaries?.map(s => s.stage)).toEqual(['立项', '方案', '原型']);
    expect(snap.workflows[project.workItemId].nodes.flatMap(n => n.dv.filter(d => d.r).map(d => d.n))).toEqual(required);
  });

  it.each([research, CUSTOMER_FLOW_TEMPLATE, SOFTWARE_FLOW_TEMPLATE, CBB_FLOW_TEMPLATE, PUBLIC_RD_TASK_FLOW_TEMPLATE])(
    'does not require product reviews for $name', async template => {
      const { db } = fixture();
      expect(stageTemplateKey({ tpl: template.name })).toBe(template.templateKey);
      for (const identity of [{ template_key: template.templateKey }, { template_name: template.name }]) {
        const plans = await projectPlans(db, [{ ...identity, work_item_id: 'A', stage: template.phases[0].label }], []);
        expect(plans.get('A')?.planCompletionSummary).toMatchObject({ rate: null, totalCount: 0, anomalies: [] });
      }
      const node = template.nodes.at(-1)!;
      const created = await createNativeProject(db, { ...input, templateKey: template.templateKey,
        milestonePlannedEnds: { [node.nodeKey]: end } }, PDT_ACTOR);
      expect(created.project.plannedReleaseDate).toBe(end);
      expect(created.nodes.at(-1)?.plannedEnd).toBe(end);
    });

  it('upgrades only the legacy name, keeps node IDs and adds missing templates exactly once', async () => {
    const { db, rows } = fixture();
    const key = 'ipd_customer_custom_v1';
    const old = '客户定制流程';
    const name = '应用开发流程';
    const legacy = { template_key: key, template_name: old, work_item_id: 'A' };
    await db.getCollection('rd_projects')!.model.create(legacy);
    await db.getCollection('rd_projects')!.model.create({ ...legacy, work_item_id: 'B', template_name: '自建流程' });
    await db.getCollection('rd_ipd_templates')!.model.create({ template_key: key, name: old, version: '2.0' });
    expect(mapTemplateRow({ template_key: key, name: old }).name).toBe(name);
    expect(mapProjectRow(legacy).templateName).toBe(name);
    expect((await buildSnapshotFromDb(db)).projects[0].tpl).toBe(name);
    expect(stageTemplateKey({ tpl: old })).toBe(key);
    expect(CUSTOMER_FLOW_TEMPLATE.nodes.map(n => n.nodeKey)).toEqual([
      'customer_1_1', 'customer_2_1', 'customer_2_2', 'customer_3_1', 'customer_4_1', 'customer_5_1', 'customer_6_1', 'customer_7_1',
    ]);
    expect(await seedIpdTemplatesAndPreReview(db)).toMatchObject({ insertedTemplates: 8, skippedTemplates: 1 });
    expect(await seedIpdTemplatesAndPreReview(db)).toMatchObject({ insertedTemplates: 0, skippedTemplates: 9 });
    expect(rows('rd_ipd_templates')[0]).toMatchObject({ template_key: key, name, version: '2.0' });
    expect(rows('rd_projects').map(p => p.template_name)).toEqual([name, '自建流程']);
  });
});
