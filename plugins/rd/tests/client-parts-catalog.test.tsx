// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ParamTemplateRecord } from '../src/shared/parametric-lib';
import type {
  PlmPartsCatalogTree,
  PlmPartsUnifiedInput,
  PlmPartsUnifiedResponse,
  PlmPartsUnifiedRow,
} from '../src/shared/plm/parts-catalog';
import { chooseOption } from './rd-select';
import { PlmPartsCatalogView } from '../src/client/plm/PlmPartsCatalogPanel';
import { PlmView } from '../src/client/plm/PlmView';
import * as plmApi from '../src/client/plm/plmApi';

vi.mock('../src/client/access-control/AccessControlContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/client/access-control/AccessControlContext')>()),
  useHasAccessControlProvider: () => false,
  useWorkbenchRoleAccess: () => true,
  useWorkbenchCapabilities: () => ({
    capabilities: { canManageVault: true, canDownloadVault: true, canViewBom: true },
  }),
}));

vi.mock('../src/client/plm/plmApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/client/plm/plmApi')>()),
  fetchPlmPartsCatalogTree: vi.fn(),
  queryPlmPartsUnified: vi.fn(),
  fetchPlmBomOverview: vi.fn(),
  fetchPlmParts: vi.fn(),
  fetchPlmEcns: vi.fn(),
  fetchPlmEcrs: vi.fn(),
  fetchPlmSapSyncQueue: vi.fn(),
  fetchPlmSyncHealth: vi.fn(),
  fetchPlmReleasePkgs: vi.fn(),
  fetchPlmVaultFiles: vi.fn(),
  searchPlmBoms: vi.fn(),
}));

const MOCK_TREE: PlmPartsCatalogTree = {
  shortcuts: [
    { key: 'all', label: '全部', count: 120 },
    { key: 'preferred_cbb', label: '优选/CBB', count: 35 },
    { key: 'unclassified', label: '待清洗/未归类', count: 14 },
  ],
  groups: [
    {
      key: 'electronics',
      label: '电子元器件',
      count: 80,
      productTypes: ['9005'],
      children: [
        { key: 'resistor_smd', label: '贴片电阻', count: 42, categoryCode: 'resistor_smd' },
        { key: 'capacitor_mlcc', label: '贴片电容 MLCC', count: 28, categoryCode: 'capacitor_mlcc' },
        { key: 'electronics_other', label: '待归类电子件', count: 10 },
      ],
    },
    {
      key: 'mechanical',
      label: '五金结构与机械',
      count: 40,
      productTypes: ['9007', '9009'],
      children: [
        { key: 'enclosure_machined', label: 'CNC 机加壳体', count: 36, categoryCode: 'enclosure_machined' },
        { key: 'mechanical_other', label: '待归类机械件', count: 4 },
      ],
    },
  ],
  treeCounts: {
    all: 120,
    preferred_cbb: 35,
    unclassified: 14,
    electronics: 80,
    resistor_smd: 42,
    capacitor_mlcc: 28,
    electronics_other: 10,
    mechanical: 40,
    enclosure_machined: 36,
    mechanical_other: 4,
  },
};

