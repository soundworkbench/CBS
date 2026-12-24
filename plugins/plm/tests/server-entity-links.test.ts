import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it, vi } from 'vitest';
import { PluginRdWorkbenchServer } from '../src/server/plugin';
import { entityLinksDdl } from '../src/server/ipd-ops/entity-link-schema';
import { syncMeegleWorkItemsToDb } from '../src/server/ipd-ops/meegle-workitems-sync-service';
import { taskOverdueDays } from '../src/server/ipd-ops/tasks-service';
import * as writeback from '../src/server/meegle-writeback/item-edits';
import * as outbox from '../src/server/meegle-writeback/enqueue';
import { createHarness } from './meegle-sync-fixture';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));
vi.mock('@nocobase/server', () => ({
  Plugin: class {
    db: any;
    constructor(public app: any) { this.db = app.db; }
  },
}));

const editor = { id: 51, roles: ['rd_member'], nickname: '成员甲' };
const viewer = { id: 52, roles: ['rd_viewer'], nickname: '观察员' };
const outsider = { id: 53, roles: ['rd_member'], nickname: '成员乙' };
const LINKS = 'rd_ipd_entity_links';

async function setup() {
  const { db, app, rolesUsers, invokeAction } = createHarness();
  await new PluginRdWorkbenchServer(app).load();
  for (const user of [editor, viewer, outsider]) rolesUsers.push({ userId: user.id, roleName: user.roles[0] });
  const model = (name: string) => db.getCollection(name).model;
  await model('rd_projects').bulkCreate([
    { work_item_id: 'A', source: 'meegle', stage: '开发', project_members: [editor.nickname, viewer.nickname] },
    { work_item_id: 'B', source: 'meegle', stage: '验证', project_members: [editor.nickname, outsider.nickname] },
  ]);
  const write = (name: string, body: Record<string, unknown>, user = editor) =>
    invokeAction(name, { method: 'POST', user, body });
  const create = async (name: string, body: Record<string, unknown>) => {
    const response = await write(name, { projectId: 'A', ...body });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    return response.body;
  };
  const read = (name: string, entityType: string, entityId: number, user = editor) =>
    invokeAction(name, { user, query: { entityType, entityId: String(entityId) } });
  return {
    db, model, write, read, invokeAction,
    task: (body = {}) => create('ipdTasksCreate', { title: '电源调试', phase: '试产', ...body }),
    risk: (body = {}) => create('ipdRisksCreate', { title: '交付风险', ...body }),
    issue: (body = {}) => create('ipdIssuesCreate', { title: '温升超标', severity: 'S2', ...body }),
    links: (type: string, id: number, user = editor) => read('ipdWorkItemLinks', type, id, user),
    check: (type: string, id: number, user = editor) => read('ipdWorkItemCloseCheck', type, id, user),
  };
}

