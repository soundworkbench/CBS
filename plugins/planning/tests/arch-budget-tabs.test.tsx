// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ARCHITECTURE_VIEWS } from '../src/shared/legacy/architecture-version';
import type { Chapter, SectionSummary, Table, Unit } from '../src/shared/panels';
import { ApiContext, planningApi } from '../src/client/api';
import { ArchitecturePanel } from '../src/client/panels/Architecture';
import { BudgetPanel } from '../src/client/panels/Budget';
import { categories, isConfirmationStatus } from '../src/client/budget-categories';

vi.mock('ag-grid-react', () => ({
  AgGridReact: ({ rowData }: { rowData: object[] }) => <output>{JSON.stringify(rowData)}</output>,
}));

Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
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

const boundaries: HTMLElement[] = [];
function createBoundary() {
  const el = document.createElement('div');
  el.className = 'wb-plan-root';
  document.body.append(el);
  boundaries.push(el);
  return el;
}

afterEach(() => {
  cleanup();
  while (boundaries.length) boundaries.pop()?.remove();
});

function mount(element: React.ReactElement, data: Record<string, unknown>) {
  const request = vi.fn(async ({ url, params }: { url: string; params?: object }) => {
    const action = url.split(':').at(-1)!;
    const value = data[action];
    if (typeof value === 'function') return { data: { data: value(params) } };
    return { data: { data: value } };
  });
  const view = render(<ApiContext.Provider value={planningApi({ request })}>{element}</ApiContext.Provider>);
  return { request, ...view };
}

async function chooseOption(label: string, name: RegExp | string) {
  fireEvent.keyDown(screen.getByRole('combobox', { name: label }), { key: 'ArrowDown' });
  const option = await screen.findByRole('option', { name });
  fireEvent.pointerMove(option);
  fireEvent.pointerDown(option);
  fireEvent.pointerUp(option);
  fireEvent.click(option);
}

async function chooseFacet(title: string, ...options: RegExp[]) {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(title), expanded: false }));
  const menu = await screen.findByRole('dialog', { name: title });
  for (const name of options) fireEvent.click(within(menu).getByRole('option', { name }));
  fireEvent.keyDown(menu, { key: 'Escape' });
  await waitFor(() => expect(menu.isConnected).toBe(false));
}

const node = (kind: string, id: string, name: string, extra: Record<string, unknown> = {}) => ({
  kind, id, name, links: [], platforms: [], parent: null, note: '', status: '', ...extra,
});
const emptyOwner = { counts: { added: 0, changed: 0, removed: 0, stale: 0, total: 0 }, nodes: [], stale: [] };

it('uses an 架构范围 Select instead of >4 RouteTabs and navigates to matching company/line routes', async () => {
  const navigate = vi.fn();
  const companyData = [
    { view: 'line1', architecture: { baseline: [node('cbb', 'C1', '通用部件')], owner: emptyOwner, revision: 1 } },
  ];
  const { container, rerender } = mount(
    <ArchitecturePanel path="/planning/products/architecture" navigate={navigate} />,
    { companyArchitecture: companyData, architecture: { baseline: [node('cbb', 'C1', '通用部件')], owner: emptyOwner, revision: 1 } },
  );

  await screen.findByRole('region', { name: '细腰架构' });
  expect(screen.queryByRole('navigation', { name: '细腰架构视图' })).toBeNull();
  expect(container.querySelector('.plan-link-tabs')).toBeNull();

  const scope = screen.getByRole('combobox', { name: '架构范围' });
  expect(scope.textContent).toContain('公司');

  const firstLine = ARCHITECTURE_VIEWS[0];
  await chooseOption('架构范围', firstLine.label);
  expect(navigate).toHaveBeenCalledWith('/planning/products/architecture/' + firstLine.view);

  rerender(
    <ApiContext.Provider value={planningApi({
      request: vi.fn(async ({ url }: { url: string }) => ({
        data: { data: url.endsWith(':architecture') ? { baseline: [node('cbb', 'C1', '通用部件')], owner: emptyOwner, revision: 1 } : companyData },
      })),
    })}>
      <ArchitecturePanel path={'/planning/products/architecture/' + firstLine.view} navigate={navigate} />
    </ApiContext.Provider>,
  );
  await screen.findByRole('region', { name: '细腰架构' });
  expect(screen.getByRole('combobox', { name: '架构范围' }).textContent).toContain(firstLine.label);
  await chooseOption('架构范围', '公司');
  expect(navigate).toHaveBeenCalledWith('/planning/products/architecture');
});

