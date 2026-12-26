import { describe, expect, it, vi } from 'vitest';
import { registerAiPrereviewCollections } from '../src/server/ai-prereview/collections';
import {
  approveTrGate, bindNodeDeliverable, createNativeProject, evaluateTrGateReadiness,
  rematchLegacyProjectsToTemplate, rollbackProjectTemplateRematch, seedIpdTemplatesAndPreReview,
  TREND_DEV_FLOW_TEMPLATE, updateWorkflowNode,
} from '../src/server/ipd';
import { signFormalReview, startFormalReview } from '../src/server/ipd/formal-review';
import { rounds } from '../src/server/ipd/formal-review-state';
import { getReviewRolePolicy } from '../src/server/ipd/review-role-policy-service';
import { PDT_ACTOR, satisfyGateDeliverablesAndChecklist } from './server-ipd-engine-test-helpers';
import { actors, captureOutbound, projects, schemaFixture } from './helpers/cbs2-l0-fixture';

vi.mock('@nocobase/database', () => ({ defineCollection: (def: unknown) => def }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

describe('P0-R04 项目流转', () => {
  it('L0-P09 预演不落库，重配后回退恢复原活动节点', async () => {
    const { db, model, rows, mock } = schemaFixture();
    const projectId = projects.A;
    const legacy = { work_item_id: projectId, name: 'Project A', stage: '立项', status: 'open',
      source: 'meegle', lock_version: 1, template_name: '旧流程', template_key: 'old' };
    await model('rd_projects').create(legacy);
    const node = await model('rd_workflow_nodes').create({
      project_work_item_id: projectId, node_key: 'legacy', status: 'in_progress', lock_version: 1,
    });
    const active = () => rows('rd_workflow_nodes').filter(n => !n.archived && !n.is_summary && n.status === 'in_progress');
    const template = TREND_DEV_FLOW_TEMPLATE;
    const options = { projectIds: [projectId], targetTemplate: template.name };
    const before = structuredClone(mock._tables);
    const preview = await rematchLegacyProjectsToTemplate(db, { ...options, dryRun: true }, actors.admin);
    expect(preview.items).toMatchObject([{ targetTemplateKey: template.templateKey, activeNodesCount: 1 }]);
    expect(mock._tables).toEqual(before);
    await rematchLegacyProjectsToTemplate(db, { ...options, dryRun: false }, actors.admin);
    expect(rows('rd_projects')[0].template_key).toBe(template.templateKey);
    expect(active().map(n => n.node_key)).toEqual(['node_2_1']);
    await rollbackProjectTemplateRematch(db, { projectId, dryRun: false }, actors.admin);
    expect(rows('rd_projects')[0]).toMatchObject({ template_key: 'old', template_name: '旧流程', stage: legacy.stage });
    expect(active()).toMatchObject([{ id: node.id, node_key: 'legacy', project_work_item_id: projectId }]);
  });

  it('L0-P17 必交、自审、合格后继与幂等键范围', async () => {
    const { db, model, rows } = schemaFixture();
    await seedIpdTemplatesAndPreReview(db);
    const materialCode = '5016007300';
    const { project } = await createNativeProject(db, {
      name: 'Project A', lineName: '测试线', grade: 'B', templateKey: 'pdp_demo_v1', planningProductCode: materialCode,
    }, PDT_ACTOR);
    const projectId = project.workItemId;
    const nodeKey = 'gate_tr5';
    const target = { projectId, nodeKey };
    const lock = await satisfyGateDeliverablesAndChecklist({
      db, ...target, stage: 'DVT', materialCode, submitterActor: PDT_ACTOR,
    });
    const started = await updateWorkflowNode(db, { ...target, expectedLockVersion: lock, status: 'in_progress' }, PDT_ACTOR);
    const pending = await updateWorkflowNode(db, {
      ...target, expectedLockVersion: started.node.lockVersion, status: 'pre_review',
    }, PDT_ACTOR);
    const deliverableName = 'DVT示例材料4';
    const where = { project_work_item_id: projectId, node_key: nodeKey, deliverable_name: deliverableName };
    expect(await model('rd_node_deliverables').destroy({ where })).toBe(1);
    const readiness = await evaluateTrGateReadiness(db, projectId, nodeKey);
    expect(readiness.blockers).toMatchObject([{ source: 'deliverable' }]);
    const decision = { decision: 'approve' as const, idempotencyKey: 'l0-gate-approval' };
    await expect(approveTrGate(db, projectId, nodeKey, actors.approver, {
      ...decision, expectedLockVersion: pending.node.lockVersion,
    })).rejects.toMatchObject({ status: 409, code: 'TR_GATE_BLOCKED' });
    const restored = await bindNodeDeliverable(db, {
      ...target, deliverableName, artifactKind: 'document', artifactRefId: 'DOC-L0', isRequired: true,
    }, PDT_ACTOR);
    const input = { ...decision, expectedLockVersion: restored.nodeLockVersion };
    await expect(approveTrGate(db, projectId, nodeKey, PDT_ACTOR, input))
      .rejects.toMatchObject({ status: 403, code: 'SOD_VIOLATION' });
    const approve = () => approveTrGate(db, projectId, nodeKey, actors.approver, input);
    const nodes = () => rows('rd_workflow_nodes');
    const live = () => nodes().filter(n => !n.is_summary && n.status === 'in_progress').map(n => n.node_key);
    const original = new Set(live());
    const result = await approve();
    const successors = ['release_early_sales', 'release_mfg_pack'];
    expect(result.node).toMatchObject({ status: 'done', lockVersion: input.expectedLockVersion + 1 });
    expect(result.activatedNextNodeKeys.sort()).toEqual(successors);
    expect(live().filter(key => !original.has(key)).sort()).toEqual(successors);
    const committed = structuredClone(nodes());
    expect((await approve()).idempotentReplay).toBe(true);
    await expect(approveTrGate(db, projectId, nodeKey, actors.approver, { ...input, idempotencyKey: 'l0-stale' }))
      .rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
    await expect(approveTrGate(db, projectId, 'gate_tr6', actors.approver, input))
      .rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });
    expect(nodes()).toEqual(committed);
    expect(rows('rd_ipd_agent_events')).toMatchObject([{ event_type: 'gate_decided', node_key: nodeKey }]);
  });
});

