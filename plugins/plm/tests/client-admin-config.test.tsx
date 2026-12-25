// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { WorkbenchDataTable, type WorkbenchColumn } from '@soundworkbench/workbench-kit/patterns';
import { WithWorkbenchRole } from './fixtures/workbench-access';
import { ConfigCenter } from '../src/client/admin-config/ConfigCenter';
import { columnWidth, useDictionary, useLedger } from '../src/client/admin-config/runtime';
import { setAccessControlApiClient } from '../src/client/access-control/accessControlApi';
import { defaults } from '../src/server/admin-config/runtime';

beforeEach(() => {
  window.history.replaceState(null, '', '/plm/admin?tab=config');
});

afterEach(() => {
  cleanup();
  localStorage.removeItem('rd:ledger:7:tasks');
  localStorage.removeItem('rd:ledger:7:projects');
  setAccessControlApiClient(null);
});

it('mounts responsive layouts and non-shrinking controls only inside the config center', async () => {
  const request = vi.fn(async () => ({ data: {
    settings: defaults(), versions: {}, counts: { project_category: { 进行中: 7 } }, history: [],
  } }));
  setAccessControlApiClient({ request } as any);
  const { container, unmount } = render(<ConfigCenter />);
  const preview = await screen.findByLabelText('台账预览');
  const style = container.querySelector('style[data-rd-config-center-styles]')!;
  expect(style.textContent).toContain('@media (min-width: 1024px)');
  expect(style.textContent).toContain('.rd-config-columns { grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);');
  expect(style.textContent).toContain('.rd-config-dictionary { grid-template-columns: 240px minmax(0, 1fr);');
  const columns = preview.closest('.rd-config-columns')!;
  expect(getComputedStyle(columns).gap).toBe('16px');
  const item = screen.getByLabelText('显示项目').closest('[draggable="true"]')!;
  expect(item.querySelectorAll('svg.rd-config-grip circle')).toHaveLength(6);
  const name = item.querySelector('.rd-config-column-name')!;
  expect(getComputedStyle(name).minWidth).toBe('88px');
  fireEvent.click(screen.getByRole('tab', { name: '下拉字典' }));
  expect(window.location.search).toBe('?tab=config');
  const count = screen.getByText('关联 7 条');
  const dictionary = count.closest('.rd-config-dictionary')!;
  expect(dictionary.firstElementChild?.tagName).toBe('ASIDE');
  expect(getComputedStyle(dictionary).gap).toBe('16px');
  for (const el of [count, dictionary.querySelector('.rd-config-code')!, screen.getByText('添加到列表')]) {
    expect(getComputedStyle(el).whiteSpace).toBe('nowrap');
    expect(getComputedStyle(el).flexShrink).toBe('0');
  }
  unmount();
  expect(document.querySelector('style[data-rd-config-center-styles]')).toBeNull();
});

it('ignores stale dictionary links and prevents editing until dictionary data is ready', async () => {
  window.history.replaceState(null, '', '/plm/admin?tab=config&section=dictionaries');
  const settings = { ...defaults(), project_category: undefined };
  setAccessControlApiClient({ request: vi.fn(async () => ({ data: { settings, versions: {} } })) } as any);
  render(<ConfigCenter />);
  await screen.findByLabelText('台账预览');
  fireEvent.click(screen.getByRole('tab', { name: '下拉字典' }));
  expect(screen.getByText(/字典尚未加载/)).toBeTruthy();
  expect(screen.queryByText('保存字典')).toBeNull();
  expect(window.location.search).toBe('?tab=config');
});

it('previews visibility and order and sends the current version with a save', async () => {
  const settings = defaults();
  const request = vi.fn(async () => ({ data: { settings, versions: { projects: 5 }, counts: {}, history: [] } }));
  setAccessControlApiClient({ request } as any);
  render(<ConfigCenter />);
  const preview = within(await screen.findByLabelText('台账预览'));
  expect(screen.getByLabelText('显示项目').hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByLabelText('显示产品线'));
  await waitFor(() => expect(preview.queryByText('产品线')).toBeNull());
  fireEvent.click(screen.getByLabelText('下移项目类别'));
  await waitFor(() =>
    expect(preview.getAllByRole('columnheader').slice(0, 4).map(h => h.textContent?.trim())).toEqual(['项目', '项目等级', '阶段', '项目类别']),
  );
  fireEvent.click(screen.getByText('保存为全员默认'));
  await waitFor(() => expect(request).toHaveBeenCalledWith(expect.objectContaining({
    url: 'plmWorkbench:adminConfigChange', method: 'POST', data: expect.objectContaining({ module: 'projects', version: 5 }),
  })));
  expect(await screen.findByText(/已更新项目清单/)).toBeTruthy();
});

function Sample() {
  const ledger = useLedger('tasks');
  const types = useDictionary('task_type');
  return <>{ledger.controls}<output>{ledger.columns.map(c => c.key).join(',')}</output>
    <span>{types.label('dev')}</span><span>{types.choices([]).map(item => item.value).join(',')}</span></>;
}

