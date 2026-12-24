// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import React, { useSyncExternalStore } from 'react';
import * as ReactDOM from 'react-dom';
import * as workbenchKit from '@soundworkbench/workbench-kit';
import * as lucideReact from 'lucide-react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createDisplayIdentity } from '../../workbench-shell/src/client/display-identity.js';
import { createWorkbenchRegistry } from '../../workbench-shell/src/shared/registry.js';
import { hubWorkbenchRegistration, registerHub } from '../src/shared/shell-registration.js';
import { App } from '../src/client/App.js';
import { exitHubVisit } from '../src/client/lib/hub-visit.js';
import { setHubApiClient } from '../src/client/lib/nocobase-api.js';
import { pageIdentity, subscribeIdentity } from '../src/client/lib/page-identity.js';
import {
  WEEKLY_HISTORY_CHUNK_SIZE,
  fetchPlmWeeklyHistory,
  fetchPlmWeeklySnapshot,
  isUtcMonday,
  shiftUtcWeek,
  utcMondayFromDate,
} from '../src/client/lib/plm-weekly-api.js';
import { clientHubRegistration } from '../src/client/lib/shell-adapters.js';

const previousShell = window.__SW_WORKBENCH_SHELL__;
const summaryPayload = { entries: [{ id: 'orders', name: '订单跟进', group: '服务' }] };
const buildPayload = { stages: { orders: '已启用' } };

type ApiRequest = {
  url: string;
  method?: string;
  params?: Record<string, string>;
  signal?: AbortSignal;
  skipNotify?: boolean;
};

function setupHubFixture(handler: (req: ApiRequest) => Promise<{ status?: number; data: unknown }>) {
  const shell = createDisplayIdentity();
  const root = {};
  shell.claim(root);
  const registry = Object.assign(createWorkbenchRegistry(), { identityV1: shell.api, viewerV1: shell.viewerV1 });
  window.__SW_WORKBENCH_SHELL__ = registry;
  const request = vi.fn(async (config: ApiRequest) => handler(config));
  const client = { request: request as NonNullable<Parameters<typeof setHubApiClient>[0]>['request'] };
  setHubApiClient(client);
  registerHub(registry, clientHubRegistration(client));
  shell.publish(root, {}, () => true, vi.fn(), {
    viewerKey: 'u-weekly-1',
    roles: ['hub_viewer', 'rd_pmo'],
    domains: [hubWorkbenchRegistration],
    defaultLandingPath: '/hub',
    preferences: { favorites: [], theme: 'system', defaultHome: null },
    pending: { count: 0, items: [] },
  });
  return { request };
}

function HubRoute({ path = '/hub', navigateHost }: { path?: string; navigateHost?: (next: string) => void }) {
  const stamp = useSyncExternalStore(subscribeIdentity, pageIdentity);
  return stamp == null ? null : <App identityStamp={stamp} hostRoute hostLocation={path} navigateHost={navigateHost} />;
}

beforeEach(() => {
  history.replaceState({}, '', '/hub');
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});

afterEach(() => {
  cleanup();
  exitHubVisit();
  setHubApiClient(undefined);
  window.__SW_WORKBENCH_SHELL__ = previousShell;
  vi.unstubAllGlobals();
});

