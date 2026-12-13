import { z } from 'zod';
import { parseBeijingTime } from '../shared/beijing-time';
import { digestKinds, digestSections, type DigestEdition, type DigestEntry, type DigestKind, type DigestSection } from '../shared/digests';
import { categoryName, externalLink, insightFields, stringValue } from '../shared/reader';
import { DIGEST_TABLE, MIRROR_TABLE_BY_SECTION as tables } from './collections';
import { digestPublicationTime } from './digest-index';
import { newsScore } from './reader';
import { redactPersonalText, sanitizeSourceUrl } from './sync/pii-sanitizer';
import { activeTender, digestEditionKey, InsightsData, mirrorItem, model, sourceId, WorkbenchError } from './workbench-data';

const dayMs = 86_400_000;
const beijingOffsetMs = 8 * 3_600_000;
const digestWindowDays = 120;
const dateKey = (timestamp: number) => new Date(timestamp + beijingOffsetMs).toISOString().slice(0, 10);
const periodStart = (date: string, kind: DigestKind) => {
  if (kind === 'daily') return date;
  const timestamp = parseBeijingTime(date);
  const mondayOffset = (new Date(timestamp + beijingOffsetMs).getUTCDay() + 6) % 7;
  return dateKey(timestamp - mondayOffset * dayMs);
};
const parseDate = (date: string) => {
  const parsed = parseBeijingTime(date);
  return Number.isFinite(parsed) && dateKey(parsed) === date;
};

export const listDigestsInput = z.object({
  kind: z.enum(digestKinds).default('daily'),
  editionKey: digestEditionKey.optional(),
  preview: z.literal('1').optional(),
}).strict().refine(({ editionKey, preview }) => !(editionKey && preview));
export const generateDigestInput = z.object({
  kind: z.enum(digestKinds).default('daily'),
  period: z.string().regex(/^\d{4}-\d\d-\d\d$/).refine(parseDate).optional(),
}).strict();

const digestText = z.string().transform(redactPersonalText);
const digestTitle = z.string().trim().min(1).transform(redactPersonalText);
const allowedSection = z.enum(digestSections);
const visibleEntries = <Schema extends z.ZodTypeAny>(schema: Schema) =>
  z.array(z.unknown()).transform((entries) => entries.flatMap((entry): z.output<Schema>[] => {
    const parsed = schema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  }));
const storedEntry = z.object({
  title: digestTitle, summary: digestText.default(''), source: digestText.default(''),
  publishedAt: digestText.default(''),
  url: z.string().transform((value) => sanitizeSourceUrl(value)).nullable().default(null),
  section: allowedSection, sourceId: sourceId.optional(),
});
const storedSections = z.array(z.object({ title: digestTitle, items: visibleEntries(storedEntry) })).transform((sections) =>
  sections.filter(({ items }) => items.length > 0));
const storedIssue = z.object({
  edition_key: digestEditionKey, kind: z.enum(digestKinds), period_label: digestTitle,
  issue_no: z.coerce.number().int().positive(), published_at: z.coerce.date(),
  source_count: z.coerce.number().int().nonnegative(),
  read_minutes: z.coerce.number().int().positive(), origin: z.enum(['upstream', 'generated']),
}).refine(({ edition_key, kind }) => edition_key.startsWith(kind + ':'));

function storedEdition(row: Record<string, unknown>): DigestEdition | undefined {
  const parsed = storedIssue.safeParse(row);
  if (!parsed.success || !row.published_at) return;
  const sections = storedSections.safeParse(row.sections_json);
  if (!sections.success || !sections.data.length) return;
  const items = sections.data.flatMap((section) => section.items);
  return {
    ...parsed.data, sections_json: sections.data,
    highlights_json: items.slice(0, 3).map(({ title }) => ({ title })),
    item_count: items.length,
    published_at: parsed.data.published_at.toISOString(),
  };
}

type DigestCandidate = { date: string; time: number; theme: string; score: number; entry: DigestEntry };
type DigestRow = Awaited<ReturnType<InsightsData['findEntity']>>;

