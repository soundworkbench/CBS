// @vitest-environment jsdom
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { InsightsRuntime, type ApiClient } from '../src/client/api';
import { Companies, Tenders } from '../src/client/catalog-ledgers';
import { Products } from '../src/client/products';
import { News } from '../src/client/news';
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

async function mount(view: React.ReactNode, items: object[], customRequest?: ApiClient['request']) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const element = document.body.appendChild(document.createElement('div'));
  const root = createRoot(element);
  const request = vi.fn<ApiClient['request']>(customRequest ?? (async () => ({ data: { data: {
    items, page: 1, total: items.length, pageSize: 10,
    companyFacets: { regions }, tenderFacets: { regions, stages: { active: 1, closed: 2 } },
    productFacets: { lines: [], vendors: [], specs: [] },
  } } })));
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
  const facet = (name: string) => [...element.querySelectorAll<HTMLButtonElement>('[data-slot="table-toolbar"] .sw-facet-trigger, [data-slot="collection-view"] .sw-facet-trigger')]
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

it('keeps multiple company facets, unified pageSize/offset, right-aligned numeric columns and region label in CollectionView', async () => {
  const companyPage1 = Array.from({ length: 10 }, (_, index) => ({
    section: 'companies',
    id: `c-${index + 1}`,
    sourceId: `comp-${index + 1}`,
    payload: { name: `测试企业 ${index + 1}`, country: 'CN', revenue: { value: 120000000, currency: 'CNY' }, headcount: 320 },
    productCount: 3 + index,
    activity: { count: 2 + index, latest: [] },
  }));
  const companyPage2 = [{
    section: 'companies',
    id: 'c-11',
    sourceId: 'comp-11',
    payload: { name: '测试企业 11', country: 'US', revenue: { value: 50000000, currency: 'USD' }, headcount: 150 },
    productCount: 9,
    activity: { count: 5, latest: [] },
  }];
  const { element, button, click, facet, option, last } = await mount(companies, companyPage1, async ({ params: req }) => {
    const currentPage = Number((req as Record<string, unknown>)?.page ?? 1);
    return {
      data: {
        data: {
          items: currentPage === 2 ? companyPage2 : companyPage1,
          page: currentPage,
          total: 11,
          pageSize: 10,
          companyFacets: { regions, relations: [], markets: [], lines: [] },
        },
      },
    };
  });
  expect(element.querySelector('aside, .cry-ins-catalog-columns, .cry-ins-catalog-filter')).toBeNull();
  expect(element.querySelector('[data-slot="collection-view"]')).toBeTruthy();
  expect(element.querySelectorAll('[data-slot="collection-view"] .sw-facet-trigger')).toHaveLength(4);
  // I09: Facet renamed from 区域 to 地区
  expect(facet('区域')).toBeUndefined();
  await click(facet('地区'));
  expect(option('国内').querySelector('.sw-facet-count')?.textContent).toBe('3');
  await click(option('国内'));
  expect(last()).toMatchObject({ region: 'domestic', page: 1, pageSize: 10 });
  await click(option('海外'));
  expect(option('海外').getAttribute('aria-checked')).toBe('true');
  expect(facet('地区').textContent).toContain('国内 +1');
  expect(facet('地区').title).toContain('海外');
  const facets = JSON.stringify({ region: ['domestic', 'overseas'] });
  expect(last()).toMatchObject({ facets, pageSize: 10, page: 1 });
  await click(facet('地区'));

  // I07: Navigate to page 2 and switch between cards and list without losing page/offset or pageSize
  await click(button('下一页'));
  expect(last()).toMatchObject({ facets, page: 2, pageSize: 10 });
  const listToggle = element.querySelector<HTMLButtonElement>('button[role="radio"][aria-label="列表视图"]')!;
  const cardsToggle = element.querySelector<HTMLButtonElement>('button[role="radio"][aria-label="卡片视图"]')!;
  await click(listToggle);
  expect(listToggle.getAttribute('aria-checked')).toBe('true');
  expect(last()).toMatchObject({ facets, page: 2, pageSize: 10 });
  expect(element.textContent).toContain('测试企业 11');

  // I08 & I09: Column 国家 preserved; 4 numeric columns right-aligned with tabular-nums
  const headers = [...element.querySelectorAll('th')];
  expect(headers.some(th => th.textContent === '国家')).toBe(true);
  for (const label of ['营收', '员工数', '近 3 月动态', '机型数']) {
    const idx = headers.findIndex(th => th.textContent?.startsWith(label));
    expect(idx).toBeGreaterThan(-1);
    expect(headers[idx].getAttribute('align')).toBe('right');
    const td = element.querySelectorAll('tbody tr:first-child td')[idx];
    expect(td.getAttribute('align')).toBe('right');
    expect(td.querySelector('.cry-ins-num')).toBeTruthy();
  }

  // Switch back to cards keeps page 2
  await click(cardsToggle);
  expect(cardsToggle.getAttribute('aria-checked')).toBe('true');
  expect(last()).toMatchObject({ facets, page: 2, pageSize: 10 });

  // I06: Sort via Display menu
  const displayBtn = [...element.querySelectorAll('button')].find(item => item.textContent?.startsWith('显示'))!;
  await act(async () => {
    displayBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  const modelsSort = [...element.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(item => item.textContent === '机型数')!;
  await click(modelsSort);
  expect(last()).toMatchObject({ sort: 'models', page: 1, pageSize: 10 });

  await click(button('重置'));
  expect(last()).toEqual({ collection: 'ins_companies', catalog: '1', pageSize: 10, page: 1, sort: 'models' });
  expect(facet('地区').dataset.active).toBe('false');
});

it('keeps tender presets, demoted status facet, deadline facet, relevant pill and right-aligned budget in CollectionView', async () => {
  const richTender = {
    section: 'tenders', id: '2', sourceId: 'b',
    payload: { title: '设备采购', buyer: '采购中心', budget: 120000, currency: 'CNY', region: 'domestic' },
  };
  const { element, button, click, facet, option, last } = await mount(tenders, [richTender], async () => ({
    data: {
      data: {
        items: [richTender],
        page: 1,
        total: 1,
        pageSize: 15,
        tenderFacets: { regions, stages: { active: 1, priority: 3, closed: 2, awarded: 4, canceled: 1 } },
      },
    },
  }));
  expect(element.querySelector('aside')).toBeNull();
  expect(element.querySelector('[data-slot="collection-view"]')).toBeTruthy();
  // I03: No Switch in actions; relevant is shown as a FilterPill
  expect(element.querySelector('[role="switch"]')).toBeNull();
  const relevantPill = element.querySelector('[data-slot="collection-filter-pill"][data-filter="relevant"]');
  expect(relevantPill).toBeTruthy();
  expect(last()).toMatchObject({ status: 'active', relevant: '1', page: 1, pageSize: 15 });

  // I01: View presets kept; status is demoted to More Filters (not pinned)
  expect(facet('状态')).toBeUndefined();
  expect(facet('截止时间')).toBeTruthy();

  // I02: Deadline facet maps priority to backend status=priority
  await click(facet('截止时间'));
  expect(option('七天内截止').querySelector('.sw-facet-count')?.textContent).toBe('3');
  await click(option('七天内截止'));
  await click(facet('截止时间'));
  expect(last()).toMatchObject({ status: 'priority', relevant: '1' });

  // I01: Open More Filters -> 状态 only has non-preset options (已截止、已中标、已取消)
  const addFilterBtn = element.querySelector<HTMLButtonElement>('button[aria-label="添加筛选"]')!;
  await click(addFilterBtn);
  const statusMenuItem = [...element.querySelectorAll<HTMLElement>('[cmdk-item]')].find(item => item.textContent?.startsWith('状态'))!;
  await click(statusMenuItem);
  const statusOptionLabels = [...element.querySelectorAll<HTMLElement>('[role="option"]')].map(item => item.textContent);
  expect(statusOptionLabels.some(text => text?.startsWith('已截止'))).toBe(true);
  expect(statusOptionLabels.some(text => text?.startsWith('已中标'))).toBe(true);
  expect(statusOptionLabels.some(text => text?.startsWith('已取消'))).toBe(true);
  expect(statusOptionLabels.some(text => text?.startsWith('招标中') || text?.startsWith('七天内截止'))).toBe(false);
  await click(option('已截止'));
  await click(addFilterBtn);

  // Switch to list mode and verify I04 right-aligned budget + tabular-nums
  const listToggle = element.querySelector<HTMLButtonElement>('button[role="radio"][aria-label="列表视图"]')!;
  const cardsToggle = element.querySelector<HTMLButtonElement>('button[role="radio"][aria-label="卡片视图"]')!;
  expect(cardsToggle.getAttribute('aria-checked')).toBe('true');
  await click(listToggle);
  expect(listToggle.getAttribute('aria-checked')).toBe('true');
  expect(last()).toMatchObject({ facets: JSON.stringify({ status: ['closed', 'priority'] }), relevant: '1' });
  expect(element.querySelector('tbody [data-slot="status-pill"]')?.textContent).toBe('招标中');
  const headers = [...element.querySelectorAll('th')];
  const budgetIndex = headers.findIndex(th => th.textContent === '预算');
  expect(budgetIndex).toBeGreaterThan(-1);
  expect(headers[budgetIndex].getAttribute('align')).toBe('right');
  const budgetCell = element.querySelectorAll('tbody tr:first-child td')[budgetIndex];
  expect(budgetCell.getAttribute('align')).toBe('right');
  expect(budgetCell.querySelector('.cry-ins-num')).toBeTruthy();
  expect(button('转商机')).toBeTruthy();

  // I03: 清除全部筛选 clears relevant pill and omits relevant from request
  await click(button('清除全部筛选'));
  expect(element.querySelector('[data-slot="collection-filter-pill"][data-filter="relevant"]')).toBeNull();
  expect(last()).toEqual({ collection: 'ins_tenders', catalog: '1', page: 1, pageSize: 15, status: 'active' });
});

it('respects URL ?relevant=0 in Tenders without presetting relevant pill', async () => {
  const { element, last } = await mount(<Tenders params={new URLSearchParams('relevant=0')} />, [tender]);
  expect(element.querySelector('[data-slot="collection-filter-pill"][data-filter="relevant"]')).toBeNull();
  expect(last()).toEqual({ collection: 'ins_tenders', catalog: '1', page: 1, pageSize: 15, status: 'active' });
});

it('supports manual server pagination and column display menu in Tenders CollectionView', async () => {
  const page1 = Array.from({ length: 15 }, (_, index) => ({
    section: 'tenders', id: `t-${index + 1}`, sourceId: `tender-${index + 1}`,
    payload: { title: `设备采购 ${index + 1}`, buyer: `采购中心 ${index + 1}` },
  }));
  const page2 = [{
    section: 'tenders', id: 't-16', sourceId: 'tender-16',
    payload: { title: '设备采购 16', buyer: '采购中心 16' },
  }];
  const { element, button, click, last } = await mount(tenders, page1, async ({ params: req }) => {
    const currentPage = Number((req as Record<string, unknown>)?.page ?? 1);
    return {
      data: {
        data: {
          items: currentPage === 2 ? page2 : page1,
          page: currentPage,
          total: 16,
          pageSize: 15,
          tenderFacets: { regions, stages: { active: 16, closed: 2 } },
        },
      },
    };
  });
  expect(last()).toMatchObject({ page: 1, pageSize: 15, status: 'active', relevant: '1' });
  expect(element.querySelector('.sw-cv-count')?.textContent).toMatch(/^(?:筛选出\s*|共\s*)?16\s*[项条]$/);
  await click(button('下一页'));
  expect(last()).toMatchObject({ page: 2, pageSize: 15 });
  expect(element.textContent).toContain('设备采购 16');
  await click(button('上一页'));
  expect(last()).toMatchObject({ page: 1, pageSize: 15 });

  // Column display menu only appears in list mode and preserves locked primary column
  expect(button('显示')).toBeUndefined();
  await click(element.querySelector<HTMLButtonElement>('button[role="radio"][aria-label="列表视图"]')!);
  const headers = () => [...element.querySelectorAll('th')].map(cell => cell.textContent);
  const original = headers();
  expect(original).toContain('采购机构');
  await act(async () => {
    button('显示').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  const choices = [...element.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')];
  expect(choices[0].getAttribute('aria-disabled')).toBe('true');
  const toggle = choices.find(item => item.textContent === '采购机构')!;
  await click(toggle);
  expect(headers()).toEqual(original.filter(name => name !== '采购机构'));
  expect(element.querySelector('tbody td:first-child button.sw-cv-open')).toBeTruthy();
  await click(toggle);
  expect(headers()).toEqual(original);
});

it('opens Tenders sourceId deep link directly with a single detail drawer', async () => {
  const deepTender = {
    section: 'tenders', id: 'deep-1', sourceId: 'deep-src-1',
    payload: { title: '深链专案招标', buyer: '深链采购办', status: 'closed' },
  };
  const { element, click, button } = await mount(
    <Tenders params={new URLSearchParams('sourceId=deep-src-1')} />,
    [tender],
    async ({ params: req }) => {
      const sourceId = (req as Record<string, unknown>)?.sourceId;
      return {
        data: {
          data: {
            items: sourceId === 'deep-src-1' ? [deepTender] : [tender],
            page: 1,
            total: 1,
            pageSize: 15,
            tenderFacets: { regions, stages: { active: 1, closed: 1 } },
          },
        },
      };
    },
  );
  const sheets = element.querySelectorAll('[data-slot="detail-drawer"]');
  expect(sheets).toHaveLength(1);
  expect(sheets[0].textContent).toContain('深链专案招标');
  await click(element.querySelector<HTMLButtonElement>('[data-slot="detail-drawer-close"]')!);
  expect(element.querySelectorAll('[data-slot="detail-drawer"]')).toHaveLength(0);
});

it('disables write actions in loading and error states and supports retry recovery in Tenders', async () => {
  const pendingList: { resolve(value: { data: unknown }): void; reject(err: Error): void }[] = [];
  const deepTender = {
    section: 'tenders', id: 'deep-2', sourceId: 'deep-src-2',
    payload: { title: '加载中深链项目', buyer: '测试采购方' },
  };
  const { element, click, button } = await mount(
    <Tenders params={new URLSearchParams('sourceId=deep-src-2')} />,
    [],
    ({ params: req }) => {
      const p = req as Record<string, unknown>;
      if (p?.collection === 'ins_user_follows') {
        return Promise.resolve({ data: { data: { items: [], total: 0, page: 1, pageSize: 1 } } });
      }
      if (p?.sourceId === 'deep-src-2') {
        return Promise.resolve({ data: { data: { items: [deepTender], total: 1, page: 1, pageSize: 15 } } });
      }
      return new Promise((resolve, reject) => pendingList.push({ resolve, reject }));
    },
  );

  // Loading state: collection shows loading, drawer write controls are disabled
  expect(element.querySelector('[data-slot="record-collection-loading"]')).toBeTruthy();
  expect(button('有用').disabled).toBe(true);
  expect(button('噪音').disabled).toBe(true);
  expect(button('待观察').disabled).toBe(true);
  expect(button('转商机本体').disabled).toBe(true);

  // Error state: reject list request -> error alert shown, write controls stay disabled
  await act(async () => pendingList[0].reject(new Error('Network Error')));
  expect(element.querySelector('[data-slot="record-collection-error"]')).toBeTruthy();
  expect(button('有用').disabled).toBe(true);
  expect(button('转商机本体').disabled).toBe(true);

  // Retry recovery -> resolves list, write controls re-enable
  await click(button('重试'));
  expect(pendingList).toHaveLength(2);
  await act(async () => pendingList[1].resolve({
    data: {
      data: {
        items: [tender],
        total: 1,
        page: 1,
        pageSize: 15,
        tenderFacets: { regions, stages: { active: 1, closed: 0 } },
      },
    },
  }));
  expect(element.querySelector('[data-slot="record-collection-error"]')).toBeNull();
  expect(button('有用').disabled).toBe(false);
  expect(button('转商机本体').disabled).toBe(false);
  expect(button('收藏').disabled).toBe(false);
  expect(button('转商机').disabled).toBe(false);
});

it('uses CollectionView presets, links participant pills to company detail, and keeps upcoming default clean in Exhibitions', async () => {
  const items = ['2099-01-01', '2000-01-01', '2099-02-01'].map((date, i) => ({
    id: String(i), sourceId: String(i), section: 'exhibitions', lines: [],
    participants: [{ id: 'p' + i, filterKey: 'p' + i, name: '参展方' + i, followed: false }],
    payload: { startDate: date, nameZh: '展会' + i, country: i === 2 ? 'UK' : 'CN' },
  }));
  const { element, button, click, facet, option } = await mount(<Exhibitions sourceId={null} />, items);
  const titles = () => [...element.querySelectorAll('article h3')].map(node => node.textContent);
  expect(element.querySelector('aside')).toBeNull();
  expect(element.querySelector('[data-slot="collection-view"]')).toBeTruthy();
  expect(element.querySelector('.cry-ins-exhibition-trend')).toBeTruthy();

  // I12: Default view is 即将举办 without active filter / clear button
  expect(titles()).toEqual(['展会0', '展会2']);
  expect(button('重置')).toBeUndefined();
  expect(button('清除全部筛选')).toBeUndefined();
  expect(facet('展会日期')).toBeUndefined();

  // I11: Card participant pill links directly to company detail and does not filter
  const participantLink = [...element.querySelectorAll<HTMLAnchorElement>('.cry-ins-exhibition-participants a')]
    .find(link => link.textContent === '参展方0')!;
  expect(participantLink).toBeTruthy();
  expect(participantLink.getAttribute('href')).toBe('/insights/companies?sourceId=p0');

  // I09 & I12: Filter by 地区 and reset stays within 即将举办 without mixing in past
  await click(facet('地区'));
  await click(option('国内'));
  await click(facet('地区'));
  expect(titles()).toEqual(['展会0']);
  await click(button('重置'));
  expect(titles()).toEqual(['展会0', '展会2']);

  // I10 & I11: Filter by top 公司 facet
  await click(facet('公司'));
  await click(option('参展方0'));
  await click(facet('公司'));
  expect(titles()).toEqual(['展会0']);
  await click(button('重置'));

  // I12: Switch view presets to 往届 and 全部
  const viewTab = (label: string) => [...element.querySelectorAll<HTMLButtonElement>('[data-slot="saved-views-bar"] button')]
    .find(btn => btn.textContent?.startsWith(label))!;
  await click(viewTab('往届'));
  expect(titles()).toEqual(['展会1']);
  await click(viewTab('全部'));
  expect(titles()).toEqual(['展会1', '展会0', '展会2']);
});

it('uses CollectionView presets, clear company count label and right-aligned numeric columns in Markets', async () => {
  const richMarket = {
    section: 'industries',
    id: 'm-1',
    sourceId: 'ind-1',
    payload: { name: '工业检测' },
    directions: [{ id: 'd-1', name: '超声无损' }],
    directionCount: 1,
    companies: [{ id: 'c-1', name: '示例企业', hasLogo: false }],
    companyCount: 5,
    productCount: 18,
    activityCount: 12,
    activity: [],
  };
  const { element, click, last } = await mount(<Markets params={params} />, [richMarket]);
  expect(element.querySelector('[data-slot="collection-view"]')).toBeTruthy();

  // I18: Clear count text instead of +5
  const countBtn = element.querySelector<HTMLButtonElement>('.cry-ins-company-total')!;
  expect(countBtn.textContent).toBe('共 5 家');
  expect(countBtn.textContent).not.toContain('+');

  // I17: View presets switch between 行业库 and 应用库
  const appsTab = [...element.querySelectorAll<HTMLButtonElement>('[data-slot="saved-views-bar"] button')]
    .find(btn => btn.textContent === '应用库')!;
  await click(appsTab);
  expect(last()).toMatchObject({ collection: 'ins_markets', report: 'market_catalog', section: 'applications' });

  // I19: Switch to list mode and verify 3 numeric columns are right-aligned with tabular-nums
  const listToggle = element.querySelector<HTMLButtonElement>('button[role="radio"][aria-label="列表视图"]')!;
  await click(listToggle);
  const headers = [...element.querySelectorAll('th')];
  for (const label of ['公司', '机型', '近 3 个月动态']) {
    const idx = headers.findIndex(th => th.textContent?.startsWith(label));
    expect(idx).toBeGreaterThan(-1);
    expect(headers[idx].getAttribute('align')).toBe('right');
    const td = element.querySelectorAll('tbody tr:first-child td')[idx];
    expect(td.getAttribute('align')).toBe('right');
    expect(td.querySelector('.cry-ins-num')).toBeTruthy();
  }
});

it.each([
  { view: companies, row: company, field: '国家' },
  { view: <Markets params={params} />, row: market, field: '细分方向' },
])('hides and restores the $field column in CollectionView without losing the primary link', async ({ view, row, field }) => {
  const { element, click } = await mount(view, [row]);
  const listToggle = element.querySelector<HTMLButtonElement>('button[role="radio"][aria-label="列表视图"]')!;
  await click(listToggle);
  const headers = () => [...element.querySelectorAll('th')].map(cell => cell.textContent);
  const original = headers();
  expect(original).toContain(field);
  const displayBtn = [...element.querySelectorAll('button')].find(item => item.textContent?.startsWith('显示'))!;
  await act(async () => {
    displayBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  const choices = [...element.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')];
  expect(choices[0].getAttribute('aria-disabled')).toBe('true');
  const toggle = choices.find(item => item.textContent === field)!;
  await click(toggle);
  expect(headers()).toEqual(original.filter(name => name !== field));
  expect(element.querySelectorAll('tbody tr:first-child td')).toHaveLength(original.length - 1);
  expect(element.querySelector('tbody td:first-child button.sw-cv-open')).toBeTruthy();
  await click(toggle);
  expect(headers()).toEqual(original);
});

it('hides and restores the 厂商 column in Products CollectionView without losing the primary link', async () => {
  const { element, click } = await mount(products, [product]);
  const listToggle = element.querySelector<HTMLButtonElement>('button[role="radio"][aria-label="列表视图"]')!;
  await click(listToggle);
  const headers = () => [...element.querySelectorAll('th')].map(cell => cell.textContent);
  const original = headers();
  expect(original).toContain('厂商');
  expect(original).toContain('产品类');
  expect(original).toContain('参数核验');
  expect(original).not.toContain('产品族');
  expect(original).not.toContain('核验状态');
  const displayBtn = [...element.querySelectorAll('button')].find(item => item.textContent?.startsWith('显示'))!;
  await act(async () => {
    displayBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  const choices = [...element.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')];
  expect(choices[0].getAttribute('aria-disabled')).toBe('true');
  const toggle = choices.find(item => item.textContent === '厂商')!;
  await click(toggle);
  expect(headers()).toEqual(original.filter(name => name !== '厂商'));
  expect(element.querySelectorAll('tbody tr:first-child td')).toHaveLength(original.length - 1);
  expect(element.querySelector('tbody td:first-child button.sw-cv-open')).toBeTruthy();
  await click(toggle);
  expect(headers()).toEqual(original);
});

it('migrates Products to CollectionView with unified pageSize, number range filter, renamed columns and conditional comparison (I13-I16)', async () => {
  const freqSpec = { code: '["freq","Hz"]', label: '频率 · Hz', count: 2, min: 20, max: 20000 };
  const page1 = Array.from({ length: 20 }, (_, index) => ({
    section: 'products',
    id: `p-${index + 1}`,
    sourceId: `prod-${index + 1}`,
    productLineLabel: '声像',
    familyLabel: '手持声像仪',
    payload: {
      model: `Model-${index + 1}`,
      companyName: '示例厂商',
      specs: [{ key: 'freq', label: '频率', value: 100 + index, unit: 'Hz', verifiedAt: '2026-12-01' }],
    },
  }));
  const page2 = [{
    section: 'products',
    id: 'p-21',
    sourceId: 'prod-21',
    productLineLabel: '声像',
    familyLabel: '手持声像仪',
    payload: {
      model: 'Model-21',
      companyName: '示例厂商',
      specs: [{ key: 'freq', label: '频率', value: 500, unit: 'Hz', verifiedAt: '2026-12-01' }],
    },
  }];
  const { element, button, click, facet, option, last } = await mount(products, page1, async ({ params: req }) => {
    const p = req as Record<string, unknown>;
    if (p.compare) {
      const ids = JSON.parse(String(p.compare)) as string[];
      const items = [...page1, ...page2].filter(item => ids.includes(item.sourceId));
      return { data: { data: { items, total: items.length, page: 1, pageSize: 20 } } };
    }
    const currentPage = Number(p.page ?? 1);
    return {
      data: {
        data: {
          items: currentPage === 2 ? page2 : page1,
          page: currentPage,
          total: 21,
          pageSize: 20,
          productFacets: {
            lines: [{ code: 'L1', label: '声像', count: 21 }],
            familiesByLine: { L1: [{ code: 'F1', label: '手持声像仪', count: 21 }] },
            vendors: [{ code: 'V1', label: '示例厂商', count: 21 }],
            verification: [{ code: 'verified', label: '已核验', count: 21 }],
            specs: [freqSpec],
          },
        },
      },
    };
  });

  // I13: Uses CollectionView, unified pageSize=20 across cards and list without resetting page
  expect(element.querySelector('[data-slot="collection-view"]')).toBeTruthy();
  expect(last()).toMatchObject({ collection: 'ins_products', page: 1, pageSize: 20, sort: 'recommended' });
  // I16: No empty comparison card when 0 products selected
  expect(element.querySelector('section[aria-label="机型参数对比"]')).toBeNull();

  await click(button('下一页'));
  expect(last()).toMatchObject({ page: 2, pageSize: 20 });
  const listToggle = element.querySelector<HTMLButtonElement>('button[role="radio"][aria-label="列表视图"]')!;
  await click(listToggle);
  expect(last()).toMatchObject({ page: 2, pageSize: 20 });
  expect(element.textContent).toContain('Model-21');

  // I15: Unified column labels and right-aligned numeric verification column
  const headers = [...element.querySelectorAll('th')];
  const verifyIdx = headers.findIndex(th => th.textContent === '参数核验');
  expect(verifyIdx).toBeGreaterThan(-1);
  expect(headers[verifyIdx].getAttribute('align')).toBe('right');
  const verifyCell = element.querySelectorAll('tbody tr:first-child td')[verifyIdx];
  expect(verifyCell.getAttribute('align')).toBe('right');
  expect(verifyCell.querySelector('.cry-ins-num')).toBeTruthy();

  // I14: Spec range uses CollectionView number filter instead of separate form row
  await click(facet('核心参数'));
  await click(option('频率 · Hz'));
  await click(facet('核心参数'));
  expect(element.querySelector('form.sw-form-grid')).toBeNull();
  const rangeTrigger = element.querySelector<HTMLButtonElement>('[data-filter="specRange"]')!;
  expect(rangeTrigger).toBeTruthy();
  await click(rangeTrigger);
  const fromInput = element.querySelector<HTMLInputElement>('input[name="specRange-from"]')!;
  const toInput = element.querySelector<HTMLInputElement>('input[name="specRange-to"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(fromInput, '100');
    fromInput.dispatchEvent(new Event('input', { bubbles: true }));
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(toInput, '500');
    toInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(last()).toMatchObject({ spec: freqSpec.code, min: '100', max: '500', page: 1 });
  expect(rangeTrigger.textContent).toContain('100 至 500');
  await click(rangeTrigger);
  await click(button('重置'));
  expect(last()).not.toHaveProperty('spec');
  expect(last()).not.toHaveProperty('min');
  expect(element.querySelector('[data-filter="specRange"]')).toBeNull();

  // I16: Selecting 1 model does not show comparison card; selecting 2 shows comparison matrix
  const compareButtons = () => [...element.querySelectorAll('button')].filter(b => b.textContent === '加入对比');
  await click(compareButtons()[0]);
  expect(element.querySelector('section[aria-label="机型参数对比"]')).toBeNull();
  await click(compareButtons()[0]);
  const comparisonSection = element.querySelector('section[aria-label="机型参数对比"]');
  expect(comparisonSection).toBeTruthy();
  expect(comparisonSection?.textContent).toContain('Model-1');
  expect(comparisonSection?.textContent).toContain('Model-2');
  await click(button('清空对比'));
  expect(element.querySelector('section[aria-label="机型参数对比"]')).toBeNull();
});

it('migrates News to CollectionView with view presets, disambiguated channel labels, cluster boolean facet, DetailDrawer and no right rail (I20-I23)', async () => {
  const story = {
    section: 'news',
    id: 'n-1',
    sourceId: 'news-1',
    channel: 'standard',
    triage: null,
    followed: false,
    payload: {
      title: 'ISO 声学新标准发布',
      category: 'standard',
      sourceName: 'ISO',
      publishedAt: '2026-12-10T01:00:00Z',
      summary: '国际标准化组织发布最新测量规范。',
    },
  };
  const { element, button, click, facet, option, last, request } = await mount(
    <News params={params} />,
    [story],
    async ({ params: req }) => {
      const p = req as Record<string, unknown>;
      if (p.storyId) {
        return { data: { data: { items: [story], timeline: [] } } };
      }
      return { data: { data: { items: [story], total: 1, page: 1, pageSize: 15 } } };
    },
  );

  // I20 & I23: No right rail, no ReaderFilters, no DigestPreview card or listDigests request
  expect(element.querySelector('[data-slot="collection-view"]')).toBeTruthy();
  expect(element.querySelector('aside, .cry-ins-reader-filters, .cry-ins-digest-teaser')).toBeNull();
  expect(request.mock.calls.every(([{ url }]) => !url.includes('listDigests'))).toBe(true);

  // I21: Disambiguated channel labels (标准机构 / 上市公司公告) vs category labels (标准 / 财报)
  expect(element.textContent).toContain('标准机构');
  await click(facet('来源渠道'));
  expect(option('标准机构')).toBeTruthy();
  expect(option('上市公司公告')).toBeTruthy();
  await click(option('标准机构'));
  await click(facet('来源渠道'));
  expect(last()).toMatchObject({ channel: 'standard', page: 1 });

  await click(facet('资讯类别'));
  expect(option('标准')).toBeTruthy();
  expect(option('财报')).toBeTruthy();
  await click(option('财报'));
  await click(facet('资讯类别'));
  expect(last()).toMatchObject({ channel: 'standard', category: 'earnings', page: 1 });

  // I22: Cluster boolean facet (no Switch) and reset clears all filters including cluster
  expect(element.querySelector('[role="switch"]')).toBeNull();
  await click(facet('按事件聚合'));
  await click(option('是'));
  await click(facet('按事件聚合'));
  expect(last()).toMatchObject({ channel: 'standard', category: 'earnings', cluster: '1', page: 1 });
  await click(button('重置'));
  expect(last()).toEqual({ tab: 'all', page: 1 });

  // I22: View presets switch tab
  const featuredTab = [...element.querySelectorAll<HTMLButtonElement>('[data-slot="saved-views-bar"] button')]
    .find(btn => btn.textContent === '精选')!;
  await click(featuredTab);
  expect(last()).toMatchObject({ tab: 'featured', page: 1 });

  // I22: Clicking story title opens DetailDrawer directly
  await click(button('ISO 声学新标准发布'));
  const drawer = element.querySelector('[data-slot="detail-drawer"]');
  expect(drawer).toBeTruthy();
  expect(drawer?.textContent).toContain('ISO 声学新标准发布');
  expect(drawer?.textContent).toContain('同事件脉络');
});

it('debounces company search input and cancels pending input when cleared', async () => {
  const { element, click, last, request } = await mount(companies, [company]);
  const input = element.querySelector<HTMLInputElement>('input[type="search"]')!;
  const type = async (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await type('测');
  await type('测试');
  expect(request).toHaveBeenCalledTimes(1);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 280)); });
  expect(last()).toMatchObject({ q: '测试' });
  await type('待取消');
  await click(element.querySelector<HTMLButtonElement>('button[aria-label="清空搜索"]')!);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 280)); });
  expect(input.value).toBe('');
  expect(last()).not.toHaveProperty('q');
  expect(request).toHaveBeenCalledTimes(3);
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
  expect(element.querySelector('[data-slot="detail-drawer"]')?.textContent).toContain('测试条目');
  await click(element.querySelector<HTMLButtonElement>('[data-slot="detail-drawer-close"]')!);
  expect(button('测试条目')).toBe(trigger);
});
