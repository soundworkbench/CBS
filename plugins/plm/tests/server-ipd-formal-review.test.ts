import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import { attachmentBindings, notificationBindings } from '../../workbench-shell/src/shared/server-registry';
import { notification, type NotificationInput } from '../../workbench-shell/src/shared/notifications';
import { registerAiPrereviewCollections } from '../src/server/ai-prereview/collections';
import { AI_PREREVIEW_STAGE_CODES, REVIEW_THRESHOLDS } from '../src/shared/ai-prereview';
import { forProjectViewer } from '../src/server/project-scope';
import { registerDeliverableDomain } from '../src/server/ipd/deliverable-attachments';
import { updateWorkflowNode } from '../src/server/ipd/workflow-node-service';
import { loadNodeAgentDrawer, saveNodeDeliverableContent } from '../src/server/ipd/node-agent-drawer-service';
import { resolveNodeDeliverables, reviewDeliverables } from '../src/server/ipd/node-deliverables';
import { getFormalReview, signFormalReview, startFormalReview, summarizeReview } from '../src/server/ipd/formal-review';
import { rounds, signatures } from '../src/server/ipd/formal-review-state';
import { getReviewRolePolicy, saveReviewRolePolicy } from '../src/server/ipd/review-role-policy-service';
import { createSchemaEnforcingMockDb } from './server-ipd-engine-test-helpers';
import { buildSnapshotFromDb } from '../src/server/project-snapshot';
import { loadIpdProjectDetail } from '../src/server/ipd/ipd-project-queries';
import { listProjectDocs, previewProjectDeliverable } from '../src/server/ipd/project-docs-service';
import { approveTrGate, evaluateTrGateReadiness } from '../src/server/ipd/tr-gate-service';
import { createIpdEngineActions } from '../src/server/plugin-ipd-actions';
import { configCollections } from '../src/server/admin-config/collections';
import { listIpdTemplatesAdmin, saveIpdTemplateAdmin } from '../src/server/ipd/template-admin-service';
import { makeAccessCtx } from './fixtures/access-control-db';

vi.mock('@nocobase/database', () => ({ defineCollection: (def: unknown) => def }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));
const target = { projectId: 'P-4', nodeKey: 'node_3_10' };
const scope = { project_work_item_id: target.projectId, node_key: target.nodeKey };
const owner = { userId: '7', role: 'PMO' };
const first = { userId: '8', role: 'rd_member' };
const second = { userId: '9', role: 'rd_member' };
const input = { ...target, expectedLockVersion: 1, assignments: [
  { itemKey: 'v', reviewerUserIds: [8, '8', '9'] }, { itemKey: 'r', reviewerUserIds: ['8'] },
] };
const reply = { ...target, roundNo: 1, itemKey: 'v', verdict: 'pass' };

async function fixture(source = 'meegle') {
  const mock = createSchemaEnforcingMockDb();
  const db = mock as unknown as Database;
  registerAiPrereviewCollections(db);
  const users = db.collection({ name: 'users', fields: [{ name: 'disabled', type: 'boolean' }] }).model;
  for (const id of [7, 8, 9, 10, 11, 12]) await users.create({ id, disabled: id === 12 });
  const model = (table: string) => db.getCollection(table)!.model;
  const rows = (table: string) => mock._tables.get(table)!;
  const project = await model('rd_projects').create({
    work_item_id: target.projectId, name: '样例项目', source, status: 'open',
    project_members: [owner, first, second].map(({ userId }) => ({ userId })),
  });
  await model('rd_workflow_nodes').create({
    ...scope, node_type: 'gate', status: 'in_progress', lock_version: 1, source,
    raw_json: { deliverables: ['方案', '附表'] }, local_edited_fields: ['note'],
  });
  for (const node_key of ['node_1_13', 'node_2_17']) {
    await model(rounds).create({ project_id: target.projectId, node_key, round_no: 1, status: 'passed' });
  }
  for (const userId of ['8', '9', '10']) await model('rolesUsers').create({ userId, roleName: 'rd_member' });
  for (const item_key of ['v', 'r']) await model('rd_prereview_checklists').create({
    ...scope, item_key, title: '内部要素' + item_key, is_veto: item_key === 'v',
  });
  for (const overall_verdict of ['ready', 'veto_blocked']) await model('rd_ai_prereview_runs').create({
    project_id: project.id, project_code: target.projectId, stage_code: target.nodeKey,
    overall_verdict, veto_fail_count: overall_verdict === 'ready' ? 0 : 1, readiness_score: 50,
    created_at: new Date(overall_verdict === 'ready' ? 1000 : 2000),
  });
  const app = { resourceManager: {} };
  const send = vi.fn(async (message: NotificationInput) => {
    notification.parse(message);
    return { id: 'notice', status: 'sent' as const, retryCount: 0 };
  });
  notificationBindings(app).service = {
    send, dispatchDue: vi.fn(), handleApproval: vi.fn(), resolveEffectiveApprover: vi.fn(),
    resolveUserChannelIdentity: vi.fn(), upsertUserChannelIdentity: vi.fn(),
  };
  const member = (userId: string) => forProjectViewer(db, { userId, roles: ['rd_member'] });
  return { db, app, send, member, rows, model, mock };
}

