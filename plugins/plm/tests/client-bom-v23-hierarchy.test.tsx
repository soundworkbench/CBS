// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { PlmBomEnrichedRow, PlmBomResponse, PlmPart } from '../src/shared/plm/index.js';
import type { BomLinkedDocsEntry } from '../src/shared/product-workbench/types';
import { PlmBomTree } from '../src/client/plm/PlmBomTree';

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { value: 1440, writable: true, configurable: true });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makePart(overrides: Partial<PlmPart> & { sap: string; name: string }): PlmPart {
  return {
    rev: 'A.1',
    tool: 'Cadence',
    category: '电子元器件',
    productType: '9005',
    reuse: '优选标准件',
    lifecycle: '已发布',
    lockLabel: '已发布',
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

function makeV23BomResponse(): {
  bomResponse: PlmBomResponse;
  linkedDocsBySap: Record<string, BomLinkedDocsEntry>;
} {
  const rootPart = makePart({
    sap: '9001-0001',
    name: '防爆声学终端 A1',
    productType: 'FERT',
    category: '整机成品',
    hasBom: true,
    cleansingStatus: 'approved',
  });
  const mainBoard = makePart({
    sap: '9003-1001',
    name: '主控 PCBA 板',
    productType: '9003',
    category: 'PCBA',
    shape: 'pcb',
    hasBom: true,
    cleansingStatus: 'approved',
  });
  const subBoard = makePart({
    sap: '9003-1002',
    name: '阵列采集 PCBA 板',
    productType: '9003',
    category: 'PCBA',
    shape: 'pcb',
    hasBom: true,
    cleansingStatus: 'approved',
  });
  const sharedCap = makePart({
    sap: '9005-0100',
    name: '贴片电容 100nF 50V',
    productType: '9005',
    mpn: 'GRM155R71H104KE14D',
    mfrBrand: 'Murata',
    packageSpec: '0402 X7R',
    preferredGrade: '优选 CBB',
    cleansingStatus: 'approved',
    avl: [
      { vendor: 'Murata', role: '主', status: 'approved' },
      { vendor: 'TDK', role: '备', status: 'approved' },
    ],
  });
  const exSensor = makePart({
    sap: '9005-0200',
    name: '防爆本安隔离光耦',
    productType: '9005',
    mpn: 'ACPL-072L-000E',
    mfrBrand: 'Broadcom',
    packageSpec: 'SOIC-8',
    preferredGrade: '专控关键件',
    cleansingStatus: 'pending',
    avl: [{ vendor: 'Broadcom', role: '主', status: 'approved' }],
  });

  const rows: PlmBomEnrichedRow[] = [
    {
      lvl: 0,
      sap: rootPart.sap,
      qty: 1,
      unit: 'SET',
      diff: 'same',
      part: rootPart,
      hasChildren: true,
      parentSap: null,
    },
    {
      lvl: 1,
      sap: mainBoard.sap,
      qty: 1,
      unit: 'PCS',
      diff: 'same',
      part: mainBoard,
      hasChildren: true,
      parentSap: rootPart.sap,
    },
    {
      lvl: 2,
      sap: sharedCap.sap,
      qty: 4,
      unit: 'PCS',
      refDes: 'C1,C2,C3,C4',
      diff: 'same',
      part: sharedCap,
      hasChildren: false,
      parentSap: mainBoard.sap,
      substitutes: [
        {
          id: 11,
          scope: 'local_row',
          rankLabel: '优先替代',
          priority: 1,
          substituteSap: '9005-0101',
          substituteName: 'TDK 贴片电容 100nF',
          mpn: 'C1005X7R1H104K',
          mfrBrand: 'TDK',
          preferredGrade: '优选',
          status: '已核准',
        },
        {
          id: 12,
          scope: 'global_part',
          rankLabel: '备选替代',
          priority: 2,
          substituteSap: '9005-0102',
          substituteName: '国巨贴片电容 100nF',
          mpn: 'CC0402KRX7R9BB104',
          mfrBrand: 'Yageo',
          preferredGrade: '常规',
          status: '已核准',
        },
      ],
    },
    {
      lvl: 2,
      sap: exSensor.sap,
      qty: 1,
      unit: 'PCS',
      refDes: 'U12',
      diff: 'same',
      part: exSensor,
      hasChildren: false,
      parentSap: mainBoard.sap,
      substitutes: [
        {
          id: 21,
          scope: 'local_row',
          rankLabel: '防爆禁替',
          priority: 1,
          substituteSap: '9005-0299',
          substituteName: '非认证隔离光耦',
          mpn: 'ISO7721D',
          mfrBrand: 'TI',
          status: '已拦截',
        },
      ],
    },
    {
      lvl: 1,
      sap: subBoard.sap,
      qty: 1,
      unit: 'PCS',
      diff: 'same',
      part: subBoard,
      hasChildren: true,
      parentSap: rootPart.sap,
    },
    {
      lvl: 2,
      sap: sharedCap.sap,
      qty: 8,
      unit: 'PCS',
      refDes: 'C21..C28',
      diff: 'same',
      part: sharedCap,
      hasChildren: false,
      parentSap: subBoard.sap,
    },
  ];

  const makeDoc = (sapCode: string, opts: { hasFile?: boolean; exLock?: boolean } = {}): BomLinkedDocsEntry => ({
    sapCode,
    files: opts.hasFile
      ? [
          {
            fileId: `F-${sapCode}`,
            sapCode,
            fileName: `${sapCode}.step`,
            fileCategory: 'step_3d',
            version: 'A.1',
            lifecycle: '已发布',
            drawingPackageId: null,
            drawingNo: null,
            signoffLocked: false,
          },
        ]
      : [],
    drawingPackages: [],
    exGuardLocks: opts.exLock
      ? [
          {
            id: 99,
            partSapCode: sapCode,
            parentSapCode: mainBoard.sap,
            guardType: 'ex_proof',
            status: 'active',
            certNo: 'EX-2026-88',
            reason: '防爆本安认证核心件禁替',
          },
        ]
      : [],
    hasActiveExLock: Boolean(opts.exLock),
    signoffSummary: { totalPackages: 0, releasedCount: 0, inSignoffCount: 0, draftCount: 0 },
  });

  const linkedDocsBySap: Record<string, BomLinkedDocsEntry> = {
    [rootPart.sap]: makeDoc(rootPart.sap, { hasFile: true }),
    [mainBoard.sap]: makeDoc(mainBoard.sap, { hasFile: true }),
    [subBoard.sap]: makeDoc(subBoard.sap, { hasFile: false }),
    [sharedCap.sap]: makeDoc(sharedCap.sap, { hasFile: true }),
    [exSensor.sap]: makeDoc(exSensor.sap, { hasFile: false, exLock: true }),
  };

  return {
    bomResponse: {
      bom: {
        id: 'BOM-9001-0001',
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
        productId: 'BOM-9001-0001',
        productName: rootPart.name,
        baseRev: '01',
        draftRev: 'Active',
        feishuProjId: '',
        sapStatus: 'SAP S/4HANA',
        counts: { total: rows.length, same: rows.length, added: 0, modified: 0, removed: 0 },
        rows,
      },
    },
    linkedDocsBySap,
  };
}

describe('PlmBomTree v2.3 CollectionGridTree & CategoryTreeSidebar integration (item:1200)', () => {
  const sortByRowIndex = <T extends HTMLElement>(els: Iterable<T>): T[] =>
    Array.from(els).sort(
      (a, b) =>
        Number(a.closest<HTMLElement>('[row-index]')?.getAttribute('row-index') ?? 0) -
        Number(b.closest<HTMLElement>('[row-index]')?.getAttribute('row-index') ?? 0),
    );

  it('renders stickyFirstColumn + outline numbers + column 2 SAP + attachedRows substitutes without A/B prefix', async () => {
    const { bomResponse, linkedDocsBySap } = makeV23BomResponse();
    const { container } = render(
      <PlmBomTree
        bomSummaries={[]}
        bomSelection={{ productId: '9001-0001', plant: '1000', label: '防爆声学终端 A1' }}
        bomResponse={bomResponse}
        viewMode="tree"
        searchQuery=""
        selectedSap={null}
        onChangeViewMode={vi.fn()}
        onSelectBom={vi.fn()}
        onSelectPart={vi.fn()}
        onSelectPartSap={vi.fn()}
        linkedDocsBySap={linkedDocsBySap}
      />,
    );

    await waitFor(
      () => expect(container.querySelector('[data-slot="collection-grid-tree"]')).toBeTruthy(),
      { timeout: 5000 },
    );
    await waitFor(
      () => expect(container.querySelector('[data-plm-bom-row="9001-0001"]')).toBeTruthy(),
      { timeout: 5000 },
    );

    const treeRoot = container.querySelector<HTMLElement>('[data-slot="collection-grid-tree"]')!;
    expect(treeRoot.dataset.stickyFirstColumn).toBe('true');

    // No subtitle stacking in singleRow mode
    expect(treeRoot.querySelector('.sw-rc-tree-sub')).toBeNull();

    // Column 1 is frozen structure+name, Column 2 is independent SAP 料号
    const headers = Array.from(treeRoot.querySelectorAll('[role="columnheader"]')).map((th) =>
      th.textContent?.trim(),
    );
    expect(headers[0]).toBe('BOM 结构与物料');
    expect(headers[1]).toBe('SAP 料号');

    // Outline numbers 0 / 1 / 1.1 / 1.2 / 2 / 2.1 (sorted by row-index ascending)
    const outlines = sortByRowIndex(
      treeRoot.querySelectorAll<HTMLElement>('[data-slot="tree-outline"]'),
    ).map((el) => el.textContent?.trim());
    expect(outlines).toEqual(['0', '1', '1.1', '1.2', '2', '2.1']);

    // Attached substitute rows rendered via standard CollectionGridTree attachedRows
    const attachedBadges = sortByRowIndex(
      treeRoot.querySelectorAll<HTMLElement>('[data-slot="tree-attached-badge"]'),
    ).map((el) => el.textContent?.trim());
    expect(attachedBadges).toEqual(['优先替代', '备选替代', '防爆禁替']);
    for (const badge of attachedBadges) {
      expect(badge).not.toMatch(/^[AB][\s.:：-]/);
    }

    // Toggling substitute pill collapses and expands attached rows via expandedAttachedIds
    const toggleBtn = container.querySelector<HTMLButtonElement>('[data-plm-sub-toggle="9005-0100"]')!;
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(toggleBtn);
    await waitFor(
      () => expect(treeRoot.querySelectorAll('[data-slot="tree-attached-badge"]')).toHaveLength(1),
      { timeout: 5000 },
    );
    expect(
      container
        .querySelector<HTMLButtonElement>('[data-plm-sub-toggle="9005-0100"]')!
        .getAttribute('aria-expanded'),
    ).toBe('false');
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-plm-sub-toggle="9005-0100"]')!);
    await waitFor(
      () => expect(treeRoot.querySelectorAll('[data-slot="tree-attached-badge"]')).toHaveLength(3),
      { timeout: 5000 },
    );
  });

  it('supports 3 viewModes (tree/single/rollup with cross-board qty sum), 4 columnPresets (incl. 电子 SMT), quickFilters with ancestors, and focusable breadcrumb', async () => {
    const { bomResponse, linkedDocsBySap } = makeV23BomResponse();
    const { container } = render(
      <PlmBomTree
        bomSummaries={[]}
        bomSelection={{ productId: '9001-0001', plant: '1000' }}
        bomResponse={bomResponse}
        viewMode="tree"
        searchQuery=""
        selectedSap={null}
        onChangeViewMode={vi.fn()}
        onSelectBom={vi.fn()}
        onSelectPart={vi.fn()}
        onSelectPartSap={vi.fn()}
        linkedDocsBySap={linkedDocsBySap}
      />,
    );

    await waitFor(
      () => expect(container.querySelector('[data-plm-bom-row="9001-0001"]')).toBeTruthy(),
      { timeout: 5000 },
    );

    // 1. Native CollectionGridTree renders columnPresets & quickFilters; control bar only keeps search & lifecycle filter
    const headerBar = container.querySelector<HTMLElement>('.rd-ebom-bar')!;
    const controlBar = container.querySelector<HTMLElement>('[data-plm-ebom-controls="true"]')!;
    const gridTree = container.querySelector<HTMLElement>('[data-slot="collection-grid-tree"]')!;
    expect(headerBar).toBeTruthy();
    expect(controlBar).toBeTruthy();
    expect(gridTree).toBeTruthy();
    expect(headerBar.querySelector('#plmBomSearch')).toBeNull();
    expect(controlBar.querySelector('#plmBomSearch')).toBeTruthy();
    expect(controlBar.querySelector('[data-slot="tree-column-presets"]')).toBeNull();
    expect(controlBar.querySelector('[data-slot="tree-quick-filters"]')).toBeNull();
    expect(gridTree.querySelector('[data-slot="tree-column-presets"]')).toBeTruthy();
    expect(gridTree.querySelector('[data-slot="tree-quick-filters"]')).toBeTruthy();

    // 4 columnPresets: 工程结构 / 电子 SMT / 图档合规 / 成本风险
    const presetButtons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-slot="tree-column-presets"] button'),
    ).map((b) => b.textContent?.trim());
    expect(presetButtons).toEqual(['工程结构', '电子 SMT', '图档合规', '成本风险']);

    fireEvent.click(screen.getByRole('button', { name: '电子 SMT' }));
    await waitFor(
      () =>
        expect(container.querySelector('[data-plm-bom-refdes="9005-0100"]')?.textContent).toBe(
          'C1,C2,C3,C4',
        ),
      { timeout: 5000 },
    );
    expect(container.querySelector('[data-plm-bom-mpn="9005-0100"]')?.textContent).toBe('GRM155R71H104KE14D');
    expect(container.querySelector('[data-plm-bom-brand="9005-0100"]')?.textContent).toBe('Murata');
    expect(container.querySelector('[data-plm-bom-pkg="9005-0100"]')?.textContent).toBe('0402 X7R');

    // Switch to 图档合规 & 成本风险
    fireEvent.click(screen.getByRole('button', { name: '图档合规' }));
    await waitFor(() => expect(screen.getByText('待清洗')).toBeTruthy(), { timeout: 5000 });

    fireEvent.click(screen.getByRole('button', { name: '成本风险' }));
    await waitFor(
      () => expect(screen.getAllByText('多源受控').length).toBeGreaterThanOrEqual(1),
      { timeout: 5000 },
    );

    // Back to 工程结构
    fireEvent.click(screen.getByRole('button', { name: '工程结构' }));

    // 2. 3 viewModes: 层级 / 单层 / 汇总
    const modeButtons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-slot="tree-view-modes"] button'),
    ).map((b) => b.textContent?.trim());
    expect(modeButtons).toEqual(['层级', '单层', '汇总']);

    // Single-level shows direct children of root (mainBoard + subBoard)
    fireEvent.click(screen.getByRole('button', { name: '单层' }));
    await waitFor(
      () =>
        expect(
          sortByRowIndex(container.querySelectorAll<HTMLElement>('[data-plm-bom-row]')).map(
            (el) => el.dataset.plmBomRow,
          ),
        ).toEqual(['9003-1001', '9003-1002']),
      { timeout: 5000 },
    );

    // Rollup sums sharedCap qty across both boards (4 + 8 = 12) and shows merge toggle
    fireEvent.click(screen.getByRole('button', { name: '汇总' }));
    await waitFor(
      () => expect(container.querySelector('[data-slot="tree-rollup-toggle"]')).toBeTruthy(),
      { timeout: 5000 },
    );
    const capRowId = container
      .querySelector('[data-plm-bom-row="9005-0100"]')!
      .closest<HTMLElement>('[role="row"]')!
      .getAttribute('row-id')!;
    const capRowParts = Array.from(
      container.querySelectorAll<HTMLElement>('[role="row"]'),
    ).filter((el) => el.getAttribute('row-id') === capRowId);
    expect(capRowParts.map((r) => r.textContent).join(' ')).toContain('跨 2 处合并');
    const capQtyEl = capRowParts.find((r) => r.querySelector('.rd-ebom-qty-num'))?.querySelector('.rd-ebom-qty-num');
    expect(capQtyEl?.textContent).toBe('12');

    // Back to tree mode
    fireEvent.click(screen.getByRole('button', { name: '层级' }));

    // 3. quickFilters preserve ancestor paths
    const qfLabels = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-slot="tree-quick-filter"]'),
    ).map((b) => b.textContent?.replace(/\d+$/, '').trim());
    expect(qfLabels).toEqual(['缺图档', '单供风险', '防爆禁替', '有替代料', '未清洗']);

    const exFilterBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-slot="tree-quick-filter"]'),
    ).find((b) => b.textContent?.includes('防爆禁替'))!;
    fireEvent.click(exFilterBtn);
    await waitFor(
      () =>
        expect(
          sortByRowIndex(container.querySelectorAll<HTMLElement>('[data-plm-bom-row]')).map(
            (el) => el.dataset.plmBomRow,
          ),
        ).toEqual(['9001-0001', '9003-1001', '9005-0200']),
      { timeout: 5000 },
    );
    // Toggle off quickFilter
    fireEvent.click(exFilterBtn);

    // 4. Focusable subassembly breadcrumb
    const focusMainBoardBtn = await screen.findByRole('button', { name: '聚焦主控 PCBA 板' });
    fireEvent.click(focusMainBoardBtn);
    const breadcrumb = container.querySelector('[data-slot="tree-focus-breadcrumb"]')!;
    expect(breadcrumb).toBeTruthy();
    expect(breadcrumb.textContent).toContain('主控 PCBA 板');
    fireEvent.click(screen.getByRole('button', { name: '返回全树' }));
    expect(container.querySelector('[data-slot="tree-focus-breadcrumb"]')).toBeNull();
  });

  it('links row click to onSelectPartSap drawer when 3D split is off, and auto-collapses CategoryTreeSidebar + highlights 3D on row click when 3D split is on', async () => {
    const { bomResponse, linkedDocsBySap } = makeV23BomResponse();
    const onSelectPartSap = vi.fn();
    const onSelectPart = vi.fn();

    const { container } = render(
      <PlmBomTree
        bomSummaries={[]}
        bomSelection={{ productId: '9001-0001', plant: '1000' }}
        bomResponse={bomResponse}
        viewMode="tree"
        searchQuery=""
        selectedSap={null}
        onChangeViewMode={vi.fn()}
        onSelectBom={vi.fn()}
        onSelectPart={onSelectPart}
        onSelectPartSap={onSelectPartSap}
        linkedDocsBySap={linkedDocsBySap}
      />,
    );

    await waitFor(
      () => expect(container.querySelector('[data-plm-bom-category-cell="9003-1001"]')).toBeTruthy(),
      { timeout: 5000 },
    );

    const catalogPane = container.querySelector<HTMLElement>('[data-plm-bom-catalog="true"]')!;
    expect(catalogPane.dataset.collapsed).toBeUndefined();

    // 3D split OFF: clicking any BOM row opens right standard part detail drawer via onSelectPartSap
    fireEvent.click(container.querySelector<HTMLElement>('[data-plm-bom-category-cell="9003-1001"]')!);
    expect(onSelectPartSap).toHaveBeenCalledWith('9003-1001', { hasSubBom: true });
    onSelectPartSap.mockClear();

    // Toggle 3D split ON -> left CategoryTreeSidebar auto-collapses & 3D pane renders
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-plm-bom-3d-toggle="true"]')!);
    expect(catalogPane.dataset.collapsed).toBe('true');
    const pane3d = container.querySelector<HTMLElement>('[data-plm-bom-3d-pane="true"]')!;
    expect(pane3d).toBeTruthy();

    // 3D split ON: clicking a BOM row highlights 3D instead of opening right drawer
    fireEvent.click(container.querySelector<HTMLElement>('[data-plm-bom-category-cell="9005-0200"]')!);
    expect(onSelectPartSap).not.toHaveBeenCalled();
    expect(pane3d.getAttribute('data-plm-3d-highlight-sap')).toBe('9005-0200');

    // 3D split ON: clicking SAP 料号 opens right standard part detail drawer via onSelectPartSap
    fireEvent.click(
      container.querySelector<HTMLButtonElement>('[data-plm-bom-row="9005-0200"] [data-plm-part-link="sap"]')!,
    );
    expect(onSelectPartSap).toHaveBeenCalledWith('9005-0200', { hasSubBom: false });

    // Closing 3D split restores left sidebar
    fireEvent.click(screen.getByRole('button', { name: '关闭三维分屏' }));
    expect(container.querySelector('[data-plm-bom-3d-pane="true"]')).toBeNull();
    expect(catalogPane.dataset.collapsed).toBeUndefined();
  });
});
