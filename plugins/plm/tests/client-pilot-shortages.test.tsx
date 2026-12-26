// @vitest-environment jsdom
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { APIClientLike } from '@nocobase/client';
import { AccessControlProvider } from '../src/client/access-control/AccessControlContext';
import { computeWorkbenchCapabilities } from '../src/shared/access-control';
import { DEFAULT_PILOT_FIELD_POLICY, resolvePilotFieldPermissions } from '../src/shared/doc-rma-pilot/field-policy';
import { IPD_ISSUE_SEVERITY_LABELS, IPD_ISSUE_STATUS_LABELS } from '../src/shared/ipd-ops/types';
import type { PilotBatchListResponse, PilotYieldTrendResponse } from '../src/shared/doc-rma-pilot/index';
import {
  createDocRmaPilotApi,
  DocRmaPilotPanel,
  type DocRmaPilotApiClient,
  type PilotShortageRecord,
} from '../src/client/doc-rma-pilot/index';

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
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  act(() => {
    const proto =
      element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    descriptor?.set?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function click(element: Element | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => {
    (element as HTMLElement).click();
  });
}

const buttonByText = (text: string, rootEl: ParentNode = document) =>
  Array.from(rootEl.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === text || b.textContent?.trim().includes(text),
  );

const drawer = () => document.querySelector('[data-slot="detail-drawer"]');

function makePilotFixtures(): {
  pilotList: PilotBatchListResponse;
  pilotTrend: PilotYieldTrendResponse;
  shortages: PilotShortageRecord[];
} {
  const pilotList: PilotBatchListResponse = {
    voidedCount: 1,
    rows: [
      {
        id: 101,
        batch_code: 'DVT-EX-01',
        run_count: 1,
        remaining_qty: 0,
        project_id: 1,
        project_name: '防爆声学检测仪',
        product_sap_code: '7019991500',
        phase: 'DVT',
        planned_qty: 20,
        built_qty: 20,
        passed_qty: 19,
        first_pass_yield: 95,
        hw_rev: 'V1.2',
        fw_version: 'v2.0.1',
        image_version: '',
        mech_rev: '',
        production_order_code: 'MO-2026-101',
        status: 'building',
        summary_notes: '重点跟踪核心芯片齐套',
        owner_name: 'PMC',
        lock_version: 3,
        created_by_name: '试产负责人',
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-02T00:00:00.000Z',
        shortage_status: 'blocking_shortage',
        shortage_count: 2,
        blocking_shortage_count: 1,
        overdue_shortage_count: 1,
        latest_eta_date: '2026-12-20',
        kitable_qty: 8,
      },
      {
        id: 102,
        batch_code: 'PVT-PARTIAL-02',
        run_count: 0,
        remaining_qty: 10,
        project_id: 1,
        project_name: '防爆声学检测仪',
        product_sap_code: '7019991501',
        phase: 'PVT',
        planned_qty: 10,
        built_qty: 0,
        passed_qty: 0,
        first_pass_yield: 0,
        hw_rev: 'V1.2',
        fw_version: 'v2.0.1',
        image_version: '',
        mech_rev: '',
        production_order_code: '',
        status: 'planned',
        summary_notes: '',
        owner_name: 'PMC',
        lock_version: 1,
        created_by_name: '试产负责人',
        created_at: '2026-12-03T00:00:00.000Z',
        updated_at: '2026-12-03T00:00:00.000Z',
        shortage_status: 'partial_shortage',
        shortage_count: 1,
        blocking_shortage_count: 0,
        overdue_shortage_count: 0,
        latest_eta_date: '2026-12-30',
        kitable_qty: 6,
      },
      {
        id: 103,
        batch_code: 'EVT-KITTED-03',
        run_count: 1,
        remaining_qty: 0,
        project_id: 1,
        project_name: '防爆声学检测仪',
        product_sap_code: '7019991502',
        phase: 'EVT',
        planned_qty: 10,
        built_qty: 10,
        passed_qty: 10,
        first_pass_yield: 100,
        hw_rev: 'V1.0',
        fw_version: 'v1.0.0',
        image_version: '',
        mech_rev: '',
        production_order_code: '',
        status: 'passed',
        summary_notes: '',
        owner_name: 'PMC',
        lock_version: 1,
        created_by_name: '试产负责人',
        created_at: '2026-12-04T00:00:00.000Z',
        updated_at: '2026-12-04T00:00:00.000Z',
        shortage_status: 'kitted',
        shortage_count: 0,
        blocking_shortage_count: 0,
        overdue_shortage_count: 0,
        latest_eta_date: null,
        kitable_qty: 10,
      },
    ],
    total: 3,
    summary: {
      totalPlanned: 40,
      totalBuilt: 30,
      totalPassed: 29,
      avgFirstPassYield: 96.7,
      passedBatchCount: 1,
      holdBatchCount: 0,
      blockingShortageBatchCount: 1,
    },
    projects: [{ id: 1, work_item_id: 'PRJ-EX-01', name: '防爆声学检测仪', status: 'open' }],
  };

  const pilotTrend: PilotYieldTrendResponse = {
    project_id: null,
    product_sap_code: null,
    points: [],
    byPhase: [],
    latestYield: null,
    deltaFromFirst: null,
  };

  const shortages: PilotShortageRecord[] = [
    {
      id: 501,
      pilot_batch_id: 101,
      material_sap_code: 'MAT-FPGA-01',
      material_name: '主控逻辑芯片',
      material_spec: 'BGA-256 工业级',
      required_qty: 20,
      shortage_qty: 12,
      is_blocking: true,
      supply_status: 'in_transit',
      po_number: 'PO-2026-8801',
      eta_date: '2026-12-20',
      follow_up_notes: '等待清关放行',
      substitute_sap_code: null,
      substitute_name: null,
      substitute_note: null,
      linked_issue_id: null,
      urge_count: 1,
      last_urged_at: '2026-12-18T02:00:00.000Z',
      last_urged_by_name: '项目经理',
      last_urge_note: '请优先加急',
      urge_history_json: [],
      created_by_name: 'PMC',
      created_at: '2026-12-10T00:00:00.000Z',
      updated_at: '2026-12-18T02:00:00.000Z',
      days_overdue: 5,
      is_overdue: true,
      ex_proof_locked: false,
    },
    {
      id: 502,
      pilot_batch_id: 101,
      material_sap_code: 'MAT-EX-MIC-02',
      material_name: '本安防爆传感头',
      material_spec: 'Ex ib IIC T4',
      required_qty: 20,
      shortage_qty: 4,
      is_blocking: false,
      supply_status: 'pending_po',
      po_number: '',
      eta_date: '2026-12-28',
      follow_up_notes: '',
      substitute_sap_code: null,
      substitute_name: null,
      substitute_note: null,
      linked_issue_id: null,
      urge_count: 0,
      last_urged_at: null,
      last_urged_by_name: null,
      last_urge_note: null,
      urge_history_json: [],
      created_by_name: 'PMC',
      created_at: '2026-12-11T00:00:00.000Z',
      updated_at: '2026-12-11T00:00:00.000Z',
      days_overdue: 0,
      is_overdue: false,
      ex_proof_locked: true,
    },
  ];

  return { pilotList, pilotTrend, shortages };
}

function makeMockApi(role: string) {
  const fixtures = makePilotFixtures();
  const api: DocRmaPilotApiClient = {
    listDocTemplates: vi.fn(),
    upsertDocTemplate: vi.fn(),
    seedDefaultDocTemplates: vi.fn(),
    allocateDocNo: vi.fn(),
    listDocNumberSequences: vi.fn(),
    listRmaFeedbacks: vi.fn(),
    upsertRmaFeedback: vi.fn(),
    convertRmaToIssue: vi.fn(),
    linkRmaToEcr: vi.fn(),
    getPilotFieldPolicy: vi.fn().mockResolvedValue({
      policy: DEFAULT_PILOT_FIELD_POLICY,
      effective: resolvePilotFieldPermissions([role]),
    }),
    voidPilotBatch: vi.fn(),
    listPilotIssues: vi.fn().mockResolvedValue({
      rows: [],
      severityLabels: IPD_ISSUE_SEVERITY_LABELS,
      statusLabels: IPD_ISSUE_STATUS_LABELS,
    }),
    createPilotIssue: vi.fn(),
    listPilotBatches: vi.fn().mockResolvedValue(fixtures.pilotList),
    upsertPilotBatch: vi.fn(),
    listPilotRuns: vi.fn().mockResolvedValue({ rows: [] }),
    upsertPilotRun: vi.fn(),
    deletePilotRun: vi.fn(),
    listPilotShortages: vi.fn().mockResolvedValue({
      lock_version: 3,
      rows: fixtures.shortages,
    }),
    upsertPilotShortage: vi.fn().mockResolvedValue({
      ...fixtures.shortages[0],
      id: 503,
      lock_version: 4,
    }),
    listPilotShortageSubstitutes: vi.fn().mockResolvedValue({
      lock_version: 3,
      ex_proof_locked: false,
      rows: [{ source: 'bom', substitute_sap_code: 'MAT-FPGA-ALT', substitute_name: '替代逻辑芯片B' }],
    }),
    applyPilotShortageSubstitute: vi.fn().mockResolvedValue({
      ...fixtures.shortages[0],
      supply_status: 'substituted',
      substitute_sap_code: 'MAT-FPGA-ALT',
      substitute_name: '替代逻辑芯片B',
      lock_version: 4,
    }),
    urgePilotShortage: vi.fn().mockResolvedValue({
      ...fixtures.shortages[0],
      urge_count: 2,
      last_urge_note: '产线待料停工',
      lock_version: 4,
    }),
    convertPilotShortageToIssue: vi.fn().mockResolvedValue({
      ...fixtures.shortages[0],
      linked_issue_id: 9001,
      lock_version: 4,
    }),
    getPilotYieldTrend: vi.fn().mockResolvedValue(fixtures.pilotTrend),
  };
  return { api, fixtures };
}

async function renderPilot(role: string, customApi?: DocRmaPilotApiClient) {
  const { api, fixtures } = makeMockApi(role);
  const usedApi = customApi ?? api;
  const roles = [role];
  const profile = {
    userId: '100',
    roles,
    ...computeWorkbenchCapabilities(roles, { rolesVerifiedFromDb: true }),
  };
  await act(async () => {
    root.render(
      <AccessControlProvider initialProfile={profile} skipInitialFetch>
        <DocRmaPilotPanel api={usedApi} initialTab="pilot_batches" />
      </AccessControlProvider>,
    );
  });
  await waitFor(
    () => {
      expect(container.textContent).toContain('DVT-EX-01');
    },
    { timeout: 5000 },
  );
  return { api: usedApi, fixtures };
}

describe('Pilot Batch Material Kitting & Shortages UI', () => {
  it('wires all 6 shortage API actions with expected endpoints and HTTP methods', async () => {
    const request = vi.fn().mockResolvedValue({ data: { data: { lock_version: 1, rows: [] } } });
    const api = createDocRmaPilotApi({ request } as unknown as APIClientLike);

    await api.listPilotShortages(101);
    await api.upsertPilotShortage({ pilot_batch_id: 101, expected_lock_version: 1, material_sap_code: 'MAT-01', required_qty: 5, shortage_qty: 2 });
    await api.listPilotShortageSubstitutes({ pilot_batch_id: 101, id: 501 });
    await api.applyPilotShortageSubstitute({ pilot_batch_id: 101, id: 501, expected_lock_version: 1, substitute_sap_code: 'MAT-ALT' });
    await api.urgePilotShortage({ pilot_batch_id: 101, id: 501, expected_lock_version: 1, note: '加急' });
    await api.convertPilotShortageToIssue({ pilot_batch_id: 101, id: 501, expected_lock_version: 1 });

    expect(request.mock.calls.map(([cfg]) => `${cfg.method.toUpperCase()} ${cfg.url}`)).toEqual([
      'GET plmWorkbench:pilotBatchShortageList',
      'POST plmWorkbench:pilotBatchShortageUpsert',
      'GET plmWorkbench:pilotBatchShortageSubstitutes',
      'POST plmWorkbench:pilotBatchShortageApplySubstitute',
      'POST plmWorkbench:pilotBatchShortageUrge',
      'POST plmWorkbench:pilotBatchShortageToIssue',
    ]);
  });

  it('renders shortage KPI, kitting columns, overdue ETA highlight, and uses 已投满 for full runs', async () => {
    await renderPilot('rd_pmc');

    expect(container.querySelector('[data-testid="pilot-blocking-shortage-count"]')?.textContent).toBe('1');
    expect(container.textContent).toContain('缺料阻塞批次');
    expect(container.textContent).toContain('物料齐套');
    expect(container.textContent).toContain('最晚预计到料');
    expect(container.textContent).toContain('缺料阻塞·逾期1');
    expect(container.textContent).toContain('部分缺料·1项');
    expect(container.textContent).toContain('已齐套');
    expect(container.textContent).toContain('2026-12-20');
    expect(container.textContent).toContain('分 1 次 · 已投满');
    expect(container.textContent).not.toContain('分 1 次 · 已齐套');
    expect(document.querySelectorAll('select:not([aria-hidden="true"])')).toHaveLength(0);
  });

  it('allows PMC to register a new shortage inline without nested drawers or tables', async () => {
    const { api } = await renderPilot('rd_pmc');
    await click(buttonByText('DVT-EX-01'));
    await waitFor(() => {
      expect(drawer()?.textContent).toContain('MAT-FPGA-01');
    });

    expect(document.querySelectorAll('[data-slot="detail-drawer"]')).toHaveLength(1);
    expect(drawer()?.querySelectorAll('table')).toHaveLength(0);
    expect(drawer()?.textContent).toContain('已实制 20 / 计划 20 台（已投满）');

    await click(buttonByText('+ 登记缺料', drawer()!));
    const form = drawer()!.querySelector<HTMLFormElement>('[data-testid="pilot-shortage-register-form"]')!;
    expect(form).toBeTruthy();

    setNativeValue(form.querySelector('input[aria-label="缺料 SAP 料号"]')!, 'MAT-CAP-99');
    setNativeValue(form.querySelector('input[aria-label="缺料物料名称"]')!, '车规电容');
    setNativeValue(form.querySelector('input[aria-label="缺料规格型号"]')!, '10uF 0805');
    setNativeValue(form.querySelector('input[aria-label="缺料需求数"]')!, '40');
    setNativeValue(form.querySelector('input[aria-label="缺料缺口数"]')!, '15');
    await click(form.querySelector('[aria-label="是否阻塞试制"]'));
    setNativeValue(form.querySelector('textarea[aria-label="缺料登记备注"]')!, '急需补料');

    await click(buttonByText('保存缺料', form));

    expect(api.upsertPilotShortage).toHaveBeenCalledWith({
      pilot_batch_id: 101,
      expected_lock_version: 3,
      material_sap_code: 'MAT-CAP-99',
      material_name: '车规电容',
      material_spec: '10uF 0805',
      required_qty: 40,
      shortage_qty: 15,
      is_blocking: true,
      follow_up_notes: '急需补料',
    });
  });

  it('restricts buyer (rd_buyer) to ETA/PO updates only and never renders or submits registration quantity fields', async () => {
    const { api } = await renderPilot('rd_buyer');
    await click(buttonByText('DVT-EX-01'));
    await waitFor(() => {
      expect(drawer()?.textContent).toContain('MAT-FPGA-01');
    });

    // Buyer cannot register shortage, urge, or convert to issue
    expect(buttonByText('+ 登记缺料', drawer()!)).toBeUndefined();
    expect(buttonByText('催办', drawer()!)).toBeUndefined();
    expect(buttonByText('转试制问题', drawer()!)).toBeUndefined();

    const itemCard = drawer()!.querySelector('[data-testid="pilot-shortage-item-501"]')!;
    await click(buttonByText('更新到料', itemCard));

    const etaForm = itemCard.querySelector<HTMLFormElement>('[data-testid="pilot-shortage-eta-form-501"]')!;
    expect(etaForm).toBeTruthy();
    // Never render required_qty / shortage_qty / material_sap_code inputs in ETA form
    expect(etaForm.querySelector('input[aria-label="缺料需求数"]')).toBeNull();
    expect(etaForm.querySelector('input[aria-label="缺料缺口数"]')).toBeNull();
    expect(etaForm.querySelector('input[aria-label="缺料 SAP 料号"]')).toBeNull();
    expect(etaForm.querySelectorAll('select:not([aria-hidden="true"])')).toHaveLength(0);

    setNativeValue(etaForm.querySelector('input[aria-label="采购 PO 号"]')!, 'PO-2026-9999');
    setNativeValue(etaForm.querySelector('input[aria-label="预计到料日"]')!, '2026-12-29');
    setNativeValue(etaForm.querySelector('textarea[aria-label="到料跟进备注"]')!, '已发货在途');

    await click(buttonByText('保存进度', etaForm));

    expect(api.upsertPilotShortage).toHaveBeenCalledWith({
      pilot_batch_id: 101,
      id: 501,
      expected_lock_version: 3,
      po_number: 'PO-2026-9999',
      eta_date: '2026-12-29',
      supply_status: 'in_transit',
      follow_up_notes: '已发货在途',
    });
    const payload = vi.mocked(api.upsertPilotShortage).mock.calls[0][0];
    expect(payload).not.toHaveProperty('required_qty');
    expect(payload).not.toHaveProperty('shortage_qty');
    expect(payload).not.toHaveProperty('material_sap_code');
  });

  it('shows substitutes and applies rescue substitute when unlocked, and blocks with ex-proof alert when locked', async () => {
    const { api } = await renderPilot('rd_pmc');
    await click(buttonByText('DVT-EX-01'));
    await waitFor(() => {
      expect(drawer()?.textContent).toContain('MAT-FPGA-01');
    });

    // Unlocked item 501: query and apply substitute
    const item501 = drawer()!.querySelector('[data-testid="pilot-shortage-item-501"]')!;
    await click(buttonByText('查替代料', item501));
    await waitFor(() => {
      expect(item501.textContent).toContain('MAT-FPGA-ALT');
    });
    expect(item501.textContent).not.toMatch(/单价|价格|cost|price/i);

    setNativeValue(item501.querySelector('input[aria-label="替代料使用说明"]')!, '试制救火临时替代');
    await click(buttonByText('选用替代救火', item501));

    expect(api.applyPilotShortageSubstitute).toHaveBeenCalledWith({
      pilot_batch_id: 101,
      id: 501,
      expected_lock_version: 3,
      substitute_sap_code: 'MAT-FPGA-ALT',
      substitute_name: '替代逻辑芯片B',
      substitute_note: '试制救火临时替代',
    });

    // Ex-proof locked item 502: query shows red alert and NO apply button
    vi.mocked(api.listPilotShortageSubstitutes).mockResolvedValueOnce({
      lock_version: 4,
      ex_proof_locked: true,
      rows: [],
    });
    const item502 = drawer()!.querySelector('[data-testid="pilot-shortage-item-502"]')!;
    await click(buttonByText('查替代料', item502));
    await waitFor(() => {
      expect(item502.querySelector('[data-testid="pilot-shortage-ex-lock-502"]')).not.toBeNull();
    });
    expect(item502.textContent).toContain('命中防爆禁替锁');
    expect(item502.textContent).toContain('工程变更');
    expect(buttonByText('选用替代救火', item502)).toBeUndefined();
  });

  it('supports inline urge and one-click convert to pilot issue with drawer issues refresh', async () => {
    const { api, fixtures } = await renderPilot('rd_pmc');
    await click(buttonByText('DVT-EX-01'));
    await waitFor(() => {
      expect(drawer()?.textContent).toContain('MAT-FPGA-01');
    });
    expect(api.listPilotIssues).toHaveBeenCalledTimes(1);

    const item501 = drawer()!.querySelector('[data-testid="pilot-shortage-item-501"]')!;
    await click(buttonByText('催办', item501));
    const urgeForm = item501.querySelector<HTMLFormElement>('[data-testid="pilot-shortage-urge-form-501"]')!;
    setNativeValue(urgeForm.querySelector('textarea[aria-label="催办说明"]')!, '产线待料停工');
    vi.mocked(api.listPilotShortages).mockResolvedValueOnce({
      lock_version: 4,
      rows: [
        { ...fixtures.shortages[0], urge_count: 2, last_urge_note: '产线待料停工' },
        fixtures.shortages[1],
      ],
    });
    await click(buttonByText('提交催办', urgeForm));

    expect(api.urgePilotShortage).toHaveBeenCalledWith({
      pilot_batch_id: 101,
      id: 501,
      expected_lock_version: 3,
      note: '产线待料停工',
    });

    await waitFor(() => {
      expect(item501.textContent).toContain('催办 2 次');
    });
    await click(buttonByText('转试制问题', item501));
    expect(api.convertPilotShortageToIssue).toHaveBeenCalledWith({
      pilot_batch_id: 101,
      id: 501,
      expected_lock_version: 4,
    });
    await waitFor(() => {
      expect(api.listPilotIssues).toHaveBeenCalledTimes(2);
    });
  });

  it('keeps voided batch shortages strictly read-only without any write buttons', async () => {
    const { api, fixtures } = makeMockApi('admin');
    vi.mocked(api.listPilotBatches).mockResolvedValue({
      ...fixtures.pilotList,
      rows: [
        {
          ...fixtures.pilotList.rows[0],
          voided_at: '2026-12-21T00:00:00.000Z',
          void_reason: '方案变更作废',
        },
      ],
    });
    await renderPilot('admin', api);
    await click(buttonByText('DVT-EX-01'));
    await waitFor(() => {
      expect(drawer()?.textContent).toContain('MAT-FPGA-01');
    });

    const section = drawer()!.querySelector('[data-testid="pilot-shortages-section"]')!;
    for (const label of ['+ 登记缺料', '更新到料', '查替代料', '催办', '转试制问题']) {
      expect(buttonByText(label, section)).toBeUndefined();
    }
  });

  it('shows a prominent non-blocking warning when registering a production run exceeding kitable_qty under blocking shortages', async () => {
    const { api, fixtures } = makeMockApi('rd_pmc');
    vi.mocked(api.listPilotBatches).mockResolvedValue({
      ...fixtures.pilotList,
      rows: [
        {
          ...fixtures.pilotList.rows[0],
          run_count: 0,
          built_qty: 0,
          passed_qty: 0,
          remaining_qty: 20,
          blocking_shortage_count: 1,
          kitable_qty: 8,
        },
      ],
    });
    vi.mocked(api.upsertPilotRun).mockResolvedValueOnce({
      run_id: 77,
      run_count: 1,
      built_qty: 12,
      passed_qty: 10,
      first_pass_yield: 83.33,
      remaining_qty: 8,
      lock_version: 4,
    });

    await renderPilot('rd_pmc', api);
    await click(buttonByText('DVT-EX-01'));
    await waitFor(() => {
      expect(buttonByText('登记本次投产', drawer()!)).toBeTruthy();
    });

    await click(buttonByText('登记本次投产', drawer()!));
    setNativeValue(drawer()!.querySelector('input[aria-label="本次实制数"]')!, '12');
    setNativeValue(drawer()!.querySelector('input[aria-label="本次一次通过数"]')!, '10');

    const warning = drawer()!.querySelector('[data-testid="pilot-run-over-kitable-warning"]');
    expect(warning).not.toBeNull();
    expect(warning?.textContent).toContain('阻塞缺料');
    expect(warning?.textContent).toContain('12');
    expect(warning?.textContent).toContain('8');

    // Warning must be non-blocking: saving still succeeds
    await click(buttonByText('保存投产记录', drawer()!));
    expect(api.upsertPilotRun).toHaveBeenCalledWith(
      expect.objectContaining({
        pilot_batch_id: 101,
        built_qty: 12,
        passed_qty: 10,
      }),
    );
  });

  it('prevents stale ETA draft overwrite after 409 conflict and requires reloading latest data first', async () => {
    const { api, fixtures } = makeMockApi('rd_buyer');
    const updatedShortage501: PilotShortageRecord = {
      ...fixtures.shortages[0],
      po_number: 'PO-2026-9999',
      follow_up_notes: '甲已更新采购单号',
    };
    vi.mocked(api.upsertPilotShortage)
      .mockRejectedValueOnce(Object.assign(new Error('版本冲突，请刷新后重试'), { status: 409 }))
      .mockResolvedValueOnce({
        ...updatedShortage501,
        eta_date: '2026-12-29',
        lock_version: 5,
      });

    await renderPilot('rd_buyer', api);
    await click(buttonByText('DVT-EX-01'));
    await waitFor(() => {
      expect(drawer()?.textContent).toContain('MAT-FPGA-01');
    });

    const itemCard = drawer()!.querySelector('[data-testid="pilot-shortage-item-501"]')!;
    await click(buttonByText('更新到料', itemCard));

    const etaForm = itemCard.querySelector<HTMLFormElement>('[data-testid="pilot-shortage-eta-form-501"]')!;
    setNativeValue(etaForm.querySelector('input[aria-label="预计到料日"]')!, '2026-12-29');

    // Simulate User A saving a new PO number (lock_version -> 4) before User B saves
    vi.mocked(api.listPilotShortages).mockResolvedValueOnce({
      lock_version: 4,
      rows: [updatedShortage501, fixtures.shortages[1]],
    });

    await click(buttonByText('保存进度', etaForm));

    // After 409 + reload: error alert must remain visible, row shows User A's PO,
    // and ETA form blocks blind overwrite until user reloads latest data
    await waitFor(() => {
      expect(itemCard.textContent).toContain('PO-2026-9999');
      expect(itemCard.querySelector('[data-testid="pilot-shortage-eta-conflict-501"]')).not.toBeNull();
    });
    expect(drawer()!.querySelector('[data-testid="pilot-shortage-error"]')?.textContent).toContain('版本冲突');
    const saveBtn = buttonByText('保存进度', etaForm) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);
    expect(api.upsertPilotShortage).toHaveBeenCalledTimes(1);
    expect(api.upsertPilotShortage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 501,
        expected_lock_version: 3,
        po_number: 'PO-2026-8801',
        eta_date: '2026-12-29',
      }),
    );

    // User clicks "加载最新数据" to merge latest server fields into the form
    await click(buttonByText('加载最新数据', etaForm));
    expect(itemCard.querySelector('[data-testid="pilot-shortage-eta-conflict-501"]')).toBeNull();
    expect((etaForm.querySelector('input[aria-label="采购 PO 号"]') as HTMLInputElement).value).toBe('PO-2026-9999');

    // Re-apply User B's ETA change and save with lock_version 4, preserving User A's PO
    setNativeValue(etaForm.querySelector('input[aria-label="预计到料日"]')!, '2026-12-29');
    await click(buttonByText('保存进度', etaForm));

    expect(api.upsertPilotShortage).toHaveBeenCalledTimes(2);
    expect(api.upsertPilotShortage).toHaveBeenLastCalledWith({
      pilot_batch_id: 101,
      id: 501,
      expected_lock_version: 4,
      po_number: 'PO-2026-9999',
      eta_date: '2026-12-29',
      supply_status: 'in_transit',
      follow_up_notes: '甲已更新采购单号',
    });
  });

  it('does not advance local lock_version when querying substitutes so ETA update still triggers 409 conflict and refreshes', async () => {
    const { api, fixtures } = makeMockApi('rd_buyer');
    const updatedShortage501: PilotShortageRecord = {
      ...fixtures.shortages[0],
      po_number: 'PO-2026-9999',
      follow_up_notes: '甲已更新采购单号',
    };
    vi.mocked(api.listPilotShortageSubstitutes).mockResolvedValueOnce({
      lock_version: 4,
      ex_proof_locked: false,
      rows: [{ source: 'bom', substitute_sap_code: 'MAT-FPGA-ALT', substitute_name: '替代逻辑芯片B' }],
    });
    vi.mocked(api.upsertPilotShortage).mockRejectedValueOnce(
      Object.assign(new Error('版本冲突，请刷新后重试'), { status: 409 }),
    );

    await renderPilot('rd_buyer', api);
    await click(buttonByText('DVT-EX-01'));
    await waitFor(() => {
      expect(drawer()?.textContent).toContain('PO-2026-8801');
    });

    const itemCard = drawer()!.querySelector('[data-testid="pilot-shortage-item-501"]')!;
    // User B queries substitutes while server has already moved to lock_version 4
    await click(buttonByText('查替代料', itemCard));
    await waitFor(() => {
      expect(itemCard.textContent).toContain('MAT-FPGA-ALT');
    });

    // User B then opens ETA form (still showing old PO-2026-8801) and submits
    await click(buttonByText('更新到料', itemCard));
    const etaForm = itemCard.querySelector<HTMLFormElement>('[data-testid="pilot-shortage-eta-form-501"]')!;
    setNativeValue(etaForm.querySelector('input[aria-label="预计到料日"]')!, '2026-12-29');

    vi.mocked(api.listPilotShortages).mockResolvedValueOnce({
      lock_version: 4,
      rows: [updatedShortage501, fixtures.shortages[1]],
    });
    const refreshCallsBefore = vi.mocked(api.listPilotBatches).mock.calls.length;

    await click(buttonByText('保存进度', etaForm));

    // Must submit expected_lock_version: 3 (bound to rendered row), never 4 from substitutes response
    expect(api.upsertPilotShortage).toHaveBeenCalledWith(
      expect.objectContaining({
        pilot_batch_id: 101,
        id: 501,
        expected_lock_version: 3,
        po_number: 'PO-2026-8801',
        eta_date: '2026-12-29',
      }),
    );

    await waitFor(() => {
      expect(itemCard.textContent).toContain('PO-2026-9999');
      expect(itemCard.querySelector('[data-testid="pilot-shortage-eta-conflict-501"]')).not.toBeNull();
    });
    expect(drawer()!.querySelector('[data-testid="pilot-shortage-error"]')?.textContent).toContain('版本冲突');
    expect(vi.mocked(api.listPilotBatches).mock.calls.length).toBeGreaterThan(refreshCallsBefore);
  });

  it('uses rendered row lock_version when applying substitute and refreshes details on 409 conflict', async () => {
    const { api, fixtures } = makeMockApi('rd_pmc');
    const updatedShortage501: PilotShortageRecord = {
      ...fixtures.shortages[0],
      po_number: 'PO-2026-9999',
    };
    vi.mocked(api.listPilotShortageSubstitutes).mockResolvedValueOnce({
      lock_version: 4,
      ex_proof_locked: false,
      rows: [{ source: 'bom', substitute_sap_code: 'MAT-FPGA-ALT', substitute_name: '替代逻辑芯片B' }],
    });
    vi.mocked(api.applyPilotShortageSubstitute).mockRejectedValueOnce(
      Object.assign(new Error('版本冲突，请刷新后重试'), { status: 409 }),
    );

    await renderPilot('rd_pmc', api);
    await click(buttonByText('DVT-EX-01'));
    await waitFor(() => {
      expect(drawer()?.textContent).toContain('PO-2026-8801');
    });

    const itemCard = drawer()!.querySelector('[data-testid="pilot-shortage-item-501"]')!;
    await click(buttonByText('查替代料', itemCard));
    await waitFor(() => {
      expect(itemCard.textContent).toContain('MAT-FPGA-ALT');
    });

    vi.mocked(api.listPilotShortages).mockResolvedValueOnce({
      lock_version: 4,
      rows: [updatedShortage501, fixtures.shortages[1]],
    });

    await click(buttonByText('选用替代救火', itemCard));

    expect(api.applyPilotShortageSubstitute).toHaveBeenCalledWith(
      expect.objectContaining({
        pilot_batch_id: 101,
        id: 501,
        expected_lock_version: 3,
        substitute_sap_code: 'MAT-FPGA-ALT',
      }),
    );

    await waitFor(() => {
      expect(itemCard.textContent).toContain('PO-2026-9999');
      expect(drawer()!.querySelector('[data-testid="pilot-shortage-error"]')?.textContent).toContain('版本冲突');
    });
  });

  it('waits for refreshed shortage rows before advancing lock_version or reopening ETA after save', async () => {
    const { api, fixtures } = makeMockApi('rd_buyer');
    const savedShortage501: PilotShortageRecord = {
      ...fixtures.shortages[0],
      po_number: 'PO-2026-9999',
    };
    vi.mocked(api.upsertPilotShortage)
      .mockResolvedValueOnce({ ...savedShortage501, lock_version: 4 })
      .mockResolvedValueOnce({ ...savedShortage501, eta_date: '2026-12-29', lock_version: 5 });

    await renderPilot('rd_buyer', api);
    await click(buttonByText('DVT-EX-01'));
    await waitFor(() => {
      expect(drawer()?.textContent).toContain('PO-2026-8801');
    });

    const itemCard = drawer()!.querySelector('[data-testid="pilot-shortage-item-501"]')!;
    await click(buttonByText('更新到料', itemCard));
    const etaForm = itemCard.querySelector<HTMLFormElement>('[data-testid="pilot-shortage-eta-form-501"]')!;
    setNativeValue(etaForm.querySelector('input[aria-label="采购 PO 号"]')!, 'PO-2026-9999');

    // Batch refresh finishes immediately with lock_version 4, while shortage list reload is still in flight
    vi.mocked(api.listPilotBatches).mockResolvedValueOnce({
      ...fixtures.pilotList,
      rows: [
        { ...fixtures.pilotList.rows[0], lock_version: 4 },
        ...fixtures.pilotList.rows.slice(1),
      ],
    });
    let resolveShortages!: (value: { lock_version: number; rows: PilotShortageRecord[] }) => void;
    vi.mocked(api.listPilotShortages).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveShortages = resolve;
      }),
    );

    await click(buttonByText('保存进度', etaForm));

    // While shortage reload is pending, action button stays disabled so stale PO cannot bind to version 4
    await waitFor(() => {
      expect(itemCard.querySelector('[data-testid="pilot-shortage-eta-form-501"]')).toBeNull();
    });
    const reopenBtn = buttonByText('更新到料', itemCard) as HTMLButtonElement;
    expect(reopenBtn.disabled).toBe(true);

    // Resolve shortage reload with PO-2026-9999 and lock_version 4
    await act(async () => {
      resolveShortages({
        lock_version: 4,
        rows: [savedShortage501, fixtures.shortages[1]],
      });
    });

    await waitFor(() => {
      expect((buttonByText('更新到料', itemCard) as HTMLButtonElement).disabled).toBe(false);
      expect(itemCard.textContent).toContain('PO-2026-9999');
    });

    // Reopen ETA form and only edit eta_date: PO must remain PO-2026-9999 with lock_version 4
    await click(buttonByText('更新到料', itemCard));
    const reopenedForm = itemCard.querySelector<HTMLFormElement>('[data-testid="pilot-shortage-eta-form-501"]')!;
    expect((reopenedForm.querySelector('input[aria-label="采购 PO 号"]') as HTMLInputElement).value).toBe('PO-2026-9999');
    setNativeValue(reopenedForm.querySelector('input[aria-label="预计到料日"]')!, '2026-12-29');

    vi.mocked(api.listPilotShortages).mockResolvedValueOnce({
      lock_version: 5,
      rows: [{ ...savedShortage501, eta_date: '2026-12-29' }, fixtures.shortages[1]],
    });
    await click(buttonByText('保存进度', reopenedForm));

    expect(api.upsertPilotShortage).toHaveBeenLastCalledWith({
      pilot_batch_id: 101,
      id: 501,
      expected_lock_version: 4,
      po_number: 'PO-2026-9999',
      eta_date: '2026-12-29',
      supply_status: 'in_transit',
      follow_up_notes: '等待清关放行',
    });
  });

  it('keeps stale lock_version bound to stale rows when post-save shortage reload fails', async () => {
    const { api, fixtures } = makeMockApi('rd_buyer');
    vi.mocked(api.upsertPilotShortage)
      .mockResolvedValueOnce({ ...fixtures.shortages[0], po_number: 'PO-2026-9999', lock_version: 4 })
      .mockRejectedValueOnce(Object.assign(new Error('版本冲突，请刷新后重试'), { status: 409 }));

    await renderPilot('rd_buyer', api);
    await click(buttonByText('DVT-EX-01'));
    await waitFor(() => {
      expect(drawer()?.textContent).toContain('PO-2026-8801');
    });

    const itemCard = drawer()!.querySelector('[data-testid="pilot-shortage-item-501"]')!;
    await click(buttonByText('更新到料', itemCard));
    const etaForm = itemCard.querySelector<HTMLFormElement>('[data-testid="pilot-shortage-eta-form-501"]')!;
    setNativeValue(etaForm.querySelector('input[aria-label="采购 PO 号"]')!, 'PO-2026-9999');

    // Batch refresh returns version 4, but shortage reload fails
    vi.mocked(api.listPilotBatches).mockResolvedValueOnce({
      ...fixtures.pilotList,
      rows: [
        { ...fixtures.pilotList.rows[0], lock_version: 4 },
        ...fixtures.pilotList.rows.slice(1),
      ],
    });
    vi.mocked(api.listPilotShortages).mockRejectedValueOnce(new Error('网络波动'));

    await click(buttonByText('保存进度', etaForm));
    await waitFor(() => {
      expect(drawer()!.querySelector('[data-testid="pilot-shortage-error"]')?.textContent).toContain('网络波动');
    });

    // Reopen ETA form while rendered row still has old PO-2026-8801:
    // submitting must send expected_lock_version 3 (not 4), so server rejects with 409 instead of overwriting PO
    await click(buttonByText('更新到料', itemCard));
    const reopenedForm = itemCard.querySelector<HTMLFormElement>('[data-testid="pilot-shortage-eta-form-501"]')!;
    setNativeValue(reopenedForm.querySelector('input[aria-label="预计到料日"]')!, '2026-12-29');

    vi.mocked(api.listPilotShortages).mockResolvedValueOnce({
      lock_version: 4,
      rows: [{ ...fixtures.shortages[0], po_number: 'PO-2026-9999' }, fixtures.shortages[1]],
    });
    await click(buttonByText('保存进度', reopenedForm));

    expect(api.upsertPilotShortage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 501,
        expected_lock_version: 3,
        po_number: 'PO-2026-8801',
        eta_date: '2026-12-29',
      }),
    );
  });
});
