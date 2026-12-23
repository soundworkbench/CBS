// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessControlPanel } from '../src/client/access-control/AccessControlPanel';
import { VaultSecurityGovernancePanel } from '../src/client/access-control/VaultSecurityGovernancePanel';
import { setAccessControlApiClient } from '../src/client/access-control/accessControlApi';
import { computeWorkbenchCapabilities } from '../src/shared/access-control/types';

const inventorySummary = {
  totalFiles: 4, plaintextReadyCount: 3, encryptedPendingCount: 1, unverifiedCount: 0, blockedUploads7d: 7,
  byProduct: [{ productKey: 'A', productName: '产品甲', totalCount: 4, plaintextCount: 3, pendingEncryptedCount: 1, unverifiedCount: 0 }],
};
const recentSecurityEvents = [{
  id: '1', actorRoleLabel: 'rd_member', createdAt: '2026-01-01T00:00:00Z', reason: 'encrypted_header_blocked',
}, {
  id: '2', actorRoleLabel: 'doc_control', createdAt: '2026-01-02T00:00:00Z', reason: 'cross_package_oid_denied',
}];

function panel(role: string, request = vi.fn()) {
  const roles = [role];
  return <AccessControlPanel section="access" apiClient={{ request }} initialProfile={{
    ...computeWorkbenchCapabilities(roles, { rolesVerifiedFromDb: true }),
    userId: '42', roles, accessAdminEnabled: false,
  }} />;
}

afterEach(() => {
  cleanup();
  setAccessControlApiClient(null);
});

describe('安全防泄密', () => {
  it.each(['rd_builder', 'doc_control', 'plm_admin'])('defers reads for %s and renders the inventory and audit tables', async role => {
    const request = vi.fn().mockResolvedValue({ data: { data: { inventorySummary, recentSecurityEvents } } });
    const view = render(panel(role, request));
    expect(screen.getAllByRole('tab')).toHaveLength(4);
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: '安全防泄密' }));
    const overview = await screen.findByRole('region', { name: '图档安全概览' });
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ url: 'plmWorkbench:plmVaultPosture', method: 'GET' }));
    expect(overview.querySelectorAll('dt')).toHaveLength(4);
    expect(within(overview).getByText('75%')).toBeTruthy();
    expect(within(overview).getByText('7')).toBeTruthy();
    expect(screen.getByRole('meter').getAttribute('aria-valuenow')).toBe('3');
    expect(screen.getByText('产品甲')).toBeTruthy();
    const products = screen.getByRole('table', { name: '按产品空间统计图档' });
    expect(within(products).getByRole('cell', { name: '75%' })).toBeTruthy();
    const audit = screen.getByRole('region', { name: '最近 20 条安全事件' });
    expect(within(audit).getAllByRole('columnheader')).toHaveLength(3);
    expect(audit.textContent).toContain('加密上传拦截');
    expect(audit.textContent).toContain('跨包访问拦截');
    expect(audit.textContent).toContain('研发成员');
    expect(audit.textContent).toContain('文控管理员');
    expect(view.container.textContent).not.toMatch(/rd_member|doc_control|rd_builder|plm_admin/);
    view.rerender(panel('rd_viewer', request));
    expect(screen.queryByRole('tab', { name: '安全防泄密' })).toBeNull();
    expect(screen.queryByText('产品甲')).toBeNull();
  });

  it.each(['rd_member', 'rd_viewer', 'admin', 'root'])('hides the tab for %s', role => {
    const request = vi.fn();
    render(panel(role, request));
    expect(screen.queryByText('安全防泄密')).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it('never displays a full meter for empty inventory and removes stale data after denial', async () => {
    const request = vi.fn().mockResolvedValueOnce({ data: {
      inventorySummary: {
        totalFiles: 0, plaintextReadyCount: 0, encryptedPendingCount: 0, unverifiedCount: 0,
        readyRate: null, blockedUploads7d: 0, byProduct: [],
      },
      recentSecurityEvents: [],
    } }).mockRejectedValueOnce({ response: { status: 403 } });
    render(panel('rd_builder', request));
    fireEvent.click(screen.getByRole('tab', { name: '安全防泄密' }));
    expect(await screen.findByText('暂无存量图档')).toBeTruthy();
    expect(screen.queryByRole('meter')).toBeNull();
    expect(screen.queryByText(/100%/)).toBeNull();
    expect(screen.getByText('暂无拦截与越权记录')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '刷新' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('暂无存量图档')).toBeNull();
  });

  it('renders the 6-column product ledger horizontally without flex-collapsing table cells', async () => {
    const request = vi.fn().mockResolvedValue({
      data: {
        data: {
          inventorySummary: {
            totalFiles: 10,
            plaintextReadyCount: 8,
            encryptedPendingCount: 2,
            unverifiedCount: 0,
            blockedUploads7d: 1,
            byProduct: [
              {
                productKey: 'DEMO-LONG-PRODUCT-SPACE-01',
                productName: 'DEMO-LONG-PRODUCT-SPACE-01',
                totalCount: 10,
                plaintextCount: 8,
                pendingEncryptedCount: 2,
                unverifiedCount: 0,
              },
            ],
          },
          recentSecurityEvents: [],
        },
      },
    });
    setAccessControlApiClient({ request });
    render(<VaultSecurityGovernancePanel />);
    const table = await screen.findByRole('table', { name: '按产品空间统计图档' });
    const headerRows = table.querySelectorAll('thead tr');
    expect(headerRows).toHaveLength(1);
    const headers = Array.from(headerRows[0].querySelectorAll('th'));
    expect(headers.map((th) => th.textContent?.trim())).toEqual([
      '产品空间',
      '存量',
      '明文',
      '待替换',
      '待核验',
      '明文占比',
    ]);
    for (const th of headers) {
      expect(th.classList.contains('rd-align-right')).toBe(false);
    }
    const bodyRows = table.querySelectorAll('tbody tr');
    expect(bodyRows).toHaveLength(1);
    const cells = Array.from(bodyRows[0].querySelectorAll('td'));
    expect(cells).toHaveLength(6);
    for (const td of cells.slice(1)) {
      expect(td.classList.contains('rd-align-right')).toBe(false);
      expect(td.style.whiteSpace).toBe('nowrap');
      expect(td.style.textAlign).toBe('right');
      expect(td.querySelector('.rd-align-right.rd-col-nowrap')).toBeTruthy();
    }
  });
});
