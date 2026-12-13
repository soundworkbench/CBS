import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { expect, it, vi } from 'vitest';
import { createPlmCoreActions } from '../src/server/plugin-plm-actions';

vi.mock('@nocobase/database', () => ({ defineCollection: (definition: unknown) => definition }));

it('returns the scoped default BOM and picker headers while summary tables are blocked', async () => {
  let unblock!: () => void;
  const blocked = new Promise<void>((resolve) => { unblock = resolve; });
  const delayed = /rd_plm_(?:ecns|sap_jobs|cad_files)\b/;
  const header = {
    bom_key: 'QA-BOM', material: 'QA-ROOT', material_name: '核验装配', product_type: 'FERT',
    plant: '1000', bom_no: '01', bom_version_status: 'Active', item_count: 2,
  };
  const query = vi.fn(async (sql: string) => {
    if (delayed.test(sql)) await blocked;
    if (!sql.includes('rd_plm_bom_headers')) return [[]];
    return [sql.includes('COUNT(*)') ? [{ total: 21 }] : [header]];
  });
  const getCollection = vi.fn((name: string) => ({
    model: { findAll: async () => { if (delayed.test(name)) await blocked; return []; } },
  }));
  const db = { getCollection, sequelize: { getDialect: () => 'postgres', query } } as unknown as Database;
  const overview = createPlmCoreActions(db).plmOverview!;
  const all = { request: { query: {} } } as ActionContext;
  const scoped = { request: { query: { scope: 'bom' } } } as unknown as ActionContext;
  const pendingFull = overview(all, async () => {});
  try {
    expect(query.mock.calls.some(([sql]) => delayed.test(sql))).toBe(true);
    const start = query.mock.calls.length;
    const collectionStart = getCollection.mock.calls.length;
    await overview(scoped, async () => {});
    expect(scoped.body).toMatchObject({
      data: {
        defaultSapBom: { bomKey: 'QA-BOM', material: 'QA-ROOT', plant: '1000' },
        bomSummaries: [{ bomKey: 'QA-BOM', rowCount: 2 }],
        totalBomHeaders: 21,
      },
    });
    expect(all.body).toBeUndefined();
    expect(query.mock.calls.slice(start).every(([sql]) => sql.includes('rd_plm_bom_headers'))).toBe(true);
    expect(getCollection.mock.calls.slice(collectionStart)).toEqual([]);
  } finally {
    unblock();
    await pendingFull;
  }
  expect(all.body).toMatchObject({ data: { counters: { totalBomHeaders: 21 }, recentSapJobs: [] } });
});
