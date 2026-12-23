// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BulkAvlImportResponse,
  BulkCertImportResponse,
  InsightsReconcileStatusResponse,
  InsightsReconcileSummary,
} from '../src/shared/wave2-ops/index';
import {
  AVL_SUPPLIER_CSV_TEMPLATE,
  bulkImportAvlSuppliersApi,
  COMPLIANCE_CERT_CSV_TEMPLATE,
  fetchInsightsReconcileStatus,
  InsightsReconcileBar,
  QualityBulkImportModal,
  runInsightsReconcileApi,
  setWave2OpsApiClient,
  Wave2OpsApiError,
} from '../src/client/wave2-ops/index';
import { sendError } from '../src/server/auth-helpers';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  setWave2OpsApiClient(null);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  setWave2OpsApiClient(null);
  vi.restoreAllMocks();
});

function setNativeTextareaValue(element: HTMLTextAreaElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
  descriptor?.set?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('Wave 2 Track C: InsightsReconcileBar component', () => {
  it('renders last reconciliation metrics and executes one-click manual reconciliation', async () => {
    const initialStatus: InsightsReconcileStatusResponse = {
      inFlight: false,
      cooldownMs: 60_000,
      cooldownRemainingSec: 0,
      lastRun: {
        reconciledAt: '2031-12-10T08:30:00.000Z',
        trigger: 'scheduled',
        planningSource: 'live',
        scannedParts: 120,
        scannedPlanningProducts: 85,
        scannedMarketingSkus: 90,
        added: 2,
        autoResolvedToVerifying: 1,
        stillOpen: 5,
        unchanged: 10,
        changes: [],
      },
    };

    const nextSummary: InsightsReconcileSummary = {
      reconciledAt: '2031-12-10T09:15:00.000Z',
      trigger: 'manual',
      planningSource: 'live',
      scannedParts: 121,
      scannedPlanningProducts: 87,
      scannedMarketingSkus: 90,
      added: 1,
      autoResolvedToVerifying: 3,
      stillOpen: 3,
      unchanged: 11,
      changes: [],
    };

    const onRunReconcile = vi.fn().mockResolvedValue(nextSummary);
    const onReconciled = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(InsightsReconcileBar, {
          initialStatus,
          onRunReconcile,
          onReconciled,
        }),
      );
    });

    expect(container.querySelector('[data-testid="reconcile-count-added"]')?.textContent).toContain('2');
    expect(container.querySelector('[data-testid="reconcile-count-verifying"]')?.textContent).toContain('1');

    const triggerBtn = container.querySelector('[data-testid="reconcile-trigger-btn"]') as HTMLButtonElement;
    expect(triggerBtn.disabled).toBe(false);
    expect(triggerBtn.textContent).toContain('一键重新三源对账');

    await act(async () => {
      triggerBtn.click();
    });

    expect(onRunReconcile).toHaveBeenCalledWith({ trigger: 'manual' });
    expect(onReconciled).toHaveBeenCalledWith(nextSummary);
    expect(container.querySelector('[data-testid="reconcile-count-added"]')?.textContent).toContain('1');
    expect(container.querySelector('[data-testid="reconcile-count-verifying"]')?.textContent).toContain('3');
    expect(container.querySelector('[data-testid="reconcile-feedback"]')?.textContent).toContain('自动转待核验 3 条');
    expect(triggerBtn.disabled).toBe(true);
    expect(triggerBtn.textContent).toContain('冷却中');
  });

  it('handles 429 cooldown error cleanly and updates remaining cooldown button', async () => {
    const onRunReconcile = vi.fn().mockRejectedValue(
      new Wave2OpsApiError(429, 'RECONCILE_COOLDOWN', '三源对账冷却中，请在 42 秒后重试', {
        cooldownRemainingSec: 42,
      }),
    );

    await act(async () => {
      root.render(
        React.createElement(InsightsReconcileBar, {
          initialStatus: { inFlight: false, cooldownMs: 60_000, cooldownRemainingSec: 0, lastRun: null },
          onRunReconcile,
        }),
      );
    });

    const triggerBtn = container.querySelector('[data-testid="reconcile-trigger-btn"]') as HTMLButtonElement;
    await act(async () => {
      triggerBtn.click();
    });

    expect(container.querySelector('[data-testid="reconcile-feedback"]')?.textContent).toContain('42 秒');
    expect(triggerBtn.disabled).toBe(true);
    expect(triggerBtn.textContent).toContain('42s');
  });
});

