// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  CANONICAL_SPAN_LINES,
  classifySpanQuadrant,
  computeSpanPoints,
  normalizeCanonicalLineCode,
  PLAN_SPAN_STYLE_ID,
  PlanSpanMatrix,
  SPAN_QUADRANTS,
  type SpanBusinessCaseInput,
  type SpanLineFinancialInput,
  type SpanLineInput,
  type SpanProductInput,
  type SpanScoreEntry,
} from '../src/client/plan-span';

const SAMPLE_LINES: SpanLineInput[] = [
  { lineCode: 'EL', displayName: '电声产品线' },
  { lineCode: 'IM', displayName: '声像产品线' },
  { lineCode: 'NO', displayName: '噪声产品线' },
  { lineCode: 'DA', displayName: '数采产品线' },
  { lineCode: 'SE', displayName: '传感产品线' },
];

const SAMPLE_PRODUCTS: SpanProductInput[] = [
  {
    id: 101,
    product_code: 'EL-200',
    display_name: '电声分析仪 Pro',
    lifecycle_kind: 'formal',
    lifecycle_stage: 'on_sale',
    planning_line_code: 'L1',
    parent_line_name: '电声产品线',
    linked_project_count: 4,
    revenue_k: 8200,
  },
  {
    id: 102,
    product_code: 'IM-310',
    display_name: '工业声像仪二代',
    lifecycle_kind: 'formal',
    lifecycle_stage: 'developing',
    planning_line_code: 'IM',
    parent_line_name: '声像产品线',
    linked_project_count: 3,
    revenue_k: 3400,
  },
  {
    id: 103,
    product_code: 'NO-105',
    display_name: '环境噪声监测站',
    lifecycle_kind: 'formal',
    lifecycle_stage: 'on_sale',
    planning_line_code: 'L3',
    parent_line_name: '噪声产品线',
    linked_project_count: 2,
    revenue_k: 5100,
  },
  {
    id: 104,
    product_code: 'DA-400',
    display_name: '便携数采终端',
    lifecycle_kind: 'candidate',
    lifecycle_stage: 'planning',
    planning_line_code: 'DA',
    parent_line_name: '数采产品线',
    linked_project_count: 1,
    revenue_k: null,
  },
  {
    id: 105,
    product_code: 'SE-090',
    display_name: '一代工业传感器',
    lifecycle_kind: 'formal',
    lifecycle_stage: 'eol',
    planning_line_code: 'SE',
    parent_line_name: '传感产品线',
    linked_project_count: 0,
    revenue_k: 950,
  },
];

const SAMPLE_BUSINESS_CASES: SpanBusinessCaseInput[] = [
  {
    id: 1,
    product_id: 101,
    project_code: 'EL-200',
    product_line: 'L1',
    title: '电声分析仪 Pro 商业论证',
    rd_capex_k: 1200,
    rd_opex_k: 800,
  },
  {
    id: 2,
    product_id: 102,
    project_code: 'IM-310',
    product_line: 'IM',
    title: '工业声像仪二代 商业论证',
    rd_capex_k: 900,
    rd_opex_k: 600,
  },
  {
    id: 3,
    product_id: null,
    project_code: 'BC-DA-NEXT',
    product_line: 'L4',
    title: '新一代高速数采平台',
    rd_capex_k: 500,
    rd_opex_k: 450,
  },
];

const SAMPLE_LINE_FINANCIALS: SpanLineFinancialInput[] = [
  { lineCode: 'L1', lineName: '电声产品线', metrics: { net_revenue_k: 18500 } },
  { lineCode: 'L2', lineName: '声像产品线', metrics: { net_revenue_k: 6400 } },
  { lineCode: 'L3', lineName: '噪声产品线', metrics: { net_revenue_k: 11200 } },
  { lineCode: 'L5', lineName: '传感产品线', metrics: { net_revenue_k: 1800 } },
];

const SAMPLE_LINE_SCORES: SpanScoreEntry[] = [
  {
    targetType: 'line',
    targetKey: 'L1',
    marketAttractiveness: 82,
    competitivePosition: 78,
    note: '市场需求稳步扩张且核心声学算法领先',
  },
  {
    targetType: 'line',
    targetKey: 'IM',
    marketAttractiveness: 86,
    competitivePosition: 34,
    note: '工业声学成像赛道高增长，需补齐阵列产能',
  },
  {
    targetType: 'line',
    targetKey: 'NO',
    marketAttractiveness: 36,
    competitivePosition: 74,
    note: '成熟细分市场份额稳固，现金流良好',
  },
  {
    targetType: 'line',
    targetKey: 'SE',
    marketAttractiveness: 22,
    competitivePosition: 28,
    note: '低端红海竞争激烈，建议有序收缩',
  },
  // L4 intentionally omitted -> must stay in 待评估 (zero fake coordinates!)
];

