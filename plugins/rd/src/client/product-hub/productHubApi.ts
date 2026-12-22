import type { PlanningBundleResponse } from '../../shared/types';
import type { CapacityHeatmapResponse, ScheduleBaselineComparisonResponse, ScheduleBaselinesListResponse } from '../../shared/capacity-baseline/types';
import type { TechTrlListResponse } from '../../shared/cbb-trl-score/types';
import { useEffect, useMemo } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import type {
  BomLinkedDocsEntry,
  PlanningLineFinancialSnapshot,
  ProductLifecycleKind,
  ProductLifecycleStage,
  ProductProjectLinkRole,
  ProductVersionStatus,
  ProductVersionTrack,
  RdDataGapRegistryItem,
  RdProductProjectLinkRecord,
  RdProductRecord,
  RdProductVersionRecord,
  UnlinkedProjectSummary,
} from '../../shared/product-workbench/types';
import type {
  BusinessCaseCreateInput,
  BusinessCaseUpdateInput,
  BusinessCaseFreezeInput,
  BusinessCaseListFilter,
  BusinessCaseListResponse,
  BusinessCaseRecord,
  PostLaunchReviewListFilter,
  PostLaunchReviewListResponse,
  RoadmapDependencyCreateInput,
  RoadmapDependencyRecord,
  RoadmapDepsListFilter,
  RoadmapDepsListResponse,
  ScenarioComparisonResult,
} from '../../shared/commercial-loop/types';
import type {
  IpdIssueListResponse,
  IpdReviewFlowsListResponse,
  IpdRequirementListResponse,
} from '../../shared/ipd-ops/index';
import type {
  PlmBomResponse,
  PlmCertsListResponse,
  PlmEcnsListResponse,
  PlmEcrsListResponse,
  PlmQualityIssuesListResponse,
} from '../../shared/plm/index';

export class ProductHubApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ProductHubApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export type DataSourceFetchStatus = 'idle' | 'loading' | 'ready' | 'forbidden' | 'error';

export interface DataSourceState {
  status: DataSourceFetchStatus;
  error: string | null;
}

export function isForbiddenProductHubError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: unknown; response?: { status?: unknown }; code?: unknown };
  const status = Number(e.status ?? e.response?.status);
  if (status === 403) return true;
  const code = typeof e.code === 'string' ? e.code.toUpperCase() : '';
  return code === 'FORBIDDEN' || code === 'PRODUCT_HUB_HTTP_403';
}

export type ProductMaturityCode = 'M1' | 'M2' | 'M3' | 'M4';

export interface ProductLineSummary {
  lineCode: string;
  shortPrefix?: string;
  displayName: string;
  source: 'ontology' | 'planning' | 'merged' | 'rd_ssot';
  ontologyEntityId: string | null;
  status: string;
  familyCount?: number;
  seriesCount?: number;
  productCount?: number;
}

export interface RdProductFamilyRecord {
  id?: number | null;
  canonical_line_code: string;
  family_code: string;
  display_name: string;
  status: string;
  note?: string;
  sort_order?: number;
  source_origin?: string;
  lock_version?: number;
  created_at?: string;
  updated_at?: string;
}

export interface RdProductSeriesRecord {
  id?: number | null;
  canonical_line_code: string;
  family_code: string;
  series_key: string;
  display_name: string;
  status: string;
  in_research?: boolean;
  note?: string;
  sort_order?: number;
  source_origin?: string;
  lock_version?: number;
  created_at?: string;
  updated_at?: string;
}

export interface RdProductItem extends RdProductRecord {
  tags_json?: string[];
  spec_summary?: string | null;
  sort_order?: number;
  primaryImageId?: number | null;
  hasImage?: boolean;
  image_count?: number;
}

export interface CanonicalProductSeriesTree {
  id?: number | null;
  seriesKey?: string;
  series_key?: string;
  displayName?: string;
  display_name?: string;
  familyCode?: string;
  family_code?: string;
  canonicalLineCode?: string;
  canonical_line_code?: string;
  status?: string;
  inResearch?: boolean;
  in_research?: boolean;
  note?: string;
  lockVersion?: number;
  lock_version?: number;
  models?: RdProductItem[];
  products?: RdProductItem[];
}

