// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DrawingPackage } from '../src/shared/drawing-pkg/types';
import type { PlmReleasePackage, PlmVaultFile } from '../src/shared/plm/index';
import { PlmVaultPanel } from '../src/client/plm/vault/PlmVaultPanel';
import { ReleasePackagesPanel } from '../src/client/plm/vault/ReleasePackagesPanel';
import { VaultFileDetail } from '../src/client/plm/vault/VaultFileDetail';
import { getVaultPreviewBlockReason, VaultThumbnail } from '../src/client/plm/vault/VaultThumbnail';
import { VaultFilesTable, type VaultFilesTableProps } from '../src/client/plm/vault/VaultFilesTable';

vi.mock('../src/client/plm/vault/lazy', () => ({
  GitVaultWorkbenchLazy: () => <span data-testid="mock-branch-select">正式主线</span>,
}));

function makeVaultFile(overrides: Partial<PlmVaultFile> = {}): PlmVaultFile {
  return {
    id: 1,
    fileId: 'VF-DEMO-01',
    sapCode: 'SAP-DEMO-01',
    fileName: 'sample-coord.rar',
    fileCategory: 'ecad_archive',
    cadTool: 'Archive',
    version: 'A.1',
    docMasterId: 'DOC-DEMO-01',
    majorRev: 'A',
    minorIter: 1,
    isLatest: true,
    supersededByFileId: null,
    ecnNo: null,
    mimeType: 'application/vnd.rar',
    sizeBytes: 4096,
    sha256: 'a'.repeat(64),
    lifecycle: 'WIP',
    uploadedBy: 'tester',
    uploadedByUserId: 'u-1',
    uploadedAt: '2026-01-10T08:00:00Z',
    note: '',
    ...overrides,
  };
}

