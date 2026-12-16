import { describe, expect, it } from 'vitest';
import { registerInsightsWorkbench } from '../src/server/workbench-registration';
import { InsightsData } from '../src/server/workbench-data';
import { FakeDatabase } from './native-host-fixture';
import type { WorkbenchRegistry } from '../src/shared/workbench-registry';

const registryKey = Symbol.for('soundworkbench.shell.registries');
const runtime = globalThis as typeof globalThis & { [registryKey]?: WeakMap<object, WorkbenchRegistry> };

describe('insights-first singleton registry load-order compatibility', () => {
  it('accepts dedupeKey, round, actionableByUserId and actor-scoped adapters when insights loads first', async () => {
    const resourceManager = {};
    const db = new FakeDatabase();
    const data = new InsightsData(db as never);

    // Insights loads FIRST and creates the shared singleton registry for this host.
    const unregisterInsights = registerInsightsWorkbench(resourceManager, data);
    const registry = runtime[registryKey]?.get(resourceManager);
    expect(registry).toBeDefined();

    // Another domain (e.g. planning / rd) registers later with Wave 1A dedupe fields + actor context.
    const unregisterOther = registry!.register({
      id: 'planning',
      shortName: '规划',
      displayTitle: '规划工作台',
      layoutMode: 'inset',
      group: 'strategy',
      basePath: '/planning',
      menus: [{ key: 'overview', label: '年度计划', path: '/planning' }],
      async pendingCountAdapter(actor) {
        return {
          count: 2,
          items: [
            {
              id: 'draft-review',
              label: '规划草稿待审核',
              path: '/planning/budget?status=review',
              count: 1,
              dedupeKey: 'planning:approval:draft:P1:r1',
              round: 1,
              ...(actor?.userId ? { actionableByUserId: actor.userId } : {}),
            },
            {
              id: 'draft-reverify',
              label: '规划草稿复核',
              path: '/planning/budget?status=review',
              count: 1,
              dedupeKey: 'planning:approval:draft:P1:r2',
              round: 2,
              ...(actor?.userId ? { actionableByUserId: actor.userId } : {}),
            },
          ],
        };
      },
      async searchAdapter(query, signal, ctx) {
        const timer = AbortSignal.timeout(500);
        const combined = signal ? AbortSignal.any([signal, timer]) : timer;
        expect(combined.aborted).toBe(false);
        const userId = ctx && 'userId' in ctx ? ctx.userId : 'anon';
        return [{ id: 'p-1', label: `${query}-${userId}`, path: '/planning' }];
      },
    });

    try {
      const snapshot = registry!.getSnapshot();
      const insightsEntry = snapshot.find((d) => d.id === 'insights')!;
      const planningEntry = snapshot.find((d) => d.id === 'planning')!;

      // Insights searchAdapter accepts (query, undefined, actor) and (query, AbortSignal, actor) cleanly.
      const actor = { userId: 'u-42', roles: ['rd_member'] };
      await expect(insightsEntry.searchAdapter!('声学', undefined, actor)).resolves.toEqual([]);
      const controller = new AbortController();
      await expect(insightsEntry.searchAdapter!('声学', controller.signal, actor)).resolves.toEqual([]);

      // Insights-created registry preserves dedupeKey / round / actionableByUserId on pending items.
      const pending = await planningEntry.pendingCountAdapter!(actor);
      expect(pending).toEqual({
        count: 2,
        items: [
          expect.objectContaining({
            id: 'draft-review',
            dedupeKey: 'planning:approval:draft:P1:r1',
            round: 1,
            actionableByUserId: 'u-42',
          }),
          expect.objectContaining({
            id: 'draft-reverify',
            dedupeKey: 'planning:approval:draft:P1:r2',
            round: 2,
            actionableByUserId: 'u-42',
          }),
        ],
      });

      // Zero-arg legacy pending call still works.
      await expect(planningEntry.pendingCountAdapter!()).resolves.toMatchObject({ count: 2 });

      // Search adapter receives signal in arg 2 and actor in arg 3.
      await expect(planningEntry.searchAdapter!('预算', controller.signal, actor)).resolves.toEqual([
        { id: 'p-1', label: '预算-u-42', path: '/planning' },
      ]);
    } finally {
      unregisterOther();
      unregisterInsights();
    }
  });
});
