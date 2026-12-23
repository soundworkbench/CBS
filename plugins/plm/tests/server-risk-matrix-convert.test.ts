import { describe, expect, it, vi } from 'vitest';
import { PluginRdWorkbenchServer } from '../src/server/plugin';
import { syncMeegleWorkItemsToDb } from '../src/server/ipd-ops/meegle-workitems-sync-service';
import { computeMcpCapabilitiesFromRoles, getMcpToolByName } from '../src/server/mcp';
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
const projectId = 'A';

async function setup() {
  const { db, app, rolesUsers, invokeAction } = createHarness();
  await new PluginRdWorkbenchServer(app).load();
  for (const user of [editor, viewer, outsider]) rolesUsers.push({ userId: user.id, roleName: user.roles[0] });
  const model = (name: string) => db.getCollection(name).model;
  await model('rd_projects').bulkCreate([
    { work_item_id: projectId, source: 'meegle', project_members: [editor.nickname, viewer.nickname] },
    { work_item_id: 'B', source: 'meegle', project_members: [editor.nickname, outsider.nickname] },
  ]);
  const write = (name: string, body: Record<string, unknown>, user = editor) =>
    invokeAction(name, { method: 'POST', user, body });
  const create = async (fields = {}) => {
    const response = await write('ipdRisksCreate', { title: '交付风险', projectId, ...fields });
    expect(response.status).toBe(201);
    return response.body;
  };
  const convert = (id: number, fields = {}, user = editor) =>
    write('ipdRiskConvertToTask', { id, projectId, lockVersion: 1, ...fields }, user);
  return { db, model, write, create, convert, invokeAction };
}

