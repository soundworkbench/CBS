import type { APIClientLike } from '@nocobase/client';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { expect, it, vi } from 'vitest';
import { createDisplayIdentity } from '../../workbench-shell/src/client/display-identity.js';
import { adapterPending } from '../../workbench-shell/src/server/data.js';
import { summarizePendingItems } from '../../workbench-shell/src/shared/pending-dedupe.js';
import { fetchAuthMe } from '../src/client/lib/api.js';
import { setHubApiClient } from '../src/client/lib/nocobase-api.js';
import { clientHubRegistration } from '../src/client/lib/shell-adapters.js';
import { catalog } from '../src/client/lib/viewer.js';
import { hubPage, pageEntries } from '../src/client/presentation.js';
import { createActions } from '../src/server/actions.js';
import { createHubSettings } from '../src/server/hub-settings.js';
import { hubWorkbenchRegistration } from '../src/shared/shell-registration.js';

const entries = [
  { id: 'orders', name: '交付', group: '服务' },
  { id: 'dispatch', name: '交付', group: '履约' },
  { id: 'training', name: '培训', group: '服务' },
];
const bundled = { dispatch: '筹备中', orders: '试运行' };
const member = (id: number, currentRole: string) => ({
  currentUser: { id, roles: [currentRole], nickname: '样例' }, currentRole,
});
const viewer = member(1, 'hub_viewer');
const policy = (...allowedRoles: string[]) => ({ rules: [{ domain: 'hub', action: 'read', allowedRoles }] });
const policyKey = ['platform', 'rbac_policies'];
const stagesKey = ['hub', 'module_stages'];

function fixture(source = entries, stages: Record<string, string> = bundled) {
  const configs = new Map<string, { version: number; payload: unknown }>();
  const query = vi.fn(async (_sql: string, { bind }: { bind: string[] }) => {
    const row = configs.get(bind.join('/'));
    return row ? [row] : [];
  });
  const write = vi.fn();
  const audit = vi.fn();
  const emit = vi.fn();
  const repository = (name: string) => {
    const save = name === 'wb_platform_config_snapshots' ? audit : write;
    return { create: save, createMany: save, update: save, updateOrCreate: save, destroy: save, upsert: save };
  };
  const db = {
    sequelize: { query, getDialect: () => 'postgres', transaction: vi.fn() },
    getRepository: repository, getCollection: (name: string) => ({ model: repository(name) }), emit,
  };
  const actions = createActions(source, stages, createHubSettings(db as unknown as Database));
  const actor: { state: ActionContext['state'] } = { state: viewer };
  let previous: unknown = { entries: source };

  async function read(name: string, q = '') {
    const before = structuredClone({ configs, source, stages, state: actor.state });
    const ctx = {
      state: actor.state, action: { params: { q } }, status: 0, body: previous,
      db, app: { db, emit }, emit,
    } as unknown as ActionContext;
    const next = vi.fn(async () => {});
    query.mockClear();
    await actions[name](ctx, next);
    expect(next).toHaveBeenCalledTimes(ctx.status === 200 ? 1 : 0);
    if (ctx.status !== 200) expect(ctx.body).toBeUndefined();
    else previous = ctx.body;

    // Check calls after dispatch because the settings reader handles database failures internally.
    const keys = ctx.status === 401 ? [] : [policyKey];
    if (ctx.status === 200 && name === 'build') keys.push(stagesKey);
    expect(query.mock.calls).toEqual(keys.map(bind => [
      'SELECT payload FROM wb_platform_configs WHERE namespace=$1 AND module=$2', { type: 'SELECT', bind },
    ]));
    expect({ configs, source, stages, state: actor.state }).toStrictEqual(before);
    for (const effect of [write, audit, emit, db.sequelize.transaction]) expect(effect).not.toHaveBeenCalled();
    return { status: ctx.status, data: ctx.body };
  }

  const client: APIClientLike = {
    async request<T>({ url, method, params }: { url: string; method?: string; params?: Record<string, unknown> }) {
      expect(method).toBe('GET');
      const { status, data } = await read(url.replace(/^hubWorkbench:/, ''), String(params?.q ?? ''));
      return { status, data: data as T };
    },
  };
  return { actor, configs, read, client };
}

