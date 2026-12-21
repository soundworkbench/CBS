import type { IpdPreReviewCriterionTemplate, IpdTemplateNode } from '../../shared/ipd/types';

export function criterionNodeKeys(criterion: IpdPreReviewCriterionTemplate): string[] {
  const keys = Array.isArray(criterion.nodeKeys) ? criterion.nodeKeys : [];
  return [...new Set([criterion.nodeKey, ...keys]
    .map(key => typeof key === 'string' ? key.trim() : '')
    .filter(Boolean))];
}

export function indexTemplateCriteria(criteria: IpdPreReviewCriterionTemplate[]) {
  const bindings = criteria.map(criterionNodeKeys);
  // Binding mode belongs to the whole template, even if all target nodes are tailored out.
  const byNode = bindings.some(keys => keys.length > 0);
  const index = new Map<string, IpdPreReviewCriterionTemplate[]>();
  criteria.forEach((criterion, i) => {
    for (const key of byNode ? bindings[i] : [criterion.stage]) {
      const items = index.get(key) ?? [];
      items.push(criterion);
      index.set(key, items);
    }
  });
  return (node: IpdTemplateNode) => {
    const key = byNode ? node.nodeKey : node.preReviewStage;
    return key ? index.get(key) ?? [] : [];
  };
}