describe('项目风险评估与处置', () => {
  it('preserves missing axes, validates writes and rejects stale or forged links', async () => {
    const { create, write, invokeAction } = await setup();
    const risk = await create({ riskLevel: 'low' });
    expect(risk).toMatchObject({ probability: null, impact: null, linkedTaskId: null, linkedTaskCode: null });
    const update = (patch: object) => write('ipdRisksUpdate', { id: risk.id, lockVersion: 1, ...patch });
    expect((await update({ probability: 'urgent' })).status).toBe(400);
    expect((await update({ linkedTaskId: 42, linkedTaskCode: 'OTHER' })).status).toBe(400);
    expect(await update({ probability: 'high', impact: 'medium' })).toMatchObject({
      status: 200, body: { lockVersion: 2, probability: 'high', impact: 'medium' },
    });
    expect((await update({ impact: 'low' })).status).toBe(409);
    expect((await update({ lockVersion: 2, impact: null })).status).toBe(200);
    const list = await invokeAction('ipdRisksList', { user: editor });
    expect(list.body.items).toMatchObject([{ probability: 'high', impact: null }]);
  });

  it('serializes concurrent and repeated conversions and audits both links in the same transaction', async () => {
    const { create, model, convert, write } = await setup();
    const risk = await create({ probability: 'high', impact: 'high', mitigationPlan: '准备备件' });
    const tasks = model('rd_ipd_tasks');
    const audit = model('rd_workbox_audit_logs');
    const insert = vi.spyOn(tasks, 'create');
    const update = vi.spyOn(model('rd_ipd_risks'), 'update');
    const log = vi.spyOn(audit, 'create');
    const calls = await Promise.all([convert(risk.id), convert(risk.id)]);
    expect(calls.map(r => r.status)).toEqual([200, 200]);
    expect(calls.map(r => r.body.alreadyConverted).sort()).toEqual([false, true]);
    const { task } = calls[0].body;
    expect(task).toMatchObject({ projectId, sourceRiskId: risk.id, description: '准备备件' });
    for (const result of calls) expect(result.body.risk).toMatchObject({
      linkedTaskId: task.id, linkedTaskCode: task.taskCode, lockVersion: 2,
    });
    expect(await convert(risk.id)).toMatchObject({ body: { task: { id: task.id }, alreadyConverted: true } });
    expect(await tasks.count()).toBe(1);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledTimes(1);
    const options = insert.mock.calls[0][1] as { transaction: object };
    expect(options.transaction).toBeTruthy();
    for (const spy of [update, log]) expect((spy.mock.calls[0][1] as typeof options).transaction).toBe(options.transaction);
    expect((await write('ipdRisksUpdate', { id: risk.id, projectId: 'B', lockVersion: 2 })).status).toBe(409);
    expect((await write('ipdTasksUpdate', { id: task.id, projectId: 'B', lockVersion: 1 })).status).toBe(409);
  });

  it('denies foreign projects, nonmembers, viewers, stale and closed risks before creating a task', async () => {
    const { create, convert, model } = await setup();
    const { id } = await create();
    expect((await convert(id, { projectId: 'B' })).status).toBe(403);
    expect((await convert(id, {}, outsider)).status).toBe(403);
    expect((await convert(id, { projectId: 'B' }, outsider)).status).toBe(403);
    expect((await convert(id, {}, viewer)).status).toBe(403);
    expect((await convert(id, { lockVersion: 3 })).status).toBe(409);
    expect((await convert((await create({ status: 'closed' })).id)).status).toBe(409);
    expect(await model('rd_ipd_tasks').count()).toBe(0);
  });

  it('keeps assessments and same-project links through subsequent imports', async () => {
    const { db, write, convert, model } = await setup();
    const sync = (projectId: string) => syncMeegleWorkItemsToDb(db, {
      risks: [{ projectId, externalWorkItemId: 'SYNC-1', externalItemType: '03', title: '同步风险' }],
    });
    await sync('A');
    const { id } = await model('rd_ipd_risks').findOne();
    const patch = await write('ipdRisksUpdate', { id, lockVersion: 1, probability: 'low', impact: 'high' });
    expect(patch.body.localEditedFields).toEqual(expect.arrayContaining(['probability', 'impact']));
    const result = await convert(id, { lockVersion: 2 });
    expect(result.status).toBe(200);
    await sync('B');
    expect(await model('rd_ipd_risks').findOne()).toMatchObject({
      project_id: 'A', probability: 'low', impact: 'high', linked_task_id: result.body.task.id,
    });
  });

  it('exposes the axes to personal MCP and returns immutable task references', async () => {
    const { db, convert } = await setup();
    const auth = {
      keyId: 'fixture', keyPrefix: '', keyName: 'fixture', userId: String(editor.id), numericUserId: editor.id,
      displayName: editor.nickname, roles: editor.roles, ...computeMcpCapabilitiesFromRoles(editor.roles, true),
    };
    const upsert = getMcpToolByName('ipd_risk_upsert')!;
    expect(upsert.inputSchema.properties).toMatchObject({
      probability: { enum: ['low', 'medium', 'high', null] }, impact: { enum: ['low', 'medium', 'high', null] },
    });
    const signal = new AbortController().signal;
    const result = await upsert.execute(db, { projectId, title: '交付风险', probability: 'medium', impact: 'low' }, auth, signal);
    const { id } = result.data as { id: number };
    const { body: { task } } = await convert(id);
    const patch = await upsert.execute(db, { id, lockVersion: 2, impact: 'high' }, auth, signal);
    expect(patch.data).toMatchObject({ linkedTaskId: task.id, linkedTaskCode: task.taskCode });
    const list = await getMcpToolByName('ipd_risks_list')!.execute(db, { projectId }, auth, signal);
    expect(list.data).toMatchObject({ items: [{
      probability: 'medium', impact: 'high', linkedTaskId: task.id, linkedTaskCode: task.taskCode,
    }] });
    await expect(upsert.execute(db, { id, lockVersion: 3, linkedTaskId: 123 }, auth, signal)).rejects.toMatchObject({ status: 400 });
  });
});
