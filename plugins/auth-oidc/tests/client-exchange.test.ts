import type { APIClient } from '@nocobase/client';
import { afterEach, expect, it, vi } from 'vitest';
import { completeOidcExchangeOnce, resetClientExchangeState } from '../src/client/exchange';

function exchange(token: string | undefined, removeItem: (key: string) => void, setRole = vi.fn<(role: string) => void>()) {
  const setToken = vi.fn();
  const replaceState = vi.fn();
  vi.stubGlobal('window', {
    location: { pathname: '/workbench', search: '?oidc_complete=1' },
    history: { replaceState },
    localStorage: { removeItem },
  });
  const request = vi.fn(async () => ({ data: { data: { token } } }));
  return { api: { auth: { setToken, setRole }, request } as unknown as APIClient, request, setToken, setRole, replaceState };
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetClientExchangeState();
});

it('removes only the stale role when a fresh token is saved', async () => {
  const storage = new Map([['NOCOBASE_ROLE', 'member'], ['theme', 'dark']]);
  const removeItem = vi.fn((key: string) => { storage.delete(key); });
  const { api, request, setToken, setRole, replaceState } = exchange('fixture-token', removeItem);
  const [first, second] = await Promise.all([completeOidcExchangeOnce(api), completeOidcExchangeOnce(api)]);
  expect(first).toEqual(second);
  expect(first).toMatchObject({ ok: true, token: 'fixture-token', targetPath: '/workbench' });
  expect(request).toHaveBeenCalledOnce();
  expect(setToken).toHaveBeenCalledExactlyOnceWith('fixture-token');
  expect(setRole).toHaveBeenCalledExactlyOnceWith('');
  expect(setRole).toHaveBeenCalledBefore(setToken);
  expect(removeItem).toHaveBeenCalledExactlyOnceWith('NOCOBASE_ROLE');
  expect(removeItem).toHaveBeenCalledBefore(setToken);
  expect(storage).toEqual(new Map([['theme', 'dark']]));
  expect(replaceState).toHaveBeenCalledWith(null, '', '/workbench');
});

it('completes the exchange when the browser denies storage access', async () => {
  const denied = () => { throw new Error('Storage access denied'); };
  const { api, setToken, replaceState } = exchange('fixture-token', denied, vi.fn(denied));
  await expect(completeOidcExchangeOnce(api)).resolves.toMatchObject({ ok: true });
  expect(setToken).toHaveBeenCalledExactlyOnceWith('fixture-token');
  expect(replaceState).toHaveBeenCalledWith(null, '', '/workbench');
});

it('keeps the cached role when the exchange returns no token', async () => {
  const removeItem = vi.fn();
  const { api, setToken, setRole } = exchange(undefined, removeItem);
  await expect(completeOidcExchangeOnce(api)).resolves.toMatchObject({ ok: false });
  expect(setToken).not.toHaveBeenCalled();
  expect(setRole).not.toHaveBeenCalled();
  expect(removeItem).not.toHaveBeenCalled();
});
