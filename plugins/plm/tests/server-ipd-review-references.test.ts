import type { Database } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import { configCollections, HISTORY } from '../src/server/admin-config/collections';
import { listIpdTemplates, loadIpdProjectDetail } from '../src/server/ipd/ipd-project-queries';
import { loadNodeAgentDrawer } from '../src/server/ipd/node-agent-drawer-service';
import { resolveNodeDeliverables } from '../src/server/ipd/node-deliverables';
import { listProjectDocs } from '../src/server/ipd/project-docs-service';
import { createNativeProject } from '../src/server/ipd/ipd-project-create';
import { PRODUCT_DEV_FLOW_TEMPLATE, seedIpdTemplatesAndPreReview } from '../src/server/ipd/pmo-prereview-seed';
import { referencePolicy } from '../src/server/ipd/review-references';
import { listIpdTemplatesAdmin, saveIpdTemplateAdmin } from '../src/server/ipd/template-admin-service';
import { referenceDomain, referenceEntity, referenceMaxBytes, reviewReferenceSlots } from '../src/shared/ipd/reviewReferences';
import { createSchemaEnforcingMockDb, PDT_ACTOR } from './server-ipd-engine-test-helpers';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));

const first = { attachmentId: '00000000-0000-4000-8000-000000000001', fileName: '任务书.docx' };
const second = { attachmentId: '00000000-0000-4000-8000-000000000002', fileName: '新版任务书.doc' };
const scope = { domain: referenceDomain, entityType: referenceEntity, entityId: PRODUCT_DEV_FLOW_TEMPLATE.templateKey };

function setup() {
  const mock = createSchemaEnforcingMockDb();
  const db = mock as unknown as Database;
  for (const def of configCollections) db.collection(def);
  mock.collection({ name: 'sw_attachments', fields: [
    'domain', 'entity_type', 'entity_id', 'filename', 'size_bytes', 'mime_type', 'visibility', 'deleted_at', 'created_at',
  ].map(name => ({ name, type: 'string' })) });
  const files = mock._tables.get('sw_attachments')!;
  for (const file of [first, second]) files.push({
    id: file.attachmentId, filename: file.fileName, domain: scope.domain, entity_type: scope.entityType,
    entity_id: scope.entityId, visibility: 'domain', size_bytes: 80, mime_type: 'application/octet-stream',
    created_at: '2026-01-01T00:00:00.000Z', deleted_at: null,
  });
  return { db, mock, files };
}

