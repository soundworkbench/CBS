// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { computeQmsCapabilities } from '../src/shared/roles';
import type { QmsNcrRecord } from '../src/shared/types';
import { NcrPage } from '../src/client/pages/NcrPage';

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

const NCR_EX_1: QmsNcrRecord = {
  id: 101,
  ncrCode: 'NCR-2026-0101',
  title: '隔爆接合面平面度超差',
  sourceStage: 'iqc',
  partCode: 'MAT-EX-101',
  partName: '防爆隔爆外壳',
  whereUsedSummary: '矿用声光信号主机 EX-200',
  lotNo: 'LOT-2026-A1',
  defectQty: 14,
  isExplosionProof: true,
  quarantineLocation: '防爆隔离区 A-01',
  description: '来料抽检平面度超出图样公差',
  status: 'mrb_review',
  linkedCapaId: null,
  linkedCapaCode: null,
  voidReason: '',
  ownerUserId: '1',
  ownerName: '张工',
  rowVersion: 2,
  createdAt: '2026-12-10T08:00:00.000Z',
  updatedAt: '2026-12-10T08:30:00.000Z',
};

const NCR_STD_2: QmsNcrRecord = {
  id: 102,
  ncrCode: 'NCR-2026-0102',
  title: '出厂铭牌丝印偏移',
  sourceStage: 'oqc',
  partCode: 'MAT-STD-202',
  partName: '铝合金铭牌',
  whereUsedSummary: '工业扬声器 S-10',
  lotNo: 'LOT-2026-B2',
  defectQty: 6,
  isExplosionProof: false,
  quarantineLocation: '一般隔离区 B-03',
  description: '铭牌编号偏移 1.2mm',
  status: 'containment',
  linkedCapaId: null,
  linkedCapaCode: null,
  voidReason: '',
  ownerUserId: '2',
  ownerName: '李工',
  rowVersion: 1,
  createdAt: '2026-12-11T09:00:00.000Z',
  updatedAt: '2026-12-11T09:15:00.000Z',
};

afterEach(() => {
  cleanup();
  window.history.replaceState({}, '', '/');
  vi.restoreAllMocks();
});

