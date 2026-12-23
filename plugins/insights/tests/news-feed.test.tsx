// @vitest-environment jsdom
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getRuntime, InsightsRuntime, type ApiClient, type InsightsRow } from '../src/client/api';
import { highlightText, News, prepareSummary, resolveStoryIdentity, splitSearchTerms } from '../src/client/news';

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  window.history.replaceState(null, '', '/insights/news');
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/insights/news');
});

function makeStory(overrides: Partial<InsightsRow & {
  channel: string;
  triage: string | null;
  followed: boolean;
  target?: { target_type: string; target_key: string; label: string };
  related?: { sourceId: string; title: string; source: string; publishedAt: string }[];
}> = {}) {
  return {
    id: 'n-1',
    section: 'news' as const,
    sourceId: 'news-1',
    nodeType: null,
    changedAt: null,
    hasImage: false,
    hasLogo: false,
    hasCover: false,
    channel: 'wechat',
    triage: null,
    followed: false,
    payload: {
      title: '新型声学阵列发布',
      summary: '该产品支持多频段实时监测，适用于复杂工业现场。',
      category: 'product',
      sourceName: '声学观察',
      publishedAt: '2026-12-20T02:00:00Z',
      url: 'https://example.com/news-1',
      companies: [{ id: 'comp-1', name: '示例声学' }],
    },
    ...overrides,
  };
}

