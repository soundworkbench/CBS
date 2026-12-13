// @vitest-environment jsdom
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { AgCharts } from 'ag-charts-community';
import { InsightsRuntime, type ApiClient, type Trends } from '../src/client/api';
import { InsightsWorkbenchView } from '../src/client';

vi.mock('@nocobase/client', () => ({ Plugin: class {} }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('updates AG Charts for both shell theme signals and keeps styles inside the chart hosts', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('Path2D', class { addPath() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const noop = () => {};
    return new Proxy({ canvas: this, getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }) }, {
      get: (target, key) => Reflect.get(target, key) ?? noop,
    }) as unknown as CanvasRenderingContext2D;
  });
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const create = vi.spyOn(AgCharts, 'create');
  const trends: Trends = {
    regions: [{ code: 'domestic', label: '国内', count: 290 }, { code: 'overseas', label: '海外', count: 40 }],
    industries: Array.from({ length: 10 }, (_, index) => ({
      code: `I${index + 1}`, label: index < 2 ? `科研机构 (I${index + 1})` : `行业 ${index + 1}`, count: 30 - index,
    })),
    coverage: [],
  };
  const emptyPage = { items: [], total: 0, page: 1, pageSize: 25 };
  const request = vi.fn<ApiClient['request']>(async ({ params }) => ({
    data: { data: params && 'report' in params ? { ...emptyPage, trends } : emptyPage },
  }));
  const element = document.body.appendChild(document.createElement('div'));
  const root = createRoot(element);
  const headStyles = () => [...document.head.querySelectorAll('style')];
  const before = headStyles();
  let shadows: ShadowRoot[] = [];

  try {
    const start = performance.now();
    await act(async () => root.render(<InsightsRuntime.Provider value={{
      api: { request }, location: () => '/insights/markets', subscribe: () => () => {}, navigate: () => {},
    }}><InsightsWorkbenchView /></InsightsRuntime.Provider>));
    expect(performance.now() - start).toBeLessThan(1000);
    expect(element.querySelector('h1')?.textContent).toBe('行业');
    const distribution = element.querySelector<HTMLDetailsElement>('.cry-ins-market-distribution')!;
    expect(distribution.open).toBe(false);
    const hosts = [...element.querySelectorAll('.cry-ins-root .cry-ins-chart')];
    expect(hosts).toHaveLength(2);
    shadows = hosts.map((host) => host.shadowRoot!);
    expect(shadows.every((shadow) => shadow.querySelector('canvas') && shadow.querySelector('style[data-ag-charts]'))).toBe(true);
    expect(headStyles()).toEqual(before);
    expect(element.textContent).toContain('暂无覆盖度分布数据');
    expect(element.querySelector('nav[aria-label="洞察工作区"]')).toBeNull();
    const [regions, industries] = create.mock.calls.map(([options]) => options);
    expect(regions.data).toBe(trends.regions);
    expect(industries.data).toBe(trends.industries);
    expect(industries).toMatchObject({ series: [{ xKey: 'code' }] });
    expect([...element.querySelectorAll('ul[aria-label="招投标行业分布"] li')].slice(0, 2).map((item) => item.textContent))
      .toEqual(['科研机构 (I1) 30', '科研机构 (I2) 29']);
    const updates = create.mock.results.map(({ value }) => vi.spyOn(value, 'update'));

    const applications = [...element.querySelectorAll('button')].find((button) => button.textContent === '应用库')!;
    await act(async () => { applications.click(); });
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ params: expect.objectContaining({ section: 'applications' }) }));
    expect(create).toHaveBeenCalledTimes(2);
    expect(updates.every((update) => update.mock.calls.length === 0)).toBe(true);
    expect(regions.theme).toMatchObject({ baseTheme: 'ag-default', params: { backgroundColor: '#ffffff' } });

    const html = document.documentElement;
    await act(async () => { html.dataset.theme = 'dark'; });
    for (const update of updates) expect(update).toHaveBeenLastCalledWith(expect.objectContaining({
      theme: expect.objectContaining({
        baseTheme: 'ag-default-dark',
        params: expect.objectContaining({ backgroundColor: '#1c1c1c', subtleTextColor: '#a3a3a3', gridLineColor: '#454545' }),
      }),
    }));
    expect(headStyles()).toEqual(before);

    await act(async () => { html.dataset.theme = 'light'; });
    for (const update of updates) expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ theme: regions.theme }));
    await act(async () => { html.classList.add('dark'); });
    for (const update of updates) expect(update).toHaveBeenLastCalledWith(expect.objectContaining({
      theme: expect.objectContaining({ baseTheme: 'ag-default-dark' }),
    }));
    expect(create).toHaveBeenCalledTimes(2);
    expect(headStyles()).toEqual(before);
    expect(errors).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    document.documentElement.classList.remove('dark');
    delete document.documentElement.dataset.theme;
    element.remove();
  }
  expect(headStyles()).toEqual(before);
  expect(shadows.every((shadow) => shadow.childElementCount === 0)).toBe(true);
});

