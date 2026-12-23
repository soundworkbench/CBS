// @vitest-environment jsdom
import React from 'react';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import * as charts from 'ag-charts-community';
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
  vi.stubGlobal('Path2D', class {
    addPath() {}
    moveTo() {}
    lineTo() {}
    bezierCurveTo() {}
    closePath() {}
    rect() {}
    arc() {}
  });
  // Community measures axis text on a separate canvas during theme updates.
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(public width: number, public height: number) {}
    getContext() { return HTMLCanvasElement.prototype.getContext.call(this, '2d'); }
    transferToImageBitmap() { return { width: this.width, height: this.height, close() {} }; }
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const noop = () => {};
    return new Proxy({
      canvas: this, globalAlpha: 1, font: '12px sans-serif', textBaseline: 'alphabetic',
      getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
      measureText: (text: string) => ({
        width: String(text).length * 7, alphabeticBaseline: 0,
        fontBoundingBoxAscent: 9, fontBoundingBoxDescent: 3,
        actualBoundingBoxAscent: 9, actualBoundingBoxDescent: 3,
        actualBoundingBoxLeft: 0, actualBoundingBoxRight: String(text).length * 7,
      }),
    }, {
      get: (target, key) => Reflect.get(target, key) ?? noop,
    }) as unknown as CanvasRenderingContext2D;
  });
  const load = vi.fn((_ids: string[], ready: (provider: typeof charts) => void) => ready(charts));
  vi.stubGlobal('requirejs', load);
  // jsdom caches computed colors on reused nodes. Resolve the detached probes in
  // a separate document so each literal color only needs one style calculation,
  // independent of the chart stylesheets. Always read the live host's theme.
  const colorDocument = document.implementation.createHTMLDocument();
  const colors = new Map<string, CSSStyleDeclaration>();
  const computedStyle = window.getComputedStyle.bind(window);
  // jsdom scans the full plugin stylesheet once per ancestor for every canvas
  // measurement. Index simple descendant selectors by their required class.
  // Keep grouped, sibling and other complex selectors on the normal path.
  const requiredClass = new WeakMap<CSSRule, string | undefined>();
  function chartStyle(element: Element, pseudo?: string | null) {
    if (!pseudo && element instanceof HTMLSpanElement && element.style.color &&
        element.parentElement?.matches('[data-slot="chart"] > div')) {
      const color = element.style.color;
      if (!colors.has(color)) colors.set(color, computedStyle(colorDocument.importNode(element, false)));
      return colors.get(color)!;
    }
    const sheet = element.closest('.cry-ins-chart')?.closest('.cry-ins-root')
      ?.querySelector<HTMLStyleElement>(':scope > style')?.sheet;
    if (!sheet) return computedStyle(element, pseudo);
    const classes = new Set<string>();
    for (let node: Element | null = element; node; node = node.parentElement) {
      for (const name of node.classList) classes.add(name);
    }
    const rules = sheet.cssRules;
    const candidates = Array.from(rules).filter(rule => {
      if (!requiredClass.has(rule)) {
        const selector = (rule as CSSStyleRule).selectorText ?? '';
        requiredClass.set(rule, /[,+~\\]/.test(selector) ? undefined :
          /^\.cry-ins-root\s+\.([\w-]+)(?=[\s.:>\[]|$)/.exec(selector)?.[1]);
      }
      const name = requiredClass.get(rule);
      return !name || classes.has(name);
    });
    try {
      Object.assign(sheet, { cssRules: candidates });
      return computedStyle(element, pseudo);
    } finally {
      Object.assign(sheet, { cssRules: rules });
    }
  }
  vi.stubGlobal('getComputedStyle', chartStyle);
  if (document.defaultView!.getComputedStyle !== chartStyle) {
    vi.spyOn(document.defaultView!, 'getComputedStyle').mockImplementation(chartStyle);
  }
  const palette = document.head.appendChild(document.createElement('style'));
  palette.textContent = `
    [data-slot="chart"] > div { --sw-surface: #ffffff; --sw-text: #18181b; --sw-accent: #6d28d9; }
    [data-theme="dark"] [data-slot="chart"] > div {
      --sw-surface: #1c1c1c; --sw-muted-text: #a3a3a3; --sw-border: #454545;
    }
  `;
  // jsdom 26 cannot parse the nested rules that Community inserts in light DOM.
  // Compile only that provider stylesheet, preserving its selectors and declarations,
  // and wrap in @media all so jsdom parses the CSSOM without re-scanning all 178 internal rules on every getComputedStyle.
  const compiler = createRequire(import.meta.url).resolve('esbuild/bin/esbuild');
  const stylesheets = new Map<string, string>();
  const setHTML = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML')!.set!;
  vi.spyOn(Element.prototype, 'innerHTML', 'set').mockImplementation(function (this: Element, value: string) {
    if (this.matches('style[data-ag-charts]')) {
      if (!stylesheets.has(value)) {
        stylesheets.set(value, '@media all{' + execFileSync(compiler, ['--loader=css', '--supported:nesting=false', '--minify'], {
          input: value, encoding: 'utf8',
        }) + '}');
      }
      this.textContent = stylesheets.get(value)!;
      return;
    }
    setHTML.call(this, value);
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
  let hosts: Element[] = [];

  try {
    const start = performance.now();
    await act(async () => root.render(<InsightsRuntime.Provider value={{
      api: { request }, location: () => '/insights/markets', subscribe: () => () => {}, navigate: () => {},
    }}><InsightsWorkbenchView /></InsightsRuntime.Provider>));
    expect(performance.now() - start).toBeLessThan(1000);
    expect(element.querySelector('h1')?.textContent).toBe('行业');
    const distribution = element.querySelector<HTMLDetailsElement>('.cry-ins-market-distribution')!;
    expect(distribution.open).toBe(false);
    hosts = [...element.querySelectorAll('.cry-ins-root .cry-ins-chart')];
    expect(hosts).toHaveLength(2);
    expect(load).toHaveBeenCalledExactlyOnceWith(['ag-charts-community'], expect.any(Function), expect.any(Function));
    expect(hosts.every(host => host.shadowRoot === null)).toBe(true);
    expect(hosts.every((host) => host.querySelector('canvas') && host.querySelector('style[data-ag-charts]'))).toBe(true);
    for (const host of hosts) {
      const surface = host.querySelector('[data-slot="chart"] > div')!;
      const indexed = chartStyle(surface).cssText;
      // Invalidate jsdom's declaration cache before checking the complete stylesheet.
      surface.setAttribute('data-style-check', '');
      surface.removeAttribute('data-style-check');
      expect(computedStyle(surface).cssText).toBe(indexed);
    }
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
    expect(regions.theme).toMatchObject({ baseTheme: 'ag-default', params: { backgroundColor: 'rgb(255, 255, 255)' } });

    const html = document.documentElement;
    await act(async () => { html.dataset.theme = 'dark'; });
    for (const update of updates) expect(update).toHaveBeenLastCalledWith(expect.objectContaining({
      theme: expect.objectContaining({
        baseTheme: 'ag-default-dark',
        params: expect.objectContaining({ backgroundColor: 'rgb(28, 28, 28)', subtleTextColor: 'rgb(163, 163, 163)', borderColor: 'rgb(69, 69, 69)' }),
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
    palette.remove();
    element.remove();
  }
  expect(headStyles()).toEqual(before.filter(style => style !== palette));
  expect(hosts.every(host => !host.isConnected && !host.querySelector('canvas, style[data-ag-charts]'))).toBe(true);
});

it('applies news CollectionView facets immediately and preserves global search parameters', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const request = vi.fn<ApiClient['request']>(async () => ({
    data: { data: { items: [], total: 0, page: 1, pageSize: 15 } },
  }));
  const element = document.body.appendChild(document.createElement('div'));
  const root = createRoot(element);
  const click = async (item: HTMLElement) => {
    const closingFacet = item.matches('.sw-facet-trigger[aria-expanded="true"]');
    await act(async () => item.click());
    if (closingFacet) await act(async () => { await new Promise<void>(resolve => setTimeout(resolve, 0)); });
  };
  const facet = (label: string) => [...element.querySelectorAll<HTMLButtonElement>('.sw-facet-trigger')]
    .find(item => item.textContent?.startsWith(label))!;
  const option = (label: string) => [...element.querySelectorAll<HTMLElement>('[role="option"]')]
    .find(item => item.textContent?.startsWith(label))!;

  try {
    await act(async () => root.render(<InsightsRuntime.Provider value={{
      api: { request }, location: () => '/insights/news?category=Supply_Chain&q=声学', subscribe: () => () => {}, navigate: () => {},
    }}><InsightsWorkbenchView /></InsightsRuntime.Provider>));
    expect(element.querySelector('.cry-ins-reader-filters, .cry-ins-digest-teaser')).toBeNull();
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      params: expect.objectContaining({ category: 'Supply_Chain', q: '声学', page: 1 }),
    }));
    await click(facet('资讯类别'));
    await click(option('技术'));
    await click(facet('资讯类别'));
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ params: expect.objectContaining({ category: 'technology' }) }));
    await click(facet('来源渠道'));
    await click(option('YouTube'));
    await click(facet('来源渠道'));
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
      params: expect.objectContaining({ channel: 'youtube', category: 'technology' }),
    }));
    const keyword = element.querySelector<HTMLInputElement>('input[placeholder="搜索动态"]')!;
    expect(keyword.type).toBe('search');
    expect(keyword.value).toBe('声学');
    const resetBtn = [...element.querySelectorAll('button')].find(btn => btn.textContent === '重置')!;
    await click(resetBtn);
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
  async function withOptions<T>(label: string, read: (options: HTMLElement[]) => T) {
    const trigger = [...element.querySelectorAll<HTMLButtonElement>('.sw-facet-trigger')]
      .find(button => button.textContent?.startsWith(label))!;
    await act(async () => trigger.click());
    const options = [...element.querySelectorAll<HTMLElement>(`.sw-facet-menu[aria-label="${label}"] [role="option"]`)];
    let result!: T;
    await act(async () => { result = read(options); });
    await act(async () => trigger.click());
    // Radix FocusScope restores focus to the closed trigger in a 0ms timer;
    // settle it before opening another popover so its DismissableLayer does not immediately close.
    await act(async () => { await new Promise<void>(resolve => setTimeout(resolve, 0)); });
    return result;
  }
  const parameters = () => withOptions('核心参数', options => options.map(option =>
    [...option.childNodes].filter(child => child.nodeType === Node.TEXT_NODE).map(child => child.textContent).join('')));
  const selectFirst = (label: string) => withOptions(label, options => options[0].click());

  try {
    await act(async () => root.render(<InsightsRuntime.Provider value={{
      api: { request }, location: () => '/insights/products', subscribe: () => () => {}, navigate: () => {},
    }}><InsightsWorkbenchView /></InsightsRuntime.Provider>));
    expect(await parameters()).toEqual([frequency.label, count.label, distance.label]);
    await selectFirst('核心参数');
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ params: expect.objectContaining({ spec: frequency.code }) }));
    expect(request.mock.lastCall?.[0].params).not.toHaveProperty('line');
    await selectFirst('产品线');
    expect(await parameters()).toEqual([count.label, distance.label]);
    expect(request.mock.lastCall?.[0].params).not.toHaveProperty('spec');
    await selectFirst('产品类');
    expect(await parameters()).toEqual([count.label]);
    await selectFirst('产品线');
    expect(await parameters()).toEqual([frequency.label, count.label, distance.label]);
  } finally {
    await act(async () => root.unmount());
    element.remove();
  }
});

