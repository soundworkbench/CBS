import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import { attachmentBindings } from '../../workbench-shell/src/shared/server-registry';
import { configCollections } from '../src/server/admin-config/collections';
import { adminData, changeConfig } from '../src/server/admin-config/service';
import { defaultPolicies } from '../src/server/admin-config/policies';
import { listStageDeliverableReviews, PRODUCT_DEV_FLOW_TEMPLATE_KEY, saveNodeDeliverableContent,
  updateWorkflowNode } from '../src/server/ipd';
import { registerDeliverableDomain, runQuickDeliverablePrecheck } from '../src/server/ipd/deliverable-attachments';
import { createIpdEngineActions } from '../src/server/plugin-ipd-actions';
import { forProjectViewer } from '../src/server/project-scope';
import { createSchemaEnforcingMockDb, PMO_APPROVER_ACTOR } from './server-ipd-engine-test-helpers';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const projectId = 'NAT-FAST';
const target = { projectId, nodeKey: 'design_task' };
const author = { userId: '7', role: '研发工程师' };
const manager = { userId: '8', role: '项目经理' };
const report = { ...target, deliverableName: '设计记录' };
const upload = { ...report, contentMarkdown: '样机已完成首次测试，结果符合设计规格。' };
const finish = { ...target, expectedLockVersion: 1, status: 'done' as const };
const reject = { ...report, status: 'blocked', expectedLockVersion: 1, rejectionReason: '请补充温度曲线' };
const policy = 'ipd_ai_prereview_policy';
const pending = { status: 409, message: '尚有必交交付件未完成上传与核验，请先上传并核验交付件' };

async function fixture(deliverables: string[] = ['设计记录'], overrides: Record<string, unknown> = {},
  project: Record<string, unknown> = {}) {
  const mock = createSchemaEnforcingMockDb();
  const db = mock as unknown as Database;
  const model = (name: string) => mock.getCollection(name).model;
  const rows = (name: string) => mock._tables.get(name) ?? [];
  for (const collection of configCollections) mock.collection(collection);
  await model('rd_projects').create({
    work_item_id: projectId, name: '测试项目', status: 'open', source: 'native',
    project_members: [{ userId: '7' }, { userId: '8', role: '项目经理' }], ...project,
  });
  const base = { project_work_item_id: projectId, stage_key: 'concept', stage_label: '概念',
    node_type: 'activity', source: 'native', status: 'not_started', lock_version: 1, owner_role: '项目经理' };
  await model('rd_workflow_nodes').create({ ...base, node_key: 'parent', is_summary: true, code: '2', name: '概念汇总' });
  await model('rd_workflow_nodes').create({
    ...base, node_key: target.nodeKey, code: '2.1', name: '设计任务', parent_node_key: 'parent',
    raw_json: { deliverables }, ...overrides,
  });
  const node = () => rows('rd_workflow_nodes')[1];
  const parent = () => rows('rd_workflow_nodes')[0];
  return { mock, db, model, rows, node, parent };
}

