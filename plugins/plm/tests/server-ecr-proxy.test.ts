import { expect, it, vi } from 'vitest';
import { ecrActions } from '../src/server/plm/ecr-actions';
import { createEcrMockDb } from './ecr-fixture';

vi.mock('@nocobase/database', () => ({ defineCollection: (schema: unknown) => schema }));

const sign = { ecrNo: 'ECR-1', nodeId: 'qa', decision: 'approved' };
const proxy = { isProxySignoff: true, proxyReason: '  原签署人休假  ' };

async function fixture(role: string, userId = '3') {
  const db = createEcrMockDb();
  const original = db.getCollection;
  db.getCollection = (name: string) => name === 'rolesUsers'
    ? { model: { findAll: async () => [{ roleName: role }] } } : original(name);
  type Options = { transaction: object };
  const ecrs: {
    create(values: object): Promise<{ review_nodes_json: object[] }>;
    update(values: object, options: Options): Promise<number[]>;
  } = db.getCollection('rd_plm_ecrs').model;
  const audit: {
    create(entry: { detail_json: object }, options: Options): Promise<unknown>;
  } = db.getCollection('rd_workbox_audit_logs').model;
  const node = { nodeId: 'qa', roleLabel: '质量', status: 'pending', assigneeName: '测试甲', assigneeUserId: '2' };
  const row = await ecrs.create({ ecr_no: sign.ecrNo, status: 'in_review', applicant_user_id: '1',
    review_nodes_json: [node, { ...node, nodeId: 'pm', assigneeUserId: '4' }] });
  const update = vi.spyOn(ecrs, 'update');
  const log = vi.spyOn(audit, 'create');
  const actions = ecrActions(db);
  async function call(extra = {}, action = 'plmEcrNodeSignoff') {
    const ctx: any = { db, request: { body: { ...sign, ...extra } }, state: {
      currentUser: { id: userId, nickname: userId === '3' ? '测试乙' : '测试甲', roles: [role] },
      currentRole: role,
    } };
    await actions[action](ctx, async () => {});
    return ctx;
  }
  return { db, call, row, node, update, log };
}

it.each(['rd_member', 'rd_pmo', 'plm_admin'])('denies signing another pending assignment as %s', async role => {
  const { call, log, update } = await fixture(role);
  for (const input of [{}, proxy]) {
    expect(await call(input)).toMatchObject({ status: 403, body: { code: 'SIGNOFF_FORBIDDEN' } });
  }
  expect(update).not.toHaveBeenCalled();
  expect(log).not.toHaveBeenCalled();
});

it.each(['rd_member', 'rd_builder'])('allows direct signing by the assigned %s', async role => {
  const { call, row, log } = await fixture(role, '2');
  const list = await call({}, 'plmEcrs');
  expect(list.body.data.items[0].signoffScope).toEqual({ userId: '2', nodeIds: ['qa'] });
  expect(await call()).toMatchObject({ status: 200, body: { data: { ok: true } } });
  expect(row.review_nodes_json[0]).toMatchObject({ status: 'approved', signedByUserId: '2' });
  expect(log.mock.calls[0][0].detail_json).not.toHaveProperty('proxySignerUserId');
});

it.each(['rd_builder', 'admin', 'rd_admin', 'root'])('requires explicit documented proxy signing by %s', async role => {
  const { call, row, update, log } = await fixture(role);
  for (const input of [{}, { proxyReason: '事由' }, { isProxySignoff: true },
    { ...proxy, proxyReason: '  ' }, { ...proxy, isProxySignoff: 'true' }, { ...proxy, proxySignerName: '测试甲' }]) {
    expect(await call(input)).toMatchObject({ status: 400, body: { code: 'INVALID_ECR_SIGNOFF' } });
  }
  expect(update).not.toHaveBeenCalled();
  expect(log).not.toHaveBeenCalled();
  const trail = { isProxySignoff: true, proxySignerUserId: '3', proxySignerName: '测试乙',
    originalAssigneeName: '测试甲', proxyReason: '原签署人休假' };
  const expected = { ...trail, status: 'approved', assigneeUserId: '2', assigneeName: '测试甲',
    signedBy: '测试乙', signedByUserId: '3' };
  expect(await call(proxy)).toMatchObject({ status: 200, body: { data: { signedNode: expected } } });
  expect(row.review_nodes_json[0]).toMatchObject(expected);
  expect(log.mock.calls[0][0]).toMatchObject({ actor_user_id: '3', detail_json: { ...trail, nodeId: 'qa' } });
  expect(log.mock.calls[0][1].transaction).toBeDefined();
  expect(log.mock.calls[0][1].transaction).toBe(update.mock.calls[0][1].transaction);
  expect(await call(proxy)).toMatchObject({ status: 409 });
  expect(log).toHaveBeenCalledTimes(1);
});

it('preserves separation of duties on explicit proxy requests', async () => {
  const { call, log, update } = await fixture('admin', '1');
  expect(await call(proxy)).toMatchObject({ status: 403, body: { code: 'SOD_VIOLATION' } });
  expect(log).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});

it('rechecks directory ownership under lock after the user has loaded the list', async () => {
  const { call, db, node, log, update } = await fixture('rd_member', '2');
  const key = 'a'.repeat(64);
  Object.assign(node, { assigneeUserId: null, assigneeMemberKey: key });
  const link = { member_key: key, active: true, linked_user_id: '2', display_name: '测试甲' };
  db.sequelize.getDialect = () => 'postgres';
  db.sequelize.query = vi.fn(async () => [[link]]);
  expect((await call({}, 'plmEcrs')).body.data.items[0].signoffScope.nodeIds).toEqual(['qa']);
  link.active = false;
  expect(await call()).toMatchObject({ status: 403, body: { code: 'SIGNOFF_FORBIDDEN' } });
  expect(db.sequelize.query).toHaveBeenLastCalledWith(expect.stringContaining('FOR SHARE'),
    expect.objectContaining({ transaction: expect.anything() }));
  expect(log).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});
