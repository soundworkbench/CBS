import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { ecrActions } from '../src/server/plm/ecr-actions';
import { ensureOrgDirectory } from '../src/server/plm/org-directory';
import { signoffActions } from '../src/server/plm/signoff-actions';
import { createEcrMockDb } from './ecr-fixture';

vi.mock('@nocobase/database', () => ({ defineCollection: (schema: unknown) => schema }));

const key = 'a'.repeat(64);
const otherKey = 'b'.repeat(64);
const pg = new PGlite();
let db: any;
let roles: string[];
let row: any;

beforeAll(async () => {
  await ensureOrgDirectory({ sequelize: { query: (sql: string) => pg.exec(sql) } } as any);
});
afterAll(() => pg.close());

beforeEach(async () => {
  await pg.exec('DELETE FROM rd_org_directory_members');
  roles = ['rd_member'];
  db = createEcrMockDb();
  const original = db.getCollection;
  db.getCollection = (name: string) => name === 'rolesUsers'
    ? { model: { findAll: async () => roles.map(roleName => ({ roleName })) } } : original(name);
  db.sequelize = {
    getDialect: () => 'postgres', transaction: pg.transaction.bind(pg),
    query: async (sql: string, { bind, transaction = pg }: any = {}) => [(await transaction.query(sql, bind)).rows],
  };
  await db.getCollection('users').model.create({ id: 8, nickname: '周检验' });
  row = await db.getCollection('rd_plm_ecrs').model.create({
    ecr_no: 'ECR-1', status: 'in_review', applicant_user_id: '1',
    review_nodes_json: [{ nodeId: 'qa', roleLabel: '质量', status: 'pending', assigneeName: '周检验',
      assigneeUserId: null, assigneeMemberKey: key }],
  });
});

async function member(memberKey = key, name = '周检验', active = true, linked: string | null = null) {
  await pg.query('INSERT INTO rd_org_directory_members VALUES ($1, $2, $3, $4, $5)',
    [memberKey, name, '品控部', active, linked]);
}
async function links() {
  const { rows } = await pg.query<{ linked_user_id: string | null }>(
    'SELECT linked_user_id FROM rd_org_directory_members ORDER BY member_key');
  return rows.map(item => item.linked_user_id);
}
async function call(action = 'plmEcrs', { state = {}, body, user = {} }: any = {}) {
  const ctx: any = { db, status: 200, action: { params: { ecrId: 'ECR-1' } },
    request: { method: body ? 'POST' : 'GET', body },
    state: { currentUser: { id: 8, nickname: '周检验', roles, ...user }, currentRole: roles[0], ...state } };
  await { ...ecrActions(db), ...signoffActions(db) }[action](ctx, async () => {});
  return ctx;
}
const scope = async (options?: object) => (await call('plmEcrs', options)).body.data.items[0].signoffScope;
const audits = () => db.tables.get('rd_workbox_audit_logs') ?? [];

it('links an account created after the ECR once and leaves the stored nodes unchanged', async () => {
  await member();
  const before = structuredClone(row);
  for (let i = 0; i < 2; i++) {
    expect(await scope()).toEqual({ userId: '8', nodeIds: ['qa'], directoryLinked: true });
  }
  expect(await links()).toEqual(['8']);
  expect(row).toEqual(before);
  expect(audits()).toEqual([expect.objectContaining({
    action: 'linkOrgDirectoryAccount', actor_user_id: '8',
    detail_json: { memberKey: key, matchedBy: 'unique_name', before: { linkedUserId: null }, after: { linkedUserId: '8' } },
  })]);
  expect(JSON.stringify(audits())).not.toContain('周检验');
});

it('opens the direct page and signs without visiting the list first', async () => {
  await member();
  expect((await call('plmEcrSignoffSummary')).body.data.reviewNodes).toMatchObject([{ nodeId: 'qa', mine: true }]);
  await pg.exec('UPDATE rd_org_directory_members SET linked_user_id=NULL');
  const body = { ecrNo: 'ECR-1', nodeId: 'qa', decision: 'approved' };
  expect(await call('plmEcrNodeSignoff', { body })).toMatchObject({ status: 200 });
  expect(row.review_nodes_json[0]).toMatchObject({ status: 'approved', signedByUserId: '8' });
});

it('prefers the verified member digest and never falls back to a name', async () => {
  await member(key, '周检验');
  await member(otherKey, '周检验');
  const state = { feishuOidcSignoff: { userId: 8, memberKey: 'c'.repeat(64) } };
  await call('plmEcrSignoffSummary', { state });
  expect(await links()).toEqual([null, null]);
  state.feishuOidcSignoff.memberKey = key;
  expect((await call('plmEcrSignoffSummary', { state })).status).toBe(200);
  expect(await links()).toEqual(['8', null]);
  expect(audits()[0].detail_json.matchedBy).toBe('verified_identity');
});

it.each([
  ['a directory namesake', () => member(otherKey)],
  ['an inactive namesake', () => member(otherKey, '周检验', false)],
  ['an account namesake', () => db.getCollection('users').model.create({ id: 9, nickname: '周检验' })],
  ['an existing link', () => pg.exec("UPDATE rd_org_directory_members SET linked_user_id='9'")],
  ['an inactive member', () => pg.exec('UPDATE rd_org_directory_members SET active=false')],
  ['an account linked elsewhere', () => member(otherKey, '李四', false, '8')],
  ['a different stored nickname', () => { db.tables.get('users').at(-1).nickname = '王五'; }],
  ['an account without a workbench role', () => { roles = ['member']; }],
])('does not link with %s', async (_label, arrange) => {
  await member();
  await arrange();
  const before = await links();
  expect(await scope()).toEqual({ userId: '8', nodeIds: [], directoryLinked: false });
  expect((await call('plmEcrSignoffSummary')).status).toBe(403);
  expect(await links()).toEqual(before);
  expect(audits()).toHaveLength(0);
});

it.each([{ state: { sourceChannel: 'mcp' } }, { state: { isApiKey: true } }, { user: { disabled: true } }])(
  'does not link outside a regular active session (%j)', async options => {
    await member();
    await scope(options);
    expect(await links()).toEqual([null]);
  });

it('rolls the link back when its audit entry cannot be stored', async () => {
  await member();
  vi.spyOn(db.getCollection('rd_workbox_audit_logs').model, 'create').mockRejectedValueOnce(new Error('audit unavailable'));
  expect(await scope()).toMatchObject({ nodeIds: [] });
  expect(await links()).toEqual([null]);
});
