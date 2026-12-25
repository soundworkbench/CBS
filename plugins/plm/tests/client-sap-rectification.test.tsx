// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { APIClientLike } from '@nocobase/client';
import type {
  SapRectificationBomAnomalies,
  SapRectificationItem,
  SapRectificationListResponse,
  SapRectificationScanResponse,
} from '../src/shared/plm/sap-rectification';
import type { PlmBomEnrichedRow, PlmBomResponse, PlmPart } from '../src/shared/plm/index.js';
import {
  PlmSapRectificationPanel,
  SAP_RECTIFICATION_CATEGORY_LABELS,
  buildSapRectificationCsv,
} from '../src/client/plm/PlmSapRectificationPanel';
import { PLM_PARTS_GOVERNANCE_TAB_LABELS } from '../src/client/plm/PlmView';
import { PlmBomTree } from '../src/client/plm/PlmBomTree';
import { WithWorkbenchRole } from './fixtures/workbench-access';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SAMPLE_ITEMS: SapRectificationItem[] = [
  {
    id: 101,
    findingKey: 'qty_1000x:100-0001:300-0101',
    category: 'qty_1000x',
    severity: 'P0',
    status: 'open',
    parentSap: '100-0001',
    parentName: '整机主机',
    childSap: '300-0101',
    childName: '音频 DSP 芯片',
    summary: '子件用量 2000 PCS 较基准放大 1000 倍',
    detail: {
      rule: 'qty_1000x',
      bomKey: 'BOM-100-0001',
      plant: '1000',
      qty: 2000,
      baseQty: 2,
      unit: 'PCS',
    },
    firstDetectedAt: '2026-12-01T02:00:00Z',
    lastSeenAt: '2026-12-22T02:00:00Z',
    resolvedAt: null,
    lastScanRunId: 'run-20261222',
  },
  {
    id: 102,
    findingKey: 'unit_mismatch:200-0010:300-0121',
    category: 'unit_mismatch',
    severity: 'P1',
    status: 'open',
    parentSap: '200-0010',
    parentName: '主控板组件',
    childSap: '300-0121',
    childName: '贴片电容 100nF',
    summary: 'BOM 单位 KPCS 与物料基本单位 PCS 错配',
    detail: {
      rule: 'unit_mismatch',
      bomUnit: 'KPCS',
      partBaseUnit: 'PCS',
      scaleRatio: 1000,
    },
    firstDetectedAt: '2026-12-08T02:00:00Z',
    lastSeenAt: '2026-12-22T02:00:00Z',
    resolvedAt: null,
    lastScanRunId: 'run-20261222',
  },
];

const SAMPLE_ANOMALIES: SapRectificationBomAnomalies = {
  byParentSap: {
    '100-0001': {
      sapCode: '100-0001',
      count: 1,
      p0: 1,
      p1: 0,
      categories: ['qty_1000x'],
    },
  },
  byChildSap: {
    '300-0121': {
      sapCode: '300-0121',
      count: 1,
      p0: 0,
      p1: 1,
      categories: ['unit_mismatch'],
    },
  },
};

function makeListResponse(overrides?: Partial<SapRectificationListResponse>): SapRectificationListResponse {
  return {
    items: SAMPLE_ITEMS,
    total: SAMPLE_ITEMS.length,
    page: 1,
    pageSize: 20,
    summary: {
      totalOpen: 12,
      totalResolved: 5,
      p0Open: 4,
      p1Open: 8,
      byCategory: {
        qty_1000x: 3,
        self_reference: 1,
        unit_mismatch: 4,
        obsolete_child_in_active_bom: 2,
        duplicate_or_single_source: 2,
      },
      lastScanAt: '2026-12-22T02:00:00Z',
      lastScanRunId: 'run-20261222',
      lastScanDurationMs: 420,
      weeklyNewCount: 3,
      weeklyResolvedCount: 2,
    },
    bomAnomalies: SAMPLE_ANOMALIES,
    ...overrides,
  };
}

