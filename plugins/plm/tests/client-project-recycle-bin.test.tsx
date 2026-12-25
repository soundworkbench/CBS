// @vitest-environment jsdom
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessControlProvider } from '../src/client/access-control/AccessControlContext';
import {
  DEFAULT_PROJECTS_LIST_FILTERS,
  ProjectsView,
  type ProjectsListFilterState,
} from '../src/client/components/ProjectsView';
import { ProjectEditDrawer } from '../src/client/components/ProjectEditDrawer';
import { setIpdApiClient } from '../src/client/ipd/ipdEngineApi';
import {
  DEFAULT_READONLY_CAPABILITIES,
  type AccessProfileMeResponse,
} from '../src/shared/access-control/types';
import type { RdProject } from '../src/shared/types';

function makeProject(overrides: Partial<RdProject> & { id: string; n: string }): RdProject {
  return {
    tpl: '产品开发流程',
    st: '开发',
    fin: 0,
    ln: '声学产品线',
    lv: '部门级',
    rt: 40,
    up: '2031-02-10',
    tst: 0,
    hasWf: 0,
    ws: null,
    rel: '2031-06-01',
    od: 0,
    source: 'native',
    lockVersion: 1,
    ...overrides,
  };
}

function makeProfile(role: 'rd_pmo' | 'rd_member', canDeleteProject: boolean): AccessProfileMeResponse {
  return {
    userId: role === 'rd_pmo' ? '7' : '12',
    displayName: role === 'rd_pmo' ? '示例PMO' : '示例成员',
    roles: [role],
    standardRoles: [role],
    primaryRole: role,
    primaryRoleLabel: role === 'rd_pmo' ? 'PMO 治理' : '研发成员',
    isAdmin: false,
    capabilities: {
      ...DEFAULT_READONLY_CAPABILITIES,
      canWriteWorkbench: true,
      canDeleteProject,
    },
  };
}

function createMockIpdApi(handlers: Record<string, (req: { method?: string; data?: any; params?: any }) => any>) {
  const calls: Array<{ action: string; method?: string; data?: any; params?: any }> = [];
  const api = {
    request: vi.fn(async (config: { url: string; method?: string; data?: any; params?: any }) => {
      const action = config.url.split(':')[1] ?? config.url;
      calls.push({ action, method: config.method, data: config.data, params: config.params });
      const handler = handlers[action];
      if (!handler) return { data: { data: {} } };
      const result = await handler(config);
      return { data: { data: result } };
    }),
  };
  return { api, calls };
}

function renderProjectsView(options: {
  projects: RdProject[];
  profile: AccessProfileMeResponse;
  onWeeklySaved?: () => void;
  pageSize?: number;
}) {
  function Harness() {
    const [filters, setFilters] = useState<ProjectsListFilterState>({
      ...DEFAULT_PROJECTS_LIST_FILTERS,
    });
    return (
      <AccessControlProvider initialProfile={options.profile} skipInitialFetch>
        <ProjectsView
          projects={options.projects}
          roadmap={[]}
          workflows={{}}
          projTab="list"
          rmLevel="ALL"
          ovTpl="ALL"
          ovShowTest={false}
          pageSize={options.pageSize ?? 50}
          listFilters={filters}
          onListFiltersChange={setFilters}
          onChangeProjTab={vi.fn()}
          onChangeRmLevel={vi.fn()}
          onChangeOvTpl={vi.fn()}
          onChangeOvShowTest={vi.fn()}
          onClickProjectRow={vi.fn()}
          onWeeklySaved={options.onWeeklySaved}
        />
      </AccessControlProvider>
    );
  }
  return render(<Harness />);
}

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView ??= vi.fn();
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  vi.spyOn(window, 'fetch').mockImplementation(async () => Response.json({ data: { items: [] } }));
});

afterEach(() => {
  cleanup();
  setIpdApiClient(null);
  vi.restoreAllMocks();
});

async function selectGridRow(container: HTMLElement, rowId: string) {
  const checkbox = await waitFor(() => {
    const el = container.querySelector<HTMLInputElement>(`[role="row"][row-id="${rowId}"] input[type="checkbox"]`);
    expect(el).toBeTruthy();
    return el!;
  }, { timeout: 5000 });
  fireEvent.click(checkbox);
}

