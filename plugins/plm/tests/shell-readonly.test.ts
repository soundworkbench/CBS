import { afterEach, describe, expect, it, vi } from 'vitest';
import { decideLiveRequest, restrictLive, validateLiveToken } from '../quality/readonly.mjs';

const origin = 'https://workbench.example.org';
const encodeJwt = (payload: object) => `e.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`;

function upstream(status: number, headers: Record<string, string> = {}) {
  return { status: () => status, headers: () => headers, dispose: vi.fn().mockResolvedValue(undefined) };
}

async function liveRoutes(checkSession = vi.fn()) {
  const context = { route: vi.fn(), routeWebSocket: vi.fn() };
  const issues: Array<{ kind: string }> = [];
  const onFatal = vi.fn();
  await restrictLive(context, origin, issues, new Set(), { checkSession, onFatal });
  const [, handle] = context.route.mock.calls[0];
  return {
    issues, onFatal,
    async request(path: string, ...responses: ReturnType<typeof upstream>[]) {
      const fetch = vi.fn();
      for (const response of responses) fetch.mockResolvedValueOnce(response);
      const route = {
        request: () => ({ method: () => 'GET', url: () => new URL(path, origin).href }),
        fetch,
        fulfill: vi.fn().mockResolvedValue(undefined),
        abort: vi.fn().mockResolvedValue(undefined),
      };
      await handle(route);
      return route;
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('挂壳现网只读请求控制', () => {
  it.each([
    ['GET', '/rd', 'allow'],
    ['HEAD', '/static/plugins/example/dist/client/index.js', 'block'],
    ['HEAD', '/api/app:getInfo', 'block'],
    ['HEAD', '/api/plmWorkbench:plmSapSync', 'block'],
    ['GET', '/api/plmWorkbench:plmSapSync', 'allow'],
    ['POST', '/api/plmWorkbench:plmSapSync', 'block'],
    ['GET', '/api/workbenchShell:search?q=电容', 'allow'],
    ['GET', '/api/plmWorkbench:accessMembersList', 'allow'],
    ['POST', '/api/auth:syncCookies', 'suppress'],
    ['POST', '/api/plmWorkbench:partSelectorSearch', 'block'],
    ['POST', '/api/plmWorkbench:partSelectorDetail', 'block'],
    ['PUT', '/api/plmWorkbench:accessMembersList', 'block'],
    ['DELETE', '/api/plmWorkbench:plmParts', 'block'],
    ['GET', '/api/plmWorkbench:requestRefresh', 'block'],
    ['GET', '/api/plmWorkbench:unknown', 'block'],
    ['GET', 'https://outside.example.org/api', 'block'],
  ])('%s %s → %s', (method, url, decision) => {
    expect(decideLiveRequest(method, new URL(url, origin), origin)).toBe(decision);
  });

  it('拒绝过期、临期和缺少有效 exp 的 JWT', () => {
    const now = 1_700_000_000_000;
    expect(() => validateLiveToken('invalid', now)).toThrow();
    expect(() => validateLiveToken(encodeJwt({ exp: now / 1000 - 1 }), now)).toThrow();
    expect(() => validateLiveToken(encodeJwt({}), now)).toThrow();
    expect(() => validateLiveToken(encodeJwt({ exp: String(now / 1000 + 3600) }), now)).toThrow();
    expect(() => validateLiveToken(encodeJwt({ exp: now / 1000 + 15 * 60 - 1 }), now)).toThrow();
    expect(() => validateLiveToken(encodeJwt({ exp: now / 1000 + 15 * 60 }), now)).not.toThrow();
  });

  it.each(['qa-session', '', null])('即使还有 24 小时有效期，也拒绝含 jti（%s）的 JWT', (jti) => {
    const now = 1_700_000_000_000;
    const token = encodeJwt({ jti, exp: now / 1000 + 24 * 60 * 60 });
    expect(() => validateLiveToken(token, now)).toThrow(
      'live-readonly 模式禁止使用含 jti 的可续期登录会话，请改用不可续期只读 API Key 或使用 --target isolated',
    );
  });

  it('允许有效期充足且无 jti 的只读 API Key JWT', () => {
    const now = 1_700_000_000_000;
    const token = encodeJwt({ userId: 1, roleName: 'rd_viewer', exp: now / 1000 + 24 * 60 * 60 });
    expect(() => validateLiveToken(token, now)).not.toThrow();
  });

  it('逐跳为同源 GET 验证白名单，仅把最终响应交给浏览器', async () => {
    const router = await liveRoutes();
    const first = upstream(302, { location: 'assets/one' });
    const second = upstream(307, { location: './two' });
    const final = upstream(200, { location: 'https://ignored.example.org' });
    const route = await router.request('/rd', first, second, final);
    expect(route.fetch.mock.calls).toEqual(['/rd', '/assets/one', '/assets/two'].map((path) => [
      { url: origin + path, method: 'GET', maxRedirects: 0, timeout: 15_000 },
    ]));
    expect(route.fulfill.mock.calls).toEqual([[{ response: final }]]);
    expect(route.abort).not.toHaveBeenCalled();
    for (const response of [first, second, final]) expect(response.dispose).toHaveBeenCalledTimes(1);
    expect(router.issues).toEqual([]);
  });

  it.each(['https://outside.example.org/rd', '/api/plmWorkbench:requestRefresh', '', 'not a URL'])
  ('拦截重定向链中的越界或无效地址 %s', async (destination) => {
    const router = await liveRoutes();
    const route = await router.request('/rd', upstream(302, { location: '/assets/one' }),
      upstream(307, { location: destination }));
    expect(route.fetch).toHaveBeenCalledTimes(2);
    expect(route.fulfill).not.toHaveBeenCalled();
    expect(route.abort).toHaveBeenCalledWith('blockedbyclient');
    expect(router.issues).toEqual([{ kind: 'blocked-redirect' }]);
  });

  it('最多跟随五跳，遇到第六跳立即拦截', async () => {
    const router = await liveRoutes();
    const redirects = Array.from({ length: 6 }, (_, i) => upstream(302, { location: `/assets/${i}` }));
    const allowed = await router.request('/rd', ...redirects.slice(0, 5), upstream(200));
    expect(allowed.fetch).toHaveBeenCalledTimes(6);
    expect(allowed.fulfill).toHaveBeenCalledOnce();
    const blocked = await router.request('/rd', ...redirects);
    expect(blocked.fetch).toHaveBeenCalledTimes(6);
    expect(blocked.fulfill).not.toHaveBeenCalled();
    expect(blocked.abort).toHaveBeenCalledWith('blockedbyclient');
  });

  it.each([200, 302])('响应 %s 出现续期头时中止运行并阻断后续请求', async (status) => {
    const router = await liveRoutes();
    const renewed = upstream(status, { 'X-New-Token': '', location: '/assets/two' });
    const route = await router.request('/rd', upstream(302, { location: '/assets/one' }), renewed);
    expect(route.fetch).toHaveBeenCalledTimes(2);
    expect(route.fulfill).not.toHaveBeenCalled();
    expect(route.abort).toHaveBeenCalledWith('blockedbyclient');
    expect(router.onFatal).toHaveBeenCalledExactlyOnceWith('x-new-token');
    expect(router.issues).toEqual([{ kind: 'x-new-token' }]);
    const next = await router.request('/api/auth:check', upstream(200));
    expect(next.fetch).not.toHaveBeenCalled();
    expect(next.abort).toHaveBeenCalledWith('blockedbyclient');
  });

  it('会话在跳转期间进入安全余量时停止发送请求', async () => {
    const checkSession = vi.fn().mockImplementationOnce(() => {}).mockImplementationOnce(() => {
      throw new Error('会话临期');
    });
    const router = await liveRoutes(checkSession);
    const route = await router.request('/rd', upstream(302, { location: '/assets/one' }));
    expect(route.fetch).toHaveBeenCalledOnce();
    expect(route.fulfill).not.toHaveBeenCalled();
    expect(route.abort).toHaveBeenCalledWith('blockedbyclient');
    expect(router.onFatal).toHaveBeenCalledExactlyOnceWith('live-session-expiry');
  });
});