const RESISTOR_TEMPLATES: ParamTemplateRecord[] = [
  {
    id: 1,
    category_code: 'resistor_smd',
    category_name: '贴片电阻',
    parent_group: 'passive',
    param_key: 'resistance',
    param_label: '阻值',
    data_type: 'number_si',
    base_unit: 'Ω',
    display_units_json: ['Ω', 'kΩ', 'MΩ'],
    enum_options_json: [],
    is_required: true,
    sort_order: 1,
    lock_version: 1,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 2,
    category_code: 'resistor_smd',
    category_name: '贴片电阻',
    parent_group: 'passive',
    param_key: 'package',
    param_label: '封装',
    data_type: 'enum',
    base_unit: '',
    display_units_json: [],
    enum_options_json: ['0201', '0402', '0603'],
    is_required: false,
    sort_order: 2,
    lock_version: 1,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
];

function makeRow(overrides: Partial<PlmPartsUnifiedRow> = {}): PlmPartsUnifiedRow {
  return {
    sap_code: 'SAP-R0402-10K',
    leaf: 'resistor_smd',
    name: '贴片电阻 0402 10kΩ 1%',
    rev: 'A.1',
    product_type: '9005',
    product_group: 'RES',
    category: '贴片电阻',
    mpn: 'RC0402FR-0710KL',
    spec: '0402 10k 1% 1/16W',
    spec_normalized: '0402 10kΩ ±1% 1/16W',
    reuse_grade: 'CBB 复用',
    preferred_grade: '优选',
    lifecycle: '已发布',
    has_bom: false,
    data_source: 'sap_live',
    updated_at: '2026-12-01T08:00:00Z',
    reuse_count: 18,
    params: {
      resistance: {
        raw_display_value: '10kΩ',
        numeric_base_value: 10000,
        unit: 'kΩ',
        source: 'auto_parsed',
      },
      package: {
        raw_display_value: '0402',
        numeric_base_value: null,
        unit: '',
        source: 'auto_parsed',
      },
    },
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.resetAllMocks();
  HTMLElement.prototype.scrollIntoView ??= vi.fn();
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1440 });
  vi.mocked(plmApi.fetchPlmPartsCatalogTree).mockResolvedValue(MOCK_TREE);
  vi.mocked(plmApi.queryPlmPartsUnified).mockImplementation(async (input: PlmPartsUnifiedInput) => {
    const isResistor = input.nodeKey === 'resistor_smd';
    return {
      rows: [
        makeRow(),
        makeRow({
          sap_code: 'SAP-C0402-100N',
          leaf: 'capacitor_mlcc',
          name: '贴片电容 0402 100nF 16V',
          reuse_count: 25,
          has_bom: true,
        }),
      ],
      total: isResistor ? 42 : 120,
      page: input.page ?? 1,
      pageSize: input.pageSize ?? 50,
      treeCounts: MOCK_TREE.treeCounts,
      paramTemplates: isResistor ? RESISTOR_TEMPLATES : [],
    };
  });
  vi.mocked(plmApi.fetchPlmBomOverview).mockResolvedValue({
    bomSummaries: [],
    totalBomHeaders: 0,
    defaultSapBom: null,
  });
  vi.mocked(plmApi.fetchPlmEcns).mockResolvedValue({ items: [], total: 0 });
  vi.mocked(plmApi.fetchPlmEcrs).mockResolvedValue({ items: [], total: 0 });
  vi.mocked(plmApi.fetchPlmSapSyncQueue).mockResolvedValue({ jobs: [] } as any);
  vi.mocked(plmApi.fetchPlmSyncHealth).mockResolvedValue({} as any);
  vi.mocked(plmApi.fetchPlmReleasePkgs).mockResolvedValue({ items: [], total: 0 });
  vi.mocked(plmApi.fetchPlmVaultFiles).mockResolvedValue({ items: [], total: 0 });
  vi.mocked(plmApi.searchPlmBoms).mockResolvedValue({ items: [] } as any);
});

afterEach(() => {
  cleanup();
});

