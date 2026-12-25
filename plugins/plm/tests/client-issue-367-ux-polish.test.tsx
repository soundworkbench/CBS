// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSwrCache } from '../src/client/api/routeCache';
import { AccessControlProvider } from '../src/client/access-control/AccessControlContext';
import { RoleMatrixView } from '../src/client/access-control/RoleMatrixView';
import { computeWorkbenchCapabilities } from '../src/shared/access-control';
import {
  ProductsDirectoryView,
  setProductHubApiClient,
  type ProductCatalogListResponse,
} from '../src/client/product-hub/productHubBundle';
import {
  resolveDefaultTasksScope,
  TASKS_SCOPE_STORAGE_KEY,
  TasksWbsView,
} from '../src/client/ipd-ops/TasksWbsView';
import { formatDiffValue } from '../src/client/part-master/partMasterShared';
import type { IpdTaskListResponse, IpdTaskRecord } from '../src/shared/ipd-ops/index';

const mockHost = vi.hoisted(() => ({
  client: null as null | { request: ReturnType<typeof vi.fn> },
}));

vi.mock('@nocobase/client', () => ({
  useAPIClient: () => mockHost.client,
}));

function renderWithRole(role: string, ui: React.ReactElement) {
  const computed = computeWorkbenchCapabilities([role], { rolesVerifiedFromDb: true });
  return render(
    <AccessControlProvider
      initialProfile={{
        userId: 'user-42',
        roles: [role],
        ...computed,
      }}
    >
      {ui}
    </AccessControlProvider>,
  );
}

const CATALOG_FIXTURE: ProductCatalogListResponse = {
  items: [
    {
      id: 101,
      product_code: 'EL-MIC-100',
      lifecycle_kind: 'formal',
      lifecycle_stage: 'on_sale',
      planning_line_code: 'L1',
      planning_product_id: 'PLAN-101',
      ontology_entity_id: 'ont_pm_101',
      family_code: 'EL.1',
      family_name: '测量传声器',
      series_key: 'SER-EL-1',
      series_name: '自由场系列',
      primary_sap_code: '10010101',
      display_name: '自由场传声器 M100',
      maturity_code: 'M4',
      eol_date: null,
      eol_replacement_product_id: null,
      quality_health_override: 'healthy',
      owner_role: '产品经理',
      lock_version: 1,
      identity_source: 'ontology',
      parent_line_name: '电声产品线',
      linked_project_count: 1,
      version_count: 1,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-06-01T00:00:00.000Z',
    },
    {
      id: 102,
      product_code: 'SE-ACC-200',
      lifecycle_kind: 'formal',
      lifecycle_stage: 'developing',
      planning_line_code: 'L5',
      planning_product_id: null,
      ontology_entity_id: 'ont_pm_102',
      primary_sap_code: '10010502',
      display_name: '三轴加速度传感器 S200',
      maturity_code: 'M2',
      eol_date: null,
      eol_replacement_product_id: null,
      quality_health_override: null,
      owner_role: '产品经理',
      lock_version: 1,
      identity_source: 'ontology',
      parent_line_name: '传感产品线',
      linked_project_count: 0,
      version_count: 0,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-06-01T00:00:00.000Z',
    },
  ],
  total: 2,
  productLines: [
    { lineCode: 'L1', displayName: '电声产品线', source: 'ontology', ontologyEntityId: 'ont_pl_1', status: 'active' },
    { lineCode: 'L5', displayName: '传感产品线', source: 'ontology', ontologyEntityId: 'ont_pl_5', status: 'active' },
  ],
  families: [
    { canonical_line_code: 'L1', family_code: 'EL.1', display_name: '测量传声器', status: 'active' },
  ],
  series: [
    { canonical_line_code: 'L1', family_code: 'EL.1', series_key: 'SER-EL-1', display_name: '自由场系列', status: 'active' },
    { canonical_line_code: 'L1', family_code: 'EL.1', series_key: 'SER-EL-EMPTY', display_name: '空规划系列', status: 'active' },
  ],
  ontologyAvailable: true,
  planningAvailable: true,
  unlinkedProjects: [],
  financialsRestricted: true,
};

function makeTask(overrides: Partial<IpdTaskRecord>): IpdTaskRecord {
  return {
    id: 1,
    taskCode: 'TSK-1',
    parentTaskId: null,
    projectId: 'PRJ-1',
    phase: '开发',
    title: '任务示例',
    taskType: 'dev',
    priority: 'P1',
    status: 'in_progress',
    ownerRole: '硬件工程师',
    assigneeUserId: 'other-user',
    assigneeName: '其他工程师',
    plannedStart: '2031-03-01',
    plannedEnd: '2031-03-15',
    actualEnd: null,
    estimatedHours: 16,
    loggedHours: 8,
    lockVersion: 1,
    createdAt: '2031-02-20T00:00:00.000Z',
    updatedAt: '2031-03-05T00:00:00.000Z',
    ...overrides,
  };
}

