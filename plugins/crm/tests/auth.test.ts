import { expect, it, vi } from 'vitest';
import { assertApproverNotRequester, authorizeCrm, normalizeOrg } from '../src/server/auth';
import type { CrmDatabase } from '../src/server/host';

const member = { currentUser: { id: 7 }, currentRole: 'crm_sales' };
const target = { productLine: 'alpha', department: '销售部', team: '一组', ownerId: 7 };
const enter = { action: 'enter' } as const;

function fixture() {
  const find = vi.fn(async () => ['crm_sales', 'crm_reader', 'crm_manager'].map(roleName => ({ roleName })));
  const grants = [
    { role_name: 'crm_sales', product_line: 'alpha', department: '甲区销售', team: '甲一组' },
    { role_name: 'crm_reader', product_line: 'beta', department: '销售部', team: '一组' },
    { role_name: 'crm_manager', product_line: 'gamma', department: '销售部', team: '二组' },
  ];
  const rules = [
    { kind: 'department', alias: '甲区销售', canonical: '销售部' },
    { kind: 'team', alias: '甲一组', canonical: '一组' },
  ];
  const query = vi.fn(async (sql: string) => [sql.includes('crm_user_scope_ext') ? grants : rules, {}]);
  const db = { getRepository: () => ({ find }), sequelize: { query } } as unknown as CrmDatabase;
  return { db, query, find };
}

it('rejects anonymous, guest, unassigned, inactive and token-scoped requests', async () => {
  const { db } = fixture();
  for (const state of [{}, { currentUser: { id: 7, isGuest: true } }]) {
    await expect(authorizeCrm(db, state, enter)).rejects.toMatchObject({ status: 401 });
  }
  for (const state of [{ currentRole: 'root' }, { currentRole: 'member' }, { currentRole: undefined },
    { currentRole: '__union__', currentRoles: ['root'] }, { isApiKey: true }, { authTokenRole: 'crm_sales' }]) {
    await expect(authorizeCrm(db, { ...member, ...state }, enter)).rejects.toMatchObject({ status: 403 });
  }
});

it('checks membership again on every request and fails closed on repository errors', async () => {
  const { db, find, query } = fixture();
  await authorizeCrm(db, member, enter);
  expect(find).toHaveBeenCalledWith(expect.objectContaining({ filter: { userId: 7 } }));
  find.mockRejectedValueOnce(new Error('unavailable'));
  await expect(authorizeCrm(db, member, enter)).rejects.toMatchObject({ status: 403 });
  query.mockRejectedValueOnce(new Error('unavailable'));
  await expect(authorizeCrm(db, member, { action: 'read', target })).rejects.toMatchObject({ status: 403 });
});

it('normalizes explicit cross-site aliases but preserves owner, department and team boundaries', async () => {
  const { db } = fixture();
  await authorizeCrm(db, member, { action: 'write', target });
  for (const mismatch of [{ department: '其他' }, { team: '其他' }, { ownerId: 8 }]) {
    await expect(authorizeCrm(db, member, { action: 'read', target: { ...target, ...mismatch } }))
      .rejects.toMatchObject({ status: 403 });
  }
  expect(() => normalizeOrg(target, [
    { kind: 'team', alias: '一组', canonical: '甲' }, { kind: 'team', alias: ' 一组 ', canonical: '乙' },
  ])).toThrow('AMBIGUOUS_ORG');
});

it('never forms a Cartesian product of actions and product lines for a multi-role member', async () => {
  const { db } = fixture();
  const union = { ...member, currentRole: '__union__', currentRoles: ['crm_sales', 'crm_reader', 'crm_manager'] };
  const beta = { ...target, productLine: 'beta' };
  await authorizeCrm(db, union, { action: 'read', target: beta });
  await expect(authorizeCrm(db, member, { action: 'read', target: beta })).rejects.toMatchObject({ status: 403 });
  for (const productLine of ['beta', 'all', '*', '', 'delta']) {
    await expect(authorizeCrm(db, union, { action: 'write', target: { ...target, productLine } }))
      .rejects.toMatchObject({ status: 403 });
  }
  await expect(authorizeCrm(db, union, { action: 'approve', target: { ...target, requesterId: 8 } }))
    .rejects.toMatchObject({ status: 403 });
});

it('enforces separation of duties and read-only impersonation even with valid grants', async () => {
  const { db } = fixture();
  const manager = { ...member, currentRole: 'crm_manager' };
  const gamma = { ...target, productLine: 'gamma', requesterId: 8 };
  await authorizeCrm(db, manager, { action: 'approve', target: gamma });
  await expect(authorizeCrm(db, manager, { action: 'approve', target: { ...gamma, requesterId: 7 } }))
    .rejects.toMatchObject({ code: 'SELF_APPROVAL_FORBIDDEN' });
  expect(() => assertApproverNotRequester(7, '7')).toThrow();
  expect(() => assertApproverNotRequester(7, undefined)).toThrow();
  const acting = { ...manager, impersonatorId: 2 };
  await authorizeCrm(db, acting, { action: 'read', target: gamma });
  for (const action of ['write', 'approve', 'configure'] as const) {
    await expect(authorizeCrm(db, acting, { action, target: gamma }))
      .rejects.toMatchObject({ status: 403, code: 'IMPERSONATE_READONLY' });
  }
});
