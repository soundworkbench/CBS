import { landingReads, readParams } from '../shared/landing-reads';
import { companyCatalogAsOf } from './catalog';
import { listDigestsInput } from './digests';
import { marketCatalogAsOf } from './markets';
import { newsInput } from './reader';
import type { InsightsSyncScheduler } from './sync/scheduler';
import { listInput, type InsightsData } from './workbench-data';

const schemas = { list: listInput, listDigests: listDigestsInput, listNews: newsInput };
export type LandingAction = keyof typeof schemas;

// Normalize the same defaults as the action boundary, including numeric URL
// parameters. Only these finite queries can occupy cache slots.
const allowed = new Set<string>();
for (const reads of landingReads.values()) {
  for (const [action, params] of reads) {
    if (action === 'list' || action === 'listDigests' || action === 'listNews') {
      allowed.add(action + readParams(schemas[action].parse(params)));
    }
  }
}
for (const collection of ['ins_companies', 'ins_products', 'ins_tenders', 'ins_markets']) {
  allowed.add('list' + readParams(listInput.parse({ collection })));
  if (collection !== 'ins_markets') allowed.add('list' + readParams(listInput.parse({ collection, catalog: '1' })));
}

const ttl = 30_000;
const capacity = 128;
type Entry = { expires: number; value: Promise<unknown> };

export function createLandingCache(data: InsightsData, sync: InsightsSyncScheduler) {
  const entries = new Map<string, Entry>();
  let revision = sync.overviewRevision;
  return {
    clear() { entries.clear(); },
    read(action: LandingAction, input: object, owner: string, admin: boolean, load: () => Promise<unknown>) {
      if (revision !== sync.overviewRevision || sync.busy) {
        entries.clear();
        revision = sync.overviewRevision;
      }
      if (sync.busy) return load();
      const query = action + readParams(input);
      if (!allowed.has(query)) return load();
      const key = JSON.stringify([owner, admin, query]);
      const now = Date.now();
      const hit = entries.get(key);
      if (hit && hit.expires > now) return hit.value;

      entries.delete(key);
      if (entries.size >= capacity) entries.delete(entries.keys().next().value!);
      const value = load();
      // A page assembled from an existing projection must not renew its TTL.
      const asOf = 'catalog' in input && 'collection' in input && input.collection === 'ins_companies'
        ? companyCatalogAsOf(data)
        : 'report' in input && (input.report === 'market_catalog' || input.report === 'market_trends')
          ? marketCatalogAsOf(data) : undefined;
      const entry = { expires: Math.min(asOf ?? now, now) + ttl, value };
      entries.set(key, entry);
      void value.catch(() => {
        if (entries.get(key) === entry) entries.delete(key);
      });
      return value;
    },
  };
}
