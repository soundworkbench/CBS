// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlmApiError, requestAction } from '../src/client/api/workbenchApi';
import { PlmCadVault } from '../src/client/plm/PlmCadVault';
import { GitVaultWorkbenchLazy } from '../src/client/plm/vault/GitVaultWorkbenchLazy';
import * as vaultShared from '../src/client/plm/vault/vaultShared';
import { vaultDestination } from '../src/client/plm/vault/routes';
import { directoryNodes } from '../src/client/plm/vault/directory';
import type { DrawingPackage } from '../src/shared/drawing-pkg/types';
import type { PlmVaultFile } from '../src/shared/plm/vault';
import { chooseOption } from './rd-select';

const accessState = vi.hoisted(() => ({
  roles: ['rd_engineer'] as string[],
  isAdmin: false,
  capabilities: {
    canManageAccess: false,
    canManageVault: true,
    canDownloadVault: true,
    canViewBom: true,
  },
}));

vi.mock('../src/client/access-control/AccessControlContext', () => ({
  useWorkbenchCapabilities: () => ({
    roles: accessState.roles,
    isAdmin: accessState.isAdmin,
    capabilities: accessState.capabilities,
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

const FORBIDDEN_GIT_JARGON_RE = /\b(?:git|commit|sha256|rebase|lfs|pointer|clone|merge\s+request)\b/i;

function makeOverviewFixture(overrides: Record<string, unknown> = {}) {
  return {
    engine: {
      available: true,
      configured: true,
      gitAvailable: true,
      gitVersion: '2.45.0',
    },
    spaceKey: 'product-main',
    branches: [
      {
        space_key: 'product-main',
        branch_name: 'main',
        ref_name: 'refs/heads/main',
        head_oid: '1111111111111111111111111111111111111111',
        base_branch: 'main',
        base_oid: '1111111111111111111111111111111111111111',
        status: 'active',
        is_protected: true,
      },
      {
        space_key: 'product-main',
        branch_name: 'design/v2-housing',
        ref_name: 'refs/heads/design/v2-housing',
        head_oid: '2222222222222222222222222222222222222222',
        base_branch: 'main',
        base_oid: '1111111111111111111111111111111111111111',
        status: 'active',
        is_protected: false,
      },
    ],
    activeLocks: [
      {
        space_key: 'product-main',
        branch_name: 'main',
        file_path: 'cad/housing.step',
        lock_token: 'lock-tok-1',
        owner_user_id: 101,
        owner_role: 'rd_engineer',
        reason: '结构外观改型',
        status: 'active',
      },
    ],
    mergeRequests: [
      {
        mr_code: 'MR-2026-001',
        space_key: 'product-main',
        source_branch: 'design/v2-housing',
        target_branch: 'main',
        target_head_oid: '1111111111111111111111111111111111111111',
        title: '外壳声腔改型合并评审',
        status: 'in_review',
        lock_version: 2,
        diff_summary_json: {
          files: [
            {
              path: 'cad/housing.step',
              status: 'M',
              isBinary: true,
              oldBlobOid: 'aaaa',
              newBlobOid: 'bbbb',
              textDiff: null,
              requiresBinaryDecision: true,
              confidentiality: 'internal',
              redacted: false,
            },
            {
              path: 'bom/main-bom.csv',
              status: 'M',
              isBinary: false,
              oldBlobOid: 'cccc',
              newBlobOid: 'dddd',
              textDiff: {
                addedLines: 1,
                removedLines: 1,
                unchangedLines: 4,
                hunks: [
                  { type: 'removed', lineNumber: 2, text: 'R101,10k,0402' },
                  { type: 'added', lineNumber: 2, text: 'R101,12k,0402' },
                ],
              },
              requiresBinaryDecision: false,
              confidentiality: 'internal',
              redacted: false,
            },
            {
              path: 'fw/secret-calibration.json',
              status: 'M',
              isBinary: false,
              oldBlobOid: 'eeee',
              newBlobOid: 'ffff',
              textDiff: null,
              requiresBinaryDecision: false,
              confidentiality: 'secret',
              redacted: true,
            },
          ],
        },
        binary_decisions_json: {},
        signoffs_json: {
          design: { party: 'design', status: 'approved', userId: '101', roleLabel: '设计', comment: '通过', signedAt: '2026-12-19T10:00:00Z' },
          review: { party: 'review', status: 'approved', userId: '102', roleLabel: '评审', comment: '通过', signedAt: '2026-12-19T10:05:00Z' },
          quality: { party: 'quality', status: 'approved', userId: '103', roleLabel: '质量', comment: '通过', signedAt: '2026-12-19T10:10:00Z' },
          doc_control: {
            party: 'doc_control',
            status: 'pending',
            userId: null as string | null,
            roleLabel: '',
            comment: '',
            signedAt: null as string | null,
          },
        },
      },
    ],
    baselineTags: [
      {
        tagName: 'V1.0.0-REL',
        tagOid: '9999999999999999999999999999999999999999',
        commitOid: '1111111111111111111111111111111111111111',
        createdAt: '2026-12-18T08:00:00Z',
      },
      {
        tagName: 'V0.9.0-OLD',
        tagOid: '8888888888888888888888888888888888888888',
        commitOid: '7777777777777777777777777777777777777777',
        createdAt: '2026-12-10T08:00:00Z',
      },
    ],
    tagSnapshot: {
      tagName: 'V1.0.0-REL',
      entries: [
        { path: 'cad/housing.step', oid: '1234567890abcdef', lfsPointer: null },
        { path: 'hw/mainboard.pcbdoc', oid: '2234567890abcdef', lfsPointer: null },
        { path: 'fw/dsp-config.json', oid: '3234567890abcdef', lfsPointer: null },
        { path: 'bom/main-bom.csv', oid: '4234567890abcdef', lfsPointer: null },
      ],
    },
    summary: {
      branchCount: 2,
      activeLockCount: 1,
      openMergeRequestCount: 1,
      publishedBaselineCount: 1,
    },
    ...overrides,
  };
}

function makeSecurityPostureFixture() {
  return {
    engine: {
      available: true,
      configured: true,
      gitAvailable: true,
      gitVersion: '2.45.0',
    },
    spaceKey: 'product-main',
    metrics: {
      totalIndexedOids: 20,
      controlledPlainOids: 17,
      legacyEncryptedOids: 3,
      activeExclusiveLocks: 2,
      publishedBaselines: 4,
      blockedEncryptedUploads: 5,
      blockedCrossPackageOids: 1,
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  accessState.roles = ['rd_engineer'];
  accessState.isAdmin = false;
  accessState.capabilities = {
    canManageAccess: false,
    canManageVault: true,
    canDownloadVault: true,
    canViewBom: true,
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PLM Controlled Vault Phase 2B 4-View Lazy Workbench', () => {
  it('renders 4-domain version space, supports branch switch/create, lock/unlock, encrypted upload block alert, and zero Git jargon', async () => {
    const reqMock = vi.mocked(requestAction);
    reqMock.mockImplementation(async (opts) => {
      if (opts.action === 'plmVaultSpaceOverview') {
        return { status: 200, data: makeOverviewFixture() };
      }
      if (opts.action === 'plmVaultBranchDiff') {
        return { status: 200, data: { spaceKey: 'product-main', files: [] } };
      }
      if (opts.action === 'plmVaultBranchCreate') {
        return {
          status: 201,
          data: {
            branch: {
              space_key: 'product-main',
              branch_name: 'design/v3-acoustic',
              ref_name: 'refs/heads/design/v3-acoustic',
              head_oid: '3333333333333333333333333333333333333333',
              base_branch: 'main',
              base_oid: '1111111111111111111111111111111111111111',
              status: 'active',
              is_protected: false,
            },
          },
        };
      }
      if (opts.action === 'plmVaultFileUnlock') {
        return { status: 200, data: { released: true } };
      }
      if (opts.action === 'plmVaultFileLock') {
        return {
          status: 201,
          data: {
            lock: {
              space_key: 'product-main',
              branch_name: 'main',
              file_path: 'bom/main-bom.csv',
              lock_token: 'lock-tok-2',
              owner_user_id: 101,
              owner_role: 'rd_engineer',
              status: 'active',
            },
          },
        };
      }
      if (opts.action === 'plmVaultCommitFile') {
        throw new PlmApiError(422, 'ENCRYPTED_HEADER_BLOCKED', '检测到终端加密文件头');
      }
      return { status: 200, data: {} };
    });

    const onToast = vi.fn();
    const { container } = render(<GitVaultWorkbenchLazy mode="version_space" onToast={onToast} />);

    await waitFor(() => {
      expect(screen.getByText('cad/housing.step')).toBeTruthy();
      expect(screen.getByText('hw/mainboard.pcbdoc')).toBeTruthy();
      expect(screen.getByText('fw/dsp-config.json')).toBeTruthy();
      expect(screen.getByText('bom/main-bom.csv')).toBeTruthy();
    });

    // Topbar labels must never shrink or wrap behind adjacent select dropdowns
    const spaceLabel = screen.getByText('受控产品空间');
    const branchLabel = screen.getByText('设计分支');
    expect(spaceLabel.style.whiteSpace).toBe('nowrap');
    expect(spaceLabel.style.flexShrink).toBe('0');
    expect(branchLabel.style.whiteSpace).toBe('nowrap');
    expect(branchLabel.style.flexShrink).toBe('0');

    // Zero Git jargon check
    expect(container.textContent ?? '').not.toMatch(FORBIDDEN_GIT_JARGON_RE);

    // Switch design branch
    await chooseOption(screen.getByLabelText('切换设计分支'), 'design/v2-housing');
    await waitFor(() => {
      expect(reqMock).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'plmVaultBranchDiff',
          params: expect.objectContaining({ sourceBranch: 'design/v2-housing' }),
        }),
      );
    });

    // Create new design branch (always sends packageCode)
    fireEvent.click(screen.getByText('+ 新建分支'));
    fireEvent.change(screen.getByLabelText('新分支名称'), { target: { value: 'design/v3-acoustic' } });
    fireEvent.change(screen.getByLabelText('归属受控包编码'), { target: { value: 'PKG-2026-088' } });
    fireEvent.click(screen.getByText('确认新建'));
    await waitFor(() => {
      expect(reqMock).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'plmVaultBranchCreate',
          data: expect.objectContaining({
            branchName: 'design/v3-acoustic',
            packageCode: 'PKG-2026-088',
          }),
        }),
      );
    });

    // Unlock locked file & lock unlocked file
    const unlockBtn = container.querySelector<HTMLButtonElement>('[data-vault-lock-toggle="cad/housing.step"]')!;
    fireEvent.click(unlockBtn);
    await waitFor(() => {
      expect(reqMock).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'plmVaultFileUnlock',
          data: expect.objectContaining({ filePath: 'cad/housing.step' }),
        }),
      );
    });

    const lockBtn = container.querySelector<HTMLButtonElement>('[data-vault-lock-toggle="bom/main-bom.csv"]')!;
    fireEvent.click(lockBtn);
    await waitFor(() => {
      expect(reqMock).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'plmVaultFileLock',
          data: expect.objectContaining({ filePath: 'bom/main-bom.csv' }),
        }),
      );
    });

    // Encrypted upload interception displays Chinese guidance alert and sends packageCode
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-vault-upload-new-btn="true"]')!);
    fireEvent.change(screen.getByLabelText('受控文件路径'), { target: { value: 'cad/encrypted.step' } });
    fireEvent.change(screen.getByLabelText('上传归属受控包编码'), { target: { value: 'PKG-2026-088' } });
    fireEvent.change(screen.getByLabelText('新版提交说明'), { target: { value: '更新结构件' } });
    const encryptedFile = new File(['ENCRYPTED-HEADER-BYTES'], 'encrypted.step', {
      type: 'application/octet-stream',
    });
    fireEvent.change(screen.getByLabelText('选择本地明文文件'), {
      target: { files: [encryptedFile] },
    });
    const submitBtn = container.querySelector<HTMLButtonElement>('[data-vault-upload-submit-btn="true"]')!;
    await waitFor(() => {
      expect(submitBtn.disabled).toBe(false);
    });
    fireEvent.click(submitBtn);
    await waitFor(() => {
      expect(reqMock).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'plmVaultCommitFile',
          data: expect.objectContaining({
            filePath: 'cad/encrypted.step',
            packageCode: 'PKG-2026-088',
            contentBase64: expect.any(String),
          }),
        }),
      );
      expect(screen.getByText('已拦截终端加密文件入库')).toBeTruthy();
      expect(screen.getByText(/导出明文受控版/)).toBeTruthy();
    });
    expect(container.textContent ?? '').not.toMatch(FORBIDDEN_GIT_JARGON_RE);
  });

  it('blocks upload submission without real file or text content and never calls plmVaultCommitFile', async () => {
    const reqMock = vi.mocked(requestAction);
    reqMock.mockImplementation(async (opts) => {
      if (opts.action === 'plmVaultSpaceOverview') {
        return { status: 200, data: makeOverviewFixture() };
      }
      return { status: 200, data: {} };
    });

    const { container } = render(<GitVaultWorkbenchLazy mode="version_space" />);
    await waitFor(() => {
      expect(screen.getByText('cad/housing.step')).toBeTruthy();
    });

    // 1. Binary/CAD target without selecting a real file: submit disabled, Chinese hint shown, no request sent
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-vault-upload-new-btn="true"]')!);
    fireEvent.change(screen.getByLabelText('受控文件路径'), { target: { value: 'cad/housing.step' } });
    fireEvent.change(screen.getByLabelText('新版提交说明'), { target: { value: '尝试空文件提交' } });

    const submitBtn = container.querySelector<HTMLButtonElement>('[data-vault-upload-submit-btn="true"]')!;
    expect(submitBtn.disabled).toBe(true);
    expect(container.querySelector('[data-vault-upload-validation-hint="true"]')?.textContent).toContain(
      '二进制/CAD 文件必须选择本地真实明文文件并完成读取后才可提交',
    );
    fireEvent.click(submitBtn);
    expect(reqMock).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'plmVaultCommitFile' }));

    // 2. Text target with empty/whitespace content: submit still disabled, no fallback placeholder submitted
    fireEvent.change(screen.getByLabelText('受控文件路径'), { target: { value: 'bom/main-bom.csv' } });
    fireEvent.change(screen.getByLabelText('文本内容'), { target: { value: '   ' } });
    expect(submitBtn.disabled).toBe(true);
    expect(container.querySelector('[data-vault-upload-validation-hint="true"]')?.textContent).toContain(
      '请先选择本地真实明文文件，或填写非空文本正文后再提交',
    );
    fireEvent.click(submitBtn);
    expect(reqMock).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'plmVaultCommitFile' }));
    expect(container.textContent ?? '').not.toMatch(FORBIDDEN_GIT_JARGON_RE);
  });

  it('disables upload submit button while local file is asynchronously reading and enables after read completes', async () => {
    const reqMock = vi.mocked(requestAction);
    reqMock.mockImplementation(async (opts) => {
      if (opts.action === 'plmVaultSpaceOverview') {
        return { status: 200, data: makeOverviewFixture() };
      }
      if (opts.action === 'plmVaultCommitFile') {
        return {
          status: 201,
          data: { commitOid: 'abc12345', filePath: 'cad/housing.step', branchName: 'main' },
        };
      }
      return { status: 200, data: {} };
    });

    let resolveRead!: (value: string) => void;
    const readDeferred = new Promise<string>((resolve) => {
      resolveRead = resolve;
    });
    const readSpy = vi.spyOn(vaultShared, 'readBlobAsBase64').mockReturnValue(readDeferred);

    const { container } = render(<GitVaultWorkbenchLazy mode="version_space" />);
    await waitFor(() => {
      expect(screen.getByText('cad/housing.step')).toBeTruthy();
    });

    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-vault-upload-new-btn="true"]')!);
    fireEvent.change(screen.getByLabelText('受控文件路径'), { target: { value: 'cad/housing.step' } });
    fireEvent.change(screen.getByLabelText('新版提交说明'), { target: { value: '异步读取防呆测试' } });

    const cadFile = new File(['ISO-10303-21;STEP-DATA'], 'housing.step', {
      type: 'application/octet-stream',
    });
    fireEvent.change(screen.getByLabelText('选择本地明文文件'), {
      target: { files: [cadFile] },
    });

    const submitBtn = container.querySelector<HTMLButtonElement>('[data-vault-upload-submit-btn="true"]')!;
    await waitFor(() => {
      expect(readSpy).toHaveBeenCalledTimes(1);
      expect(submitBtn.disabled).toBe(true);
      expect(submitBtn.textContent).toContain('文件读取中');
    });
    fireEvent.click(submitBtn);
    expect(reqMock).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'plmVaultCommitFile' }));

    // Complete async read -> submit button unlocks and submits real bytes
    resolveRead('SVNPLTEwMzAzLTIxO1NURVAtREFUQQ==');
    await waitFor(() => {
      expect(submitBtn.disabled).toBe(false);
      expect(submitBtn.textContent).toContain('提交新版');
    });
    fireEvent.click(submitBtn);
    await waitFor(() => {
      expect(reqMock).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'plmVaultCommitFile',
          data: expect.objectContaining({
            filePath: 'cad/housing.step',
            contentBase64: 'SVNPLTEwMzAzLTIxO1NURVAtREFUQQ==',
            contentText: undefined,
          }),
        }),
      );
    });
    expect(container.textContent ?? '').not.toMatch(FORBIDDEN_GIT_JARGON_RE);
  });

  it('hydrates latest baseline snapshot on main in version space so published unlocked files can be listed and locked', async () => {
    const reqMock = vi.mocked(requestAction);
    reqMock.mockImplementation(async (opts) => {
      if (opts.action === 'plmVaultSpaceOverview') {
        const tag = (opts.params as { tag?: string } | undefined)?.tag;
        if (!tag) {
          return {
            status: 200,
            data: makeOverviewFixture({
              activeLocks: [],
              tagSnapshot: null,
            }),
          };
        }
        return {
          status: 200,
          data: makeOverviewFixture({
            activeLocks: [],
          }),
        };
      }
      if (opts.action === 'plmVaultFileLock') {
        return {
          status: 201,
          data: {
            lock: {
              space_key: 'product-main',
              branch_name: 'main',
              file_path: 'cad/housing.step',
              lock_token: 'lock-tok-published',
              owner_user_id: 101,
              owner_role: 'rd_engineer',
              status: 'active',
            },
          },
        };
      }
      return { status: 200, data: {} };
    });

    const { container } = render(<GitVaultWorkbenchLazy mode="version_space" />);

    await waitFor(() => {
      expect(reqMock).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'plmVaultSpaceOverview',
          params: expect.objectContaining({ spaceKey: 'product-main', tag: 'V1.0.0-REL' }),
        }),
      );
      expect(screen.getByText('cad/housing.step')).toBeTruthy();
      expect(screen.getByText('bom/main-bom.csv')).toBeTruthy();
    });

    const lockBtn = container.querySelector<HTMLButtonElement>('[data-vault-lock-toggle="cad/housing.step"]')!;
    expect(lockBtn.textContent).toContain('检出锁定');
    fireEvent.click(lockBtn);
    await waitFor(() => {
      expect(reqMock).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'plmVaultFileLock',
          data: expect.objectContaining({
            spaceKey: 'product-main',
            branchName: 'main',
            filePath: 'cad/housing.step',
          }),
        }),
      );
    });
  });

  it('supports binary CAD decision, redacted text diff, four-party signoff, and frozen baseline publish in merge review', async () => {
    accessState.roles = ['doc_control'];
    const reqMock = vi.mocked(requestAction);
    let publishedReady = false;
    reqMock.mockImplementation(async (opts) => {
      if (opts.action === 'plmVaultSpaceOverview') {
        const fixture = makeOverviewFixture();
        if (publishedReady) {
          fixture.mergeRequests[0].signoffs_json.doc_control = {
            party: 'doc_control',
            status: 'approved',
            userId: '200',
            roleLabel: '文控',
            comment: '确认通过',
            signedAt: '2026-12-19T11:00:00Z',
          };
        }
        return { status: 200, data: fixture };
      }
      if (opts.action === 'plmVaultMergeRequestDecide') {
        return { status: 200, data: { mergeRequest: makeOverviewFixture().mergeRequests[0] } };
      }
      if (opts.action === 'plmVaultMergeRequestSignoff') {
        publishedReady = true;
        return { status: 200, data: { mergeRequest: makeOverviewFixture().mergeRequests[0] } };
      }
      if (opts.action === 'plmVaultMergeRequestPublish') {
        return { status: 200, data: { mergeRequest: makeOverviewFixture().mergeRequests[0], baselineTag: 'V2.0.0-REL' } };
      }
      return { status: 200, data: {} };
    });

    const { container } = render(<GitVaultWorkbenchLazy mode="merge_review" />);

    await waitFor(() => {
      expect(screen.getAllByText('外壳声腔改型合并评审').length).toBeGreaterThanOrEqual(2);
      expect(screen.getByText(/R101,12k,0402/)).toBeTruthy();
      expect(screen.getByText(/高密受控文件已自动脱敏/)).toBeTruthy();
    });

    // Binary CAD file decision
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-vault-decide-take="cad/housing.step"]')!);
    await waitFor(() => {
      expect(reqMock).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'plmVaultMergeRequestDecide',
          data: expect.objectContaining({
            mrCode: 'MR-2026-001',
            filePath: 'cad/housing.step',
            decision: 'take_branch',
          }),
        }),
      );
    });

    // Doc control signoff
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-vault-signoff-approve="doc_control"]')!);
    await waitFor(() => {
      expect(reqMock).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'plmVaultMergeRequestSignoff',
          data: expect.objectContaining({
            mrCode: 'MR-2026-001',
            party: 'doc_control',
            decision: 'approved',
          }),
        }),
      );
    });

    // After all 4 parties signed, publish frozen baseline appears
    await waitFor(() => {
      expect(screen.getByText('发布冻结基线')).toBeTruthy();
    });
    fireEvent.change(screen.getByLabelText('正式基线版本号'), { target: { value: 'V2.0.0-REL' } });
    fireEvent.click(screen.getByText('发布冻结基线'));
    await waitFor(() => {
      expect(reqMock).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'plmVaultMergeRequestPublish',
          data: expect.objectContaining({
            mrCode: 'MR-2026-001',
            baselineTag: 'V2.0.0-REL',
          }),
        }),
      );
    });

    expect(container.textContent ?? '').not.toMatch(FORBIDDEN_GIT_JARGON_RE);
  });

  it('renders history baseline timeline, unified snapshot entries, and branch-from-baseline flow', async () => {
    const reqMock = vi.mocked(requestAction);
    reqMock.mockImplementation(async (opts) => {
      if (opts.action === 'plmVaultSpaceOverview') {
        return { status: 200, data: makeOverviewFixture() };
      }
      if (opts.action === 'plmVaultBranchCreate') {
        return { status: 201, data: { branch: { space_key: 'product-main', branch_name: 'from-V1.0.0-REL' } } };
      }
      return { status: 200, data: {} };
    });

    const { container } = render(<GitVaultWorkbenchLazy mode="history_baseline" />);

    await waitFor(() => {
      expect(screen.getByText('V1.0.0-REL')).toBeTruthy();
      expect(screen.getByText('V0.9.0-OLD')).toBeTruthy();
      expect(screen.getByText('cad/housing.step')).toBeTruthy();
    });

    // Older diverged baseline must NOT silently branch from latest main
    const oldBaselineBtn = container.querySelector<HTMLButtonElement>(
      '[data-vault-branch-from-baseline="V0.9.0-OLD"]',
    )!;
    expect(oldBaselineBtn.disabled).toBe(true);
    expect(container.querySelector('[data-vault-baseline-diverged="V0.9.0-OLD"]')).toBeTruthy();

    // Baseline matching a branch head can create a new branch with packageCode
    const currentBaselineBtn = container.querySelector<HTMLButtonElement>(
      '[data-vault-branch-from-baseline="V1.0.0-REL"]',
    )!;
    expect(currentBaselineBtn.disabled).toBe(false);
    fireEvent.click(currentBaselineBtn);
    await waitFor(() => {
      expect(screen.getByText('确认新建')).toBeTruthy();
    });
    fireEvent.click(screen.getByText('确认新建'));
    await waitFor(() => {
      expect(reqMock).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'plmVaultBranchCreate',
          data: expect.objectContaining({
            branchName: 'from-V1.0.0-REL',
            baseBranch: 'main',
            packageCode: 'product-main',
          }),
        }),
      );
    });
    expect(container.textContent ?? '').not.toMatch(FORBIDDEN_GIT_JARGON_RE);
  });

  it('hides 防泄密 tab and blocks DLP posture fetch for regular engineers, while showing it for doc_control/admins', async () => {
    const reqMock = vi.mocked(requestAction);
    reqMock.mockResolvedValue({ status: 200, data: makeSecurityPostureFixture() });

    // 1. Regular engineer: tab hidden in PlmCadVault, and direct dlp_guard does not call API
    const { rerender, container } = render(
      <PlmCadVault
        parts={[]}
        vaultFiles={[]}
        releasePkgs={[]}
        subTab="vault"
        searchQuery=""
        busyFileKey={null}
        onChangeSubTab={vi.fn()}
        onToggleLock={vi.fn()}
        onSelectPart={vi.fn()}
        onRefreshVault={vi.fn()}
        onVaultFileUpdated={vi.fn()}
        onOpenUploadDrawer={vi.fn()}
        onOpenPreviewDrawer={vi.fn()}
        onOpenCreatePkgDrawer={vi.fn()}
        onSelectPkg={vi.fn()}
        onOpenCadImport={vi.fn()}
      />,
    );

    expect(screen.getByRole('tab', { name: '图档库' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '合并评审' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '基线外发' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: '防泄密' })).toBeNull();

    expect(screen.getAllByRole('tab')).toHaveLength(3);
    expect(screen.queryByRole('tab', { name: '图档比对' })).toBeNull();
    expect(screen.getByRole('button', { name: '桌面同步' })).toBeTruthy();
    expect(reqMock).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'plmVaultSecurityPosture' }));

    // Every vault subtab label must be <= 5 chars
    for (const tab of screen.getAllByRole('tab')) {
      const labelText = (tab.textContent ?? '').replace(/\d+/g, '').trim();
      expect(labelText.length).toBeLessThanOrEqual(5);
    }

    // Direct dlp_guard render for engineer -> access denied, zero API call
    cleanup();
    reqMock.mockClear();
    const deniedRender = render(<GitVaultWorkbenchLazy mode="dlp_guard" />);
    expect(screen.getByText('防泄密中心仅限授权管理角色访问')).toBeTruthy();
    expect(reqMock).not.toHaveBeenCalled();
    expect(deniedRender.container.textContent ?? '').not.toMatch(FORBIDDEN_GIT_JARGON_RE);

    // 2. Authorized doc_control role: sees 防泄密 tab and posture metrics
    cleanup();
    accessState.roles = ['doc_control'];
    accessState.capabilities.canManageAccess = true;

    const dlpRender = render(<GitVaultWorkbenchLazy mode="dlp_guard" />);
    await waitFor(() => {
      expect(reqMock).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'plmVaultSecurityPosture' }),
      );
      expect(screen.getByText('4 层防泄密替代防线状态')).toBeTruthy();
      expect(screen.getByText('第四层：四方会签与冻结')).toBeTruthy();
      expect(screen.getByText(/明文受控占比 85%/)).toBeTruthy();
      expect(screen.getByText('最近防泄密审计流水')).toBeTruthy();
    });
    expect(dlpRender.container.textContent ?? '').not.toMatch(FORBIDDEN_GIT_JARGON_RE);
    void rerender;
    void container;
  });

  it('hides all write action buttons across version_space, merge_review, and history_baseline for read-only rd_viewer and hides 防泄密 tab', async () => {
    accessState.roles = ['rd_viewer'];
    accessState.isAdmin = false;
    accessState.capabilities = {
      canManageAccess: false,
      canManageVault: false,
      canDownloadVault: false,
      canViewBom: false,
    };

    const reqMock = vi.mocked(requestAction);
    reqMock.mockImplementation(async (opts) => {
      if (opts.action === 'plmVaultSpaceOverview') {
        const fixture = makeOverviewFixture();
        // Mark all 4 signoffs approved to ensure even publish button stays hidden for rd_viewer
        fixture.mergeRequests[0].signoffs_json.doc_control = {
          party: 'doc_control',
          status: 'approved',
          userId: '200',
          roleLabel: '文控',
          comment: '通过',
          signedAt: '2026-12-19T11:00:00Z',
        };
        return { status: 200, data: fixture };
      }
      if (opts.action === 'plmVaultBranchDiff') {
        return { status: 200, data: { spaceKey: 'product-main', files: [] } };
      }
      return { status: 200, data: {} };
    });

    // 0. PlmCadVault hides 防泄密 tab for rd_viewer
    render(
      <PlmCadVault
        parts={[]}
        vaultFiles={[]}
        releasePkgs={[]}
        subTab="vault"
        searchQuery=""
        busyFileKey={null}
        onChangeSubTab={vi.fn()}
        onToggleLock={vi.fn()}
        onSelectPart={vi.fn()}
        onRefreshVault={vi.fn()}
        onVaultFileUpdated={vi.fn()}
        onOpenUploadDrawer={vi.fn()}
        onOpenPreviewDrawer={vi.fn()}
        onOpenCreatePkgDrawer={vi.fn()}
        onSelectPkg={vi.fn()}
        onOpenCadImport={vi.fn()}
      />,
    );
    expect(screen.getByRole('tab', { name: '图档库' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '合并评审' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '基线外发' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: '防泄密' })).toBeNull();
    expect(screen.queryByRole('button', { name: '上传新版' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '桌面同步' }));
    expect(screen.getByRole('dialog', { name: '桌面同步' })).toBeTruthy();
    expect(screen.queryByText('导入 CAD BOM 校对')).toBeNull();
    cleanup();

    // 1. version_space: 0 write buttons, no 操作 column, only read-only browsing + 刷新
    const vs = render(<GitVaultWorkbenchLazy mode="version_space" />);
    await waitFor(() => {
      expect(screen.getByText('cad/housing.step')).toBeTruthy();
      expect(screen.getByText('bom/main-bom.csv')).toBeTruthy();
    });
    expect(vs.container.querySelectorAll('[data-vault-new-branch-btn="true"]')).toHaveLength(0);
    expect(vs.container.querySelectorAll('[data-vault-upload-new-btn="true"]')).toHaveLength(0);
    expect(vs.container.querySelectorAll('[data-vault-lock-toggle]')).toHaveLength(0);
    expect(vs.container.querySelectorAll('[data-vault-upload-for]')).toHaveLength(0);
    expect(screen.queryByText('+ 新建分支')).toBeNull();
    expect(screen.queryByText('上传新版')).toBeNull();
    expect(screen.queryByText('检出锁定')).toBeNull();
    expect(screen.queryByText('释放锁定')).toBeNull();
    const vsHeaders = Array.from(vs.container.querySelectorAll('[role="columnheader"]')).map((th) => th.textContent?.trim());
    expect(vsHeaders).not.toContain('操作');
    expect(screen.getByRole('button', { name: '刷新' })).toBeTruthy();
    // Each 4-domain group header renders lucide SVG icons instead of Emoji
    expect(vs.container.querySelectorAll('[data-vault-domain-group] svg').length).toBeGreaterThanOrEqual(8);
    expect(vs.container.textContent ?? '').not.toMatch(FORBIDDEN_GIT_JARGON_RE);
    cleanup();

    // 2. merge_review: 0 write buttons (no + 发起合并评审, no binary decisions, no signoff buttons, no 发布冻结基线)
    const mr = render(<GitVaultWorkbenchLazy mode="merge_review" />);
    await waitFor(() => {
      expect(screen.getAllByText('外壳声腔改型合并评审').length).toBeGreaterThanOrEqual(2);
    });
    expect(mr.container.querySelectorAll('[data-vault-create-mr-btn="true"]')).toHaveLength(0);
    expect(mr.container.querySelectorAll('[data-vault-decide-take]')).toHaveLength(0);
    expect(mr.container.querySelectorAll('[data-vault-decide-keep]')).toHaveLength(0);
    expect(mr.container.querySelectorAll('[data-vault-signoff-approve]')).toHaveLength(0);
    expect(mr.container.querySelectorAll('[data-vault-signoff-reject]')).toHaveLength(0);
    expect(mr.container.querySelectorAll('[data-vault-publish-baseline-btn="true"]')).toHaveLength(0);
    expect(screen.queryByText('+ 发起合并评审')).toBeNull();
    expect(screen.queryByText('采用分支新版')).toBeNull();
    expect(screen.queryByText('保留主线')).toBeNull();
    expect(screen.queryByText('发布冻结基线')).toBeNull();
    expect(screen.getByRole('button', { name: '刷新' })).toBeTruthy();
    expect(mr.container.textContent ?? '').not.toMatch(FORBIDDEN_GIT_JARGON_RE);
    cleanup();

    // 3. history_baseline: 0 基于该基线拉新分支 buttons
    const hb = render(<GitVaultWorkbenchLazy mode="history_baseline" />);
    await waitFor(() => {
      expect(screen.getByText('V1.0.0-REL')).toBeTruthy();
      expect(screen.getByText('cad/housing.step')).toBeTruthy();
    });
    expect(hb.container.querySelectorAll('[data-vault-branch-from-baseline]')).toHaveLength(0);
    expect(screen.queryByText('基于该基线拉新分支')).toBeNull();
    expect(screen.getByRole('button', { name: '刷新' })).toBeTruthy();
    expect(hb.container.textContent ?? '').not.toMatch(FORBIDDEN_GIT_JARGON_RE);
  });
});

