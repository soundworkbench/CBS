import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { expect, it, vi } from 'vitest';
import { createMcpRegistry, type McpToolActor } from '../../workbench-shell/src/shared/server-registry';
import { CRM_ROLES, isReadOnlyCrmRole, READONLY_CRM_ROLES } from '../src/shared/roles';
import {
  CrmDenied, createActorReader, previewAs, requireApproval, requireRecordAccess, requireWritable,
  requireWritableRecordAccess, type CrmActor,
} from '../src/server/access';
import { accessAction, crmMcpProvider, guardResources } from '../src/server/actions';
import { ensureCrmSchema } from '../src/server/schema';

const record = { ownerId: '2', department: 'sales', team: 'A', region: 'east', productLine: 'alpha' };
const admin: CrmActor = {
  id: '1', department: 'sales', team: 'A', region: 'east', roles: ['crm_admin'],
  productLines: ['alpha'], impersonating: false,
};

function fixture() {
  const tables: Record<string, Record<string, unknown>[]> = {
    users: [{ id: 1 }, { id: 2 }],
    rolesUsers: [{ userId: 1, roleName: 'crm_admin' }, { userId: 2, roleName: 'crm_sales' }],
    crm_user_scope_ext: [
      { user_id: 1, region: 'east', team_id: 'A', org_path: ' East ＞ Sales ', product_lines: ['alpha'], enabled: true },
      { user_id: 2, region: 'west', team_id: 'B', org_path: 'West/Sales', product_lines: ['beta'], enabled: true },
    ],
    crm_org_norm_rules: [
      { pattern: 'East/Sales', region: 'east', dept_id: 'sales', enabled: true },
      { pattern: 'West/Sales', region: 'west', dept_id: 'sales', enabled: true },
    ],
  };
  const db = {
    getRepository: (name: string) => ({
      find: async ({ filter }: { filter: Record<string, unknown> }) =>
        tables[name].filter(row => Object.entries(filter).every(([k, v]) => String(row[k]) === String(v))),
    }),
  } as unknown as Database;
  const read = createActorReader(db, async userId => ({
    userId, channel: 'feishu', externalId: 'synthetic', externalIdType: 'open_id', source: 'users',
  }));
  return { tables, db, read };
}

function context(): ActionContext {
  return {
    state: { currentUser: { id: 1 }, currentRole: 'crm_admin' }, request: { method: 'GET' },
    headers: {}, set: vi.fn(), throw(status, code) { throw Object.assign(new Error(code), { status, code }); },
  };
}

it('creates missing host roles once and preserves existing roles', async () => {
  const roles = new Map<string, string>([['crm_sales', '已有角色']]);
  const db = {
    sequelize: { transaction: (run: (tx: object) => Promise<void>) => run({}), query: vi.fn() },
    getRepository: () => ({
      findOne: async ({ filter }: { filter: { name: string } }) => roles.get(filter.name),
      create: async ({ values }: { values: { name: string; title: string } }) => roles.set(values.name, values.title),
    }),
  } as unknown as Database;
  await ensureCrmSchema(db);
  await ensureCrmSchema(db);
  expect(roles.get('crm_sales')).toBe('已有角色');
  expect(CRM_ROLES).toEqual(['crm_admin', 'crm_mgmt', 'crm_dept_head', 'crm_team_lead', 'crm_sales',
    'crm_marketing', 'crm_product_lead', 'crm_ops_channel', 'crm_viewer', 'crm_global_viewer']);
  expect(READONLY_CRM_ROLES).toEqual(['crm_viewer', 'crm_global_viewer']);
  expect(isReadOnlyCrmRole('crm_viewer')).toBe(true);
  expect(isReadOnlyCrmRole('crm_global_viewer')).toBe(true);
  expect(isReadOnlyCrmRole('crm_mgmt')).toBe(false);
  expect(isReadOnlyCrmRole('unknown')).toBe(false);
  expect([...roles.keys()].sort()).toEqual([...CRM_ROLES].sort());
});

it('rechecks identity, grants, subject and active role on every request', async () => {
  const { tables, read, db } = fixture();
  await expect(read('1')).resolves.toEqual(admin);
  await expect(read('1', ['crm_viewer'])).rejects.toThrow(CrmDenied);
  await expect(createActorReader(db, async () => null)('1')).rejects.toThrow(CrmDenied);
  await expect(read('01')).rejects.toThrow(CrmDenied);
  tables.rolesUsers.shift();
  await expect(read('1')).rejects.toThrow(CrmDenied);
  tables.users.pop();
  await expect(read(2)).rejects.toThrow(CrmDenied);
  delete tables.users;
  await expect(read(2)).rejects.toThrow(CrmDenied);
});

it('normalizes two regions to one department without merging teams or admitting ambiguous rules', async () => {
  const { tables, read } = fixture();
  const first = await read(1);
  const second = await read(2);
  expect(first.department).toBe(second.department);
  expect(first.team).not.toBe(second.team);
  tables.crm_org_norm_rules.push({ ...tables.crm_org_norm_rules[0], dept_id: 'other' });
  await expect(read(1)).rejects.toThrow(CrmDenied);
  tables.crm_org_norm_rules = [];
  await expect(read(2)).rejects.toThrow(CrmDenied);
});