function digestCandidate(row: DigestRow, section: DigestEntry['section'], now: number): DigestCandidate | undefined {
  const { payload, sourceId } = mirrorItem(row);
  const title = stringValue(payload.title);
  const publishedAt = stringValue(payload.publishedAt);
  const time = digestPublicationTime(payload);
  if (!title.trim() || !sourceId || !Number.isFinite(time) || time > now ||
      (section === 'tenders' && !activeTender(payload, now))) return;
  return {
    date: dateKey(time), time, theme: section === 'tenders' ? '招标' : redactPersonalText(categoryName(payload.category)),
    score: section === 'tenders' ? 1 : newsScore(payload),
    entry: {
      title: redactPersonalText(title), section, sourceId, publishedAt,
      source: redactPersonalText(stringValue(payload.sourceName || payload.buyer)),
      summary: redactPersonalText(stringValue(section === 'tenders' ? payload.requirement : payload.summary)),
      url: externalLink(payload.url),
    },
  };
}

function digestWhere(section: DigestEntry['section'], now: number, start?: number, end = now) {
  const currentTime = new Date(now);
  return {
    digest_eligible: true,
    published_at: { [Symbol.for('lte')]: new Date(end), ...(start !== undefined && { [Symbol.for('gte')]: new Date(start) }) },
    ...(section === 'tenders' && { [Symbol.for('or')]: [
      { digest_deadline: null }, { digest_deadline: { [Symbol.for('gte')]: currentTime } },
    ] }),
  };
}

function digestAttributes(data: InsightsData, section: DigestEntry['section']) {
  const fields = section === 'news' ? ['category', 'summary', ...insightFields] : ['buyer', 'requirement', 'status', 'deadline'];
  return data.mirrorAttributes(['title', 'publishedAt', 'sourceName', 'url', ...fields], ['id', 'source_id', 'section']);
}

async function collectCandidates(data: InsightsData, now: number, period?: { kind: DigestKind; date: string }) {
  let start: number;
  let end = now;
  if (period) {
    start = parseBeijingTime(periodStart(period.date, period.kind));
    end = Math.min(now, start + (period.kind === 'weekly' ? 7 : 1) * dayMs - 1);
  } else {
    // The archive window is relative to the latest eligible publication, even after a long sync gap.
    const latest = await Promise.all(digestSections.map(async section => {
      const [row] = await data.readLiveRows(tables[section], digestWhere(section, now), {
        attributes: ['published_at'], order: data.publicationOrder(), limit: 1,
      });
      return row ? new Date(row.published_at as string).getTime() : -Infinity;
    }));
    const last = Math.max(...latest);
    if (!Number.isFinite(last)) return [];
    start = parseBeijingTime(dateKey(last - digestWindowDays * dayMs));
  }
  const perSection = await Promise.all(digestSections.map(async (section) => {
    const candidates: DigestCandidate[] = [];
    for await (const row of data.liveRows(tables[section], digestWhere(section, now, start, end), digestAttributes(data, section))) {
      const candidate = digestCandidate(row, section, now);
      if (candidate) candidates.push(candidate);
    }
    return candidates;
  }));
  return perSection.flat();
}