describe('Wave 2 Track C: QualityBulkImportModal wizard', () => {
  it('confirms only the same certificate CSV that passed precheck', async () => {
    const preview: BulkCertImportResponse = {
      kind: 'compliance_certs', dryRun: true, totalRows: 1, validRows: 1, insertCount: 1, updateCount: 0,
      errorCount: 0, committedCount: 0, expiringSoonCount: 0, expiredCount: 0,
      processedAt: '2030-01-01T22:00:00Z', rows: [],
    };
    const onImportCerts = vi.fn().mockResolvedValueOnce(preview)
      .mockResolvedValueOnce({ ...preview, dryRun: false, committedCount: 1 });
    await act(async () => {
      root.render(<QualityBulkImportModal open onClose={vi.fn()} onImportCerts={onImportCerts} />);
    });
    const csvText = COMPLIANCE_CERT_CSV_TEMPLATE;
    await act(async () => setNativeTextareaValue(container.querySelector('textarea')!, csvText));
    expect(container.querySelector('[data-testid="confirm-commit-btn"]')).toBeNull();
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="run-dry-run-btn"]')!.click());
    expect(onImportCerts.mock.calls).toEqual([[{ csvText, dryRun: true }]]);
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="confirm-commit-btn"]')!.click());
    expect(onImportCerts).toHaveBeenNthCalledWith(2, { csvText, dryRun: false });
    expect(container.querySelector('[data-testid="bulk-import-done"]')).toBeTruthy();
  });

  it('supports switching between Certs & AVL tabs, CSV template download, dryRun preview blocking errors, and clean commit', async () => {
    const createObjectURL = vi.fn(() => 'blob:mock-csv');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    const errorPreview: BulkCertImportResponse = {
      kind: 'compliance_certs',
      dryRun: true,
      totalRows: 2,
      validRows: 1,
      insertCount: 1,
      updateCount: 0,
      errorCount: 1,
      expiringSoonCount: 1,
      expiredCount: 0,
      committedCount: 0,
      processedAt: '2031-12-10T09:00:00.000Z',
      rows: [
        {
          rowIndex: 1,
          certNo: 'EX-2026-001',
          certType: '防爆Ex',
          material: '5010001735',
          productName: 'UNIT-338',
          action: 'insert',
          expiryStatus: 'expiring_soon',
          daysRemaining: 45,
          expiringWithin90Days: true,
          errors: [],
        },
        {
          rowIndex: 2,
          certNo: 'BAD-002',
          action: 'error',
          errors: ['expiresAt: 日期格式须为有效 YYYY-MM-DD'],
        },
      ],
    };

    const cleanAvlPreview: BulkAvlImportResponse = {
      kind: 'avl_suppliers',
      dryRun: true,
      totalRows: 1,
      validRows: 1,
      affectedPartsCount: 1,
      insertCount: 1,
      updateCount: 0,
      errorCount: 0,
      committedPartsCount: 0,
      processedAt: '2031-12-10T09:05:00.000Z',
      rows: [
        {
          rowIndex: 1,
          sapCode: '5013000237',
          partName: 'RK3588 底板',
          vendor: '华南智造科技',
          role: '备',
          mpn: 'HN-RK3588-ALT',
          status: 'approved',
          action: 'insert',
          errors: [],
        },
      ],
    };

    const committedAvl: BulkAvlImportResponse = {
      ...cleanAvlPreview,
      dryRun: false,
      committedPartsCount: 1,
    };

    const onImportCerts = vi.fn().mockResolvedValue(errorPreview);
    const onImportAvl = vi
      .fn()
      .mockResolvedValueOnce(cleanAvlPreview)
      .mockResolvedValueOnce(committedAvl);
    const onImported = vi.fn();
    const onClose = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(QualityBulkImportModal, {
          open: true,
          onClose,
          onImportCerts,
          onImportAvl,
          onImported,
        }),
      );
    });

    // 1. Download template in certs mode
    const dlBtn = container.querySelector('[data-testid="download-template-btn"]') as HTMLButtonElement;
    await act(async () => {
      dlBtn.click();
    });
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);

    // 2. Dry-run certs CSV with 1 error -> confirm commit MUST be disabled
    const textarea = container.querySelector('[data-testid="csv-text-input"]') as HTMLTextAreaElement;
    await act(async () => {
      setNativeTextareaValue(textarea, COMPLIANCE_CERT_CSV_TEMPLATE);
    });

    const dryBtn = container.querySelector('[data-testid="run-dry-run-btn"]') as HTMLButtonElement;
    await act(async () => {
      dryBtn.click();
    });

    expect(onImportCerts).toHaveBeenCalledWith({
      csvText: COMPLIANCE_CERT_CSV_TEMPLATE,
      dryRun: true,
    });
    expect(container.querySelector('[data-testid="preview-error"]')?.textContent).toContain('1');
    expect(container.querySelector('[data-testid="preview-expiring"]')?.textContent).toContain('1');
    const confirmBtnBlocked = container.querySelector('[data-testid="confirm-commit-btn"]') as HTMLButtonElement;
    expect(confirmBtnBlocked.disabled).toBe(true);

    // 3. Switch tab to AVL mode, dry-run clean CSV, then confirm commit
    const avlTab = container.querySelector('[data-testid="import-tab-avl_suppliers"]') as HTMLButtonElement;
    await act(async () => {
      avlTab.click();
    });
    expect(container.textContent).toContain('严禁包含价格');

    const avlTextarea = container.querySelector('[data-testid="csv-text-input"]') as HTMLTextAreaElement;
    await act(async () => {
      setNativeTextareaValue(avlTextarea, AVL_SUPPLIER_CSV_TEMPLATE);
    });
    await act(async () => {
      (container.querySelector('[data-testid="run-dry-run-btn"]') as HTMLButtonElement).click();
    });

    expect(onImportAvl).toHaveBeenNthCalledWith(1, {
      csvText: AVL_SUPPLIER_CSV_TEMPLATE,
      dryRun: true,
    });
    const confirmBtn = container.querySelector('[data-testid="confirm-commit-btn"]') as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(false);

    await act(async () => {
      confirmBtn.click();
    });

    expect(onImportAvl).toHaveBeenNthCalledWith(2, {
      csvText: AVL_SUPPLIER_CSV_TEMPLATE,
      dryRun: false,
    });
    expect(onImported).toHaveBeenCalledWith(committedAvl);
    expect(container.querySelector('[data-testid="bulk-import-done"]')?.textContent).toContain('已安全合并 1 个物料');
  });

  it('reuses NocoBase APIClient when bound via setWave2OpsApiClient', async () => {
    const mockClient: any = {
      request: vi.fn().mockResolvedValue({
        data: {
          data: {
            inFlight: false,
            cooldownMs: 60_000,
            cooldownRemainingSec: 0,
            lastRun: null,
          },
        },
      }),
    };
    setWave2OpsApiClient(mockClient);
    const res = await fetchInsightsReconcileStatus();
    expect(mockClient.request).toHaveBeenCalledWith({
      url: 'plmWorkbench:insightsReconcileStatus',
      method: 'get',
      params: undefined,
      data: undefined,
    });
    expect(res.cooldownMs).toBe(60_000);
  });

  it('[P1-4] preserves flat server sendError details (cooldownRemainingSec & violations) through wave2OpsApi into InsightsReconcileBar', async () => {
    // Produce REAL server sendError ctx.body for 429 cooldown
    const cooldownCtx: any = {};
    sendError(cooldownCtx, 429, 'RECONCILE_COOLDOWN', '三源对账冷却中，请在 37 秒后重试', {
      cooldownRemainingSec: 37,
    });

    const mockClient429: any = {
      request: vi.fn().mockRejectedValue({
        response: {
          status: cooldownCtx.status,
          data: cooldownCtx.body,
        },
      }),
    };
    setWave2OpsApiClient(mockClient429);

    let caughtCooldown: unknown;
    try {
      await runInsightsReconcileApi({ trigger: 'manual' });
    } catch (err) {
      caughtCooldown = err;
    }
    expect(caughtCooldown).toBeInstanceOf(Wave2OpsApiError);
    expect((caughtCooldown as Wave2OpsApiError).status).toBe(429);
    expect((caughtCooldown as Wave2OpsApiError).code).toBe('RECONCILE_COOLDOWN');
    expect((caughtCooldown as Wave2OpsApiError).details).toMatchObject({
      cooldownRemainingSec: 37,
    });

    // Also verify 400 flat sendError violations survive intact via fetch fallback
    const piiCtx: any = {};
    sendError(piiCtx, 400, 'FORBIDDEN_PII_OR_PRICE_FIELD', '拦截敏感字段：底价', {
      violations: [{ path: 'header.底价', detail: '禁止导入价格字段：底价' }],
    });
    setWave2OpsApiClient(null);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: piiCtx.status,
        json: async () => piiCtx.body,
      }),
    );

    let caughtPii: unknown;
    try {
      await bulkImportAvlSuppliersApi({ csvText: 'sapCode,底价\n5013000237,100', dryRun: true });
    } catch (err) {
      caughtPii = err;
    }
    expect(caughtPii).toBeInstanceOf(Wave2OpsApiError);
    expect((caughtPii as Wave2OpsApiError).code).toBe('FORBIDDEN_PII_OR_PRICE_FIELD');
    expect((caughtPii as Wave2OpsApiError).details).toMatchObject({
      violations: [{ path: 'header.底价', detail: '禁止导入价格字段：底价' }],
    });
  });
});

