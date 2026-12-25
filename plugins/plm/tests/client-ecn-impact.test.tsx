// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  EcnDispositionsListResponse,
  MassReplaceExecuteResponse,
  MassReplaceJobsListResponse,
  MassReplacePreviewResponse,
  PartChangeImpactResult,
} from '../src/shared/ecn-impact/index';
import {
  createEcnImpactApi,
  EcnImpactApiError,
  EcnImpactPanel,
  type EcnImpactApiClient,
} from '../src/client/ecn-impact/index';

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
    expect(inlineStyle, 'DOM must not use colored border-left stripe').not.toMatch(
      /border-left\s*:/i,
    );
  }
}

function makeFixtures(): {
  impact: PartChangeImpactResult;
  dispositions: EcnDispositionsListResponse;
  preview: MassReplacePreviewResponse;
  executed: MassReplaceExecuteResponse;
  jobs: MassReplaceJobsListResponse;
} {
  return {
    impact: {
      part_sap_code: '7004001235',
      part_name: '贴片电阻 10K 0402',
      part_rev: 'A.2',
      part_category: '器件',
      part_tool: 'Cadence',
      part_lifecycle: '已发布',
      max_depth_used: 8,
      reached_depth: 3,
      cycle_detected: true,
      cycles_skipped: 1,
      truncated: false,
      truncation_reasons: [],
      affected_assemblies: [
        {
          sap_code: '7001002758-EX',
          name: 'DEMO5102 防爆测试设备',
          product_type: 'FERT',
          category: '整机',
          lifecycle: '已发布',
          min_depth: 3,
          max_depth: 3,
          per_unit_qty: 8,
          unit: 'PCS',
          is_finished_product: true,
          is_top_level: true,
          data_sources: ['sap_live'],
          sample_path: ['7004001235', '7006-PCBA', '7001002758-EX'],
          ex_protected: true,
          ex_signals: ['防爆证书:CNEx25.8899X'],
          cert_nos: ['CNEx25.8899X'],
          lock_ids: [12],
        },
        {
          sap_code: '7001002758-STD',
          name: 'DEMO5102 标准测试设备',
          product_type: 'FERT',
          category: '整机',
          lifecycle: '已发布',
          min_depth: 2,
          max_depth: 2,
          per_unit_qty: 4,
          unit: 'PCS',
          is_finished_product: true,
          is_top_level: true,
          data_sources: ['sap_live'],
          sample_path: ['7004001235', '7001002758-STD'],
          ex_protected: false,
          ex_signals: [],
          cert_nos: [],
          lock_ids: [],
        },
      ],
      affected_finished_products: [
        {
          sap_code: '7001002758-EX',
          name: 'DEMO5102 防爆测试设备',
          product_type: 'FERT',
          category: '整机',
          lifecycle: '已发布',
          min_depth: 3,
          max_depth: 3,
          per_unit_qty: 8,
          unit: 'PCS',
          is_finished_product: true,
          is_top_level: true,
          data_sources: ['sap_live'],
          sample_path: ['7004001235', '7006-PCBA', '7001002758-EX'],
          ex_protected: true,
          ex_signals: ['防爆证书:CNEx25.8899X'],
          cert_nos: ['CNEx25.8899X'],
          lock_ids: [12],
        },
        {
          sap_code: '7001002758-STD',
          name: 'DEMO5102 标准测试设备',
          product_type: 'FERT',
          category: '整机',
          lifecycle: '已发布',
          min_depth: 2,
          max_depth: 2,
          per_unit_qty: 4,
          unit: 'PCS',
          is_finished_product: true,
          is_top_level: true,
          data_sources: ['sap_live'],
          sample_path: ['7004001235', '7001002758-STD'],
          ex_protected: false,
          ex_signals: [],
          cert_nos: [],
          lock_ids: [],
        },
      ],
      affected_projects: [
        {
          id: 1,
          work_item_id: 'PROJ-5102',
          name: 'DEMO5102 二代防爆机型研发',
          line_name: '工业图像产品线',
          stage: '验证',
          status: 'open',
          is_key_project: true,
          planned_release_date: '2026-12-30',
          matched_by: ['产品型号:DEMO5102'],
        },
      ],
      affected_certs: [
        {
          id: 2,
          cert_no: 'CNEx25.8899X',
          cert_type: '防爆Ex',
          material: '7001002758-EX',
          product_name: 'DEMO5102-EX',
          authority: '国家防爆中心',
          status: 'valid',
          safety_critical: true,
          is_ex_cert: true,
          expires_at: null,
        },
      ],
      affected_ex_locks: [
        {
          id: 12,
          parent_sap_code: '7001002758-EX',
          part_sap_code: '7004001235',
          guard_type: 'ex_proof_cdf',
          cert_no: 'CNEx25.8899X',
          allow_substitute_with_ecr: false,
          reason: '本安回路限流电阻禁替',
          status: 'locked',
        },
      ],
      has_ex_impact: true,
      risk_score: 92,
      risk_level: 'critical',
      recommended_review_depts: [
        { dept: '硬件', mandatory: true, reasons: ['电路物料变更'] },
        { dept: '安规防爆', mandatory: true, reasons: ['波及防爆证书'] },
        { dept: '供应链', mandatory: true, reasons: ['波及 2 款整机'] },
      ],
      summary: {
        assembly_count: 2,
        finished_product_count: 2,
        active_project_count: 1,
        cert_count: 1,
        ex_cert_count: 1,
        ex_lock_count: 1,
      },
    },
    dispositions: {
      total: 1,
      items: [
        {
          id: 10,
          ecn_id: 5,
          ecn_no: 'ECN-2026-0102',
          affected_part_sap_code: '7004001235',
          affected_parent_sap_code: '7001002758-STD',
          wip_action: 'use_as_is',
          stock_action: 'rework',
          on_order_action: 'revise_po',
          field_action: 'none',
          resulting_part_sap_code: '7004001237',
          notes: '标准机型按批次切换',
          status: 'draft',
          lock_version: 1,
          updated_by_name: '硬件工程师',
          created_at: '2026-12-10T05:00:00.000Z',
          updated_at: '2026-12-10T05:00:00.000Z',
        },
      ],
    },
    preview: {
      job: {
        id: 20,
        job_code: 'MRJ-20261210-AA11BB',
        ecn_no: 'ECN-2026-0102',
        old_sap_code: '7004001235',
        new_sap_code: '7004001237',
        target_parents_json: ['7001002758-STD', '7001002758-EX'],
        ex_blocked_parents_json: [
          {
            parent_sap_code: '7001002758-EX',
            parent_name: 'DEMO5102 防爆测试设备',
            guard_source: 'explicit_lock',
            guard_type: 'ex_proof_cdf',
            cert_no: 'CNEx25.8899X',
            lock_ids: [12],
            allow_ecn_override: false,
            reason: '命中防爆绝对禁替锁，强制隔离拦截',
          },
        ],
        applied_parents_json: [],
        status: 'previewed',
        actor_user_id: 9,
        actor_name: 'PLM管理员',
        created_at: '2026-12-10T06:00:00.000Z',
      },
      old_sap_code: '7004001235',
      new_sap_code: '7004001237',
      ecn_no: 'ECN-2026-0102',
      ecn_valid_for_override: false,
      ecn_validation_note: 'ECN 尚未生效',
      target_parents: ['7001002758-STD', '7001002758-EX'],
      eligible_parents: [
        {
          parent_sap_code: '7001002758-STD',
          parent_name: 'DEMO5102 标准测试设备',
          draft_rows_matched: 2,
          existing_local_sub_count: 0,
          override_ecn_no: null,
          override_ecr_no: null,
          sap_live_untouched: true,
        },
      ],
      ex_blocked_parents: [
        {
          parent_sap_code: '7001002758-EX',
          parent_name: 'DEMO5102 防爆测试设备',
          guard_source: 'explicit_lock',
          guard_type: 'ex_proof_cdf',
          cert_no: 'CNEx25.8899X',
          lock_ids: [12],
          allow_ecn_override: false,
          reason: '命中防爆绝对禁替锁，强制隔离拦截',
        },
      ],
      sap_live_protected_note: '仅更新草稿 EBOM 与局部替代，严禁篡改 SAP 只读正式 BOM',
    },
    executed: {
      job: {
        id: 21,
        job_code: 'MRJ-20261210-CC22DD',
        ecn_no: 'ECN-2026-0102',
        old_sap_code: '7004001235',
        new_sap_code: '7004001237',
        target_parents_json: ['7001002758-STD', '7001002758-EX'],
        ex_blocked_parents_json: [
          {
            parent_sap_code: '7001002758-EX',
            parent_name: 'DEMO5102 防爆测试设备',
            guard_source: 'explicit_lock',
            guard_type: 'ex_proof_cdf',
            cert_no: 'CNEx25.8899X',
            lock_ids: [12],
            allow_ecn_override: false,
            reason: '命中防爆绝对禁替锁，强制隔离拦截',
          },
        ],
        applied_parents_json: [
          {
            parent_sap_code: '7001002758-STD',
            parent_name: 'DEMO5102 标准测试设备',
            draft_bom_ids: [301],
            draft_rows_updated: 2,
            local_substitute_id: 77,
            local_substitute_action: 'created',
            sap_live_untouched: true,
            override_ecn_no: null,
            override_ecr_no: null,
          },
        ],
        status: 'partial_blocked',
        actor_user_id: 9,
        actor_name: 'PLM管理员',
        created_at: '2026-12-10T06:05:00.000Z',
      },
      status: 'partial_blocked',
      applied_parents: [
        {
          parent_sap_code: '7001002758-STD',
          parent_name: 'DEMO5102 标准测试设备',
          draft_bom_ids: [301],
          draft_rows_updated: 2,
          local_substitute_id: 77,
          local_substitute_action: 'created',
          sap_live_untouched: true,
          override_ecn_no: null,
          override_ecr_no: null,
        },
      ],
      ex_blocked_parents: [
        {
          parent_sap_code: '7001002758-EX',
          parent_name: 'DEMO5102 防爆测试设备',
          guard_source: 'explicit_lock',
          guard_type: 'ex_proof_cdf',
          cert_no: 'CNEx25.8899X',
          lock_ids: [12],
          allow_ecn_override: false,
          reason: '命中防爆绝对禁替锁，强制隔离拦截',
        },
      ],
      total_draft_rows_updated: 2,
      total_local_substitutes_written: 1,
      sap_live_untouched: true,
    },
    jobs: {
      total: 1,
      items: [],
    },
  };
}