describe('任务、风险与问题派生', () => {
  it('blocks the task, carries its fields to the issue and shows the link on both ends', async () => {
    const { task, write, links, model } = await setup();
    const source = await task({ priority: 'P0', description: '样机上电异常' });
    const result = await write('ipdTaskDeriveIssue', { id: source.id, lockVersion: 1 });
    expect(result.status, JSON.stringify(result.body)).toBe(201);
    expect(result.body).toMatchObject({
      relationType: 'derived', sourceType: 'task', targetType: 'issue',
      source: { id: source.id, status: 'blocked', lockVersion: 2 },
      target: { projectId: 'A', status: 'open', priority: 'P0', stageName: '试产' },
    });
    expect(result.body.target.title).toContain('电源调试');
    expect(result.body.target.reproSteps).toContain(source.taskCode);
    expect(result.body.target.reproSteps).toContain('样机上电异常');
    expect(await model(LINKS).findOne()).toMatchObject({
      source_type: 'task', source_id: source.id, target_type: 'issue', target_id: result.body.target.id,
      relation_type: 'derived', created_by: String(editor.id),
    });
    const outbound = await links('task', source.id);
    expect(outbound.body).toMatchObject({
      inboundLinks: [], outboundLinks: [{
        linkId: result.body.linkId, entityType: 'issue', entityId: result.body.target.id,
        code: result.body.target.issueCode, status: 'open', stageName: '试产', isClosed: false,
      }],
    });
    expect((await links('issue', result.body.target.id)).body).toMatchObject({
      outboundLinks: [], inboundLinks: [{ entityType: 'task', entityId: source.id, code: source.taskCode, status: 'blocked' }],
    });
  });

  it('triggers the risk, leaves other sources unchanged and counts finished derived tasks', async () => {
    const { risk, issue, write, links } = await setup();
    const source = await risk({ riskLevel: 'high' });
    const toIssue = await write('ipdRiskDeriveIssue', { id: source.id, lockVersion: 1 });
    expect(toIssue.body).toMatchObject({ source: { status: 'triggered' }, target: { severity: 'S1' } });

    const bug = await issue();
    const toRisk = await write('ipdIssueDeriveRisk', { id: bug.id, lockVersion: 1, title: '批次扩散' });
    expect(toRisk).toMatchObject({ status: 201, body: {
      source: { status: 'open', lockVersion: 2 }, target: { title: '批次扩散', riskLevel: 'medium', projectId: 'A' },
    } });
    const derive = (sourceType: string, id: number, lockVersion: number) =>
      write('ipdWorkItemDeriveTask', { sourceType, id, lockVersion });
    const first = await derive('issue', bug.id, 2);
    expect(first).toMatchObject({ status: 201, body: { source: { status: 'open' }, target: { status: 'todo' } } });
    expect((await derive('issue', bug.id, 3)).status).toBe(201);
    expect(await derive('risk', source.id, 2)).toMatchObject({ status: 201, body: { source: { status: 'triggered' } } });
    expect((await write('ipdTasksUpdate', {
      id: first.body.target.id, lockVersion: 1, status: 'done', forceClose: true,
    })).status).toBe(200);
    expect((await links('issue', bug.id)).body).toMatchObject({ derivedTaskTotal: 2, derivedTaskDone: 1 });
    expect((await links('risk', source.id)).body).toMatchObject({ derivedTaskTotal: 1, derivedTaskDone: 0 });
  });

  it('rejects foreign projects, readers, stale versions and malformed input without creating anything', async () => {
    const { task, write, links, check, invokeAction, model } = await setup();
    const { id } = await task();
    const derive = (body = {}, user = editor) => write('ipdTaskDeriveIssue', { id, lockVersion: 1, ...body }, user);
    expect((await derive({ projectId: 'B' })).status).toBe(403);
    expect((await derive({}, outsider)).status).toBe(403);
    expect((await derive({}, viewer)).status).toBe(403);
    expect((await derive({ lockVersion: 3 })).status).toBe(409);
    expect((await derive({ id: 9999 })).status).toBe(404);
    expect((await derive({ status: 'closed' })).status).toBe(400);
    expect((await derive({ sourceType: 'customer_complaint' })).status).toBe(400);
    expect((await write('ipdWorkItemDeriveTask', { sourceType: 'task', id, lockVersion: 1 })).status).toBe(400);
    expect((await invokeAction('ipdTaskDeriveIssue', { user: editor, body: { id, lockVersion: 1 } })).status).toBe(405);
    for (const read of [links, check]) {
      expect((await read('task', id, outsider)).status).toBe(403);
      expect((await read('task', id, viewer)).status).toBe(200);
      expect((await read('task', 9999)).status).toBe(404);
      expect((await read('project', id)).status).toBe(400);
    }
    expect(await model('rd_ipd_issues').count()).toBe(0);
    expect(await model(LINKS).count()).toBe(0);
    expect(await model('rd_ipd_tasks').findOne({ where: { id } })).toMatchObject({ status: 'todo', lock_version: 1 });
  });

  it('hides linked records the viewer cannot see', async () => {
    const { task, issue, model, links, check } = await setup();
    const own = await task();
    const foreign = await issue({ projectId: 'B' });
    await model(LINKS).create({
      source_type: 'task', source_id: own.id, target_type: 'issue', target_id: foreign.id, relation_type: 'derived',
    });
    expect((await links('task', own.id)).body.outboundLinks).toHaveLength(1);
    expect((await links('task', own.id, viewer)).body.outboundLinks).toEqual([]);
    expect((await check('task', own.id, viewer)).body).toEqual({ hasUnclosedLinks: false, unclosedLinks: [] });
  });

  it('creates once when the same form is submitted twice', async () => {
    const { task, write, model } = await setup();
    const { id } = await task();
    const body = { id, lockVersion: 1 };
    const calls = await Promise.all([write('ipdTaskDeriveIssue', body), write('ipdTaskDeriveIssue', body)]);
    expect(calls.map(call => call.status).sort()).toEqual([201, 409]);
    expect(await model('rd_ipd_issues').count()).toBe(1);
    expect(await model(LINKS).count()).toBe(1);
  });

  it('protects the mark on synced sources from later imports and queues nothing for Meegle', async () => {
    const { db, write, model } = await setup();
    const sync = () => syncMeegleWorkItemsToDb(db, {
      risks: [{ projectId: 'A', externalWorkItemId: 'SYNC-1', externalItemType: '03', title: '同步风险' }],
    });
    await sync();
    const item = vi.spyOn(writeback, 'enqueueItem');
    const edits = vi.spyOn(outbox, 'enqueueEdits');
    const { id } = await model('rd_ipd_risks').findOne();
    const result = await write('ipdRiskDeriveIssue', { id, lockVersion: 1 });
    expect(result.status, JSON.stringify(result.body)).toBe(201);
    expect(result.body.source.localEditedFields).toContain('status');
    expect(result.body.target.sourceSystem).toBe('native');
    expect(item).not.toHaveBeenCalled();
    expect(edits).not.toHaveBeenCalled();
    await sync();
    expect(await model('rd_ipd_risks').findOne({ where: { id } })).toMatchObject({ status: 'triggered' });
    vi.restoreAllMocks();
  });
});

