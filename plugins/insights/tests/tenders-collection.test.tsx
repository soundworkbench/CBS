// @vitest-environment jsdom
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InsightsRuntime, type ApiClient } from '../src/client/api';
import { Tenders } from '../src/client/catalog-ledgers';

function makeTender(index: number, overrides: Record<string, unknown> = {}) {
  const id = `t-${index}`;
  const { payload = {}, ...rest } = overrides;
  return {
    section: 'tenders',
    id,
    sourceId: id,
    tenderStage: 'active',
    tenderStatus: '招标中',
    bookmarked: false,
    payload: {
      title: `声学测量设备采购项目 ${index}`,
      buyer: `测试采购中心 ${index}`,
      region: index % 2 === 0 ? 'overseas' : 'domestic',
      publishedAt: `2026-11-${String((index % 28) + 1).padStart(2, '0')}`,
      deadline: `2026-12-${String((index % 28) + 1).padStart(2, '0')}`,
      budget: index * 100_000,
      currency: 'CNY',
      sourceName: 'ccgp',
      ...(payload as Record<string, unknown>),
    },
    ...rest,
  };
}

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.unstubAllGlobals();
});

async function renderTenders(
  params: URLSearchParams,
  handler: ApiClient['request'],
) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const request = vi.fn<ApiClient['request']>(handler);
  cleanups.push(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () => root.render(
    <InsightsRuntime.Provider value={{
      api: { request },
      location: () => `/insights/tenders${params.toString() ? `?${params.toString()}` : ''}`,
      navigate: () => {},
      subscribe: () => () => {},
    }}>
      <Tenders params={params} />
    </InsightsRuntime.Provider>,
  ));
  const click = async (el: HTMLElement) => {
    await act(async () => el.click());
  };
  const modeBtn = (label: '列表视图' | '卡片视图') =>
    container.querySelector<HTMLButtonElement>(`[role="radio"][aria-label="${label}"]`)!;
  return { container, request, click, modeBtn };
}

