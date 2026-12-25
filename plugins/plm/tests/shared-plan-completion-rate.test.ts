import { describe, expect, it } from 'vitest';
import {
  calculatePlanCompletionRate, classifyPlanNode, DECISION_REVIEW_NODE_KEYS, isLevel1PlanMilestone,
  LEVEL1_PLAN_MILESTONE_KEYS, PLAN_REVIEWS, resolvePlanLevel,
  warningLevelForRate, type PlanNode,
} from '../src/shared/ipd/planCompletionRate';
import { PRODUCT_DEV_FLOW_NODES } from '../src/shared/ipd/productDevFlowTemplate';

const plans = ['2026-05-27', '2026-07-01', '2026-08-30', '2026-11-10', '2026-12-10', '2026-12-30'];
const actuals = ['2026-05-31', '2026-07-05', '2026-09-04', '2026-11-18', '2026-12-01', '2026-12-25'];
function fixture(passes = 3): PlanNode[] {
  return PLAN_REVIEWS.map(({ nodeKey }, i) => ({
    nodeKey, plannedEnd: plans[i], status: i < passes ? 'done' : 'pre_review',
    actualEnd: i < passes ? actuals[i] : null,
  }));
}
const score = (nodes: PlanNode[], asOf = '2026-11-18') => calculatePlanCompletionRate({ nodes, asOf });

describe('五项正式评审等权核算', () => {
  it('11-18 基准按 35/39、60/65、72/80 计分，任务书延期不顺延 T0', () => {
    const nodes = fixture();
    const result = score(nodes);
    expect(result).toMatchObject({ t0: plans[0], rate: 90.7, scoredCount: 3, totalCount: 5, placeholderCount: 0 });
    expect(result.items.map(item => item.score)).toEqual([3500 / 39, 6000 / 65, 90, null, null]);
    expect(result.items[2]).toMatchObject({ end: '2026-11-18', passed: false, actualEnd: null });
    expect(nodes[3]).toMatchObject({ status: 'pre_review', actualEnd: null });
  });

  it('任务书逾期未通过仍为 0/5', () => {
    expect(score(fixture(0))).toMatchObject({ rate: null, scoredCount: 0, totalCount: 5, placeholderCount: 0 });
  });

  it('任务书通过后只有市场评审占位', () => {
    expect(score(fixture(1), '2026-06-01')).toMatchObject({ rate: 100, scoredCount: 1, totalCount: 5, placeholderCount: 1 });
  });

  it.each([
    ['2026-11-10', 94, 1], ['2026-11-11', 93.6, 0], ['2026-11-19', 90.3, 0],
  ] as const)('%s 验证评审未过，按北京时间自然日核算', (day, rate, placeholderCount) => {
    expect(score(fixture(), day)).toMatchObject({ rate, scoredCount: 3, placeholderCount });
  });

  it('11-18 通过后 11-19 进入研发交付', () => {
    expect(score(fixture(4), '2026-11-19')).toMatchObject({ rate: 93, scoredCount: 4, placeholderCount: 1 });
  });

  it('11-18 改期至 11-30，同时改变后一项的基准日', () => {
    const result = calculatePlanCompletionRate({
      nodes: fixture(), asOf: '2026-11-18', baselines: { develop: { plannedEnd: '2026-11-30' } },
    });
    expect(result).toMatchObject({ rate: 94, placeholderCount: 1 });
    expect(result.items[3].base).toBe('2026-11-30');
  });

  it('过程节点完成时间和状态变化不计分', () => {
    const nodes = fixture();
    for (const nodeKey of ['node_3_10', 'node_4_9', 'node_5_1', 'node_5_12', 'node_6_3', 'task']) {
      nodes.push({ nodeKey, status: 'done', plannedEnd: plans[1], actualEnd: plans[4] });
    }
    expect(score(nodes)).toEqual(score(fixture()));
  });

  it('发布未到期与通过时均为 5/5，仅未通过占位', () => {
    expect(score(fixture(5), '2026-12-24')).toMatchObject({ scoredCount: 5, totalCount: 5, placeholderCount: 1 });
    expect(score(fixture(6), '2026-12-25')).toMatchObject({ scoredCount: 5, totalCount: 5, placeholderCount: 0 });
  });
});

