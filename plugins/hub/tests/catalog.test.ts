import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import type { ActionContext, Application } from '@nocobase/server';
import { createActions } from '../src/server/actions.js';
import PluginHubWorkbench from '../src/server/index.js';
import { scanForPii } from '../src/server/privacy.js';
import { directory, findEntries } from '../src/shared/directory.js';
import { HUB_READ_ROLES, hubWorkbenchRegistration } from '../src/shared/shell-registration.js';

vi.mock('@nocobase/server', () => ({
  Plugin: class { constructor(public app: Application) {} },
}));

const sample = { id: 'one', name: 'Delivery', group: 'Team' };
it('normalizes catalog search and rejects duplicate ids', () => {
  expect(findEntries(directory([sample]), ' Ｔeam ')).toEqual([sample]);
  expect(() => directory([sample, sample])).toThrow();
});
it('rejects unknown progress keys and personal labels before registration', () => {
  expect(() => createActions([sample], { unknown: 'Pending' })).toThrow();
  expect(() => createActions([{ ...sample, name: 'demo@example.org' }], {})).toThrow();
});
it.each([{ employeeId: 1 }, { nested: [{ email: '' }] }, 'demo@example.org'])('detects contact data recursively', input => {
  expect(scanForPii(input).length).toBeGreaterThan(0);
});
const actions = createActions([sample], { one: 'Pending' });
const user = { id: 1 };

it('restricts host ACL access to the same five reads and active roles', async () => {
  const define = vi.fn();
  const allow = vi.fn();
  const app = { resourceManager: {}, resourcer: { define }, acl: { allow } } as unknown as Application;
  const plugin = new PluginHubWorkbench(app);
  await plugin.load();
  const only = Object.keys(actions);
  expect(define).toHaveBeenCalledWith({ name: 'hubWorkbench', only, actions: expect.any(Object) });
  expect(allow).toHaveBeenCalledWith('hubWorkbench', only, expect.any(Function));
  const canRead = allow.mock.calls[0][2];
  expect(await canRead({ state: {} })).toBe(false);
  expect(await canRead({ state: { currentUser: user, currentRole: 'rd_member' } })).toBe(false);
  expect(await canRead({ state: { currentUser: user, currentRole: 'hub_viewer' } })).toBe(true);
  await plugin.afterDisable();
});

it('limits the shell registration to the Hub read roles', () => {
  expect(hubWorkbenchRegistration.requiredRoles).toEqual(HUB_READ_ROLES);
  expect(HUB_READ_ROLES).toEqual([
    'root', 'admin', 'hub_viewer', 'planning_admin', 'planning_reader', 'planning_approver',
    'planning_editor', 'ontology_steward', 'rd_line_owner', 'rd_pmo', 'rd_builder',
  ]);
});

it.each([
  { status: 401, state: {} },
  { status: 401, state: { currentRole: 'root' } },
  { status: 401, state: { currentUser: { id: ' ' }, currentRole: 'admin' } },
  { status: 403, state: { currentUser: user } },
  { status: 403, state: { currentUser: user, currentRole: 'member' } },
  { status: 403, state: { currentUser: user, currentRole: 'rd_member' } },
  { status: 403, state: { currentUser: user, currentRole: '__union__', currentRoles: ['member', 'rd_member'] } },
  { status: 403, state: { currentUser: { ...user, roles: ['admin'] }, currentRole: '__union__' } },
  { status: 403, state: { currentUser: user, currentRole: 'member', currentRoles: ['member', 'admin'] } },
  { status: 403, state: { currentUser: { ...user, roles: ['member'] }, currentRole: 'admin' } },
  { status: 403, state: { currentUser: user, currentRole: 'root', authTokenRole: 'member' } },
  { status: 403, state: { currentUser: user, currentRole: 'root', isApiKey: true } },
])('denies all reads with $status and no data for $state', async ({ state, status }) => {
  for (const read of Object.values(actions)) {
    const ctx = { state, headers: { 'x-role': 'root' }, body: { entries: [sample] } } as unknown as ActionContext;
    const next = vi.fn();
    await read(ctx, next);
    expect(ctx.status).toBe(status);
    expect(ctx.body).toBeUndefined();
    expect(next).not.toHaveBeenCalled();
  }
});

it.each([
  ...HUB_READ_ROLES.map(currentRole => ({ currentRole })),
  { currentRole: '__union__', currentRoles: ['member', 'hub_viewer'] },
  { currentRole: '__union__', currentRoles: [{ name: 'planning_reader' }] },
  { currentRoles: [{ roleName: 'rd_line_owner' }] },
])('allows all five reads and returns only catalog labels to search for %o', async roles => {
  const expected = {
    session: { authenticated: true, user: { name: '成员' } },
    summary: { entries: [sample] },
    build: { stages: { one: 'Pending' } },
    shellPending: { count: 0, items: [] },
    shellSearch: [{ id: 'one', label: 'Delivery', detail: 'Team', path: '/hub?module=one' }],
  };
  for (const [name, body] of Object.entries(expected)) {
    const state = { currentUser: user, ...roles };
    const ctx = { state, action: { params: { q: 'delivery' } } } as unknown as ActionContext;
    const next = vi.fn();
    await actions[name](ctx, next);
    expect(ctx.status).toBe(200);
    expect(ctx.body).toEqual(body);
    expect(next).toHaveBeenCalledOnce();
  }
});
it('gets UI and icons from the shell through AMD and splits weekly meeting into a lazy chunk', () => {
  const define = Object.assign(vi.fn(), { amd: true });
  const mainBundle = readFileSync('dist/client/index.js', 'utf8');
  runInNewContext(mainBundle, { define });
  expect(define).toHaveBeenCalledWith('@soundworkbench/plugin-hub-workbench',
    ['require', '@soundworkbench/plugin-workbench-shell', 'react', 'react-dom', '@nocobase/client'], expect.any(Function));
  expect(mainBundle).not.toContain('ipdWeeklyHistory');

  const chunkDefine = Object.assign(vi.fn(), { amd: true });
  const chunkBundle = readFileSync('dist/client/chunks/weekly-meeting.js', 'utf8');
  runInNewContext(chunkBundle, { define: chunkDefine });
  expect(chunkDefine).toHaveBeenCalledWith(
    '@soundworkbench/plugin-hub-workbench/dist/client/chunks/weekly-meeting',
    ['@soundworkbench/plugin-workbench-shell', 'react', 'react-dom', '@nocobase/client'],
    expect.any(Function),
  );
});
