import type { Database } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import refreshRequests from '../src/server/collections/rd_refresh_requests';
import {
  CBB_FLOW_TEMPLATE, SOFTWARE_FLOW_TEMPLATE, CUSTOMER_FLOW_TEMPLATE_KEY, createNativeProject, updateWorkflowNode,
  PRODUCT_DEV_FLOW_PHASES, PRODUCT_DEV_FLOW_TEMPLATE_KEY, rematchLegacyProjectsToTemplate,
  rollbackProjectTemplateRematch, seedIpdTemplatesAndPreReview,
} from '../src/server/ipd/index';
import { IPD_OPS_COLLECTIONS, IPD_OPS_WAVE2A_COLLECTIONS } from '../src/server/ipd-ops/collections';
import { syncMeegleWorkItemsToDb } from '../src/server/ipd-ops/meegle-workitems-sync-service';
import {
  buildSnapshotFromDb, completeRefreshJob, enqueueProjectRefresh, syncMeegleToDb,
} from '../src/server/rd-service';
import { PROJECT_STAGES } from '../src/shared/projectStages';
import { createSchemaEnforcingMockDb } from './server-ipd-engine-test-helpers';

vi.mock("@nocobase/database", () => ({ defineCollection: (c: any) => c }));

const actor = { userId: 'test-admin', role: 'admin' };
const projectId = 'MG-A';
const otherId = 'MG-B';
const fetchedAt = '2026-12-16T01:00:00Z';
const stages = PROJECT_STAGES.map(stage => stage.label);
const localStages = PRODUCT_DEV_FLOW_PHASES.map(phase => phase.label);
function project(id: string, member: string) {
  return {
    id, n: '合成项目', tpl: '旧流程', st: '试产PVT', fin: 0, ln: '示例线', lv: '产品线级',
    rt: 50, up: '2026-12-16', tst: 0, hasWf: 1, ws: null, rel: null, od: 0,
    project_members: [member], project_manager: member,
  };
}
function node(k: string, n = '旧节点') {
  return {
    k, n, pk: 'legacy', st: '试产PVT', bd: 'eng', s: 'doing', g: 0, t: '', rl: '研发', ow: [],
    es: null, ef: null, as: null, af: null, du: null, dl: 0, sp: 0, rc: 0, rf: 0, dv: [], pr: [], nx: [],
  };
}
const workflow = { stages, nodes: Array.from({ length: 94 }, (_, i) => node('old-' + i)) };

function setup() {
  const mock = createSchemaEnforcingMockDb();
  const db = mock as unknown as Database;
  for (const definition of [refreshRequests, ...IPD_OPS_COLLECTIONS, ...IPD_OPS_WAVE2A_COLLECTIONS]) {
    mock.collection(definition);
  }
  const projects = mock.getCollection('rd_projects').model;
  const model = mock.getCollection('rd_workflow_nodes').model;
  const rows = (id = projectId) => mock._tables.get('rd_workflow_nodes')!.filter(r => r.project_work_item_id === id);
  const readProject = () => projects.findOne({ where: { work_item_id: projectId } });
  const full = (member: string, otherNodes: ReturnType<typeof node>[]) => syncMeegleToDb(db, {
    mode: 'full', fetchedAt, roadmap: [], projects: [project(projectId, member), project(otherId, '成员乙')],
    workflows: { [projectId]: workflow, [otherId]: { stages, nodes: otherNodes } },
  });
  return { db, mock, projects, model, rows, readProject, full };
}

