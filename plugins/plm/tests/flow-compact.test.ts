import { describe, expect, it } from 'vitest';
import type { WorkflowBand, WorkflowNode } from '../src/shared/types';
import {
  buildPackages,
  getCurrentStage,
  FLOW_CELL_COLLAPSE_LIMIT,
  getFlowPackagePriority,
  selectFlowCellPackages,
  type ActivityPackage,
} from '../src/client/lib/ipd';

function makePkg(
  id: string,
  title: string,
  opts: {
    stage?: string;
    track?: WorkflowBand;
    isGate?: boolean;
    status?: WorkflowNode['s'];
    dl?: number;
    sp?: number;
    role?: string;
    tag?: string;
    rf?: number;
    rc?: number;
  } = {},
): ActivityPackage {
  const track = opts.track ?? (opts.isGate ? 'gate' : 'eng');
  const stage = opts.stage ?? '验证';
  const node: WorkflowNode = {
    k: `node_${id}`,
    n: title,
    st: stage,
    pk: title,
    bd: track,
    g: opts.isGate ? 1 : 0,
    t: opts.tag ?? '',
    rl: opts.role ?? '结构工程师',
    ow: [],
    es: null,
    ef: null,
    as: null,
    af: null,
    du: null,
    s: opts.status ?? 'finished',
    dl: opts.dl ?? 0,
    rf: opts.rf ?? 1,
    rc: opts.rc ?? 1,
    sp: opts.sp ?? 0,
    dv: [],
    pr: [],
    nx: [],
  };
  return {
    id,
    title,
    stage,
    track,
    isGate: Boolean(opts.isGate),
    nodes: [node],
    pre: [],
    nxt: [],
  };
}

