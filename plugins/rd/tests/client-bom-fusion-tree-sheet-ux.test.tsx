// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { PlmBomEnrichedRow, PlmBomResponse, PlmPart } from '../src/shared/plm/index.js';
import {
  BOM_TREE_BASE_LEFT,
  BOM_TREE_INDENT_STEP,
  bomTreeGuideX,
  computeBomOutlineNumbers,
  PlmBomTree,
} from '../src/client/plm/PlmBomTree';
import { PlmPartsMasterTable } from '../src/client/plm/PlmBomTables';
import { formatBomCategoryLabel } from '../src/client/plm/plmClientTypes';
import { DetailSheet } from '../src/client/components/DetailSheet';
import { buildPlmDrawerPayload } from '../src/client/plm/PlmDrawerSync';

afterEach(() => {
  cleanup();
});

function makePart(overrides: Partial<PlmPart> & { sap: string; name: string }): PlmPart {
  return {
    rev: 'A.1',
    tool: 'SolidWorks',
    category: '',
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
    updatedAt: '2026-04-01T00:00:00Z',
    ...overrides,
  };
}

function makeMultiLevelBom(): PlmBomResponse {
  const pRoot = makePart({
    sap: '100-0001',
    name: '整机主机',
    productType: 'FERT',
    category: 'FERT',
    hasBom: true,
    spec: '主控整机',
  });
  const pSub1 = makePart({
    sap: '200-0010',
    name: '主控板组件',
    productType: '9003',
    category: '9003',
    shape: 'pcb',
    hasBom: true,
    spec: '4层板',
  });
  const pLeaf11 = makePart({
    sap: '300-0101',
    name: '音频 DSP 芯片',
    productType: '9005',
    category: '9005',
    tool: 'Cadence',
    spec: 'QFN-48',
  });
  const pSub12 = makePart({
    sap: '200-0012',
    name: '屏蔽罩子装配件',
    productType: '9003',
    category: '9003',
    hasBom: true,
    spec: '不锈钢',
  });
  const pLeaf121 = makePart({
    sap: '300-0121',
    name: '贴片电容 100nF',
    productType: '9005',
    category: '9005',
    tool: 'Altium',
    spec: '0402 X7R',
  });
  const pSub2 = makePart({
    sap: '400-0020',
    name: '铝合金外壳',
    productType: 'HALB',
    category: '结构件',
    spec: 'CNC 6061',
  });

  const rows: PlmBomEnrichedRow[] = [
    { lvl: 0, sap: pRoot.sap, qty: 1, unit: 'SET', diff: 'same', part: pRoot, hasChildren: true, parentSap: null },
    { lvl: 1, sap: pSub1.sap, qty: 1, unit: 'PCS', diff: 'same', part: pSub1, hasChildren: true, parentSap: pRoot.sap },
    { lvl: 2, sap: pLeaf11.sap, qty: 2, unit: 'PCS', diff: 'same', part: pLeaf11, hasChildren: false, parentSap: pSub1.sap },
    { lvl: 2, sap: pSub12.sap, qty: 1, unit: 'PCS', diff: 'same', part: pSub12, hasChildren: true, parentSap: pSub1.sap },
    { lvl: 3, sap: pLeaf121.sap, qty: 12, unit: 'PCS', diff: 'same', part: pLeaf121, hasChildren: false, parentSap: pSub12.sap },
    { lvl: 1, sap: pSub2.sap, qty: 1, unit: 'PCS', diff: 'same', part: pSub2, hasChildren: false, parentSap: pRoot.sap },
  ];

  return {
    bom: {
      id: 'BOM-100-0001',
      productName: pRoot.name,
      baseRev: '01',
      draftRev: 'Active',
      feishuProjId: '',
      sapStatus: 'SAP S/4HANA',
      material: pRoot.sap,
      productType: 'FERT',
      plant: '1000',
      dataSource: 'sap_live',
      rows,
      updatedAt: '2026-04-01T00:00:00Z',
    },
    rows,
    diffSummary: {
      productId: 'BOM-100-0001',
      productName: pRoot.name,
      baseRev: '01',
      draftRev: 'Active',
      feishuProjId: '',
      sapStatus: 'SAP S/4HANA',
      counts: { total: rows.length, same: rows.length, added: 0, modified: 0, removed: 0 },
      rows,
    },
    productTypeLabels: {
      FERT: '整机成品',
      HALB: '自制半成品',
      '9003': 'PCBA与屏蔽箱半成品',
      '9005': '电子元器件',
    },
  };
}