async function selectAllGridRows(container: HTMLElement) {
  const checkbox = await waitFor(() => {
    const el = container.querySelector<HTMLInputElement>(
      '.ag-header-select-all input[type="checkbox"], [role="columnheader"][col-id="ag-Grid-SelectionColumn"] input[type="checkbox"]',
    );
    expect(el).toBeTruthy();
    return el!;
  }, { timeout: 5000 });
  fireEvent.click(checkbox);
}

describe('Project soft-delete & recycle bin UI (Item #1359 Batch 2)', () => {
  it('shows inline delete, batch delete, and recycle bin for rd_pmo with ipd.project_delete, and hides all for rd_member', async () => {
    const { api } = createMockIpdApi({
      ipdProjectRecycleBinList: () => ({ page: 1, pageSize: 1, total: 3, items: [] }),
    });
    setIpdApiClient(api as any);

    const projects = [
      makeProject({ id: 'P-1', n: '音频底座项目', source: 'native', lockVersion: 2 }),
      makeProject({ id: 'P-2', n: '飞书同步项目', source: 'meegle', lockVersion: 5 }),
    ];

    const pmoView = renderProjectsView({ projects, profile: makeProfile('rd_pmo', true) });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /回收站 \(3\)/ })).toBeTruthy();
      expect(pmoView.container.querySelector('[data-delete-project-row="P-1"]')).toBeTruthy();
      expect(pmoView.container.querySelector('[data-delete-project-row="P-2"]')).toBeTruthy();
    }, { timeout: 5000 });

    await selectGridRow(pmoView.container, 'P-1');
    await waitFor(() => {
      expect(pmoView.container.querySelector('[data-batch-delete-projects="true"]')).toBeTruthy();
    });

    cleanup();

    const memberView = renderProjectsView({ projects, profile: makeProfile('rd_member', false) });
    await waitFor(() => {
      expect(memberView.container.querySelector('[data-open-proj="P-1"]')).toBeTruthy();
    }, { timeout: 5000 });
    expect(screen.queryByRole('button', { name: /回收站/ })).toBeNull();
    expect(memberView.container.querySelector('[data-delete-project-row="P-1"]')).toBeNull();
    await selectGridRow(memberView.container, 'P-1');
    expect(memberView.container.querySelector('[data-batch-delete-projects="true"]')).toBeNull();
  });

  it('blocks batch delete when more than 20 projects are selected', async () => {
    const { api, calls } = createMockIpdApi({
      ipdProjectRecycleBinList: () => ({ page: 1, pageSize: 1, total: 0, items: [] }),
    });
    setIpdApiClient(api as any);

    const projects = Array.from({ length: 21 }, (_, idx) =>
      makeProject({ id: `P-${idx + 1}`, n: `批量测试项目 ${idx + 1}` }),
    );
    const { container } = renderProjectsView({ projects, profile: makeProfile('rd_pmo', true), pageSize: 30 });

    await selectAllGridRows(container);
    const batchBtn = await waitFor(() => {
      const el = container.querySelector<HTMLButtonElement>('[data-batch-delete-projects="true"]');
      expect(el).toBeTruthy();
      return el!;
    });
    fireEvent.click(batchBtn);

    expect(screen.getByRole('status').textContent).toContain('单批最多删除 20 个项目');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(calls.some(c => c.action === 'ipdProjectBatchDelete')).toBe(false);
  });

  it('validates confirmation phrase and displays itemized batch delete results with blocker reasons', async () => {
    const onWeeklySaved = vi.fn();
    const { api, calls } = createMockIpdApi({
      ipdProjectRecycleBinList: () => ({ page: 1, pageSize: 1, total: 1, items: [] }),
      ipdProjectBatchDelete: () => ({
        deleted: [{ id: 'P-1', name: '原生项目甲', hiddenNodes: 2 }],
        failed: [{
          id: 'P-2',
          name: '飞书项目乙',
          code: 'PROJECT_NOT_EMPTY',
          reason: '存在 1 条在途研发任务，请先清理或迁移后再删',
        }],
      }),
    });
    setIpdApiClient(api as any);

    const projects = [
      makeProject({ id: 'P-1', n: '原生项目甲', source: 'native', lockVersion: 2 }),
      makeProject({ id: 'P-2', n: '飞书项目乙', source: 'meegle', lockVersion: 4 }),
    ];
    const { container } = renderProjectsView({ projects, profile: makeProfile('rd_pmo', true), onWeeklySaved });

    await selectGridRow(container, 'P-1');
    await selectGridRow(container, 'P-2');
    const batchBtn = await waitFor(() => {
      const el = container.querySelector<HTMLButtonElement>('[data-batch-delete-projects="true"]');
      expect(el).toBeTruthy();
      return el!;
    });
    fireEvent.click(batchBtn);

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.style.whiteSpace).toBe('normal');
    expect(dialog.style.overflowWrap).toBe('anywhere');
    expect(dialog.textContent).toContain('仅在本工作台隐藏，不改动飞书项目，可随时从回收站恢复');
    const confirmBtn = dialog.querySelector<HTMLButtonElement>('[data-confirm-batch-delete="true"]')!;
    expect(confirmBtn.disabled).toBe(true);

    const input = within(dialog).getByLabelText('确认删除口令');
    fireEvent.change(input, { target: { value: '错误口令' } });
    expect(confirmBtn.disabled).toBe(true);

    fireEvent.change(input, { target: { value: '确认删除 2 个项目' } });
    expect(confirmBtn.disabled).toBe(false);

    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(dialog.textContent).toContain('已移入回收站 1 项；被阻断 1 项');
    });
    expect(dialog.textContent).toContain('存在 1 条在途研发任务，请先清理或迁移后再删');
    expect(onWeeklySaved).toHaveBeenCalledTimes(1);

    const batchCall = calls.find(c => c.action === 'ipdProjectBatchDelete');
    expect(batchCall?.data).toEqual({
      items: [
        { projectId: 'P-1', lockVersion: 2, confirmName: '原生项目甲' },
        { projectId: 'P-2', lockVersion: 4, confirmName: '飞书项目乙' },
      ],
      confirmIds: ['P-1', 'P-2'],
    });
  });

  it('requires exact project name confirmation for inline row delete on a Feishu project', async () => {
    const onWeeklySaved = vi.fn();
    const { api, calls } = createMockIpdApi({
      ipdProjectRecycleBinList: () => ({ page: 1, pageSize: 1, total: 0, items: [] }),
      ipdProjectDelete: () => ({ projectId: 'P-M', hiddenNodes: 1 }),
    });
    setIpdApiClient(api as any);

    const projects = [makeProject({ id: 'P-M', n: '飞书整机项目', source: 'meegle', lockVersion: 3 })];
    const { container } = renderProjectsView({ projects, profile: makeProfile('rd_pmo', true), onWeeklySaved });

    await waitFor(() => {
      expect(container.querySelector('[data-delete-project-row="P-M"]')).toBeTruthy();
    }, { timeout: 5000 });
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-delete-project-row="P-M"]')!);

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.style.whiteSpace).toBe('normal');
    expect(dialog.style.overflowWrap).toBe('anywhere');
    expect(dialog.textContent).toContain('仅在本工作台隐藏，不改动飞书项目，可随时从回收站恢复');
    const confirmBtn = dialog.querySelector<HTMLButtonElement>('[data-confirm-delete-project="true"]')!;
    expect(confirmBtn.disabled).toBe(true);

    const input = within(dialog).getByLabelText('确认项目名称');
    fireEvent.change(input, { target: { value: '飞书整机' } });
    expect(confirmBtn.disabled).toBe(true);

    fireEvent.change(input, { target: { value: '飞书整机项目' } });
    expect(confirmBtn.disabled).toBe(false);

    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(onWeeklySaved).toHaveBeenCalledTimes(1);
    });
    expect(calls.find(c => c.action === 'ipdProjectDelete')?.data).toEqual({
      projectId: 'P-M',
      lockVersion: 3,
      confirmName: '飞书整机项目',
    });
  });

  it('loads recycle bin items, renders no physical delete button, and restores a Feishu project with callback', async () => {
    const onWeeklySaved = vi.fn();
    const { api, calls } = createMockIpdApi({
      ipdProjectRecycleBinList: () => ({
        page: 1,
        pageSize: 20,
        total: 2,
        items: [
          {
            id: 101,
            work_item_id: 'DEL-1',
            name: '已删飞书项目',
            source: 'meegle',
            line_name: '声学产品线',
            stage: '开发',
            status: 'open',
            lock_version: 6,
            deleted_at: '2031-03-01T08:30:00.000Z',
            deleted_by_user_id: '7',
            deleted_by_nickname: '示例PMO',
          },
          {
            id: 102,
            work_item_id: 'DEL-2',
            name: '已删本地项目',
            source: 'native',
            line_name: '声学产品线',
            stage: '立项',
            status: 'open',
            lock_version: 2,
            deleted_at: '2031-03-02T09:00:00.000Z',
            deleted_by_user_id: '7',
            deleted_by_nickname: '示例PMO',
          },
        ],
      }),
      ipdProjectRestore: () => ({ projectId: 'DEL-1', lockVersion: 7, refreshQueued: true }),
    });
    setIpdApiClient(api as any);

    const projects = [makeProject({ id: 'P-1', n: '正常项目' })];
    renderProjectsView({ projects, profile: makeProfile('rd_pmo', true), onWeeklySaved });

    const binBtn = await screen.findByRole('button', { name: /回收站 \(2\)/ });
    fireEvent.click(binBtn);

    await screen.findByText('已删飞书项目');
    expect(screen.getByText('已删本地项目')).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: '产品线' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: '阶段' })).toBeTruthy();
    expect(screen.getByText('回收站中的项目将永久保留，不提供物理彻底删除，可随时一键恢复。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /彻底删除|永久删除/ })).toBeNull();

    const restoreBtn = document.querySelector<HTMLButtonElement>('[data-restore-project="DEL-1"]')!;
    fireEvent.click(restoreBtn);

    const confirmDialog = await screen.findByRole('alertdialog');
    fireEvent.click(confirmDialog.querySelector('[data-confirm-restore-project="true"]')!);

    await waitFor(() => {
      expect(onWeeklySaved).toHaveBeenCalledTimes(1);
    });
    expect(calls.find(c => c.action === 'ipdProjectRestore')?.data).toEqual({
      projectId: 'DEL-1',
      lockVersion: 6,
    });
    expect(screen.queryByText('已删飞书项目')).toBeNull();
    expect(document.querySelector('[data-recycle-bin-notice="true"]')?.textContent).toContain(
      '已恢复项目「已删飞书项目」（飞书同步项目将自动触发一次状态同步）',
    );
  });

  it('allows deleting a Feishu project from ProjectEditDrawer only when canDeleteProject is true', async () => {
    const meegleProj = makeProject({ id: 'MEEGLE-1', n: '飞书详情项目', source: 'meegle', lockVersion: 3 });

    const allowed = render(
      <AccessControlProvider initialProfile={makeProfile('rd_pmo', true)} skipInitialFetch>
        <ProjectEditDrawer
          open
          project={meegleProj}
          ipdDetail={null}
          onClose={vi.fn()}
          onReloadLatest={vi.fn()}
          onSaved={vi.fn()}
          onDeleted={vi.fn()}
        />
      </AccessControlProvider>,
    );
    expect(document.querySelector('[data-delete-project-trigger="MEEGLE-1"]')).toBeTruthy();
    fireEvent.click(document.querySelector('[data-delete-project-trigger="MEEGLE-1"]')!);
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.style.whiteSpace).toBe('normal');
    expect(dialog.style.overflowWrap).toBe('anywhere');
    allowed.unmount();

    render(
      <AccessControlProvider initialProfile={makeProfile('rd_member', false)} skipInitialFetch>
        <ProjectEditDrawer
          open
          project={meegleProj}
          ipdDetail={null}
          onClose={vi.fn()}
          onReloadLatest={vi.fn()}
          onSaved={vi.fn()}
          onDeleted={vi.fn()}
        />
      </AccessControlProvider>,
    );
    expect(document.querySelector('[data-delete-project-trigger="MEEGLE-1"]')).toBeNull();
  });
});
