import type { Database } from '@nocobase/database';
import type { PlmPartsFacets } from '../../shared/plm';
import { projectScope } from '../project-scope';

// Only global catalog counts can cross viewer boundaries. Never cache rows here.
type Entry = { expires: number; result: Promise<PlmPartsFacets> };
let entries = new WeakMap<Database, Entry>();

export function invalidatePartFacets(db?: Database) {
  if (db) entries.delete(projectScope(db)?.source ?? db);
  else entries = new WeakMap();
}

export async function readPartFacets(db: Database, load: () => Promise<PlmPartsFacets>) {
  const source = projectScope(db)?.source ?? db;
  const now = Date.now();
  let entry = entries.get(source);
  if (!entry || entry.expires <= now) {
    const result = load();
    entry = { expires: now + 300_000, result };
    entries.set(source, entry);
    void result.catch(() => {
      if (entries.get(source)?.result === result) entries.delete(source);
    });
  }
  return structuredClone(await entry.result);
}