function generateEditions(candidates: DigestCandidate[], kind: DigestKind, now: number, target?: string): DigestEdition[] {
  const sorted = candidates.sort((a, b) => b.time - a.time);
  if (!sorted.length) return [];
  const earliest = dateKey(sorted[0].time - digestWindowDays * dayMs);
  const wanted = target ? periodStart(target, kind) : undefined;
  const periods = new Map<string, DigestCandidate[]>();
  for (const candidate of sorted) {
    if (!wanted && candidate.date < earliest) break;
    const start = periodStart(candidate.date, kind);
    if (wanted && start !== wanted) continue;
    const entries = periods.get(start) ?? [];
    entries.push(candidate);
    periods.set(start, entries);
  }
  return Array.from(periods, ([start, entries]) => {
    const ranked = entries.sort((a, b) => b.score - a.score || b.time - a.time);
    const unique = new Set<string>();
    const sections = new Map<string, DigestSection>();
    const sources = new Set<string>();
    let characters = 0;
    let itemCount = 0;
    const highlights = [];
    for (const { entry, theme } of ranked) {
      const key = (entry.url ?? entry.title).normalize('NFKC');
      if (unique.has(key)) continue;
      unique.add(key);
      if (highlights.length < 3) highlights.push({ title: entry.title });
      const section = sections.get(theme) ?? { title: theme, items: [] };
      section.items.push(entry);
      sections.set(theme, section);
      const source = entry.source || (entry.url ? new URL(entry.url).hostname : '');
      if (source) sources.add(source);
      characters += entry.title.length + entry.summary.length;
      itemCount++;
    }
    const startTime = parseBeijingTime(start);
    const endTime = startTime + (kind === 'weekly' ? 7 : 1) * dayMs;
    return {
      edition_key: `${kind}:${start}`, kind, issue_no: Number(start.replaceAll('-', '')),
      period_label: kind === 'weekly' ? start + ' — ' + dateKey(endTime - 1) : start,
      published_at: new Date(Math.min(now, endTime - 1)).toISOString(),
      origin: 'generated', highlights_json: highlights, sections_json: [...sections.values()],
      item_count: itemCount, source_count: sources.size, read_minutes: Math.max(1, Math.ceil(characters / 450)),
    };
  });
}

async function persistedEditions(data: InsightsData, kind: DigestKind) {
  const editions = [];
  const upstreamKeys = new Set<string>();
  for await (const row of data.rows(DIGEST_TABLE, { kind }, [
    'id', 'status', 'edition_key', 'kind', 'period_label', 'issue_no', 'published_at', 'source_count',
    'read_minutes', 'origin', 'sections_json',
  ])) {
    if (row.origin === 'upstream' && typeof row.edition_key === 'string') upstreamKeys.add(row.edition_key);
    if (row.status !== 'published') continue;
    const edition = storedEdition(row);
    if (edition) editions.push(edition);
  }
  return { editions, upstreamKeys };
}

const issueOf = ({ sections_json, ...issue }: DigestEdition) => issue;
const comparePeriods = (a: DigestEdition, b: DigestEdition) => b.edition_key.localeCompare(a.edition_key);

async function latestStoredEdition(data: InsightsData, kind: DigestKind) {
  let before: string | undefined;
  for (;;) {
    const limit = before === undefined ? 1 : 50;
    const rows = await data.readRows(DIGEST_TABLE, {
      kind, status: 'published', ...(before !== undefined && { edition_key: { [Symbol.for('lt')]: before } }),
    }, {
      attributes: ['edition_key', 'kind', 'period_label', 'issue_no', 'published_at', 'source_count',
        'read_minutes', 'origin', 'sections_json'],
      order: [['edition_key', 'DESC']], limit,
    });
    for (const row of rows) {
      const edition = storedEdition(row);
      if (edition) return edition;
    }
    const key = rows.at(-1)?.edition_key;
    if (rows.length < limit || typeof key !== 'string') return;
    before = key;
  }
}

async function latestLiveEdition(data: InsightsData, kind: DigestKind, now: number) {
  const perSection = await Promise.all(digestSections.map(async (section) => {
    const rows = await data.readLiveRows(tables[section], digestWhere(section, now), {
      attributes: digestAttributes(data, section),
      order: [['published_at', 'DESC'], ['id', 'DESC']], limit: 50,
    });
    return rows.flatMap((row) => {
      const candidate = digestCandidate(row, section, now);
      return candidate ? [candidate] : [];
    });
  }));
  return generateEditions(perSection.flat(), kind, now)[0];
}

async function previewDigest(data: InsightsData, kind: DigestKind, now: number) {
  const [stored, live] = await Promise.all([latestStoredEdition(data, kind), latestLiveEdition(data, kind, now)]);
  const latest = stored && (!live || comparePeriods(stored, live) <= 0) ? stored : live;
  return latest ? [issueOf(latest)] : [];
}

