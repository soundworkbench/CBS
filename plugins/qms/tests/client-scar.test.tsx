// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { computeQmsCapabilities } from '../src/shared/roles';
import type { QmsScarRecord } from '../src/shared/types';
import { ScarPage } from '../src/client/pages/ScarPage';

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  if (typeof Element !== 'undefined') {
    if (!Element.prototype.hasPointerCapture) {
      Element.prototype.hasPointerCapture = () => false;
    }
    if (!Element.prototype.setPointerCapture) {
      Element.prototype.setPointerCapture = () => {};
    }
    if (!Element.prototype.releasePointerCapture) {
      Element.prototype.releasePointerCapture = () => {};
    }
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = () => {};
    }
  }
});

const SCAR_OVERDUE_1: QmsScarRecord = {
  id: 301,
  scarCode: 'SCAR-2026-0301',
  title: '来料密封圈硬度偏低',
  supplierName: '华东精密密封件厂',
  supplierCode: 'SUP-DEMO-01',
  sourceNcrId: 11,
  sourceNcrCode: 'NCR-2026-0011',
  partCode: 'MAT-EX-101',
  problemDescription: '实测邵氏硬度低于规格下限',
  dueAt: '2020-01-10T00:00:00.000Z',
  status: 'issued',
  containmentAction: '',
  rootCause: '',
  correctiveAction: '',
  preventiveAction: '',
  sqeReviewNote: '',
  rejectCount: 0,
  consecutivePassLots: 1,
  hasActiveReplyToken: true,
  tokenExpiresAt: '2026-12-30T00:00:00.000Z',
  cancelReason: '',
  createdByUserId: '4',
  createdByName: '王SQE',
  ownerUserId: '4',
  ownerName: '王SQE',
  rowVersion: 2,
  issuedAt: '2026-12-10T08:00:00.000Z',
  repliedAt: null,
  closedAt: null,
  createdAt: '2026-12-10T08:00:00.000Z',
  updatedAt: '2026-12-10T08:30:00.000Z',
};

const SCAR_VERIFYING_2: QmsScarRecord = {
  ...SCAR_OVERDUE_1,
  id: 302,
  scarCode: 'SCAR-2026-0302',
  title: '铝壳表面阳极氧化色差',
  supplierName: '南方表面处理有限公司',
  supplierCode: 'SUP-DEMO-02',
  sourceNcrId: null,
  sourceNcrCode: '',
  partCode: 'MAT-STD-202',
  dueAt: '2099-12-30T00:00:00.000Z',
  status: 'verifying',
  consecutivePassLots: 2,
  hasActiveReplyToken: false,
  tokenExpiresAt: null,
  rowVersion: 3,
};

afterEach(() => {
  cleanup();
  window.history.replaceState({}, '', '/');
  vi.restoreAllMocks();
});

