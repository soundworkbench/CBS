import { createHash } from 'node:crypto';
import { normalized, stringValue } from '../../shared/reader';
import { MIRROR_TABLE_BY_SECTION as tables, WATERMARK_TABLE } from '../collections';
import type { EntitySection, JsonObject, SyncSection, TaxonomyGroup } from '../sync/contracts';
import type { DatabaseRow, InsightsData, mirrorItem } from '../workbench-data';
import type { newsScore } from '../reader';
import { accepts, contains, instant, invalid, type Input } from './inputs';

export interface Mirror {
  data: Pick<InsightsData, 'db' | 'rows' | 'readRows' | 'liveRows'>;
  project: typeof mirrorItem;
  score: typeof newsScore;
}

export const day = 86_400_000;
const dataLag = 'PT10M';
export const missing = { error: 'not_found' };
const lt = Symbol.for('lt');
const oneOf = Symbol.for('in');

// The mirror stores ISO strings, including offsets and sub-millisecond fractions.
function compareTime(a: string, b: string) {
  const tail = (stamp: string) => (stamp.match(/\.(\d+)/)?.[1] ?? '').padEnd(9, '0').slice(3);
  return Date.parse(a) - Date.parse(b) || tail(a).localeCompare(tail(b));
}

async function watermark({ data }: Mirror, sections: SyncSection[]) {
  const rows = await data.readRows(WATERMARK_TABLE, { section: { [oneOf]: sections } }, { attributes: ['as_of'] });
  return rows.map(row => stringValue(row.as_of)).filter(instant).sort(compareTime)[0] ?? null;
}

export function record(mirror: Mirror, row: DatabaseRow): JsonObject | undefined {
  if (row.deleted || !row.payload_json) return;
  const { sourceId, payload } = mirror.project(row);
  if (!sourceId || (payload.id && payload.id !== sourceId)) return;
  return { ...payload, id: sourceId };
}

export async function get(mirror: Mirror, section: EntitySection, id: string, visible = false) {
  const [row] = await mirror.data.readRows(tables[section], {
    section, source_id: id, deleted: false, ...(visible && { reader_visible: true }),
  }, { limit: 1 });
  return row && record(mirror, row);
}

// Bind continuation positions to the query. A relative time window stays fixed across pages.
function position(input: Input) {
  const { section, filters, since, cursor } = input;
  const query = createHash('sha256').update(JSON.stringify([section, Object.entries(filters ?? {}).sort(), since]))
    .digest('base64url');
  const encode = (id: unknown, start = '', changed = '') =>
    'dv1.' + Buffer.from(JSON.stringify([query, String(id), start, changed])).toString('base64url');
  if (!cursor) return { encode };
  if (!/^dv1\.[\w-]+$/.test(cursor)) invalid();
  let values: unknown;
  try { values = JSON.parse(Buffer.from(cursor.slice(4), 'base64url').toString()); } catch { invalid(); }
  if (!Array.isArray(values) || values.length !== 4) invalid();
  const [key, id, start, changed] = values;
  if (key !== query || typeof id !== 'string' || !/^[1-9]\d{0,18}$/.test(id) ||
      typeof start !== 'string' || typeof changed !== 'string' ||
      (since ? !instant(start) || !instant(changed) : start !== '' || changed !== '')) invalid();
  return { encode, id, start, changed };
}

export async function list(mirror: Mirror, input: Input, signal: AbortSignal) {
  const { section, limit, filters } = input;
  const { id, encode } = position(input);
  const where = { section, ...(id && { id: { [lt]: id } }) };
  const items: JsonObject[] = [];
  let last, nextCursor = null;
  const asOf = await watermark(mirror, [section]);
  for await (const row of mirror.data.liveRows(tables[section], where, undefined, filters ? 250 : limit + 1)) {
    signal.throwIfAborted();
    const body = record(mirror, row);
    if (!body || !accepts(body, filters)) continue;
    if (items.length === limit) { nextCursor = encode(last); break; }
    items.push(body);
    last = row.id;
  }
  return { items, nextCursor, asOf, dataLag };
}

export async function search(mirror: Mirror, input: Input, signal: AbortSignal) {
  const query = normalized(input.q);
  const sections = [...new Set(input.sections)];
  const asOf = await watermark(mirror, sections);
  const items = [];
  for (const section of sections) {
    for await (const row of mirror.data.liveRows(tables[section], { section })) {
      signal.throwIfAborted();
      const body = record(mirror, row);
      if (!body || !contains(body, query)) continue;
      items.push({ section, body });
      if (items.length === input.limit) break;
    }
    if (items.length === input.limit) break;
  }
  return { items, nextCursor: null, asOf };
}

type Change = { id: string; changed: string };
function compare(a: Change, b: Change) {
  return compareTime(a.changed, b.changed) || a.id.length - b.id.length || a.id.localeCompare(b.id);
}

export async function updated(mirror: Mirror, input: Input, signal: AbortSignal) {
  const { section, limit } = input;
  const { start, id, changed, encode } = position(input);
  const since = start ?? (instant(input.since) ? input.since :
    new Date(Date.now() - (input.since === '7d' ? 7 : 1) * day).toISOString());
  const asOf = await watermark(mirror, [section]);
  const table = tables[section];
  const changes: Change[] = [];
  // Sorting the stored strings in SQL would misorder offsets. Keep only the first
  // page of matching keys in memory, then load the payloads for those keys.
  for await (const row of mirror.data.rows(table, { section }, ['id', 'changed_at'])) {
    signal.throwIfAborted();
    const time = stringValue(row.changed_at);
    if (!instant(time) || compareTime(time, since) <= 0) continue;
    const change = { id: String(row.id), changed: time };
    if (id && changed && compare(change, { id, changed }) <= 0) continue;
    changes.push(change);
    if (changes.length >= limit + 250) changes.sort(compare).splice(limit + 1);
  }
  changes.sort(compare);
  const page = changes.slice(0, limit);
  const rows = page.length ? await mirror.data.readRows(table,
    { section, id: { [oneOf]: page.map(entry => Number.isSafeInteger(Number(entry.id)) ? Number(entry.id) : entry.id) } }, {}) : [];
  const byId = new Map(rows.map(row => [String(row.id), row]));
  const items: JsonObject[] = [];
  for (const change of page) {
    const row = byId.get(change.id);
    if (!row || row.changed_at !== change.changed) continue;
    const changedAt = change.changed;
    if (row.deleted) {
      const { sourceId } = mirror.project({ source_id: row.source_id, section });
      if (sourceId) items.push({ id: sourceId, section, deleted: true, changedAt });
    } else {
      const body = record(mirror, row);
      if (body) items.push({ ...body, changedAt });
    }
  }
  const last = page.at(-1);
  const nextCursor = last && changes.length > limit ? encode(last.id, since, last.changed) : null;
  return { items, since, nextCursor, asOf, dataLag };
}

export async function taxonomy(mirror: Mirror, signal: AbortSignal) {
  const groups: Record<TaxonomyGroup, JsonObject[]> = {
    productLines: [], productFamilies: [], segments: [], industries: [], applications: [],
  };
  const asOf = await watermark(mirror, ['taxonomy']);
  const rows = await mirror.data.readRows(tables.taxonomy, { section: 'taxonomy', deleted: false },
    { order: [['snapshot_position', 'ASC'], ['id', 'ASC']] });
  for (const row of rows) {
    signal.throwIfAborted();
    if (!row.node_type || !Object.hasOwn(groups, row.node_type)) continue;
    const body = record(mirror, row);
    if (body) groups[row.node_type as TaxonomyGroup].push(body);
  }
  return { ...groups, asOf };
}
