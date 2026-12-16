import type { APIClientLike } from '@nocobase/client';
import type {
  DataGapDomain,
  DataGapStatus,
  RdDataGapRegistryItem,
  RdProductRecord,
  UnlinkedProjectSummary,
} from '../../shared/product-workbench/index';
import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';

export interface PlanningLineFinancialSnapshot {
  lineCode?: string;
  month?: number | null;
  tableId: string;
  recordId: string;
  lineName: string | null;
  fiscalYear: string | null;
  metrics: Record<string, number | null>;
}

export interface BizOverviewNonFinancialSummary {
  financialsRestricted: boolean;
  productPortfolio: {
    governedProductsTotal: number;
    formalCount: number;
    candidateCount: number;
    governedCardsCount?: number;
    authoritativeLinesCount: number;
    authoritativeModelsCount: number;
  };
  lineSummaries?: Array<{
    lineCode: string;
    abbreviation: string;
    lineName: string;
    productCount: number;
    formalCount: number;
    candidateCount: number;
    activeProjectCount: number;
    lifecycleCounts?: {
      on_sale: number;
      developing: number;
      planning: number;
      eos_eol: number;
    };
    hours30d?: number;
  }>;
  deliveryHealth: {
    stageDistribution?: Array<{ stage: string; count: number }>;
    overdueProjects?: number;
    milestones?: { total: number; completed: number; overdue: number };
    activeProjectsTotal: number;
    explicitlyLinkedProjects: number;
    unlinkedProjects: number;
  };
  qualityHealth: {
    openIpdIssues: number;
    rmaFeedbacksCount: number;
  };
  cockpitVisuals?: {
    ipdFunnel: Array<{ stage: string; count: number; delayedCount: number }>;
    hoursSummary: {
      total30d: number;
      hasEnoughHistory?: boolean;
      trend: Array<{ label: string; weekIndex?: number; hours: number }>;
    };
    hasEnoughHistory?: boolean;
    productTrend?: Array<{ label: string; weekIndex?: number; newProducts: number }>;
    deliveryTrend: Array<{ label: string; weekIndex?: number; completedGates: number | null; openIssues: number | null }>;
    topReviews: Array<{
      id: string;
      title: string;
      projectName: string;
      stage: string;
      delayDays: number;
      status: string;
    }>;
    topInsights: Array<{
      id: string;
      title: string;
      productLine: string;
      priority: string;
      recType: string;
    }>;
    topRisks: Array<{
      id: string;
      title: string;
      category: 'risk' | 'cert';
      level: 'high' | 'medium' | 'low';
      meta: string;
    }>;
    expiringCertsCount: number;
  };
}

export interface BizOverviewSummaryResponse extends BizOverviewNonFinancialSummary {
  dataMode?: 'actual';
  portfolioNetRevenueK?: number | null;
  directProductRevenueK?: number | null;
  proLeadAssistRevenueK?: number | null;
  avgActualGrossMarginPct?: number | null;
  plr90dSummary?: {
    totalActualReviews: number;
    verifiedCount: number;
    partialCount: number;
    unconnectedCount: number;
  };
  lineFinancials?: PlanningLineFinancialSnapshot[];
}

export interface DataGapRegistrySummary {
  connected: number;
  pending_verify: number;
  not_connected: number;
}

export interface DataGapRegistryListResponse {
  items: RdDataGapRegistryItem[];
  total: number;
  summary: DataGapRegistrySummary;
  financialsRestricted: boolean;
}

export interface ProductCatalogLineItem {
  lineCode: string;
  displayName: string;
  source: 'ontology' | 'planning' | 'merged';
  ontologyEntityId: string | null;
  status: string;
}

export interface ProductCatalogListResponse {
  items: RdProductRecord[];
  total: number;
  productLines: ProductCatalogLineItem[];
  ontologyAvailable: boolean;
  planningAvailable: boolean;
  unlinkedProjects: UnlinkedProjectSummary[];
  financialsRestricted: boolean;
}

export interface DataGapListFilter {
  domain?: DataGapDomain | '';
  status?: DataGapStatus | '';
}

export class ProductCockpitApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ProductCockpitApiError';
    this.status = status;
    this.code = code;
  }
}

let activeClient: APIClientLike | null = null;
export function setProductCockpitApiClient(client: APIClientLike | null): void {
  activeClient = client;
}

function unwrap<T>(payload: unknown): T {
  const r = payload as Record<string, unknown> | null;
  return r && typeof r === 'object' && r.data !== undefined ? (r.data as T) : (payload as T);
}

function toErr(status: number, payload: unknown, fallback: string) {
  const o = (payload && typeof payload === 'object' ? payload : null) as Record<string, any> | null;
  const s = o?.error ?? o?.errors?.[0] ?? o;
  return new ProductCockpitApiError(
    status,
    typeof s?.code === 'string' && s.code ? s.code : `PRODUCT_COCKPIT_HTTP_${status}`,
    typeof s?.message === 'string' && s.message ? s.message : fallback,
  );
}

async function getAction<T>(action: string, params?: Record<string, unknown>): Promise<T> {
  const entries = params
    ? Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')
    : [];
  if (activeClient?.request) {
    try {
      const res = await activeClient.request({
        url: `rdWorkbench:${action}`,
        method: 'get',
        params: entries.length ? Object.fromEntries(entries) : undefined,
      });
      return unwrap<T>(res.data);
    } catch (err: any) {
      if (canceled(err)) throw err;
      const st = Number(err?.response?.status ?? err?.status ?? 500);
      throw toErr(st, err?.response?.data, err?.message || `请求失败 (${st})`);
    }
  }

  const headers: Record<string, string> = { Accept: 'application/json' };
  const token = (typeof window !== 'undefined' && window.localStorage?.getItem('NOCOBASE_TOKEN')) || '';
  if (token) headers.Authorization = `Bearer ${token}`;
  const role = typeof window !== 'undefined' && window.localStorage?.getItem('NOCOBASE_ROLE');
  if (role) headers['X-Role'] = role;

  const qs = entries.length ? `?${new URLSearchParams(entries.map(([k, v]) => [k, String(v)])).toString()}` : '';
  const res = await fetch(`/api/rdWorkbench:${action}${qs}`, { method: 'GET', credentials: 'same-origin', headers });
  const raw = await res.json().catch(() => null);
  if (!res.ok) throw toErr(res.status, raw, `请求失败 (${res.status})`);
  return unwrap<T>(raw);
}

export const fetchBizOverviewSummary = (opts?: { refresh?: '1' }) =>
  getAction<BizOverviewSummaryResponse>('bizOverviewSummary', opts?.refresh ? { refresh: '1' } : undefined);
export const fetchDataGapRegistry = (filter?: DataGapListFilter & { refresh?: '1' }) =>
  getAction<DataGapRegistryListResponse>('dataGapRegistryList', filter as Record<string, unknown>);
export const fetchProductCatalogForCockpit = (filter?: {
  planning_line_code?: string;
  lifecycle_kind?: string;
  q?: string;
  refresh?: '1';
}) => getAction<ProductCatalogListResponse>('productCatalogList', filter);

registerTransport(setProductCockpitApiClient);