it.each([7, 9])('shows up to eight coverage groups for %i industries with compact ticks and full tooltips', async (count) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const longName = '环境、建筑与公共基础设施';
  const items = Array.from({ length: count }, (_, index) => ({
    id: String(index), sourceId: 'm-' + index, section: 'industries', payload: { name: '行业' + index },
    directions: [], companies: [], activity: [], companyCount: index + 1, productCount: index, activityCount: 1,
  }));
  const groups = Math.min(count, 8);
  items[count - groups].payload.name = longName;
  items[count - groups + 1].payload.name = '消费电子';
  const request = vi.fn<ApiClient['request']>(async () => ({ data: { data: { items } } }));
  const element = document.createElement('div');
  const root = createRoot(element);
  try {
    await act(async () => root.render(<InsightsRuntime.Provider value={{
      api: { request }, location: () => '/insights/markets', subscribe: () => () => {}, navigate: () => {},
    }}><InsightsWorkbenchView /></InsightsRuntime.Provider>));
    const chart = element.querySelector('[data-slot="trend-chart"]')!;
    const bars = chart.querySelectorAll('[role="graphics-symbol"]');
    expect(bars).toHaveLength(groups);
    const ticks = [...chart.querySelectorAll('[data-slot="chart-x-axis"] text')];
    expect(ticks).toHaveLength(groups);
    expect(ticks.slice(-2).map(tick => tick.textContent)).toEqual(['消费电子', '环境、建筑…']);
    for (const [index, tick] of ticks.entries()) {
      const width = Array.from(tick.textContent!).length * Number(tick.getAttribute('font-size'));
      const spacing = Number(ticks[1].getAttribute('x')) - Number(ticks[0].getAttribute('x'));
      expect(width).toBeLessThan(spacing);
      expect(bars[index].getAttribute('aria-label')).toContain(items[count - index - 1].payload.name);
    }
    await act(async () => { bars[groups - 1].dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    expect(chart.querySelector('[role="tooltip"]')?.textContent).toContain(longName);
    expect(ticks.at(-1)?.textContent).toBe('环境、建筑…');
    expect(element.querySelector('.cry-ins-market-coverage .cry-ins-sr-only')?.textContent).toContain(longName);
    expect([...chart.querySelectorAll('rect')].slice(0, 3).map(bar => bar.getAttribute('fill')))
      .toEqual(['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)']);
    expect(element.querySelector('aside[aria-label="筛选行业与应用"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});

it('collapses a long vendor list and keeps unified pageSize and model comparison in Products CollectionView', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const vendors = Array.from({ length: 214 }, (_, index) => ({ code: 'v-' + index, label: '厂商' + index, count: 1 }));
  const request = vi.fn<ApiClient['request']>(async ({ params }) => ({ data: { data: {
    items: [{ id: '1', section: 'products', sourceId: 'p-1', hasImage: false, payload: { model: '型号一' } }],
    page: 1, total: 1, pageSize: (params as { pageSize: number }).pageSize,
    productFacets: { vendors, lines: [], familiesByLine: {}, specs: [] },
  } } }));
  const element = document.createElement('div');
  const root = createRoot(element);
  try {
    await act(async () => root.render(<InsightsRuntime.Provider value={{
      api: { request }, location: () => '/insights/products', subscribe: () => () => {}, navigate: () => {},
    }}><InsightsWorkbenchView /></InsightsRuntime.Provider>));
    const vendorTrigger = element.querySelector<HTMLButtonElement>('[data-filter="companyId"]')!;
    expect(vendorTrigger).toBeTruthy();
    expect(vendorTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(element.querySelector('.cry-ins-gallery [data-enabled="false"]')).toBeTruthy();
    const listToggle = element.querySelector<HTMLButtonElement>('button[role="radio"][aria-label="列表视图"]')!;
    await act(async () => listToggle.click());
    expect(request.mock.lastCall?.[0].params).toMatchObject({ pageSize: 20 });
    expect(element.querySelector('tbody')?.textContent).toContain('型号一');
    const button = (label: string) => [...element.querySelectorAll('button')].find(button => button.textContent === label)!;
    await act(async () => button('加入对比').click());
    expect(button('已加入').getAttribute('aria-pressed')).toBe('true');
    expect(element.querySelector('section[aria-label="机型参数对比"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});

it('keeps a single tender status control and displays the localized source and action icons', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const request = vi.fn<ApiClient['request']>(async () => ({ data: { data: {
    items: [{ id: '1', section: 'tenders', sourceId: 't-1', payload: { title: '测试采购', sourceName: 'find-a-tender' } }],
    total: 1, page: 1, pageSize: 15, tenderFacets: { stages: { active: 1, closed: 0, awarded: 0, all: 1 } },
  } } }));
  const element = document.createElement('div');
  const root = createRoot(element);
  try {
    await act(async () => root.render(<InsightsRuntime.Provider value={{
      api: { request }, location: () => '/insights/tenders', subscribe: () => () => {}, navigate: () => {},
    }}><InsightsWorkbenchView /></InsightsRuntime.Provider>));
    expect(element.querySelectorAll('[data-slot="collection-view"] [data-filter="status"]')).toHaveLength(0);
    expect(element.querySelectorAll('[data-slot="collection-view"] [data-filter="deadline"]')).toHaveLength(1);
    expect(element.querySelector('aside [aria-label="状态"]')).toBeNull();
    expect(element.textContent).toContain('英国政府招标平台');
    expect(element.querySelectorAll('svg.cry-ins-action-icon')).toHaveLength(4);
  } finally {
    await act(async () => root.unmount());
  }
});
