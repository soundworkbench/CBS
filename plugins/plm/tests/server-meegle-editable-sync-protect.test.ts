import { PGlite } from '@electric-sql/pglite';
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

import { applyIpdAdditiveSchemaMigration } from '../src/server/ipd/collections';
import { ensureIpdOpsWave2aSchema } from '../src/server/ipd-ops/collections';
import { syncMeegleWorkItemsToDb } from '../src/server/ipd-ops/meegle-workitems-sync-service';
import { PluginRdWorkbenchServer } from '../src/server/plugin';
import { buildSnapshotFromDb, syncMeegleToDb } from '../src/server/rd-service';
import { createHarness } from './meegle-sync-fixture';

describe('Meegle Editable Projects & Tasks + Field-Level Sync Protection', () => {
  it('idempotently adds local_edited_fields/at/by columns on legacy PG16 rd_projects and rd_ipd_tasks via PGlite', async () => {
    const pg = new PGlite();
    try {
      await pg.exec(`
        CREATE TABLE rd_projects (
          id BIGSERIAL PRIMARY KEY,
          work_item_id VARCHAR(120) NOT NULL UNIQUE,
          name VARCHAR(255) NOT NULL
        );
        CREATE TABLE rd_workflow_nodes (
          id BIGSERIAL PRIMARY KEY,
          project_work_item_id VARCHAR(120) NOT NULL,
          node_key VARCHAR(120) NOT NULL
        );
        CREATE TABLE rd_ipd_tasks (
          id BIGSERIAL PRIMARY KEY,
          task_code VARCHAR(64) NOT NULL UNIQUE,
          parent_task_id INTEGER,
          project_id VARCHAR(128) NOT NULL,
          phase VARCHAR(64) NOT NULL DEFAULT '开发',
          title VARCHAR(255) NOT NULL,
          task_type VARCHAR(32) NOT NULL DEFAULT 'dev',
          priority VARCHAR(16) NOT NULL DEFAULT 'P1',
          status VARCHAR(32) NOT NULL DEFAULT 'todo',
          owner_role VARCHAR(64) NOT NULL DEFAULT '研发工程师',
          assignee_name VARCHAR(64) NOT NULL DEFAULT '',
          planned_start VARCHAR(32),
          planned_end VARCHAR(32),
          actual_end VARCHAR(32),
          lock_version INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE rd_ipd_issues (
          id BIGSERIAL PRIMARY KEY,
          issue_code VARCHAR(64) NOT NULL UNIQUE,
          project_id VARCHAR(128) NOT NULL,
          title VARCHAR(255) NOT NULL,
          lock_version INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE rd_ipd_timesheets (
          id BIGSERIAL PRIMARY KEY,
          entry_date VARCHAR(32) NOT NULL,
          project_id VARCHAR(128) NOT NULL,
          lock_version INTEGER NOT NULL DEFAULT 1
        );
        INSERT INTO rd_projects (work_item_id, name) VALUES ('MG-PG-1', '存量飞书项目');
        INSERT INTO rd_ipd_tasks (task_code, project_id, title) VALUES ('TSK-MG-1', 'MG-PG-1', '存量飞书任务');
      `);

      const pgAdapter: any = {
        sequelize: {
          getDialect: () => 'postgres',
          async query(sql: string) {
            const res = await pg.query(sql);
            return [res.rows, res];
          },
        },
      };

      // Run both additive migrations twice to verify 100% idempotency
      await applyIpdAdditiveSchemaMigration(pgAdapter);
      await applyIpdAdditiveSchemaMigration(pgAdapter);
      await ensureIpdOpsWave2aSchema(pgAdapter);
      expect((await pg.query('SELECT description, progress FROM rd_ipd_tasks')).rows)
        .toEqual([{ description: null, progress: null }]);
      await pg.exec("UPDATE rd_ipd_tasks SET description='校验', progress='已完成'");
      await ensureIpdOpsWave2aSchema(pgAdapter);
      expect((await pg.query('SELECT description, progress FROM rd_ipd_tasks')).rows)
        .toEqual([{ description: '校验', progress: '已完成' }]);

      const projRow = await pg.query<{
        work_item_id: string;
        local_edited_fields: unknown;
        local_edited_at: unknown;
        local_edited_by: unknown;
      }>(`SELECT work_item_id, local_edited_fields, local_edited_at, local_edited_by FROM rd_projects WHERE work_item_id = 'MG-PG-1'`);
      expect(projRow.rows[0]).toEqual({
        work_item_id: 'MG-PG-1',
        local_edited_fields: [],
        local_edited_at: null,
        local_edited_by: null,
      });

      const taskRow = await pg.query<{
        task_code: string;
        local_edited_fields: unknown;
        local_edited_at: unknown;
        local_edited_by: unknown;
      }>(`SELECT task_code, local_edited_fields, local_edited_at, local_edited_by FROM rd_ipd_tasks WHERE task_code = 'TSK-MG-1'`);
      expect(taskRow.rows[0]).toEqual({
        task_code: 'TSK-MG-1',
        local_edited_fields: [],
        local_edited_at: null,
        local_edited_by: null,
      });
    } finally {
      await pg.close();
    }
  }, 20_000);

  it('restricts synced node writes to the active DB-backed writer and returns the saved detail', async () => {
    const { db, app, rolesUsers, invokeAction } = createHarness();
    await new PluginRdWorkbenchServer(app).load();
    await db.getCollection('rd_projects').model.create({
      work_item_id: 'P-173', name: 'Sample', source: 'meegle', data_source: 'live', status: 'open',
      project_members: ['成员甲'],
    });
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'P-173', node_key: 'A', source: 'meegle', lock_version: 1,
      status: 'doing', node_type: 'activity', raw_json: { es: '2031-02-01', ef: '2031-02-14' },
    });
    const user = { id: 71, nickname: '成员甲', roles: ['rd_member', 'rd_viewer'] };
    rolesUsers.push({ userId: 71, roleName: 'rd_viewer' }, { userId: 71, roleName: 'rd_member' },
      { userId: 73, roleName: 'rd_member' });
    const body = { projectId: 'P-173', nodeKey: 'A', expectedLockVersion: 1, note: 'Sample progress' };
    const write = (currentRole: string, identity: { id: number; nickname?: string; roles: string[] } = user) => invokeAction('ipdNodeUpdate', {
      method: 'POST', user: identity, currentRole, body,
    });
    expect((await write('rd_viewer')).status).toBe(403);
    expect((await write('admin', { id: 72, roles: ['admin'] })).status).toBe(403);
    expect(await write('rd_member', { id: 73, nickname: '成员乙', roles: ['rd_member'] }))
      .toMatchObject({ status: 403, body: { code: 'PROJECT_FORBIDDEN' } });
    expect(await db.getCollection('rd_workflow_nodes').model.findOne({ where: { project_work_item_id: 'P-173' } }))
      .toMatchObject({ lock_version: 1, status: 'doing' });
    expect(await db.getCollection('rd_node_audit_logs').model.count({ where: { project_work_item_id: 'P-173' } })).toBe(0);
    expect((await write('rd_member')).status).toBe(200);
    const detail = await invokeAction('ipdProjectDetail', { user, query: { projectId: body.projectId } });
    expect(detail.body.nodes[0]).toMatchObject({ syncedEditable: true, lockVersion: 2,
      plannedStart: '2031-02-01', plannedEnd: '2031-02-14', note: 'Sample progress', syncState: 'local' });
  });

  it('allows authorized edits on synced projects, enforces RBAC/financial isolation/CAS, invalidates caches, and preserves local edits across repeated full & workflow_patch syncs', async () => {
    const { db, app, rolesUsers, invokeAction } = createHarness();
    const plugin = new PluginRdWorkbenchServer(app);
    await plugin.load();

    const editor = { id: 101, nickname: '研发成员甲', roles: ['rd_member'] };
    const viewer = { id: 102, nickname: '只读观察者', roles: ['rd_viewer'] };
    rolesUsers.push({ userId: 101, roleName: 'rd_member' });
    rolesUsers.push({ userId: 102, roleName: 'rd_viewer' });

    const makeFullPayload = (overrides: Partial<{
      name: string;
      stage: string;
      rel: string;
      od: number;
      line: string;
      omitProject: boolean;
    }> = {}) => ({
      mode: 'full' as const,
      today: '2026-12-16',
      fetchedAt: '2026-12-16T01:00:00.000Z',
      roadmap: overrides.omitProject
        ? []
        : [
            {
              id: 'MG-PRJ-100',
              n: overrides.name ?? '飞书存量整机 A',
              sn: '存量整机 A',
              ln: overrides.line ?? '光测产品线',
              lv: '产品线级',
              st: overrides.stage ?? '开发',
              rt: 40,
              doing: ['硬件设计'],
              rel: overrides.rel ?? '2027-06-30',
              pvt: '2027-05-15',
              dvt: '2027-04-01',
              dlv: '2027-06-01',
              od: overrides.od ?? 0,
              left: 120,
              hasWf: 1,
            },
          ],
      projects: overrides.omitProject
        ? [
            {
              id: 'MG-PRJ-OTHER',
              n: '其他飞书项目',
              tpl: '产品开发流程',
              st: '概念',
              fin: 0,
              ln: '光测产品线',
              lv: '产品线级',
              rt: 10,
              up: '2026-12-16',
              tst: 0,
              hasWf: 0,
              ws: null,
              rel: '2027-09-01',
              od: 0,
            },
          ]
        : [
            {
              id: 'MG-PRJ-100',
              n: overrides.name ?? '飞书存量整机 A',
              tpl: '产品开发流程',
              owner: '创建者', project_members: [editor.nickname],
              role_owners: [{ role_id: 'role_ce644c', owners: ['远端经理'] }],
              st: overrides.stage ?? '开发',
              fin: 0,
              ln: overrides.line ?? '光测产品线',
              lv: '产品线级',
              rt: 40,
              up: '2026-12-16',
              tst: 0,
              hasWf: 1,
              ws: null,
              rel: overrides.rel ?? '2027-06-30',
              od: overrides.od ?? 0,
            },
          ],
      workflows: overrides.omitProject
        ? {}
        : {
            'MG-PRJ-100': {
              stages: ['立项', '概念', '计划', '开发', '验证', '发布'],
              hidden_dummy: 0,
              nodes: [
                {
                  k: 'node_ga', n: '发布评审', pk: 'GA', st: '发布', bd: 'gate', s: 'not_started',
                  g: 1, t: 'GA', rl: 'PDT经理', ow: [], es: null, ef: overrides.rel ?? '2027-06-30',
                  as: null, af: null, du: null, dl: 0, sp: 0, rc: 0, rf: 0, dv: [], pr: [], nx: [],
                },
                {
                  k: 'node_dev_1',
                  n: '硬件原理图设计',
                  pk: '硬件设计',
                  st: '开发',
                  bd: 'eng' as const,
                  s: 'doing' as const,
                  g: 0,
                  t: 'DEV1',
                  rl: 'PDT经理',
                  ow: ['飞书默认负责人'],
                  es: '2026-12-01',
                  ef: '2027-02-01',
                  as: '2026-12-01',
                  af: null,
                  du: 60,
                  dl: 0,
                  sp: 0,
                  rc: 1,
                  rf: 0,
                  dv: [],
                  pr: [],
                  nx: [],
                },
              ],
            },
          },
    });

    // 1. Initial inbound Meegle full sync
    await syncMeegleToDb(db, makeFullPayload());

    // Prime snapshot cache BEFORE local edit
    const snapBefore = await invokeAction('snapshot', { user: editor });
    expect(snapBefore.status).toBe(200);
    const projBefore = snapBefore.body.projects.find((p: any) => p.id === 'MG-PRJ-100');
    expect(snapBefore.body.roadmap[0].owner).toBe('远端经理');
    expect(projBefore).toMatchObject({
      id: 'MG-PRJ-100',
      source: 'meegle',
      st: '开发',
      rel: '2027-06-30',
      lockVersion: 1,
    });

    // 2. Unauthorized viewer (rd_viewer) blocked with 403
    const viewerRes = await invokeAction('ipdProjectUpdate', {
      method: 'POST',
      user: viewer,
      body: { projectId: 'MG-PRJ-100', expectedLockVersion: 1, stage: '验证' },
    });
    expect(viewerRes.status).toBe(403);
    expect(viewerRes.body.code).toBe('FORBIDDEN_WRITE_ROLE');

    // 3. Financial isolation remains strictly enforced for rd_member
    const finRes = await invokeAction('businessCasesList', {
      method: 'GET',
      user: editor,
    });
    expect(finRes.status).toBe(403);
    expect(finRes.body.code).toBe('FORBIDDEN_FINANCIAL_ACCESS');

    // 4. Stale expectedLockVersion rejected with 409 VERSION_CONFLICT
    const staleRes = await invokeAction('ipdProjectUpdate', {
      method: 'POST',
      user: editor,
      body: { projectId: 'MG-PRJ-100', expectedLockVersion: 99, stage: '验证' },
    });
    expect(staleRes.status).toBe(409);
    expect(staleRes.body.code).toBe('VERSION_CONFLICT');

    // 5. Authorized editor updates stage, plannedReleaseDate, lpdtRoleCode, isKeyProject
    await db.collection({ name: 'users' }).model.create({ nickname: 'LPDT-整机A' });
    const editRes = await invokeAction('ipdProjectUpdate', {
      method: 'POST',
      user: editor,
      body: {
        projectId: 'MG-PRJ-100',
        expectedLockVersion: 1,
        stage: '验证',
        plannedReleaseDate: '2027-08-15',
        lpdtRoleCode: 'LPDT-整机A',
        isKeyProject: true,
      },
    });
    expect(editRes.status).toBe(200);
    expect(editRes.body.project).toMatchObject({
      workItemId: 'MG-PRJ-100',
      stage: '验证',
      plannedReleaseDate: '2027-08-15',
      lpdtRoleCode: 'LPDT-整机A',
      isKeyProject: true,
      lockVersion: 2,
      localEditedFields: ['is_key_project', 'lpdt_role_code', 'planned_release_date', 'stage'],
    });
    expect(editRes.body.auditLog.action).toBe('project_updated');

    // Snapshot cache was automatically invalidated and reflects edited fields immediately
    const snapAfterEdit = await invokeAction('snapshot', { user: editor });
    const projAfterEdit = snapAfterEdit.body.projects.find((p: any) => p.id === 'MG-PRJ-100');
    const rmAfterEdit = snapAfterEdit.body.roadmap.find((r: any) => r.id === 'MG-PRJ-100');
    expect(projAfterEdit).toMatchObject({
      st: '验证',
      rel: '2027-08-15',
      lv: '公司级',
      lpdtRoleCode: 'LPDT-整机A',
      lockVersion: 2,
      localEditedFields: ['is_key_project', 'lpdt_role_code', 'planned_release_date', 'stage'],
    });
    expect(rmAfterEdit).toMatchObject({
      st: '验证',
      rel: '2027-08-15',
      owner: 'LPDT-整机A',
      lockVersion: 2,
    });

    // 6. Re-run FULL sync twice with different upstream values: untouched fields update, locally edited fields stay intact!
    await syncMeegleToDb(
      db,
      makeFullPayload({
        name: '飞书存量整机 A（远端改名）',
        stage: '立项',
        rel: '2027-01-01',
        od: 14,
      }),
    );
    await syncMeegleToDb(
      db,
      makeFullPayload({
        name: '飞书存量整机 A（第二次远端改名）',
        stage: '概念',
        rel: '2027-02-02',
        od: 21,
      }),
    );

    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-08-16T16:00:00Z'));
    const snapAfterFullSync = await invokeAction('snapshot', { user: editor, query: { refresh: '1' } })
      .finally(() => clock.mockRestore());
    expect((await db.getCollection('rd_projects').model.findOne()).overdue_days).toBe(21);
    const projAfterFull = snapAfterFullSync.body.projects.find((p: any) => p.id === 'MG-PRJ-100');
    expect(projAfterFull).toMatchObject({
      n: '飞书存量整机 A（第二次远端改名）', // untouched -> updated from Meegle
      od: 2, // Beijing calendar days since the local release date
      releaseSource: 'manual',
      st: '验证', // locally edited -> preserved!
      rel: '2027-08-15', // locally edited -> preserved!
      lv: '公司级', // locally edited -> preserved!
      lpdtRoleCode: 'LPDT-整机A', // locally edited -> preserved!
      lockVersion: 2, // lockVersion preserved
      localEditedFields: ['is_key_project', 'lpdt_role_code', 'planned_release_date', 'stage'],
    });

    // 7. Re-run workflow_patch sync (single-project refresh path) with conflicting projectPatch -> local edits STILL preserved!
    await syncMeegleToDb(db, {
      mode: 'workflow_patch',
      fetchedAt: '2026-12-16T03:00:00.000Z',
      workItemId: 'MG-PRJ-100',
      workflow: makeFullPayload().workflows['MG-PRJ-100'],
      projectPatch: {
        id: 'MG-PRJ-100',
        n: '飞书存量整机 A（单项目刷新）',
        role_owners: [{ role_name: '项目经理', owners: ['新经理'] }],
        tpl: '产品开发流程',
        st: '立项',
        fin: 0,
        ln: '射频产品线',
        lv: '产品线级',
        rt: 55,
        up: '2026-12-16',
        tst: 0,
        hasWf: 1,
        ws: null,
        rel: '2027-03-03',
        od: 7,
      },
    });

    const snapAfterPatch = await invokeAction('snapshot', { user: editor, query: { refresh: '1' } });
    const projAfterPatch = snapAfterPatch.body.projects.find((p: any) => p.id === 'MG-PRJ-100');
    expect(snapAfterPatch.body.roadmap[0].owner).toBe('LPDT-整机A');
    expect(projAfterPatch).toMatchObject({
      n: '飞书存量整机 A（单项目刷新）', // untouched -> updated
      ln: '射频产品线', // untouched -> updated
      st: '验证', // preserved
      rel: '2027-08-15', // preserved
      lv: '公司级', // preserved
      lpdtRoleCode: 'LPDT-整机A', // preserved
    });

    const clear = await invokeAction('ipdProjectUpdate', {
      method: 'POST', user: editor,
      body: { projectId: 'MG-PRJ-100', expectedLockVersion: 2, plannedReleaseDate: null },
    });
    expect(clear.status).toBe(200);
    expect(clear.body.project).toMatchObject({ plannedReleaseDate: null, lockVersion: 3 });
    await syncMeegleToDb(db, makeFullPayload({ rel: '2027-04-20' }));
    expect(await db.getCollection('rd_projects').model.findOne()).toMatchObject({
      planned_release_date: null, local_edited_fields: expect.arrayContaining(['planned_release_date']),
    });
    const afterClear = await buildSnapshotFromDb(db, Date.parse('2027-04-20T16:00:00Z'), 'projects');
    expect(afterClear.projects[0]).toMatchObject({ rel: '2027-04-20', releaseSource: 'review', od: 1 });
    const detail = await invokeAction('ipdProjectDetail', { user: editor, query: { projectId: 'MG-PRJ-100' } });
    expect(detail.body.project).toMatchObject({ plannedReleaseDate: '2027-04-20', od: expect.any(Number) });

    // 8. Full sync omitting locally-edited project soft-archives it instead of hard-deleting
    const archiveSync = await syncMeegleToDb(db, makeFullPayload({ omitProject: true }));
    expect(archiveSync.archivedCount).toBe(1);
    const archivedRow = await db
      .getCollection('rd_projects')
      .model.findOne({ where: { work_item_id: 'MG-PRJ-100' } });
    expect(archivedRow).toBeTruthy();
    expect(archivedRow.status).toBe('archived');
    expect(archivedRow.stage).toBe('验证');
  });

  it('intersects product lines with project membership before computing the task tree and totals', async () => {
    const { db, app, rolesUsers, invokeAction } = createHarness();
    await new PluginRdWorkbenchServer(app).load();
    const user = { id: 301, nickname: '研发甲', roles: ['rd_member'] };
    const other = { id: 302, nickname: '研发乙', roles: ['rd_member'] };
    for (const member of [user, other]) rolesUsers.push({ userId: member.id, roleName: 'rd_member' });
    await db.getCollection('rd_projects').model.bulkCreate([
      { work_item_id: 'A', line_name: '甲线', project_members: [user.nickname] },
      { work_item_id: 'B', product_line: '乙,线', project_members: [user.nickname] },
      { work_item_id: 'C', line_name: '甲线', project_members: [other.nickname] },
      { work_item_id: 'D', line_name: '丙线', project_members: [user.nickname] },
    ]);
    await db.getCollection('rd_ipd_tasks').model.bulkCreate(['A', 'B', 'C', 'D'].map(project_id => ({
      task_code: 'T-' + project_id, project_id, title: project_id, description: '描述' + project_id,
      progress: '进展' + project_id, status: project_id === 'C' ? 'blocked' : 'todo',
    })));
    const query = { productLines: JSON.stringify(['甲线', '乙,线']) };
    const list = await invokeAction('ipdTasksList', { user, query });
    expect(list.status).toBe(200);
    expect(list.body.flat.map((t: any) => t.projectId)).toEqual(['A', 'B']);
    expect(list.body.tree.map((t: any) => t.progress)).toEqual(['进展A', '进展B']);
    expect(list.body.summary).toMatchObject({ total: 2, blocked: 0 });
    const second = await invokeAction('ipdTasksList', { user: other, query });
    expect(second.body.flat.map((t: any) => t.projectId)).toEqual(['C']);
    const mismatch = await invokeAction('ipdTasksList', { user, query: { ...query, projectId: 'D' } });
    expect(mismatch.body).toMatchObject({ total: 0, flat: [], tree: [] });
    const invalid = await invokeAction('ipdTasksList', { user, query: { productLines: '[1]' } });
    expect(invalid.status).toBe(400);
  });

  it('preserves only locally changed task text, including a clear, across incremental syncs', async () => {
    const { db, app, rolesUsers, invokeAction } = createHarness();
    await new PluginRdWorkbenchServer(app).load();
    const user = { id: 303, nickname: '研发甲', roles: ['rd_member'] };
    rolesUsers.push({ userId: user.id, roleName: 'rd_member' });
    await db.getCollection('rd_projects').model.create({ work_item_id: 'P', project_members: [user.nickname] });
    const task = { externalWorkItemId: 'T-04', projectId: 'P', title: '同步任务' };
    const sync = async (text: Record<string, string>) => {
      await syncMeegleWorkItemsToDb(db, { tasks: [{ ...task, ...text }] });
      return (await invokeAction('ipdTasksList', { user })).body.flat[0];
    };
    const original = await sync({ description: '远端描述', progress: '初始进展' });
    expect(original).toMatchObject({ description: '远端描述', progress: '初始进展' });
    const edit = await invokeAction('ipdTasksUpdate', { method: 'POST', user,
      body: { id: original.id, lockVersion: original.lockVersion, description: '本地\n描述', progress: '初始进展' } });
    expect(edit.body.localEditedFields).toEqual(['description']);
    const updated = await sync({ description: '新描述', progress: '新进展' });
    expect(updated).toMatchObject({ description: '本地\n描述', progress: '新进展' });
    const partial = await sync({});
    expect(partial.progress).toBe('新进展');
    const clear = await invokeAction('ipdTasksUpdate', { method: 'POST', user,
      body: { id: original.id, lockVersion: partial.lockVersion, progress: '' } });
    expect(clear.body.localEditedFields).toEqual(['description', 'progress']);
    expect(await sync({ description: '远端', progress: '完成' })).toMatchObject({
      description: '本地\n描述', progress: null, localEditedFields: ['description', 'progress'],
    });
  });

  it('allows authorized single & bulk edits on synced tasks, blocks viewer & synced delete, and preserves local edits across Pass 1 & Pass 2 syncs', async () => {
    const { db, app, rolesUsers, invokeAction } = createHarness();
    const plugin = new PluginRdWorkbenchServer(app);
    await plugin.load();

    const editor = { id: 201, nickname: '研发成员乙', roles: ['rd_member'] };
    const viewer = { id: 202, nickname: '只读观察者乙', roles: ['rd_viewer'] };
    rolesUsers.push({ userId: 201, roleName: 'rd_member' });
    rolesUsers.push({ userId: 202, roleName: 'rd_viewer' });

    await db.getCollection('rd_projects').model.create({
      work_item_id: 'MG-PRJ-200', project_members: [editor.nickname],
    });
    // 1. Initial sync of parent task (04) + child task (12)
    await syncMeegleWorkItemsToDb(db, {
      fetchedAt: '2026-12-16T01:00:00.000Z',
      tasks: [
        {
          externalWorkItemId: 'T04-PARENT-1',
          externalItemType: '04',
          projectId: 'MG-PRJ-200',
          phase: '开发',
          title: '整机主板开发',
          taskType: 'dev',
          priority: 'P1',
          status: 'todo',
          ownerRole: '硬件工程师',
          assigneeName: '硬件甲',
          plannedEnd: '2027-03-01',
        },
        {
          externalWorkItemId: 'T12-CHILD-1',
          externalParentWorkItemId: 'T04-PARENT-1',
          externalItemType: '12',
          projectId: 'MG-PRJ-200',
          phase: '开发',
          title: '电源模块联调',
          taskType: 'dev',
          priority: 'P2',
          status: 'todo',
          ownerRole: '硬件工程师',
          assigneeName: '硬件乙',
          plannedEnd: '2027-02-20',
        },
      ],
    });

    const initialList = await invokeAction('ipdTasksList', {
      user: editor,
      query: { projectId: 'MG-PRJ-200' },
    });
    expect(initialList.status).toBe(200);
    const parentTask = initialList.body.flat.find((t: any) => t.externalWorkItemId === 'T04-PARENT-1');
    const childTask = initialList.body.flat.find((t: any) => t.externalWorkItemId === 'T12-CHILD-1');
    expect(childTask.parentTaskId).toBe(parentTask.id);

    // 2. Viewer blocked with 403
    const viewerEdit = await invokeAction('ipdTasksUpdate', {
      method: 'POST',
      user: viewer,
      body: { id: childTask.id, title: '越权修改', lockVersion: childTask.lockVersion },
    });
    expect(viewerEdit.status).toBe(403);

    // 3. Delete on synced task remains blocked with 403 MEEGLE_RECORD_READONLY
    const delRes = await invokeAction('ipdTasksDelete', {
      method: 'POST',
      user: editor,
      body: { id: childTask.id, lockVersion: childTask.lockVersion },
    });
    expect(delRes.status).toBe(403);
    expect(delRes.body.message).toContain('关闭或取消');
    expect(delRes.body.code).toBe('MEEGLE_RECORD_READONLY');

    // 4. Authorized editor updates child task title, status->done, and unlinks parentTaskId->null
    const editTaskRes = await invokeAction('ipdTasksUpdate', {
      method: 'POST',
      user: editor,
      body: {
        id: childTask.id,
        title: '电源模块联调（本地修正）',
        status: 'done',
        parentTaskId: null,
        lockVersion: childTask.lockVersion,
      },
    });
    expect(editTaskRes.status).toBe(200);
    expect(editTaskRes.body.title).toBe('电源模块联调（本地修正）');
    expect(editTaskRes.body.status).toBe('done');
    expect(editTaskRes.body.parentTaskId).toBeNull();
    expect(editTaskRes.body.localEditedFields).toEqual(
      expect.arrayContaining(['title', 'status', 'actual_end', 'parent_task_id']),
    );

    // 5. Authorized bulkEditWorkItems updates parent task priority & plannedEnd and records local_edited_fields
    const bulkRes = await invokeAction('bulkEditWorkItems', {
      method: 'POST',
      user: editor,
      body: {
        entityType: 'tasks',
        ids: [parentTask.id],
        patch: { priority: 'P0', plannedEnd: '2027-04-10' },
      },
    });
    expect(bulkRes.status).toBe(200);
    expect(bulkRes.body.updatedIds).toEqual([parentTask.id]);

    // 6. Re-sync TWICE via syncMeegleWorkItemsToDb with conflicting upstream values (Pass 1 & Pass 2)
    for (const cycle of [1, 2]) {
      await syncMeegleWorkItemsToDb(db, {
        fetchedAt: `2026-12-16T0${cycle + 1}:00:00.000Z`,
        tasks: [
          {
            externalWorkItemId: 'T04-PARENT-1',
            externalItemType: '04',
            projectId: 'MG-PRJ-200',
            phase: `验证-R${cycle}`,
            title: `整机主板开发-远端R${cycle}`,
            taskType: 'dev',
            priority: 'P2',
            status: 'in_progress',
            ownerRole: '硬件工程师',
            assigneeName: '硬件甲',
            plannedEnd: '2027-01-15',
          },
          {
            externalWorkItemId: 'T12-CHILD-1',
            externalParentWorkItemId: 'T04-PARENT-1',
            externalItemType: '12',
            projectId: 'MG-PRJ-200',
            phase: `验证-R${cycle}`,
            title: `远端覆盖尝试R${cycle}`,
            taskType: 'dev',
            priority: 'P1',
            status: 'todo',
            ownerRole: '硬件工程师',
            assigneeName: '硬件乙',
            plannedEnd: '2027-02-28',
          },
        ],
      });
    }

    // 7. Verify untouched fields updated while EVERY locally edited field (single & bulk, Pass 1 & Pass 2) survived!
    const afterSyncList = await invokeAction('ipdTasksList', {
      user: editor,
      query: { projectId: 'MG-PRJ-200', refresh: '1' },
    });
    expect(afterSyncList.status).toBe(200);
    const parentAfter = afterSyncList.body.flat.find((t: any) => t.id === parentTask.id);
    const childAfter = afterSyncList.body.flat.find((t: any) => t.id === childTask.id);

    expect(parentAfter).toMatchObject({
      phase: '验证-R2', // untouched -> updated from Meegle
      title: '整机主板开发-远端R2', // untouched -> updated from Meegle
      status: 'in_progress', // untouched -> updated from Meegle
      priority: 'P0', // bulk-edited -> preserved!
      plannedEnd: '2027-04-10', // bulk-edited -> preserved!
      localEditedFields: ['planned_end', 'priority'],
    });

    expect(childAfter).toMatchObject({
      phase: '验证-R2', // untouched -> updated from Meegle
      priority: 'P1', // untouched -> updated from Meegle
      plannedEnd: '2027-02-28', // untouched -> updated from Meegle
      title: '电源模块联调（本地修正）', // locally edited -> preserved!
      status: 'done', // locally edited -> preserved!
      parentTaskId: null, // locally unlinked -> NOT relinked by Pass 2!
    });
    expect(childAfter.actualEnd).toBeTruthy();
  });
});