it('prioritizes personal layout until reset and keeps disabled display labels out of new choices', async () => {
  const settings = defaults();
  localStorage.setItem('rd:ledger:7:tasks', JSON.stringify(settings.tasks));
  settings.tasks.columns[1].visible = false;
  settings.tasks.columns.reverse();
  settings.task_type[0] = { ...settings.task_type[0], label: '旧任务', enabled: false };
  setAccessControlApiClient({ request: vi.fn(async () => ({ data: settings })) } as any);
  render(<WithWorkbenchRole><Sample /></WithWorkbenchRole>);
  expect(await screen.findByText('旧任务')).toBeTruthy();
  expect(screen.getByText('test_submit,review_action,milestone_sub')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toMatch(/^title,projectName,description,progress,taskType,phase/);
  fireEvent.click(screen.getByText('重置视图'));
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('actions,dates,hours,ownerName,status,priority,phase,taskType,progress,description,title'));
  expect(localStorage.getItem('rd:ledger:7:tasks')).toBeNull();
});

it('keeps system dictionary options read-only and rolls back by module and version', async () => {
  const request = vi.fn(async () => ({ data: {
    settings: defaults(), versions: { tasks: 3, project_category: 1 }, counts: { project_category: { 进行中: 7 } },
    protectedOptions: { sap_category: { FERT: '整机成品' } },
    history: [{ module: 'tasks', version: 2, operation: '保存', actor: '7', time: '2026-01-01' }],
  } }));
  setAccessControlApiClient({ request } as any);
  render(<ConfigCenter />);
  await screen.findByLabelText('台账预览');
  fireEvent.click(screen.getByRole('tab', { name: '下拉字典' }));
  expect(screen.getByText('关联 7 条')).toBeTruthy();
  fireEvent.click(screen.getByText('SAP物料大类'));
  expect(screen.getByText('整机成品')).toBeTruthy();
  expect(screen.queryByText('保存字典')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '变更回退' }));
  expect(getComputedStyle(screen.getByLabelText('按模块筛选')).width).toBe('176px');
  fireEvent.click(screen.getByText('回退至 v1'));
  await waitFor(() => expect(request).toHaveBeenCalledWith(expect.objectContaining({
    url: 'plmWorkbench:adminConfigChange', data: { action: 'rollback', module: 'tasks', version: 3, target: 2 },
  })));
});

it('attaches data-col-width markers without inline minWidth spans and applies tanstack size only to string headers', () => {
  type Row = { id: string; project: string; owner: string; planCompletionRate: number };
  const layout = defaults().projects;
  for (const col of layout.columns) {
    if (col.key === 'project') col.width = 'wide';
    else if (col.key === 'owner') col.width = 'standard';
    else if (col.key === 'planCompletionRate') col.width = 'compact';
  }
  localStorage.setItem('rd:ledger:7:projects', JSON.stringify(layout));

  let orderedWorkbench: WorkbenchColumn<Row>[] = [];
  let orderedTanstack: Array<{ id: string; header: unknown; size?: number }> = [];

  function OrderedLedgerSample() {
    const ledger = useLedger('projects');
    const source: WorkbenchColumn<Row>[] = [
      { key: 'project', header: '项目', sortable: true, cell: (r) => r.project },
      { key: 'owner', header: '负责人', sortable: true, cell: (r) => r.owner },
      { key: 'planCompletionRate', header: '计划完成率', sortable: true, align: 'right', cell: (r) => `${r.planCompletionRate}%` },
    ];
    orderedWorkbench = ledger.order(source);
    orderedTanstack = ledger.order(
      [
        { id: 'project', header: '项目' },
        { id: 'owner', header: '负责人', size: 150 },
        { id: 'planCompletionRate', header: '计划完成率' },
        { id: 'stage', header: <span>阶段</span>, size: 64 },
      ],
      true,
    );
    return (
      <WorkbenchDataTable
        label="排序表头测试"
        rows={[{ id: '1', project: '声学平台', owner: '张工', planCompletionRate: 80 }]}
        rowKey={(r) => r.id}
        columns={orderedWorkbench}
      />
    );
  }

  const { container } = render(<WithWorkbenchRole><OrderedLedgerSample /></WithWorkbenchRole>);
  expect(orderedTanstack.find((c) => c.id === 'project')?.size).toBe(columnWidth('wide'));
  expect(orderedTanstack.find((c) => c.id === 'owner')?.size).toBe(150);
  expect(orderedTanstack.find((c) => c.id === 'planCompletionRate')?.size).toBe(columnWidth('compact'));
  expect(orderedTanstack.find((c) => c.id === 'stage')?.size).toBe(64);

  const sortButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('thead th button'));
  expect(sortButtons.map((btn) => btn.textContent?.trim())).toEqual(['项目', '负责人', '计划完成率']);

  const widthMarkers = Array.from(container.querySelectorAll<HTMLElement>('thead th [data-col-width]'));
  expect(widthMarkers.map((el) => [el.textContent, el.getAttribute('data-col-width')])).toEqual([
    ['项目', 'wide'],
    ['负责人', 'standard'],
    ['计划完成率', 'compact'],
  ]);
  for (const span of widthMarkers) {
    expect(span.style.minWidth).toBe('');
    expect(span.style.display).toBe('');
  }
  for (const btn of sortButtons) {
    const spans = Array.from(btn.querySelectorAll<HTMLElement>('span'));
    for (const span of spans) {
      expect(span.style.minWidth).toBe('');
    }
  }
});