describe('NcrPage CollectionView migration (Q06)', () => {
  it('initializes from URL exProof alias & syncs filters/search/page to URL', async () => {
    window.history.replaceState({}, '', '/qms/ncr?exProof=1&status=mrb_review&sourceStage=iqc&page=2');
    const listNcr = vi.fn(async () => ({ items: [NCR_EX_1], total: 120, page: 2, pageSize: 50 }));

    render(
      <NcrPage
        roleLabel="质量管理员"
        capabilities={computeQmsCapabilities(['qms_admin'])}
        api={{ listNcr }}
      />,
    );

    await waitFor(() => {
      expect(listNcr).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'mrb_review',
          sourceStage: 'iqc',
          explosionProofOnly: true,
          page: 2,
          pageSize: 50,
        }),
        expect.anything(),
      );
    });

    // Click reset button -> clears all 3 facets & resets page to 1 & syncs URL
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: '重置' })));

    await waitFor(() => {
      expect(listNcr).toHaveBeenLastCalledWith(
        expect.objectContaining({
          status: undefined,
          sourceStage: undefined,
          explosionProofOnly: undefined,
          page: 1,
          pageSize: 50,
        }),
        expect.anything(),
      );
    });

    const synced = new URLSearchParams(window.location.search);
    expect(synced.get('status')).toBeNull();
    expect(synced.get('sourceStage')).toBeNull();
    expect(synced.get('explosionProof')).toBeNull();
    expect(synced.get('exProof')).toBeNull();
    expect(synced.get('page')).toBeNull();
  });

  it('supports 3 pinned single-value facets, pagination to page 2, and resets to page 1 on facet change', async () => {
    window.history.replaceState({}, '', '/qms/ncr');
    const listNcr = vi.fn(async (params?: { page?: number; pageSize?: number }) => ({
      items: [NCR_EX_1, NCR_STD_2],
      total: 120,
      page: params?.page ?? 1,
      pageSize: params?.pageSize ?? 50,
    }));

    render(
      <NcrPage
        roleLabel="质量工程师"
        capabilities={computeQmsCapabilities(['qms_qe'])}
        api={{ listNcr }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('NCR-2026-0101')).toBeTruthy();
    });

    // Navigate to page 2
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    await waitFor(() => {
      expect(listNcr).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2, pageSize: 50 }),
        expect.anything(),
      );
      expect(new URLSearchParams(window.location.search).get('page')).toBe('2');
    });

    // 1) Status pinned facet -> resets page back to 1
    fireEvent.click(document.querySelector('[data-filter="status"]') as HTMLElement);
    fireEvent.click(await waitFor(() => screen.getByRole('option', { name: '隔离围堵' })));
    await waitFor(() => {
      expect(listNcr).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'containment', page: 1 }),
        expect.anything(),
      );
      expect(new URLSearchParams(window.location.search).get('status')).toBe('containment');
      expect(new URLSearchParams(window.location.search).get('page')).toBeNull();
    });

    // 2) Source stage pinned facet
    fireEvent.click(document.querySelector('[data-filter="sourceStage"]') as HTMLElement);
    fireEvent.click(await waitFor(() => screen.getByRole('option', { name: /来料检验/ })));
    await waitFor(() => {
      expect(listNcr).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'containment', sourceStage: 'iqc', page: 1 }),
        expect.anything(),
      );
      expect(new URLSearchParams(window.location.search).get('sourceStage')).toBe('iqc');
    });

    // 3) Explosion-proof pinned facet
    fireEvent.click(document.querySelector('[data-filter="explosionProof"]') as HTMLElement);
    fireEvent.click(await waitFor(() => screen.getByRole('option', { name: '仅防爆件' })));
    await waitFor(() => {
      expect(listNcr).toHaveBeenLastCalledWith(
        expect.objectContaining({
          status: 'containment',
          sourceStage: 'iqc',
          explosionProofOnly: true,
          page: 1,
        }),
        expect.anything(),
      );
      expect(new URLSearchParams(window.location.search).get('explosionProof')).toBe('1');
    });
  });

  it('opens MRB drawer from primary ncrCode, enters full detail without nested buttons, and returns to original page', async () => {
    window.history.replaceState({}, '', '/qms/ncr?page=2');
    const listNcr = vi.fn(async () => ({
      items: [NCR_EX_1, NCR_STD_2],
      total: 120,
      page: 2,
      pageSize: 50,
    }));
    const getNcr = vi.fn(async (id: number) => ({
      item: id === NCR_EX_1.id ? NCR_EX_1 : NCR_STD_2,
      reviews: [],
      linkedCapa: null,
    }));

    const { container } = render(
      <NcrPage
        roleLabel="质量管理员"
        capabilities={computeQmsCapabilities(['qms_admin'])}
        api={{ listNcr, getNcr }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('NCR-2026-0101')).toBeTruthy();
    });

    // Zero nested <button> elements inside the table
    const table = container.querySelector('table');
    expect(table).not.toBeNull();
    expect(table?.querySelectorAll('button button').length).toBe(0);
    expect(table?.querySelectorAll('button a').length).toBe(0);

    // Numeric column alignment & tabular-nums, plus StatusPill and ex-proof badge
    const qtyCell = screen.getByText('14');
    expect(qtyCell.className).toContain('tabular-nums');
    expect(qtyCell.closest('td')?.getAttribute('align')).toBe('right');
    expect(screen.getByText('防爆件')).toBeTruthy();
    expect(screen.getByText('MRB 评审中')).toBeTruthy();

    // Clicking primary ncrCode button opens MRB drawer
    const primaryBtn = screen.getByText('NCR-2026-0101').closest('button') as HTMLButtonElement;
    expect(primaryBtn).not.toBeNull();
    fireEvent.click(primaryBtn);
    await waitFor(() => {
      expect(screen.getByTestId('qms-mrb-panel')).toBeTruthy();
    });

    // Close drawer, select row via native CollectionView checkbox -> BulkActionBar appears
    fireEvent.click(screen.getByLabelText('关闭'));
    fireEvent.click(screen.getByLabelText('选择NCR-2026-0101'));
    await waitFor(() => {
      const bulkRegion = screen.getByRole('region', { name: '批量操作' });
      expect(bulkRegion.textContent).toContain('已勾选 1 条不合格品记录');
    });

    // Enter full detail via non-primary column link, then return to original page=2 ledger position
    fireEvent.click(screen.getByRole('link', { name: '完整详情 NCR-2026-0101' }));
    await waitFor(() => {
      expect(screen.getByTestId('qms-ncr-full-detail')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /返回不合格品台账/ }));
    await waitFor(() => {
      expect(screen.getByText('NCR-2026-0101')).toBeTruthy();
    });
    expect(new URLSearchParams(window.location.search).get('page')).toBe('2');
  });
});
