// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TimesheetView } from '../src/client/ipd-ops/TimesheetView';
import { GtmFirstOrdersPanel } from '../src/client/gtm/GtmFirstOrdersPanel';
import type { GtmApiClient } from '../src/client/gtm/gtmApi';
import { ProductsDirectoryView } from '../src/client/product-hub/ProductsDirectoryView';
import { setProductHubApiClient } from '../src/client/product-hub/productHubApi';
import { clearSwrCache } from '../src/client/api/routeCache';
import { VaultFilesTable, type VaultFilesTableProps } from '../src/client/plm/vault/VaultFilesTable';
import { PlmVaultPreviewDrawer } from '../src/client/plm/vault/VaultUploadDrawer';
import type { PlmPart, PlmVaultFile } from '../src/shared/plm';
import { PilotBatchTab, type PilotBatchTabProps } from '../src/client/doc-rma-pilot/PilotBatchTab';
import { RmaFeedbackTab, type RmaFeedbackTabProps } from '../src/client/doc-rma-pilot/RmaFeedbackTab';
import { FirmwareArchiveTable, type FirmwareArchiveTableProps } from '../src/client/firmware-bom/FirmwareArchiveTable';
import { BomTargetEditModal, PartCostEditModal } from '../src/client/bom-rollup/BomRollupModals';
import type { BomRollupPartItem } from '../src/shared/bom-rollup';
import { CapacityBudgetModal } from '../src/client/capacity-baseline/CapacityBudgetModal';
import { TechTrlModal } from '../src/client/cbb-trl-score/TechTrlModal';
import { PartImageUploadModal } from '../src/client/plm-media/PartImageUploadModal';

afterEach(() => {
  cleanup();
  clearSwrCache();
  setProductHubApiClient(null);
});

const emptyList = { items: [], total: 0, totalHours: 0, workHours: 0, transitHours: 0, onsiteEligibleCount: 0 };
const week = { ...emptyList, period: 'week' as const, startDate: '2026-01-05', endDate: '2026-01-11',
  byProject: [], byDepartment: [], onsiteEligibleDays: 0 };

it.each([false, true])('offers entry and opens this month for an empty personal list (admin=%s)', async isAdmin => {
  const onFetchSummary = vi.fn().mockResolvedValue({ ...week, period: 'month' });
  render(<TimesheetView currentUserId="fixture" isAdmin={isAdmin} initialList={emptyList}
    initialSummary={week} onFetchSummary={onFetchSummary} />);
  if (isAdmin) {
    expect(await screen.findByText('本周总计工时')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '日常填报' }));
  }
  expect(screen.queryByRole('table', { name: '近期工时填报明细' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '填报工时' }));
  expect(document.activeElement).toBe(screen.getByLabelText('工时发生日期'));
  fireEvent.click(screen.getByRole('button', { name: '查看月度汇总' }));
  expect(await screen.findByText('本月总计工时')).toBeTruthy();
  expect(onFetchSummary).toHaveBeenCalledWith(expect.objectContaining({ period: 'month', submittedByUserId: 'fixture' }));
});

it('keeps the empty timesheet read-only', () => {
  render(<TimesheetView readOnly initialList={emptyList} initialSummary={week} />);
  expect(screen.queryByRole('button', { name: '填报工时' })).toBeNull();
  expect(screen.getByRole('button', { name: '查看月度汇总' })).toBeTruthy();
});

it('filters GTM orders with pill tabs and retains the product scope', async () => {
  const listFirstOrders = vi.fn().mockResolvedValue({
    items: [], funnel_counts: {}, existing_customer_ratio_pct: 0, shelf_promotion_groups: [],
  });
  render(<GtmFirstOrdersPanel api={{ listFirstOrders } as unknown as GtmApiClient} productId="42" />);
  const tabs = screen.getByRole('tablist', { name: '按记录类型筛选' });
  expect(tabs.dataset.variant).toBe('pill');
  expect(within(tabs).getByRole('tab', { name: '全部记录', selected: true })).toBeTruthy();
  for (const [name, record_type] of [['前三单样板点', 'lighthouse_order'], ['Win/Loss 复盘', 'win_loss_review'], ['全部记录', undefined]] as const) {
    fireEvent.click(within(tabs).getByRole('tab', { name }));
    expect(within(tabs).getByRole('tab', { name, selected: true })).toBeTruthy();
    expect(listFirstOrders).toHaveBeenLastCalledWith({ record_type, product_tree_node_id: '42' });
    expect(await screen.findByText(/暂无样板点或复盘记录/)).toBeTruthy();
  }
});

