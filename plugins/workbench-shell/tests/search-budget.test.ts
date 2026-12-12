import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  adapterResults, searchTables, withTimeout, type SearchDatabase,
} from '../src/server/data';
import type { WorkbenchRegistration } from '../src/shared/registration';

const domain = (id: string, searchAdapter?: WorkbenchRegistration['searchAdapter']): WorkbenchRegistration => ({
  id, shortName: id, group: 'core-process', basePath: '/' + id, legacyPaths: [], menus: [], searchAdapter,
});

afterEach(() => vi.useRealTimers());

describe('shell search budgets', () => {
  it('times out a slow adapter while preserving a fast adapter result', async () => {
    const slow = domain('slow', () => new Promise(() => undefined));
    const fast = domain('fast', async () => [{ id: 'fast', label: 'Fast', path: '/fast/result' }]);
    const started = Date.now();
    const results = await adapterResults([slow, fast], 'query', { timeoutMs: 40, concurrency: 2 });
    expect(Date.now() - started).toBeLessThan(300);
    expect(results).toEqual([{ id: 'fast', label: 'Fast', path: '/fast/result' }]);
  });

  it('bounds table query concurrency and isolates a timing-out source', async () => {
    let active = 0;
    let maximum = 0;
    const query = vi.fn(async (sql: string) => {
      active++;
      maximum = Math.max(maximum, active);
      try {
        if (sql.includes('ont_product_models')) await new Promise((resolve) => setTimeout(resolve, 100));
        if (sql.includes('ont_entity_urn_crosswalk')) return [{ id: 'urn-1', label: 'Fast URN' }];
        return [];
      } finally {
        active--;
      }
    });
    const results = await searchTables(
      { sequelize: { query } },
      [domain('platform')], ['ontology_reader'], 'query', { timeoutMs: 30, concurrency: 2 },
    );
    expect(maximum).toBeLessThanOrEqual(2);
    expect(results).toEqual([{ id: 'urn:urn-1', label: 'Fast URN', path: '/platform/crosswalk?urn=Fast+URN' }]);
  });

  it('uses a read-only transaction statement timeout and clears timeout timers', async () => {
    vi.useFakeTimers();
    const transactionQuery = vi.fn(async (sql: string) => {
      if (sql.startsWith('SELECT')) return [{ id: 'model-1', entity_id: 'entity-1', label: 'Model 1' }];
      return [];
    });
    const sequelize = {
      query: vi.fn(),
      transaction: vi.fn(async function (this: unknown,
        callback: (tx: { query: typeof transactionQuery }) => Promise<unknown>,
      ) {
        expect(this).toBe(sequelize);
        return callback({ query: transactionQuery });
      }),
    };
    const db = { sequelize } as unknown as SearchDatabase;
    const results = await searchTables(db, [domain('platform')], ['ontology_reader'], 'model', { concurrency: 1 });
    expect(results).toHaveLength(2);
    expect(sequelize.transaction).toHaveBeenCalled();
    expect(transactionQuery.mock.calls.map(([sql]) => sql)).toContain('SET TRANSACTION READ ONLY');
    expect(transactionQuery.mock.calls.map(([sql]) => sql)).toContain('SET LOCAL statement_timeout = 800');
    expect(vi.getTimerCount()).toBe(0);
    await expect(withTimeout(Promise.resolve('ok'), 100)).resolves.toBe('ok');
    expect(vi.getTimerCount()).toBe(0);
  });
});
