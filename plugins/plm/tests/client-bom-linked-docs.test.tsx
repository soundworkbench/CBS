// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { PlmBomEnrichedRow, PlmBomResponse, PlmPart } from '../src/shared/plm/index.js';
import type { BomLinkedDocsEntry } from '../src/shared/product-workbench/types';
import { PlmBomTree } from '../src/client/plm/PlmBomTree';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makePart(sap: string, name = `物料 ${sap}`): PlmPart {
  return {
    sap,
    name,
    rev: 'A.1',
    tool: 'SolidWorks',
    category: 'ROH',
    productType: 'ROH',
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
  };
}

function makeBomResponse(bomId: string, sapCodes: string[]): PlmBomResponse {
  const rows: PlmBomEnrichedRow[] = sapCodes.map((sap, index) => ({
    lvl: index === 0 ? 0 : 1,
    sap,
    qty: 1,
    unit: 'PCS',
    diff: 'same',
    part: makePart(sap),
    hasChildren: index === 0 && sapCodes.length > 1,
    parentSap: index === 0 ? null : sapCodes[0]!,
  }));

  return {
    bom: {
      id: bomId,
      productName: `整机 ${bomId}`,
      baseRev: '01',
      draftRev: 'Active',
      feishuProjId: '',
      sapStatus: 'SAP S/4HANA',
      material: sapCodes[0] ?? bomId,
      productType: 'FERT',
      plant: '1000',
      dataSource: 'sap_live',
      rows,
      updatedAt: '2026-04-01T00:00:00Z',
    },
    rows,
    diffSummary: {
      productId: bomId,
      productName: `整机 ${bomId}`,
      baseRev: '01',
      draftRev: 'Active',
      feishuProjId: '',
      sapStatus: 'SAP S/4HANA',
      counts: { total: rows.length, same: rows.length, added: 0, modified: 0, removed: 0 },
      rows,
    },
  };
}

function makeEmptyLinkedDoc(sapCode: string): BomLinkedDocsEntry {
  return {
    sapCode,
    files: [],
    drawingPackages: [],
    exGuardLocks: [],
    hasActiveExLock: false,
    signoffSummary: {
      totalPackages: 0,
      releasedCount: 0,
      inSignoffCount: 0,
      draftCount: 0,
    },
  };
}

function makeExLockedDoc(sapCode: string): BomLinkedDocsEntry {
  return {
    ...makeEmptyLinkedDoc(sapCode),
    hasActiveExLock: true,
    exGuardLocks: [
      {
        id: 1,
        partSapCode: sapCode,
        parentSapCode: null,
        guardType: 'ex_proof',
        status: 'active',
        certNo: 'EX-2026-001',
        reason: '防爆认证核心件禁止替代',
      },
    ],
  };
}

function makeStepFileDoc(sapCode: string): BomLinkedDocsEntry {
  return {
    ...makeEmptyLinkedDoc(sapCode),
    files: [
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
    ],
  };
}

const EMPTY_CATALOG_TREE_RESPONSE = {
  status: 200,
  data: {
    data: {
      shortcuts: [],
      groups: [],
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
      treeCounts: {},
    },
  },
};