describe('Plan 1 BOM Fusion Tree, Plan B DetailSheet Header & Hyperlink Navigation', () => {
  it('omits outline column by default while rendering 1级/2级 controls, 0px zero-offset guides, parent/child indentation, and deduplicated SAP categories', () => {
    const bomRes = makeMultiLevelBom();
    expect(computeBomOutlineNumbers(bomRes.rows)).toEqual(['0', '1', '1.1', '1.2', '1.2.1', '2']);
    expect(formatBomCategoryLabel('9003', '9003', 'PCBA与屏蔽箱半成品')).toBe('9003 PCBA与屏蔽箱半成品');
    expect(formatBomCategoryLabel('9005', '9005', '电子元器件')).toBe('9005 电子元器件');
    expect(formatBomCategoryLabel('结构件', 'HALB', '自制半成品')).toBe('结构件 · HALB 自制半成品');

    const onSelectPart = vi.fn();
    const onOpenPartDetail = vi.fn();

    const { container } = render(
      <PlmBomTree
        bomSummaries={[]}
        bomSelection={{ productId: '100-0001', label: '整机主机' }}
        bomResponse={bomRes}
        viewMode="tree"
        searchQuery=""
        selectedSap={null}
        onChangeViewMode={vi.fn()}
        onSelectBom={vi.fn()}
        onSelectPart={onSelectPart}
        onOpenPartDetail={onOpenPartDetail}
        enableLinkedDocs={false}
      />,
    );

    // 1. Default headers omit pure outline column ("大纲" / "大纲号")
    const headerTexts = Array.from(container.querySelectorAll('table[data-plm-table="ebom"] thead th')).map(
      (th) => th.textContent?.trim(),
    );
    expect(headerTexts).not.toContain('大纲');
    expect(headerTexts).not.toContain('大纲号');
    expect(container.querySelectorAll('[data-plm-outline-cell]')).toHaveLength(0);

    // 2. Zero-offset geometry iron rule: tree cell paddingLeft === 0px, stem/elbow aligned with baseLeft + level*22 + 9.5
    const rootTreeCell = container.querySelector<HTMLElement>('[data-plm-tree-cell="100-0001"]')!;
    expect(rootTreeCell.style.paddingLeft).toBe('0px');
    const rootStem = rootTreeCell.querySelector<HTMLElement>('.tree-guide-stem')!;
    expect(rootStem.style.left).toBe(`${bomTreeGuideX(0)}px`);
    expect(bomTreeGuideX(0)).toBe(BOM_TREE_BASE_LEFT + 9.5);

    const sub1TreeCell = container.querySelector<HTMLElement>('[data-plm-tree-cell="200-0010"]')!;
    const sub1Stem = sub1TreeCell.querySelector<HTMLElement>('.tree-guide-stem')!;
    const sub1Elbow = sub1TreeCell.querySelector<HTMLElement>('.tree-guide-elbow')!;
    expect(sub1Stem.style.left).toBe(`${BOM_TREE_BASE_LEFT + 1 * BOM_TREE_INDENT_STEP + 9.5}px`);
    expect(sub1Elbow.style.left).toBe(`${BOM_TREE_BASE_LEFT + 0 * BOM_TREE_INDENT_STEP + 9.5}px`);
    const rootPad = parseFloat(rootTreeCell.querySelector<HTMLElement>('.tree-content')!.style.paddingLeft);
    const sub1Pad = parseFloat(sub1TreeCell.querySelector<HTMLElement>('.tree-content')!.style.paddingLeft);
    expect(sub1Pad).toBeGreaterThan(rootPad);

    // 3. Sub-assembly child count pills
    const rootCountPill = rootTreeCell.querySelector<HTMLElement>('[data-plm-child-count]')!;
    expect(rootCountPill.textContent?.trim()).toBe('2 项');
    const sub1CountPill = sub1TreeCell.querySelector<HTMLElement>('[data-plm-child-count]')!;
    expect(sub1CountPill.textContent?.trim()).toBe('2 项');

    // 4. Deduplicated SAP category labels (no "9003 · 9003 自定义物料")
    const sub1Cat = container.querySelector<HTMLElement>('[data-plm-bom-category-cell="200-0010"]')!;
    expect(sub1Cat.textContent).toContain('9003 PCBA与屏蔽箱半成品');
    expect(sub1Cat.textContent).not.toContain('9003 · 9003');
    expect(sub1Cat.textContent).not.toContain('自定义物料');

    const leaf11Cat = container.querySelector<HTMLElement>('[data-plm-bom-category-cell="300-0101"]')!;
    expect(leaf11Cat.textContent).toContain('9005 电子元器件');
    expect(leaf11Cat.textContent).not.toContain('9005 · 9005');

    // 5. Level 1 / Level 2 / Expand All / Collapse All buttons
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-plm-expand-level="1"]')!);
    expect(
      Array.from(container.querySelectorAll<HTMLElement>('tr[data-plm-bom-row]')).map((el) => el.dataset.plmBomRow),
    ).toEqual(['100-0001', '200-0010', '400-0020']);

    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-plm-expand-level="2"]')!);
    expect(
      Array.from(container.querySelectorAll<HTMLElement>('tr[data-plm-bom-row]')).map((el) => el.dataset.plmBomRow),
    ).toEqual(['100-0001', '200-0010', '300-0101', '200-0012', '400-0020']);

    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-plm-expand-level="all"]')!);
    expect(container.querySelectorAll('tr[data-plm-bom-row]')).toHaveLength(6);

    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-plm-expand-level="0"]')!);
    expect(container.querySelectorAll('tr[data-plm-bom-row]')).toHaveLength(1);

    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-plm-expand-level="all"]')!);

    // 6. Hyperlink navigation: click SAP / name -> onOpenPartDetail (not drawer); click row elsewhere -> onSelectPart (drawer)
    const sub1Row = container.querySelector<HTMLTableRowElement>('tr[data-plm-bom-row="200-0010"]')!;
    fireEvent.click(sub1Row.querySelector<HTMLButtonElement>('[data-plm-part-link="sap"]')!);
    expect(onOpenPartDetail).toHaveBeenCalledWith('200-0010');
    expect(onSelectPart).not.toHaveBeenCalled();

    fireEvent.click(sub1Row.querySelector<HTMLButtonElement>('[data-plm-part-link="name"]')!);
    expect(onOpenPartDetail).toHaveBeenCalledTimes(2);
    expect(onSelectPart).not.toHaveBeenCalled();

    fireEvent.click(sub1Row.querySelector<HTMLElement>('[data-plm-bom-category-cell="200-0010"]')!);
    expect(onSelectPart).toHaveBeenCalledTimes(1);
    expect(onSelectPart.mock.calls[0]?.[0]?.sap).toBe('200-0010');
  });

  it('renders DetailSheet Plan B two-tier Ghost header with divider and PlmDrawerSync ghost expand action', () => {
    const onOpenPartDetail = vi.fn();
    const part = makePart({ sap: '300-0101', name: '音频 DSP 芯片超长物料名称验证不折行挤压', productType: '9005' });

    const payload = buildPlmDrawerPayload({
      activeDrawer: { kind: 'part', sap: part.sap, part },
      activeDrawerRef: { current: { kind: 'part', sap: part.sap, part } },
      parts: [part],
      ecns: [],
      ecrs: [],
      vaultFiles: [],
      releasePkgs: [],
      overview: null,
      bomResponse: null,
      bomSelection: { productId: '' },
      busyFileKey: null,
      transitioningEcn: false,
      signingDept: null,
      verifyingClose: false,
      creatingEcn: false,
      transitioningEcr: false,
      creatingEcr: false,
      setTab: vi.fn(),
      setChangeSubTab: vi.fn(),
      setActiveDrawer: vi.fn(),
      setActive3dFile: vi.fn(),
      setVaultFiles: vi.fn(),
      setReleasePkgs: vi.fn(),
      onOpenPartDetail,
      onOpenDrawer: vi.fn(),
      handleToggleCadLock: vi.fn(async () => {}),
      handleTransitionEcn: vi.fn(async () => {}),
      handleSignoffEcn: vi.fn(async () => {}),
      handleVerifyCloseEcn: vi.fn(async () => {}),
      handleCreateEcn: vi.fn(async () => {}),
      handleCreateEcr: vi.fn(async () => {}),
      handleTransitionEcr: vi.fn(async () => {}),
      handleSelectBom: vi.fn(),
      loadVaultData: vi.fn(async () => {}),
    });

    expect(payload).toBeTruthy();

    const { container } = render(
      <DetailSheet
        open
        immediateClose
        swapKey={payload!.swapKey}
        title={payload!.title}
        subtitle={payload!.subtitle}
        headerAction={payload!.headerAction}
        body={<div>drawer-body</div>}
        footer={null}
        onRequestClose={vi.fn()}
      />,
    );

    const head = container.querySelector<HTMLElement>('.cs-sheet-head')!;
    expect(head.dataset.sheetHeaderVariant).toBe('ghost-b');

    const topRow = head.querySelector<HTMLElement>('.cs-sheet-head-top')!;
    expect(topRow.querySelector('.cs-sheet-sub')?.textContent).toContain('300-0101');
    expect(topRow.querySelector('[data-sheet-header-divider="true"]')).toBeTruthy();

    const closeBtn = topRow.querySelector<HTMLButtonElement>('#btnCloseSheet')!;
    expect(closeBtn.className).toContain('cs-sheet-close-btn');

    const expandBtn = screen.getByRole('button', { name: '完整详情' });
    expect(expandBtn.className).toContain('cs-sheet-ghost-action');
    expect(expandBtn.className).not.toContain('cs-btn--secondary');
    expect(expandBtn.querySelector('svg')).toBeTruthy();

    // Title is independent full-width second tier outside the top control row
    const titleEl = head.querySelector<HTMLElement>('h2.cs-sheet-title')!;
    expect(topRow.contains(titleEl)).toBe(false);
    expect(titleEl.textContent).toBe(part.name);

    fireEvent.click(expandBtn);
    expect(onOpenPartDetail).toHaveBeenCalledWith('300-0101');
  });

  it('triggers onOpenPartDetail on SAP/name click and onSelectPart drawer on row click in PlmPartsMasterTable', () => {
    const part = makePart({ sap: '9005-8888', name: '低噪运放 OPA1612', productType: '9005', spec: 'SOIC-8' });
    const onSelectPart = vi.fn();
    const onOpenPartDetail = vi.fn();

    const { container } = render(
      <PlmPartsMasterTable
        partItems={[part]}
        typeLabels={{ '9005': '电子元器件' }}
        partsLoading={false}
        partsError={null}
        selectedSap={null}
        totalParts={1}
        currentPage={1}
        totalPages={1}
        pageStart={1}
        pageEnd={1}
        onRetry={vi.fn()}
        onSelectPart={onSelectPart}
        onOpenPartDetail={onOpenPartDetail}
        onJumpToBom={vi.fn()}
        onPrevPage={vi.fn()}
        onNextPage={vi.fn()}
      />,
    );

    const row = container.querySelector<HTMLTableRowElement>('tr[data-plm-part-row="9005-8888"]')!;
    fireEvent.click(row.querySelector<HTMLButtonElement>('[data-plm-part-link="sap"]')!);
    expect(onOpenPartDetail).toHaveBeenCalledWith('9005-8888');
    expect(onSelectPart).not.toHaveBeenCalled();

    fireEvent.click(row.querySelector<HTMLButtonElement>('[data-plm-part-link="name"]')!);
    expect(onOpenPartDetail).toHaveBeenCalledTimes(2);
    expect(onSelectPart).not.toHaveBeenCalled();

    // Click elsewhere on the row (e.g., spec cell) -> opens right drawer
    fireEvent.click(screen.getByText('SOIC-8'));
    expect(onSelectPart).toHaveBeenCalledTimes(1);
    expect(onSelectPart.mock.calls[0]?.[0]?.sap).toBe('9005-8888');
  });
});