function makeTableProps(files: PlmVaultFile[]): VaultFilesTableProps {
  return {
    library: {
      canWrite: true,
      setBranch: vi.fn(),
      domain: '全部',
      onDomainChange: vi.fn(),
    },
    loading: false,
    filteredFiles: files,
    catFilter: 'ALL',
    lcFilter: 'ALL',
    busyFileId: null,
    expandedHistoryFileId: null,
    historyMap: {},
    historyLoadingMaster: null,
    sodReleaseTarget: null,
    sodOverrideReason: '',
    onCatFilterChange: vi.fn(),
    onLcFilterChange: vi.fn(),
    onSodOverrideReasonChange: vi.fn(),
    onCancelSodPrompt: vi.fn(),
    onOpenUploadDrawer: vi.fn(),
    onOpenPreviewDrawer: vi.fn(),
    onToggleHistory: vi.fn(),
    onDownloadFile: vi.fn(),
    onReleaseAction: vi.fn(),
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('受控图档预览与布局回归', () => {
  it('allows only standalone WIP certs with a verified, unencrypted original', () => {
    const file = makeVaultFile({ fileCategory: 'cert', fileName: 'report.pdf', standaloneCert: true });
    expect(getVaultPreviewBlockReason(file)).toBeNull();
    expect(getVaultPreviewBlockReason({ ...file, standaloneCert: false })?.code).toBe('unsigned');
    expect(getVaultPreviewBlockReason(file, { sign_before_download: true, status: 'draft' })?.code).toBe('unsigned');
    expect(getVaultPreviewBlockReason({ ...file, fileCategory: 'pdf_2d' })?.code).toBe('unsigned');
    expect(getVaultPreviewBlockReason({ ...file, sha256: '' })?.code).toBe('missing_archive');
    expect(getVaultPreviewBlockReason({ ...file, note: '终端加密' })).toBeTruthy();
    expect(getVaultPreviewBlockReason({ ...file, lifecycle: '已作废' })).toBeTruthy();
  });

  it('blocks plmVaultDownload and hides full-view button for unsigned WIP .rar archive', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const file = makeVaultFile({ fileName: 'sample-coord.rar', lifecycle: 'WIP' });
    render(
      <VaultFileDetail
        file={file}
        table={makeTableProps([file])}
        close={vi.fn()}
        isolated={false}
        onEncrypted={vi.fn()}
      />,
    );
    expect(screen.getByText('该图档尚未完成会签签发，暂不可在线预览')).toBeTruthy();
    expect(screen.queryByText('完整看图')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('blocks plmVaultDownload and hides full-view button for released non-previewable .rar archive', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const file = makeVaultFile({ fileName: 'sample-coord.rar', lifecycle: '已发布' });
    render(
      <VaultFileDetail
        file={file}
        table={makeTableProps([file])}
        close={vi.fn()}
        isolated={false}
        onEncrypted={vi.fn()}
      />,
    );
    expect(screen.getByText('此格式需在桌面端查看原件')).toBeTruthy();
    expect(screen.queryByText('完整看图')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('blocks plmVaultDownload when released file lacks a verifiable archive original', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const file = makeVaultFile({
      fileName: 'sample-drawing.pdf',
      fileCategory: 'pdf_2d',
      lifecycle: '已发布',
      sha256: '',
    });
    render(
      <VaultFileDetail
        file={file}
        table={makeTableProps([file])}
        close={vi.fn()}
        isolated={false}
        onEncrypted={vi.fn()}
      />,
    );
    expect(screen.getByText('暂无归档原件，暂不可预览')).toBeTruthy();
    expect(screen.queryByText('完整看图')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('skips thumbnail preview requests for unsigned WIP PDF files', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const observe = vi.fn();
    class FakeObserver {
      constructor(cb: IntersectionObserverCallback) {
        cb([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
      }
      observe = observe;
      disconnect = vi.fn();
      unobserve = vi.fn();
    }
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    const file = makeVaultFile({
      fileName: 'sample-wip.pdf',
      fileCategory: 'pdf_2d',
      lifecycle: 'WIP',
    });
    render(<VaultThumbnail file={file} name={file.fileName} />);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('renders release packages table with 8 horizontal columns and no flex-collapsing th/td classes', async () => {
    const pkg: PlmReleasePackage = {
      id: 1,
      pkgNo: 'PKG-DEMO-01',
      supplierName: '示例供应商',
      watermarkText: 'CONFIDENTIAL DEMO WATERMARK',
      fileIds: ['VF-DEMO-01', 'VF-DEMO-02'],
      sapCodes: ['SAP-DEMO-01'],
      expiresAt: '2026-12-31T00:00:00Z',
      maxDownloads: 5,
      downloadCount: 1,
      status: 'active',
      createdBy: 'tester',
      createdByUserId: 'u-1',
      createdAt: '2026-01-10T08:00:00Z',
      auditLog: [],
    };
    const { container } = render(
      <ReleasePackagesPanel
        loading={false}
        filteredPkgs={[pkg]}
        busyPkgNo={null}
        onOpenCreatePkgDrawer={vi.fn()}
        onSelectPkg={vi.fn()}
        onQuickWatermarkedDownload={vi.fn()}
      />,
    );
    await screen.findByText('PKG-DEMO-01');
    const table = container.querySelector('[data-plm-table="release-packages"]')!;
    const headers = Array.from(table.querySelectorAll('[role="columnheader"]'));
    expect(headers.map((th) => th.textContent?.trim())).toEqual([
      '外发包编号',
      '供应商',
      '动态水印',
      '文件数',
      '下载进度',
      '有效期',
      '状态',
      '操作',
    ]);
    for (const th of headers) {
      expect(th.classList.contains('rd-align-right')).toBe(false);
    }
    const rowCells = Array.from(table.querySelectorAll('[role="row"][row-id="PKG-DEMO-01"] [role="gridcell"]'));
    expect(rowCells.length).toBeGreaterThanOrEqual(1);
    for (const td of rowCells) {
      expect(td.classList.contains('rd-align-right')).toBe(false);
    }
  });

  it('keeps select.css rd-align-right from turning th/td elements into flex containers', () => {
    const css = readFileSync(resolve(__dirname, '../src/client/styles/select.css'), 'utf8');
    expect(css).toContain('.sw-rd-root .rd-align-right:not(th):not(td)');
    expect(css).toContain('.sw-rd-root th.rd-align-right');
  });

  it('truncates long product tree labels without wrapping counts and labels the domain filter clearly', () => {
    const directory = {
      items: [
        {
          product_code: 'DEMO-LONG-PRODUCT-SPACE-01',
          product_name: 'DEMO-LONG-PRODUCT-SPACE-01',
          package_code: 'PKG-DEMO-01',
          package_name: '示例图纸包',
          file_count: 128,
        } as DrawingPackage,
      ],
    };
    const { container } = render(
      <PlmVaultPanel
        mode="vault"
        directory={directory}
        vaultFiles={[]}
        vaultTotal={128}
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
    const styleText = container.querySelector('style')?.textContent ?? '';
    expect(styleText).toContain('.plm-catalog>button>.plm-node-label {min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}');
    expect(styleText).toContain('white-space:nowrap;flex-shrink:0;font-variant-numeric:tabular-nums');
    const nav = screen.getByRole('navigation', { name: '图档目录' });
    const longNodeBtn = within(nav).getByTitle('DEMO-LONG-PRODUCT-SPACE-01');
    expect(longNodeBtn.querySelector('.plm-node-label')?.textContent).toBe('DEMO-LONG-PRODUCT-SPACE-01');
    expect(longNodeBtn.querySelector('.plm-node-count')?.textContent).toBe('128');
    const domainSelect = screen.getByLabelText('大类筛选');
    expect(domainSelect.textContent).toContain('全部大类');
  });

  it('keeps STEP 3D viewer action button non-wrapping and protected against 1440px right-edge clipping', async () => {
    const stepFile = makeVaultFile({
      fileId: 'VF-STEP-01',
      fileName: 'industrial-housing-assembly-long-filename-v2.step',
      fileCategory: 'step_3d',
      cadTool: 'SolidWorks',
      lifecycle: '已发布',
    });
    const onOpen3dViewer = vi.fn();
    const { container } = render(
      <VaultFilesTable
        {...makeTableProps([stepFile])}
        onOpen3dViewer={onOpen3dViewer}
      />,
    );

    const actionsWrap = await waitFor(() => {
      const el = container.querySelector<HTMLElement>('[data-plm-vault-actions="true"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(actionsWrap).toBeTruthy();
    expect(actionsWrap!.style.whiteSpace).toBe('nowrap');
    expect(actionsWrap!.style.flexWrap).toBe('nowrap');

    const btn3d = container.querySelector<HTMLButtonElement>('[data-plm-3d-open="VF-STEP-01"]');
    expect(btn3d).toBeTruthy();
    expect(btn3d!.textContent?.trim()).toBe('3D 看图');
    expect(btn3d!.style.whiteSpace).toBe('nowrap');
    expect(btn3d!.style.flexShrink).toBe('0');

    const moreBtn = within(actionsWrap!).getByRole('button', { name: '更多' });
    expect(moreBtn.style.whiteSpace).toBe('nowrap');
    expect(moreBtn.style.flexShrink).toBe('0');

    const fileNameSpan = container.querySelector<HTMLElement>('.plm-file-name');
    expect(fileNameSpan).toBeTruthy();
    expect(parseFloat(fileNameSpan!.style.maxWidth)).toBeLessThanOrEqual(240);

    const plmTheme = readFileSync(resolve(__dirname, '../src/client/plm/plm-ui.theme.ts'), 'utf8');
    expect(plmTheme).toContain('[data-plm-table="vault-files"] :is(th:last-child, td:last-child)');
    expect(plmTheme).toContain('min-width: 124px;');
    expect(plmTheme).toContain('padding-right: 14px;');
    expect(plmTheme).toContain('flex: 0 0 auto;');
  });
});
