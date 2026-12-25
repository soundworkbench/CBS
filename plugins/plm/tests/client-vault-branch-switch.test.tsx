// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestAction } from '../src/client/api/workbenchApi';
import { PlmVaultPanel } from '../src/client/plm/vault/PlmVaultPanel';
import type { DrawingPackage } from '../src/shared/drawing-pkg/types';
import type { PlmVaultFile } from '../src/shared/plm/index';
import { chooseOption } from './rd-select';

vi.mock('../src/client/access-control/AccessControlContext', () => ({
  useWorkbenchCapabilities: () => ({
    roles: ['rd_engineer'],
    isAdmin: false,
    capabilities: {
      canManageAccess: false,
      canManageVault: true,
      canDownloadVault: true,
      canWriteWorkbench: true,
      canViewBom: true,
    },
  }),
  useWorkbenchRoleAccess: () => true,
}));

vi.mock('../src/client/api/workbenchApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/client/api/workbenchApi')>();
  return {
    ...actual,
    requestAction: vi.fn(),
  };
});

function makeVaultFile(overrides: Partial<PlmVaultFile> = {}): PlmVaultFile {
  return {
    id: 1,
    fileId: 'VF-DEMO-01',
    sapCode: 'SAP-DEMO-01',
    fileName: 'demo-housing.step',
    fileCategory: 'step_3d',
    cadTool: 'STEP',
    version: 'A.1',
    docMasterId: 'DOC-DEMO-01',
    majorRev: 'A',
    minorIter: 1,
    isLatest: true,
    supersededByFileId: null,
    ecnNo: null,
    mimeType: 'application/step',
    sizeBytes: 2048,
    sha256: 'a'.repeat(64),
    lifecycle: '已发布',
    uploadedBy: 'tester',
    uploadedByUserId: 'u-1',
    uploadedAt: '2026-01-10T08:00:00Z',
    note: '',
    ...overrides,
  };
}

function makeBranchRecord(branchName: string, headOid: string) {
  return {
    space_key: 'product-main',
    branch_name: branchName,
    ref_name: `refs/heads/${branchName}`,
    head_oid: headOid,
    base_branch: 'main',
    base_oid: '1111111111111111111111111111111111111111',
    package_code: 'PKG-DEMO-01',
    status: 'active',
    is_protected: branchName === 'main',
  };
}

function makeOverviewResponse(branches: Array<ReturnType<typeof makeBranchRecord>>) {
  return {
    engine: {
      available: true,
      configured: true,
      gitAvailable: true,
      gitVersion: '2.45.0',
    },
    spaceKey: 'product-main',
    branches,
    activeLocks: [
      {
        space_key: 'product-main',
        branch_name: 'DESIGN-DEMO-V05',
        file_path: 'cad/demo-housing.step',
        lock_token: 'lock-demo-1',
        owner_user_id: 101,
        owner_role: 'rd_engineer',
        reason: '结构改型检出',
        status: 'active',
      },
    ],
    mergeRequests: [],
    baselineTags: [
      {
        tagName: 'V1.0.0-REL',
        tagOid: '9999999999999999999999999999999999999999',
        commitOid: '1111111111111111111111111111111111111111',
        createdAt: '2026-12-18T08:00:00Z',
      },
    ],
    tagSnapshot: {
      tagName: 'V1.0.0-REL',
      entries: [
        { path: 'cad/demo-housing.step', oid: '1234567890abcdef', lfsPointer: null },
        { path: 'bom/demo-main-bom.csv', oid: '2234567890abcdef', lfsPointer: null },
      ],
    },
    summary: {
      branchCount: branches.length,
      activeLockCount: 1,
      openMergeRequestCount: 0,
      publishedBaselineCount: 1,
    },
  };
}

