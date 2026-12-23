// @vitest-environment jsdom
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { InsightsRuntime, type ApiClient, type InsightsRow } from '../src/client/api';
import { Companies, companyNewsLink, formatOptionalCount } from '../src/client/catalog-ledgers';
import { marketNewsLink, Markets } from '../src/client/markets';
import { News, returnLabel, sanitizeReturnPath } from '../src/client/news';
import { compareParameters, pickVerifiedCardSpecs, productDistinctName, Products } from '../src/client/products';

vi.mock('../src/client/chart', () => ({ Chart: () => null }));

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

async function mount(
  view: React.ReactNode,
  customRequest: ApiClient['request'],
  locationPath = '/insights/products',
) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const element = document.body.appendChild(document.createElement('div'));
  element.className = 'cry-ins-root';
  const root = createRoot(element);
  const request = vi.fn<ApiClient['request']>(customRequest);
  const navigate = vi.fn();
  cleanups.push(async () => {
    await act(async () => root.unmount());
    element.remove();
  });
  await act(async () => root.render(
    <InsightsRuntime.Provider value={{
      api: { request },
      location: () => locationPath,
      navigate,
      subscribe: () => () => {},
    }}>
      {view}
    </InsightsRuntime.Provider>,
  ));
  return { element, request, navigate };
}

it('extracts distinct product name and 2-3 verified canonical specs while skipping conflicts and cross-unit entries', () => {
  const row: InsightsRow = {
    id: 'p-1', section: 'products', sourceId: 'prod-1', nodeType: null, changedAt: null, hasImage: false,
    payload: {
      model: 'S-200',
      name: '防爆手持声像仪',
      specs: [
        { key: 'mics', label: '麦克风数', value: '128', unit: '个', verification: 'verified', normalized: { value: 128, unit: 'ch' } },
        { key: 'freq', label: '频段', value: '2-100', unit: 'kHz', verification: 'verified', normalized: { min: 2, max: 100, unit: 'kHz' } },
        { key: 'dist', label: '探测距离', value: '100', unit: 'm', verification: 'pending' },
        { key: 'weight', label: '重量', value: '1.2', unit: 'kg', verification: 'conflict' },
        { key: 'temp', label: '温度', value: '50', unit: 'C', verification: 'verified' },
        { key: 'temp', label: '温度', value: '122', unit: 'F', verification: 'verified' },
        { key: 'ip', label: '防护等级', value: 'IP65', unit: null, verification: 'verified' },
        { key: 'battery', label: '续航', value: '6', unit: 'h', verification: 'verified' },
      ],
    },
  };
  expect(productDistinctName(row)).toBe('防爆手持声像仪');
  expect(productDistinctName({ ...row, payload: { model: 'S-200', name: 's-200' } })).toBe('');
  expect(pickVerifiedCardSpecs(row.payload.specs, 3)).toEqual([
    { key: 'mics', label: '麦克风数', value: '128 ch' },
    { key: 'freq', label: '频段', value: '2–100 kHz' },
    { key: 'ip', label: '防护等级', value: 'IP65' },
  ]);
});

