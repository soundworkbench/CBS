// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CbbPlanningExportPayload,
  DraftBomDetailResponse,
  DraftBomListResponse,
  DraftBomRecord,
  DraftBomRowRecord,
  DraftBomTreeNode,
} from '../src/shared/draft-ebom/index';
import {
  CbbTagActionModal,
  createDraftEbomApi,
  DraftEbomEditorView,
  DraftEbomTreeTable,
  type DraftEbomApiClient,
} from '../src/client/draft-ebom/index';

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
    expect(inlineStyle, 'DOM inline style must not use colored border-left stripe').not.toMatch(
      /border-left\s*:/i,
    );
  }
}

function makeFixtureBom(
  status: 'draft' | 'frozen' = 'draft',
  id = 1,
  draftCode = 'DBOM-2026-001',
  productName = 'DEMO5112 便携测试设备',
): {
  list: DraftBomListResponse;
  detail: DraftBomDetailResponse;
} {
  const bom: DraftBomRecord = {
    id,
    draftCode,
    projectId: 'PRJ-5112',
    planningModelCode: 'DEMO5112',
    productName,
    version: 'EVT-0.1',
    status,
    lockVersion: 2,
    createdByUserId: 'u-1',
    createdByName: '硬件工程师',
    ownerName: '硬件工程师',
    frozenAt: status === 'frozen' ? '2026-12-10T04:00:00.000Z' : null,
    frozenByName: status === 'frozen' ? 'PDT经理' : null,
    frozenNote: status === 'frozen' ? 'EVT 冻结基线' : null,
    frozenSnapshot: null,
    notes: '',
    rowCount: 2,
    newPartCount: 1,
    refDesWarningCount: 1,
    createdAt: '2026-12-10T01:00:00.000Z',
    updatedAt: '2026-12-10T02:00:00.000Z',
  };

  const parentRow: DraftBomRowRecord = {
    id: 10,
    draftBomId: id,
    parentRowId: null,
    sortOrder: 10,
    itemNo: '0010',
    sapCode: '7003001136',
    tempPartCode: null,
    partName: '主控 PCBA 组件',
    spec: '4层沉金 FR4',
    qty: 1,
    unit: 'PCS',
    refDes: '',
    refDesCount: 0,
    refDesWarning: null,
    category: 'PCBA',
    notes: '',
    lockVersion: 1,
    isNewPart: false,
    createdAt: '2026-12-10T01:00:00.000Z',
    updatedAt: '2026-12-10T01:00:00.000Z',
  };

  const childRow: DraftBomRowRecord = {
    id: 11,
    draftBomId: id,
    parentRowId: 10,
    sortOrder: 20,
    itemNo: '0020',
    sapCode: null,
    tempPartCode: 'TMP-MIC-01',
    partName: '新选型 MEMS 传感器',
    spec: '信噪比 68dB',
    qty: 4,
    unit: 'PCS',
    refDes: 'R1,R2,C10-C13',
    refDesCount: 6,
    refDesWarning: '位号数量(6)与用量(4)不一致',
    category: '器件',
    notes: '',
    lockVersion: 3,
    isNewPart: true,
    createdAt: '2026-12-10T01:00:00.000Z',
    updatedAt: '2026-12-10T01:00:00.000Z',
  };

  return {
    list: {
      items: [bom],
      total: 1,
      summary: {
        total: 1,
        draft: status === 'draft' ? 1 : 0,
        frozen: status === 'frozen' ? 1 : 0,
        promotedToSap: 0,
      },
    },
    detail: {
      bom,
      rows: [parentRow, childRow],
      tree: [
        {
          ...parentRow,
          depth: 0,
          children: [{ ...childRow, depth: 1, children: [] }],
        },
      ],
      summary: {
        totalRows: 2,
        newPartCount: 1,
        sapMatchedCount: 1,
        refDesWarningCount: 1,
        byProductCount: 0,
      },
    },
  };
}

function createMockApi(fixture: {
  list: DraftBomListResponse;
  detail: DraftBomDetailResponse;
}): DraftEbomApiClient {
  return {
    listDraftBoms: vi.fn(async () => fixture.list),
    getDraftBomDetail: vi.fn(async () => fixture.detail),
    createDraftBom: vi.fn(async () => fixture.detail.bom),
    updateDraftBom: vi.fn(async () => fixture.detail.bom),
    deleteDraftBom: vi.fn(async () => ({ deletedId: 1, deletedRowCount: 2 })),
    freezeDraftBom: vi.fn(async () => ({ ...fixture.detail.bom, status: 'frozen' as const })),
    createDraftBomRow: vi.fn(async () => fixture.detail.rows[0]!),
    updateDraftBomRow: vi.fn(async (_bomId, _rowId, patch) => ({
      ...fixture.detail.rows[1]!,
      qty: patch.qty ?? 4,
      refDes: patch.refDes ?? 'R1,R2,C10-C15',
    })),
    deleteDraftBomRow: vi.fn(async () => ({ deletedIds: [10, 11] })),
    reorderDraftBomRows: vi.fn(async () => fixture.detail.rows),
    importCsvToDraftBom: vi.fn<DraftEbomApiClient['importCsvToDraftBom']>(async (input) => ({
      draftBomId: input.draftBomId,
      dryRun: Boolean(input.dryRun),
      applied: !input.dryRun,
      totalParsed: 2,
      matchedSapCount: 1,
      newPartCount: 1,
      addedCount: 2,
      updatedCount: 0,
      unchangedCount: 0,
      refDesWarningCount: 0,
      formulaSanitizedCount: 0,
      rows: [
        {
          lineNo: 2,
          itemNo: '0010',
          parentItemNo: null,
          sapCode: '7003001136',
          tempPartCode: null,
          partName: '主控 PCBA 组件',
          spec: '4层',
          qty: 1,
          unit: 'PCS',
          refDes: '',
          refDesCount: 0,
          refDesWarning: null,
          category: 'PCBA',
          notes: '',
          matchStatus: 'matched_sap',
          matchedPartName: '主控 PCBA 组件',
          matchedReuseGrade: 'CBB 复用',
          diffAction: 'add',
          existingRowId: null,
          formulaSanitized: false,
        },
        {
          lineNo: 3,
          itemNo: '0020',
          parentItemNo: '0010',
          sapCode: null,
          tempPartCode: 'TMP-MIC-01',
          partName: '新选型 MEMS 传感器',
          spec: '68dB',
          qty: 2,
          unit: 'PCS',
          refDes: 'R1,R2',
          refDesCount: 2,
          refDesWarning: null,
          category: '器件' as const,
          notes: '',
          matchStatus: 'new_unregistered',
          matchedPartName: null,
          matchedReuseGrade: null,
          diffAction: 'add',
          existingRowId: null,
          formulaSanitized: false,
        },
      ],
    })),
    tagCbbMaterial: vi.fn(async (input) => ({
      sapCode: input.sapCode,
      partName: '64通道测量模组外壳',
      previousReuseGrade: '专用件',
      reuseGrade: input.reuseGrade === '优选' ? '优选标准件' : input.reuseGrade,
      ownerName: input.ownerName ?? '结构工程师',
      cbbNote: input.cbbNote ?? null,
      linkedPlatforms: input.linkedPlatforms ?? [],
      updatedAt: '2026-12-10T04:00:00.000Z',
      auditLogId: 101,
    })),
    batchTagCbbMaterials: vi.fn<DraftEbomApiClient['batchTagCbbMaterials']>(async (input) => ({
      total: input.sapCodes?.length ?? 2,
      updatedCount: input.sapCodes?.length ?? 2,
      failedCount: 0,
      updated: (input.sapCodes ?? []).map((code: string, idx: number) => ({
        sapCode: code,
        partName: `物料 ${code}`,
        previousReuseGrade: '专用件',
        reuseGrade:
          input.reuseGrade === '优选' || !input.reuseGrade ? '优选标准件' : input.reuseGrade,
        ownerName: input.ownerName ?? '硬件工程师',
        cbbNote: input.cbbNote ?? null,
        linkedPlatforms: input.linkedPlatforms ?? [],
        updatedAt: '2026-12-10T04:00:00.000Z',
        auditLogId: 200 + idx,
      })),
      failed: [],
    })),
    exportCbbPlanningCatalog: vi.fn(
      async (): Promise<CbbPlanningExportPayload> => ({
        schema: 'soundworkbench.planning.cbb_catalog.v1',
        exportedAt: '2026-12-10T04:00:00.000Z',
        exportedBy: '硬件工程师',
        totalCount: 2,
        summary: { cbbReuseCount: 1, preferredCount: 1, dedicatedCount: 0 },
        cbbs: [
          {
            id: 'CBB-7006000236',
            sapCode: '7006000236',
            name: '64通道测量模组外壳',
            productType: '7006',
            productGroup: 'ME',
            reuseGrade: 'CBB 复用',
            ownerName: '结构负责人',
            status: '已发布',
            linkedPlatforms: ['DEMO5109'],
            note: '核心平台复用件',
            updatedAt: '2026-12-10T04:00:00.000Z',
          },
        ],
      }),
    ),
  };
}

