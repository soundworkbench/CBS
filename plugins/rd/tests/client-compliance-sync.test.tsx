// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { injectAllWorkbenchApiClients } from '../src/client/api/injectAllApiClients';
import { EngCertsView } from '../src/client/engineering-ext/EngCertsView';
import type { PlmDrawerPayload } from '../src/client/plm/PlmDetailContent';

afterEach(() => {
  cleanup();
  injectAllWorkbenchApiClients(null);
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
    '外部同步 · 只读', 'application/pdf · 512 B', '说明.txt']) expect(body.getByText(text)).toBeTruthy();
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
