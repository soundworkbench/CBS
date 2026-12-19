// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { computeQmsCapabilities } from '../src/shared/roles';
import type { QmsCapaRecord, QmsDashboardSummary, QmsNcrRecord } from '../src/shared/types';
import { DashboardPage } from '../src/client/pages/DashboardPage';
import { NcrPage } from '../src/client/pages/NcrPage';
import { CapaPage } from '../src/client/pages/CapaPage';
import { ScarPage } from '../src/client/pages/ScarPage';
import { TrainingPage } from '../src/client/pages/TrainingPage';
import {
  QMS_BLUEPRINT_IFRAME_SANDBOX,
  SystemBlueprintPage,
} from '../src/client/pages/SystemBlueprintPage';
import { QmsClientApiError } from '../src/client/api';

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

const SAMPLE_NCR_1: QmsNcrRecord = {
  id: 11,
  ncrCode: 'NCR-2026-0011',
  title: '隔爆外壳端面划伤',
  sourceStage: 'iqc',
  partCode: 'MAT-EX-101',
  partName: '防爆壳体组件',
  whereUsedSummary: '整机装配件 A-Series',
  lotNo: 'LOT-202604-01',
  defectQty: 6,
  isExplosionProof: true,
  quarantineLocation: '隔离区 A-01',
  description: '端面密封槽检测到 0.3mm 划痕',
  status: 'mrb_review',
  linkedCapaId: null,
  linkedCapaCode: null,
  ownerUserId: '101',
  ownerName: '质量工程师',
  voidReason: '',
  createdAt: '2026-04-01T08:00:00.000Z',
  updatedAt: '2026-04-01T08:00:00.000Z',
};

const SAMPLE_NCR_2: QmsNcrRecord = {
  ...SAMPLE_NCR_1,
  id: 12,
  ncrCode: 'NCR-2026-0012',
  title: '包装标签印刷偏位',
  partCode: 'MAT-PKG-202',
  partName: '中性外箱标签',
  defectQty: 2,
  isExplosionProof: false,
  status: 'open',
};

const SAMPLE_CAPA_1: QmsCapaRecord = {
  id: 21,
  capaCode: 'CAPA-2026-0021',
  title: '隔爆面加工工装定位漂移整改',
  mode: 'standard_8d',
  currentStage: 5,
  sourceNcrId: 11,
  sourceNcrCode: 'NCR-2026-0011',
  partCode: 'MAT-EX-101',
  lotNo: 'LOT-202604-01',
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
  closedAt: null,
  createdAt: '2026-04-02T08:00:00.000Z',
  updatedAt: '2026-04-02T08:00:00.000Z',
};

