// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { injectAllWorkbenchApiClients } from '../src/client/api/injectAllApiClients';
import { EngCertsView } from '../src/client/engineering-ext/EngCertsView';
import type { PlmDrawerPayload } from '../src/client/plm/PlmDetailContent';
import { CertDetails, CertResources } from '../src/client/plm/quality/qualityShared';
import { PlmCertFormDrawer } from '../src/client/plm/quality/QualityFormDrawers';
import type { PlmComplianceCert } from '../src/shared/plm/quality';
import { WithWorkbenchRole } from './fixtures/workbench-access';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  injectAllWorkbenchApiClients(null);
});

const cert: PlmComplianceCert = {
  id: 1, certNo: 'CE-1', material: 'M1', certType: 'CE', productName: '样例', authority: '检测机构',
  issuedAt: '2026-01-01', expiresAt: '2032-01-01', daysRemaining: 200, status: 'valid',
  safetyCritical: false, fileId: 'VLT-1', note: '',
};

it('labels metadata-only files and selects the first safe attachment even when it is second', () => {
  const metadata = { ...cert, fileId: null, attachments: [{ name: '检测.pdf' }] };
  const view = render(<CertResources cert={metadata} compact />);
  expect(screen.getByText('仅同步文件名 · 暂未同步原文件')).toBeTruthy();
  expect(screen.queryByText('查看原报告')).toBeNull();
  view.rerender(<CertDetails cert={{ ...metadata, externalUrl: 'https://example.org/?signature=invalid' }} />);
  expect(screen.getByText('仅同步文件名 · 暂未同步原文件')).toBeTruthy();
  expect(screen.queryByRole('link')).toBeNull();
  const url = 'https://example.org/report.pdf';
  view.rerender(<CertResources compact cert={{ ...metadata, attachments: [...metadata.attachments, { name: '原件.pdf', url }] }} />);
  const link = screen.getByRole('link', { name: '查看原报告' });
  expect(link.getAttribute('href')).toBe(url);
  expect(link.title).toBe('原件.pdf');
});

function mockReport(mime: string) {
  const fetchFile = vi.fn(async () => ({
    ok: true, headers: new Headers({ 'Content-Type': mime }),
    blob: async () => new Blob(['sample'], { type: mime }),
  }));
  vi.stubGlobal('fetch', fetchFile);
  const create = vi.fn(() => 'blob:sample');
  const revoke = vi.fn();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = create;
    static revokeObjectURL = revoke;
  });
  return { fetchFile, create, revoke };
}

it('uses authenticated preview and original endpoints, releases URLs and keeps row clicks separate', async () => {
  const { fetchFile, revoke } = mockReport('application/pdf');
  injectAllWorkbenchApiClients({ auth: { getToken: () => 'fixture' } } as any);
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const rowClick = vi.fn();
  render(<WithWorkbenchRole><div onClick={rowClick}><CertResources compact cert={cert} /></div></WithWorkbenchRole>);
  const auth = expect.objectContaining({ credentials: 'include', headers: expect.objectContaining({ Authorization: 'Bearer fixture' }) });
  fireEvent.click(screen.getByRole('button', { name: '在线预览' }));
  expect((await screen.findByTitle('认证原件')).getAttribute('src')).toBe('blob:sample');
  expect(fetchFile).toHaveBeenCalledWith('/api/plmWorkbench:plmVaultDownload?fileId=VLT-1&preview=file', auth);
  fireEvent.click(screen.getByRole('button', { name: '关闭' }));
  expect(revoke).toHaveBeenCalledWith('blob:sample');
  fireEvent.click(screen.getByRole('button', { name: '下载原件' }));
  await waitFor(() => expect(click).toHaveBeenCalledOnce());
  expect(fetchFile).toHaveBeenLastCalledWith('/api/plmWorkbench:plmVaultDownload?fileId=VLT-1', auth);
  expect(rowClick).not.toHaveBeenCalled();
  // The vault releases the download URL one second after the anchor click.
  await waitFor(() => expect(revoke).toHaveBeenCalledTimes(2), { timeout: 3000 });
});

it('allows member image preview without original download', async () => {
  mockReport('image/png');
  render(<WithWorkbenchRole role="rd_member"><CertDetails cert={cert} /></WithWorkbenchRole>);
  expect(screen.queryByText('下载原件')).toBeNull();
  fireEvent.click(screen.getByText('在线预览'));
  expect((await screen.findByAltText('认证原件')).getAttribute('src')).toBe('blob:sample');
});

it('keeps text-only registration available without vault write permission', async () => {
  const request = vi.fn(async () => ({ data: { data: { cert: { ...cert, fileId: null } } } }));
  injectAllWorkbenchApiClients({ request } as any);
  const onSaved = vi.fn();
  render(<WithWorkbenchRole role="rd_member"><PlmCertFormDrawer defaultMaterial="M1"
    onSaved={onSaved} onCancel={vi.fn()} /></WithWorkbenchRole>);
  expect(screen.queryByLabelText(/原报告附件/)).toBeNull();
  for (const [label, value] of [['产品名称', '样例'], ['发证机构', '检测机构'], ['到期日期', '2032-01-01']]) {
    fireEvent.change(screen.getByLabelText(new RegExp(label)), { target: { value } });
  }
  fireEvent.click(screen.getByText('登记认证证书'));
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ url: 'plmWorkbench:plmCertCreate' }));
});

