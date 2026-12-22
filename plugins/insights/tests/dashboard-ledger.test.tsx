// @vitest-environment jsdom
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InsightsRuntime, type ApiClient, type Overview } from '../src/client/api';
import { Dashboard } from '../src/client/views';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.unstubAllGlobals();
});

async function mountDashboard(ledger: string | null, handler: ApiClient['request']) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const element = document.body.appendChild(document.createElement('div'));
  element.className = 'cry-ins-root';
  const root = createRoot(element);
  const navigate = vi.fn();
  const request = vi.fn<ApiClient['request']>(handler);
  cleanups.push(async () => {
    await act(async () => root.unmount());
    element.remove();
  });
  await act(async () => root.render(
    <InsightsRuntime.Provider value={{
      api: { request },
      location: () => (ledger ? `/insights?ledger=${ledger}` : '/insights'),
      navigate,
      subscribe: () => () => {},
    }}>
      <Dashboard ledger={ledger} />
    </InsightsRuntime.Provider>,
  ));
  return { element, navigate, request };
}

function sampleOverview(overrides?: Partial<Overview['counts']>): Overview {
  return {
    counts: {
      news: 120,
      news7d: 14,
      tenders: 9,
      companies: 42,
      products: 88,
      markets: 6,
      follows: 0,
      pendingTriage: 3,
      ...overrides,
    },
    health: [],
    news: [{ id: 'n-1', section: 'news', sourceId: 'news-1', nodeType: null, changedAt: null, hasImage: false, payload: { title: '声学传感器新品发布' } }],
    tenders: [{ id: 't-1', section: 'tenders', sourceId: 'tender-1', nodeType: null, changedAt: null, hasImage: false, payload: { title: '声学检测设备采购' } }],
    canSync: false,
    syncBusy: false,
  };
}

describe('Dashboard overview and StaffLedger', () => {
  it('renders at most 4 clickable WorkbenchStatCards, drops zero-value placeholders and unifies 进行中招标 wording', async () => {
    const overview = sampleOverview({ products: 0 });
    const { element, navigate } = await mountDashboard(null, async ({ url }) => ({
      data: { data: url.endsWith(':overview') ? overview : { issues: [], edition: null } },
    }));

    const cards = [...element.querySelectorAll<HTMLButtonElement>('button.sw-stat-card[data-interactive="true"]')];
    expect(cards.length).toBeLessThanOrEqual(4);
    expect(cards).toHaveLength(3);
    expect(cards.map((card) => card.textContent)).toEqual([
      expect.stringContaining('近 7 天动态'),
      expect.stringContaining('进行中招标'),
      expect.stringContaining('对标企业'),
    ]);
    expect(element.textContent).not.toContain('活跃招标');
    expect(element.textContent).not.toContain('对标机型');

    await act(async () => cards[0].click());
    await act(async () => cards[1].click());
    await act(async () => cards[2].click());
    expect(navigate.mock.calls).toEqual([
      ['/insights/news'],
      ['/insights/tenders?status=active'],
      ['/insights/companies'],
    ]);
  });

  it('renders ?ledger=conversions independently in CollectionView with business titles and never exposes payload_json or source_urn', async () => {
    const { element, request } = await mountDashboard('conversions', async () => ({
      data: {
        data: {
          items: [
            {
              id: 'c-1',
              source_urn: 'urn:default:ins:tenders:T-100',
              action: 'tender_to_opportunity',
              status: 'completed',
              payload_json: { title: '工业声学监测采购项目', buyerName: '华东工业中心' },
              updated_at: '2026-12-20T08:00:00.000Z',
            },
            {
              id: 'c-2',
              source_urn: 'urn:default:ins:products:P-200',
              action: 'product_to_benchmark',
              status: 'queued_for_target',
              payload_json: '{"rawSecret":"never-show-json"}',
              updated_at: '2026-12-20T09:00:00.000Z',
            },
          ],
          total: 2,
          page: 1,
          pageSize: 20,
        },
      },
    }));

    // Independent presentation: does not request overview or render overview stat cards
    expect(request.mock.calls.some(([opts]) => opts.url.endsWith(':overview'))).toBe(false);
    expect(element.querySelector('.sw-stat-grid')).toBeNull();
    expect(element.querySelector('[data-slot="collection-view"]')).toBeTruthy();

    // Real business titles shown; engineering tokens never shown
    expect(element.textContent).toContain('工业声学监测采购项目');
    expect(element.textContent).toContain('对标机型入库');
    expect(element.textContent).not.toContain('urn:default:ins:');
    expect(element.textContent).not.toContain('rawSecret');
    expect(element.textContent).not.toContain('payload_json');
    expect(element.textContent).not.toContain('source_urn');
  });

  it('renders ?ledger=triage independently in CollectionView without exposing source_urn', async () => {
    const { element } = await mountDashboard('triage', async () => ({
      data: {
        data: {
          items: [
            {
              id: 'tr-1',
              source_urn: 'urn:default:ins:tenders:T-888',
              status: 'useful',
              note: '重点跟进声像仪标段',
              tags: ['重点'],
              updated_at: '2026-12-20T10:00:00.000Z',
            },
          ],
          total: 1,
          page: 1,
          pageSize: 20,
        },
      },
    }));

    expect(element.querySelector('.sw-stat-grid')).toBeNull();
    expect(element.querySelector('[data-slot="collection-view"]')).toBeTruthy();
    expect(element.textContent).toContain('招投标研判记录');
    expect(element.textContent).toContain('重点跟进声像仪标段');
    expect(element.textContent).not.toContain('urn:default:ins:');
  });
});
