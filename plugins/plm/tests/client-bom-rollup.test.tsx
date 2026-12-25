// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { waitFor } from '@testing-library/react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BomRollupResult } from '../src/shared/bom-rollup/index';
import {
  BomRollupPanel,
  type BomRollupApiClient,
} from '../src/client/bom-rollup/index';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.restoreAllMocks();
});

function setNativeValue(
  element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  value: string,
) {
  const proto =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : element instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

function assertNoColoredBorderLeft(el: HTMLElement) {
  const all = el.querySelectorAll<HTMLElement>('*');
  for (const node of all) {
    const inlineStyle = node.getAttribute('style') ?? '';
    expect(inlineStyle, 'DOM must not use colored border-left stripe').not.toMatch(
      /border-left\s*:/i,
    );
  }
}

function makeRollupFixture(canManageCosts: boolean): BomRollupResult {
  return {
    summary: {
      product_sap_code: '7001002758',
      product_name: '测试设备防爆旗舰整机',
      bom_status: 'complete',
      selected_bom_key: '7001002758::1000::1::01',
      selected_plant: '1000',
      depth_truncated: false,
      max_depth_reached: 4,
      cycle_detected: false,
      cycle_paths: [],
      invalid_cost_codes: [],
      total_bom_lines: 18,
      unique_leaf_parts: 4,
      costed_leaf_parts: 3,
      missing_cost_count: 1,
      rolled_up_target_cost_cny: canManageCosts ? 1920.5 : null,
      cost_redacted_reason: canManageCosts ? null : 'role_restricted_exact_cost',
      target_bom_cost_cny: canManageCosts ? 1800 : null,
      cost_variance_cny: canManageCosts ? 120.5 : null,
      cost_variance_pct: canManageCosts ? 6.69 : null,
      cost_variance_band: 'over_minor',
      cost_coverage_pct: 75,
      risk_score: 62,
      health_grade: 'C',
      eol_part_count: 1,
      single_source_count: 2,
      ex_critical_count: 1,
      cbb_reuse_pct: 50,
      computed_at: '2026-12-10T09:00:00.000Z',
    },
    target_record: {
      id: 1,
      product_sap_code: '7001002758',
      target_bom_cost_cny: canManageCosts ? 1800 : null,
      source_basis: 'target_budget',
      basis_ref: 'BUDGET-2026-001',
      last_rollup_cost_cny: canManageCosts ? 1920.5 : null,
      cost_coverage_pct: 75,
      risk_score: 62,
      single_source_count: 2,
      eol_part_count: 1,
      ex_critical_count: 1,
      cbb_reuse_pct: 50,
      snapshot_at: '2026-12-10T09:00:00.000Z',
      lock_version: 2,
      updated_by_name: 'PLM管理员',
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-10T09:00:00.000Z',
    },
    sub_assemblies: [
      {
        sap_code: '7006001136',
        name: '测量阵列主板 PCBA',
        level: 1,
        qty_per_unit: 1,
        rolled_up_cost_cny: 1500,
        cost_share_pct: 78.1,
        leaf_part_count: 2,
        costed_leaf_count: 2,
        risk_count: 1,
      },
    ],
    top_cost_contributors: [
      {
        sap_code: '7004008936',
        name: '防爆本安核心传感器模组',
        category: '传感器模组',
        cost_tier: 'key_component',
        source_basis: 'target_budget',
        total_qty_per_unit: 2,
        unit: '套',
        target_unit_cost_cny: canManageCosts ? 600 : null,
        extended_cost_cny: canManageCosts ? 1200 : null,
        cost_share_pct: canManageCosts ? 62.48 : null,
        share_band: 'high',
        risk_flags: ['single_source', 'ex_critical'],
      },
      {
        sap_code: '7004001257',
        name: '停产时钟驱动芯片',
        category: '电子元器件',
        cost_tier: 'high',
        source_basis: 'engineering_estimate',
        total_qty_per_unit: 1,
        unit: '颗',
        target_unit_cost_cny: canManageCosts ? 500 : null,
        extended_cost_cny: canManageCosts ? 500 : null,
        cost_share_pct: canManageCosts ? 26.03 : null,
        share_band: 'high',
        risk_flags: ['eol_frozen', 'single_source'],
      },
    ],
    heatmap_items: [
      {
        sap_code: '7004001257',
        name: '停产时钟驱动芯片',
        unit: '颗',
        category: '电子元器件',
        reuse_grade: '停产禁选',
        preferred_grade: '停产禁选',
        lifecycle: '已停用/冻结',
        min_level: 2,
        max_level: 2,
        occurrences: 1,
        total_qty_per_unit: 1,
        target_unit_cost_cny: canManageCosts ? 500 : null,
        extended_cost_cny: canManageCosts ? 500 : null,
        cost_share_pct: canManageCosts ? 26.03 : null,
        cost_tier: 'high',
        source_basis: 'engineering_estimate',
        effective_year: 2026,
        notes: canManageCosts ? '工程估算参考' : null,
        cost_lock_version: canManageCosts ? 1 : null,
        valid_avl_count: 0,
        active_substitute_count: 0,
        is_eol_frozen: true,
        is_single_source: true,
        is_ex_critical: false,
        is_missing_cost: false,
        is_cbb_reuse: false,
        ex_signals: [],
        risk_flags: ['eol_frozen', 'single_source'],
        risk_severity: 'critical',
      },
      {
        sap_code: '7004008936',
        name: '防爆本安核心传感器模组',
        unit: '套',
        category: '传感器模组',
        reuse_grade: 'CBB 复用',
        preferred_grade: 'CBB',
        lifecycle: '已发布',
        min_level: 2,
        max_level: 3,
        occurrences: 2,
        total_qty_per_unit: 2,
        target_unit_cost_cny: canManageCosts ? 600 : null,
        extended_cost_cny: canManageCosts ? 1200 : null,
        cost_share_pct: canManageCosts ? 62.48 : null,
        cost_tier: 'key_component',
        source_basis: 'target_budget',
        effective_year: 2026,
        notes: null,
        cost_lock_version: canManageCosts ? 3 : null,
        valid_avl_count: 1,
        active_substitute_count: 0,
        is_eol_frozen: false,
        is_single_source: true,
        is_ex_critical: true,
        is_missing_cost: false,
        is_cbb_reuse: true,
        ex_signals: ['禁替锁:ex_proof_cdf(CNEx26.1001X)'],
        risk_flags: ['single_source', 'ex_critical'],
        risk_severity: 'critical',
      },
      {
        sap_code: '7004003435',
        name: '未估价铝合金壳体',
        unit: '件',
        category: '结构件',
        reuse_grade: '专用件',
        preferred_grade: null,
        lifecycle: 'WIP',
        min_level: 1,
        max_level: 1,
        occurrences: 1,
        total_qty_per_unit: 1,
        target_unit_cost_cny: null,
        extended_cost_cny: null,
        cost_share_pct: canManageCosts ? 0 : null,
        cost_tier: null,
        source_basis: null,
        effective_year: null,
        notes: null,
        cost_lock_version: null,
        valid_avl_count: 2,
        active_substitute_count: 1,
        is_eol_frozen: false,
        is_single_source: false,
        is_ex_critical: false,
        is_missing_cost: true,
        is_cbb_reuse: false,
        ex_signals: [],
        risk_flags: ['missing_cost'],
        risk_severity: 'low',
      },
    ],
    can_manage_costs: canManageCosts,
    snapshot_saved: false,
  };
}

function makeMockApi(canManageCosts: boolean): BomRollupApiClient {
  const fixture = makeRollupFixture(canManageCosts);
  return {
    calculateRollup: vi.fn().mockResolvedValue(fixture),
    saveSnapshot: vi.fn().mockResolvedValue({ ...fixture, snapshot_saved: true }),
    listBomCostTargets: vi.fn().mockResolvedValue({
      total: 1,
      items: fixture.target_record ? [fixture.target_record] : [],
    }),
    upsertBomCostTarget: vi.fn().mockResolvedValue({
      record: fixture.target_record!,
      created: false,
    }),
    listPartTargetCosts: vi.fn().mockResolvedValue({ total: 0, items: [] }),
    upsertPartTargetCost: vi.fn().mockResolvedValue({
      record: {
        id: 10,
        sap_code: '7004003435',
        target_unit_cost_cny: 88,
        cost_tier: 'medium',
        source_basis: 'engineering_estimate',
        basis_ref: 'EST-2026-001',
        effective_year: 2026,
        notes: '公开加工行情参考',
        lock_version: 1,
        updated_by_name: 'PLM管理员',
        created_at: '2026-12-10T09:00:00.000Z',
        updated_at: '2026-12-10T09:00:00.000Z',
      },
      created: true,
    }),
  };
}

describe('BomRollupPanel UI & Static Constraints', () => {
  it('enforces zero antd imports, zero border-left stripes, and < 550 lines per .tsx file', () => {
    const clientDir = path.resolve(__dirname, '../src/client/bom-rollup');
    const files = fs.readdirSync(clientDir).filter((f) => /\.(ts|tsx)$/.test(f));
    expect(files.length).toBeGreaterThanOrEqual(4);

    for (const file of files) {
      const content = fs.readFileSync(path.join(clientDir, file), 'utf8');
      expect(content, `${file} must not import antd`).not.toMatch(/from\s+['"]antd['"]/);
      expect(content, `${file} must not use borderLeft stripe`).not.toMatch(/borderLeft/i);
      if (file.endsWith('.tsx')) {
        const lineCount = content.split(/\r?\n/).length;
        expect(lineCount, `${file} exceeds 550-line limit`).toBeLessThan(550);
      }
    }
  });

  it('renders 4 KPI cards, Top 10 cost bars, risk heatmap table, and hides edit actions in read-only mode', async () => {
    const api = makeMockApi(false);

    await act(async () => {
      root.render(
        <BomRollupPanel api={api} initialProductSapCode="7001002758" />,
      );
    });

    expect(api.calculateRollup).toHaveBeenCalledWith({ product_sap_code: '7001002758' });

    const kpiGrid = container.querySelector('[data-testid="bom-rollup-kpi-grid"]');
    expect(kpiGrid?.children.length).toBe(4);
    expect(container.textContent).toContain('目标成本偏差');
    expect(container.textContent).toContain('风险健康分');
    expect(container.textContent).toContain('停产与单供件数');
    expect(container.textContent).toContain('参考价覆盖率');
    expect(container.textContent).toContain('Top 10 成本贡献大户');
    expect(container.textContent).toContain('四维风险热力明细表');
    const topScroll = container.querySelector<HTMLElement>('[data-testid="bom-top-contributors-scroll"]');
    expect(topScroll).not.toBeNull();
    expect(topScroll?.getAttribute('tabindex')).toBe('0');
    expect(topScroll?.getAttribute('role')).toBe('region');
    expect(topScroll?.style.overflowX).toBe('auto');
    const contributorRow = container.querySelector<HTMLElement>('[data-testid="bom-contributor-row-7004008936"]');
    expect(contributorRow).not.toBeNull();
    expect(contributorRow?.style.gridTemplateColumns).toContain('minmax(');
    expect(container.textContent).toContain('当前为研发只读视图');

    // Ordinary R&D must NOT see admin write buttons, exact CNY totals/prices, or exact cost shares
    await waitFor(() => {
      expect(container.textContent).toContain('区间受控');
      expect(container.textContent).toContain('脱敏受控');
    });
    expect(container.textContent).not.toContain('设定整机目标成本');
    expect(container.textContent).not.toContain('维护参考价');
    expect(container.textContent).toContain('轻度超基线');
    expect(container.textContent).toContain('精确金额仅管理员可见');
    expect(container.textContent).not.toContain('1,920.50');
    expect(container.textContent).not.toContain('¥600.00');
    expect(container.textContent).not.toContain('62.48%');

    assertNoColoredBorderLeft(container);

    // Filter by 停产/冻结
    const eolFilterBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('停产/冻结'),
    );
    expect(eolFilterBtn).toBeTruthy();
    await act(async () => {
      eolFilterBtn!.click();
    });
    await waitFor(() => {
      const rows = container.querySelectorAll('[role="row"][row-id]');
      expect(rows.length).toBe(1);
      expect(rows[0]!.textContent).toContain('7004001257');
    });
  });

  it('allows admin to edit product BOM target cost, edit part engineering cost, and save snapshot', async () => {
    const api = makeMockApi(true);

    await act(async () => {
      root.render(
        <BomRollupPanel api={api} initialProductSapCode="7001002758" />,
      );
    });

    // Save snapshot button
    const snapBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '保存卷算快照',
    );
    expect(snapBtn).toBeTruthy();
    await act(async () => {
      snapBtn!.click();
    });
    expect(api.saveSnapshot).toHaveBeenCalledWith({
      product_sap_code: '7001002758',
      expected_lock_version: 2,
    });

    // Open BOM target cost modal and submit
    const targetBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '设定整机目标成本',
    );
    expect(targetBtn).toBeTruthy();
    await act(async () => {
      targetBtn!.click();
    });
    const targetInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="整机目标成本基线"]',
    );
    expect(targetInput).toBeTruthy();
    await act(async () => {
      setNativeValue(targetInput!, '1750');
    });
    const saveTargetBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '保存目标基线',
    );
    await act(async () => {
      saveTargetBtn!.click();
    });
    expect(api.upsertBomCostTarget).toHaveBeenCalledWith({
      product_sap_code: '7001002758',
      target_bom_cost_cny: 1750,
      source_basis: 'target_budget',
      basis_ref: 'BUDGET-2026-001',
      confirm_non_procurement: true,
      expected_lock_version: 2,
    });

    // Open part cost modal for 7004003435 and submit
    let editBtns: HTMLButtonElement[] = [];
    await waitFor(() => {
      editBtns = Array.from(container.querySelectorAll('button')).filter(
        (b) => b.textContent?.trim() === '维护参考价',
      );
      expect(editBtns.length).toBe(3);
    });
    await act(async () => {
      editBtns[2]!.click();
    });
    const unitInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="工程目标参考单价"]',
    );
    expect(unitInput).toBeTruthy();
    await act(async () => {
      setNativeValue(unitInput!, '88');
    });
    const savePartBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '保存参考价',
    );
    await act(async () => {
      savePartBtn!.click();
    });
    expect(api.upsertPartTargetCost).toHaveBeenCalledWith(
      expect.objectContaining({
        sap_code: '7004003435',
        target_unit_cost_cny: 88,
      }),
    );
  });
});