it('renders current-week PLM projects read-only, resolves roadmap owner fallback, filters required and opens detail drawer', async () => {
  const { request } = setupHubFixture(async req => {
    if (req.url === 'hubWorkbench:summary') return { data: summaryPayload };
    if (req.url === 'hubWorkbench:build') return { data: buildPayload };
    if (req.url === 'plmWorkbench:snapshot') {
      return {
        data: {
          today: '2026-12-24',
          fetchedAt: '2026-12-24T08:30:00Z',
          sourceStatus: 'live',
          roadmap: [{ id: 'P-1', owner: '产品线A负责人' }],
          projects: [
            {
              id: 'P-1',
              n: '声学旗舰项目',
              st: 'DVT',
              ln: '无线耳机',
              od: 3,
              lpdtRoleCode: 'LPDT-FALLBACK',
              weekly: {
                completed: '完成声学联调与压测',
                nextPlan: '推进试产验证',
                risks: '物料交期偏紧，联系 demo@example.org',
                required: true,
              },
            },
            {
              id: 'P-2',
              n: '固件维护项目',
              st: 'PVT',
              ln: '便携音箱',
              od: 0,
              lpdtRoleCode: 'LPDT-SPEAKER',
              weekly: {
                completed: '完成回归测试',
                nextPlan: '准备发布',
                risks: null,
                required: false,
              },
            },
          ],
        },
      };
    }
    throw new Error('Unexpected URL: ' + req.url);
  });

  render(<HubRoute path="/hub" />);
  expect(await screen.findByText('订单跟进')).toBeTruthy();

  // Before opening weekly view, no PLM request is made.
  expect(request.mock.calls.some(([call]) => call.url.startsWith('plmWorkbench:'))).toBe(false);

  // Open read-only weekly meeting view via header button.
  fireEvent.click(screen.getByRole('button', { name: '项目周会' }));
  expect(await screen.findByText('声学旗舰项目')).toBeTruthy();
  expect(screen.getByText('固件维护项目')).toBeTruthy();

  // Owner prefers roadmap.owner and falls back to lpdtRoleCode.
  expect(screen.getByText('产品线A负责人')).toBeTruthy();
  expect(screen.getByText('LPDT-SPEAKER')).toBeTruthy();
  expect(screen.getByText('2026-12-21 当周')).toBeTruthy();
  expect(screen.getByText('需周会 1 / 2')).toBeTruthy();
  expect(screen.getByText('延期 3 天')).toBeTruthy();

  // PII email in free text is redacted.
  expect(screen.queryByText(/demo@example\.org/)).toBeNull();
  expect(screen.getByText(/\[已脱敏\]/)).toBeTruthy();

  // Filter by "仅看需周会".
  fireEvent.click(screen.getByRole('button', { name: '仅看需周会' }));
  const requiredMenu = await screen.findByRole('dialog', { name: '仅看需周会' });
  fireEvent.click(within(requiredMenu).getByText('是'));
  expect(screen.getByText('声学旗舰项目')).toBeTruthy();
  expect(screen.queryByText('固件维护项目')).toBeNull();

  // Open DetailDrawer for full read-only weekly content.
  fireEvent.click(screen.getByRole('button', { name: '声学旗舰项目' }));
  const drawer = screen.getByRole('dialog');
  expect(drawer.className).toContain('sw-detail-drawer');
  expect(within(drawer).getByText('完成声学联调与压测')).toBeTruthy();
  expect(within(drawer).getByText('推进试产验证')).toBeTruthy();
  expect(within(drawer).getByText(/物料交期偏紧/)).toBeTruthy();
  // Read-only: no editable textboxes or save buttons in drawer.
  expect(within(drawer).queryByRole('textbox')).toBeNull();
  expect(within(drawer).queryByRole('button', { name: /保存|编辑|提交/ })).toBeNull();

  // Zero write requests across all calls.
  for (const [call] of request.mock.calls) {
    expect(call.method ?? 'GET').toBe('GET');
    expect(call.skipNotify).toBe(true);
    expect(['hubWorkbench:summary', 'hubWorkbench:build', 'plmWorkbench:snapshot']).toContain(call.url);
  }
});