describe('Wave 2 Track C: Static Hygiene Guardrails (zero antd, zero border-left, zero forbidden terms, <600 lines)', () => {
  const clientDir = path.resolve(__dirname, '../src/client/wave2-ops');
  const serverDir = path.resolve(__dirname, '../src/server/wave2-ops');
  const sharedDir = path.resolve(__dirname, '../src/shared/wave2-ops');
  const forbiddenTerm = '\u95e8\u7981';

  it('enforces zero antd imports, zero border-left vertical accent bars, and <600 lines per .tsx in src/client/wave2-ops', () => {
    const clientFiles = fs.readdirSync(clientDir).filter((f) => /\.(ts|tsx)$/.test(f));
    expect(clientFiles.length).toBeGreaterThanOrEqual(3);

    for (const file of clientFiles) {
      const content = fs.readFileSync(path.join(clientDir, file), 'utf8');
      expect(content).not.toMatch(/from\s+['"]antd['"]/);
      expect(content).not.toMatch(/require\(\s*['"]antd['"]\s*\)/);
      expect(content).not.toMatch(/border-left|borderLeft/i);
      expect(content).not.toContain(forbiddenTerm);

      if (file.endsWith('.tsx')) {
        const lineCount = content.split(/\r?\n/).length;
        expect(lineCount, `${file} exceeds 600-line ceiling (${lineCount})`).toBeLessThan(600);
      }
    }
  });

  it('enforces zero forbidden terms across src/server/wave2-ops and src/shared/wave2-ops', () => {
    for (const dir of [serverDir, sharedDir]) {
      const files = fs.readdirSync(dir).filter((f) => /\.(ts|tsx)$/.test(f));
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) {
        const content = fs.readFileSync(path.join(dir, file), 'utf8');
        expect(content).not.toContain(forbiddenTerm);
      }
    }
  });
});
