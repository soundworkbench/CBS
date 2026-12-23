import { parseBeijingTime } from '../shared/beijing-time';
import { externalLink, namedRefs, normalized, stringValue } from '../shared/reader';
import type { JsonObject } from './sync/contracts';
import { defaultWindowHours } from './settings';

interface StoryRow { sourceId: string; payload: JsonObject }
const stopWords = new Set([
  'are', 'and', 'for', 'from', 'new', 'that', 'the', 'this', 'with', 'product', 'model', 'platform',
  '推出', '发布', '最新', '报道', '公司', '宣布', '相关', '产品', '品牌', '型号', '平台', '设备', '系统',
]);
const eventCues = /(?<seminar>(?:线上|在线|网络)?研讨会|技术讲座|\b(?:webinars?|seminars?)\b)|(?<security>安全补丁|安全更新|漏洞修复|\bsecurity\s+(?:patch(?:es)?|updates?|fix(?:es)?)\b|\bvulnerability\s+fix(?:es)?\b)/u;
const han = /\p{Script=Han}/u;

function topicTerms(title: unknown) {
  const terms = new Set<string>();
  const text = normalized(title).replace(/(?<![a-z0-9])(?:19|20)\d{2}(?:\s*年)?(?![a-z0-9])/g, ' ');
  for (const token of text.match(/[a-z0-9][a-z0-9-]{2,}|\p{Script=Han}+/gu) ?? []) {
    if (/^[a-z0-9]/.test(token)) {
      if (!stopWords.has(token) && !/\d/.test(token) && !token.includes('-')) terms.add(token);
      continue;
    }
    for (let index = 0; index < token.length - 1; index++) {
      const term = token.slice(index, index + 2);
      if (!stopWords.has(term)) terms.add(term);
    }
  }
  return terms;
}

function publisherIdentity(payload: JsonObject) {
  const link = externalLink(payload.siteUrl) ?? externalLink(payload.url);
  if (link) return new URL(link).hostname.replace(/^www\./, '').replace(/\.$/, '');
  return normalized(payload.sourceName).replace(/\s+/g, ' ');
}

function story<T extends StoryRow>(row: T) {
  const { payload } = row;
  const references = namedRefs(payload.companies);
  const first = references[0];
  const company = normalized(first?.id || first?.name);
  const title = normalized(payload.title);
  const cue = eventCues.exec(title);
  const eventType = cue?.groups?.seminar ? 'seminar' : cue?.groups?.security ? 'security' : '';
  // With an explicit event cue, the preceding product or brand is context for that event.
  const terms = topicTerms(cue ? title.slice(cue.index) : title);
  for (const { id, name } of references) for (const token of topicTerms(id + ' ' + name)) terms.delete(token);
  const date = parseBeijingTime(stringValue(payload.publishedAt));
  const publisher = publisherIdentity(payload);
  return { row, company, terms, eventType, date, publisher };
}

type Story = ReturnType<typeof story>;
function sameEvent(a: Story, b: Story, eventWindow: number) {
  if (!(Math.abs(a.date - b.date) <= eventWindow)) return false;
  if (a.eventType && b.eventType && a.eventType !== b.eventType) return false;
  const hanA = [...a.terms].filter((term) => han.test(term));
  const hanB = [...b.terms].filter((term) => han.test(term));
  // In Chinese headlines, Latin product labels cannot stand in for a shared topic.
  const [aTerms, bTerms] = hanA.length && hanB.length ? [new Set(hanA), new Set(hanB)] : [a.terms, b.terms];
  const [smaller, larger] = aTerms.size < bTerms.size ? [aTerms, bTerms] : [bTerms, aTerms];
  const common = [...smaller].filter((term) => larger.has(term)).length;
  const sharesCompany = Boolean(a.company && a.company === b.company);
  if (sharesCompany) return common >= 2 && common / smaller.size >= 0.45 && common / larger.size >= 0.24;
  return common >= 3 && common / larger.size >= 0.7;
}

export function storyReference({ sourceId, payload }: StoryRow) {
  return { sourceId, title: stringValue(payload.title) || '未命名动态',
    source: stringValue(payload.sourceName), publishedAt: stringValue(payload.publishedAt) };
}

export function clusterStories<T extends StoryRow>(rows: T[], windowHours = defaultWindowHours) {
  const eventWindow = windowHours * 3_600_000;
  const groups: { primary: T; related: ReturnType<typeof storyReference>[] }[] = [];
  const recent: { anchor: ReturnType<typeof story<T>>; group: (typeof groups)[number]; publishers: Set<string> }[] = [];
  for (const row of rows) {
    const candidate = story(row);
    while (recent.length && recent[0].anchor.date - candidate.date > eventWindow) recent.shift();
    const match = Number.isFinite(candidate.date) && recent.find(({ anchor }) =>
      Boolean(anchor.publisher && candidate.publisher) && sameEvent(anchor, candidate, eventWindow));
    if (match) {
      if (!match.publishers.has(candidate.publisher)) {
        match.publishers.add(candidate.publisher);
        match.group.related.push(storyReference(row));
      }
      continue;
    }
    const group = { primary: row, related: [] };
    groups.push(group);
    if (Number.isFinite(candidate.date)) recent.push({ anchor: candidate, group, publishers: new Set([candidate.publisher]) });
  }
  return groups;
}

export function storyTimeline<T extends StoryRow>(rows: T[], sourceId: string, windowHours = defaultWindowHours) {
  const eventWindow = windowHours * 3_600_000;
  const selected = rows.find((row) => row.sourceId === sourceId);
  if (!selected) return { items: [], timeline: [] };
  const focus = story(selected);
  const timeline = [];
  const publishers = new Set([focus.publisher]);
  if (Number.isFinite(focus.date)) for (const row of rows) {
    if (row === selected) continue;
    const candidate = story(row);
    if (!sameEvent(focus, candidate, eventWindow) || publishers.has(candidate.publisher)) continue;
    publishers.add(candidate.publisher);
    timeline.push(storyReference(row));
  }
  return { items: [selected], timeline };
}