export interface CanonicalProductFamilyTree {
  id?: number | null;
  familyCode?: string;
  family_code?: string;
  displayName?: string;
  display_name?: string;
  canonicalLineCode?: string;
  canonical_line_code?: string;
  status?: string;
  note?: string;
  lockVersion?: number;
  lock_version?: number;
  series: CanonicalProductSeriesTree[];
  directProducts: RdProductItem[];
}

export interface CanonicalProductLineTree {
  lineCode: string;
  shortPrefix?: string;
  prefix?: string;
  displayName: string;
  source?: string;
  ontologyEntityId?: string | null;
  familyCount?: number;
  seriesCount?: number;
  productCount?: number;
  families: CanonicalProductFamilyTree[];
  directProducts?: RdProductItem[];
  ungroupedProducts?: RdProductItem[];
}

export interface ProductTreeListResponse {
  lines: CanonicalProductLineTree[];
  totalLines: number;
  totalFamilies: number;
  totalSeries: number;
  totalProducts: number;
  unassignedProducts: RdProductItem[];
  unlinkedProjects: UnlinkedProjectSummary[];
  ontologyAvailable: boolean;
  planningAvailable: boolean;
  financialsRestricted: boolean;
}

export interface RdProductImageRecord {
  id: number;
  product_code: string;
  product_id: number | null;
  image_role: 'primary' | 'gallery' | 'diagram';
  is_primary: boolean;
  mime_type: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/avif';
  byte_size: number;
  width_px: number | null;
  height_px: number | null;
  alt_text: string;
  sha256: string;
  sort_order: number;
  lock_version: number;
  updated_at: string;
}

export interface ProductImageListResponse {
  items: RdProductImageRecord[];
  total: number;
}

export interface ProductImageUploadInput {
  product_code: string;
  product_id?: number | null;
  content_base64: string;
  mime_type: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/avif';
  alt_text?: string;
  is_primary?: boolean;
  image_role?: 'primary' | 'gallery' | 'diagram';
}

export interface ProductCatalogFilter {
  planning_line_code?: string;
  family_code?: string;
  series_key?: string;
  lifecycle_kind?: ProductLifecycleKind;
  lifecycle_stage?: ProductLifecycleStage;
  q?: string;
  refresh?: '1';
}

export interface ProductCatalogListResponse {
  items: RdProductItem[];
  total: number;
  productLines: ProductLineSummary[];
  tree?: CanonicalProductLineTree[];
  families?: RdProductFamilyRecord[];
  series?: RdProductSeriesRecord[];
  ontologyAvailable: boolean;
  planningAvailable: boolean;
  unlinkedProjects: UnlinkedProjectSummary[];
  financialsRestricted: boolean;
}

export interface LinkedProjectSummary {
  work_item_id: string;
  name: string;
  stage: string;
  status: string;
  unlinked: false;
}

export interface ProductDetailResponse {
  product: RdProductItem;
  source?: 'rd_products' | 'ontology' | 'planning' | 'merged';
  versions: RdProductVersionRecord[];
  projectLinks: RdProductProjectLinkRecord[];
  linkedProjects: LinkedProjectSummary[];
  images?: RdProductImageRecord[];
  bomStatus?: 'sap_code_bound' | 'not_connected';
  qualityStatus?: string;
  dataGaps?: string[];
  financialsRestricted: boolean;
}

export interface ProductCreateInput {
  product_code: string;
  display_name: string;
  lifecycle_kind?: ProductLifecycleKind;
  lifecycle_stage?: ProductLifecycleStage;
  planning_line_code?: string | null;
  family_code?: string | null;
  series_key?: string | null;
  maturity_code?: ProductMaturityCode | null;
  tags?: string[];
  note?: string;
  planning_product_id?: string | null;
  ontology_entity_id?: string | null;
  primary_sap_code?: string | null;
  eol_date?: string | null;
  eol_replacement_product_id?: number | null;
  quality_health_override?: string | null;
  owner_role?: string;
}

export interface ProductUpdateInput {
  id: number;
  expected_lock_version: number;
  display_name?: string;
  lifecycle_stage?: ProductLifecycleStage;
  planning_line_code?: string | null;
  family_code?: string | null;
  series_key?: string | null;
  maturity_code?: ProductMaturityCode | null;
  tags?: string[];
  note?: string;
  primary_sap_code?: string | null;
  eol_date?: string | null;
  quality_health_override?: string | null;
  owner_role?: string;
}

