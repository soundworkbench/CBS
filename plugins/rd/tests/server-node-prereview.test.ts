import { describe, expect, it, vi } from 'vitest';
import type { Database } from '@nocobase/database';
import { createAiPrereviewActions, registerAiPrereviewCollections, runAiPrereviewAudit } from '../src/server/ai-prereview';
import { createNativeProject, DEFAULT_IPD_TEMPLATE_KEY, seedIpdTemplatesAndPreReview, togglePreReviewItem } from '../src/server/ipd';
import { forProjectViewer } from '../src/server/project-scope';
import { createMockDb, makeCtx } from './ai-prereview-fixtures';
import { createSchemaEnforcingMockDb, PDT_ACTOR, TR_EXPERT_ACTOR } from './server-ipd-engine-test-helpers';

vi.mock('@nocobase/database', () => ({ defineCollection: (c: unknown) => c }));

const gates = [
  ['node_1_13', 4], ['node_2_17', 5], ['node_3_10', 2], ['node_3_22', 7],
  ['node_4_9', 2], ['node_4_17', 3], ['node_5_24', 5], ['node_6_15', 3],
] as const;
const project = { id: 17, work_item_id: 'P-17', name: '样例项目', source: 'meegle' };
const user = { id: 20 };
function row(node: string, id: number, verdict: string, veto = false) {
  return {
    id, project_work_item_id: project.work_item_id, node_key: node, item_key: 'item_' + id,
    title: '核验要素 ' + id, sort_order: id, is_veto: veto, verdict, is_checked: verdict === 'pass',
  };
}

function setup(rows: ReturnType<typeof row>[], roleName = 'PMO', source = project.source) {
  const db = createMockDb({ userRoles: [{ userId: user.id, roleName }],
    seedTables: { rd_projects: [{ ...project, source }], rd_prereview_checklists: rows } });
  const actions = createAiPrereviewActions(db);
  async function run(input: Record<string, unknown>) {
    const ctx = makeCtx({ db, user, body: { project_code: project.work_item_id, ...input } });
    await actions.aiPrereviewRun(ctx, async () => {});
    return ctx;
  }
  return { db, run, actions };
}

