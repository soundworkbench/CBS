// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { computeQmsCapabilities } from '../src/shared/roles';
import type {
  QmsCapaRecord,
  QmsDashboardSummary,
  QmsMrbReviewRecord,
  QmsNcrRecord,
  QmsScarRecord,
  QmsTrainingMatrixRow,
  QmsTrainingTaskRecord,
} from '../src/shared/types';
import { DashboardPage } from '../src/client/pages/DashboardPage';
import { NcrPage } from '../src/client/pages/NcrPage';
import { CapaPage } from '../src/client/pages/CapaPage';
import { ScarPage } from '../src/client/pages/ScarPage';
import { TrainingPage } from '../src/client/pages/TrainingPage';
import {
  QMS_SHARED_BLUEPRINT_PATH,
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
  rowVersion: 1,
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

const SAMPLE_NCR_EX_2: QmsNcrRecord = {
  ...SAMPLE_NCR_1,
  id: 13,
  ncrCode: 'NCR-2026-0013',
  title: '隔爆接线腔螺纹毛刺',
  partCode: 'MAT-EX-103',
  partName: '防爆接线腔体',
  defectQty: 4,
  isExplosionProof: true,
  status: 'mrb_review',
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
  rowVersion: 1,
  closedAt: null,
  createdAt: '2026-04-02T08:00:00.000Z',
  updatedAt: '2026-04-02T08:00:00.000Z',
};

describe('QMS client pages (Phase 2A Dashboard/NCR/CAPA + Blueprint + Phase 1 remaining skeletons)', () => {
  afterEach(() => {
    cleanup();
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', '/');
    }
  });

  it.each(['qms_qe', 'root', 'admin'])('%s looks up the PLM safety evidence and BOM, locking the NCR form', async (role) => {
    const lookupPartPlmContext = vi.fn(async () => ({
      exProof: true, evidence: ['防爆证书命中'], affectedProducts: ['TOP-A 整机'],
    }));
    render(<NcrPage capabilities={computeQmsCapabilities([role])} api={{
      listNcr: async () => ({ items: [], total: 0 }), lookupPartPlmContext,
    }} />);
    fireEvent.click(await screen.findByRole('button', { name: '登记不合格品' }));
    fireEvent.change(await screen.findByLabelText('物料编码'), { target: { value: 'PART-A' } });
    fireEvent.click(screen.getByRole('button', { name: '同步 PLM 防爆画像与 BOM 反查' }));
    expect(await screen.findByText(/判定依据：防爆证书命中/)).toBeTruthy();
    expect(lookupPartPlmContext).toHaveBeenCalledWith('PART-A', expect.anything());
    expect((screen.getByLabelText('受影响整机 / BOM 反查摘要') as HTMLTextAreaElement).value).toBe('TOP-A 整机');
    expect(screen.getByLabelText('防爆安全关键件').getAttribute('aria-checked')).toBe('true');
    expect((screen.getByLabelText('防爆安全关键件') as HTMLButtonElement).disabled).toBe(true);
  });

  it.each(['qms_qe', 'root', 'admin'])('%s launches an ECR with the displayed CAPA version and shows its linked number', async (role) => {
    const launchCapaEcr = vi.fn(async () => ({
      item: { ...SAMPLE_CAPA_1, linkedEcrNo: 'ECR-TEST', rowVersion: 2 }, ecrNo: 'ECR-TEST',
    }));
    render(<CapaPage capabilities={computeQmsCapabilities([role])} api={{
      listCapa: async () => ({ items: [SAMPLE_CAPA_1], total: 1 }),
      getCapa: async () => ({ item: SAMPLE_CAPA_1, sourceNcr: null }), launchCapaEcr,
    }} />);
    fireEvent.click(await screen.findByText(SAMPLE_CAPA_1.title));
    fireEvent.click(await screen.findByRole('button', { name: '一键发起 PLM ECR' }));
    expect(await screen.findByText('ECR-TEST')).toBeTruthy();
    expect(launchCapaEcr).toHaveBeenCalledWith({ capaId: 21, expectedVersion: 1 });
    expect(screen.queryByRole('button', { name: '一键发起 PLM ECR' })).toBeNull();
  });

  it.each(['qms_doc_ctrl', 'root', 'admin'])('%s filters training by the command palette search and reports PLM catch-up results', async (role) => {
    window.history.replaceState({}, '', '/qms/training?search=DOC%2DTEST');
    const listTasks = vi.fn(async () => ({ items: [], total: 0, page: 1, pageSize: 20 }));
    const syncPlmDocReleases = vi.fn(async () => ({ createdCount: 1, dispatchedCount: 2 }));
    render(<TrainingPage capabilities={computeQmsCapabilities([role])} api={{ listTasks, syncPlmDocReleases }} />);
    await waitFor(() => expect(listTasks).toHaveBeenCalledWith(expect.objectContaining({ search: 'DOC-TEST' }), expect.anything()));
    fireEvent.click(screen.getByRole('button', { name: '补拉 PLM 图档发布' }));
    expect(await screen.findByText('新增 1 份图档，派发 2 条签收任务')).toBeTruthy();
    expect(syncPlmDocReleases).toHaveBeenCalledOnce();
  });

  it('smoothly redirects legacy /qms/overview SystemBlueprintPage to /blueprint/qms without iframe', async () => {
    const popstateListener = vi.fn();
    window.addEventListener('popstate', popstateListener);
    window.history.replaceState(null, '', '/qms/overview');

    try {
      render(<SystemBlueprintPage />);

      await waitFor(() => {
        expect(window.location.pathname).toBe(QMS_SHARED_BLUEPRINT_PATH);
      });
      expect(popstateListener).toHaveBeenCalled();
      expect(screen.getByTestId('qms-blueprint-redirect')).toBeTruthy();
      expect(screen.getByText('正在前往共享系统蓝图')).toBeTruthy();
      expect(document.querySelector('iframe')).toBeNull();
    } finally {
      window.removeEventListener('popstate', popstateListener);
    }
  });

  it('supports manual redirect fallback button and custom onRedirect handler on SystemBlueprintPage', async () => {
    const onRedirect = vi.fn();
    render(<SystemBlueprintPage onRedirect={onRedirect} />);

    await waitFor(() => {
      expect(onRedirect).toHaveBeenCalledWith('/blueprint/qms');
    });

    fireEvent.click(screen.getByRole('button', { name: '前往共享系统蓝图' }));
    expect(onRedirect).toHaveBeenCalledTimes(2);
    expect(onRedirect).toHaveBeenLastCalledWith('/blueprint/qms');
  });

  it('renders TrainingPage for ordinary/viewer role with Chinese role label and hides management actions', async () => {
    const viewerCaps = computeQmsCapabilities(['qms_viewer']);
    const sampleTask: QmsTrainingTaskRecord = {
      id: 901,
      docId: 501,
      docCode: 'SOP-IQC-001',
      docName: '防爆密封圈来料检验作业指导书',
      docVersion: 'V2.0',
      source: 'qms_sop',
      effectiveAt: '2026-04-10T08:00:00.000Z',
      changeSummary: '新增邵氏硬度全检抽样表与防爆件隔离流程',
      publishedByName: '林文控',
      assigneeUserId: '5',
      status: 'pending',
      dueAt: '2026-04-20T08:00:00.000Z',
      signedAt: null,
      signedByUserId: null,
      signedByName: '',
      ackNote: '',
      rowVersion: 1,
      createdAt: '2026-04-10T08:00:00.000Z',
      updatedAt: '2026-04-10T08:00:00.000Z',
    };

    const { container } = render(
      <TrainingPage
        roleLabel="质量只读成员"
        capabilities={viewerCaps}
        api={{
          listTasks: async () => ({ items: [sampleTask], total: 1, page: 1, pageSize: 20 }),
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('SOP-IQC-001')).toBeTruthy();
    });
    expect(container.querySelector('[data-slot="workbench-page"]')).not.toBeNull();
    expect(screen.getByRole('heading', { name: '培训签收' })).toBeTruthy();
    expect(container.textContent).toContain('质量只读成员');
    expect(container.textContent).not.toContain('qms_viewer');
    expect(screen.queryByRole('button', { name: /发布新版/ })).toBeNull();
    expect(screen.queryByRole('tab', { name: '签收矩阵' })).toBeNull();
    expect(screen.queryByRole('button', { name: /导出/ })).toBeNull();
  });

  it('renders DashboardPage with real-time KPI cards (including SCAR), high-priority alerts, and ECN gate pulses', async () => {
    const summary: QmsDashboardSummary = {
      openNcrCount: 3,
      explosionProofRedCount: 1,
      openCapaCount: 2,
      pendingEcnCapaCount: 1,
      openScarCount: 4,
      overdueScarCount: 1,
      totalNcrCount: 8,
      totalCapaCount: 4,
      totalScarCount: 6,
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

    // Close drawer, then test BulkActionBar via checkbox selection
    fireEvent.click(screen.getByLabelText('关闭'));
    fireEvent.click(screen.getByLabelText('选择NCR-2026-0011'));
    await waitFor(() => {
      expect(screen.getByRole('region', { name: '批量操作' })).toBeTruthy();
    });

    // Click EntityLink in fullDetail column -> enters full-screen detail view
    fireEvent.click(screen.getByRole('link', { name: '完整详情 NCR-2026-0011' }));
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

  it('resets MRB dual-sign checkbox, reason, decision, and summary when switching between explosion-proof NCRs', async () => {
    const adminCaps = computeQmsCapabilities(['qms_admin']);
    render(
      <NcrPage
        roleLabel="质量管理员"
        capabilities={adminCaps}
        api={{
          listNcr: async () => ({ items: [SAMPLE_NCR_1, SAMPLE_NCR_EX_2], total: 2 }),
          getNcr: async (id) => ({
            item: id === 11 ? SAMPLE_NCR_1 : SAMPLE_NCR_EX_2,
            reviews: [],
            linkedCapa: null,
          }),
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('NCR-2026-0011')).toBeTruthy();
      expect(screen.getByText('NCR-2026-0013')).toBeTruthy();
    });

    // 1. Open explosion-proof NCR A in full detail via EntityLink
    fireEvent.click(screen.getByRole('link', { name: '完整详情 NCR-2026-0011' }));
    await waitFor(() => {
      expect(screen.getByTestId('qms-ncr-full-detail')).toBeTruthy();
    });

    // Select '特采让步' (concession) on NCR A
    const decisionTriggerA = document.getElementById('qms-mrb-decision') as HTMLElement;
    fireEvent.keyDown(decisionTriggerA, { key: 'ArrowDown' });
    const concessionOptionA = await waitFor(() => screen.getByRole('option', { name: '特采让步' }));
    fireEvent.click(concessionOptionA);

    // Check dual-sign checkbox and fill dual-sign reason + summary on NCR A without submitting
    const dualSignCheckboxA = await waitFor(() => screen.getByLabelText('确认防爆安全件双签放行'));
    fireEvent.click(dualSignCheckboxA);
    expect(dualSignCheckboxA.getAttribute('aria-checked')).toBe('true');

    const dualSignReasonA = screen.getByLabelText(/防爆双签理由/) as HTMLTextAreaElement;
    fireEvent.change(dualSignReasonA, { target: { value: 'NCR-A 专属防爆复测双签理由' } });
    const mrbSummaryA = screen.getByLabelText('MRB 评审意见摘要') as HTMLTextAreaElement;
    fireEvent.change(mrbSummaryA, { target: { value: 'NCR-A 评审摘要' } });

    // 2. Return to list and open explosion-proof NCR B in full detail
    fireEvent.click(screen.getByRole('button', { name: /返回不合格品台账/ }));
    await waitFor(() => {
      expect(screen.getByText('NCR-2026-0013')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('link', { name: '完整详情 NCR-2026-0013' }));
    await waitFor(() => {
      expect(screen.getByTestId('qms-ncr-full-detail')).toBeTruthy();
      expect(screen.getByText(/NCR-2026-0013/)).toBeTruthy();
    });

    // Verify NCR B summary is cleared and decision is reset to default '返工处理'
    const mrbSummaryB = screen.getByLabelText('MRB 评审意见摘要') as HTMLTextAreaElement;
    expect(mrbSummaryB.value).toBe('');
    expect(screen.queryByLabelText('确认防爆安全件双签放行')).toBeNull();

    // Switch NCR B to '特采让步' and verify dual-sign checkbox & reason are cleanly reset
    const decisionTriggerB = document.getElementById('qms-mrb-decision') as HTMLElement;
    fireEvent.keyDown(decisionTriggerB, { key: 'ArrowDown' });
    const concessionOptionB = await waitFor(() => screen.getByRole('option', { name: '特采让步' }));
    fireEvent.click(concessionOptionB);

    const dualSignCheckboxB = await waitFor(() => screen.getByLabelText('确认防爆安全件双签放行'));
    expect(dualSignCheckboxB.getAttribute('aria-checked')).toBe('false');
    const dualSignReasonB = screen.getByLabelText(/防爆双签理由/) as HTMLTextAreaElement;
    expect(dualSignReasonB.value).toBe('');

    // 3. Also verify DetailDrawer + ArrowDown switching between explosion-proof NCR A and NCR B
    fireEvent.click(screen.getByRole('button', { name: /返回不合格品台账/ }));
    await waitFor(() => {
      expect(screen.getByText('隔爆外壳端面划伤')).toBeTruthy();
    });
    fireEvent.click(screen.getByText('隔爆外壳端面划伤'));
    await waitFor(() => {
      expect(document.querySelector('[data-slot="detail-drawer-code"]')?.textContent).toBe('NCR-2026-0011');
    });

    const drawerDecisionA = document.getElementById('qms-mrb-decision') as HTMLElement;
    fireEvent.keyDown(drawerDecisionA, { key: 'ArrowDown' });
    fireEvent.click(await waitFor(() => screen.getByRole('option', { name: '特采让步' })));
    fireEvent.click(await waitFor(() => screen.getByLabelText('确认防爆安全件双签放行')));
    fireEvent.change(screen.getByLabelText(/防爆双签理由/), { target: { value: '抽屉内 A 单双签理由' } });

    // Switch to NCR B via ArrowDown (blur active editable control first as DetailDrawer ignores ArrowDown inside inputs)
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    await waitFor(() => {
      expect(document.querySelector('[data-slot="detail-drawer-code"]')?.textContent).toBe('NCR-2026-0013');
    });
    expect(screen.queryByLabelText('确认防爆安全件双签放行')).toBeNull();
    expect((screen.getByLabelText('MRB 评审意见摘要') as HTMLTextAreaElement).value).toBe('');
  });

  it('rejects voiding an NCR with empty or whitespace reason and never fabricates a default reason', async () => {
    const adminCaps = computeQmsCapabilities(['qms_admin']);
    const voidNcr = vi.fn(async (payload: { ncrId: number; reason: string }) => ({
      item: { ...SAMPLE_NCR_1, status: 'voided' as const, voidReason: payload.reason },
    }));

    render(
      <NcrPage
        roleLabel="质量管理员"
        capabilities={adminCaps}
        api={{
          listNcr: async () => ({ items: [SAMPLE_NCR_1], total: 1 }),
          getNcr: async () => ({ item: SAMPLE_NCR_1, reviews: [], linkedCapa: null }),
          voidNcr,
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('隔爆外壳端面划伤')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('隔爆外壳端面划伤'));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /作废单据/ })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /作废单据/ }));
    await waitFor(() => {
      expect(screen.getByText('确认作废不合格品单')).toBeTruthy();
    });

    // Attempt confirm with empty reason
    fireEvent.click(screen.getByRole('button', { name: '确认作废' }));
    await waitFor(() => {
      expect(screen.getByTestId('qms-void-reason-error').textContent).toContain('请填写不少于 2 个字的作废原因');
    });
    expect(voidNcr).not.toHaveBeenCalled();

    // Attempt confirm with whitespace-only reason
    const reasonInput = screen.getByLabelText(/作废原因/) as HTMLTextAreaElement;
    fireEvent.change(reasonInput, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: '确认作废' }));
    expect(voidNcr).not.toHaveBeenCalled();
    expect(screen.getByTestId('qms-void-reason-error')).toBeTruthy();

    // Enter explicit valid reason and confirm
    fireEvent.change(reasonInput, { target: { value: '复检实测合格，系探伤仪误报警' } });
    fireEvent.click(screen.getByRole('button', { name: '确认作废' }));
    await waitFor(() => {
      expect(voidNcr).toHaveBeenCalledTimes(1);
    });
    expect(voidNcr).toHaveBeenCalledWith({
      ncrId: SAMPLE_NCR_1.id,
      reason: '复检实测合格，系探伤仪误报警',
      expectedVersion: SAMPLE_NCR_1.rowVersion,
    });
  });

  it('blocks closing a CAPA when there are unsaved local edits and preserves user input until saved', async () => {
    const qeCaps = computeQmsCapabilities(['qms_qe']);
    let currentCapa: QmsCapaRecord = {
      ...SAMPLE_CAPA_1,
      linkedEcnStatus: 'released',
      effectivenessNote: '连续 3 批零不良验证通过',
    };
    const updateCapa = vi.fn(async (payload) => {
      currentCapa = {
        ...currentCapa,
        occurrenceCause: payload.occurrenceCause ?? currentCapa.occurrenceCause,
      };
      return { item: currentCapa };
    });
    const closeCapa = vi.fn(async () => {
      currentCapa = { ...currentCapa, status: 'closed', currentStage: 8 };
      return { item: currentCapa };
    });

    render(
      <CapaPage
        roleLabel="质量工程师"
        capabilities={qeCaps}
        api={{
          listCapa: async () => ({ items: [currentCapa], total: 1 }),
          getCapa: async () => ({ item: currentCapa, sourceNcr: SAMPLE_NCR_1 }),
          updateCapa,
          closeCapa,
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('隔爆面加工工装定位漂移整改')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('隔爆面加工工装定位漂移整改'));
    const occInput = (await waitFor(() =>
      screen.getByLabelText('发生原因（5-Why）'),
    )) as HTMLTextAreaElement;

    // Make unsaved local edit
    const editedCause = '最新 5-Why 根因：夹具定位销热处理硬度不均导致磨损';
    fireEvent.change(occInput, { target: { value: editedCause } });
    expect(screen.getByTestId('qms-capa-dirty-hint')).toBeTruthy();

    // Clicking close while dirty must block closeCapa and preserve user edits
    fireEvent.click(screen.getByRole('button', { name: /校验并结案/ }));
    await waitFor(() => {
      expect(screen.getByText(/存在未保存的编辑内容/)).toBeTruthy();
    });
    expect(closeCapa).not.toHaveBeenCalled();
    expect((screen.getByLabelText('发生原因（5-Why）') as HTMLTextAreaElement).value).toBe(editedCause);

    // Save first, then close succeeds
    fireEvent.click(screen.getByRole('button', { name: /保存进度/ }));
    await waitFor(() => {
      expect(updateCapa).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(screen.queryByTestId('qms-capa-dirty-hint')).toBeNull();
    });

    fireEvent.click(screen.getByRole('button', { name: /校验并结案/ }));
    await waitFor(() => {
      expect(closeCapa).toHaveBeenCalledTimes(1);
    });
  });

  it('prevents stale post-save CAPA A detail reload from overwriting CAPA B form and persisting cross-record corruption', async () => {
    const qeCaps = computeQmsCapabilities(['qms_qe']);
    const capaA: QmsCapaRecord = {
      ...SAMPLE_CAPA_1,
      id: 21,
      capaCode: 'CAPA-2026-0021',
      title: 'CAPA-A 隔爆面定位漂移整改',
      partCode: 'MAT-EX-A',
      occurrenceCause: 'A 初始发生原因',
      linkedEcnCode: 'ECN-A-001',
    };
    const capaB: QmsCapaRecord = {
      ...SAMPLE_CAPA_1,
      id: 22,
      capaCode: 'CAPA-2026-0022',
      title: 'CAPA-B 外壳涂层脱落整改',
      partCode: 'MAT-STD-B',
      occurrenceCause: 'B 独立发生原因',
      linkedEcnCode: 'ECN-B-002',
    };

    let savedCapaA: QmsCapaRecord = { ...capaA };
    let resolveStaleReloadA: ((val: { item: QmsCapaRecord; sourceNcr: QmsNcrRecord | null }) => void) | null = null;
    let staleReloadASignal: AbortSignal | undefined;
    let getCapaACalls = 0;

    const updateCapa = vi.fn(async (payload) => {
      if (payload.id === 21) {
        savedCapaA = {
          ...savedCapaA,
          occurrenceCause: payload.occurrenceCause ?? savedCapaA.occurrenceCause,
        };
        return { item: savedCapaA };
      }
      return {
        item: {
          ...capaB,
          title: payload.title ?? capaB.title,
          partCode: payload.partCode ?? capaB.partCode,
          occurrenceCause: payload.occurrenceCause ?? capaB.occurrenceCause,
          linkedEcnCode: payload.linkedEcnCode ?? capaB.linkedEcnCode,
        },
      };
    });

    render(
      <CapaPage
        roleLabel="质量工程师"
        capabilities={qeCaps}
        api={{
          listCapa: async () => ({ items: [savedCapaA, capaB], total: 2 }),
          getCapa: async (id, signal) => {
            if (id === 21) {
              getCapaACalls += 1;
              if (getCapaACalls === 2) {
                // Hold the post-save reload of CAPA A so user can switch to CAPA B first
                staleReloadASignal = signal;
                return await new Promise((resolve) => {
                  resolveStaleReloadA = resolve;
                });
              }
              return { item: savedCapaA, sourceNcr: null };
            }
            return { item: capaB, sourceNcr: null };
          },
          updateCapa,
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('CAPA-A 隔爆面定位漂移整改')).toBeTruthy();
    });

    // Open CAPA A in drawer, edit, and click save
    fireEvent.click(screen.getByText('CAPA-A 隔爆面定位漂移整改'));
    const occInput = (await waitFor(() =>
      screen.getByLabelText('发生原因（5-Why）'),
    )) as HTMLTextAreaElement;
    fireEvent.change(occInput, { target: { value: 'A 保存后的新根因' } });
    fireEvent.click(screen.getByRole('button', { name: /保存进度/ }));

    // Wait until post-save getCapa(21) is in flight
    await waitFor(() => {
      expect(resolveStaleReloadA).not.toBeNull();
    });

    // Switch to CAPA B while CAPA A's post-save reload is still pending
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    await waitFor(() => {
      expect(document.querySelector('[data-slot="detail-drawer-code"]')?.textContent).toBe('CAPA-2026-0022');
      expect((screen.getByLabelText('发生原因（5-Why）') as HTMLTextAreaElement).value).toBe('B 独立发生原因');
    });

    // Stale reload A must have been aborted when switching to B
    expect(staleReloadASignal?.aborted).toBe(true);

    // Even if the stale reload A resolves late (ignoring AbortSignal), it MUST NOT overwrite CAPA B's form
    resolveStaleReloadA!({ item: savedCapaA, sourceNcr: null });
    await Promise.resolve();
    await Promise.resolve();

    expect((screen.getByLabelText('发生原因（5-Why）') as HTMLTextAreaElement).value).toBe('B 独立发生原因');
    expect((screen.getByLabelText('关联 PLM ECN 编号') as HTMLInputElement).value).toBe('ECN-B-002');

    // Saving CAPA B must persist CAPA B's own fields, never CAPA A's
    fireEvent.click(screen.getByRole('button', { name: /保存进度/ }));
    await waitFor(() => {
      expect(updateCapa).toHaveBeenCalledTimes(2);
    });
    expect(updateCapa).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 22,
        title: 'CAPA-B 外壳涂层脱落整改',
        partCode: 'MAT-STD-B',
        occurrenceCause: 'B 独立发生原因',
        linkedEcnCode: 'ECN-B-002',
      }),
    );
  });

  it('keeps editingNcrId bound and calls updateNcr (never createNcr) after opening edit from full detail and returning to list', async () => {
    const adminCaps = computeQmsCapabilities(['qms_admin']);
    const createNcr = vi.fn(async () => ({ item: SAMPLE_NCR_2 }));
    const updateNcr = vi.fn(async (payload) => ({
      item: { ...SAMPLE_NCR_1, ...payload },
    }));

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
          createNcr,
          updateNcr,
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('NCR-2026-0011')).toBeTruthy();
    });

    // Open NCR A in full-screen detail view
    fireEvent.click(screen.getByRole('link', { name: '完整详情 NCR-2026-0011' }));
    await waitFor(() => {
      expect(screen.getByTestId('qms-ncr-full-detail')).toBeTruthy();
    });

    // Click '编辑单据' while in full detail view -> edit drawer opens directly in full detail view (no need to go back to list)
    fireEvent.click(screen.getByRole('button', { name: /编辑单据/ }));

    const saveBtn = await waitFor(() => screen.getByRole('button', { name: '保存修改' }));
    expect(screen.getByTestId('qms-ncr-full-detail')).toBeTruthy();
    const titleInput = screen.getByLabelText('异常标题') as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: '隔爆外壳端面划伤（修订）' } });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(updateNcr).toHaveBeenCalledTimes(1);
    });
    expect(updateNcr).toHaveBeenCalledWith(
      expect.objectContaining({
        id: SAMPLE_NCR_1.id,
        title: '隔爆外壳端面划伤（修订）',
      }),
    );
    expect(createNcr).not.toHaveBeenCalled();
    expect(screen.getByTestId('qms-ncr-full-detail')).toBeTruthy();
  });

  it('clears stale NCR A detail and never renders NCR A MRB reviews when switching to NCR B whose detail fetch fails', async () => {
    const adminCaps = computeQmsCapabilities(['qms_admin']);
    const reviewForA: QmsMrbReviewRecord = {
      id: 901,
      ncrId: SAMPLE_NCR_1.id,
      decision: 'concession',
      exDualSigned: true,
      dualSignReason: 'A 单防爆双签核准理由',
      summary: 'A 单专属 MRB 评审结论：仅限 A 单放行',
      reviewerUserId: '100',
      reviewerRoleLabel: '质量管理员',
      reviewerName: '张工',
      reviewedAt: '2026-04-03T10:30:00.000Z',
    };

    let failB = true;
    const getNcr = vi.fn(async (id: number) => {
      if (id === SAMPLE_NCR_1.id) {
        return { item: SAMPLE_NCR_1, reviews: [reviewForA], linkedCapa: null };
      }
      if (failB) {
        throw new Error('B 单详情加载失败（模拟网络异常）');
      }
      return { item: SAMPLE_NCR_2, reviews: [], linkedCapa: null };
    });

    render(
      <NcrPage
        roleLabel="质量管理员"
        capabilities={adminCaps}
        api={{
          listNcr: async () => ({ items: [SAMPLE_NCR_1, SAMPLE_NCR_2], total: 2 }),
          getNcr,
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('隔爆外壳端面划伤')).toBeTruthy();
    });

    // 1. Open NCR A in DetailDrawer and confirm its MRB review is displayed
    fireEvent.click(screen.getByText('隔爆外壳端面划伤'));
    await waitFor(() => {
      expect(screen.getByText('A 单专属 MRB 评审结论：仅限 A 单放行')).toBeTruthy();
    });

    // 2. Switch to NCR B via ArrowDown where getNcr(B) rejects
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '重试加载详情' })).toBeTruthy();
    });

    // Must never display NCR A's MRB review record or dual-sign reason under NCR B
    expect(screen.queryByText('A 单专属 MRB 评审结论：仅限 A 单放行')).toBeNull();
    expect(screen.queryByText(/A 单防爆双签核准理由/)).toBeNull();

    // 3. Retry after B recovers -> loads B cleanly with empty MRB history
    failB = false;
    fireEvent.click(screen.getByRole('button', { name: '重试加载详情' }));
    await waitFor(() => {
      expect(screen.getByText('暂无 MRB 评审留痕记录')).toBeTruthy();
    });
    expect(screen.queryByText('A 单专属 MRB 评审结论：仅限 A 单放行')).toBeNull();
  });

  it('resets linkedEcnStatus to draft on CapaPage when editing ECN-A to ECN-B so unreleased ECN-B cannot inherit released status', async () => {
    const qeCaps = computeQmsCapabilities(['qms_qe']);
    const capaReleasedA: QmsCapaRecord = {
      ...SAMPLE_CAPA_1,
      id: 31,
      capaCode: 'CAPA-2026-0031',
      title: 'ECN-A 已发布待切换回归单',
      requiresEcn: true,
      linkedEcnCode: 'ECN-A',
      linkedEcnStatus: 'released',
      effectivenessNote: '已通过 3 批连续验证',
      status: 'verifying',
    };

    let currentRecord = capaReleasedA;
    const updateCapa = vi.fn(async (payload: {
      id: number;
      linkedEcnCode?: string;
      linkedEcnStatus?: QmsCapaRecord['linkedEcnStatus'];
    }) => {
      currentRecord = {
        ...currentRecord,
        linkedEcnCode: payload.linkedEcnCode ?? currentRecord.linkedEcnCode,
        linkedEcnStatus: payload.linkedEcnStatus ?? currentRecord.linkedEcnStatus,
      };
      return { item: currentRecord };
    });
    const closeCapa = vi.fn(async () => {
      throw new QmsClientApiError(409, 'ECN_NOT_RELEASED', '关联的 PLM 工程变更 ECN 尚未发布（ECN-B，当前状态：草稿），禁止 CAPA 结案。');
    });

    render(
      <CapaPage
        roleLabel="质量工程师"
        capabilities={qeCaps}
        api={{
          listCapa: async () => ({ items: [currentRecord], total: 1 }),
          getCapa: async () => ({ item: currentRecord, sourceNcr: SAMPLE_NCR_1 }),
          updateCapa,
          closeCapa,
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('ECN-A 已发布待切换回归单')).toBeTruthy();
    });

    // 1. Open CAPA with released ECN-A -> ECN gate banner is not shown initially
    fireEvent.click(screen.getByText('ECN-A 已发布待切换回归单'));
    await waitFor(() => {
      expect((screen.getByLabelText('关联 PLM ECN 编号') as HTMLInputElement).value).toBe('ECN-A');
    });
    expect(screen.queryByTestId('qms-ecn-gate-banner')).toBeNull();

    // 2. Change ECN code from ECN-A to ECN-B -> status immediately resets to draft and gate banner appears
    fireEvent.change(screen.getByLabelText('关联 PLM ECN 编号'), { target: { value: 'ECN-B' } });
    await waitFor(() => {
      expect(screen.getByTestId('qms-ecn-gate-banner')).toBeTruthy();
    });

    // 3. Save progress -> MUST send linkedEcnStatus: 'draft' (never 'released')
    fireEvent.click(screen.getByRole('button', { name: /保存进度/ }));
    await waitFor(() => {
      expect(updateCapa).toHaveBeenCalledTimes(1);
    });
    expect(updateCapa).toHaveBeenCalledWith(
      expect.objectContaining({
        id: capaReleasedA.id,
        linkedEcnCode: 'ECN-B',
        linkedEcnStatus: 'draft',
      }),
    );

    // 4. Attempting to close after saving ECN-B is blocked by ECN_NOT_RELEASED
    await waitFor(() => {
      expect(screen.queryByTestId('qms-capa-dirty-hint')).toBeNull();
    });
    fireEvent.click(screen.getByRole('button', { name: /校验并结案/ }));
    await waitFor(() => {
      expect(closeCapa).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/ECN 尚未发布（ECN-B/)).toBeTruthy();
    });
  });

  it('clears exDualSigned and dualSignReason when switching MRB decision from concession to rework and hides false dual-sign badges', async () => {
    const adminCaps = computeQmsCapabilities(['qms_admin']);
    let currentReviews: QmsMrbReviewRecord[] = [];
    const submitMrbReview = vi.fn(
      async (payload: {
        ncrId: number;
        decision: QmsMrbReviewRecord['decision'];
        exDualSigned?: boolean;
        dualSignReason?: string;
        summary: string;
      }) => {
        const review: QmsMrbReviewRecord = {
          id: 950,
          ncrId: payload.ncrId,
          decision: payload.decision,
          exDualSigned: Boolean(payload.exDualSigned),
          dualSignReason: payload.dualSignReason ?? '',
          summary: payload.summary,
          reviewerUserId: '1',
          reviewerRoleLabel: '质量管理员',
          reviewerName: '质量管理员',
          reviewedAt: '2026-04-05T09:00:00.000Z',
        };
        currentReviews = [review];
        return {
          review,
          ncr: { ...SAMPLE_NCR_1, status: 'rework_verify' as const },
        };
      },
    );

    render(
      <NcrPage
        roleLabel="质量管理员"
        capabilities={adminCaps}
        api={{
          listNcr: async () => ({ items: [SAMPLE_NCR_1], total: 1 }),
          getNcr: async () => ({
            item: SAMPLE_NCR_1,
            reviews: currentReviews,
            linkedCapa: null,
          }),
          submitMrbReview,
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('NCR-2026-0011')).toBeTruthy();
    });

    // 1. Open explosion-proof NCR in full detail
    fireEvent.click(screen.getByRole('link', { name: '完整详情 NCR-2026-0011' }));
    await waitFor(() => {
      expect(screen.getByTestId('qms-ncr-full-detail')).toBeTruthy();
    });

    // 2. Select '特采让步' (concession), check dual-sign, and fill dual-sign reason
    const decisionTrigger = document.getElementById('qms-mrb-decision') as HTMLElement;
    fireEvent.keyDown(decisionTrigger, { key: 'ArrowDown' });
    fireEvent.click(await waitFor(() => screen.getByRole('option', { name: '特采让步' })));

    const dualSignCheckbox = await waitFor(() => screen.getByLabelText('确认防爆安全件双签放行'));
    fireEvent.click(dualSignCheckbox);
    expect(dualSignCheckbox.getAttribute('aria-checked')).toBe('true');

    fireEvent.change(screen.getByLabelText(/防爆双签理由/), {
      target: { value: '临时输入的特采双签理由' },
    });

    // 3. Switch decision from '特采让步' to '返工返修' (rework)
    fireEvent.keyDown(decisionTrigger, { key: 'ArrowDown' });
    fireEvent.click(await waitFor(() => screen.getByRole('option', { name: '返工返修' })));
    expect(screen.queryByLabelText('确认防爆安全件双签放行')).toBeNull();

    // 4. Fill summary and submit MRB review
    fireEvent.change(screen.getByLabelText('MRB 评审意见摘要'), {
      target: { value: '改为返工处理并复检' },
    });
    fireEvent.click(screen.getByRole('button', { name: '提交 MRB 评审结论' }));

    await waitFor(() => {
      expect(submitMrbReview).toHaveBeenCalledTimes(1);
    });

    // Assert request payload explicitly clears exDualSigned and dualSignReason
    expect(submitMrbReview).toHaveBeenCalledWith({
      ncrId: SAMPLE_NCR_1.id,
      expectedVersion: SAMPLE_NCR_1.rowVersion,
      decision: 'rework',
      exDualSigned: false,
      dualSignReason: '',
      summary: '改为返工处理并复检',
    });

    // Assert rendered MRB history contains the review summary and NO false '防爆双签' badge or reason
    await waitFor(() => {
      expect(screen.getByText('改为返工处理并复检')).toBeTruthy();
    });
    expect(screen.queryByText('防爆双签')).toBeNull();
    expect(screen.queryByText(/临时输入的特采双签理由/)).toBeNull();
  });

  it('closes CAPA without sending stale effectivenessNote and preserves concurrently saved conclusion', async () => {
    const qeCaps = computeQmsCapabilities(['qms_qe']);
    const initialCapa: QmsCapaRecord = {
      ...SAMPLE_CAPA_1,
      linkedEcnStatus: 'released',
      effectivenessNote: '窗口 A 打开时的旧验证结论',
    };
    const closedByServerCapa: QmsCapaRecord = {
      ...initialCapa,
      status: 'closed',
      currentStage: 8,
      effectivenessNote: '窗口 B 已保存的新验证结论',
    };
    let latestServerCapa = initialCapa;

    const closeCapa = vi.fn(async (_payload: { capaId: number; expectedVersion?: number }) => {
      latestServerCapa = closedByServerCapa;
      return { item: closedByServerCapa };
    });

    render(
      <CapaPage
        roleLabel="质量工程师"
        capabilities={qeCaps}
        api={{
          listCapa: async () => ({ items: [latestServerCapa], total: 1 }),
          getCapa: async () => ({ item: latestServerCapa, sourceNcr: SAMPLE_NCR_1 }),
          closeCapa,
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('隔爆面加工工装定位漂移整改')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('隔爆面加工工装定位漂移整改'));
    const noteInput = (await waitFor(() =>
      screen.getByLabelText('有效性验证结论（D8）'),
    )) as HTMLTextAreaElement;
    expect(noteInput.value).toBe('窗口 A 打开时的旧验证结论');

    // Window A clicks close without editing; must NOT send stale effectivenessNote
    fireEvent.click(screen.getByRole('button', { name: /校验并结案/ }));

    await waitFor(() => {
      expect(closeCapa).toHaveBeenCalledTimes(1);
    });
    expect(closeCapa).toHaveBeenCalledWith({
      capaId: initialCapa.id,
      expectedVersion: initialCapa.rowVersion,
    });

    // Form reflects server-returned persisted conclusion from Window B
    await waitFor(() => {
      expect((screen.getByLabelText('有效性验证结论（D8）') as HTMLTextAreaElement).value).toBe(
        '窗口 B 已保存的新验证结论',
      );
    });
  });

  it('sends expectedVersion on CapaPage save, shows 409 VERSION_CONFLICT alert without losing state, and refreshes on click', async () => {
    const qeCaps = computeQmsCapabilities(['qms_qe']);
    const v1Capa: QmsCapaRecord = {
      ...SAMPLE_CAPA_1,
      rowVersion: 1,
      permanentActions: '初始整改措施',
    };
    const v2Capa: QmsCapaRecord = {
      ...v1Capa,
      rowVersion: 2,
      linkedEcnCode: 'ECN-2026-0999',
      linkedEcnStatus: 'reviewing',
      permanentActions: '窗口 B 已更新的整改措施',
    };
    let serverCapa = v1Capa;

    const updateCapa = vi.fn(async () => {
      serverCapa = v2Capa;
      throw new QmsClientApiError(
        409,
        'VERSION_CONFLICT',
        '该单据已被其他窗口或同事更新，请刷新后再提交',
      );
    });

    render(
      <CapaPage
        roleLabel="质量工程师"
        capabilities={qeCaps}
        api={{
          listCapa: async () => ({ items: [serverCapa], total: 1 }),
          getCapa: async () => ({ item: serverCapa, sourceNcr: SAMPLE_NCR_1 }),
          updateCapa,
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('隔爆面加工工装定位漂移整改')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('隔爆面加工工装定位漂移整改'));
    const actionsInput = (await waitFor(() =>
      screen.getByLabelText('永久纠正预防措施摘要'),
    )) as HTMLTextAreaElement;
    fireEvent.change(actionsInput, { target: { value: '窗口 A 编辑的草稿措施' } });

    fireEvent.click(screen.getByRole('button', { name: /保存进度/ }));

    await waitFor(() => {
      expect(updateCapa).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('qms-version-conflict-alert')).toBeTruthy();
    });
    expect(updateCapa).toHaveBeenCalledWith(
      expect.objectContaining({
        id: v1Capa.id,
        expectedVersion: 1,
        permanentActions: '窗口 A 编辑的草稿措施',
      }),
    );
    // User's unsaved draft is preserved until they explicitly refresh
    expect((screen.getByLabelText('永久纠正预防措施摘要') as HTMLTextAreaElement).value).toBe(
      '窗口 A 编辑的草稿措施',
    );

    // Click one-click refresh button -> reloads v2 from server and clears conflict banner
    fireEvent.click(screen.getByRole('button', { name: /刷新最新数据/ }));
    await waitFor(() => {
      expect(screen.queryByTestId('qms-version-conflict-alert')).toBeNull();
      expect((screen.getByLabelText('永久纠正预防措施摘要') as HTMLTextAreaElement).value).toBe(
        '窗口 B 已更新的整改措施',
      );
    });
  });

  it('sends expectedVersion on NcrPage edit, shows 409 VERSION_CONFLICT alert without losing draft, and refreshes on click', async () => {
    const qeCaps = computeQmsCapabilities(['qms_qe']);
    const v1Ncr: QmsNcrRecord = { ...SAMPLE_NCR_2, rowVersion: 3, quarantineLocation: '隔离区 A-01' };
    const v2Ncr: QmsNcrRecord = { ...v1Ncr, rowVersion: 4, quarantineLocation: '最新隔离区 B-09' };
    let serverNcr = v1Ncr;

    const updateNcr = vi.fn(async () => {
      serverNcr = v2Ncr;
      throw new QmsClientApiError(
        409,
        'VERSION_CONFLICT',
        '该单据已被其他窗口或同事更新，请刷新后再提交',
      );
    });

    render(
      <NcrPage
        roleLabel="质量工程师"
        capabilities={qeCaps}
        api={{
          listNcr: async () => ({ items: [serverNcr], total: 1 }),
          getNcr: async () => ({ item: serverNcr, reviews: [], linkedCapa: null }),
          updateNcr,
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('包装标签印刷偏位')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('包装标签印刷偏位'));
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: /编辑单据/ })));

    const locInput = (await waitFor(() => screen.getByLabelText('隔离区位'))) as HTMLInputElement;
    fireEvent.change(locInput, { target: { value: '草稿隔离区 C-02' } });

    fireEvent.click(screen.getByRole('button', { name: '保存修改' }));

    await waitFor(() => {
      expect(updateNcr).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('qms-version-conflict-alert')).toBeTruthy();
    });
    expect(updateNcr).toHaveBeenCalledWith(
      expect.objectContaining({
        id: v1Ncr.id,
        expectedVersion: 3,
        quarantineLocation: '草稿隔离区 C-02',
      }),
    );
    // Draft input is preserved
    expect((screen.getByLabelText('隔离区位') as HTMLInputElement).value).toBe('草稿隔离区 C-02');

    // Clicking refresh loads v2 from server and clears conflict banner
    fireEvent.click(screen.getByRole('button', { name: /刷新最新数据/ }));
    await waitFor(() => {
      expect(screen.queryByTestId('qms-version-conflict-alert')).toBeNull();
      expect((screen.getByLabelText('隔离区位') as HTMLInputElement).value).toBe('最新隔离区 B-09');
    });
  });

  it('ignores delayed conflict-refresh response from NCR A after cancelling edit and switching to edit NCR B', async () => {
    const qeCaps = computeQmsCapabilities(['qms_qe']);
    const ncrAInitial: QmsNcrRecord = {
      ...SAMPLE_NCR_1,
      id: 11,
      title: 'A单异常标题',
      partCode: 'MAT-A-001',
      lotNo: 'LOT-A-01',
      defectQty: 9,
      rowVersion: 1,
    };
    const ncrALatest: QmsNcrRecord = {
      ...ncrAInitial,
      title: 'A单服务端最新标题',
      partCode: 'MAT-A-999',
      lotNo: 'LOT-A-99',
      defectQty: 15,
      rowVersion: 2,
    };
    const ncrB: QmsNcrRecord = {
      ...SAMPLE_NCR_2,
      id: 12,
      title: 'B单异常标题',
      partCode: 'MAT-B-002',
      lotNo: 'LOT-B-02',
      defectQty: 3,
      rowVersion: 2,
    };

    let resolveDelayedA: ((value: { item: QmsNcrRecord; reviews: QmsMrbReviewRecord[]; linkedCapa: QmsCapaRecord | null }) => void) | null = null;
    let aGetCalls = 0;

    const getNcr = vi.fn(async (id: number) => {
      if (id === ncrAInitial.id) {
        aGetCalls += 1;
        if (aGetCalls === 1) {
          return { item: ncrAInitial, reviews: [], linkedCapa: null };
        }
        // Second call is the conflict refresh for A: intentionally delayed and ignores AbortSignal
        return await new Promise<{ item: QmsNcrRecord; reviews: QmsMrbReviewRecord[]; linkedCapa: QmsCapaRecord | null }>((resolve) => {
          resolveDelayedA = resolve;
        });
      }
      return { item: ncrB, reviews: [], linkedCapa: null };
    });

    const updateNcr = vi.fn(async (payload: { id: number; expectedVersion?: number; partCode?: string; lotNo?: string; defectQty?: number }) => {
      if (payload.id === ncrAInitial.id) {
        throw new QmsClientApiError(
          409,
          'VERSION_CONFLICT',
          '该单据已被其他窗口或同事更新，请刷新后再提交',
        );
      }
      return {
        item: {
          ...ncrB,
          partCode: payload.partCode ?? ncrB.partCode,
          lotNo: payload.lotNo ?? ncrB.lotNo,
          defectQty: payload.defectQty ?? ncrB.defectQty,
          rowVersion: (payload.expectedVersion ?? ncrB.rowVersion) + 1,
        },
      };
    });

    render(
      <NcrPage
        roleLabel="质量工程师"
        capabilities={qeCaps}
        api={{
          listNcr: async () => ({ items: [ncrAInitial, ncrB], total: 2 }),
          getNcr,
          updateNcr,
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('A单异常标题')).toBeTruthy();
      expect(screen.getByText('B单异常标题')).toBeTruthy();
    });

    // 1. Open A and enter edit mode
    fireEvent.click(screen.getByText('A单异常标题'));
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: /编辑单据/ })));

    // 2. Submit A -> hits 409 VERSION_CONFLICT
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
    await waitFor(() => {
      expect(screen.getByTestId('qms-version-conflict-alert')).toBeTruthy();
    });

    // 3. Click refresh -> list resolves quickly while getNcr(A) stays pending
    fireEvent.click(screen.getByRole('button', { name: /刷新最新数据/ }));
    await waitFor(() => {
      expect(resolveDelayedA).not.toBeNull();
    });

    // 4. Cancel A's edit drawer and switch to editing B
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    fireEvent.click(screen.getByText('B单异常标题'));
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: /编辑单据/ })));

    await waitFor(() => {
      expect((screen.getByLabelText('物料编码') as HTMLInputElement).value).toBe('MAT-B-002');
      expect((screen.getByLabelText('批次号') as HTMLInputElement).value).toBe('LOT-B-02');
      expect((screen.getByLabelText('不良数量') as HTMLInputElement).value).toBe('3');
    });

    // 5. Now A's delayed conflict-refresh response arrives late -> MUST NOT overwrite B's form or expectedVersion
    resolveDelayedA!({ item: ncrALatest, reviews: [], linkedCapa: null });
    await new Promise((r) => setTimeout(r, 20));

    expect((screen.getByLabelText('物料编码') as HTMLInputElement).value).toBe('MAT-B-002');
    expect((screen.getByLabelText('批次号') as HTMLInputElement).value).toBe('LOT-B-02');
    expect((screen.getByLabelText('不良数量') as HTMLInputElement).value).toBe('3');
    expect((screen.getByLabelText('异常标题') as HTMLInputElement).value).toBe('B单异常标题');

    // 6. Save B -> must send B's own data and B's expectedVersion, never A's data
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
    await waitFor(() => {
      expect(updateNcr).toHaveBeenCalledTimes(2);
    });
    expect(updateNcr).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: ncrB.id,
        expectedVersion: 2,
        title: 'B单异常标题',
        partCode: 'MAT-B-002',
        lotNo: 'LOT-B-02',
        defectQty: 3,
      }),
    );
  });

  it('parses URL query params on NcrPage (?explosionProof=true&detail=11) and CapaPage (?pendingEcn=true&detail=21)', async () => {
    const qeCaps = computeQmsCapabilities(['qms_qe']);

    // 1. NcrPage with explosionProof=true and detail=11
    window.history.replaceState({}, '', '/qms/ncr?explosionProof=true&detail=11');
    const listNcr = vi.fn(async () => ({ items: [SAMPLE_NCR_1], total: 1 }));
    const getNcr = vi.fn(async () => ({ item: SAMPLE_NCR_1, reviews: [], linkedCapa: null }));

    render(
      <NcrPage
        roleLabel="质量工程师"
        capabilities={qeCaps}
        api={{ listNcr, getNcr }}
      />,
    );

    await waitFor(() => {
      expect(listNcr).toHaveBeenCalledWith(
        expect.objectContaining({ explosionProofOnly: true }),
        expect.anything(),
      );
      expect(getNcr).toHaveBeenCalledWith(11, expect.anything());
      expect(screen.getByTestId('qms-ex-warning')).toBeTruthy();
    });

    cleanup();

    // 2. CapaPage with pendingEcn=true and detail=CAPA-2026-0021 (by code)
    window.history.replaceState({}, '', '/qms/capa?pendingEcn=true&detail=CAPA-2026-0021');
    const listCapa = vi.fn(async () => ({ items: [SAMPLE_CAPA_1], total: 1 }));
    const getCapa = vi.fn(async () => ({ item: SAMPLE_CAPA_1, sourceNcr: SAMPLE_NCR_1 }));

    render(
      <CapaPage
        roleLabel="质量工程师"
        capabilities={qeCaps}
        api={{ listCapa, getCapa }}
      />,
    );

    await waitFor(() => {
      expect(listCapa).toHaveBeenCalledWith(
        expect.objectContaining({ pendingEcnOnly: true }),
        expect.anything(),
      );
      expect(getCapa).toHaveBeenCalledWith(SAMPLE_CAPA_1.id, expect.anything());
      expect(screen.getByTestId('qms-ecn-gate-banner')).toBeTruthy();
    });
  });

  it('renders ScarPage with dual-track drawer/full-detail, issue token display, cancel reason gate, role hiding, and typography tweaks', async () => {
    const sampleScar: QmsScarRecord = {
      id: 31,
      scarCode: 'SCAR-2026-0031',
      title: '来料密封圈硬度偏低',
      supplierName: '华东精密密封件厂',
      supplierCode: 'SUP-DEMO-01',
      sourceNcrId: SAMPLE_NCR_1.id,
      sourceNcrCode: SAMPLE_NCR_1.ncrCode,
      partCode: `${'0'.repeat(17)}8`,
      problemDescription: '实测邵氏硬度低于规格下限',
      dueAt: '2026-12-30T00:00:00.000Z',
      status: 'draft',
      containmentAction: '',
      rootCause: '',
      correctiveAction: '',
      preventiveAction: '',
      sqeReviewNote: '',
      rejectCount: 0,
      consecutivePassLots: 0,
      hasActiveReplyToken: false,
      tokenExpiresAt: null,
      cancelReason: '',
      createdByUserId: '4',
      createdByName: '王SQE',
      ownerUserId: '4',
      ownerName: '王SQE',
      rowVersion: 1,
      issuedAt: null,
      repliedAt: null,
      closedAt: null,
      createdAt: '2026-12-10T08:00:00.000Z',
      updatedAt: '2026-12-10T08:00:00.000Z',
    };

    // 1. Viewer sees read-only ledger without write buttons
    const viewerCaps = computeQmsCapabilities(['qms_viewer']);
    render(
      <ScarPage
        roleLabel="质量只读成员"
        capabilities={viewerCaps}
        api={{
          listScar: async () => ({ items: [sampleScar], total: 1, page: 1, pageSize: 50 }),
          getScar: async () => ({ item: sampleScar, sourceNcr: SAMPLE_NCR_1 }),
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('SCAR-2026-0031')).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: /新建供应改善/ })).toBeNull();
    // Typography checks: nowrap on SCAR code, right-align + tabular-nums on consecutivePassLots, no sort button on select column
    const scarCodeEl = screen.getByText('SCAR-2026-0031');
    expect(scarCodeEl.className).toContain('whitespace-nowrap');
    const lotsHeader = screen.getByText('连续合格批次');
    expect(lotsHeader.className).toContain('text-right');
    expect(lotsHeader.className).toContain('tabular-nums');
    const selectHeaderTh = screen.getByText('选择').closest('th');
    expect(selectHeaderTh?.querySelector('button')).toBeNull();
    cleanup();

    // 2. SQE can issue SCAR (sees one-time token) and cancel with ConfirmDangerDialog requiring >= 2 chars
    const sqeCaps = computeQmsCapabilities(['qms_sqe']);
    let currentScar = sampleScar;
    const issueScar = vi.fn(async () => {
      currentScar = {
        ...currentScar,
        status: 'issued',
        hasActiveReplyToken: true,
        tokenExpiresAt: '2026-12-25T00:00:00.000Z',
        rowVersion: 2,
      };
      return {
        item: currentScar,
        replyToken: 'one-time-demo-token-abc123',
        tokenExpiresAt: '2026-12-25T00:00:00.000Z',
      };
    });
    const cancelScar = vi.fn(async ({ reason }: { scarId: number; reason: string }) => {
      currentScar = { ...currentScar, status: 'cancelled', cancelReason: reason, rowVersion: 3 };
      return { item: currentScar };
    });

    render(
      <ScarPage
        roleLabel="供应质量工程师"
        capabilities={sqeCaps}
        api={{
          listScar: async () => ({ items: [currentScar], total: 1, page: 1, pageSize: 50 }),
          getScar: async () => ({ item: currentScar, sourceNcr: SAMPLE_NCR_1 }),
          issueScar,
          cancelScar,
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('华东精密密封件厂')).toBeTruthy();
    });

    // Click row -> opens DetailDrawer
    fireEvent.click(screen.getByText('华东精密密封件厂'));
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: /下发供应改善/ })));

    await waitFor(() => {
      expect(issueScar).toHaveBeenCalledWith({ scarId: 31, expectedVersion: 1 });
      expect(screen.getByTestId('qms-scar-issued-token').textContent).toContain('one-time-demo-token-abc123');
    });

    fireEvent.click(await screen.findByRole('button', { name: '重新签发外部令牌' }));
    await waitFor(() => expect(issueScar).toHaveBeenLastCalledWith({ scarId: 31, expectedVersion: 2 }));
    await waitFor(() => expect((screen.getByRole('button', { name: '重新签发外部令牌' }) as HTMLButtonElement).disabled).toBe(false));

    // Click cancel -> ConfirmDangerDialog enforces >= 2 chars reason
    fireEvent.click(screen.getByRole('button', { name: /作废单据/ }));
    const confirmCancelBtn = await waitFor(() => screen.getByRole('button', { name: '确认作废' }));
    fireEvent.click(confirmCancelBtn);
    await waitFor(() => {
      expect(screen.getByTestId('qms-scar-cancel-error')).toBeTruthy();
    });
    expect(cancelScar).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/作废原因/), { target: { value: '重复录入合并处理' } });
    fireEvent.click(confirmCancelBtn);
    await waitFor(() => {
      expect(cancelScar).toHaveBeenCalledWith({
        scarId: 31,
        reason: '重复录入合并处理',
        expectedVersion: 2,
      });
    });
  });

  it('wires server-side pagination controls on NcrPage and resets to page 1 on filter change', async () => {
    window.history.replaceState({}, '', '/qms/ncr');
    const qeCaps = computeQmsCapabilities(['qms_qe']);
    const listNcr = vi.fn(async (params?: { page?: number; pageSize?: number }) => ({
      items: [SAMPLE_NCR_1],
      total: 120,
      page: params?.page ?? 1,
      pageSize: params?.pageSize ?? 50,
    }));

    render(
      <NcrPage
        roleLabel="质量工程师"
        capabilities={qeCaps}
        api={{ listNcr }}
      />,
    );

    await waitFor(() => {
      expect(listNcr).toHaveBeenCalledWith(
        expect.objectContaining({ page: 1, pageSize: 50 }),
        expect.anything(),
      );
    });

    const nextBtn = await waitFor(() => screen.getByRole('button', { name: '下一页' }));
    fireEvent.click(nextBtn);

    await waitFor(() => {
      expect(listNcr).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2, pageSize: 50 }),
        expect.anything(),
      );
    });

    // Changing search resets page back to 1
    const searchInput = screen.getByPlaceholderText(/搜索单号/);
    fireEvent.change(searchInput, { target: { value: 'MAT-EX' } });

    await waitFor(() => {
      expect(listNcr).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: 'MAT-EX', page: 1, pageSize: 50 }),
        expect.anything(),
      );
    });
  });

  it('supports TrainingPage dual views (mine/matrix), Scheme B sign-off drawer with changeSummary, evidence export, and pagination', async () => {
    const docCtrlCaps = computeQmsCapabilities(['qms_doc_ctrl']);
    const pendingTask: QmsTrainingTaskRecord = {
      id: 911,
      docId: 511,
      docCode: 'SOP-EX-009',
      docName: '隔爆面粗糙度复测作业规范',
      docVersion: 'V3.1',
      source: 'qms_sop',
      effectiveAt: '2026-04-12T08:00:00.000Z',
      changeSummary: '密封槽粗糙度 Ra 上限由 3.2 收紧至 1.6',
      publishedByName: '林文控',
      assigneeUserId: '4',
      status: 'pending',
      dueAt: '2026-04-25T08:00:00.000Z',
      signedAt: null,
      signedByUserId: null,
      signedByName: '',
      ackNote: '',
      rowVersion: 1,
      createdAt: '2026-04-12T08:00:00.000Z',
      updatedAt: '2026-04-12T08:00:00.000Z',
    };
    const signedTask: QmsTrainingTaskRecord = {
      ...pendingTask,
      status: 'signed',
      signedAt: '2026-04-13T09:30:00.000Z',
      signedByUserId: '4',
      signedByName: '林文控',
      ackNote: '已熟读变更要点',
      rowVersion: 2,
    };
    const matrixRow: QmsTrainingMatrixRow = {
      docId: 511,
      docCode: 'SOP-EX-009',
      docName: '隔爆面粗糙度复测作业规范',
      docVersion: 'V3.1',
      source: 'qms_sop',
      effectiveAt: '2026-04-12T08:00:00.000Z',
      changeSummary: '密封槽粗糙度 Ra 上限由 3.2 收紧至 1.6',
      publishedByName: '林文控',
      publishedAt: '2026-04-12T08:00:00.000Z',
      totalAssignees: 4,
      signedCount: 3,
      pendingCount: 1,
      overdueCount: 0,
      completionRate: 75,
      tasks: [pendingTask],
    };

    const listTasks = vi.fn(async (params?: { page?: number; pageSize?: number }) => ({
      items: [pendingTask],
      total: 45,
      page: params?.page ?? 1,
      pageSize: params?.pageSize ?? 20,
    }));
    const signTask = vi.fn(async () => ({ item: signedTask, alreadySigned: false }));
    const getMatrix = vi.fn(async () => ({
      items: [matrixRow],
      total: 1,
      page: 1,
      pageSize: 20,
    }));
    const exportEvidence = vi.fn(async () => ({
      exportedAt: '2026-04-14T10:00:00.000Z',
      docId: null,
      totalRecords: 4,
      items: [],
    }));

    render(
      <TrainingPage
        roleLabel="体系文控"
        capabilities={docCtrlCaps}
        api={{ listTasks, signTask, getMatrix, exportEvidence }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('SOP-EX-009')).toBeTruthy();
    });

    // Pagination next page triggers listTasks(page: 2)
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    await waitFor(() => {
      expect(listTasks).toHaveBeenCalledWith(
        expect.objectContaining({ scope: 'mine', page: 2, pageSize: 20 }),
        expect.anything(),
      );
    });

    // Open Scheme B sign-off drawer -> shows changeSummary before sign button
    fireEvent.click(screen.getByRole('button', { name: '阅读签收' }));
    await waitFor(() => {
      expect(screen.getByTestId('qms-training-change-summary').textContent).toContain('Ra 上限由 3.2 收紧至 1.6');
    });

    fireEvent.change(screen.getByLabelText(/阅读确认备注/), { target: { value: '已熟读变更要点' } });
    fireEvent.click(screen.getByRole('button', { name: /确认已读并签收/ }));
    await waitFor(() => {
      expect(signTask).toHaveBeenCalledWith({
        taskId: 911,
        expectedVersion: 1,
        ackNote: '已熟读变更要点',
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId('qms-training-signed-receipt').textContent).toContain('林文控');
    });

    // Close drawer via dedicated 「完成返回」 button
    fireEvent.click(screen.getByRole('button', { name: '完成返回' }));
    await waitFor(() => {
      expect(screen.queryByTestId('qms-training-sign-drawer')).toBeNull();
    });

    // Switch to 「签收矩阵」 tab -> renders matrix & triggers exportEvidence
    fireEvent.click(screen.getByRole('tab', { name: '签收矩阵' }));
    await waitFor(() => {
      expect(screen.getByTestId('qms-training-matrix-table')).toBeTruthy();
      expect(screen.getByText('75%')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /导出全量举证/ }));
    await waitFor(() => {
      expect(exportEvidence).toHaveBeenCalled();
      expect(screen.getByTestId('qms-training-evidence-preview')).toBeTruthy();
    });
  });
});