describe('DraftEbomEditorView UI Behavior (P0-2 CAS + P2-3 Two-Step Cascade Delete + Race Guard)', () => {
  const getRowById = (id: number | string) =>
    container.querySelector<HTMLElement>(`[role="row"][row-id="${id}"]`);
  const queryInRow = <T extends HTMLElement>(id: number | string, selector: string): T | null => {
    for (const row of Array.from(container.querySelectorAll<HTMLElement>(`[role="row"][row-id="${id}"]`))) {
      const hit = row.querySelector<T>(selector);
      if (hit) return hit;
    }
    return null;
  };

  it('renders CollectionGridTree with expand/collapse, flat toggle, search filtering, and row selection', async () => {
    const fixture = makeFixtureBom();
    const api = createMockApi(fixture);
    act(() => {
      root.render(<DraftEbomEditorView api={api} initialList={fixture.list} initialDetail={fixture.detail} />);
    });

    const collectionRoot = container.querySelector<HTMLElement>('[data-slot="collection-view"]');
    expect(collectionRoot).toBeTruthy();
    expect(collectionRoot?.getAttribute('data-mode')).toBe('tree');
    expect(collectionRoot?.getAttribute('data-density')).toBe('compact');
    expect(collectionRoot?.querySelector('.sw-cv-toolbar')).toBeTruthy();

    await waitFor(
      () => expect(container.querySelector('[data-slot="collection-grid-tree"]')).toBeTruthy(),
      { timeout: 5000 },
    );
    await waitFor(
      () => expect(container.querySelector('[data-draft-row-id="10"]')).toBeTruthy(),
      { timeout: 5000 },
    );

    const treeRoot = container.querySelector<HTMLElement>('[data-slot="collection-grid-tree"]');
    expect(treeRoot).toBeTruthy();
    expect(treeRoot?.getAttribute('data-density')).toBe('compact');
    expect(treeRoot?.getAttribute('data-sticky-first-column')).toBe('true');
    expect(treeRoot?.querySelector('[role="grid"], [role="treegrid"]')).toBeTruthy();
    expect(document.getElementById('swb-rd-kit-records-styles')).toBeTruthy();
    expect(container.querySelector('.sw-rc-tree-count')?.textContent).toBe('1');

    // Numeric column header & cell optical right alignment, preserving parent own qty (no child sum overwrite)
    const qtyHeader = Array.from(treeRoot!.querySelectorAll<HTMLElement>('[role="columnheader"]')).find(
      (th) => th.textContent?.trim() === '单机用量',
    );
    expect(qtyHeader?.className).toContain('sw-cv-grid-header-right');
    const qtyCell10 = queryInRow<HTMLElement>(10, '[col-id="qty"]');
    expect(qtyCell10?.textContent?.trim()).toBe('1');

    const rows = () =>
      Array.from(container.querySelectorAll<HTMLElement>('[data-draft-row-id]'))
        .sort(
          (a, b) =>
            Number(a.closest<HTMLElement>('[row-index]')?.getAttribute('row-index') ?? 0) -
            Number(b.closest<HTMLElement>('[row-index]')?.getAttribute('row-index') ?? 0),
        )
        .map((r) => r.dataset.draftRowId);
    const search = container.querySelector<HTMLInputElement>('[aria-label="搜索草稿 EBOM 树表"]')!;
    const click = (label: string) =>
      act(() => {
        const btn = Array.from(container.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label,
        );
        expect(btn, `button "${label}" should exist`).toBeTruthy();
        btn!.click();
      });

    expect(rows()).toEqual(['10', '11']);

    // Node chevron collapse & expand
    act(() => {
      queryInRow<HTMLButtonElement>(10, '[data-slot="grid-tree-toggle"]')!.click();
    });
    await waitFor(() => expect(rows()).toEqual(['10']), { timeout: 5000 });
    act(() => {
      queryInRow<HTMLButtonElement>(10, '[data-slot="grid-tree-toggle"]')!.click();
    });
    await waitFor(() => expect(rows()).toEqual(['10', '11']), { timeout: 5000 });

    // Level-based collapse & expand
    click('收至一级');
    await waitFor(() => expect(rows()).toEqual(['10']), { timeout: 5000 });
    click('展开全部');
    await waitFor(() => expect(rows()).toEqual(['10', '11']), { timeout: 5000 });

    // Flat mode toggle lists leaf parts with parent assembly path
    click('平铺');
    await waitFor(() => expect(rows()).toEqual(['11']), { timeout: 5000 });
    expect(container.querySelector('.sw-rc-tree-path')?.textContent).toContain('主控 PCBA 组件');
    click('层级');
    await waitFor(() => expect(rows()).toEqual(['10', '11']), { timeout: 5000 });

    // Search reveals hits with ancestors and marks match
    for (const term of ['tmp-mic', '传感器']) {
      act(() => setNativeValue(search, term));
      await waitFor(
        () =>
          expect(container.querySelector('[data-plm-bom-match="true"]')?.getAttribute('data-draft-row-id')).toBe(
            '11',
          ),
        { timeout: 5000 },
      );
      expect(rows()).toEqual(['10', '11']);
    }
    act(() => setNativeValue(search, ''));
    await waitFor(() => expect(rows()).toEqual(['10', '11']), { timeout: 5000 });

    // Clicking row selects it without triggering mutations
    const row11 = getRowById(11)!;
    act(() => {
      row11.click();
    });
    await waitFor(
      () => expect(getRowById(11)?.className).toContain('sw-grid-row-active'),
      { timeout: 5000 },
    );
    expect(api.updateDraftBomRow).not.toHaveBeenCalled();
  });

  it('disables all inline row actions when canEdit is false or busy is true', async () => {
    const fixture = makeFixtureBom('draft');
    const onStartEdit = vi.fn();
    const onAddChild = vi.fn();
    const onMoveSibling = vi.fn();
    const onDeleteRow = vi.fn();
    const baseProps = {
      nodes: fixture.detail.tree,
      version: fixture.detail.bom.version,
      status: fixture.detail.bom.status,
      isFrozen: false,
      busy: false,
      canEdit: true,
      editingRowId: null,
      editQty: '',
      editRefDes: '',
      onStartEdit,
      onChangeEditQty: vi.fn(),
      onChangeEditRefDes: vi.fn(),
      onCommitEdit: vi.fn(),
      onCancelEdit: vi.fn(),
      onAddChild,
      onMoveSibling,
      onDeleteRow,
    };

    // Editable state triggers callbacks
    act(() => {
      root.render(<DraftEbomTreeTable {...baseProps} />);
    });
    await waitFor(
      () => expect(queryInRow<HTMLButtonElement>(10, 'button[aria-label="新增子级物料"]')).toBeTruthy(),
      { timeout: 5000 },
    );
    act(() => {
      queryInRow<HTMLButtonElement>(10, 'button[aria-label="新增子级物料"]')!.click();
      queryInRow<HTMLButtonElement>(10, 'button[aria-label="上移"]')!.click();
      queryInRow<HTMLButtonElement>(10, 'button[aria-label="下移"]')!.click();
    });
    expect(onAddChild).toHaveBeenCalledWith(10);
    expect(onMoveSibling).toHaveBeenCalledWith(fixture.detail.tree[0], -1);
    expect(onMoveSibling).toHaveBeenCalledWith(fixture.detail.tree[0], 1);

    // !canEdit disables all action buttons
    act(() => {
      root.render(<DraftEbomTreeTable {...baseProps} canEdit={false} />);
    });
    await waitFor(
      () =>
        expect(queryInRow<HTMLButtonElement>(10, 'button[aria-label="新增子级物料"]')?.disabled).toBe(true),
      { timeout: 5000 },
    );
    for (const label of ['行内编辑用量与位号', '新增子级物料', '上移', '下移', '删除行']) {
      const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>(`button[aria-label="${label}"]`));
      expect(buttons.length).toBeGreaterThan(0);
      for (const btn of buttons) expect(btn.disabled).toBe(true);
    }

    // busy disables all action buttons including save-inline-row
    act(() => {
      root.render(<DraftEbomTreeTable {...baseProps} busy={true} editingRowId={11} editQty="4" editRefDes="R1" />);
    });
    await waitFor(
      () => expect(container.querySelector<HTMLButtonElement>('[data-action="save-inline-row"]')?.disabled).toBe(true),
      { timeout: 5000 },
    );
    expect(queryInRow<HTMLButtonElement>(10, '[data-action="edit-inline-row"]')?.disabled).toBe(true);
  });

  it('passes expectedLockVersion & expectedRowLockVersion on inline edit, requires two-step confirm for cascade delete, and handles CSV + freeze', async () => {
    const fixture = makeFixtureBom('draft');
    const api = createMockApi(fixture);

    act(() => {
      root.render(
        <DraftEbomEditorView
          api={api}
          initialList={fixture.list}
          initialDetail={fixture.detail}
        />,
      );
    });

    await waitFor(
      () => expect(container.querySelector('[data-unregistered-sap="true"]')).toBeTruthy(),
      { timeout: 5000 },
    );

    assertNoColoredBorderLeft(container);
    expect(container.querySelector('[data-unregistered-sap="true"]')?.textContent).toContain(
      'TMP-MIC-01',
    );
    expect(container.querySelector('[data-refdes-warning="true"]')?.textContent).toContain(
      '位号数量(6)与用量(4)不一致',
    );

    // Inline edit row #11 passes BOTH expectedLockVersion (header=2) and expectedRowLockVersion (row=3)
    act(() => {
      queryInRow<HTMLButtonElement>(11, '[data-action="edit-inline-row"]')!.click();
    });
    await waitFor(
      () => expect(queryInRow<HTMLInputElement>(11, 'input[aria-label="编辑用量"]')).toBeTruthy(),
      { timeout: 5000 },
    );
    act(() => {
      setNativeValue(queryInRow<HTMLInputElement>(11, 'input[aria-label="编辑用量"]')!, '8');
      setNativeValue(
        queryInRow<HTMLInputElement>(11, 'input[aria-label="编辑电路位号"]')!,
        'R1,R2,C10-C15',
      );
    });
    await act(async () => {
      queryInRow<HTMLButtonElement>(11, '[data-action="save-inline-row"]')!.click();
    });
    expect(api.updateDraftBomRow).toHaveBeenCalledWith(1, 11, {
      qty: 8,
      refDes: 'R1,R2,C10-C15',
      expectedLockVersion: 2,
      expectedRowLockVersion: 3,
    });

    // P2-3 + FE-P1-3: Clicking delete on parent row #10 (with children) MUST NOT delete immediately; opens ConfirmDangerDialog!
    act(() => {
      queryInRow<HTMLButtonElement>(10, 'button[aria-label="删除行"]')!.click();
    });
    expect(api.deleteDraftBomRow).not.toHaveBeenCalled();
    expect(container.querySelector('[data-cascade-delete-confirm="true"]')).toBeNull();
    const confirmDialog = document.querySelector<HTMLElement>('[data-slot="confirm-danger-dialog"]');
    expect(confirmDialog).toBeTruthy();
    expect(confirmDialog?.textContent).toContain('主控 PCBA 组件');
    expect(confirmDialog?.textContent).toContain('2');

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-slot="confirm-danger-action"]')!.click();
    });
    expect(api.deleteDraftBomRow).toHaveBeenCalledTimes(1);
    expect(api.deleteDraftBomRow).toHaveBeenCalledWith(1, 10, true, 2);

    // CSV modal dryRun + apply forwards expectedLockVersion
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-action="open-csv-import"]')!.click();
    });
    const modal = container.querySelector('[data-draft-ebom-modal="csv-import"]')!;
    act(() => {
      setNativeValue(
        modal.querySelector<HTMLTextAreaElement>('textarea[aria-label="CSV BOM 文本"]')!,
        'Item,SAP,Name,Qty\n0010,7003001136,主控 PCBA 组件,1',
      );
    });
    await act(async () => {
      modal.querySelector<HTMLButtonElement>('[data-csv-action="dry-run"]')!.click();
    });
    await act(async () => {
      modal.querySelector<HTMLButtonElement>('[data-csv-action="apply"]')!.click();
    });
    expect(api.importCsvToDraftBom).toHaveBeenCalledWith(
      expect.objectContaining({ draftBomId: 1, dryRun: false, expectedLockVersion: 2 }),
    );

    // Freeze baseline workflow
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-action="freeze-baseline"]')!.click();
    });
    act(() => {
      setNativeValue(
        container.querySelector<HTMLInputElement>('input[aria-label="冻结基线说明"]')!,
        'EVT-0.1 评审通过冻结',
      );
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-action="confirm-freeze"]')!.click();
    });
    expect(api.freezeDraftBom).toHaveBeenCalledWith(1, {
      note: 'EVT-0.1 评审通过冻结',
      expectedLockVersion: 2,
    });
  });

  it('discards stale detail responses when rapidly switching Draft BOM items (P2-3 race guard)', async () => {
    const f1 = makeFixtureBom('draft', 1, 'DBOM-2026-001', '整机 A');
    const f2 = makeFixtureBom('draft', 2, 'DBOM-2026-002', '整机 B');
    const f3 = makeFixtureBom('draft', 3, 'DBOM-2026-003', '整机 C');
    const list: DraftBomListResponse = {
      items: [f1.detail.bom, f2.detail.bom, f3.detail.bom],
      total: 3,
      summary: { total: 3, draft: 3, frozen: 0, promotedToSap: 0 },
    };

    let resolveB!: (v: DraftBomDetailResponse) => void;
    let resolveC!: (v: DraftBomDetailResponse) => void;
    const api = createMockApi(f1);
    api.getDraftBomDetail = vi.fn((id: number | string) => {
      if (id === 2) return new Promise<DraftBomDetailResponse>((r) => { resolveB = r; });
      if (id === 3) return new Promise<DraftBomDetailResponse>((r) => { resolveC = r; });
      return Promise.resolve(f1.detail);
    });

    act(() => {
      root.render(
        <DraftEbomEditorView api={api} initialList={list} initialDetail={f1.detail} />,
      );
    });

    // Rapidly click B then C
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-draft-bom-item="DBOM-2026-002"]')!.click();
    });
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-draft-bom-item="DBOM-2026-003"]')!.click();
    });

    // C finishes FIRST, then stale B finishes SECOND -> UI MUST stay on C!
    await act(async () => {
      resolveC(f3.detail);
    });
    await act(async () => {
      resolveB(f2.detail);
    });
    expect(container.querySelector('section')?.textContent).toContain('整机 C');
    expect(container.querySelector('section')?.textContent).not.toContain('整机 B');
  });

  it('renders read-only banner and disables mutations when draft BOM is frozen', () => {
    const fixture = makeFixtureBom('frozen');
    const api = createMockApi(fixture);

    act(() => {
      root.render(
        <DraftEbomEditorView
          api={api}
          initialList={fixture.list}
          initialDetail={fixture.detail}
        />,
      );
    });

    assertNoColoredBorderLeft(container);
    expect(container.querySelector('[data-frozen-banner="true"]')?.textContent).toContain(
      '冻结为只读基线快照',
    );
    expect(
      container.querySelector<HTMLButtonElement>('[data-action="add-root-row"]')?.disabled,
    ).toBe(true);
    expect(
      container.querySelector<HTMLButtonElement>('[data-action="freeze-baseline"]')?.disabled,
    ).toBe(true);
  });
});

