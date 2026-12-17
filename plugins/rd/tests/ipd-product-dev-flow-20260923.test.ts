import { expect, it } from 'vitest';
import { PRODUCT_DEV_FLOW_STAGES, PRODUCT_DEV_FLOW_TEMPLATE_KEY } from '../src/shared/ipd-product-dev-flow-20260923';

const childCounts: Record<string, number> = {
  '3.4': 3,
  '4.5': 2, '4.10': 4, '4.12': 2, '4.13': 2,
  '5.2': 3, '5.9': 4, '5.9.1': 2, '5.9.2': 3, '5.9.4': 5, '5.12': 3,
};

function expectedWbs(parent: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => `${parent}.${i + 1}`)
    .flatMap(wbs => [wbs, ...expectedWbs(wbs, childCounts[wbs] ?? 0)]);
}

it('preserves all 126 nodes and their dependencies from charter through verification', () => {
  expect(PRODUCT_DEV_FLOW_TEMPLATE_KEY).toBe('ipd_product_dev_flow_20260923');
  const stages = PRODUCT_DEV_FLOW_STAGES.slice(0, 5);
  expect(stages.map(stage => [
    stage.order, stage.code, stage.name, stage.shortName, stage.durationDays, stage.closingReviewWbs, stage.nodes.length,
  ])).toEqual([
    [1, 'charter', '立项阶段（Charter）', '立项', 25, '1.13', 13],
    [2, 'concept', '概念阶段', '概念', 24, '2.17', 17],
    [3, 'plan', '计划阶段', '计划', 30, '3.22', 25],
    [4, 'develop', '开发阶段', '开发', 62, '4.17', 27],
    [5, 'verify', '验证阶段', '验证', 81, '5.24', 44],
  ]);

  const nodes = stages.flatMap(stage => stage.nodes);
  expect(nodes).toHaveLength(126);
  const seen = new Set<number>();
  for (const stage of stages) {
    const firstId = [2, 16, 34, 60, 88][stage.order - 1];
    const wbs = expectedWbs(String(stage.order), [13, 17, 22, 17, 24][stage.order - 1]);
    expect(stage.nodes.map(node => [node.id, node.wbs])).toEqual(wbs.map((code, i) => [firstId + i, code]));
    expect(stage.nodes.at(-1)).toMatchObject({
      wbs: stage.closingReviewWbs, reviewType: stage.code === 'verify' ? 'TR' : 'DCP', critical: true,
    });
    for (const node of stage.nodes) {
      expect(node.name.trim()).not.toBe('');
      expect(node.durationDays).toBeGreaterThan(0);
      expect(node.summary, node.wbs).toBe(node.wbs in childCounts);
      if (node.id !== 2) expect(node.predecessorIds.length).toBeGreaterThan(0);
      for (const id of node.predecessorIds) expect(seen.has(id), `${node.wbs} requires ${id}`).toBe(true);
      seen.add(node.id);
    }
  }
  expect(nodes.filter(node => node.summary)).toMatchObject([
    { wbs: '3.4', critical: true, role: null },
    { wbs: '4.5' }, { wbs: '4.10' }, { wbs: '4.12' }, { wbs: '4.13' },
    { wbs: '5.2' }, { wbs: '5.9' }, { wbs: '5.9.1' }, { wbs: '5.9.2' }, { wbs: '5.9.4' }, { wbs: '5.12' },
  ]);
  expect(nodes.filter(node => !node.deliverables.length).map(node => node.id)).toEqual([
    19, 22, 23, 37, 72, 73, 74, 78, 79, 80, 83,
    89, 90, 93, 94, 95, 96, 97, 98, 100, 101, 103, 104, 105, 108, 109, 110, 113, 114, 117, 118, 119, 123, 124, 127,
  ]);
  expect(nodes.filter(node => node.reviewType).map(node => [node.id, node.reviewType])).toEqual([
    [14, 'DCP'], [32, 'DCP'], [43, 'PEER_REVIEW'], [45, 'PRE_REVIEW'],
    [46, 'TR'], [54, 'TR'], [56, 'TR'], [58, 'DCP'],
    [69, 'PRE_REVIEW'], [70, 'TR'], [73, 'PEER_REVIEW'], [78, 'PEER_REVIEW'],
    [82, 'PEER_REVIEW'], [85, 'PRE_REVIEW'], [86, 'DCP'],
    [88, 'TR'], [92, 'PEER_REVIEW'], [115, 'PEER_REVIEW'], [130, 'PRE_REVIEW'], [131, 'TR'],
  ]);
});

it('keeps development and verification on the specified critical paths', () => {
  const [develop, verify] = PRODUCT_DEV_FLOW_STAGES.slice(3, 5);
  const nodes = [...develop.nodes, ...verify.nodes];
  expect(nodes.filter(node => node.critical).map(node => node.id)).toEqual([
    64, 65, 66, 68, 69, 70, 71, 72, 73, 74, 75, 83, 84, 85, 86,
    88, 89, 90, 91, 92, 93, 94, 95, 96, 115, 116, 117, 118, 119, 123, 124, 130, 131,
  ]);
  expect(nodes.filter(node => node.predecessorIds.includes(58)).map(node => node.id)).toEqual([60, 64, 65, 67, 68]);
  expect(verify.nodes[0].predecessorIds).toEqual([86]);
  expect(nodes.filter(node => node.predecessorIds.length > 1).map(node => [node.id, node.predecessorIds])).toEqual([
    [69, [67, 68, 64]], [83, [75, 79]], [114, [96, 99]], [115, [96, 99]],
  ]);
  expect(develop.nodes.at(-1)?.deliverables).toHaveLength(11);
  expect(verify.nodes.at(-1)?.deliverables).toHaveLength(12);
});