describe('Meegle workflow isolation', () => {
  it('keeps all 94 rollback IDs and 148 live nodes across full sync and queued refresh', async () => {
    const { db, mock, rows, full, readProject } = setup();
    await seedIpdTemplatesAndPreReview(db);
    await full('成员甲', [node('keep'), node('remove')]);
    const identity = () => rows().filter(row => !row.archived).map(row => [row.id, row.node_key]);
    const original = identity();
    expect(original).toHaveLength(94);
    const otherNodeId = rows(otherId)[0].id;
    const { items: [rematch] } = await rematchLegacyProjectsToTemplate(db, { projectIds: [projectId], dryRun: false }, actor);
    expect(rematch).toMatchObject({ legacyNodesArchived: 94, newNodesCreated: 148 });
    const afterRematch = structuredClone(rows());
    const assertProtected = async (member: string) => {
      expect(rows()).toEqual(afterRematch);
      expect(rows().filter(r => r.archived === true && r.source === 'meegle')).toHaveLength(94);
      expect(identity()).toHaveLength(148);
      expect(await readProject()).toMatchObject({
        template_key: PRODUCT_DEV_FLOW_TEMPLATE_KEY, template_name: '产品开发流程', stage: '发布',
        source: 'meegle', project_members: [member], lpdt_role_code: member,
        rematch_rollback_json: { legacySnapshotId: rematch.legacySnapshotId },
        raw_json: {
          project: { st: '发布', tpl: '产品开发流程', projectMembers: [member] },
          workflowMeta: { stages: localStages }, phases: PRODUCT_DEV_FLOW_PHASES,
          rematchRollback: { legacySnapshotId: rematch.legacySnapshotId },
        },
      });
      const snapshot = await buildSnapshotFromDb(db);
      expect(snapshot.workflows[projectId].stages).toEqual(localStages);
      expect(snapshot.workflows[projectId].nodes).toHaveLength(148);
      expect(snapshot.projects.find(p => p.id === projectId)?.stageSummaries).toHaveLength(6);
    };

    const result = await full('成员丙', [node('keep', '更新'), node('add')]);
    expect(result.workflowNodesCount).toBe(2);
    await assertProtected('成员丙');
    expect(rows(otherId)).toMatchObject([{ id: otherNodeId, name: '更新' }, { node_key: 'add' }]);

    const job = await enqueueProjectRefresh(db, projectId, actor.userId);
    const completed = await completeRefreshJob(db, job.id, {
      status: 'done', fetchedAt, workflow, projectPatch: project(projectId, '成员丁'),
    });
    expect(completed?.status).toBe('done');
    await assertProtected('成员丁');

    await mock.getCollection('rd_ipd_timesheets').model.create({
      project_id: projectId, submitted_by_user_id: 'test-member', entry_date: '2026-12-16',
      hours: 1, total_hours: 1, source_system: 'meegle', external_item_type: '05', external_work_item_id: 'sheet',
    });
    const item = { projectId, title: '合成条目' };
    const work = await syncMeegleWorkItemsToDb(db, {
      requirements: [{ ...item, externalWorkItemId: 'req', externalItemType: '02' }],
      risks: [{ ...item, externalWorkItemId: 'risk', externalItemType: '03' }],
      tasks: [{ ...item, externalWorkItemId: 'task', externalItemType: '04' }],
      issues: [{ ...item, externalWorkItemId: 'issue', externalItemType: '06' }],
      timesheets: [{ projectId, externalWorkItemId: 'sheet', externalItemType: '05', hours: 2 }],
    });
    expect(work.totals).toEqual({ inserted: 4, updated: 1, skipped: 0 });

    const rollback = await rollbackProjectTemplateRematch(db, {
      projectId, legacySnapshotId: rematch.legacySnapshotId, dryRun: false,
    }, actor);
    expect(rollback).toMatchObject({ restoredLegacyNodes: 94, archivedRematchedNodes: 148, businessDataIntact: true });
    expect(identity()).toEqual(original);
    expect(await readProject()).toMatchObject({
      stage: '试产PVT', project_members: ['成员丁'], raw_json: { workflowMeta: { stages } },
    });
    const history = structuredClone(rows().filter(r => r.archived));
    await syncMeegleToDb(db, {
      mode: 'workflow_patch', fetchedAt, workItemId: projectId, workflow: { stages, nodes: [node('old-0', '已恢复')] },
    });
    expect(rows().filter(r => r.archived)).toEqual(history);
    expect(rows().filter(r => !r.archived)).toMatchObject([{ id: original[0][0], name: '已恢复' }]);
    expect(await readProject()).toMatchObject({ stage: '试产PVT', template_name: '旧流程', project_members: ['成员丁'] });
  });

  it.each([
    { template_key: PRODUCT_DEV_FLOW_TEMPLATE_KEY },
    { template_key: CUSTOMER_FLOW_TEMPLATE_KEY },
    { rematch_rollback_json: { legacySnapshotId: 'saved' } },
    { raw_json: { rematchRollback: { legacySnapshotId: 'saved' } } },
  ])('protects each independent rematch marker from patches and omitted-project cleanup (%#)', async marker => {
    const { db, projects, model, rows, readProject, full } = setup();
    await projects.create({ work_item_id: projectId, stage: '验证', ...marker });
    await model.create({ project_work_item_id: projectId, node_key: 'local', name: '保留' });
    const before = structuredClone(rows());
    await full('成员甲', []);
    const patch = await syncMeegleToDb(db, { mode: 'workflow_patch', fetchedAt, workItemId: projectId, workflow });
    expect(patch.workflowNodesCount).toBe(0);
    await syncMeegleToDb(db, { mode: 'full', fetchedAt, projects: [project(otherId, '成员乙')], roadmap: [], workflows: {} });
    expect(await readProject()).toMatchObject({ stage: '验证', ...marker });
    expect(rows()).toEqual(before);
  });

  it('never updates, re-inserts or purges archived keys on an otherwise ordinary project', async () => {
    const { db, model, rows, full } = setup();
    await model.bulkCreate([
      { project_work_item_id: projectId, node_key: 'old-0', name: '保留', archived: true },
      { project_work_item_id: projectId, node_key: 'saved', name: '历史', legacy_snapshot_id: 'saved' },
    ]);
    const before = structuredClone(rows());
    await full('成员甲', []);
    expect(rows().slice(0, 2)).toEqual(before);
    expect(rows()).toHaveLength(95);
    await syncMeegleToDb(db, { mode: 'full', fetchedAt, projects: [project(otherId, '成员乙')], roadmap: [], workflows: {} });
    expect(rows().slice(0, 2)).toEqual(before);
  });
});

