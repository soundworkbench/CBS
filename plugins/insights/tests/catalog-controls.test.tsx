// @vitest-environment jsdom
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { InsightsRuntime, type ApiClient } from '../src/client/api';
import { Companies, Tenders } from '../src/client/catalog-ledgers';
import { Products } from '../src/client/products';
import { Markets } from '../src/client/markets';
import { Exhibitions } from '../src/client/exhibitions';

vi.mock('../src/client/chart', () => ({ Chart: () => null }));

const company = { section: 'companies', id: '1', sourceId: 'a', payload: { name: '测试条目', country: 'CN' }, productCount: 3 };
const tender = { section: 'tenders', id: '2', sourceId: 'b', payload: { title: '设备采购', buyer: '采购中心' } };
const product = { section: 'products', id: '3', sourceId: 'c', payload: { model: 'P3', companyName: '测试条目' } };
const market = { section: 'industries', id: '4', sourceId: 'd', payload: { name: '测试行业' }, activity: [], companies: [],
  directions: [], companyCount: 0, productCount: 0, activityCount: 0 };
const regions = [{ code: 'domestic', label: '国内', count: 3 }, { code: 'overseas', label: '海外', count: 2 }];
const params = new URLSearchParams();
const companies = <Companies exhibitions={false} params={params} />;
const tenders = <Tenders params={params} />;
const products = <Products params={params} />;

async function mount(view: React.ReactNode, items: object[]) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const element = document.body.appendChild(document.createElement('div'));
  const root = createRoot(element);
  const request = vi.fn<ApiClient['request']>(async () => ({ data: { data: {
    items, page: 1, total: items.length, pageSize: 10,
    companyFacets: { regions }, tenderFacets: { regions, stages: { active: 1, closed: 2 } },
    productFacets: { lines: [], vendors: [], specs: [] },
  } } }));
  afterUnmount.push(async () => {
    await act(async () => root.unmount());
    element.remove();
  });
  await act(async () => root.render(<InsightsRuntime.Provider value={{
    api: { request }, location: () => '/insights', navigate: () => {}, subscribe: () => () => {},
  }}>{view}</InsightsRuntime.Provider>));
  const button = (name: string) => [...element.querySelectorAll('button')].find(item => item.textContent === name)!;
  const click = async (item: HTMLElement) => {
    const closingFacet = item.matches('.sw-facet-trigger[aria-expanded="true"]');
    await act(async () => item.click());
    if (closingFacet) await act(async () => { await new Promise<void>(resolve => setTimeout(resolve, 0)); });
  };
  const facet = (name: string) => [...element.querySelectorAll<HTMLButtonElement>('[data-slot="table-toolbar"] .sw-facet-trigger, .sw-cv-toolbar .sw-facet-trigger')]
    .find(item => item.textContent?.startsWith(name))!;
  const option = (name: string) => [...element.querySelectorAll<HTMLElement>('[role="option"]')]
    .find(item => item.textContent?.startsWith(name))!;
  const last = () => request.mock.lastCall?.[0].params;
  return { element, button, click, facet, option, last, request };
}

const afterUnmount: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of afterUnmount.splice(0)) await unmount();
  vi.unstubAllGlobals();
});

it('keeps multiple company facets across view changes and clears the entire selection', async () => {
  const { element, button, click, facet, option, last } = await mount(companies, [company]);
  expect(element.querySelector('aside, .cry-ins-catalog-columns, .cry-ins-catalog-filter')).toBeNull();
  expect(element.querySelectorAll('[data-slot="table-toolbar"] .sw-facet-trigger')).toHaveLength(4);
  await click(facet('区域'));
  expect(option('国内').querySelector('.sw-facet-count')?.textContent).toBe('3');
  await click(option('国内'));
  expect(last()).toMatchObject({ region: 'domestic', page: 1 });
  await click(option('海外'));
  expect(option('海外').getAttribute('aria-checked')).toBe('true');
  expect(facet('区域').textContent).toContain('国内');
  expect(facet('区域').textContent).toContain('海外');
  const facets = JSON.stringify({ region: ['domestic', 'overseas'] });
  expect(last()).toMatchObject({ facets, pageSize: 10 });
  await click(facet('区域'));
  await click(button('表格'));
  expect(last()).toMatchObject({ facets, pageSize: 25 });
  await click(button('清除筛选 ×'));
  expect(last()).toEqual({ collection: 'ins_companies', catalog: '1', pageSize: 25, page: 1, sort: 'recent' });
  expect(facet('区域').dataset.active).toBe('false');
});

it('keeps tender status, relevance and actions when switching views', async () => {
  const { element, button, click, facet, option, last } = await mount(tenders, [tender]);
  expect(element.querySelector('aside')).toBeNull();
  expect(last()).toMatchObject({ status: 'active', relevant: '1' });
  await click(facet('状态'));
  await click(option('已截止'));
  await click(facet('状态'));
  await click(element.querySelector<HTMLButtonElement>('[role="radio"][aria-label="列表视图"]')!);
  expect(last()).toMatchObject({ facets: JSON.stringify({ status: ['active', 'closed'] }), relevant: '1' });
  expect(element.querySelector('tbody [data-slot="status-pill"]')?.textContent).toBe('招标中');
  expect(button('转商机')).toBeTruthy();
  await click(button('清除全部筛选'));
  expect(last()).toEqual({ collection: 'ins_tenders', catalog: '1', page: 1, pageSize: 15, relevant: '1' });
  await click(element.querySelector<HTMLElement>('.cry-ins-relevance [role="switch"]')!);
  expect(last()).toEqual({ collection: 'ins_tenders', catalog: '1', page: 1, pageSize: 15 });
});