it('opens the product page only from the name and previews the tile body', async () => {
  const product = {
    id: 7, product_code: 'LAB-A', display_name: '实验样机', planning_line_code: 'L1',
    parent_line_name: '实验线', lifecycle_kind: 'formal', lifecycle_stage: 'on_sale',
    version_count: 0, linked_project_count: 0, quality_health_override: null,
  };
  const catalog = { items: [product], total: 1, productLines: [{ lineCode: 'L1', displayName: '实验线' }], unlinkedProjects: [] };
  const request = vi.fn().mockImplementation(async ({ url }) => ({
    data: { data: url.includes('productCatalog') ? catalog : { items: [], total: 0 } },
  }));
  const onOpenProduct = vi.fn();
  render(<ProductsDirectoryView apiClient={{ request }} initialViewMode="cards" onOpenProduct={onOpenProduct} />);
  const tile = await screen.findByRole('article');
  expect(within(tile).queryByRole('button', { name: '详情' })).toBeNull();
  fireEvent.click(within(tile).getByText(product.display_name));
  expect(onOpenProduct).toHaveBeenCalledWith('7');
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(within(tile).getByText('LAB-A'));
  verifyAndCloseSheet(product.display_name);
  expect(onOpenProduct).toHaveBeenCalledTimes(1);
});

it('resets vault search and both facets, and keeps the digest exclusive to details', async () => {
  const props: VaultFilesTableProps = {
    loading: false, filteredFiles: [], searchQuery: 'assembly', catFilter: 'step_3d', lcFilter: 'WIP',
    onSearchChange: vi.fn(), onCatFilterChange: vi.fn(), onLcFilterChange: vi.fn(),
    busyFileId: null, expandedHistoryFileId: null, historyMap: {}, historyLoadingMaster: null,
    sodReleaseTarget: null, sodOverrideReason: '', onSodOverrideReasonChange: vi.fn(), onCancelSodPrompt: vi.fn(),
    onOpenUploadDrawer: vi.fn(), onOpenPreviewDrawer: vi.fn(), onToggleHistory: vi.fn(),
    onDownloadFile: vi.fn(), onReleaseAction: vi.fn(),
  };
  const file = { fileId: 'F1', fileName: 'assembly.step', fileCategory: 'step_3d', lifecycle: 'WIP',
    isLatest: true, version: 'A.1', docMasterId: 'D1', sizeBytes: 128, note: '', sha256: 'abcd'.repeat(16) } as PlmVaultFile;
  const { rerender } = render(<VaultFilesTable {...props} />);
  fireEvent.click(screen.getByRole('button', { name: '清除全部筛选' }));
  expect(props.onSearchChange).toHaveBeenCalledWith('');
  expect(props.onCatFilterChange).toHaveBeenCalledWith('ALL');
  expect(props.onLcFilterChange).toHaveBeenCalledWith('ALL');
  rerender(<VaultFilesTable {...props} filteredFiles={[file]} />);
  expect(screen.queryByText('清除全部筛选')).toBeNull();
  const fileEl = await screen.findByText(file.fileName);
  const grid = fileEl.closest('[data-plm-table="vault-files"]')!;
  expect(grid.textContent).not.toContain(file.sha256.slice(0, 12));
  fireEvent.click(fileEl);
  expect(props.onOpenPreviewDrawer).toHaveBeenCalledWith(file);
  fireEvent.keyDown(screen.getByRole('button', { name: '显示' }), { key: 'Enter' });
  const columns = await screen.findByRole('menu');
  expect(columns.textContent).toContain('文件大小');
  expect(columns.textContent).not.toContain('SHA-256');
  rerender(<PlmVaultPreviewDrawer file={file} onDownload={vi.fn()} />);
  expect(screen.getByText(file.sha256)).toBeTruthy();
});