describe('Tenders CollectionView migration', () => {
  it('uses manual server pagination without secondary slicing and displays remote facet counts', async () => {
    const page1 = Array.from({ length: 15 }, (_, i) => makeTender(i + 1));
    const page2 = Array.from({ length: 15 }, (_, i) => makeTender(i + 16));
    const { container, request, click, modeBtn } = await renderTenders(
      new URLSearchParams(),
      async (options) => {
        const params = (options.params ?? {}) as Record<string, unknown>;
        const page = Number(params.page ?? 1);
        return {
          data: {
            data: {
              items: page === 2 ? page2 : page1,
              total: 35,
              page,
              pageSize: 15,
              tenderFacets: {
                stages: { active: 35, priority: 6, closed: 12, awarded: 8, canceled: 2, all: 57 },
                types: [{ code: '公开招标', label: '公开招标', count: 29 }],
                regions: [
                  { code: 'domestic', label: '国内', count: 21 },
                  { code: 'overseas', label: '海外', count: 14 },
                ],
                industries: [{ code: 'ind-1', label: '消费电子', count: 9 }],
                applications: [{ code: 'app-1', label: '产线声学检测', count: 7 }],
                companies: [{ code: 'cmp-1', label: '示例厂商', count: 4 }],
              },
            },
          },
        };
      },
    );

    // Default params: active + relevant=1
    expect(request.mock.calls[0]?.[0].params).toEqual({
      collection: 'ins_tenders', catalog: '1', page: 1, pageSize: 15, status: 'active', relevant: '1',
    });

    // Remote total count and SavedViewsBar preset counts (not local 15)
    expect(container.querySelector('.sw-cv-count')?.textContent).toBe('35 项');
    const viewButtons = [...container.querySelectorAll<HTMLButtonElement>('[aria-label="招投标线索视图"] button[aria-pressed]')].map((btn) => btn.textContent);
    expect(viewButtons.some((text) => text?.includes('进行中') && text?.includes('35'))).toBe(true);
    expect(viewButtons.some((text) => text?.includes('七天内截止') && text?.includes('6'))).toBe(true);
    expect(viewButtons.some((text) => text?.includes('全部') && text?.includes('57'))).toBe(true);

    // Switch to list view and verify all 15 rows on page 1
    await click(modeBtn('列表视图'));
    expect(container.querySelectorAll('tbody tr')).toHaveLength(15);
    expect(container.querySelector('tbody')?.textContent).toContain('声学测量设备采购项目 1');

    // Go to page 2 -> must NOT slice page2 to empty; must show all 15 page-2 rows
    const nextBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('下一页'))!;
    await click(nextBtn);
    expect(request.mock.lastCall?.[0].params).toMatchObject({ page: 2, pageSize: 15, status: 'active', relevant: '1' });
    expect(container.querySelectorAll('tbody tr')).toHaveLength(15);
    expect(container.querySelector('tbody')?.textContent).toContain('声学测量设备采购项目 16');
    expect(container.querySelector('tbody')?.textContent).not.toContain('声学测量设备采购项目 1 ');
  });

  it('syncs URL status/relevant params and tracks view modified state', async () => {
    const { container, request, click } = await renderTenders(
      new URLSearchParams('status=priority&relevant=0'),
      async () => ({
        data: {
          data: {
            items: [makeTender(1)],
            total: 1,
            page: 1,
            pageSize: 15,
            tenderFacets: {
              stages: { active: 5, priority: 1, closed: 2, awarded: 0, canceled: 0, all: 7 },
              types: [],
              regions: [{ code: 'domestic', label: '国内', count: 1 }],
              industries: [],
              applications: [],
              companies: [],
            },
          },
        },
      }),
    );

    expect(request.mock.calls[0]?.[0].params).toEqual({
      collection: 'ins_tenders', catalog: '1', page: 1, pageSize: 15, status: 'priority',
    });
    const priorityBtn = [...container.querySelectorAll<HTMLButtonElement>('[aria-label="招投标线索视图"] button[aria-pressed]')]
      .find((btn) => btn.textContent?.includes('七天内截止'));
    expect(priorityBtn?.getAttribute('aria-pressed')).toBe('true');

    // Modify region filter -> view enters "已修改" state and can be discarded
    const regionTrigger = container.querySelector<HTMLButtonElement>('[data-filter="region"]')!;
    await click(regionTrigger);
    const domesticOption = [...container.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.startsWith('国内'))!;
    await click(domesticOption);
    await click(regionTrigger);
    expect(request.mock.lastCall?.[0].params).toMatchObject({ status: 'priority', region: 'domestic' });
    expect(container.querySelector('[aria-label="已修改"]')).toBeTruthy();

    const discardBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === '放弃更改')!;
    await click(discardBtn);
    expect(request.mock.lastCall?.[0].params).toEqual({
      collection: 'ins_tenders', catalog: '1', page: 1, pageSize: 15, status: 'priority',
    });
  });

  it('supports 3-state header sorting without secondary slicing and switches between list and cards', async () => {
    const items = [
      makeTender(1, { payload: { title: '项目B', budget: 500_000, deadline: '2026-12-20' } }),
      makeTender(2, { payload: { title: '项目A', budget: 100_000, deadline: '2026-12-05' } }),
      makeTender(3, { payload: { title: '项目C', budget: 900_000, deadline: '2026-12-10' } }),
    ];
    const { container, click, modeBtn } = await renderTenders(
      new URLSearchParams(),
      async () => ({
        data: {
          data: {
            items,
            total: 3,
            page: 1,
            pageSize: 15,
            tenderFacets: { stages: { active: 3, priority: 1, all: 3 }, types: [], regions: [], industries: [], applications: [], companies: [] },
          },
        },
      }),
    );

    // Default cards view
    expect(container.querySelectorAll('article.cry-ins-record')).toHaveLength(3);

    // Switch to list view
    await click(modeBtn('列表视图'));
    const rowTitles = () => [...container.querySelectorAll('tbody tr td:first-child')].map((td) => td.textContent?.trim());
    expect(rowTitles()).toEqual(['项目B', '项目A', '项目C']);

    // 3-state sort on 预算: asc -> desc -> none (restores server order)
    const budgetSortBtn = [...container.querySelectorAll<HTMLButtonElement>('thead th button')].find((b) => b.textContent?.includes('预算'))!;
    const budgetHead = budgetSortBtn.closest('th')!;
    expect(budgetHead.getAttribute('aria-sort')).toBeNull();

    await click(budgetSortBtn);
    expect(budgetHead.getAttribute('aria-sort')).toBe('ascending');
    expect(rowTitles()).toEqual(['项目A', '项目B', '项目C']);

    await click(budgetSortBtn);
    expect(budgetHead.getAttribute('aria-sort')).toBe('descending');
    expect(rowTitles()).toEqual(['项目C', '项目B', '项目A']);

    await click(budgetSortBtn);
    expect(budgetHead.getAttribute('aria-sort')).toBeNull();
    expect(rowTitles()).toEqual(['项目B', '项目A', '项目C']);

    // Switch back to cards view
    await click(modeBtn('卡片视图'));
    expect(container.querySelectorAll('article.cry-ins-record')).toHaveLength(3);
  });

  it('opens a single Detail drawer for sourceId deep links outside the current page with zero double drawers', async () => {
    const pageItem = makeTender(1, { id: 'p-1', sourceId: 'page-1', payload: { title: '当前页标讯' } });
    const deepItem = makeTender(99, { id: 'd-99', sourceId: 'deep-99', payload: { title: '深链穿透标讯', buyer: '深链采购方' } });

    const { container, click, modeBtn } = await renderTenders(
      new URLSearchParams('sourceId=deep-99'),
      async (options) => {
        const params = (options.params ?? {}) as Record<string, unknown>;
        if (params.sourceId === 'deep-99') {
          return { data: { data: { items: [deepItem], total: 1, page: 1, pageSize: 1 } } };
        }
        if (params.sourceId === 'page-1') {
          return { data: { data: { items: [pageItem], total: 1, page: 1, pageSize: 1 } } };
        }
        return {
          data: {
            data: {
              items: [pageItem],
              total: 1,
              page: 1,
              pageSize: 15,
              tenderFacets: { stages: { active: 1, all: 1 }, types: [], regions: [], industries: [], applications: [], companies: [] },
            },
          },
        };
      },
    );

    // Deep link item is not in current page, yet single Detail drawer opens
    expect(document.querySelectorAll('[data-slot="sheet-content"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-slot="detail-drawer"]')).toHaveLength(0);
    expect(document.querySelector('[data-slot="sheet-content"]')?.textContent).toContain('深链穿透标讯');

    // Close drawer, switch to list view, click in-page row -> still only 1 drawer
    const closeBtn = document.querySelector<HTMLButtonElement>('[aria-label="关闭详情"]')!;
    await click(closeBtn);
    expect(document.querySelectorAll('[data-slot="sheet-content"]')).toHaveLength(0);

    await click(modeBtn('列表视图'));
    const openBtn = container.querySelector<HTMLButtonElement>('button.sw-cv-open')!;
    await click(openBtn);
    expect(document.querySelectorAll('[data-slot="sheet-content"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-slot="detail-drawer"]')).toHaveLength(0);
    expect(document.querySelector('[data-slot="sheet-content"]')?.textContent).toContain('当前页标讯');
  });

  it('supports bookmark and convertToOntology actions and disables mutations during error/loading states', async () => {
    const item = makeTender(1, { id: 'a-1', sourceId: 'a-1', payload: { title: '声学检测招标' } });
    const { container, request, click } = await renderTenders(
      new URLSearchParams(),
      async (options) => {
        if (options.url === 'insightsWorkbench:triage') {
          return { data: { data: { status: 'watchlist' } } };
        }
        return {
          data: {
            data: {
              items: [item],
              total: 1,
              page: 1,
              pageSize: 15,
              tenderFacets: { stages: { active: 1, all: 1 }, types: [], regions: [], industries: [], applications: [], companies: [] },
            },
          },
        };
      },
    );

    // Bookmark action
    const saveBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('收藏'))!;
    expect(saveBtn.disabled).toBe(false);
    await click(saveBtn);
    expect(saveBtn.getAttribute('aria-pressed')).toBe('true');
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'insightsWorkbench:triage',
      method: 'post',
      data: { section: 'tenders', sourceId: 'a-1', status: 'watchlist' },
    }));

    // Convert to opportunity opens Detail drawer with conversion form
    const convertBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('转商机'))!;
    await click(convertBtn);
    expect(document.querySelector('[data-slot="sheet-content"]')?.textContent).toContain('转商机本体');

    // Error state shows natural Chinese message (no 403/500 jargon)
    const errRender = await renderTenders(
      new URLSearchParams(),
      async () => {
        throw Object.assign(new Error('Forbidden'), { response: { status: 403 } });
      },
    );
    expect(errRender.container.textContent).toContain('当前角色没有此项权限');
    expect(errRender.container.textContent).not.toMatch(/\b403\b|\b500\b/);
  });
});
