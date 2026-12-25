import {
  AI_PREREVIEW_STAGE_CODES,
  AI_PREREVIEW_STAGE_LABELS,
  isReviewNodeKey,
  reviewNodeFor,
  type AiPrereviewStageCode,
  type ReviewNodeKey,
} from '../../shared/ai-prereview/index';

const gateAliases = new Map<string, AiPrereviewStageCode>([
  ['gate_charter', 'node_1_13'], ['立项', 'node_1_13'],
  ['review_1', 'node_2_17'], ['需求', 'node_2_17'],
  ['review_2', 'node_3_10'], ['总设计方案', 'node_3_10'],
  ['review_3', 'node_3_22'], ['研发评审', 'node_3_22'],
  ['review_4', 'node_4_9'], ['详细设计方案', 'node_4_9'],
  ['review_5', 'node_4_17'], ['evt', 'node_4_17'],
  ['dvt', 'node_5_24'], ['mp', 'node_6_15'],
]);

const CORE_REVIEW_KEYS: readonly ReviewNodeKey[] = [
  'node_1_13', 'node_2_17', 'node_3_22', 'node_4_17', 'node_5_24', 'node_6_15',
];

function detectVariant(templateKey?: string | null, templateName?: string | null): 'trend' | 'improvement' | null {
  const key = String(templateKey ?? '').trim();
  const name = String(templateName ?? '').trim();
  if (key === 'ipd_trend_dev_v1' || (!key && /趋势|\btrend\b/i.test(name))) return 'trend';
  if (key === 'ipd_product_improvement_v1' || (!key && /产品改进|legacy_improvement/i.test(name))) return 'improvement';
  return null;
}

export function resolveGate(value?: string | null) {
  const key = value?.trim().toLowerCase() ?? '';
  const node = key.replace(/^(\d+)\.(\d+)$/, 'node_$1_$2');
  if (isReviewNodeKey(node)) return node;
  const legacy = key.replace(/^gate_/, '').toUpperCase();
  if (Object.hasOwn(AI_PREREVIEW_STAGE_LABELS, legacy)) return reviewNodeFor(legacy as AiPrereviewStageCode);
  return gateAliases.get(key);
}

export function resolveProjectReviewNodes(
  availableNodeKeys?: readonly string[],
  templateKey?: string | null,
  templateName?: string | null,
): ReviewNodeKey[] {
  if (availableNodeKeys?.length) {
    const keySet = new Set(availableNodeKeys);
    const present = AI_PREREVIEW_STAGE_CODES.filter((k) => keySet.has(k));
    if (present.length > 0) return [...present];
  }
  const variant = detectVariant(templateKey, templateName);
  if (variant === 'trend') {
    return AI_PREREVIEW_STAGE_CODES.filter((k) => k !== 'node_1_13');
  }
  if (variant === 'improvement') {
    return AI_PREREVIEW_STAGE_CODES.filter((k) => k !== 'node_1_13' && k !== 'node_2_17');
  }
  return [...AI_PREREVIEW_STAGE_CODES];
}

export function resolveDefaultReviewNode(
  projectReviewNodes: readonly ReviewNodeKey[],
  templateKey?: string | null,
  templateName?: string | null,
): ReviewNodeKey {
  const presentSet = new Set(projectReviewNodes);
  const variant = detectVariant(templateKey, templateName);
  if (variant === 'trend' && presentSet.has('node_2_17')) return 'node_2_17';
  if (variant === 'improvement' && presentSet.has('node_3_22')) return 'node_3_22';
  const firstCore = CORE_REVIEW_KEYS.find((k) => presentSet.has(k));
  return firstCore ?? projectReviewNodes[0] ?? 'node_1_13';
}
