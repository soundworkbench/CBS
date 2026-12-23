// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { computeQmsCapabilities } from '../src/shared/roles';
import type { QmsCapaRecord } from '../src/shared/types';
import { CapaPage } from '../src/client/pages/CapaPage';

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

const CAPA_8D_1: QmsCapaRecord = {
  id: 201,
  capaCode: 'CAPA-2026-0201',
  title: '隔爆面加工工装定位漂移整改',
  mode: 'standard_8d',
  currentStage: 5,
  sourceNcrId: 101,
  sourceNcrCode: 'NCR-2026-0101',
  partCode: 'MAT-EX-101',
  lotNo: 'LOT-2026-A1',
  occurrenceCause: '夹具定位销磨损导致端面受力偏斜',
  escapeCause: '首件全检未覆盖密封槽粗糙度复测',
  permanentActions: '更换硬质合金定位销并增加首件轮廓仪必检项',
  effectivenessNote: '',
  requiresEcn: true,
  linkedEcnCode: 'ECN-2026-0088',
  linkedEcnStatus: 'reviewing',
  status: 'in_progress',
  ownerUserId: '101',
  ownerName: '质量工程师',
  rowVersion: 2,
  closedAt: null,
  createdAt: '2026-12-10T08:00:00.000Z',
  updatedAt: '2026-12-10T08:30:00.000Z',
};

const CAPA_LIGHT_2: QmsCapaRecord = {
  id: 202,
  capaCode: 'CAPA-2026-0202',
  title: '出厂铭牌丝印定位工装轻度改善',
  mode: 'light_capa',
  currentStage: 3,
  sourceNcrId: null,
  sourceNcrCode: '',
  partCode: 'MAT-STD-202',
  lotNo: 'LOT-2026-B2',
  occurrenceCause: '丝印限位块松动',
  escapeCause: '抽检频次偏低',
  permanentActions: '增加防松垫片与首件核对',
  effectivenessNote: '',
  requiresEcn: false,
  linkedEcnCode: '',
  linkedEcnStatus: 'none',
  status: 'verifying',
  ownerUserId: '102',
  ownerName: '李工',
  rowVersion: 1,
  closedAt: null,
  createdAt: '2026-12-11T09:00:00.000Z',
  updatedAt: '2026-12-11T09:15:00.000Z',
};

afterEach(() => {
  cleanup();
  window.history.replaceState({}, '', '/');
  vi.restoreAllMocks();
});

