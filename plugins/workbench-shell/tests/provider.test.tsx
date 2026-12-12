import React, { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import WorkbenchShellClient, { type ClientHost } from '../src/client';
import type { ShellBootstrap } from '../src/shared/registration';

const session: ShellBootstrap = {
  viewerKey: '1', domains: [{ id: 'hub', shortName: 'Hub', group: 'strategy', menus: [], basePath: '/hub' }],
  defaultLandingPath: '/hub',
  preferences: { defaultHome: null, favorites: [], theme: 'system' }, pending: { count: 0, items: [] },
};
let renderer: ReactTestRenderer | undefined;

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

async function mount(pathname: string, search = '', token: string | null = 'fixture-token') {
  let resolveBootstrap!: (session: ShellBootstrap) => void;
  let rejectBootstrap!: () => void;
  const bootstrap = new Promise<ShellBootstrap>((resolve, reject) => {
    resolveBootstrap = resolve;
    rejectBootstrap = reject;
  });
  const mounted = vi.fn();
  const navigate = vi.fn<NonNullable<ClientHost['router']['router']>['navigate']>(async () => {});
  const request = vi.fn(async () => ({ data: { data: await bootstrap } }));
  let Provider: React.ComponentType<React.PropsWithChildren> = React.Fragment;
  const host: ClientHost = {
    apiClient: { auth: { getToken: () => token, getRole: () => 'root' }, request },
    router: { add: vi.fn(), router: {
      navigate, state: { location: { pathname, search, hash: '' } }, subscribe: () => () => {},
    } },
    addProvider: (component) => { Provider = component; },
    addComponents: vi.fn(),
  };
  await Object.assign(new WorkbenchShellClient(), { app: host }).load();

  function NativeAdminPage() {
    useEffect(() => {
      mounted();
      if (token && (pathname === '/admin' || pathname === '/admin/')) {
        void navigate('/admin/first-native-page', { replace: true });
      }
    }, []);
    return null;
  }

  act(() => { renderer = create(<Provider><NativeAdminPage /></Provider>); });
  return { mounted, navigate, request, resolveBootstrap, rejectBootstrap };
}

it.each(['/', '/admin', '/admin/', '/workbench', '/my', '/my/'])('holds %s until the authenticated landing resolves', async (path) => {
  const { mounted, navigate, resolveBootstrap } = await mount(path);
  expect(mounted).not.toHaveBeenCalled();
  await act(async () => resolveBootstrap(session));
  expect(navigate.mock.calls).toEqual([['/hub', { replace: true }]]);
  expect(mounted).not.toHaveBeenCalled();
});

it.each([
  ['/admin/settings', ''], ['/admin/settings/users', ''], ['/admin', '?manage=1'], ['/admin/', '?nocobase_admin=1'],
])('mounts host management at %s%s while bootstrap is pending', async (path, search) => {
  const { mounted, navigate, resolveBootstrap } = await mount(path, search);
  expect(mounted).toHaveBeenCalledOnce();
  await act(async () => resolveBootstrap(session));
  expect(navigate.mock.calls).not.toContainEqual(['/hub', { replace: true }]);
});

it('blocks the implicit admin landing when bootstrap fails', async () => {
  const { mounted, navigate, rejectBootstrap } = await mount('/admin');
  expect(mounted).not.toHaveBeenCalled();
  await act(async () => rejectBootstrap());
  expect(navigate).not.toHaveBeenCalled();
  expect(mounted).not.toHaveBeenCalled();
});

it.each(['/', '/admin', '/hub', '/signin'])('lets the host handle guests visiting %s', async (path) => {
  const { mounted, navigate, request } = await mount(path, '', null);
  expect(mounted).toHaveBeenCalledOnce();
  expect(navigate).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});
