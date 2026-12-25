// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { VaultFilesTable, type VaultFilesTableProps } from '../src/client/plm/vault/VaultFilesTable';
import { PlmVaultPreviewDrawer } from '../src/client/plm/vault/VaultUploadDrawer';
import { computeWorkbenchCapabilities } from '../src/shared/access-control';
import type { PlmVaultFile } from '../src/shared/plm/vault';
import { getPlmVaultDownloadUrl } from '../src/client/api/workbenchApi';

let role = 'rd_member';
vi.mock('../src/client/access-control/AccessControlContext', () => ({
  useWorkbenchCapabilities: () => computeWorkbenchCapabilities([role]),
}));
afterEach(cleanup);

const file = {
  fileId: 'F1', fileName: 'assembly.step', fileCategory: 'step_3d', lifecycle: 'WIP', version: 'A.1',
  isLatest: true, docMasterId: 'D1', sizeBytes: 1024, sha256: 'a'.repeat(64),
  note: JSON.stringify({ confidentiality: 'internal', purpose: '校验', archivePath: 'A/B', nodeHash: 'private' }),
} as PlmVaultFile;

it.each(['rd_member', 'rd_viewer', 'doc_control'])('renders only permitted file actions for %s', async current => {
  role = current;
  const props = { filteredFiles: [file], catFilter: 'ALL', lcFilter: 'ALL', onOpen3dViewer: vi.fn(),
    onOpenPreviewDrawer: vi.fn(), onDownloadFile: vi.fn(), historyMap: {} } as unknown as VaultFilesTableProps;
  const { container } = render(<VaultFilesTable {...props} />);
  expect(await screen.findByText(file.fileName)).toBeTruthy();
  expect(screen.getByText('内部')).toBeTruthy();
  expect(container.innerHTML).not.toMatch(/nodeHash|private|A\/B|校验|aaaaaaaaaaaa/);
  expect(screen.queryByRole('columnheader', { name: 'SHA-256 摘要' })).toBeNull();
  expect(container.querySelector('.cs-btn--primary')).toBeNull();
  fireEvent.click(screen.getByText('3D 看图'));
  expect(props.onOpen3dViewer).toHaveBeenCalledWith(file);
  fireEvent.click(screen.getByText('更多'));
  expect(await screen.findByText('文件详情')).toBeTruthy();
  for (const action of ['下载', '升版上传', '发布受控']) {
    expect(Boolean(screen.queryByText(action))).toBe(role === 'doc_control');
  }
  fireEvent.click(screen.getByText('文件详情'));
  expect(props.onOpenPreviewDrawer).toHaveBeenCalledWith(file);
});

it('shows safe details and separates inline preview from download', () => {
  role = 'rd_viewer';
  render(<PlmVaultPreviewDrawer file={file} onDownload={vi.fn()} />);
  for (const text of ['A/B', '内部', '校验', file.sha256]) expect(screen.getByText(text)).toBeTruthy();
  expect(screen.queryByText('安全下载原件')).toBeNull();
  expect(getPlmVaultDownloadUrl('F1', true)).toContain('preview=file');
  expect(getPlmVaultDownloadUrl('F1')).not.toContain('preview');
});

it('keeps key creation independent from PLM and project permissions', () => {
  for (const r of ['admin', 'root', 'rd_builder', 'rd_admin', 'plm_admin', 'rd_viewer', 'rd_member']) {
    expect(computeWorkbenchCapabilities([r]).capabilities.canManageMcpKeys)
      .toBe(['admin', 'root', 'rd_builder'].includes(r));
  }
});
