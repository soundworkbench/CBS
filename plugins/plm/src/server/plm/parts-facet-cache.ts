import type { Database } from '@nocobase/database';
import type { PlmPartsFacets } from '../../shared/plm';
import { projectScope } from '../project-scope';

// Only global catalog counts can cross viewer boundaries. Never cache rows here.
function globalCounts<T>(ttl: number) {
  let entries = new WeakMap<Database, { expires: number; result: Promise<T> }>();
  return {
    invalidate(db?: Database) {
      if (db) entries.delete(projectScope(db)?.source ?? db);
      else entries = new WeakMap();
    },
    async read(db: Database, load: () => Promise<T>) {
      const source = projectScope(db)?.source ?? db;
      const now = Date.now();
      let entry = entries.get(source);
      if (!entry || entry.expires <= now) {
        const result = load();
        entry = { expires: now + ttl, result };
        entries.set(source, entry);
        void result.catch(() => {
          if (entries.get(source)?.result === result) entries.delete(source);
        });
      }
      return structuredClone(await entry.result);
    },
  };
}

const facets = globalCounts<PlmPartsFacets>(300_000);
const catalog = globalCounts<Record<string, number>>(30_000);
export const readPartFacets = facets.read;
export const readCatalogCounts = catalog.read;

export function invalidatePartFacets(db?: Database) {
  facets.invalidate(db);
  catalog.invalidate(db);
}