describe('普通节点交付件预检与抽查', () => {
  it('等全部必交件通过后，一次完成节点、汇总和审计', async () => {
    const { db, node, parent, rows } = await fixture(['设计记录', '试验报告']);
    const result = await saveNodeDeliverableContent(db, upload, author);
    expect(result).toMatchObject({
      quickPrecheck: { passed: true, summary: expect.any(String), issues: [] },
      deliverable: { status: 'verified', lastVerifiedStatus: 'pass', verificationSource: 'auto_precheck' },
    });
    expect(node().status).toBe('not_started');
    await expect(updateWorkflowNode(db, finish, manager)).rejects.toMatchObject(pending);
    await saveNodeDeliverableContent(db, { ...upload, deliverableName: '试验报告', status: 'submitted' }, author);
    expect(node()).toMatchObject({ status: 'done', actual_start: expect.any(String), actual_end: expect.any(String), lock_version: 2 });
    expect(parent()).toMatchObject({ status: 'done', progress_done: 1, progress_total: 1 });
    expect(rows('rd_node_audit_logs').filter(row => row.action === 'auto_completed_by_precheck')).toHaveLength(1);
    expect(rows('rd_ipd_agent_events')).toHaveLength(1);
    await expect(updateWorkflowNode(db, finish, manager)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
  });

  it('审计失败时回滚交付件、节点、父汇总', async () => {
    const { db, node, parent, rows, model } = await fixture();
    vi.spyOn(model('rd_node_audit_logs'), 'create').mockRejectedValueOnce(new Error('audit unavailable'));
    await expect(saveNodeDeliverableContent(db, upload, author)).rejects.toThrow('audit unavailable');
    expect(node().status).toBe('not_started');
    expect(parent().status).toBe('not_started');
    expect(rows('rd_node_deliverables')).toEqual([]);
  });

  it.each(['  ', '---', '待填写', 'TBD', 'xx', '。'])('无效正文 %j 不允许自动或手工完成', async contentMarkdown => {
    const { db, node } = await fixture();
    const result = await saveNodeDeliverableContent(db, { ...upload, contentMarkdown, status: 'submitted' }, author);
    expect(result.quickPrecheck).toMatchObject({ passed: false, issues: [expect.any(String)] });
    expect(result.deliverable).toMatchObject({ status: 'draft', lastVerifiedStatus: 'pending' });
    expect(result.eventEmitted).toBe(false);
    expect(node().status).toBe('not_started');
    await expect(updateWorkflowNode(db, finish, manager)).rejects.toMatchObject(pending);
    await expect(saveNodeDeliverableContent(db, { ...report, status: 'verified', expectedLockVersion: 1 }, manager))
      .rejects.toMatchObject({ status: 409 });
  });

  it('按模板限制格式，同时核对文件字节、文件头与文本占位符', async () => {
    const { db } = await fixture([], { raw_json: { deliverables: ['设计记录'], deliverableFormats: { 设计记录: ['.pdf'] } } });
    const result = await saveNodeDeliverableContent(db, upload, author);
    expect(result.quickPrecheck).toMatchObject({ passed: false, summary: expect.stringContaining('pdf') });
    for (const [filename, text] of [['空白.txt', ''], ['正文.md', '...'], ['测试.pdf', '报告'], ['测试.exe', '无效格式']]) {
      expect(runQuickDeliverablePrecheck({ file: { filename, contentBase64: Buffer.from(text).toString('base64') } }).passed).toBe(false);
    }
  });

  it('附件上传后可按阶段预览，退回保留附件与上传人并回退父子节点', async () => {
    const { db, mock, parent, node, rows } = await fixture(undefined, { status: 'in_progress', actual_start: '2025-01-01' });
    const files = mock.collection({ name: 'sw_attachments', fields: [
      'entity_type', 'entity_id', 'domain', 'visibility', 'deleted_at', 'filename', 'size_bytes', 'mime_type', 'created_at',
    ].map(name => ({ name, type: 'string' })) }).model;
    const app = { resourceManager: {} };
    const unregister = registerDeliverableDomain(app.resourceManager, db);
    const remove = vi.fn();
    const id = randomUUID();
    const text = '%PDF-1.7\n%%EOF';
    attachmentBindings(app).service = {
      register: vi.fn(async (_, input) => {
        await files.create({ id, filename: input.filename, entity_id: input.entityId, entity_type: input.entityType,
          domain: input.domain, visibility: input.visibility, deleted_at: null, size_bytes: text.length, mime_type: input.mimeType });
        return { id, ...input };
      }),
      get: vi.fn(), delete: remove, thumbnail: vi.fn(), list: vi.fn(),
    };
    try {
      const file = { filename: '设计记录.PDF', contentBase64: Buffer.from(text).toString('base64') };
      const saved = await saveNodeDeliverableContent(db, { ...report, file }, author, { state: { currentUser: { id: '7' } } });
      expect(saved.deliverable.attachments).toEqual([{ id, filename: file.filename }]);
      expect(node().status).toBe('done');
      const scoped = forProjectViewer(db, { userId: author.userId, roles: ['rd_viewer'] });
      const list = await listStageDeliverableReviews(scoped, { projectId, stageKey: 'concept', filter: 'auto_verified' });
      expect(list.total).toBe(1);
      expect(list.items[0]).toMatchObject({
        nodeCode: '2.1', nodeName: '设计任务', stageKey: 'concept', nodeStatus: 'done', isRequired: true,
        deliverableName: report.deliverableName, uploadedBy: '7', uploadedAt: expect.any(String),
        verificationStatus: 'auto_verified', quickPrecheck: { passed: true },
        attachments: [{ id, sizeBytes: text.length, mimeType: 'application/pdf', previewUrl: expect.stringContaining(id) }],
      });
      expect(list.items[0]).not.toHaveProperty('contentMarkdown');
      await expect(listStageDeliverableReviews(scoped, { projectId, stageKey: 'verify' })).resolves.toMatchObject({ total: 0 });
      await expect(saveNodeDeliverableContent(db, reject, author)).rejects.toMatchObject({ code: 'REVIEW_FORBIDDEN' });
      await expect(saveNodeDeliverableContent(db, { ...reject, rejectionReason: undefined }, manager))
        .rejects.toMatchObject({ code: 'INVALID_INPUT' });
      await expect(saveNodeDeliverableContent(db, { ...reject, rejectionReason: ['test', 'example.org'].join('@') }, manager))
        .rejects.toMatchObject({ code: 'PII_VIOLATION' });
      expect(node().status).toBe('done');
      const returned = await saveNodeDeliverableContent(db, reject, PMO_APPROVER_ACTOR);
      expect(returned.deliverable).toMatchObject({ status: 'blocked', lastVerifiedStatus: 'fail', attachments: [{ id }] });
      expect(remove).not.toHaveBeenCalled();
      expect(node()).toMatchObject({ status: 'in_progress', actual_end: null, actual_start: '2025-01-01', lock_version: 3 });
      expect(parent()).toMatchObject({ status: 'in_progress', progress_done: 0 });
      expect(rows('rd_node_audit_logs')).toContainEqual(expect.objectContaining({ action: 'reopened_by_rejection' }));
      const rejected = await listStageDeliverableReviews(scoped, { projectId, filter: 'rejected' });
      expect(rejected.items[0]).toMatchObject({ verificationStatus: 'rejected', rejectionReason: reject.rejectionReason,
        uploadedAt: list.items[0].uploadedAt, uploadedBy: '7' });
      await expect(updateWorkflowNode(db, { ...finish, expectedLockVersion: 3 }, manager)).rejects.toMatchObject(pending);
      await expect(saveNodeDeliverableContent(db, reject, manager)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    } finally {
      unregister();
    }
  });

  it('配置读写与旧值兼容，关闭后只预检，由抽查人核验后手工完成', async () => {
    const { db, node } = await fixture(undefined, { status: 'in_progress' });
    const values = defaultPolicies()[policy];
    const settings = async () => (await adminData(db, [policy])).settings[policy];
    expect(await settings()).toMatchObject({ autoCompleteNonGateNodeOnDeliverablePass: true });
    const change = { action: 'save', version: 0, module: policy };
    await expect(changeConfig(db, { ...change, value: { ...values, autoCompleteNonGateNodeOnDeliverablePass: 'false' } }, 'admin'))
      .rejects.toMatchObject({ code: 'INVALID_CONFIGURATION' });
    await changeConfig(db, { ...change, value: { ...values, autoCompleteNonGateNodeOnDeliverablePass: false } }, 'admin');
    const { autoCompleteNonGateNodeOnDeliverablePass, ...legacy } = values;
    await changeConfig(db, { ...change, version: 1, value: legacy }, 'admin');
    expect(await settings()).toMatchObject({ autoCompleteNonGateNodeOnDeliverablePass: false });
    const saved = await saveNodeDeliverableContent(db, upload, author);
    expect(saved).toMatchObject({ quickPrecheck: { passed: true }, deliverable: { lastVerifiedStatus: 'pending' } });
    expect(node().status).toBe('in_progress');
    expect((await listStageDeliverableReviews(db, { projectId, filter: 'pending_review' })).total).toBe(1);
    await expect(updateWorkflowNode(db, finish, manager)).rejects.toMatchObject(pending);
    await saveNodeDeliverableContent(db, { ...report, status: 'verified', expectedLockVersion: 1 }, manager);
    expect((await listStageDeliverableReviews(db, { projectId })).items[0].verificationStatus).toBe('manual_verified');
    expect((await updateWorkflowNode(db, finish, manager)).node.status).toBe('done');
  });

  it('退回后修订重新核验，旧版抽查不能覆盖新内容', async () => {
    const { db, node } = await fixture();
    await saveNodeDeliverableContent(db, upload, author);
    await saveNodeDeliverableContent(db, reject, { userId: '9', role: 'admin' });
    const revised = await saveNodeDeliverableContent(db, { ...upload, expectedLockVersion: 2, contentMarkdown: '已补充温度曲线' }, author);
    expect(revised.deliverable).toMatchObject({ status: 'verified', lockVersion: 3, verificationSource: 'auto_precheck' });
    expect(revised.deliverable.rejectionReason).toBeUndefined();
    expect(node().status).toBe('done');
    await expect(saveNodeDeliverableContent(db, reject, manager)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
  });

  it.each(['native', 'meegle'])('无必交件可直接完成本地节点 %s', async source => {
    const { db, node, parent } = await fixture([], { code: 'LOCAL-A' }, { source, template_key: PRODUCT_DEV_FLOW_TEMPLATE_KEY });
    await updateWorkflowNode(db, finish, manager);
    expect(node()).toMatchObject({ status: 'done', actual_start: expect.any(String), actual_end: expect.any(String) });
    expect(parent().status).toBe('done');
  });

  it('未重匹配的同步节点保留原有编辑限制与状态', async () => {
    const { db, node } = await fixture([], { source: 'meegle' }, { source: 'meegle' });
    expect((await saveNodeDeliverableContent(db, upload, author)).quickPrecheck).toBeUndefined();
    expect(node().status).toBe('not_started');
    await expect(updateWorkflowNode(db, finish, manager)).rejects.toMatchObject({ code: 'PROJECT_READONLY_MEEGLE' });
  });

  it('不处理正式关口、裁剪节点及汇总节点，不写否决项', async () => {
    const { db, model, node, rows } = await fixture(undefined, { node_type: 'gate' });
    await model('rd_prereview_checklists').create({ project_work_item_id: projectId, node_key: target.nodeKey,
      item_key: 'veto', is_veto: true, is_checked: false, verdict: 'pending' });
    expect((await saveNodeDeliverableContent(db, upload, author)).quickPrecheck).toBeUndefined();
    expect(node().status).toBe('not_started');
    expect(rows('rd_prereview_checklists')[0]).toMatchObject({ is_checked: false, verdict: 'pending' });
    await expect(updateWorkflowNode(db, finish, manager)).rejects.toMatchObject({ code: 'TR_GATE_REQUIRES_APPROVAL' });
    expect((await saveNodeDeliverableContent(db, { ...upload, nodeKey: 'parent' }, author)).quickPrecheck).toBeUndefined();
    expect((await listStageDeliverableReviews(db, { projectId })).total).toBe(0);
    const tailored = await fixture(undefined, { is_tailored_out: true });
    await expect(saveNodeDeliverableContent(tailored.db, upload, author)).rejects.toMatchObject({ code: 'NODE_NOT_FOUND' });
  });

  it('集中清单仅允许项目读者按有效条件 GET 查询', async () => {
    const { db } = await fixture();
    await saveNodeDeliverableContent(db, upload, author);
    const outsider = forProjectViewer(db, { userId: '10', roles: ['rd_member'] });
    await expect(listStageDeliverableReviews(outsider, { projectId })).rejects.toMatchObject({ code: 'PROJECT_FORBIDDEN' });
    await expect(listStageDeliverableReviews(db, { projectId, filter: 'invalid' })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    const scoped = forProjectViewer(db, { userId: '7', roles: ['rd_viewer'] });
    const action = createIpdEngineActions(scoped, {}).ipdStageDeliverableReviews;
    const ctx = { request: { method: 'GET', query: { projectId, filter: 'auto_verified' } }, state: {} } as any;
    await action(ctx, vi.fn());
    expect(ctx.body.data).toMatchObject({ projectId, total: 1 });
    ctx.request.method = 'POST';
    await action(ctx, vi.fn());
    expect(ctx.status).toBe(405);
    await expect(saveNodeDeliverableContent(scoped, reject, author)).rejects.toMatchObject({ code: 'FORBIDDEN_WRITE_ROLE' });
  });
});
