import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

vi.mock('@nocobase/server', () => ({
  Plugin: class MockPlugin {
    app: any;
    db: any;
    constructor(app: any) {
      this.app = app;
      this.db = app?.db;
    }
  },
}));

import { createHarness } from './meegle-sync-fixture';
import { buildSnapshotFromDb, completeRefreshJob, enqueueProjectRefresh, syncMeegleToDb } from '../src/server/rd-service';
import { projectRows } from '../src/client/components/projectModel';

describe('Meegle project manager mapping', () => {
  const project = {
    id: 'MG-A', n: '示例项目', tpl: '产品开发流程', st: '开发', fin: 0, ln: '示例线', lv: '产品线级',
    rt: 0, up: '2026-12-16', tst: 0, hasWf: 0, ws: null, rel: null, od: 0, owner: '创建者',
  };
  const fetchedAt = '2026-12-16T01:00:00Z';
  const workflow = { stages: ['开发'], nodes: [] };
  const full = (role_owners?: unknown) => ({
    mode: 'full', fetchedAt, projects: [{ ...project, role_owners }], roadmap: [], workflows: {},
  });
  function setup() {
    const { db } = createHarness();
    const projects = db.collection({ name: 'rd_projects' }).model;
    db.collection({ name: 'rd_workflow_nodes' });
    db.collection({ name: 'rd_refresh_requests' });
    return { db, projects };
  }

  it('preserves locally edited project members during subsequent full and workflow syncs', async () => {
    const { db, projects } = setup();
    const remote = { ...project, project_members: ['成员甲'] };
    await syncMeegleToDb(db, { ...full(), projects: [remote] });
    expect((await projects.findOne()).project_members).toEqual(['成员甲']);
    await projects.update({ project_members: ['成员乙'], local_edited_fields: ['project_members'] },
      { where: { work_item_id: project.id } });
    await syncMeegleToDb(db, { ...full(), projects: [remote] });
    await syncMeegleToDb(db, { mode: 'workflow_patch', fetchedAt, workItemId: project.id, workflow, projectPatch: remote });
    const current = await projects.findOne();
    expect(current.project_members).toEqual(['成员乙']);
    expect(current.raw_json.project.projectMembers).toEqual(['成员乙']);
  });

  it('resolves review dates per project across synced WBS and workflow in all snapshot views', async () => {
    const { db, projects } = setup();
    const nodes = db.getCollection('rd_workflow_nodes').model;
    const tasks = db.collection({ name: 'rd_ipd_tasks' }).model;
    for (const id of ['A', 'B', 'C', 'D']) {
      await projects.create({
        work_item_id: id, source: 'meegle', status: 'open', stage: '发布',
        planned_release_date: '2021-01-01', overdue_days: 123,
        raw_json: { project: { rel: '2021-01-01' }, roadmap: { rel: '2021-01-01', od: 123 } },
      });
    }
    const gate = { stage_label: '发布', node_type: 'gate', name: 'MP 发布评审', planned_end: '2028-02-28' };
    await nodes.bulkCreate([
      { ...gate, project_work_item_id: 'A' },
      { ...gate, project_work_item_id: 'B', name: '评审', code: 'TR6·GA' },
      { ...gate, project_work_item_id: 'C', name: '样机发布评审', stage_label: '验证' },
      { ...gate, project_work_item_id: 'C', name: '发布评审', is_tailored_out: true },
      { ...gate, project_work_item_id: 'C', name: '发布评审', planned_end: null, actual_end: '2028-02-22' },
      { ...gate, project_work_item_id: 'D', name: '发布评审', planned_end: null, raw_json: { ef: '2028-03-02' } },
    ]);
    const review = { title: '发布评审', source_system: 'meegle', planned_end: '2028-02-29' };
    await tasks.bulkCreate([
      { ...review, project_id: 'A' },
      { ...review, project_id: 'B', planned_end: '2028-02-30' },
      { ...review, project_id: 'C', source_system: 'native' },
      { ...review, project_id: 'C', status: 'cancelled' },
    ]);
    const midnight = Date.parse('2028-02-29T16:00:00Z');
    expect((await buildSnapshotFromDb(db, midnight - 1)).projects[0]).toMatchObject({ rel: '2028-02-29', od: 0 });
    const expected = [
      { id: 'A', rel: '2028-02-29', od: 1 }, { id: 'B', rel: '2028-02-28', od: 2 },
      { id: 'C', rel: null, od: 0 }, { id: 'D', rel: '2028-03-02', od: 0 },
    ];
    for (const view of ['projects', 'roadmap', 'full'] as const) {
      const snap = await buildSnapshotFromDb(db, midnight, view);
      expect(snap.projects).toMatchObject(expected);
      if (view !== 'projects') expect(snap.roadmap).toMatchObject(expected);
      if (view !== 'full') expect(snap.workflows).toEqual({});
    }
  });

  it('keeps undated seed projects unscheduled without fetching workflow nodes or tasks', async () => {
    const { db, projects } = setup();
    await projects.create({ work_item_id: 'sample', data_source: 'seed', planned_release_date: null });
    const nodes = vi.spyOn(db.getCollection('rd_workflow_nodes').model, 'findAll');
    const tasks = vi.spyOn(db.collection({ name: 'rd_ipd_tasks' }).model, 'findAll');

    const snap = await buildSnapshotFromDb(db, Date.now(), 'projects');
    expect(snap.projects).toMatchObject([{ id: 'sample', rel: null, od: 0 }]);
    expect(nodes).not.toHaveBeenCalled();
    expect(tasks).not.toHaveBeenCalled();
  });

  it('resolves manual, current and pre-rematch release plans without reviving archived nodes', async () => {
    const { db, projects } = setup();
    const nodes = db.getCollection('rd_workflow_nodes').model;
    for (const id of ['manual', 'current', 'native', 'history', 'closed', 'pending', 'task']) {
      await projects.create({
        work_item_id: id, source: id === 'native' ? 'native' : 'meegle', status: 'open',
        project_category: id === 'closed' ? '已结项' : '进行中',
        planned_release_date: id === 'native' ? null : '2028-03-05',
        local_edited_fields: id === 'manual' ? ['planned_release_date'] : [],
        overdue_days: 99, raw_json: { roadmap: { rel: '2021-01-01', od: 99 } },
      });
    }
    const old = { node_key: 'archived::rematch::ga', archived: true, name: '发布评审',
      raw_json: { ef: '2028-02-27' } };
    const gate = { node_key: 'node_6_15', name: '推广立项（发布决策评审）', code: '6.15',
      stage_label: '发布', node_type: 'gate', planned_end: '2028-02-29' };
    await nodes.bulkCreate([
      ...['manual', 'current', 'history', 'closed', 'task'].map(project_work_item_id => ({ ...old, project_work_item_id })),
      { ...gate, project_work_item_id: 'manual' },
      { ...gate, project_work_item_id: 'current', node_key: 'gate', code: '' },
      { ...gate, project_work_item_id: 'native', name: '新关口', planned_end: '2028-02-28' },
      { ...gate, project_work_item_id: 'history', planned_end: null, actual_end: '2028-02-25' },
      { ...old, project_work_item_id: 'pending', is_tailored_out: true },
      { ...old, project_work_item_id: 'pending', node_key: 'archived::rematch::sample', name: '样机发布评审' },
    ]);
    await db.collection({ name: 'rd_ipd_tasks' }).model.create({
      project_id: 'task', source_system: 'meegle', title: 'MP 发布评审', planned_end: '2028-03-01',
    });
    const expected = [
      { id: 'manual', rel: '2028-03-05', od: 0 },
      { id: 'current', rel: '2028-02-29', od: 1 },
      { id: 'native', rel: '2028-02-28', od: 2 },
      { id: 'history', rel: '2028-02-27', od: 3 },
      { id: 'closed', rel: '2028-02-27', od: 0 },
      { id: 'pending', rel: null, od: 0 },
      { id: 'task', rel: '2028-03-01', od: 0 },
    ];
    for (const view of ['projects', 'roadmap', 'full'] as const) {
      const snap = await buildSnapshotFromDb(db, Date.parse('2028-02-29T16:00:00Z'), view);
      expect(snap.projects).toMatchObject(expected);
      expect(snap.projects.map(p => p.releaseSource)).toEqual([
        'manual', 'review', 'review', 'review', 'review', undefined, 'review',
      ]);
      if (view !== 'projects') expect(snap.roadmap).toMatchObject(expected);
      if (view === 'full') {
        expect(snap.workflows.history.nodes.map(n => n.k)).toEqual(['node_6_15']);
        expect(snap.workflows.closed).toBeUndefined();
      }
    }
  });

  it('keeps manual dates and suppresses delay on closed projects', async () => {
    const { db, projects } = setup();
    const statuses = ['done', 'archived', 'released', 'cancelled', '已完成', '已结项', '已发布', '已取消'];
    for (const status of statuses) {
      await projects.create({ work_item_id: status, status, local_edited_fields: ['planned_release_date'],
        planned_release_date: '2027-01-01', overdue_days: 90 });
    }
    await projects.create({ work_item_id: 'native', source: 'native', status: 'open',
      planned_release_date: '2027-01-01T16:30:00Z' });
    const snap = await buildSnapshotFromDb(db, Date.parse('2027-01-03T16:00:00Z'));
    expect(snap.projects).toMatchObject([
      ...statuses.map(id => ({ id, rel: '2027-01-01', od: 0 })),
      { id: 'native', rel: '2027-01-02', od: 2 },
    ]);
  });

  it('prefers resolved managers by ID or exact name and shows them without a roadmap', async () => {
    const { db, projects } = setup();
    await syncMeegleToDb(db, full([
      { role_name: '副项目经理', owners: ['旁观者'] },
      { role_id: 'role_ce644c', owners: [{ name: ' 经理甲 ' }, '经理乙'] },
      { role_name: '项目经理', owner_names: ['经理乙', ' ', '经理丙'] },
    ]));
    const owner = '经理甲、经理乙、经理丙';
    const row = await projects.findOne();
    expect(row.lpdt_role_code).toBe(owner);
    expect(row.raw_json.project.lpdtRoleCode).toBe(owner);
    expect(row.raw_json.project).not.toHaveProperty('role_owners');
    expect(row.raw_json.project).not.toHaveProperty('owner');
    const snap = await buildSnapshotFromDb(db, Date.now(), 'projects');
    expect(projectRows(snap.projects, snap.roadmap, snap.workflows)[0].owner).toBe(owner);
  });

  it('matches managers by project ID when roadmap entries arrive in reverse order', async () => {
    const { db } = setup();
    const projects = [
      { ...project, id: 'MG-0', role_owners: [{ role_id: 'role_ce644c', owners: ['经理甲'] }] },
      { ...project, id: 'MG-1', owner: null },
    ];
    const roadmap = projects.map(({ id, n, ln, lv, st, rt, rel, od, hasWf }) => ({
      id, n, sn: n, ln, lv, st, rt, rel, od, hasWf, owner: id === 'MG-0' ? '原负责人' : '经理乙',
      doing: [], pvt: null, dvt: null, dlv: null, left: null,
    })).reverse();
    await syncMeegleToDb(db, { ...full(), projects, roadmap });
    const snap = await buildSnapshotFromDb(db);
    const expected = { 'MG-0': '经理甲', 'MG-1': '经理乙' };
    expect(Object.fromEntries(snap.projects.map(p => [p.id, p.lpdtRoleCode]))).toEqual(expected);
    expect(Object.fromEntries(snap.roadmap.map(r => [r.id, r.owner]))).toEqual(expected);
  });

  it('falls back to the creator for missing, unrelated or empty manager roles', async () => {
    const { db, projects } = setup();
    for (const roles of [undefined, [], [{ role_name: '产品经理', owners: ['其他'] }],
      [{ role_id: 'role_ce644c', owners: [' '] }]]) {
      await syncMeegleToDb(db, full(roles));
      expect((await projects.findOne()).lpdt_role_code).toBe('创建者');
    }
  });

  it('maps both initial patch and refresh completion and preserves a local clear', async () => {
    const { db, projects } = setup();
    const patch = { mode: 'workflow_patch', workItemId: project.id, fetchedAt, workflow };
    await syncMeegleToDb(db, { ...patch, projectPatch: project });
    expect((await projects.findOne()).lpdt_role_code).toBe('创建者');
    const job = await enqueueProjectRefresh(db, project.id, 'test');
    const projectPatch = { ...project, role_owners: [{ role_name: '项目经理', names: ['经理丁'] }] };
    await completeRefreshJob(db, job.id, { status: 'done', workflow, projectPatch });
    await syncMeegleToDb(db, patch);
    expect((await projects.findOne()).lpdt_role_code).toBe('经理丁');
    await projects.update({ lpdt_role_code: null, local_edited_fields: ['lpdt_role_code'] });
    await syncMeegleToDb(db, { ...patch, projectPatch });
    expect(await projects.findOne()).toMatchObject({
      lpdt_role_code: null, local_edited_fields: ['lpdt_role_code'], raw_json: { project: { lpdtRoleCode: null } },
    });
    const snap = await buildSnapshotFromDb(db);
    expect(projectRows(snap.projects, [], snap.workflows)[0].owner).toBe('待分配');
  });

  it('rejects contact data and personal identifiers before writing any role data', async () => {
    const { db, projects } = setup();
    for (const person of [{ name: '示例', open_id: 'demo' }, 'ou_' + 'x'.repeat(16),
      'demo' + '@example.invalid', '13' + '0'.repeat(9)]) {
      await expect(syncMeegleToDb(db, full([{ role_name: '项目经理', owners: [person] }])))
        .rejects.toMatchObject({ code: 'PII_DETECTED' });
    }
    expect(await projects.count()).toBe(0);
  });
});