it('filters the full calendar by date, region and participant without a rail', async () => {
  const items = ['2099-01-01', '2000-01-01', '2099-02-01'].map((date, i) => ({
    id: String(i), sourceId: String(i), section: 'exhibitions', lines: [],
    participants: [{ id: 'p' + i, filterKey: 'p' + i, name: '参展方' + i, followed: false }],
    payload: { startDate: date, nameZh: '展会' + i, country: i === 2 ? 'UK' : 'CN' },
  }));
  const { element, button, click, facet, option } = await mount(<Exhibitions sourceId={null} />, items);
  const titles = () => [...element.querySelectorAll('article h3')].map(node => node.textContent);
  expect(element.querySelector('aside')).toBeNull();
  expect(element.querySelector('.cry-ins-exhibition-trend')).toBeTruthy();
  expect(titles()).toEqual(['展会0', '展会2']);
  await click(facet('展会日期'));
  await click(option('往届'));
  await click(facet('展会日期'));
  await click(facet('地区'));
  await click(option('国内'));
  await click(facet('地区'));
  expect(titles()).toEqual(['展会1', '展会0']);
  expect(button('参展方0').dataset.slot).toBe('status-pill');
  await click(button('参展方0'));
  expect(titles()).toEqual(['展会0']);
  expect(facet('公司').textContent).toContain('参展方0');
  await click(button('清除筛选 ×'));
  expect(titles()).toHaveLength(3);
});

it.each([
  { view: companies, row: company, field: '国家' },
  { view: products, row: product, field: '厂商' },
  { view: <Markets params={params} />, row: market, field: '细分方向' },
])('hides and restores the $field column without losing the primary link', async ({ view, row, field }) => {
  const { element, button, click } = await mount(view, [row]);
  expect(button('显示列')).toBeUndefined();
  await click(button('表格'));
  const headers = () => [...element.querySelectorAll('th')].map(cell => cell.textContent);
  const original = headers();
  expect(original).toContain(field);
  await act(async () => {
    button('显示列').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  const choices = [...element.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')];
  expect(choices[0].getAttribute('aria-disabled')).toBe('true');
  const toggle = choices.find(item => item.textContent === field)!;
  await click(toggle);
  expect(headers()).toEqual(original.filter(name => name !== field));
  expect(element.querySelectorAll('tbody tr:first-child td')).toHaveLength(original.length - 1);
  expect(element.querySelector('tbody td:first-child button')).toBeTruthy();
  await click(toggle);
  expect(headers()).toEqual(original);
});

it('hides and restores tender columns via CollectionView display menu without losing the primary link', async () => {
  const { element, click } = await mount(tenders, [tender]);
  await click(element.querySelector<HTMLButtonElement>('[role="radio"][aria-label="列表视图"]')!);
  const headers = () => [...element.querySelectorAll('th')].map(cell => cell.textContent?.trim());
  const original = headers();
  expect(original).toContain('采购机构');
  const displayBtn = [...element.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.includes('显示'))!;
  await act(async () => {
    displayBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  const choices = [...element.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')];
  expect(choices[0].getAttribute('aria-disabled')).toBe('true');
  const toggle = choices.find(item => item.textContent === '采购机构')!;
  await click(toggle);
  expect(headers()).toEqual(original.filter(name => name !== '采购机构'));
  expect(element.querySelectorAll('tbody tr:first-child td')).toHaveLength(original.length - 1);
  expect(element.querySelector('tbody td:first-child button.sw-cv-open')).toBeTruthy();
  await click(toggle);
  expect(headers()).toEqual(original);
});

it('debounces input, commits a search form immediately and cancels pending input when cleared', async () => {
  const { element, button, click, last, request } = await mount(companies, [company]);
  const input = element.querySelector<HTMLInputElement>('input[type="search"]')!;
  expect(input.form!.querySelector('button[type="submit"]')).toBeNull();
  const type = async (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await type('测');
  await type('测试');
  expect(request).toHaveBeenCalledTimes(1);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 280)); });
  expect(last()).toMatchObject({ q: '测试' });
  await type('  条目 ');
  await act(async () => input.form!.requestSubmit());
  expect(last()).toMatchObject({ q: '条目' });
  await type('待取消');
  await click(button('清除筛选 ×'));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 280)); });
  expect(input.value).toBe('');
  expect(last()).not.toHaveProperty('q');
  expect(request).toHaveBeenCalledTimes(4);
});

it('previews existing data without a request and opens the sheet in place', async () => {
  const { element, button, click, request } = await mount(companies, [company]);
  const trigger = button('测试条目');
  await act(async () => { trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 210)); });
  expect(element.querySelector('.sw-hover-card')?.textContent).toContain('机型 3 款');
  expect(request).toHaveBeenCalledTimes(1);
  await click(trigger);
  expect(element.querySelector('.sw-hover-card')).toBeNull();
  expect(element.querySelector('[data-slot="sheet-content"]')?.textContent).toContain('测试条目');
  await click(button('关闭'));
  expect(button('测试条目')).toBe(trigger);
});