describe('Flow Compactness Plan A: Cell Collapsing & Priority Sorting', () => {
  it('never collapses cells with <= 6 items', () => {
    const items = Array.from({ length: 6 }, (_, i) =>
      makePkg(`p${i}`, `活动 ${i + 1}`, { status: 'finished' }),
    );
    const res = selectFlowCellPackages(items);
    expect(res.isCollapsible).toBe(false);
    expect(res.hiddenCount).toBe(0);
    expect(res.visible.map((p) => p.id)).toEqual(items.map((p) => p.id));
  });

  it('collapses a 14-item 验证 review cell to 6 items prioritizing doing > overdue > core review/suspect > routine and preserves original order', () => {
    const items: ActivityPackage[] = [
      makePkg('r0', '例行检查 1', { isGate: true, status: 'finished', dl: 120 }), // finished with historical dl -> routine (priority 3)
      makePkg('r1', '例行检查 2', { isGate: true, status: 'finished' }),
      makePkg('r2', '例行检查 3', { isGate: true, status: 'not_started' }),
      makePkg('core_tr5', '转试产评审', { isGate: true, tag: 'TR5', status: 'finished' }), // priority 2
      makePkg('r4', '例行检查 4', { isGate: true, status: 'finished' }),
      makePkg('overdue_1', 'DVT 可靠性评审', { isGate: true, status: 'not_started', dl: 5 }), // priority 1
      makePkg('r6', '例行检查 5', { isGate: true, status: 'finished' }),
      makePkg('doing_1', '中试验证评审', { isGate: true, status: 'doing' }), // priority 0
      makePkg('r8', '例行检查 6', { isGate: true, status: 'not_started' }),
      makePkg('suspect_1', '声学定标复核', { isGate: true, status: 'finished', sp: 1 }), // priority 2
      makePkg('r10', '例行检查 7', { isGate: true, status: 'finished' }),
      makePkg('doing_2', '整机防爆核验', { isGate: true, status: 'doing', dl: 3 }), // priority 0
      makePkg('r12', '例行检查 8', { isGate: true, status: 'not_started' }),
      makePkg('core_dcp', '发布决策', { isGate: true, tag: 'LDCP', status: 'not_started' }), // priority 2
    ];

    // Confirm historical finished node with dl > 0 is NOT misclassified as overdue
    expect(getFlowPackagePriority(items[0]!)).toBe(3);
    expect(getFlowPackagePriority(items[5]!)).toBe(1);
    expect(getFlowPackagePriority(items[7]!)).toBe(0);

    const collapsed = selectFlowCellPackages(items);
    expect(collapsed.isCollapsible).toBe(true);
    expect(collapsed.totalCount).toBe(14);
    expect(collapsed.hiddenCount).toBe(8);
    expect(collapsed.visible).toHaveLength(FLOW_CELL_COLLAPSE_LIMIT);
    // All priority 0 (doing_1, doing_2), priority 1 (overdue_1), and priority 2 (core_tr5, suspect_1, core_dcp) kept in natural order!
    expect(collapsed.visible.map((p) => p.id)).toEqual([
      'core_tr5',
      'overdue_1',
      'doing_1',
      'suspect_1',
      'doing_2',
      'core_dcp',
    ]);

    // Expanded state returns all 14 items while keeping hiddenCount = 8 for "收起其余 8 项"
    const expanded = selectFlowCellPackages(items, { expanded: true });
    expect(expanded.isCollapsible).toBe(true);
    expect(expanded.hiddenCount).toBe(8);
    expect(expanded.visible).toHaveLength(14);
  });

  it('never hides any in-progress or overdue items even when there are more than 6 of them', () => {
    const items: ActivityPackage[] = [
      ...Array.from({ length: 5 }, (_, i) =>
        makePkg(`doing_${i}`, `进行中 ${i}`, { status: 'doing' }),
      ),
      ...Array.from({ length: 3 }, (_, i) =>
        makePkg(`overdue_${i}`, `超期 ${i}`, { status: 'not_started', dl: i + 2 }),
      ),
      ...Array.from({ length: 4 }, (_, i) =>
        makePkg(`routine_${i}`, `例行 ${i}`, { status: 'finished' }),
      ),
    ];

    const res = selectFlowCellPackages(items);
    expect(res.isCollapsible).toBe(true);
    expect(res.visible).toHaveLength(8);
    expect(res.hiddenCount).toBe(4);
    expect(res.visible.every((p) => p.id.startsWith('doing_') || p.id.startsWith('overdue_'))).toBe(
      true,
    );
  });

  it('always keeps selectedPkgId visible when collapsed', () => {
    const items = Array.from({ length: 10 }, (_, i) =>
      makePkg(`item_${i}`, `活动 ${i}`, { status: 'finished' }),
    );
    const res = selectFlowCellPackages(items, { selectedPkgId: 'item_9' });
    expect(res.isCollapsible).toBe(true);
    expect(res.visible).toHaveLength(6);
    expect(res.visible.map((p) => p.id)).toContain('item_9');
  });

  it('auto-shows all matching items without a collapse button when roleFilter reduces cell to <= 6 items', () => {
    const items: ActivityPackage[] = [
      ...Array.from({ length: 9 }, (_, i) =>
        makePkg(`me_${i}`, `结构项 ${i}`, { role: '结构工程师', status: 'finished' }),
      ),
      ...Array.from({ length: 3 }, (_, i) =>
        makePkg(`ee_${i}`, `硬件项 ${i}`, { role: '硬件工程师', status: 'finished' }),
      ),
    ];

    const filteredSmall = selectFlowCellPackages(items, { roleFilter: '硬件工程师' });
    expect(filteredSmall.isCollapsible).toBe(false);
    expect(filteredSmall.hiddenCount).toBe(0);
    expect(filteredSmall.visible.map((p) => p.id)).toEqual(['ee_0', 'ee_1', 'ee_2']);

    const filteredLarge = selectFlowCellPackages(items, { roleFilter: '结构工程师' });
    expect(filteredLarge.isCollapsible).toBe(true);
    expect(filteredLarge.visible).toHaveLength(6);
    expect(filteredLarge.hiddenCount).toBe(3);
  });

  it('preserves selectedPkgId under roleFilter in >6 cells and exposes expand toggle when 0 items match roleFilter', () => {
    const items: ActivityPackage[] = [
      ...Array.from({ length: 9 }, (_, i) =>
        makePkg(`me_${i}`, `结构项 ${i}`, { role: '结构工程师', status: 'finished' }),
      ),
      ...Array.from({ length: 3 }, (_, i) =>
        makePkg(`ee_${i}`, `硬件项 ${i}`, { role: '硬件工程师', status: 'finished' }),
      ),
    ];

    // 1. roleFilter matches 3 items, while selectedPkgId points to a non-matching item (me_4):
    // selectedPkgId MUST NOT be silently swallowed!
    const keptSelected = selectFlowCellPackages(items, {
      roleFilter: '硬件工程师',
      selectedPkgId: 'me_4',
    });
    expect(keptSelected.isCollapsible).toBe(false);
    expect(keptSelected.visible.map((p) => p.id)).toEqual(['me_4', 'ee_0', 'ee_1', 'ee_2']);

    // 2. roleFilter matches 0 items in a 12-item cell (no selection):
    // collapsed shows toggle "+ 展开其余 12 项"; expanded reveals all 12 dimmed items consistently
    const zeroCollapsed = selectFlowCellPackages(items, { roleFilter: '软件工程师' });
    expect(zeroCollapsed.isCollapsible).toBe(true);
    expect(zeroCollapsed.visible).toHaveLength(0);
    expect(zeroCollapsed.hiddenCount).toBe(12);

    const zeroExpanded = selectFlowCellPackages(items, {
      roleFilter: '软件工程师',
      expanded: true,
    });
    expect(zeroExpanded.isCollapsible).toBe(true);
    expect(zeroExpanded.visible).toHaveLength(12);
    expect(zeroExpanded.hiddenCount).toBe(12);

    // 3. roleFilter matches 0 items, WITH selectedPkgId in that cell:
    // keeps selectedPkgId visible and collapses remaining 11 items behind toggle
    const zeroWithSelected = selectFlowCellPackages(items, {
      roleFilter: '软件工程师',
      selectedPkgId: 'me_7',
    });
    expect(zeroWithSelected.isCollapsible).toBe(true);
    expect(zeroWithSelected.visible.map((p) => p.id)).toEqual(['me_7']);
    expect(zeroWithSelected.hiddenCount).toBe(11);

    // 4. roleFilter matches 9 items (>6) WITH selectedPkgId on a non-matching item (ee_2):
    // selectedPkgId stays visible inside the collapsed priority slice!
    const largeWithSelected = selectFlowCellPackages(items, {
      roleFilter: '结构工程师',
      selectedPkgId: 'ee_2',
    });
    expect(largeWithSelected.isCollapsible).toBe(true);
    expect(largeWithSelected.visible).toHaveLength(6);
    expect(largeWithSelected.visible.map((p) => p.id)).toContain('ee_2');
  });
});


it('keeps reviews and activities from legacy functional lanes in the same drawer lookup', () => {
  const node = makePkg('test', '功能验证').nodes[0]!;
  const legacy = { ...node, bd: 'qa', s: 'wait' } as unknown as WorkflowNode;
  const review = { ...legacy, k: 'review', pk: '转产评审', t: 'TR', g: 1, pr: [legacy.k] };
  const workflow = { stages: ['验证', '发布'], nodes: [legacy, review], hidden_dummy: 0 };
  const { pkgById, pkgList } = buildPackages(workflow);
  expect(getCurrentStage(workflow)).toBe('验证');
  expect(pkgList).toHaveLength(2);
  expect(pkgById['验证|gate|转产评审']).toMatchObject({ isGate: true, pre: ['验证|qa|功能验证'] });
  expect(pkgById['验证|qa|功能验证']?.nodes[0]).toBe(legacy);
});
