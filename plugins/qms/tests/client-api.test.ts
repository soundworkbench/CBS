import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchQmsAccess, fetchQmsSystemBlueprint, updateQmsNcr } from '../src/client/api';

describe('QMS host HTTP compatibility', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads the current host session on each request without forwarding a stored role', async () => {
    const storage = new Map([
      ['NOCOBASE_TOKEN', 'test-session'],
      ['NOCOBASE_AUTH', 'basic'],
      ['NOCOBASE_ROLE', 'root'],
    ]);
    vi.stubGlobal('window', { localStorage: { getItem: (key: string) => storage.get(key) } });
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ item: { id: 1 } }))
      .mockResolvedValueOnce(Response.json({ userId: '2' }));
    vi.stubGlobal('fetch', fetch);

    const change = { id: 1, expectedVersion: 2, title: '更新记录' };
    await expect(updateQmsNcr(change)).resolves.toEqual({ item: { id: 1 } });
    const options = fetch.mock.calls[0][1];
    expect(options).toMatchObject({ method: 'POST', credentials: 'include', body: JSON.stringify(change) });
    const headers = new Headers(options?.headers);
    expect(headers.get('Authorization')).toBe('Bearer test-session');
    expect(headers.get('X-Authenticator')).toBe('basic');
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(headers.has('X-Role')).toBe(false);

    storage.delete('NOCOBASE_TOKEN');
    storage.set('NOCOBASE_AUTH', '  ');
    await fetchQmsAccess();
    expect(fetch.mock.calls[1][1]).toMatchObject({ credentials: 'include' });
    expect(fetch.mock.calls[1][1]?.headers).toEqual({ Accept: 'application/json' });
  });

  it('supports raw and wrapped responses with cookies when storage is blocked', async () => {
    vi.stubGlobal('window', { get localStorage() { throw new Error('storage disabled'); } });
    const blueprint = { html: '<main>质量工作台</main>' };
    const mixed = { ...blueprint, data: { html: 'nested' } };
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json(blueprint))
      .mockResolvedValueOnce(Response.json({ data: blueprint }))
      .mockResolvedValueOnce(Response.json(mixed)));
    await expect(fetchQmsSystemBlueprint()).resolves.toEqual(blueprint);
    await expect(fetchQmsSystemBlueprint()).resolves.toEqual(blueprint);
    await expect(fetchQmsSystemBlueprint()).resolves.toEqual(mixed);
  });

  it('preserves the HTTP status and error details for both host and QMS failures', async () => {
    const error = { code: 'FORBIDDEN', message: '当前账号无权执行该操作' };
    for (const body of [{ errors: [error, { message: 'secondary' }] }, { error }, error]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(body, { status: 403 })));
      await expect(fetchQmsAccess()).rejects.toMatchObject({ name: 'QmsClientApiError', status: 403, ...error });
    }
  });
});