it('renders distinct name, verified card specs, non-nested compare button, comparison evidence, diff filter and product/news switch', async () => {
  const prod1: InsightsRow = {
    id: 'p-1', section: 'products', sourceId: 'prod-1', nodeType: null, changedAt: null, hasImage: false,
    payload: {
      model: 'AX-100',
      name: '工业声学成像仪',
      companyName: '示例声学',
      officialUrl: 'https://example.com/ax-100',
      specs: [
        { key: 'mics', label: '麦克风数', value: 128, unit: '个', verification: 'verified', sourceUrl: 'https://example.com/spec-1' },
        { key: 'freq', label: '频率范围', value: '2-65', unit: 'kHz', condition: '标准模式', verification: 'verified', sourceUrl: 'https://example.com/spec-2' },
        { key: 'dist', label: '测距', value: 120, unit: 'm', verification: 'pending' },
      ],
    },
  };
  const prod2: InsightsRow = {
    id: 'p-2', section: 'products', sourceId: 'prod-2', nodeType: null, changedAt: null, hasImage: false,
    payload: {
      model: 'AX-200',
      name: 'AX-200',
      companyName: '示例声学',
      officialUrl: 'https://example.com/ax-200',
      specs: [
        { key: 'mics', label: '麦克风数', value: 128, unit: '个', verification: 'verified' },
        { key: 'freq', label: '频率范围', value: '2000-80000', unit: 'Hz', condition: '标准模式', verification: 'verified', sourceUrl: 'https://example.com/spec-3' },
        { key: 'dist', label: '测距', value: 150, unit: 'm', verification: 'conflict' },
      ],
    },
  };

  const compared = compareParameters([prod1, prod2]);
  const freqRow = compared.find((entry) => entry.label === '频率范围')!;
  expect(freqRow.unitMismatch).toBe(true);
  expect(freqRow.comparable).toBe(false);
  expect(freqRow.notes).toContain('条件：标准模式');
  expect(freqRow.notes).toContain('单位不一致，未自动换算');
  expect(freqRow.sources).toEqual(['https://example.com/spec-2', 'https://example.com/spec-3']);

  const { element, navigate } = await mount(
    <Products params={new URLSearchParams('companyId=comp-1')} />,
    async ({ params }) => {
      const p = params as Record<string, unknown>;
      if (p.compare) {
        return { data: { data: { items: [prod1, prod2], total: 2, page: 1, pageSize: 20 } } };
      }
      return {
        data: {
          data: {
            items: [prod1, prod2],
            total: 2,
            page: 1,
            pageSize: 20,
            productFacets: { lines: [], familiesByLine: {}, vendors: [{ code: 'comp-1', label: '示例声学', count: 2 }], verification: [], specs: [] },
          },
        },
      };
    },
  );

  // Card displays distinct product name + verified specs; compare button is outside RecordPreview button
  const cards = [...element.querySelectorAll('article.cry-ins-product-card')];
  expect(cards).toHaveLength(2);
  expect(cards[0].querySelector('.cry-ins-product-subtitle')?.textContent).toBe('工业声学成像仪');
  expect(cards[1].querySelector('.cry-ins-product-subtitle')).toBeNull();
  const specItems = [...cards[0].querySelectorAll('.cry-ins-product-specs div')].map((el) => el.textContent);
  expect(specItems).toEqual(['麦克风数128 个', '频率范围2-65 kHz']);

  const compareButtons = cards.map((card) => [...card.querySelectorAll('button')].find((b) => b.textContent === '加入对比')!);
  expect(compareButtons[0].closest('.cry-ins-product-open')).toBeNull();

  // Select 2 products -> comparison matrix with notes, diff filter, and direct sources
  await act(async () => compareButtons[0].click());
  expect(element.querySelector('section[aria-label="机型参数对比"]')).toBeNull();
  await act(async () => compareButtons[1].click());

  const panel = element.querySelector('section[aria-label="机型参数对比"]')!;
  expect(panel).toBeTruthy();
  expect(panel.textContent).toContain('单位不一致，未自动换算');
  expect(panel.textContent).toContain('条件：标准模式');
  expect(panel.textContent).toContain('存在冲突值');
  const compareMetas = [...panel.querySelectorAll('.cry-ins-compare-meta')];
  expect(compareMetas.length).toBeGreaterThan(0);
  expect(compareMetas.every((el) => el.tagName === 'SPAN')).toBe(true);
  expect(panel.querySelector('small.cry-ins-compare-meta')).toBeNull();
  expect(panel.querySelector('.cry-ins-compare-sources a[href="https://example.com/spec-2"]')).toBeTruthy();
  expect(panel.querySelector('a[href="https://example.com/ax-100"]')).toBeTruthy();

  const bodyRows = () => [...panel.querySelectorAll('tbody tr')];
  expect(bodyRows()).toHaveLength(3);
  const diffToggle = [...panel.querySelectorAll('button')].find((b) => b.textContent?.startsWith('仅看差异行'))!;
  await act(async () => diffToggle.click());
  expect(diffToggle.getAttribute('aria-pressed')).toBe('true');
  expect(bodyRows()).toHaveLength(2);

  // Product / News switch carries category=product and selected companyId
  const newsTab = [...element.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === '动态')!;
  await act(async () => newsTab.click());
  expect(navigate).toHaveBeenCalledWith('/insights/news?category=product&companyId=comp-1&from=%2Finsights%2Fproducts%3FcompanyId%3Dcomp-1');
});

