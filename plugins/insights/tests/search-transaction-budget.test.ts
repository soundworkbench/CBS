import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InsightsData, searchCollections } from '../src/server/workbench-data';
import { workbenchRegistration } from '../src/server/workbench-registration';
import type { CategoryReport } from '../src/shared/workbench-registration';

function fixture(dialect = 'postgres', setupMs = 0) {
  const pool = { size: 1, available: 1, maxSize: 1 };
  const borrow = vi.fn();
  const give = vi.fn();
  const data = new InsightsData({
    getCollection: () => { throw new Error('unexpected collection'); },
    sequelize: {
      getDialect: () => dialect, literal: String, escape: String, connectionManager: { pool },
      async transaction(work) {
        borrow();
        try { return await work({ LOCK: { UPDATE: 'UPDATE' } }); }
        finally { give(); }
      },
      async query(sql) {
        if (setupMs && sql.startsWith('SET ')) await new Promise(resolve => setTimeout(resolve, setupMs));
      },
    },
  });
  const read = vi.spyOn(data, 'readLiveRows').mockResolvedValue([]);
  const ctrl = new AbortController();
  const { name, fields } = searchCollections[0];
  const run = (ms: number) => data.searchRows(name, fields, '声学', 16, 0, ctrl.signal, performance.now() + ms);
  return { data, pool, ctrl, borrow, give, read, run };
}

describe('search transaction budget', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] }); });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it.each([7, 11, 11.99])('declines a PG lease with %s ms left', async ms => {
    const f = fixture();
    await expect(f.run(ms)).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(f.borrow).not.toHaveBeenCalled();
    expect(f.read).not.toHaveBeenCalled();
  });

  it('allows exactly twelve milliseconds with no assumed setup charge', async () => {
    const f = fixture();
    await expect(f.run(12)).resolves.toEqual([]);
    expect(f.read).toHaveBeenCalledOnce();
    expect(f.give).toHaveBeenCalledOnce();
  });

  it.each([true, false])('rechecks while waiting and before acquisition, released=%s', async released => {
    const f = fixture();
    f.pool.available = 0;
    const check = expect(f.run(14)).rejects.toMatchObject({ name: 'TimeoutError' });
    if (released) f.pool.available = 1;
    await vi.advanceTimersByTimeAsync(3);
    await check;
    expect(f.borrow).not.toHaveBeenCalled();
    expect(performance.now()).toBe(3);
  });

  it('retains the check after SET and waits for release', async () => {
    const f = fixture('postgres', 2);
    const check = expect(f.run(13)).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(2);
    await check;
    expect(f.borrow).toHaveBeenCalledOnce();
    expect(f.give).toHaveBeenCalledOnce();
    expect(f.read).not.toHaveBeenCalled();
  });

  it('honors cancellation before borrowing', async () => {
    const f = fixture();
    f.pool.available = 0;
    const check = expect(f.run(14)).rejects.toMatchObject({ name: 'AbortError' });
    f.ctrl.abort();
    await vi.advanceTimersByTimeAsync(3);
    await check;
    expect(f.borrow).not.toHaveBeenCalled();
  });

  it('does not impose the PG statement floor on other dialects', async () => {
    const f = fixture('sqlite');
    await expect(f.run(7)).resolves.toEqual([]);
    expect(f.read).toHaveBeenCalledOnce();
  });

  it('reports each admitted category and its timeout once, without claiming a lease', async () => {
    const f = fixture();
    const start: string[] = [];
    const end: CategoryReport[] = [];
    const signal = f.ctrl.signal;
    const adapter = workbenchRegistration(f.data).searchAdapter!;
    await expect(adapter('声学', signal, {
      signal, deadlineAtMs: Date.now() + 7, limit: 20,
      reportCategoryStart: category => { start.push(category); },
      reportCategory: event => { end.push(event); },
    })).resolves.toEqual([]);
    const categories = searchCollections.map(c => c.menu).sort();
    expect(start.sort()).toEqual(categories);
    expect(end.map(e => e.category).sort()).toEqual(categories);
    for (const event of end) expect(event).toMatchObject({ status: 'timeout', reason: 'deadline', truncated: true, count: 0 });
    expect(f.borrow).not.toHaveBeenCalled();
  });
});
