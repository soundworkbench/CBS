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
    const items = key ? index.get(key) ?? [] : [];
    if (node.nodeKey !== 'node_1_13') return items;
    return items.map(item => ({
      ...item, criteriaPrompt: criterionPrompt(node.nodeKey, item.itemKey, item.sortOrder, item.criteriaPrompt),
    }));
  };
}

export function criterionPrompt(nodeKey: unknown, itemKey: unknown, order: unknown, prompt: unknown) {
  const text = String(prompt ?? '');
  if (nodeKey !== 'node_1_13' || !(/(?:^|[_#.-])04$/.test(String(itemKey)) || Number(order) === 4)
      || text.includes('跨境双轨')) return text;
  return [text, '跨境双轨：分别列明境内与海外目标市场的需求、合规认证及验证依据，注明差异和不适用原因。']
    .filter(Boolean).join('\n');
}
