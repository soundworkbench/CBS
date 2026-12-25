// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BulkEnrichResult,
  PartAuditLogEntry,
  PartMasterEnrichedRecord,
  UpdatePartEngineeringResult,
} from '../src/shared/part-master/index.js';
import {
  buildPartEnrichTemplateCsv,
  fetchPartAuditLogsApi,
  fetchPartMasterDetailApi,
  getPartMasterApiClient,
  parsePartEnrichCsv,
  PartBulkImportModal,
  PartEngineeringEditor,
  PartMasterApiError,
  setPartMasterApiClient,
  updatePartEngineeringApi,
} from '../src/client/part-master/index.js';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FORBIDDEN_TERM = '\u95e8\u7981';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  setPartMasterApiClient(null);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  setPartMasterApiClient(null);
  vi.restoreAllMocks();
});

const SAMPLE_ENRICHED_PART: PartMasterEnrichedRecord = {
  sap_code: '7019998265',
  name: 'LAB1876 工业测量设备电池模组',
  product_type: 'HALB',
  product_group: 'BAT-LI',
  base_unit: 'PCS',
  plants_json: ['1000'],
  lifecycle: '已停用/冻结',
  sap_sync_status: '已同步',
  sap_changed_at: '2026-12-09T06:00:00.000Z',
  data_source: 'sap_live',
  product_old_id: 'OLD-BAT-1876',
  material_shelf: 'C-02-08',
  custom_attr1: '带锂电池 / 适配 LAB1876',
  low_level_code: '001',
  procurement_type: 'F',
  sap_deletion_flag: true,
  serial_profile: 'ZSN2',
  batch_managed: true,
  purchase_text: '需随附 UN38.3 航运安全报告',
  spec: '14.4V 6400mAh 锂电池包',
  eng_category: '电子元器件',
  mfr_brand: 'BAK',
  mpn: 'INR18650-32E-4S2P',
  package_spec: 'ABS 防爆灌封',
  preferred_grade: '优选',
  compliance_tags_json: ['RoHS', 'Ex'],
  datasheet_file_id: 'FILE-BAT-001',
  owner_name: '硬件工程师',
  avl_json: [
    {
      vendor: 'BAK',
      role: '主',
      mpn: 'INR18650-32E-4S2P',
      status: 'approved',
      note: '测量高低温验证通过',
    },
  ],
  eng_lock_version: 2,
  updated_at: '2026-12-10T08:00:00.000Z',
};

const SAMPLE_AUDIT_LOG: PartAuditLogEntry = {
  id: 101,
  sap_code: '7019998265',
  source: 'manual',
  actor_user_id: 'uid-eng-01',
  actor_name: '硬件工程师',
  before_json: { preferred_grade: '慎用' },
  after_json: { preferred_grade: '优选' },
  diff_json: [{ field: 'preferred_grade', before: '慎用', after: '优选' }],
  changed_fields_json: ['preferred_grade'],
  lock_version_before: 1,
  lock_version_after: 2,
  batch_id: null,
  reason: '完成高低温验证转优选',
  changed_at: '2026-12-10T08:00:00.000Z',
};