function makeMockApiClient(options?: {
  listResponse?: SapRectificationListResponse | ((params: Record<string, unknown>) => SapRectificationListResponse);
  scanResponse?: SapRectificationScanResponse;
}) {
  const calls: Array<{ url: string; method: string; params?: Record<string, unknown> }> = [];
  const request = vi.fn(async (cfg: { url?: string; method?: string; params?: Record<string, unknown> }) => {
    const url = String(cfg.url ?? '');
    const method = String(cfg.method ?? 'GET').toUpperCase();
    calls.push({ url, method, params: cfg.params });
    if (url.includes('sapRectificationList')) {
      const data =
        typeof options?.listResponse === 'function'
          ? options.listResponse(cfg.params ?? {})
          : options?.listResponse ?? makeListResponse();
      return { data };
    }
    if (url.includes('sapRectificationScan')) {
      return {
        data: options?.scanResponse ?? {
          ok: true,
          run: {
            runId: 'run-manual-1',
            triggerSource: 'manual',
            startedAt: '2026-12-24T08:00:00Z',
            finishedAt: '2026-12-24T08:00:02Z',
            durationMs: 2000,
            totalFindings: 12,
            openFindings: 10,
            newlyDetected: 1,
            reopenedCount: 0,
            autoResolved: 3,
            byCategory: {
              qty_1000x: 2,
              self_reference: 1,
              unit_mismatch: 3,
              obsolete_child_in_active_bom: 2,
              duplicate_or_single_source: 2,
            },
          },
        },
      };
    }
    return { data: {} };
  });
  return { client: { request } as unknown as APIClientLike, calls, request };
}