describe('软研与 CBB 流程', () => {
  it.each([
    { template: SOFTWARE_FLOW_TEMPLATE, labels: ['立项', '设计', '开发', '验证', '发布'],
      counts: [2, 2, 1, 2, 1], stage: '设计', active: '2.1', done: 2 },
    { template: CBB_FLOW_TEMPLATE, labels: ['立项', '详设', '成果1', '成果2', '成果3', '成果4', '交付', '发布'],
      counts: [5, 7, 8, 8, 8, 8, 3, 4], stage: '成果3', active: 'T029', done: 28 },
  ])('creates and safely rematches $template.name', async ({ template, labels, counts, stage, active, done }) => {
    const { db, mock, projects, model, rows, full, readProject } = setup();
    await seedIpdTemplatesAndPreReview(db);
    const size = counts.reduce((a, b) => a + b);
    const created = await createNativeProject(db, {
      name: '合成样例', lineName: '数采传感', grade: 'B', templateKey: template.templateKey,
    }, actor);
    expect(created.activeNodeCount).toBe(size);
    const native = (await buildSnapshotFromDb(db)).workflows[created.project.workItemId];
    expect(native.stages).toEqual(labels);
    expect(native.nodes.map(n => n.t)).toEqual(size === 8
      ? ['1.1', '1.2', '2.1', '2.2', '3.1', '4.1', '4.2', '5.1']
      : Array.from({ length: 51 }, (_, i) => 'T' + String(i + 1).padStart(3, '0')));
    const byKey = new Map(native.nodes.map(n => [n.k, n]));
    expect(byKey.size).toBe(size);
    native.nodes.forEach((n, index) => {
      expect(n.rl).toBe(template.nodes[index].ownerRole);
      expect(n.dv.map(d => d.n)).toEqual(template.nodes[index].deliverables);
      if (index) expect(n.pr.length).toBeGreaterThan(0);
      for (const key of n.pr) {
        expect(byKey.get(key)?.nx).toContain(n.k);
        expect(native.nodes.indexOf(byKey.get(key)!)).toBeLessThan(index);
      }
    });
    const parents = (code: string) => native.nodes.find(n => n.t === code)!.pr.map(k => byKey.get(k)!.t);
    if (size === 8) {
      expect(parents('2.2')).toEqual(['1.1', '1.2', '2.1']);
      expect(parents('4.1')).toEqual(['2.2', '3.1']);
      expect(native.nodes[7].dv.map(d => d.n)).toEqual(['发布包', '发布说明']);
    } else {
      expect(parents('T012')).toEqual(['T008', 'T009', 'T010', 'T011']);
      expect(parents('T041')).toEqual(['T038', 'T039', 'T040']);
      expect(parents('T050')).toEqual(['T048', 'T049']);
      expect(native.nodes[43].n).toBe('CBB成果4阶段评审发布（四季度）');
    }
    await full('成员甲', [node('other')]);
    await projects.update({ planning_product_code: 'PLAN-A', stage }, { where: { work_item_id: projectId } });
    const input = { targetTemplate: template.name, projectCodes: ['PLAN-A', projectId] };
    const original = structuredClone(mock._tables);
    const ids = rows().map(r => r.id);
    const preview = await rematchLegacyProjectsToTemplate(db, input, actor);
    expect(preview).toMatchObject({ dryRun: true, processedCount: 1, targetTemplateKey: template.templateKey,
      items: [{ newNodesCreated: size, activeNodesCount: 1, doneNodesCount: done }] });
    expect(mock._tables).toEqual(original);
    const destroy = vi.spyOn(model, 'destroy');
    const applied = await rematchLegacyProjectsToTemplate(db, { ...input, dry_run: false }, actor);
    expect(applied.items[0].businessDataIntact).toBe(true);
    expect(rows(otherId)).toEqual(original.get('rd_workflow_nodes')!.filter(r => r.project_work_item_id === otherId));
    expect((await readProject()).project_members).toEqual(['成员甲']);
    const saved = structuredClone(rows());
    await full('成员乙', [node('other')]);
    await syncMeegleToDb(db, { mode: 'workflow_patch', fetchedAt, workItemId: projectId, workflow });
    expect(rows()).toEqual(saved);
    const snapshot = await buildSnapshotFromDb(db);
    const nodes = snapshot.workflows[projectId].nodes;
    expect(nodes).toHaveLength(size);
    expect(nodes.filter(n => n.s === 'doing').map(n => n.t)).toEqual([active]);
    expect(snapshot.projects.find(p => p.id === projectId)?.stageSummaries?.map(s => s.total)).toEqual(counts);
    await rollbackProjectTemplateRematch(db, { projectCodes: [projectId] }, actor);
    expect(rows().filter(r => !r.archived).map(r => r.id)).toEqual(ids);
    expect(rows().filter(r => r.archived)).toHaveLength(size);
    expect((await readProject()).project_members).toEqual(['成员乙']);
    expect(destroy).not.toHaveBeenCalled();
  });

  it('rejects ambiguous or invalid selections and rolls back the whole batch on a late error', async () => {
    const { db, mock, projects, full } = setup();
    await full('成员甲', []);
    await projects.update({ planning_product_code: 'SHARED' }, { where: {} });
    const before = structuredClone(mock._tables);
    const input = { targetTemplate: '软研项目流程', dry_run: false };
    for (const [selectors, code] of [
      [{ projectCodes: ['SHARED'] }, 'AMBIGUOUS_PROJECT_CODE'],
      [{ projectCodes: ['missing'] }, 'PROJECT_NOT_FOUND'],
      [{ projectIds: [projectId, 'missing'] }, 'PROJECT_NOT_FOUND'],
      [{ projectIds: [projectId], projectCodes: [otherId] }, 'INVALID_INPUT'],
      [{ projectIds: [projectId], targetTemplateKey: CBB_FLOW_TEMPLATE.templateKey }, 'INVALID_INPUT'],
      [{ projectIds: [projectId], targetTemplate: 'unknown' }, 'TEMPLATE_NOT_FOUND'],
    ] as const) {
      await expect(rematchLegacyProjectsToTemplate(db, { ...input, ...selectors } as any, actor)).rejects.toMatchObject({ code });
      expect(mock._tables).toEqual(before);
    }
    const preview = await rematchLegacyProjectsToTemplate(db, { projectIds: [projectId], targetTemplate: '产品开发流程' }, actor);
    expect(preview.items[0].newNodesCreated).toBe(148);
  });
});