describe('QMS client pages (Phase 2A Dashboard/NCR/CAPA + Blueprint + Phase 1 remaining skeletons)', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders SystemBlueprintPage iframe with strict sandbox (zero allow-same-origin)', async () => {
    render(
      <SystemBlueprintPage
        fetcher={async () => ({ html: '<main><h1>质量工作台系统蓝图</h1></main>' })}
      />,
    );

    const frame = await waitFor(() => screen.getByTitle('质量工作台系统蓝图'));
    const sandbox = frame.getAttribute('sandbox') ?? '';
    expect(sandbox).toBe(QMS_BLUEPRINT_IFRAME_SANDBOX);
    expect(sandbox).toContain('allow-scripts');
    expect(sandbox).toContain('allow-popups');
    expect(sandbox).toContain('allow-popups-to-escape-sandbox');
    expect(sandbox).not.toContain('allow-same-origin');
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
  });

  it('shows forbidden state when blueprint API returns 401/403', async () => {
    render(
      <SystemBlueprintPage
        fetcher={async () => {
          throw new QmsClientApiError(401, 'UNAUTHENTICATED', '请先登录后再访问质量工作台');
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('请先登录');
    });
  });

  it('renders remaining Phase 1 skeleton pages (SCAR & Training) with Chinese role labels', () => {
    const cases = [
      { Component: ScarPage, title: '供应改善' },
      { Component: TrainingPage, title: '培训签收' },
    ];

    for (const { Component, title } of cases) {
      const { container } = render(<Component roleLabel="质量工程师" />);
      expect(container.querySelector('[data-slot="workbench-page"]')).not.toBeNull();
      expect(container.querySelector('[data-slot="data-card"]')).not.toBeNull();
      expect(screen.getByRole('heading', { name: title })).toBeTruthy();
      expect(container.textContent).toContain('质量工程师');
      expect(container.textContent).not.toContain('qms_qe');
      cleanup();
    }
  });

  it('renders DashboardPage with real-time KPI cards, high-priority alerts, and ECN gate pulses', async () => {
    const summary: QmsDashboardSummary = {
      openNcrCount: 3,
      explosionProofRedCount: 1,
      openCapaCount: 2,
      pendingEcnCapaCount: 1,
      totalNcrCount: 8,
      totalCapaCount: 4,
      highPriorityAlerts: [
        {
          id: 'ncr:11',
          entityType: 'ncr',
          entityId: 11,
          code: 'NCR-2026-0011',
          title: '隔爆外壳端面划伤',
          partCode: 'MAT-EX-101',
          severity: 'danger',
          reason: '防爆安全件在途异常（不良 6 件），禁止普通特采',
          path: '/qms/ncr?detail=11',
        },
      ],
      ecnGatePulses: [
        {
          capaId: 21,
          capaCode: 'CAPA-2026-0021',
          title: '隔爆面加工工装定位漂移整改',
          linkedEcnCode: 'ECN-2026-0088',
          linkedEcnStatus: 'reviewing',
          status: 'in_progress',
        },
      ],
    };
    const onNavigate = vi.fn();

    const { container } = render(
      <DashboardPage
        roleLabel="质量经理"
        summaryFetcher={async () => summary}
        onNavigate={onNavigate}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('qms-dashboard-alerts')).toBeTruthy();
    });
    expect(container.textContent).toContain('NCR-2026-0011');
    expect(container.textContent).toContain('CAPA-2026-0021');
    expect(container.textContent).toContain('ECN-2026-0088');
    expect(container.textContent).toContain('质量经理');
    expect(container.textContent).not.toContain('qms_qa_mgr');

    fireEvent.click(screen.getByText('NCR-2026-0011'));
    expect(onNavigate).toHaveBeenCalledWith('/qms/ncr?detail=11');
  });

  it('supports NcrPage dual-track (row click -> DetailDrawer with ArrowDown switch, EntityLink -> full detail) and BatchActionBar', async () => {
    const adminCaps = computeQmsCapabilities(['qms_admin']);
    render(
      <NcrPage
        roleLabel="质量管理员"
        capabilities={adminCaps}
        api={{
          listNcr: async () => ({ items: [SAMPLE_NCR_1, SAMPLE_NCR_2], total: 2 }),
          getNcr: async (id) => ({
            item: id === 11 ? SAMPLE_NCR_1 : SAMPLE_NCR_2,
            reviews: [],
            linkedCapa: null,
          }),
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('隔爆外壳端面划伤')).toBeTruthy();
    });

    // Click non-link area of row 1 -> opens right-side DetailDrawer
    fireEvent.click(screen.getByText('隔爆外壳端面划伤'));
    await waitFor(() => {
      expect(screen.getByTestId('qms-ex-warning')).toBeTruthy();
    });

    // ArrowDown switches drawer to row 2
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    await waitFor(() => {
      expect(document.querySelector('[data-slot="detail-drawer-code"]')?.textContent).toBe('NCR-2026-0012');
    });

    // Close drawer, then test BatchActionBar via checkbox selection
    fireEvent.click(screen.getByLabelText('关闭'));
    fireEvent.click(screen.getByLabelText('选择 NCR-2026-0011'));
    await waitFor(() => {
      expect(screen.getByRole('region', { name: '批量操作' })).toBeTruthy();
    });

    // Click EntityLink on ncrCode -> enters full-screen detail view
    fireEvent.click(screen.getByText('NCR-2026-0011'));
    await waitFor(() => {
      expect(screen.getByTestId('qms-ncr-full-detail')).toBeTruthy();
    });
    expect(screen.getByRole('button', { name: /作废单据/ })).toBeTruthy();
  });

  it('gracefully hides unauthorized actions for qms_viewer and hides void button for qms_qe without leaking role codes', async () => {
    const viewerCaps = computeQmsCapabilities(['qms_viewer']);
    const { container } = render(
      <NcrPage
        roleLabel="质量只读成员"
        capabilities={viewerCaps}
        api={{
          listNcr: async () => ({ items: [SAMPLE_NCR_1], total: 1 }),
          getNcr: async () => ({ item: SAMPLE_NCR_1, reviews: [], linkedCapa: null }),
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('隔爆外壳端面划伤')).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: /登记不合格品/ })).toBeNull();
    expect(container.textContent).not.toContain('qms_viewer');

    fireEvent.click(screen.getByText('隔爆外壳端面划伤'));
    await waitFor(() => {
      expect(screen.getByTestId('qms-ex-warning')).toBeTruthy();
    });
    expect(screen.queryByTestId('qms-mrb-panel')).toBeNull();
    expect(screen.queryByRole('button', { name: /作废单据/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /编辑单据/ })).toBeNull();
  });

  it('renders CapaPage D1-D8 stage bar and PLM ECN unreleased closure gate banner', async () => {
    const qeCaps = computeQmsCapabilities(['qms_qe']);
    const closeCapa = vi.fn(async () => {
      throw new QmsClientApiError(409, 'ECN_NOT_RELEASED', '关联的 PLM 工程变更 ECN 尚未发布，禁止 CAPA 结案。');
    });

    render(
      <CapaPage
        roleLabel="质量工程师"
        capabilities={qeCaps}
        api={{
          listCapa: async () => ({ items: [SAMPLE_CAPA_1], total: 1 }),
          getCapa: async () => ({ item: SAMPLE_CAPA_1, sourceNcr: SAMPLE_NCR_1 }),
          closeCapa,
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('隔爆面加工工装定位漂移整改')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('隔爆面加工工装定位漂移整改'));
    await waitFor(() => {
      expect(screen.getByTestId('qms-8d-progress')).toBeTruthy();
      expect(screen.getByTestId('qms-ecn-gate-banner')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /校验并结案/ }));
    await waitFor(() => {
      expect(closeCapa).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/ECN 尚未发布/)).toBeTruthy();
    });
  });
});
