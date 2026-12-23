// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkbenchSidebarNav } from '@soundworkbench/workbench-kit';
import { planningMenus } from '../src/shared/workbench';
import { architectureGraph } from '../src/shared/architecture-graph';
import type { MarketCell, OverviewUnit, Table, Unit } from '../src/shared/panels';
import { ApiContext, planningApi } from '../src/client/api';
import { sizeHeading } from '../src/client/ui/grid';
import { TargetsPanel } from '../src/client/panels/Targets';
import { ArchitecturePanel } from '../src/client/panels/Architecture';
import { ProductsPanel } from '../src/client/panels/Products';
import { PlanningWorkbenchView } from '../src/client/Workbench';
import { GrowthPanel, reconciliationTotals } from '../src/client/panels/Growth';
import { BudgetPanel } from '../src/client/panels/Budget';

vi.mock('../src/client/ui/chart', () => ({
  AgCharts: ({ options }: { options: { series: { yName: string }[] } }) => <output role="region" aria-label="三年收入目标图">{options.series.map(({ yName }) => yName).join(' / ')}</output>,
}));
vi.mock('ag-grid-react', () => ({
  AgGridReact: ({ rowData, quickFilterText, columnDefs }: {
    rowData: object[]; quickFilterText?: string; columnDefs: { hide?: boolean; cellRenderer?: (params: { data: object }) => React.ReactNode }[];
  }) => <output>
    {rowData.filter((row) => !quickFilterText || JSON.stringify(row).includes(quickFilterText)).map((row, index) => <React.Fragment key={index}>
      {JSON.stringify(row)}{columnDefs.map((column, columnIndex) =>
        <React.Fragment key={columnIndex}>{!column.hide && column.cellRenderer?.({ data: row })}</React.Fragment>)}
    </React.Fragment>)}
  </output>,
}));

const unit: Unit = { id: 'P1', name: '甲线', scope: 'product_line' };
const table: Table = {
  index: 0, name: '费用包', columns: ['科目', '金额'], revision: 2, editable: true, free: true, options: {},
  rows: [{ key: 't0', cells: ['测试科目', '200'], marks: [null, null], locked: [true, false], stored: [false, true], total: false, calculated: false, deletable: false, added: false }],
};
const chapter = { number: '5.7', title: '年度预算', group: '年度', status: '待填', tableCount: 1, deadline: null, guidance: '填写预算金额', tables: [table] };

Object.defineProperty(window, 'matchMedia', {
  configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});

Object.defineProperties(HTMLDialogElement.prototype, {
  showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
  close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
});
if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
}
HTMLElement.prototype.scrollIntoView ??= () => {};
HTMLElement.prototype.hasPointerCapture ??= () => false;
afterEach(cleanup);

function mount(element: React.ReactElement, data: Record<string, unknown>) {
  const request = vi.fn(async ({ url }: { url: string }) => ({
    data: { data: data[url.split(':').at(-1)!] },
  }));
  const view = render(<ApiContext.Provider value={planningApi({ request })}>{element}</ApiContext.Provider>);
  return { request, ...view };
}

async function chooseOption(label: string, name: string) {
  fireEvent.keyDown(screen.getByRole('combobox', { name: label }), { key: 'ArrowDown' });
  const option = await screen.findByRole('option', { name });
  fireEvent.pointerMove(option);
  fireEvent.pointerDown(option);
  fireEvent.pointerUp(option);
  fireEvent.click(option);
}

it('loads the selected unit and changes the three-year chart scenario', async () => {
  const { request } = mount(<TargetsPanel unit={unit} />, {
    targets: { years: [2027, 2028, 2029], baseYear: 2026, tiers: [
      { tier: '达标', year: 2027, amount: 100, prefill: true }, { tier: '达标', year: 2028, amount: 110, proposed: true },
      { tier: '挑战', year: 2027, amount: 120 },
    ],
      actual: null, positioning: [], financial: null, scorecard: table },
  });
  await screen.findByText('达标（含预填、含拟议） / 挑战');
  expect(screen.getByText('含拟议 · 公司规划正本待批准')).toBeTruthy();
  fireEvent.mouseDown(screen.getByRole('tab', { name: '挑战' }), { button: 0 });
  expect(within(screen.getByRole('region', { name: '三年收入目标图' })).getByText('挑战')).toBeTruthy();
  expect(screen.getByRole('tab', { name: '挑战' }).getAttribute('aria-selected')).toBe('true');
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ url: 'planningWorkbench:targets', params: { line: 'P1' } }));
});

it('resolves product deep links and renamed lines from the platform without fetching an unrelated default', async () => {
  const productLines = [
    { code: 'L2', label: '新乙线', view: 'line2', prefix: 'P2' },
    { code: 'Z.6:A', label: '新增线', view: 'z.6:a', prefix: 'Z.6:A' },
  ];
  const navigate = vi.fn();
  const tree = mount(<ProductsPanel path="/planning/products/catalog" params={new URLSearchParams('line=Z.6%3AA')}
    navigate={navigate} />, { productLines, catalog: null });
  await screen.findByText('该产品线暂无产品。');
  expect(screen.getByRole('combobox', { name: '目录产品线' }).textContent).toContain('Z.6:A 新增线');
  expect(tree.request).toHaveBeenCalledWith(expect.objectContaining({ url: 'planningWorkbench:catalog', params: { productLine: 'Z.6:A' } }));
  expect(tree.request).not.toHaveBeenCalledWith(expect.objectContaining({ params: { productLine: 'L1' } }));
  await chooseOption('目录产品线', 'L2 新乙线');
  expect(navigate).toHaveBeenCalledWith('/planning/products/catalog?line=L2');
  tree.unmount();

  const diagram = mount(<ArchitecturePanel path="/planning/products/architecture/z.6:a" navigate={navigate} />,
    { productLines, architecture: null });
  await screen.findByText('该视图尚未导入细腰架构基线。');
  expect(screen.getByRole('combobox', { name: '架构范围' }).textContent).toContain('新增线');
  expect(diagram.request).toHaveBeenCalledWith(expect.objectContaining({ url: 'planningWorkbench:architecture', params: { view: 'z.6:a' } }));
  expect(diagram.request).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'planningWorkbench:companyArchitecture' }));
  await chooseOption('架构范围', '新乙线');
  expect(navigate).toHaveBeenCalledWith('/planning/products/architecture/line2');
});

it('switches architecture versions, filters nodes and links a catalog model to its read-only references', async () => {
  const node = { kind: 'cbb', id: 'C1', name: '基线部件', note: '', parent: null, platforms: [], status: '' };
  const { unmount } = mount(<ArchitecturePanel path="/planning/products/architecture/line3" />, {
    architecture: { baseline: [node], owner: { counts: { added: 0, changed: 1, removed: 0 }, nodes: [{ ...node, name: '负责人部件', change: 'changed', was: { name: node.name } }] }, revision: 1 },
  });
  await screen.findByRole('button', { name: '基线部件' });
  await chooseOption('版本', '负责人版本');
  expect(screen.getByRole('button', { name: '负责人部件' })).toBeTruthy();
  await chooseOption('版本', '变更对照');
  expect(screen.getByRole('button', { name: /负责人部件\s*修改/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /负责人部件/ }));
  const detail = screen.getByRole('dialog', { name: '负责人部件' });
  expect(detail.dataset.slot).toBe('detail-drawer');
  expect(detail.classList.contains('sw-drawer')).toBe(true);
  expect(detail.classList.contains('sw-detail-drawer')).toBe(true);
  expect(within(detail).getByRole('heading', { name: '负责人部件' })).toBeTruthy();
  expect(within(detail).getByRole('button', { name: '关闭详情' })).toBeTruthy();
  expect(within(detail).getByText('基线部件 → 负责人部件')).toBeTruthy();
  fireEvent.click(within(detail).getByRole('button', { name: '关闭详情' }));
  fireEvent.change(screen.getByLabelText('筛选节点'), { target: { value: '没有结果' } });
  expect(screen.getByText('没有符合条件的节点。')).toBeTruthy();
  unmount();

  const model = { id: 'P1', name: '测试型号', code: 'TX-1', family: 'F', series: null, status: '现售', tags: [], change: null };
  const families = [{ code: 'F', name: '测试族', change: null }];
  const productBoundary = document.createElement('div');
  productBoundary.className = 'wb-plan-root';
  document.body.append(productBoundary);
  const { request } = mount(<ProductsPanel container={productBoundary} path="/planning/products/catalog" params={new URLSearchParams('line=L2')} />, {
    catalog: { families, series: [], products: [{ ...model, name: '负责人型号', change: 'changed', was: { name: '测试型号' } }],
      counts: { added: 0, changed: 1, removed: 0 }, baseline: { families, series: [], products: [model] } },
    productReference: { ontologyAvailable: true, rdAvailable: true, models: [{ code: 'TX-1', sap: 'SAP001', status: '现售' }], rdNodes: [] },
  });
  fireEvent.click(await screen.findByRole('row', { name: /负责人型号/ }));
  const productDrawer = await screen.findByRole('dialog', { name: '负责人型号' });
  expect(productDrawer.dataset.slot).toBe('detail-drawer');
  expect(within(productDrawer).getByText('测试族')).toBeTruthy();
  expect(await within(productDrawer).findByText('SAP001')).toBeTruthy();
  expect(within(productDrawer).getByRole('link', { name: '查看产品详情' }).getAttribute('href')).toBe('/plm/biz/products/TX-1');
  fireEvent.click(within(productDrawer).getByRole('button', { name: '关闭型号详情' }));
  expect(screen.getByRole('link', { name: /前往产品工作台编辑/ }).getAttribute('href')).toBe('/plm/biz/products');
  expect(screen.queryByRole('combobox', { name: '版本' })).toBeNull();
  expect(screen.queryByRole('tablist')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  productBoundary.remove();
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ url: 'planningWorkbench:catalog', params: { productLine: 'L2' } }));
  expect(screen.getByRole('link', { name: 'CBB 货架' }).getAttribute('href')).toBe('/planning/products/catalog/cbb');
});