describe('关闭前关联校验', () => {
  it('returns the unclosed links and closes only after confirmation', async () => {
    const { issue, risk, write, check } = await setup();
    const bug = await issue();
    const { body: { target } } = await write('ipdWorkItemDeriveTask', { sourceType: 'issue', id: bug.id, lockVersion: 1 });
    const unclosed = { hasUnclosedLinks: true, unclosedLinks: [{ entityType: 'task', entityId: target.id }] };
    expect((await check('issue', bug.id)).body).toMatchObject(unclosed);
    const close = (extra = {}) => write('ipdIssuesTransition', {
      id: bug.id, lockVersion: 2, targetStatus: 'closed', ...extra,
    });
    expect(await close()).toMatchObject({ status: 409, body: unclosed });
    expect(await close({ forceClose: false })).toMatchObject({ status: 409 });
    expect(await close({ forceClose: true })).toMatchObject({ status: 200, body: { status: 'closed' } });
    // The issue is closed now, so the task no longer has an open counterpart.
    expect((await check('task', target.id)).body).toEqual({ hasUnclosedLinks: false, unclosedLinks: [] });
    expect((await write('ipdTasksUpdate', { id: target.id, lockVersion: 1, status: 'done' })).status).toBe(200);

    const hazard = await risk();
    await write('ipdWorkItemDeriveTask', { sourceType: 'risk', id: hazard.id, lockVersion: 1 });
    const closeRisk = (extra = {}) => write('ipdRisksUpdate', { id: hazard.id, lockVersion: 2, status: 'closed', ...extra });
    expect((await closeRisk()).status).toBe(409);
    expect((await closeRisk({ forceClose: true })).status).toBe(200);
  });

  it('checks bulk closes only and leaves unconfirmed rows open', async () => {
    const { task, write, model } = await setup();
    const linked = await task();
    const free = await task({ title: '结构评审' });
    await write('ipdTaskDeriveIssue', { id: linked.id, lockVersion: 1 });
    const query = vi.spyOn(model(LINKS), 'findAll');
    const bulk = (patch: object, extra = {}) =>
      write('bulkEditWorkItems', { entityType: 'tasks', ids: [linked.id, free.id], patch, ...extra });
    expect((await bulk({ priority: 'P2' })).body.updatedIds).toEqual([linked.id, free.id]);
    expect((await bulk({ status: 'in_progress' })).body.updatedIds).toEqual([linked.id, free.id]);
    expect(query).not.toHaveBeenCalled();
    expect((await bulk({ status: 'done' })).body).toMatchObject({
      updatedIds: [free.id], hasUnclosedLinks: true, unclosedLinks: [{ entityType: 'issue' }],
      failed: [{ id: linked.id, code: 'UNCLOSED_LINKS' }],
    });
    expect((await bulk({ status: 'done' }, { forceClose: true })).body).toMatchObject({ updatedIds: [linked.id], failed: [] });
  });
});

describe('逾期天数与关联表', () => {
  it('counts Beijing calendar days for unfinished tasks only', async () => {
    const lateUtc = Date.parse('2026-12-20T17:00:00Z');
    expect(taskOverdueDays('in_progress', '2026-12-18', lateUtc)).toBe(3);
    expect(taskOverdueDays('todo', '2026-12-21', lateUtc)).toBe(0);
    for (const status of ['done', 'cancelled']) expect(taskOverdueDays(status, '2026-12-18', lateUtc)).toBe(0);
    for (const due of [null, '', '待定']) expect(taskOverdueDays('todo', due, lateUtc)).toBe(0);

    const { task, invokeAction, model } = await setup();
    await task({ plannedEnd: '2020-01-01' });
    await task({ plannedEnd: '2020-01-01', status: 'done' });
    const { body } = await invokeAction('ipdTasksList', { user: editor });
    expect(body.flat[0].overdueDays).toBeGreaterThan(0);
    expect(body.flat[1]).not.toHaveProperty('overdueDays');
    expect(await model('rd_ipd_issues').count()).toBe(0);
  });

  it('installs repeatedly and rejects duplicate or unknown links', async () => {
    const pg = new PGlite();
    try {
      await pg.exec('CREATE TABLE rd_ipd_issues (id bigserial primary key)');
      for (const sql of [...entityLinksDdl, ...entityLinksDdl]) await pg.exec(sql);
      const insert = (type: string) => pg.query(`INSERT INTO rd_ipd_entity_links
        (source_type, source_id, target_type, target_id, created_by) VALUES ($1, 1, 'issue', 2, '51')`, [type]);
      await insert('task');
      await expect(insert('task')).rejects.toThrow(/uq_rd_ipd_entity_link/);
      await expect(insert('project')).rejects.toThrow(/check constraint/);
      await pg.query('SELECT stage_name FROM rd_ipd_issues');
    } finally {
      await pg.close();
    }
  });
});