describe('CbbTagActionModal (P1-3 canonical 优选标准件) & API Client (P2-1 reuseGrades)', () => {
  it('supports batch claiming/tagging with canonical 优选标准件 and exporting planning JSON catalog', async () => {
    const fixture = makeFixtureBom('draft');
    const api = createMockApi(fixture);
    const onTagged = vi.fn();
    const onExported = vi.fn();

    act(() => {
      root.render(
        <CbbTagActionModal
          open={true}
          api={api}
          items={[
            { sapCode: '7006000236', name: '64通道测量模组外壳', currentReuseGrade: '专用件' },
            { sapCode: '7003000337', name: '通用 FPGA 采集核心板', currentReuseGrade: '专用件' },
          ]}
          onClose={() => {}}
          onTagged={onTagged}
          onExported={onExported}
        />,
      );
    });

    assertNoColoredBorderLeft(container);

    const preferBtn = container.querySelector<HTMLButtonElement>(
      '[data-reuse-grade-option="优选标准件"]',
    )!;
    act(() => {
      preferBtn.click();
    });

    act(() => {
      setNativeValue(container.querySelector<HTMLInputElement>('input[aria-label="责任角色"]')!, '硬件架构师');
      setNativeValue(
        container.querySelector<HTMLTextAreaElement>('textarea[aria-label="CBB 复用备注"]')!,
        '跨品优选核心件',
      );
    });

    const form = container.querySelector<HTMLFormElement>('[data-form="cbb-tag-action"]')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(api.batchTagCbbMaterials).toHaveBeenCalledWith(
      expect.objectContaining({
        sapCodes: ['7006000236', '7003000337'],
        reuseGrade: '优选标准件',
        ownerName: '硬件架构师',
        cbbNote: '跨品优选核心件',
      }),
    );
    expect(onTagged).toHaveBeenCalledTimes(1);

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-action="export-cbb-json"]')!.click();
    });
    expect(api.exportCbbPlanningCatalog).toHaveBeenCalledTimes(1);
    expect(onExported).toHaveBeenCalledWith(
      expect.objectContaining({ schema: 'soundworkbench.planning.cbb_catalog.v1' }),
    );
  });

  it('forwards reuseGrades in exportCbbPlanningCatalog and unwraps NocoBase { data } (P2-1)', async () => {
    const mockNbClient = {
      request: vi.fn(async () => ({
        data: {
          data: {
            schema: 'soundworkbench.planning.cbb_catalog.v1',
            exportedAt: '2026-12-10T04:00:00.000Z',
            exportedBy: '硬件工程师',
            totalCount: 0,
            summary: { cbbReuseCount: 0, preferredCount: 0, dedicatedCount: 0 },
            cbbs: [],
          },
        },
      })),
    };
    const api = createDraftEbomApi(mockNbClient as any);
    await api.exportCbbPlanningCatalog({
      reuseGrades: ['CBB 复用', '优选标准件'],
      sapCodes: ['7006000236'],
    });
    expect(mockNbClient.request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'plmWorkbench:cbbExportCatalog',
        method: 'get',
        params: expect.objectContaining({
          reuseGrades: 'CBB 复用,优选标准件',
          sapCodes: '7006000236',
        }),
      }),
    );
  });
});

