// @vitest-environment jsdom
import React, { useState } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectsListPanel, useProjectColumns } from '../src/client/components/ProjectsListPanel';
import { PROJECT_STAGES, type ProjectRow } from '../src/client/components/projectModel';
import { CertsAvlTab } from '../src/client/plm/quality/CertsAvlTab';
import { InsightRecommendationsPanel } from '../src/client/insight-actions/InsightRecommendationsPanel';
import { formatFileSize } from '../src/client/ui/formatFileSize';
import { DataTable } from '../src/client/ui/timesheetControls';
import { TaskWbsTable } from '../src/client/ipd-ops/TaskWbsTable';
import { columnWidth, useLedger } from '../src/client/admin-config/runtime';
import { defaults } from '../src/server/admin-config/runtime';
import { WithWorkbenchRole } from './fixtures/workbench-access';
import type { PlmComplianceCert } from '../src/shared/plm/index';

afterEach(() => {
  cleanup();
  localStorage.removeItem('rd:ledger:7:tasks');
  vi.restoreAllMocks();
});

function makeProjectRow(overrides: Partial<ProjectRow> = {}): ProjectRow {
  const groupsByKey: ProjectRow['groupsByKey'] = new Map();
  groupsByKey.set('charter', {
    key: 'charter',
    stage: '立项',
    start: undefined,
    end: undefined,
    children: [{ k: 'n1', n: '立项评审', s: 'finished' } as any],
    gates: [{ k: 'n1', n: '立项评审', s: 'finished' } as any],
    summary: { key: 'charter', stage: '立项', status: 'passed', label: '已完成', tone: 'ok', done: 1, total: 1 },
  });
  return {
    project: { id: 'P-001', n: '声学参考平台 V2', ln: '无线耳机', st: '进行中', lv: '部门级' } as any,
    category: '维护中',
    stage: '开发EVT',
    stageKey: 'develop',
    owner: '张工',
    start: undefined,
    end: '2026-12-30',
    delay: 5,
    risk: '正常',
    nodes: [{ k: 'n1', n: '立项评审', s: 'finished' }] as any,
    groups: [...groupsByKey.values()],
    groupsByKey,
    ...overrides,
  };
}

function ProjectsHarness({ rows }: { rows: ProjectRow[] }) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const { columns } = useProjectColumns(rows, vi.fn(), {}, vi.fn());
  return (
    <ProjectsListPanel
      rows={rows}
      filtered={rows}
      columns={columns}
      selected={selected}
      setSelected={setSelected}
    />
  );
}

