import { describe, expect, it, vi } from 'vitest';
vi.mock("@nocobase/database", () => ({ defineCollection: (c: any) => c }));
import { buildSnapshotFromDb } from '../src/server/project-snapshot';
import type { Database } from '@nocobase/database';
import { rdIpdTasksCollection } from '../src/server/ipd-ops/collections';
import { forProjectViewer } from '../src/server/project-scope';
import { normalizeProjectStage, summarizeStages, workflowStatus } from '../src/shared/projectStages';
import { projectRows } from '../src/client/components/projectModel';
import { detailStageSummaries } from '../src/client/components/projectDetailModel';

const labels = ['立项', '概念', '计划', '开发EVT', '验证DVT', '试产PVT', '发布MP'];

describe('project stage projection', () => {
  it.each(['full', 'projects'] as const)('reads only declared task columns for a member snapshot (%s)', async view => {
    const projects = [
      { work_item_id: 'A', project_members: ['成员甲'] },
      { work_item_id: 'B', project_members: ['成员乙'] },
    ];
    const rawAttributes = Object.fromEntries(rdIpdTasksCollection.fields.map(field => [field.name, field]));
    const findAll = vi.fn(async ({ attributes }: { attributes: string[] }) => {
      expect(attributes.filter(name => !Object.hasOwn(rawAttributes, name))).toEqual([]);
      expect(attributes).toEqual(expect.arrayContaining(['project_id', 'assignee_user_id', 'assignee_name',
        'assignee_department_name', 'deleted_at']));
      const task: Record<string, unknown> = { project_id: 'A', title: '发布评审', planned_end: '2026-12-25' };
      return [Object.fromEntries(attributes.map(name => [name, task[name]]))];
    });
    const db = {
      getCollection: (table: string) => table === 'rd_ipd_tasks'
        ? { model: { rawAttributes, findAll } }
        : { model: { findAll: async () => table === 'rd_projects' ? projects : [] } },
    } as unknown as Database;
    const scoped = forProjectViewer(db, { userId: '17', roles: ['rd_member'], displayName: '成员甲' });
    const snapshot = await buildSnapshotFromDb(scoped, Date.now(), view);
    expect(findAll).toHaveBeenCalledOnce();
    expect(snapshot.projects).toMatchObject([{ id: 'A', rel: '2026-12-25' }]);
  });

  it.each([
    ['客户定制流程', 'ipd_customer_custom_v1', '需求确认', 'custom_develop', '开发阶段', 7],
    ['软研项目流程', undefined, '立项', 'design', '设计', 5],
    ['旧名称', 'ipd_cbb_v1', '立项', 'detail_design', '详设', 8],
    ['公共研发任务流程', 'ipd_public_rd_task_v1', '启动', 'pub_execute', '执行', 3],
  ] as const)('summarizes %s by template and separates skipped from missing stages', async (
    template_name, template_key, first, key, second, length,
  ) => {
    const node = (node_key: string, stage_key: string, status: string) => ({
      project_work_item_id: 'sample', node_key, stage_key, status,
    });
    const tables: Record<string, object[]> = {
      rd_projects: [{ work_item_id: 'sample', template_name, template_key }],
      rd_workflow_nodes: [
        node('a', first, 'finished'), node('b', first, 'skipped'), node('c', key, 'not_applicable'),
      ],
    };
    const db = { getCollection: (table: string) => ({ model: { findAll: () => tables[table] ?? [] } }) };
    const snapshot = await buildSnapshotFromDb(db as any);
    const summaries = snapshot.projects[0].stageSummaries!;
    expect(summaries).toHaveLength(length);
    expect(summaries[0]).toMatchObject({ stage: first, label: '已完成', tone: 'ok', done: 1, total: 1 });
    expect(summaries[1]).toMatchObject({ stage: second, key, label: '不适用', done: 0, total: 0 });
    expect(summaries[2]).toMatchObject({ status: 'not_started', total: 0 });
  });

  it.each(['售前', 'presales', '需求确认'])('keeps the customer phase key for %s', raw => {
    expect(normalizeProjectStage(raw, '2.1', '', 'ipd_customer_custom_v1'))
      .toEqual({ key: 'presales', label: '需求确认', shortLabel: '需求确认' });
  });

  describe.each([
    ['ipd_product_dev_flow_20260923', 6],
    ['pdp_demo_v1', 7],
  ] as const)('%s', (templateKey, length) => {
    const node = (status: string, gate = false) => ({
      ...workflowStatus(status), g: Number(gate), bd: 'eng' as const, dl: 0, rf: 0,
      st: '开发', t: '', n: '合成节点',
    });
    function development(...nodes: ReturnType<typeof node>[]) {
      const summaries = summarizeStages(nodes, templateKey);
      expect(summaries).toHaveLength(length);
      return summaries.find(s => s.key === 'develop');
    }

    it.each([11, 17, 4])('passes %i completed nodes without separate review records', count => {
      const nodes = Array.from({ length: count }, (_, i) => ({ ...node('done', i === 0), sp: 1, rc: 2 }));
      expect(development(...nodes)).toMatchObject({ status: 'passed', label: '已完成', done: count, total: count });
    });

    it('counts only applicable nodes and never passes an empty stage', () => {
      const excluded = [node('skipped'), node('not_applicable', true)];
      expect(development(...excluded)).toMatchObject({ label: '未开始', done: 0, total: 0 });
      expect(development(node('completed'), ...excluded)).toMatchObject({ label: '已完成', done: 1, total: 1 });
    });

    it('distinguishes work in progress from active or outstanding gates', () => {
      const gate = node('not_started', true);
      expect(development(node('not_started'), gate)).toMatchObject({ label: '未开始', done: 0, total: 2 });
      expect(development(node('doing'), gate)).toMatchObject({ label: '进行中', done: 0 });
      expect(development(node('done'), node('not_started'), gate)).toMatchObject({ label: '进行中', done: 1 });
      expect(development(node('done'), gate)).toMatchObject({ label: '待核验', done: 1, total: 2 });
      expect(development(node('doing'), node('pre_review', true))).toMatchObject({ label: '待核验' });
      expect(development(node('in_progress', true))).toMatchObject({ label: '待核验' });
    });

    it('keeps latest scoped approval decisions in the list and refreshed detail', async () => {
      const ids = ['A', 'B', 'C', 'D'];
      const tables: Record<string, object[]> = {
        rd_projects: ids.map(work_item_id => ({ work_item_id, template_key: templateKey, source: 'native' })),
        rd_workflow_nodes: ids.map((project_work_item_id, i) => ({
          id: 10 + i, project_work_item_id, node_key: 'same', stage_label: '开发', status: 'done', node_type: 'gate',
        })),
        rd_ipd_tasks: [],
        rd_feishu_approval_cards: [
          { id: 5, target_type: 'ipd_review', target_id: 'A::same', status: 'pending' },
          { id: 4, target_type: 'ipd_review', target_id: 'B/same', status: 'approved' },
          { id: 3, target_type: 'ipd_review', target_id: 'B:same', status: 'pending' },
          { id: 6, target_type: 'ipd_review', target_id: '12', status: 'rejected' },
          { id: 7, target_type: 'ipd_review', target_id: 'same', status: 'pending' },
          { id: 8, target_type: 'plm_ecr', target_id: 'D::same', status: 'pending' },
        ],
        rd_node_deliverables: [
          { project_work_item_id: 'D', node_key: 'same', is_required: true, last_verified_status: 'pending' },
        ],
      };
      const db = { getCollection: (table: string) => ({ model: { findAll: () => tables[table] ?? [] } }) };
      const { projects, workflows } = await buildSnapshotFromDb(db as any);
      const rows = projectRows(projects, [], workflows);
      expect(rows).toHaveLength(4);
      for (const [i, row] of rows.entries()) {
        const summary = row.groupsByKey.get('develop')!.summary;
        expect(summary).toMatchObject({ label: ['待核验', '已完成', '有卡点', '已完成'][i], done: 1, total: 1 });
        const detail = detailStageSummaries(row.project, row.nodes, {
          project: { workItemId: row.project.id },
          nodes: [{ nodeKey: 'same', nodeType: 'gate', stageLabel: '开发', status: 'done' }],
        } as any);
        expect(detail.find(s => s.key === 'develop')).toEqual(summary);
      }
    });
  });

  it('maps historical labels, workflow keys and review codes without matching embedded acronyms', () => {
    for (const names of [
      labels,
      ['立项', '概念', '计划', '开发', '验证', '试产', '发布'],
      ['charter', 'concept', 'plan', 'develop', 'verify', 'pilot', 'release'],
      ['DCP0', 'CDCP', 'PDCP', 'EVT', 'DVT', 'PVT', 'MP'],
      ['启动', '需求', '规划', '详细设计方案', '测试', '小批试产', '生命周期'],
      ['立项阶段', 'TR1', 'TR2', 'TR4', 'TR4A', 'TR6', 'GA'],
    ]) expect(names.map(name => normalizeProjectStage(name).label)).toEqual(labels);
    expect(normalizeProjectStage('', 'GATE FPGA Sample Compliance').label).toBe('概念');
    expect(normalizeProjectStage('计划', 'TR5', '测试').label).toBe('计划');
    expect(normalizeProjectStage('验证', 'PVT').label).toBe('试产PVT');
    expect(normalizeProjectStage('自定义', 'TR5').label).toBe('验证DVT');
  });

  it('reads historical dates only for missing schedules and never adds history to workflows', async () => {
    const release = { node_key: 'node_6_15', name: '发布评审', node_type: 'gate' };
    const findAll = vi.fn(async ({ where }: any) => where.archived
      ? [{ ...release, project_work_item_id: 'B', planned_end: '2027-02-01', archived: true }]
      : [{ ...release, project_work_item_id: 'A', planned_end: '2027-01-01', archived: false }]);
    const db = {
      sequelize: { getDialect: () => 'postgres', literal: (sql: string) => sql },
      getCollection: (table: string) => {
        if (table === 'rd_workflow_nodes') return { model: { rawAttributes: { archived: {} }, findAll } };
        if (table === 'rd_projects') return { model: { findAll: async () => [
          { work_item_id: 'A' }, { work_item_id: 'B' },
        ] } };
      },
    };
    const snapshot = await buildSnapshotFromDb(db as any);
    expect(findAll.mock.calls[0][0].where[Symbol.for('and')]).toBe('archived IS NOT TRUE');
    expect(findAll.mock.calls[1][0].where).toMatchObject({ archived: true, project_work_item_id: ['B'] });
    expect(snapshot.projects.map(p => p.rel)).toEqual(['2027-01-01', '2027-02-01']);
    expect(Object.keys(snapshot.workflows)).toEqual(['A']);
  });

  it('combines synced tasks and native gates, isolating identical keys and excluding tailored nodes', async () => {
    const row = (id: string, key: string, stage: string, status: string) => ({
      project_work_item_id: id, node_key: key, stage_label: stage, status, node_type: 'gate',
    });
    const tables: Record<string, object[]> = {
      rd_projects: [
        { work_item_id: 'A', source: 'meegle', stage: '测试' },
        { work_item_id: 'B', source: 'native', stage: 'verify' },
      ],
      rd_workflow_nodes: [
        { ...row('A', 'one', '立项', 'finished'), raw_json: { k: 'one', rc: 1, rf: 1 } },
        { ...row('A', 'two', '概念', 'finished'), progress_total: 1, progress_done: 0 },
        { ...row('A', 'three', '计划', 'doing'), delay_days: 2 },
        { ...row('A', 'four', '开发', 'finished'), raw_json: { k: 'four', sp: 1 } },
        { ...row('A', 'same', '验证', 'doing'), node_type: 'activity' },
        row('A', 'gate', 'DVT', 'finished'),
        { ...row('A', 'pilot', '验证', 'finished'), code: 'PVT' },
        row('B', 'same', 'verify', 'blocked'),
        row('B', 'one', 'charter', 'pre_review'),
        row('B', 'two', 'concept', 'done'),
        row('B', 'three', 'plan', 'in_progress'),
        { ...row('B', 'skip', 'plan', 'blocked'), is_tailored_out: true },
        row('B', 'four', 'develop', 'done'),
        row('B', 'six', 'pilot', 'done'),
        row('B', 'seven', 'release', 'not_started'),
      ],
      rd_prereview_checklists: [
        { project_work_item_id: 'B', node_key: 'two', verdict: 'fail', is_veto: true },
        { project_work_item_id: 'B', node_key: 'four', verdict: 'pending' },
      ],
      rd_node_deliverables: [
        { project_work_item_id: 'B', node_key: 'six', is_required: false, last_verified_status: 'block' },
        { project_work_item_id: 'B', node_key: 'seven', is_required: true, last_verified_status: 'block' },
      ],
      rd_ipd_tasks: [],
    };
    const read = vi.fn((table: string) => tables[table]);
    const db = { getCollection: (table: string) => ({ model: { findAll: () => read(table) } }) };
    const snapshot = await buildSnapshotFromDb(db as any);
    expect(read.mock.calls).toEqual([
      ['rd_projects'],
      ['rd_workflow_nodes'],
      ['rd_feishu_approval_cards'],
      ['rd_ipd_tasks'],
      ['rd_prereview_checklists'],
      ['rd_node_deliverables'],
    ]);
    const [a, b] = snapshot.projects;
    expect(a.st).toBe('测试');
    expect(a.stageSummaries!.map(item => item.stage)).toEqual(labels);
    expect(a.stageSummaries!.map(item => item.label)).toEqual(
      ['已完成', '已完成', '有卡点', '已完成', '进行中', '已完成', '未开始']);
    expect(a.stageSummaries![4]).toMatchObject({ done: 1, total: 2 });
    expect(b.stageSummaries!.map(item => item.label)).toEqual(
      ['待核验', '有卡点', '待核验', '待核验', '有卡点', '已完成', '有卡点']);
    expect(b.stageSummaries![2]).toMatchObject({ done: 0, total: 1 });
    for (const p of snapshot.projects) expect(summarizeStages(snapshot.workflows[p.id].nodes)).toEqual(p.stageSummaries);
    read.mockClear();
    const compact = await buildSnapshotFromDb(db as any, Date.now(), 'projects');
    expect(read.mock.calls).toEqual([['rd_projects'], ['rd_workflow_nodes'], ['rd_ipd_tasks']]);
    expect(compact.workflows).toEqual({});
  });
});