it('filters growth reconciliation and summarizes same-year values without treating missing amounts as zero', async () => {
  const electric = { line: 'P1', name: '甲线', year: 2027, forecast: 85, target: 100, difference: -15 };
  const line2 = { line: 'P2', name: '乙线', year: 2027, forecast: null, target: 60, difference: null };
  mount(<GrowthPanel unit={unit} />, { growth: { reconciliation: [electric, line2], sections: [] } });
  const region = await screen.findByRole('region', { name: '客户预测与产品线对账' });
  await waitFor(() => expect(region.textContent).toContain('乙线'));
  fireEvent.change(screen.getByLabelText('筛选对账'), { target: { value: '甲线' } });
  expect(region.textContent).not.toContain('乙线');
  expect(reconciliationTotals([electric, line2])).toMatchObject([{ forecast: null, target: 160, difference: null }]);
});

it('edits an annual table in the scoped dialog and submits the displayed revision', async () => {
  const boundary = document.createElement('div');
  boundary.className = 'wb-plan-root';
  document.body.append(boundary);
  try {
    const saved = { ...table, revision: 3, rows: table.rows.map((row) => ({ ...row, cells: ['测试科目', '350'] })) };
    const { request } = mount(<BudgetPanel unit={unit} params={new URLSearchParams('section=5.7')} path="/planning/budget" container={boundary} />, {
      budget: { sections: [chapter], checks: [{ id: 'C1', title: '四要素', result: '自查', summary: '测试', items: [] }], versions: [], canSaveVersion: true },
      chapter, saveTable: saved,
    });
    fireEvent.click(await screen.findByRole('button', { name: '填写表格' }));
    const dialog = await screen.findByRole('dialog');
    expect(boundary.contains(dialog)).toBe(true);
    fireEvent.keyDown(within(dialog).getByRole('combobox', { name: '选择行' }), { key: 'ArrowDown' });
    const rowOption = await within(dialog).findByRole('option', { name: /第 1 行/ });
    fireEvent.pointerMove(rowOption);
    fireEvent.pointerDown(rowOption);
    fireEvent.pointerUp(rowOption);
    fireEvent.click(rowOption);
    expect(within(dialog).getByLabelText('金额').closest('.plan-form-grid')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: '保存修改' }).closest('.plan-form-grid')).toBeNull();
    fireEvent.change(within(dialog).getByLabelText('金额'), { target: { value: '350' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '保存修改' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'planningWorkbench:saveTable', method: 'post', data: {
        line: 'P1', section: '5.7', table: 0, revision: 2,
        edit: { operation: 'set_cells', cells: [{ row: 't0', col: 1, value: '350' }] },
      },
    })));
    expect(await screen.findByText('已保存 · 修订 3')).toBeTruthy();
  } finally {
    cleanup();
    boundary.remove();
  }
});

function workbench(pathname: string, data: Record<string, unknown>, search = '', inset = true) {
  const client = { request: vi.fn(async ({ url, params }: { url: string; params?: { level?: number } }) => {
    const action = url.split(':').at(-1);
    return { data: { data: data[action === 'marketCells' ? 'marketCells' + params?.level : action!] } };
  }) };
  const view = render(<div className={inset ? 'sw-shell-root' : undefined}><button>⌘K</button>
    <PlanningWorkbenchView client={client} location={{ pathname, search, hash: '' }} />
  </div>);
  return { ...view, client };
}

it('leaves navigation to the shared shell and renders one header, four metrics and linked annual cards', async () => {
  const planningUnit = (id: string, name: string, amount: number): OverviewUnit => ({
    id, name, owner: '测试负责人', scope: id === 'CO' ? 'company' : 'product_line', status: 'draft',
    sections: [{ number: '2.1', title: '收入目标', group: '三年目标', status: '待销售提供' }],
    tiers: [{ year: 2027, tier: '达标', amount, unit: '万元', source: '测试' }],
  });
  const { container } = workbench('/planning', {
    overview: { company: planningUnit('CO', '公司', 100), years: [2027, 2028, 2029],
      lines: [planningUnit('P1', '甲类产品', 40), planningUnit('P2', '乙类产品', 25), planningUnit('PX', '丙类产品', 20)] },
    annualState: { status: 'draft', version: 0 },
    annualReleases: [],
  });
  expect(screen.queryByRole('navigation', { name: '规划工作台菜单' })).toBeNull();
  const tabs = screen.getByRole('navigation', { name: '年度计划视图' });
  expect(within(tabs).getByRole('link', { current: 'page' }).textContent).toBe('总览');
  expect(container.querySelectorAll('.plan-link-tabs')).toHaveLength(1);
  expect(container.querySelector('.plan-sidebar')).toBeNull();
  expect(container.querySelector('.plan-main.p-6.space-y-6')).toBeTruthy();
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  expect(screen.getByRole('heading', { name: '年度计划' }).closest('.sw-page-header')).toBeTruthy();
  expect(screen.queryByText(/MCP/)).toBeNull();
  expect(screen.getAllByRole('button', { name: '⌘K' })).toHaveLength(1);
  expect(await screen.findByText('三线合计差额 15 万元')).toBeTruthy();
  expect(container.querySelectorAll('.plan-metrics > .sw-card.border-border')).toHaveLength(4);
  expect(container.querySelector('.plan-metrics .cs-dot')).toBeNull();
  expect(screen.getAllByText('待销售 1')).toHaveLength(4);
  expect(screen.getByRole('link', { name: '甲类产品' }).getAttribute('href')).toBe('/planning/annual/P1');
  fireEvent.change(screen.getByRole('searchbox', { name: '筛选规划单元' }), { target: { value: '乙类' } });
  expect(screen.getByText('显示 1 / 4 个规划单元')).toBeTruthy();
  expect(screen.getByText('25%')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重置' }));
  expect(screen.getByText('三线合计差额 15 万元')).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: '发布历史' }));
  expect(await screen.findByText('暂无发布版本。')).toBeTruthy();
});

it('loads the legacy growth route under the three-year tabs and keeps the requested unit', async () => {
  workbench('/planning/growth', { units: [unit], growth: { reconciliation: [], sections: [] } }, '?line=P1');
  const tabs = await screen.findByRole('navigation', { name: '三年目标视图' });
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('三年规划');
  expect(within(tabs).getByRole('link', { name: '增量路径' }).getAttribute('href')).toBe('/planning/targets?line=P1&tab=growth');
  expect(within(tabs).getByRole('link', { name: '增量路径' }).getAttribute('aria-current')).toBe('page');
});

it('never fills a late shell slot and follows class and attribute theme changes', async () => {
  const { container } = workbench('/planning/growth', { units: [unit], growth: { reconciliation: [], sections: [] } });
  const shell = container.querySelector('.sw-shell-root')!;
  const root = container.querySelector('.wb-plan-root')!;
  const html = document.documentElement;
  const slot = document.createElement('div');
  slot.id = 'sw-inset-sidebar-slot';
  shell.append(slot);
  try {
    const search = await screen.findByRole('searchbox', { name: '筛选对账' });
    expect(search.closest('.plan-table-toolbar')).toBeTruthy();
    expect(slot.childNodes).toHaveLength(0);
    expect(root.querySelector('.plan-sidebar')).toBeNull();
    html.classList.add('dark');
    await waitFor(() => expect(root.getAttribute('data-theme')).toBe('dark'));
    html.classList.remove('dark');
    await waitFor(() => expect(root.getAttribute('data-theme')).toBe('light'));
    shell.setAttribute('data-theme', 'dark');
    await waitFor(() => expect(root.getAttribute('data-theme')).toBe('dark'));
    shell.removeAttribute('data-theme');
    html.dataset.theme = 'light';
    await waitFor(() => expect(root.getAttribute('data-theme')).toBe('light'));
    expect(slot.childNodes).toHaveLength(0);
  } finally {
    html.classList.remove('dark');
    delete html.dataset.theme;
  }
});