const SAMPLE_PRODUCT_SCORES: SpanScoreEntry[] = [
  {
    targetType: 'product',
    targetKey: 'EL-200',
    marketAttractiveness: 88,
    competitivePosition: 80,
  },
  {
    targetType: 'product',
    targetKey: 'IM-310',
    marketAttractiveness: 75,
    competitivePosition: 40,
  },
  {
    targetType: 'product',
    targetKey: 'SE-090',
    marketAttractiveness: 20,
    competitivePosition: 25,
  },
  // Partial score (only one axis) -> MUST stay in 待评估, NEVER fabricate missing axis
  {
    targetType: 'product',
    targetKey: 'NO-105',
    marketAttractiveness: null,
    competitivePosition: 68,
  },
];

beforeAll(() => {
  HTMLElement.prototype.scrollIntoView ??= vi.fn();
});

afterEach(() => {
  cleanup();
});

describe('computeSpanPoints & pure IPD SPAN model', () => {
  it('classifies all 4 IPD SPAN quadrants and 50/50 boundaries accurately', () => {
    expect(classifySpanQuadrant(75, 80)).toBe('grow_invest');
    expect(classifySpanQuadrant(50, 50)).toBe('grow_invest');
    expect(classifySpanQuadrant(100, 100)).toBe('grow_invest');

    expect(classifySpanQuadrant(49.9, 50)).toBe('acquire_skills');
    expect(classifySpanQuadrant(20, 85)).toBe('acquire_skills');

    expect(classifySpanQuadrant(50, 49.9)).toBe('harvest_cash');
    expect(classifySpanQuadrant(78, 30)).toBe('harvest_cash');

    expect(classifySpanQuadrant(49.9, 49.9)).toBe('avoid_exit');
    expect(classifySpanQuadrant(0, 0)).toBe('avoid_exit');

    expect(SPAN_QUADRANTS.grow_invest.label).toBe('增长/投资（明星）');
    expect(SPAN_QUADRANTS.acquire_skills.label).toBe('技能获取（机会）');
    expect(SPAN_QUADRANTS.harvest_cash.label).toBe('收获/现金牛');
    expect(SPAN_QUADRANTS.avoid_exit.label).toBe('避免/退出');
  });

  it('normalizes canonical 5 product line aliases deterministically', () => {
    expect(CANONICAL_SPAN_LINES.map((l) => l.label)).toEqual([
      'L1/EL 电声',
      'L2/IM 声像',
      'L3/NO 噪声',
      'L4/DA 数采',
      'L5/SE 传感',
    ]);
    expect(normalizeCanonicalLineCode('L1')).toBe('L1');
    expect(normalizeCanonicalLineCode('EL')).toBe('L1');
    expect(normalizeCanonicalLineCode('电声产品线')).toBe('L1');
    expect(normalizeCanonicalLineCode('L2/IM 声像')).toBe('L2');
    expect(normalizeCanonicalLineCode('LINE-NO')).toBe('L3');
    expect(normalizeCanonicalLineCode('daq')).toBe('L4');
    expect(normalizeCanonicalLineCode('传感器')).toBe('L5');
    expect(normalizeCanonicalLineCode('UNKNOWN-LINE')).toBeNull();
  });

  it('honestly routes NULL, partial, and out-of-range scores to pending without inventing fake coordinates', () => {
    const res = computeSpanPoints({
      viewMode: 'line',
      products: SAMPLE_PRODUCTS,
      productLines: SAMPLE_LINES,
      businessCases: SAMPLE_BUSINESS_CASES,
      lineFinancials: SAMPLE_LINE_FINANCIALS,
      spanScores: [
        ...SAMPLE_LINE_SCORES,
        // Out-of-range invalid score on L4 must be rejected -> stays pending!
        { targetType: 'line', targetKey: 'L4', marketAttractiveness: 140, competitivePosition: 50 },
      ],
      financialsRestricted: false,
    });

    expect(res.plotted).toHaveLength(4);
    expect(res.pending).toHaveLength(1);
    expect(res.pending[0]?.targetKey).toBe('L4');
    expect(res.pending[0]?.label).toBe('L4/DA 数采');
    expect(res.pending[0]?.marketAttractiveness).toBeNull();
    expect(res.pending[0]?.competitivePosition).toBe(50);
    expect(res.pending[0]?.missingDimensions).toEqual(['marketAttractiveness']);

    expect(res.quadrantCounts).toEqual({
      grow_invest: 1,
      acquire_skills: 1,
      harvest_cash: 1,
      avoid_exit: 1,
    });

    // When ALL scores are empty, zero bubbles are fabricated
    const allNull = computeSpanPoints({
      viewMode: 'line',
      products: SAMPLE_PRODUCTS,
      productLines: SAMPLE_LINES,
      spanScores: [],
    });
    expect(allNull.plotted).toHaveLength(0);
    expect(allNull.pending).toHaveLength(5);
  });

  it('does not assign combined revenue to a matching line in SPAN', () => {
    const result = computeSpanPoints({
      viewMode: 'line',
      products: SAMPLE_PRODUCTS,
      productLines: SAMPLE_LINES,
      lineFinancials: [
        ...SAMPLE_LINE_FINANCIALS,
        { isCombinedGroup: true, lineName: '示例组（电声、传感）', metrics: { net_revenue_k: 9000 } },
      ],
      spanScores: SAMPLE_LINE_SCORES,
      financialsRestricted: false,
    });
    expect(result.plotted.find((p) => p.targetKey === 'L1')?.revenueK).toBe(18500);
    expect(result.plotted.find((p) => p.targetKey === 'L5')?.revenueK).toBe(1800);
  });

  it('masks revenue/investment and switches bubble sizing when financialsRestricted=true', () => {
    const authorized = computeSpanPoints({
      viewMode: 'line',
      products: SAMPLE_PRODUCTS,
      productLines: SAMPLE_LINES,
      businessCases: SAMPLE_BUSINESS_CASES,
      lineFinancials: SAMPLE_LINE_FINANCIALS,
      spanScores: SAMPLE_LINE_SCORES,
      financialsRestricted: false,
    });

    expect(authorized.sizeBasis).toBe('revenue_k');
    const l1Auth = authorized.plotted.find((p) => p.targetKey === 'L1')!;
    const l5Auth = authorized.plotted.find((p) => p.targetKey === 'L5')!;
    expect(l1Auth.revenueK).toBe(18500);
    expect(l1Auth.plannedInvestmentK).toBe(2000);
    expect(l1Auth.radiusPx).toBeGreaterThan(l5Auth.radiusPx);

    const restricted = computeSpanPoints({
      viewMode: 'line',
      products: SAMPLE_PRODUCTS,
      productLines: SAMPLE_LINES,
      businessCases: SAMPLE_BUSINESS_CASES,
      lineFinancials: SAMPLE_LINE_FINANCIALS,
      spanScores: SAMPLE_LINE_SCORES,
      financialsRestricted: true,
    });

    expect(restricted.sizeBasis).toBe('governed_count');
    for (const pt of restricted.plotted) {
      expect(pt.revenueK).toBeNull();
      expect(pt.plannedInvestmentK).toBeNull();
      expect(pt.sizeMetricBasis).toBe('governed_count');
    }
    for (const item of restricted.pending) {
      expect(item.revenueK).toBeNull();
      expect(item.plannedInvestmentK).toBeNull();
    }
  });

  it('supports product view (products + standalone business cases) and line filtering', () => {
    const productRes = computeSpanPoints({
      viewMode: 'product',
      products: SAMPLE_PRODUCTS,
      businessCases: SAMPLE_BUSINESS_CASES,
      spanScores: SAMPLE_PRODUCT_SCORES,
      financialsRestricted: false,
    });

    // 3 fully scored products (EL-200, IM-310, SE-090); 3 pending (NO-105 partial, DA-400 null, BC-DA-NEXT standalone BC)
    expect(productRes.plotted.map((p) => p.targetKey).sort()).toEqual(['EL-200', 'IM-310', 'SE-090']);
    expect(productRes.pending.map((p) => p.targetKey).sort()).toEqual(['BC-DA-NEXT', 'DA-400', 'NO-105']);

    // Partial score on NO-105 keeps missingDimensions accurate
    const no105 = productRes.pending.find((p) => p.targetKey === 'NO-105')!;
    expect(no105.missingDimensions).toEqual(['marketAttractiveness']);
    expect(no105.competitivePosition).toBe(68);

    // Filter to L4 only
    const l4Only = computeSpanPoints({
      viewMode: 'product',
      products: SAMPLE_PRODUCTS,
      businessCases: SAMPLE_BUSINESS_CASES,
      spanScores: SAMPLE_PRODUCT_SCORES,
      selectedLines: ['L4'],
    });
    expect(l4Only.plotted).toHaveLength(0);
    expect(l4Only.pending.map((p) => p.targetKey).sort()).toEqual(['BC-DA-NEXT', 'DA-400']);
  });
});

