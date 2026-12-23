// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { computeQmsCapabilities } from '../src/shared/roles';
import type {
  QmsDashboardSummary,
  QmsDecisionProof,
  QmsFirstLotTrack,
  QmsInspectionAnalytics,
  QmsInspectionRecord,
  QmsInspectionSuggestion,
  QmsNcrRecord,
  QmsPartPlmContext,
  QmsSipTemplate,
} from '../src/shared/types';
import { DashboardPage } from '../src/client/pages/DashboardPage';
import { DashboardAnalyticsPanel } from '../src/client/pages/DashboardAnalyticsPanel';
import { DashboardProofsPanel } from '../src/client/pages/DashboardProofsPanel';
import { InspectionsPage, type InspectionsPageApi } from '../src/client/pages/InspectionsPage';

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

const SAMPLE_SIP: QmsSipTemplate = {
  id: 1,
  sipCode: 'SIP-2026-0001',
  partCode: 'MAT-EX-101',
  partCategory: '隔爆外壳',
  stage: 'iqc',
  aqlLevel: 'AQL 0.65',
  inspectionMode: 'normal',
  exProofRequired: true,
  itemsJson: [{ name: '壁厚', spec: '2.0 ± 0.1 mm', minVal: 1.9, maxVal: 2.1, unit: 'mm' }],
  status: 'active',
  createdBy: '质量工程师',
  rowVersion: 1,
};

const SAMPLE_INSPECTION_FAIL: QmsInspectionRecord = {
  id: 101,
  inspectionCode: 'INS-2026-0101',
  stage: 'iqc',
  sipId: 1,
  partCode: 'MAT-EX-101',
  partName: '防爆壳体组件',
  lotNo: 'LOT-202612-01',
  supplierName: '精密机加厂',
  productLine: 'electroacoustic',
  sampleQty: 20,
  defectQty: 2,
  defectCategory: '壁厚超差',
  measurementsJson: [{ name: '壁厚', spec: '2.0 ± 0.1 mm', actual: 1.72, pass: false }],
  verdict: 'fail',
  ruleMode: 'tightened',
  exProof: true,
  linkedNcrId: null,
  linkedNcrCode: null,
  proofId: 501,
  proofCode: 'PRF-2026-0501',
  inspectorName: '质量工程师',
  inspectedAt: '2026-12-18T08:00:00.000Z',
  rowVersion: 1,
};

const SAMPLE_PROOF: QmsDecisionProof = {
  id: 501,
  proofCode: 'PRF-2026-0501',
  decisionType: 'inspection_release',
  subjectType: 'qms_inspections',
  subjectId: 101,
  subjectCode: 'INS-2026-0101',
  ruleVersion: 'qms-rule-v2.0.0',
  trustLevel: 'constitutional_proven',
  verdict: 'blocked',
  inputSnapshotJson: { partCode: 'MAT-EX-101', lotNo: 'LOT-202612-01', exProof: true },
  checksJson: { failedItems: ['壁厚'], verdict: 'fail' },
  canonicalSha256: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2',
  issuedBy: '质量工程师',
  issuedAt: '2026-12-18T08:00:00.000Z',
};

const SAMPLE_TRACK: QmsFirstLotTrack = {
  id: 301,
  trackCode: 'LOT-2026-0301',
  ecnCode: 'ECN-2026-0088',
  capaId: 21,
  capaCode: 'CAPA-2026-0021',
  partCode: 'MAT-EX-101',
  lotNo: 'LOT-202612-01',
  inspectionId: null,
  inspectionCode: null,
  passRatePct: null,
  verdict: 'pending',
  verifiedBy: null,
  verifiedAt: null,
  notes: '变更后首批次验证',
  rowVersion: 1,
};

const SAMPLE_DASHBOARD_SUMMARY: QmsDashboardSummary = {
  openNcrCount: 3,
  explosionProofRedCount: 1,
  openCapaCount: 2,
  pendingEcnCapaCount: 1,
  openScarCount: 1,
  overdueScarCount: 0,
  pendingTrainingCount: 4,
  trainingCompletionRate: 80,
  totalNcrCount: 10,
  totalCapaCount: 5,
  totalScarCount: 3,
  highPriorityAlerts: [],
  ecnGatePulses: [],
};

const EMPTY_ANALYTICS: QmsInspectionAnalytics = {
  total: 0,
  passed: 0,
  passRatePct: null,
  sampleQty: 0,
  defectQty: 0,
  yieldPct: null,
  trustLevel: 'empirical_estimate',
  byStage: [
    { stage: 'iqc', total: 0, passed: 0, passRatePct: null, sampleQty: 0, defectQty: 0, yieldPct: null, trustLevel: 'empirical_estimate' },
    { stage: 'ipqc', total: 0, passed: 0, passRatePct: null, sampleQty: 0, defectQty: 0, yieldPct: null, trustLevel: 'empirical_estimate' },
    { stage: 'oqc', total: 0, passed: 0, passRatePct: null, sampleQty: 0, defectQty: 0, yieldPct: null, trustLevel: 'empirical_estimate' },
  ],
  monthlyTrend: [],
  byProductLine: [],
  pareto: [],
};