function renderPanel() {
  const directory = {
    items: [
      {
        product_code: 'DEMO-PROD-01',
        product_name: 'DEMO-PROD-01',
        package_code: 'PKG-DEMO-01',
        package_name: '示例图纸包',
        file_count: 1,
      } as DrawingPackage,
    ],
  };
  return render(
    <PlmVaultPanel
      mode="vault"
      canWrite
      directory={directory}
      vaultFiles={[makeVaultFile()]}
      vaultTotal={1}
      releasePkgs={[]}
      searchQuery=""
      onRefreshVault={vi.fn()}
      onFileUpdated={vi.fn()}
      onOpenUploadDrawer={vi.fn()}
      onOpenPreviewDrawer={vi.fn()}
      onOpenCreatePkgDrawer={vi.fn()}
      onSelectPkg={vi.fn()}
      onOpenCadImport={vi.fn()}
    />,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('受控图档库设计分支切换与新建回归', () => {
  it('stays on newly created design branch and keeps all branch columns visible, then switches reliably between branch and main', async () => {
    const branches = [makeBranchRecord('main', '1111111111111111111111111111111111111111')];
    let overviewCalls = 0;

    vi.mocked(requestAction).mockImplementation(async (opts) => {
      if (opts.action === 'plmVaultSpaceOverview') {
        overviewCalls += 1;
        return { status: 200, data: makeOverviewResponse([...branches]) };
      }
      if (opts.action === 'plmVaultBranchCreate') {
        const payload = (opts.data ?? {}) as { branchName?: string };
        const created = makeBranchRecord(
          payload.branchName || 'DESIGN-DEMO-V05',
          '2222222222222222222222222222222222222222',
        );
        if (!branches.some((b) => b.branch_name === created.branch_name)) {
          branches.push(created);
        }
        return { status: 201, data: { branch: created } };
      }
      if (opts.action === 'plmVaultBranchDiff') {
        return {
          status: 200,
          data: {
            spaceKey: 'product-main',
            files: [
              {
                path: 'cad/demo-housing.step',
                status: 'M',
                isBinary: true,
                oldBlobOid: 'aaaa',
                newBlobOid: 'bbbb',
                textDiff: null,
                requiresBinaryDecision: true,
                confidentiality: 'internal',
                redacted: false,
              },
            ],
          },
        };
      }
      return { status: 200, data: { items: [], total: 0 } };
    });

    const { container } = renderPanel();

    // Wait for lazy GitVaultWorkbenchLazy to load and show 正式主线
    const branchSelect = await screen.findByLabelText('切换设计分支', {}, { timeout: 5000 });
    await waitFor(() => {
      expect(branchSelect.textContent).toContain('正式主线');
      expect(overviewCalls).toBeGreaterThanOrEqual(1);
    });

    // (a) Create a new design branch via the dropdown
    await chooseOption(branchSelect, ':new');
    const nameInput = await waitFor(() => {
      const el = container.querySelector<HTMLInputElement>('[data-vault-branch-name-input="true"]');
      expect(el).toBeTruthy();
      return el!;
    });
    fireEvent.change(nameInput, { target: { value: 'DESIGN-DEMO-V05' } });
    const submitBtn = container.querySelector<HTMLButtonElement>('[data-vault-branch-submit-btn="true"]')!;
    await act(async () => {
      fireEvent.click(submitBtn);
    });

    // Dropdown must stay on DESIGN-DEMO-V05 (not snap back to 正式主线) and switch to branch files view
    await waitFor(() => {
      const currentSelect = screen.getByLabelText('切换设计分支');
      expect(currentSelect.textContent).toContain('DESIGN-DEMO-V05');
      expect(container.textContent).toContain('cad/demo-housing.step');
    });

    // All three branch columns (文件名, 版本, 检出状态) must be visible
    await waitFor(() => {
      const headers = Array.from(
        container.querySelectorAll('[role="columnheader"], th'),
      ).map((el) => el.textContent?.trim() ?? '');
      expect(headers.some((h) => h.includes('文件名'))).toBe(true);
      expect(headers.some((h) => h.includes('版本'))).toBe(true);
      expect(headers.some((h) => h.includes('检出状态'))).toBe(true);
    });

    const overviewCallsAfterCreate = overviewCalls;

    // (b) Switch back to 正式主线 manually — must stay on 正式主线 and not refetch overview
    await chooseOption(screen.getByLabelText('切换设计分支'), 'main');
    await waitFor(() => {
      expect(screen.getByLabelText('切换设计分支').textContent).toContain('正式主线');
      expect(container.textContent).toContain('demo-housing.step');
      expect(container.textContent).toContain('受控状态');
    });
    expect(overviewCalls).toBe(overviewCallsAfterCreate);

    // Manually switch from 正式主线 to DESIGN-DEMO-V05 — must stay on DESIGN-DEMO-V05 without snapping back
    await chooseOption(screen.getByLabelText('切换设计分支'), 'DESIGN-DEMO-V05');
    await waitFor(() => {
      expect(screen.getByLabelText('切换设计分支').textContent).toContain('DESIGN-DEMO-V05');
      expect(container.textContent).toContain('cad/demo-housing.step');
    });
    expect(overviewCalls).toBe(overviewCallsAfterCreate);

    // Verify all branch columns remain visible after manual switch
    await waitFor(() => {
      const headers = Array.from(
        container.querySelectorAll('[role="columnheader"], th'),
      ).map((el) => el.textContent?.trim() ?? '');
      expect(headers.some((h) => h.includes('文件名'))).toBe(true);
      expect(headers.some((h) => h.includes('版本'))).toBe(true);
      expect(headers.some((h) => h.includes('检出状态'))).toBe(true);
    });

    // Switch back to 正式主线 again and confirm stability
    await chooseOption(screen.getByLabelText('切换设计分支'), 'main');
    await waitFor(() => {
      expect(screen.getByLabelText('切换设计分支').textContent).toContain('正式主线');
      expect(container.textContent).toContain('受控状态');
    });
  });
});
