// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  FeishuApprovalCardListResponse,
  FeishuApprovalDispatchResponse,
  UnifiedDefectListResponse,
  UnifiedDefectSyncResponse,
} from '../src/shared/defect-feishu/index';
import {
  FeishuApprovalLogPanel,
  UnifiedDefectBoard,
  setDefectFeishuApiClient,
} from '../src/client/defect-feishu/index';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  setDefectFeishuApiClient(null);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  setDefectFeishuApiClient(null);
  vi.restoreAllMocks();
});

const SAMPLE_DEFECTS: UnifiedDefectListResponse = {
  total: 2,
  openCount: 2,
  criticalOpenCount: 2,
  bridgedCount: 0,
  conflictCount: 0,
  countsByOrigin: { ipd: 1, plm_dvt: 1 },
  countsBySeverity: { S0: 1, S1: 1, S2: 0, S3: 0 },
  items: [
    {
      unifiedCode: 'ISS-2026-001',
      bridgeId: null,
      sourceOrigin: 'ipd',
      bridged: false,
      syncStatus: 'unlinked',
      ipdIssueId: 11,
      ipdIssueCode: 'ISS-2026-001',
      ipdSourceType: 'hardware_dvt',
      ipdStatus: 'open',
      ipdLockVersion: 1,
      plmDefectId: null,
      plmIssueNo: null,
      plmStatus: null,
      stage: null,
      title: '测量探头低温灵敏度漂移',
      severity: 'S0',
      status: 'open',
      projectId: 'DEMO-A',
      materialCode: 'LAB-1001',
      rootCause: '低温电容参数偏移',
      capaAction: '',
      ownerName: '硬件工程师',
      linkedEcrNo: null,
      linkedEcnNo: null,
      lastSyncedAt: null,
      createdAt: '2026-12-10T01:00:00.000Z',
      updatedAt: '2026-12-10T02:00:00.000Z',
    },
    {
      unifiedCode: 'QIS-2026-001',
      bridgeId: null,
      sourceOrigin: 'plm_dvt',
      bridged: false,
      syncStatus: 'unlinked',
      ipdIssueId: null,
      ipdIssueCode: null,
      ipdSourceType: null,
      ipdStatus: null,
      ipdLockVersion: null,
      plmDefectId: 21,
      plmIssueNo: 'QIS-2026-001',
      plmStatus: 'analyzing',
      stage: 'DVT',
      title: '电源模块浪涌测试击穿',
      severity: 'S1',
      status: 'analyzing',
      projectId: 'DEMO-B',
      materialCode: 'LAB-1002',
      rootCause: 'TVS 钳位电压偏高',
      capaAction: '切换低钳位 TVS',
      ownerName: '测试负责人',
      linkedEcrNo: 'ECR-2026-002',
      linkedEcnNo: null,
      lastSyncedAt: null,
      createdAt: '2026-12-10T01:30:00.000Z',
      updatedAt: '2026-12-10T01:50:00.000Z',
    },
  ],
};

const SAMPLE_CARDS: FeishuApprovalCardListResponse = {
  total: 1,
  pendingCount: 1,
  approvedCount: 0,
  rejectedCount: 0,
  dryRunCount: 1,
  items: [
    {
      id: 1,
      cardToken: 'fcard_demo_001',
      targetType: 'plm_ecr',
      targetId: 'ECR-2026-001',
      title: 'DVT 测量壳体变更评估审批',
      approverUserId: 202,
      approverOpenId: null,
      status: 'pending',
      decisionComment: null,
      decidedAt: null,
      decidedByName: null,
      deliveryMode: 'dry_run',
      lockVersion: 1,
      createdAt: '2026-12-10T03:00:00.000Z',
      updatedAt: '2026-12-10T03:00:00.000Z',
    },
  ],
};