const REAL_ANALYTICS: QmsInspectionAnalytics = {
  total: 12,
  passed: 10,
  passRatePct: 83.33,
  sampleQty: 200,
  defectQty: 6,
  yieldPct: 97,
  trustLevel: 'certified_rule',
  byStage: [
    { stage: 'iqc', total: 6, passed: 5, passRatePct: 83.33, sampleQty: 100, defectQty: 4, yieldPct: 96, trustLevel: 'certified_rule' },
    { stage: 'ipqc', total: 4, passed: 3, passRatePct: 75, sampleQty: 60, defectQty: 2, yieldPct: 96.67, trustLevel: 'empirical_estimate' },
    { stage: 'oqc', total: 2, passed: 2, passRatePct: 100, sampleQty: 40, defectQty: 0, yieldPct: 100, trustLevel: 'empirical_estimate' },
  ],
  monthlyTrend: [],
  byProductLine: [
    { productLine: 'electroacoustic', total: 4, passed: 4, passRatePct: 100, sampleQty: 80, defectQty: 0, yieldPct: 100, trustLevel: 'empirical_estimate' },
    { productLine: 'acoustic_imaging', total: 3, passed: 2, passRatePct: 66.67, sampleQty: 40, defectQty: 3, yieldPct: 92.5, trustLevel: 'empirical_estimate' },
    { productLine: 'noise', total: 2, passed: 2, passRatePct: 100, sampleQty: 30, defectQty: 0, yieldPct: 100, trustLevel: 'empirical_estimate' },
    { productLine: 'daq', total: 2, passed: 1, passRatePct: 50, sampleQty: 30, defectQty: 3, yieldPct: 90, trustLevel: 'empirical_estimate' },
    { productLine: 'sensor', total: 1, passed: 1, passRatePct: 100, sampleQty: 20, defectQty: 0, yieldPct: 100, trustLevel: 'empirical_estimate' },
  ],
  pareto: [
    { defectCategory: '壁厚超差', defectQty: 4, cumulativePct: 66.67, trustLevel: 'empirical_estimate' },
    { defectCategory: '密封圈划伤', defectQty: 2, cumulativePct: 100, trustLevel: 'empirical_estimate' },
  ],
};