describe('异常、时间与预警', () => {
  it.each([
    [null, 'none'], [100, 'none'], [90, 'none'], [89.9, 'level3'], [80, 'level3'],
    [79.9, 'level2'], [70, 'level2'], [69.9, 'level1'], [0, 'level1'],
  ] as const)('完成率 %s 预警为 %s', (rate, expected) => expect(warningLevelForRate(rate)).toBe(expected));

  it.each(['pre_review', 'submitted', 'returned', 'failed', 'blocked', 'skipped'])('%s 不视为通过或裁剪', status => {
    const nodes = fixture();
    nodes[3] = { ...nodes[3], status, actualEnd: '2026-11-01' };
    expect(score(nodes).items[2]).toMatchObject({ isCurrent: true, score: 90, end: '2026-11-18' });
  });

  it('北京时间午夜切换，同日按期 100，逾期 0', () => {
    const nodes = fixture(1);
    nodes[1].plannedEnd = nodes[0].plannedEnd;
    const onTime = score(nodes, '2026-05-27T15:59:59Z');
    expect(onTime.items[0]).toMatchObject({ score: 100, isPlaceholder: true });
    expect(onTime.anomalies.join()).toContain('同日');
    expect(score(nodes, '2026-05-27T16:00:00Z').rate).toBe(0);
  });

  it('T0 依次使用通过日、最早排期，合并流程从最早排期直接计研发评审', () => {
    const nodes = fixture(2);
    nodes[0].plannedEnd = null;
    nodes[1].plannedStart = '2026-05-21';
    nodes[2].plannedStart = '2026-05-01';
    expect(score(nodes).t0).toBe(actuals[0]);
    nodes[0].actualEnd = null;
    expect(score(nodes).t0).toBe('2026-05-01');
    const merged = calculatePlanCompletionRate({ nodes: nodes.slice(1), asOf: '2026-08-10', mergedReview: true });
    expect(merged).toMatchObject({ t0: '2026-05-01', scoredCount: 1, totalCount: 4, rate: 100 });
    expect(merged.items[1]).toMatchObject({ isCurrent: true, base: '2026-05-01' });
  });

  it('裁剪不计分，缺节点仍占适用项且不能跨项借日期', () => {
    const nodes = fixture();
    nodes[1].isTailoredOut = true;
    expect(score(nodes)).toMatchObject({ totalCount: 4, scoredCount: 2 });
    nodes.splice(1, 1);
    const result = score(nodes);
    expect(result).toMatchObject({ totalCount: 5, scoredCount: 0, rate: null, placeholderCount: 0 });
    expect(result.anomalies.join()).toMatch(/节点缺失.*跳级.*缺少基准日/);
  });

  it('跳级保留真实通过记录，不补前序，阶段不一致提示核对', () => {
    const nodes = fixture(4);
    nodes[1].status = 'returned';
    const result = calculatePlanCompletionRate({ nodes, asOf: '2026-11-19', stage: 'verify' });
    expect(result.items[0]).toMatchObject({ passed: false, isCurrent: true, end: '2026-11-19' });
    expect(result.items[2]).toMatchObject({ passed: true, score: 90 });
    expect(result.anomalies.join()).toMatch(/不一致.*跳级/);
  });

  it('无通过日、计划日缺失或倒序均不计入分母', () => {
    const nodes = fixture();
    nodes[1].actualEnd = null;
    nodes[2].plannedEnd = '2026-06-25';
    nodes[3].plannedEnd = null;
    expect(score(nodes)).toMatchObject({ rate: null, scoredCount: 0, placeholderCount: 0 });
    expect(score(nodes).anomalies.join()).toMatch(/缺少实际通过日.*早于.*缺少计划完成日/);
    expect(calculatePlanCompletionRate({ nodes: fixture(), terminated: true, asOf: plans[4] }))
      .toMatchObject({ rate: null, scoredCount: 0, placeholderCount: 0 });
  });

  it('编号补齐所有模板节点层级，决策评审筛选为十一个节点，其余四个一级里程碑归研发', () => {
    const decisions: string[] = [], milestones: string[] = [];
    for (const node of PRODUCT_DEV_FLOW_NODES) {
      expect(resolvePlanLevel(node.nodeKey, node.code)).toBe(node.planLevel);
      const group = classifyPlanNode(node.nodeKey, node.code);
      if (group === 'decision_review') decisions.push(node.nodeKey);
      else expect(group).toBe(node.planLevel === '营销二级计划' ? 'mkt_plan' : 'eng_plan');
      if (group === 'eng_plan' && node.planLevel === '研发一级计划') milestones.push(node.nodeKey);
    }
    expect(decisions).toEqual([
      'node_1_13', 'node_2_17', 'node_3_10', 'node_3_22', 'node_4_9', 'node_4_17',
      'node_5_1', 'node_5_12', 'node_5_24', 'node_6_3', 'node_6_15',
    ]);
    expect(DECISION_REVIEW_NODE_KEYS).toEqual(decisions);
    expect(milestones).toEqual(['node_3_18', 'node_3_20', 'node_5_9', 'node_6_1']);
    expect(PLAN_REVIEWS).toHaveLength(6);
    expect(classifyPlanNode('legacy', '5.21')).toBe('mkt_plan');
    expect(classifyPlanNode('task', '1.13', '决策评审')).toBe('eng_plan');
  });

  it('手填 actualEnd 覆盖 passedAt 参与 T0 与 E 核算并保留 rawPassedAt，输出 charter 与一级里程碑常量', () => {
    expect(LEVEL1_PLAN_MILESTONE_KEYS).toEqual(['node_3_10', 'node_4_9', 'node_5_1', 'node_5_12', 'node_6_3']);
    for (const key of LEVEL1_PLAN_MILESTONE_KEYS) expect(isLevel1PlanMilestone(key)).toBe(true);
    for (const review of PLAN_REVIEWS) expect(isLevel1PlanMilestone(review.nodeKey)).toBe(false);

    const nodes = fixture(2);
    nodes[0].plannedEnd = null;
    nodes[0].actualEnd = '2026-06-05';
    nodes[1].plannedEnd = '2026-07-01';
    nodes[1].actualEnd = '2026-07-20';
    const before = calculatePlanCompletionRate({ nodes, asOf: '2026-07-25' });
    expect(before.t0).toBe('2026-06-05');
    expect(before.charter).toMatchObject({
      stageKey: 'charter', nodeKey: 'node_1_13', passed: true, rawPassedAt: '2026-06-05', passedAt: '2026-06-05',
    });
    expect(before.items[0]).toMatchObject({ rawPassedAt: '2026-07-20', passedAt: '2026-07-20', end: '2026-07-20' });
    expect(before.rate).toBeLessThan(90);

    const after = calculatePlanCompletionRate({
      nodes,
      asOf: '2026-07-25',
      baselines: {
        charter: { actualEnd: '2026-05-27' },
        concept: { actualEnd: '2026-06-30' },
      },
    });
    expect(after.t0).toBe('2026-05-27');
    expect(after.charter).toMatchObject({
      stageKey: 'charter', nodeKey: 'node_1_13', passed: true, rawPassedAt: '2026-06-05', passedAt: '2026-05-27',
    });
    expect(after.items[0]).toMatchObject({
      rawPassedAt: '2026-07-20', passedAt: '2026-06-30', end: '2026-06-30', score: 100,
    });
    expect(after.rate).toBe(100);
    expect(after.warningLevel).toBe('none');
  });
});

it('按已批准变更次数折算一次并据此预警，空分数保持为空', () => {
  const input = { nodes: fixture(), asOf: '2026-11-18', changeFactor: 0.95 };
  expect(calculatePlanCompletionRate(input)).toMatchObject({ baseRate: 90.7, rate: 90.7, changeCount: 0 });
  expect(calculatePlanCompletionRate({ ...input, approvedChangeCount: 2 })).toMatchObject({
    changeFactor: 0.95, changeCount: 2, baseRate: 90.7, rate: 81.9, warningLevel: 'level3',
  });
  expect(calculatePlanCompletionRate({ ...input, nodes: [], approvedChangeCount: 2 }).rate).toBeNull();
});
