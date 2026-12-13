import { AsyncLocalStorage } from 'node:async_hooks';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { type DatabaseRow, InsightsData, searchCollections } from '../src/server/workbench-data';
import { registerInsightsWorkbench, type workbenchRegistration } from '../src/server/workbench-registration';

type Registration = ReturnType<typeof workbenchRegistration>;
type Adapter = NonNullable<Registration['searchAdapter']>;
type Request = [at: number, budget: number, costs: number[], cancelAt: number, setup: number];
type Pair = [Request, Request];

const cases = {
  x_5_7_2: [[0, 130, [102, 4, 8, 110, 3], 0, 2], [5, 106, [3, 3, 3, 3, 3], 0, 2]],
  x_5_12_0: [[0, 130, [102, 4, 8, 110, 3], 0, 2], [5, 111, [3, 3, 3, 3, 3], 0, 0]],
  flip_129Outer: [[0, 150, [44, 4, 4, 66, 5], 0, 2], [20, 129, [44, 4, 4, 66, 5], 0, 2]],
  flip_133Outer: [[0, 150, [44, 4, 4, 66, 5], 0, 2], [20, 133, [44, 4, 4, 66, 5], 0, 2]],
  opposite_38_92Outer: [[0, 150, [44, 4, 4, 66, 5], 0, 2], [20, 130, [38, 4, 4, 92, 5], 0, 2]],
  flip_130Outer: [[0, 150, [44, 4, 4, 66, 5], 0, 2], [20, 130, [44, 4, 4, 66, 5], 0, 2]],
  flip_131Outer: [[0, 150, [44, 4, 4, 66, 5], 0, 2], [20, 131, [44, 4, 4, 66, 5], 0, 2]],
  flip_132Outer: [[0, 150, [44, 4, 4, 66, 5], 0, 2], [20, 132, [44, 4, 4, 66, 5], 0, 2]],
  core_42_61_130_1Outer: [[0, 130, [42, 4, 4, 61, 3], 0, 2], [1, 130, [42, 4, 4, 61, 3], 0, 2]],
} satisfies Record<string, Pair>;

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const now = () => performance.now();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException('deadline', 'TimeoutError')), ms);
    return controller.signal;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function trace([at, budget, costs, cancelAt, setup]: Request) {
  const categories = searchCollections.map(() => ({
    borrows: [] as number[], reads: [] as number[], commits: [] as number[],
  }));
  return { deadline: at + budget, budget, costs, cancelAt, setup, categories, starts: [] as number[] };
}
type Trace = ReturnType<typeof trace>;

// Race the entire domain against the shell deadline. Even a tie discards all hits.
async function searchDomain(adapter: Adapter, request: Trace) {
  const controller = new AbortController();
  const { signal } = controller;
  const deadlineAtMs = Date.now() + request.budget;
  const expired = () => now() >= request.deadline || Date.now() >= deadlineAtMs;
  const timer = setTimeout(() => controller.abort('deadline'), request.budget);
  const cancel = request.cancelAt && setTimeout(() => controller.abort('client_abort'), request.cancelAt - now());
  const stopped = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  try {
    const hits = await Promise.race([stopped, adapter('测试', signal, {
      signal, deadlineAtMs, limit: 20,
      reportCategoryStart: () => { request.starts.push(now()); },
      reportCategory: () => {},
    })]);
    if (expired()) controller.abort('deadline');
    signal.throwIfAborted();
    return searchCollections.map(c => hits.filter(hit => hit.id.startsWith(c.name + ':')).length);
  } catch (error) {
    if (!signal.aborted) throw error;
    return searchCollections.map(() => 0);
  } finally {
    clearTimeout(timer);
    if (cancel) clearTimeout(cancel);
  }
}