it('chunks historical weekly fetches by 40 projectIds with UTC Monday weekStart and merges snapshots', async () => {
  expect(utcMondayFromDate('2026-12-24')).toBe('2026-12-21');
  expect(isUtcMonday('2026-12-21')).toBe(true);
  expect(shiftUtcWeek('2026-12-21', -1)).toBe('2026-12-14');
  expect(isUtcMonday('2026-12-14')).toBe(true);

  const projects = Array.from({ length: 85 }, (_, index) => ({
    id: `P-${index + 1}`,
    n: `项目-${index + 1}`,
    st: 'DVT',
    ln: '核心产线',
    od: 0,
    lpdtRoleCode: `LPDT-${index + 1}`,
    weekly: {
      completed: `当周完成-${index + 1}`,
      nextPlan: `当周计划-${index + 1}`,
      risks: null,
      required: index === 0,
    },
  }));

  const historyCalls: Array<{ weekStart: string; ids: string[] }> = [];
  const { request } = setupHubFixture(async req => {
    if (req.url === 'hubWorkbench:summary') return { data: summaryPayload };
    if (req.url === 'hubWorkbench:build') return { data: buildPayload };
    if (req.url === 'plmWorkbench:snapshot') {
      return {
        data: {
          today: '2026-12-24',
          fetchedAt: '2026-12-24T09:00:00Z',
          sourceStatus: 'live',
          roadmap: [],
          projects,
        },
      };
    }
    if (req.url === 'plmWorkbench:ipdWeeklyHistory') {
      const weekStart = req.params?.weekStart ?? '';
      const ids = JSON.parse(req.params?.projectIds ?? '[]') as string[];
      historyCalls.push({ weekStart, ids });
      return {
        data: {
          items: ids
            .filter(id => id === 'P-1' || id === 'P-85')
            .map(id => ({
              projectId: id,
              completed: `历史完成-${id}`,
              nextPlan: `历史计划-${id}`,
              risks: `历史风险-${id}`,
              required: id === 'P-85',
            })),
        },
      };
    }
    throw new Error('Unexpected URL: ' + req.url);
  });

  // Also test fetchPlmWeeklyHistory helper directly for exact chunk sizes.
  const direct = await fetchPlmWeeklyHistory('2026-12-14', projects.map(p => p.id));
  expect(historyCalls.map(c => c.ids.length)).toEqual([WEEKLY_HISTORY_CHUNK_SIZE, WEEKLY_HISTORY_CHUNK_SIZE, 5]);
  expect(historyCalls.every(c => c.weekStart === '2026-12-14' && isUtcMonday(c.weekStart))).toBe(true);
  expect(direct.get('P-1')?.completed).toBe('历史完成-P-1');
  expect(direct.get('P-85')?.required).toBe(true);

  historyCalls.length = 0;

  render(<HubRoute path="/hub/weekly" />);
  expect(await screen.findByText('项目-1')).toBeTruthy();

  // Switch to previous week.
  fireEvent.click(screen.getByRole('button', { name: '上一周' }));
  expect(await screen.findByText('历史完成-P-1')).toBeTruthy();
  expect(screen.getByText('历史完成-P-85')).toBeTruthy();
  expect(screen.getByText('2026-12-14 当周')).toBeTruthy();
  expect(historyCalls.map(c => c.ids.length)).toEqual([40, 40, 5]);
  expect(historyCalls.every(c => c.weekStart === '2026-12-14')).toBe(true);

  // Return to current week.
  fireEvent.click(screen.getByRole('button', { name: '回到本周' }));
  expect(await screen.findByText('当周完成-1')).toBeTruthy();
  expect(screen.getByText('2026-12-21 当周')).toBeTruthy();

  // Every request is strictly GET.
  for (const [call] of request.mock.calls) {
    expect(call.method ?? 'GET').toBe('GET');
  }
});

it('gracefully hides the weekly meeting entry and view on 403 without showing an error alert', async () => {
  const navigateHost = vi.fn();
  const { request } = setupHubFixture(async req => {
    if (req.url === 'hubWorkbench:summary') return { data: summaryPayload };
    if (req.url === 'hubWorkbench:build') return { data: buildPayload };
    if (req.url === 'plmWorkbench:snapshot') {
      const error = Object.assign(new Error('Forbidden'), { response: { status: 403, data: { message: 'Forbidden' } } });
      throw error;
    }
    throw new Error('Unexpected URL: ' + req.url);
  });

  render(<HubRoute path="/hub" navigateHost={navigateHost} />);
  expect(await screen.findByText('订单跟进')).toBeTruthy();

  const entryButton = screen.getByRole('button', { name: '项目周会' });
  fireEvent.click(entryButton);

  // Wait for 403 to settle and gracefully return to /hub overview with entry hidden.
  expect(await screen.findByText('订单跟进')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '项目周会' })).toBeNull();
  expect(screen.queryByRole('button', { name: '返回经营总览' })).toBeNull();
  // No destructive alert or red error shown, and /hub catalog remains intact.
  expect(screen.queryByRole('alert')).toBeNull();
  expect(request.mock.calls.every(([call]) => (call.method ?? 'GET') === 'GET' && call.skipNotify === true)).toBe(true);
});