describe('Wave 3 Lane D: UnifiedDefectBoard component', () => {
  it('renders merged defects with severity dots, switches source origin, and upgrades IPD issue to PLM DVT', async () => {
    const onFetchDefects = vi.fn().mockResolvedValue(SAMPLE_DEFECTS);
    const syncResponse: UnifiedDefectSyncResponse = {
      ok: true,
      operation: 'upgrade_to_plm_dvt',
      alreadyBridged: false,
      bridge: {
        id: 1,
        ipdIssueId: 11,
        plmDefectId: 22,
        unifiedCode: 'UDF-2026-001',
        sourceOrigin: 'ipd',
        syncStatus: 'synced',
        lastSyncedAt: '2026-12-10T03:10:00.000Z',
        createdAt: '2026-12-10T03:10:00.000Z',
        updatedAt: '2026-12-10T03:10:00.000Z',
      },
      defect: {
        ...SAMPLE_DEFECTS.items[0]!,
        unifiedCode: 'UDF-2026-001',
        bridged: true,
        syncStatus: 'synced',
        plmDefectId: 22,
        plmIssueNo: 'QIS-2026-002',
      },
    };
    const onSyncDefect = vi.fn().mockResolvedValue(syncResponse);

    await act(async () => {
      root.render(
        React.createElement(UnifiedDefectBoard, {
          initialData: SAMPLE_DEFECTS,
          onFetchDefects,
          onSyncDefect,
        }),
      );
    });

    expect(container.querySelector('[data-testid="defect-kpi-total"]')?.textContent).toContain('2');
    await waitFor(() => {
      expect(container.querySelector('[data-testid="severity-dot-ISS-2026-001"]')).toBeTruthy();
      expect(container.querySelector('[data-testid="defect-row-QIS-2026-001"]')?.closest('tr, [role="row"]')?.textContent).toContain('ECR-2026-002');
    });

    // Switch source filter -> triggers fetch with sourceOrigin: 'plm_dvt'
    const plmTab = container.querySelector('[data-testid="defect-origin-plm_dvt"]') as HTMLButtonElement;
    await act(async () => {
      plmTab.click();
    });
    expect(onFetchDefects).toHaveBeenCalledWith(expect.objectContaining({ sourceOrigin: 'plm_dvt' }));

    // Trigger 1-click upgrade to PLM DVT defect
    const upgradeBtn = container.querySelector('[data-testid="upgrade-plm-btn-ISS-2026-001"]') as HTMLButtonElement;
    await act(async () => {
      upgradeBtn.click();
    });
    expect(onSyncDefect).toHaveBeenCalledWith({
      operation: 'upgrade_to_plm_dvt',
      ipdIssueId: 11,
      material: 'LAB-1001',
    });
    expect(container.querySelector('[data-testid="defect-feedback-banner"]')?.textContent).toContain('UDF-2026-001');
  });
});

describe('Wave 3 Lane D: FeishuApprovalLogPanel component', () => {
  it('renders approval cards, opens dry-run preview, filters by status, and dispatches dry-run test card', async () => {
    const onFetchCards = vi.fn().mockResolvedValue(SAMPLE_CARDS);
    const dispatchRes: FeishuApprovalDispatchResponse = {
      ok: true,
      delivered: false,
      safetyGateReason: 'explicit_dry_run',
      card: {
        ...SAMPLE_CARDS.items[0]!,
        id: 2,
        cardToken: 'fcard_test_999',
      },
      cardPreview: {
        schema: '2.0',
        config: { wide_screen_mode: true, update_multi: true },
        header: {
          template: 'grey',
          title: { tag: 'plain_text', content: '[干跑预览] DVT 测量传感器壳体变更评估审批' },
          subtitle: { tag: 'plain_text', content: 'PLM 变更申请 (ECR) · ECR-2026-001' },
        },
        body: { elements: [] },
      },
    };
    const onDispatchCard = vi.fn().mockResolvedValue(dispatchRes);

    await act(async () => {
      root.render(
        React.createElement(FeishuApprovalLogPanel, {
          initialData: SAMPLE_CARDS,
          onFetchCards,
          onDispatchCard,
        }),
      );
    });

    expect(container.querySelector('[data-testid="feishu-kpi-dryrun"]')?.textContent).toContain('1');

    // Click row dry-run preview
    const previewBtn = await waitFor(() => {
      const el = container.querySelector('[data-testid="feishu-preview-btn-fcard_demo_001"]') as HTMLButtonElement | null;
      expect(el).toBeTruthy();
      return el!;
    });
    await act(async () => {
      previewBtn.click();
    });
    expect(container.querySelector('[data-testid="feishu-dryrun-preview"]')?.textContent).toContain('fcard_demo_001');

    // Filter by approved status
    const approvedTab = container.querySelector('[data-testid="feishu-status-approved"]') as HTMLButtonElement;
    await act(async () => {
      approvedTab.click();
    });
    expect(onFetchCards).toHaveBeenCalledWith(expect.objectContaining({ status: 'approved' }));

    // Open dry-run test form and dispatch
    const toggleBtn = container.querySelector('[data-testid="feishu-toggle-test-form-btn"]') as HTMLButtonElement;
    await act(async () => {
      toggleBtn.click();
    });
    const submitBtn = container.querySelector('[data-testid="feishu-form-submit-btn"]') as HTMLButtonElement;
    await act(async () => {
      submitBtn.click();
    });
    expect(onDispatchCard).toHaveBeenCalledWith(
      expect.objectContaining({
        targetType: 'plm_ecr',
        targetId: 'ECR-2026-001',
        requestedMode: 'dry_run',
      }),
    );
    expect(container.querySelector('[data-testid="feishu-feedback-banner"]')?.textContent).toContain('fcard_test_999');
  });

  it('enforces zero antd imports, zero left thick color bars, and < 550 lines per TSX file', () => {
    const clientDir = path.resolve(__dirname, '../src/client/defect-feishu');
    const files = fs.readdirSync(clientDir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
    for (const file of files) {
      const content = fs.readFileSync(path.join(clientDir, file), 'utf8');
      expect(content, `${file} must not import antd`).not.toMatch(/from\s+['"]antd['"]/);
      expect(content, `${file} must not use left thick color bar`).not.toMatch(
        /border-l-[2348]|borderLeft\s*:\s*['"]?[3-8]px/i,
      );
      if (file.endsWith('.tsx')) {
        const lineCount = content.split(/\r?\n/).length;
        expect(lineCount, `${file} must stay < 550 lines`).toBeLessThan(550);
      }
    }
  });
});