it('uses version Select, omits toolbar 清除高亮, preserves kinds across mode switches, and preserves selection by key across mode and version switches', async () => {
  const baseline = [
    node('family', 'F1', '测试族', { platforms: ['P1'] }),
    node('system', 'S1', '整机一', { parent: 'F1', links: ['cbb:C1'] }),
    node('platform', 'P1', '共用平台', { links: ['cbb:C1'] }),
    node('cbb', 'C1', '基线部件', { links: ['core_tech:T1'] }),
    node('cbb', 'C2', '第二部件'),
    node('core_tech', 'T1', '核心算法'),
  ];
  const ownerNodes = [
    node('family', 'F1', '测试族', { platforms: ['P1'] }),
    node('system', 'S1', '整机一', { parent: 'F1', links: ['cbb:C1'] }),
    node('platform', 'P1', '共用平台', { links: ['cbb:C1'] }),
    node('cbb', 'C1', '负责人部件', { links: ['core_tech:T1'], change: 'changed', was: { name: '基线部件' } }),
    node('cbb', 'C2', '第二部件'),
    node('cbb', 'C3', '新增部件', { change: 'added' }),
    node('core_tech', 'T1', '核心算法'),
  ];

  mount(<ArchitecturePanel path="/planning/products/architecture/line1" />, {
    architecture: {
      baseline,
      owner: { counts: { added: 1, changed: 1, removed: 0, stale: 0, total: 2 }, nodes: ownerNodes, stale: [] },
      revision: 1,
    },
  });

  const diagram = await screen.findByRole('region', { name: '细腰架构' });
  expect(screen.queryByRole('tablist', { name: '版本' })).toBeNull();
  expect(screen.getByRole('combobox', { name: '版本' }).textContent).toContain('基线');

  // Filter kinds to CBB + 核心技术, switch to 复用排行: CBB is preserved, unsupported 核心技术 is ignored
  await chooseFacet('节点类型', /^CBB/, /^核心技术/);
  expect(within(diagram).getByRole('button', { name: '基线部件' })).toBeTruthy();
  expect(within(diagram).getByRole('button', { name: '核心算法' })).toBeTruthy();
  expect(within(diagram).queryByRole('button', { name: '共用平台' })).toBeNull();

  // Select CBB node C1 (no 清除高亮 button in toolbar)
  fireEvent.click(within(diagram).getByRole('button', { name: '基线部件' }));
  fireEvent.click(screen.getByRole('button', { name: '关闭详情' }));
  expect(screen.queryByRole('button', { name: '清除高亮' })).toBeNull();
  expect(within(diagram).getByRole('button', { name: '基线部件' }).getAttribute('aria-pressed')).toBe('true');

  // Switch to 复用排行: CBB kind filter AND selected C1 key are preserved
  fireEvent.click(screen.getByRole('button', { name: '复用排行' }));
  const reuseList = screen.getByRole('list', { name: '复用排行' });
  const reuseItems = within(reuseList).getAllByRole('listitem');
  expect(reuseItems).toHaveLength(2);
  expect(within(reuseList).queryByRole('button', { name: /共用平台/ })).toBeNull();
  expect(within(reuseList).getByRole('button', { name: /基线部件/ }).getAttribute('aria-pressed')).toBe('true');

  // Switch version to 负责人版本 while C1 is selected: key C1 stays selected with updated owner name
  await chooseOption('版本', '负责人版本');
  expect(within(screen.getByRole('list', { name: '复用排行' })).getByRole('button', { name: /负责人部件/ }).getAttribute('aria-pressed')).toBe('true');

  // Select owner-only added node C3, then switch back to 基线: key C3 does not exist in baseline -> cleared
  fireEvent.click(within(screen.getByRole('list', { name: '复用排行' })).getByRole('button', { name: /新增部件/ }));
  fireEvent.click(screen.getByRole('button', { name: '关闭详情' }));
  expect(within(screen.getByRole('list', { name: '复用排行' })).getByRole('button', { name: /新增部件/ }).getAttribute('aria-pressed')).toBe('true');
  await chooseOption('版本', '基线');
  const baselineButtons = within(screen.getByRole('list', { name: '复用排行' })).getAllByRole('button');
  expect(baselineButtons.every((btn) => btn.getAttribute('aria-pressed') === 'false')).toBe(true);

  // Switch back to 细腰图: both CBB and 核心技术 are still preserved
  fireEvent.click(screen.getByRole('button', { name: '细腰图' }));
  const diagramAgain = screen.getByRole('region', { name: '细腰架构' });
  expect(within(diagramAgain).getByRole('button', { name: '基线部件' })).toBeTruthy();
  expect(within(diagramAgain).getByRole('button', { name: '核心算法' })).toBeTruthy();
  expect(within(diagramAgain).queryByRole('button', { name: '共用平台' })).toBeNull();

  // Select core_tech T1 (not supported in 复用排行), switch to 复用排行 -> selection cleared
  fireEvent.click(within(diagramAgain).getByRole('button', { name: '核心算法' }));
  fireEvent.click(screen.getByRole('button', { name: '关闭详情' }));
  expect(within(diagramAgain).getByRole('button', { name: '核心算法' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '复用排行' }));
  const reuseButtonsAfter = within(screen.getByRole('list', { name: '复用排行' })).getAllByRole('button');
  expect(reuseButtonsAfter.every((btn) => btn.getAttribute('aria-pressed') === 'false')).toBe(true);
});

