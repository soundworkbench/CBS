import { AsyncLocalStorage } from 'node:async_hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CategoryReport } from '../src/shared/workbench-registration';
import { type DatabaseRow, InsightsData, searchCollections } from '../src/server/workbench-data';
import { workbenchRegistration } from '../src/server/workbench-registration';

const categories = searchCollections.map(c => c.menu);
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

function fixture(postgres = true) {
  const data = new InsightsData({
    getCollection: () => { throw new Error('unexpected table lookup'); },
    sequelize: {
      getDialect: () => postgres ? 'postgres' : 'sqlite', literal: String, escape: String,
      transaction: async () => { throw new Error('unexpected database call'); },
    },
  });
  const search = workbenchRegistration(data).searchAdapter!;
  function launch(ms: number) {
    const events: CategoryReport[] = [];
    const starts: string[] = [];
    const ctrl = new AbortController();
    const hits = search('声学', ctrl.signal, {
      signal: ctrl.signal, limit: 20, deadlineAtMs: Date.now() + ms,
      reportCategory: e => { events.push(e); }, reportCategoryStart: c => { starts.push(c); },
    });
    return { hits, events, starts, ctrl };
  }
  return { data, launch };
}

function clock() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(new DOMException('deadline', 'TimeoutError')), ms);
    return ctrl.signal;
  });
}

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('bounded category scheduling', () => {
  it.each([
    ['fourth', [180, 25, 20, 290, 10]],
    ['reversed scans', [290, 25, 20, 180, 10]],
    ['near capacity', [180, 10, 30, 320, 5]],
    ['low cost', [18, 3, 2, 29, 1]],
  ] as const)('finishes all four requests with balanced permits: %s', async (_label, costs) => {
    clock();
    const { data, launch } = fixture();
    let active = 0;
    let peak = 0;
    vi.spyOn(data, 'searchRows').mockImplementation(async name => {
      peak = Math.max(peak, ++active);
      const collection = searchCollections.find(c => c.name === name)!;
      await pause(costs[categories.indexOf(collection.menu)]);
      active--;
      return [{
        id: 1, section: collection.menu === 'markets' ? 'industries' : collection.menu, source_id: 'item-1',
        payload_json: { [collection.label]: collection.menu === 'companies' ? '声学设备公司' : '声学设备' },
      }];
    });
    const jobs = Array.from({ length: 4 }, () => launch(1200));
    await vi.advanceTimersByTimeAsync(1300);
    for (const job of jobs) {
      const rows = await job.hits;
      expect(rows.map(row => row.id)).toEqual(searchCollections.map(c => c.name + ':1'));
      expect(job.events.map(e => e.status)).toEqual(Array(5).fill('ok'));
      expect(job.starts.slice().sort()).toEqual(categories.slice().sort());
    }
    expect(peak).toBe(2);
    expect(active).toBe(0);
  });

  it.each([
    ['tender', [45, 78, 7, 55, 10], 130],
    ['company', [55, 15, 68, 55, 10], 130],
    ['slower company', [60, 5, 55, 75, 10], 130],
    ['slower tender', [65, 60, 8, 70, 10], 130],
    ['below', [5, 5, 5, 38, 3], 39],
    ['at', [5, 5, 5, 38, 3], 40],
    ['before', [12, 8, 7, 128, 6], 129],
    ['after', [12, 8, 7, 129, 6], 130],
    ['tight', [4, 4, 4, 4, 4], 202],
    ['regular', [4, 4, 4, 4, 4], 203],
  ] as const)('uses the available time for each category: %s', async (_label, costs, budget) => {
    clock();
    const { data, launch } = fixture();
    vi.spyOn(data, 'searchRows').mockImplementation(async name => {
      await pause(costs[searchCollections.findIndex(c => c.name === name)]);
      return [];
    });
    const job = launch(budget);
    await vi.advanceTimersByTimeAsync(budget + 50);
    await job.hits;
    expect(job.starts.slice(0, 2)).toEqual(['news', 'products']);
    expect(job.events.map(e => e.status)).toEqual(Array(5).fill('ok'));
  });

  it.each([30, 200])('admits a queued short deadline before a %i ms older market lookup', async marketCost => {
    clock();
    const { data, launch } = fixture();
    const request = new AsyncLocalStorage<string>();
    vi.spyOn(data, 'searchRows').mockImplementation(async name => {
      const i = searchCollections.findIndex(c => c.name === name);
      const costs = request.getStore() === 'new' ? [30, 10, 10, 30, 10] : [45, 30, 30, 45, marketCost];
      await pause(costs[i]);
      return [];
    });
    const first = request.run('old', () => launch(1200));
    await vi.advanceTimersByTimeAsync(1);
    const second = request.run('new', () => launch(130));
    await vi.advanceTimersByTimeAsync(400);
    await Promise.all([first.hits, second.hits]);
    for (const job of [first, second]) expect(job.events.map(e => e.status)).toEqual(Array(5).fill('ok'));
  });

  it('does not put every other long scan ahead of an older request’s short reads', async () => {
    clock();
    const { data, launch } = fixture();
    let active = 0, peak = 0;
    vi.spyOn(data, 'searchRows').mockImplementation(async name => {
      peak = Math.max(peak, ++active);
      await pause(name === 'ins_news_items' || name === 'ins_products' ? 65 : 8);
      active--;
      return [];
    });
    const first = launch(280);
    const others = Array.from({ length: 3 }, () => launch(1100));
    await vi.advanceTimersByTimeAsync(1200);
    for (const job of [first, ...others]) {
      await job.hits;
      expect(job.starts.slice().sort()).toEqual(categories.slice().sort());
      expect(job.events.map(e => e.status)).toEqual(Array(5).fill('ok'));
    }
    expect(peak).toBe(2);
    expect(active).toBe(0);
  });

  it.each([
    [30, 130, 130, 3, 2],
    [35, 130, 130, 2, 0],
    [37, 130, 130, 3, 1],
    [1, 130, 188, 1, 0],
    [1, 130, 189, 3, 2],
    [1, 130, 190, 2, 2],
    [1, 190, 130, 2, 0],
    [1, 143, 129, 2, 0],
  ])('leaves time for both tails at offset %i and budgets %i / %i with setup %i and release %i',
    async (lag, firstMs, nextMs, prep, post) => {
      clock();
      const { data, launch } = fixture();
      const reads = new AsyncLocalStorage<number>();
      const sql = [new Set<string>(), new Set<string>()];
      let busy = 0;
      vi.spyOn(data, 'searchRows').mockImplementation(async (name, _fields, _term, _size, _offset, _signal, end) => {
        expect(++busy).toBeLessThanOrEqual(2);
        await pause(prep);
        if (end! - performance.now() < 12) throw new DOMException('deadline', 'TimeoutError');
        sql[reads.getStore()!].add(name);
        await pause([35, 4, 4, 79, 3][searchCollections.findIndex(c => c.name === name)]);
        if (post) await pause(post);
        busy--;
        return [];
      });
      const first = reads.run(0, () => launch(firstMs));
      await vi.advanceTimersByTimeAsync(lag);
      const next = reads.run(1, () => launch(nextMs));
      await vi.advanceTimersByTimeAsync(250);
      for (const job of [first, next]) {
        await job.hits;
        expect(job.events.map(e => e.status)).toEqual(Array(5).fill('ok'));
        expect(job.starts.slice().sort()).toEqual(categories.slice().sort());
      }
      expect(sql.map(s => s.size)).toEqual([5, 5]);
      expect(busy).toBe(0);
    });

  it.each([129, 130, 131, 135, 140])('protects the first tail with %i ms against a fixed later deadline', async firstMs => {
    clock();
    const { data, launch } = fixture();
    vi.spyOn(data, 'searchRows').mockImplementation(async name => {
      await pause([40, 6, 6, 85, 5][searchCollections.findIndex(c => c.name === name)]);
      return [];
    });
    const first = launch(firstMs);
    await vi.advanceTimersByTimeAsync(1);
    const second = launch(189);
    await vi.advanceTimersByTimeAsync(200);
    for (const job of [first, second]) {
      await job.hits;
      expect(job.events.map(e => e.status)).toEqual(Array(5).fill('ok'));
    }
  });

  it.each([0, 1, 2, 3])('overlaps a slow company read with the remaining scan after setup %i', async prep => {
    clock();
    const { data, launch } = fixture();
    vi.spyOn(data, 'searchRows').mockImplementation(async name => {
      await pause(prep + [85, 5, 30, 100, 10][searchCollections.findIndex(c => c.name === name)]);
      return [];
    });
    const job = launch(130);
    await vi.advanceTimersByTimeAsync(180);
    await job.hits;
    expect(job.events.map(e => e.status)).toEqual(Array(5).fill('ok'));
  });

  it.each([0, 2, 3])('finishes alternating scan costs without dropping the fourth read, setup %i', async prep => {
    clock();
    const { data, launch } = fixture();
    const position = new AsyncLocalStorage<number>();
    vi.spyOn(data, 'searchRows').mockImplementation(async name => {
      const costs = position.getStore()! % 2 ? [290, 25, 20, 180, 10] : [180, 25, 20, 290, 10];
      await pause(prep + costs[searchCollections.findIndex(c => c.name === name)]);
      return [];
    });
    const jobs = Array.from({ length: 4 }, (_, i) => position.run(i, () => launch(1200)));
    await vi.advanceTimersByTimeAsync(1300);
    for (const job of jobs) {
      await job.hits;
      expect(job.events.map(e => e.status)).toEqual(Array(5).fill('ok'));
    }
  });

  it('fits all five reads before the minimum PG timeout would reject a late lease', async () => {
    clock();
    const { data, launch } = fixture();
    const fetched: string[] = [];
    vi.spyOn(data, 'searchRows').mockImplementation(async (name, _fields, _term, _size, _offset, _signal, end) => {
      await pause(2);
      if (end! - performance.now() < 12) throw new DOMException('deadline', 'TimeoutError');
      fetched.push(name);
      const i = searchCollections.findIndex(c => c.name === name);
      await pause([88, 29, 15, 105, 4][i]);
      return [];
    });
    const job = launch(130);
    await vi.advanceTimersByTimeAsync(140);
    await job.hits;
    expect(job.events.map(e => e.category).sort()).toEqual(categories.slice().sort());
    expect(fetched.slice().sort()).toEqual(searchCollections.map(c => c.name).sort());
    expect(job.events.every(e => e.status === 'ok')).toBe(true);
  });

  it('keeps the five-way merge stable for all arrival positions and completion orders', async () => {
    clock();
    const { data, launch } = fixture();
    let cursor = 0;
    vi.spyOn(data, 'searchRows').mockImplementation(async name => {
      const i = searchCollections.findIndex(c => c.name === name);
      const { label, menu } = searchCollections[i];
      await pause((++cursor * 7 + i) % 11);
      return Array.from({ length: [6, 16, 0, 4, 2][i] }, (_, id): DatabaseRow => ({
        id, source_id: 'item-' + id, section: menu === 'markets' ? 'applications' : menu,
        payload_json: { [label]: '声学设备' + id }, search_has_more: true,
      }));
    });
    const jobs = [130, 1100, 130, 1100].map(ms => launch(ms));
    await vi.advanceTimersByTimeAsync(1100);
    const rows = await Promise.all(jobs.map(j => j.hits));
    expect(rows[0]).toHaveLength(20);
    for (const [i, job] of jobs.entries()) {
      expect(rows[i]).toEqual(rows[0]);
      expect(searchCollections.map(c => rows[i].filter(h => h.id.startsWith(c.name + ':')).length))
        .toEqual([6, 8, 0, 4, 2]);
      expect(job.events.map(e => e.category).sort()).toEqual(categories.slice().sort());
      expect(job.events.find(e => e.category === 'tenders')).toMatchObject({
        status: 'partial', reason: 'scan_limit', truncated: true, count: 16,
      });
    }
  });

  it('distinguishes a timeout from a complete twenty-item merge and ignores late rows', async () => {
    clock();
    const { data, launch } = fixture();
    vi.spyOn(data, 'searchRows').mockImplementation(async name => {
      const i = searchCollections.findIndex(c => c.name === name);
      const { label, menu } = searchCollections[i];
      await pause(menu === 'markets' ? 155 : 4);
      return Array.from({ length: [6, 14, 0, 4, 2][i] }, (_, id): DatabaseRow => ({
        id, source_id: 'item-' + id, section: menu === 'markets' ? 'applications' : menu,
        payload_json: { [label]: '声学设备' + id },
      }));
    });
    const job = launch(130);
    await vi.advanceTimersByTimeAsync(131);
    const rows = await job.hits;
    const snapshot = JSON.stringify([rows, job.events]);
    expect(rows).toHaveLength(20);
    expect(rows.filter(h => h.id.startsWith('ins_tenders:'))).toHaveLength(10);
    expect(job.events.find(e => e.category === 'markets')).toMatchObject({
      status: 'timeout', reason: 'deadline', truncated: true, count: 0,
    });
    await vi.advanceTimersByTimeAsync(40);
    expect(snapshot).toEqual(JSON.stringify([rows, job.events]));
  });

  it('retains verified rows and marks a timed-out second page partial', async () => {
    clock();
    const { data, launch } = fixture(false);
    vi.spyOn(data, 'searchRows').mockImplementation(async (name, _fields, _term, size, offset) => {
      if (name !== 'ins_news_items') return [];
      if (offset) await pause(160);
      return Array(size).fill({
        id: offset, source_id: 'item-' + offset, section: 'news', payload_json: { title: '声学设备' },
      });
    });
    const job = launch(130);
    await vi.advanceTimersByTimeAsync(140);
    const rows = await job.hits;
    expect(rows).toHaveLength(1);
    expect(job.events.find(e => e.category === 'news')).toMatchObject({
      status: 'partial', reason: 'deadline', count: 1, truncated: true,
    });
    await vi.advanceTimersByTimeAsync(40);
    expect(rows).toHaveLength(1);
    expect(job.events).toHaveLength(5);
  });

  it('removes all queued callbacks on cancellation, retaining permits until cleanup', async () => {
    clock();
    const { data, launch } = fixture();
    const read = vi.spyOn(data, 'searchRows').mockImplementation(async () => { await pause(55); return []; });
    const first = launch(1100);
    const queued = launch(1100);
    await vi.advanceTimersByTimeAsync(10);
    const checks = [first, queued].map(job => expect(job.hits).rejects.toMatchObject({ name: 'AbortError' }));
    queued.ctrl.abort();
    first.ctrl.abort();
    await Promise.all(checks);
    const next = launch(1100);
    await vi.advanceTimersByTimeAsync(44);
    expect(next.starts).toEqual([]);
    expect(queued.starts).toEqual([]);
    expect(queued.events.map(e => e.reason)).toEqual(Array(5).fill('client_abort'));
    await vi.advanceTimersByTimeAsync(250);
    expect(await next.hits).toEqual([]);
    expect(next.starts.slice().sort()).toEqual(categories.slice().sort());
    expect(read).toHaveBeenCalledTimes(7);
  });
});