function mountNavigation(initial: string) {
  const data: Record<string, unknown> = {
    overview: { years: [2027], lines: [] }, annualMy: { units: [], collaborations: [] },
    targetComparison: { lines: [], rows: [] }, annualMaterials: [], units: [unit],
    targets: { years: [2027], tiers: [], positioning: [] }, growth: { reconciliation: [], sections: [] },
    catalog: null, cbb: { available: false, items: [] },
  };
  const client = { request: vi.fn(async ({ url }: { url: string }) => ({ data: { data: data[url.split(':')[1]] } })) };
  function Shell() {
    const [location, navigate] = React.useState(initial);
    return <div className="sw-shell-root" onClick={event => {
      const link = event.target instanceof Element && event.target.closest('a');
      if (!event.defaultPrevented && link) {
        event.preventDefault();
        navigate(link.getAttribute('href')!);
      }
    }}>
      <WorkbenchSidebarNav items={planningMenus} location={location} label="规划工作台菜单" />
      <PlanningWorkbenchView client={client} location={new URL(location, window.location.origin)} navigate={navigate} />
    </div>;
  }
  const view = render(<Shell />);
  const menu = screen.getByRole('navigation', { name: '规划工作台菜单' });
  function checkActive(parent: string, tab: string) {
    expect(within(menu).getAllByRole('link')).toHaveLength(7);
    expect(within(menu).queryAllByRole('button')).toHaveLength(0);
    expect(menu.querySelectorAll('[aria-expanded]')).toHaveLength(0);
    const current = within(menu).getByRole('link', { current: 'page' });
    expect(current.textContent).toBe(parent);
    expect(current.dataset.active).toBe('true');
    expect(menu.querySelectorAll('[data-active="true"]')).toHaveLength(1);
    expect(current.getAttribute('href')).toBe(planningMenus.find(item => item.label === parent)?.path);
    const page = view.container.querySelector<HTMLElement>('.plan-main')!;
    expect(page.querySelectorAll('.plan-link-tabs')).toHaveLength(1);
    const tabs = within(page).getByRole('navigation');
    expect(within(tabs).getByRole('link', { current: 'page' }).textContent).toBe(tab);
    return within(tabs);
  }
  return { client, checkActive, sidebar: within(menu) };
}

it('switches all annual and three-year views in one row without expanding the sidebar', async () => {
  const { checkActive, sidebar } = mountNavigation('/planning');
  expect(sidebar.getAllByRole('link').map(link => link.textContent)).toEqual([
    '年度计划', '三年规划', '细腰架构', '产品树', '技术树', '市场总览', '预算编制',
  ]);
  let tabs = checkActive('年度计划', '总览');
  expect(tabs.getAllByRole('link').map(link => link.textContent)).toEqual(['总览', '我的', '目标对照', '支撑资料']);
  for (const [name, href, content] of [
    ['我的', '/planning?tab=my', '暂无本人负责的规划单元。'],
    ['目标对照', '/planning?tab=comparison', '暂无收入目标。'],
    ['支撑资料', '/planning?tab=materials', '暂无已迁入的支撑资料。'],
    ['总览', '/planning', '暂无可用的年度规划。'],
  ]) {
    const link = tabs.getByRole('link', { name });
    expect(link.getAttribute('href')).toBe(href);
    fireEvent.click(link);
    await screen.findByText(content);
    tabs = checkActive('年度计划', name);
  }
  fireEvent.click(sidebar.getByRole('link', { name: '三年规划' }));
  await screen.findByText('收入目标趋势');
  tabs = checkActive('三年规划', '三年目标');
  expect(tabs.getAllByRole('link').map(link => link.textContent)).toEqual(['三年目标', '增量路径']);
  const growth = tabs.getByRole('link', { name: '增量路径' });
  expect(growth.getAttribute('href')).toBe('/planning/targets?tab=growth');
  fireEvent.click(growth);
  await screen.findByRole('searchbox', { name: '筛选对账' });
  const targets = checkActive('三年规划', '增量路径').getByRole('link', { name: '三年目标' });
  expect(targets.getAttribute('href')).toBe('/planning/targets');
  fireEvent.click(targets);
  await screen.findByText('收入目标趋势');
  checkActive('三年规划', '三年目标');
});

it('highlights the three-year link for legacy growth and clears it on leaving', async () => {
  const { checkActive, sidebar } = mountNavigation('/planning/growth?line=P1');
  await screen.findByRole('searchbox', { name: '筛选对账' });
  const target = checkActive('三年规划', '增量路径').getByRole('link', { name: '三年目标' });
  expect(target.getAttribute('href')).toBe('/planning/targets?line=P1');
  fireEvent.click(sidebar.getByRole('link', { name: '年度计划' }));
  await screen.findByText('暂无可用的年度规划。');
  checkActive('年度计划', '总览');
});

it('keeps seven standalone navigation links and highlights the legacy growth view', async () => {
  const client = { request: async ({ url }: { url: string }) => ({
    data: { data: url.endsWith(':units') ? [unit] : { reconciliation: [], sections: [] } },
  }) };
  render(<PlanningWorkbenchView client={client} location={{ pathname: '/planning/growth', search: '', hash: '' }} />);
  const menu = screen.getByRole('navigation', { name: '规划工作台菜单' });
  expect(within(menu).getAllByRole('link')).toHaveLength(7);
  expect(within(menu).getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
    '/planning', '/planning/targets', '/planning/products/architecture', '/planning/products/catalog',
    '/planning/tech-tree', '/planning/markets', '/planning/budget',
  ]);
  expect(within(menu).getByRole('link', { name: '三年规划' }).getAttribute('aria-current')).toBe('page');
  await screen.findByRole('searchbox');
});

it.each([
  ['/planning/settings/mcp-credentials', ''], ['/planning/annual/mcp-guide', ''],
  ['/planning/annual/mcp-credentials', ''], ['/planning', '?credentials=1'],
])('falls back retired MCP credential link %s%s to /planning overview without rendering legacy credentials page', async (pathname, search) => {
  const { client } = workbench(pathname, {
    overview: { years: [2027], lines: [{ id: 'A', name: '甲单元', sections: [], tiers: [], status: 'draft' }] },
  }, search);
  expect(await screen.findByText('甲单元')).toBeTruthy();
  expect(screen.queryByText('MCP 凭证管理')).toBeNull();
  expect(client.request).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'planningWorkbench:mcpCredentials' }));
});

it('opens the annual chapter directory and full row details for a reader', async () => {
  const line = { id: 'IN', name: '乙类产品', scope: 'product_line' };
  const groups = ['参数', '现状', '三年目标', '人力资源', '年度经营', '风险', '评审'];
  const sections = [1, 6, 19, 2, 9, 2, 1].flatMap((count, index) => Array.from({ length: count }, (_, offset) => ({
    ...chapter, number: (index + 1) + '.' + (offset + 1), title: groups[index] + (offset + 1), group: groups[index],
    status: offset === 1 ? '待销售提供' : '待填',
  })));
  const description = '保留完整长文、不截断，并展示所有字段。\n第二行。';
  const readOnly = { ...sections.find(({ number }) => number === '5.7'), providers: ['财务'],
    tables: [{ ...table, editable: false, rows: [{ ...table.rows[0], cells: ['测试科目', description] }] }] };
  const { client } = workbench('/planning/annual/IN', {
    annualWorkspace: { unit: line, sections, owner: '测试负责人', draftCount: 2 },
    annualState: { status: 'draft', version: 0, canSubmit: false },
    chapter: readOnly,
    annualDrafts: { items: [], total: 0, pageSize: 20 },
    annualHistory: { items: [], more: false, pageSize: 20 },
  }, '?section=5.7');
  expect(await screen.findByRole('heading', { name: /乙类产品.*测试负责人/ })).toBeTruthy();
  const directory = screen.getByRole('navigation', { name: '规划目录' });
  expect(within(directory).getAllByRole('heading')).toHaveLength(7);
  expect(within(directory).getAllByRole('link')).toHaveLength(40);
  expect(within(directory).getByRole('link', { name: /年度经营7/ }).getAttribute('aria-current')).toBe('location');
  const progress = screen.getByRole('navigation', { name: '章节进度' });
  expect(within(progress).getAllByRole('link')).toHaveLength(40);
  expect(within(progress).getAllByText('待销售 1')).toHaveLength(5);
  expect(screen.getByRole('button', { name: '上传' })).toHaveProperty('disabled', true);

  fireEvent.click(await screen.findByRole('button', { name: '详情' }));
  const drawer = screen.getByRole('dialog', { name: /行详情/ });
  expect(within(drawer).getByText('金额')).toBeTruthy();
  expect(drawer.querySelector('dd:last-child')?.parentElement?.parentElement?.textContent).toContain(description);
  expect(within(drawer).queryByRole('button', { name: '编辑本行' })).toBeNull();
  fireEvent.click(within(drawer).getByRole('button', { name: '关闭' }));

  fireEvent.click(screen.getByRole('button', { name: '草稿 2' }));
  expect(await screen.findByText('暂无已提交草稿。')).toBeTruthy();
  expect(client.request).toHaveBeenCalledWith(expect.objectContaining({ url: 'planningWorkbench:annualDrafts',
    params: { line: 'IN', page: 1 } }));
});