const unit: Unit = { id: 'P1', name: '甲线', scope: 'product_line' };
const makeTable = (name: string): Table => ({
  index: 0, name, columns: ['科目', '金额'], revision: 1, editable: false, free: false, options: {},
  rows: [{ key: 'r0', cells: [name, '100'], marks: [null, null], locked: [true, true], stored: [false, true], total: false, calculated: false, deletable: false, added: false }],
});

const budgetSections: SectionSummary[] = [
  { number: '5.7', title: '年度预算与费用包', group: '年度经营', status: '待填', tableCount: 1, deadline: '2026-12-31' },
  { number: '5.8', title: '资源配置 721', group: '年度经营', status: '待确认', tableCount: 2, deadline: null },
  { number: '4.1', title: '人力编制口径', group: '人力资源', status: '已预填', tableCount: 1, deadline: null },
  { number: '2.1', title: '收入目标', group: '三年目标', status: '待审', tableCount: 1, deadline: null },
];

const chaptersByNumber: Record<string, Chapter> = Object.fromEntries(
  budgetSections.map((sec) => [sec.number, { ...sec, guidance: `填写指引：${sec.title}`, tables: [makeTable(sec.title)] }]),
);

it('converges budget categories to <= 4 without 待确认 and switches chapters by clicking rows in the chapter list', async () => {
  expect(categories.length).toBeLessThanOrEqual(4);
  expect(categories.map((c) => c.label)).toEqual(['费用与编制', '费用包', '资源 721', '人力编制']);
  expect(categories.some((c) => (c.label as string) === '待确认')).toBe(false);
  expect(isConfirmationStatus('待确认')).toBe(true);
  expect(isConfirmationStatus('已预填')).toBe(true);
  expect(isConfirmationStatus('待填')).toBe(false);

  const boundary = createBoundary();
  const { request } = mount(
    <BudgetPanel unit={unit} params={new URLSearchParams()} path="/planning/budget" container={boundary} />,
    {
      budget: { sections: budgetSections, checks: [], draftReviews: [], versions: [], canSaveVersion: false },
      chapter: (params?: { section?: string }) => chaptersByNumber[params?.section ?? '5.7'],
    },
  );

  const chapterTable = await screen.findByRole('table', { name: '预算填报章节' });
  expect(screen.queryByRole('combobox', { name: '章节' })).toBeNull();
  expect(screen.queryByRole('tablist', { name: '填报类别' })).toBeNull();
  expect(screen.getByRole('button', { name: 'AI 编制资料包' })).toBeTruthy();

  // Default filter is 费用与编制 (shows 5.7, 5.8, 4.1; hides non-budget 2.1)
  expect(within(chapterTable).getByText('5.7 年度预算与费用包')).toBeTruthy();
  expect(within(chapterTable).getByText('5.8 资源配置 721')).toBeTruthy();
  expect(within(chapterTable).getByText('4.1 人力编制口径')).toBeTruthy();
  expect(within(chapterTable).queryByText('2.1 收入目标')).toBeNull();

  // Default chapter detail is 5.7
  expect(await screen.findByText('填写指引：年度预算与费用包')).toBeTruthy();

  // Clicking row 4.1 selects it and loads its chapter detail below
  fireEvent.click(within(chapterTable).getByRole('row', { name: /4\.1 人力编制口径/ }));
  expect(await screen.findByText('填写指引：人力编制口径')).toBeTruthy();
  expect(request).toHaveBeenCalledWith(expect.objectContaining({
    url: 'planningWorkbench:chapter',
    params: { line: 'P1', section: '4.1' },
  }));

  // Filter by 章节状态 -> 待确认
  await chooseFacet('章节状态', /^待确认/);
  expect(within(chapterTable).queryByText('5.7 年度预算与费用包')).toBeNull();
  expect(within(chapterTable).getByText('5.8 资源配置 721')).toBeTruthy();
  expect(within(chapterTable).getByText('4.1 人力编制口径')).toBeTruthy();
});

it('auto-selects 待确认 status filter on ?status=confirmation deep link', async () => {
  const boundary = createBoundary();
  mount(
    <BudgetPanel unit={unit} params={new URLSearchParams('status=confirmation')} path="/planning/budget" container={boundary} />,
    {
      budget: { sections: budgetSections, checks: [], draftReviews: [], versions: [], canSaveVersion: false },
      chapter: (params?: { section?: string }) => chaptersByNumber[params?.section ?? '5.8'],
    },
  );

  const chapterTable = await screen.findByRole('table', { name: '预算填报章节' });
  expect(within(chapterTable).queryByText('5.7 年度预算与费用包')).toBeNull();
  expect(within(chapterTable).getByText('5.8 资源配置 721')).toBeTruthy();
  expect(within(chapterTable).getByText('4.1 人力编制口径')).toBeTruthy();
  expect(within(chapterTable).getByText('2.1 收入目标')).toBeTruthy();
  expect(await screen.findByText('填写指引：资源配置 721')).toBeTruthy();
});