async function runPair(pair: Pair) {
  const context = new AsyncLocalStorage<{ request: Trace; index: number }>();
  let active = 0;
  let peak = 0;
  const data = new InsightsData({
    getCollection: () => { throw new Error('unexpected collection lookup'); },
    sequelize: {
      getDialect: () => 'postgres', literal: String, escape: String,
      async transaction(work) {
        const { request, index } = context.getStore()!;
        const category = request.categories[index];
        category.borrows.push(now());
        peak = Math.max(peak, ++active);
        try {
          const rows = await work({ LOCK: { UPDATE: 'UPDATE' } });
          category.commits.push(now());
          return rows;
        } finally {
          active--;
        }
      },
      async query(sql) {
        const { setup } = context.getStore()!.request;
        if (setup && sql.startsWith('SET ')) await wait(setup);
      },
    },
  });
  // Preserve the real queue, transaction budget checks and category merge.
  const searchRows = data.searchRows.bind(data);
  data.searchRows = (...args) => {
    const { request } = context.getStore()!;
    const index = searchCollections.findIndex(c => c.name === args[0]);
    return context.run({ request, index }, () => searchRows(...args));
  };
  data.readLiveRows = async () => {
    const { request, index } = context.getStore()!;
    request.categories[index].reads.push(now());
    await wait(request.costs[index]);
    const { menu, label } = searchCollections[index];
    return Array.from({ length: [6, 16, 1, 4, 2][index] }, (_, n): DatabaseRow => ({
      id: n + 1, section: menu === 'markets' ? 'industries' : menu, source_id: 'item-' + (n + 1),
      payload_json: { [label]: menu === 'companies' ? '测试样本公司' : '测试样本' + n },
      search_has_more: true,
    }));
  };

  const manager = {};
  const unregister = registerInsightsWorkbench(manager, data);
  const key = Symbol.for('soundworkbench.shell.registries');
  const registries = Reflect.get(globalThis, key) as WeakMap<object, { getSnapshot(): readonly Registration[] }>;
  const adapter = registries.get(manager)!.getSnapshot()[0].searchAdapter!;
  try {
    const jobs = [];
    for (const spec of pair) {
      await vi.advanceTimersByTimeAsync(spec[0] - now());
      const request = trace(spec);
      jobs.push(context.run({ request, index: -1 }, async () => {
        const display = await searchDomain(adapter, request);
        return { ...request, display, returned: now() };
      }));
    }
    // Drain in-flight reads even if the shell has already returned.
    await vi.advanceTimersByTimeAsync(2000);
    const results = await Promise.all(jobs);
    expect(peak).toBe(2);
    expect(active).toBe(0);
    return results;
  } finally {
    unregister();
    context.disable();
  }
}

function expectComplete(result: Awaited<ReturnType<typeof runPair>>[number]) {
  const { categories, returned, deadline, display } = result;
  const reads = categories.map(c => c.reads.length);
  const commits = categories.map(c => c.commits.filter(time => time < deadline).length);
  const once = [1, 1, 1, 1, 1];
  expect({ reads, commits, display, beforeDeadline: returned < deadline }, JSON.stringify(result)).toEqual({
    reads: once, commits: once, display: [6, 7, 1, 4, 2], beforeDeadline: true,
  });
}

it.each(Object.entries(cases))('%s', async (name, pair) => {
  const [first, second] = await runPair(pair);
  expectComplete(first);
  if (name === 'x_5_7_2') {
    expect(second.starts).toHaveLength(5);
    expect(second.deadline - second.starts[0]).toBe(7);
    expect(second.categories.flatMap(c => c.borrows)).toEqual([]);
    expect(second.categories.flatMap(c => c.reads)).toEqual([]);
  } else if (name === 'x_5_12_0') {
    const tender = second.categories[searchCollections.findIndex(c => c.menu === 'tenders')];
    expect(tender.borrows).toEqual([second.deadline - 12]);
    expect(tender.reads).toEqual(tender.borrows);
    expect(tender.commits).toEqual([second.deadline - 9]);
  } else {
    expectComplete(second);
  }
});
