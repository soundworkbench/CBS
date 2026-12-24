import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import { attachmentBindings } from '../../workbench-shell/src/shared/server-registry';
import { registerAiPrereviewCollections } from '../src/server/ai-prereview/collections';
import { registerDeliverableDomain } from '../src/server/ipd/deliverable-attachments';
import { mapDeliverableRow, mapWorkflowNodeRow } from '../src/server/ipd/ipd-mappers';
import { saveNodeDeliverableContent } from '../src/server/ipd/node-agent-drawer-service';
import { BUILTIN_IPD_TEMPLATES, loadIpdTemplate, seedIpdTemplatesAndPreReview } from '../src/server/ipd/pmo-prereview-seed';
import { reviewTransaction } from '../src/server/ipd/review-archive';
import { migrateReviewStages } from '../src/server/ipd/review-stage-migration';
import { RETIRED_PRE_REVIEWS } from '../src/server/ipd/review-stage-upgrade';
import { findEligibleSuccessorsToActivate } from '../src/server/ipd/tr-gate-service';
import { seedWorkbenchCollections } from '../src/server/seed';
import {
  PRODUCT_DEV_FLOW_DELIVERABLES, PRODUCT_DEV_FLOW_NODES, PRODUCT_DEV_FLOW_TEMPLATE_KEY,
} from '../src/shared/ipd';
import { currentReviewName, currentReviewText } from '../src/shared/ipd/reviewRenames';
import { createSchemaEnforcingMockDb } from './server-ipd-engine-test-helpers';

vi.mock('@nocobase/database', () => ({ defineCollection: (def: unknown) => def }));

const projectId = 'P-1304';
const renames = [
  ['node_1_13', '市场立项（任务书评审）', '市场立项评审决议', '任务书评审'],
  ['node_2_17', '方案立项（市场评审）', '方案立项评审决议', '市场评审'],
  ['node_3_22', '研发立项（计划决策评审）', '研发立项评审决议', '研发评审'],
  ['node_4_17', '验证立项（研发决策评审）', '验证立项评审决议', '验证评审'],
  ['node_6_15', '推广立项（发布决策评审）', '推广立项评审决议', '发布评审'],
] as const;
const retired = Object.keys(RETIRED_PRE_REVIEWS);
const legacyDecision = '# 市场立项评审决议\n\n- 项目：样例（P-1304）\n- 节点：市场立项（任务书评审）（node_1_13）\n'
  + '- 轮次：第 1 轮\n\n## 评审结论\n\n通过\n\n评审意见：沿用市场立项（任务书评审）口径';

/** The product template as it was seeded before the reviews were renamed. */
function formerTemplate() {
  const nodes = structuredClone(PRODUCT_DEV_FLOW_NODES).map(n => {
    const rename = renames.find(([key]) => key === n.nodeKey);
    return rename ? { ...n, name: rename[1], deliverables: n.deliverables?.map(d => d === rename[3] + '决议' ? rename[2] : d) } : n;
  });
  const byKey = new Map(nodes.map(n => [n.nodeKey, n]));
  for (const [key, links] of Object.entries(RETIRED_PRE_REVIEWS)) {
    const next = byKey.get(links.successors[0])!;
    for (const before of links.predecessors) {
      const node = byKey.get(before)!;
      node.successors = node.successors.map(k => k === next.nodeKey ? key : k);
    }
    next.predecessors = [...next.predecessors.filter(k => !links.predecessors.includes(k)), key];
    nodes.push({
      ...structuredClone(next), nodeKey: key, code: key.slice(5).replace('_', '.'), name: links.name,
      reviewType: 'PRE_REVIEW', predecessors: [...links.predecessors], successors: [...links.successors],
      deliverables: [links.name + '记录'],
    });
  }
  const deliverables = structuredClone(PRODUCT_DEV_FLOW_DELIVERABLES).map(d => {
    const rename = renames.find(r => r[3] + '决议' === d.name);
    return rename ? { ...d, name: rename[2] } : d;
  });
  for (const node of nodes.filter(n => retired.includes(n.nodeKey))) {
    deliverables.push({ ...deliverables[0], key: 'former_' + node.nodeKey, name: node.deliverables![0],
      stage: node.preReviewStage!, description: node.code + ' ' + node.name });
  }
  return { nodes, deliverables };
}

