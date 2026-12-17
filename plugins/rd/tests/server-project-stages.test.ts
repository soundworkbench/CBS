import { describe, expect, it, vi } from 'vitest';
import { buildSnapshotFromDb } from '../src/server/project-snapshot';
import { normalizeProjectStage, summarizeStages } from '../src/shared/projectStages';

const labels = ['立项', '概念', '计划', '开发EVT', '验证DVT', '试产PVT', '发布MP'];

describe('project stage projection', () => {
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
      ['rd_ipd_tasks'],
      ['rd_prereview_checklists'],
      ['rd_node_deliverables'],
    ]);
    const [a, b] = snapshot.projects;
    expect(a.st).toBe('测试');
    expect(a.stageSummaries!.map(item => item.stage)).toEqual(labels);
    expect(a.stageSummaries!.map(item => item.label)).toEqual(
      ['已通过', '待核验', '有卡点', '待核验', '进行中', '已通过', '未开始']);
    expect(a.stageSummaries![4]).toMatchObject({ done: 1, total: 2 });
    expect(b.stageSummaries!.map(item => item.label)).toEqual(
      ['待核验', '有卡点', '进行中', '待核验', '有卡点', '已通过', '有卡点']);
    expect(b.stageSummaries![2]).toMatchObject({ done: 0, total: 1 });
    for (const p of snapshot.projects) expect(summarizeStages(snapshot.workflows[p.id].nodes)).toEqual(p.stageSummaries);
    read.mockClear();
    const compact = await buildSnapshotFromDb(db as any, Date.now(), 'projects');
    expect(read.mock.calls).toEqual([['rd_projects'], ['rd_workflow_nodes'], ['rd_ipd_tasks']]);
    expect(compact.workflows).toEqual({});
  });
});