export interface ProductFamilyUpsertInput {
  id?: number;
  expected_lock_version?: number;
  canonical_line_code: string;
  family_code: string;
  display_name: string;
  status?: string;
  note?: string;
  sort_order?: number;
}

export interface ProductSeriesUpsertInput {
  id?: number;
  expected_lock_version?: number;
  canonical_line_code: string;
  family_code: string;
  series_key: string;
  display_name: string;
  status?: string;
  in_research?: boolean;
  note?: string;
  sort_order?: number;
}

export type ProductTreeNodeUpsertInput =
  | ({ node_kind: 'family' } & ProductFamilyUpsertInput)
  | ({ node_kind: 'series' } & ProductSeriesUpsertInput)
  | ({
      node_kind: 'product';
      id?: number;
      expected_lock_version?: number;
      canonical_line_code?: string | null;
    } & ProductCreateInput);

export interface ProductPromoteFormalInput {
  id: number;
  expected_lock_version: number;
  planning_product_id?: string | null;
  ontology_entity_id?: string | null;
  lifecycle_stage?: ProductLifecycleStage;
}

export interface ProductVersionUpsertInput {
  id?: number;
  expected_lock_version?: number;
  product_id: number;
  version_code: string;
  version_track?: ProductVersionTrack;
  status?: ProductVersionStatus;
  bom_key?: string | null;
  bom_plant?: string | null;
  frozen_baseline_no?: string | null;
  launch_date?: string | null;
  target_ga_date?: string | null;
}

export interface ProductVersionsListResponse {
  items: RdProductVersionRecord[];
  total: number;
}

export interface ProductProjectLinkCreateInput {
  product_id: number;
  project_work_item_id: string;
  target_version_id?: number | null;
  link_role?: ProductProjectLinkRole;
  is_primary?: boolean;
  note?: string;
}

export interface DataGapRegistryListResponse {
  items: RdDataGapRegistryItem[];
  total: number;
  summary: {
    connected: number;
    pending_verify: number;
    not_connected: number;
  };
  financialsRestricted: boolean;
}

export type { PlanningLineFinancialSnapshot };