async function fixture() {
  const mock = createSchemaEnforcingMockDb();
  const db = mock as unknown as Database;
  registerAiPrereviewCollections(db);
  const model = (table: string) => db.getCollection(table)!.model;
  const rows = (table: string) => mock._tables.get(table)!;
  await seedIpdTemplatesAndPreReview(db);
  const former = formerTemplate();
  const template = () => rows('rd_ipd_templates').find(r => r.template_key === PRODUCT_DEV_FLOW_TEMPLATE_KEY)!;
  Object.assign(template(), { nodes_schema_json: former.nodes, deliverables_schema_json: former.deliverables });
  await model('rd_projects').create({
    work_item_id: projectId, name: '样例', source: 'native', status: 'open', template_key: PRODUCT_DEV_FLOW_TEMPLATE_KEY,
  });
  for (const n of former.nodes) await model('rd_workflow_nodes').create({
    project_work_item_id: projectId, node_key: n.nodeKey, code: n.code, name: n.name, node_type: n.nodeType,
    status: 'not_started', lock_version: 1, source: 'native', raw_json: { ...n, n: n.name },
  });
  const node = (key: string) => rows('rd_workflow_nodes')
    .find(r => r.node_key === key && r.project_work_item_id === projectId)!;
  const document = (node_key: string, deliverable_name: string, more = {}) => model('rd_node_deliverables').create({
    project_work_item_id: projectId, node_key, deliverable_name, artifact_kind: 'document',
    artifact_ref_id: deliverable_name, active_attachment_ids: ['file-' + deliverable_name], ...more,
  });
  return { db, mock, model, rows, template, node, document };
}

describe('阶段评审改名', () => {
  it.each(renames)('%s 识别旧全称、简称和带编号名称，保留自定义名称', (key, former, decision, name) => {
    expect(currentReviewName(key, former)).toBe(name);
    expect(currentReviewName(key, former.slice(0, 4))).toBe(name);
    expect(currentReviewName(key, name)).toBe(name);
    expect(currentReviewName(key, '客户专项评审')).toBe('客户专项评审');
    expect(currentReviewText(decision)).toBe(name + '决议');
    expect(currentReviewText(former.slice(0, 4) + '已完成')).toBe(former.slice(0, 4) + '已完成');
  });

  it('迁移前的数据在读取时已显示新名称', () => {
    expect(mapWorkflowNodeRow({ node_key: 'node_3_22', name: '研发立项（计划决策评审）' }).name).toBe('研发评审');
    expect(mapDeliverableRow({ node_key: 'node_3_22', deliverable_name: '研发立项评审决议' }).deliverableName).toBe('研发评审决议');
  });
});