it.each([[], ['all'], ['alpha', 'ALL'], ['*'], ['ａｌｌ'], ['']].map(lines => ({ lines })))('rejects invalid scope %j', async ({ lines }) => {
  const { read, tables } = fixture();
  tables.crm_user_scope_ext[0].product_lines = lines;
  await expect(read(1)).rejects.toThrow(CrmDenied);
});

it('enforces the independent product line lock and keeps approval within the approving role', () => {
  const mixed: CrmActor = { ...admin, roles: ['crm_team_lead', 'crm_product_lead'] };
  expect(() => requireRecordAccess(mixed, record)).not.toThrow();
  expect(() => requireRecordAccess(mixed, { ...record, productLine: 'beta' })).toThrow('PRODUCT_LINE_LOCKED');
  expect(() => requireRecordAccess(admin, { ...record, productLine: 'all' })).toThrow(CrmDenied);
  expect(() => requireApproval(mixed, record, '3')).not.toThrow();
  expect(() => requireApproval(mixed, record, 1)).toThrow('SELF_APPROVAL');
  expect(() => requireApproval(mixed, { ...record, ownerId: '1' }, '3')).toThrow('SELF_APPROVAL');
  expect(() => requireApproval(mixed, { ...record, team: 'B' }, '3')).toThrow(CrmDenied);
  expect(() => requireWritable({ ...admin, roles: ['crm_viewer'] })).toThrow(CrmDenied);
  expect(() => requireWritable({ ...admin, roles: ['crm_global_viewer'] })).toThrow(CrmDenied);
  const globalViewer: CrmActor = { ...admin, id: '99', department: 'other', team: 'Z', region: 'west', roles: ['crm_global_viewer'] };
  expect(() => requireRecordAccess(globalViewer, record)).not.toThrow();
  expect(() => requireRecordAccess(globalViewer, { ...record, productLine: 'beta' })).toThrow('PRODUCT_LINE_LOCKED');
  const salesGlobalViewer: CrmActor = { ...admin, id: '99', department: 'other', team: 'Z', region: 'west', roles: ['crm_sales', 'crm_global_viewer'] };
  expect(() => requireRecordAccess(salesGlobalViewer, record)).not.toThrow();
  expect(() => requireWritableRecordAccess(salesGlobalViewer, record)).toThrow(CrmDenied);
  expect(() => requireWritableRecordAccess(salesGlobalViewer, { ...record, ownerId: '99' })).not.toThrow();
});

it('previews only the target scope and rejects nested or non-admin previews and writes', async () => {
  const { read } = fixture();
  const preview = await previewAs(admin, 2, read);
  expect(preview).toMatchObject({ roles: ['crm_sales'], productLines: ['beta'], impersonating: true });
  await expect(previewAs(preview, 1, read)).rejects.toThrow(CrmDenied);
  await expect(previewAs(await read(2), 1, read)).rejects.toThrow(CrmDenied);
  expect(() => requireWritable(preview)).toThrow('IMPERSONATE_READONLY');
  const ctx = context();
  ctx.query = { previewUserId: '2' };
  await accessAction(read)(ctx, vi.fn());
  expect(ctx.body).toEqual({ roles: ['crm_sales'], productLines: ['beta'], readOnly: true });
  ctx.request.method = 'POST';
  await expect(accessAction(read)(ctx, vi.fn())).rejects.toMatchObject({ status: 403, code: 'IMPERSONATE_READONLY' });
});

it('blocks direct and nested table access, forged roles and API key sessions', async () => {
  const ctx = context();
  const next = vi.fn();
  for (const resourceName of ['crm_user_scope_ext', 'users.crm_org_norm_rules', 'crm_pool_rules', 'crm_routing_rules',
    'crm_leads', 'users.crm_lead_events']) {
    ctx.action = { resourceName };
    await expect(guardResources(ctx, next)).rejects.toMatchObject({ status: 403 });
  }
  const { read } = fixture();
  ctx.state.currentUser = { id: 2 };
  ctx.headers['x-role'] = 'crm_admin';
  await expect(accessAction(read)(ctx, next)).rejects.toMatchObject({ status: 403 });
  ctx.state.currentRole = 'crm_sales';
  ctx.state.isApiKey = true;
  await expect(accessAction(read)(ctx, next)).rejects.toMatchObject({ status: 403 });
  expect(next).not.toHaveBeenCalled();
});

it('limits the shared read tool to the live subject and honors revocation', async () => {
  const { read, tables } = fixture();
  const registry = createMcpRegistry();
  const remove = registry.register(crmMcpProvider(read));
  const actor = { userId: '1', roles: ['crm_admin'] } as unknown as McpToolActor;
  const [tool] = registry.listToolsForActor(actor);
  expect(tool.tier).toBe('read');
  const ctx = { actor, signal: new AbortController().signal };
  await expect(tool.execute({}, ctx)).resolves.toEqual({ roles: ['crm_admin'] });
  await expect(tool.execute({ id: '2' }, ctx)).rejects.toThrow('INVALID_ARGUMENTS');
  tables.rolesUsers = [];
  await expect(tool.execute({}, ctx)).rejects.toThrow(CrmDenied);
  remove();
  expect(registry.countTools()).toBe(0);
});