function verifyAndCloseSheet(text: string) {
  const sheet = screen.getByRole('dialog');
  expect(sheet.getAttribute('data-slot')).toBe('detail-drawer');
  expect(sheet.textContent).toContain(text);
  expect(within(sheet).queryByRole('dialog')).toBeNull();
  const chrome = sheet.querySelector<HTMLElement>('[data-slot="detail-drawer-chrome"]');
  expect(chrome).toBeTruthy();
  const close = within(chrome!).getByRole('button', { name: '关闭' });
  expect(close.querySelector('svg')).toBeTruthy();
  fireEvent.click(close);
  expect(screen.queryByRole('dialog')).toBeNull();
}

const audit = { id: 1, created_at: '2026-01-01', updated_at: '2026-01-02', created_by_name: '研发', lock_version: 1 };
const filters = { loading: false, busy: false, searchQ: '', onSearchChange: vi.fn(), statusFilter: 'ALL' as const, onStatusChange: vi.fn() };

it('hides empty pilot baselines, opens notes on row click and restores populated columns', async () => {
  const props: PilotBatchTabProps = {
    ...filters, trend: null, phaseFilter: 'ALL', onPhaseChange: vi.fn(), onCreateBatch: vi.fn(),
    includeVoided: false, voidedCount: 0, onIncludeVoided: vi.fn(),
    runApi: { getPilotFieldPolicy: vi.fn().mockResolvedValue({ effective: null }), voidPilotBatch: vi.fn(),
      listPilotIssues: vi.fn().mockResolvedValue({ rows: [] }), createPilotIssue: vi.fn(), listPilotRuns: vi.fn().mockResolvedValue({ rows: [] }), upsertPilotRun: vi.fn(), deletePilotRun: vi.fn() },
    onRefreshRuns: vi.fn(),
    summary: { totalPlanned: 5, totalBuilt: 5, totalPassed: 4, avgFirstPassYield: 80, passedBatchCount: 0, holdBatchCount: 0 },
    rows: [{ ...audit, batch_code: 'EVT-1', product_sap_code: 'LAB-1', project_id: 2, project_name: null, phase: 'EVT',
      planned_qty: 5, built_qty: 5, passed_qty: 4, first_pass_yield: 80, status: 'testing',
      run_count: 0, remaining_qty: 0,
      hw_rev: '', fw_version: '', image_version: '', mech_rev: '', production_order_code: '',
      owner_name: '试制', summary_notes: '复测温漂' }],
  };
  const { rerender } = render(<PilotBatchTab {...props} />);
  const sapEl = await screen.findByText('LAB-1');
  expect(screen.queryByText('软硬件基线')).toBeNull();
  fireEvent.click(sapEl);
  await screen.findByRole('dialog');
  verifyAndCloseSheet('复测温漂');
  rerender(<PilotBatchTab key="populated" {...props} rows={[{ ...props.rows[0], hw_rev: 'A2' }]} />);
  expect(await screen.findByText('软硬件基线')).toBeTruthy();
  expect(await screen.findByText('HW: A2')).toBeTruthy();
});