describe('PlmPartsCatalogView — unified tree + CollectionView parametric catalog', () => {
  it('renders left collapsible tree with 3 shortcuts, SAP groups, IEC children, and collapses/expands cleanly', async () => {
    render(<PlmPartsCatalogView />);

    expect(await screen.findByText('全部物料')).toBeTruthy();
    expect(screen.getByText('优选 CBB')).toBeTruthy();
    expect(screen.getByText('待清洗未归类')).toBeTruthy();
    expect(screen.getByText('电子元器件')).toBeTruthy();
    expect(screen.getByText('贴片电阻')).toBeTruthy();
    expect(screen.getByText('待归类电子件')).toBeTruthy();
    expect(screen.getByText('SAP-R0402-10K')).toBeTruthy();

    // Collapse sidebar
    fireEvent.click(screen.getByRole('button', { name: '收起分类目录' }));
    expect(screen.queryByRole('navigation', { name: '物料分类目录' })).toBeNull();
    const expandBtn = screen.getByRole('button', { name: '展开分类目录' });
    expect(expandBtn).toBeTruthy();

    // Re-expand sidebar
    fireEvent.click(expandBtn);
    expect(screen.getByRole('navigation', { name: '物料分类目录' })).toBeTruthy();
  });

  it('auto-collapses the sidebar on narrow viewports (< 960px)', async () => {
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 800 });
    render(<PlmPartsCatalogView />);

    expect(await screen.findByText('SAP-R0402-10K')).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: '物料分类目录' })).toBeNull();
    expect(screen.getByRole('button', { name: '展开分类目录' })).toBeTruthy();
  });

  it('filters tree nodes with the quick filter box without adding a second searchbox', async () => {
    const { container } = render(<PlmPartsCatalogView />);
    await screen.findByText('贴片电阻');

    // Sole input[type="search"] belongs to CollectionView
    expect(container.querySelectorAll('input[type="search"]')).toHaveLength(1);

    const treeFilter = screen.getByRole('textbox', { name: '筛选分类目录' });
    fireEvent.change(treeFilter, { target: { value: 'MLCC' } });

    expect(screen.getByText('贴片电容 MLCC')).toBeTruthy();
    expect(screen.queryByText('贴片电阻')).toBeNull();
    expect(screen.queryByText('CNC 机加壳体')).toBeNull();
  });

  it('supports multi-word search and updates treeCounts in real time', async () => {
    vi.mocked(plmApi.queryPlmPartsUnified).mockImplementation(async (input) => ({
      rows: [makeRow()],
      total: input.q ? 3 : 120,
      page: input.page ?? 1,
      pageSize: input.pageSize ?? 50,
      treeCounts: input.q
        ? { ...MOCK_TREE.treeCounts, all: 3, electronics: 3, resistor_smd: 3, capacitor_mlcc: 0 }
        : MOCK_TREE.treeCounts,
      paramTemplates: [],
    }));

    render(<PlmPartsCatalogView />);
    await screen.findByText('SAP-R0402-10K');

    const searchBox = screen.getByRole('searchbox', { name: '搜索物料主数据' });
    fireEvent.change(searchBox, { target: { value: '0402 10k 1%' } });

    await waitFor(() =>
      expect(plmApi.queryPlmPartsUnified).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: '0402 10k 1%', nodeKey: 'all', page: 1 }),
        expect.any(Object),
      ),
    );

    const resistorCount = document.querySelector('[data-plm-node-count="resistor_smd"]');
    expect(resistorCount?.textContent).toBe('3');
  });

  it('exposes only common facets in all node, then expands dynamic SI & enum param filters on IEC child selection', async () => {
    render(<PlmPartsCatalogView />);
    await screen.findByText('SAP-R0402-10K');

    // In 'all' node, dynamic param filters are not shown
    expect(screen.queryByRole('region', { name: '动态物理参数筛选' })).toBeNull();

    // Common facets are present
    expect(screen.getByRole('button', { name: 'SAP 类型' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '优选等级' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '生命周期' })).toBeTruthy();

    // Select IEC child node '贴片电阻' (resistor_smd)
    fireEvent.click(screen.getByText('贴片电阻'));

    await waitFor(() =>
      expect(plmApi.queryPlmPartsUnified).toHaveBeenLastCalledWith(
        expect.objectContaining({ nodeKey: 'resistor_smd', page: 1 }),
        expect.any(Object),
      ),
    );

    // Dynamic param filter region appears with SI range & enum chips
    expect(await screen.findByRole('region', { name: '动态物理参数筛选' })).toBeTruthy();

    // Click enum chip '0402'
    fireEvent.click(screen.getByRole('button', { name: '0402' }));
    await waitFor(() =>
      expect(plmApi.queryPlmPartsUnified).toHaveBeenLastCalledWith(
        expect.objectContaining({
          nodeKey: 'resistor_smd',
          paramFilters: [{ param_key: 'package', op: 'eq', value: '0402' }],
        }),
        expect.any(Object),
      ),
    );

    // Enter SI range min/max and switch unit to kΩ
    await chooseOption(screen.getByRole('combobox', { name: '阻值单位' }), 'kΩ');
    fireEvent.change(screen.getByRole('textbox', { name: '阻值最小值' }), { target: { value: '1' } });
    fireEvent.change(screen.getByRole('textbox', { name: '阻值最大值' }), { target: { value: '100' } });

    await waitFor(() =>
      expect(plmApi.queryPlmPartsUnified).toHaveBeenLastCalledWith(
        expect.objectContaining({
          nodeKey: 'resistor_smd',
          paramFilters: expect.arrayContaining([
            { param_key: 'resistance', op: 'range', min: '1', max: '100', unit: 'kΩ' },
            { param_key: 'package', op: 'eq', value: '0402' },
          ]),
        }),
        expect.any(Object),
      ),
    );
  });

  it('never disables tree nodes or dynamic param chips while loading, drops stale responses, and blocks bulk writes while loading', async () => {
    const firstSlow = deferred<PlmPartsUnifiedResponse>();
    const secondFast = deferred<PlmPartsUnifiedResponse>();
    let callCount = 0;

    vi.mocked(plmApi.queryPlmPartsUnified).mockImplementation(async (input) => {
      callCount += 1;
      if (callCount === 1) {
        return {
          rows: [makeRow()],
          total: 42,
          page: 1,
          pageSize: 50,
          treeCounts: MOCK_TREE.treeCounts,
          paramTemplates: RESISTOR_TEMPLATES,
        };
      }
      if (callCount === 2) return firstSlow.promise;
      if (callCount === 3) return secondFast.promise;
      return {
        rows: [makeRow({ sap_code: `SAP-${input.nodeKey}` })],
        total: 1,
        page: 1,
        pageSize: 50,
        treeCounts: MOCK_TREE.treeCounts,
        paramTemplates: RESISTOR_TEMPLATES,
      };
    });

    render(<PlmPartsCatalogView />);
    await screen.findByText('SAP-R0402-10K');

    // Select row checkbox so bulk action bar appears
    const rowCheckbox = screen.getByRole('checkbox', { name: /选择/ });
    fireEvent.click(rowCheckbox);
    expect(screen.getByRole('button', { name: /批量富化 \(1\)/ })).toBeTruthy();

    // Trigger slow request (#2) by clicking chip 0402
    const chip0402 = screen.getByRole('button', { name: '0402' }) as HTMLButtonElement;
    fireEvent.click(chip0402);

    // While loading: tree nodes and param chips MUST NOT be disabled
    const treeNodeBtn = document.querySelector<HTMLButtonElement>('[data-plm-catalog-node="capacitor_mlcc"]')!;
    expect(treeNodeBtn.disabled).toBe(false);
    expect(chip0402.disabled).toBe(false);

    // While loading: bulk write action IS blocked by CollectionView
    expect(screen.queryByRole('button', { name: /批量富化 \(1\)/ })).toBeNull();

    // Click another chip (0603) immediately while #2 is still pending -> triggers #3
    fireEvent.click(screen.getByRole('button', { name: '0603' }));

    // Resolve #3 first (latest)
    await act(async () => {
      secondFast.resolve({
        rows: [makeRow({ sap_code: 'SAP-LATEST-0603', name: '最新结果 0603' })],
        total: 1,
        page: 1,
        pageSize: 50,
        treeCounts: MOCK_TREE.treeCounts,
        paramTemplates: RESISTOR_TEMPLATES,
      });
    });
    expect(await screen.findByText('SAP-LATEST-0603')).toBeTruthy();

    // Resolve stale #2 later -> MUST be ignored
    await act(async () => {
      firstSlow.resolve({
        rows: [makeRow({ sap_code: 'SAP-STALE-0402', name: '过期结果 0402' })],
        total: 1,
        page: 1,
        pageSize: 50,
        treeCounts: MOCK_TREE.treeCounts,
        paramTemplates: RESISTOR_TEMPLATES,
      });
    });
    expect(screen.getByText('SAP-LATEST-0603')).toBeTruthy();
    expect(screen.queryByText('SAP-STALE-0402')).toBeNull();
  });

  it('cycles table header sorting asc -> desc -> clear and passes sortBy/sortOrder to plmPartsUnifiedQuery', async () => {
    render(<PlmPartsCatalogView />);
    await screen.findByText('SAP-R0402-10K');

    // Click 1: asc
    fireEvent.click(screen.getByRole('button', { name: '复用次数' }));
    await waitFor(() =>
      expect(plmApi.queryPlmPartsUnified).toHaveBeenLastCalledWith(
        expect.objectContaining({ sortBy: 'reuse_count', sortOrder: 'asc', page: 1 }),
        expect.any(Object),
      ),
    );

    // Click 2: re-query button -> desc
    fireEvent.click(screen.getByRole('button', { name: '复用次数' }));
    await waitFor(() =>
      expect(plmApi.queryPlmPartsUnified).toHaveBeenLastCalledWith(
        expect.objectContaining({ sortBy: 'reuse_count', sortOrder: 'desc', page: 1 }),
        expect.any(Object),
      ),
    );

    // Click 3: re-query button -> clear (returns to default sap_code asc)
    fireEvent.click(screen.getByRole('button', { name: '复用次数' }));
    await waitFor(() =>
      expect(plmApi.queryPlmPartsUnified).toHaveBeenLastCalledWith(
        expect.objectContaining({ sortBy: 'sap_code', sortOrder: 'asc', page: 1 }),
        expect.any(Object),
      ),
    );
  });

  it('handles manual server pagination without slicing and opens part detail on row click', async () => {
    const onOpenPartDetail = vi.fn();
    render(<PlmPartsCatalogView onOpenPartDetail={onOpenPartDetail} />);
    await screen.findByText('SAP-R0402-10K');

    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    await waitFor(() =>
      expect(plmApi.queryPlmPartsUnified).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2, pageSize: 50 }),
        expect.any(Object),
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: 'SAP-R0402-10K' }));
    expect(onOpenPartDetail).toHaveBeenCalledWith('SAP-R0402-10K');
  });

  it('shows error state with retry button when unified query fails', async () => {
    vi.mocked(plmApi.queryPlmPartsUnified)
      .mockRejectedValueOnce(new Error('服务暂不可用'))
      .mockResolvedValueOnce({
        rows: [makeRow()],
        total: 1,
        page: 1,
        pageSize: 50,
        treeCounts: MOCK_TREE.treeCounts,
        paramTemplates: [],
      });

    render(<PlmPartsCatalogView />);
    expect(await screen.findByText(/服务暂不可用/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText('SAP-R0402-10K')).toBeTruthy();
  });

  it('merges 物料主数据 and 参数化选型 in PlmView with zero duplicate entry, 3 top-level tabs and governance sub-tabs', async () => {
    const { container } = render(<PlmView initialTab="parts" onOpenDrawer={vi.fn()} />);
    expect(await screen.findByText('SAP-R0402-10K')).toBeTruthy();

    // No duplicate '参数化选型' button or legacy PlmPartsSubBar
    expect(screen.queryByRole('button', { name: '参数化选型' })).toBeNull();
    expect(document.querySelector('[data-plm-parts-subbar]')).toBeNull();

    // Strictly 3 top-level tabs (<= 4)
    const topTabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[aria-label="物料视图"] [role="tab"]'));
    expect(topTabs.map((t) => t.textContent?.trim())).toEqual(['物料台账', '器件选型', '数据治理']);

    // Entering 数据治理 exposes 3 secondary governance tabs with 规格清洗 active by default
    fireEvent.click(screen.getByRole('tab', { name: '数据治理' }));
    const govTabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-plm-governance-tabs] [role="tab"]'));
    expect(govTabs.map((t) => t.textContent?.trim())).toEqual(['规格清洗', '归一优选', '呆滞治理']);
    expect(govTabs[0]?.getAttribute('aria-selected')).toBe('true');
  });
});
