// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlmBomTree } from '../src/client/plm/PlmBomTree';
import { DraftEbomTreeTable } from '../src/client/draft-ebom/DraftEbomTreeTable';
import { PlmPartDetailContent } from '../src/client/plm/PlmPartDetailContent';
import { VaultFilesTable, type VaultFilesTableProps } from '../src/client/plm/vault/VaultFilesTable';
import { CbbShelfView } from '../src/client/components/CbbShelfView';
import { DualSourceSelectorPanel } from '../src/client/part-selector/DualSourceSelectorPanel';
import { partStyles } from '../src/client/part-selector/partSelectorStyles';
import { ProductReconciliation } from '../src/client/components/ProductReconciliation';
import * as workbenchApi from '../src/client/api/workbenchApi';
import type { PlmBomResponse, PlmPart, PlmVaultFile, PlmWhereUsedResult } from '../src/shared/plm/index';
import type { DraftBomTreeNode } from '../src/shared/draft-ebom/index';
import type { PartSelectorApi } from '../src/client/part-selector/partSelectorApi';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function assertNoSub12pxInlineFont(root: HTMLElement) {
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('[style]'))) {
    const fs = el.style.fontSize;
    if (fs && fs.endsWith('px')) {
      expect(parseFloat(fs)).toBeGreaterThanOrEqual(12);
    }
  }
}