describe('PlanSpanMatrix interactive UI component', () => {
  it('renders 4-quadrant SVG with crisp 1px solid gridlines (zero dashed lines), quadrant labels, and honest pending tray', () => {
    const { container } = render(
      <PlanSpanMatrix
        products={SAMPLE_PRODUCTS}
        productLines={SAMPLE_LINES}
        businessCases={SAMPLE_BUSINESS_CASES}
        lineFinancials={SAMPLE_LINE_FINANCIALS}
        spanScores={SAMPLE_LINE_SCORES}
        financialsRestricted={false}
        canWrite={true}
      />,
    );

    // All 4 standard IPD SPAN quadrant labels present on SVG & summary
    expect(container.textContent).toContain('增长/投资（明星）');
    expect(container.textContent).toContain('技能获取（机会）');
    expect(container.textContent).toContain('收获/现金牛');
    expect(container.textContent).toContain('避免/退出');
    expect(container.textContent).toContain('市场吸引力（0–100）');
    expect(container.textContent).toContain('竞争地位（0–100）');

    // Crisp 1px solid gridlines only — zero stroke-dasharray anywhere in SVG
    const svg = container.querySelector('[data-span-svg="true"]')!;
    expect(svg).toBeTruthy();
    expect(svg.querySelectorAll('[stroke-dasharray]').length).toBe(0);

    // 4 real plotted bubbles + 1 honest pending item (L4/DA 数采)
    const bubbles = container.querySelectorAll('[data-span-bubble]');
    expect(bubbles).toHaveLength(4);
    expect(container.querySelector('[data-span-bubble="L4"]')).toBeNull();

    const tray = container.querySelector('[data-span-pending-tray="true"]')!;
    expect(tray.textContent).toContain('待评估（未接入 SPAN 评分）');
    expect(tray.querySelector('[data-span-pending-item="L4"]')).toBeTruthy();

    // Pure text-only Segmented Tabs (zero icons inside tab buttons)
    const tabs = container.querySelectorAll('[role="tab"]');
    expect(tabs).toHaveLength(2);
    expect(tabs[0]?.textContent).toBe('产品线视图');
    expect(tabs[1]?.textContent).toBe('产品视图');
    for (const tab of tabs) {
      expect(tab.querySelector('svg')).toBeNull();
    }
  });

  it('opens bubble detail summary card with recommendation & supports onOpenProduct drill-down', () => {
    const onOpenProduct = vi.fn();
    const { container } = render(
      <PlanSpanMatrix
        products={SAMPLE_PRODUCTS}
        productLines={SAMPLE_LINES}
        businessCases={SAMPLE_BUSINESS_CASES}
        lineFinancials={SAMPLE_LINE_FINANCIALS}
        spanScores={SAMPLE_LINE_SCORES}
        financialsRestricted={false}
        canWrite={true}
        onOpenProduct={onOpenProduct}
      />,
    );

    const l1Bubble = container.querySelector('[data-span-bubble="L1"]') as Element;
    expect(l1Bubble).toBeTruthy();
    fireEvent.click(l1Bubble);

    const detail = container.querySelector('[data-span-detail-card="L1"]')!;
    expect(detail).toBeTruthy();
    expect(detail.textContent).toContain('L1/EL 电声');
    expect(detail.textContent).toContain('增长/投资（明星）');
    expect(detail.textContent).toContain('82 / 100');
    expect(detail.textContent).toContain('78 / 100');
    expect(detail.textContent).toContain('重点投入');
    expect(detail.textContent).toContain('¥18,500k');
    expect(detail.textContent).toContain('¥2,000k');

    fireEvent.click(screen.getByRole('button', { name: /查看产品详情/ }));
    expect(onOpenProduct).toHaveBeenCalledWith('101');
  });

  it('enforces financial restriction masking when financialsRestricted=true', () => {
    const { container } = render(
      <PlanSpanMatrix
        products={SAMPLE_PRODUCTS}
        productLines={SAMPLE_LINES}
        businessCases={SAMPLE_BUSINESS_CASES}
        lineFinancials={SAMPLE_LINE_FINANCIALS}
        spanScores={SAMPLE_LINE_SCORES}
        financialsRestricted={true}
        canWrite={false}
      />,
    );

    expect(container.querySelector('[data-financials-restricted="true"]')).toBeTruthy();
    expect(container.querySelector('[data-span-size-basis="governed_count"]')).toBeTruthy();
    expect(container.textContent).toContain('气泡大小：受管产品/项目数');

    // Click L1 bubble -> financial metrics MUST NOT render
    fireEvent.click(container.querySelector('[data-span-bubble="L1"]')!);
    const detail = container.querySelector('[data-span-detail-card="L1"]')!;
    expect(detail).toBeTruthy();
    expect(detail.querySelector('[data-span-financial-metric]')).toBeNull();
    expect(container.textContent).not.toContain('¥');
    expect(container.textContent).not.toContain('18,500');
    expect(container.textContent).not.toContain('商业论证计划投入');

    // Read-only role cannot see inline write button in pending tray
    expect(screen.queryByRole('button', { name: '录入评分' })).toBeNull();
    expect(container.textContent).toContain('仅授权角色可录入');
  });

  it('supports 1-click inline score entry with validation, onSaveSpanScore emission, and immediate matrix plotting', async () => {
    const onSaveSpanScore = vi.fn().mockResolvedValue(undefined);
    const { container } = render(
      <PlanSpanMatrix
        products={SAMPLE_PRODUCTS}
        productLines={SAMPLE_LINES}
        businessCases={SAMPLE_BUSINESS_CASES}
        spanScores={SAMPLE_LINE_SCORES}
        financialsRestricted={true}
        canWrite={true}
        onSaveSpanScore={onSaveSpanScore}
      />,
    );

    // L4 starts in pending tray
    expect(container.querySelector('[data-span-pending-item="L4"]')).toBeTruthy();
    expect(container.querySelector('[data-span-bubble="L4"]')).toBeNull();

    // Open inline form
    fireEvent.click(screen.getByRole('button', { name: '录入评分' }));
    const attrInput = screen.getByLabelText('市场吸引力评分') as HTMLInputElement;
    const compInput = screen.getByLabelText('竞争地位评分') as HTMLInputElement;
    const noteInput = screen.getByLabelText('SPAN 评估依据') as HTMLInputElement;

    // Invalid out-of-range score triggers validation alert without emitting callback
    fireEvent.change(attrInput, { target: { value: '120' } });
    fireEvent.change(compInput, { target: { value: '60' } });
    fireEvent.click(screen.getByRole('button', { name: '保存评分' }));
    expect(screen.getByRole('alert').textContent).toContain('0–100');
    expect(onSaveSpanScore).not.toHaveBeenCalled();

    // Enter valid scores -> live quadrant preview appears -> submit
    fireEvent.change(attrInput, { target: { value: '76' } });
    fireEvent.change(compInput, { target: { value: '62' } });
    fireEvent.change(noteInput, { target: { value: '高通道数采订单增长快' } });
    expect(container.textContent).toContain('象限预览：增长/投资（明星）');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '保存评分' }));
    });

    await waitFor(() => {
      expect(onSaveSpanScore).toHaveBeenCalledWith({
        targetType: 'line',
        targetKey: 'L4',
        targetLabel: 'L4/DA 数采',
        lineCode: 'L4',
        marketAttractiveness: 76,
        competitivePosition: 62,
        note: '高通道数采订单增长快',
      });
    });

    // L4 moves out of pending tray and onto the 4-quadrant SVG matrix
    expect(container.querySelector('[data-span-pending-item="L4"]')).toBeNull();
    expect(container.querySelector('[data-span-bubble="L4"]')).toBeTruthy();
    expect(container.querySelector('[data-span-detail-card="L4"]')).toBeTruthy();
  });

  it('switches between 产品线视图 and 产品视图 and filters by canonical 5 product lines via WorkbenchFacetedFilter', async () => {
    const { container } = render(
      <PlanSpanMatrix
        products={SAMPLE_PRODUCTS}
        productLines={SAMPLE_LINES}
        businessCases={SAMPLE_BUSINESS_CASES}
        spanScores={[...SAMPLE_LINE_SCORES, ...SAMPLE_PRODUCT_SCORES]}
        financialsRestricted={false}
        canWrite={true}
      />,
    );

    // Switch to 产品视图 via Segmented Tabs
    const productTab = screen.getByRole('tab', { name: '产品视图' });
    fireEvent.click(productTab);
    expect(container.querySelector('[data-view-mode="product"]')).toBeTruthy();
    expect(container.querySelectorAll('[data-span-bubble]')).toHaveLength(3);
    expect(container.querySelectorAll('[data-span-pending-item]')).toHaveLength(3);

    // Open WorkbenchFacetedFilter ("产品线") and filter to L1/EL 电声
    const filterBtn = screen.getByRole('button', { name: /产品线/ });
    await act(async () => {
      fireEvent.click(filterBtn);
    });

    const l1Option = Array.from(
      document.querySelectorAll<HTMLElement>('[role="option"], [cmdk-item]'),
    ).find((el) => el.textContent?.includes('L1/EL 电声'));
    expect(l1Option).toBeTruthy();

    await act(async () => {
      l1Option!.click();
    });

    // Only L1 product (EL-200) remains plotted; pending tray has 0 items
    expect(container.querySelectorAll('[data-span-bubble]')).toHaveLength(1);
    expect(container.querySelector('[data-span-bubble="EL-200"]')).toBeTruthy();
    expect(container.querySelectorAll('[data-span-pending-item]')).toHaveLength(0);
  });

  it('renders cleanly in both Light and Dark themes with semantic-only CSS tokens (zero hex colors, zero dashed rules)', () => {
    const { container, rerender } = render(
      <PlanSpanMatrix
        products={SAMPLE_PRODUCTS}
        productLines={SAMPLE_LINES}
        spanScores={SAMPLE_LINE_SCORES}
        theme="light"
      />,
    );

    expect(container.querySelector('[data-theme="light"]')).toBeTruthy();

    rerender(
      <PlanSpanMatrix
        products={SAMPLE_PRODUCTS}
        productLines={SAMPLE_LINES}
        spanScores={SAMPLE_LINE_SCORES}
        theme="dark"
      />,
    );
    expect(container.querySelector('[data-theme="dark"]')).toBeTruthy();

    const styleEl = document.getElementById(PLAN_SPAN_STYLE_ID);
    expect(styleEl).toBeTruthy();

    // Verify co-located ?raw CSS source uses semantic theme tokens only (Vitest stubs CSS imports)
    const css = readFileSync(
      resolve(__dirname, '../src/client/plan-span/plan-span.css'),
      'utf8',
    );
    const cssWithoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(cssWithoutComments).toContain('[data-theme="dark"]');
    expect(cssWithoutComments).not.toMatch(/#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b/i);
    expect(cssWithoutComments).not.toMatch(/\bdashed\b/i);
    expect(cssWithoutComments).not.toMatch(/--cs-/);
    expect(cssWithoutComments).not.toMatch(/--sw-chart-/);
  });

  it('supports keyboard selection and updating an existing plotted bubble score inline', async () => {
    const onSaveSpanScore = vi.fn().mockResolvedValue(undefined);
    const { container } = render(
      <PlanSpanMatrix
        products={SAMPLE_PRODUCTS}
        productLines={SAMPLE_LINES}
        spanScores={SAMPLE_LINE_SCORES}
        canWrite={true}
        onSaveSpanScore={onSaveSpanScore}
      />,
    );

    const seBubble = container.querySelector('[data-span-bubble="L5"]') as Element;
    expect(seBubble.getAttribute('data-quadrant')).toBe('avoid_exit');
    fireEvent.keyDown(seBubble, { key: 'Enter' });

    const detail = container.querySelector('[data-span-detail-card="L5"]')!;
    expect(detail).toBeTruthy();
    expect(detail.textContent).toContain('避免/退出');

    fireEvent.click(screen.getByRole('button', { name: /调整评分/ }));
    fireEvent.change(screen.getByLabelText('市场吸引力评分'), { target: { value: '68' } });
    fireEvent.change(screen.getByLabelText('竞争地位评分'), { target: { value: '35' } });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '保存评分' }));
    });

    await waitFor(() => {
      expect(onSaveSpanScore).toHaveBeenCalledWith(
        expect.objectContaining({
          targetType: 'line',
          targetKey: 'L5',
          marketAttractiveness: 68,
          competitivePosition: 35,
        }),
      );
    });

    // Quadrant updates from avoid_exit to acquire_skills
    expect(
      container.querySelector('[data-span-bubble="L5"]')?.getAttribute('data-quadrant'),
    ).toBe('acquire_skills');
  });
});