export interface BizOverviewSummaryResponse {
  financialsRestricted: boolean;
  productPortfolio: {
    governedProductsTotal: number;
    formalCount: number;
    candidateCount: number;
    authoritativeLinesCount: number;
    authoritativeModelsCount: number;
  };
  deliveryHealth: {
    activeProjectsTotal: number;
    explicitlyLinkedProjects: number;
    unlinkedProjects: number;
  };
  qualityHealth: {
    openIpdIssues: number;
    rmaFeedbacksCount: number;
  };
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

export interface GrowthSummaryResponse {
  financialsRestricted: boolean;
  launchReadiness: {
    total: number;
    active: number;
    ready_for_ga: number;
    launched: number;
    avg_readiness_score: number;
    total_blocking_items: number;
  };
  valuePropositions: {
    total: number;
    verified: number;
    appeals_count: number;
    ffab_count: number;
    battlecard_count: number;
  };
  commercialPerformance?: {
    dataMode: 'actual';
    portfolioNetRevenueK: number | null;
    directProductRevenueK: number | null;
    proLeadAssistRevenueK: number | null;
    totalActualArrK: number | null;
    actualReviewsCount: number;
  };
  simulationsIsolated?: {
    dataMode: 'simulation';
    count: number;
  };
}

export interface BomLinkedDocsResponse {
  items: BomLinkedDocsEntry[];
  bySapCode: Record<string, BomLinkedDocsEntry>;
  requestedCount: number;
}

export interface ProductHubApiClient {
  listProductCatalog(filter?: ProductCatalogFilter): Promise<ProductCatalogListResponse>;
  listProductTree(filter?: ProductCatalogFilter): Promise<ProductTreeListResponse>;
  getProductDetail(lookup: { id?: number; product_code?: string; refresh?: '1' }): Promise<ProductDetailResponse>;
  createProduct(input: ProductCreateInput): Promise<RdProductItem>;
  updateProduct(input: ProductUpdateInput): Promise<RdProductItem>;
  promoteProductFormal(input: ProductPromoteFormalInput): Promise<RdProductItem>;
  upsertProductTreeNode(input: ProductTreeNodeUpsertInput): Promise<unknown>;
  upsertProductFamily(input: ProductFamilyUpsertInput): Promise<RdProductFamilyRecord>;
  upsertProductSeries(input: ProductSeriesUpsertInput): Promise<RdProductSeriesRecord>;
  listProductImages(productCode: string): Promise<ProductImageListResponse>;
  uploadProductImage(input: ProductImageUploadInput): Promise<RdProductImageRecord>;
  setPrimaryProductImage(input: {
    id: number;
    expected_lock_version?: number;
  }): Promise<RdProductImageRecord>;
  deleteProductImage(input: {
    id: number;
    expected_lock_version?: number;
  }): Promise<{ deleted: true; id: number }>;
  fetchProductImageBlob(
    lookup: { id?: number; product_code?: string },
    signal?: AbortSignal,
  ): Promise<Blob | null>;
  listProductVersions(filter?: {
    product_id?: number;
    version_track?: string;
    status?: string;
    refresh?: '1';
  }): Promise<ProductVersionsListResponse>;
  upsertProductVersion(input: ProductVersionUpsertInput): Promise<RdProductVersionRecord>;
  createProductProjectLink(
    input: ProductProjectLinkCreateInput,
  ): Promise<RdProductProjectLinkRecord>;
  deleteProductProjectLink(id: number): Promise<{ deleted: true; id: number }>;
  getBizOverviewSummary(options?: { refresh?: '1' }): Promise<BizOverviewSummaryResponse>;
  getGrowthSummary(options?: { includeFinancials?: boolean; refresh?: '1' }): Promise<GrowthSummaryResponse>;
  listDataGapRegistry(filter?: {
    domain?: string;
    status?: string;
    refresh?: '1';
  }): Promise<DataGapRegistryListResponse>;
  getPlmBom(params: {
    productId?: string;
    bomKey?: string;
    plant?: string;
    maxDepth?: number;
  }): Promise<PlmBomResponse>;
  getBomLinkedDocs(sapCodes: string[]): Promise<BomLinkedDocsResponse>;
  listIpdRequirements(filter?: {
    projectId?: string;
    q?: string;
  }): Promise<IpdRequirementListResponse>;
  listIpdIssues(filter?: { projectId?: string }): Promise<IpdIssueListResponse>;
  listPlmEcrs(filter?: { q?: string }): Promise<PlmEcrsListResponse>;
  listPlmEcns(filter?: { q?: string }): Promise<PlmEcnsListResponse>;
  listPlmQualityIssues(filter?: {
    material?: string;
    q?: string;
  }): Promise<PlmQualityIssuesListResponse>;
  listPlmCerts(filter?: { material?: string; q?: string }): Promise<PlmCertsListResponse>;
  capacityHeatmap(startMonth: string): Promise<CapacityHeatmapResponse>;
  planningBundle(): Promise<PlanningBundleResponse>;
  reviewFlows(): Promise<IpdReviewFlowsListResponse>;
  techTrlList(): Promise<TechTrlListResponse>;
  scheduleBaselines(): Promise<ScheduleBaselinesListResponse>;
  compareBaseline(projectId: string, baselineId: string): Promise<ScheduleBaselineComparisonResponse>;
  updateBusinessCase(id: number, patch: BusinessCaseUpdateInput): Promise<BusinessCaseRecord>;
  listRoadmapDeps(filter?: RoadmapDepsListFilter & { refresh?: '1' }): Promise<RoadmapDepsListResponse>;
  createRoadmapDep(input: RoadmapDependencyCreateInput): Promise<RoadmapDependencyRecord>;
  deleteRoadmapDep(id: number): Promise<{ deleted: boolean; id: number }>;
  listBusinessCases(filter?: BusinessCaseListFilter & { refresh?: '1' }): Promise<BusinessCaseListResponse>;
  createBusinessCase(input: BusinessCaseCreateInput): Promise<BusinessCaseRecord>;
  freezeBusinessCase(id: number, input: BusinessCaseFreezeInput): Promise<BusinessCaseRecord>;
  compareBusinessCases(projectCode: string): Promise<ScenarioComparisonResult>;
  listPostLaunchReviews(
    filter?: PostLaunchReviewListFilter & { refresh?: '1' },
  ): Promise<PostLaunchReviewListResponse>;
}

let activeHostClient: APIClientLike | null = null;

export function setProductHubApiClient(client: APIClientLike | null): void {
  activeHostClient = client;
}

type UseApiClientHook = () => APIClientLike | null;

function resolveHostUseApiClient(): UseApiClientHook | null {
  try {
    if (typeof require === 'function') {
      const mod = require('@nocobase/client') as { useAPIClient?: UseApiClientHook };
      if (typeof mod?.useAPIClient === 'function') {
        return mod.useAPIClient;
      }
    }
  } catch {
    // Peer dependency absent in standalone test environments
  }
  const nbGlobal = (
    globalThis as unknown as { NocoBaseClient?: { useAPIClient?: UseApiClientHook } }
  ).NocoBaseClient;
  if (typeof nbGlobal?.useAPIClient === 'function') {
    return nbGlobal.useAPIClient;
  }
  return null;
}

function getAuthHeaders(hostClient: APIClientLike | null): Record<string, string> {
  const headers: Record<string, string> = {};
  const authApi = (
    hostClient as unknown as {
      auth?: {
        getToken?: () => string;
        authenticator?: string;
        getAuthenticator?: () => string;
      };
    } | null
  )?.auth;

  try {
    const token = authApi?.getToken?.();
    if (typeof token === 'string' && token.trim()) {
      headers.Authorization = `Bearer ${token.trim()}`;
    }
    const authenticator = authApi?.getAuthenticator?.() ?? authApi?.authenticator;
    if (typeof authenticator === 'string' && authenticator.trim()) {
      headers['X-Authenticator'] = authenticator.trim();
    }
  } catch {
    // Ignore client auth lookup errors
  }

  if (typeof window !== 'undefined' && window.localStorage) {
    if (!headers.Authorization) {
      const stored = window.localStorage.getItem('NOCOBASE_TOKEN');
      if (stored) headers.Authorization = `Bearer ${stored}`;
    }
    if (!headers['X-Authenticator']) {
      const storedAuth = window.localStorage.getItem('NOCOBASE_AUTH');
      if (storedAuth) headers['X-Authenticator'] = storedAuth;
    }
  }
  return headers;
}

function unwrapData<T>(payload: unknown): T {
  if (
    payload &&
    typeof payload === 'object' &&
    'data' in (payload as Record<string, unknown>) &&
    (payload as Record<string, unknown>).data !== undefined
  ) {
    return (payload as Record<string, unknown>).data as T;
  }
  return payload as T;
}

function extractError(
  status: number,
  payload: unknown,
  fallbackMessage: string,
): { code: string; message: string; details?: Record<string, unknown> } {
  const obj = (payload && typeof payload === 'object' ? payload : null) as Record<
    string,
    any
  > | null;
  const nested = obj?.error && typeof obj.error === 'object' ? obj.error : null;
  const firstNb = Array.isArray(obj?.errors) ? obj.errors[0] : null;
  const code =
    (typeof nested?.code === 'string' && nested.code) ||
    (typeof obj?.code === 'string' && obj.code) ||
    (typeof firstNb?.code === 'string' && firstNb.code) ||
    `PRODUCT_HUB_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  const details =
    (nested?.details && typeof nested.details === 'object' ? nested.details : undefined) ??
    (obj?.details && typeof obj.details === 'object' ? obj.details : undefined);
  return { code, message, details };
}

export function createProductHubApi(
  hostClient: APIClientLike | null = activeHostClient,
): ProductHubApiClient {
  async function request<T>(options: {
    action: string;
    method?: 'GET' | 'POST';
    params?: Record<string, unknown>;
    data?: unknown;
  }): Promise<T> {
    const method = options.method ?? 'GET';
    const client = hostClient ?? activeHostClient;

    if (client && typeof client.request === 'function') {
      try {
        const res = await client.request({
          url: `rdWorkbench:${options.action}`,
          method: method.toLowerCase(),
          params: options.params,
          data: options.data,
        });
        return unwrapData<T>(res.data);
      } catch (err: any) {
        if (canceled(err)) throw err;
        const status = Number(err?.response?.status ?? err?.status ?? 500);
        const { code, message, details } = extractError(
          status,
          err?.response?.data,
          err?.message || `请求失败 (${status})`,
        );
        throw new ProductHubApiError(status, code, message, details);
      }
    }

    const search = new URLSearchParams();
    if (options.params) {
      for (const [k, v] of Object.entries(options.params)) {
        if (v !== undefined && v !== null && v !== '') {
          search.set(k, String(v));
        }
      }
    }
    const qs = search.toString();
    const endpoint = `/api/rdWorkbench:${options.action}${qs ? `?${qs}` : ''}`;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...getAuthHeaders(client),
    };
    const init: RequestInit = { method, credentials: 'same-origin', headers };
    if (method === 'POST' && options.data !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.data);
    }

    const response = await fetch(endpoint, init);
    let raw: unknown = null;
    try {
      raw = await response.json();
    } catch {
      raw = null;
    }
    if (!response.ok) {
      const { code, message, details } = extractError(
        response.status,
        raw,
        `请求失败 (${response.status})`,
      );
      throw new ProductHubApiError(response.status, code, message, details);
    }
    return unwrapData<T>(raw);
  }

  return {
    listProductCatalog: (filter = {}) =>
      request<ProductCatalogListResponse>({
        action: 'productCatalogList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    listProductTree: (filter = {}) =>
      request<ProductTreeListResponse>({
        action: 'productTreeList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    getProductDetail: (lookup) =>
      request<ProductDetailResponse>({
        action: 'productDetailGet',
        method: 'GET',
        params: lookup as Record<string, unknown>,
      }),
    createProduct: (input) =>
      request<RdProductItem>({
        action: 'productCreate',
        method: 'POST',
        data: input,
      }),
    updateProduct: (input) =>
      request<RdProductItem>({
        action: 'productUpdate',
        method: 'POST',
        data: input,
      }),
    promoteProductFormal: (input) =>
      request<RdProductItem>({
        action: 'productPromoteFormal',
        method: 'POST',
        data: input,
      }),
    upsertProductTreeNode: (input) =>
      request<unknown>({
        action: 'productTreeNodeUpsert',
        method: 'POST',
        data: input,
      }),
    upsertProductFamily: async (input) => {
      const res = await request<{ node?: RdProductFamilyRecord } | RdProductFamilyRecord>({
        action: 'productTreeNodeUpsert',
        method: 'POST',
        data: { node_kind: 'family', ...input },
      });
      return (res && typeof res === 'object' && 'node' in res && res.node ? res.node : res) as RdProductFamilyRecord;
    },
    upsertProductSeries: async (input) => {
      const res = await request<{ node?: RdProductSeriesRecord } | RdProductSeriesRecord>({
        action: 'productTreeNodeUpsert',
        method: 'POST',
        data: { node_kind: 'series', ...input },
      });
      return (res && typeof res === 'object' && 'node' in res && res.node ? res.node : res) as RdProductSeriesRecord;
    },
    listProductImages: (productCode) =>
      request<ProductImageListResponse>({
        action: 'productImageList',
        method: 'GET',
        params: { product_code: productCode },
      }),
    uploadProductImage: (input) =>
      request<RdProductImageRecord>({
        action: 'productImageUpload',
        method: 'POST',
        data: input,
      }),
    setPrimaryProductImage: (input) =>
      request<RdProductImageRecord>({
        action: 'productImageSetPrimary',
        method: 'POST',
        data: input,
      }),
    deleteProductImage: (input) =>
      request<{ deleted: true; id: number }>({
        action: 'productImageDelete',
        method: 'POST',
        data: input,
      }),
    fetchProductImageBlob: async (lookup, signal) => {
      const client = hostClient ?? activeHostClient;
      const params: Record<string, unknown> = {};
      if (lookup.id !== undefined) params.id = lookup.id;
      if (lookup.product_code) params.product_code = lookup.product_code;

      if (client && typeof client.request === 'function') {
        try {
          const res = await client.request({
            url: 'rdWorkbench:productImageServe',
            method: 'get',
            params,
            responseType: 'blob',
            signal,
            skipNotify: true,
          } as Record<string, unknown>);
          const payload = (res as { data?: unknown })?.data;
          if (payload instanceof Blob) return payload;
          return null;
        } catch (err) {
          if (canceled(err)) return null;
          return null;
        }
      }

      const search = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && v !== '') search.set(k, String(v));
      }
      const endpoint = `/api/rdWorkbench:productImageServe${search.toString() ? `?${search.toString()}` : ''}`;
      try {
        const response = await fetch(endpoint, {
          method: 'GET',
          credentials: 'same-origin',
          headers: getAuthHeaders(client),
          signal,
        });
        if (!response.ok) return null;
        return await response.blob();
      } catch {
        return null;
      }
    },
    listProductVersions: (filter = {}) =>
      request<ProductVersionsListResponse>({
        action: 'productVersionsList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    upsertProductVersion: (input) =>
      request<RdProductVersionRecord>({
        action: 'productVersionUpsert',
        method: 'POST',
        data: input,
      }),
    createProductProjectLink: (input) =>
      request<RdProductProjectLinkRecord>({
        action: 'productProjectLinkCreate',
        method: 'POST',
        data: input,
      }),
    deleteProductProjectLink: (id) =>
      request<{ deleted: true; id: number }>({
        action: 'productProjectLinkDelete',
        method: 'POST',
        data: { id },
      }),
    getBizOverviewSummary: (options) =>
      request<BizOverviewSummaryResponse>({
        action: 'bizOverviewSummary',
        method: 'GET',
        params: options?.refresh ? { refresh: '1' } : undefined,
      }),
    getGrowthSummary: (options = {}) =>
      request<GrowthSummaryResponse>({
        action: 'growthSummary',
        method: 'GET',
        params:
          options.includeFinancials !== undefined || options.refresh
            ? {
                ...(options.includeFinancials !== undefined
                  ? { includeFinancials: options.includeFinancials ? 'true' : 'false' }
                  : {}),
                ...(options.refresh ? { refresh: '1' } : {}),
              }
            : undefined,
      }),
    listDataGapRegistry: (filter = {}) =>
      request<DataGapRegistryListResponse>({
        action: 'dataGapRegistryList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    getPlmBom: (params) =>
      request<PlmBomResponse>({
        action: 'plmBom',
        method: 'GET',
        params: params as Record<string, unknown>,
      }),
    getBomLinkedDocs: async (sapCodes) => {
      const res = await request<BomLinkedDocsResponse>({
        action: 'plmBomLinkedDocs',
        method: 'POST',
        data: { sapCodes },
      });
      if (
        !res ||
        typeof res !== 'object' ||
        typeof res.bySapCode !== 'object' ||
        res.bySapCode === null
      ) {
        throw new ProductHubApiError(
          502,
          'BOM_LINKED_DOCS_INVALID_RESPONSE',
          '关联图档响应格式异常',
        );
      }
      return res;
    },
    listIpdRequirements: (filter = {}) =>
      request<IpdRequirementListResponse>({
        action: 'ipdRequirementsList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    listIpdIssues: (filter = {}) =>
      request<IpdIssueListResponse>({
        action: 'ipdIssuesList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    listPlmEcrs: (filter = {}) =>
      request<PlmEcrsListResponse>({
        action: 'plmEcrs',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    listPlmEcns: (filter = {}) =>
      request<PlmEcnsListResponse>({
        action: 'plmEcns',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    listPlmQualityIssues: (filter = {}) =>
      request<PlmQualityIssuesListResponse>({
        action: 'plmQualityIssues',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    listPlmCerts: (filter = {}) =>
      request<PlmCertsListResponse>({
        action: 'plmCerts',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    capacityHeatmap: startMonth => request({ action: 'capacityHeatmap', params: { startMonth, months: 12 } }),
    planningBundle: () => request({ action: 'planningBundle' }),
    reviewFlows: () => request({ action: 'ipdReviewFlowsList' }),
    techTrlList: () => request({ action: 'techTrlList' }),
    scheduleBaselines: () => request({ action: 'scheduleBaselinesList' }),
    compareBaseline: (projectId, baselineId) => request({ action: 'scheduleBaselineCompare', params: { projectId, baselineId } }),
    updateBusinessCase: (id, patch) => request({ action: 'businessCaseUpdate', method: 'POST', data: { id, ...patch } }),
    listRoadmapDeps: (filter = {}) =>
      request<RoadmapDepsListResponse>({
        action: 'roadmapDepsList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    createRoadmapDep: (input) =>
      request<RoadmapDependencyRecord>({
        action: 'roadmapDepCreate',
        method: 'POST',
        data: input,
      }),
    deleteRoadmapDep: (id) =>
      request<{ deleted: boolean; id: number }>({
        action: 'roadmapDepDelete',
        method: 'POST',
        data: { id },
      }),
    listBusinessCases: (filter = {}) =>
      request<BusinessCaseListResponse>({
        action: 'businessCasesList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    createBusinessCase: (input) =>
      request<BusinessCaseRecord>({
        action: 'businessCaseCreate',
        method: 'POST',
        data: input,
      }),
    freezeBusinessCase: (id, input) =>
      request<BusinessCaseRecord>({
        action: 'businessCaseFreeze',
        method: 'POST',
        data: { id, ...input },
      }),
    compareBusinessCases: (projectCode) =>
      request<ScenarioComparisonResult>({
        action: 'businessCaseCompare',
        method: 'GET',
        params: { project_code: projectCode },
      }),
    listPostLaunchReviews: (filter = {}) =>
      request<PostLaunchReviewListResponse>({
        action: 'plrList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
  };
}

export function useProductHubApi(
  explicitClient?: APIClientLike | null,
): ProductHubApiClient {
  let contextClient: APIClientLike | null = null;
  const hostHook = resolveHostUseApiClient();
  if (hostHook) {
    try {
      contextClient = hostHook();
    } catch {
      contextClient = null;
    }
  }
  const resolved = explicitClient ?? contextClient;

  useEffect(() => {
    if (resolved) setProductHubApiClient(resolved);
  }, [resolved]);

  return useMemo(() => createProductHubApi(resolved), [resolved]);
}

registerTransport(setProductHubApiClient);

// Shared Chinese label maps for Product Hub
export const LIFECYCLE_KIND_LABELS: Record<
  ProductLifecycleKind,
  { label: string; tone: 'ok' | 'warn' }
> = {
  formal: { label: '正式产品', tone: 'ok' },
  candidate: { label: '候选产品', tone: 'warn' },
};

export const LIFECYCLE_STAGE_LABELS: Record<
  ProductLifecycleStage,
  { label: string; tone: 'info' | 'ok' | 'warn' | 'danger' | 'neutral' }
> = {
  planning: { label: '规划中', tone: 'neutral' },
  developing: { label: '在研', tone: 'info' },
  on_sale: { label: '在售', tone: 'ok' },
  eos: { label: '停产过渡', tone: 'warn' },
  eol: { label: '停产过渡', tone: 'warn' },
  retired: { label: '退市', tone: 'danger' },
};

export const VERSION_TRACK_LABELS: Record<
  ProductVersionTrack,
  { label: string; tone: 'ok' | 'info' | 'warn' | 'neutral' }
> = {
  on_sale: { label: '在售', tone: 'ok' },
  in_dev: { label: '在研', tone: 'info' },
  pilot: { label: '试产', tone: 'warn' },
  eol: { label: '退市', tone: 'neutral' },
};

export const VERSION_STATUS_LABELS: Record<
  ProductVersionStatus,
  { label: string; tone: 'ok' | 'info' | 'neutral' | 'warn' }
> = {
  draft: { label: '草稿', tone: 'neutral' },
  active: { label: '活跃', tone: 'info' },
  released: { label: '已发布', tone: 'ok' },
  deprecated: { label: '已废弃', tone: 'warn' },
};

export const LINK_ROLE_LABELS: Record<ProductProjectLinkRole, string> = {
  primary_delivery: '主力交付',
  version_iteration: '版本迭代',
  cost_down: '降本专项',
  platform_cbb: '平台 CBB',
  compliance_upgrade: '合规升级',
};

export const DATA_GAP_STATUS_LABELS: Record<
  'connected' | 'pending_verify' | 'not_connected',
  { label: string; tone: 'ok' | 'warn' | 'neutral' }
> = {
  connected: { label: '已接入', tone: 'ok' },
  pending_verify: { label: '待核实', tone: 'warn' },
  not_connected: { label: '未接入', tone: 'neutral' },
};

export const PRODUCT_MATURITY_LABELS: Record<
  ProductMaturityCode,
  { label: string; tone: 'neutral' | 'info' | 'warn' | 'ok' }
> = {
  M1: { label: 'M1 概念', tone: 'neutral' },
  M2: { label: 'M2 样机', tone: 'warn' },
  M3: { label: 'M3 试产', tone: 'info' },
  M4: { label: 'M4 量产', tone: 'ok' },
};

export function formatMoneyKOrGap(value: number | null | undefined): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return `¥${value.toLocaleString('zh-CN', { maximumFractionDigits: 1 })}k`;
}

export function formatPctOrGap(value: number | null | undefined): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return `${value.toFixed(1)}%`;
}