describe('FE-P0-2: DraftEbomEditorView switch race & cross-BOM write isolation', () => {
  it('blocks writes and hides BOM A editable controls during A->B slow load and A->B failed load, with zero writes to A', async () => {
    const bomA = makeFixtureBom('draft', 1, 'DBOM-2026-A', '整机 A');
    const bomB = makeFixtureBom('draft', 2, 'DBOM-2026-B', '整机 B');
    const combinedList: DraftBomListResponse = {
      items: [bomA.detail.bom, bomB.detail.bom],
      total: 2,
      summary: { total: 2, draft: 2, frozen: 0, promotedToSap: 0 },
    };

    let resolveB!: (val: DraftBomDetailResponse) => void;
    let rejectB!: (err: Error) => void;
    let bCalls = 0;

    const api = createMockApi({ list: combinedList, detail: bomA.detail });
    api.getDraftBomDetail = vi.fn(async (id: number) => {
      if (id === 1) return bomA.detail;
      bCalls += 1;
      if (bCalls === 1) {
        return await new Promise<DraftBomDetailResponse>((resolve) => {
          resolveB = resolve;
        });
      }
      return await new Promise<DraftBomDetailResponse>((_resolve, reject) => {
        rejectB = reject;
      });
    });

    await act(async () => {
      root.render(
        <DraftEbomEditorView api={api} initialList={combinedList} initialDetail={bomA.detail} />,
      );
    });

    // Open add-row bar on BOM A and type draft input
    const addBtnA = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('新增物料行'),
    )!;
    expect(addBtnA).toBeTruthy();
    await act(async () => {
      addBtnA.click();
    });
    const partInputA = container.querySelector<HTMLInputElement>('input[aria-label="新增物料名称"]')!;
    await act(async () => {
      setNativeValue(partInputA, '仅属于A的未提交物料');
    });

    // Switch A -> B (slow load): A's controls and add-row bar must disappear immediately!
    const itemB = container.querySelector<HTMLButtonElement>('[data-draft-bom-item="DBOM-2026-B"]')!;
    await act(async () => {
      itemB.click();
    });

    expect(container.querySelector('[data-draft-ebom-sync-state="loading"]')).toBeTruthy();
    expect(container.querySelector('[data-form="add-draft-row"]')).toBeNull();
    expect(container.textContent).not.toContain('主控 PCBA 组件');
    expect(api.createDraftBomRow).not.toHaveBeenCalled();

    // Resolve BOM B -> now synced to B, and A's add-row input did NOT leak into B
    await act(async () => {
      resolveB(bomB.detail);
      await Promise.resolve();
    });
    expect(container.querySelector('[data-draft-ebom-sync-state]')).toBeNull();
    expect(container.textContent).toContain('DBOM-2026-B');
    const addBtnB = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('新增物料行'),
    )!;
    await act(async () => {
      addBtnB.click();
    });
    const partInputB = container.querySelector<HTMLInputElement>('input[aria-label="新增物料名称"]')!;
    expect(partInputB.value).toBe('');

    // Switch B -> A -> B where 2nd B load FAILS: must show error state with retry, NEVER A's controls!
    const itemA = container.querySelector<HTMLButtonElement>('[data-draft-bom-item="DBOM-2026-A"]')!;
    await act(async () => {
      itemA.click();
      await Promise.resolve();
    });
    expect(container.textContent).toContain('DBOM-2026-A');

    await act(async () => {
      itemB.click();
    });
    await act(async () => {
      rejectB(new Error('BOM B network error'));
      await Promise.resolve();
    });

    expect(container.querySelector('[data-draft-ebom-sync-state="error"]')).toBeTruthy();
    expect(container.querySelector('[data-action="retry-draft-detail"]')).toBeTruthy();
    expect(container.textContent).not.toContain('新增物料行');
    expect(container.textContent).not.toContain('主控 PCBA 组件');
    expect(api.createDraftBomRow).not.toHaveBeenCalled();
    expect(api.updateDraftBomRow).not.toHaveBeenCalled();
    expect(api.deleteDraftBomRow).not.toHaveBeenCalled();
    expect(api.freezeDraftBom).not.toHaveBeenCalled();
  });

  it('handles rapid A -> B -> A switch without leaking B response and keeps form inputs open when create/add-row fails', async () => {
    const bomA = makeFixtureBom('draft', 1, 'DBOM-2026-A', '整机 A');
    const bomB = makeFixtureBom('draft', 2, 'DBOM-2026-B', '整机 B');
    const combinedList: DraftBomListResponse = {
      items: [bomA.detail.bom, bomB.detail.bom],
      total: 2,
      summary: { total: 2, draft: 2, frozen: 0, promotedToSap: 0 },
    };

    let resolveB!: (val: DraftBomDetailResponse) => void;
    let resolveA2!: (val: DraftBomDetailResponse) => void;

    const api = createMockApi({ list: combinedList, detail: bomA.detail });
    api.getDraftBomDetail = vi.fn(async (id: number) => {
      if (id === 2) {
        return await new Promise<DraftBomDetailResponse>((resolve) => {
          resolveB = resolve;
        });
      }
      return await new Promise<DraftBomDetailResponse>((resolve) => {
        resolveA2 = resolve;
      });
    });
    api.createDraftBom = vi.fn(async () => {
      throw new Error('创建草稿失败（模拟）');
    });
    api.createDraftBomRow = vi.fn(async () => {
      throw new Error('新增物料行失败（模拟）');
    });

    await act(async () => {
      root.render(
        <DraftEbomEditorView api={api} initialList={combinedList} initialDetail={bomA.detail} />,
      );
    });

    const itemA = container.querySelector<HTMLButtonElement>('[data-draft-bom-item="DBOM-2026-A"]')!;
    const itemB = container.querySelector<HTMLButtonElement>('[data-draft-bom-item="DBOM-2026-B"]')!;

    // Rapid A -> B -> A
    await act(async () => {
      itemB.click();
    });
    await act(async () => {
      itemA.click();
    });
    // Resolve stale B first, then A
    await act(async () => {
      resolveB(bomB.detail);
      await Promise.resolve();
    });
    expect(container.querySelector('[data-draft-ebom-sync-state="loading"]')).toBeTruthy();

    await act(async () => {
      resolveA2(bomA.detail);
      await Promise.resolve();
    });
    expect(container.textContent).toContain('DBOM-2026-A');

    // Failed createDraftBom must keep sidebar form open and preserve user input
    const toggleCreate = container.querySelector<HTMLButtonElement>('[data-action="toggle-create-bom"]')!;
    await act(async () => {
      toggleCreate.click();
    });
    const prodNameInput = container.querySelector<HTMLInputElement>('input[aria-label="整机名称"]')!;
    await act(async () => {
      setNativeValue(prodNameInput, '保留中的新建整机');
    });
    const createForm = container.querySelector<HTMLFormElement>('[data-form="create-draft-bom"]')!;
    await act(async () => {
      createForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(container.querySelector('[data-form="create-draft-bom"]')).toBeTruthy();
    expect(container.querySelector<HTMLInputElement>('input[aria-label="整机名称"]')!.value).toBe(
      '保留中的新建整机',
    );

    // Failed createDraftBomRow must keep add-row bar open and preserve user input
    const addBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('新增物料行'),
    )!;
    await act(async () => {
      addBtn.click();
    });
    const partNameInput = container.querySelector<HTMLInputElement>('input[aria-label="新增物料名称"]')!;
    await act(async () => {
      setNativeValue(partNameInput, '保留中的新物料');
    });
    const addRowForm = container.querySelector<HTMLFormElement>('[data-form="add-draft-row"]')!;
    await act(async () => {
      addRowForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(container.querySelector('[data-form="add-draft-row"]')).toBeTruthy();
    expect(container.querySelector<HTMLInputElement>('input[aria-label="新增物料名称"]')!.value).toBe(
      '保留中的新物料',
    );
  });

  it('FE-P1-1: preserves draft & focus on 409/422 failure and distinguishes saved-but-refresh-failed', async () => {
    const fixture = makeFixtureBom('draft');
    const api = createMockApi(fixture);
    api.createDraftBom = vi.fn().mockRejectedValueOnce(new Error('409 版本冲突'));
    api.createDraftBomRow = vi.fn().mockRejectedValueOnce(new Error('422 位号格式非法'));

    await act(async () => {
      root.render(
        <DraftEbomEditorView api={api} initialList={fixture.list} initialDetail={fixture.detail} />,
      );
    });

    // 1. Sidebar create BOM failure preserves draft and focus
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-action="toggle-create-bom"]')!.click();
    });
    const prodInput = container.querySelector<HTMLInputElement>('input[aria-label="整机名称"]')!;
    await act(async () => {
      setNativeValue(prodInput, '冲突草稿整机');
      prodInput.focus();
    });
    await act(async () => {
      container
        .querySelector<HTMLFormElement>('[data-form="create-draft-bom"]')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(container.querySelector('[data-form="create-draft-bom"]')).toBeTruthy();
    expect(prodInput.value).toBe('冲突草稿整机');
    expect(document.activeElement).toBe(prodInput);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('409 版本冲突');

    // 2. Add row failure preserves draft and focus
    const addBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('新增物料行'),
    )!;
    await act(async () => {
      addBtn.click();
    });
    const partInput = container.querySelector<HTMLInputElement>('input[aria-label="新增物料名称"]')!;
    await act(async () => {
      setNativeValue(partInput, '未清空的新增料件');
      partInput.focus();
    });
    await act(async () => {
      container
        .querySelector<HTMLFormElement>('[data-form="add-draft-row"]')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(container.querySelector('[data-form="add-draft-row"]')).toBeTruthy();
    expect(partInput.value).toBe('未清空的新增料件');
    expect(document.activeElement).toBe(partInput);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('422 位号格式非法');

    // 3. Write succeeds but refresh fails -> closes form and reports saved-but-refresh-failed
    (api.createDraftBomRow as any).mockResolvedValueOnce(fixture.detail.rows[0]);
    (api.getDraftBomDetail as any).mockRejectedValueOnce(new Error('刷新超时'));
    await act(async () => {
      container
        .querySelector<HTMLFormElement>('[data-form="add-draft-row"]')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(container.querySelector('[data-form="add-draft-row"]')).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('已写入，但刷新失败');
  });

  it('FE-P1-3: uses ConfirmDangerDialog for leaf & parent delete (cancel = 0 writes, confirm = 1 write with lockVersion)', async () => {
    const fixture = makeFixtureBom('draft');
    const api = createMockApi(fixture);

    await act(async () => {
      root.render(
        <DraftEbomEditorView api={api} initialList={fixture.list} initialDetail={fixture.detail} />,
      );
    });

    // Leaf row #11: click delete -> dialog opens -> cancel -> 0 writes
    const findDeleteBtn11 = () =>
      Array.from(container.querySelectorAll<HTMLElement>('[role="row"][row-id="11"]'))
        .map((r) => r.querySelector<HTMLButtonElement>('button[aria-label="删除行"]'))
        .find(Boolean);
    await waitFor(() => expect(findDeleteBtn11()).toBeTruthy(), { timeout: 5000 });
    await act(async () => {
      findDeleteBtn11()!.click();
    });
    expect(api.deleteDraftBomRow).not.toHaveBeenCalled();
    const leafDialog = document.querySelector<HTMLElement>('[data-slot="confirm-danger-dialog"]');
    expect(leafDialog).toBeTruthy();
    expect(leafDialog?.textContent).toContain('新选型 MEMS 传感器');
    expect(leafDialog?.textContent).toContain('1 项');

    const cancelBtn = Array.from(leafDialog!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('取消'),
    )!;
    await act(async () => {
      cancelBtn.click();
    });
    expect(api.deleteDraftBomRow).not.toHaveBeenCalled();
    expect(document.querySelector('[data-slot="confirm-danger-dialog"]')).toBeNull();

    // Leaf row #11: re-open and confirm -> 1 write with cascade=false & lockVersion=2
    await act(async () => {
      findDeleteBtn11()!.click();
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-slot="confirm-danger-action"]')!.click();
    });
    expect(api.deleteDraftBomRow).toHaveBeenCalledTimes(1);
    expect(api.deleteDraftBomRow).toHaveBeenCalledWith(1, 11, false, 2);
  });

  it('switches to stacked layout with collapsible sidebar on narrow viewports (<= 900px / 375px)', async () => {
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 375 });
    try {
      const fixture = makeFixtureBom('draft');
      const api = createMockApi(fixture);
      await act(async () => {
        root.render(
          <DraftEbomEditorView api={api} initialList={fixture.list} initialDetail={fixture.detail} />,
        );
      });

      const editor = container.querySelector<HTMLElement>('[data-draft-ebom-editor="true"]')!;
      expect(editor.getAttribute('data-layout')).toBe('stacked');
      expect(editor.style.gridTemplateColumns).toBe('minmax(0, 1fr)');

      const toggleBtn = container.querySelector<HTMLButtonElement>('[data-action="toggle-draft-sidebar"]')!;
      expect(toggleBtn).toBeTruthy();
      expect(container.querySelector('aside[aria-label="草稿列表"]')).toBeTruthy();

      await act(async () => {
        toggleBtn.click();
      });
      expect(container.querySelector('aside[aria-label="草稿列表"]')).toBeNull();
      expect(container.querySelector('section')?.textContent).toContain('DEMO5112 便携测试设备');
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        writable: true,
        value: originalWidth,
      });
    }
  });
});