it('ranks market gaps, switches measure, and expands both axes without inflating totals', async () => {
  const primary: MarketCell = {
    cell_key: 'A|I', application_id: 'A', application_name: '示例研发', industry_id: 'I', industry_name: '汽车',
    global_market_size_yi: 0.025, serviceable_market_size_yi: 5, our_revenue_2025_yi: 0,
    competitor_revenue_allocated_yi: 4, competitor_count: 9, coverage_gap: true, our_solutions_on_sale: 0, our_solutions_planned: 1,
  };
  const { container } = workbench('/planning/markets', {
    marketDetail: { ...primary, solutions: [{ id: 'S', name: '器件规划方案', status: '规划' }],
      parentCompetitors: [{ company_id: 'C', name: '在位对手', allocated_revenue_yi: 4 }] },
    marketCells1: { rows: [primary, { ...primary, cell_key: 'A|J', industry_id: 'J', industry_name: '消费电子', competitor_count: 5 }] },
    marketCells2: { rows: [
      { ...primary, cell_key: 'A.1|I', application_id: 'A.1', application_group_id: 'A', application_name: '甲线器件', serviceable_market_size_yi: 3 },
      { ...primary, cell_key: 'A|I.1', industry_id: 'I.1', industry_group_id: 'I', industry_name: '整车', serviceable_market_size_yi: 2 },
      { ...primary, cell_key: 'A.1|I.1', parent_cell_key: 'A|I', application_id: 'A.1', application_group_id: 'A', application_name: '甲线器件',
        industry_id: 'I.1', industry_group_id: 'I', industry_name: '整车', serviceable_market_size_yi: null, competitor_count: null, coverage_gap: null },
    ] },
  });
  const panel = await screen.findByRole('complementary', { name: '市场缺口' });
  const cell = screen.getByRole('button', { name: '示例研发 × 汽车 · 0.025 亿元 · 缺口' });
  expect(cell.firstElementChild?.textContent).toBe('0.025');
  expect(cell.lastElementChild?.textContent).toBe('△');
  expect(container.querySelector('thead th:last-child')?.textContent).toBe('合计');
  expect(within(panel).getAllByRole('button')[0].textContent).toContain('竞品 9 家');
  fireEvent.click(screen.getByRole('button', { name: /可服务规模/ }));
  fireEvent.click(await screen.findByRole('button', { name: '展开示例研发' }));
  fireEvent.click(screen.getByRole('button', { name: '展开汽车' }));
  fireEvent.click(screen.getByRole('button', { name: /甲线器件 × 整车 · —/ }));
  const drawer = await screen.findByRole('dialog', { name: '甲线器件 × 整车' });
  expect(container.querySelector('.wb-plan-root')?.contains(drawer)).toBe(true);
  expect(await within(drawer).findByText('器件规划方案 · 规划')).toBeTruthy();
  expect(within(drawer).getByText('4 亿元（父格）')).toBeTruthy();
  fireEvent.click(within(drawer).getByRole('button', { name: '关闭市场明细' }));
  expect(container.querySelector('tfoot td:last-child')?.textContent).toBe('10');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '整车' } });
  expect(screen.queryByRole('columnheader', { name: '消费电子' })).toBeNull();
  expect(container.querySelector('tfoot td:last-child')?.textContent).toBe('5');
});

it('shows historical technology statuses and links to the CBB shelf from the page header', async () => {
  const { client } = workbench('/planning/tech-tree', {
    techTree: { domains: [{ id: 'A', name: '示例', technologies: [{ id: 't', name: '示例仿真', statuses: ['需迭代'], subtechnologies: [] }] }],
      platforms: [{ id: 'P', name: '测试平台', technologies: ['示例仿真'] }] },
  });
  expect(await screen.findByText('需迭代')).toBeTruthy();
  expect(screen.getByText('需迭代').getAttribute('data-slot')).toBe('status-pill');
  expect(screen.getByText('需迭代').dataset.tone).toBe('warn');
  expect(screen.getByText('需迭代').closest('[data-slot="badge"]')).toBeNull();
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索技术体系' }), { target: { value: '没有结果' } });
  expect(screen.getByText('没有匹配的记录')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重置' }));
  expect(screen.getByText('1 个领域 · 1 项技术')).toBeTruthy();
  expect(screen.getByRole('link', { name: '查看 CBB 货架' }).getAttribute('href')).toBe('/planning/products/catalog/cbb');
  expect(client.request).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'planningWorkbench:cbb' }));
});

it('links personal todos and opens migrated support documents under the annual tabs', async () => {
  const mine = workbench('/planning', {
    annualMy: { units: [{ unit, chapters: [chapter] }], collaborations: [] },
  }, '?tab=my', false);
  const tabs = screen.getByRole('navigation', { name: '年度计划视图' });
  expect(within(tabs).getAllByRole('link').map((link) => link.textContent)).toEqual(['总览', '我的', '目标对照', '支撑资料']);
  const link = await screen.findByRole('link', { name: '5.7 年度预算' });
  expect(link.getAttribute('href')).toBe('/planning/annual/P1#5.7');
  mine.unmount();
  workbench('/planning', {
    annualMaterials: [{ id: 'guide', kind: 'document', title: '填报手册' }],
    annualMaterial: { title: '填报手册', markdown: `## 填报说明

| 指标 | 口径 |
| --- | --- |
| 收入 | 万元 |` },
  }, '?tab=materials');
  fireEvent.click(await screen.findByRole('button', { name: '填报手册' }));
  const drawer = screen.getByRole('dialog', { name: '填报手册' });
  expect(await within(drawer).findByRole('heading', { name: '填报说明' })).toBeTruthy();
  expect(within(drawer).getByRole('cell', { name: '万元' })).toBeTruthy();
});

it('reserves space for filter and sort controls on narrow planning headings', () => {
  for (const headerName of ['年份', '年度', '负责人', '<第一年', '2027']) {
    expect(sizeHeading({ headerName, width: 68 })).toMatchObject({ wrapHeaderText: false, autoHeaderHeight: true });
    expect(sizeHeading({ headerName, width: 68 }).width).toBeGreaterThanOrEqual(112);
    expect(sizeHeading({ headerName, filter: false }).minWidth).toBeGreaterThanOrEqual(88);
  }
  expect(sizeHeading({ headerName: '年份' }).minWidth).toBeGreaterThan(sizeHeading({ headerName: '年份', filter: false }).minWidth!);
});

it('renders three planned years and a static financial table without grid controls', async () => {
  const years = [2027, 2028, 2029];
  const financial = { ...table, editable: false, rows: Array.from({ length: 4 }, (_, i) =>
    ({ ...table.rows[0], key: 't' + i, cells: ['指标' + i, String(i * 100)] })) };
  const { container } = mount(<TargetsPanel unit={unit} />, { targets: {
    years, actual: { year: 2026, month: 12, revenue: 75, gross: 15 }, positioning: [], financial,
    tiers: years.flatMap(year => [{ year, tier: '达标', amount: 100 }, { year, tier: '挑战', amount: 120 }]),
  } });
  const chart = await screen.findByRole('region', { name: '三年收入目标图' });
  expect(chart.dataset.chartType).toBe('line');
  expect(chart.querySelectorAll('[data-slot="chart-point"]')).toHaveLength(6);
  expect([...chart.querySelectorAll('polyline')].map(line => line.getAttribute('stroke'))).toEqual(['var(--chart-1)', 'var(--chart-2)']);
  const financialTable = screen.getByRole('table', { name: '财务目标' });
  expect(financialTable.querySelectorAll('tbody tr')).toHaveLength(4);
  expect(financialTable.querySelector('button')).toBeNull();
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(container.querySelector('[data-slot="card"] [data-slot="card"]')).toBeNull();
  fireEvent.mouseDown(screen.getByRole('tab', { name: '情景调速' }), { button: 0 });
  expect(container.querySelector('polyline')?.getAttribute('stroke')).toBe('var(--chart-3)');
  expect(container.querySelector('[role="graphics-symbol"]')?.getAttribute('aria-label')).toContain('110');
});