describe('Client EcnImpactPanel static guardrails (zero antd, zero colored border-left, <550L per .tsx)', () => {
  it('verifies zero antd imports, zero borderLeft stripes, and strict .tsx line limits', () => {
    const clientDir = path.resolve(__dirname, '../src/client/ecn-impact');
    const files = fs.readdirSync(clientDir);
    expect(files.length).toBeGreaterThanOrEqual(5);

    for (const file of files) {
      const content = fs.readFileSync(path.join(clientDir, file), 'utf8');
      expect(content, `${file} must not import antd`).not.toMatch(/from\s+['"]antd['"]/);
      expect(content, `${file} must not use colored border-left stripes`).not.toMatch(
        /borderLeft|border-left/i,
      );
      if (file.endsWith('.tsx')) {
        const lineCount = content.split(/\r?\n/).length;
        expect(lineCount, `${file} must be strictly < 550 lines`).toBeLessThan(550);
      }
    }
  });
});

describe('EcnImpactPanel interactive 3-segment behavior (JSDOM)', () => {
  it('runs impact analysis, renders 7001 products/projects/certs, and hands off to dispositions & mass replace', async () => {
    const fx = makeFixtures();
    const api: EcnImpactApiClient = {
      analyzeImpact: vi.fn().mockResolvedValue(fx.impact),
      listDispositions: vi.fn().mockResolvedValue(fx.dispositions),
      upsertDisposition: vi.fn().mockResolvedValue({
        disposition: fx.dispositions.items[0]!,
        created: true,
      }),
      deleteDisposition: vi.fn().mockResolvedValue({ deleted: fx.dispositions.items[0]! }),
      previewMassReplace: vi.fn().mockResolvedValue(fx.preview),
      executeMassReplace: vi.fn().mockResolvedValue(fx.executed),
      listMassReplaceJobs: vi.fn().mockResolvedValue({
        total: 1,
        items: [fx.executed.job],
      }),
    };

    await act(async () => {
      root.render(
        <EcnImpactPanel
          initialPartSapCode="7004001235"
          initialEcnNo="ECN-2026-0102"
          apiClient={api}
        />,
      );
    });

    expect(api.analyzeImpact).toHaveBeenCalledWith({ part_sap_code: '7004001235', max_depth: 8 });
    await vi.waitFor(() => expect(container.textContent).toContain('DEMO5102 防爆测试设备'), { timeout: 5000 });
    expect(container.textContent).toContain('CNEx25.8899X');
    expect(container.textContent).toContain('DEMO5102 二代防爆机型研发');
    expect(container.querySelector('[data-testid="impact-cycle-badge"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="review-dept-安规防爆"]')).not.toBeNull();
    assertNoColoredBorderLeft(container);

    // Click handoff button to Segment 3 (Mass Replace)
    const toMassBtn = container.querySelector(
      '[data-testid="impact-to-mass-replace-btn"]',
    ) as HTMLButtonElement;
    expect(toMassBtn).not.toBeNull();
    await act(async () => {
      toMassBtn.click();
    });

    expect(container.querySelector('[data-testid="ecn-mass-replace-section"]')).not.toBeNull();
    const parentsInput = container.querySelector(
      '[data-testid="mass-parents-input"]',
    ) as HTMLInputElement;
    expect(parentsInput.value).toContain('7001002758-EX');
    expect(parentsInput.value).toContain('7001002758-STD');

    // Fill new SAP and click Preview
    const newSapInput = container.querySelector(
      '[data-testid="mass-new-sap-input"]',
    ) as HTMLInputElement;
    await act(async () => {
      setNativeValue(newSapInput, '7004001237');
    });

    const previewBtn = container.querySelector(
      '[data-testid="mass-preview-btn"]',
    ) as HTMLButtonElement;
    await act(async () => {
      previewBtn.click();
    });

    expect(api.previewMassReplace).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="mass-eligible-7001002758-STD"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="mass-blocked-7001002758-EX"]')).not.toBeNull();
    expect(container.textContent).toContain('绝不误改');

    // Click Execute
    const execBtn = container.querySelector(
      '[data-testid="mass-execute-btn"]',
    ) as HTMLButtonElement;
    await act(async () => {
      execBtn.click();
    });

    expect(api.executeMassReplace).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="mass-execute-result"]')).not.toBeNull();
    expect(container.textContent).toContain('MRJ-20261210-CC22DD');

    // Switch to Segment 2 (Dispositions) and submit a 4-quadrant record
    const dispTab = container.querySelector(
      '[data-testid="ecn-impact-tab-dispositions"]',
    ) as HTMLButtonElement;
    await act(async () => {
      dispTab.click();
    });

    expect(container.querySelector('[data-testid="ecn-disposition-section"]')).not.toBeNull();
    await vi.waitFor(() => expect(container.querySelector('[data-testid="disp-row-10"]')).not.toBeNull(), { timeout: 5000 });

    const parentInput = container.querySelector('[data-testid="disp-input-parent"]') as HTMLInputElement;
    await act(async () => {
      setNativeValue(parentInput, '7001002758-STD');
    });
    const form = container.querySelector('[data-testid="disposition-form"]') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(api.upsertDisposition).toHaveBeenCalledTimes(1);
    assertNoColoredBorderLeft(container);
  });

  it('wraps NocoBase API errors into EcnImpactApiError via createEcnImpactApi', async () => {
    const fakeClient = {
      request: vi.fn().mockRejectedValue({
        response: {
          status: 403,
          data: { code: 'FORBIDDEN', message: '仅限 plm_admin 执行批量替料' },
        },
      }),
    };
    const api = createEcnImpactApi(fakeClient as any);
    await expect(
      api.executeMassReplace({ old_sap_code: '7004-A', new_sap_code: '7004-B' }),
    ).rejects.toBeInstanceOf(EcnImpactApiError);
  });
});