describe('PlmBomTree linked docs chunking, partial failure preservation & honest status badges', () => {
  it('chunks >500 unique SAP codes across multiple plmBomLinkedDocs requests and merges all chunks without truncation', async () => {
    const uniqueSaps = Array.from({ length: 1050 }, (_, i) => `SAP-${String(i + 1).padStart(4, '0')}`);
    // Include duplicates to verify deduplication before chunking
    const bomRes = makeBomResponse('BOM-LARGE', [...uniqueSaps, 'SAP-0001', 'SAP-0501']);
    const receivedChunks: string[][] = [];

    const apiClient = {
      request: vi.fn(async (cfg: { url: string; data?: { sapCodes?: string[] } }) => {
        if (cfg.url === 'plmWorkbench:plmBomCatalogTree') {
          return EMPTY_CATALOG_TREE_RESPONSE;
        }
        expect(cfg.url).toBe('plmWorkbench:plmBomLinkedDocs');
        const chunk = cfg.data?.sapCodes ?? [];
        receivedChunks.push(chunk);
        const bySapCode: Record<string, BomLinkedDocsEntry> = {};
        for (const sap of chunk) {
          if (sap === 'SAP-0501') bySapCode[sap] = makeExLockedDoc(sap);
          else if (sap === 'SAP-1050') bySapCode[sap] = makeStepFileDoc(sap);
          else bySapCode[sap] = makeEmptyLinkedDoc(sap);
        }
        return { status: 200, data: { data: { requestedCount: chunk.length, bySapCode } } };
      }),
    };

    const { container } = render(
      <PlmBomTree
        bomSummaries={[]}
        bomSelection={{ productId: 'SAP-0001', bomKey: 'BOM-LARGE', plant: '1000', label: '大型 BOM' }}
        bomResponse={bomRes}
        viewMode="tree"
        searchQuery=""
        selectedSap={null}
        onChangeViewMode={vi.fn()}
        onSelectBom={vi.fn()}
        onSelectPart={vi.fn()}
        apiClient={apiClient as any}
        enableLinkedDocs
      />,
    );

    await waitFor(
      () => {
        expect(container.querySelector('[data-plm-table="ebom"]')?.getAttribute('data-plm-linked-docs-status')).toBe('ready');
        expect(container.querySelector('[data-plm-bom-docs-cell="SAP-0001"] [data-plm-docs-status="verified"]')).toBeTruthy();
      },
      { timeout: 5000 },
    );

    // 1050 unique SAPs -> 3 chunks: 500 + 500 + 50
    expect(receivedChunks.map((c) => c.length)).toEqual([500, 500, 50]);
    expect(new Set(receivedChunks.flat()).size).toBe(1050);

    // Confirmed 0-lock / 0-doc row renders normally with verified status
    const cell0001 = container.querySelector('[data-plm-bom-docs-cell="SAP-0001"]');
    expect(cell0001?.querySelector('[data-plm-docs-status="verified"]')?.textContent?.trim()).toBe('—');

    // Filter to row beyond 500 (chunk 2) so virtualized AG Grid renders it in jsdom
    const bomSearch = container.querySelector<HTMLInputElement>('#plmBomSearch')!;
    fireEvent.change(bomSearch, { target: { value: 'SAP-0501' } });
    await waitFor(
      () => expect(container.querySelector('[data-plm-bom-docs-cell="SAP-0501"] [data-plm-ex-lock="true"]')).toBeTruthy(),
      { timeout: 5000 },
    );
    const cell501 = container.querySelector('[data-plm-bom-docs-cell="SAP-0501"]');
    expect(cell501?.querySelector('[data-plm-ex-lock="true"]')?.textContent).toContain('防爆禁替锁定');

    // Filter to row beyond 1000 (chunk 3) so virtualized AG Grid renders it in jsdom
    fireEvent.change(bomSearch, { target: { value: 'SAP-1050' } });
    await waitFor(
      () => expect(container.querySelector('[data-plm-bom-docs-cell="SAP-1050"] [data-plm-linked-docs="SAP-1050"]')).toBeTruthy(),
      { timeout: 5000 },
    );
    const cell1050 = container.querySelector('[data-plm-bom-docs-cell="SAP-1050"]');
    expect(cell1050?.querySelector('[data-plm-linked-docs="SAP-1050"]')?.textContent).toContain('STEP 1');
  });

  it('preserves succeeded chunk entries on partial chunk failure, marks failed rows 未核实 with retry, and recovers on retry', async () => {
    const uniqueSaps = Array.from({ length: 550 }, (_, i) => `PART-${String(i + 1).padStart(4, '0')}`);
    const bomRes = makeBomResponse('BOM-PARTIAL', uniqueSaps);
    let failSecondChunk = true;
    const requestedBatches: string[][] = [];

    const apiClient = {
      request: vi.fn(async (cfg: { url: string; data?: { sapCodes?: string[] } }) => {
        if (cfg.url === 'plmWorkbench:plmBomCatalogTree') {
          return EMPTY_CATALOG_TREE_RESPONSE;
        }
        if (cfg.url !== 'plmWorkbench:plmBomLinkedDocs') {
          return { status: 200, data: { data: { items: [], total: 0, page: 1, pageSize: 20 } } };
        }
        const chunk = cfg.data?.sapCodes ?? [];
        requestedBatches.push(chunk);
        if (failSecondChunk && chunk.includes('PART-0501')) {
          throw { response: { status: 504, data: { error: { code: 'TIMEOUT', message: '请求超时' } } } };
        }
        const bySapCode: Record<string, BomLinkedDocsEntry> = {};
        for (const sap of chunk) {
          if (sap === 'PART-0001') bySapCode[sap] = makeExLockedDoc(sap);
          else if (sap === 'PART-0501') bySapCode[sap] = makeExLockedDoc(sap);
          else bySapCode[sap] = makeEmptyLinkedDoc(sap);
        }
        return { status: 200, data: { data: { requestedCount: chunk.length, bySapCode } } };
      }),
    };

    const { container } = render(
      <PlmBomTree
        bomSummaries={[]}
        bomSelection={{ productId: 'PART-0001', bomKey: 'BOM-PARTIAL', plant: '1000' }}
        bomResponse={bomRes}
        viewMode="tree"
        searchQuery=""
        selectedSap={null}
        onChangeViewMode={vi.fn()}
        onSelectBom={vi.fn()}
        onSelectPart={vi.fn()}
        apiClient={apiClient as any}
        enableLinkedDocs
      />,
    );

    await waitFor(
      () => {
        expect(container.querySelector('[data-plm-table="ebom"]')?.getAttribute('data-plm-linked-docs-status')).toBe('partial');
        expect(container.querySelector('[data-plm-bom-docs-cell="PART-0001"] [data-plm-ex-lock="true"]')).toBeTruthy();
      },
      { timeout: 5000 },
    );

    // Chunk 1 succeeded entries MUST be preserved (never wiped to {})
    const cell0001 = container.querySelector('[data-plm-bom-docs-cell="PART-0001"]');
    expect(cell0001?.querySelector('[data-plm-ex-lock="true"]')?.textContent).toContain('防爆禁替锁定');
    const cell0002 = container.querySelector('[data-plm-bom-docs-cell="PART-0002"]');
    expect(cell0002?.querySelector('[data-plm-docs-status="verified"]')?.textContent?.trim()).toBe('—');

    // Filter to PART-0501 so virtualized AG Grid renders it in jsdom
    const bomSearch = container.querySelector<HTMLInputElement>('#plmBomSearch')!;
    fireEvent.change(bomSearch, { target: { value: 'PART-0501' } });
    await waitFor(
      () => expect(container.querySelector('[data-plm-bom-docs-cell="PART-0501"] [data-plm-docs-retry="PART-0501"]')).toBeTruthy(),
      { timeout: 5000 },
    );

    // Chunk 2 failed rows MUST show 未核实 + retry trigger, NEVER silently render —
    const cell0501 = container.querySelector('[data-plm-bom-docs-cell="PART-0501"]');
    expect(cell0501?.querySelector('[data-plm-docs-status="unverified"]')?.textContent).toContain('未核实');
    const retryBtn = cell0501?.querySelector<HTMLButtonElement>('[data-plm-docs-retry="PART-0501"]');
    expect(retryBtn).toBeTruthy();

    // Retry only re-fetches unverified SAPs and transitions to ready
    failSecondChunk = false;
    fireEvent.click(retryBtn!);

    await waitFor(
      () => {
        expect(container.querySelector('[data-plm-table="ebom"]')?.getAttribute('data-plm-linked-docs-status')).toBe('ready');
        expect(container.querySelector('[data-plm-bom-docs-cell="PART-0501"] [data-plm-ex-lock="true"]')).toBeTruthy();
      },
      { timeout: 5000 },
    );

    // 3rd call should only request the 50 unverified SAPs
    expect(requestedBatches).toHaveLength(3);
    expect(requestedBatches[2]).toHaveLength(50);
    expect(container.querySelector('[data-plm-bom-docs-cell="PART-0501"] [data-plm-ex-lock="true"]')?.textContent).toContain('防爆禁替锁定');
  });

  it('renders 无权查看 on 403 Forbidden and never silently renders — as unlocked', async () => {
    const bomRes = makeBomResponse('BOM-403', ['FERT-403', 'ROH-403']);
    const apiClient = {
      request: vi.fn(async () => {
        throw {
          response: {
            status: 403,
            data: { error: { code: 'FORBIDDEN', message: '无权限查看受控图档' } },
          },
        };
      }),
    };

    const { container } = render(
      <PlmBomTree
        bomSummaries={[]}
        bomSelection={{ productId: 'FERT-403', bomKey: 'BOM-403', plant: '1000' }}
        bomResponse={bomRes}
        viewMode="tree"
        searchQuery=""
        selectedSap={null}
        onChangeViewMode={vi.fn()}
        onSelectBom={vi.fn()}
        onSelectPart={vi.fn()}
        apiClient={apiClient as any}
        enableLinkedDocs
      />,
    );

    await waitFor(
      () => {
        expect(container.querySelector('[data-plm-table="ebom"]')?.getAttribute('data-plm-linked-docs-status')).toBe('forbidden');
        expect(container.querySelector('[data-plm-bom-docs-cell="FERT-403"] [data-plm-docs-status="forbidden"]')).toBeTruthy();
      },
      { timeout: 5000 },
    );

    for (const sap of ['FERT-403', 'ROH-403']) {
      const cell = container.querySelector(`[data-plm-bom-docs-cell="${sap}"]`);
      expect(cell?.querySelector('[data-plm-docs-status="forbidden"]')?.textContent).toContain('无权查看');
      expect(cell?.textContent?.trim()).not.toBe('—');
    }
  });

  it('renders confirmed 0-lock rows normally while marking omitted/uncovered SAPs as 未核实', async () => {
    const bomRes = makeBomResponse('BOM-GAP', ['SAP-CLEAN', 'SAP-OMITTED']);
    const apiClient = {
      request: vi.fn(async () => ({
        status: 200,
        data: {
          data: {
            requestedCount: 2,
            bySapCode: {
              'SAP-CLEAN': makeEmptyLinkedDoc('SAP-CLEAN'),
              // SAP-OMITTED intentionally missing from server response
            },
          },
        },
      })),
    };

    const { container } = render(
      <PlmBomTree
        bomSummaries={[]}
        bomSelection={{ productId: 'SAP-CLEAN', bomKey: 'BOM-GAP', plant: '1000' }}
        bomResponse={bomRes}
        viewMode="tree"
        searchQuery=""
        selectedSap={null}
        onChangeViewMode={vi.fn()}
        onSelectBom={vi.fn()}
        onSelectPart={vi.fn()}
        apiClient={apiClient as any}
        enableLinkedDocs
      />,
    );

    await waitFor(
      () => {
        expect(container.querySelector('[data-plm-table="ebom"]')?.getAttribute('data-plm-linked-docs-status')).toBe('partial');
        expect(container.querySelector('[data-plm-bom-docs-cell="SAP-CLEAN"] [data-plm-docs-status="verified"]')).toBeTruthy();
      },
      { timeout: 5000 },
    );

    const cleanCell = container.querySelector('[data-plm-bom-docs-cell="SAP-CLEAN"]');
    expect(cleanCell?.querySelector('[data-plm-docs-status="verified"]')?.textContent?.trim()).toBe('—');

    const omittedCell = container.querySelector('[data-plm-bom-docs-cell="SAP-OMITTED"]');
    expect(omittedCell?.querySelector('[data-plm-docs-status="unverified"]')?.textContent).toContain('未核实');
  });

  it('guards against stale responses when switching BOMs so linked-doc maps never mix', async () => {
    const bomA = makeBomResponse('BOM-A', ['SAP-SHARED']);
    const bomB = makeBomResponse('BOM-B', ['SAP-SHARED']);

    let resolveBomA!: (value: any) => void;
    let callCount = 0;

    const apiClient = {
      request: vi.fn(() => {
        callCount += 1;
        if (callCount === 1) {
          return new Promise((resolve) => {
            resolveBomA = resolve;
          });
        }
        return Promise.resolve({
          status: 200,
          data: {
            data: {
              requestedCount: 1,
              bySapCode: {
                'SAP-SHARED': makeEmptyLinkedDoc('SAP-SHARED'),
              },
            },
          },
        });
      }),
    };

    const commonProps = {
      bomSummaries: [],
      viewMode: 'tree' as const,
      searchQuery: '',
      selectedSap: null,
      onChangeViewMode: vi.fn(),
      onSelectBom: vi.fn(),
      onSelectPart: vi.fn(),
      apiClient: apiClient as any,
      enableLinkedDocs: true,
    };

    const { container, rerender } = render(
      <PlmBomTree
        {...commonProps}
        bomSelection={{ productId: 'SAP-SHARED', bomKey: 'BOM-A', plant: '1000' }}
        bomResponse={bomA}
      />,
    );

    // Switch to BOM-B before BOM-A resolves
    rerender(
      <PlmBomTree
        {...commonProps}
        bomSelection={{ productId: 'SAP-SHARED', bomKey: 'BOM-B', plant: '1000' }}
        bomResponse={bomB}
      />,
    );

    await waitFor(
      () => {
        expect(container.querySelector('[data-plm-table="ebom"]')?.getAttribute('data-plm-linked-docs-status')).toBe('ready');
      },
      { timeout: 5000 },
    );

    // Late stale response from BOM-A arrives with an Ex-lock — MUST be ignored
    resolveBomA({
      status: 200,
      data: {
        data: {
          requestedCount: 1,
          bySapCode: {
            'SAP-SHARED': makeExLockedDoc('SAP-SHARED'),
          },
        },
      },
    });

    // Give microtasks a chance to flush
    await new Promise((r) => setTimeout(r, 20));

    const cell = container.querySelector('[data-plm-bom-docs-cell="SAP-SHARED"]');
    expect(cell?.querySelector('[data-plm-ex-lock="true"]')).toBeNull();
    expect(cell?.querySelector('[data-plm-docs-status="verified"]')?.textContent?.trim()).toBe('—');
  });

  it('revokes previously loaded controlled docs and ex-locks when re-entering tree view for the same BOM returns 403', async () => {
    const bomRes = makeBomResponse('BOM-REVOKE', ['SAP-LOCKED', 'SAP-STEP']);
    let revokeAccess = false;

    const apiClient = {
      request: vi.fn(async (cfg: { url: string; data?: { sapCodes?: string[] } }) => {
        if (cfg.url !== 'plmWorkbench:plmBomLinkedDocs') {
          return { status: 200, data: { data: { items: [], total: 0, page: 1, pageSize: 20 } } };
        }
        if (revokeAccess) {
          throw {
            response: {
              status: 403,
              data: { error: { code: 'FORBIDDEN', message: '权限已撤销，无权查看受控图档' } },
            },
          };
        }
        return {
          status: 200,
          data: {
            data: {
              requestedCount: 2,
              bySapCode: {
                'SAP-LOCKED': makeExLockedDoc('SAP-LOCKED'),
                'SAP-STEP': makeStepFileDoc('SAP-STEP'),
              },
            },
          },
        };
      }),
    };

    const commonProps = {
      bomSummaries: [],
      bomSelection: { productId: 'SAP-LOCKED', bomKey: 'BOM-REVOKE', plant: '1000' },
      bomResponse: bomRes,
      searchQuery: '',
      selectedSap: null,
      onChangeViewMode: vi.fn(),
      onSelectBom: vi.fn(),
      onSelectPart: vi.fn(),
      apiClient: apiClient as any,
      enableLinkedDocs: true,
    };

    const { container, rerender } = render(<PlmBomTree {...commonProps} viewMode="tree" />);

    await waitFor(
      () => {
        expect(container.querySelector('[data-plm-table="ebom"]')?.getAttribute('data-plm-linked-docs-status')).toBe('ready');
        expect(container.querySelector('[data-plm-bom-docs-cell="SAP-LOCKED"] [data-plm-ex-lock="true"]')).toBeTruthy();
      },
      { timeout: 5000 },
    );
    expect(container.querySelector('[data-plm-bom-docs-cell="SAP-LOCKED"] [data-plm-ex-lock="true"]')).toBeTruthy();
    expect(container.querySelector('[data-plm-bom-docs-cell="SAP-STEP"] [data-plm-linked-docs="SAP-STEP"]')).toBeTruthy();

    // Leave tree view, revoke access, then re-enter tree view for the exact same BOM
    rerender(<PlmBomTree {...commonProps} viewMode="parts" />);
    revokeAccess = true;
    rerender(<PlmBomTree {...commonProps} viewMode="tree" />);

    await waitFor(
      () => {
        expect(container.querySelector('[data-plm-table="ebom"]')?.getAttribute('data-plm-linked-docs-status')).toBe('forbidden');
        expect(container.querySelector('[data-plm-bom-docs-cell="SAP-LOCKED"] [data-plm-docs-status="forbidden"]')).toBeTruthy();
      },
      { timeout: 5000 },
    );

    for (const sap of ['SAP-LOCKED', 'SAP-STEP']) {
      const cell = container.querySelector(`[data-plm-bom-docs-cell="${sap}"]`);
      expect(cell?.querySelector('[data-plm-ex-lock="true"]')).toBeNull();
      expect(cell?.querySelector(`[data-plm-linked-docs="${sap}"]`)).toBeNull();
      expect(cell?.querySelector('[data-plm-docs-status="verified"]')).toBeNull();
      expect(cell?.querySelector('[data-plm-docs-status="forbidden"]')?.textContent).toContain('无权查看');
    }
  });

  it('clears previously verified chunk docs when a partial retry receives 403 Forbidden', async () => {
    const uniqueSaps = Array.from({ length: 550 }, (_, i) => `REV-${String(i + 1).padStart(4, '0')}`);
    const bomRes = makeBomResponse('BOM-PARTIAL-403', uniqueSaps);
    let mode: 'partial' | 'forbidden' = 'partial';

    const apiClient = {
      request: vi.fn(async (cfg: { url: string; data?: { sapCodes?: string[] } }) => {
        const chunk = cfg.data?.sapCodes ?? [];
        if (mode === 'forbidden') {
          throw {
            response: {
              status: 403,
              data: { error: { code: 'FORBIDDEN', message: '无权限查看受控图档' } },
            },
          };
        }
        if (chunk.includes('REV-0501')) {
          throw { response: { status: 504, data: { error: { code: 'TIMEOUT', message: '请求超时' } } } };
        }
        const bySapCode: Record<string, BomLinkedDocsEntry> = {};
        for (const sap of chunk) {
          bySapCode[sap] = sap === 'REV-0001' ? makeExLockedDoc(sap) : makeEmptyLinkedDoc(sap);
        }
        return { status: 200, data: { data: { requestedCount: chunk.length, bySapCode } } };
      }),
    };

    const { container } = render(
      <PlmBomTree
        bomSummaries={[]}
        bomSelection={{ productId: 'REV-0001', bomKey: 'BOM-PARTIAL-403', plant: '1000' }}
        bomResponse={bomRes}
        viewMode="tree"
        searchQuery=""
        selectedSap={null}
        onChangeViewMode={vi.fn()}
        onSelectBom={vi.fn()}
        onSelectPart={vi.fn()}
        apiClient={apiClient as any}
        enableLinkedDocs
      />,
    );

    await waitFor(
      () => {
        expect(container.querySelector('[data-plm-table="ebom"]')?.getAttribute('data-plm-linked-docs-status')).toBe('partial');
        expect(container.querySelector('[data-plm-bom-docs-cell="REV-0001"] [data-plm-ex-lock="true"]')).toBeTruthy();
      },
      { timeout: 5000 },
    );
    expect(container.querySelector('[data-plm-bom-docs-cell="REV-0001"] [data-plm-ex-lock="true"]')).toBeTruthy();

    const bomSearch = container.querySelector<HTMLInputElement>('#plmBomSearch')!;
    fireEvent.change(bomSearch, { target: { value: 'REV-0501' } });
    await waitFor(
      () => expect(container.querySelector('[data-plm-docs-retry="REV-0501"]')).toBeTruthy(),
      { timeout: 5000 },
    );

    mode = 'forbidden';
    const retryBtn = container.querySelector<HTMLButtonElement>('[data-plm-docs-retry="REV-0501"]');
    expect(retryBtn).toBeTruthy();
    fireEvent.click(retryBtn!);

    await waitFor(
      () => {
        expect(container.querySelector('[data-plm-table="ebom"]')?.getAttribute('data-plm-linked-docs-status')).toBe('forbidden');
        expect(container.querySelector('[data-plm-bom-docs-cell="REV-0001"] [data-plm-docs-status="forbidden"]')).toBeTruthy();
      },
      { timeout: 5000 },
    );

    const cell0001 = container.querySelector('[data-plm-bom-docs-cell="REV-0001"]');
    expect(cell0001?.querySelector('[data-plm-ex-lock="true"]')).toBeNull();
    expect(cell0001?.querySelector('[data-plm-docs-status="forbidden"]')?.textContent).toContain('无权查看');
  });

  it('does not trigger an infinite render loop when bomResponse is null in parts view and unmounts cleanly', async () => {
    let renderCount = 0;
    const apiClient = {
      request: vi.fn(async () => ({
        status: 200,
        data: { data: { items: [], total: 0, page: 1, pageSize: 50 } },
      })),
    };

    const { container, unmount } = render(
      <React.Profiler
        id="plm-bom-tree-null-parts"
        onRender={() => {
          renderCount += 1;
        }}
      >
        <PlmBomTree
          bomSummaries={[]}
          bomSelection={{ productId: 'SAP-NONE', bomKey: '', plant: '1000' }}
          bomResponse={null}
          viewMode="parts"
          searchQuery=""
          selectedSap={null}
          onChangeViewMode={vi.fn()}
          onSelectBom={vi.fn()}
          onSelectPart={vi.fn()}
          apiClient={apiClient as any}
          enableLinkedDocs
        />
      </React.Profiler>,
    );

    await new Promise((r) => setTimeout(r, 50));

    expect(container.querySelector('[data-plm-panel="parts"]')).toBeTruthy();
    expect(renderCount).toBeGreaterThan(0);
    expect(renderCount).toBeLessThan(10);
    expect(apiClient.request).not.toHaveBeenCalledWith(
      expect.objectContaining({ url: 'plmWorkbench:plmBomLinkedDocs' }),
    );

    expect(() => unmount()).not.toThrow();
  });
});