function setNativeInputValue(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) {
    setter.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function assertZeroColoredLeftBorderBars(el: HTMLElement) {
  const allNodes = [el, ...Array.from(el.querySelectorAll<HTMLElement>('*'))];
  for (const node of allNodes) {
    const inlineStyle = node.getAttribute('style') ?? '';
    expect(inlineStyle).not.toMatch(/border-left/i);
    expect(node.style.borderLeftWidth).not.toMatch(/^[234]px$/);
  }
}

describe('Wave 2 Track A — PartEngineeringEditor JSDOM Behavior', () => {
  it('renders SAP readonly extended card with deletion freeze alert & lithium badge, zero editable SAP inputs, saves engineering update, and expands audit logs', async () => {
    const onUpdatePart = vi.fn(async (_sap: string, input): Promise<UpdatePartEngineeringResult> => ({
      ok: true,
      part: {
        ...SAMPLE_ENRICHED_PART,
        mfr_brand: input.mfr_brand ?? SAMPLE_ENRICHED_PART.mfr_brand,
        preferred_grade: input.preferred_grade ?? SAMPLE_ENRICHED_PART.preferred_grade,
        eng_lock_version: 3,
      },
      auditLog: {
        ...SAMPLE_AUDIT_LOG,
        id: 102,
        lock_version_before: 2,
        lock_version_after: 3,
        diff_json: [{ field: 'mfr_brand', before: 'BAK', after: 'EVE' }],
      },
      changedFields: ['mfr_brand'],
    }));
    const onLoadAuditLogs = vi.fn(async () => ({
      sap_code: '7019998265',
      total: 1,
      items: [SAMPLE_AUDIT_LOG],
    }));

    await act(async () => {
      root.render(
        <PartEngineeringEditor
          part={SAMPLE_ENRICHED_PART}
          onUpdatePart={onUpdatePart}
          onLoadAuditLogs={onLoadAuditLogs}
        />,
      );
    });

    // SAP readonly card must have ZERO inputs/selects/textareas
    const sapCard = container.querySelector<HTMLElement>('[data-part-sap-readonly="true"]')!;
    expect(sapCard).not.toBeNull();
    expect(sapCard.querySelectorAll('input, select, [role="combobox"], textarea')).toHaveLength(0);
    expect(sapCard.textContent).toContain('OLD-BAT-1876');
    expect(sapCard.textContent).toContain('C-02-08');
    expect(sapCard.textContent).toContain('UN38.3');

    // Deletion alert & lithium badge visible
    const deletionAlert = container.querySelector<HTMLElement>('[data-part-deletion-alert="true"]')!;
    expect(deletionAlert).not.toBeNull();
    expect(deletionAlert.textContent).toContain('删除冻结');
    const lithiumBadge = container.querySelector<HTMLElement>('[data-part-lithium-badge="true"]')!;
    expect(lithiumBadge).not.toBeNull();
    expect(lithiumBadge.textContent).toContain('带锂电池');

    // Edit MFR and save
    const mfrInput = container.querySelector<HTMLInputElement>('[data-pm-field="mfr_brand"]')!;
    await act(async () => {
      setNativeInputValue(mfrInput, 'EVE');
    });

    const saveBtn = container.querySelector<HTMLButtonElement>('[data-part-eng-save="true"]')!;
    await act(async () => {
      saveBtn.click();
    });

    expect(onUpdatePart).toHaveBeenCalledTimes(1);
    expect(onUpdatePart.mock.calls[0]?.[1]).toMatchObject({
      expectedLockVersion: 2,
      mfr_brand: 'EVE',
      avl_json: [
        expect.objectContaining({
          vendor: 'BAK',
          note: '测量高低温验证通过',
        }),
      ],
    });
    expect(
      container.querySelector('[data-part-lock-version="3"]')?.textContent,
    ).toContain('v3');

    // Expand audit history
    const auditToggle = container.querySelector<HTMLButtonElement>('[data-part-audit-toggle="true"]')!;
    await act(async () => {
      auditToggle.click();
    });
    const auditList = container.querySelector('[data-part-audit-list="true"]')!;
    expect(auditList.textContent).toContain('EVE');

    assertZeroColoredLeftBorderBars(container);
    expect(container.textContent ?? '').not.toContain(FORBIDDEN_TERM);
  });

  it('displays 409 conflict banner, fetches live latest version via onReloadPart without stale short-circuit, and clears stale apiClient on null', async () => {
    const staleConflictSnapshot: PartMasterEnrichedRecord = {
      ...SAMPLE_ENRICHED_PART,
      mfr_brand: 'StaleSnapshotV5',
      eng_lock_version: 5,
    };
    const liveLatestFromServer: PartMasterEnrichedRecord = {
      ...SAMPLE_ENRICHED_PART,
      mfr_brand: 'Panasonic',
      eng_lock_version: 6,
    };
    const onUpdatePart = vi.fn().mockRejectedValue(
      new PartMasterApiError(409, 'OPTIMISTIC_LOCK_CONFLICT', '版本锁冲突：当前 v5', {
        currentLockVersion: 5,
        latestPart: staleConflictSnapshot,
      }),
    );
    const onReloadPart = vi.fn().mockResolvedValue(liveLatestFromServer);

    setPartMasterApiClient({ request: vi.fn() as any });
    await act(async () => {
      root.render(
        <PartEngineeringEditor
          part={SAMPLE_ENRICHED_PART}
          apiClient={null}
          onUpdatePart={onUpdatePart}
          onReloadPart={onReloadPart}
        />,
      );
    });
    // P2-1: explicit apiClient={null} clears stale module client
    expect(getPartMasterApiClient()).toBeNull();

    const saveBtn = container.querySelector<HTMLButtonElement>('[data-part-eng-save="true"]')!;
    await act(async () => {
      saveBtn.click();
    });

    const conflictBanner = container.querySelector('[data-part-conflict-banner="true"]')!;
    expect(conflictBanner).not.toBeNull();
    expect(conflictBanner.textContent).toContain('版本锁冲突');

    const reloadBtn = container.querySelector<HTMLButtonElement>('[data-part-conflict-reload="true"]')!;
    await act(async () => {
      reloadBtn.click();
    });

    // Must call live onReloadPart rather than short-circuiting to stale v5 snapshot
    expect(onReloadPart).toHaveBeenCalledWith('7019998265');
    expect(container.querySelector('[data-part-conflict-banner="true"]')).toBeNull();
    expect(
      container.querySelector<HTMLInputElement>('[data-pm-field="mfr_brand"]')?.value,
    ).toBe('Panasonic');
    expect(container.querySelector('[data-part-lock-version="6"]')).not.toBeNull();
  });
});

describe('Wave 2 Track A — PartBulkImportModal Wizard & CSV Parser', () => {
  it('parses CSV/TSV headers, runs dryRun preview, commits rows, and renders result report', async () => {
    const templateCsv = buildPartEnrichTemplateCsv();
    expect(templateCsv).toContain('sap_code,spec,eng_category');
    const parsedTemplate = parsePartEnrichCsv(templateCsv);
    expect(parsedTemplate.parseError).toBeNull();
    expect(parsedTemplate.rows).toHaveLength(1);
    expect(parsedTemplate.rows[0]?.sap_code).toBe('7049999899');

    const dryResult: BulkEnrichResult = {
      ok: true,
      dryRun: true,
      batchId: 'BULK-20261210-ABCD1234',
      totalRows: 2,
      matchedCount: 1,
      updatedCount: 0,
      unchangedCount: 0,
      notFoundCodes: ['7099000001'],
      errorCount: 0,
      errors: [],
      previews: [
        {
          rowIndex: 2,
          sap_code: '7019998265',
          name: 'LAB1876 电池模组',
          status: 'matched',
          changedFields: ['preferred_grade'],
          diff: [{ field: 'preferred_grade', before: '优选', after: 'CBB' }],
        },
        {
          rowIndex: 3,
          sap_code: '7099000001',
          name: '',
          status: 'not_found',
          changedFields: [],
          diff: [],
          error: 'SAP 料号 7099000001 不存在',
        },
      ],
      auditedCount: 0,
    };

    const commitResult: BulkEnrichResult = {
      ...dryResult,
      dryRun: false,
      updatedCount: 1,
      auditedCount: 1,
    };

    const onBulkEnrich = vi.fn(async (req) => (req.dryRun ? dryResult : commitResult));
    const onImported = vi.fn();
    const onClose = vi.fn();

    await act(async () => {
      root.render(
        <PartBulkImportModal
          open={true}
          onClose={onClose}
          onBulkEnrich={onBulkEnrich}
          onImported={onImported}
        />,
      );
    });

    const textarea = container.querySelector<HTMLTextAreaElement>(
      '[data-bulk-import-textarea="true"]',
    )!;
    await act(async () => {
      setNativeInputValue(
        textarea,
        'SAP料号\t优选等级\t原厂品牌\n7019998265\tCBB\tEVE\n7099000001\t优选\tTI',
      );
    });

    const dryBtn = container.querySelector<HTMLButtonElement>('[data-bulk-dry-run-btn="true"]')!;
    await act(async () => {
      dryBtn.click();
    });

    expect(onBulkEnrich).toHaveBeenCalledTimes(1);
    expect(onBulkEnrich.mock.calls[0]?.[0]).toMatchObject({ dryRun: true });
    expect(container.querySelector('[data-bulk-preview-step="true"]')?.textContent).toContain(
      '7099000001',
    );

    const commitBtn = container.querySelector<HTMLButtonElement>('[data-bulk-commit-btn="true"]')!;
    await act(async () => {
      commitBtn.click();
    });

    expect(onBulkEnrich).toHaveBeenCalledTimes(2);
    expect(onBulkEnrich.mock.calls[1]?.[0]).toMatchObject({ dryRun: false });
    expect(onImported).toHaveBeenCalledWith(commitResult);
    expect(container.querySelector('[data-bulk-commit-report="true"]')?.textContent).toContain(
      'BULK-20261210-ABCD1234',
    );

    assertZeroColoredLeftBorderBars(container);
    expect(container.textContent ?? '').not.toContain(FORBIDDEN_TERM);

    // P2-1: Escape in step 3 resets internal wizard state so reopening starts fresh at step 1
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-bulk-import-textarea="true"]')).not.toBeNull();
    expect(
      container.querySelector<HTMLTextAreaElement>('[data-bulk-import-textarea="true"]')?.value,
    ).toBe('');

    // P2-2: Multi-line quoted CSV cells are preserved intact as a single row
    const multilineCsv =
      'sap_code,spec,mfr_brand\n7049999899,"温度 -40~85℃\n防爆 Ex ib",Knowles\n';
    const parsedMulti = parsePartEnrichCsv(multilineCsv);
    expect(parsedMulti.parseError).toBeNull();
    expect(parsedMulti.rows).toHaveLength(1);
    expect(parsedMulti.rows[0]?.spec).toBe('温度 -40~85℃\n防爆 Ex ib');
    expect(parsedMulti.rows[0]?.mfr_brand).toBe('Knowles');
  });
});

