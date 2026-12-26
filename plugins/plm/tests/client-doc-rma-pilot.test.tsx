// @vitest-environment jsdom
import React from 'react';
import { IPD_ISSUE_SEVERITY_LABELS, IPD_ISSUE_STATUS_LABELS } from '../src/shared/ipd-ops/types';
import { DEFAULT_PILOT_FIELD_POLICY, resolvePilotFieldPermissions } from '../src/shared/doc-rma-pilot/field-policy';
import { AccessControlProvider } from '../src/client/access-control/AccessControlContext';
import { computeWorkbenchCapabilities } from '../src/shared/access-control';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AllocateDocNoResult,
  DocTemplateListResponse,
  PilotBatchListResponse,
  PilotYieldTrendResponse,
  RmaConvertToIssueResult,
  RmaListResponse,
} from '../src/shared/doc-rma-pilot/index';
import {
  createDocRmaPilotApi,
  DocRmaPilotApiError,
  DocRmaPilotPanel,
  type DocRmaPilotApiClient,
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
  element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  value: string,
) {
  act(() => {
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
  });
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

function makeFixtures(): {
  docList: DocTemplateListResponse;
  allocated: AllocateDocNoResult;
  rmaList: RmaListResponse;
  convertedRma: RmaConvertToIssueResult;
  pilotList: PilotBatchListResponse;
  pilotTrend: PilotYieldTrendResponse;
} {
  const docList: DocTemplateListResponse = {
    rows: [
      {
        id: 1,
        template_code: 'TPL-LAB-SPEC-01',
        doc_category: 'spec',
        name: '测试设备产品需求规格书 (PRD / SPEC)',
        prefix: 'LAB-SPEC',
        stage_code: 'PDCP',
        template_outline_md: '# 1. 产品定位\n# 2. 测量性能指标',
        version: 'V1.0',
        status: 'active',
        lock_version: 1,
        created_by_name: '研发构建工程师',
        created_at: '2026-12-10T01:00:00.000Z',
        updated_at: '2026-12-10T01:00:00.000Z',
      },
    ],
    total: 1,
    countsByCategory: {
      spec: 1,
      design: 0,
      test_plan: 0,
      test_report: 0,
      sop: 0,
      fmea: 0,
      manual: 0,
    },
    sequences: [
      {
        id: 1,
        prefix: 'LAB-SPEC',
        year_num: 2026,
        last_seq: 3,
        updated_at: '2026-12-10T02:00:00.000Z',
      },
    ],
    defaultTemplates: [],
  };

  const allocated: AllocateDocNoResult = {
    doc_no: 'LAB-SPEC-2026-0004',
    prefix: 'LAB-SPEC',
    year_num: 2026,
    seq: 4,
    template_id: 1,
    template_code: 'TPL-LAB-SPEC-01',
    template_name: '测试设备产品需求规格书 (PRD / SPEC)',
    allocated_by_name: '硬件工程师',
    allocated_at: '2026-12-10T03:00:00.000Z',
  };

  const rmaRow = {
    id: 11,
    rma_code: 'RMA-2026-0001',
    product_sap_code: '7019991500',
    product_model: 'LAB1500-Ex',
    serial_no: 'SN-1500-0102',
    batch_code: 'PVT-1500-01',
    failure_symptom: '低温启动后信号阵列增益漂移 4dB',
    root_cause_category: 'hardware' as const,
    severity: 'critical' as const,
    status: 'open' as const,
    linked_issue_id: null,
    linked_ecr_id: null,
    reported_at: '2026-12-10T02:00:00.000Z',
    owner_name: '硬件工程师',
    lock_version: 1,
    created_by_name: '质量工程师',
    created_at: '2026-12-10T02:00:00.000Z',
    updated_at: '2026-12-10T02:00:00.000Z',
  };

  const rmaList: RmaListResponse = {
    rows: [rmaRow],
    total: 1,
    countsByStatus: { open: 1, analyzing: 0, action_assigned: 0, verified: 0, closed: 0 },
    countsBySeverity: { minor: 0, major: 0, critical: 1, safety: 0 },
    countsByRootCause: {
      design: 0,
      hardware: 1,
      firmware: 0,
      process: 0,
      supplier: 0,
      usage: 0,
    },
  };

  const convertedRma: RmaConvertToIssueResult = {
    rma: {
      ...rmaRow,
      linked_issue_id: 501,
      status: 'action_assigned',
      lock_version: 2,
    },
    issue: {
      id: 501,
      issue_code: 'ISS-2026-001',
      source_type: 'customer_complaint',
      severity: 'S0',
      status: 'open',
      title: '[RMA回流] RMA-2026-0001 LAB1500-Ex',
      project_id: 'RMA-QUALITY-LOOP',
      product_code: '7019991500',
    },
  };

  const pilotList: PilotBatchListResponse = {
    voidedCount: 0,
    rows: [
      {
        id: 21,
        batch_code: 'EVT-1500-01',
        run_count: 0, remaining_qty: 0,
        project_id: 101,
        project_name: 'LAB1500 声学项目',
        product_sap_code: '7019991500',
        phase: 'EVT',
        planned_qty: 20,
        built_qty: 20,
        passed_qty: 17,
        first_pass_yield: 85,
        hw_rev: 'V1.0',
        fw_version: 'v1.0.0',
        image_version: 'img-v1.0.0',
        mech_rev: 'MECH-V1.0',
        production_order_code: 'MO-202612-001',
        status: 'passed',
        summary_notes: 'EVT 首轮摸底通过',
        owner_name: '试产负责人',
        lock_version: 1,
        created_by_name: '试产负责人',
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-02T00:00:00.000Z',
      },
      {
        id: 22,
        batch_code: 'DVT-1500-01',
        run_count: 0, remaining_qty: 0,
        project_id: 101,
        project_name: 'LAB1500 声学项目',
        product_sap_code: '7019991500',
        phase: 'DVT',
        planned_qty: 30,
        built_qty: 30,
        passed_qty: 29,
        first_pass_yield: 96.67,
        hw_rev: 'V1.2',
        fw_version: 'v1.4.0',
        image_version: '',
        mech_rev: '',
        production_order_code: '',
        status: 'passed',
        summary_notes: 'DVT 良率爬坡达标',
        owner_name: '声学测试组长',
        lock_version: 1,
        created_by_name: '试产负责人',
        created_at: '2026-12-08T00:00:00.000Z',
        updated_at: '2026-12-09T00:00:00.000Z',
      },
    ],
    total: 2,
    summary: {
      totalPlanned: 50,
      totalBuilt: 50,
      totalPassed: 46,
      avgFirstPassYield: 92,
      passedBatchCount: 2,
      holdBatchCount: 0,
    },
    projects: [
      { id: 101, work_item_id: 'PRJ-LAB1500', name: 'LAB1500 声学项目', status: 'open' },
      { id: 102, work_item_id: 'PRJ-LAB2000', name: 'LAB2000 旗舰项目', status: 'open' },
    ],
  };

  const pilotTrend: PilotYieldTrendResponse = {
    project_id: null,
    product_sap_code: null,
    points: pilotList.rows.map((r) => ({
      batch_id: r.id,
      batch_code: r.batch_code,
      phase: r.phase,
      planned_qty: r.planned_qty,
      built_qty: r.built_qty,
      passed_qty: r.passed_qty,
      first_pass_yield: r.first_pass_yield,
      hw_rev: r.hw_rev,
      fw_version: r.fw_version,
      status: r.status,
      created_at: r.created_at,
    })),
    byPhase: [
      { phase: 'EVT', batchCount: 1, totalBuilt: 20, totalPassed: 17, weightedYield: 85 },
      { phase: 'DVT', batchCount: 1, totalBuilt: 30, totalPassed: 29, weightedYield: 96.67 },
      { phase: 'PVT', batchCount: 0, totalBuilt: 0, totalPassed: 0, weightedYield: 0 },
      { phase: 'MP_PILOT', batchCount: 0, totalBuilt: 0, totalPassed: 0, weightedYield: 0 },
    ],
    latestYield: 96.67,
    deltaFromFirst: 11.67,
  };

  return { docList, allocated, rmaList, convertedRma, pilotList, pilotTrend };
}

function makeMockApi(): { api: DocRmaPilotApiClient; fixtures: ReturnType<typeof makeFixtures> } {
  const fixtures = makeFixtures();
  const api: DocRmaPilotApiClient = {
    listDocTemplates: vi.fn().mockResolvedValue(fixtures.docList),
    upsertDocTemplate: vi.fn().mockResolvedValue(fixtures.docList.rows[0]),
    seedDefaultDocTemplates: vi.fn().mockResolvedValue({ inserted: 6, skipped: 0, rows: fixtures.docList.rows }),
    allocateDocNo: vi.fn().mockResolvedValue(fixtures.allocated),
    listDocNumberSequences: vi.fn().mockResolvedValue({ rows: fixtures.docList.sequences, total: 1 }),
    listRmaFeedbacks: vi.fn().mockResolvedValue(fixtures.rmaList),
    upsertRmaFeedback: vi.fn().mockResolvedValue(fixtures.rmaList.rows[0]),
    convertRmaToIssue: vi.fn().mockResolvedValue(fixtures.convertedRma),
    linkRmaToEcr: vi.fn().mockResolvedValue({ ...fixtures.rmaList.rows[0], linked_ecr_id: 88, lock_version: 2 }),
    getPilotFieldPolicy: vi.fn().mockResolvedValue({
      policy: DEFAULT_PILOT_FIELD_POLICY, effective: resolvePilotFieldPermissions(['rd_builder']),
    }),
    voidPilotBatch: vi.fn(),
    listPilotIssues: vi.fn().mockResolvedValue({ rows: [], severityLabels: IPD_ISSUE_SEVERITY_LABELS, statusLabels: IPD_ISSUE_STATUS_LABELS }),
    createPilotIssue: vi.fn(),
    listPilotBatches: vi.fn().mockResolvedValue(fixtures.pilotList),
    listPilotRuns: vi.fn().mockResolvedValue({ rows: [] }),
    upsertPilotRun: vi.fn(),
    deletePilotRun: vi.fn(),
    listPilotShortages: vi.fn().mockResolvedValue({ lock_version: 1, rows: [] }),
    upsertPilotShortage: vi.fn(),
    listPilotShortageSubstitutes: vi.fn().mockResolvedValue({ lock_version: 1, ex_proof_locked: false, rows: [] }),
    applyPilotShortageSubstitute: vi.fn(),
    urgePilotShortage: vi.fn(),
    convertPilotShortageToIssue: vi.fn(),
    upsertPilotBatch: vi.fn().mockResolvedValue(fixtures.pilotList.rows[0]),
    getPilotYieldTrend: vi.fn().mockResolvedValue(fixtures.pilotTrend),
  };
  return { api, fixtures };
}

describe('Client DocRmaPilotPanel & API Client', () => {
  it('renders controlled templates tab, allocates doc number on click, and has zero colored border-left stripes', async () => {
    const { api } = makeMockApi();
    const onToast = vi.fn();

    await act(async () => {
      root.render(<DocRmaPilotPanel api={api} onToast={onToast} />);
    });

    await waitFor(() => {
      expect(container.textContent).toContain('TPL-LAB-SPEC-01');
    });
    expect(container.textContent).toContain('LAB-SPEC-2026: #0003');
    assertNoColoredBorderLeft(container);

    const allocBtn = await waitFor(() => {
      const el = container.querySelector<HTMLButtonElement>('[data-testid="allocate-btn-TPL-LAB-SPEC-01"]');
      expect(el).not.toBeNull();
      return el!;
    });
    await act(async () => {
      allocBtn!.click();
    });

    expect(api.allocateDocNo).toHaveBeenCalledTimes(1);
    const badge = container.querySelector('[data-testid="allocated-doc-no-value"]');
    expect(badge?.textContent).toBe('LAB-SPEC-2026-0004');
    expect(onToast).toHaveBeenCalledWith('已分配受控文档编号：LAB-SPEC-2026-0004');
  });

  it('switches to RMA feedback tab and executes one-click convert to R&D issue', async () => {
    const { api } = makeMockApi();
    const onToast = vi.fn();

    await act(async () => {
      root.render(<DocRmaPilotPanel api={api} onToast={onToast} />);
    });

    const rmaTab = container.querySelector<HTMLButtonElement>('[data-testid="tab-rma-feedback"]');
    await act(async () => {
      rmaTab!.click();
    });

    await waitFor(() => {
      expect(container.textContent).toContain('RMA-2026-0001');
      expect(container.textContent).toContain('LAB1500-Ex');
    });
    assertNoColoredBorderLeft(container);

    const convertBtn = await waitFor(() => {
      const el = container.querySelector<HTMLButtonElement>('[data-testid="rma-convert-btn-11"]');
      expect(el).not.toBeNull();
      return el!;
    });
    await act(async () => {
      convertBtn!.click();
    });

    expect(api.convertRmaToIssue).toHaveBeenCalledWith({
      id: 11,
      expected_lock_version: 1,
    });
    expect(onToast).toHaveBeenCalledWith('已转化为统一研发问题：ISS-2026-001');
  });

  async function renderPilot(role: string, onToast?: (msg: string) => void) {
    const { api } = makeMockApi();
    const roles = [role];
    vi.mocked(api.getPilotFieldPolicy).mockResolvedValue({
      policy: DEFAULT_PILOT_FIELD_POLICY, effective: resolvePilotFieldPermissions(roles),
    });
    const profile = { userId: '12', roles, ...computeWorkbenchCapabilities(roles, { rolesVerifiedFromDb: true }) };
    await act(async () => {
      root.render(
        <AccessControlProvider initialProfile={profile} skipInitialFetch>
          <DocRmaPilotPanel api={api} initialTab="pilot_batches" onToast={onToast} />
        </AccessControlProvider>,
      );
    });
    await waitFor(() => {
      expect(container.textContent).toContain('EVT-1500-01');
    });
    return api;
  }

  it('keeps pilot batches readable without create controls for rd_viewer', async () => {
    await renderPilot('rd_viewer');
    expect(container.textContent).toContain('EVT-1500-01');
    expect(container.textContent).not.toContain('新建试制批次');
    expect(container.querySelector('[data-testid="pilot-batch-create-form"]')).toBeNull();
  });

  it.each(['rd_builder', 'admin'])('shows FPY and creation for %s and blocks passed_qty > built_qty', async (role) => {
    const api = await renderPilot(role);

    expect(container.querySelector('[data-testid="pilot-avg-fpy"]')?.textContent).toBe('92.0%');
    expect(container.querySelector('[data-testid="pilot-yield-trend-card"]')).not.toBeNull();
    expect(container.textContent).toContain('EVT-1500-01');
    expect(container.textContent).toContain('DVT-1500-01');
    assertNoColoredBorderLeft(container);

    // Open create form and test passed > built rejection
    const createBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('新建试制批次'),
    );
    expect(createBtn).toBeDefined();
    await act(async () => {
      createBtn!.click();
    });

    const batchInput = container.querySelector<HTMLInputElement>('input[aria-label="试制批次号"]')!;
    const sapInput = container.querySelector<HTMLInputElement>('input[aria-label="试制产品 SAP 料号"]')!;
    const builtInput = container.querySelector<HTMLInputElement>('input[aria-label="实际试制数"]')!;
    const passedInput = container.querySelector<HTMLInputElement>('input[aria-label="一次通过数"]')!;

    setNativeValue(batchInput, 'PVT-BAD-01');
    setNativeValue(sapInput, '7019991500');
    setNativeValue(builtInput, '10');
    setNativeValue(passedInput, '12');

    const form = container.querySelector<HTMLFormElement>('[data-testid="pilot-batch-create-form"]')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    const formErr = container.querySelector('[data-testid="pilot-form-error"]');
    expect(formErr?.textContent).toContain('不能大于实际试制数量');
    expect(api.upsertPilotBatch).not.toHaveBeenCalled();
  });

  const buttonByText = (text: string) =>
    Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === text || b.textContent?.trim().startsWith(text),
    );
  const field = (label: string) =>
    document.querySelector<HTMLInputElement>(`[data-testid="pilot-batch-edit-form"] [aria-label="${label}"]`)!;
  const drawer = () => document.querySelector('[data-slot="detail-drawer"]');

  async function click(element: Element | undefined | null) {
    expect(element).toBeTruthy();
    await act(async () => {
      (element as HTMLElement).click();
    });
  }

  async function submitEdit() {
    await act(async () => {
      document.querySelector('[data-testid="pilot-batch-edit-form"]')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
  }

  const run = {
    id: 31, pilot_batch_id: 21, run_date: '2026-12-02', run_seq: 1, built_qty: 12, passed_qty: 10,
    run_fpy: 83.33, notes: '复测两台', created_by_name: '试产负责人', created_at: '', updated_at: '',
  };
  const runField = (label: string) => document.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;

  it.each(['rd_pm', 'rd_builder'])('saves a blank pass count as zero for %s', async role => {
    const api = await renderPilot(role);
    await click(buttonByText('新建试制批次'));
    setNativeValue(runField('试制批次号'), 'EVT-NEW-01');
    setNativeValue(runField('试制产品 SAP 料号'), 'DEMO');
    const passed = runField('一次通过数');
    expect(passed.required).toBe(false);
    expect(passed.placeholder).toBe('选填，默认 0');
    expect(passed.disabled).toBe(role === 'rd_pm');
    expect(container.textContent).not.toContain('一次通过数 *');
    if (!passed.disabled) {
      setNativeValue(runField('实际试制数'), '10');
      setNativeValue(passed, '8');
      setNativeValue(passed, '');
    }
    expect(container.querySelector('[data-testid="pilot-preview-fpy"]')?.textContent).toBe('0.0%');
    await click(buttonByText('保存试制批次'));
    expect(api.upsertPilotBatch).toHaveBeenCalledWith(expect.objectContaining({
      batch_code: 'EVT-NEW-01', built_qty: role === 'rd_pm' ? 0 : 10, passed_qty: 0,
    }));
  });

  it('saves a run before testing and allows passes to be entered later', async () => {
    const api = await renderPilot('rd_builder');
    await click(buttonByText('EVT-1500-01'));
    await click(buttonByText('登记本次投产'));
    setNativeValue(runField('本次实制数'), '12');
    const passed = runField('本次一次通过数');
    expect(passed.required).toBe(false);
    expect(passed.placeholder).toBe('选填，默认 0');
    expect(drawer()?.textContent).toContain('本次直通率 0.00%');
    const totals = { run_id: 31, built_qty: 12, passed_qty: 0, first_pass_yield: 0, lock_version: 2,
      run_count: 1, remaining_qty: 8 };
    vi.mocked(api.upsertPilotRun).mockResolvedValueOnce(totals);
    vi.mocked(api.listPilotRuns).mockResolvedValueOnce({ rows: [{ ...run, passed_qty: 0, run_fpy: 0, notes: '' }] });
    await click(buttonByText('保存投产记录'));
    expect(api.upsertPilotRun).toHaveBeenCalledWith(expect.objectContaining({ built_qty: 12, passed_qty: 0 }));
    expect(drawer()?.textContent).toContain('累计直通率 0.0%');
    await click(document.querySelector('[aria-label="编辑第 1 次投产"]'));
    setNativeValue(runField('本次一次通过数'), '9');
    vi.mocked(api.upsertPilotRun).mockResolvedValueOnce({ ...totals, passed_qty: 9, first_pass_yield: 75, lock_version: 3 });
    await click(buttonByText('保存投产记录'));
    expect(api.upsertPilotRun).toHaveBeenLastCalledWith(expect.objectContaining({ id: 31, expected_lock_version: 2, passed_qty: 9 }));
    expect(drawer()?.textContent).toContain('累计直通率 75.0%');
    expect(api.getPilotYieldTrend).toHaveBeenCalledTimes(3);
  });

  it('registers, edits and removes a run and refreshes the drawer, list and phase yield', async () => {
    const api = await renderPilot('rd_builder');
    const { pilotList, pilotTrend } = makeFixtures();
    await click(buttonByText('EVT-1500-01'));
    expect(api.listPilotRuns).toHaveBeenCalledWith(21);
    await click(buttonByText('登记本次投产'));
    expect(runField('投产日期').value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    setNativeValue(runField('投产日期'), run.run_date);
    setNativeValue(runField('本次实制数'), '12');
    setNativeValue(runField('本次一次通过数'), '13');
    await click(buttonByText('保存投产记录'));
    expect(api.upsertPilotRun).not.toHaveBeenCalled();
    expect(drawer()?.textContent).toContain('不能大于本次实制数');
    setNativeValue(runField('本次一次通过数'), '10');
    setNativeValue(runField('投产备注'), run.notes);
    expect(drawer()?.textContent).toContain('本次直通率 83.33%');
    const totals = { run_id: 31, built_qty: 12, passed_qty: 10, first_pass_yield: 83.3, lock_version: 2,
      run_count: 1, remaining_qty: 8 };
    vi.mocked(api.upsertPilotRun).mockResolvedValueOnce(totals);
    vi.mocked(api.listPilotRuns).mockResolvedValueOnce({ rows: [run] });
    vi.mocked(api.listPilotBatches).mockResolvedValueOnce({ ...pilotList, rows: [{ ...pilotList.rows[0], ...totals }] });
    vi.mocked(api.getPilotYieldTrend).mockResolvedValueOnce({
      ...pilotTrend, byPhase: pilotTrend.byPhase.map(p => ({ ...p, totalBuilt: 12, totalPassed: 10, weightedYield: 83.33 })),
    });
    await click(buttonByText('保存投产记录'));
    expect(api.upsertPilotRun).toHaveBeenCalledWith(expect.objectContaining({
      pilot_batch_id: 21, expected_lock_version: 1, built_qty: 12, passed_qty: 10, notes: run.notes, run_date: run.run_date,
    }));
    expect(drawer()?.textContent).toContain('剩余 8 台');
    expect(drawer()?.textContent).toContain('复测两台');
    expect(container.textContent).toContain('分 1 次 · 差 8 台');
    expect(container.querySelector('[data-testid="pilot-yield-trend-card"]')?.textContent).toContain('10/12');
    await click(document.querySelector('[aria-label="编辑第 1 次投产"]'));
    expect(runField('本次实制数').value).toBe('12');
    setNativeValue(runField('本次一次通过数'), '11');
    vi.mocked(api.upsertPilotRun).mockResolvedValueOnce({ ...totals, lock_version: 3, passed_qty: 11, first_pass_yield: 91.7 });
    vi.mocked(api.listPilotRuns).mockResolvedValueOnce({ rows: [{ ...run, passed_qty: 11, run_fpy: 91.67 }] });
    await click(buttonByText('保存投产记录'));
    expect(api.upsertPilotRun).toHaveBeenLastCalledWith(expect.objectContaining({ id: 31, expected_lock_version: 2, passed_qty: 11 }));
    expect(drawer()?.textContent).toContain('91.67%');
    await click(document.querySelector('[aria-label="移除第 1 次投产"]'));
    vi.mocked(api.deletePilotRun).mockResolvedValueOnce({
      run_id: 31, run_count: 0, built_qty: 0, passed_qty: 0, first_pass_yield: 0, remaining_qty: 20, lock_version: 4,
    });
    await click(buttonByText('确认移除'));
    expect(api.deletePilotRun).toHaveBeenCalledWith({ id: 31, pilot_batch_id: 21, expected_lock_version: 3 });
    expect(drawer()?.textContent).toContain('剩余 20 台');
    await click(buttonByText('编辑'));
    expect(field('实际试制数').readOnly).toBe(false);
  });

  it('locks the aggregate quantities and omits them from the parent request', async () => {
    const api = await renderPilot('rd_builder');
    const { pilotList } = makeFixtures();
    const batch = { ...pilotList.rows[0], run_count: 1, lock_version: 2 };
    vi.mocked(api.listPilotBatches).mockResolvedValue({ ...pilotList, rows: [batch] });
    vi.mocked(api.upsertPilotBatch).mockResolvedValue({ ...batch, lock_version: 3 });
    await click(buttonByText('刷新'));
    expect(container.textContent).toContain('分 1 次 · 已投满');
    await click(buttonByText('EVT-1500-01'));
    await click(buttonByText('编辑'));
    expect(field('实际试制数').readOnly).toBe(true);
    expect(field('一次通过数').readOnly).toBe(true);
    expect(drawer()?.textContent).toContain('由各次投产自动汇总');
    await submitEdit();
    const request = vi.mocked(api.upsertPilotBatch).mock.calls[0][0];
    expect(request).not.toHaveProperty('built_qty');
    expect(request).not.toHaveProperty('passed_qty');
    expect(request.expected_lock_version).toBe(2);
  });

  it('disables fields outside the hardware position and shows the responsible position', async () => {
    const api = await renderPilot('hw_engineer');
    expect(api.getPilotFieldPolicy).toHaveBeenCalledTimes(1);
    expect(buttonByText('新建试制批次')).toBeUndefined();
    await click(buttonByText('EVT-1500-01'));
    expect(buttonByText('登记本次投产')).toBeUndefined();
    expect(buttonByText('作废')).toBeUndefined();
    await click(buttonByText('编辑'));
    expect(field('硬件版本').disabled).toBe(false);
    for (const name of ['生产订单编码', '试制批次号', '实际试制数', '一次通过数', '固件版本', '结构版本']) {
      expect(field(name).disabled).toBe(true);
    }
    expect(drawer()?.textContent).toContain('由PMC维护');
  });

  it('allows QA to edit only pass count and notes on a production run', async () => {
    const api = await renderPilot('quality_engineer');
    vi.mocked(api.listPilotRuns).mockResolvedValueOnce({ rows: [run] });
    await click(buttonByText('EVT-1500-01'));
    expect(buttonByText('登记本次投产')).toBeUndefined();
    expect(buttonByText('移除')).toBeUndefined();
    await click(document.querySelector('[aria-label="编辑第 1 次投产"]'));
    expect(runField('本次实制数').disabled).toBe(true);
    expect(runField('投产日期').disabled).toBe(true);
    expect(runField('本次一次通过数').disabled).toBe(false);
    expect(runField('投产备注').disabled).toBe(false);
  });

  it('registers an issue inline and updates the counts without another drawer', async () => {
    const api = await renderPilot('rd_pmc');
    const issue = { id: 12, title: '电源异常', severity: 'S2', status: 'open' };
    vi.mocked(api.listPilotIssues).mockResolvedValueOnce({
      rows: [{ ...issue, id: 11, status: 'closed' } as any],
      severityLabels: IPD_ISSUE_SEVERITY_LABELS, statusLabels: IPD_ISSUE_STATUS_LABELS,
    });
    vi.mocked(api.createPilotIssue).mockResolvedValueOnce(issue as any);
    await click(buttonByText('EVT-1500-01'));
    expect(api.listPilotIssues).toHaveBeenCalledWith(21);
    expect(drawer()?.textContent).toContain('未关闭 0 · 已闭环 1');
    await click(buttonByText('登记问题'));
    expect(document.querySelectorAll('[data-slot="detail-drawer"]')).toHaveLength(1);
    setNativeValue(runField('问题标题'), issue.title);
    await click(buttonByText('保存问题'));
    expect(api.createPilotIssue).toHaveBeenCalledWith({ pilot_batch_id: 21, title: issue.title, severity: 'S2', reproSteps: '' });
    expect(drawer()?.textContent).toContain('未关闭 1 · 已闭环 1');
  });

  it('requires a reason in the supervisor dialog and keeps the voided batch read-only', async () => {
    const api = await renderPilot('rd_eng_supervisor');
    const { pilotList } = makeFixtures();
    const saved = { ...pilotList.rows[0], lock_version: 2, void_reason: '计划取消', voided_at: '2026-12-01' };
    vi.mocked(api.voidPilotBatch).mockResolvedValueOnce(saved);
    await click(buttonByText('EVT-1500-01'));
    expect(buttonByText('编辑')).toBeUndefined();
    await click(buttonByText('作废'));
    expect((buttonByText('确认作废') as HTMLButtonElement).disabled).toBe(true);
    setNativeValue(runField('作废原因'), saved.void_reason);
    await click(buttonByText('确认作废'));
    expect(api.voidPilotBatch).toHaveBeenCalledWith({ id: 21, expected_lock_version: 1, void_reason: saved.void_reason });
    expect(drawer()?.textContent).toContain('计划取消');
    expect(buttonByText('登记问题')).toBeUndefined();
    expect(buttonByText('作废')).toBeUndefined();
  });

  it('lets administrators inspect voided history without any mutation controls', async () => {
    const api = await renderPilot('admin');
    const { pilotList } = makeFixtures();
    vi.mocked(api.listPilotBatches).mockResolvedValueOnce({ ...pilotList, voidedCount: 1,
      rows: [{ ...pilotList.rows[0], voided_at: '2026-12-01', void_reason: '测试取消' }] });
    await click(buttonByText('显示已作废'));
    expect(api.listPilotBatches).toHaveBeenLastCalledWith(expect.objectContaining({ include_voided: true }));
    await click(buttonByText('EVT-1500-01'));
    expect(drawer()?.textContent).toContain('测试取消');
    for (const action of ['编辑', '登记本次投产', '登记问题', '作废']) expect(buttonByText(action)).toBeUndefined();
  });

  it('hides the pilot edit entry from rd_viewer while keeping the drawer readable', async () => {
    const api = await renderPilot('rd_viewer');
    vi.mocked(api.listPilotRuns).mockResolvedValueOnce({ rows: [run] });
    await click(buttonByText('EVT-1500-01'));
    expect(drawer()?.textContent).toContain(run.notes);
    expect(buttonByText('登记本次投产')).toBeUndefined();
    expect(buttonByText('移除')).toBeUndefined();
    expect(drawer()?.textContent).toContain('EVT 首轮摸底通过');
    expect(buttonByText('编辑')).toBeUndefined();
  });

  it('prefills the edit form, previews FPY, then refreshes list, KPI, trend and drawer after saving', async () => {
    const onToast = vi.fn();
    const api = await renderPilot('rd_builder', onToast);
    await click(buttonByText('EVT-1500-01'));
    await click(buttonByText('编辑'));

    expect(field('试制批次号').value).toBe('EVT-1500-01');
    expect(field('试制产品 SAP 料号').value).toBe('7019991500');
    expect(field('关联研发项目').textContent).toContain('LAB1500 声学项目');
    expect(field('关联研发项目').getAttribute('data-value')).toBe('101');
    expect(field('计划试制数').value).toBe('20');
    expect(field('硬件版本').value).toBe('V1.0');
    expect(field('固件版本').value).toBe('v1.0.0');
    expect(field('镜像版本').value).toBe('img-v1.0.0');
    expect(field('结构版本').value).toBe('MECH-V1.0');
    expect(field('生产订单编码').value).toBe('MO-202612-001');
    expect(field('试制责任角色').textContent).toContain('试产负责人');
    expect(field('试制总结备注').value).toBe('EVT 首轮摸底通过');
    expect(field('试制阶段').textContent).toContain('EVT');
    expect(field('批次状态').textContent).toContain('通过');
    expect(field('关联研发项目').hasAttribute('data-rd-select-trigger')).toBe(true);
    expect(field('试制责任角色').hasAttribute('data-rd-select-trigger')).toBe(true);
    expect(document.querySelectorAll('select:not([aria-hidden="true"])')).toHaveLength(0);

    setNativeValue(field('一次通过数'), '21');
    await submitEdit();
    expect(document.querySelector('[data-testid="pilot-form-error"]')?.textContent).toContain('不能大于实际试制数量');
    expect(api.upsertPilotBatch).not.toHaveBeenCalled();

    setNativeValue(field('一次通过数'), '19');
    setNativeValue(field('镜像版本'), 'img-v1.1.0');
    setNativeValue(field('结构版本'), 'MECH-V1.1');
    setNativeValue(field('生产订单编码'), 'MO-202612-009');
    setNativeValue(field('试制总结备注'), '返修后复测通过');
    expect(document.querySelector('[data-testid="pilot-preview-fpy"]')?.textContent).toBe('95.0%');

    const { pilotList, pilotTrend } = makeFixtures();
    const saved = {
      ...pilotList.rows[0]!,
      passed_qty: 19,
      first_pass_yield: 95,
      image_version: 'img-v1.1.0',
      mech_rev: 'MECH-V1.1',
      production_order_code: 'MO-202612-009',
      summary_notes: '返修后复测通过',
      lock_version: 2,
    };
    vi.mocked(api.upsertPilotBatch).mockResolvedValueOnce(saved);
    vi.mocked(api.listPilotBatches).mockResolvedValueOnce({
      ...pilotList,
      rows: [saved, pilotList.rows[1]!],
      summary: { ...pilotList.summary, totalPassed: 48, avgFirstPassYield: 96 },
    });
    vi.mocked(api.getPilotYieldTrend).mockResolvedValueOnce({
      ...pilotTrend,
      byPhase: pilotTrend.byPhase.map((p) => (p.phase === 'EVT' ? { ...p, totalPassed: 19, weightedYield: 95 } : p)),
    });
    await submitEdit();

    expect(api.upsertPilotBatch).toHaveBeenCalledWith({
      id: 21,
      expected_lock_version: 1,
      batch_code: 'EVT-1500-01',
      project_id: 101,
      product_sap_code: '7019991500',
      phase: 'EVT',
      planned_qty: 20,
      built_qty: 20,
      passed_qty: 19,
      hw_rev: 'V1.0',
      fw_version: 'v1.0.0',
      image_version: 'img-v1.1.0',
      mech_rev: 'MECH-V1.1',
      production_order_code: 'MO-202612-009',
      status: 'passed',
      owner_name: '试产负责人',
      summary_notes: '返修后复测通过',
    });
    expect(document.querySelector('[data-testid="pilot-batch-edit-form"]')).toBeNull();
    expect(drawer()?.textContent).toContain('LAB1500 声学项目');
    expect(drawer()?.textContent).toContain('img-v1.1.0');
    expect(drawer()?.textContent).toContain('MECH-V1.1');
    expect(drawer()?.textContent).toContain('MO-202612-009');
    expect(drawer()?.textContent).toContain('20 / 20 / 19');
    expect(drawer()?.textContent).toContain('返修后复测通过');
    await waitFor(() => {
      const rowText = Array.from(container.querySelectorAll('[role="row"][row-id="21"]'))
        .map((el) => el.textContent ?? '')
        .join(' ');
      expect(rowText).toContain('95.0%');
      expect(rowText).toContain('LAB1500 声学项目');
      expect(rowText).toContain('MO-202612-009');
    });
    expect(container.querySelector('[data-testid="pilot-avg-fpy"]')?.textContent).toBe('96.0%');
    expect(container.querySelector('[data-testid="pilot-yield-trend-card"]')?.textContent).toContain('19/20');
    expect(onToast).toHaveBeenCalledWith('已保存试制批次 EVT-1500-01（FPY 95.0%）');
  });

  it('supports legacy custom owner role compatibility, empty project list friendly hint, and production order search placeholder', async () => {
    const { api, fixtures } = makeMockApi();
    vi.mocked(api.listPilotBatches).mockResolvedValue({ ...fixtures.pilotList, projects: [] });
    const roles = ['rd_builder'];
    const profile = { userId: '12', roles, ...computeWorkbenchCapabilities(roles, { rolesVerifiedFromDb: true }) };
    await act(async () => {
      root.render(
        <AccessControlProvider initialProfile={profile} skipInitialFetch>
          <DocRmaPilotPanel api={api} initialTab="pilot_batches" />
        </AccessControlProvider>,
      );
    });

    const searchInput = container.querySelector<HTMLInputElement>('input[aria-label="搜索试制批次"]');
    expect(searchInput?.placeholder).toContain('生产订单编码');

    // Empty project options show friendly hint without falling back to a numeric input
    await click(buttonByText('新建试制批次'));
    expect(container.querySelector('[data-testid="pilot-projects-empty-hint"]')?.textContent).toContain('暂无可选研发项目');
    expect(container.querySelector('input[aria-label="关联项目 ID"]')).toBeNull();
    expect(container.querySelectorAll('select:not([aria-hidden="true"])')).toHaveLength(0);

    // Legacy custom owner role ("声学测试组长") opens in custom mode with preserved value
    await waitFor(() => {
      expect(buttonByText('DVT-1500-01')).toBeTruthy();
    });
    await click(buttonByText('DVT-1500-01'));
    await click(buttonByText('编辑'));
    expect(field('试制责任角色').textContent).toContain('其他（自定义）');
    expect(field('自定义试制责任角色').value).toBe('声学测试组长');
  });

  it('keeps the edit input and original lock version when another member saved first', async () => {
    const api = await renderPilot('rd_builder');
    await click(buttonByText('EVT-1500-01'));
    await click(buttonByText('编辑'));
    setNativeValue(field('试制总结备注'), '我的备注');

    const { pilotList } = makeFixtures();
    vi.mocked(api.upsertPilotBatch).mockRejectedValue(
      new DocRmaPilotApiError(409, 'OPTIMISTIC_LOCK_CONFLICT', '已被并发修改，请刷新后重试'),
    );
    vi.mocked(api.listPilotBatches).mockResolvedValue({
      ...pilotList,
      rows: [{ ...pilotList.rows[0]!, summary_notes: '他人备注', lock_version: 2 }, pilotList.rows[1]!],
    });
    await submitEdit();
    await submitEdit();

    expect(document.querySelector('[data-testid="pilot-form-error"]')?.textContent).toContain('已被并发修改');
    expect(field('试制总结备注').value).toBe('我的备注');
    expect(vi.mocked(api.upsertPilotBatch).mock.calls.map(([input]) => input.expected_lock_version)).toEqual([1, 1]);

    await click(buttonByText('取消'));
    expect(drawer()?.textContent).toContain('他人备注');
    await click(buttonByText('编辑'));
    expect(field('试制总结备注').value).toBe('他人备注');
  });

  it('keeps an unsaved pilot edit open until it is canceled', async () => {
    await renderPilot('rd_builder');
    await click(buttonByText('EVT-1500-01'));
    await click(buttonByText('编辑'));
    setNativeValue(field('试制总结备注'), '未保存');

    await click(buttonByText('DVT-1500-01'));
    expect(field('试制总结备注').value).toBe('未保存');
    expect(document.querySelector('[data-testid="pilot-form-error"]')?.textContent).toContain('请先保存或取消');

    await click(buttonByText('取消'));
    await click(buttonByText('DVT-1500-01'));
    expect(document.querySelector('[data-testid="pilot-batch-edit-form"]')).toBeNull();
    expect(drawer()?.textContent).toContain('DVT 良率爬坡达标');
  });

  it('unwraps API payloads and surfaces DocRmaPilotApiError cleanly via APIClientLike & fetch fallback', async () => {
    const mockClient = {
      request: vi
        .fn()
        .mockResolvedValueOnce({ data: { data: { doc_no: 'LAB-SPEC-2026-0009', seq: 9 } } })
        .mockRejectedValueOnce({
          response: { status: 400, data: { error: { code: 'PII_VIOLATION', message: '禁止包含手机号' } } },
        }),
    };
    const api = createDocRmaPilotApi(mockClient as any);
    const res = await api.allocateDocNo({ prefix: 'LAB-SPEC', year_num: 2026 });
    expect(res.doc_no).toBe('LAB-SPEC-2026-0009');

    await expect(
      api.upsertRmaFeedback({
        product_sap_code: '7019991500',
        product_model: 'LAB1500',
        failure_symptom: '测试',
        root_cause_category: 'hardware',
        severity: 'major',
      }),
    ).rejects.toMatchObject({
      name: 'DocRmaPilotApiError',
      status: 400,
      code: 'PII_VIOLATION',
    });
    expect(new DocRmaPilotApiError(409, 'CONFLICT', 'x').status).toBe(409);
  });
});