it('never displays encrypted preview responses as media', async () => {
  const { create } = mockReport('application/json; charset=utf-8');
  render(<CertDetails cert={cert} />);
  fireEvent.click(screen.getByText('在线预览'));
  expect((await screen.findByRole('alert')).textContent).toContain('终端加密');
  expect(create).not.toHaveBeenCalled();
});

it.each(['create', 'update'])('uploads a cert original and binds its vault identifier on %s', async mode => {
  const request = vi.fn(async ({ url }: { url: string }) => ({
    data: { data: url.endsWith('plmVaultUpload') ? { file: { fileId: 'VLT-2' } } : { cert: { ...cert, fileId: 'VLT-2' } } },
  }));
  injectAllWorkbenchApiClients({ request } as any);
  const onSaved = vi.fn();
  const edit = mode === 'update';
  render(<WithWorkbenchRole><PlmCertFormDrawer existing={edit ? cert : null} defaultMaterial="M1"
    onSaved={onSaved} onCancel={vi.fn()} /></WithWorkbenchRole>);
  if (!edit) {
    for (const [label, value] of [['产品名称', '样例'], ['发证机构', '检测机构'], ['到期日期', '2032-01-01']]) {
      fireEvent.change(screen.getByLabelText(new RegExp(label)), { target: { value } });
    }
  }
  const input = screen.getByLabelText(/原报告附件/);
  const submit = screen.getByText(edit ? '保存证书修改' : '登记认证证书');
  const pick = (bytes: string) => fireEvent.change(input, { target: { files: [new File([bytes], 'report.pdf')] } });
  pick('E-SafeNet LOCK');
  expect((await screen.findByRole('alert')).textContent).toContain('终端加密');
  expect(request).not.toHaveBeenCalled();
  pick('%PDF-1.4');
  expect(submit.hasAttribute('disabled')).toBe(true);
  await screen.findByText('report.pdf');
  expect(request).toHaveBeenCalledWith(expect.objectContaining({
    url: 'plmWorkbench:plmVaultUpload',
    data: expect.objectContaining({ sapCode: 'M1', fileCategory: 'cert', contentBase64: btoa('%PDF-1.4') }),
  }));
  expect(screen.getByText('在线预览')).toBeTruthy();
  fireEvent.click(submit);
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ fileId: 'VLT-2' }), !edit));
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
    url: edit ? 'plmWorkbench:plmCertUpdate' : 'plmWorkbench:plmCertCreate',
    data: expect.objectContaining({ fileId: 'VLT-2' }),
  }));
});

it('shows report metadata, filters, safe links and distinct read-only drawers for unnumbered reports', async () => {
  const sample = {
    id: 10, certNo: '', material: '', sourceSystem: 'sample', certType: 'RoHS', reportSubtype: '十项',
    reportName: '检测报告', objectCategory: '线材', supplierOrClient: '样例委托方', issuedAt: '2031-01-01',
    expiresAt: '2032-01-01', daysRemaining: 0, status: 'expiring_soon', externalUrl: 'https://example.org/report',
    attachments: [{ name: '检测.pdf', size: 512, mimeType: 'application/pdf', url: 'https://example.org/file' },
      { name: '说明.txt', url: 'javascript:void(0)' }],
  };
  const items = [sample, { ...sample, id: 11, reportName: '产品声明', certType: '厂商声明', reportSubtype: '',
    objectCategory: '成品', expiresAt: '', daysRemaining: null, status: 'valid', attachments: [], externalUrl: '' }];
  const api = { request: vi.fn(async ({ url }: { url: string }) => ({
    data: { data: { items: url.includes('plmCerts') ? items : [], expiringSoonCount: 1, expiredCount: 0 } },
  })) };
  injectAllWorkbenchApiClients(api as any);
  const open = vi.fn<(payload: PlmDrawerPayload | null) => void>();
  const view = render(<EngCertsView onOpenDrawer={open} />);
  const first = await screen.findByRole('button', { name: '检测报告' });
  expect(screen.getByText('今日到期 · 剩 0 天').getAttribute('data-tone')).toBe('warn');
  expect(screen.getByText('长期有效（无到期日）').getAttribute('data-tone')).toBe('ok');
  expect(view.container.querySelector('[data-plm-table="certs"] .cs-dot')).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: '查看原报告' }));
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(first);
  const drawer = open.mock.calls[0][0]!;
  const detail = render(<div>{drawer.body}</div>);
  const body = within(detail.container);
  for (const text of ['检测报告', '线材', '样例委托方', '十项', '2031-01-01', '2032-01-01',
    '外部同步 · 只读', 'PDF · 512 B', '说明.txt']) expect(body.getByText(text)).toBeTruthy();
  expect(body.getByRole('link', { name: '检测.pdf' }).getAttribute('rel')).toContain('noreferrer');
  expect(body.queryByRole('link', { name: '说明.txt' })).toBeNull();
  expect(detail.container.querySelector('form,input')).toBeNull();
  detail.unmount();
  fireEvent.click(screen.getByRole('button', { name: '产品声明' }));
  expect(open.mock.calls[1][0]!.swapKey).not.toBe(drawer.swapKey);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '十项' } });
  expect(screen.queryByText('产品声明')).toBeNull();
  expect(screen.getByText('检测报告')).toBeTruthy();
});
