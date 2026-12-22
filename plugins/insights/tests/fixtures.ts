import type { EntitySection, SyncSection } from '../src/server/sync/contracts';
import type { Fetcher, MirrorRow, SyncStorage, SyncTransaction, Watermark } from '../src/server/sync/sync-engine';
import { SyncError } from '../src/server/sync/sync-engine';

export const NOW = '2026-12-10T12:00:00.000Z';
export const BEFORE = '2026-12-09T12:00:00.123456Z';
export const PROJECTION = '2026-12-10T09:00:00.654321Z';
export const NEXT_PROJECTION = '2026-12-10T10:00:00.012345Z';
export const TOKEN = ['fixture', 'service', 'value'].join('-');
export const ENV = {
  INSIGHTS_WORKBENCH_DATA_API_URL: 'https://data.example.invalid/api/data/v1',
  INSIGHTS_WORKBENCH_DATA_API_TOKEN: TOKEN,
};
export const NEWS = {
  id: 'news-1', title: '行业新进展', summary: null, category: 'industry',
  companies: [], sourceName: '公开资讯', url: null, siteUrl: '/articles/news-1', publishedAt: null,
};
export const TENDER = {
  id: 'local:123', region: 'domestic', title: '测试仪器采购', buyer: '示例采购中心',
  budget: 8000, currency: 'CNY', deadline: null, projectNo: null, status: null,
  requirement: null, winners: [], lots: [], applications: [], industries: [],
  publishedAt: null, sourceName: null, url: null, contacts: {},
};
export const PRODUCT = {
  id: 'product:1', model: 'TEST-L1', name: null, companyId: null, companyName: null, familyId: null,
  familyName: null, productLine: null, aliases: [], role: null, scope: null, statusVerifiedAt: null,
  status: 'unknown', launchedAt: null, officialUrl: null, imageUrl: null, specs: [], firstSeenAt: null,
};
export const TAXONOMY = {
  productLines: [{ id: 'L1', name: '仪器产品线', description: null, order: 0, status: '现行' }],
  productFamilies: [{
    id: 'FL1', name: '仪器分类', productLineId: 'L1', description: null, order: 0, status: '合并', mergedInto: 'FL2',
  }],
  segments: [{ id: 'SM-1', name: '示例细分市场', applicationId: 'A1', industryId: 'I1', status: null }],
  industries: [{ id: 'I1', name: '示例行业', parentId: null }],
  applications: [{ id: 'A1', name: '示例应用', parentId: null }],
  asOf: PROJECTION,
};

export function page(section: EntitySection, items: unknown[], nextCursor: string | null = null, asOf = PROJECTION) {
  return { section, items, nextCursor, asOf, dataLag: 'PT10M' };
}
export function respond(value: unknown, status = 200): Awaited<ReturnType<Fetcher>> {
  return { ok: status >= 200 && status < 300, status, json: async () => value };
}

function key(row: Pick<MirrorRow, 'section' | 'nodeType' | 'sourceId'>) {
  return JSON.stringify([row.section, row.nodeType, row.sourceId]);
}

export class MemoryStorage implements SyncStorage {
  rows = new Map<string, MirrorRow>();
  watermarks = new Map<SyncSection, Watermark>();
  failWrites = false;

  row(section: SyncSection, sourceId: string, nodeType = '') {
    return this.rows.get(key({ section, sourceId, nodeType }));
  }

  put(row: MirrorRow) {
    this.rows.set(key(row), row);
  }

  async readWatermark(section: SyncSection) {
    return this.watermarks.get(section) ?? null;
  }

  async transaction<T>(callback: (transaction: SyncTransaction) => Promise<T>) {
    const rows = new Map(this.rows);
    const watermarks = new Map(this.watermarks);
    const result = await callback({
      async *readRows(section, sourceIds) {
        yield [...rows.values()].filter(row => row.section === section && (sourceIds === null || sourceIds.includes(row.sourceId)));
      },
      writeRows: async (batch) => {
        if (this.failWrites) throw new Error(TOKEN);
        for (const row of batch) rows.set(key(row), row);
      },
      writeWatermark: async (section, previousRevision, watermark) => {
        if ((this.watermarks.get(section)?.revision ?? null) !== previousRevision) throw new SyncError('sync_stale_round');
        watermarks.set(section, watermark);
      },
    });
    this.rows = rows;
    this.watermarks = watermarks;
    return result;
  }
}