describe('Wave 2 Track A — API Client Contract & Static Guardrails (Zero antd / Zero border-left / <600L)', () => {
  it('routes all API calls through NocoBase APIClient with exact server action names', async () => {
    const requestMock = vi.fn(async (cfg: any): Promise<{ data: any }> => {
      if (cfg.url === 'plmWorkbench:plmPartMasterDetail') {
        return { data: { data: SAMPLE_ENRICHED_PART } };
      }
      if (cfg.url === 'plmWorkbench:plmPartAuditLogs') {
        return { data: { data: { sap_code: '7019998265', total: 1, items: [SAMPLE_AUDIT_LOG] } } };
      }
      return {
        data: {
          data: {
            ok: true,
            part: { ...SAMPLE_ENRICHED_PART, eng_lock_version: 3 },
            auditLog: SAMPLE_AUDIT_LOG,
            changedFields: ['mfr_brand'],
          },
        },
      };
    });

    setPartMasterApiClient({ request: requestMock });

    const detail = await fetchPartMasterDetailApi('7019998265');
    expect(detail.sap_code).toBe('7019998265');

    const upd = await updatePartEngineeringApi('7019998265', {
      expectedLockVersion: 2,
      mfr_brand: 'EVE',
    });
    expect(upd.part.eng_lock_version).toBe(3);

    const logs = await fetchPartAuditLogsApi('7019998265', { limit: 20 });
    expect(logs.total).toBe(1);

    expect(requestMock.mock.calls.map((c) => c[0].url)).toEqual([
      'plmWorkbench:plmPartMasterDetail',
      'plmWorkbench:plmPartEngineeringUpdate',
      'plmWorkbench:plmPartAuditLogs',
    ]);
  });

  it('enforces zero antd imports, zero border-left vertical bars, zero forbidden terms, and <600 lines per .tsx file', () => {
    const clientDir = path.resolve(__dirname, '../src/client/part-master');
    const files = fs.readdirSync(clientDir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
    expect(files.length).toBeGreaterThanOrEqual(4);

    for (const file of files) {
      const content = fs.readFileSync(path.join(clientDir, file), 'utf8');
      expect(content, `${file} must not import antd`).not.toMatch(/from\s+['"]antd['"]/);
      expect(content, `${file} must not use border-left / borderLeft`).not.toMatch(
        /border-left|borderLeft/i,
      );
      expect(content, `${file} must not contain forbidden term`).not.toContain(FORBIDDEN_TERM);

      if (file.endsWith('.tsx')) {
        const lineCount = content.split(/\r?\n/).length;
        expect(lineCount, `${file} must stay strictly under 600 lines (got ${lineCount})`).toBeLessThan(
          600,
        );
      }
    }
  });
});
