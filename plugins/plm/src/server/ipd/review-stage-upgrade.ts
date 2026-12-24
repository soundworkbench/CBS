import { currentReviewName, currentReviewText } from '../../shared/ipd/reviewRenames';
import type { IpdTemplate } from '../../shared/ipd/types';
import { criterionNodeKeys } from './node-criteria';

type Links = { predecessors: string[]; successors: string[] };
type Side = keyof Links;

// These pre-reviews repeated the formal review right after them. Links are the seeded ones,
// used when a stored row has none of its own.
export const RETIRED_PRE_REVIEWS: Readonly<Record<string, Links & { name: string }>> = {
  node_3_9: { name: '总设计方案预评审', predecessors: ['node_3_8'], successors: ['node_3_10'] },
  node_4_8: { name: '详细设计方案预评审', predecessors: ['node_4_6', 'node_4_7', 'node_4_5'], successors: ['node_4_9'] },
  node_4_16: { name: '原型机（EVT）预评审', predecessors: ['node_4_15'], successors: ['node_4_17'] },
  node_5_23: { name: '研发交付预评审', predecessors: ['node_5_17'], successors: ['node_5_24'] },
};

/** The key alone is not enough: a manager may have reused it for a different task. */
export function isRetiredPreReview(nodeKey: unknown, name: unknown, reviewType: unknown) {
  const key = String(nodeKey);
  return Object.hasOwn(RETIRED_PRE_REVIEWS, key)
    && (reviewType === 'PRE_REVIEW' || name === RETIRED_PRE_REVIEWS[key].name);
}

/** Replaces each retired key with whatever stood on its far side. */
export function relink(keys: readonly string[], side: Side, retired: ReadonlyMap<string, Links>, self: string) {
  const result = new Set<string>();
  const seen = new Set<string>();
  const visit = (key: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    const links = retired.get(key);
    if (links) links[side].forEach(visit);
    else if (key !== self) result.add(key);
  };
  keys.forEach(visit);
  return [...result];
}

export function currentNames(names: readonly string[]) {
  return [...new Set(names.map(currentReviewText))];
}

/** Idempotent. Also applied on every read, so an unmigrated row never shows the former flow. */
export function upgradeReviewTemplate<T extends Pick<IpdTemplate, 'nodes' | 'deliverables' | 'criteria'>>(template: T): T {
  const dropped = template.nodes.filter(n => isRetiredPreReview(n.nodeKey, n.name, n.reviewType));
  const retired = new Map<string, Links>(dropped.map(n => [n.nodeKey, {
    predecessors: n.predecessors?.length ? n.predecessors : RETIRED_PRE_REVIEWS[n.nodeKey].predecessors,
    successors: n.successors?.length ? n.successors : RETIRED_PRE_REVIEWS[n.nodeKey].successors,
  }]));
  const nodes = template.nodes.filter(n => !retired.has(n.nodeKey)).map(n => ({
    ...n,
    ...(n.name && { name: currentReviewName(n.nodeKey, n.name) }),
    // Untouched links are kept as stored, so a hand-edited template is not normalised here.
    ...(n.predecessors?.some(key => retired.has(key))
      && { predecessors: relink(n.predecessors, 'predecessors', retired, n.nodeKey) }),
    ...(n.successors?.some(key => retired.has(key))
      && { successors: relink(n.successors, 'successors', retired, n.nodeKey) }),
    ...(n.parentNodeKey && retired.has(n.parentNodeKey) && { parentNodeKey: null }),
    ...(n.deliverables && { deliverables: currentNames(n.deliverables) }),
  }));
  const deliverables = template.deliverables.map(d => ({
    ...d, name: currentReviewText(d.name),
    ...(d.description && { description: currentReviewText(d.description) }),
  })).filter(d => !dropped.some(n => d.description?.startsWith(n.code + ' '))
    || nodes.some(n => n.preReviewStage === d.stage && n.deliverables?.includes(d.name)));

  // Rules a manager bound to a retired pre-review move to the review that replaces it,
  // unless that review already has the same rule.
  const byKey = new Map(nodes.map(n => [n.nodeKey, n]));
  const covered = new Set(template.criteria.flatMap(c => criterionNodeKeys(c).map(key => key + '\n' + c.title)));
  const criteria = template.criteria.flatMap(c => {
    const keys = criterionNodeKeys(c);
    const named = { ...c, ...(c.nodeName && { nodeName: currentReviewName(c.nodeKey, c.nodeName) }) };
    if (!keys.some(key => retired.has(key))) return [named];
    const kept = keys.filter(key => !retired.has(key));
    const moved = relink(keys.filter(key => retired.has(key)), 'successors', retired, '')
      .filter(key => !covered.has(key + '\n' + c.title));
    const next = [...new Set([...kept, ...moved])];
    const target = byKey.get(next[0]);
    if (!target) return [];
    return [{
      ...named,
      ...(c.nodeKey && { nodeKey: next[0] }), ...(c.nodeKeys && { nodeKeys: next }),
      ...(c.nodeCode && { nodeCode: target.code }), ...(c.nodeName && { nodeName: target.name }),
    }];
  });
  return { ...template, nodes, deliverables, criteria };
}

const titleKeys = new Set(['name', 'title', 'label', 'stage', 'stageLabel', 'nodeName', 'deliverableName', 'deliverable_name']);
// What reviewers wrote is evidence and stays verbatim.
const authoredKeys = new Set(['roleAssessments', 'reviewTodos', 'opinions', 'conflictDisclosures']);

/** Renames titles inside a stored review snapshot, report or finding list. */
export function currentReviewSnapshot<T>(value: T): T {
  if (Array.isArray(value)) return value.map(item => currentReviewSnapshot(item)) as T;
  if (!value || typeof value !== 'object' || value instanceof Date) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
    authoredKeys.has(key) ? item
      : typeof item === 'string' ? titleKeys.has(key) ? currentReviewText(item) : item
        : currentReviewSnapshot(item)])) as T;
}

/** Only the generated heading and node line of an archived decision. */
export function currentArchiveMarkdown(content: string, nodeKey: unknown) {
  if (!content.startsWith('# ') || !content.includes('\n## 评审结论\n')) return content;
  return content.replace(/^# .*/, currentReviewText)
    .replace(/^- 节点：(.*)（([^（）]*)）$/m, (_, name: string, key: string) =>
      `- 节点：${currentReviewName(nodeKey, name)}（${key}）`);
}