describe('QMS Phase 2A-2 InspectionsPage & DashboardPage extensions', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each([
    {
      tab: '检验执行', action: 'listInspections', code: 'inspectionCode', row: SAMPLE_INSPECTION_FAIL,
      headers: ['抽检数', '不良数'],
      facets: [
        ['检验阶段', '来料检验 (IQC)', 'stage', 'iqc'],
        ['判定结论', '不合格', 'verdict', 'fail'],
        ['防爆要求', '防爆件', 'exProof', 'true'],
      ],
    },
    {
      tab: 'SIP 模板', action: 'listSipTemplates', code: 'sipCode', row: SAMPLE_SIP,
      headers: [], facets: [['检验阶段', '过程检验 (IPQC)', 'stage', 'ipqc']],
    },
    {
      tab: '首批追踪', action: 'listFirstLotTracks', code: 'trackCode', row: { ...SAMPLE_TRACK, passRatePct: 90 },
      headers: ['首批良率'], facets: [['核验结论', '待验证', 'verdict', 'pending']],
    },
  ])('queries, retries and pages $tab on the server with single-value filters', async ({
    tab, action, code, row, headers, facets,
  }) => {
    const requests: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      const [path, query] = url.split('?');
      if (path !== '/api/qmsWorkbench:' + action) {
        return Response.json({ items: [], total: 0, page: 1, pageSize: 20 });
      }
      requests.push(url);
      if (requests.length === 1) throw new Error('台账请求失败');
      const page = Number(new URLSearchParams(query).get('page'));
      return Response.json({
        items: [{ ...row, [code]: 'ROW-' + requests.length }], total: 25, page, pageSize: 20,
      });
    });
    render(<InspectionsPage capabilities={computeQmsCapabilities(['qms_engineer'])} />);
    const button = (name: string | RegExp) => screen.getByRole('button', { name });
    if (tab !== '检验执行') fireEvent.click(screen.getByRole('tab', { name: tab }));
    expect((await screen.findByRole('alert')).textContent).toContain('台账请求失败');
    let count = 1;
    const check = async (page: number, filters: Record<string, string>) => {
      await screen.findByText('ROW-' + ++count);
      expect(requests).toHaveLength(count);
      expect(Object.fromEntries(new URLSearchParams(requests.at(-1)!.split('?')[1]))).toEqual({
        ...filters, page: String(page), pageSize: '20',
      });
      expect(screen.getByText(/^(?:(?:共|筛选出)\s*)?25\s*[项条]$/)).toBeTruthy();
      expect(document.querySelector('button button')).toBeNull();
    };
    fireEvent.click(button('重试'));
    await check(1, {});
    expect(screen.queryByRole('alert')).toBeNull();
    for (const name of headers) {
      expect(screen.getByRole('columnheader', { name }).getAttribute('align')).toBe('right');
    }
    if (tab === '首批追踪') expect(screen.getByText('90.0%')).toBeTruthy();
    fireEvent.click(button('下一页'));
    await check(2, {});
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '  关键字  ' } });
    const filters: Record<string, string> = { keyword: '关键字' };
    await check(1, filters);
    for (const [label, option, key, value] of facets) {
      fireEvent.click(button('下一页'));
      await check(2, filters);
      fireEvent.click(button(new RegExp('^' + label)));
      fireEvent.click(await screen.findByRole('option', { name: option }));
      filters[key] = value;
      await check(1, filters);
    }
    if (tab === '检验执行') {
      fireEvent.click(screen.getByRole('option', { name: '非防爆件' }));
      filters.exProof = 'false';
      await check(1, filters);
    }
    fireEvent.click(button('刷新'));
    await check(1, filters);
    fireEvent.click(button('下一页'));
    await check(2, filters);
    fireEvent.click(button('重置'));
    await check(1, {});
  });

  it('loads active SIP choices independently of the template tab search and stage', async () => {
    const listSipTemplates = vi.fn<InspectionsPageApi['listSipTemplates']>(
      async (params) => ({
        items: params?.status === 'active' ? [SAMPLE_SIP] : [],
        total: params?.status === 'active' ? 1 : 0, page: 1, pageSize: 20,
      }),
    );
    render(<InspectionsPage capabilities={computeQmsCapabilities(['qms_engineer'])} api={{
      listInspections: async () => ({ items: [], total: 0, page: 1, pageSize: 20 }), listSipTemplates,
    }} />);
    fireEvent.click(screen.getByRole('tab', { name: 'SIP 模板' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'missing' } });
    fireEvent.click(screen.getByRole('button', { name: /^检验阶段/ }));
    fireEvent.click(await screen.findByRole('option', { name: '出货检验 (OQC)' }));
    await screen.findByText('没有匹配的记录');
    fireEvent.click(screen.getByRole('button', { name: '登记检验批次' }));
    await selectDropdownOption('选择 SIP 模板', /SIP-2026-0001/);
    expect(listSipTemplates).toHaveBeenLastCalledWith({ status: 'active', page: 1, pageSize: 100 }, expect.any(AbortSignal));
    expect((within(screen.getByRole('dialog')).getByLabelText('物料编码') as HTMLInputElement).value).toBe(SAMPLE_SIP.partCode);
  });

  it('switches 3 tabs on InspectionsPage, verifies decision proof and escalates failed inspection to NCR', async () => {
    const verifyDecisionProof = vi.fn(async () => ({
      valid: true,
      expectedSha256: SAMPLE_PROOF.canonicalSha256,
      actualSha256: SAMPLE_PROOF.canonicalSha256,
      ruleVersion: SAMPLE_PROOF.ruleVersion,
      trustLevel: 'constitutional_proven' as const,
    }));
    const escalateInspectionToNcr = vi.fn(async () => ({
      item: { ...SAMPLE_INSPECTION_FAIL, linkedNcrId: 88, linkedNcrCode: 'NCR-2026-0088', rowVersion: 2 },
      ncr: { id: 88, ncrCode: 'NCR-2026-0088' } as QmsNcrRecord,
    }));
    const suggestInspectionMode = vi.fn(async () => ({
      suggestedMode: 'tightened' as const,
      sampleSize: 6,
      recentFailCount: 2,
      trustLevel: 'certified_rule' as const,
    }));
    const verifyFirstLotTrack = vi.fn(async () => ({
      item: {
        ...SAMPLE_TRACK,
        inspectionId: 101,
        inspectionCode: 'INS-2026-0101',
        passRatePct: 90,
        verdict: 'passed' as const,
        verifiedBy: '质量工程师',
        verifiedAt: '2026-12-18T10:00:00.000Z',
        rowVersion: 2,
      },
    }));

    render(
      <InspectionsPage
        roleLabel="质量工程师"
        capabilities={computeQmsCapabilities(['qms_engineer'])}
        api={{
          listInspections: async () => ({ items: [SAMPLE_INSPECTION_FAIL], total: 1, page: 1, pageSize: 20 }),
          getDecisionProof: async () => ({ item: SAMPLE_PROOF }),
          verifyDecisionProof,
          escalateInspectionToNcr,
          listSipTemplates: async () => ({ items: [SAMPLE_SIP], total: 1, page: 1, pageSize: 20 }),
          suggestInspectionMode,
          listFirstLotTracks: async () => ({ items: [SAMPLE_TRACK], total: 1, page: 1, pageSize: 20 }),
          verifyFirstLotTrack,
        }}
      />,
    );

    // Strictly 1 page heading and 3 top-level tabs
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('tab', { name: '检验执行' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'SIP 模板' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '首批追踪' })).toBeTruthy();

    // Open inspection detail drawer
    fireEvent.click(await screen.findByText('INS-2026-0101'));
    const drawer = await screen.findByTestId('qms-inspection-detail-drawer');
    expect(within(drawer).getByText('壁厚')).toBeTruthy();
    expect(within(drawer).getByText('PRF-2026-0501')).toBeTruthy();
    expect(within(drawer).getByText('宪法已证')).toBeTruthy();

    // Verify decision proof
    fireEvent.click(within(drawer).getByRole('button', { name: '复算验签' }));
    expect(await within(drawer).findByText(/验签通过/)).toBeTruthy();
    expect(verifyDecisionProof).toHaveBeenCalledWith({ id: 501 });

    // Escalate failed inspection to NCR
    fireEvent.click(within(drawer).getByRole('button', { name: '一键直转 NCR' }));
    expect(await within(drawer).findByText('NCR-2026-0088')).toBeTruthy();
    expect(escalateInspectionToNcr).toHaveBeenCalledWith({ id: 101, expectedVersion: 1 });

    // Close drawer via Escape key (avoids ambiguous close button)
    fireEvent.keyDown(document, { key: 'Escape' });

    // Switch to SIP tab & query dynamic suggestion
    fireEvent.click(screen.getByRole('tab', { name: 'SIP 模板' }));
    expect(await screen.findByText('SIP-2026-0001')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('物料编码'), { target: { value: 'MAT-EX-101' } });
    fireEvent.click(screen.getByRole('button', { name: '查询加严建议' }));
    const suggestionBox = await screen.findByTestId('qms-sip-suggestion-result');
    expect(within(suggestionBox).getByText('加严检验')).toBeTruthy();
    expect(within(suggestionBox).getByText('已认证规则')).toBeTruthy();
    expect(suggestInspectionMode).toHaveBeenCalledWith(
      {
        partCode: 'MAT-EX-101',
        stage: 'iqc',
        exProofRequired: false,
      },
      expect.any(AbortSignal),
    );

    // Switch to First-Lot tab & verify passRatePct
    fireEvent.click(screen.getByRole('tab', { name: '首批追踪' }));
    fireEvent.click(await screen.findByText('LOT-2026-0301'));
    const trackDrawer = await screen.findByTestId('qms-first-lot-detail-drawer');
    fireEvent.change(within(trackDrawer).getByLabelText('检验单号'), {
      target: { value: 'INS-2026-0101' },
    });
    fireEvent.click(within(trackDrawer).getByRole('button', { name: '核验首批良率' }));
    expect(await screen.findByText(/首批良率 90%/)).toBeTruthy();
    expect(verifyFirstLotTrack).toHaveBeenCalledWith({
      id: 301,
      expectedVersion: 1,
      inspectionCode: 'INS-2026-0101',
      notes: '变更后首批次验证',
    });
  });

  it('creates an inspection via drawer with createInspection payload', async () => {
    const createInspection = vi.fn(async () => ({ item: SAMPLE_INSPECTION_FAIL }));
    render(
      <InspectionsPage
        roleLabel="质量管理员"
        capabilities={computeQmsCapabilities(['qms_admin'])}
        api={{
          listInspections: async () => ({ items: [], total: 0, page: 1, pageSize: 20 }),
          listSipTemplates: async () => ({ items: [SAMPLE_SIP], total: 1, page: 1, pageSize: 20 }),
          createInspection,
        }}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: '登记检验批次' }));
    fireEvent.change(await screen.findByLabelText('物料编码'), { target: { value: 'MAT-EX-101' } });
    fireEvent.change(screen.getByLabelText('批次号'), { target: { value: 'LOT-202612-09' } });
    fireEvent.click(screen.getByRole('button', { name: '提交检验记录' }));

    await waitFor(() => expect(createInspection).toHaveBeenCalledOnce());
    expect(createInspection).toHaveBeenCalledWith(
      expect.objectContaining({
        partCode: 'MAT-EX-101',
        lotNo: 'LOT-202612-09',
        stage: 'iqc',
        sampleQty: 10,
      }),
    );
  });

  it('keeps failed free-form measurements until the actual value and defect count are supplied', async () => {
    const createInspection = vi.fn(async () => ({ item: SAMPLE_INSPECTION_FAIL }));
    const empty = async () => ({ items: [], total: 0, page: 1, pageSize: 20 });
    render(<InspectionsPage
      capabilities={computeQmsCapabilities(['qms_engineer'])}
      api={{ listInspections: empty, listSipTemplates: empty, createInspection }}
    />);
    fireEvent.click(await screen.findByRole('button', { name: '登记检验批次' }));
    fireEvent.change(await screen.findByLabelText('物料编码'), { target: { value: 'PART-A' } });
    fireEvent.change(screen.getByLabelText('批次号'), { target: { value: 'LOT-A' } });
    fireEvent.click(screen.getByRole('button', { name: '添加检验项' }));
    fireEvent.change(screen.getByLabelText('项目名称'), { target: { value: '外观' } });
    const submit = screen.getByRole('button', { name: '提交检验记录' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('外观定性合格'));
    expect(screen.getByText('定性判定：不合格')).toBeTruthy();
    expect((screen.getByLabelText('不良数量') as HTMLInputElement).value).toBe('0');
    expect(screen.getByRole('alert').textContent).toMatch(/实测值.*不良数量必须大于 0/);
    fireEvent.submit(submit.form!);
    expect(createInspection).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('实测值'), { target: { value: '划痕' } });
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('不良数量'), { target: { value: '1' } });
    fireEvent.click(submit);
    await waitFor(() => expect(createInspection).toHaveBeenCalledOnce());
    expect(createInspection).toHaveBeenCalledWith(expect.objectContaining({
      defectQty: 1, measurementsJson: [{ name: '外观', spec: '', actual: '划痕', pass: false }],
    }));
  });

  it.each(['qms_viewer', 'qms_auditor'])('hides all write buttons for read-only role %s', async (role) => {
    render(
      <InspectionsPage
        roleLabel="质量只读成员"
        capabilities={computeQmsCapabilities([role])}
        api={{
          listInspections: async () => ({ items: [SAMPLE_INSPECTION_FAIL], total: 1, page: 1, pageSize: 20 }),
          getDecisionProof: async () => ({ item: SAMPLE_PROOF }),
          listSipTemplates: async () => ({ items: [SAMPLE_SIP], total: 1, page: 1, pageSize: 20 }),
          listFirstLotTracks: async () => ({ items: [SAMPLE_TRACK], total: 1, page: 1, pageSize: 20 }),
        }}
      />,
    );

    expect(await screen.findByText('INS-2026-0101')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '登记检验批次' })).toBeNull();

    fireEvent.click(screen.getByText('INS-2026-0101'));
    const drawer = await screen.findByTestId('qms-inspection-detail-drawer');
    expect(within(drawer).queryByRole('button', { name: '一键直转 NCR' })).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });

    fireEvent.click(screen.getByRole('tab', { name: 'SIP 模板' }));
    expect(await screen.findByText('SIP-2026-0001')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '新建 SIP 模板' })).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: '首批追踪' }));
    expect(await screen.findByText('LOT-2026-0301')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '新建首批追踪' })).toBeNull();
  });

  it('renders DashboardPage 3 tabs: analytics empty state with empirical_estimate notice, real data, and decision proofs verification', async () => {
    const verifyDecisionProof = vi.fn(async () => ({
      valid: true,
      expectedSha256: SAMPLE_PROOF.canonicalSha256,
      actualSha256: SAMPLE_PROOF.canonicalSha256,
      ruleVersion: SAMPLE_PROOF.ruleVersion,
      trustLevel: 'constitutional_proven' as const,
    }));

    // 1. Empty analytics state
    const { unmount } = render(
      <DashboardPage
        summaryFetcher={async () => SAMPLE_DASHBOARD_SUMMARY}
        analyticsFetcher={async () => EMPTY_ANALYTICS}
        AnalyticsPanel={DashboardAnalyticsPanel}
        ProofsPanel={DashboardProofsPanel}
        proofsApi={{
          listDecisionProofs: async () => ({ items: [SAMPLE_PROOF], total: 1, page: 1, pageSize: 20 }),
          verifyDecisionProof,
        }}
      />,
    );

    expect(await screen.findByText('在途不合格品 (NCR)')).toBeTruthy();
    expect(screen.getByRole('tab', { name: '态势总览' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '良率柏拉图' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '裁决凭证' })).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: '良率柏拉图' }));
    const emptyAnalytics = await screen.findByTestId('qms-dashboard-analytics-empty');
    expect(within(emptyAnalytics).getByText('经验参考或估算')).toBeTruthy();

    // Switch to Decision Proofs tab and verify proof
    fireEvent.click(screen.getByRole('tab', { name: '裁决凭证' }));
    fireEvent.click(await screen.findByText('PRF-2026-0501'));
    const proofBlock = await screen.findByTestId('qms-decision-proof-block');
    expect(within(proofBlock).getByText('检验批次放行')).toBeTruthy();
    fireEvent.click(within(proofBlock).getByRole('button', { name: '复算验签' }));
    expect(await within(proofBlock).findByText(/验签通过/)).toBeTruthy();
    expect(verifyDecisionProof).toHaveBeenCalledWith({ id: 501 });

    unmount();

    // 2. Real analytics data state
    render(
      <DashboardPage
        summaryFetcher={async () => SAMPLE_DASHBOARD_SUMMARY}
        analyticsFetcher={async () => REAL_ANALYTICS}
        AnalyticsPanel={DashboardAnalyticsPanel}
        ProofsPanel={DashboardProofsPanel}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: '良率柏拉图' }));
    const analytics = await screen.findByTestId('qms-dashboard-analytics');
    expect(within(analytics).getByText('已认证规则')).toBeTruthy();
    expect(within(analytics).getByText('壁厚超差')).toBeTruthy();
    expect(within(analytics).getByText('电声')).toBeTruthy();
    expect(within(analytics).getByText('声像')).toBeTruthy();
    expect(within(analytics).getByText('噪声')).toBeTruthy();
    expect(within(analytics).getByText('数采')).toBeTruthy();
    expect(within(analytics).getByText('传感')).toBeTruthy();
    expect(analytics.textContent).not.toContain('electroacoustic');
    expect(analytics.textContent).not.toContain('certified_rule');
  });
});

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function selectDropdownOption(label: string, optionName: string | RegExp) {
  const trigger = screen.getByRole('combobox', { name: label });
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  const option = await waitFor(() => screen.getByRole('option', { name: optionName }));
  fireEvent.click(option);
}