async function mountNews(
  params: URLSearchParams,
  handler: ApiClient['request'],
) {
  const request = vi.fn<ApiClient['request']>(handler);
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  await act(async () => {
    root.render(
      <InsightsRuntime.Provider value={getRuntime({ request }, undefined)}>
        <News params={params} />
      </InsightsRuntime.Provider>,
    );
  });
  const click = (target: Element) => act(async () => {
    target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  const unmount = async () => {
    await act(async () => root.unmount());
    element.remove();
  };
  return { element, request, click, unmount };
}

it('splits search terms locally with deduplication and 120-char limit', () => {
  expect(splitSearchTerms('  声学   阵列  声学 ')).toEqual(['声学', '阵列']);
  expect(splitSearchTerms('   ')).toEqual([]);
  const longText = 'a'.repeat(118) + ' bcdef';
  const terms = splitSearchTerms(longText);
  expect(terms.join(' ').length).toBeLessThanOrEqual(120);
  expect(terms).toEqual(['a'.repeat(118), 'b']);
});

it('highlights matched terms safely without raw HTML injection', () => {
  const element = document.createElement('div');
  const root = createRoot(element);
  act(() => {
    root.render(<div>{highlightText('<script>alert(1)</script> 声学 (a+b)', ['<script>', '(a+b)'])}</div>);
  });
  expect(element.querySelector('script')).toBeNull();
  const marks = [...element.querySelectorAll('mark.cry-ins-highlight')].map((node) => node.textContent);
  expect(marks).toEqual(['<script>', '(a+b)']);
  act(() => root.unmount());
});

it('deduplicates summaries against titles and truncates long summaries cleanly', () => {
  expect(prepareSummary('新型声学阵列发布！', '新型声学阵列发布')).toEqual({
    text: '', truncated: false, preview: '',
  });
  const stripped = prepareSummary('新型声学阵列发布：支持多通道同步采集。', '新型声学阵列发布');
  expect(stripped.text).toBe('支持多通道同步采集。');
  expect(stripped.truncated).toBe(false);

  const longSummary = '声学测量说明。'.repeat(30);
  const truncated = prepareSummary(longSummary, '完全不同的标题');
  expect(truncated.truncated).toBe(true);
  expect(truncated.preview.endsWith('…')).toBe(true);
  expect(truncated.preview.length).toBeLessThan(truncated.text.length);
});

it('enforces strict identity-to-logo consistency and never pairs a reported company logo with a third-party media name', () => {
  const thirdPartyNoLogo = makeStory({
    hasLogo: false,
    logoCompanyId: 'comp-1',
    payload: {
      title: '第三方报道',
      sourceName: '36氪',
      companies: [{ id: 'comp-1', name: '示例声学' }],
    },
  });
  expect(resolveStoryIdentity(thirdPartyNoLogo)).toEqual({
    name: '36氪',
    logoId: '',
    logoKind: 'sourceLogo',
  });

  const thirdPartyWithSourceLogo = makeStory({
    hasLogo: true,
    logoCompanyId: 'comp-1',
    payload: {
      title: '第三方报道',
      sourceName: '36氪',
      companies: [{ id: 'comp-1', name: '示例声学' }],
    },
  });
  expect(resolveStoryIdentity(thirdPartyWithSourceLogo)).toEqual({
    name: '36氪',
    logoId: 'news-1',
    logoKind: 'sourceLogo',
  });

  const officialCompanyMatch = makeStory({
    hasLogo: false,
    logoCompanyId: 'comp-1',
    payload: {
      title: '官方发布',
      sourceName: '示例声学',
      companies: [{ id: 'comp-1', name: '示例声学' }],
    },
  });
  expect(resolveStoryIdentity(officialCompanyMatch)).toEqual({
    name: '示例声学',
    logoId: 'comp-1',
    logoKind: 'logo',
  });

  const companyFallbackMismatch = makeStory({
    hasLogo: false,
    logoCompanyId: 'comp-2',
    payload: {
      title: '无来源名称',
      sourceName: '',
      companies: [
        { id: 'comp-1', name: '主公司甲' },
        { id: 'comp-2', name: '次公司乙' },
      ],
    },
  });
  expect(resolveStoryIdentity(companyFallbackMismatch)).toEqual({
    name: '主公司甲',
    logoId: '',
    logoKind: 'logo',
  });
});

it('supports 1-click quick filters with intersection, toggle off, channel icons, and URL/popstate restoration', async () => {
  const story = makeStory({ channel: 'wechat' });
  const { element, request, click, unmount } = await mountNews(
    new URLSearchParams('channel=linkedin&category=technology&companyId=comp-1'),
    async ({ params }) => {
      const p = params as Record<string, unknown>;
      if (p.storyId) return { data: { data: { items: [story], timeline: [] } } };
      return { data: { data: { items: [story], total: 1, page: 1, pageSize: 15 } } };
    },
  );
  try {
    // Initial URL params restored
    expect(request.mock.calls[0][0].params).toMatchObject({
      tab: 'all',
      channel: 'linkedin',
      category: 'technology',
      companyId: 'comp-1',
      page: 1,
    });

    const quickButton = (label: string) =>
      [...element.querySelectorAll<HTMLButtonElement>('.cry-ins-quick-chip')]
        .find((btn) => btn.textContent?.trim() === label)!;

    expect(quickButton('技术').getAttribute('aria-pressed')).toBe('true');
    expect(quickButton('领英').getAttribute('aria-pressed')).toBe('true');
    expect(quickButton('公众号').querySelector('svg')).toBeTruthy();

    // Channel badge in story header has icon + label
    const channelBadge = element.querySelector('.cry-ins-channel-badge');
    expect(channelBadge?.querySelector('svg')).toBeTruthy();
    expect(channelBadge?.textContent).toContain('公众号');

    // Minimalist hairline feed: no sw-card on story article
    const article = element.querySelector('article.cry-ins-story');
    expect(article).toBeTruthy();
    expect(article?.classList.contains('sw-card')).toBe(false);

    // Click 新品 + 公众号 (category + channel intersection)
    await click(quickButton('新品'));
    await click(quickButton('公众号'));
    expect(request.mock.calls.at(-1)?.[0].params).toMatchObject({
      category: 'product',
      channel: 'wechat',
      companyId: 'comp-1',
      page: 1,
    });
    expect(window.location.search).toContain('category=product');
    expect(window.location.search).toContain('channel=wechat');

    // Click 新品 again to cancel category while keeping channel
    await click(quickButton('新品'));
    expect(request.mock.calls.at(-1)?.[0].params).toMatchObject({ channel: 'wechat', page: 1 });
    expect(request.mock.calls.at(-1)?.[0].params).not.toHaveProperty('category');

    // Clear company scope chip
    const clearCompany = element.querySelector<HTMLButtonElement>('button[aria-label="清除公司范围"]')!;
    await click(clearCompany);
    expect(request.mock.calls.at(-1)?.[0].params).not.toHaveProperty('companyId');

    // Simulate popstate restoration
    window.history.replaceState(null, '', '/insights/news?tab=featured&category=earnings&channel=official');
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(request.mock.calls.at(-1)?.[0].params).toMatchObject({
      tab: 'featured',
      category: 'earnings',
      channel: 'official',
      page: 1,
    });
  } finally {
    await unmount();
  }
});

it('defers search requests during IME composition and highlights matches after composition ends', async () => {
  const story = makeStory({
    payload: {
      title: '声学成像仪升级',
      summary: '本次声学算法大幅提升检测灵敏度。',
      category: 'technology',
      sourceName: '示例媒体',
      publishedAt: '2026-12-20T02:00:00Z',
    },
  });
  const { element, request, unmount } = await mountNews(
    new URLSearchParams(),
    async () => ({ data: { data: { items: [story], total: 1, page: 1, pageSize: 15 } } }),
  );
  try {
    const input = element.querySelector<HTMLInputElement>('input[type="search"]')!;
    const setVal = (value: string) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };

    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => {
      input.dispatchEvent(new Event('compositionstart', { bubbles: true }));
      setVal('shengxue');
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 290));
    });
    // No premature search fired during IME composition
    expect(request).toHaveBeenCalledTimes(1);

    await act(async () => {
      setVal('声学');
      input.dispatchEvent(new Event('compositionend', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 290));
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1][0].params).toMatchObject({ q: '声学' });
    const marks = [...element.querySelectorAll('mark.cry-ins-highlight')].map((m) => m.textContent);
    expect(marks.length).toBeGreaterThanOrEqual(2);
    expect(marks.every((m) => m === '声学')).toBe(true);
  } finally {
    await unmount();
  }
});