it('session 和 summary 在撤权、换人和退出时重新鉴权并清除旧目录', async () => {
  const { actor, configs, client } = fixture();
  const shell = createDisplayIdentity();
  const root = {};
  shell.claim(root);
  vi.stubGlobal('window', { __SW_WORKBENCH_SHELL__: { viewerV1: shell.viewerV1 } });
  setHubApiClient(client);
  function login(id: number, role: string) {
    actor.state = member(id, role);
    shell.publish(root, {}, () => true, vi.fn(), {
      viewerKey: String(id), roles: [role], domains: [hubWorkbenchRegistration], defaultLandingPath: '/hub',
      preferences: { favorites: [], theme: 'system', defaultHome: null }, pending: { count: 0, items: [] },
    });
    return shell.viewerV1.getSnapshot()!;
  }
  async function check(owner: ReturnType<typeof login>, status: 200 | 401 | 403) {
    if (status === 200) {
      await expect(fetchAuthMe()).resolves.toStrictEqual({ authenticated: true, user: { name: '成员' } });
      await expect(catalog.read(owner, false, owner.signal)).resolves.toStrictEqual({ entries });
      expect(catalog.peek(owner)).toStrictEqual({ entries });
    } else {
      await expect(fetchAuthMe()).rejects.toMatchObject({ status });
      await expect(catalog.read(owner, false, owner.signal)).rejects.toMatchObject({ status });
      expect(catalog.peek(owner)).toBeUndefined();
    }
  }
  try {
    configs.set(policyKey.join('/'), { version: 1, payload: policy('hub_viewer') });
    const first = login(1, 'hub_viewer');
    await check(first, 200);
    configs.set(policyKey.join('/'), { version: 2, payload: policy('planning_reader') });
    await check(first, 403);
    const second = login(2, 'planning_reader');
    expect(catalog.peek(second)).toBeUndefined();
    await check(second, 200);
    const third = login(3, 'member');
    expect(catalog.peek(third)).toBeUndefined();
    expect(catalog.peek(second)).toBeUndefined();
    await check(third, 403);
    const returning = login(2, 'planning_reader');
    await check(returning, 200);
    actor.state = {};
    await check(returning, 401);
  } finally {
    shell.dispose(root);
    setHubApiClient(undefined);
    vi.unstubAllGlobals();
  }
});

it.each([
  { status: 401, state: {} },
  { status: 403, state: member(2, 'member') },
])('拒绝 $status 时五个读取均清除上一响应且不产生写入', async ({ state, status }) => {
  const { actor, read } = fixture();
  for (const action of ['session', 'summary', 'build', 'shellSearch', 'shellPending']) {
    actor.state = viewer;
    expect((await read(action, '交付')).status).toBe(200);
    actor.state = state;
    expect(await read(action, '交付')).toStrictEqual({ status, data: undefined });
  }
});

it('build 按目录 ID 关联同名模块，在线阶段整体替换，非法配置回退到内置阶段', async () => {
  expect(() => createActions(entries, { missing: '筹备中' })).toThrow(/Unknown module/);
  const { configs, read } = fixture();
  expect(await read('summary')).toStrictEqual({ status: 200, data: { entries } });
  const build = async (stages: Record<string, string>) => {
    expect(await read('build')).toStrictEqual({ status: 200, data: { stages } });
  };
  await build(bundled);
  configs.set(stagesKey.join('/'), { version: 1, payload: { training: ' 已验收 ', orders: '筹备中' } });
  await build({ orders: '筹备中', training: '已验收' });
  configs.set(stagesKey.join('/'), { version: 2, payload: {} });
  await build({});
  for (const payload of [{ orders: '已验收', missing: '试运行' }, { dispatch: ' ' }, { orders: '长'.repeat(41) }]) {
    configs.set(stagesKey.join('/'), { version: 3, payload });
    await build(bundled);
  }
});

it.each([29, 30, 31])('shellSearch 在 %i 条匹配时最多返回 30 个可达模块', async count => {
  const matches = Array.from({ length: count }, (_, i) => ({ ...entries[0], id: 'order-' + i }));
  const source = [entries[1], ...matches];
  const { client, read } = fixture(source, {});
  const summary = await read('summary');
  expect(summary).toStrictEqual({ status: 200, data: { entries: source } });
  const hits = await clientHubRegistration(client).searchAdapter!('服务');
  expect(hits).toStrictEqual(matches.slice(0, 30).map(({ id, name, group }) => ({
    id, label: name, detail: group, path: '/hub?module=' + id,
  })));
  for (const hit of hits) {
    const page = hubPage(null, hit.path);
    expect(page.selected).toBe(hit.id);
    expect(pageEntries(source, page).find(item => item.id === page.selected)).toEqual({
      id: hit.id, name: hit.label, group: hit.detail,
    });
  }
});

it('shellPending 始终为空，前后加入共享聚合均保留其他域待办', async () => {
  const { client, actor, read } = fixture();
  const hub = clientHubRegistration(client);
  const empty = { count: 0, items: [] };
  const item = { id: 'review', label: '待复核', path: '/rd/workbox', count: 2, actionableByUserId: '1' };
  const other = {
    ...hubWorkbenchRegistration, id: 'rd', basePath: '/rd', menus: [{ key: 'workbox', label: '待办', path: item.path }],
    pendingCountAdapter: async () => ({ count: 2, items: [item] }),
  };
  const caller = { userId: '1', roles: ['hub_viewer'] };
  const expected = { count: 2, items: [{ ...item, id: 'rd:review' }] };
  for (const domains of [[other], [hub, other], [other, hub]]) {
    const results = await adapterPending(domains, caller);
    expect(results).toStrictEqual(domains.map(domain => domain.id === 'hub' ? empty : expected));
    expect(summarizePendingItems(results.flatMap(result => result.items), caller)).toStrictEqual(expected);
  }
  actor.state = member(2, 'planning_reader');
  expect(await read('shellPending')).toStrictEqual({ status: 200, data: empty });
});
