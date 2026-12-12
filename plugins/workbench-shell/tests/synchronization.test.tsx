// @vitest-environment jsdom
import React from 'react';
import axios, { type AxiosRequestConfig } from 'axios';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { shellApi, type ClientHost } from '../src/client';
import { useHostViewer, type HostProfile } from '../src/client/viewer';
import type { ShellBootstrap } from '../src/shared/registration';
import { hostProfile } from './host-client';

afterEach(() => { cleanup(); vi.useRealTimers(); });

for (const kind of ['repair', 'profile']) {
  it.each(['invalid', 'business', 'ok', 'network'])(
    'isolates a delayed ' + kind + ' synchronization (%s)', async mode => {
      vi.useFakeTimers();
      let generation = 1;
      const snapshot = () => generation;
      let wrong = 0;
      const writes: number[] = [];
      const sends: string[] = [];
      const clear = vi.fn(), redirect = vi.fn();
      const http = axios.create({ adapter: async config => {
        const expected = generation;
        sends.push(config.url!);
        if (config.headers.get('X-Role') !== 'role' + expected ||
            config.headers.get('X-Authenticator') !== 'source' + expected ||
            config.headers.get('Authorization') !== 'Bearer ' + expected) wrong++;
        let status = 200;
        if (config.url === 'auth:signOut') await new Promise(done => setTimeout(done, 10));
        else if (config.url === 'unrelated') status = 401;
        else if (expected === 2) {
          await new Promise(done => setTimeout(done, 2400));
          if (mode === 'network') throw new Error('offline');
          if (mode !== 'ok') status = 401;
        }
        const code = config.url === 'unrelated' || mode === 'invalid' ? 'TOKEN_INVALID' : 'BUSINESS';
        const response = { status, statusText: '', data: { errors: [{ code }] }, config, headers: {} };
        if (!config.validateStatus?.(status)) throw Object.assign(new Error('HTTP'), { response });
        return response;
      } });
      http.interceptors.response.use(undefined, error => {
        if (error.response?.data?.errors?.[0]?.code === 'TOKEN_INVALID') clear();
        throw error;
      });
      const client: ClientHost['apiClient'] = {
        auth: {
          getToken: () => String(generation), getRole: () => 'role' + generation,
          get authenticator() { return 'source' + generation; },
          setToken: clear, syncCookies: () => client.request({ url: 'auth:syncCookies', method: 'post' }),
        },
        request: async options => options.url === '/auth:check'
          ? { data: { data: { id: generation, roles: [{ name: 'role' + generation }] } }, status: 200 }
          : http.request(options as AxiosRequestConfig),
      };
      const original = client.request;
      const flowEngine = { context: { user: { id: 1 } } };
      const host: ClientHost = { apiClient: client, flowEngine, addComponents: vi.fn(),
        addProvider: vi.fn(), router: { add: vi.fn() } };
      const profile: HostProfile = {
        data: { data: flowEngine.context.user },
        async refreshAsync() {
          const response = await client.request({ url: '/auth:check', method: 'get' });
          if (!response.data.data) redirect();
          try { await client.auth.syncCookies!(); } catch { /* host continues to read data */ }
          const user = response.data.data as { id: number };
          writes.push(user.id);
          flowEngine.context.user = user;
          this.data = { data: user };
        },
      };
      function Boundary({ session }: { session: ShellBootstrap }) {
        return <div>{useHostViewer(host, snapshot, generation, session)}</div>;
      }
      function tree() {
        const session: ShellBootstrap = { viewerKey: String(generation), domains: [], defaultLandingPath: '/my',
          preferences: { defaultHome: null, favorites: [], theme: 'light' }, pending: { count: 0, items: [] } };
        return <hostProfile.Provider value={profile}><Boundary session={session} /></hostProfile.Provider>;
      }
      const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      const exiting = kind === 'repair' ? shellApi(client, snapshot, redirect).signOut(1) : undefined;
      generation = 2;
      const view = render(kind === 'profile' ? tree() : <></>);
      await advance(20);
      expect(client.request).toBe(original);
      expect(sends.at(-1)).toBe('auth:syncCookies');
      generation = 3;
      view.rerender(tree());
      await advance(2400);
      await exiting;
      expect(client.request).toBe(original);
      expect(wrong).toBe(0);
      expect(sends.filter(url => url === 'auth:signOut')).toHaveLength(kind === 'repair' ? 1 : 0);
      expect(sends.filter(url => url === 'auth:syncCookies')).toHaveLength(2);
      expect(redirect).not.toHaveBeenCalled();
      expect(clear).not.toHaveBeenCalled();
      expect(writes).toEqual([3]);
      expect(flowEngine.context.user.id).toBe(3);
      expect(profile.data?.data?.id).toBe(3);
      expect(view.container.textContent).toBe('ready');
      await expect(client.request({ url: 'unrelated', method: 'get' })).rejects.toThrow('HTTP');
      expect(clear).toHaveBeenCalledOnce();
    });
}