it('applies reader filter chips immediately and preserves global search parameters', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const request = vi.fn<ApiClient['request']>(async ({ url }) => ({
    data: { data: url === 'insightsWorkbench:listDigests'
      ? { issues: [], edition: null, canGenerate: false }
      : { items: [], total: 0, page: 1, pageSize: 15 } },
  }));
  const element = document.body.appendChild(document.createElement('div'));
  const root = createRoot(element);

  try {
    await act(async () => root.render(<InsightsRuntime.Provider value={{
      api: { request }, location: () => '/insights/news?category=Supply_Chain&q=声学', subscribe: () => () => {}, navigate: () => {},
    }}><InsightsWorkbenchView /></InsightsRuntime.Provider>));
    const chip = (label: string) => [...element.querySelectorAll('button')].find((button) => button.textContent === label)!;
    const companyFilters = [...element.querySelectorAll('fieldset')].find((group) => group.querySelector('legend')?.textContent === '公司动态');
    expect([...companyFilters!.querySelectorAll('button')].map((button) => button.textContent)).toEqual(['并购', '合作', '布局', '荣誉', '财报']);
    await act(async () => { chip('技术').click(); });
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ params: expect.objectContaining({ category: 'technology' }) }));
    await act(async () => { chip('YouTube').click(); });
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
      params: expect.objectContaining({ channel: 'youtube', category: 'technology' }),
    }));
    const keyword = element.querySelector<HTMLInputElement>('input[placeholder="搜索动态"]')!;
    expect(keyword.type).toBe('search');
    expect(keyword.value).toBe('声学');
    expect(keyword.form!.querySelector('button')).toBeNull();
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      params: expect.objectContaining({ category: 'Supply_Chain', q: '声学', page: 1 }),
    }));
    await act(async () => { chip('清除筛选').click(); });
    expect(keyword.value).toBe('');
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ params: { tab: 'all', page: 1 } }));
  } finally {
    await act(async () => root.unmount());
    element.remove();
  }
});

it('offers core parameter filters across product lines and scopes the options after selecting a line or family', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const frequency = { code: '["frequency","Hz"]', label: '频率 · Hz', count: 2, min: 20, max: 20_000 };
  const count = { code: '["microphones",""]', label: '麦克风数量', count: 3, min: 10, max: 50 };
  const distance = { code: '["distance","m"]', label: '测距 · m', count: 1, min: 5, max: 10 };
  const line = { code: 'acoustic', label: '声像', count: 3 };
  const family = { code: 'handheld', label: '手持声像仪', count: 2 };
  const request = vi.fn<ApiClient['request']>(async ({ params }) => ({
    data: { data: {
      items: [], total: 0, page: 1, pageSize: 20,
      productFacets: {
        lines: [line], familiesByLine: { [line.code]: [family] }, vendors: [], verification: [],
        specs: params && 'family' in params ? [count] : params && 'line' in params ? [count, distance] : [frequency, count, distance],
      },
    } },
  }));
  const element = document.body.appendChild(document.createElement('div'));
  const root = createRoot(element);
  const facet = (label: string) => element.querySelector(`[role="group"][aria-label="${label}"]`)!;
  const buttons = (label: string) => [...facet(label).querySelectorAll('button')];
  const parameters = () => buttons('核心参数').map((button) => button.textContent);

  try {
    await act(async () => root.render(<InsightsRuntime.Provider value={{
      api: { request }, location: () => '/insights/products', subscribe: () => () => {}, navigate: () => {},
    }}><InsightsWorkbenchView /></InsightsRuntime.Provider>));
    expect(parameters()).toEqual([frequency.label, count.label, distance.label]);
    await act(async () => { buttons('核心参数')[0].click(); });
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ params: expect.objectContaining({ spec: frequency.code }) }));
    expect(request.mock.lastCall?.[0].params).not.toHaveProperty('line');
    await act(async () => { buttons('产品线')[0].click(); });
    expect(parameters()).toEqual([count.label, distance.label]);
    expect(request.mock.lastCall?.[0].params).not.toHaveProperty('spec');
    await act(async () => { buttons('产品类')[0].click(); });
    expect(parameters()).toEqual([count.label]);
    await act(async () => { buttons('产品线')[0].click(); });
    expect(parameters()).toEqual([frequency.label, count.label, distance.label]);
  } finally {
    await act(async () => root.unmount());
    element.remove();
  }
});
