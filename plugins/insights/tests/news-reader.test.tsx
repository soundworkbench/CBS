// @vitest-environment jsdom
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InsightsRuntime, type ApiClient, type InsightsRow } from '../src/client/api';
import { cleanNewsSummary, News, NEWS_QUICK_FILTERS, resolveNewsIdentity } from '../src/client/news';

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function makeNewsRow(overrides: Partial<InsightsRow & {
  channel: string;
  triage: string | null;
  followed: boolean;
  target?: { target_type: string; target_key: string; label: string };
  related?: { sourceId: string; title: string; source: string; publishedAt: string }[];
}> = {}) {
  const { payload, ...rest } = overrides;
  return {
    id: 'n-1',
    section: 'news' as const,
    sourceId: 'news-1',
    nodeType: null,
    changedAt: null,
    hasImage: false,
    hasLogo: false,
    hasCover: false,
    channel: 'media',
    triage: null,
    followed: false,
    target: { target_type: 'company', target_key: 'comp-1', label: '示例声学' },
    payload: {
      title: '新一代声学相机发布',
      summary: '用于工业现场巡检的高灵敏度声学成像设备正式上市。',
      category: 'product',
      sourceName: '行业周刊',
      publishedAt: '2026-12-18T02:00:00Z',
      url: 'https://example.org/news-1',
      companies: [{ id: 'comp-1', name: '示例声学' }],
      ...(payload ?? {}),
    },
    ...rest,
  };
}

async function mountNews(
  items: ReturnType<typeof makeNewsRow>[],
  params = new URLSearchParams(),
  customRequest?: ApiClient['request'],
) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const element = document.body.appendChild(document.createElement('div'));
  element.className = 'cry-ins-root';
  const root = createRoot(element);
  const request = vi.fn<ApiClient['request']>(customRequest ?? (async ({ url, params: req }) => {
    if (url.endsWith(':productImage')) {
      return { data: new Blob(['img'], { type: 'image/png' }) };
    }
    const p = (req ?? {}) as Record<string, unknown>;
    if (p.storyId) {
      const found = items.find((item) => item.sourceId === p.storyId) ?? items[0];
      return { data: { data: { items: found ? [found] : [], timeline: [] } } };
    }
    return { data: { data: { items, total: items.length, page: Number(p.page ?? 1), pageSize: 15 } } };
  }));
  cleanups.push(async () => {
    await act(async () => root.unmount());
    element.remove();
  });
  await act(async () => root.render(
    <InsightsRuntime.Provider value={{
      api: { request },
      location: () => '/insights/news',
      navigate: () => {},
      subscribe: () => () => {},
    }}>
      <News params={params} />
    </InsightsRuntime.Provider>,
  ));
  const click = async (node: HTMLElement) => {
    await act(async () => node.click());
  };
  const lastListParams = () => [...request.mock.calls]
    .reverse()
    .find(([{ url, params: p }]) => url.endsWith(':listNews') && !(p as Record<string, unknown> | undefined)?.storyId)?.[0].params;
  return { element, request, click, lastListParams };
}

