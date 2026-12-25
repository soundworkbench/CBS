// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { PlmBomEnrichedRow, PlmBomResponse, PlmPart } from '../src/shared/plm/index.js';
import { PlmBomTree } from '../src/client/plm/PlmBomTree';
import { EBOM_TREE_CSS } from '../src/client/styles/ebom-tree.theme';
import { PlmPartsMasterTable } from '../src/client/plm/PlmBomTables';
import { formatBomCategoryLabel } from '../src/client/plm/plmClientTypes';
import { DetailDrawer } from '@soundworkbench/workbench-kit';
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

describe('Plan 1 BOM Fusion Tree, DetailDrawer Header & Hyperlink Navigation', () => {
  it('renders shared CollectionGridTree with level controls, hierarchy/flat mode toggle, child counts, deduplicated SAP categories, and hyperlink navigation', async () => {
    const bomRes = makeMultiLevelBom();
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

    const orderedBomSaps = () =>
      Array.from(container.querySelectorAll<HTMLElement>('[data-plm-bom-row]'))
        .sort(
          (a, b) =>
            Number(a.closest<HTMLElement>('[row-index]')?.getAttribute('row-index') ?? 0) -
            Number(b.closest<HTMLElement>('[row-index]')?.getAttribute('row-index') ?? 0),
        )
        .map((el) => el.dataset.plmBomRow);

    // 1. Renders shared CollectionGridTree inside [data-plm-table="ebom"] and omits outline column
    const ebomWrap = container.querySelector<HTMLElement>('[data-plm-table="ebom"]')!;
    expect(ebomWrap).toBeTruthy();
    await waitFor(
      () => expect(ebomWrap.querySelector('[data-slot="collection-grid-tree"]')).toBeTruthy(),
      { timeout: 5000 },
    );
    await waitFor(
      () => expect(container.querySelector('[data-plm-bom-row="100-0001"]')).toBeTruthy(),
      { timeout: 5000 },
    );
    const headerTexts = Array.from(ebomWrap.querySelectorAll('[role="columnheader"]')).map(
      (th) => th.textContent?.trim(),
    );
    expect(headerTexts).not.toContain('大纲');
    expect(headerTexts).not.toContain('大纲号');
    expect(headerTexts).toContain('BOM 结构与物料');

    // 2. Hierarchy depth & child count badges rendered by CollectionGridTree
    const findTreeCellByRowId = (rowId: string) =>
      Array.from(container.querySelectorAll<HTMLElement>('[role="row"]'))
        .filter((el) => el.getAttribute('row-id') === rowId)
        .map((el) => el.querySelector<HTMLElement>('[data-slot="grid-tree-cell"]'))
        .find(Boolean)!;
    const rootRowId = container
      .querySelector('[data-plm-bom-row="100-0001"]')!
      .closest<HTMLElement>('[role="row"]')!
      .getAttribute('row-id')!;
    const sub1RowId = container
      .querySelector('[data-plm-bom-row="200-0010"]')!
      .closest<HTMLElement>('[role="row"]')!
      .getAttribute('row-id')!;
    const rootTreeCell = findTreeCellByRowId(rootRowId);
    const sub1TreeCell = findTreeCellByRowId(sub1RowId);
    expect(rootTreeCell.getAttribute('data-depth')).toBe('0');
    expect(sub1TreeCell.getAttribute('data-depth')).toBe('1');
    expect(rootTreeCell.querySelector('.sw-rc-tree-count')?.textContent?.trim()).toBe('2');
    expect(sub1TreeCell.querySelector('.sw-rc-tree-count')?.textContent?.trim()).toBe('2');

    // 3. Deduplicated SAP category labels (no "9003 · 9003 自定义物料") & 1440px tightened column budget
    const sub1Cat = container.querySelector<HTMLElement>('[data-plm-bom-category-cell="200-0010"]')!;
    expect(sub1Cat.textContent).toContain('9003 PCBA与屏蔽箱半成品');
    expect(sub1Cat.textContent).not.toContain('9003 · 9003');
    expect(sub1Cat.textContent).not.toContain('自定义物料');
    expect(parseInt(sub1Cat.style.maxWidth, 10)).toBeLessThanOrEqual(224);
    expect(EBOM_TREE_CSS).toContain('.sw-tree-td { min-width: 15.5rem; width: 32%; }');
    expect(EBOM_TREE_CSS).toContain('padding-inline: 8px;');

    const leaf11Cat = container.querySelector<HTMLElement>('[data-plm-bom-category-cell="300-0101"]')!;
    expect(leaf11Cat.textContent).toContain('9005 电子元器件');
    expect(leaf11Cat.textContent).not.toContain('9005 · 9005');

    // 4. Built-in CollectionGridTree level controls (收至一级 / 节点展开至二级 / 展开全部)
    fireEvent.click(screen.getByRole('button', { name: '收至一级' }));
    await waitFor(() => expect(orderedBomSaps()).toEqual(['100-0001']), { timeout: 5000 });

    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-slot="grid-tree-toggle"]')!);
    await waitFor(
      () => expect(orderedBomSaps()).toEqual(['100-0001', '200-0010', '400-0020']),
      { timeout: 5000 },
    );

    fireEvent.click(screen.getByRole('button', { name: '展开全部' }));
    await waitFor(
      () => expect(container.querySelectorAll('[data-plm-bom-row]')).toHaveLength(6),
      { timeout: 5000 },
    );

    // 5. Hyperlink navigation: click SAP -> onOpenPartDetail (not drawer); click row elsewhere -> onSelectPart (drawer)
    fireEvent.click(
      container.querySelector<HTMLButtonElement>('[data-plm-bom-row="200-0010"] [data-plm-part-link="sap"]')!,
    );
    expect(onOpenPartDetail).toHaveBeenCalledWith('200-0010');
    expect(onSelectPart).not.toHaveBeenCalled();

    fireEvent.click(container.querySelector<HTMLElement>('[data-plm-bom-category-cell="200-0010"]')!);
    expect(onSelectPart).toHaveBeenCalledTimes(1);
    expect(onSelectPart.mock.calls[0]?.[0]?.sap).toBe('200-0010');
  });

  it('renders DetailDrawer header with subtitle, close button and PlmDrawerSync ghost expand action', () => {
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

    render(
      <DetailDrawer
        open
        onOpenChange={vi.fn()}
        recordKey={payload!.swapKey}
        title={payload!.title}
        description={payload!.subtitle}
        headerExtra={payload!.headerAction}
        nonModal
      >
        <div>drawer-body</div>
      </DetailDrawer>,
    );

    const drawer = document.querySelector<HTMLElement>('[data-slot="detail-drawer"]')!;
    expect(drawer).toBeTruthy();

    expect(drawer.querySelector('[data-slot="detail-drawer-description"]')?.textContent).toContain('300-0101');
    const closeBtn = drawer.querySelector<HTMLButtonElement>('[data-slot="detail-drawer-close"]')!;
    expect(closeBtn).toBeTruthy();

    const expandBtn = screen.getByRole('button', { name: '完整详情' });
    expect(expandBtn.className).toContain('cs-sheet-ghost-action');
    expect(expandBtn.className).not.toContain('cs-btn--secondary');
    expect(expandBtn.querySelector('svg')).toBeTruthy();

    const titleEl = drawer.querySelector<HTMLElement>('[data-slot="detail-drawer-title"]')!;
    expect(titleEl.textContent).toBe(part.name);

    fireEvent.click(expandBtn);
    expect(onOpenPartDetail).toHaveBeenCalledWith('300-0101');
  });

  it('triggers onOpenPartDetail on SAP/name click and onSelectPart drawer on row click in PlmPartsMasterTable', async () => {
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

    const sapBtn = await waitFor(() => {
      const btn = container.querySelector<HTMLButtonElement>('[role="row"][row-id="9005-8888"] [data-plm-part-link="sap"]');
      expect(btn).toBeTruthy();
      return btn!;
    });
    fireEvent.click(sapBtn);
    expect(onOpenPartDetail).toHaveBeenCalledWith('9005-8888');
    expect(onSelectPart).not.toHaveBeenCalled();

    const nameBtn = container.querySelector<HTMLButtonElement>('[role="row"][row-id="9005-8888"] [data-plm-part-link="name"]')!;
    fireEvent.click(nameBtn);
    expect(onOpenPartDetail).toHaveBeenCalledTimes(2);
    expect(onSelectPart).not.toHaveBeenCalled();

    // Click elsewhere on the row (e.g., spec cell) -> opens right drawer (and does not swallow repeat clicks)
    fireEvent.click(screen.getByText('SOIC-8'));
    expect(onSelectPart).toHaveBeenCalledTimes(1);
    expect(onSelectPart.mock.calls[0]?.[0]?.sap).toBe('9005-8888');

    fireEvent.click(screen.getByText('SOIC-8'));
    expect(onSelectPart).toHaveBeenCalledTimes(2);
  });
});
