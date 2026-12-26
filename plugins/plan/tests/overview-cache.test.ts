import { expect, it, vi } from 'vitest';
import { createOverviewCache } from '../src/server/workbench/overview';

it('shares pending reads, expires at 30 seconds and isolates databases', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(0);
  try {
    const query = vi.fn(async () => []);
    const cache = createOverviewCache(query);
    const first = cache.read();
    expect(cache.read()).toBe(first);
    await first;
    now.mockReturnValue(29_999);
    expect(cache.read()).toBe(first);
    expect(query).toHaveBeenCalledTimes(1);
    now.mockReturnValue(30_000);
    await cache.read();
    expect(query).toHaveBeenCalledTimes(2);
    await createOverviewCache(query).read();
    expect(query).toHaveBeenCalledTimes(3);
  } finally { now.mockRestore(); }
});

it('does not retain failures or reinstate a pending read after invalidation', async () => {
  let finish!: (value: never[]) => void;
  const pending = new Promise<never[]>(resolve => { finish = resolve; });
  const query = vi.fn(async () => []).mockRejectedValueOnce(new Error('unavailable')).mockReturnValueOnce(pending);
  const cache = createOverviewCache(query);
  await expect(cache.read()).rejects.toThrow('unavailable');
  const old = cache.read();
  cache.invalidate();
  const fresh = cache.read();
  await fresh;
  finish([]);
  await old;
  expect(cache.read()).toBe(fresh);
  expect(query).toHaveBeenCalledTimes(3);
});
