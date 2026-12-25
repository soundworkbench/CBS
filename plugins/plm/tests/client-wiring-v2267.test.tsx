// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WithWorkbenchRole } from './fixtures/workbench-access';
import { AccessControlProvider } from '../src/client/access-control/AccessControlContext';
import { CbbShelfView } from '../src/client/components/CbbShelfView';
import { ProductsDirectoryView } from '../src/client/product-hub/ProductsDirectoryView';
import { PlmPartsMasterTable } from '../src/client/plm/PlmBomTables';
import { PlmBomTree } from '../src/client/plm/PlmBomTree';
import { PlmPartDetailContent } from '../src/client/plm/PlmPartDetailContent';
import { PlmView } from '../src/client/plm/PlmView';
import { PlmQualityComplianceView } from '../src/client/plm/quality/PlmQualityComplianceView';
import type { PlmPart } from '../src/shared/plm/index';

const PLUGIN_ROOT = path.resolve(__dirname, '..');

const SAMPLE_PART: PlmPart = {
  sap: '5014008899',
  name: '超低噪声 MEMS 传感器芯片',
  rev: 'A.1',
  tool: '采购标准件',
  category: '原料器件',
  reuse: '专用件',
  lifecycle: '已发布',
  lockLabel: '已受控',
  sapSyncStatus: '已同步',
  shape: 'pcb',
  owner: '硬件工程师',
  spec: '66dB SNR 工业级数字 MEMS',
  unit: 'PCS',
  productType: 'ROH',
  productGroup: 'IC-MEMS',
  baseUnit: 'PCS',
  plants: ['1000'],
  dataSource: 'sap_live',
  hasBom: false,
  files: [],
  avl: [],
  usedIn: [],
  history: [],
  updatedAt: '2031-12-10T00:00:00Z',
};

function makeJsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('v2.2.67 Wave 2 Frontend Unified Mounting & Anti-AI-Slop Guardrails', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
  });

  it('mounts PartEngineeringEditor inside PlmPartDetailContent with hydrated SAP 5-group extended fields and frozen red-dot alert', async () => {
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url.includes('plmWorkbench:plmPartMasterDetail')) {
        return makeJsonResponse({
          sap_code: '5014008899',
          name: '超低噪声 MEMS 传感器芯片',
          product_type: 'ROH',
          product_group: 'IC-MEMS',
          base_unit: 'PCS',
          plants_json: ['1000'],
          lifecycle: '已停用/冻结',
          sap_sync_status: '已同步',
          sap_changed_at: '2031-12-10T00:00:00Z',
          data_source: 'sap_live',
          product_old_id: 'OLD-MEMS-77',
          material_shelf: 'A03-04',
          custom_attr1: 'UNIT-CORE',
          low_level_code: '02',
          procurement_type: 'F',
          sap_deletion_flag: true,
          serial_profile: 'ZSER01',
          batch_managed: true,
          purchase_text: 'RoHS 2.0 工业温宽',
          spec: '66dB SNR 工业级数字 MEMS',
          eng_category: '电子元器件',
          mfr_brand: 'Knowles',
          mpn: 'SPH0645LM4H-B',
          package_spec: 'LGA-6',
          preferred_grade: 'CBB',
          compliance_tags_json: ['RoHS'],
          datasheet_file_id: null,
          owner_name: '硬件工程师',
          avl_json: [],
          eng_lock_version: 2,
          updated_at: '2031-12-10T00:00:00Z',
        });
      }
      if (url.includes('plmWorkbench:plmWhereUsed')) {
        return makeJsonResponse({
          sap: '5014008899',
          usedInProducts: [],
          sapParents: [],
          topLevelProducts: [],
          bomRefs: [],
          ecnRefs: [],
        });
      }
      return makeJsonResponse({});
    }) as typeof fetch;

    const { container } = render(
      <PlmPartDetailContent part={SAMPLE_PART} onToggleCadLock={vi.fn()} />,
    );

    expect(container.querySelector('[data-plm-part-master-enrichment="5014008899"]')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText('OLD-MEMS-77')).toBeTruthy();
      expect(screen.getByText('A03-04')).toBeTruthy();
      // P2-1: '已停用/冻结' renders danger badge in summary card
      const badge = container.querySelector('[data-plm-lifecycle-badge="true"]');
      expect(badge?.textContent).toContain('已停用/冻结');
      expect(badge?.className).toContain('cs-badge--danger');
    });
  });

  it('renders secondary button 批量富化导入 in PlmBomTables (no extra dark primary CTA) and opens PartBulkImportModal', async () => {
    const { container } = render(
      <WithWorkbenchRole>
  <PlmPartsMasterTable
          partItems={[SAMPLE_PART]}
          partsLoading={false}
          partsError={null}
          selectedSap={null}
          totalParts={1}
          currentPage={1}
          totalPages={1}
          pageStart={1}
          pageEnd={1}
          onRetry={vi.fn()}
          onSelectPart={vi.fn()}
          onJumpToBom={vi.fn()}
          onPrevPage={vi.fn()}
          onNextPage={vi.fn()}
        />
      </WithWorkbenchRole>,
    );

    const btn = container.querySelector<HTMLButtonElement>('[data-plm-open-bulk-enrich="true"]');
    expect(btn).toBeTruthy();
    expect(btn?.textContent?.trim()).toBe('批量富化导入');
    expect(btn?.className).toContain('cs-btn--secondary');
    expect(btn?.className).not.toContain('cs-btn--primary');

    fireEvent.click(btn!);
    await waitFor(() => {
      expect(screen.getByText(/下载标准模板 CSV/)).toBeTruthy();
    });
  });

  it.each(['rd_viewer', 'unverified'])('blocks EBOM and baseline requests for %s', async (role) => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => makeJsonResponse({ data: { items: [] } }));
    globalThis.fetch = fetchMock;
    const view = <PlmView initialTab="bom" initialProductId="QA-BOM" onOpenDrawer={vi.fn()} />;
    const { container } = render(role === 'rd_viewer' ? <WithWorkbenchRole role={role}>{view}</WithWorkbenchRole> : view);
    expect(await screen.findByText('当前角色无权查看工程 BOM')).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([url]) => /plmWorkbench:plm(Bom|Overview|Baseline)/.test(String(url)))).toHaveLength(0);
    expect(container.querySelector('[data-plm-open-cad-import]')).toBeNull();
    expect(container.querySelector('[data-plm-open-baseline-freeze]')).toBeNull();
    expect(container.querySelector('[data-plm-open-baseline-diff]')).toBeNull();
    expect(screen.queryByRole('button', { name: /冻结基线|冻结首份基线|立即冻结/ })).toBeNull();
    expect(container.querySelector('[data-plm-submit-freeze]')).toBeNull();
  });

  it('loads SAP sync data without the BOM overview for rd_viewer', async () => {
    const urls: string[] = [];
    globalThis.fetch = vi.fn(async (input) => {
      urls.push(String(input));
      return makeJsonResponse({ data: { items: [], sources: [], jobs: [], systemBoundaries: [] } });
    }) as typeof fetch;
    render(<WithWorkbenchRole role="rd_viewer"><PlmView initialTab="sap" onOpenDrawer={vi.fn()} /></WithWorkbenchRole>);
    await waitFor(() => expect(urls.some(url => url.includes('plmSapSync'))).toBe(true));
    expect(urls.some(url => url.includes('plmOverview'))).toBe(false);
  });

  it('shows BOM mode tabs for the standalone root profile with empty capabilities', async () => {
    globalThis.fetch = vi.fn(async (input) => makeJsonResponse({
      data: String(input).includes('accessProfileMe')
        ? { roles: ['root'], permissions: [], capabilities: {} }
        : { bomSummaries: [] },
    })) as typeof fetch;
    render(<AccessControlProvider><PlmView initialTab="bom" onOpenDrawer={vi.fn()} /></AccessControlProvider>);
    expect(await screen.findByRole('tablist', { name: 'BOM 数据模式切换' })).toBeTruthy();
  });

  it('loads EBOM and opens the baseline comparison for rd_member', async () => {
    const bomRequest = vi.fn();
    globalThis.fetch = vi.fn(async (input) => {
      if (/plmWorkbench:plmBom(?:\?|$)/.test(String(input))) {
        bomRequest();
        return makeJsonResponse({ data: {
          bom: { id: 'QA-BOM', bomKey: 'QA-BOM', plant: '1000', productName: '核验装配件', rows: [] },
          rows: [],
        } });
      }
      return makeJsonResponse({ data: { items: [] } });
    }) as typeof fetch;

    function Workspace() {
      const [drawer, setDrawer] = React.useState<Parameters<React.ComponentProps<typeof PlmView>['onOpenDrawer']>[0]>(null);
      return (
        <>
          <PlmView initialTab="bom" initialProductId="QA-BOM" onOpenDrawer={setDrawer} />
          {drawer?.body}
        </>
      );
    }

    const { container } = render(<WithWorkbenchRole role="rd_member"><Workspace /></WithWorkbenchRole>);

    const compare = await waitFor(() => {
      const button = container.querySelector<HTMLButtonElement>('[data-plm-open-baseline-diff]');
      expect(button?.disabled).toBe(false);
      return button!;
    });
    expect(bomRequest).toHaveBeenCalledOnce();
    fireEvent.click(compare);
    await waitFor(() => expect(screen.getByText('当前产品暂无冻结基线')).toBeTruthy());
    expect(screen.getByRole('button', { name: '红线对比' })).toBeTruthy();
    expect(container.querySelector('[data-plm-submit-freeze]')).toBeNull();
  });

  it('renders 4 symmetric EBOM mode tabs and mounts DraftEbomEditorView when selecting a 研发草稿 entry in the left catalog tree', async () => {
    const sampleCatalogTree = {
      shortcuts: [
        { id: 'all', key: 'all', label: '全部正式 BOM', keywords: ['9001'], count: 1, hitCount: 1 },
        { id: 'shortcut:drafts', key: 'drafts', label: '研发草稿 BOM', keywords: ['drafts'], count: 1, hitCount: 1 },
      ],
      groups: [
        {
          id: 'drafts',
          label: '研发草稿 BOM',
          keywords: ['drafts', '研发草稿 BOM'],
          count: 1,
          hitCount: 1,
          children: [
            { id: 'draft:1', label: 'DBOM-2026-001 · UNIT2767 光学成像仪', keywords: ['DBOM-2026-001'], count: 1, hitCount: 1 },
          ],
        },
      ],
      items: [
        {
          bomKey: '5010001735-1000-A.1',
          productId: '5010001735',
          productName: 'UNIT-338 光学成像仪',
          sapCode: '5010001735',
          productType: '9001',
          plant: '1000',
          baseRev: 'A.1',
          lineCount: 1,
          dataSource: 'sap_live',
          isDraft: false,
          draftBomId: null,
          draftStatus: null,
        },
        {
          bomKey: 'DBOM-2026-001',
          productId: 'DBOM-2026-001',
          productName: 'UNIT2767 光学成像仪',
          sapCode: null,
          productType: null,
          plant: null,
          baseRev: 'EVT-0.1',
          lineCount: 0,
          dataSource: 'draft',
          isDraft: true,
          draftBomId: 1,
          draftStatus: 'draft',
        },
      ],
      total: 2,
      page: 1,
      pageSize: 20,
      treeCounts: { all: 1, drafts: 1 },
    };

    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url.includes('plmWorkbench:plmBomCatalogTree')) {
        return makeJsonResponse(sampleCatalogTree);
      }
      if (url.includes('plmWorkbench:draftBomsList')) {
        return makeJsonResponse({
          items: [
            {
              id: 1,
              draftCode: 'DBOM-2026-001',
              projectId: 'PROJ-1',
              planningModelCode: 'UNIT2767',
              productName: 'UNIT2767 光学成像仪',
              version: 'EVT-0.1',
              status: 'draft',
              lockVersion: 1,
              ownerName: '硬件工程师',
              createdByName: '硬件工程师',
              notes: '',
              rowCount: 0,
              updatedAt: '2031-12-10T00:00:00Z',
            },
          ],
          total: 1,
        });
      }
      if (url.includes('plmWorkbench:draftBomsGet')) {
        return makeJsonResponse({
          bom: {
            id: 1,
            draftCode: 'DBOM-2026-001',
            projectId: 'PROJ-1',
            planningModelCode: 'UNIT2767',
            productName: 'UNIT2767 光学成像仪',
            version: 'EVT-0.1',
            status: 'draft',
            lockVersion: 1,
            ownerName: '硬件工程师',
            createdByName: '硬件工程师',
            notes: '',
            updatedAt: '2031-12-10T00:00:00Z',
          },
          rows: [],
          tree: [],
          summary: {
            totalRows: 0,
            matchedSapCount: 0,
            tempPartCount: 0,
            maxDepth: 0,
          },
        });
      }
      return makeJsonResponse({});
    }) as typeof fetch;

    const { container } = render(
      <PlmBomTree
        bomSummaries={[]}
        bomSelection={{ productId: '5010001735', label: 'UNIT-338' }}
        bomResponse={{
          bom: {
            id: '5010001735',
            material: '5010001735',
            productName: 'UNIT-338 光学成像仪',
            baseRev: 'A.1',
            draftRev: 'A.1',
            feishuProjId: '',
            sapStatus: '已同步',
            dataSource: 'sap_live',
            rows: [],
            updatedAt: '2031-12-10T00:00:00Z',
          },
          rows: [
            {
              lvl: 0,
              sap: '5010001735',
              parentSap: null,
              qty: 1,
              unit: 'EA',
              diff: 'same',
              hasChildren: false,
              part: SAMPLE_PART,
            },
          ],
          diffSummary: {
            productId: '5010001735',
            productName: 'UNIT-338 光学成像仪',
            baseRev: 'A.1',
            draftRev: 'A.1',
            feishuProjId: '',
            sapStatus: '已同步',
            counts: { total: 1, same: 1, added: 0, modified: 0, removed: 0 },
            rows: [
              {
                lvl: 0,
                sap: '5010001735',
                parentSap: null,
                qty: 1,
                unit: 'EA',
                diff: 'same',
                hasChildren: false,
                part: SAMPLE_PART,
              },
            ],
          },
        }}
        viewMode="tree"
        searchQuery=""
        selectedSap={null}
        onChangeViewMode={vi.fn()}
        onSelectBom={vi.fn()}
        onSelectPart={vi.fn()}
      />,
    );

    // Topbar converges to 4 symmetric tabs (研发草稿 lives in the left catalog tree)
    const modeTabs = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-plm-ebom-mode-switch="true"] [role="tab"]'),
    );
    expect(modeTabs.map((btn) => btn.textContent?.trim())).toEqual([
      '结构树',
      '替代料',
      '固件清单',
      '成本与风险',
    ]);
    expect(container.querySelector('[data-plm-ebom-mode="draft"]')).toBeNull();

    // Default SAP formal BOM table rendered
    expect(container.querySelector('[data-plm-ebom-mode="sap"]')?.getAttribute('data-state')).toBe(
      'active',
    );
    expect(container.querySelector('[data-plm-table="ebom"]')).toBeTruthy();

    // Switch to NPI Draft BOM via the left catalog tree's 研发草稿 entry
    const draftCatalogEntry = await waitFor(() => {
      const btn = container.querySelector<HTMLButtonElement>(
        '[data-plm-bom-catalog="true"] [data-plm-bom-draft="true"]',
      );
      expect(btn).toBeTruthy();
      return btn!;
    });
    fireEvent.click(draftCatalogEntry);

    await waitFor(() => {
      expect(container.querySelector('[data-plm-draft-ebom-mount="true"]')).toBeTruthy();
      expect(screen.getAllByText(/DBOM-2026-001/).length).toBeGreaterThanOrEqual(1);
    });
  });

  it('P1-4: enforces strictly ONE dark #170057 primary CTA across full PlmView when switching to NPI Draft BOM mode', async () => {
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url.includes('plmWorkbench:plmBomCatalogTree')) {
        return makeJsonResponse({
          shortcuts: [
            { id: 'all', key: 'all', label: '全部正式 BOM', keywords: ['9001'], count: 1, hitCount: 1 },
            { id: 'shortcut:drafts', key: 'drafts', label: '研发草稿 BOM', keywords: ['drafts'], count: 1, hitCount: 1 },
          ],
          groups: [
            {
              id: 'drafts',
              label: '研发草稿 BOM',
              keywords: ['drafts', '研发草稿 BOM'],
              count: 1,
              hitCount: 1,
              children: [
                { id: 'draft:1', label: 'DBOM-2026-001 · UNIT2767 光学成像仪', keywords: ['DBOM-2026-001'], count: 1, hitCount: 1 },
              ],
            },
          ],
          items: [
            {
              bomKey: '5010001735-1000-A.1',
              productId: '5010001735',
              productName: 'UNIT-338 光学成像仪',
              sapCode: '5010001735',
              productType: '9001',
              plant: '1000',
              baseRev: 'A.1',
              lineCount: 1,
              dataSource: 'sap_live',
              isDraft: false,
              draftBomId: null,
              draftStatus: null,
            },
            {
              bomKey: 'DBOM-2026-001',
              productId: 'DBOM-2026-001',
              productName: 'UNIT2767 光学成像仪',
              sapCode: null,
              productType: null,
              plant: null,
              baseRev: 'EVT-0.1',
              lineCount: 0,
              dataSource: 'draft',
              isDraft: true,
              draftBomId: 1,
              draftStatus: 'draft',
            },
          ],
          total: 2,
          page: 1,
          pageSize: 20,
          treeCounts: { all: 1, drafts: 1 },
        });
      }
      if (url.includes('plmWorkbench:plmOverview')) {
        return makeJsonResponse({
          counters: { totalParts: 1, totalBomHeaders: 1, totalBomRows: 1, openEcns: 0, lockedFiles: 0 },
          bomSummaries: [
            {
              id: '5010001735',
              material: '5010001735',
              productName: 'UNIT-338 光学成像仪',
              baseRev: 'A.1',
              draftRev: 'A.1',
              feishuProjId: '',
              sapStatus: '已同步',
              rowCount: 1,
              changedCount: 0,
              openEcnCount: 0,
              dataSource: 'sap_live',
            },
          ],
          cadCoverage: [],
          boundaryStatus: [],
        });
      }
      if (url.includes('plmWorkbench:plmBom')) {
        return makeJsonResponse({
          bom: {
            id: '5010001735',
            material: '5010001735',
            productName: 'UNIT-338 光学成像仪',
            baseRev: 'A.1',
            draftRev: 'A.1',
            feishuProjId: '',
            sapStatus: '已同步',
            dataSource: 'sap_live',
            rows: [],
            updatedAt: '2031-12-10T00:00:00Z',
          },
          rows: [],
          diffSummary: {
            productId: '5010001735',
            productName: 'UNIT-338 光学成像仪',
            baseRev: 'A.1',
            draftRev: 'A.1',
            feishuProjId: '',
            sapStatus: '已同步',
            counts: { total: 0, same: 0, added: 0, modified: 0, removed: 0 },
            rows: [],
          },
        });
      }
      if (url.includes('plmWorkbench:draftBomsList')) {
        return makeJsonResponse({
          items: [
            {
              id: 1,
              draftCode: 'DBOM-2026-001',
              projectId: 'PROJ-1',
              planningModelCode: 'UNIT2767',
              productName: 'UNIT2767 光学成像仪',
              version: 'EVT-0.1',
              status: 'draft',
              lockVersion: 1,
              ownerName: '硬件工程师',
              createdByName: '硬件工程师',
              notes: '',
              rowCount: 0,
              updatedAt: '2031-12-10T00:00:00Z',
            },
          ],
          total: 1,
        });
      }
      if (url.includes('plmWorkbench:draftBomsGet')) {
        return makeJsonResponse({
          bom: {
            id: 1,
            draftCode: 'DBOM-2026-001',
            projectId: 'PROJ-1',
            planningModelCode: 'UNIT2767',
            productName: 'UNIT2767 光学成像仪',
            version: 'EVT-0.1',
            status: 'draft',
            lockVersion: 1,
            ownerName: '硬件工程师',
            createdByName: '硬件工程师',
            notes: '',
            updatedAt: '2031-12-10T00:00:00Z',
          },
          rows: [],
          tree: [],
          summary: {
            totalRows: 0,
            matchedSapCount: 0,
            tempPartCount: 0,
            maxDepth: 0,
          },
        });
      }
      return makeJsonResponse({ items: [], total: 0 });
    }) as typeof fetch;

    const { container } = render(
      <WithWorkbenchRole><PlmView initialTab="bom" onOpenDrawer={vi.fn()} /></WithWorkbenchRole>,
    );

    // Default SAP formal BOM mode: topbar shows 4 symmetric tabs and legacy 导入 CAD BOM primary CTA
    await waitFor(() => {
      expect(container.querySelector('[data-plm-open-cad-import="true"]')).toBeTruthy();
    });
    const modeTabs = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-plm-ebom-mode-switch="true"] [role="tab"]'),
    );
    expect(modeTabs.map((btn) => btn.textContent?.trim())).toEqual([
      '结构树',
      '替代料',
      '固件清单',
      '成本与风险',
    ]);
    expect(container.querySelector('[data-plm-ebom-mode="draft"]')).toBeNull();

    // Switch to NPI Draft BOM mode via the left catalog tree's 研发草稿 entry
    const draftCatalogEntry = await waitFor(() => {
      const btn = container.querySelector<HTMLButtonElement>(
        '[data-plm-bom-catalog="true"] [data-plm-bom-draft="true"]',
      );
      expect(btn).toBeTruthy();
      return btn!;
    });
    fireEvent.click(draftCatalogEntry);

    await waitFor(() => {
      expect(container.querySelector('[data-action="freeze-baseline"]')).toBeTruthy();
    });

    // Legacy topbar CAD BOM import CTA MUST be hidden in draft mode
    expect(container.querySelector('[data-plm-open-cad-import="true"]')).toBeNull();

    // Count ALL dark primary CTA buttons across the entire PlmView viewport (class cs-btn--primary OR inline brand #170057)
    const allButtons = Array.from(container.querySelectorAll('button'));
    const darkPrimaryButtons = allButtons.filter((b) => {
      const bg = (b.style.background || b.style.backgroundColor || '').toLowerCase();
      return (
        b.className.includes('cs-btn--primary') ||
        bg.includes('var(--cs-brand)') ||
        bg.includes('#170057') ||
        bg.includes('rgb(23, 0, 87)')
      );
    });
    expect(darkPrimaryButtons).toHaveLength(1);
    expect(darkPrimaryButtons[0]?.getAttribute('data-action')).toBe('toggle-create-bom');
  });

  it('wires CbbTagActionModal in CbbShelfView for single-row and batch CBB reuse tagging & JSON export while disabling pure unanchored Planning CBB rows (P1-3)', async () => {
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url.includes('plmWorkbench:cbbShelf')) {
        return makeJsonResponse({
          summary: {
            totalModules: 2,
            structHalbCount: 1,
            pcbaSemiCount: 0,
            crossProductReusedCount: 1,
            planningCbbCount: 2,
            topPlatforms: [],
          },
          items: [
            {
              id: 'sap:5016001234',
              sapCode: '5016001234',
              name: '防爆声学阵列核心模组',
              productType: 'HALB',
              category: 'struct_HALB',
              categoryLabel: '核心结构/声学件',
              dataSource: 'SAP×规划双源',
              distinctFinishedCount: 6,
              distinctBomCount: 9,
              preferredStatus: '核心平台件',
              inPlanningCatalog: true,
              planningCbbId: 'CBB-SAP-5016001234',
              sampleParents: [{ sapCode: '5010001735', name: 'UNIT-338', plant: '1000' }],
            },
            {
              id: 'plan:CBB-EL-CAL-01',
              sapCode: 'CBB-EL-CAL-01',
              name: '纯规划声校准模块（未绑料号）',
              productType: 'CBB',
              category: 'planning_cbb',
              categoryLabel: '规划中心 CBB',
              dataSource: '规划中心 CBB',
              distinctFinishedCount: 0,
              distinctBomCount: 0,
              preferredStatus: '规划资产',
              inPlanningCatalog: true,
              planningCbbId: 'CBB-EL-CAL-01',
              sampleParents: [],
            },
          ],
          cachedAt: '2031-12-10T00:00:00Z',
        });
      }
      return makeJsonResponse({});
    }) as typeof fetch;

    const { container } = render(
      <CbbShelfView onOpenDrawer={vi.fn()} onJumpToBom={vi.fn()} />,
    );

    await waitFor(() => {
      expect(container.querySelector('[data-cbb-row-tag="5016001234"]')).toBeTruthy();
    });

    // P1-3: Standalone unanchored Planning Center CBB row MUST have disabled checkbox & tag button
    const planCheck = container.querySelector<HTMLInputElement>('[data-cbb-check="CBB-EL-CAL-01"]');
    const planTagBtn = container.querySelector<HTMLButtonElement>('[data-cbb-row-tag="CBB-EL-CAL-01"]');
    expect(planCheck?.disabled).toBe(true);
    expect(planTagBtn?.disabled).toBe(true);
    expect(planTagBtn?.textContent?.trim()).toBe('待绑料号');

    // Select-all MUST only select the 1 real SAP CBB (never the unanchored planning asset!)
    fireEvent.click(container.querySelector<HTMLInputElement>('[data-cbb-select-all="true"]')!.previousElementSibling!);
    expect(container.querySelector('[data-cbb-batch-tag-btn="true"]')?.textContent).toContain('(1)');

    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-cbb-row-tag="5016001234"]')!);
    await waitFor(() => {
      expect(screen.getAllByText(/CBB 复用/).length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText(/导出标准 CBB 清单 JSON/)).toBeTruthy();
    });
  });

  it('mounts InsightsReconcileBar at top of product catalog reconciliation (secondary button) and 批量导入（认证 / AVL） in PlmQualityComplianceView', async () => {
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url.includes('plmWorkbench:insightsReconcileStatus')) {
        return makeJsonResponse({
          inFlight: false,
          cooldownRemainingSec: 0,
          lastRun: null,
        });
      }
      if (url.includes('plmWorkbench:insightsList')) {
        return makeJsonResponse({
          summary: { total: 0, openTotal: 0, openP0: 0, openP1: 0, inProgress: 0, verifying: 0, closed: 0, ignored: 0 },
          items: [],
          liveAlerts: [],
        });
      }
      if (url.includes('plmWorkbench:plmQualityIssues')) {
        return makeJsonResponse({ items: [], openCount: 0, criticalOpenCount: 0 });
      }
      if (url.includes('plmWorkbench:plmRequirements')) {
        return makeJsonResponse({ items: [], passCount: 0, failCount: 0, pendingCount: 0, passRate: 0 });
      }
      if (url.includes('plmWorkbench:plmCerts')) {
        return makeJsonResponse({ items: [], expiringSoonCount: 0, expiredCount: 0 });
      }
      return makeJsonResponse({});
    }) as typeof fetch;

    const { container: insightsContainer } = render(
      <WithWorkbenchRole><ProductsDirectoryView initialViewMode="issues" onOpenProduct={vi.fn()} /></WithWorkbenchRole>,
    );
    await waitFor(() => {
      expect(insightsContainer.querySelector('[data-insights-reconcile-mount="true"]')).toBeTruthy();
      expect(insightsContainer.querySelector('[data-testid="reconcile-trigger-btn"]')).toBeTruthy();
    });
    // Single primary remediation CTA in product catalog: topbar "+ 登记新问题" only
    expect(insightsContainer.querySelectorAll('.cs-btn--primary')).toHaveLength(1);

    cleanup();

    const { container: qualityContainer } = render(
      <PlmQualityComplianceView
        subTab="certs"
        defaultMaterial="5010001735"
        searchQuery=""
        onChangeSubTab={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );
    const bulkBtn = qualityContainer.querySelector<HTMLButtonElement>(
      '[data-plm-quality-bulk-import-btn="true"]',
    );
    expect(bulkBtn).toBeTruthy();
    expect(bulkBtn?.textContent?.trim()).toBe('批量导入（认证 / AVL）');
    expect(
      bulkBtn?.dataset.variant === 'outline' ||
        bulkBtn?.dataset.variant === 'secondary' ||
        bulkBtn?.className.includes('cs-btn--secondary'),
    ).toBe(true);

    fireEvent.click(bulkBtn!);
    await waitFor(() => {
      expect(screen.getByText(/质量合规与采购 AVL 批量导入/)).toBeTruthy();
    });
  });

  it('enforces anti-AI-slop & terminology guardrails across all Wave 2 mounted & domain TSX files (zero antd, zero border-left bars, zero forbidden terms)', () => {
    const forbiddenTerms = [
      '\u95e8\u7981',
      '\u4ea7\u54c1\u89c4\u5212\u4e2d\u5fc3',
      '\u80fd\u529b\u5730\u56fe',
      '\u9876\u5c42\u8bbe\u8ba1\u84dd\u56fe',
    ];
    const filesToCheck = [
      'src/client/plm/PlmPartDetailContent.tsx',
      'src/client/plm/PlmBomTables.tsx',
      'src/client/plm/PlmBomTree.tsx',
      'src/client/components/CbbShelfView.tsx',
      'src/client/components/InsightsView.tsx',
      'src/client/components/ProductReconciliation.tsx',
      'src/client/plm/quality/PlmQualityComplianceView.tsx',
      'src/client/part-master/PartEngineeringEditor.tsx',
      'src/client/part-master/PartBulkImportModal.tsx',
      'src/client/draft-ebom/DraftEbomEditorView.tsx',
      'src/client/draft-ebom/CbbTagActionModal.tsx',
      'src/client/wave2-ops/InsightsReconcileBar.tsx',
      'src/client/wave2-ops/QualityBulkImportModal.tsx',
    ];

    for (const rel of filesToCheck) {
      const content = readFileSync(path.join(PLUGIN_ROOT, rel), 'utf8');
      expect(content, `${rel} must not import antd`).not.toMatch(/from\s+['"]antd['"]/);
      expect(content, `${rel} must not use thick colored border-left bars`).not.toMatch(
        /border-left\s*:\s*[2-9]px|borderLeft\s*:\s*['"][2-9]px/,
      );
      for (const term of forbiddenTerms) {
        expect(content, `${rel} must not contain forbidden term`).not.toContain(term);
      }
    }
  });
});