function makePart(overrides: Partial<PlmPart> & { sap: string; name: string }): PlmPart {
  return {
    rev: 'A.1',
    tool: 'SolidWorks',
    category: '9003',
    reuse: '专用件',
    lifecycle: '已发布',
    lockLabel: '受控',
    sapSyncStatus: '已同步',
    shape: 'enclosure',
    owner: '测试工程师',
    spec: '通用规格',
    unit: 'PCS',
    baseUnit: 'PCS',
    plants: ['1000'],
    files: [],
    avl: [],
    usedIn: [],
    history: [],
    updatedAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeSimpleBom(): PlmBomResponse {
  const rootPart = makePart({ sap: '100-0001', name: '整机主机', productType: 'FERT', hasBom: true });
  const childPart = makePart({ sap: '300-0121', name: '贴片电容 100nF', productType: '9005' });
  const rows: PlmBomEnrichedRow[] = [
    { lvl: 0, sap: rootPart.sap, qty: 1, unit: 'SET', diff: 'same', part: rootPart, hasChildren: true, parentSap: null },
    { lvl: 1, sap: childPart.sap, qty: 12, unit: 'PCS', diff: 'same', part: childPart, hasChildren: false, parentSap: rootPart.sap },
  ];
  return {
    bom: {
      id: 'BOM-100-0001',
      productName: rootPart.name,
      baseRev: '01',
      draftRev: 'Active',
      feishuProjId: '',
      sapStatus: 'SAP S/4HANA',
      material: rootPart.sap,
      productType: 'FERT',
      plant: '1000',
      dataSource: 'sap_live',
      rows,
      updatedAt: '2026-12-01T00:00:00Z',
    },
    rows,
    diffSummary: {
      productId: 'BOM-100-0001',
      productName: rootPart.name,
      baseRev: '01',
      draftRev: 'Active',
      feishuProjId: '',
      sapStatus: 'SAP S/4HANA',
      counts: { total: 2, same: 2, added: 0, removed: 0, modified: 0 },
      rows,
    },
  };
}

describe('SAP Rectification governance tab & panel', () => {
  it('registers SAP 整改 as 4th governance sub-tab with <=5 chars', () => {
    expect(PLM_PARTS_GOVERNANCE_TAB_LABELS.rectification).toBe('SAP 整改');
    expect(Object.keys(PLM_PARTS_GOVERNANCE_TAB_LABELS)).toEqual([
      'cleansing',
      'normalization',
      'deadstock',
      'rectification',
    ]);
    expect(PLM_PARTS_GOVERNANCE_TAB_LABELS.rectification.replace(/\s+/g, '').length).toBeLessThanOrEqual(5);
  });

  it('renders read-only view for rd_viewer without rescan button and supports CSV export', async () => {
    const { client } = makeMockApiClient();
    const onToast = vi.fn();
    const createObjectURL = vi.fn(() => 'blob:mock-csv');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(
      <WithWorkbenchRole role="rd_viewer">
        <PlmSapRectificationPanel apiClient={client} onToast={onToast} />
      </WithWorkbenchRole>,
    );

    await waitFor(() => {
      expect(screen.getByText('子件用量 2000 PCS 较基准放大 1000 倍')).toBeTruthy();
    });

    // Summary line is shown
    const summaryEl = document.querySelector('[data-plm-sap-rect-summary="true"]');
    expect(summaryEl?.textContent).toContain('待整改');
    expect(summaryEl?.textContent).toContain('本周新增 3');
    expect(summaryEl?.textContent).toContain('本周自动消项 2');
    expect(summaryEl?.textContent).toContain('每周自动扫描一次');

    // rd_viewer cannot see rescan button
    expect(document.querySelector('[data-plm-sap-rect-rescan="true"]')).toBeNull();

    // CSV export button works for rd_viewer
    const exportBtn = document.querySelector('[data-plm-sap-rect-export="true"]') as HTMLButtonElement;
    expect(exportBtn).toBeTruthy();
    fireEvent.click(exportBtn);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(onToast).toHaveBeenCalledWith(expect.stringContaining('已导出 2 条 SAP 整改清单'));

    const csv = buildSapRectificationCsv(SAMPLE_ITEMS);
    expect(csv).toContain('用量放大千倍');
    expect(csv).toContain('100-0001');
    expect(csv).toContain('300-0121');
  });

  it('allows rd_builder to trigger manual rescan and refreshes list', async () => {
    const { client, calls } = makeMockApiClient();
    const onToast = vi.fn();

    render(
      <WithWorkbenchRole role="rd_builder">
        <PlmSapRectificationPanel apiClient={client} onToast={onToast} />
      </WithWorkbenchRole>,
    );

    await waitFor(() => {
      expect(screen.getByText('子件用量 2000 PCS 较基准放大 1000 倍')).toBeTruthy();
    });

    const rescanBtn = document.querySelector('[data-plm-sap-rect-rescan="true"]') as HTMLButtonElement;
    expect(rescanBtn).toBeTruthy();
    fireEvent.click(rescanBtn);

    await waitFor(() => {
      expect(calls.some((c) => c.url.includes('sapRectificationScan') && c.method === 'POST')).toBe(true);
    });
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith(expect.stringContaining('待整改 10 项'));
    });
    // List reloaded after scan
    expect(calls.filter((c) => c.url.includes('sapRectificationList')).length).toBeGreaterThanOrEqual(2);
  });

  it('supports view presets, 5-category filtering, and DetailDrawer navigation', async () => {
    const { client, calls } = makeMockApiClient();
    const onOpenPartDetail = vi.fn();
    const onJumpToBom = vi.fn();

    render(
      <WithWorkbenchRole role="rd_viewer">
        <PlmSapRectificationPanel
          apiClient={client}
          onOpenPartDetail={onOpenPartDetail}
          onJumpToBom={onJumpToBom}
        />
      </WithWorkbenchRole>,
    );

    await waitFor(() => {
      expect(screen.getByText('子件用量 2000 PCS 较基准放大 1000 倍')).toBeTruthy();
    });

    // Verify all 5 categories are registered
    expect(Object.keys(SAP_RECTIFICATION_CATEGORY_LABELS)).toHaveLength(5);

    // Switch to P0 高风险 preset
    fireEvent.click(screen.getByRole('button', { name: /P0 高风险/ }));
    await waitFor(() => {
      expect(
        calls.some(
          (c) => c.url.includes('sapRectificationList') && c.params?.severity === 'P0' && c.params?.status === 'open',
        ),
      ).toBe(true);
    });

    // Switch to 已自动消项 preset
    fireEvent.click(screen.getByRole('button', { name: /已自动消项/ }));
    await waitFor(() => {
      expect(
        calls.some((c) => c.url.includes('sapRectificationList') && c.params?.status === 'resolved'),
      ).toBe(true);
    });

    // Open category filter popover and select a category
    const categoryTrigger = document.querySelector('[data-filter="category"]') as HTMLButtonElement;
    expect(categoryTrigger).toBeTruthy();
    fireEvent.click(categoryTrigger);
    await waitFor(() => {
      expect(screen.getByText('BOM 自引用')).toBeTruthy();
    });
    fireEvent.click(screen.getByText('BOM 自引用'));
    await waitFor(() => {
      expect(
        calls.some((c) => c.url.includes('sapRectificationList') && c.params?.category === 'self_reference'),
      ).toBe(true);
    });

    // Click row to open DetailDrawer
    fireEvent.click(screen.getByText('子件用量 2000 PCS 较基准放大 1000 倍'));
    await waitFor(() => {
      expect(screen.getByText('BOM-100-0001')).toBeTruthy();
    });

    // Click 查看父件详情
    const openParentBtn = document.querySelector('[data-plm-sap-rect-open-parent="true"]') as HTMLButtonElement;
    expect(openParentBtn).toBeTruthy();
    fireEvent.click(openParentBtn);
    expect(onOpenPartDetail).toHaveBeenCalledWith('100-0001');

    // Reopen drawer and click 跳转工程 BOM
    fireEvent.click(screen.getByText('子件用量 2000 PCS 较基准放大 1000 倍'));
    await waitFor(() => {
      expect(document.querySelector('[data-plm-sap-rect-jump-bom="true"]')).toBeTruthy();
    });
    fireEvent.click(document.querySelector('[data-plm-sap-rect-jump-bom="true"]') as HTMLButtonElement);
    expect(onJumpToBom).toHaveBeenCalledWith('100-0001');
  });

  it('shows lightweight SAP anomaly hints in PlmBomTree and navigates on click', async () => {
    const bomResponse = makeSimpleBom();
    const onOpenSapRectification = vi.fn();
    const onToast = vi.fn();
    const { client } = makeMockApiClient();

    render(
      <PlmBomTree
        bomSummaries={[]}
        bomSelection={{ productId: 'BOM-100-0001', label: '整机主机' }}
        bomResponse={bomResponse}
        viewMode="tree"
        searchQuery=""
        selectedSap={null}
        onChangeViewMode={vi.fn()}
        onSelectBom={vi.fn()}
        onSelectPart={vi.fn()}
        enableLinkedDocs={false}
        apiClient={client}
        onOpenSapRectification={onOpenSapRectification}
        onToast={onToast}
      />,
    );

    await waitFor(() => {
      expect(document.querySelector('[data-plm-bom-sap-anomaly="100-0001"]')).toBeTruthy();
      expect(document.querySelector('[data-plm-bom-sap-anomaly="300-0121"]')).toBeTruthy();
    });

    const p0Badge = document.querySelector('[data-plm-bom-sap-anomaly="100-0001"]') as HTMLButtonElement;
    expect(p0Badge.textContent).toBe('SAP异常 P0');
    expect(p0Badge.getAttribute('data-severity')).toBe('P0');

    const p1Badge = document.querySelector('[data-plm-bom-sap-anomaly="300-0121"]') as HTMLButtonElement;
    expect(p1Badge.textContent).toBe('SAP异常');
    expect(p1Badge.getAttribute('data-severity')).toBe('P1');

    fireEvent.click(p0Badge);
    expect(onToast).toHaveBeenCalledWith(expect.stringContaining('100-0001'));
    expect(onOpenSapRectification).toHaveBeenCalledTimes(1);
  });
});
