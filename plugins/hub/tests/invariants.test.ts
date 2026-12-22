import { deepStrictEqual, equal, throws } from 'node:assert/strict';
import type { ActionContext, ActionHandler } from '@nocobase/server';
import { it } from 'vitest';
import { hubPage, pageEntries } from '../src/client/presentation.js';
import { createActions } from '../src/server/actions.js';
import { HUB_READ_ROLES } from '../src/shared/shell-registration.js';

const items = [
  { id: 'orders', name: '交付', group: '服务' },
  { id: 'dispatch', name: '交付', group: '履约' },
  { id: 'training', name: '培训', group: '服务' },
];

function subsets<T>(values: T[]) {
  return values.reduce<T[][]>((sets, value) => [...sets, ...sets.map(set => [...set, value])], [[]]);
}

const authorized = { currentUser: { id: 1 }, currentRole: 'hub_viewer' };
async function read(action: ActionHandler, q = '', state: ActionContext['state'] = authorized) {
  const ctx: Pick<ActionContext, 'state' | 'action' | 'status' | 'body'> = {
    state, action: { params: { q } }, status: 0, body: { previous: true },
  };
  let calls = 0;
  await action(ctx as ActionContext, async () => { calls++; });
  return { status: ctx.status, body: ctx.body, calls };
}

it('读取范围不随未选角色扩大', async () => {
  const actions = createActions(items, {});
  const expected = {
    session: { authenticated: true, user: { name: '成员' } },
    summary: { entries: items }, build: { stages: {} }, shellPending: { count: 0, items: [] }, shellSearch: [],
  };
  // Model each allowed role against an unprivileged role. Cross every selection
  // with both membership bits, the four possible role lists and all pin modes.
  for (const role of HUB_READ_ROLES) {
    const lists = subsets([role, 'member']);
    for (const currentRole of [undefined, '__union__', 'member', role]) {
      for (const currentRoles of lists) {
        for (const roles of [undefined, ...lists]) {
          for (const pin of [undefined, 'member', role, 'unscoped-key']) {
            for (const id of [0, 1]) {
              const state = {
                currentUser: { id, roles, nickname: '样例' }, currentRole, currentRoles,
                isApiKey: pin === 'unscoped-key', authTokenRole: pin === 'unscoped-key' ? undefined : pin,
              };
              const selected = currentRole === role ||
                ((currentRole === undefined || currentRole === '__union__') && currentRoles.includes(role));
              const permitted = (roles === undefined || roles.includes(role)) && (pin ? pin === role : selected);
              const status = !id ? 401 : permitted ? 200 : 403;
              for (const [name, body] of Object.entries(expected)) {
                const result = await read(actions[name], '', state);
                deepStrictEqual(result, { status, body: status === 200 ? body : undefined, calls: Number(status === 200) });
              }
            }
          }
        }
      }
    }
  }
});

it('检索与目录投影一致', async () => {
  const queries: [string, string[]][] = [
    [' ＯＲＤＥＲＳ ', ['orders']], ['交付', ['orders', 'dispatch']], ['服务', ['orders', 'training']],
    ['履约', ['dispatch']], ['培训', ['training']], ['', []], ['无匹配', []],
  ];
  for (const entries of subsets(items)) {
    const actions = createActions(entries, {});
    deepStrictEqual((await read(actions.summary)).body, { entries });
    for (const [query, ids] of queries) {
      const result = await read(actions.shellSearch, query);
      const matches = entries.filter(item => ids.includes(item.id));
      const expected = matches.map(({ id, name, group }) => ({ id, label: name, detail: group, path: '/hub?module=' + id }));
      deepStrictEqual(result.body, expected);
      for (const { path, id } of expected) equal(hubPage(null, path).selected, id);
    }
  }
  const many = Array.from({ length: 32 }, (_, i) => ({ ...items[0], id: 'order-' + i }));
  for (let count = 29; count <= many.length; count++) {
    const actions = createActions(many.slice(0, count), {});
    deepStrictEqual((await read(actions.shellSearch, '服务')).body, many.slice(0, Math.min(count, 30))
      .map(({ id, name, group }) => ({ id, label: name, detail: group, path: '/hub?module=' + id })));
  }
});

it('层内结果等于目录与菜单的交集', () => {
  for (const label of ['核心护城河', '主流程', '能力中台', '底座', '治理台账']) {
    for (const grouped of subsets(items)) {
      const catalog = items.map(item => grouped.includes(item) ? { ...item, group: label } : item);
      for (const linked of subsets(items)) {
        const children = linked.map(({ id }) => ({ key: id, label: id, path: '/hub?module=' + id }));
        const layer = { key: 'layer', label, path: '/hub/layer', children };
        for (const entries of subsets(catalog)) {
          const allowed = (linked.length ? linked : grouped).map(item => item.id);
          deepStrictEqual(pageEntries(entries, { ...hubPage(null, layer.path), layer }),
            entries.filter(item => allowed.includes(item.id)));
        }
      }
    }
  }
});

it('阶段键必须属于目录', async () => {
  for (const entries of subsets(items)) {
    for (const assigned of subsets(items)) {
      const stages = Object.fromEntries(assigned.map(item => [item.id, '阶段-' + item.id]));
      if (assigned.every(item => entries.includes(item))) {
        deepStrictEqual((await read(createActions(entries, stages).build)).body, { stages });
      } else {
        throws(() => createActions(entries, stages), /Unknown module/);
      }
    }
  }
});

it('受限字段不能进入目录或阶段', () => {
  for (const entries of subsets(items)) {
    const stages = Object.fromEntries(entries.map(item => [item.id, '筹备中']));
    createActions(entries, stages);
    for (const item of entries) {
      for (const field of ['name', 'group', 'employeeId']) {
        const changed = entries.map(entry => entry === item
          ? { ...entry, [field]: field === 'employeeId' ? 1 : 'demo@example.org' } : entry);
        throws(() => createActions(changed, stages), /Unsafe catalog/);
      }
      throws(() => createActions(entries, { ...stages, [item.id]: 'demo@example.org' }), /Unsafe catalog/);
    }
  }
});