it('keeps a single catalog tab row and one active sidebar link on line changes and shelf round trips', async () => {
  const { client, checkActive, sidebar } = mountNavigation('/planning/products/catalog');
  const lines = await screen.findByRole('combobox', { name: '目录产品线' });
  expect(lines.textContent).toContain('L1');
  await chooseOption('目录产品线', 'L2 乙线');
  expect(lines.textContent).toContain('L2');
  expect(client.request).toHaveBeenCalledWith(expect.objectContaining({
    url: 'planningWorkbench:catalog', params: { productLine: 'L2' },
  }));
  const tabs = checkActive('产品树', '产品树');
  expect(tabs.getAllByRole('link').map(link => link.textContent)).toEqual(['产品树', 'CBB 货架']);
  const shelf = tabs.getByRole('link', { name: 'CBB 货架' });
  expect(shelf.getAttribute('href')).toBe('/planning/products/catalog/cbb');
  fireEvent.click(shelf);
  await screen.findByRole('search', { name: '查询核心 CBB' });
  expect(screen.queryByRole('combobox', { name: '目录产品线' })).toBeNull();
  const tree = checkActive('产品树', 'CBB 货架').getByRole('link', { name: '产品树' });
  expect(tree.getAttribute('href')).toBe('/planning/products/catalog');
  fireEvent.click(tree);
  await screen.findByRole('combobox', { name: '目录产品线' });
  checkActive('产品树', '产品树');
  fireEvent.click(sidebar.getByRole('link', { name: '年度计划' }));
  await screen.findByText('暂无可用的年度规划。');
  checkActive('年度计划', '总览');
});

