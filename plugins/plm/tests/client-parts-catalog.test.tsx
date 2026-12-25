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
        {
          key: 'electronics_passive',
          label: '被动元件',
          count: 60,
          children: [
            { key: 'resistor_smd', label: '贴片电阻', count: 42, categoryCode: 'resistor_smd' },
            { key: 'capacitor_mlcc', label: '贴片电容 MLCC', count: 18, categoryCode: 'capacitor_mlcc' },
          ],
        },
        {
          key: 'electronics_semiconductor',
          label: '半导体与集成电路',
          count: 10,
          children: [
            { key: 'analog_ic', label: '运放/ADC/电源IC', count: 10, categoryCode: 'analog_ic' },
          ],
        },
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
    {
      key: 'packaging',
      label: '包材与辅料',
      count: 15,
      productTypes: ['9008'],
      children: [
        { key: 'carton_box', label: '瓦楞纸箱', count: 15, categoryCode: 'carton_box' },
      ],
    },
  ],
  treeCounts: {
    all: 120,
    preferred_cbb: 35,
    unclassified: 14,
    electronics: 80,
    electronics_passive: 60,
    resistor_smd: 42,
    capacitor_mlcc: 18,
    electronics_semiconductor: 10,
    analog_ic: 10,
    electronics_other: 10,
    mechanical: 40,
    enclosure_machined: 36,
    mechanical_other: 4,
    packaging: 15,
    carton_box: 15,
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

function expandTreeNode(id: string) {
  const row = document.querySelector<HTMLElement>(`[role="treeitem"][data-id="${id}"]`);
  const chevron = row?.querySelector<HTMLElement>('.sw-ct-chevron');
  if (chevron) fireEvent.click(chevron);
}

describe('PlmPartsCatalogView — unified tree + CollectionView parametric catalog', () => {
  it('renders 3-level CategoryTreeSidebar with defaultExpandedIds=["electronics","mechanical"], mid-level query, and native collapse/expand', async () => {
    const { container } = render(<PlmPartsCatalogView />);

    await waitFor(() => expect(screen.getAllByText('全部物料').length).toBeGreaterThanOrEqual(2));
    expect(screen.getByText('优选 CBB')).toBeTruthy();
    expect(screen.getByText('待清洗未归类')).toBeTruthy();
    expect(screen.getByText('电子元器件')).toBeTruthy();
    // Electronics is expanded by default, exposing mid-level nodes + bottom fallback
    expect(screen.getByText('被动元件')).toBeTruthy();
    expect(screen.getByText('半导体与集成电路')).toBeTruthy();
    expect(screen.getByText('待归类电子件')).toBeTruthy();
    // 3rd-level leaves under 被动元件 stay collapsed until expanded
    expect(screen.queryByText('贴片电阻')).toBeNull();
    expect(screen.getByText('五金结构与机械')).toBeTruthy();
    expect(screen.getByText('CNC 机加壳体')).toBeTruthy();
    expect(screen.getByText('包材与辅料')).toBeTruthy();
    // Only electronics and mechanical are expanded by default; packaging stays collapsed
    expect(screen.queryByText('瓦楞纸箱')).toBeNull();
    expect(await screen.findByText('SAP-R0402-10K')).toBeTruthy();
    expect(container.querySelector('[data-slot="category-tree-sidebar"]')).toBeTruthy();
    expect(container.querySelector('[data-slot="collection-view"]')?.getAttribute('data-sidebar')).toBe('open');

    // Selecting a mid-level node queries that nodeKey and renders 2-level breadcrumb
    fireEvent.click(screen.getByText('被动元件'));
    await waitFor(() =>
      expect(plmApi.queryPlmPartsUnified).toHaveBeenLastCalledWith(
        expect.objectContaining({ nodeKey: 'electronics_passive', page: 1 }),
        expect.any(Object),
      ),
    );
    expect(container.querySelector('[data-plm-active-category-label="true"]')?.textContent).toBe('电子元器件 / 被动元件');

    // Collapse sidebar via CollectionView native button
    fireEvent.click(screen.getByRole('button', { name: '收起分类目录' }));
    expect(container.querySelector('[data-slot="collection-view"]')?.getAttribute('data-sidebar')).toBe('collapsed');
    const expandBtn = screen.getByTitle('展开分类目录');
    expect(expandBtn).toBeTruthy();

    // Re-expand sidebar
    fireEvent.click(expandBtn);
    expect(container.querySelector('[data-slot="collection-view"]')?.getAttribute('data-sidebar')).toBe('open');
  });

  it('switches CollectionView sidebar to drawer mode on narrow viewports (<= 960px)', async () => {
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 800 });
    const { container } = render(<PlmPartsCatalogView />);

    expect(await screen.findByText('SAP-R0402-10K')).toBeTruthy();
    expect(container.querySelector('[data-slot="collection-view"]')?.getAttribute('data-sidebar')).toBe('drawer');
    expect(screen.getByTitle('展开分类目录')).toBeTruthy();
  });

  it('filters tree nodes by label and SAP/IEC keywords without concatenating business codes into display labels', async () => {
    render(<PlmPartsCatalogView />);
    await screen.findByText('被动元件');
    expandTreeNode('electronics_passive');
    await screen.findByText('贴片电阻');

    // Display labels must stay clean without raw business codes appended
    const resistorRow = document.querySelector<HTMLElement>('[role="treeitem"][data-id="resistor_smd"]')!;
    expect(resistorRow.querySelector('.sw-ct-label')?.textContent).toBe('贴片电阻');
    const electronicsRow = document.querySelector<HTMLElement>('[role="treeitem"][data-id="electronics"]')!;
    expect(electronicsRow.querySelector('.sw-ct-label')?.textContent).toBe('电子元器件');

    const treeSearch = screen.getByRole('searchbox', { name: '查找分类目录' });

    // Search by SAP productType code (keyword only)
    fireEvent.change(treeSearch, { target: { value: '9008' } });
    expect(screen.getByText('包材与辅料')).toBeTruthy();
    expect(screen.queryByText('电子元器件')).toBeNull();

    // Search by IEC categoryCode (keyword only)
    fireEvent.change(treeSearch, { target: { value: 'capacitor_mlcc' } });
    expect(screen.getByText('贴片电容 MLCC')).toBeTruthy();
    expect(screen.queryByText('贴片电阻')).toBeNull();
    expect(screen.queryByText('CNC 机加壳体')).toBeNull();
  });

  it('supports multi-word search, enables showHitCounts only after submitted query, and never falls back to count when hitCount is 0', async () => {
    vi.mocked(plmApi.queryPlmPartsUnified).mockImplementation(async (input) => ({
      rows: [makeRow()],
      total: input.q ? 3 : 120,
      page: input.page ?? 1,
      pageSize: input.pageSize ?? 50,
      treeCounts: input.q
        ? {
            ...MOCK_TREE.treeCounts,
            all: 3,
            electronics: 3,
            electronics_passive: 3,
            electronics_semiconductor: 0,
            resistor_smd: 3,
            capacitor_mlcc: 0,
          }
        : MOCK_TREE.treeCounts,
      paramTemplates: [],
    }));

    render(<PlmPartsCatalogView />);
    await screen.findByText('SAP-R0402-10K');
    expandTreeNode('electronics_passive');
    await screen.findByText('贴片电阻');

    // Before search: shows total counts (no data-hits attribute)
    const getRow = (id: string) => document.querySelector<HTMLElement>(`[role="treeitem"][data-id="${id}"]`)!;
    expect(getRow('electronics_passive').querySelector('.sw-ct-count')?.textContent).toBe('60');
    expect(getRow('resistor_smd').querySelector('.sw-ct-count')?.textContent).toBe('42');
    expect(getRow('capacitor_mlcc').querySelector('.sw-ct-count')?.textContent).toBe('18');
    expect(getRow('capacitor_mlcc').getAttribute('data-hits')).toBeNull();

    const searchBox = screen.getByRole('searchbox', { name: '搜索物料主数据' });
    fireEvent.change(searchBox, { target: { value: '0402 10k 1%' } });

    await waitFor(() =>
      expect(plmApi.queryPlmPartsUnified).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: '0402 10k 1%', nodeKey: 'all', page: 1 }),
        expect.any(Object),
      ),
    );

    await waitFor(() => {
      expect(getRow('electronics_passive').querySelector('.sw-ct-count')?.textContent).toBe('3');
      expect(getRow('electronics_semiconductor').querySelector('.sw-ct-count')?.textContent).toBe('0');
      expect(getRow('electronics_semiconductor').getAttribute('data-hits')).toBe('none');
      expect(getRow('resistor_smd').querySelector('.sw-ct-count')?.textContent).toBe('3');
      expect(getRow('resistor_smd').getAttribute('data-hits')).toBe('some');
      // hitCount === 0 MUST display 0, never fall back to total count 18
      expect(getRow('capacitor_mlcc').querySelector('.sw-ct-count')?.textContent).toBe('0');
      expect(getRow('capacitor_mlcc').getAttribute('data-hits')).toBe('none');
    });

    // Clearing search restores total counts and exits hitCount mode
    fireEvent.change(searchBox, { target: { value: '' } });
    await waitFor(() => {
      expect(getRow('capacitor_mlcc').querySelector('.sw-ct-count')?.textContent).toBe('18');
      expect(getRow('capacitor_mlcc').getAttribute('data-hits')).toBeNull();
    });
  });

  it('exposes only common facets in all node, then renders 3-level category breadcrumb & dynamic SI/enum filters inside CollectionView contextBar on IEC leaf selection', async () => {
    const { container } = render(<PlmPartsCatalogView />);
    await screen.findByText('SAP-R0402-10K');

    // In 'all' node, contextBar and dynamic param filters are absent
    expect(container.querySelector('[data-slot="collection-context"]')).toBeNull();
    expect(screen.queryByRole('region', { name: '动态物理参数筛选' })).toBeNull();

    // Common facets are present
    expect(screen.getByRole('button', { name: 'SAP 类型' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '优选等级' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '生命周期' })).toBeTruthy();

    // Expand mid-level node '被动元件' and select 3rd-level IEC leaf '贴片电阻' (resistor_smd)
    expandTreeNode('electronics_passive');
    fireEvent.click(await screen.findByText('贴片电阻'));

    await waitFor(() =>
      expect(plmApi.queryPlmPartsUnified).toHaveBeenLastCalledWith(
        expect.objectContaining({ nodeKey: 'resistor_smd', page: 1 }),
        expect.any(Object),
      ),
    );

    // Context bar appears inside CollectionView with 3-level active category trail and dynamic param filters
    const contextSlot = container.querySelector('[data-slot="collection-context"]');
    expect(contextSlot).toBeTruthy();
    const contextHead = contextSlot?.querySelector<HTMLElement>('.plm-catalog-context-head');
    expect(contextHead?.style.border).toMatch(/none|^$/);
    expect(contextSlot?.querySelector('[data-plm-active-category-label="true"]')?.textContent).toBe(
      '电子元器件 / 被动元件 / 贴片电阻',
    );
    expect(contextSlot?.querySelector('[data-plm-param-filters="true"]')).toBeTruthy();
    expect(contextSlot?.querySelector('[data-slot="parametric-filter-bar"]')).toBeTruthy();
    expect(await screen.findByRole('region', { name: '动态物理参数筛选' })).toBeTruthy();

    // ParametricFilterBar starts collapsed with summary bar, expands on click
    const pfbRoot = contextSlot?.querySelector<HTMLElement>('[data-slot="parametric-filter-bar"]');
    expect(pfbRoot?.dataset.expanded).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: '展开筛选' }));
    expect(pfbRoot?.dataset.expanded).toBe('true');

    // Dynamic number_si param column header uses right alignment
    const resistanceHeader = container.querySelector('.ag-header-cell[col-id="param:resistance"]');
    expect(resistanceHeader?.classList.contains('sw-cv-grid-header-right')).toBe(true);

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
    fireEvent.change(screen.getByRole('spinbutton', { name: '阻值最小值' }), { target: { value: '1' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: '阻值最大值' }), { target: { value: '100' } });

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

    // Clear all params via ParametricFilterBar reset button
    fireEvent.click(screen.getByRole('button', { name: '清空参数' }));
    await waitFor(() =>
      expect(plmApi.queryPlmPartsUnified).toHaveBeenLastCalledWith(
        expect.objectContaining({
          nodeKey: 'resistor_smd',
          paramFilters: [],
        }),
        expect.any(Object),
      ),
    );
  });

  it('uses shared table typography with zero legacy .plm-code/.plm-sap-type/.rd-cell-clamp-2 and single-line ellipsis with title tooltip', async () => {
    const { container } = render(<PlmPartsCatalogView />);
    await screen.findByText('SAP-R0402-10K');

    const table = container.querySelector('[data-slot="collection-grid-list"]')!;
    expect(table).toBeTruthy();
    expect(table.querySelector('.plm-code')).toBeNull();
    expect(table.querySelector('.plm-sap-type')).toBeNull();
    expect(table.querySelector('.rd-cell-clamp-2')).toBeNull();
    expect(table.querySelector('.plm-muted')).toBeNull();

    const specEl = screen.getAllByTitle('0402 10kΩ ±1% 1/16W')[0]!;
    expect(specEl.style.width).toBe('100%');
    expect(specEl.style.whiteSpace).toBe('nowrap');
    expect(specEl.style.overflow).toBe('hidden');
    expect(specEl.style.textOverflow).toBe('ellipsis');

    const nameEl = screen.getByTitle('贴片电阻 0402 10kΩ 1%');
    expect(nameEl.style.width).toBe('100%');
    expect(nameEl.style.whiteSpace).toBe('nowrap');
    expect(nameEl.style.overflow).toBe('hidden');
    expect(nameEl.style.textOverflow).toBe('ellipsis');

    const sapTypeEl = screen.getAllByTitle(/9005/)[0]!;
    expect(sapTypeEl.style.display).toBe('inline-block');
    expect(sapTypeEl.style.maxWidth).toBe('100%');
    expect(sapTypeEl.style.whiteSpace).toBe('nowrap');
    expect(sapTypeEl.style.overflow).toBe('hidden');
    expect(sapTypeEl.style.textOverflow).toBe('ellipsis');
    expect(sapTypeEl.style.verticalAlign).toBe('bottom');

    const reuseHeader = container.querySelector('.ag-header-cell[col-id="reuse_count"]');
    expect(reuseHeader?.classList.contains('sw-cv-grid-header-right')).toBe(true);
  });

  it('resets pagination to page 1 and clears row selection via contextKey when switching category or shortcut', async () => {
    render(<PlmPartsCatalogView />);
    await screen.findByText('SAP-R0402-10K');

    // Go to page 2 and wait for page 2 query to settle
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    await waitFor(() =>
      expect(plmApi.queryPlmPartsUnified).toHaveBeenLastCalledWith(
        expect.objectContaining({ nodeKey: 'all', page: 2 }),
        expect.any(Object),
      ),
    );
    await waitFor(() => {
      expect((screen.getByRole('button', { name: '上一页' }) as HTMLButtonElement).disabled).toBe(false);
      expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    });

    // Select a row -> bulk action bar appears
    const rowCheckbox = screen.getAllByRole('checkbox', { name: /选择|toggle row selection/i })[0]!;
    fireEvent.click(rowCheckbox);
    expect(await screen.findByRole('button', { name: /导出已选 \(1\)/ })).toBeTruthy();

    // Expand mid-level node and switch category to '贴片电阻' -> page resets to 1 and selection clears
    expandTreeNode('electronics_passive');
    fireEvent.click(await screen.findByText('贴片电阻'));
    await waitFor(() =>
      expect(plmApi.queryPlmPartsUnified).toHaveBeenLastCalledWith(
        expect.objectContaining({ nodeKey: 'resistor_smd', page: 1 }),
        expect.any(Object),
      ),
    );
    expect(screen.queryByRole('button', { name: /导出已选/ })).toBeNull();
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
    const rowCheckbox = screen.getAllByRole('checkbox', { name: /选择|toggle row selection/i })[0]!;
    fireEvent.click(rowCheckbox);
    expect(await screen.findByRole('button', { name: /批量富化 \(1\)/ })).toBeTruthy();

    // Expand ParametricFilterBar and trigger slow request (#2) by clicking chip 0402
    fireEvent.click(screen.getByRole('button', { name: '展开筛选' }));
    const chip0402 = screen.getByRole('button', { name: '0402' }) as HTMLButtonElement;
    fireEvent.click(chip0402);

    // While loading: tree nodes and param chips MUST NOT be disabled
    const treeNodeRow = document.querySelector<HTMLElement>('[role="treeitem"][data-id="electronics_passive"]')!;
    expect(treeNodeRow.getAttribute('aria-disabled')).toBeNull();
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
    const { container } = render(<PlmPartsCatalogView />);
    await screen.findByText('SAP-R0402-10K');

    const getSortHeader = () =>
      container.querySelector<HTMLElement>('.ag-header-cell[col-id="reuse_count"] .ag-header-cell-label') ??
      screen.getByText('复用次数');

    // Click 1: asc
    fireEvent.click(getSortHeader());
    await waitFor(() =>
      expect(plmApi.queryPlmPartsUnified).toHaveBeenLastCalledWith(
        expect.objectContaining({ sortBy: 'reuse_count', sortOrder: 'asc', page: 1 }),
        expect.any(Object),
      ),
    );

    // Click 2: desc
    fireEvent.click(getSortHeader());
    await waitFor(() =>
      expect(plmApi.queryPlmPartsUnified).toHaveBeenLastCalledWith(
        expect.objectContaining({ sortBy: 'reuse_count', sortOrder: 'desc', page: 1 }),
        expect.any(Object),
      ),
    );

    // Click 3: clear (returns to default sap_code asc)
    fireEvent.click(getSortHeader());
    await waitFor(() =>
      expect(plmApi.queryPlmPartsUnified).toHaveBeenLastCalledWith(
        expect.objectContaining({ sortBy: 'sap_code', sortOrder: 'asc', page: 1 }),
        expect.any(Object),
      ),
    );
  });

  it('handles manual server pagination without slicing and falls back to onOpenPartDetail when onSelectPartSap is omitted', async () => {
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

  it('prefers onSelectPartSap with hasSubBom over onOpenPartDetail when both callbacks are provided', async () => {
    const onSelectPartSap = vi.fn();
    const onOpenPartDetail = vi.fn();
    render(
      <PlmPartsCatalogView
        onSelectPartSap={onSelectPartSap}
        onOpenPartDetail={onOpenPartDetail}
      />,
    );
    await screen.findByText('SAP-R0402-10K');

    fireEvent.click(screen.getByRole('button', { name: 'SAP-R0402-10K' }));
    expect(onSelectPartSap).toHaveBeenCalledWith('SAP-R0402-10K', { hasSubBom: false });
    expect(onOpenPartDetail).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'SAP-C0402-100N' }));
    expect(onSelectPartSap).toHaveBeenCalledWith('SAP-C0402-100N', { hasSubBom: true });
    expect(onOpenPartDetail).not.toHaveBeenCalled();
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

    // Entering 数据治理 exposes 4 secondary governance tabs with 规格清洗 active by default
    fireEvent.click(screen.getByRole('tab', { name: '数据治理' }));
    const govTabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-plm-governance-tabs] [role="tab"]'));
    expect(govTabs.map((t) => t.textContent?.trim())).toEqual(['规格清洗', '归一优选', '呆滞治理', 'SAP整改']);
    expect(govTabs[0]?.getAttribute('aria-selected')).toBe('true');
  });

  it('renders SavedViewsBar quick views and switches filters to re-query backend', async () => {
    render(<PlmPartsCatalogView />);
    await screen.findByText('SAP-R0402-10K');

    const viewsBar = screen.getByRole('group', { name: '物料主数据视图' });
    expect(viewsBar).toBeTruthy();
    expect(screen.getByRole('button', { name: '全部物料' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '整机成品' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '自制半成品' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '外购元器件' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '优选件' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '整机成品' }));
    await waitFor(() =>
      expect(plmApi.queryPlmPartsUnified).toHaveBeenLastCalledWith(
        expect.objectContaining({ productType: '9001', page: 1 }),
        expect.any(Object),
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: '自制半成品' }));
    await waitFor(() =>
      expect(plmApi.queryPlmPartsUnified).toHaveBeenLastCalledWith(
        expect.objectContaining({ productType: '9006', page: 1 }),
        expect.any(Object),
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: '外购元器件' }));
    await waitFor(() =>
      expect(plmApi.queryPlmPartsUnified).toHaveBeenLastCalledWith(
        expect.objectContaining({ productType: '9003,9004', page: 1 }),
        expect.any(Object),
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: '优选件' }));
    await waitFor(() =>
      expect(plmApi.queryPlmPartsUnified).toHaveBeenLastCalledWith(
        expect.objectContaining({ preferredGrade: '优选', page: 1 }),
        expect.any(Object),
      ),
    );
  });

  it('enables AG Grid column filters and exposes the floating filter row toggle in DisplayMenu', async () => {
    const { container } = render(<PlmPartsCatalogView />);
    await screen.findByText('SAP-R0402-10K');

    const displayBtn = screen.getByRole('button', { name: /显示/ });
    fireEvent.keyDown(displayBtn, { key: 'Enter' });

    const floatingToggle = await screen.findByRole('menuitemcheckbox', { name: /显示列筛选行/ });
    expect(floatingToggle).toBeTruthy();
    fireEvent.click(floatingToggle);

    await waitFor(() => {
      expect(container.querySelector('.ag-floating-filter')).toBeTruthy();
    });
  });

  it('hides zero-count preferred_cbb shortcut, moves 批量富化导入 into more-actions menu, and keeps crisp search placeholder and #btnPlmExportCsv', async () => {
    vi.mocked(plmApi.fetchPlmPartsCatalogTree).mockResolvedValueOnce({
      ...MOCK_TREE,
      shortcuts: [
        { key: 'all', label: '全部', count: 120 },
        { key: 'preferred_cbb', label: '优选/CBB', count: 0 },
        { key: 'unclassified', label: '待清洗/未归类', count: 14 },
      ],
      treeCounts: {
        ...MOCK_TREE.treeCounts,
        preferred_cbb: 0,
      },
    });

    const { container } = render(<PlmPartsCatalogView />);
    await screen.findByText('SAP-R0402-10K');

    // Zero-count preferred_cbb shortcut is omitted to avoid clashing with top '优选件'
    expect(screen.queryByText('优选 CBB')).toBeNull();
    expect(screen.getByText('待清洗未归类')).toBeTruthy();

    // Search placeholder is concise and #btnPlmExportCsv stays in toolbar
    const searchBox = screen.getByRole('searchbox', { name: '搜索物料主数据' }) as HTMLInputElement;
    expect(searchBox.placeholder).toBe('搜索料号 / 名称 / 规格，支持多词组合');
    expect(container.querySelector('#btnPlmExportCsv')).toBeTruthy();

    // 批量富化导入 is moved out of primary toolbar into the more-actions menu
    expect(screen.queryByRole('button', { name: '批量富化导入' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '更多操作' }));
    const bulkBtn = await screen.findByRole('button', { name: '批量富化导入' });
    expect(bulkBtn.getAttribute('data-plm-open-bulk-enrich')).toBe('true');
  });
});