describe('受控图档工作区', () => {
  it('maps legacy deep links without restoring removed tabs', () => {
    expect(['vault', 'branches', 'reviews', 'baselines', 'packages', 'release', 'cad', 'diff', 'docs', 'security']
      .map(vaultDestination)).toEqual(['vault', 'version_space', 'merge_review', 'history_baseline', 'drawing_packages',
        'history_baseline', 'bridge', 'drawing_diff', 'doc_templates', 'vault']);
    expect(vaultDestination('constructor')).toBeUndefined();
  });

  it('groups actual package counts by product independent of the current vault page', () => {
    const items = [20, 47].map((file_count, i) => ({
      product_code: 'A', product_name: '测试组件', package_code: 'P' + i, package_name: '部件' + i, file_count,
    } as DrawingPackage));
    expect(directoryNodes(items, false).get('A')).toMatchObject({ label: '测试组件', count: 67 });
    expect(directoryNodes(items, true).get('P1')?.count).toBe(47);
  });

  it('switches between the same rows, isolates ciphertext and routes replacement to the selected revision', async () => {
    const file = { id: 7, fileId: 'F-7', fileName: '测试件.step', docMasterId: 'D-7', fileCategory: 'step_3d',
      note: '终端加密', sha256: 'a'.repeat(64), isLatest: true, version: 'A.2', lifecycle: '已发布', sizeBytes: 128 } as PlmVaultFile;
    vi.mocked(requestAction).mockImplementation(async ({ action }) => ({ status: 200, data:
      action === 'plmVaultSpaceOverview' ? makeOverviewFixture() : { items: [], total: 0 } }));
    const upload = vi.fn();
    const { container } = render(<PlmCadVault parts={[]} vaultFiles={[file]} vaultTotal={5666} releasePkgs={[]}
      subTab="vault" searchQuery="" busyFileKey={null} onChangeSubTab={vi.fn()} onToggleLock={vi.fn()}
      onSelectPart={vi.fn()} onRefreshVault={vi.fn()} onVaultFileUpdated={vi.fn()} onOpenUploadDrawer={upload}
      onOpenPreviewDrawer={vi.fn()} onOpenCreatePkgDrawer={vi.fn()} onSelectPkg={vi.fn()} onOpenCadImport={vi.fn()} />);
    expect(await screen.findByLabelText('切换设计分支', {}, { timeout: 5000 })).toBeTruthy();
    expect(container.querySelector('[data-plm-table="vault-files"]')!.textContent).not.toContain(file.sha256);
    expect(screen.getByText('正式主线')).toBeTruthy();
    expect(container.textContent).not.toContain('product-main');
    expect(container.querySelectorAll('button[data-plm-vault-upload-btn="true"]')).toHaveLength(1);
    fireEvent.click(screen.getByRole('radio', { name: '卡片视图' }));
    expect(screen.getByText('密文隔离 · 待明文替换')).toBeTruthy();
    expect(container.querySelector('nav[aria-label="受控电子仓分页"] [aria-current="page"]')?.textContent).toBe('1');
    expect(container.querySelector('.sw-cv-count')?.textContent).toContain('5666');
    fireEvent.click(await screen.findByText(file.fileName));
    expect(screen.getByText(file.sha256)).toBeTruthy();
    expect(screen.getByText('0444 · 只读')).toBeTruthy();
    expect(screen.getByText('完整看图')).toBeTruthy();
    fireEvent.click(screen.getByText('明文重传'));
    expect(upload).toHaveBeenCalledWith(file);
  });

  it('rejects a terminal lock within the first 64 bytes before sending any content', async () => {
    expect(await vaultShared.encryptedUpload(new File(['E-SafeNet\0LOCK'], 'test.step'))).toBe(true);
    expect(await vaultShared.encryptedUpload(new File([' '.repeat(64) + 'E-SafeNet LOCK'], 'test.step'))).toBe(false);
  });
});

