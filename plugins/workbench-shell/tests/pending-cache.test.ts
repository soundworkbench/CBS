import { afterEach, expect, it, vi } from 'vitest';
import { serverWorkbenchRegistry, WorkbenchShellPlugin, type HostApp, type HostDatabase } from '../src/server';
import type { ShellAdapterActor, ShellBootstrap, ShellPendingSummary } from '../src/shared/registration';

afterEach(() => { vi.restoreAllMocks(); });

async function fixture() {
  const roles = ['root', 'ontology_reader'];
  const metadata = vi.fn(async () => [{ column_name: 'assignee_user_id' }]);
  const query = vi.fn(async () => [{ count: '2' }]);
  const findByPk = vi.fn(async () => null);
  const db = {
    sequelize: { query: sql => sql.includes('information_schema.columns') ? metadata() : query() },
    getRepository: () => ({ find: async () => roles.map(roleName => ({ roleName })) }),
    collection: () => ({ model: { findByPk, upsert: vi.fn(), sync: vi.fn() } }),
    getCollection: vi.fn(),
  } satisfies HostDatabase;
  const define = vi.fn<HostApp['resourceManager']['define']>();
  const app: HostApp = { acl: { allow: vi.fn() }, resourceManager: { define, use: vi.fn() } };
  const registry = serverWorkbenchRegistry(app);
  const adapter = vi.fn(async (actor?: ShellAdapterActor): Promise<ShellPendingSummary> => ({
    count: 2, items: [
      { id: 'same', label: 'Duplicate', count: 1, path: '/platform/conflicts', dedupeKey: 'platform:ontology-conflicts' },
      { id: 'task', label: actor!.roles!.join(' '), count: 1, path: '/platform/tasks', actionableByUserId: actor!.userId },
    ],
  }));
  const remove = registry.register({
    id: 'platform', shortName: 'Platform', group: 'enabling', basePath: '/platform', menus: [],
    pendingCountAdapter: adapter,
  });
  const Shell = WorkbenchShellPlugin as unknown as new (app: HostApp, db: HostDatabase) => WorkbenchShellPlugin;
  await new Shell(app, db).load();
  const actions = define.mock.calls[0]![0].actions;
  async function read(name: 'bootstrap' | 'pending', id = '1', currentRole = 'root', query = {}) {
    const ctx = {
      request: { method: 'GET' }, state: { currentUser: { id }, currentRole, currentRoles: roles },
      query, body: undefined as unknown, set: vi.fn(),
      throw(status: number): never { throw new Error(String(status)); },
    };
    await actions[name]!(ctx, async () => undefined);
    const { data } = ctx.body as { data: ShellBootstrap | ShellPendingSummary };
    return 'pending' in data ? data.pending : data;
  }
  return { read, adapter, query, metadata, findByPk, roles, remove };
}

const empty = { count: 0, items: [] };

it('does not start or join aggregation on the bootstrap fast path and coalesces explicit reads', async () => {
  const { read, adapter, query, metadata, findByPk } = await fixture();
  expect(await read('bootstrap')).toEqual(empty);
  expect(metadata).not.toHaveBeenCalled();
  expect(query).not.toHaveBeenCalled();
  expect(adapter).not.toHaveBeenCalled();
  let release!: () => void;
  query.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve([{ count: '2' }]); }));
  const first = read('pending');
  const second = read('bootstrap', '1', 'root', { includePending: '1' });
  await vi.waitFor(() => expect(query).toHaveBeenCalledOnce());
  expect(await read('bootstrap', '1', 'root', { includePending: '0' })).toEqual(empty);
  expect(query).toHaveBeenCalledOnce();
  release();
  const summary = await first;
  expect(summary).toMatchObject({ count: 3, items: [{ id: 'ontology-conflicts' }, { id: 'platform:task' }] });
  expect(await second).toEqual(summary);
  expect(await read('bootstrap')).toEqual(summary);
  expect(findByPk).toHaveBeenCalledTimes(4);
  expect(metadata).toHaveBeenCalledOnce();
  expect(query).toHaveBeenCalledOnce();
  expect(adapter).toHaveBeenCalledOnce();
});

it('expires at 30 seconds and isolates viewers, role sets and visible registrations', async () => {
  const { read, adapter, roles, remove } = await fixture();
  const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
  const summary = await read('pending');
  now.mockReturnValue(30_999);
  expect(await read('pending')).toEqual(summary);
  expect(await read('bootstrap')).toEqual(summary);
  expect(adapter).toHaveBeenCalledOnce();
  expect(await read('bootstrap', '2')).toEqual(empty);
  expect((await read('pending', '2')).items[1]?.actionableByUserId).toBe('2');
  expect(await read('bootstrap', '1', 'ontology_reader')).toEqual(empty);
  expect((await read('pending', '1', 'ontology_reader')).items[1]?.label).toBe('ontology_reader');
  const both = await read('pending', '1', '__union__');
  roles.reverse();
  expect(await read('pending', '1', '__union__')).toEqual(both);
  expect(adapter).toHaveBeenCalledTimes(4);
  now.mockReturnValue(31_000);
  expect(await read('bootstrap')).toEqual(empty);
  expect(await read('pending')).toEqual(summary);
  expect(adapter).toHaveBeenCalledTimes(5);
  remove();
  expect(await read('bootstrap')).toEqual(empty);
  expect(await read('pending')).toEqual(empty);
});

it('does not cache rejected queries or partial adapter results', async () => {
  const { read, query, adapter } = await fixture();
  // The failed query can settle before the first adapter finishes argument validation.
  adapter.mockResolvedValueOnce(empty).mockRejectedValueOnce(new Error('Unavailable'));
  query.mockRejectedValueOnce(new Error('Unavailable'));
  await expect(read('pending')).rejects.toThrow('Unavailable');
  expect((await read('pending')).count).toBe(2);
  expect(await read('bootstrap')).toEqual(empty);
  expect((await read('pending')).count).toBe(3);
  expect(query).toHaveBeenCalledTimes(3);
  expect(adapter).toHaveBeenCalledTimes(3);
});

it('bounds retained summaries to 500 viewers', async () => {
  const { read, query, metadata } = await fixture();
  for (let id = 1; id <= 501; id++) await read('pending', String(id));
  expect(await read('bootstrap', '1')).toEqual(empty);
  expect((await read('bootstrap', '2')).count).toBe(3);
  expect(query).toHaveBeenCalledTimes(501);
  expect(metadata).toHaveBeenCalledOnce();
});
