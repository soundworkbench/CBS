import { isCalendarDate, parseBeijingTime } from '../../shared/beijing-time';
import { redactPersonalText } from '../../shared/personal-text';
import { namedRefs, newsSearchFields, normalized, stringValue } from '../../shared/reader';
import { DIGEST_TABLE, MIRROR_TABLE_BY_SECTION as tables } from '../collections';
import { storyTimeline } from '../stories';
import { eventWindowHours } from '../settings';
import type { JsonObject } from '../sync/contracts';
import { day, get, missing, record, type Mirror } from './data';
import type { Input } from './inputs';

async function* visibleNews(mirror: Mirror, from: number, until: number, signal: AbortSignal) {
  const where = {
    section: 'news', deleted: false, reader_visible: true,
    published_at: { [Symbol.for('gte')]: new Date(from), [Symbol.for('lte')]: new Date(until) },
  };
  const limit = 100;
  for (let offset = 0; ; offset += limit) {
    signal.throwIfAborted();
    const rows = await mirror.data.readRows(tables.news, where, {
      order: [['published_at', 'DESC'], ['id', 'DESC']], limit, offset,
    });
    for (const row of rows) {
      signal.throwIfAborted();
      const body = record(mirror, row);
      if (body) yield body;
    }
    if (rows.length < limit) break;
  }
}

export async function headlines(mirror: Mirror, input: Input, signal: AbortSignal) {
  const now = Date.now();
  const window = input.window ?? '7d';
  const query = normalized(input.q);
  const selected: JsonObject[] = [], all: JsonObject[] = [];
  const keys = new Set<string>();
  if (input.mode !== 'all') {
    for await (const row of mirror.data.liveRows(tables.companies, { section: 'companies' })) {
      signal.throwIfAborted();
      if (row.source_id && mirror.project(row).payload.relation === 'key') keys.add(row.source_id);
    }
  }
  for await (const body of visibleNews(mirror, now - (window === '7d' ? 7 : 1) * day, now, signal)) {
    if (query && !newsSearchFields(body).some(field => field.includes(query))) continue;
    const story = { ...body, public_id: body.id };
    if (all.length < input.limit) all.push(story);
    if (input.mode === 'all') {
      if (all.length === input.limit) break;
      continue;
    }
    const keyCompany = namedRefs(body.companies).some(ref => keys.has(ref.id));
    if (mirror.score(body, keyCompany) > 0) selected.push(story);
    if (selected.length === input.limit) break;
  }
  const mode = input.mode ?? (selected.length ? 'selected' : 'all');
  return { items: mode === 'selected' ? selected : all, mode, window };
}

export async function story(mirror: Mirror, id: string, signal: AbortSignal) {
  const body = await get(mirror, 'news', id, true);
  if (!body) return missing;
  const rows = [{ sourceId: id, payload: body }];
  const hours = await eventWindowHours(mirror.data.db);
  const time = parseBeijingTime(stringValue(body.publishedAt));
  if (Number.isFinite(time)) {
    const window = hours * 3_600_000;
    for await (const payload of visibleNews(mirror, time - window, time + window, signal)) {
      if (payload.id !== id) rows.push({ sourceId: String(payload.id), payload });
    }
  }
  const related = storyTimeline(rows, id, hours).timeline.map(({ sourceId, ...entry }) => ({ ...entry, public_id: sourceId }));
  return { story: { ...body, public_id: id }, related };
}

export async function daily(mirror: Mirror, date?: string) {
  const [row] = await mirror.data.readRows(DIGEST_TABLE, {
    kind: 'daily', status: 'published', ...(date && { edition_key: 'daily:' + date }),
  }, {
    attributes: ['edition_key', 'title', 'summary', 'published_at', 'highlights_json', 'item_count', 'source_count'],
    order: [['edition_key', 'DESC']], limit: 1,
  });
  if (!row) return missing;
  const period = stringValue(row.edition_key).slice(6);
  if (!isCalendarDate(period)) return missing;
  const clean = (value: unknown) => redactPersonalText(stringValue(value));
  const highlights = Array.isArray(row.highlights_json) ? row.highlights_json.map(entry => ({
    title: clean(entry?.title), ...(entry?.detail && { detail: clean(entry.detail) }),
  })).filter(entry => entry.title) : [];
  return {
    date: period, title: clean(row.title), summary: clean(row.summary), highlights,
    publishedAt: row.published_at instanceof Date ? row.published_at.toISOString() : clean(row.published_at),
    itemCount: row.item_count, sourceCount: row.source_count,
  };
}