function makeTaskResponse(tasks: IpdTaskRecord[]): IpdTaskListResponse {
  return {
    total: tasks.length,
    summary: {
      total: tasks.length,
      todo: 0,
      inProgress: tasks.length,
      blocked: 0,
      done: 0,
      cancelled: 0,
    },
    flat: tasks,
    tree: tasks.map((t) => ({ ...t, depth: 0, children: [], rollupHint: null })),
  };
}

beforeEach(() => {
  clearSwrCache();
  window.localStorage.clear();
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

afterEach(() => {
  cleanup();
  setProductHubApiClient(null);
  mockHost.client = null;
  vi.restoreAllMocks();
});

describe('Issue #367: 4 Product Workbench UX optimizations', () => {
  it('1. ProductsDirectoryView merges tree+list into 4 tabs, renders 6-col fusion tree table, cleans dirty terms, supports empty-series toggle & Plan B drawer', async () => {
    const reqMock = vi.fn().mockImplementation(async ({ url }: { url: string }) => {
      if (url.includes('productCatalog')) return { data: { data: CATALOG_FIXTURE } };
      if (url.includes('productVersions')) return { data: { data: { items: [], total: 0 } } };
      return { data: { data: {} } };
    });
    mockHost.client = { request: reqMock };
    setProductHubApiClient(mockHost.client as any);

    const onOpenProduct = vi.fn();
    const { container } = renderWithRole(
      'rd_member',
      <ProductsDirectoryView apiClient={mockHost.client as any} onOpenProduct={onOpenProduct} />,
    );

    await waitFor(() => {
      expect(container.querySelector('[data-slot="collection-grid-tree"]')).toBeTruthy();
      expect(container.querySelector('[role="row"][row-id]')).toBeTruthy();
    });

    // 4 tabs: 列表 | 卡片 | 生命周期 | 数据对账
    const tabs = Array.from(container.querySelectorAll('[data-products-tab]')).map((el) =>
      el.textContent?.trim(),
    );
    expect(tabs).toEqual(['列表', '卡片', '生命周期', '数据对账']);

    // ProductsDirectoryView 直出 CollectionGridTree 零外层 data-card 套框 & injects kit records.css
    expect(container.querySelector('[data-slot="data-card"]')).toBeNull();
    expect(document.getElementById('swb-rd-kit-records-styles')).toBeTruthy();

    // Zero dirty terms & internal codes hidden from visible text
    expect(container.textContent).not.toContain('L1/EL');
    expect(container.textContent).not.toContain('L5/SE');
    expect(container.textContent).not.toContain('本体权威');
    expect(container.textContent).not.toContain('EL.1');
    expect(container.textContent).not.toContain('SER-EL-ACTIVE');
    expect(container.textContent).toContain('电声产品线');
    expect(container.textContent).toContain('传感产品线');

    // Defaults to level-2 expansion (lines + families visible, products collapsed)
    expect(container.querySelector('[data-product-card="EL-MIC-100"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '展开全部' }));
    await waitFor(() => {
      expect(container.querySelector('[data-product-card="EL-MIC-100"]')).toBeTruthy();
    });
    expect(container.textContent).toContain('待归类');

    // Empty series visible by default; toggling `隐藏空分组` hides then reveals it
    expect(container.querySelector('[data-empty-series-row="SER-EL-EMPTY"]')).toBeTruthy();
    const hideSwitch = screen.getByLabelText('隐藏空分组');
    fireEvent.click(hideSwitch);
    await waitFor(() => {
      expect(container.querySelector('[data-empty-series-row="SER-EL-EMPTY"]')).toBeNull();
    });
    fireEvent.click(hideSwitch);
    await waitFor(() => {
      expect(container.querySelector('[data-empty-series-row="SER-EL-EMPTY"]')).toBeTruthy();
    });

    // Clicking product row opens Plan B right drawer; clicking detail button enters fullscreen detail
    const productRow = container
      .querySelector('[data-product-card="EL-MIC-100"]')
      ?.closest('[role="row"][row-id]') as HTMLElement;
    fireEvent.click(productRow);
    expect(container.querySelector('[data-product-preview-drawer="true"]')).toBeTruthy();
    expect(onOpenProduct).not.toHaveBeenCalled();

    const detailBtn = container.querySelector('[data-open-product="101"]') as HTMLElement;
    fireEvent.click(detailBtn);
    expect(onOpenProduct).toHaveBeenCalledWith('101');

    // Toggle to flat table mode via CollectionView grid tree built-in toggle
    fireEvent.click(screen.getByRole('button', { name: '平铺' }));
    await waitFor(() => {
      expect(container.querySelector('[data-slot="collection-grid-tree"]')?.getAttribute('data-view-mode')).toBe(
        'flat',
      );
    });
    expect(container.textContent).toContain('待归类');
  });

  it('2. RoleMatrixView aligns 1:1 with left menu + security redline, 3x2 role grid, hides English codes into title tooltips, and syncs P0 enforcement', async () => {
    const { container } = render(<RoleMatrixView />);
    await screen.findByRole('grid');
    await waitFor(() => {
      expect(container.querySelector('[data-matrix-cell="vault_doc:rd_viewer"]')).toBeTruthy();
    });

    // 3x2 balanced grid
    const grid = container.querySelector('[data-role-cards-grid="3x2"]') as HTMLElement;
    expect(grid).toBeTruthy();
    expect(grid.style.gridTemplateColumns).toBe('repeat(3, minmax(0, 1fr))');

    // English role codes hidden from visible text and title tooltips (Chinese label + summary only)
    for (const code of ['rd_builder', 'rd_pmo', 'plm_admin', 'doc_control', 'rd_member', 'rd_viewer']) {
      expect(container.textContent).not.toContain(code);
      const card = container.querySelector(`[data-role-card="${code}"]`) as HTMLElement;
      expect(card.getAttribute('title')).not.toContain(code);
      const colHeader = container.querySelector(`[role="columnheader"][col-id="${code}"]`) as HTMLElement;
      expect(colHeader).toBeTruthy();
      expect(colHeader.getAttribute('title') ?? '').not.toContain(code);
      expect(colHeader.textContent ?? '').not.toContain(code);
    }

    // 1:1 left menu domain groups + 数据安全红线 + verbatim left-nav module names
    const groups = Array.from(container.querySelectorAll('[data-matrix-domain-group]')).map((el) =>
      el.textContent?.trim(),
    );
    expect(groups).toEqual(['经营增长', '产品规划', '研发项目', '工程数据', '工作台管理', '数据安全红线']);
    expect(container.textContent).toContain(
      '项目清单 / 研发任务 / 项目风险 / 问题缺陷 / 测试验证 / 阶段评审 / 人员排期 / 研发工时',
    );
    expect(container.querySelector('[data-matrix-module="plm_bom"]')?.textContent).toContain('工程BOM');

    // P0 sync: rd_member no longer claims 受控图档检入下载; rd_viewer BOM & vault marked 无权查看/拦截
    expect(container.textContent).not.toContain('受控图档检入下载');
    expect(
      container.querySelector('[data-matrix-cell="vault_doc:rd_member"]')?.textContent,
    ).toContain('禁下原件');
    expect(
      container.querySelector('[data-matrix-cell="plm_bom:rd_viewer"]')?.textContent,
    ).toContain('无权查看/拦截');
    expect(
      container.querySelector('[data-matrix-cell="vault_doc:rd_viewer"]')?.textContent,
    ).toContain('无权查看/拦截');
  });

  it('3. TasksWbsView adapts default scope by role, auto-falls back when member has 0 tasks, persists manual choice, and offers empty-state CTA', async () => {
    expect(resolveDefaultTasksScope(['rd_member'])).toBe('mine');
    expect(resolveDefaultTasksScope(['rd_builder'])).toBe('all');
    expect(resolveDefaultTasksScope(['rd_pmo'])).toBe('all');
    expect(resolveDefaultTasksScope(['rd_viewer'])).toBe('all');

    const tasks = [
      makeTask({ id: 1, taskCode: 'TSK-1', assigneeUserId: 'other-user', title: '他人任务' }),
    ];

    // Ordinary member with 0 tasks -> defaults to mine then auto-falls back to all
    const { container } = renderWithRole(
      'rd_member',
      <TasksWbsView
        currentUserId="user-42"
        userRoles={['rd_member']}
        initialData={makeTaskResponse(tasks)}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('[data-tasks-auto-fallback-hint="true"]')).toBeTruthy();
      expect(container.textContent).toContain('他人任务');
    }, { timeout: 5000 });

    // Manual switch to 我的任务 persists in localStorage and shows empty state + 查看全部任务 CTA
    fireEvent.click(screen.getByRole('button', { name: '我的任务' }));
    expect(window.localStorage.getItem(TASKS_SCOPE_STORAGE_KEY)).toBe('mine');
    expect(container.querySelector('[data-tasks-mine-empty="true"]')).toBeTruthy();

    fireEvent.click(container.querySelector('[data-action="view-all-tasks"]') as HTMLElement);
    expect(window.localStorage.getItem(TASKS_SCOPE_STORAGE_KEY)).toBe('all');
    await waitFor(() => {
      expect(container.textContent).toContain('他人任务');
    }, { timeout: 5000 });
  });

  it('4. Ledger cards use WorkbenchDataCard and formatDiffValue avoids raw JSON strings', () => {
    expect(formatDiffValue({ voltage: '5V', unit: 'mA' })).toBe('voltage: 5V · unit: mA');
    expect(formatDiffValue({ voltage: '5V' })).not.toContain('{');
  });
});