it('traces both directions without crossing sibling branches, filters and ranks distinct systems', async () => {
  const node = (kind: string, id: string, name: string, links: string[] = []) =>
    ({ kind, id, name, links, platforms: [], parent: null, note: '', status: '' });
  const baseline = [
    node('application', 'A', '应用甲', ['family:F']),
    { ...node('family', 'F', '系列甲'), platforms: ['P'] },
    { ...node('system', 'S1', '整机一', ['cbb:C1']), parent: 'F' },
    { ...node('system', 'S2', '整机二'), parent: 'F' },
    node('platform', 'P', '共用平台', ['cbb:C1']),
    node('cbb', 'C2', '独用部件', ['system:S2']),
    node('cbb', 'C1', '通用部件', ['core_tech:T']),
    node('core_tech', 'T', '底层算法'),
  ];
  mount(<ArchitecturePanel path="/planning/products/architecture/line1" />, {
    architecture: { baseline, owner: { counts: {}, nodes: [] }, revision: 1 },
  });
  const browser = await screen.findByRole('region', { name: '细腰架构' });
  expect(within(browser).getAllByRole('heading')).toHaveLength(7);
  expect(screen.getByRole('button', { name: '细腰图' }).getAttribute('aria-pressed')).toBe('true');
  const button = (name: string) => within(browser).getByRole('button', { name });
  expect(button('通用部件').textContent).not.toContain('支撑');
  expect(button('独用部件').textContent).not.toContain('支撑');
  fireEvent.mouseOver(button('通用部件'));
  const preview = await screen.findByText('上游 5 · 下游 1');
  expect(preview.closest('.sw-hover-card')?.textContent).toContain('归属');
  expect(preview.closest('.sw-hover-card')?.textContent).toContain('支撑产品 · 2 款');
  fireEvent.click(button('通用部件'));
  const sheet = screen.getByRole('dialog', { name: '通用部件' });
  expect(screen.queryByText('上游 5 · 下游 1')).toBeNull();
  expect(within(sheet).getByText('关联链路')).toBeTruthy();
  expect(sheet.textContent).toContain('支撑 2 款');
  expect(sheet.textContent).toContain('应用甲');
  expect(sheet.textContent).toContain('底层算法');
  expect(sheet.textContent).not.toContain('独用部件');
  expect(screen.getByRole('heading', { name: '通用部件' })).toBeTruthy();
  fireEvent.click(within(sheet).getByRole('button', { name: '关闭详情' }));
  for (const name of ['应用甲', '整机一', '整机二', '共用平台', '通用部件', '底层算法']) {
    expect(button(name).dataset.related).toBe('true');
  }
  expect(button('独用部件').dataset.related).toBe('false');
  fireEvent.click(button('独用部件'));
  fireEvent.click(screen.getByRole('button', { name: '关闭详情' }));
  expect(button('整机一').dataset.related).toBe('false');
  expect(screen.queryByRole('button', { name: '清除高亮' })).toBeNull();
  fireEvent.click(browser);
  expect(button('整机一').dataset.related).toBeUndefined();
  fireEvent.change(screen.getByLabelText('筛选节点'), { target: { value: 'c1' } });
  expect(within(browser).getAllByRole('button')).toEqual([button('通用部件')]);
  fireEvent.click(screen.getByRole('button', { name: '重置' }));
  await chooseFacet('节点类型', /^CBB/, /^核心技术/);
  expect(within(browser).getAllByRole('button')).toHaveLength(3);
  expect(button('底层算法')).toBeTruthy();
  expect(button('通用部件')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重置' }));
  fireEvent.click(screen.getByRole('button', { name: '复用排行' }));
  const rows = within(screen.getByRole('list', { name: '复用排行' })).getAllByRole('listitem');
  expect(rows.map(item => item.querySelector('progress')?.value)).toEqual([2, 2, 1]);
  expect(rows[0].textContent).toContain('支撑 2 款');
  expect(rows[2].textContent).toContain('支撑 1 款');
  expect(rows[1].textContent).toContain('整机一');
  expect(rows[1].textContent).toContain('整机二');
});

it('expands technology rows, filters descendants with ancestors and shows linked product counts', async () => {
  workbench('/planning/tech-tree', {
    techTree: { domains: [{ id: 'D', name: '控制领域', technologies: [
      { id: 'T', name: '控制技术', statuses: ['已成熟', '规划方向'], productCount: 2, subtechnologies: [
        { id: 'S1', name: '信号校准' }, { id: 'S2', name: '信号采样' },
      ] },
      { id: 'U', name: '其他方向', statuses: [], subtechnologies: [] },
    ] }], platforms: [] }, cbb: { available: false, items: [] },
  });
  const table = within(await screen.findByRole('treegrid', { name: '技术体系' }));
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const countCell = table.getByRole('gridcell', { name: '2' });
  expect(countCell.getAttribute('align')).toBe('right');
  click('收至一级');
  expect(table.queryByText('控制技术')).toBeNull();
  click('收至二级');
  expect(table.getByText('控制技术')).toBeTruthy();
  expect(table.queryByText('信号采样')).toBeNull();
  click('展开全部');
  expect(table.getByText('已成熟').dataset.tone).toBe('ok');
  expect(table.getByText('规划方向').dataset.tone).toBe('info');
  expect(table.getByText('待评价').dataset.tone).toBe('quiet');
  const statusContainer = table.getByText('已成熟').closest('.plan-tech-status');
  expect(statusContainer?.querySelectorAll('.sw-status-pill')).toHaveLength(2);
  await toggleColumn('掌握状态', '显示');
  expect(table.queryByText('掌握状态')).toBeNull();
  expect(table.queryByText('已成熟')).toBeNull();
  await toggleColumn('掌握状态', '显示');
  expect(table.getByText('已成熟')).toBeTruthy();
  click('收起控制技术');
  expect(table.queryByText('信号校准')).toBeNull();
  click('展开控制技术');
  expect(table.getByText('信号校准')).toBeTruthy();
  click('收至一级');
  expect(table.queryByText('控制技术')).toBeNull();
  click('展开全部');
  expect(table.getByText('信号采样')).toBeTruthy();
  click('收至一级');
  fireEvent.change(screen.getByLabelText('搜索技术体系'), { target: { value: '校准' } });
  const filteredTable = within(screen.getByRole('treegrid', { name: '技术体系' }));
  expect(filteredTable.getByText('信号校准')).toBeTruthy();
  expect(filteredTable.getByText('控制领域')).toBeTruthy();
  expect(filteredTable.queryByText('信号采样')).toBeNull();
  expect(filteredTable.queryByText('其他方向')).toBeNull();
});

async function chooseFacet(title: string, ...options: RegExp[]) {
  fireEvent.click(screen.getByRole('button', { name: title, expanded: false }));
  const menu = await screen.findByRole('dialog', { name: title });
  for (const name of options) fireEvent.click(within(menu).getByRole('option', { name }));
  fireEvent.keyDown(menu, { key: 'Escape' });
  await waitFor(() => expect(menu.isConnected).toBe(false));
}

async function toggleColumn(name: string, trigger = '显示列') {
  fireEvent.keyDown(screen.getByRole('button', { name: trigger }), { key: 'Enter' });
  const item = await screen.findByRole('menuitemcheckbox', { name });
  const before = item.getAttribute('aria-checked');
  fireEvent.click(item);
  expect(item.getAttribute('aria-checked')).toBe(before === 'true' ? 'false' : 'true');
  fireEvent.keyDown(item, { key: 'Escape' });
  await waitFor(() => expect(item.isConnected).toBe(false));
}

it('limits the product tree by level and hides model attributes without losing the leaf', async () => {
  const baseline = {
    families: [{ code: 'F', name: '测试类' }],
    series: [{ id: 'S', family: 'F', name: '测试系列' }],
    products: [{ id: 'P', name: '样例型号', family: 'F', series: 'S', code: 'X-1', status: '规划方向', maturity: 'M1' }],
  };
  mount(<ProductsPanel path="/planning/products/catalog" params={new URLSearchParams()} container={document.body} />, {
    catalog: { ...baseline, baseline, counts: { added: 0, changed: 0, removed: 0 } },
  });
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  expect((await screen.findByText('规划方向')).dataset.tone).toBe('info');
  click('收至二级');
  expect(screen.getByText('测试类')).toBeTruthy();
  expect(screen.queryByText('测试系列')).toBeNull();
  click('收至三级');
  expect(screen.getByText('测试系列')).toBeTruthy();
  expect(screen.queryByText('样例型号')).toBeNull();
  click('展开全部');
  expect(screen.getByText('X-1')).toBeTruthy();
  await toggleColumn('型号编码', '显示');
  expect(screen.queryByText('X-1')).toBeNull();
  expect(screen.getByText('样例型号')).toBeTruthy();
  click('收至一级');
  expect(screen.queryByText('测试类')).toBeNull();
  fireEvent.change(screen.getByLabelText('搜索产品树'), { target: { value: 'X-1' } });
  expect(screen.getByText('样例型号')).toBeTruthy();
  expect(screen.queryByText('X-1')).toBeNull();
});

it('renders the static target comparison table without toolbar chrome while right-aligning numeric columns', async () => {
  const rows = ['达标', '挑战'].map((tier, index) => ({
    tier, year: 2027, values: [{ amount: 20 + index }], company: { amount: 30 + index, prefill: true },
    total: { amount: 20 + index }, difference: { amount: -10 },
  }));
  workbench('/planning', { targetComparison: { lines: [unit], rows } }, '?tab=comparison');
  const comparison = within(await screen.findByRole('table', { name: '达标与挑战目标对照' }));
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(screen.queryByRole('button', { name: /^情景/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /显示/ })).toBeNull();
  expect(comparison.getByText('达标')).toBeTruthy();
  expect(comparison.getByText('挑战')).toBeTruthy();
  expect(comparison.getAllByText('预填')[0].dataset.tone).toBe('info');
  expect(comparison.getAllByText('21')).toHaveLength(2);
  for (const header of ['公司目标', unit.name, '产线合计', '差额']) {
    expect(comparison.getByRole('columnheader', { name: header }).getAttribute('align')).toBe('right');
  }
});

it('filters an annual chapter without changing row identity or the fields in its detail sheet', async () => {
  const fillerRow = (index: number) => ({
    ...table.rows[0],
    key: `f${index}`,
    cells: [`附加科目${index}`, '已成熟', '团队', '10', '20', '正常'],
    locked: [true, false, false, false, false, false],
    stored: [false, false, false, false, false, false],
    marks: [null, null, null, null, null, null],
  });
  const ledger = {
    ...table,
    columns: ['科目', '状态', '责任方', '2026年', '2027年', '备注'],
    rows: [
      {
        ...table.rows[0],
        cells: ['科目甲', '已成熟', '产线A', '100', '120', '基线'],
        locked: [true, false, false, false, false, false],
        stored: [false, false, false, false, false, false],
        marks: [null, null, null, null, null, null],
      },
      {
        ...table.rows[0],
        key: 't1',
        cells: ['科目乙', '未掌握', '产线B', '50', '80', '待补齐'],
        locked: [true, false, false, false, false, false],
        stored: [false, false, false, false, false, false],
        marks: [null, null, null, null, null, null],
      },
      ...Array.from({ length: 9 }, (_, index) => fillerRow(index + 1)),
    ],
  };
  workbench('/planning/annual/P1', {
    annualWorkspace: { unit, sections: [chapter], draftCount: 0 },
    annualState: { status: 'draft', version: 0 }, chapter: { ...chapter, tables: [ledger] },
  });
  const grid = await screen.findByRole('region', { name: ledger.name });
  await chooseFacet('状态', /^未掌握/);
  expect(grid.textContent).not.toContain('科目甲');
  expect(within(grid).getByText('未掌握').dataset.tone).toBe('danger');
  await toggleColumn('状态');
  expect(within(grid).queryByText('未掌握')).toBeNull();
  fireEvent.click(within(grid).getByRole('button', { name: '详情' }));
  const detail = screen.getByRole('dialog', { name: /行详情/ });
  expect(within(detail).getByText('科目乙')).toBeTruthy();
  expect(within(detail).getByText('未掌握')).toBeTruthy();
});

it('renders seven-layer hourglass diagrams for company and line views with connectors, deduplication, product-line waist and accurate product counts', async () => {
  const node = (kind: string, id: string, name: string, extra: Record<string, unknown> = {}) => ({
    kind, id, name, links: [], platforms: [], parent: null, note: '', status: '', ...extra,
  });
  const line1Baseline = [
    node('industry_group', 'IG1', '汽车行业'),
    node('industry', 'I1', '整车', { parent: 'IG1', links: ['application:A1'] }),
    node('industry', 'I2', '电驱', { parent: 'IG1' }),
    node('industry', 'I3', '底盘', { parent: 'IG1' }),
    node('industry', 'I4', '车身', { parent: 'IG1' }),
    node('industry', 'I5', '热管理', { parent: 'IG1' }),
    node('industry_group', 'IG2', '能源行业'),
    node('industry', 'I6', '储能', { parent: 'IG2' }),
    node('application_group', 'AG1', '量产测试'),
    node('application', 'A1', '产线终检', { parent: 'AG1', links: ['family:F1'] }),
    node('family', 'F1', '分析系列', { platforms: ['P1'], status: '规划中' }),
    node('system', 'S1', '主控整机', { parent: 'F1', status: '规划中' }),
    node('asset', 'AS1', '标定工装', { parent: 'F1', status: '规划中' }),
    node('asset', 'AS2', '直连传感器', { parent: 'F1', platforms: ['P1'] }),
    node('platform', 'P1', '通用平台', { links: ['cbb:C1'], productCount: 0 }),
    node('cbb', 'C1', '采集板卡', { status: '规划中', links: ['tech_platform:TP1'], productCount: 0 }),
    node('tech_platform', 'TP1', '算法平台', { links: ['core_tech:CT1'], productCount: 0 }),
    node('core_tech', 'CT1', '核心声学算法'),
  ];
  const line2Baseline = [
    node('industry_group', 'IG2', '能源行业'),
    node('industry', 'I6', '储能', { parent: 'IG2', links: ['application:A2'] }),
    node('application_group', 'AG2', '储能监测'),
    node('application', 'A2', '电站巡检', { parent: 'AG2', links: ['family:F2'] }),
    node('family', 'F2', '巡检系列', { platforms: ['P2'] }),
    node('system', 'S2', '巡检整机', { parent: 'F2' }),
    node('platform', 'P2', '巡检平台', { links: ['cbb:c1 '] }),
    // Cross-line duplicates: normalized id match for CBB, different id + same name (with space) for tech_platform & core_tech
    node('cbb', 'c1 ', '采集板卡', { links: ['tech_platform:L2-TP1'] }),
    node('tech_platform', 'L2-TP1', '算法 平台', { links: ['core_tech:L2-CT1'] }),
    node('core_tech', 'L2-CT1', '核心声学算法'),
  ];

  // Verify graph deduplication & products() counting across lines
  const companyData = [
    { view: 'line1', architecture: { baseline: line1Baseline, owner: { counts: { added: 0, changed: 0, removed: 0, stale: 0, total: 0 }, nodes: [], stale: [] }, revision: 1 } },
    { view: 'line2', architecture: { baseline: line2Baseline, owner: { counts: { added: 0, changed: 0, removed: 0, stale: 0, total: 0 }, nodes: [], stale: [] }, revision: 1 } },
  ];
  const merged = architectureGraph(companyData as never, 'baseline');
  expect(merged.nodes.filter(item => item.kind === 'cbb')).toHaveLength(1);
  expect(merged.nodes.filter(item => item.kind === 'tech_platform')).toHaveLength(1);
  expect(merged.nodes.filter(item => item.kind === 'core_tech')).toHaveLength(1);
  const mergedCbb = merged.nodes.find(item => item.kind === 'cbb')!;
  const mergedTechPlatform = merged.nodes.find(item => item.kind === 'tech_platform')!;
  const line1Platform = merged.nodes.find(item => item.kind === 'platform' && item.id === 'P1')!;
  expect(mergedCbb.views).toEqual(['line1', 'line2']);
  // P1 supports system S1 + directly-linked asset AS2 (does not double-count family-only AS1)
  expect(merged.products(line1Platform).map(item => item.id).sort()).toEqual(['AS2', 'S1']);
  // Cross-line CBB & tech_platform aggregate S1, AS2 (line1) and S2 (line2)
  expect(merged.products(mergedCbb).map(item => item.id).sort()).toEqual(['AS2', 'S1', 'S2']);
  expect(merged.products(mergedTechPlatform).map(item => item.id).sort()).toEqual(['AS2', 'S1', 'S2']);

  // Company view: 7 layers with exact widths, 6 trapezoid connectors, family-only layer 3, product-line waist layer 4, zero bottom duplicates, no "支撑 0 款" badge
  const { unmount } = mount(<ArchitecturePanel path="/planning/products/architecture" />, {
    companyArchitecture: companyData,
  });
  const companyRegion = await screen.findByRole('region', { name: '细腰架构' });
  const companySections = [...companyRegion.querySelectorAll<HTMLElement>('section.plan-waist-layer')];
  expect(companySections.map(el => el.getAttribute('aria-label'))).toEqual([
    '行业', '应用', '产品类', '产品线', 'CBB', '技术平台', '核心技术',
  ]);
  expect(companySections.map(el => el.querySelector<HTMLElement>('.plan-waist-box')?.style.width)).toEqual([
    '100%', '75%', '62.5%', '50%', '76%', '88%', '100%',
  ]);
  expect(companySections[3].dataset.waist).toBe('true');
  expect(companySections[4].querySelector('h2')?.getAttribute('title')).toBe('共用基础模块：几条产品线共用的板卡、结构件和工装');

  const companyConnectors = [...companyRegion.querySelectorAll<HTMLElement>('.plan-waist-connector')];
  expect(companyConnectors).toHaveLength(6);
  expect(companyConnectors[0].querySelector('polygon')?.getAttribute('points')).toBe('0,0 100,0 87.5,22 12.5,22');
  expect(companyConnectors[2].querySelector('polygon')?.getAttribute('points')).toBe('18.75,0 81.25,0 75,22 25,22');
  expect(companyConnectors[3].querySelector('polygon')?.getAttribute('points')).toBe('25,0 75,0 88,22 12,22');

  // > 4 items in industry_group enables scrollable subgrid
  expect(companySections[0].querySelector('[data-scrollable="true"]')).toBeTruthy();

  // Company view layer 3 renders only family cards grouped by product line, NEVER system or asset
  expect(within(companySections[2]).getByRole('button', { name: '分析系列' })).toBeTruthy();
  expect(within(companySections[2]).getByRole('button', { name: '巡检系列' })).toBeTruthy();
  expect(within(companySections[2]).queryByRole('button', { name: '主控整机' })).toBeNull();
  expect(within(companySections[2]).queryByRole('button', { name: '标定工装' })).toBeNull();
  expect(within(companySections[6]).queryByRole('button', { name: '标定工装' })).toBeNull();

  // Company view layer 4 (waist) renders product line cards, NEVER platform cards
  const waistButtons = within(companySections[3]).getAllByRole('button');
  expect(waistButtons.map(el => el.getAttribute('aria-label'))).toEqual(['甲线', '乙线']);
  expect(within(companySections[3]).queryByRole('button', { name: '通用平台' })).toBeNull();

  // Bottom 3 layers have zero cross-line duplicates
  expect(within(companySections[4]).getAllByRole('button', { name: '采集板卡' })).toHaveLength(1);
  expect(within(companySections[5]).getAllByRole('button', { name: '算法平台' })).toHaveLength(1);
  expect(within(companySections[6]).getAllByRole('button', { name: '核心声学算法' })).toHaveLength(1);

  // Waist diagram mode never renders "支撑 0 款" or any "支撑 N 款" badge
  expect(companyRegion.textContent).not.toContain('支撑 0 款');
  expect(companyRegion.textContent).not.toContain('支撑');

  // 规划中 badge uses info tone
  const plannedPill = within(companySections[2]).getByText('规划中');
  expect(plannedPill.dataset.tone).toBe('info');

  // Clicking a product line waist card highlights its upstream/downstream chain, dims other line, and links to single-line view
  fireEvent.click(within(companySections[3]).getByRole('button', { name: '甲线' }));
  const lineSheet = screen.getByRole('dialog', { name: '甲线' });
  expect(within(lineSheet).getByRole('link', { name: '进入甲线视图' }).getAttribute('href')).toBe('/planning/products/architecture/line1');
  fireEvent.click(within(lineSheet).getByRole('button', { name: '关闭详情' }));
  expect(screen.getByRole('link', { name: '进入甲线视图' }).getAttribute('href')).toBe('/planning/products/architecture/line1');
  expect(within(companySections[3]).getByRole('button', { name: '甲线' }).getAttribute('aria-pressed')).toBe('true');
  expect(within(companySections[3]).getByRole('button', { name: '乙线' }).dataset.dimmed).toBe('true');
  expect(within(companyRegion).getByRole('button', { name: '汽车行业' }).dataset.related).toBe('true');
  expect(within(companyRegion).getByRole('button', { name: '分析系列' }).dataset.related).toBe('true');
  expect(within(companyRegion).getByRole('button', { name: '采集板卡' }).dataset.related).toBe('true');
  expect(within(companyRegion).getByRole('button', { name: '核心声学算法' }).dataset.related).toBe('true');
  expect(within(companyRegion).getByRole('button', { name: '巡检系列' }).dataset.dimmed).toBe('true');
  expect(within(companyRegion).getByRole('button', { name: '能源行业' }).dataset.dimmed).toBe('true');

  // Clicking deduplicated core_tech highlights BOTH product lines
  fireEvent.click(within(companySections[6]).getByRole('button', { name: '核心声学算法' }));
  fireEvent.click(screen.getByRole('button', { name: '关闭详情' }));
  expect(within(companySections[3]).getByRole('button', { name: '甲线' }).dataset.related).toBe('true');
  expect(within(companySections[3]).getByRole('button', { name: '乙线' }).dataset.related).toBe('true');

  // Blank click clears selection
  fireEvent.click(companyRegion);
  expect(within(companyRegion).getByRole('button', { name: '能源行业' }).dataset.dimmed).toBeUndefined();
  unmount();

  // Single line view: 7 layers with line-specific labels & widths, asset placement, scrollable >12 family items, platform waist
  const extraAssets = Array.from({ length: 12 }, (_, index) =>
    node('asset', `EX${index + 1}`, `扩展配套${index + 1}`, { parent: 'F1' }),
  );
  mount(<ArchitecturePanel path="/planning/products/architecture/line1" />, {
    architecture: { baseline: [...line1Baseline, ...extraAssets], owner: { counts: { added: 0, changed: 0, removed: 0 }, nodes: [] }, revision: 1 },
  });
  const lineRegion = await screen.findByRole('region', { name: '细腰架构' });
  const lineSections = [...lineRegion.querySelectorAll<HTMLElement>('section.plan-waist-layer')];
  expect(lineSections.map(el => el.getAttribute('aria-label'))).toEqual([
    '行业', '应用', '产品类/系列', '产品平台', 'CBB', '技术平台', '核心技术',
  ]);
  expect(lineSections.map(el => el.querySelector<HTMLElement>('.plan-waist-box')?.style.width)).toEqual([
    '100%', '80%', '68%', '52%', '74%', '88%', '100%',
  ]);
  expect(lineSections[3].dataset.waist).toBe('true');
  expect(lineRegion.querySelectorAll('.plan-waist-connector')).toHaveLength(6);
  expect(within(lineSections[2]).getByRole('button', { name: '标定工装' })).toBeTruthy();
  expect(lineSections[2].querySelector('[data-scrollable="true"]')).toBeTruthy();
  expect(within(lineSections[3]).getByRole('button', { name: '通用平台' })).toBeTruthy();
  expect(lineRegion.textContent).not.toContain('支撑 0 款');
  expect(within(lineSections[3]).getByRole('button', { name: '通用平台' }).textContent).not.toContain('支撑');
});

it('deduplicates same-name cross-line industry/application groups with different ids and highlights middle nodes bidirectionally', async () => {
  const node = (kind: string, id: string, name: string, extra: Record<string, unknown> = {}) => ({
    kind, id, name, links: [], platforms: [], parent: null, note: '', status: '', ...extra,
  });
  const line1Baseline = [
    node('industry_group', 'IG-CE-1', '消费电子'),
    node('industry', 'I-PHONE-1', '智能手机', { parent: 'IG-CE-1', links: ['application:A-TERM-1'] }),
    node('industry', 'I-AUDIO-1', '音频终端', { parent: 'IG-CE-1' }),
    node('application_group', 'AG-TEST-1', '终端测试'),
    node('application', 'A-TERM-1', '声学终检', { parent: 'AG-TEST-1', links: ['family:F1'] }),
    node('family', 'F1', '分析系列', { platforms: ['P1'] }),
    node('system', 'S1', '主控整机', { parent: 'F1' }),
    node('asset', 'AS1', '标定工装', { parent: 'F1' }),
    node('asset', 'AS2', '直连传感器', { parent: 'F1', platforms: ['P1'] }),
    node('platform', 'P1', '通用平台', { links: ['cbb:C1'] }),
    node('cbb', 'C1', '采集板卡', { links: ['tech_platform:TP1'] }),
    node('tech_platform', 'TP1', '算法平台', { links: ['core_tech:CT1'] }),
    node('core_tech', 'CT1', '核心声学算法'),
  ];
  const line2Baseline = [
    // Different IDs, same normalized names (with extra whitespace)
    node('industry_group', 'IG-CE-2', '消费 电子'),
    node('industry', 'I-PHONE-2', '智能 手机', { parent: 'IG-CE-2', links: ['application:A-TERM-2'] }),
    node('industry', 'I-WATCH-2', '智能手表', { parent: 'IG-CE-2', links: ['application:A-WEAR-2'] }),
    node('application_group', 'AG-TEST-2', '终端 测试'),
    node('application', 'A-TERM-2', '声学终检', { parent: 'AG-TEST-2', links: ['family:F2'] }),
    node('application', 'A-WEAR-2', '穿戴测试', { parent: 'AG-TEST-2', links: ['family:F2'] }),
    node('family', 'F2', '巡检系列', { platforms: ['P2'] }),
    node('system', 'S2', '巡检整机', { parent: 'F2' }),
    node('platform', 'P2', '巡检平台', { links: ['cbb:C1'] }),
    node('cbb', 'C1', '采集板卡', { links: ['tech_platform:TP1'] }),
    node('tech_platform', 'TP1', '算法平台', { links: ['core_tech:CT1'] }),
    node('core_tech', 'CT1', '核心声学算法'),
  ];

  const companyData = [
    { view: 'line1', architecture: { baseline: line1Baseline, owner: { counts: { added: 0, changed: 0, removed: 0, stale: 0, total: 0 }, nodes: [], stale: [] }, revision: 1 } },
    { view: 'line2', architecture: { baseline: line2Baseline, owner: { counts: { added: 0, changed: 0, removed: 0, stale: 0, total: 0 }, nodes: [], stale: [] }, revision: 1 } },
  ];

  // 1. Graph-level deduplication of industry_group, application_group, and their child items
  const merged = architectureGraph(companyData as never, 'baseline');
  const industryGroups = merged.nodes.filter(item => item.kind === 'industry_group');
  const applicationGroups = merged.nodes.filter(item => item.kind === 'application_group');
  expect(industryGroups).toHaveLength(1);
  expect(industryGroups[0].id).toBe('IG-CE-1');
  expect(industryGroups[0].views).toEqual(['line1', 'line2']);
  expect(applicationGroups).toHaveLength(1);
  expect(applicationGroups[0].id).toBe('AG-TEST-1');
  expect(applicationGroups[0].views).toEqual(['line1', 'line2']);

  // Duplicate child item merged, unique child item remapped to kept group id
  const industries = merged.nodes.filter(item => item.kind === 'industry');
  expect(industries.map(item => item.name).sort()).toEqual(['智能手机', '智能手表', '音频终端']);
  expect(industries.every(item => item.parent === 'IG-CE-1')).toBe(true);
  const applications = merged.nodes.filter(item => item.kind === 'application');
  expect(applications.map(item => item.name).sort()).toEqual(['声学终检', '穿戴测试']);
  expect(applications.every(item => item.parent === 'AG-TEST-1')).toBe(true);

  // Company view DOM renders exactly 1 column for 消费电子 & 1 column for 终端测试, without inline single-row column forcing
  const { unmount } = mount(<ArchitecturePanel path="/planning/products/architecture" />, {
    companyArchitecture: companyData,
  });
  const companyRegion = await screen.findByRole('region', { name: '细腰架构' });
  expect(companyRegion.classList.contains('plan-waist-diagram')).toBe(true);
  const companySections = [...companyRegion.querySelectorAll<HTMLElement>('section.plan-waist-layer')];
  expect(within(companySections[0]).getAllByRole('button', { name: '消费电子' })).toHaveLength(1);
  expect(within(companySections[0]).getAllByRole('button', { name: '智能手机' })).toHaveLength(1);
  expect(within(companySections[0]).getByRole('button', { name: '智能手表' })).toBeTruthy();
  expect(companySections[0].querySelectorAll('.plan-waist-group')).toHaveLength(1);
  expect(companySections[0].querySelector<HTMLElement>('.plan-waist-columns')?.style.gridTemplateColumns).toBe('');
  expect(within(companySections[1]).getAllByRole('button', { name: '终端测试' })).toHaveLength(1);
  expect(within(companySections[1]).getAllByRole('button', { name: '声学终检' })).toHaveLength(1);
  expect(within(companySections[1]).getByRole('button', { name: '穿戴测试' })).toBeTruthy();
  expect(companySections[1].querySelectorAll('.plan-waist-group')).toHaveLength(1);

  // Clicking merged 消费电子 group highlights both product lines via merged connections
  fireEvent.click(within(companySections[0]).getByRole('button', { name: '消费电子' }));
  fireEvent.click(screen.getByRole('button', { name: '关闭详情' }));
  expect(within(companySections[3]).getByRole('button', { name: '甲线' }).dataset.related).toBe('true');
  expect(within(companySections[3]).getByRole('button', { name: '乙线' }).dataset.related).toBe('true');
  unmount();

  // 2. Single-line view: clicking middle-layer family / system / asset nodes highlights BOTH upstream and downstream
  const singleGraph = architectureGraph([{ view: 'line1', architecture: { baseline: line1Baseline, owner: { counts: { added: 0, changed: 0, removed: 0, stale: 0, total: 0 }, nodes: [], stale: [] }, revision: 1 } }] as never, 'baseline');
  for (const id of ['F1', 'S1', 'AS1', 'AS2']) {
    const target = singleGraph.nodes.find(item => item.id === id)!;
    const tracedIds = new Set([...singleGraph.trace(target)].map(item => item.id));
    for (const expectedId of ['IG-CE-1', 'I-PHONE-1', 'AG-TEST-1', 'A-TERM-1', 'P1', 'C1', 'TP1', 'CT1']) {
      expect(tracedIds.has(expectedId), `trace(${id}) should include ${expectedId}`).toBe(true);
    }
  }

  mount(<ArchitecturePanel path="/planning/products/architecture/line1" />, {
    architecture: { baseline: line1Baseline, owner: { counts: { added: 0, changed: 0, removed: 0 }, nodes: [] }, revision: 1 },
  });
  const lineRegion = await screen.findByRole('region', { name: '细腰架构' });
  for (const label of ['分析系列', '主控整机', '标定工装', '直连传感器']) {
    fireEvent.click(within(lineRegion).getByRole('button', { name: label }));
    fireEvent.click(screen.getByRole('button', { name: '关闭详情' }));
    for (const relatedName of ['消费电子', '智能手机', '终端测试', '声学终检', '通用平台', '采集板卡', '算法平台', '核心声学算法']) {
      expect(within(lineRegion).getByRole('button', { name: relatedName }).dataset.related, `${label} -> ${relatedName}`).toBe('true');
    }
  }
});
