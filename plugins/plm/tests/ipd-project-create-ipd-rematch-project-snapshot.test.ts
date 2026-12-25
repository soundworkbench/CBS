import type { Database } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import {
  CBB_FLOW_TEMPLATE, CUSTOMER_FLOW_TEMPLATE, PRODUCT_DEV_FLOW_TEMPLATE, SOFTWARE_FLOW_TEMPLATE,
  createNativeProject, rematchLegacyProjectsToTemplate,
} from '../src/server/ipd';
import { loadIpdProjectDetail } from '../src/server/ipd/ipd-project-queries';
import { resolveNodeDeliverables, templateDeliverables } from '../src/server/ipd/node-deliverables';
import { buildSnapshotFromDb } from '../src/server/project-snapshot';
import { createSchemaEnforcingMockDb, PDT_ACTOR } from './server-ipd-engine-test-helpers';

vi.mock('@nocobase/database', () => ({ defineCollection: (c: unknown) => c }));

describe('node deliverables', () => {
  it('ipd-project-create and ipd-rematch persist required counts for ordinary nodes', async () => {
    const mock = createSchemaEnforcingMockDb();
    const db = mock as unknown as Database;
    const id = 'NAT-OUTPUTS';
    const created = await createNativeProject(db, {
      workItemId: id, grade: 'S', name: '合成项目', lineName: '示例线',
    }, PDT_ACTOR);
    expect(created.nodes.find(n => n.code === '1.4')).toMatchObject({ progressTotal: 1, progressDone: 0 });
    for (const code of ['1.13', '3.22']) {
      expect(created.nodes.find(n => n.code === code)).toMatchObject({ progressTotal: 1, progressDone: 0 });
    }
    // Summary progress counts children, so use the catalog for the project's document total.
    const required = PRODUCT_DEV_FLOW_TEMPLATE.deliverables
      .filter(d => d.isRequired && d.deliveryTiming === 'pre_review_required').length;
    expect(required).toBe(173);
    expect(mock._tables.get('rd_projects')![0].missing_deliverables_count).toBe(required);
    const stored = mock._tables.get('rd_workflow_nodes')!;
    const task = stored.find(n => n.node_key === 'node_1_4')!;
    expect(task.progress_total).toBe(1);
    Object.assign(task, { raw_json: {}, progress_total: 0 });
    const detail = await loadIpdProjectDetail(db, id);
    expect(detail.nodes.find(n => n.code === '1.4')).toMatchObject({
      progressTotal: 1, progressDone: 0,
      deliverables: [{ deliverableName: '初步竞争分析', isRequired: true, lastVerifiedStatus: 'pending' }],
    });
    const snapshot = await buildSnapshotFromDb(db);
    expect(snapshot.workflows[id].nodes.find(n => n.k === 'node_1_4')).toMatchObject({
      rc: 1, rf: 0, dv: [{ n: '初步竞争分析', r: 1, f: [] }],
    });
    expect(task.progress_total).toBe(0);

    Object.assign(mock._tables.get('rd_projects')![0], { source: 'meegle', data_source: 'live' });
    await rematchLegacyProjectsToTemplate(db, {
      projectIds: [id], targetTemplateKey: SOFTWARE_FLOW_TEMPLATE.templateKey, dryRun: false,
    }, { userId: 'test-admin', role: 'admin' });
    const key = SOFTWARE_FLOW_TEMPLATE.nodes[0].nodeKey;
    expect(mock._tables.get('rd_workflow_nodes')!.find(n => n.node_key === key)).toMatchObject({
      progress_total: 2, progress_done: 0,
    });
    const rematched = await loadIpdProjectDetail(db, id);
    expect(rematched.nodes.find(n => n.nodeKey === key)?.deliverables.map(d => d.deliverableName))
      .toEqual(['需求说明书', '项目计划']);
  });

  it.each([PRODUCT_DEV_FLOW_TEMPLATE, CUSTOMER_FLOW_TEMPLATE, SOFTWARE_FLOW_TEMPLATE, CBB_FLOW_TEMPLATE])(
    'recovers every defined output of $name without borrowing from another template', template => {
      for (const node of template.nodes) {
        const result = resolveNodeDeliverables(template.templateKey, { node_key: node.nodeKey, raw_json: {} }, []);
        const deferred = new Set(template.deliverables.filter(d => d.deliveryTiming === 'post_review_auto_archive' &&
          d.description?.startsWith(node.code + ' ')).map(d => d.name));
        expect(result.deliverables.map(d => d.deliverableName)).toEqual(
          [...new Set(node.deliverables)].filter(name => !deferred.has(name)));
        expect(result.deliverables.every(d => d.isRequired && !d.artifactRefId)).toBe(true);

        const empty = resolveNodeDeliverables(template.templateKey,
          { node_key: node.nodeKey, raw_json: { deliverables: [] } }, []);
        const expected = node.nodeType === 'gate' ? [] : [...new Set(node.deliverables)];
        expect(empty.deliverables.map(d => d.deliverableName)).toEqual(expected);
        expect(empty.deliverables.every(d => d.isRequired && !d.artifactRefId)).toBe(true);
        expect(templateDeliverables(template, { ...node, deliverables: [] })).toEqual(expected);
      }
    },
  );

  it('falls back by exact code or name and respects the saved node list', () => {
    const resolve = (row: object) => resolveNodeDeliverables(PRODUCT_DEV_FLOW_TEMPLATE.templateKey,
      { node_key: 'old', ...row }, []).deliverables.map(d => d.deliverableName);
    expect(resolve({ code: '1.4' })).toEqual(['初步竞争分析']);
    expect(resolve({ code: '1.4', node_type: 'gate', raw_json: { deliverables: [] } })).toEqual([]);
    expect(resolve({ name: '初步竞争分析' })).toEqual(['初步竞争分析']);
    expect(resolve({ name: '竞争分析' })).toEqual([]);
    expect(resolve({ code: '1.4', raw_json: { deliverables: [' 定制文档 ', '定制文档', ''] } })).toEqual(['定制文档']);
  });

  it('project-snapshot and detail merge real submissions by project and name, excluding blocked and optional items', async () => {
    const template_key = SOFTWARE_FLOW_TEMPLATE.templateKey;
    const node_key = SOFTWARE_FLOW_TEMPLATE.nodes[0].nodeKey;
    const projects = ['A', 'B'].map(work_item_id => ({ work_item_id, template_key, source: 'meegle' }));
    const nodes = projects.map(p => ({ project_work_item_id: p.work_item_id, node_key, raw_json: {} }));
    const binding = (deliverable_name: string, artifact_ref_id: string, last_verified_status: string, is_required = true) =>
      ({ project_work_item_id: 'A', node_key, deliverable_name, artifact_ref_id, last_verified_status, is_required });
    const tables: Record<string, object[]> = {
      rd_projects: projects, rd_workflow_nodes: nodes,
      rd_node_deliverables: [
        binding('需求说明书', 'old', 'block'), binding('需求说明书', 'doc', 'pass'),
        binding('补充', 'pending', 'pending'), binding('附件', 'extra', 'pass', false),
        binding('报告', 'report', 'block'),
      ],
    };
    const db = { getCollection: (name: string) => ({ model: {
      findOne: () => projects[0],
      findAll: ({ where }: any) => (tables[name] ?? []).filter((r: any) => {
        const ids = where?.project_work_item_id;
        return !ids || [ids].flat().includes(r.project_work_item_id);
      }),
    } }) } as unknown as Database;
    const detail = (await loadIpdProjectDetail(db, 'A')).nodes[0];
    expect(detail).toMatchObject({ progressTotal: 4, progressDone: 2 });
    expect(detail.deliverables).toHaveLength(5);
    expect(detail.deliverables[0]).toMatchObject({ artifactRefId: 'doc', lastVerifiedStatus: 'pass' });
    const { workflows } = await buildSnapshotFromDb(db);
    const a = workflows.A.nodes[0];
    expect(a).toMatchObject({ rc: 4, rf: 2 });
    expect(a.dv.map(d => d.n)).toEqual(detail.deliverables.map(d => d.deliverableName));
    expect(a.dv[0]).toMatchObject({ f: [{ name: 'doc' }], lastVerifiedStatus: 'pass' });
    expect(a.dv.at(-1)).toEqual({ n: '项目计划', r: 1, f: [] });
    expect(workflows.B.nodes[0]).toMatchObject({ rc: 2, rf: 0 });
  });
});
