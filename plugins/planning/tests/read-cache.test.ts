import { withProductCounts } from '../src/server/workbench/landscape';
import { resolveArchitecture, type ArchNode, type NodeKind } from '../src/shared/legacy/architecture-version';
import { expect, it, vi } from 'vitest';
import { unavailableReferences } from '../src/server/ontology';
import { createReadCache } from '../src/server/workbench/read-cache';
import { createWorkbenchActions } from '../src/server/workbench/routes';

it('coalesces CBB reads after membership checks and separates users, roles, bindings and TTL', async () => {
  const coreCbb = vi.fn(async () => ({ available: true, items: [] }));
  const roles = vi.fn(async () => ['planning_reader', 'planning_editor']);
  const actions = createWorkbenchActions({
    query: async () => [], transaction: async () => { throw new Error('unexpected write'); },
  }, { ...unavailableReferences, coreCbb }, roles);
  async function read(id = 1, currentRole = 'planning_reader', unionId = 'one') {
    const ctx = {
      state: { currentUser: { id, unionId }, currentRole },
      request: { method: 'GET' }, body: undefined as unknown, set() {},
      throw(status: number): never { throw new Error(String(status)); },
    };
    await actions.cbb(ctx, async () => {});
    return ctx.body;
  }
  const now = vi.spyOn(Date, 'now').mockReturnValue(0);
  try {
    await Promise.all([read(), read()]);
    now.mockReturnValue(29_999);
    await read();
    expect(coreCbb).toHaveBeenCalledTimes(1);
    expect(roles).toHaveBeenCalledTimes(3);
    await read(2);
    await read(1, 'planning_editor');
    await read(1, 'planning_reader', 'two');
    expect(coreCbb).toHaveBeenCalledTimes(4);
    now.mockReturnValue(30_000);
    await read();
    expect(coreCbb).toHaveBeenCalledTimes(5);
    roles.mockResolvedValueOnce([]);
    await expect(read()).rejects.toThrow('403');
    expect(coreCbb).toHaveBeenCalledTimes(5);
  } finally { now.mockRestore(); }
});

it('bounds retained projections and isolates late failures from replacements', async () => {
  const cache = createReadCache<number>(2);
  const load = vi.fn(async () => 1);
  await cache.read('a', load);
  await cache.read('b', load);
  await cache.read('c', load);
  await cache.read('a', load);
  expect(load).toHaveBeenCalledTimes(4);
  let reject!: (reason: Error) => void;
  const old = cache.read('pending', () => new Promise((_, fail) => { reject = fail; }));
  cache.invalidate();
  const fresh = cache.read('pending', load);
  reject(new Error('stale'));
  await expect(old).rejects.toThrow('stale');
  expect(cache.read('pending', load)).toBe(fresh);
});

it('deduplicates system coverage across baseline platforms and core technologies without fabricating unknown counts', () => {
  const node = (kind: NodeKind, id: string, links: string[] = []): ArchNode =>
    ({ kind, id, name: id, status: '', note: '', parent: null, platforms: [], links });
  const baseline = [
    node('system', 'S', ['tech_platform:P', 'core_tech:C']),
    node('tech_platform', 'P'), node('core_tech', 'C'), node('core_tech', 'Z'),
  ];
  const tree = withProductCounts({
    domains: [{ id: 'D', name: '领域', technologies: [
      { id: 'T', name: '技术', statuses: [], subtechnologies: [{ id: 'C', name: '算法' }] },
      { id: 'Z', name: '未使用', statuses: [], subtechnologies: [] },
      { id: 'X', name: '未映射', statuses: [], subtechnologies: [] },
    ] }],
    platforms: [{ id: 'P', name: '平台', technologies: ['技术'] }],
  }, [{ view: 'line1', architecture: { baseline, owner: resolveArchitecture(baseline, []), revision: 1 } }]);
  expect(tree.domains[0].productCount).toBe(1);
  expect(tree.domains[0].technologies.map(item => item.productCount)).toEqual([1, 0, undefined]);
  expect(tree.domains[0].technologies[0].subtechnologies[0].productCount).toBe(1);
});

it('keeps warm CBB action latency under 20 ms with synthetic membership and 30 serialized items', async () => {
  const items = Array.from({ length: 30 }, (_, i) => ({
    id: String(i), name: '合成部件' + i, category: '测试', grade: 'A', sap: null, finished: i, boms: i,
  }));
  const coreCbb = vi.fn(async () => ({ available: true, items }));
  const actions = createWorkbenchActions({
    query: async () => [], transaction: async () => { throw new Error('unexpected write'); },
  }, { ...unavailableReferences, coreCbb }, async () => ['planning_reader']);
  async function sample() {
    const start = performance.now();
    const ctx = {
      state: { currentUser: { id: 1 }, currentRole: 'planning_reader' },
      request: { method: 'GET' }, body: undefined as unknown, set() {},
      throw(status: number): never { throw new Error(String(status)); },
    };
    await actions.cbb(ctx, async () => {});
    JSON.stringify(ctx.body);
    return performance.now() - start;
  }
  await sample();
  const times = [];
  for (let i = 0; i < 100; i++) times.push(await sample());
  times.sort((a, b) => a - b);
  expect(coreCbb).toHaveBeenCalledTimes(1);
  console.info(`CBB action, 100 warm reads, synthetic roles, p95 ${times[94].toFixed(3)} ms`);
  expect(times[94]).toBeLessThan(20);
});