const SIP_PART_A_EX: QmsSipTemplate = {
  ...SAMPLE_SIP,
  id: 11,
  sipCode: 'SIP-A-EX',
  partCode: 'PART-A',
  exProofRequired: true,
  itemsJson: [],
};

const SIP_PART_A_NORMAL: QmsSipTemplate = {
  ...SAMPLE_SIP,
  id: 12,
  sipCode: 'SIP-A-NORMAL',
  partCode: 'PART-A',
  exProofRequired: false,
  itemsJson: [],
};

const SIP_PART_B_NORMAL: QmsSipTemplate = {
  ...SAMPLE_SIP,
  id: 13,
  sipCode: 'SIP-B-NORMAL',
  partCode: 'PART-B',
  exProofRequired: false,
  itemsJson: [],
};

const INSPECTION_ROW_A: QmsInspectionRecord = {
  ...SAMPLE_INSPECTION_FAIL,
  id: 201,
  inspectionCode: 'INS-2026-0201',
  partCode: 'PART-A',
  exProof: true,
  proofId: 601,
  proofCode: 'PRF-2026-0601',
};

const INSPECTION_ROW_B: QmsInspectionRecord = {
  ...SAMPLE_INSPECTION_FAIL,
  id: 202,
  inspectionCode: 'INS-2026-0202',
  partCode: 'PART-B',
  exProof: false,
  verdict: 'pass',
  defectQty: 0,
  proofId: 602,
  proofCode: 'PRF-2026-0602',
};