describe('存量数据迁移', () => {
  it('内置模板不含重复预评审，前后置引用完整且双向一致', () => {
    for (const { nodes } of BUILTIN_IPD_TEMPLATES) {
      const byKey = new Map(nodes.map(n => [n.nodeKey, n]));
      for (const n of nodes) {
        for (const key of [...n.predecessors, ...n.successors]) expect(byKey.has(key), n.nodeKey + ' → ' + key).toBe(true);
      }
    }
    const byKey = new Map(PRODUCT_DEV_FLOW_NODES.map(n => [n.nodeKey, n]));
    expect(retired.filter(key => byKey.has(key))).toEqual([]);
    for (const { predecessors, successors: [next] } of Object.values(RETIRED_PRE_REVIEWS)) {
      for (const key of predecessors) {
        expect(byKey.get(key)!.successors).toContain(next);
        expect(byKey.get(next)!.predecessors).toContain(key);
      }
    }
  });

  it('模板改名、删除并重连四个预评审，未迁移时读取结果也一致', async () => {
    const { db, template } = await fixture();
    const beforeMigration = await loadIpdTemplate(db, PRODUCT_DEV_FLOW_TEMPLATE_KEY);
    await migrateReviewStages(db);
    const stored = template().nodes_schema_json as typeof PRODUCT_DEV_FLOW_NODES;
    const sorted = (nodes: typeof stored) => Object.fromEntries(nodes.map(n => [n.nodeKey,
      { name: n.name, predecessors: [...n.predecessors].sort(), successors: [...n.successors].sort(), deliverables: n.deliverables }]));
    expect(sorted(stored)).toEqual(sorted(PRODUCT_DEV_FLOW_NODES));
    expect((template().deliverables_schema_json as { name: string }[]).map(d => d.name))
      .toEqual(PRODUCT_DEV_FLOW_DELIVERABLES.map(d => d.name));
    expect(sorted(beforeMigration!.nodes)).toEqual(sorted(stored));
  });

  it('自定义审查规则随预评审并入后续正式评审', async () => {
    const { db, template } = await fixture();
    const rule = { ...(template().criteria_schema_json as object[])[0], itemKey: 'custom', title: '自定义要求' };
    template().criteria_schema_json = [{ ...rule, nodeKey: 'node_3_9', nodeKeys: undefined }];
    await migrateReviewStages(db);
    expect(template().criteria_schema_json).toMatchObject([{ title: '自定义要求', nodeKey: 'node_3_10' }]);
  });

  it('节点与交付件改名并保留附件，裁剪的预评审不删除记录', async () => {
    const { db, rows, node, document } = await fixture();
    for (const [key, , decision] of renames) await document(key, decision, { content_markdown: legacyDecision });
    await document('node_3_9', '总设计方案预评审记录');
    await document('node_1_13', '草稿', { artifact_ref_id: 'draft-ref' });
    const custom = node('node_2_17');
    Object.assign(custom, { name: '客户专项评审', raw_json: { ...custom.raw_json as object, n: '客户专项评审' } });
    const count = rows('rd_workflow_nodes').length;

    const result = await migrateReviewStages(db);
    expect(result.tailoredOut).toBe(4);
    expect(rows('rd_workflow_nodes')).toHaveLength(count);
    for (const [key, , , name] of renames) {
      const shown = key === 'node_2_17' ? '客户专项评审' : name;
      expect(node(key).name).toBe(shown);
      expect(node(key).raw_json).toMatchObject({
        n: shown, deliverables: PRODUCT_DEV_FLOW_NODES.find(n => n.nodeKey === key)!.deliverables,
      });
    }
    for (const key of ['node_1_13', 'node_3_22']) {
      const decision = renames.find(r => r[0] === key)![3] + '决议';
      expect((node(key).raw_json as { deliverables: string[] }).deliverables).toContain(decision);
    }
    for (const key of retired) expect(node(key)).toMatchObject({ is_tailored_out: true, lock_version: 2 });
    const links = rows('rd_workflow_nodes').filter(r => !r.is_tailored_out)
      .flatMap(r => { const raw = r.raw_json as { predecessors: string[]; successors: string[] }; return [...raw.predecessors, ...raw.successors]; });
    expect(links.filter(key => retired.includes(key))).toEqual([]);

    const files = rows('rd_node_deliverables');
    expect(files.map(f => f.deliverable_name)).toEqual([...renames.map(r => r[3] + '决议'), '总设计方案预评审记录', '草稿']);
    expect(files.map(f => f.active_attachment_ids)).toEqual(
      [...renames.map(r => r[2]), '总设计方案预评审记录', '草稿'].map(name => ['file-' + name]));
    expect(files[0].artifact_ref_id).toBe('任务书评审决议');
    expect(files[0].content_markdown).toBe(legacyDecision
      .replace('# 市场立项评审决议', '# 任务书评审决议')
      .replace('节点：市场立项（任务书评审）', '节点：任务书评审'));
    expect(rows('rd_node_audit_logs').filter(a => a.source_channel === 'system_guard')).toHaveLength(4);
  });

  it('同一节点已有新名称交付件时两条记录都保留，再次归档写入新名称记录', async () => {
    const { db, rows, node, document } = await fixture();
    await document('node_1_13', '市场立项评审决议');
    await document('node_1_13', '任务书评审决议');
    await migrateReviewStages(db);
    expect(rows('rd_node_deliverables').map(f => f.deliverable_name)).toEqual(['市场立项评审决议', '任务书评审决议']);
    const app = { resourceManager: {} };
    const files = db.collection({ name: 'sw_attachments', fields:
      ['entity_type', 'entity_id', 'visibility', 'domain', 'filename', 'deleted_at', 'created_at']
        .map(name => ({ name, type: 'string' })) }).model;
    const unregister = registerDeliverableDomain(app.resourceManager, db);
    attachmentBindings(app).service = {
      register: async (_, upload) => {
        const id = randomUUID();
        await files.create({ id, filename: upload.filename, entity_type: upload.entityType, entity_id: upload.entityId,
          domain: upload.domain, visibility: upload.visibility, deleted_at: null });
        return { ...upload, id } as any;
      },
      delete: vi.fn(), list: vi.fn(), thumbnail: vi.fn(), get: vi.fn(),
    };
    await reviewTransaction(db, '7', undefined, (_, archive) => archive({ name: '样例', work_item_id: projectId },
      node('node_1_13'), [{ name: '市场立项评审决议', isRequired: true }], { roundNo: 1, passed: true, elements: [] }));
    unregister();
    const [former, current] = rows('rd_node_deliverables');
    expect(former.content_markdown ?? '').toBe('');
    expect(former.active_attachment_ids).toEqual(['file-市场立项评审决议']);
    expect(current.content_markdown).toContain('# 任务书评审决议');
    expect(rows('sw_attachments')).toMatchObject([{ filename: '任务书评审决议.md', entity_id: String(current.id) }]);
  });

  it('历史轮次、决议和预审批次更新标题，评审人原文不改', async () => {
    const { db, model, rows } = await fixture();
    const said = '同意市场立项（任务书评审）';
    const snapshot = {
      deliverables: [{ name: '市场立项评审决议', version: 1 }], archiveSlots: [{ name: '市场立项评审决议', isRequired: true }],
      roleAssessments: [{ roleKey: 'sales', roleName: '销售', votes: [{ opinion: said }] }], reviewTodos: [{ text: said }],
    };
    await model('rd_ipd_formal_review_rounds').create({ project_id: projectId, node_key: 'node_1_13', round_no: 1,
      status: 'passed', snapshot_json: snapshot, report_json: { elements: [{ title: '市场立项评审决议', opinions: [said] }] } });
    await model('rd_ai_prereview_runs').create({ project_code: projectId, stage_code: 'node_1_13', overall_verdict: 'ready',
      snapshot_json: { nodeName: '市场立项（任务书评审）' }, findings_json: [{ title: '市场立项评审决议', detail: said }],
      brief_markdown: '市场立项（任务书评审）摘要' });
    await migrateReviewStages(db);
    expect(rows('rd_ipd_formal_review_rounds')[0]).toMatchObject({
      snapshot_json: { ...snapshot, deliverables: [{ name: '任务书评审决议', version: 1 }],
        archiveSlots: [{ name: '任务书评审决议', isRequired: true }] },
      report_json: { elements: [{ title: '任务书评审决议', opinions: [said] }] },
    });
    expect(rows('rd_ai_prereview_runs')[0]).toMatchObject({
      snapshot_json: { nodeName: '任务书评审' }, findings_json: [{ title: '任务书评审决议', detail: said }],
      brief_markdown: '任务书评审摘要',
    });
  });

  it('在途预评审交接给正式评审，未满足前置时不激活，之后可穿透已裁剪节点', async () => {
    const { db, node, rows } = await fixture();
    Object.assign(node('node_3_8'), { status: 'done' });
    Object.assign(node('node_3_9'), { status: 'in_progress' });
    Object.assign(node('node_4_8'), { status: 'in_progress' });
    const result = await migrateReviewStages(db);
    expect(result.activated).toBe(1);
    expect(node('node_3_10')).toMatchObject({ status: 'in_progress', lock_version: 2 });
    expect(node('node_4_9').status).toBe('not_started');
    for (const key of ['node_4_5', 'node_4_6']) node(key).status = 'done';
    expect(findEligibleSuccessorsToActivate('node_4_7', rows('rd_workflow_nodes')).map(n => n.node_key)).toContain('node_4_9');
  });

  it('重复执行不再写入，中途失败时全部回滚', async () => {
    const { db, mock, model, node, document } = await fixture();
    await document('node_1_13', '市场立项评审决议');
    const before = structuredClone([...mock._tables]);
    const failed = vi.spyOn(model('rd_node_audit_logs'), 'create').mockRejectedValueOnce(new Error('audit'));
    await expect(migrateReviewStages(db)).rejects.toThrow('audit');
    expect([...mock._tables]).toEqual(before);
    failed.mockRestore();

    await migrateReviewStages(db);
    const after = structuredClone([...mock._tables]);
    expect(await migrateReviewStages(db)).toEqual({ updated: {}, tailoredOut: 0, activated: 0 });
    expect([...mock._tables]).toEqual(after);
    expect(node('node_1_13').name).toBe('任务书评审');
  });

  it('已归档节点和复用编号的自定义任务不受影响', async () => {
    const { db, node } = await fixture();
    Object.assign(node('node_3_9'), { name: '客户联合验证', raw_json: { reviewType: 'REVIEW' } });
    Object.assign(node('node_4_8'), { archived: true });
    expect((await migrateReviewStages(db)).tailoredOut).toBe(2);
    expect(node('node_3_9').is_tailored_out).not.toBe(true);
    expect(node('node_4_8').is_tailored_out).not.toBe(true);
  });

  it('启动初始化会执行迁移', async () => {
    const { db, node } = await fixture();
    await seedWorkbenchCollections(db);
    expect(node('node_6_15').name).toBe('发布评审');
    expect(node('node_5_23').is_tailored_out).toBe(true);
  });

  it('旧页面仍以旧名称保存时写入同一交付件', async () => {
    const { db, rows, document } = await fixture();
    await document('node_1_13', '市场立项评审决议', { lock_version: 1 });
    await migrateReviewStages(db);
    await saveNodeDeliverableContent(db, { projectId, nodeKey: 'node_1_13', deliverableName: '市场立项评审决议',
      contentMarkdown: '补充说明', expectedLockVersion: 1 }, { userId: '7', role: 'PMO' });
    expect(rows('rd_node_deliverables')).toMatchObject([{ deliverable_name: '任务书评审决议', content_markdown: '补充说明' }]);
  });
});