it('keeps RMA conversion independent from row preview and shows links once assigned', async () => {
  const props: RmaFeedbackTabProps = {
    ...filters, severityFilter: 'ALL', onSeverityChange: vi.fn(), onCreateRma: vi.fn(), onConvertToIssue: vi.fn(), onLinkEcr: vi.fn(),
    countsByStatus: { open: 1, analyzing: 0, action_assigned: 0, verified: 0, closed: 0 },
    countsBySeverity: { minor: 0, major: 1, critical: 0, safety: 0 },
    rows: [{ ...audit, rma_code: 'RMA-1', product_sap_code: 'LAB-1', product_model: '样机',
      serial_no: 'SN-A1', batch_code: '', failure_symptom: '增益漂移', root_cause_category: 'hardware',
      severity: 'major', status: 'open', linked_issue_id: null, linked_ecr_id: null, reported_at: audit.created_at, owner_name: '质量' }],
  };
  const { rerender } = render(<RmaFeedbackTab {...props} />);
  const convertBtn = await screen.findByText('一键转研发问题');
  expect(screen.queryByText('研发闭环关联')).toBeNull();
  fireEvent.click(convertBtn);
  expect(props.onConvertToIssue).toHaveBeenCalledWith(props.rows[0]);
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(await screen.findByText('增益漂移'));
  await screen.findByRole('dialog');
  verifyAndCloseSheet('SN-A1');
  rerender(<RmaFeedbackTab key="linked" {...props} rows={[{ ...props.rows[0], linked_issue_id: 9 }]} />);
  expect(await screen.findByText('已转研发问题 #9')).toBeTruthy();
});

it('keeps firmware actions separate and reveals publication data only when present', async () => {
  const props: FirmwareArchiveTableProps = {
    loading: false, copiedHash: null, onCopySha256: vi.fn(), onEdit: vi.fn(), onTransition: vi.fn(),
    firmwares: [{ ...audit, firmware_code: 'FW-1', version: 'v1', target_mcu: 'M4', firmware_kind: 'mcu',
      file_name: 'sample.bin', file_size_bytes: 256, sha256: 'a'.repeat(64), vault_file_id: null,
      lifecycle_state: 'draft', release_notes: '修复采样偏差', released_at: null, released_by_name: null }],
  };
  const { rerender } = render(<FirmwareArchiveTable {...props} />);
  const copyBtn = await screen.findByTestId('copy-sha256-1');
  expect(screen.queryByText('发布信息')).toBeNull();
  fireEvent.click(copyBtn);
  expect(props.onCopySha256).toHaveBeenCalledWith(props.firmwares[0].sha256);
  fireEvent.click(screen.getByText('编辑'));
  expect(props.onEdit).toHaveBeenCalledWith(props.firmwares[0]);
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByText('sample.bin'));
  await screen.findByRole('dialog');
  verifyAndCloseSheet('修复采样偏差');
  rerender(<FirmwareArchiveTable key="released" {...props} firmwares={[{ ...props.firmwares[0], lifecycle_state: 'released', released_at: audit.updated_at }]} />);
  expect(await screen.findByText('发布信息')).toBeTruthy();
});

function isBorderlessCloseButton(close: HTMLElement) {
  return (
    close.dataset.variant === 'ghost' ||
    close.dataset.slot === 'dialog-close' ||
    close.classList.contains('sw-dialog-close') ||
    close.classList.contains('sw-modal-close')
  );
}

const modal = { submitting: false, error: null, onSubmit: vi.fn() };
it.each([
  ['整机成本', <BomTargetEditModal {...modal} productSapCode="LAB-1" initialTargetCost={null} onClose={vi.fn()} />],
  ['物料成本', <PartCostEditModal {...modal} part={{ sap_code: 'LAB-1', name: '样件', target_unit_cost_cny: null } as BomRollupPartItem} onClose={vi.fn()} />],
  ['产能', <CapacityBudgetModal open initialDeptCode="hardware" initialYearMonth="2026-01" onSubmit={vi.fn()} onClose={vi.fn()} />],
  ['技术评估', <TechTrlModal open editing={null} error={null} submitting={false} onSubmitCreate={vi.fn()} onSubmitUpdate={vi.fn()} onClose={vi.fn()} />],
  ['图片', <PartImageUploadModal part={{ sap: 'LAB-1' } as PlmPart} batch={false} onChanged={vi.fn()} onClose={vi.fn()} />],
] as const)('uses an accessible ghost close icon for %s', (_, element) => {
  render(element);
  const close = screen.getByRole('button', { name: '关闭' });
  expect(isBorderlessCloseButton(close)).toBe(true);
  expect(close.textContent).toBe('');
  expect(close.querySelector('svg.lucide-x')).toBeTruthy();
  fireEvent.click(close);
  expect(element.props.onClose).toHaveBeenCalledTimes(1);
});
