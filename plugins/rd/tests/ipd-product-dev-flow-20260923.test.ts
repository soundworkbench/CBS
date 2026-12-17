import { expect, it } from 'vitest';
import { PRODUCT_DEV_FLOW_STAGES, PRODUCT_DEV_FLOW_TEMPLATE_KEY } from '../src/shared/ipd-product-dev-flow-20260923';

it('preserves all 55 nodes and their dependencies from charter through plan', () => {
  expect(PRODUCT_DEV_FLOW_TEMPLATE_KEY).toBe('ipd_product_dev_flow_20260923');
  const stages = PRODUCT_DEV_FLOW_STAGES.slice(0, 3);
  expect(stages.map(stage => [
    stage.order, stage.code, stage.name, stage.shortName, stage.durationDays, stage.closingReviewWbs, stage.nodes.length,
  ])).toEqual([
    [1, 'charter', '立项阶段（Charter）', '立项', 25, '1.13', 13],
    [2, 'concept', '概念阶段', '概念', 24, '2.17', 17],
    [3, 'plan', '计划阶段', '计划', 30, '3.22', 25],
  ]);

  const nodes = stages.flatMap(stage => stage.nodes);
  expect(nodes).toHaveLength(55);
  const seen = new Set<number>();
  for (const stage of stages) {
    const firstId = [2, 16, 34][stage.order - 1];
    const wbs = Array.from({ length: [13, 17, 22][stage.order - 1] }, (_, i) => `${stage.order}.${i + 1}`);
    if (stage.code === 'plan') wbs.splice(4, 0, '3.4.1', '3.4.2', '3.4.3');
    expect(stage.nodes.map(node => [node.id, node.wbs])).toEqual(wbs.map((code, i) => [firstId + i, code]));
    expect(stage.nodes.at(-1)).toMatchObject({ wbs: stage.closingReviewWbs, reviewType: 'DCP', critical: true });
    for (const node of stage.nodes) {
      expect(node.name.trim()).not.toBe('');
      expect(node.durationDays).toBeGreaterThan(0);
      if (node.id !== 2) expect(node.predecessorIds.length).toBeGreaterThan(0);
      for (const id of node.predecessorIds) expect(seen.has(id), `${node.wbs} requires ${id}`).toBe(true);
      seen.add(node.id);
    }
  }
  expect(nodes.filter(node => node.summary)).toMatchObject([{ wbs: '3.4', critical: true, role: null }]);
  expect(nodes.filter(node => !node.deliverables.length).map(node => node.id)).toEqual([19, 22, 23, 37]);
  expect(nodes.filter(node => node.reviewType).map(node => [node.id, node.reviewType])).toEqual([
    [14, 'DCP'], [32, 'DCP'], [43, 'PEER_REVIEW'], [45, 'PRE_REVIEW'],
    [46, 'TR'], [54, 'TR'], [56, 'TR'], [58, 'DCP'],
  ]);
});