describe('客户定制流程', () => {
  const targetTemplateKey = CUSTOMER_FLOW_TEMPLATE_KEY;
  const labels = ['需求确认', '开发阶段', '验证阶段', '商务', '发货', '验收', '已结项'];

  it('creates eight nodes with a seven-node WBS chain and an independent commercial activity', async () => {
    const { db } = setup();
    const created = await createNativeProject(db, {
      name: '合成流程样例', lineName: '数采传感', grade: 'B', templateKey: targetTemplateKey,
    }, actor);
    expect(created.project).toMatchObject({ stage: '需求确认', templateName: '客户定制流程' });
    expect(created.activeNodeCount).toBe(8);
    expect(created.nodes.filter(n => n.wbsLinked)).toHaveLength(7);
    const snapshot = await buildSnapshotFromDb(db);
    const { stages, nodes } = snapshot.workflows[created.project.workItemId];
    expect(stages).toEqual(labels);
    expect(nodes.map(n => [n.t, n.n])).toEqual([
      ['1.1', '需求确认'], ['2.1', '方案设计'], ['2.2', '样机备货'], ['3.1', '样机验收'],
      ['4.1', '商务沟通'], ['5.1', '批量备货'], ['6.1', '批量验收'], ['7.1', '结项'],
    ]);
    expect(nodes[4]).toMatchObject({ wbsLinked: false, pr: [], nx: [] });
    const chain = nodes.filter(n => n.wbsLinked);
    expect(chain).toHaveLength(7);
    chain.forEach((n, i) => {
      expect(n.rl).toBe(i ? '项目经理' : '产品经理');
      expect(n.wbsLevel).toBe(2);
      expect(n.pr).toEqual(i ? [chain[i - 1].k] : []);
      expect(n.nx).toEqual(chain[i + 1] ? [chain[i + 1].k] : []);
    });
  });

  it('preserves rows and identity through preview, rematch, both sync modes and rollback', async () => {
    const { db, mock, full, rows, readProject, model } = setup();
    await seedIpdTemplatesAndPreReview(db);
    await full('成员甲', []);
    const ids = rows().map(n => n.id);
    const tables = ['rd_ipd_tasks', 'rd_ipd_requirements', 'rd_ipd_issues', 'rd_ipd_risks',
      'rd_ipd_timesheets', 'rd_project_weekly_snapshots', 'rd_prereview_runs', 'rd_product_project_links'];
    for (const table of tables) {
      const fk = ['rd_prereview_runs', 'rd_product_project_links'].includes(table) ? 'project_work_item_id' : 'project_id';
      if (!mock.getCollection(table)) mock.collection({ name: table, fields: [{ name: fk, type: 'string' }] });
      await mock.getCollection(table).model.create({ [fk]: projectId });
    }
    const business = () => tables.map(table => mock._tables.get(table));
    const preserved = structuredClone(business());
    const input = { projectIds: [projectId], targetTemplateKey, requireTemplateName: '旧流程' };
    const original = structuredClone(mock._tables);
    const preview = await rematchLegacyProjectsToTemplate(db, { ...input, dry_run: true }, actor);
    expect(preview.items[0]).toMatchObject({ legacyNodesArchived: 94, newNodesCreated: 8,
      mapping: { targetStageLabel: '发货' }, doneNodesCount: 4, activeNodesCount: 1 });
    expect(mock._tables).toEqual(original);
    const destroy = vi.spyOn(model, 'destroy');
    const { items: [applied] } = await rematchLegacyProjectsToTemplate(db, { ...input, dry_run: false }, actor);
    expect(applied.businessDataIntact).toBe(true);
    expect(business()).toEqual(preserved);
    expect((await readProject()).project_members).toEqual(['成员甲']);
    const saved = structuredClone(rows());
    await full('成员乙', []);
    await syncMeegleToDb(db, { mode: 'workflow_patch', fetchedAt, workItemId: projectId, workflow });
    expect(rows()).toEqual(saved);
    expect(rows().filter(n => n.archived).map(n => n.id)).toEqual(ids);
    const snapshot = await buildSnapshotFromDb(db);
    expect(snapshot.workflows[projectId].stages).toEqual(labels);
    expect(snapshot.projects.find(p => p.id === projectId)?.stageSummaries?.map(s => s.total))
      .toEqual([1, 2, 1, 1, 1, 1, 1]);
    const nodes = snapshot.workflows[projectId].nodes;
    expect(nodes).toHaveLength(8);
    expect(nodes[4]).toMatchObject({ t: '4.1', s: 'not_started', wbsLinked: false });
    expect(nodes[5]).toMatchObject({ t: '5.1', s: 'doing', pr: [nodes[3].k] });
    const update = await updateWorkflowNode(db, {
      projectId, nodeKey: nodes[4].k, status: 'in_progress', expectedLockVersion: 1,
    }, { userId: 'test-manager', role: '项目经理' });
    expect(update.node).toMatchObject({ source: 'native', status: 'in_progress' });
    const rollback = { projectId, legacySnapshotId: applied.legacySnapshotId };
    const before = structuredClone(mock._tables);
    await rollbackProjectTemplateRematch(db, { ...rollback, dry_run: true }, actor);
    expect(mock._tables).toEqual(before);
    await rollbackProjectTemplateRematch(db, rollback, actor);
    expect(rows().filter(n => !n.archived).map(n => n.id)).toEqual(ids);
    expect(rows().filter(n => n.archived)).toHaveLength(8);
    expect((await readProject()).project_members).toEqual(['成员乙']);
    expect(business()).toEqual(preserved);
    expect(destroy).not.toHaveBeenCalled();
  });
});