describe('News P0a reader experience', () => {
  it('renders 1-click quick filters in contextBar, toggles and combines category + channel, and renders channel icons', async () => {
    const rows = [
      makeNewsRow({ id: 'n-1', sourceId: 'news-1', channel: 'wechat' }),
      makeNewsRow({ id: 'n-2', sourceId: 'news-2', channel: 'linkedin', payload: { title: '海外新品', sourceName: 'LinkedIn', url: 'https://example.org/2' } }),
      makeNewsRow({ id: 'n-3', sourceId: 'news-3', channel: 'youtube', payload: { title: '现场演示视频', sourceName: 'YouTube', url: 'https://example.org/3' } }),
    ];
    const { element, click, lastListParams } = await mountNews(rows);

    const contextBar = element.querySelector('[data-slot="collection-context"]');
    expect(contextBar).toBeTruthy();
    const quickButtons = [...contextBar!.querySelectorAll<HTMLButtonElement>('[data-quick-filter]')];
    expect(quickButtons).toHaveLength(NEWS_QUICK_FILTERS.length);

    // Default view remains 'all'
    expect(lastListParams()).toEqual({ tab: 'all', page: 1 });

    // Click category quick filter -> activates; click channel quick filter -> combines
    const productBtn = contextBar!.querySelector<HTMLButtonElement>('[data-quick-filter="category:product"]')!;
    const wechatBtn = contextBar!.querySelector<HTMLButtonElement>('[data-quick-filter="channel:wechat"]')!;
    await click(productBtn);
    expect(productBtn.getAttribute('aria-pressed')).toBe('true');
    expect(lastListParams()).toMatchObject({ tab: 'all', category: 'product', page: 1 });

    await click(wechatBtn);
    expect(wechatBtn.getAttribute('aria-pressed')).toBe('true');
    expect(lastListParams()).toMatchObject({ tab: 'all', category: 'product', channel: 'wechat', page: 1 });
    expect(window.location.search).toContain('category=product');
    expect(window.location.search).toContain('channel=wechat');

    // Click active category again -> cancels category while preserving channel
    await click(productBtn);
    expect(productBtn.getAttribute('aria-pressed')).toBe('false');
    expect(lastListParams()).toEqual({ tab: 'all', channel: 'wechat', page: 1 });

    // Channel badges include icon SVG alongside channel label
    const badges = [...element.querySelectorAll('.cry-ins-channel-badge')];
    expect(badges.length).toBe(3);
    for (const badge of badges) {
      expect(badge.querySelector('svg.cry-ins-channel-icon')).toBeTruthy();
    }
  });

  it('restores state from URL params and browser popstate, and clears company scope cleanly', async () => {
    const initialParams = new URLSearchParams('tab=featured&channel=linkedin&category=earnings&q=声学&companyId=comp-1');
    const { element, click, lastListParams } = await mountNews([makeNewsRow()], initialParams);

    expect(lastListParams()).toEqual({
      tab: 'featured',
      channel: 'linkedin',
      category: 'earnings',
      q: '声学',
      companyId: 'comp-1',
      page: 1,
    });
    expect(element.querySelector('.cry-ins-scope-chip')?.textContent).toContain('示例声学');

    // Clear company scope
    const clearCompanyBtn = element.querySelector<HTMLButtonElement>('button[aria-label="清除公司范围"]')!;
    await click(clearCompanyBtn);
    expect(element.querySelector('.cry-ins-scope-chip')).toBeNull();
    expect(lastListParams()).not.toHaveProperty('companyId');

    // Simulate browser Back/Forward via popstate
    window.history.replaceState(null, '', '/?tab=all&category=technology');
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(lastListParams()).toEqual({ tab: 'all', category: 'technology', page: 1 });
    expect(element.querySelector('[data-quick-filter="category:technology"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('defers search during IME composition and clamps queries to 120 characters', async () => {
    vi.useFakeTimers();
    try {
      const { element, request, lastListParams } = await mountNews([makeNewsRow()]);
      const input = element.querySelector<HTMLInputElement>('input[type="search"]')!;
      const initialCalls = request.mock.calls.length;

      const setInput = async (value: string) => act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });

      await act(async () => {
        input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      });
      await setInput('shengxue');
      await act(async () => { vi.advanceTimersByTime(350); });
      // Must not fire request while IME composition is active
      expect(request.mock.calls.length).toBe(initialCalls);

      await setInput('声学相机');
      await act(async () => {
        input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
      });
      await act(async () => { vi.advanceTimersByTime(260); });
      expect(lastListParams()).toMatchObject({ q: '声学相机', page: 1 });

      // Query > 120 chars is clamped
      const longQuery = '测'.repeat(150);
      await setInput(longQuery);
      await act(async () => { vi.advanceTimersByTime(260); });
      expect((lastListParams() as { q?: string })?.q?.length).toBe(120);
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses minimalist hairline feed without sw-card and enforces strict identity/logo consistency', async () => {
    const thirdPartyRow = makeNewsRow({
      id: 'n-media',
      sourceId: 'news-media',
      hasLogo: false,
      logoCompanyId: 'comp-1',
      payload: {
        title: '第三方媒体报道示例声学',
        sourceName: '行业周刊',
        companies: [{ id: 'comp-1', name: '示例声学' }],
      },
    });
    const officialRow = makeNewsRow({
      id: 'n-official',
      sourceId: 'news-official',
      hasLogo: false,
      logoCompanyId: 'comp-1',
      payload: {
        title: '示例声学官方发布',
        sourceName: '示例声学',
        companies: [{ id: 'comp-1', name: '示例声学' }],
      },
    });
    const sourceLogoRow = makeNewsRow({
      id: 'n-source-logo',
      sourceId: 'news-source-logo',
      hasLogo: true,
      logoCompanyId: 'comp-1',
      payload: {
        title: '带来源图标的报道',
        sourceName: '声学前沿',
        companies: [{ id: 'comp-1', name: '示例声学' }],
      },
    });

    expect(resolveNewsIdentity(thirdPartyRow)).toEqual({ name: '行业周刊', brandId: '', brandKind: 'sourceLogo' });
    expect(resolveNewsIdentity(officialRow)).toEqual({ name: '示例声学', brandId: 'comp-1', brandKind: 'logo' });
    expect(resolveNewsIdentity(sourceLogoRow)).toEqual({ name: '声学前沿', brandId: 'news-source-logo', brandKind: 'sourceLogo' });
    expect(resolveNewsIdentity(makeNewsRow({
      hasLogo: false,
      logoCompanyId: 'comp-2',
      payload: { sourceName: '', companies: [{ id: 'comp-1', name: '第一公司' }, { id: 'comp-2', name: '第二公司' }] },
    }))).toEqual({ name: '第一公司', brandId: '', brandKind: 'logo' });

    const { element, request } = await mountNews([thirdPartyRow, officialRow, sourceLogoRow]);
    const articles = [...element.querySelectorAll('article.cry-ins-story')];
    expect(articles).toHaveLength(3);
    for (const article of articles) {
      expect(article.classList.contains('sw-card')).toBe(false);
    }

    // Verify image requests: third-party row must NOT request comp-1 logo
    const imageCalls = request.mock.calls
      .filter(([{ url }]) => url.endsWith(':productImage'))
      .map(([{ params: p }]) => p);
    expect(imageCalls).toEqual([
      { source_id: 'comp-1', kind: 'logo' },
      { source_id: 'news-source-logo', kind: 'sourceLogo' },
    ]);
    // Third-party row falls back to source initial
    expect(articles[0].querySelector('.cry-ins-brand')?.textContent).toBe('行');
  });

  it('highlights search terms safely (no XSS), deduplicates and truncates summaries, and marks read in session only', async () => {
    const longSummary = '<b>重点</b>：' + '这是一段详细的技术进展摘要，用于验证可控截断与展开交互。'.repeat(8);
    const duplicateRow = makeNewsRow({
      id: 'n-dup',
      sourceId: 'news-dup',
      payload: {
        title: '声学检测标准更新公告',
        summary: '## **声学检测标准更新公告**',
        url: '',
      },
    });
    const richRow = makeNewsRow({
      id: 'n-rich',
      sourceId: 'news-rich',
      payload: {
        title: '<script>alert(1)</script> 声学相机新品',
        summary: longSummary,
        insight: '可帮助现场团队提升声学定位效率。',
        url: 'javascript:alert(1)',
      },
      related: [
        { sourceId: 'news-dup', title: '相关跟进报道', source: '测试来源', publishedAt: '2026-12-18T03:00:00Z' },
      ],
    });

    expect(cleanNewsSummary('**声学检测标准更新公告**', '声学检测标准更新公告')).toBe('');
    expect(cleanNewsSummary('<p>查看 [报告](https://example.org)</p>', '不同标题')).toBe('查看 报告');

    const { element, click, request } = await mountNews([richRow, duplicateRow], new URLSearchParams('q=声学'));
    const articles = [...element.querySelectorAll('article.cry-ins-story')];

    // XSS-safe highlight: no script tag injected, <mark class="cry-ins-highlight"> present
    expect(element.querySelector('script')).toBeNull();
    const marks = [...articles[0].querySelectorAll('mark.cry-ins-highlight')];
    expect(marks.length).toBeGreaterThanOrEqual(2);
    expect(marks.every((mark) => mark.textContent === '声学')).toBe(true);

    // Duplicate summary is omitted
    expect(articles[1].querySelector('.cry-ins-story-summary')).toBeNull();

    // Long summary is truncated with toggle
    const toggleBtn = articles[0].querySelector<HTMLButtonElement>('.cry-ins-summary-toggle')!;
    expect(toggleBtn.textContent).toBe('展开摘要');
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
    await click(toggleBtn);
    expect(toggleBtn.textContent).toBe('收起摘要');
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');

    // Invalid/missing URL falls back to 详情 button (no <a> for javascript: URL)
    expect(articles[0].querySelector('.cry-ins-story-actions a')).toBeNull();
    const fallbackDetailBtn = [...articles[0].querySelectorAll<HTMLButtonElement>('.cry-ins-story-actions button')]
      .find((btn) => btn.textContent?.includes('详情'))!;
    expect(fallbackDetailBtn).toBeTruthy();

    // Inline related stories fold ('另 1 条相关')
    const relatedToggle = articles[0].querySelector<HTMLButtonElement>('.cry-ins-related-toggle')!;
    expect(relatedToggle.textContent).toContain('另 1 条相关');
    expect(relatedToggle.getAttribute('aria-expanded')).toBe('false');
    await click(relatedToggle);
    expect(relatedToggle.getAttribute('aria-expanded')).toBe('true');
    expect(articles[0].querySelector('.cry-ins-related-list')?.textContent).toContain('相关跟进报道');

    // Opening detail marks article read in session WITHOUT calling triage API
    await click(fallbackDetailBtn);
    expect(element.querySelector('[data-slot="detail-drawer"]')).toBeTruthy();
    expect(articles[0].getAttribute('data-read')).toBe('true');
    expect(articles[1].getAttribute('data-read')).toBeNull();
    expect(request.mock.calls.some(([{ url }]) => url.endsWith(':triage'))).toBe(false);
  });

  it('collapses StoryCover cleanly when cover is absent or fails to load, and never draws fake play button without video', async () => {
    const createObjectURL = vi.fn(() => 'blob:mock-cover');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }));

    const noCoverYoutube = makeNewsRow({
      id: 'n-yt',
      sourceId: 'news-yt',
      channel: 'youtube',
      hasCover: false,
      payload: { title: '无封面视频报道', sourceName: 'YouTube' },
    });
    const failedCover = makeNewsRow({
      id: 'n-fail',
      sourceId: 'news-fail',
      channel: 'media',
      hasCover: true,
      payload: { title: '坏图报道', sourceName: '行业周刊' },
    });
    const goodCover = makeNewsRow({
      id: 'n-ok',
      sourceId: 'news-ok',
      channel: 'media',
      hasCover: true,
      payload: { title: '正常封面报道', sourceName: '行业周刊' },
    });

    const { element } = await mountNews([noCoverYoutube, failedCover, goodCover], new URLSearchParams(), async ({ url, params: req }) => {
      const p = (req ?? {}) as Record<string, unknown>;
      if (url.endsWith(':productImage')) {
        if (p.source_id === 'news-fail') throw new Error('404');
        return { data: new Blob(['ok'], { type: 'image/png' }) };
      }
      return { data: { data: { items: [noCoverYoutube, failedCover, goodCover], total: 3, page: 1, pageSize: 15 } } };
    });

    const articles = [...element.querySelectorAll('article.cry-ins-story')];
    // No cover on YouTube: zero gray box and zero fake play button
    expect(articles[0].querySelector('.cry-ins-story-cover')).toBeNull();
    expect(articles[0].querySelector('.cry-ins-play')).toBeNull();

    // Failed cover fetch: collapsed to null, zero gray box
    expect(articles[1].querySelector('.cry-ins-story-cover')).toBeNull();
    expect(articles[1].querySelector('.cry-ins-cover-probe')).toBeNull();

    // Good cover: rendered with <img> and no fake play button
    const coverImg = articles[2].querySelector<HTMLImageElement>('.cry-ins-story-cover img');
    expect(coverImg).toBeTruthy();
    expect(coverImg?.getAttribute('src')).toBe('blob:mock-cover');
    expect(articles[2].querySelector('.cry-ins-play')).toBeNull();
  });
});