async function decisionFixture(nodeKey = 'node_1_13') {
  const f = await fixture('native');
  const { db, app, rows } = f;
  for (const definition of configCollections) db.collection(definition);
  const [template] = await listIpdTemplatesAdmin(db);
  const node = template.nodes.find(n => n.nodeKey === nodeKey)!;
  const name = node.name + '决议';
  if (nodeKey === 'node_1_13') rows(rounds).splice(0);
  for (const check of rows('rd_prereview_checklists')) Object.assign(check, { node_key: nodeKey, verdict: 'pass' });
  for (const run of rows('rd_ai_prereview_runs')) run.stage_code = nodeKey;
  Object.assign(rows('rd_workflow_nodes')[0], {
    node_key: nodeKey, name: node.name, raw_json: { preReviewStage: node.preReviewStage, deliverables: [name] },
  });
  rows('rd_projects')[0].template_key = template.templateKey;
  const files = db.collection({ name: 'sw_attachments', fields:
    ['entity_type', 'entity_id', 'visibility', 'domain', 'filename', 'deleted_at', 'created_at']
      .map(name => ({ name, type: 'string' })) }).model;
  const store = new Map<string, Buffer>();
  const unregister = registerDeliverableDomain(app.resourceManager, db);
  const remove = vi.fn(async (_ctx, { id }) => { store.delete(id); return { id }; });
  attachmentBindings(app).service = {
    register: async (_, upload) => {
      const id = randomUUID();
      store.set(id, Buffer.from(upload.contentBase64, 'base64'));
      await files.create({ id, filename: upload.filename, entity_type: upload.entityType, entity_id: upload.entityId,
        domain: upload.domain, visibility: upload.visibility, deleted_at: null });
      return { ...upload, id } as any;
    },
    delete: remove, list: vi.fn(), thumbnail: vi.fn(), get: vi.fn(),
  };
  return { ...f, name, nodeKey, store, unregister, template, start: { ...input, nodeKey }, vote: { ...reply, nodeKey } };
}