describe('IPD template catalog and reference files', () => {
  it('sorts the nine flows and preserves id order for custom flows', async () => {
    const { db, mock } = setup();
    await seedIpdTemplatesAndPreReview(db);
    const rows = mock._tables.get('rd_ipd_templates')!;
    rows.push({ ...rows[0], id: 101, template_key: 'custom_a' }, { ...rows[0], id: 100, template_key: 'custom_z' });
    const { templates } = await listIpdTemplates(db);
    expect(templates.map(t => [t.templateKey, t.sortOrder, t.description])).toEqual([
      ['ipd_product_dev_flow_20260923', 1, '自主创新产品开发'],
      ['ipd_trend_dev_v1', 2, '市场跟随/产品仿制开发'],
      ['ipd_product_improvement_v1', 3, '现有产品迭代优化'],
      ['ipd_customer_custom_v1', 4, '客户需求定制开发'],
      ['ipd_pre_research_v1', 5, '前沿技术探索验证'],
      ['ipd_software_v1', 6, '独立软件研发'],
      ['ipd_cbb_v1', 7, '公共模块复用开发'],
      ['ipd_public_rd_task_v1', 8, '公共研发支撑、专项支援与非立项研发任务'],
      ['ipd_v1_standard', 9, '旧 7 阶段标准模板（立项至发布MP）'],
      ['custom_z', 999, undefined], ['custom_a', 999, undefined],
    ]);
    const legacy = await createNativeProject(db, {
      name: '标准模板验证', lineName: '数采传感', grade: 'S', templateKey: templates[8].templateKey,
    }, PDT_ACTOR);
    expect(legacy.nodes).toHaveLength(24);
  });

  it('binds all six gate lists to their own specs, including repeated deliverable names', () => {
    const allRequired = { ...PRODUCT_DEV_FLOW_TEMPLATE, deliverables: PRODUCT_DEV_FLOW_TEMPLATE.deliverables.map(d =>
      ({ ...d, deliveryTiming: 'pre_review_required' as const })) };
    for (const code of ['1.13', '2.17', '3.22', '4.17', '5.24', '6.15']) {
      const node = PRODUCT_DEV_FLOW_TEMPLATE.nodes.find(n => n.code === code)!;
      const slots = reviewReferenceSlots(allRequired, node);
      expect(slots.map(s => s.name)).toEqual(node.deliverables);
      expect(slots.every(s => s.description?.startsWith(code + ' '))).toBe(true);

      const visible = resolveNodeDeliverables(PRODUCT_DEV_FLOW_TEMPLATE.templateKey, {
        node_key: node.nodeKey, node_type: 'gate', code, raw_json: { deliverables: node.deliverables },
      }, [], PRODUCT_DEV_FLOW_TEMPLATE);
      const references = reviewReferenceSlots(PRODUCT_DEV_FLOW_TEMPLATE, node);
      expect(references.map(d => d.name)).toEqual(visible.deliverables.map(d => d.deliverableName));
      expect(references.every(d => d.description?.startsWith(code + ' '))).toBe(true);
    }
  });

  it('excludes auto-archived decisions and retired slots from older gate configurations', () => {
    const template = PRODUCT_DEV_FLOW_TEMPLATE;
    const gate = template.nodes.find(n => n.code === '3.22')!;
    const retired = { ...template.deliverables.find(d => d.key === 'pdf26_3_22_1')!,
      key: 'retired', name: '研发 沟通要素表' };
    const node = { ...gate, deliverables: [...gate.deliverables!, retired.name] };
    const legacy = { ...template, deliverables: [...template.deliverables, retired] };
    expect(legacy.deliverables.find(d => d.key === 'pdf26_3_22_7')?.deliveryTiming).toBe('post_review_auto_archive');
    expect(reviewReferenceSlots(legacy, node).map(d => d.name)).toEqual(['研发评审报告']);
    expect(reviewReferenceSlots(template, template.nodes.find(n => n.code === '1.13')!).map(d => d.name))
      .toEqual(['产品开发项目任务书']);
  });

  it('limits reference reads to IPD and writes to governance roles, sessions and valid files', async () => {
    const { db } = setup();
    const { canAccess } = referencePolicy(db);
    const record = { ...scope, visibility: 'domain' as const, filename: '报告.PPT', sizeBytes: referenceMaxBytes };
    for (const role of ['guest', 'rd_member', 'rd_viewer', 'rd_pmo', 'admin', 'root', 'rd_builder']) {
      const actor = { userId: '7', roles: [role], source: 'session' as const };
      const manager = ['rd_pmo', 'admin', 'root', 'rd_builder'].includes(role);
      for (const action of ['list', 'get'] as const) {
        expect(await canAccess({ ...actor, action }, record)).toBe(role !== 'guest');
      }
      for (const action of ['register', 'delete'] as const) {
        expect(await canAccess({ ...actor, action }, record)).toBe(manager);
      }
    }
    const writer = { userId: '7', roles: ['rd_pmo'], source: 'session' as const, action: 'register' as const };
    expect(await canAccess(writer, { ...record, filename: '报告.js' })).toBe(false);
    expect(await canAccess(writer, { ...record, sizeBytes: referenceMaxBytes + 1 })).toBe(false);
    expect(await canAccess({ ...writer, source: 'mcp', action: 'get' }, record)).toBe(false);
  });

  it('keeps omitted links, refreshes existing and empty slots, and unlinks without deleting history', async () => {
    const { db, mock, files } = setup();
    await seedIpdTemplatesAndPreReview(db, [PRODUCT_DEV_FLOW_TEMPLATE]);
    const [draft] = await listIpdTemplatesAdmin(db);
    const slot = draft.deliverables.find(d => d.key === 'pdf26_1_13_1')!;
    const nodeKey = 'node_1_13';
    const projectId = 'REF-TEST';
    const model = (name: string) => mock.getCollection(name).model;
    await model('rd_projects').create({ work_item_id: projectId, source: 'native', status: 'open', name: '合成项目' });
    await model('rd_workflow_nodes').create({ project_work_item_id: projectId, node_key: nodeKey, code: '1.13',
      node_type: 'gate', status: 'in_progress', raw_json: { deliverables: [slot.name] } });
    const read = async () => (await loadNodeAgentDrawer(db, { projectId, nodeKey })).deliverables[0];
    slot.referenceTemplate = first;
    const saved = await saveIpdTemplateAdmin(db, draft, '7');
    expect(await read()).toMatchObject({ id: null, referenceTemplate: { ...first, fileSize: 80 } });
    const update = (ref?: typeof first | null) => saved.deliverables.map(d =>
      d.key === slot.key ? { ...d, referenceTemplate: ref } : d);
    const oldClient = JSON.parse(JSON.stringify({ ...saved, deliverables: update() }));
    const retained = await saveIpdTemplateAdmin(db, oldClient, '7');
    expect(retained.deliverables.find(d => d.key === slot.key)?.referenceTemplate).toMatchObject(first);
    await model('rd_node_deliverables').create({ project_work_item_id: projectId, node_key: nodeKey,
      deliverable_name: slot.name, status: 'draft', artifact_kind: 'document', lock_version: 1 });
    const replaced = await saveIpdTemplateAdmin(db, { ...retained, deliverables: update(second) }, '7');
    expect(await read()).toMatchObject({ status: 'draft', referenceTemplate: second });
    expect((await loadIpdProjectDetail(db, projectId)).nodes[0].deliverables[0].referenceTemplate).toMatchObject(second);
    expect((await listProjectDocs(db, { projectId })).items[0].referenceTemplate).toMatchObject(second);
    await saveIpdTemplateAdmin(db, { ...replaced, deliverables: update(null) }, '7');
    expect((await read()).referenceTemplate).toBeUndefined();
    expect(files).toHaveLength(2);
    expect(mock._tables.get(HISTORY)).toHaveLength(4);
  });

  it('rejects cross-domain attachments and malformed files without saving a snapshot', async () => {
    const { db, files, mock } = setup();
    const [draft] = await listIpdTemplatesAdmin(db);
    files[0].domain = 'rd_deliverables';
    for (const ref of [first, { ...second, fileName: 'invalid.exe' }, { ...second, fileSize: referenceMaxBytes + 1 }]) {
      draft.deliverables.find(d => d.key === 'pdf26_1_13_1')!.referenceTemplate = ref;
      await expect(saveIpdTemplateAdmin(db, draft, '7')).rejects.toMatchObject({ status: 422 });
    }
    expect(mock._tables.get(HISTORY)).toEqual([]);
  });
});