describe('CollectionView Tree Mode Pilot: Row Instance ID Isolation, Auto-Expand Ancestors, Unified Empty/Loading/Error', () => {
  function makeDuplicateSapTree() {
    const base = {
      draftBomId: 1,
      tempPartCode: null,
      spec: '0402 1% 10kΩ',
      unit: 'PCS',
      refDesCount: 1,
      refDesWarning: null,
      category: '器件' as const,
      notes: '',
      lockVersion: 1,
      isNewPart: false,
      createdAt: '2026-12-10T01:00:00.000Z',
      updatedAt: '2026-12-10T01:00:00.000Z',
    };
    const childA = {
      ...base,
      id: 211,
      parentRowId: 201,
      sortOrder: 10,
      itemNo: '0011',
      sapCode: '7003009999',
      partName: '精密贴片电阻',
      qty: 2,
      refDes: 'R1,R2',
      depth: 1,
      children: [],
    };
    const childB = {
      ...base,
      id: 212,
      parentRowId: 202,
      sortOrder: 10,
      itemNo: '0021',
      sapCode: '7003009999',
      partName: '精密贴片电阻',
      qty: 6,
      refDes: 'R10-R15',
      depth: 1,
      children: [],
    };
    const parentA: DraftBomTreeNode = {
      ...base,
      id: 201,
      parentRowId: null,
      sortOrder: 10,
      itemNo: '0010',
      sapCode: '7003001136',
      partName: '采集通道模块',
      category: 'PCBA',
      qty: 1,
      refDes: '',
      refDesCount: 0,
      depth: 0,
      children: [childA],
    };
    const parentB: DraftBomTreeNode = {
      ...base,
      id: 202,
      parentRowId: null,
      sortOrder: 20,
      itemNo: '0020',
      sapCode: '7003001136',
      partName: '采集通道模块',
      category: 'PCBA',
      qty: 3,
      refDes: '',
      refDesCount: 0,
      depth: 0,
      children: [childB],
    };
    return { parentA, parentB, childA, childB, tree: [parentA, parentB] as DraftBomTreeNode[] };
  }

  it('isolates selection, expansion, inline edit, and delete confirmation by row instance id even when sap_code is duplicated', async () => {
    const { tree, childB } = makeDuplicateSapTree();
    const onStartEdit = vi.fn();
    const onDeleteRow = vi.fn();
    const baseProps = {
      nodes: tree,
      version: 'EVT-0.2',
      status: 'draft' as const,
      isFrozen: false,
      busy: false,
      canEdit: true,
      editingRowId: null as number | null,
      editQty: '',
      editRefDes: '',
      onStartEdit,
      onChangeEditQty: vi.fn(),
      onChangeEditRefDes: vi.fn(),
      onCommitEdit: vi.fn(),
      onCancelEdit: vi.fn(),
      onAddChild: vi.fn(),
      onMoveSibling: vi.fn(),
      onDeleteRow,
    };

    act(() => {
      root.render(<DraftEbomTreeTable {...baseProps} />);
    });

    await waitFor(
      () => expect(container.querySelector('[data-draft-row-id="211"]')).toBeTruthy(),
      { timeout: 5000 },
    );

    const getRow = (id: number) =>
      container.querySelector<HTMLElement>(`[role="row"][row-id="${id}"]`)!;
    const queryInRow = <T extends HTMLElement>(id: number, selector: string): T | null => {
      for (const row of Array.from(container.querySelectorAll<HTMLElement>(`[role="row"][row-id="${id}"]`))) {
        const hit = row.querySelector<T>(selector);
        if (hit) return hit;
      }
      return null;
    };

    // Selecting row 211 must NOT select row 212 even though both share sapCode 7003009999
    act(() => {
      getRow(211).click();
    });
    await waitFor(
      () => expect(getRow(211).className).toContain('sw-grid-row-active'),
      { timeout: 5000 },
    );
    expect(getRow(212).className).not.toContain('sw-grid-row-active');

    // Selecting row 212 transfers selection strictly to 212
    act(() => {
      getRow(212).click();
    });
    await waitFor(
      () => expect(getRow(212).className).toContain('sw-grid-row-active'),
      { timeout: 5000 },
    );
    expect(getRow(211).className).not.toContain('sw-grid-row-active');

    // Collapsing parent 201 (same sapCode as 202) only hides child 211; child 212 stays visible
    act(() => {
      queryInRow<HTMLButtonElement>(201, '[data-slot="grid-tree-toggle"]')!.click();
    });
    await waitFor(
      () => expect(container.querySelector('[data-draft-row-id="211"]')).toBeNull(),
      { timeout: 5000 },
    );
    expect(container.querySelector('[data-draft-row-id="212"]')).toBeTruthy();

    // Editing row 212 passes row 212 and only row 212 renders inline inputs
    act(() => {
      queryInRow<HTMLButtonElement>(212, '[data-action="edit-inline-row"]')!.click();
    });
    expect(onStartEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 212, itemNo: '0021' }));

    act(() => {
      root.render(<DraftEbomTreeTable {...baseProps} editingRowId={212} editQty="6" editRefDes="R10-R15" />);
    });
    await waitFor(
      () => expect(queryInRow(212, 'input[aria-label="编辑用量"]')).toBeTruthy(),
      { timeout: 5000 },
    );
    expect(queryInRow(202, 'input[aria-label="编辑用量"]')).toBeNull();

    // Deleting row 212 targets row 212 specifically via ConfirmDangerDialog
    act(() => {
      root.render(<DraftEbomTreeTable {...baseProps} />);
    });
    await waitFor(
      () => expect(queryInRow<HTMLButtonElement>(212, 'button[aria-label="删除行"]')).toBeTruthy(),
      { timeout: 5000 },
    );
    act(() => {
      queryInRow<HTMLButtonElement>(212, 'button[aria-label="删除行"]')!.click();
    });
    const dialog = document.querySelector<HTMLElement>('[data-slot="confirm-danger-dialog"]');
    expect(dialog?.textContent).toContain('0021');
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-slot="confirm-danger-action"]')!.click();
    });
    expect(onDeleteRow).toHaveBeenCalledTimes(1);
    expect(onDeleteRow).toHaveBeenCalledWith(expect.objectContaining({ id: childB.id, itemNo: '0021' }), false);
  });

  it('auto-expands collapsed ancestor paths on tree search and restores disclosure when cleared', async () => {
    const fixture = makeFixtureBom('draft');
    const api = createMockApi(fixture);
    act(() => {
      root.render(<DraftEbomEditorView api={api} initialList={fixture.list} initialDetail={fixture.detail} />);
    });

    await waitFor(
      () => expect(container.querySelector('[data-draft-row-id="10"]')).toBeTruthy(),
      { timeout: 5000 },
    );

    const visibleRowIds = () =>
      Array.from(container.querySelectorAll<HTMLElement>('[data-draft-row-id]'))
        .sort(
          (a, b) =>
            Number(a.closest<HTMLElement>('[row-index]')?.getAttribute('row-index') ?? 0) -
            Number(b.closest<HTMLElement>('[row-index]')?.getAttribute('row-index') ?? 0),
        )
        .map((el) => el.dataset.draftRowId);
    const search = container.querySelector<HTMLInputElement>('[aria-label="搜索草稿 EBOM 树表"]')!;

    // Collapse to level 1 first so child #11 is hidden
    act(() => {
      const btn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === '收至一级')!;
      btn.click();
    });
    await waitFor(() => expect(visibleRowIds()).toEqual(['10']), { timeout: 5000 });

    // Search for leaf child #11 -> ancestor #10 auto-expands to reveal #11
    act(() => setNativeValue(search, 'TMP-MIC-01'));
    await waitFor(() => expect(visibleRowIds()).toEqual(['10', '11']), { timeout: 5000 });
    expect(container.querySelector('[data-plm-bom-match="true"]')?.getAttribute('data-draft-row-id')).toBe('11');

    // Clear search -> restores previous level-1 collapsed state
    act(() => {
      container.querySelector<HTMLButtonElement>('button[aria-label="清空搜索"]')!.click();
    });
    await waitFor(() => expect(visibleRowIds()).toEqual(['10']), { timeout: 5000 });

    // Non-matching search shows unified empty state with clear button
    act(() => setNativeValue(search, 'NON_EXISTENT_PART_999'));
    await waitFor(
      () => expect(container.querySelector('[data-slot="record-collection-empty"]')?.textContent).toContain('没有匹配的记录'),
      { timeout: 5000 },
    );
  });

  it('normalizes empty, loading, and error states in CollectionView and blocks writes on loading/error', () => {
    const onRetry = vi.fn();
    const baseProps = {
      nodes: [],
      version: 'EVT-0.1',
      status: 'draft' as const,
      isFrozen: false,
      busy: false,
      canEdit: true,
      editingRowId: null,
      editQty: '',
      editRefDes: '',
      onStartEdit: vi.fn(),
      onChangeEditQty: vi.fn(),
      onChangeEditRefDes: vi.fn(),
      onCommitEdit: vi.fn(),
      onCancelEdit: vi.fn(),
      onAddChild: vi.fn(),
      onMoveSibling: vi.fn(),
      onDeleteRow: vi.fn(),
    };

    // Empty state
    act(() => {
      root.render(<DraftEbomTreeTable {...baseProps} />);
    });
    expect(container.querySelector('[data-slot="record-collection-empty"]')?.textContent).toContain(
      '当前草稿 BOM 尚无明细行',
    );

    // Loading state
    act(() => {
      root.render(<DraftEbomTreeTable {...baseProps} loading={true} />);
    });
    expect(container.querySelector('[data-slot="record-collection-loading"]')).toBeTruthy();

    // Error state with retry
    act(() => {
      root.render(<DraftEbomTreeTable {...baseProps} error="草稿明细请求超时" onRetry={onRetry} />);
    });
    const errorBox = container.querySelector<HTMLElement>('[data-slot="record-collection-error"]');
    expect(errorBox?.textContent).toContain('草稿明细请求超时');
    act(() => {
      errorBox?.querySelector('button')?.click();
    });
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('Draft EBOM & CBB Visual Red Line, Line Count (<600 .tsx / <1000 .ts) & Terminology Guardrails (P1-1)', () => {
  const pluginSrcRoot = path.resolve(__dirname, '../src');
  const dirs = [
    path.join(pluginSrcRoot, 'shared/draft-ebom'),
    path.join(pluginSrcRoot, 'server/draft-ebom'),
    path.join(pluginSrcRoot, 'client/draft-ebom'),
  ];

  function listFiles(dir: string): string[] {
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'))
      .map((f) => path.join(dir, f));
  }

  it('enforces zero antd, zero border-left stripes, zero forbidden terms, every .tsx < 600 lines, and every .ts < 1000 lines', () => {
    const forbiddenTerm = '\u95e8\u7981';

    for (const dir of dirs) {
      for (const file of listFiles(dir)) {
        const content = fs.readFileSync(file, 'utf8');
        const lineCount = content.split(/\r?\n/).length;
        expect(content, `${file} must not contain forbidden term`).not.toContain(forbiddenTerm);
        expect(content, `${file} must not import antd`).not.toMatch(/from\s+['"]antd['"]/);
        expect(content, `${file} must not use border-left stripe`).not.toMatch(
          /border(?:-left|Left)\s*[:=]/i,
        );
        if (file.endsWith('.tsx')) {
          expect(lineCount, `${file} must be < 600 lines (got ${lineCount})`).toBeLessThan(600);
        } else {
          expect(lineCount, `${file} must be < 1000 lines (got ${lineCount})`).toBeLessThan(1000);
        }
      }
    }
  });
});