it('renders responsive 2-column company grid, avoids zeroing empty metrics, renders 3-part profile drawer and company/news switch', async () => {
  expect(formatOptionalCount(undefined, ' 条')).toBe('—');
  expect(formatOptionalCount(null)).toBe('—');
  expect(formatOptionalCount(0, ' 条')).toBe('0 条');
  expect(companyNewsLink('comp-1')).toBe('/insights/news?companyId=comp-1&from=%2Finsights%2Fcompanies%3FsourceId%3Dcomp-1');

  const compNoMetrics: InsightsRow = {
    id: 'c-1', section: 'companies', sourceId: 'comp-1', nodeType: null, changedAt: null, hasImage: false, hasLogo: false,
    payload: {
      name: '无指标示例企业',
      country: 'CN',
      website: 'https://example.com/comp-1',
      facts: [{ code: 'f1', name: '成立年份', value: '2015', period: '2026', sourceUrl: 'https://example.com/fact' }],
    },
    activity: {
      count: undefined as unknown as number,
      latest: [{ sourceId: 'news-9', title: '发布声学新品', publishedAt: '2026-12-20T02:00:00Z' }],
    },
  };

  const { element, navigate } = await mount(
    <Companies exhibitions={false} params={new URLSearchParams()} />,
    async ({ params }) => {
      const p = params as Record<string, unknown>;
      if (p.collection === 'ins_products') {
        return { data: { data: { items: [{ id: 'p-9', section: 'products', sourceId: 'prod-9', payload: { model: 'M-9', familyName: '手持仪' } }], total: 1, page: 1, pageSize: 8 } } };
      }
      return {
        data: {
          data: {
            items: [compNoMetrics],
            total: 1,
            page: 1,
            pageSize: 10,
            companyFacets: { relations: [], regions: [], markets: [], lines: [] },
          },
        },
      };
    },
    '/insights/companies',
  );

  // Responsive 2-column grid wrapper + BrandMark + independent news link + no fake 0
  expect(element.querySelector('.cry-ins-company-grid-wrap .cry-ins-company-grid')).toBeTruthy();
  expect(element.querySelector('.cry-ins-company-card .cry-ins-brand')).toBeTruthy();
  expect(element.querySelector('.cry-ins-company-card a[href="/insights/news?sourceId=news-9"]')).toBeTruthy();
  const metricValues = [...element.querySelectorAll('.cry-ins-company-card .cry-ins-company-metrics dd')].map((dd) => dd.textContent?.trim());
  expect(metricValues).toEqual(['—', '—', '—']);

  // List mode also shows '—' instead of '0' for missing activityCount/productCount
  const listToggle = element.querySelector<HTMLButtonElement>('button[role="radio"][aria-label="列表视图"]')!;
  await act(async () => listToggle.click());
  const cells = [...element.querySelectorAll('tbody tr:first-child td')].map((td) => td.textContent?.trim());
  expect(cells.slice(-2)).toEqual(['—', '—']);

  // Switch back to cards and open DetailDrawer -> 3-part profile in order
  const cardsToggle = element.querySelector<HTMLButtonElement>('button[role="radio"][aria-label="卡片视图"]')!;
  await act(async () => cardsToggle.click());
  const titleBtn = [...element.querySelectorAll('button')].find((b) => b.textContent === '无指标示例企业')!;
  await act(async () => titleBtn.click());

  const drawer = element.querySelector('[data-slot="detail-drawer"]')!;
  const parts = [...drawer.querySelectorAll('[data-profile-part]')].map((el) => el.getAttribute('data-profile-part'));
  expect(parts).toEqual(['overview', 'models', 'activity']);
  expect(drawer.textContent).toContain('基本概况与核验指标');
  expect(drawer.textContent).toContain('已核验企业事实');
  expect(drawer.textContent).toContain('旗下对标机型');
  expect(drawer.textContent).toContain('M-9');
  expect(drawer.textContent).toContain('近期关联动态');
  expect(drawer.textContent).toContain('发布声学新品');
  expect(drawer.textContent).not.toContain('人员');

  // Company / News switch carries active companyId and return path
  const newsTab = [...element.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === '动态')!;
  await act(async () => newsTab.click());
  expect(navigate).toHaveBeenCalledWith('/insights/news?companyId=comp-1&from=%2Finsights%2Fcompanies%3FsourceId%3Dcomp-1');
});