it('shows retryable error state on non-403 failure and recovers when retried', async () => {
  let failOnce = true;
  setupHubFixture(async req => {
    if (req.url === 'hubWorkbench:summary') return { data: summaryPayload };
    if (req.url === 'hubWorkbench:build') return { data: buildPayload };
    if (req.url === 'plmWorkbench:snapshot') {
      if (failOnce) {
        failOnce = false;
        const error = Object.assign(new Error('Service Unavailable'), { response: { status: 503, data: {} } });
        throw error;
      }
      return {
        data: {
          today: '2026-12-24',
          fetchedAt: '2026-12-24T09:00:00Z',
          sourceStatus: 'live',
          roadmap: [],
          projects: [
            {
              id: 'P-OK',
              n: '恢复后项目',
              st: 'EVT',
              ln: '耳机',
              od: 0,
              lpdtRoleCode: 'LPDT-1',
              weekly: { completed: '已完成', nextPlan: '下一步', risks: null, required: true },
            },
          ],
        },
      };
    }
    throw new Error('Unexpected URL: ' + req.url);
  });

  render(<HubRoute path="/hub/weekly" />);
  expect(await screen.findByRole('alert')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(await screen.findByText('恢复后项目')).toBeTruthy();
});

it('unwraps outer data envelope even in standalone fetch fallback mode', async () => {
  setHubApiClient(undefined);
  const fetchSpy = vi.fn(async () => Response.json({
    data: {
      today: '2026-12-24',
      fetchedAt: '2026-12-24T09:00:00Z',
      sourceStatus: 'live',
      roadmap: [{ id: 'P-ENV', owner: '包装负责人' }],
      projects: [
        {
          id: 'P-ENV',
          n: '外层包装项目',
          st: 'EVT',
          ln: '耳机',
          od: 0,
          weekly: { completed: '已完成', nextPlan: '计划中', risks: null, required: true },
        },
      ],
    },
  }));
  vi.stubGlobal('fetch', fetchSpy);

  const snapshot = await fetchPlmWeeklySnapshot();
  expect(fetchSpy).toHaveBeenCalledOnce();
  expect(snapshot.projects).toHaveLength(1);
  expect(snapshot.projects[0]?.name).toBe('外层包装项目');
  expect(snapshot.projects[0]?.owner).toBe('包装负责人');
});

it('routes requests from the real built weekly-meeting AMD chunk through the host apiClient', async () => {
  const mainBundle = readFileSync('dist/client/index.js', 'utf8');
  const chunkBundle = readFileSync('dist/client/chunks/weekly-meeting.js', 'utf8');

  const shell = createDisplayIdentity();
  const root = {};
  shell.claim(root);
  const registry = Object.assign(createWorkbenchRegistry(), { identityV1: shell.api, viewerV1: shell.viewerV1 });
  window.__SW_WORKBENCH_SHELL__ = registry;
  shell.publish(root, {}, () => true, vi.fn(), {
    viewerKey: 'u-built-1',
    roles: ['hub_viewer', 'rd_pmo'],
    domains: [hubWorkbenchRegistration],
    defaultLandingPath: '/hub',
    preferences: { favorites: [], theme: 'system', defaultHome: null },
    pending: { count: 0, items: [] },
  });

  const hostRequest = vi.fn(async (req: ApiRequest) => {
    if (req.url === 'hubWorkbench:summary') return { data: { data: summaryPayload } };
    if (req.url === 'hubWorkbench:build') return { data: { data: buildPayload } };
    if (req.url === 'plmWorkbench:snapshot') {
      return {
        data: {
          data: {
            today: '2026-12-24',
            fetchedAt: '2026-12-24T09:00:00Z',
            sourceStatus: 'live',
            roadmap: [{ id: 'P-BUILT', owner: '构建分包负责人' }],
            projects: [
              {
                id: 'P-BUILT',
                n: '真实分包项目',
                st: 'DVT',
                ln: '声学',
                od: 0,
                weekly: {
                  completed: '分包通过宿主客户端拉取成功',
                  nextPlan: '继续验证历史周次',
                  risks: null,
                  required: true,
                },
              },
            ],
          },
        },
      };
    }
    if (req.url === 'plmWorkbench:ipdWeeklyHistory') {
      return {
        data: {
          data: {
            items: [
              {
                projectId: 'P-BUILT',
                completed: '分包历史周次通过宿主客户端拉取成功',
                nextPlan: '下周计划',
                risks: null,
                required: true,
              },
            ],
          },
        },
      };
    }
    throw new Error('Unexpected URL: ' + req.url);
  });

  const fetchSpy = vi.fn(() => {
    throw new Error('Bare fetch must not be called when host apiClient is injected');
  });
  vi.stubGlobal('fetch', fetchSpy);

  const sharedShell = {
    sharedRuntime: {
      '@soundworkbench/workbench-kit': workbenchKit,
      'lucide-react': lucideReact,
    },
  };
  const nocobaseClient = {
    Plugin: class { constructor(public app: unknown) {} },
    useCurrentUserContext: () => ({ loading: false, data: { data: { id: 'u-built-1' } } }),
  };

  function evalAmd(code: string, depsResolver: (id: string) => unknown) {
    let exported: unknown;
    const define = Object.assign(
      (_id: string, deps: string[], factory: (...args: unknown[]) => unknown) => {
        exported = factory(...deps.map(depsResolver));
      },
      { amd: true },
    );
    new Function('define', 'self', code)(define, window);
    return exported;
  }

  const prevRequirejs = (window as unknown as Record<string, unknown>).requirejs;
  const prevCurrentScript = Object.getOwnPropertyDescriptor(document, 'currentScript');
  Object.defineProperty(document, 'currentScript', {
    configurable: true,
    value: { src: `${window.location.origin}/static/plugins/@soundworkbench/plugin-hub-workbench/dist/client/index.js` },
  });
  (window as unknown as Record<string, unknown>).requirejs = { config: vi.fn(), undef: vi.fn() };

  const routes = new Map<string, React.ComponentType>();
  let pluginInstance: { afterDisable?: () => Promise<void> } | undefined;
  try {
    const amdRequire = (deps: string[], resolve: (mod: unknown) => void, reject: (err: unknown) => void) => {
      try {
        if (deps[0] !== '@soundworkbench/plugin-hub-workbench/dist/client/chunks/weekly-meeting') {
          throw new Error('Unexpected chunk request: ' + deps[0]);
        }
        const chunkMod = evalAmd(chunkBundle, dep => {
          if (dep === '@soundworkbench/plugin-workbench-shell') return sharedShell;
          if (dep === 'react') return React;
          if (dep === 'react-dom') return ReactDOM;
          if (dep === '@nocobase/client') return nocobaseClient;
          throw new Error('Unexpected chunk dep: ' + dep);
        });
        resolve(chunkMod);
      } catch (err) {
        reject(err);
      }
    };

    const mainMod = evalAmd(mainBundle, dep => {
      if (dep === 'require') return amdRequire;
      if (dep === '@soundworkbench/plugin-workbench-shell') return sharedShell;
      if (dep === 'react') return React;
      if (dep === 'react-dom') return ReactDOM;
      if (dep === '@nocobase/client') return nocobaseClient;
      throw new Error('Unexpected main dep: ' + dep);
    }) as { default: new (app: unknown) => { load: () => Promise<void>; afterDisable: () => Promise<void> } };

    const app = {
      apiClient: { request: hostRequest },
      eventBus: new EventTarget(),
      flowEngine: { context: { user: { id: 'u-built-1' } } },
      router: {
        add: (_name: string, route: { path: string; Component: React.ComponentType }) => {
          routes.set(route.path, route.Component);
        },
      },
      addComponents: vi.fn(),
    };
    const plugin = new mainMod.default(app);
    pluginInstance = plugin;
    await plugin.load();

    const BuiltHubRoute = routes.get('/hub');
    expect(BuiltHubRoute).toBeTypeOf('function');

    render(React.createElement(BuiltHubRoute!));
    expect(await screen.findByText('订单跟进')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '项目周会' }));
    expect(await screen.findByText('真实分包项目')).toBeTruthy();
    expect(screen.getByText('分包通过宿主客户端拉取成功')).toBeTruthy();
    expect(screen.getByText('构建分包负责人')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '上一周' }));
    expect(await screen.findByText('分包历史周次通过宿主客户端拉取成功')).toBeTruthy();

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(hostRequest.mock.calls.some(([c]) => c.url === 'plmWorkbench:snapshot')).toBe(true);
    expect(hostRequest.mock.calls.some(([c]) => c.url === 'plmWorkbench:ipdWeeklyHistory')).toBe(true);
    for (const [call] of hostRequest.mock.calls) {
      expect(call.method ?? 'GET').toBe('GET');
      expect(call.skipNotify).toBe(true);
    }
  } finally {
    await pluginInstance?.afterDisable?.();
    if (prevCurrentScript) Object.defineProperty(document, 'currentScript', prevCurrentScript);
    else delete (document as unknown as Record<string, unknown>).currentScript;
    (window as unknown as Record<string, unknown>).requirejs = prevRequirejs;
  }
});