describe('CapaPage CollectionView migration (Q07)', () => {
  it('initializes from URL pendingEcn=1 deep link & syncs reset back to page 1 and URL', async () => {
    window.history.replaceState({}, '', '/qms/capa?pendingEcn=1&status=in_progress&mode=standard_8d&page=2');
    const listCapa = vi.fn(async () => ({ items: [CAPA_8D_1], total: 120, page: 2, pageSize: 50 }));

    render(
      <CapaPage
        roleLabel="质量工程师"
        capabilities={computeQmsCapabilities(['qms_qe'])}
        api={{ listCapa }}
      />,
    );

    await waitFor(() => {
      expect(listCapa).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'in_progress',
          mode: 'standard_8d',
          pendingEcnOnly: true,
          page: 2,
          pageSize: 50,
        }),
        expect.anything(),
      );
    });

    // Click reset button -> clears all 3 facets & resets page to 1 & syncs URL
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: '重置' })));

    await waitFor(() => {
      expect(listCapa).toHaveBeenLastCalledWith(
        expect.objectContaining({
          status: undefined,
          mode: undefined,
          pendingEcnOnly: undefined,
          page: 1,
          pageSize: 50,
        }),
        expect.anything(),
      );
    });

    const synced = new URLSearchParams(window.location.search);
    expect(synced.get('status')).toBeNull();
    expect(synced.get('mode')).toBeNull();
    expect(synced.get('pendingEcn')).toBeNull();
    expect(synced.get('page')).toBeNull();
  });

  it('supports 3 pinned single-value facets, pagination to page 2, and resets to page 1 on facet change', async () => {
    window.history.replaceState({}, '', '/qms/capa');
    const listCapa = vi.fn(async (params?: { page?: number; pageSize?: number }) => ({
      items: [CAPA_8D_1, CAPA_LIGHT_2],
      total: 120,
      page: params?.page ?? 1,
      pageSize: params?.pageSize ?? 50,
    }));

    render(
      <CapaPage
        roleLabel="质量工程师"
        capabilities={computeQmsCapabilities(['qms_qe'])}
        api={{ listCapa }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('CAPA-2026-0201')).toBeTruthy();
    });

    // Navigate to page 2
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    await waitFor(() => {
      expect(listCapa).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2, pageSize: 50 }),
        expect.anything(),
      );
      expect(new URLSearchParams(window.location.search).get('page')).toBe('2');
    });

    // 1) Status pinned facet -> resets page back to 1
    fireEvent.click(document.querySelector('[data-filter="status"]') as HTMLElement);
    fireEvent.click(await waitFor(() => screen.getByRole('option', { name: '效果验证中' })));
    await waitFor(() => {
      expect(listCapa).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'verifying', page: 1 }),
        expect.anything(),
      );
      expect(new URLSearchParams(window.location.search).get('status')).toBe('verifying');
      expect(new URLSearchParams(window.location.search).get('page')).toBeNull();
    });

    // 2) Mode pinned facet
    fireEvent.click(document.querySelector('[data-filter="mode"]') as HTMLElement);
    fireEvent.click(await waitFor(() => screen.getByRole('option', { name: '标准 8D' })));
    await waitFor(() => {
      expect(listCapa).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'verifying', mode: 'standard_8d', page: 1 }),
        expect.anything(),
      );
      expect(new URLSearchParams(window.location.search).get('mode')).toBe('standard_8d');
    });

    // 3) Pending ECN pinned facet
    fireEvent.click(document.querySelector('[data-filter="pendingEcn"]') as HTMLElement);
    fireEvent.click(await waitFor(() => screen.getByRole('option', { name: '仅看待 ECN 解锁' })));
    await waitFor(() => {
      expect(listCapa).toHaveBeenLastCalledWith(
        expect.objectContaining({
          status: 'verifying',
          mode: 'standard_8d',
          pendingEcnOnly: true,
          page: 1,
        }),
        expect.anything(),
      );
      expect(new URLSearchParams(window.location.search).get('pendingEcn')).toBe('1');
    });
  });

  it('opens drawer from primary capaCode, enters full detail without nested buttons, and returns to original filter/page', async () => {
    window.history.replaceState({}, '', '/qms/capa?pendingEcn=1&page=2');
    const listCapa = vi.fn(async () => ({
      items: [CAPA_8D_1, CAPA_LIGHT_2],
      total: 120,
      page: 2,
      pageSize: 50,
    }));
    const getCapa = vi.fn(async (id: number) => ({
      item: id === CAPA_8D_1.id ? CAPA_8D_1 : CAPA_LIGHT_2,
      sourceNcr: null,
    }));

    const { container } = render(
      <CapaPage
        roleLabel="质量工程师"
        capabilities={computeQmsCapabilities(['qms_qe'])}
        api={{ listCapa, getCapa }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('CAPA-2026-0201')).toBeTruthy();
    });

    // Zero nested <button> or <a> inside <button> in table
    const table = container.querySelector('table');
    expect(table).not.toBeNull();
    expect(table?.querySelectorAll('button button').length).toBe(0);
    expect(table?.querySelectorAll('button a').length).toBe(0);

    // Clicking primary capaCode button opens right-side DetailDrawer with 8D progress
    const primaryBtn = screen.getByText('CAPA-2026-0201').closest('button') as HTMLButtonElement;
    expect(primaryBtn).not.toBeNull();
    fireEvent.click(primaryBtn);
    await waitFor(() => {
      expect(screen.getByTestId('qms-8d-progress')).toBeTruthy();
      expect(screen.getByTestId('qms-ecn-gate-banner')).toBeTruthy();
    });

    // Close drawer, enter full detail via non-primary column link, then return to original filter & page=2
    fireEvent.click(screen.getByLabelText('关闭'));
    fireEvent.click(screen.getByRole('link', { name: '完整详情 CAPA-2026-0201' }));
    await waitFor(() => {
      expect(screen.getByTestId('qms-capa-full-detail')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /返回纠正预防台账/ }));
    await waitFor(() => {
      expect(screen.getByText('CAPA-2026-0201')).toBeTruthy();
    });
    const synced = new URLSearchParams(window.location.search);
    expect(synced.get('pendingEcn')).toBe('1');
    expect(synced.get('page')).toBe('2');
  });

  it('displays error state on list failure and recovers when clicking retry', async () => {
    let attempt = 0;
    const listCapa = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) {
        throw new Error('网络超时，CAPA 台账拉取失败');
      }
      return { items: [CAPA_8D_1], total: 1, page: 1, pageSize: 50 };
    });

    render(
      <CapaPage
        roleLabel="质量工程师"
        capabilities={computeQmsCapabilities(['qms_qe'])}
        api={{ listCapa }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('网络超时，CAPA 台账拉取失败')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /重试|重新加载/ }));

    await waitFor(() => {
      expect(screen.getByText('CAPA-2026-0201')).toBeTruthy();
    });
    expect(listCapa).toHaveBeenCalledTimes(2);
  });
});
