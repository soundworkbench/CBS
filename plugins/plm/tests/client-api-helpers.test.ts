// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildAuthHeaders,
  createWorkbenchActionRequester,
  extractApiError,
  unwrapData,
} from '../src/client/part-selector/partSelectorApi';

describe('client/api shared request helpers', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('unwrapData', () => {
    it('unwraps defined data property including falsy values', () => {
      expect(unwrapData({ data: { id: 1 } })).toEqual({ id: 1 });
      expect(unwrapData({ data: [1, 2] })).toEqual([1, 2]);
      expect(unwrapData({ data: null })).toBeNull();
      expect(unwrapData({ data: false })).toBe(false);
      expect(unwrapData({ data: 0 })).toBe(0);
      expect(unwrapData({ data: '' })).toBe('');
    });

    it('returns payload as-is when data is missing or undefined or payload is primitive', () => {
      const obj = { items: [1] };
      expect(unwrapData(obj)).toBe(obj);
      const undefData = { data: undefined, ok: true };
      expect(unwrapData(undefData)).toBe(undefData);
      expect(unwrapData(null)).toBeNull();
      expect(unwrapData('raw')).toBe('raw');
    });
  });

  describe('buildAuthHeaders', () => {
    it('extracts trimmed token from client and falls back to localStorage', () => {
      window.localStorage.setItem('NOCOBASE_TOKEN', 'stored-tok');
      const client = { auth: { getToken: () => '  live-tok  ' } } as any;
      expect(buildAuthHeaders(client)).toEqual({ Authorization: 'Bearer live-tok' });
      expect(buildAuthHeaders(null)).toEqual({ Authorization: 'Bearer stored-tok' });
    });

    it('handles authenticator option from client method, property, and storage', () => {
      window.localStorage.setItem('NOCOBASE_AUTH', 'stored-auth');
      expect(buildAuthHeaders(null)).toEqual({});
      expect(buildAuthHeaders(null, { authenticator: true })).toEqual({
        'X-Authenticator': 'stored-auth',
      });
      const viaMethod = { auth: { getAuthenticator: () => ' feishu ' } } as any;
      expect(buildAuthHeaders(viaMethod, { authenticator: true })).toEqual({
        'X-Authenticator': 'feishu',
      });
      const viaProp = { auth: { authenticator: ' sso ' } } as any;
      expect(buildAuthHeaders(viaProp, { authenticator: true })).toEqual({
        'X-Authenticator': 'sso',
      });
    });

    it('preserves client-and-storage vs storage-only role switching semantics', () => {
      window.localStorage.setItem('NOCOBASE_ROLE', 'member');
      const client = { auth: { getRole: () => ' admin ' } } as any;
      expect(buildAuthHeaders(client)).toEqual({});
      expect(buildAuthHeaders(client, { role: 'client-and-storage' })).toEqual({
        'X-Role': 'admin',
      });
      expect(buildAuthHeaders(client, { role: 'storage' })).toEqual({
        'X-Role': 'member',
      });
      expect(buildAuthHeaders(null, { role: 'client-and-storage' })).toEqual({
        'X-Role': 'member',
      });
    });

    it('attaches X-Locale only when locale option is enabled and survives throwing auth getters', () => {
      window.localStorage.setItem('NOCOBASE_TOKEN', 'fallback-tok');
      window.localStorage.setItem('NOCOBASE_LOCALE', 'zh-CN');
      const throwingClient = {
        auth: {
          getToken: () => {
            throw new Error('boom');
          },
        },
      } as any;
      expect(buildAuthHeaders(throwingClient, { locale: true })).toEqual({
        Authorization: 'Bearer fallback-tok',
        'X-Locale': 'zh-CN',
      });
    });
  });

  describe('extractApiError', () => {
    it('follows nested > top-level > errors[0] > fallback precedence', () => {
      expect(
        extractApiError(
          400,
          {
            code: 'TOP',
            message: 'top msg',
            error: { code: 'NESTED', message: 'nested msg', details: { field: 'a' } },
          },
          'fallback',
          'DEMO_HTTP',
        ),
      ).toEqual({ code: 'NESTED', message: 'nested msg', details: { field: 'a' } });

      expect(
        extractApiError(
          422,
          { errors: [{ code: 'NB_ERR', message: 'nb msg' }] },
          'fallback',
          'DEMO_HTTP',
        ),
      ).toEqual({ code: 'NB_ERR', message: 'nb msg', details: undefined });

      expect(extractApiError(503, null, 'service down', 'DEMO_HTTP')).toEqual({
        code: 'DEMO_HTTP_503',
        message: 'service down',
        details: undefined,
      });
    });

    it('extracts extra details only when extractExtraDetails is enabled', () => {
      const payload = { code: 'CONFLICT', message: 'stale', lockVersion: 3, current: 4 };
      expect(extractApiError(409, payload, 'fallback', 'DEMO_HTTP')).toEqual({
        code: 'CONFLICT',
        message: 'stale',
        details: undefined,
      });
      expect(
        extractApiError(409, payload, 'fallback', 'DEMO_HTTP', { extractExtraDetails: true }),
      ).toEqual({
        code: 'CONFLICT',
        message: 'stale',
        details: { lockVersion: 3, current: 4 },
      });
    });
  });

  describe('createWorkbenchActionRequester', () => {
    class DummyError extends Error {
      constructor(
        public readonly status: number,
        public readonly code: string,
        message: string,
        public readonly details?: Record<string, unknown>,
      ) {
        super(message);
      }
    }

    it('uses host client.request when available, unwraps data, and preserves cancellations', async () => {
      const requestMock = vi.fn().mockResolvedValueOnce({ data: { data: { ok: true } } });
      const requester = createWorkbenchActionRequester({
        getClient: () => ({ request: requestMock } as any),
        codePrefix: 'UNIT_HTTP',
        fallbackMessagePrefix: 'UNIT 请求失败',
        createError: (s, c, m, d) => new DummyError(s, c, m, d),
      });

      const res = await requester<{ ok: boolean }>({
        action: 'ping',
        method: 'POST',
        params: { a: 1 },
        data: { b: 2 },
      });
      expect(res).toEqual({ ok: true });
      expect(requestMock).toHaveBeenCalledWith({
        url: 'plmWorkbench:ping',
        method: 'post',
        params: { a: 1 },
        data: { b: 2 },
      });

      const abortErr = Object.assign(new Error('canceled'), { code: 'ERR_CANCELED' });
      requestMock.mockRejectedValueOnce(abortErr);
      await expect(requester({ action: 'ping' })).rejects.toBe(abortErr);

      requestMock.mockRejectedValueOnce({
        response: { status: 403, data: { error: { code: 'FORBIDDEN', message: '无权限' } } },
      });
      await expect(requester({ action: 'ping' })).rejects.toMatchObject({
        status: 403,
        code: 'FORBIDDEN',
        message: '无权限',
      });
    });

    it('falls back to fetch with filtered query params, auth headers, and error wrapping', async () => {
      window.localStorage.setItem('NOCOBASE_TOKEN', 'tok-1');
      window.localStorage.setItem('NOCOBASE_AUTH', 'auth-1');

      const fetchMock = vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: { rows: [1] } }),
      });
      vi.stubGlobal('fetch', fetchMock);

      const requester = createWorkbenchActionRequester({
        getClient: () => null,
        codePrefix: 'UNIT_HTTP',
        fallbackMessagePrefix: 'UNIT 请求失败',
        createError: (s, c, m, d) => new DummyError(s, c, m, d),
      });

      const data = await requester<{ rows: number[] }>({
        action: 'list',
        method: 'POST',
        params: { q: 'abc', empty: '', nil: null, undef: undefined },
        data: { page: 1 },
      });
      expect(data).toEqual({ rows: [1] });
      expect(fetchMock).toHaveBeenCalledWith('/api/plmWorkbench:list?q=abc', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json',
          Authorization: 'Bearer tok-1',
          'X-Authenticator': 'auth-1',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ page: 1 }),
      });

      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => {
          throw new Error('invalid json');
        },
      });
      await expect(requester({ action: 'list' })).rejects.toMatchObject({
        status: 500,
        code: 'UNIT_HTTP_500',
        message: 'UNIT 请求失败 (500)',
      });
    });
  });
});