describe('正式节点实时预审', () => {
  it('旧模板原生项目按八个正式节点读取对应关口或阶段，沿用正式节点审查项阈值', async () => {
    const mock = createSchemaEnforcingMockDb();
    const db = mock as unknown as Database;
    registerAiPrereviewCollections(db);
    await seedIpdTemplatesAndPreReview(db);
    const created = await createNativeProject(db, {
      name: '旧流程样例', lineName: '研发', grade: 'A', templateKey: DEFAULT_IPD_TEMPLATE_KEY,
    }, PDT_ACTOR);
    const rows = mock._tables.get('rd_prereview_checklists')!;
    const stages = ['立项', '需求', '总设计方案', '研发评审', '详细设计方案', 'EVT', 'DVT', 'MP'];
    for (const [index, [nodeKey, threshold]] of gates.entries()) {
      const legacy = rows.filter(r => r.stage === stages[index]);
      expect(legacy).toHaveLength(13);
      if (nodeKey === 'node_5_24') expect(legacy.every(r => r.node_key === 'gate_tr5')).toBe(true);
      for (const item of legacy) item.verdict = 'na';
      for (const item of legacy.filter(r => !r.is_veto).slice(0, threshold)) item.verdict = 'fail';
      const audit = await runAiPrereviewAudit(db, { project_code: created.project.workItemId, nodeKey },
        { userId: '20', numericUserId: 20, name: 'PMO评审员', roles: ['PMO'] });
      expect(audit.run).toMatchObject({ stage_code: nodeKey, overall_verdict: 'failed', veto_fail_count: 0 });
      expect(audit.dimensions[0]).toMatchObject({ totalChecked: 13, failedCount: threshold, passedCount: 13 - threshold });
      expect(audit.run.findings_json.map(f => f.sourceId)).toEqual(legacy.map(r => String(r.id)));
    }
  });

  it('正式节点无记录才回退，同项目旧键和仅有阶段的清单参与否决，其他项目和关口不混入', async () => {
    const nodeKey = 'node_5_24';
    const rows = [
      row('gate_tr5', 1, 'fail', true),
      { ...row('', 2, 'na'), stage: 'DVT' },
      { ...row('gate_tr5a', 3, 'fail', true), stage: 'DVT' },
      { ...row('node_6_15', 4, 'fail', true), stage: 'DVT' },
      { ...row('gate_tr5', 5, 'fail', true), project_work_item_id: 'P-18' },
    ];
    const { db, run } = setup(rows, 'PMO', 'native');
    const ctx = await run({ nodeKey });
    expect(ctx.status).toBe(201);
    expect(ctx.body.data.run).toMatchObject({ stage_code: nodeKey, overall_verdict: 'veto_blocked', veto_fail_count: 1 });
    expect(ctx.body.data.dimensions[0]).toMatchObject({ totalChecked: 2, passedCount: 1 });
    expect(ctx.body.data.run.findings_json.map((f: any) => f.sourceId)).toEqual(['1', '2']);
    db._tables.get('rd_prereview_checklists').push(row(nodeKey, 6, 'pass'));
    const exact = (await run({ nodeKey })).body.data;
    expect(exact.run).toMatchObject({ stage_code: nodeKey, overall_verdict: 'ready', readiness_score: 100 });
    expect(exact.dimensions[0].totalChecked).toBe(1);
  });

  it('按项目和节点隔离 102 条合成要素，各节点只取自己的记录并执行阈值规则', async () => {
    const rows = gates.flatMap(([node, threshold], group) =>
      Array.from({ length: group < 6 ? 13 : 12 }, (_, i) =>
        row(node, group * 100 + i + 1, i < threshold ? 'fail' : 'pass', i === 10)));
    expect(rows).toHaveLength(102);
    const { db, run } = setup([...rows, { ...row('node_2_17', 999, 'fail', true), project_work_item_id: 'P-18' }]);
    for (const [nodeKey, threshold] of gates) {
      const ctx = await run({ nodeKey });
      expect(ctx.status).toBe(201);
      const result = ctx.body.data;
      expect(result.run).toMatchObject({ stage_code: nodeKey, overall_verdict: 'failed', veto_fail_count: 0 });
      expect(result.dimensions[0].failedCount).toBe(threshold);
      expect(result.run.findings_json.map((f: any) => f.sourceId)).toEqual(
        rows.filter(r => r.node_key === nodeKey).map(r => String(r.id)));
      expect(result.vetoItems).toHaveLength(1);
      expect(result.briefMarkdown).toContain('评审不通过');
      const first = db._tables.get('rd_prereview_checklists').find((r: any) => r.node_key === nodeKey);
      first.verdict = 'na';
      const below = await run({ stage_code: nodeKey });
      expect(below.body.data.run.overall_verdict).toBe('conditional_pass');
      expect(below.body.data.dimensions[0].failedCount).toBe(threshold - 1);
    }
  });

  it('否决阻断优先，不适用按通过计，待核验数量与历史状态可复核', async () => {
    const nodeKey = 'node_2_17';
    const { db, run, actions } = setup([row(nodeKey, 1, 'blocked', true), row(nodeKey, 2, 'na'),
      row(nodeKey, 3, 'pending'), row(nodeKey, 4, 'pending')]);
    const veto = await run({ stage_code: 'CDCP' });
    expect(veto.body.data.run).toMatchObject({ stage_code: nodeKey, overall_verdict: 'veto_blocked', veto_fail_count: 1 });
    const rows = db._tables.get('rd_prereview_checklists');
    rows[0].verdict = 'not_applicable';
    const pending = (await run({ nodeKey })).body.data;
    expect(pending.run).toMatchObject({ overall_verdict: 'pending', readiness_score: 50 });
    expect(pending.briefMarkdown).toContain('待核验 2 项');
    expect(pending.vetoItems[0]).toMatchObject({ passed: true, verdict: 'na' });
    rows[2].verdict = rows[3].verdict = 'pass';
    const ready = (await run({ nodeKey })).body.data;
    expect(ready.run).toMatchObject({ overall_verdict: 'ready', readiness_score: 100 });
    expect(ready.topRisks).toEqual([]);
    expect(ready.briefCsv).toContain('不适用');
    const history = makeCtx({ db, user, query: { stage_code: nodeKey, project_code: project.work_item_id } });
    await actions.aiPrereviewHistoryList(history, async () => {});
    expect(history.body.data.total).toBe(3);
    const brief = makeCtx({ db, user, query: { run_id: String(pending.run.id) } });
    await actions.aiPrereviewBriefGet(brief, async () => {});
    expect(brief.body.data.briefMarkdown).toContain('待核验 2 项');
    expect(brief.body.data.run.findings_json.map((f: any) => f.status)).toEqual(['na', 'na', 'pending', 'pending']);
    expect((await run({ nodeKey: 'node_4_9' })).body.data.run.overall_verdict).toBe('pending');
    expect((await run({ nodeKey: 'node_1_14' })).status).toBe(400);
    expect((await run({ nodeKey, stage_code: 'TR5' })).status).toBe(400);
    expect((await setup([], 'rd_viewer').run({ nodeKey })).status).toBe(403);
  });

  it.each(['meegle', 'external'])('%s 项目本地勾选、审计和预审不写外部队列', async source => {
    const mock = createSchemaEnforcingMockDb();
    const db = mock as unknown as Database;
    registerAiPrereviewCollections(db);
    const nodeKey = 'node_4_9';
    const projectId = project.work_item_id;
    mock._tables.set('rd_projects', [{ ...project, source }]);
    mock._tables.set('rd_workflow_nodes', [{ project_work_item_id: projectId, node_key: nodeKey,
      status: 'pre_review', lock_version: 2, source, owner_role: '项目经理' }]);
    mock._tables.set('rd_prereview_checklists', [row(nodeKey, 51, 'pending')]);
    const input = { projectId, nodeKey, expectedLockVersion: 2, itemKey: 'item_51', isChecked: true };
    const scoped = forProjectViewer(db, { userId: 'other', roles: ['rd_member'] });
    await expect(togglePreReviewItem(scoped, input, TR_EXPERT_ACTOR)).rejects.toMatchObject({ status: 403 });
    await expect(togglePreReviewItem(db, input, { role: 'rd_viewer', userId: 'viewer' }))
      .rejects.toMatchObject({ status: 403 });
    const before = structuredClone(mock._tables);
    const collections = vi.spyOn(mock, 'getCollection');
    const result = await togglePreReviewItem(db, input, TR_EXPERT_ACTOR);
    expect(result.nodeLockVersion).toBe(3);
    expect(result.criterion.verdict).toBe('pass');
    await expect(togglePreReviewItem(db, input, TR_EXPERT_ACTOR)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    const audit = await runAiPrereviewAudit(db, { project_code: projectId, nodeKey },
      { userId: '20', numericUserId: 20, name: 'PMO评审员', roles: ['PMO'] });
    expect(audit.run.overall_verdict).toBe('ready');
    expect(mock._tables.get('rd_node_audit_logs')).toHaveLength(1);
    expect(mock._tables.get('rd_ai_prereview_runs')).toHaveLength(1);
    const changed = [...mock._tables.keys()].filter(key =>
      JSON.stringify(before.get(key)) !== JSON.stringify(mock._tables.get(key)));
    expect(changed.sort()).toEqual(['rd_ai_prereview_runs', 'rd_node_audit_logs', 'rd_prereview_checklists', 'rd_workflow_nodes']);
    expect(collections.mock.calls.map(([name]) => name).join(' ')).not.toMatch(/outbox|feishu|meegle/);
    expect(mock._executedSqls).toEqual([]);
  });
});