describe('InspectionsPage PLM & suggestion race-condition and ex-proof lock isolation', () => {
  afterEach(() => {
    cleanup();
  });

  it('1. aborts stale PLM lookup when partCode changes A->B and prevents late exProof response from polluting B or payload', async () => {
    const reqA = createDeferred<QmsPartPlmContext>();
    const signals: AbortSignal[] = [];
    const lookupPartPlmContext = vi.fn((partCode: string, signal?: AbortSignal) => {
      if (signal) signals.push(signal);
      if (partCode === 'PART-A') return reqA.promise;
      return Promise.resolve({ exProof: false, evidence: [], affectedProducts: [] });
    });
    const createInspection = vi.fn(async () => ({ item: INSPECTION_ROW_B }));

    render(
      <InspectionsPage
        capabilities={computeQmsCapabilities(['qms_engineer'])}
        api={{
          listInspections: async () => ({ items: [], total: 0, page: 1, pageSize: 20 }),
          listSipTemplates: async () => ({ items: [], total: 0, page: 1, pageSize: 20 }),
          lookupPartPlmContext,
          createInspection,
        }}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: '登记检验批次' }));
    const partInput = await screen.findByLabelText('物料编码');
    fireEvent.change(partInput, { target: { value: 'PART-A' } });
    fireEvent.change(screen.getByLabelText('批次号'), { target: { value: 'LOT-B-01' } });

    // Start PLM lookup for PART-A
    fireEvent.click(screen.getByRole('button', { name: '同步 PLM 防爆画像' }));
    expect(lookupPartPlmContext).toHaveBeenCalledWith('PART-A', expect.any(AbortSignal));
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(false);

    // Change partCode to PART-B while PART-A is still in-flight
    fireEvent.change(partInput, { target: { value: 'PART-B' } });
    expect(signals[0].aborted).toBe(true);

    // Late resolve of PART-A as exProof=true must NOT pollute PART-B
    await act(async () => {
      reqA.resolve({ exProof: true, evidence: ['防爆隔爆外壳'], affectedProducts: [] });
      await Promise.resolve();
    });

    const exSwitch = screen.getByRole('switch', { name: '防爆安全关键件' }) as HTMLButtonElement;
    expect(exSwitch.getAttribute('aria-checked')).toBe('false');
    expect(exSwitch.disabled).toBe(false);
    expect(screen.queryByText('命中防爆锁')).toBeNull();

    // Submit PART-B and verify payload
    fireEvent.click(screen.getByRole('button', { name: '提交检验记录' }));
    await waitFor(() => expect(createInspection).toHaveBeenCalledOnce());
    expect(createInspection).toHaveBeenCalledWith(
      expect.objectContaining({
        partCode: 'PART-B',
        exProof: false,
      }),
    );
  });

  it('2a. keeps PLM ex-proof lock when unbinding or switching to a same-part non-ex SIP', async () => {
    const lookupPartPlmContext = vi.fn(async () => ({
      exProof: true,
      evidence: ['PLM 防爆属性'],
      affectedProducts: [],
    }));
    const createInspection = vi.fn(async () => ({ item: INSPECTION_ROW_A }));

    render(
      <InspectionsPage
        capabilities={computeQmsCapabilities(['qms_engineer'])}
        api={{
          listInspections: async () => ({ items: [], total: 0, page: 1, pageSize: 20 }),
          listSipTemplates: async () => ({
            items: [SIP_PART_A_EX, SIP_PART_A_NORMAL],
            total: 2,
            page: 1,
            pageSize: 20,
          }),
          lookupPartPlmContext,
          createInspection,
        }}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: '登记检验批次' }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: '选择 SIP 模板' })).toBeTruthy());

    // Bind ex-proof SIP for PART-A, then sync PLM (exProof=true)
    await selectDropdownOption('选择 SIP 模板', /SIP-A-EX/);
    fireEvent.click(screen.getByRole('button', { name: '同步 PLM 防爆画像' }));
    expect(await screen.findByText('命中防爆锁')).toBeTruthy();

    // Switch to same-part non-ex SIP -> PLM lock must remain intact
    await selectDropdownOption('选择 SIP 模板', /SIP-A-NORMAL/);
    const exSwitch = screen.getByRole('switch', { name: '防爆安全关键件' }) as HTMLButtonElement;
    expect(exSwitch.getAttribute('aria-checked')).toBe('true');
    expect(exSwitch.disabled).toBe(true);

    // Unbind SIP -> PLM lock must still remain intact for PART-A
    await selectDropdownOption('选择 SIP 模板', '不绑定 SIP（自由登记）');
    expect(exSwitch.getAttribute('aria-checked')).toBe('true');
    expect(exSwitch.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('批次号'), { target: { value: 'LOT-A-01' } });
    fireEvent.click(screen.getByRole('button', { name: '提交检验记录' }));
    await waitFor(() => expect(createInspection).toHaveBeenCalledOnce());
    expect(createInspection).toHaveBeenCalledWith(
      expect.objectContaining({
        partCode: 'PART-A',
        exProof: true,
      }),
    );
  });

  it('2b. preserves manual ex-proof toggle when changing partCode to B or unbinding SIP', async () => {
    const createInspection = vi.fn(async () => ({ item: INSPECTION_ROW_B }));

    render(
      <InspectionsPage
        capabilities={computeQmsCapabilities(['qms_engineer'])}
        api={{
          listInspections: async () => ({ items: [], total: 0, page: 1, pageSize: 20 }),
          listSipTemplates: async () => ({
            items: [SIP_PART_A_NORMAL],
            total: 1,
            page: 1,
            pageSize: 20,
          }),
          createInspection,
        }}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: '登记检验批次' }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: '选择 SIP 模板' })).toBeTruthy());

    await selectDropdownOption('选择 SIP 模板', /SIP-A-NORMAL/);
    const exSwitch = screen.getByRole('switch', { name: '防爆安全关键件' }) as HTMLButtonElement;
    expect(exSwitch.disabled).toBe(false);
    fireEvent.click(exSwitch);
    expect(exSwitch.getAttribute('aria-checked')).toBe('true');

    // Unbind SIP -> manual ex-proof must remain checked
    await selectDropdownOption('选择 SIP 模板', '不绑定 SIP（自由登记）');
    expect(exSwitch.getAttribute('aria-checked')).toBe('true');
    expect(exSwitch.disabled).toBe(false);

    // Change partCode to PART-B -> manual ex-proof must still remain checked
    fireEvent.change(screen.getByLabelText('物料编码'), { target: { value: 'PART-B' } });
    expect(exSwitch.getAttribute('aria-checked')).toBe('true');
    expect(exSwitch.disabled).toBe(false);

    fireEvent.change(screen.getByLabelText('批次号'), { target: { value: 'LOT-B-MANUAL' } });
    fireEvent.click(screen.getByRole('button', { name: '提交检验记录' }));
    await waitFor(() => expect(createInspection).toHaveBeenCalledOnce());
    expect(createInspection).toHaveBeenCalledWith(
      expect.objectContaining({
        partCode: 'PART-B',
        exProof: true,
      }),
    );
  });

  it('2c. aborts in-flight PART-A PLM lookup when switching to PART-B SIP so late A does not pollute B', async () => {
    const reqA = createDeferred<QmsPartPlmContext>();
    const signals: AbortSignal[] = [];
    const lookupPartPlmContext = vi.fn((_partCode: string, signal?: AbortSignal) => {
      if (signal) signals.push(signal);
      return reqA.promise;
    });
    const createInspection = vi.fn(async () => ({ item: INSPECTION_ROW_B }));

    render(
      <InspectionsPage
        capabilities={computeQmsCapabilities(['qms_engineer'])}
        api={{
          listInspections: async () => ({ items: [], total: 0, page: 1, pageSize: 20 }),
          listSipTemplates: async () => ({
            items: [SIP_PART_B_NORMAL],
            total: 1,
            page: 1,
            pageSize: 20,
          }),
          lookupPartPlmContext,
          createInspection,
        }}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: '登记检验批次' }));
    fireEvent.change(await screen.findByLabelText('物料编码'), { target: { value: 'PART-A' } });
    fireEvent.click(screen.getByRole('button', { name: '同步 PLM 防爆画像' }));
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(false);

    // Switch to PART-B SIP while PART-A lookup is still pending
    await selectDropdownOption('选择 SIP 模板', /SIP-B-NORMAL/);
    expect(signals[0].aborted).toBe(true);

    // Late resolve of PART-A must not pollute PART-B
    await act(async () => {
      reqA.resolve({ exProof: true, evidence: ['防爆'], affectedProducts: [] });
      await Promise.resolve();
    });

    const exSwitch = screen.getByRole('switch', { name: '防爆安全关键件' }) as HTMLButtonElement;
    expect(exSwitch.getAttribute('aria-checked')).toBe('false');
    expect(exSwitch.disabled).toBe(false);
    expect(screen.queryByText('命中防爆锁')).toBeNull();

    fireEvent.change(screen.getByLabelText('批次号'), { target: { value: 'LOT-B-SIP' } });
    fireEvent.click(screen.getByRole('button', { name: '提交检验记录' }));
    await waitFor(() => expect(createInspection).toHaveBeenCalledOnce());
    expect(createInspection).toHaveBeenCalledWith(
      expect.objectContaining({
        partCode: 'PART-B',
        sipId: 13,
        exProof: false,
      }),
    );
  });

  it('3. aborts in-flight PLM lookup on drawer close/reopen (A -> close -> reopen C) without polluting C', async () => {
    const reqA = createDeferred<QmsPartPlmContext>();
    const signals: AbortSignal[] = [];
    const lookupPartPlmContext = vi.fn((_partCode: string, signal?: AbortSignal) => {
      if (signal) signals.push(signal);
      return reqA.promise;
    });
    const createInspection = vi.fn(async () => ({ item: INSPECTION_ROW_B }));

    render(
      <InspectionsPage
        capabilities={computeQmsCapabilities(['qms_engineer'])}
        api={{
          listInspections: async () => ({ items: [], total: 0, page: 1, pageSize: 20 }),
          listSipTemplates: async () => ({ items: [], total: 0, page: 1, pageSize: 20 }),
          lookupPartPlmContext,
          createInspection,
        }}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: '登记检验批次' }));
    fireEvent.change(await screen.findByLabelText('物料编码'), { target: { value: 'PART-A' } });
    fireEvent.click(screen.getByRole('button', { name: '同步 PLM 防爆画像' }));
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(false);

    // Close drawer -> must abort PART-A
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(signals[0].aborted).toBe(true);

    // Reopen drawer and enter PART-C
    fireEvent.click(screen.getByRole('button', { name: '登记检验批次' }));
    fireEvent.change(await screen.findByLabelText('物料编码'), { target: { value: 'PART-C' } });
    fireEvent.change(screen.getByLabelText('批次号'), { target: { value: 'LOT-C-01' } });

    // Late resolve of PART-A must not pollute PART-C
    await act(async () => {
      reqA.resolve({ exProof: true, evidence: ['防爆'], affectedProducts: [] });
      await Promise.resolve();
    });

    const exSwitch = screen.getByRole('switch', { name: '防爆安全关键件' }) as HTMLButtonElement;
    expect(exSwitch.getAttribute('aria-checked')).toBe('false');
    expect(exSwitch.disabled).toBe(false);
    expect(screen.queryByText('命中防爆锁')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '提交检验记录' }));
    await waitFor(() => expect(createInspection).toHaveBeenCalledOnce());
    expect(createInspection).toHaveBeenCalledWith(
      expect.objectContaining({
        partCode: 'PART-C',
        exProof: false,
      }),
    );
  });

  it('4. disables and blocks submission while PLM sync is in-flight, and re-enables after completion or cancellation', async () => {
    const req1 = createDeferred<QmsPartPlmContext>();
    const req2 = createDeferred<QmsPartPlmContext>();
    let callCount = 0;
    const signals: AbortSignal[] = [];
    const lookupPartPlmContext = vi.fn((_partCode: string, signal?: AbortSignal) => {
      if (signal) signals.push(signal);
      callCount += 1;
      return callCount === 1 ? req1.promise : req2.promise;
    });
    const createInspection = vi.fn(async () => ({ item: INSPECTION_ROW_B }));

    render(
      <InspectionsPage
        capabilities={computeQmsCapabilities(['qms_engineer'])}
        api={{
          listInspections: async () => ({ items: [], total: 0, page: 1, pageSize: 20 }),
          listSipTemplates: async () => ({ items: [], total: 0, page: 1, pageSize: 20 }),
          lookupPartPlmContext,
          createInspection,
        }}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: '登记检验批次' }));
    const partInput = await screen.findByLabelText('物料编码');
    fireEvent.change(partInput, { target: { value: 'PART-A' } });
    fireEvent.change(screen.getByLabelText('批次号'), { target: { value: 'LOT-SYNC-01' } });

    // Start sync #1 -> submit button disabled AND direct form submit blocked
    fireEvent.click(screen.getByRole('button', { name: '同步 PLM 防爆画像' }));
    const submitBtn = screen.getByRole('button', { name: '提交检验记录' }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
    fireEvent.submit(submitBtn.form!);
    expect(createInspection).not.toHaveBeenCalled();

    // Complete sync #1 -> submit button re-enabled
    await act(async () => {
      req1.resolve({ exProof: false, evidence: [], affectedProducts: [] });
      await Promise.resolve();
    });
    expect(submitBtn.disabled).toBe(false);

    // Start sync #2, then cancel by editing partCode -> aborted & submit re-enabled
    fireEvent.click(screen.getByRole('button', { name: '同步 PLM 防爆画像' }));
    expect(submitBtn.disabled).toBe(true);
    fireEvent.submit(submitBtn.form!);
    expect(createInspection).not.toHaveBeenCalled();

    fireEvent.change(partInput, { target: { value: 'PART-B' } });
    expect(signals[1].aborted).toBe(true);
    expect(submitBtn.disabled).toBe(false);

    fireEvent.click(submitBtn);
    await waitFor(() => expect(createInspection).toHaveBeenCalledOnce());
    expect(createInspection).toHaveBeenCalledWith(
      expect.objectContaining({
        partCode: 'PART-B',
        exProof: false,
      }),
    );
  });

  it('5. aborts stale detail PLM lookup on row switch (A->B) and stale suggestion query on consecutive A->B queries', async () => {
    const detailReqA = createDeferred<QmsPartPlmContext>();
    const detailReqB = createDeferred<QmsPartPlmContext>();
    const detailSignals: AbortSignal[] = [];
    const lookupPartPlmContext = vi.fn((partCode: string, signal?: AbortSignal) => {
      if (signal) detailSignals.push(signal);
      return partCode === 'PART-A' ? detailReqA.promise : detailReqB.promise;
    });

    const suggestReqA = createDeferred<QmsInspectionSuggestion>();
    const suggestReqB = createDeferred<QmsInspectionSuggestion>();
    const suggestSignals: AbortSignal[] = [];
    const suggestInspectionMode = vi.fn(
      (params: { partCode?: string }, signal?: AbortSignal) => {
        if (signal) suggestSignals.push(signal);
        return params.partCode === 'PART-A' ? suggestReqA.promise : suggestReqB.promise;
      },
    );

    render(
      <InspectionsPage
        capabilities={computeQmsCapabilities(['qms_engineer'])}
        api={{
          listInspections: async () => ({
            items: [INSPECTION_ROW_A, INSPECTION_ROW_B],
            total: 2,
            page: 1,
            pageSize: 20,
          }),
          getDecisionProof: async () => ({ item: SAMPLE_PROOF }),
          lookupPartPlmContext,
          listSipTemplates: async () => ({ items: [SIP_PART_A_EX], total: 1, page: 1, pageSize: 20 }),
          suggestInspectionMode,
        }}
      />,
    );

    // Detail PLM race: open row A, start PLM lookup, switch to row B
    fireEvent.click(await screen.findByText('INS-2026-0201'));
    const drawerA = await screen.findByTestId('qms-inspection-detail-drawer');
    fireEvent.click(within(drawerA).getByRole('button', { name: '核验 PLM 画像' }));
    expect(detailSignals).toHaveLength(1);
    expect(detailSignals[0].aborted).toBe(false);

    // Close A and open B (or switch row)
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(detailSignals[0].aborted).toBe(true);

    fireEvent.click(screen.getByText('INS-2026-0202'));
    const drawerB = await screen.findByTestId('qms-inspection-detail-drawer');
    fireEvent.click(within(drawerB).getByRole('button', { name: '核验 PLM 画像' }));
    expect(detailSignals).toHaveLength(2);

    // Resolve B first, then resolve stale A -> B's result must stay intact
    await act(async () => {
      detailReqB.resolve({ exProof: false, evidence: ['常规件证据B'], affectedProducts: [] });
      await Promise.resolve();
    });
    expect(await within(drawerB).findByText('常规件证据B')).toBeTruthy();

    await act(async () => {
      detailReqA.resolve({ exProof: true, evidence: ['防爆件证据A'], affectedProducts: [] });
      await Promise.resolve();
    });
    expect(within(drawerB).getByText('常规件证据B')).toBeTruthy();
    expect(within(drawerB).queryByText('防爆件证据A')).toBeNull();

    // Close detail drawer and switch to SIP tab for suggestion race
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('tab', { name: 'SIP 模板' }));
    const suggestInput = await screen.findByLabelText('物料编码');

    // Query A
    fireEvent.change(suggestInput, { target: { value: 'PART-A' } });
    fireEvent.click(screen.getByRole('button', { name: '查询加严建议' }));
    expect(suggestSignals).toHaveLength(1);
    expect(suggestSignals[0].aborted).toBe(false);

    // Change to B -> A is immediately aborted, then query B
    fireEvent.change(suggestInput, { target: { value: 'PART-B' } });
    expect(suggestSignals[0].aborted).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '查询加严建议' }));
    expect(suggestSignals).toHaveLength(2);
    expect(suggestSignals[1].aborted).toBe(false);

    // Resolve B, then late-resolve A -> B must not be overwritten by A
    await act(async () => {
      suggestReqB.resolve({
        suggestedMode: 'reduced',
        sampleSize: 10,
        recentFailCount: 0,
        trustLevel: 'certified_rule',
      });
      await Promise.resolve();
    });
    const suggestionBox = await screen.findByTestId('qms-sip-suggestion-result');
    expect(within(suggestionBox).getByText('放宽检验')).toBeTruthy();

    await act(async () => {
      suggestReqA.resolve({
        suggestedMode: 'tightened',
        sampleSize: 3,
        recentFailCount: 2,
        trustLevel: 'empirical_estimate',
      });
      await Promise.resolve();
    });
    expect(within(suggestionBox).getByText('放宽检验')).toBeTruthy();
    expect(within(suggestionBox).queryByText('加严检验')).toBeNull();
  });
});
