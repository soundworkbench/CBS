import { productPageSizes } from './grid-theme';
import type { ViewerScope } from '@soundworkbench/workbench-kit';

export interface InsightsViewer extends ViewerScope {
  readonly permissions: readonly string[];
  readonly bootstrap: {
    readonly viewerKey?: string;
    readonly domains: readonly { readonly id: string }[];
  };
}

export interface ViewerStore {
  getSnapshot(): InsightsViewer | null;
  subscribe(listener: () => void): () => void;
}

export function viewerStore() {
  return typeof window === 'undefined' ? undefined : window.__SW_WORKBENCH_SHELL__?.viewerV1;
}

// undefined is a legacy host. A participating shell returns null while changing accounts.
export function currentViewer() {
  const viewer = viewerStore()?.getSnapshot();
  if (!viewer) return viewer;
  if (!viewer.viewerKey.trim() || viewer.signal.aborted || !viewer.isCurrent() ||
      viewer.bootstrap.viewerKey !== viewer.viewerKey ||
      !viewer.bootstrap.domains.some(domain => domain.id === 'insights')) return null;
  return viewer;
}

export type ReadAction = 'overview' | 'list' | 'listNews' | 'listFollows' | 'listDigests';
type Query = readonly [ReadAction, object];
const companies: Query = ['list', { collection: 'ins_companies', catalog: '1', page: 1, pageSize: 10, sort: 'recent' }];
const preview: Query = ['listDigests', { preview: '1' }];

// Bound the in-memory cache to landing pages. Never accumulate search terms or detail records.
export const landingReads = new Map<string, Query[]>([
  ['/insights', [['overview', {}], preview]],
  ['/insights/news', [['listNews', { tab: 'all', page: 1 }], preview]],
  ['/insights/digests', [['listDigests', { kind: 'daily' }]]],
  ['/insights/tenders', [['list', { collection: 'ins_tenders', catalog: '1', page: 1, pageSize: 15, status: 'active', relevant: '1' }]]],
  ['/insights/products', [['list', { collection: 'ins_products', catalog: '1', page: 1, sort: 'recommended', pageSize: productPageSizes.gallery }]]],
  ['/insights/company-directory', [companies]],
  ['/insights/companies', [companies]],
  ['/insights/exhibitions', [['list', { collection: 'ins_exhibitions', report: 'exhibition_calendar' }]]],
  ['/insights/markets', [
    ['list', { collection: 'ins_markets', pageSize: 1, report: 'market_trends' }],
    ['list', { collection: 'ins_markets', report: 'market_catalog', section: 'industries' }],
  ]],
  ['/insights/settings/sync', [['overview', {}]]],
  ['/insights/settings/follows', [['listFollows', {}]]],
]);

// Match prefetch and mounted reads regardless of top-level parameter insertion order.
export function readParams(values: object) {
  return JSON.stringify(Object.fromEntries(Object.entries(values).sort(([a], [b]) => a.localeCompare(b))));
}

export const landingKeys = new Set([...landingReads.values()].flat().map(([action, values]) => action + readParams(values)));