it('adds related-company news switch on Markets and renders return link and semantic chip on News', async () => {
  const row = {
    id: 'm-1', section: 'industries' as const, sourceId: 'ind-1', nodeType: null, changedAt: null, hasImage: false,
    payload: { name: '电力巡检' },
    directions: [{ id: 'd-1', name: '局放监测' }],
    directionCount: 1,
    companies: [{ id: 'comp-1', name: '示例声学', hasLogo: false }],
    companyCount: 1,
    productCount: 4,
    activityCount: 3,
    activity: [],
  };

  expect(marketNewsLink({ tab: 'industries', row })).toBe(
    '/insights/news?scope=related_companies&scopeLabel=%E7%94%B5%E5%8A%9B%E5%B7%A1%E6%A3%80&companyId=comp-1&from=%2Finsights%2Fmarkets%3FsourceId%3Dind-1',
  );
  expect(sanitizeReturnPath('/insights/markets?tab=applications')).toBe('/insights/markets?tab=applications');
  expect(sanitizeReturnPath('//evil.example/x')).toBe('');
  expect(sanitizeReturnPath('https://evil.example/insights/markets')).toBe('');
  expect(returnLabel('/insights/markets?tab=applications')).toBe('返回应用库');
  expect(returnLabel('/insights/products?companyId=comp-1')).toBe('返回产品库');
  expect(returnLabel('/insights/companies')).toBe('返回公司库');

  const { element, navigate } = await mount(
    <Markets params={new URLSearchParams('tab=applications')} />,
    async () => ({ data: { data: { items: [row], trends: { regions: [], industries: [], coverage: [] } } } }),
    '/insights/markets?tab=applications',
  );

  expect(element.querySelector('.cry-ins-market-coverage')).toBeTruthy();
  const newsTab = [...element.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === '相关企业动态')!;
  await act(async () => newsTab.click());
  expect(navigate).toHaveBeenCalledWith('/insights/news?scope=related_companies&from=%2Finsights%2Fmarkets%3Ftab%3Dapplications');

  // Verify News renders semantic chip and return link without sending from/scope to listNews API
  const { element: newsEl, request: newsReq } = await mount(
    <News params={new URLSearchParams('scope=related_companies&scopeLabel=电力巡检&companyId=comp-1&from=/insights/markets?tab=applications')} />,
    async () => ({ data: { data: { items: [], total: 0, page: 1, pageSize: 15 } } }),
    '/insights/news',
  );
  expect(newsEl.textContent).toContain('相关企业动态：电力巡检');
  const backLink = newsEl.querySelector<HTMLAnchorElement>('a[href="/insights/markets?tab=applications"]');
  expect(backLink?.textContent).toBe('返回应用库');
  expect(newsReq.mock.calls[0][0].params).toEqual({ tab: 'all', companyId: 'comp-1', page: 1 });
});