describe('table geometry, alignment and row-density guardrails', () => {
  it('formats file sizes consistently with shared formatFileSize(bytes)', () => {
    expect(formatFileSize(0)).toBe('0 B');
    expect(formatFileSize(null)).toBe('0 B');
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(1536)).toBe('1.5 KB');
    expect(formatFileSize(9435751)).toBe('9.0 MB');
    expect(formatFileSize(2 * 1024 * 1024 * 1024)).toBe('2.0 GB');
  });

  it('centers all 7 project stage columns (headers, StatusPill, and empty dash) and spaces date/delay', () => {
    const row = makeProjectRow();
    const { container } = render(<ProjectsHarness rows={[row]} />);

    const stageHeaders = container.querySelectorAll('thead th .rd-align-center[data-stage-header]');
    expect(stageHeaders.length).toBe(PROJECT_STAGES.length);
    expect(PROJECT_STAGES.length).toBe(7);

    const activePill = container.querySelector('tbody td > .rd-review');
    expect(activePill).not.toBeNull();
    expect(activePill?.parentElement?.tagName).toBe('TD');

    const emptyDashes = container.querySelectorAll('tbody td > .rd-review-empty');
    expect(emptyDashes.length).toBe(6);

    const dateInline = container.querySelector('tbody td .rd-cell-inline.rd-col-nowrap');
    expect(dateInline?.textContent).toContain('2026-12-30');
    expect(dateInline?.textContent).toContain('延期 5 天');
  });

  it('renders CertsAvlTab with compact single-line attachment link + formatted MB, clamped left-aligned title, and nowrap dates', async () => {
    const longFileName =
      '2026-Synthetic-Audio-Compliance-Test-Report-Full-Edition-Rev03-Final-Signed.pdf';
    const cert: PlmComplianceCert = {
      id: 'cert-1',
      certNo: 'CERT-2026-001',
      reportName: '合成声学测试模组整机电磁兼容与安规综合认证报告（2026 年度修订版）',
      certType: 'CE',
      reportSubtype: 'EMC + LVD',
      objectCategory: '整机',
      productName: 'Demo-Speaker-A1',
      material: '100-0001-01',
      supplierOrClient: '示例声学实验室',
      authority: 'TÜV',
      issuedAt: '2026-01-15',
      expiresAt: '2026-12-25',
      daysRemaining: 30,
      safetyCritical: true,
      externalUrl: 'https://example.com/reports/cert-1.pdf',
      attachments: [
        {
          name: longFileName,
          url: 'https://example.com/reports/cert-1.pdf',
          mimeType: 'application/pdf',
          size: 9435751,
        },
      ],
    } as any;

    const { container } = render(
      <CertsAvlTab
        filteredCerts={[
          cert,
          { ...cert, id: 2, certNo: 'CERT-2026-002', externalUrl: 'https://example.com/reports/original.pdf' },
        ]}
        filteredAvl={[]}
        certStatusFilter="ALL"
        certStats={{ expiringSoonCount: 1, expiredCount: 0 }}
        certAlertTotal={1}
        busyKey={null}
        avlGovernancePrompt={null}
        avlEcnNo=""
        avlOverrideReason=""
        onCertStatusFilterChange={vi.fn()}
        onOpenCertDrawer={vi.fn()}
        onOpenAvlDrawer={vi.fn()}
        onAvlEcnNoChange={vi.fn()}
        onAvlOverrideReasonChange={vi.fn()}
        onApproveAvl={vi.fn()}
        onCancelAvlPrompt={vi.fn()}
      />,
    );

    await vi.waitFor(
      () => {
        const certsTable = container.querySelector('[data-plm-table="certs"]')!;
        const firstTitle = certsTable.querySelector('[data-plm-cert-row="CERT-2026-001"]');
        expect(firstTitle?.className).toContain('rd-cell-clamp-2');

        const dateCell = certsTable.querySelector('[col-id="expiresAt"] .rd-col-nowrap');
        expect(dateCell?.textContent).toContain('2026-12-25');

        const alertInline = certsTable.querySelector('[col-id="expiryBadge"] .rd-cell-inline');
        expect(alertInline?.textContent).toContain('安规关键件');

        const resourceCells = certsTable.querySelectorAll('[role="gridcell"][col-id="resources"]');
        expect(resourceCells.length).toBeGreaterThanOrEqual(2);
        const resourceCell = resourceCells[0]!;
        expect(resourceCell.querySelector('.rd-col-nowrap')).toBeTruthy();
        expect(resourceCell.textContent).toContain('查看原报告');
        expect(resourceCell.textContent).toContain('9.0 MB');
        expect(resourceCell.textContent).not.toContain('9435751 B');
        expect(resourceCell.textContent).not.toContain(longFileName);
        expect(resourceCell.querySelector('[title]')?.getAttribute('title')).toBe(longFileName);

        const externalCell = resourceCells[1]!;
        const externalLink = externalCell.querySelector('a')!;
        expect(externalLink.href).toBe('https://example.com/reports/original.pdf');
        expect(externalLink.title).toBe(cert.reportName);
        expect(externalCell.textContent).not.toContain('9.0 MB');
      },
      { timeout: 5000 },
    );
  });

  it('prevents right-edge clipping on InsightsView refresh/action buttons and panel shell', () => {
    const api = {
      listRecs: vi.fn(async () => ({
        rows: [],
        total: 0,
        page: 1,
        pageSize: 50,
        countsByType: { new_charter: 0, product_upgrade: 0, tech_preresearch: 0, tender_compliance: 0 },
        countsByStatus: { open: 0, adopted: 0, snoozed: 0, dismissed: 0 },
      })),
      getStats: vi.fn(),
      getSyncStatus: vi.fn(async () => ({
        configured: false,
        mode: 'local_signals_only' as const,
        endpoint_host: null,
        allowed_sections: [],
        watermarks: [],
        message: 'ok',
      })),
      generateRecs: vi.fn(),
      adoptConvert: vi.fn(),
      snoozeRec: vi.fn(),
      dismissRec: vi.fn(),
      reopenRec: vi.fn(),
    };
    const { container } = render(<InsightRecommendationsPanel api={api} />);
    const shell = container.querySelector<HTMLElement>('[data-testid="insight-recommendations-panel"]')!;
    const scanBtn = container.querySelector<HTMLButtonElement>('[data-testid="btn-generate-recs"]')!;
    expect(shell.style.minWidth).toBe('0');
    expect(scanBtn.style.whiteSpace).toBe('nowrap');
    expect(scanBtn.style.flexShrink).toBe('0');
    expect(scanBtn.className).toContain('whitespace-nowrap');
  });

  it('syncs data-align onto DataTable headers to match numeric/centered cells', () => {
    const { container } = render(
      <DataTable
        caption="测试台账"
        data={[{ id: '1', name: 'A', hours: 8 }]}
        getRowId={(r) => r.id}
        loading={false}
        pageSize={10}
        searchMode="local"
        filterMode="local"
        searchPlaceholder="搜索"
        emptyTitle="空"
        columns={[
          { id: 'name', header: '名称', accessor: (r) => r.name },
          { id: 'hours', header: '工时', align: 'right', sortable: true, accessor: (r) => r.hours },
        ]}
      />,
    );
    const alignedHeader = container.querySelector('thead th [data-align="right"]');
    expect(alignedHeader?.textContent).toBe('工时');
    const alignedCell = container.querySelector('tbody td [data-align="right"]');
    expect(alignedCell?.textContent).toBe('8');
  });

  it('enforces global select.css table header nowrap, link button alignment, preserves quiet StatusPill padding and ghost button compensation', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/client/styles/select.css'), 'utf8');
    expect(css).toMatch(/\.sw-rd-root\s+table\s+th\s*\{\s*white-space:\s*nowrap;/);
    expect(css).toContain('.sw-rd-root th:has([data-col-width="compact"]) { min-width: 76px; }');
    expect(css).toContain('.sw-rd-root th:has([data-col-width="standard"]) { min-width: 120px; }');
    expect(css).toContain('.sw-rd-root th:has([data-col-width="wide"]) { min-width: 200px; }');
    expect(css).toMatch(/\.sw-rd-root\s+table\.ipd-matrix\s+th\s*\{\s*white-space:\s*normal;/);
    expect(css).not.toMatch(/\.sw-rd-root\s+td\s+span\.sw-status-pill\[data-tone="quiet"\]:not\(\.rd-review\)/);
    expect(css).toMatch(/\.sw-rd-root\s+td\s+\[data-slot="button"\]\[data-variant="link"\]/);
    expect(css).toMatch(/margin-inline-start:\s*-\.75rem/);
    expect(css).toMatch(/\.sw-rd-root\s+td:has\(>\s*\.rd-review\)/);
    expect(css).toMatch(/\.sw-rd-root\s+td:has\(>\s*\.rd-review-empty\)/);
    expect(css).toContain('.rd-col-nowrap');
    expect(css).toContain('.rd-cell-clamp-2');
    expect(css).toContain('.rd-cell-inline');
    expect(css).toContain('.rd-align-center');
    expect(css).toContain('.rd-align-right');
    expect(css).toMatch(/\.sw-rd-root\s+\.ops-main\s*>\s*\.sw-page-shell\s*\{[^}]*padding:\s*0;[^}]*gap:\s*0;/s);
    expect(css).not.toContain('min-width: 64rem');
    expect(css).toContain('th[data-col="title"]');
    expect(css).toContain('> .rd-inline-actions > [data-slot="button"][data-variant="ghost"]:first-child');
    expect(css).toMatch(/\.sw-rd-root\s+th\s*>\s*\[data-slot="button"\]\[data-variant="ghost"\]\s*\{[^}]*width:\s*auto;[^}]*gap:\s*4px;/s);
    expect(css).toMatch(/th\[align="right"\][^}]*justify-content:\s*flex-end;[^}]*margin-inline-start:\s*auto;[^}]*text-align:\s*right;/s);
    expect(css).toMatch(/\.sw-rd-root\s+\.rd-pill-noshrink[^}]*flex-shrink:\s*0;[^}]*white-space:\s*nowrap;/s);
    expect(css).not.toMatch(/\.sw-rd-root\s+\.sw-page-header\s+h1\s*\{/);

    const projectDetailCss = readFileSync(resolve(process.cwd(), 'src/client/styles/project-detail.css'), 'utf8');
    expect(projectDetailCss).toContain('@container (max-width: 720px)');
    expect(projectDetailCss).toContain('@container (max-width: 680px)');

    const productHubCss = readFileSync(resolve(process.cwd(), 'src/client/product-hub/product-hub.css'), 'utf8');
    expect(productHubCss).toContain('@container (max-width: 720px)');
    expect(productHubCss).toContain('@container (max-width: 680px)');
  });

  it('applies configured columnWidth minWidth onto TaskWbsTable th[data-col="title"]', () => {
    const layout = defaults().tasks;
    for (const col of layout.columns) {
      if (col.key === 'title') col.width = 'wide';
      else if (col.key === 'priority') col.width = 'compact';
    }
    localStorage.setItem('rd:ledger:7:tasks', JSON.stringify(layout));

    function TaskWbsHarness() {
      const ledger = useLedger('tasks');
      return (
        <TaskWbsTable
          ledger={ledger}
          loading={false}
          visibleRows={[]}
          collapsedIds={new Set()}
          selectedIds={new Set()}
          onToggleExpand={vi.fn()}
          onToggleSelect={vi.fn()}
          onToggleSelectAll={vi.fn()}
          onAddSubtask={vi.fn()}
          onEditTask={vi.fn()}
        />
      );
    }

    const { container } = render(<WithWorkbenchRole><TaskWbsHarness /></WithWorkbenchRole>);
    const titleTh = container.querySelector<HTMLTableCellElement>('thead th[data-col="title"]');
    expect(titleTh?.style.minWidth).toBe(`${columnWidth('wide')}px`);
    const priorityTh = container.querySelector<HTMLTableCellElement>('thead th[data-col="priority"]');
    expect(priorityTh?.style.minWidth).toBe(`${columnWidth('compact')}px`);
    const hoursTh = container.querySelector<HTMLTableCellElement>('thead th[data-col="hours"]');
    expect(hoursTh?.style.minWidth).toBe('');
  });
});