describe('正式评审', () => {
  it.each([
    { nodeKey: 'node_1_13', retired: [], decision: '任务书评审决议' },
    { nodeKey: 'node_3_22', retired: ['研发沟通要素表', '财经沟通要素表', '计划资源沟通要素表', '决策评审要素表', '内部项目合同书'], decision: '研发评审决议' },
    { nodeKey: 'node_4_17', retired: ['研发决策评审（原型机评审）报告'] },
    { nodeKey: 'node_5_24', retired: ['研发交付评审报告'] },
    { nodeKey: 'node_6_15', retired: ['新增物料清单', '转量产评审报告',
      '产品资料（产品官方名称、价格清单、产品信息地图、产品宣传彩页、产品手册、用户手册）'] },
  ])('$nodeKey 存量节点不再要求退役材料，抽屉隐藏会后空槽并保留全部历史附件', async ({ nodeKey, retired, decision }) => {
    const { db, rows, model, template, unregister } = await decisionFixture();
    const node = template.nodes.find(n => n.nodeKey === nodeKey)!;
    const current = node.deliverables!;
    const catalog = template.deliverables.filter(d => d.description?.startsWith(node.code + ' ')).map(d => d.name);
    expect(catalog).toEqual(current);
    for (const name of retired) expect(current).not.toContain(name);
    if (decision) expect(current).toContain(decision);
    if (nodeKey === 'node_5_24') expect(current).toContain('产品资料（产品官方名称、价格清单、产品信息地图、产品宣传彩页、产品手册、用户手册）');
    if (nodeKey === 'node_4_17' || nodeKey === 'node_5_24') expect(current).toContain('新增物料清单');

    const row = rows('rd_workflow_nodes')[0];
    const legacy = [...current, ...retired];
    Object.assign(row, { node_key: nodeKey, name: node.name, code: node.code,
      raw_json: { preReviewStage: node.preReviewStage, deliverables: legacy } });
    expect(reviewDeliverables(template, row).map(d => d.name)).toEqual(current);
    expect(resolveNodeDeliverables(template.templateKey, row, []).deliverables.map(d => d.deliverableName))
      .toEqual(current.filter(name => name !== decision));
    const drawer = async () => (await loadNodeAgentDrawer(db, { ...target, nodeKey })).deliverables;
    expect((await drawer()).map(d => d.deliverableName)).toEqual(current.filter(name => name !== decision));

    const history = [];
    for (const deliverableName of retired) {
      const { id } = await model('rd_node_deliverables').create({
        ...scope, node_key: nodeKey, deliverable_name: deliverableName, artifact_kind: 'document', artifact_ref_id: deliverableName,
      });
      const attachment = { id: randomUUID(), filename: deliverableName + '.pdf' };
      await model('sw_attachments').create({ ...attachment, domain: 'rd_deliverables', entity_type: 'node_deliverable',
        entity_id: String(id), visibility: 'domain', deleted_at: null });
      history.push({ id, deliverableName, attachments: [attachment] });
    }
    expect((await drawer()).filter(d => d.id != null)).toMatchObject(history);
    expect(rows('rd_node_deliverables')).toHaveLength(retired.length);
    expect(rows('sw_attachments')).toHaveLength(retired.length);
    unregister();
  });

  it.each([['node_1_13', '任务书评审决议'], ['node_3_22', '研发评审决议']])('%s 最后一签后抽屉展示归档决议及附件', async (key, title) => {
    const { db, rows, app, start, vote, store, unregister } = await decisionFixture(key);
    const drawer = async () => (await loadNodeAgentDrawer(db, { ...target, nodeKey: key })).deliverables;
    await startFormalReview(db, start, owner, app);
    await signFormalReview(db, vote, first);
    await signFormalReview(db, vote, second);
    expect(await drawer()).toEqual([]);
    await signFormalReview(db, { ...vote, itemKey: 'r' }, first);
    expect(rows('rd_node_deliverables')).toMatchObject([{ deliverable_name: title, status: 'verified' }]);
    expect(store.size).toBe(1);
    const [[id, body]] = store;
    expect(body.toString()).toContain('## 评审结论\n\n通过');
    expect(await drawer()).toMatchObject([{ id: rows('rd_node_deliverables')[0].id, deliverableName: title,
      attachments: [{ id, filename: title + '.md' }] }]);
    unregister();
  });

  it.each([
    ['node_1_13', 'pdf26_1_13_2', '产品开发项目任务书'],
    ['node_3_22', 'pdf26_3_22_7', '研发评审报告'],
  ])('%s 存量模板缺省时序，签批前仅列会前材料，归档后计入决议', async (nodeKey, key, report) => {
    const { db, rows, model, template, start, vote, name, app, unregister } = await decisionFixture(nodeKey);
    const { projectId } = start;
    const deliverables = template.deliverables.map(({ deliveryTiming, ...spec }) =>
      spec.key === key ? spec : { ...spec, deliveryTiming });
    await model('rd_ipd_templates').create({ template_key: template.templateKey, deliverables_schema_json: deliverables });
    const row = rows('rd_workflow_nodes')[0];
    Object.assign(row, { progress_total: 2, raw_json: {
      deliverables: [report, name], dv: [{ n: report, r: 1, f: [] }, { n: name, r: 1, f: [] }],
    } });
    const detail = async () => (await loadIpdProjectDetail(db, projectId)).nodes[0];
    const drawer = async () => (await loadNodeAgentDrawer(db, { projectId, nodeKey })).deliverables;
    const docs = async () => (await listProjectDocs(db, { projectId })).items.map(d => d.deliverableName);
    const snapshot = async () => (await buildSnapshotFromDb(db)).workflows[projectId].nodes[0];
    expect(await detail()).toMatchObject({ progressTotal: 1, progressDone: 0, deliverables: [{ deliverableName: report }] });
    expect(await drawer()).toMatchObject([{ id: null, deliverableName: report }]);
    expect(await docs()).toEqual([report]);
    expect(await snapshot()).toMatchObject({ rc: 1, rf: 0, dv: [{ n: report }] });
    await model('rd_node_deliverables').create({
      project_work_item_id: projectId, node_key: nodeKey, deliverable_name: report,
      artifact_kind: 'document', artifact_ref_id: 'report', is_required: true, last_verified_status: 'pass',
    });
    const initiated = await startFormalReview(db, start, owner, app);
    expect(initiated.snapshot.deliverables).toMatchObject([{ name: report }]);
    await signFormalReview(db, vote, first);
    await signFormalReview(db, vote, second);
    expect(await detail()).toMatchObject({ progressTotal: 1, progressDone: 1 });
    await signFormalReview(db, { ...vote, itemKey: 'r' }, first);
    expect(await detail()).toMatchObject({ progressTotal: 2, progressDone: 2 });
    expect((await drawer()).map(d => d.deliverableName)).toEqual([report, name]);
    expect(await docs()).toEqual([report, name]);
    expect(await snapshot()).toMatchObject({ rc: 2, rf: 2, dv: [{ n: report }, { n: name }] });
    unregister();
  });

  it('决议会后归档，显式切回会前必交时同时拦截两条发起路径', async () => {
    const { db, nodeKey, name, template, start, app, unregister } = await decisionFixture();
    const ready = () => evaluateTrGateReadiness(db, start.projectId, nodeKey);
    expect((await ready()).canPass).toBe(true);
    template.deliverables.find(d => d.name === name)!.deliveryTiming = 'pre_review_required';
    await saveIpdTemplateAdmin(db, template, '7');
    expect((await loadNodeAgentDrawer(db, { ...target, nodeKey })).deliverables).toMatchObject([{ id: null, deliverableName: name }]);
    expect((await ready()).blockers).toMatchObject([{ source: 'deliverable' }]);
    expect((await loadIpdProjectDetail(db, start.projectId)).nodes[0]).toMatchObject({
      progressTotal: 1, progressDone: 0, deliverables: [{ deliverableName: name }],
    });
    const load = vi.spyOn(db.getCollection('rd_ipd_templates')!.model, 'findAll');
    const snapshot = await buildSnapshotFromDb(db);
    expect(snapshot.workflows[start.projectId].nodes[0]).toMatchObject({ rc: 1, rf: 0, dv: [{ n: name }] });
    expect(load).toHaveBeenCalledTimes(1);
    await expect(startFormalReview(db, start, owner, app)).rejects.toMatchObject({ code: 'DELIVERABLE_REQUIRED' });
    unregister();
  });

  it('最后一签生成正文和同名附件，审计回滚补偿上传，重审替换而不重复绑定', async () => {
    const { db, name, rows, model, app, start, vote, store, unregister, member } = await decisionFixture();
    const initiated = await startFormalReview(db, start, owner, app);
    expect(initiated.snapshot.deliverables).toEqual([]);
    await signFormalReview(db, { ...vote, verdict: 'fail', opinion: '补充验证' }, second);
    await signFormalReview(db, vote, first);
    expect(store.size).toBe(0);
    const last = { ...vote, itemKey: 'r' };
    vi.spyOn(model('rd_node_audit_logs'), 'create').mockRejectedValueOnce(new Error('audit failed'));
    await expect(signFormalReview(db, last, first)).rejects.toThrow('audit failed');
    expect(rows(rounds)[0].status).toBe('pending');
    expect(rows('rd_node_deliverables')).toHaveLength(0);
    expect(store.size).toBe(0);
    const failed = await signFormalReview(member('8'), last, first);
    const firstDoc = rows('rd_node_deliverables')[0];
    expect(firstDoc.content_markdown).toContain('补充验证');
    expect(firstDoc.content_markdown).toContain('退回整改');
    await startFormalReview(db, { ...start, expectedLockVersion: failed.nodeLockVersion }, owner, app);
    await signFormalReview(db, { ...vote, roundNo: 2, opinion: '已验证' }, first);
    await signFormalReview(db, { ...vote, roundNo: 2 }, second);
    await signFormalReview(db, { ...last, roundNo: 2 }, first);
    expect(rows('rd_node_deliverables')).toHaveLength(1);
    const doc = rows('rd_node_deliverables')[0];
    expect(doc).toMatchObject({ id: firstDoc.id, deliverable_name: name, lock_version: 2, status: 'verified' });
    expect(doc.active_attachment_ids).toEqual([...store.keys()]);
    expect(store.size).toBe(1);
    const preview = await previewProjectDeliverable(member('9'), { projectId: start.projectId, deliverableId: doc.id });
    expect(preview.filename).toBe(name + '.md');
    expect(preview.body).toEqual([...store.values()][0]);
    for (const text of ['样例项目', '任务书评审', '第 2 轮', '内部要素v', '已验证', '评审结论', '通过']) {
      expect(preview.body.toString()).toContain(text);
    }
    expect(rows('sw_attachments').at(-1)?.filename).toBe(preview.filename);
    unregister();
  });

  it('独立阶段决策归档，重复提交同一决策不会重写附件', async () => {
    const { db, rows, nodeKey, store, unregister } = await decisionFixture();
    rows('rd_workflow_nodes')[0].status = 'pre_review';
    const decide = () => approveTrGate(db, target.projectId, nodeKey, owner, {
      expectedLockVersion: 1, decision: 'approve', comment: '符合要求', idempotencyKey: 'review-decision-1',
    });
    expect((await decide()).idempotentReplay).toBe(false);
    expect((await decide()).idempotentReplay).toBe(true);
    expect(store.size).toBe(1);
    expect(rows('rd_node_deliverables')[0].content_markdown).toContain('符合要求');
    unregister();
  });

  it.each(['rd_line_owner', 'rd_member'])('发卡与正式评审均校验 %s 的项目归属及持久化策略', async role => {
    const { db, rows, model, app, template, start, unregister } = await decisionFixture();
    const line = role === 'rd_line_owner';
    const field = line ? 'line_owner_user_id' : 'project_manager_user_id';
    const flag = line ? 'allowLineOwner' : 'allowProjectOwner';
    await model('rolesUsers').create({ userId: '7', roleName: role });
    const actor = { userId: '7', role, roles: [role] };
    const actions = createIpdEngineActions(db, {}, { app });
    const card = async () => {
      const ctx = makeAccessCtx(db, { user: { id: 7 }, currentRole: role, body: {
        projectId: start.projectId, nodeKey: start.nodeKey, expectedLockVersion: 1, cardKind: 'tr_review', dryRun: true,
      } });
      await actions.ipdFeishuCardSend(ctx, async () => {});
      return ctx.status;
    };
    rows('rd_projects')[0].raw_json = { [field]: '12' };
    expect(await card()).toBe(403);
    await expect(startFormalReview(db, start, actor, app)).rejects.toMatchObject({ status: 403 });
    rows('rd_projects')[0].raw_json = { [field]: '7' };
    expect(await card()).toBe(200);
    template.reviewInitiatorPolicy![flag] = false;
    const saved = await saveIpdTemplateAdmin(db, template, '11');
    expect(await card()).toBe(403);
    await expect(startFormalReview(db, start, actor, app)).rejects.toMatchObject({ status: 403 });
    saved.reviewInitiatorPolicy![flag] = true;
    await saveIpdTemplateAdmin(db, saved, '11');
    const scoped = forProjectViewer(db, { userId: '7', roles: [role] });
    expect((await startFormalReview(scoped, start, actor, app)).roundNo).toBe(1);
    unregister();
  });

  it('同步项目的八个节点允许本地流转，其他节点保持原限制', async () => {
    const { db, rows, mock } = await fixture();
    const row = rows('rd_workflow_nodes')[0];
    for (const nodeKey of AI_PREREVIEW_STAGE_CODES) {
      Object.assign(rows('rd_workflow_nodes')[0], { node_key: nodeKey, status: 'in_progress', lock_version: 1 });
      await updateWorkflowNode(db, { ...target, nodeKey, expectedLockVersion: 1, status: 'pre_review' }, owner);
      expect(rows('rd_workflow_nodes')[0]).toMatchObject({ status: 'pre_review', local_edited_fields: ['note', 'status'] });
    }
    rows('rd_workflow_nodes')[0] = { ...row, node_key: 'node_1_12' };
    await expect(updateWorkflowNode(db, { ...target, nodeKey: 'node_1_12', expectedLockVersion: 1, status: 'pre_review' }, owner))
      .rejects.toMatchObject({ code: 'PROJECT_READONLY_MEEGLE' });
    expect(mock._executedSqls).toEqual([]);
  });

  it('未通过上游正式评审或有 P0 待整改时禁止送审', async () => {
    const { db, app, send, rows, model } = await fixture();
    await model('rd_workflow_nodes').create({
      project_work_item_id: target.projectId, node_key: 'node_2_17', node_type: 'gate', status: 'in_progress',
    });
    rows(rounds)[1].status = 'returned';
    await expect(startFormalReview(db, input, owner, app)).rejects.toMatchObject({
      status: 409, message: '缺少上游评审正式签批：node_2_17',
    });
    await expect(saveNodeDeliverableContent(db, { ...target, deliverableName: '方案', status: 'submitted' }, owner))
      .rejects.toMatchObject({ code: 'UPSTREAM_REVIEW_REQUIRED' });
    rows(rounds)[1].status = 'passed';
    await model('rd_ipd_review_findings').create({
      project_id: target.projectId, node_key: target.nodeKey, run_id: 'test', status: 'returned_for_fix',
    });
    await expect(startFormalReview(db, input, owner, app)).rejects.toMatchObject({ code: 'REVIEW_FIX_REQUIRED' });
    expect(send).not.toHaveBeenCalled();
  });

  it('按审核人发送一次通知，预审风险随轮次保存，禁止代签、重复签和跨项目访问', async () => {
    const { db, app, member, send, rows } = await fixture();
    await saveNodeDeliverableContent(db, { ...target, deliverableName: '方案', contentMarkdown: '内部正文' }, owner);
    const start = await startFormalReview(db, input, owner, app);
    expect(start.notifications).toMatchObject({ sent: 2, failed: 0 });
    expect(start.snapshot.prereview).toMatchObject({ verdict: 'veto_blocked', risk: true });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.map(([message]) => message)).toMatchObject([
      { channel: 'feishu', recipientUserId: '8', actionUrl: '/plm/ipd/reviews?roundId=' + start.roundId + '&nodeKey=node_3_10',
        payload: { items: [1, 2], deliverables: [{ version: 1 }, { version: 0 }], prereview: expect.stringContaining('有风险') } },
      { channel: 'feishu', recipientUserId: '9', payload: { items: [1] } },
    ]);
    expect(JSON.stringify(send.mock.calls)).not.toMatch(/内部|样例项目|P-4/);
    expect(rows(signatures)).toHaveLength(3);
    expect((await getFormalReview(member('8'), { roundId: start.roundId }, first)).items.filter(i => i.mine)).toHaveLength(2);
    await expect(getFormalReview(member('10'), { roundId: start.roundId }, { ...first, userId: '10' }))
      .rejects.toMatchObject({ status: 403 });
    await expect(signFormalReview(member('9'), { ...reply, itemKey: 'r' }, second)).rejects.toMatchObject({ status: 403 });
    await expect(signFormalReview(db, { ...reply, reviewerUserId: '8' }, second)).rejects.toMatchObject({ status: 403 });
    await expect(signFormalReview(db, reply, owner)).rejects.toMatchObject({ status: 403 });
    await expect(startFormalReview(db, { ...input, expectedLockVersion: 2 }, owner, app)).rejects.toMatchObject({ status: 409 });
    await expect(saveNodeDeliverableContent(db, { ...target, deliverableName: '方案', expectedLockVersion: 1 }, owner))
      .rejects.toMatchObject({ status: 409 });
    expect((await signFormalReview(member('8'), reply, first)).report).toBeNull();
    await expect(signFormalReview(db, reply, first)).rejects.toMatchObject({ status: 409 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('拒绝漏项、冒用审核角色、自审和职责冲突，审计失败回滚且不发通知', async () => {
    const { db, app, send, rows, model } = await fixture('native');
    rows('rd_prereview_checklists')[0].checked_by_user_id = '10';
    await model('rd_node_deliverables').create({ ...scope, deliverable_name: '方案', bound_by_user_id: '11' });
    await expect(startFormalReview(db, { ...input, assignments: input.assignments.slice(1) }, owner, app))
      .rejects.toMatchObject({ status: 400 });
    await expect(startFormalReview(db, input, first, app)).rejects.toMatchObject({ status: 403 });
    for (const definition of configCollections) db.collection(definition);
    const { roles, nodePolicies } = await getReviewRolePolicy(db);
    await saveReviewRolePolicy(db, { roles, nodePolicies, reviewerConflictPolicy: 'strict_block' }, owner);
    for (const [id, reason] of [['7', '本轮发起人'], ['10', '否决项自检人'], ['11', '交付件绑定人']]) {
      const assignments = input.assignments.map(a => ({ ...a, reviewerUserIds: [id] }));
      await expect(startFormalReview(db, { ...input, assignments }, owner, app)).rejects.toMatchObject({
        status: 409, code: 'REVIEWER_CONFLICT',
        message: `存在职责冲突，请调整对应角色评审人：账号 ${id}（原因：${reason}；涉及角色：要素评审人）`,
      });
    }
    vi.spyOn(model('rd_node_audit_logs'), 'create').mockRejectedValueOnce(new Error('audit'));
    await expect(startFormalReview(db, input, owner, app)).rejects.toThrow('audit');
    expect(rows(rounds).filter(r => r.node_key === target.nodeKey)).toHaveLength(0);
    expect(rows(rounds).map(r => r.status)).toEqual(['passed', 'passed']);
    expect(rows(signatures)).toHaveLength(0);
    expect(rows('rd_workflow_nodes')[0].lock_version).toBe(1);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([null, '99', '12'])('未绑定、缺失或停用的评审账号 %s 返回明确提示且不创建轮次', async userId => {
    const { db, app, rows, send } = await fixture();
    const roleAssessments = [{ roleKey: 'sales', reviewers: [{ userId, displayName: '销售代表' }] }];
    await expect(startFormalReview(db, { ...input, roleAssessments }, owner, app)).rejects.toMatchObject({
      status: 400, code: 'REVIEWER_UNAVAILABLE', message: expect.stringMatching(/「销售代表（销售）」.*登录/),
    });
    const assignments = input.assignments.map(a => ({ ...a, reviewerUserIds: [userId ?? '99'] }));
    await expect(startFormalReview(db, { ...input, assignments }, owner, app)).rejects.toMatchObject({
      status: 400, message: expect.stringContaining('工作台账号'),
    });
    expect(rows(rounds)).toHaveLength(2);
    expect(rows(signatures)).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('非项目成员可签本人要素，不能读取未指派轮次或代签其他要素', async () => {
    const { db, app, member, rows } = await fixture();
    const external = { userId: '10', role: 'rd_member' };
    const assignments = [{ itemKey: 'v', reviewerUserIds: ['10'] }, input.assignments[1]];
    const started = await startFormalReview(db, { ...input, assignments }, owner, app);
    const scoped = member('10');
    expect(await getFormalReview(scoped, { roundId: started.roundId }, external)).toMatchObject({
      canConclude: false, presetRoleReviewers: [], items: [{ mine: true }, { mine: false }],
    });
    await expect(getFormalReview(scoped, { roundId: String(rows(rounds)[0].id) }, external))
      .rejects.toMatchObject({ status: 403, code: 'REVIEW_FORBIDDEN' });
    await expect(signFormalReview(scoped, { ...reply, itemKey: 'r' }, external))
      .rejects.toMatchObject({ status: 403, code: 'REVIEW_FORBIDDEN' });
    expect((await signFormalReview(scoped, reply, external)).report).toBeNull();
    expect(rows(signatures)).toMatchObject([{ reviewer_id: '10', verdict: 'pass' }, { reviewer_id: '8', verdict: 'pending' }]);
  });

  it.each(['native', 'meegle'])('%s 全签后否决退回，第二轮通过且不改写历史或排队外写', async source => {
    const { db, app, rows, send, model, mock } = await fixture(source);
    await startFormalReview(db, input, owner, app);
    const early = await signFormalReview(db, { ...reply, verdict: 'fail', opinion: '补充验证' }, second);
    expect(early.report).toBeNull();
    await signFormalReview(db, reply, first);
    expect(rows('rd_workflow_nodes')[0].status).toBe('pre_review');
    const last = { ...reply, itemKey: 'r', verdict: 'na' };
    await expect(signFormalReview(db, last, first, async () => false)).rejects.toMatchObject({ status: 403 });
    expect(rows(rounds).find(r => r.node_key === target.nodeKey)?.status).toBe('pending');
    const failed = await signFormalReview(db, last, first);
    expect(failed.report).toMatchObject({ passed: false, vetoFailures: 1 });
    expect(failed.report?.elements[0]).toMatchObject({ verdict: 'fail', opinions: ['补充验证'] });
    expect(rows('rd_workflow_nodes')[0].status).toBe('blocked');
    await model('rd_ai_prereview_runs').create({ project_code: target.projectId, stage_code: target.nodeKey,
      overall_verdict: 'ready', created_at: new Date(3000) });
    const next = await startFormalReview(db, { ...input, expectedLockVersion: failed.nodeLockVersion }, owner, app);
    expect(next.roundNo).toBe(2);
    expect(next.snapshot.prereview.risk).toBe(false);
    await expect(signFormalReview(db, reply, first)).rejects.toMatchObject({ status: 409 });
    await signFormalReview(db, { ...reply, roundNo: 2 }, first);
    await signFormalReview(db, { ...reply, roundNo: 2, verdict: 'conditional' }, second);
    const done = await signFormalReview(db, { ...last, roundNo: 2 }, first);
    expect(done.report?.passed).toBe(true);
    expect(rows('rd_workflow_nodes')[0]).toMatchObject({ status: 'done', lock_version: 9 });
    if (source === 'meegle') expect(rows('rd_workflow_nodes')[0].local_edited_fields).toEqual(['note', 'status']);
    expect(await getFormalReview(db, { ...target, roundNo: 1 }, owner)).toMatchObject({
      status: 'returned', snapshot: { prereview: { risk: true } }, report: { passed: false },
    });
    expect(rows(rounds).map(r => r.status)).toEqual(['passed', 'passed', 'returned', 'passed']);
    expect(new Set(send.mock.calls.map(([m]) => m.dedupeKey)).size).toBe(4);
    expect(rows('rd_node_audit_logs')).toHaveLength(8);
    expect(mock._executedSqls).toEqual([]);
    expect(rows('rd_ipd_agent_events')).toEqual([]);
  });

  it.each(['finished', 'done', 'completed'])('已完成状态 %s 不被历史评审退回', async status => {
    const { db, app, rows } = await fixture();
    await startFormalReview(db, input, owner, app);
    rows('rd_workflow_nodes')[0].status = status;
    await signFormalReview(db, { ...reply, verdict: 'fail' }, first);
    await signFormalReview(db, reply, second);
    await signFormalReview(db, { ...reply, itemKey: 'r' }, first);
    expect(rows('rd_workflow_nodes')[0].status).toBe(status);
    await expect(startFormalReview(db, { ...input, expectedLockVersion: 5 }, owner, app)).rejects.toMatchObject({ status: 409 });
  });

  it.each(AI_PREREVIEW_STAGE_CODES)('%s 按要素计数，常规失败数达到阈值才退回', nodeKey => {
    const threshold = REVIEW_THRESHOLDS[nodeKey];
    const checks = Array.from({ length: threshold }, (_, n) => ({ itemKey: String(n), title: '审查', isVeto: false }));
    const votes = checks.map(c => ({ item_key: c.itemKey, verdict: 'fail' }));
    votes.push(votes[0]);
    expect(summarizeReview(nodeKey, checks, votes)).toMatchObject({ passed: false, regularFailures: threshold });
    votes[1].verdict = 'na';
    expect(summarizeReview(nodeKey, checks, votes)).toMatchObject({ passed: true, regularFailures: threshold - 1 });
  });
});

it('同步节点同名覆盖、按附件编号删除再上传，保留唯一交付件，旧附件无法下载', async () => {
  const { db, app, rows, model } = await fixture();
  const unregister = registerDeliverableDomain(app.resourceManager, db);
  const bindings = attachmentBindings(app);
  const policy = bindings.domains.get('rd_deliverables')!;
  const ctx = { state: { currentUser: { id: '7' } } };
  const actor = { source: 'session' as const, userId: '7', roles: ['rd_pmo'] };
  const files = db.collection({ name: 'sw_attachments', fields:
    ['entity_type', 'entity_id', 'visibility', 'domain', 'filename', 'deleted_at', 'created_at']
      .map(name => ({ name, type: 'string' })) }).model;
  const remove = vi.fn(async (_ctx, { id }) => ({ id }));
  bindings.service = {
    register: async (_, upload) => {
      const id = randomUUID();
      await files.create({ id, filename: upload.filename, entity_type: upload.entityType, entity_id: upload.entityId,
        domain: upload.domain, visibility: upload.visibility, deleted_at: null });
      return { ...upload, id } as any;
    },
    delete: remove, list: vi.fn(), thumbnail: vi.fn(), get: vi.fn(),
  };
  const request = { ...target, deliverableName: '方案', file: { filename: '记录.md', contentBase64: 'dGVzdA==' } };
  const save = async (expectedLockVersion: number) =>
    (await saveNodeDeliverableContent(db, { ...request, expectedLockVersion }, owner, ctx)).deliverable;
  const first = await save(0);
  const oldId = first.attachments![0].id;
  vi.spyOn(model('rd_node_audit_logs'), 'create').mockRejectedValueOnce(new Error('audit'));
  await expect(save(1)).rejects.toThrow('audit');
  expect((await loadNodeAgentDrawer(db, target)).deliverables[0].attachments).toEqual(first.attachments);
  const replaced = await save(1);
  expect(replaced).toMatchObject({ id: first.id, lockVersion: 2, contentMarkdown: 'test' });
  expect(replaced.attachments).toHaveLength(1);
  expect(replaced.attachments![0].id).not.toBe(oldId);
  expect(remove).toHaveBeenCalledWith(ctx, { id: oldId });
  expect(await policy.canAccess({ ...actor, action: 'get' }, { id: oldId, domain: 'rd_deliverables',
    entityType: 'node_deliverable', entityId: String(first.id) })).toBe(false);
  const deletion = { ...target, deliverableId: first.id, expectedLockVersion: 2, deleteAttachmentId: oldId };
  await expect(saveNodeDeliverableContent(db, deletion, owner, ctx)).rejects.toMatchObject({ status: 404 });
  const deleted = await saveNodeDeliverableContent(db, { ...deletion, deleteAttachmentId: replaced.attachments![0].id }, owner, ctx);
  expect(deleted.deliverable).toMatchObject({ attachments: [], lockVersion: 3, contentMarkdown: '' });
  await expect(save(2)).rejects.toMatchObject({ status: 409 });
  expect(await save(3)).toMatchObject({ id: first.id, lockVersion: 4, deliverableName: '方案' });
  expect(rows('rd_node_deliverables')).toHaveLength(1);
  unregister();
});
