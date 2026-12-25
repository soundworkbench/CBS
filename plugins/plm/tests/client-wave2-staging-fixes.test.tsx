// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TimesheetView } from '../src/client/ipd-ops/TimesheetView';
import { GtmFirstOrdersPanel } from '../src/client/gtm/GtmFirstOrdersPanel';
import type { GtmApiClient } from '../src/client/gtm/gtmApi';
import { RoleMatrixView } from '../src/client/access-control/RoleMatrixView';
import { PlmVaultPreviewDrawer } from '../src/client/plm/vault/VaultUploadDrawer';
import { clearSwrCache } from '../src/client/api/routeCache';
import type { PlmVaultFile } from '../src/shared/plm';

afterEach(() => {
  cleanup();
  clearSwrCache();
});

const EMPTY_TIMESHEET_LIST = {
  items: [],
  total: 0,
  totalHours: 0,
  workHours: 0,
  transitHours: 0,
  onsiteEligibleCount: 0,
};

const WEEK_SUMMARY = {
  ...EMPTY_TIMESHEET_LIST,
  period: 'week' as const,
  startDate: '2026-01-05',
  endDate: '2026-01-11',
  byProject: [],
  byDepartment: [],
  onsiteEligibleDays: 0,
};

const RAW_ROLE_CODES = [
  'rd_builder',
  'rd_pmo',
  'plm_admin',
  'doc_control',
  'rd_member',
  'rd_viewer',
] as const;

describe('Wave 2 staging fixes (#393)', () => {
  it('1. auto-switches admin with 0 personal timesheets to monthly summary once without bouncing back from daily', async () => {
    const onFetchTimesheets = vi.fn().mockResolvedValue(EMPTY_TIMESHEET_LIST);
    const onFetchSummary = vi.fn().mockResolvedValue(WEEK_SUMMARY);

    const { container } = render(
      <TimesheetView
        currentUserId="admin-user-1"
        isAdmin={true}
        initialSummary={WEEK_SUMMARY}
        onFetchTimesheets={onFetchTimesheets}
        onFetchSummary={onFetchSummary}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('[data-timesheet-tab="monthly"]')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('tab', { name: '日常填报' }));
    await waitFor(() => {
      expect(container.querySelector('[data-timesheet-tab="daily"]')).toBeTruthy();
    });
    expect(container.querySelector('[data-timesheet-tab="monthly"]')).toBeNull();
    expect(screen.getByRole('button', { name: '填报工时' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '查看月度汇总' })).toBeTruthy();
  });

  it('1b. keeps non-admin with 0 personal timesheets on daily entry tab', async () => {
    const { container } = render(
      <TimesheetView
        currentUserId="member-user-1"
        isAdmin={false}
        initialList={EMPTY_TIMESHEET_LIST}
        initialSummary={WEEK_SUMMARY}
      />,
    );

    expect(container.querySelector('[data-timesheet-tab="daily"]')).toBeTruthy();
    expect(container.querySelector('[data-timesheet-tab="monthly"]')).toBeNull();
  });

  it('2. clears residual demo product line prefill in GtmFirstOrdersPanel create form', async () => {
    const listFirstOrders = vi.fn().mockResolvedValue({
      items: [],
      funnel_counts: {
        target_customer: 0,
        validation_proto: 0,
        first_three_lighthouse: 0,
        scale_replication: 0,
      },
      existing_customer_ratio_pct: 0,
      shelf_promotion_groups: [],
    });

    const { container } = render(
      <GtmFirstOrdersPanel
        api={{ listFirstOrders } as unknown as GtmApiClient}
        canWrite={true}
      />,
    );

    await screen.findByText(/暂无样板点或复盘记录/);
    fireEvent.click(screen.getByRole('button', { name: /记录样板点/ }));

    const productLineInput = screen.getByPlaceholderText<HTMLInputElement>('所属产品线');
    expect(productLineInput.value).toBe('');
    expect(productLineInput.placeholder).toBe('所属产品线');

    const allInputs = Array.from(container.querySelectorAll('input, textarea')) as Array<
      HTMLInputElement | HTMLTextAreaElement
    >;
    for (const input of allInputs) {
      expect(input.value).not.toContain('示例光学设备');
    }
    expect(container.textContent).not.toContain('示例光学设备');
  });

  it('3. exposes zero raw role codes in RoleMatrixView DOM text, title, and aria-label attributes', async () => {
    const { container } = render(<RoleMatrixView />);
    await screen.findByRole('grid');
    await waitFor(() => {
      expect(container.querySelector('[role="columnheader"][col-id="rd_builder"]')).toBeTruthy();
    });

    for (const code of RAW_ROLE_CODES) {
      expect(container.textContent).not.toContain(code);
    }

    const titledAndLabeled = Array.from(
      container.querySelectorAll('[title], [aria-label]'),
    );
    expect(titledAndLabeled.length).toBeGreaterThan(0);

    for (const el of titledAndLabeled) {
      const title = el.getAttribute('title') ?? '';
      const ariaLabel = el.getAttribute('aria-label') ?? '';
      for (const code of RAW_ROLE_CODES) {
        expect(title).not.toContain(code);
        expect(ariaLabel).not.toContain(code);
      }
    }

    const builderCard = container.querySelector('[data-role-card="rd_builder"]');
    expect(builderCard?.getAttribute('title')).toContain('系统管理员');
    const builderCol = container.querySelector('[role="columnheader"][col-id="rd_builder"]');
    expect(builderCol?.textContent).toContain('系统管理');
  });

  it('4. prevents horizontal overflow on SHA-256 container and its flex row in PlmVaultPreviewDrawer', () => {
    const sha256 = 'a1b2c3d4'.repeat(8);
    const file = {
      fileId: 'VAULT-FILE-1',
      fileName: 'housing-rev-a.step',
      fileCategory: 'step_3d',
      lifecycle: 'RELEASED',
      isLatest: true,
      version: 'A.1',
      docMasterId: 'DOC-MASTER-001',
      sapCode: '100-200-300',
      sizeBytes: 4096,
      note: '',
      sha256,
    } as unknown as PlmVaultFile;

    render(<PlmVaultPreviewDrawer file={file} onDownload={vi.fn()} />);

    const shaEl = screen.getByText(sha256);
    expect(shaEl.style.minWidth).toBe('0');
    expect(shaEl.style.maxWidth).toBe('100%');
    expect(shaEl.style.overflowWrap).toBe('anywhere');
    expect(shaEl.style.wordBreak).toBe('break-all');
    expect(shaEl.style.whiteSpace).toBe('normal');

    const rowEl = shaEl.closest('.cs-deliv-row') as HTMLElement | null;
    expect(rowEl).toBeTruthy();
    expect(rowEl?.style.minWidth).toBe('0');
    expect(rowEl?.style.maxWidth).toBe('100%');
  });
});