const target = { projectId: projects.A, nodeKey: 'node_3_10' };
const round = { ...target, roundNo: 1 };
const owner = actors.approver;
const first = actors.member;
const second = { ...first, userId: '107' };

async function formalFixture() {
  const { db, model, rows } = schemaFixture();
  const { app, send } = captureOutbound();
  registerAiPrereviewCollections(db);
  const users = db.collection({ name: 'users', fields: [] }).model;
  for (const { userId } of [owner, first, second]) {
    await users.create({ id: Number(userId) });
    await model('rolesUsers').create({ userId, roleName: userId === owner.userId ? 'rd_pmo' : 'rd_member' });
  }
  const project = await model('rd_projects').create({
    work_item_id: projects.A, name: 'Project A', source: 'native', status: 'open',
    project_members: [owner, first, second].map(({ userId }) => ({ userId })),
  });
  const scope = { project_work_item_id: projects.A, node_key: target.nodeKey };
  await model('rd_workflow_nodes').create({
    ...scope, node_type: 'gate', status: 'in_progress', lock_version: 1, source: 'native',
    raw_json: { deliverables: ['方案'] },
  });
  for (const node_key of ['node_1_13', 'node_2_17']) {
    await model(rounds).create({ project_id: projects.A, node_key, round_no: 1, status: 'passed' });
  }
  for (const item_key of ['v', 'r']) {
    await model('rd_prereview_checklists').create({ ...scope, item_key, title: item_key, is_veto: item_key === 'v' });
  }
  await model('rd_ai_prereview_runs').create({
    project_id: project.id, project_code: projects.A, stage_code: target.nodeKey,
    overall_verdict: 'ready', veto_fail_count: 0, readiness_score: 100, created_at: new Date(1000),
  });
  const state = () => ({
    round: rows(rounds).find(r => r.node_key === target.nodeKey)?.status,
    node: rows('rd_workflow_nodes')[0].status,
  });
  return { db, app, send, state };
}

describe('L0-P16 正式评审', () => {
  it.each(['pass', 'fail'])('角色表决与总体结论 %s', async overallDecision => {
    const { db, app, send, state } = await formalFixture();
    expect((await getReviewRolePolicy(db)).requireFullRoleSignoffWithoutReject).toBe(true);
    const started = await startFormalReview(db, { ...target, expectedLockVersion: 1, roleAssessments: [
      { roleKey: 'product_manager', reviewerIds: [first.userId] },
      { roleKey: 'system_engineer', reviewerIds: [second.userId] },
    ] }, owner, app);
    expect(send.mock.calls.map(([m]) => m.recipientUserId).sort()).toEqual([first.userId, second.userId]);
    expect(state()).toEqual({ round: 'pending', node: 'pre_review' });
    await expect(updateWorkflowNode(db, { ...target, expectedLockVersion: started.nodeLockVersion, status: 'done' }, owner))
      .rejects.toMatchObject({ status: 409, code: 'FORMAL_REVIEW_LOCKED' });
    const pass = () => signFormalReview(db, { ...round, overallDecision: 'pass' }, owner);
    const incomplete = { status: 409, code: 'ROLE_SIGNOFF_INCOMPLETE' };
    await signFormalReview(db, { ...round, roleKey: 'product_manager', decision: 'yes' }, first);
    await expect(pass()).rejects.toMatchObject(incomplete);
    const approved = overallDecision === 'pass';
    await signFormalReview(db, { ...round, roleKey: 'system_engineer', decision: approved ? 'yes' : 'no' }, second);
    if (!approved) await expect(pass()).rejects.toMatchObject(incomplete);
    expect(state()).toEqual({ round: 'pending', node: 'pre_review' });
    const result = await signFormalReview(db, { ...round, overallDecision }, owner);
    expect(result.report).toMatchObject({ passed: approved, overallDecision, failedRoles: approved ? [] : ['system_engineer'] });
    expect(state()).toEqual(approved ? { round: 'passed', node: 'done' } : { round: 'returned', node: 'in_progress' });
  });

  it.each(['pass', 'fail'])('逐项签署，否决项 %s 在末票才汇总', async verdict => {
    const { db, app, state } = await formalFixture();
    await startFormalReview(db, { ...target, expectedLockVersion: 1, assignments: [
      { itemKey: 'v', reviewerUserIds: [first.userId] }, { itemKey: 'r', reviewerUserIds: [second.userId] },
    ] }, owner, app);
    const early = await signFormalReview(db, { ...round, itemKey: 'v', verdict, opinion: '验证记录' }, first);
    expect(early.report).toBeNull();
    expect(state()).toEqual({ round: 'pending', node: 'pre_review' });
    const last = await signFormalReview(db, { ...round, itemKey: 'r', verdict: 'pass' }, second);
    const passed = verdict === 'pass';
    expect(last.report).toMatchObject({ passed, vetoFailures: passed ? 0 : 1, elements: [{ verdict }, { verdict: 'pass' }] });
    expect(state()).toEqual(passed ? { round: 'passed', node: 'done' } : { round: 'returned', node: 'blocked' });
  });
});