it('handles missing URL fallback, in-session read dimming without triage writes, cover collapse, and inline related stories', async () => {
  const longSummary = '工业监测方案详细介绍。'.repeat(25);
  const storyNoUrlFailedCover = makeStory({
    id: 'n-1',
    sourceId: 'news-no-url',
    channel: 'youtube',
    hasCover: true,
    related: [
      { sourceId: 'news-rel-1', title: '同事件后续报道', source: '行业快讯', publishedAt: '2026-12-20T05:00:00Z' },
    ],
    payload: {
      title: '无原链视频动态',
      summary: longSummary,
      category: 'product',
      sourceName: 'YouTube 频道',
      publishedAt: '2026-12-20T02:00:00Z',
    },
  });
  const storyNoCover = makeStory({
    id: 'n-2',
    sourceId: 'news-no-cover',
    channel: 'youtube',
    hasCover: false,
    payload: {
      title: '无封面视频动态',
      summary: '无封面视频动态',
      category: 'technology',
      sourceName: 'YouTube 频道',
      publishedAt: '2026-12-20T01:00:00Z',
      url: 'https://example.com/video-2',
    },
  });

  const { element, request, click, unmount } = await mountNews(
    new URLSearchParams(),
    async ({ url, params }) => {
      if (url.endsWith(':productImage')) {
        throw new Error('image unavailable');
      }
      const p = params as Record<string, unknown>;
      if (p.storyId) {
        return { data: { data: { items: [storyNoUrlFailedCover], timeline: storyNoUrlFailedCover.related ?? [] } } };
      }
      return { data: { data: { items: [storyNoUrlFailedCover, storyNoCover], total: 2, page: 1, pageSize: 15 } } };
    },
  );
  try {
    const articles = [...element.querySelectorAll<HTMLElement>('article.cry-ins-story')];
    expect(articles).toHaveLength(2);

    // Cover image collapsed on fetch error and on hasCover: false (zero gray box)
    expect(element.querySelectorAll('.cry-ins-story-cover')).toHaveLength(0);

    // Duplicate summary on second story hidden; long summary on first story truncated with toggle
    expect(articles[1].querySelector('.cry-ins-story-summary')).toBeNull();
    const expandBtn = articles[0].querySelector<HTMLButtonElement>('.cry-ins-summary-toggle')!;
    expect(expandBtn.textContent).toBe('展开');
    await click(expandBtn);
    expect(expandBtn.textContent).toBe('收起');

    // Missing URL falls back to 详情 button; valid URL renders 原文 link
    const firstActions = articles[0].querySelector('.cry-ins-story-actions')!;
    expect(firstActions.querySelector('a')).toBeNull();
    const detailBtn = [...firstActions.querySelectorAll('button')].find((b) => b.textContent?.includes('详情'))!;
    expect(detailBtn).toBeTruthy();
    expect(articles[1].querySelector('.cry-ins-story-actions a')?.getAttribute('href')).toBe('https://example.com/video-2');

    // Inline collapsible related stories
    const relatedToggle = articles[0].querySelector<HTMLButtonElement>('.cry-ins-related-toggle')!;
    expect(relatedToggle.textContent).toContain('另 1 条相关');
    expect(relatedToggle.getAttribute('aria-expanded')).toBe('false');
    await click(relatedToggle);
    expect(relatedToggle.getAttribute('aria-expanded')).toBe('true');
    expect(articles[0].textContent).toContain('同事件后续报道');

    // Opening detail dims story in-session without calling triage API
    expect(articles[0].getAttribute('data-read')).toBeNull();
    await click(detailBtn);
    expect(element.querySelector('[data-slot="detail-drawer"]')).toBeTruthy();
    expect(articles[0].getAttribute('data-read')).toBe('true');
    expect(articles[1].getAttribute('data-read')).toBeNull();
    expect(request.mock.calls.some(([{ url }]) => url.endsWith(':triage'))).toBe(false);
  } finally {
    await unmount();
  }
});