export async function listDigests(data: InsightsData, input: z.infer<typeof listDigestsInput>, canGenerate: boolean, now = Date.now()) {
  if (input.preview) return { issues: await previewDigest(data, input.kind, now), edition: null, canGenerate };
  const [persisted, candidates] = await Promise.all([persistedEditions(data, input.kind), collectCandidates(data, now)]);
  const merged = new Map(generateEditions(candidates, input.kind, now).map((edition) => [edition.edition_key,
    persisted.upstreamKeys.has(edition.edition_key) ? { ...edition, save_locked: true as const } : edition,
  ]));
  const currentEntries = new Map(candidates.flatMap(({ entry }) =>
    entry.sourceId ? [[entry.section + ':' + entry.sourceId, entry] as const] : []));
  // Old generated issues may still need a redacted field recovered outside the live window.
  await Promise.all(digestSections.map(async section => {
    const missing = new Set<string>();
    for (const edition of persisted.editions) {
      if (edition.origin !== 'generated') continue;
      for (const group of edition.sections_json) for (const item of group.items) {
        if (item.section === section && item.sourceId && !currentEntries.has(section + ':' + item.sourceId) &&
            [item.title, item.summary, item.source].includes('[已清洗]')) missing.add(item.sourceId);
      }
    }
    if (!missing.size) return;
    for await (const row of data.liveRows(tables[section], { source_id: { [Symbol.for('in')]: [...missing] } },
      digestAttributes(data, section))) {
      const candidate = digestCandidate(row, section, now);
      if (candidate) currentEntries.set(section + ':' + candidate.entry.sourceId, candidate.entry);
    }
  }));
  for (const edition of persisted.editions) {
    if (edition.origin === 'generated') {
      for (const section of edition.sections_json) {
        for (const entry of section.items) {
          if (!entry.sourceId) continue;
          const match = currentEntries.get(entry.section + ':' + entry.sourceId);
          if (!match || entry.publishedAt !== match.publishedAt) continue;
          for (const field of ['title', 'summary', 'source'] as const) {
            if (entry[field] === '[已清洗]') entry[field] = redactPersonalText(match[field]);
          }
        }
      }
      edition.highlights_json = edition.sections_json.flatMap(({ items }) => items).slice(0, 3).map(({ title }) => ({ title }));
    }
    merged.set(edition.edition_key, edition);
  }
  const editions = [...merged.values()].sort(comparePeriods);
  const edition = input.editionKey
    ? editions.find((candidate) => candidate.edition_key === input.editionKey) ?? null : editions[0] ?? null;
  return {
    issues: editions.map(issueOf),
    edition,
    canGenerate,
  };
}

export async function generateDigest(data: InsightsData, user: string, input: z.infer<typeof generateDigestInput>, now = Date.now()) {
  const period = input.period ? { kind: input.kind, date: input.period } : undefined;
  const [edition] = generateEditions(await collectCandidates(data, now, period), input.kind, now, input.period);
  if (!edition) throw new WorkbenchError(404, 'digest_period_empty');
  const editions = model(data.db, DIGEST_TABLE);
  if (!editions) throw new WorkbenchError(503, 'collection_unavailable');
  const updatedAt = new Date(now);
  const values = {
    ...edition, title: input.kind === 'daily' ? '情报日报' : '情报周报', status: 'published',
    summary: edition.highlights_json.map(({ title }) => title).join('。'),
    published_at: new Date(edition.published_at), updated_at: updatedAt,
  };
  return data.db.sequelize.transaction(async (transaction) => {
    const [record, created] = await editions.findOrCreate({
      where: { edition_key: edition.edition_key }, transaction,
      defaults: { ...values, user_id: user, source_urns: [], created_at: updatedAt },
    });
    if (!created && record.get({ plain: true }).origin === 'upstream') {
      return { edition_key: edition.edition_key, created: false, locked: true };
    }
    if (!created) await record.update(values, { transaction });
    return { edition_key: edition.edition_key, created };
  });
}