it('opens the protected PDF inline on row selection and expands the same preview without a second request', async () => {
  const file = { id: 31, fileId: 'F-31', docMasterId: 'D-31', fileName: '面板.pdf', version: 'A.2',
    note: '模板编号：DOC-12', fileCategory: 'pdf_2d', sizeBytes: 1024, uploadedAt: '2026-01-01',
    sapCode: 'T-01', lifecycle: '已发布', isLatest: true, sha256: 'b'.repeat(64) } as PlmVaultFile;
  const prev = { ...file, id: 30, fileId: 'F-30', isLatest: false, version: 'A.1' };
  const read = vi.fn(async (url: RequestInfo | URL) => String(url).includes('plmVaultHistory')
    ? new Response(JSON.stringify({ data: { items: [prev, file] } }))
    : new Response('%PDF-1.5', { headers: { 'Content-Type': 'application/pdf' } }));
  vi.stubGlobal('fetch', read);
  const create = URL.createObjectURL;
  const revoke = URL.revokeObjectURL;
  URL.createObjectURL = vi.fn(() => 'blob:test-vault-pdf');
  URL.revokeObjectURL = vi.fn();
  try {
    vi.mocked(requestAction).mockImplementation(async ({ action }) => ({ status: 200, data:
      action === 'plmVaultSpaceOverview' ? makeOverviewFixture() : { items: [], total: 0 } }));
    const { container } = render(<PlmCadVault parts={[]} vaultFiles={[file]} releasePkgs={[]}
      subTab="vault" searchQuery="" busyFileKey={null} onChangeSubTab={vi.fn()} onToggleLock={vi.fn()}
      onSelectPart={vi.fn()} onRefreshVault={vi.fn()} onVaultFileUpdated={vi.fn()} onOpenUploadDrawer={vi.fn()}
      onOpenPreviewDrawer={vi.fn()} onOpenCreatePkgDrawer={vi.fn()} onSelectPkg={vi.fn()} onOpenCadImport={vi.fn()} />);
    fireEvent.click(await screen.findByText(file.fileName));
    await act(async () => { await vi.dynamicImportSettled(); });
    const selector = '[data-plm-vault-preview="F-31"] iframe';
    await waitFor(() => expect(container.querySelector(selector)?.getAttribute('src')).toBe('blob:test-vault-pdf'));
    const frame = container.querySelector(selector);
    expect(screen.getByText('DOC-12')).toBeTruthy();
    expect(screen.getByText('与历史版本比对').hasAttribute('disabled')).toBe(false);
    fireEvent.click(screen.getByText('完整看图'));
    expect(container.querySelector(selector)).toBe(frame);
    expect(read.mock.calls.filter(([url]) => String(url).includes('fileId=F-31&preview=file'))).toHaveLength(1);
    expect(screen.getByText('返回详情')).toBeTruthy();
    cleanup();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test-vault-pdf');
  } finally {
    URL.createObjectURL = create;
    URL.revokeObjectURL = revoke;
    vi.unstubAllGlobals();
  }
});