describe('ScarPage CollectionView migration (Q08)', () => {
  it('initializes from URL overdue=1 deep-link and syncs filters/page on reset', async () => {
    window.history.replaceState({}, '', '/qms/scar?overdue=1&status=issued&page=2');
    const listScar = vi.fn(async () => ({
      items: [SCAR_OVERDUE_1],
      total: 120,
      page: 2,
      pageSize: 50,
    }));

    render(
      <ScarPage
        roleLabel="供应质量工程师"
        capabilities={computeQmsCapabilities(['qms_sqe'])}
        api={{ listScar }}
      />,
    );

    await waitFor(() => {
      expect(listScar).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'issued',
          overdueOnly: true,
          page: 2,
          pageSize: 50,
        }),
        expect.anything(),
      );
    });

    // Select a row before resetting filters
    fireEvent.click(screen.getByLabelText('选择SCAR-2026-0301'));
    await waitFor(() => {
      expect(screen.getByRole('region', { name: '批量操作' }).textContent).toContain('已勾选 1 条供应改善记录');
    });

    // Click reset -> clears status & overdue, resets page to 1, clears bulk selection & syncs URL
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: '重置' })));

    await waitFor(() => {
      expect(listScar).toHaveBeenLastCalledWith(
        expect.objectContaining({
          status: undefined,
          overdueOnly: undefined,
          page: 1,
          pageSize: 50,
        }),
        expect.anything(),
      );
    });
    expect(screen.queryByRole('region', { name: '批量操作' })).toBeNull();

    const synced = new URLSearchParams(window.location.search);
    expect(synced.get('status')).toBeNull();
    expect(synced.get('overdue')).toBeNull();
    expect(synced.get('page')).toBeNull();
  });

  it('supports 2 pinned single-value facets, pagination to page=2, and clears selection on page/facet change', async () => {
    window.history.replaceState({}, '', '/qms/scar');
    const listScar = vi.fn(async (params?: { page?: number; pageSize?: number }) => ({
      items: [SCAR_OVERDUE_1, SCAR_VERIFYING_2],
      total: 120,
      page: params?.page ?? 1,
      pageSize: params?.pageSize ?? 50,
    }));

    render(
      <ScarPage
        roleLabel="供应质量工程师"
        capabilities={computeQmsCapabilities(['qms_sqe'])}
        api={{ listScar }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('SCAR-2026-0301')).toBeTruthy();
    });

    // Select row -> BulkActionBar appears
    fireEvent.click(screen.getByLabelText('选择SCAR-2026-0301'));
    await waitFor(() => {
      expect(screen.getByRole('region', { name: '批量操作' }).textContent).toContain('已勾选 1 条供应改善记录');
    });

    // Navigate to page 2 -> updates URL & clears bulk selection
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    await waitFor(() => {
      expect(listScar).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2, pageSize: 50 }),
        expect.anything(),
      );
      expect(new URLSearchParams(window.location.search).get('page')).toBe('2');
    });
    expect(screen.queryByRole('region', { name: '批量操作' })).toBeNull();

    // Select a row on page 2, then apply status facet -> resets to page 1 & clears bulk selection
    fireEvent.click(screen.getByLabelText('选择SCAR-2026-0302'));
    await waitFor(() => {
      expect(screen.getByRole('region', { name: '批量操作' }).textContent).toContain('已勾选 1 条供应改善记录');
    });

    fireEvent.click(document.querySelector('[data-filter="status"]') as HTMLElement);
    fireEvent.click(await waitFor(() => screen.getByRole('option', { name: '效果验证中' })));
    await waitFor(() => {
      expect(listScar).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'verifying', page: 1 }),
        expect.anything(),
      );
      expect(new URLSearchParams(window.location.search).get('status')).toBe('verifying');
      expect(new URLSearchParams(window.location.search).get('page')).toBeNull();
    });
    expect(screen.queryByRole('region', { name: '批量操作' })).toBeNull();

    // Apply overdue pinned facet -> syncs overdue=1 to URL
    fireEvent.click(document.querySelector('[data-filter="overdue"]') as HTMLElement);
    fireEvent.click(await waitFor(() => screen.getByRole('option', { name: '仅看已超期' })));
    await waitFor(() => {
      expect(listScar).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'verifying', overdueOnly: true, page: 1 }),
        expect.anything(),
      );
      expect(new URLSearchParams(window.location.search).get('overdue')).toBe('1');
    });
  });

  it('opens drawer from primary scarCode, aligns consecutivePassLots right with zero nested buttons, and returns from full detail to page=2', async () => {
    window.history.replaceState({}, '', '/qms/scar?page=2');
    const listScar = vi.fn(async () => ({
      items: [SCAR_OVERDUE_1, SCAR_VERIFYING_2],
      total: 120,
      page: 2,
      pageSize: 50,
    }));
    const getScar = vi.fn(async (id: number) => ({
      item: id === SCAR_OVERDUE_1.id ? SCAR_OVERDUE_1 : SCAR_VERIFYING_2,
      sourceNcr: null,
    }));

    const { container } = render(
      <ScarPage
        roleLabel="供应质量工程师"
        capabilities={computeQmsCapabilities(['qms_sqe'])}
        api={{ listScar, getScar }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('SCAR-2026-0301')).toBeTruthy();
    });

    // Zero nested <button> or <a> inside <button> in table
    const table = container.querySelector('table');
    expect(table).not.toBeNull();
    expect(table?.querySelectorAll('button button').length).toBe(0);
    expect(table?.querySelectorAll('button a').length).toBe(0);

    // Primary scarCode keeps whitespace-nowrap; consecutivePassLots is right-aligned with tabular-nums
    const scarCodeEl = screen.getByText('SCAR-2026-0301');
    expect(scarCodeEl.className).toContain('whitespace-nowrap');
    const lotsHeaderTh = screen.getByText('连续合格批次').closest('th');
    expect(lotsHeaderTh?.getAttribute('align')).toBe('right');
    const lotsCell = screen.getByText('1 / 3');
    expect(lotsCell.className).toContain('tabular-nums');
    expect(lotsCell.closest('td')?.getAttribute('align')).toBe('right');

    // Clicking primary scarCode button opens DetailDrawer
    const primaryBtn = scarCodeEl.closest('button') as HTMLButtonElement;
    expect(primaryBtn).not.toBeNull();
    fireEvent.click(primaryBtn);
    await waitFor(() => {
      expect(screen.getByTestId('qms-scar-reply-panel')).toBeTruthy();
    });

    // Close drawer, enter full detail via non-primary column link, then return to page=2 ledger
    fireEvent.click(screen.getByLabelText('关闭'));
    fireEvent.click(screen.getByRole('link', { name: '完整详情 SCAR-2026-0301' }));
    await waitFor(() => {
      expect(screen.getByTestId('qms-scar-full-detail')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /返回供应改善台账/ }));
    await waitFor(() => {
      expect(screen.getByText('SCAR-2026-0301')).toBeTruthy();
    });
    expect(new URLSearchParams(window.location.search).get('page')).toBe('2');
  });
});