describe('RD P0 table typography unification (item:1118)', () => {
  it('select.css does not strip padding-inline or center alignment from quiet StatusPill in tables', () => {
    const css = readFileSync(resolve(__dirname, '../src/client/styles/select.css'), 'utf8');
    expect(css).not.toContain('span.sw-status-pill[data-tone="quiet"]:not(.rd-review)');
  });

  it('PlmBomTree removes .rd-ebom-sap, .rd-ebom-qty-unit and text-xs shrinking in cells', async () => {
    const bomResponse: PlmBomResponse = {
      bom: {
        productId: '100-0001-01',
        productName: '合成声学整机 A1',
        material: '100-0001-01',
        plant: '1000',
        bomKey: '100-0001-01:1000:1',
        dataSource: 'sap_live',
      } as any,
      rows: [
        {
          lvl: 0,
          sap: '100-0001-01',
          qty: 1,
          unit: 'PCS',
          plant: '1000',
          diff: 'same',
          hasChildren: false,
          part: {
            sap: '100-0001-01',
            name: '合成声学整机 A1',
            productType: 'FERT',
            category: '整机',
            spec: 'IP66 防爆声学成像仪',
            rev: 'A.1',
            lifecycle: '已发布',
            lockLabel: '已发布',
            sapSyncStatus: '已同步',
          } as any,
        },
      ],
    } as any;

    const { container } = render(
      <PlmBomTree
        bomSummaries={[]}
        bomSelection={{ productId: '100-0001-01', plant: '1000', bomKey: '100-0001-01:1000:1' }}
        bomResponse={bomResponse}
        viewMode="tree"
        searchQuery=""
        selectedSap={null}
        onChangeViewMode={vi.fn()}
        onSelectBom={vi.fn()}
        onSelectPart={vi.fn()}
        linkedDocsBySap={{}}
      />,
    );

    const treeWrap = container.querySelector<HTMLElement>('[data-plm-table="ebom"]')!;
    expect(treeWrap).toBeTruthy();
    const specEl = await screen.findByTitle('IP66 防爆声学成像仪', {}, { timeout: 5000 });
    expect(treeWrap.querySelector('.rd-ebom-sap')).toBeNull();
    expect(treeWrap.querySelector('.rd-ebom-qty-unit')).toBeNull();
    expect(specEl.className).not.toContain('text-xs');
    expect(specEl.style.whiteSpace).toBe('nowrap');
    expect(specEl.style.textOverflow).toBe('ellipsis');
    assertNoSub12pxInlineFont(treeWrap);
  });

  it('DraftEbomTreeTable uses tabular-nums standard typography and shared StatusPill instead of font-mono text-xs or Badge', async () => {
    const nodes: DraftBomTreeNode[] = [
      {
        id: 1,
        parentRowId: null,
        depth: 0,
        sortOrder: 1,
        itemNo: '0010',
        sapCode: null,
        tempPartCode: 'TMP-001',
        partName: '声学阵列主板',
        spec: '6层沉金 FR4',
        qty: 1,
        unit: 'PCS',
        refDes: 'U1,U2',
        category: 'PCBA',
        notes: '',
        children: [],
      } as any,
    ];

    const { container } = render(
      <DraftEbomTreeTable
        nodes={nodes}
        version="V0.1"
        status="draft"
        isFrozen={false}
        busy={false}
        editingRowId={null}
        editQty=""
        editRefDes=""
        onStartEdit={vi.fn()}
        onChangeEditQty={vi.fn()}
        onChangeEditRefDes={vi.fn()}
        onCommitEdit={vi.fn()}
        onCancelEdit={vi.fn()}
        onAddChild={vi.fn()}
        onMoveSibling={vi.fn()}
        onDeleteRow={vi.fn()}
      />,
    );

    await waitFor(
      () => expect(container.querySelector('[data-slot="collection-grid-tree"]')).toBeTruthy(),
      { timeout: 5000 },
    );
    await waitFor(
      () => expect(container.querySelector('[data-unregistered-sap="true"]')).toBeTruthy(),
      { timeout: 5000 },
    );
    const table = container.querySelector<HTMLElement>('[data-slot="collection-grid-tree"]')!;
    expect(table).toBeTruthy();
    expect(table.querySelector('.font-mono.text-xs')).toBeNull();
    const unregistered = table.querySelector<HTMLElement>('[data-unregistered-sap="true"]')!;
    expect(unregistered).toBeTruthy();
    expect(unregistered.querySelector('.sw-status-pill')?.textContent).toContain('TMP-001');
    expect(table.querySelectorAll('.sw-status-pill').length).toBeGreaterThanOrEqual(2);
    assertNoSub12pxInlineFont(table);
  });

  it('PlmPartDetailContent where-used table removes inline 10px/11px font sizes and .plm-code/.plm-muted', () => {
    const part: PlmPart = {
      sap: '200-0012-01',
      name: 'MEMS 麦克风',
      productType: 'ROH',
      spec: 'SMD 3.5x2.65mm',
      unit: 'PCS',
      lifecycle: '已发布',
      sapSyncStatus: '已同步',
      reuse: '优选',
      lockLabel: '已发布',
      usedIn: [],
      files: [],
      avl: [],
      history: [],
    } as any;
    const whereUsed: PlmWhereUsedResult = {
      sapCode: '200-0012-01',
      usedInProducts: [],
      topLevelProducts: [
        { material: '100-0001-01', name: '防爆声学成像仪 A1', productType: 'FERT', plant: '1000' },
      ],
      sapParents: [
        {
          bomKey: '100-0001-01:1000:1',
          level: 1,
          parentMaterial: '100-0001-01',
          parentName: '防爆声学成像仪 A1',
          productType: 'FERT',
          plant: '1000',
          qty: 64,
          unit: 'PCS',
        },
      ],
      bomRefs: [],
      ecnRefs: [],
    } as any;

    const { container } = render(
      <PlmPartDetailContent
        part={part}
        whereUsed={whereUsed}
        onToggleCadLock={vi.fn()}
      />,
    );

    const wuWrap = container.querySelector<HTMLElement>('[data-plm-where-used="true"]')!;
    expect(wuWrap).toBeTruthy();
    const wuTable = wuWrap.querySelector<HTMLElement>('[data-plm-where-used-sap-parents="true"] table[data-slot="table"]')!;
    expect(wuTable).toBeTruthy();
    expect(wuTable.querySelector('.plm-code')).toBeNull();
    expect(wuTable.querySelector('.plm-muted')).toBeNull();
    expect(wuTable.querySelector('.plm-lvl-chip')).toBeNull();
    assertNoSub12pxInlineFont(wuWrap);
  });

  it('VaultFilesTable removes .plm-code/.plm-rev/.cs-badge and enforces single-line ellipsis without break-all', async () => {
    const file: PlmVaultFile = {
      fileId: 'VF-1',
      docMasterId: 'DM-1',
      fileName: 'acoustic-array-housing-rev02.step',
      fileCategory: 'step_3d',
      sapCode: '300-0009-01',
      version: 'V2.0',
      sizeBytes: 2048,
      lifecycle: '已发布',
      isLatest: true,
      metadata: { confidentiality: 'confidential' },
    } as any;

    const props: VaultFilesTableProps = {
      loading: false,
      filteredFiles: [file],
      catFilter: 'ALL',
      lcFilter: 'ALL',
      busyFileId: null,
      expandedHistoryFileId: null,
      historyMap: {},
      historyLoadingMaster: null,
      sodReleaseTarget: null,
      sodOverrideReason: '',
      onCatFilterChange: vi.fn(),
      onLcFilterChange: vi.fn(),
      onSodOverrideReasonChange: vi.fn(),
      onCancelSodPrompt: vi.fn(),
      onOpenUploadDrawer: vi.fn(),
      onOpenPreviewDrawer: vi.fn(),
      onToggleHistory: vi.fn(),
      onDownloadFile: vi.fn(),
      onReleaseAction: vi.fn(),
    };

    const { container } = render(<VaultFilesTable {...props} />);
    await screen.findByText('acoustic-array-housing-rev02.step');
    const table = container.querySelector<HTMLElement>('[data-plm-table="vault-files"]')!;
    expect(table.querySelector('.plm-code')).toBeNull();
    expect(table.querySelector('.plm-rev')).toBeNull();
    expect(table.querySelector('.cs-badge')).toBeNull();
    const fileNameEl = table.querySelector<HTMLElement>('.plm-file-name')!;
    expect(fileNameEl.style.whiteSpace).toBe('nowrap');
    expect(fileNameEl.style.textOverflow).toBe('ellipsis');
    expect(fileNameEl.style.wordBreak).toBe('normal');
    expect(table.querySelectorAll('.sw-status-pill').length).toBeGreaterThanOrEqual(2);
    assertNoSub12pxInlineFont(table);
  });

  it('CbbShelfView removes 11px small text, .plm-code, .plm-muted and legacy .rd-status-pill in table cells', async () => {
    vi.spyOn(workbenchApi, 'fetchCbbShelf').mockResolvedValue({
      summary: {
        totalModules: 1,
        structHalbCount: 1,
        pcbaSemiCount: 0,
        crossProductReusedCount: 1,
        planningCbbCount: 1,
        topPlatforms: [],
      },
      items: [
        {
          id: 'sap:300-0100-01',
          sapCode: '300-0100-01',
          name: '64阵元声学前端模组',
          productType: 'HALB',
          category: 'struct_HALB',
          categoryLabel: '核心结构/声学件',
          dataSource: 'SAP BOM',
          distinctFinishedCount: 4,
          distinctBomCount: 6,
          preferredStatus: '核心平台件',
          planningCbbId: 'CBB-AC-001',
          inPlanningCatalog: true,
          sampleParents: [{ sapCode: '100-0001-01', name: '整机 A1', plant: '1000' }],
        },
      ],
    } as any);

    const { container } = render(
      <CbbShelfView embedded onOpenDrawer={vi.fn()} onJumpToBom={vi.fn()} />,
    );

    await screen.findByText('300-0100-01');
    const table = container.querySelector<HTMLElement>('[data-cbb-table="true"]')!;
    expect(table.querySelector('.plm-code')).toBeNull();
    expect(table.querySelector('.plm-muted')).toBeNull();
    expect(table.querySelector('.rd-status-pill')).toBeNull();
    expect(table.querySelector('.sw-status-pill')?.textContent).toContain('核心平台件');
    assertNoSub12pxInlineFont(table);
  });

  it('DualSourceSelectorPanel avoids overflow-wrap: anywhere on table cells and truncates codes with title tooltips', async () => {
    expect((partStyles.td as Record<string, unknown>).overflowWrap).toBeUndefined();
    expect((partStyles.muted as Record<string, unknown>).fontSize).toBeUndefined();

    const api: PartSelectorApi = {
      search: vi.fn(async (_kw, opts) => ({
        company:
          opts.source === 'company'
            ? [
                {
                  source: 'company',
                  sapCode: '200-0402-10K',
                  name: '贴片电阻 10kΩ',
                  manufacturer: 'YAGEO',
                  mpn: 'RC0402FR-0710KL',
                  packageCode: '0402',
                  lifecycle: '已发布',
                  preferredGrade: 'A 优选',
                  reuseCount: 12,
                  description: '0402 10kΩ ±1%',
                  parameters: [],
                } as any,
              ]
            : [],
        companyTotal: 1,
        companyHasMore: false,
        external:
          opts.source === 'external'
            ? [
                {
                  source: 'external',
                  provider: 'lcsc',
                  externalPartNo: 'C25744',
                  manufacturer: 'YAGEO',
                  mpn: 'RC0402FR-0710KL',
                  packageCode: '0402',
                  lifecycle: 'Active',
                  stockQty: 5000,
                  leadTime: '现货',
                  publicTierPrices: [],
                  description: '10kΩ ±1% 62.5mW',
                  parameters: [],
                } as any,
              ]
            : [],
        providers: [{ provider: 'lcsc', status: 'live' }],
        canImport: false,
      })),
    } as any;

    const { container } = render(<DualSourceSelectorPanel api={api} initialKeyword="10k" />);
    const sapLink = await screen.findByTitle('200-0402-10K');
    expect(sapLink.style.whiteSpace).toBe('nowrap');
    expect(sapLink.style.textOverflow).toBe('ellipsis');

    const extNo = await screen.findByTitle('C25744');
    expect(extNo.style.whiteSpace).toBe('nowrap');
    expect(extNo.style.textOverflow).toBe('ellipsis');
    assertNoSub12pxInlineFont(container);
  });

  it('ProductReconciliation removes .plm-code, .rd-cell-clamp-2 and Badge in table cells, using StatusPill and single-line title ellipsis', async () => {
    vi.spyOn(workbenchApi, 'fetchInsightsList').mockResolvedValue({
      summary: { total: 1, openTotal: 1, openP0: 1, openP1: 0, inProgress: 0, verifying: 0, closed: 0, ignored: 0 },
      liveAlerts: [],
      items: [
        {
          issueCode: 'INS-2026-001',
          severity: 'P0',
          category: 'bom_gap',
          sourceSystem: 'sap',
          productLine: '声学成像',
          modelCode: 'SW-A1',
          title: '在售整机缺少最新受控 EBOM 关联记录需要及时整改',
          assigneeName: '张工',
          dueDate: '2026-12-30',
          status: 'open',
          description: '',
          sapCode: '100-0001-01',
        },
      ],
    } as any);

    const { container } = render(<ProductReconciliation onOpenDrawer={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('INS-2026-001')).toBeTruthy());

    const table = container.querySelector<HTMLElement>('[data-insights-table="true"]')!;
    expect(table).toBeTruthy();
    expect(table.querySelector('.plm-code')).toBeNull();
    expect(table.querySelector('.rd-cell-clamp-2')).toBeNull();
    const pills = table.querySelectorAll('.sw-status-pill');
    expect(pills.length).toBeGreaterThanOrEqual(2);
    const titleEl = screen.getByTitle('在售整机缺少最新受控 EBOM 关联记录需要及时整改');
    expect(titleEl.style.whiteSpace).toBe('nowrap');
    expect(titleEl.style.textOverflow).toBe('ellipsis');
    assertNoSub12pxInlineFont(table);
  });
});
