import { useProductHubStyles } from './productHubStyles';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  Button,
  StatusPill,
  Table,
  WorkbenchEmpty,
  WorkbenchError,
  WorkbenchLoading,
} from '@soundworkbench/workbench-kit/patterns';
import {
  RecordDetailLayout,
  RecordDetailStepper,
  RecordFocusBanner,
  RecordPropertyGroup,
  RecordQuickActions,
  RecordRelatedGroup,
  type RecordDetailStep,
  type RecordDetailTab,
  type RecordMiniMetricItem,
  type RecordQuickActionItem,
  type RecordRelatedItem,
} from '@soundworkbench/workbench-kit';
import {
  ArrowRight,
  ChevronLeft,
  ExternalLink,
  FileText,
  FolderKanban,
  GitBranch,
  Layers,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Star,
  Trash2,
  TrendingUp,
  Upload,
} from 'lucide-react';
import type {
  BomLinkedDocsEntry,
  RdDataGapRegistryItem,
  RdProductRecord,
  RdProductVersionRecord,
  UnlinkedProjectSummary,
} from '../../shared/product-workbench/types';
import type {
  BusinessCaseRecord,
  PostLaunchReviewRecord,
} from '../../shared/commercial-loop/types';
import type { IpdIssueRecord, IpdRequirementRecord } from '../../shared/ipd-ops/index';
import type {
  PlmBomResponse,
  PlmComplianceCert,
  PlmEcn,
  PlmEcr,
  PlmQualityIssue,
} from '../../shared/plm/index';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { formatProjectDisplayName, isInternalSyncCode } from '../ui/formatFileSize';
import { errorText } from '../api/feedback';
import { getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { RdSelect } from '../ui/RdSelect';
import {
  formatCanonicalLineLabel,
  resolveClientCanonicalLineCode,
} from './canonicalLines';
import {
  DATA_GAP_STATUS_LABELS,
  formatMoneyKOrGap,
  formatPctOrGap,
  isForbiddenProductHubError,
  LIFECYCLE_KIND_LABELS,
  LIFECYCLE_STAGE_LABELS,
  PRODUCT_MATURITY_LABELS,
  useProductHubApi,
  VERSION_TRACK_LABELS,
  type DataGapRegistryListResponse,
  type DataSourceState,
  type GrowthSummaryResponse,
  type ProductCatalogListResponse,
  type ProductDetailResponse,
  type ProductMaturityCode,
  type RdProductImageRecord,
  type RdProductItem,
} from './productHubApi';
import {
  ProductThumbImage,
  readFileAsBase64,
  validateProductImageFile,
} from './ProductThumbImage';
import {
  ProductProjectLinksSection,
  ProductVersionsLedger,
} from './ProductVersionsAndLinks';

const PRODUCT_LIFECYCLE_STEPS: readonly RecordDetailStep[] = [
  { id: 'concept', label: '概念/立项' },
  { id: 'developing', label: '研发' },
  { id: 'pilot', label: '试产' },
  { id: 'on_sale', label: '在售量产' },
  { id: 'retired', label: '退市/维护' },
];

function resolveProductLifecycleStepId(stage: RdProductItem['lifecycle_stage']): string {
  switch (stage) {
    case 'planning':
      return 'concept';
    case 'developing':
      return 'developing';
    case 'on_sale':
      return 'on_sale';
    case 'eos':
    case 'eol':
    case 'retired':
      return 'retired';
    default:
      return 'concept';
  }
}

const INITIAL_SOURCE_STATE: DataSourceState = { status: 'idle', error: null };

function classifySourceError(err: unknown, fallback: string): DataSourceState {
  if (isForbiddenProductHubError(err)) {
    return { status: 'forbidden', error: errorText(err, '当前角色无权查看该数据源') };
  }
  return { status: 'error', error: errorText(err, fallback) };
}

export const PRODUCT_DETAIL_TABS = [
  { key: 'overview', label: '概览' },
  { key: 'business-case', label: '商业论证' },
  { key: 'requirements', label: '需求' },
  { key: 'projects', label: '项目' },
  { key: 'versions', label: '版本' },
  { key: 'bom', label: 'BOM' },
  { key: 'changes', label: '变更' },
  { key: 'quality', label: '质量' },
  { key: 'growth', label: '增长' },
] as const;

export type ProductDetailTabKey = (typeof PRODUCT_DETAIL_TABS)[number]['key'];

export interface ProductDetailTabGroupMeta {
  readonly key: 'overview' | 'planning' | 'engineering' | 'growth';
  readonly label: string;
  readonly tabs: readonly ProductDetailTabKey[];
}

export const PRODUCT_DETAIL_TAB_GROUPS: readonly ProductDetailTabGroupMeta[] = [
  { key: 'overview', label: '概览', tabs: ['overview'] },
  { key: 'planning', label: '规划', tabs: ['business-case', 'requirements', 'projects'] },
  { key: 'engineering', label: '工程', tabs: ['versions', 'bom', 'changes', 'quality'] },
  { key: 'growth', label: '经营', tabs: ['growth'] },
] as const;

export type ProductDetailTabGroupKey = ProductDetailTabGroupMeta['key'];

export function resolveProductDetailTabGroup(tab: ProductDetailTabKey): ProductDetailTabGroupMeta {
  return (
    PRODUCT_DETAIL_TAB_GROUPS.find((g) => g.tabs.includes(tab)) ??
    PRODUCT_DETAIL_TAB_GROUPS[0]!
  );
}

export interface ProductDetailPageProps {
  productId: string;
  apiClient?: APIClientLike | null;
  initialTab?: ProductDetailTabKey;
  canWrite?: boolean;
  canViewBusinessFinancials?: boolean;
  onBack: () => void;
  onOpenProject?: (workItemId: string) => void;
  onNavigatePlmBom?: (target: {
    bomKey?: string | null;
    material?: string | null;
    plant?: string | null;
  }) => void;
  onNavigateGrowth?: (
    productId: string,
    section: 'performance' | 'launch' | 'value-prop' | 'attribution',
  ) => void;
  onNavigatePath?: (path: string) => void;
  onToast?: (msg: string) => void;
}

const SCENARIO_ZH: Record<string, string> = {
  base: '基准',
  bull: '乐观',
  bear: '保守',
};

const BC_STATUS_ZH: Record<string, { label: string; tone: 'ok' | 'info' | 'warn' | 'neutral' }> = {
  draft: { label: '草稿', tone: 'neutral' },
  under_review: { label: '评审中', tone: 'info' },
  baseline_frozen: { label: '基线冻结', tone: 'ok' },
  superseded: { label: '已替代', tone: 'warn' },
};

const PLR_COMPLETENESS_ZH: Record<string, { label: string; tone: 'ok' | 'warn' | 'neutral' }> = {
  verified: { label: '已核验', tone: 'ok' },
  partial: { label: '待核实', tone: 'warn' },
  unconnected: { label: '未接入', tone: 'neutral' },
};

const PLR_WINDOW_ZH: Record<string, string> = {
  day_90: '上市 90 天',
  day_180: '上市 180 天',
  day_365: '上市 365 天',
};

const REQ_STATUS_ZH: Record<string, { label: string; tone: 'ok' | 'info' | 'warn' | 'danger' | 'neutral' }> = {
  draft: { label: '草稿', tone: 'neutral' },
  open: { label: '待评审', tone: 'info' },
  pending: { label: '待处理', tone: 'neutral' },
  review: { label: '评审中', tone: 'info' },
  in_review: { label: '评审中', tone: 'info' },
  approved: { label: '已批准', tone: 'ok' },
  in_progress: { label: '开发中', tone: 'info' },
  doing: { label: '进行中', tone: 'info' },
  done: { label: '已完成', tone: 'ok' },
  completed: { label: '已完成', tone: 'ok' },
  closed: { label: '已关闭', tone: 'ok' },
  rejected: { label: '已驳回', tone: 'danger' },
  cancelled: { label: '已取消', tone: 'neutral' },
  archived: { label: '已归档', tone: 'neutral' },
};

const CHANGE_STATUS_ZH: Record<string, { label: string; tone: 'ok' | 'info' | 'warn' | 'danger' | 'neutral' }> = {
  draft: { label: '草稿', tone: 'neutral' },
  submitted: { label: '已提交', tone: 'info' },
  open: { label: '待处理', tone: 'info' },
  pending: { label: '待审批', tone: 'warn' },
  under_review: { label: '评审中', tone: 'info' },
  in_review: { label: '评审中', tone: 'info' },
  reviewing: { label: '评审中', tone: 'info' },
  approved: { label: '已批准', tone: 'ok' },
  rejected: { label: '已驳回', tone: 'danger' },
  implemented: { label: '已实施', tone: 'ok' },
  released: { label: '已发布', tone: 'ok' },
  effective: { label: '已生效', tone: 'ok' },
  closed: { label: '已关闭', tone: 'ok' },
  cancelled: { label: '已取消', tone: 'neutral' },
};

const ISSUE_STATUS_ZH: Record<string, { label: string; tone: 'ok' | 'info' | 'warn' | 'danger' | 'neutral' }> = {
  open: { label: '待处理', tone: 'warn' },
  new: { label: '新建', tone: 'info' },
  pending: { label: '待处理', tone: 'warn' },
  triaged: { label: '已分诊', tone: 'info' },
  assigned: { label: '已指派', tone: 'info' },
  in_progress: { label: '处理中', tone: 'info' },
  investigating: { label: '排查中', tone: 'info' },
  fixing: { label: '修复中', tone: 'info' },
  resolved: { label: '已解决', tone: 'ok' },
  verified: { label: '已验证', tone: 'ok' },
  closed: { label: '已关闭', tone: 'ok' },
  reopened: { label: '重开', tone: 'danger' },
  rejected: { label: '已驳回', tone: 'neutral' },
  wontfix: { label: '暂不修复', tone: 'neutral' },
  deferred: { label: '延期处理', tone: 'neutral' },
};

function resolveStatusMeta(
  map: Record<string, { label: string; tone: 'ok' | 'info' | 'warn' | 'danger' | 'neutral' }>,
  raw: string | null | undefined,
  fallbackTone: 'ok' | 'info' | 'warn' | 'danger' | 'neutral' = 'neutral',
): { label: string; tone: 'ok' | 'info' | 'warn' | 'danger' | 'neutral' } {
  const value = (raw ?? '').trim();
  if (!value) return { label: '未知', tone: 'neutral' };
  const key = value.toLowerCase();
  if (map[key]) return map[key]!;
  if (value === '已生效' || value === '已关闭' || value === '已完成' || value === '已发布') {
    return { label: value, tone: 'ok' };
  }
  if (value === '已驳回' || value === '已作废') {
    return { label: value, tone: 'danger' };
  }
  return { label: value, tone: fallbackTone };
}

const BOM_TREE_BASE_LEFT = 12;
const BOM_TREE_INDENT_STEP = 18;

function computeBomContentPadLeft(lvl: number | null | undefined): number {
  const depth = Math.max(0, (lvl ?? 1) - 1);
  return BOM_TREE_BASE_LEFT + depth * BOM_TREE_INDENT_STEP;
}

interface PrecomputedBomRow {
  row: PlmBomResponse['rows'][number];
  rowKey: string;
  contentPadLeft: number;
}

const ProductBomRow = React.memo(function ProductBomRow({
  item,
  linkedDocsStatus,
  hasConfirmedDocEntry,
  docInfo,
  onJumpBom,
}: {
  item: PrecomputedBomRow;
  linkedDocsStatus: DataSourceState['status'];
  hasConfirmedDocEntry: boolean;
  docInfo: BomLinkedDocsEntry | undefined;
  onJumpBom: (sap: string) => void;
}) {
  const { row, contentPadLeft } = item;
  const filesCount = docInfo?.files.length ?? 0;
  const releasedCount = docInfo?.signoffSummary.releasedCount ?? 0;
  const inSignoffCount = docInfo?.signoffSummary.inSignoffCount ?? 0;
  const hasExLock = Boolean(docInfo?.hasActiveExLock);
  const firstLock = docInfo?.exGuardLocks[0];

  return (
    <tr
      data-bom-sap={row.sap}
      data-clickable="true"
      onClick={() => onJumpBom(row.sap)}
    >
      <td className="tree-cell">
        <div
          className="tree-content"
          style={{ paddingLeft: `${contentPadLeft}px` }}
        >
          <button
            type="button"
            className="rd-ph-row-link rd-ph-code-mono"
            data-jump-bom-sap={row.sap}
            onClick={(ev) => {
              ev.stopPropagation();
              onJumpBom(row.sap);
            }}
          >
            <span>{row.sap}</span>
            <ExternalLink size={11} aria-hidden="true" />
          </button>
        </div>
      </td>
      <td>{row.part?.name ?? row.note ?? '—'}</td>
      <td>
        {row.qty} {row.unit}
      </td>
      <td>
        <div className="rd-ph-meta-chips">
          {linkedDocsStatus === 'loading' || linkedDocsStatus === 'idle' ? (
            <StatusPill tone="neutral">核实中…</StatusPill>
          ) : linkedDocsStatus === 'forbidden' ? (
            <StatusPill tone="warn">无权查看</StatusPill>
          ) : linkedDocsStatus === 'error' ? (
            <StatusPill tone="danger">未核实 · 加载失败</StatusPill>
          ) : !hasConfirmedDocEntry ? (
            <StatusPill tone="warn">未核实</StatusPill>
          ) : filesCount > 0 ? (
            <>
              <StatusPill tone="info">
                <FileText size={11} aria-hidden="true" /> {filesCount} 份图档
              </StatusPill>
              {releasedCount > 0 && (
                <StatusPill tone="ok">已签发 {releasedCount}</StatusPill>
              )}
              {inSignoffCount > 0 && (
                <StatusPill tone="warn">签审中 {inSignoffCount}</StatusPill>
              )}
            </>
          ) : (
            <StatusPill tone="neutral">无图档</StatusPill>
          )}
        </div>
      </td>
      <td>
        {linkedDocsStatus === 'loading' || linkedDocsStatus === 'idle' ? (
          <StatusPill tone="neutral">核实中…</StatusPill>
        ) : linkedDocsStatus === 'forbidden' ? (
          <StatusPill tone="warn">无权查看</StatusPill>
        ) : linkedDocsStatus === 'error' ? (
          <StatusPill tone="danger">未核实 · 加载失败</StatusPill>
        ) : !hasConfirmedDocEntry ? (
          <StatusPill tone="warn">未核实</StatusPill>
        ) : hasExLock ? (
          <div className="rd-ph-meta-chips">
            <StatusPill tone="danger">
              <ShieldAlert size={11} aria-hidden="true" /> 防爆禁替锁
            </StatusPill>
            {firstLock?.certNo && (
              <span className="rd-ph-code-mono">{firstLock.certNo}</span>
            )}
          </div>
        ) : (
          <StatusPill tone="neutral">无锁</StatusPill>
        )}
      </td>
    </tr>
  );
});

function matchesProductScope(
  haystack: readonly (string | null | undefined)[],
  tokens: readonly string[],
): boolean {
  if (tokens.length === 0) return false;
  const joined = haystack
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .join(' ')
    .toLowerCase();
  if (!joined) return false;
  return tokens.some((tok) => joined.includes(tok));
}

export const ProductDetailPage: React.FC<ProductDetailPageProps> = ({
  productId,
  apiClient,
  initialTab = 'overview',
  canWrite: canWriteProp,
  canViewBusinessFinancials: canViewFinancialsProp,
  onBack,
  onOpenProject,
  onNavigatePlmBom,
  onNavigateGrowth,
  onNavigatePath,
  onToast,
}) => {
  const navigateToPath = useCallback(
    (path: string) => {
      if (onNavigatePath) {
        onNavigatePath(path);
        return;
      }
      if (typeof window !== 'undefined' && window.history && typeof window.history.pushState === 'function') {
        window.history.pushState(window.history.state, '', path);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }
    },
    [onNavigatePath],
  );
  useProductHubStyles();
  const api = useProductHubApi(apiClient);
  const swrScopeKey = useSwrScopeKey();
  const { capabilities } = useWorkbenchCapabilities();
  const canWrite = canWriteProp ?? capabilities.canWriteWorkbench;
  const canViewBusinessFinancials =
    canViewFinancialsProp ?? capabilities.canViewBusinessFinancials;

  const trimmedProductId = String(productId).trim();
  const detailCacheKey = `product:detail:${trimmedProductId}`;
  const cachedDetail = getCached<ProductDetailResponse>(swrScopeKey, detailCacheKey);
  const cachedCatalog = getCached<ProductCatalogListResponse>(swrScopeKey, 'product:catalog');
  const cachedGaps = getCached<DataGapRegistryListResponse>(swrScopeKey, 'biz:gaps:all');

  const [activeTab, setActiveTab] = useState<ProductDetailTabKey>(initialTab);
  const [detail, setDetail] = useState<ProductDetailResponse | null>(() => cachedDetail ?? null);
  const [unlinkedProjects, setUnlinkedProjects] = useState<UnlinkedProjectSummary[]>(
    () => cachedCatalog?.unlinkedProjects ?? [],
  );
  const [loading, setLoading] = useState(!cachedDetail);
  const [error, setError] = useState<string | null>(null);
  const hasDetailRef = useRef(Boolean(cachedDetail));
  hasDetailRef.current = Boolean(detail);

  // Overview data gaps
  const [dataGaps, setDataGaps] = useState<RdDataGapRegistryItem[]>(() => cachedGaps?.items ?? []);

  // Controlled Product Images (3-tier hero + multi-image gallery + authorized upload)
  const [productImages, setProductImages] = useState<RdProductImageRecord[]>(
    () => cachedDetail?.images ?? [],
  );
  const [selectedImageId, setSelectedImageId] = useState<number | null>(null);
  const [imageBusy, setImageBusy] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [imageCacheBust, setImageCacheBust] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadAsPrimaryRef = useRef<boolean>(true);

  // Business Case + PLR (strictly gated by canViewBusinessFinancials!)
  const [bcLoading, setBcLoading] = useState(false);
  const [businessCases, setBusinessCases] = useState<BusinessCaseRecord[]>([]);
  const [plrReviews, setPlrReviews] = useState<PostLaunchReviewRecord[]>([]);

  // Requirements
  const [reqState, setReqState] = useState<DataSourceState>(INITIAL_SOURCE_STATE);
  const [reqRetryNonce, setReqRetryNonce] = useState(0);
  const [requirements, setRequirements] = useState<IpdRequirementRecord[]>([]);

  // BOM + Linked Docs
  const [selectedVersionId, setSelectedVersionId] = useState<string>('');
  const [bomLoading, setBomLoading] = useState(false);
  const [bomData, setBomData] = useState<PlmBomResponse | null>(null);
  const [bomLinkedDocs, setBomLinkedDocs] = useState<Record<string, BomLinkedDocsEntry>>({});
  const [bomLinkedDocsState, setBomLinkedDocsState] = useState<DataSourceState>(INITIAL_SOURCE_STATE);
  const [bomLinkedDocsRetryNonce, setBomLinkedDocsRetryNonce] = useState(0);
  const [bomError, setBomError] = useState<string | null>(null);

  // Changes (ECR / ECN)
  const [ecrState, setEcrState] = useState<DataSourceState>(INITIAL_SOURCE_STATE);
  const [ecrRetryNonce, setEcrRetryNonce] = useState(0);
  const [ecnState, setEcnState] = useState<DataSourceState>(INITIAL_SOURCE_STATE);
  const [ecnRetryNonce, setEcnRetryNonce] = useState(0);
  const [ecrs, setEcrs] = useState<PlmEcr[]>([]);
  const [ecns, setEcns] = useState<PlmEcn[]>([]);

  // Quality & Compliance & EOL
  const [qualityIssuesState, setQualityIssuesState] = useState<DataSourceState>(INITIAL_SOURCE_STATE);
  const [qualityIssuesRetryNonce, setQualityIssuesRetryNonce] = useState(0);
  const [projectIssuesState, setProjectIssuesState] = useState<DataSourceState>(INITIAL_SOURCE_STATE);
  const [projectIssuesRetryNonce, setProjectIssuesRetryNonce] = useState(0);
  const [certsState, setCertsState] = useState<DataSourceState>(INITIAL_SOURCE_STATE);
  const [certsRetryNonce, setCertsRetryNonce] = useState(0);
  const [qualityIssues, setQualityIssues] = useState<PlmQualityIssue[]>([]);
  const [projectIssues, setProjectIssues] = useState<IpdIssueRecord[]>([]);
  const [certs, setCerts] = useState<PlmComplianceCert[]>([]);

  // Growth Summary
  const [growthLoading, setGrowthLoading] = useState(false);
  const [growthSummary, setGrowthSummary] = useState<GrowthSummaryResponse | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [productId, initialTab]);

  const loadDetail = useCallback(async (forceRefresh = false) => {
    if (!hasDetailRef.current) setLoading(true);
    setError(null);
    try {
      const trimmed = String(productId).trim();
      const lookup = /^\d+$/.test(trimmed)
        ? { id: Number.parseInt(trimmed, 10) }
        : { product_code: trimmed };

      // Run detail, catalog, and data-gap fetches in parallel (zero sequential waterfall!)
      const [detailOutcome, catRes, gapsRes] = await Promise.all([
        swrFetch(
          swrScopeKey,
          `product:detail:${trimmed}`,
          ({ forceRefresh: force }) =>
            api.getProductDetail({ ...lookup, ...(force ? { refresh: '1' as const } : {}) }),
          { forceRefresh },
        )
          .then((value) => ({ ok: true as const, value }))
          .catch((err) => ({ ok: false as const, err })),
        swrFetch(
          swrScopeKey,
          'product:catalog',
          ({ forceRefresh: force }) => api.listProductCatalog(force ? { refresh: '1' } : undefined),
          { forceRefresh },
        ).catch(() => null),
        swrFetch(
          swrScopeKey,
          'biz:gaps:all',
          ({ forceRefresh: force }) => api.listDataGapRegistry(force ? { refresh: '1' } : undefined),
          { forceRefresh },
        ).catch(() => null),
      ]);

      let resolvedDetail: ProductDetailResponse | null = null;
      if (detailOutcome.ok) {
        resolvedDetail = detailOutcome.value;
      } else {
        // Fallback for read-through ontology/planning product not yet materialized in rd_products
        const match = catRes?.items.find(
          (item) =>
            (item.id !== null && String(item.id) === trimmed) || item.product_code === trimmed,
        );
        if (!match) throw detailOutcome.err;
        resolvedDetail = {
          product: match,
          versions: [],
          projectLinks: [],
          linkedProjects: [],
          financialsRestricted: catRes?.financialsRestricted ?? !canViewBusinessFinancials,
        };
      }

      hasDetailRef.current = true;
      setDetail(resolvedDetail);
      if (catRes) setUnlinkedProjects(catRes.unlinkedProjects ?? []);
      if (gapsRes) setDataGaps(gapsRes.items ?? []);
      if (resolvedDetail.versions.length > 0) {
        setSelectedVersionId((prev) => {
          if (prev && resolvedDetail!.versions.some((v) => String(v.id) === prev)) return prev;
          const preferred =
            resolvedDetail!.versions.find((v) => v.version_track === 'on_sale') ??
            resolvedDetail!.versions[0]!;
          return String(preferred.id);
        });
      } else {
        setSelectedVersionId('');
      }
    } catch (err) {
      setError(errorText(err, '无法加载产品详情'));
    } finally {
      setLoading(false);
    }
  }, [api, productId, canViewBusinessFinancials, swrScopeKey]);

  const invalidateAndReload = useCallback(async () => {
    invalidateSwr('product:');
    invalidateSwr('biz:');
    await loadDetail(true);
  }, [loadDetail]);

  useEffect(() => {
    void loadDetail(false);
  }, [loadDetail]);

  const product: RdProductItem | null = detail?.product ?? null;
  const versions = detail?.versions ?? [];
  const projectLinks = detail?.projectLinks ?? [];
  const linkedProjects = detail?.linkedProjects ?? [];

  const reloadImages = useCallback(
    async (code: string) => {
      try {
        const res = await api.listProductImages(code);
        const list = res?.items ?? [];
        setProductImages(list);
        const primary = list.find((img) => img.is_primary) ?? list[0] ?? null;
        setSelectedImageId((prev) =>
          prev && list.some((img) => img.id === prev) ? prev : primary?.id ?? null,
        );
      } catch {
        // Keep existing image state when image list endpoint is absent in legacy mocks
      }
    },
    [api],
  );

  useEffect(() => {
    if (!product?.product_code) {
      setProductImages([]);
      setSelectedImageId(null);
      return;
    }
    if (Array.isArray(detail?.images)) {
      setProductImages(detail.images);
      const primary = detail.images.find((img) => img.is_primary) ?? detail.images[0] ?? null;
      setSelectedImageId(primary?.id ?? null);
    }
    void reloadImages(product.product_code);
  }, [product?.product_code, detail?.images, reloadImages]);

  const activeImage: RdProductImageRecord | null = useMemo(() => {
    if (productImages.length === 0) return null;
    if (selectedImageId !== null) {
      const found = productImages.find((img) => img.id === selectedImageId);
      if (found) return found;
    }
    return productImages.find((img) => img.is_primary) ?? productImages[0] ?? null;
  }, [productImages, selectedImageId]);

  const heroImageId =
    activeImage?.id ??
    (typeof product?.primary_image_id === 'number' ? product.primary_image_id : null) ??
    (typeof product?.primaryImageId === 'number' ? product.primaryImageId : null);

  const heroHasImage = Boolean(
    heroImageId || product?.has_image || product?.hasImage || productImages.length > 0,
  );

  const triggerUploadPicker = (asPrimary: boolean) => {
    setImageError(null);
    uploadAsPrimaryRef.current = asPrimary;
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !product) return;
    setImageError(null);

    const validation = validateProductImageFile(file);
    if (!validation.ok) {
      setImageError(validation.message);
      return;
    }

    setImageBusy(true);
    try {
      const base64 = await readFileAsBase64(file);
      const uploaded = await api.uploadProductImage({
        product_code: product.product_code,
        product_id: product.id,
        content_base64: base64,
        mime_type: validation.mimeType,
        is_primary: uploadAsPrimaryRef.current,
        image_role: uploadAsPrimaryRef.current ? 'primary' : 'gallery',
        alt_text: product.display_name,
      });
      invalidateSwr('product:');
      setImageCacheBust((n) => n + 1);
      await reloadImages(product.product_code);
      if (uploaded?.id) setSelectedImageId(uploaded.id);
      onToast?.(uploadAsPrimaryRef.current ? '已更新受控产品主图' : '已添加产品图库图片');
    } catch (err) {
      setImageError(errorText(err, '上传产品图片失败'));
    } finally {
      setImageBusy(false);
    }
  };

  const handleSetPrimaryImage = async (img: RdProductImageRecord) => {
    if (!product || img.is_primary) return;
    setImageBusy(true);
    setImageError(null);
    try {
      await api.setPrimaryProductImage({
        id: img.id,
        expected_lock_version: img.lock_version,
      });
      invalidateSwr('product:');
      setImageCacheBust((n) => n + 1);
      await reloadImages(product.product_code);
      onToast?.('已切换产品主图');
    } catch (err) {
      setImageError(errorText(err, '设置主图失败'));
    } finally {
      setImageBusy(false);
    }
  };

  const handleDeleteImage = async (img: RdProductImageRecord) => {
    if (!product) return;
    setImageBusy(true);
    setImageError(null);
    try {
      await api.deleteProductImage({
        id: img.id,
        expected_lock_version: img.lock_version,
      });
      invalidateSwr('product:');
      setImageCacheBust((n) => n + 1);
      await reloadImages(product.product_code);
      onToast?.('已删除产品图片');
    } catch (err) {
      setImageError(errorText(err, '删除产品图片失败'));
    } finally {
      setImageBusy(false);
    }
  };

  const scopeTokens = useMemo(() => {
    if (!product) return [] as string[];
    const set = new Set<string>();
    const add = (val?: string | null) => {
      if (val && val.trim()) set.add(val.trim().toLowerCase());
    };
    add(product.product_code);
    add(product.primary_sap_code);
    for (const v of versions) {
      add(v.bom_key);
      add(v.version_code);
    }
    for (const l of projectLinks) {
      add(l.project_work_item_id);
    }
    return Array.from(set);
  }, [product, versions, projectLinks]);

  const selectedVersion: RdProductVersionRecord | null = useMemo(
    () => versions.find((v) => String(v.id) === selectedVersionId) ?? null,
    [versions, selectedVersionId],
  );

  const precomputedBomRows = useMemo<PrecomputedBomRow[]>(() => {
    const rows = bomData?.rows ?? [];
    return rows.map((row, idx) => ({
      row,
      rowKey: `${row.sap}-${idx}`,
      contentPadLeft: computeBomContentPadLeft(row.lvl),
    }));
  }, [bomData]);

  const handleJumpBomRow = useCallback(
    (sap: string) => {
      if (onNavigatePlmBom) {
        onNavigatePlmBom({
          bomKey: selectedVersion?.bom_key ?? bomData?.bom?.bomKey ?? null,
          material: sap,
          plant: selectedVersion?.bom_plant ?? bomData?.bom?.plant ?? null,
        });
      } else {
        navigateToPath(`/plm/plm/bom?productId=${encodeURIComponent(sap)}`);
      }
    },
    [onNavigatePlmBom, selectedVersion, bomData, navigateToPath],
  );

  // Tab 2: Business Case + 90d PLR (STRICTLY zero requests when !canViewBusinessFinancials)
  useEffect(() => {
    if (activeTab !== 'business-case' || !product) return;
    if (!canViewBusinessFinancials) {
      setBusinessCases([]);
      setPlrReviews([]);
      return;
    }
    let cancelled = false;
    setBcLoading(true);
    Promise.all([
      api.listBusinessCases().catch(() => ({ items: [], total: 0 })),
      api
        .listPostLaunchReviews(product.id !== null ? { product_id: product.id } : {})
        .catch(() => ({ items: [], total: 0 })),
    ])
      .then(([bcRes, plrRes]) => {
        if (cancelled) return;
        const linkedIds = new Set(projectLinks.map((l) => l.project_work_item_id.toLowerCase()));
        const filteredBc = (bcRes.items ?? []).filter((bc) => {
          if (product.id !== null && bc.product_id === product.id) return true;
          if (linkedIds.has(bc.project_code.toLowerCase())) return true;
          return bc.project_code.toLowerCase() === product.product_code.toLowerCase();
        });
        setBusinessCases(filteredBc);
        setPlrReviews(plrRes.items ?? []);
      })
      .finally(() => {
        if (!cancelled) setBcLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, product, projectLinks, canViewBusinessFinancials, api]);

  // Tab 3: Requirements aggregated across explicitly linked projects + product code
  useEffect(() => {
    if (activeTab !== 'requirements' || !product) return;
    let cancelled = false;
    setReqState({ status: 'loading', error: null });
    const linkedIds = Array.from(new Set(projectLinks.map((l) => l.project_work_item_id)));
    const calls = [
      ...linkedIds.map((wid) => api.listIpdRequirements({ projectId: wid })),
      api.listIpdRequirements({ q: product.product_code }),
    ];
    Promise.allSettled(calls).then((settled) => {
      if (cancelled) return;
      const dedup = new Map<string, IpdRequirementRecord>();
      let fulfilledCount = 0;
      let forbiddenErr: unknown = null;
      let otherErr: unknown = null;
      for (const res of settled) {
        if (res.status === 'fulfilled') {
          fulfilledCount += 1;
          for (const item of res.value.items ?? []) {
            dedup.set(String(item.id), item);
          }
        } else if (isForbiddenProductHubError(res.reason)) {
          forbiddenErr ??= res.reason;
        } else {
          otherErr ??= res.reason;
        }
      }
      setRequirements(Array.from(dedup.values()));
      if (otherErr) {
        setReqState(classifySourceError(otherErr, '产品关联需求加载失败'));
      } else if (forbiddenErr) {
        setReqState(classifySourceError(forbiddenErr, '当前角色无权查看产品关联需求'));
      } else if (fulfilledCount > 0) {
        setReqState({ status: 'ready', error: null });
      } else {
        setReqState({ status: 'ready', error: null });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab, product, projectLinks, reqRetryNonce, api]);

  // Tab 6a: BOM structure (plmBom)
  useEffect(() => {
    if (activeTab !== 'bom' || !product) return;
    const bomKey = selectedVersion?.bom_key ?? undefined;
    const plant = selectedVersion?.bom_plant ?? undefined;
    const targetMaterial = product.primary_sap_code ?? product.product_code;
    if (!bomKey && !targetMaterial) {
      setBomData(null);
      setBomLinkedDocs({});
      setBomLinkedDocsState(INITIAL_SOURCE_STATE);
      return;
    }
    let cancelled = false;
    setBomLoading(true);
    setBomError(null);
    setBomLinkedDocs({});
    setBomLinkedDocsState(INITIAL_SOURCE_STATE);
    api
      .getPlmBom({
        bomKey,
        plant,
        productId: targetMaterial,
        maxDepth: 4,
      })
      .then((res) => {
        if (cancelled) return;
        setBomData(res);
      })
      .catch((err) => {
        if (cancelled) return;
        setBomData(null);
        setBomLinkedDocs({});
        setBomLinkedDocsState(INITIAL_SOURCE_STATE);
        setBomError(errorText(err, '当前版本尚未关联有效 BOM 结构'));
      })
      .finally(() => {
        if (!cancelled) setBomLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, product, selectedVersion, api]);

  // Tab 6b: Single-batch Linked Docs (plmBomLinkedDocs) — independent state & retry
  useEffect(() => {
    if (activeTab !== 'bom' || !product || !bomData) return;
    const sapCodes = Array.from(
      new Set(
        [
          product.primary_sap_code,
          bomData?.bom?.material,
          ...(bomData?.rows ?? []).map((r) => r.sap),
        ].filter((s): s is string => Boolean(s && s.trim())),
      ),
    );
    if (sapCodes.length === 0) {
      setBomLinkedDocs({});
      setBomLinkedDocsState({ status: 'ready', error: null });
      return;
    }
    let cancelled = false;
    setBomLinkedDocs({});
    setBomLinkedDocsState({ status: 'loading', error: null });
    api
      .getBomLinkedDocs(sapCodes)
      .then((linkedRes) => {
        if (cancelled) return;
        setBomLinkedDocs(linkedRes.bySapCode ?? {});
        setBomLinkedDocsState({ status: 'ready', error: null });
      })
      .catch((err) => {
        if (cancelled) return;
        setBomLinkedDocs({});
        setBomLinkedDocsState(classifySourceError(err, '关联受控图档与防爆锁状态加载失败'));
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, product, bomData, bomLinkedDocsRetryNonce, api]);

  // Tab 7a: Changes (ECR) — independent state & retry
  useEffect(() => {
    if (activeTab !== 'changes' || !product) return;
    let cancelled = false;
    setEcrState({ status: 'loading', error: null });
    api
      .listPlmEcrs()
      .then((ecrRes) => {
        if (cancelled) return;
        const matchedEcrs = (ecrRes.items ?? []).filter((e) =>
          matchesProductScope(
            [
              e.title,
              ...e.targetMaterials,
              ...e.affectedProducts.flatMap((a) => [a.material, a.name, a.sourceSap]),
            ],
            scopeTokens,
          ),
        );
        setEcrs(matchedEcrs);
        setEcrState({ status: 'ready', error: null });
      })
      .catch((err) => {
        if (cancelled) return;
        setEcrs([]);
        setEcrState(classifySourceError(err, '工程变更申请（ECR）加载失败'));
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, product, scopeTokens, ecrRetryNonce, api]);

  // Tab 7b: Changes (ECN) — independent state & retry
  useEffect(() => {
    if (activeTab !== 'changes' || !product) return;
    let cancelled = false;
    setEcnState({ status: 'loading', error: null });
    api
      .listPlmEcns()
      .then((ecnRes) => {
        if (cancelled) return;
        const matchedEcns = (ecnRes.items ?? []).filter((e) =>
          matchesProductScope(
            [
              e.title,
              e.feishuProjId,
              ...e.impact,
              ...e.changes.map((c) => c.sap),
            ],
            scopeTokens,
          ),
        );
        setEcns(matchedEcns);
        setEcnState({ status: 'ready', error: null });
      })
      .catch((err) => {
        if (cancelled) return;
        setEcns([]);
        setEcnState(classifySourceError(err, '工程变更单（ECN）加载失败'));
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, product, scopeTokens, ecnRetryNonce, api]);

  // Tab 8a: PLM Quality Issues — independent state & retry
  useEffect(() => {
    if (activeTab !== 'quality' || !product) return;
    let cancelled = false;
    setQualityIssuesState({ status: 'loading', error: null });
    api
      .listPlmQualityIssues(
        product.primary_sap_code ? { material: product.primary_sap_code } : {},
      )
      .then((qRes) => {
        if (cancelled) return;
        const scopedQuality = (qRes.items ?? []).filter((q) =>
          matchesProductScope([q.material, q.projectWorkItemId, q.title], scopeTokens),
        );
        setQualityIssues(scopedQuality);
        setQualityIssuesState({ status: 'ready', error: null });
      })
      .catch((err) => {
        if (cancelled) return;
        setQualityIssues([]);
        setQualityIssuesState(classifySourceError(err, 'PLM 质量问题加载失败'));
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, product, scopeTokens, qualityIssuesRetryNonce, api]);

  // Tab 8b: Compliance Certs — independent state & retry
  useEffect(() => {
    if (activeTab !== 'quality' || !product) return;
    let cancelled = false;
    setCertsState({ status: 'loading', error: null });
    api
      .listPlmCerts(product.primary_sap_code ? { material: product.primary_sap_code } : {})
      .then((cRes) => {
        if (cancelled) return;
        const scopedCerts = (cRes.items ?? []).filter((c) =>
          matchesProductScope([c.material, c.productName], scopeTokens),
        );
        setCerts(scopedCerts);
        setCertsState({ status: 'ready', error: null });
      })
      .catch((err) => {
        if (cancelled) return;
        setCerts([]);
        setCertsState(classifySourceError(err, '合规认证与防爆证书加载失败'));
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, product, scopeTokens, certsRetryNonce, api]);

  // Tab 8c: Linked Project Defects — independent state & retry
  useEffect(() => {
    if (activeTab !== 'quality' || !product) return;
    const linkedIds = Array.from(new Set(projectLinks.map((l) => l.project_work_item_id)));
    if (linkedIds.length === 0) {
      setProjectIssues([]);
      setProjectIssuesState({ status: 'ready', error: null });
      return;
    }
    let cancelled = false;
    setProjectIssuesState({ status: 'loading', error: null });
    Promise.allSettled(linkedIds.map((wid) => api.listIpdIssues({ projectId: wid }))).then(
      (settled) => {
        if (cancelled) return;
        const dedupIssues = new Map<string, IpdIssueRecord>();
        let forbiddenErr: unknown = null;
        let otherErr: unknown = null;
        for (const res of settled) {
          if (res.status === 'fulfilled') {
            for (const item of res.value.items ?? []) {
              dedupIssues.set(String(item.id), item);
            }
          } else if (isForbiddenProductHubError(res.reason)) {
            forbiddenErr ??= res.reason;
          } else {
            otherErr ??= res.reason;
          }
        }
        setProjectIssues(Array.from(dedupIssues.values()));
        if (otherErr) {
          setProjectIssuesState(classifySourceError(otherErr, '关联项目缺陷/客诉加载失败'));
        } else if (forbiddenErr) {
          setProjectIssuesState(classifySourceError(forbiddenErr, '当前角色无权查看关联项目缺陷/客诉'));
        } else {
          setProjectIssuesState({ status: 'ready', error: null });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [activeTab, product, projectLinks, projectIssuesRetryNonce, api]);

  // Tab 9: Growth summary (includeFinancials strictly follows canViewBusinessFinancials)
  useEffect(() => {
    if (activeTab !== 'growth' || !product) return;
    let cancelled = false;
    setGrowthLoading(true);
    api
      .getGrowthSummary({ includeFinancials: canViewBusinessFinancials })
      .then((res) => {
        if (!cancelled) setGrowthSummary(res);
      })
      .catch(() => {
        if (!cancelled) setGrowthSummary(null);
      })
      .finally(() => {
        if (!cancelled) setGrowthLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, product, canViewBusinessFinancials, api]);

  const visibleOverviewDataGaps = useMemo(() => {
    if (canViewBusinessFinancials) return dataGaps;
    return dataGaps.filter((g) => !g.is_financial);
  }, [dataGaps, canViewBusinessFinancials]);

  const onSaleVersionCount = versions.filter((v) => v.version_track === 'on_sale').length;
  const inDevVersionCount = versions.filter(
    (v) => v.version_track === 'in_dev' || v.version_track === 'pilot',
  ).length;

  if (loading) {
    return (
      <section className="rd-ph-detail" data-product-detail-page="loading">
        <header className="rd-ph-topbar">
          <div className="rd-ph-topbar-left">
            <button type="button" className="rd-ph-back-btn" onClick={onBack}>
              <ChevronLeft size={14} aria-hidden="true" />
              <span>产品</span>
            </button>
          </div>
        </header>
        <div className="rd-ph-tab-body">
          <WorkbenchLoading message="正在加载产品全景档案…" />
        </div>
      </section>
    );
  }

  if (error || !product) {
    return (
      <section className="rd-ph-detail" data-product-detail-page="error">
        <header className="rd-ph-topbar">
          <div className="rd-ph-topbar-left">
            <button type="button" className="rd-ph-back-btn" onClick={onBack}>
              <ChevronLeft size={14} aria-hidden="true" />
              <span>产品</span>
            </button>
          </div>
        </header>
        <div className="rd-ph-tab-body">
          <WorkbenchError
            message={error ?? `未找到标识为 ${productId} 的产品档案`}
            retryLabel="重试"
            onRetry={() => void loadDetail()}
          />
        </div>
      </section>
    );
  }

  const kindMeta = LIFECYCLE_KIND_LABELS[product.lifecycle_kind];
  const stageMeta = LIFECYCLE_STAGE_LABELS[product.lifecycle_stage];
  const navProductKey = product.id !== null ? String(product.id) : product.product_code;
  const canonicalLine = resolveClientCanonicalLineCode(
    product.planning_line_code,
    product.family_code,
    product.parent_line_name,
  );
  const canonicalLineDisplay = canonicalLine
    ? formatCanonicalLineLabel(canonicalLine, product.parent_line_name)
    : product.parent_line_name || product.planning_line_code || '未归属';
  const maturityRaw = (product.maturity_code ?? '').trim().toUpperCase();
  const maturityCode =
    maturityRaw === 'M1' || maturityRaw === 'M2' || maturityRaw === 'M3' || maturityRaw === 'M4'
      ? (maturityRaw as ProductMaturityCode)
      : null;
  const productTags = Array.isArray(product.tags_json)
    ? product.tags_json
    : Array.isArray(product.tags)
      ? product.tags
      : [];

  const activeGroup = resolveProductDetailTabGroup(activeTab);

  const renderGroupSubnav = (group: ProductDetailTabGroupMeta) =>
    group.tabs.length > 1 ? (
      <nav
        className="rd-ph-subnav"
        aria-label={`${group.label}子视图`}
        data-product-subnav={group.key}
      >
        {group.tabs.map((tabKey) => {
          const meta = PRODUCT_DETAIL_TABS.find((t) => t.key === tabKey);
          const selected = activeTab === tabKey;
          return (
            <button
              key={tabKey}
              type="button"
              className="rd-ph-subnav-btn"
              aria-current={selected ? 'page' : undefined}
              data-active={selected ? 'true' : 'false'}
              data-product-subtab={tabKey}
              data-product-tab={tabKey}
              onClick={() => setActiveTab(tabKey)}
            >
              <span>{meta?.label ?? tabKey}</span>
              {tabKey === 'business-case' && !canViewBusinessFinancials && (
                <Lock size={12} aria-hidden="true" />
              )}
            </button>
          );
        })}
      </nav>
    ) : null;

  const activeGroupPanelBody = (
    <div
      className="rd-ph-tab-body"
      data-active-product-tab={activeTab}
      data-active-product-group={activeGroup.key}
    >
      {renderGroupSubnav(activeGroup)}
        {/* 1. Overview */}
        {activeTab === 'overview' && (
          <>
            <div className="rd-ph-kpi-grid">
              <div className="rd-ph-kpi-card">
                <span className="rd-ph-kpi-label">在售版本数</span>
                <span className="rd-ph-kpi-value">{onSaleVersionCount}</span>
              </div>
              <div className="rd-ph-kpi-card">
                <span className="rd-ph-kpi-label">在研 / 试产版本</span>
                <span className="rd-ph-kpi-value">{inDevVersionCount}</span>
              </div>
              <div className="rd-ph-kpi-card">
                <span className="rd-ph-kpi-label">显式绑定项目数</span>
                <span className="rd-ph-kpi-value">{projectLinks.length}</span>
              </div>
              <div className="rd-ph-kpi-card">
                <span className="rd-ph-kpi-label">退市 / EOL 状态</span>
                <span className="rd-ph-kpi-value" style={{ fontSize: 15 }}>
                  {product.eol_date ? product.eol_date : stageMeta.label}
                </span>
              </div>
            </div>

            {/* Controlled Product Image Hero (210px object-fit: contain) + Governance Card */}
            <div className="rd-ph-hero-grid">
              <div className="rd-ph-card" data-product-hero-card="true">
                <div className="rd-ph-card-head">
                  <h3 className="rd-ph-card-title">受控产品主图与图库</h3>
                  {activeImage?.is_primary && <StatusPill tone="ok">主图</StatusPill>}
                </div>

                <ProductThumbImage
                  api={api}
                  imageId={heroImageId}
                  productCode={product.product_code}
                  hasImage={heroHasImage}
                  size="detail"
                  alt={activeImage?.alt_text || product.display_name}
                  cacheBustKey={imageCacheBust}
                />

                {productImages.length > 0 && (
                  <div className="rd-ph-gallery-strip" data-product-gallery-strip="true">
                    {productImages.map((img) => {
                      const isSelected = activeImage?.id === img.id;
                      return (
                        <button
                          key={img.id}
                          type="button"
                          className="rd-ph-gallery-thumb"
                          data-selected={isSelected ? 'true' : 'false'}
                          data-gallery-image-id={img.id}
                          aria-label={img.is_primary ? '查看主图' : `查看图库图片 ${img.id}`}
                          onClick={() => setSelectedImageId(img.id)}
                        >
                          <ProductThumbImage
                            api={api}
                            imageId={img.id}
                            hasImage
                            size="thumb"
                            alt={img.alt_text || product.display_name}
                            cacheBustKey={imageCacheBust}
                          />
                        </button>
                      );
                    })}
                  </div>
                )}

                {imageError && (
                  <div className="rd-ph-error-box" role="alert" data-product-image-error="true">
                    {imageError}
                  </div>
                )}

                {canWrite && (
                  <div className="rd-ph-image-controls">
                    <input
                      ref={fileInputRef}
                      type="file"
                      className="rd-ph-sr-only"
                      data-product-image-input="true"
                      aria-label="选择受控产品图片"
                      accept="image/png,image/jpeg,image/webp,image/avif,.png,.jpg,.jpeg,.webp,.avif"
                      onChange={(e) => void handleImageFileChange(e)}
                    />
                    <div className="rd-ph-meta-chips">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={imageBusy}
                        data-upload-product-image="true"
                        onClick={() => triggerUploadPicker(true)}
                      >
                        <Upload size={13} aria-hidden="true" />
                        <span>{imageBusy ? '上传中…' : '上传/替换主图'}</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={imageBusy}
                        data-upload-gallery-image="true"
                        onClick={() => triggerUploadPicker(false)}
                      >
                        <span>添加图库</span>
                      </Button>
                    </div>
                    {activeImage && (
                      <div className="rd-ph-meta-chips">
                        {!activeImage.is_primary && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={imageBusy}
                            data-set-primary-image={activeImage.id}
                            onClick={() => void handleSetPrimaryImage(activeImage)}
                          >
                            <Star size={12} aria-hidden="true" />
                            <span>设为主图</span>
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={imageBusy}
                          data-delete-product-image={activeImage.id}
                          onClick={() => void handleDeleteImage(activeImage)}
                        >
                          <Trash2 size={12} aria-hidden="true" />
                          <span>删除</span>
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                <div className="rd-ph-card-sub">
                  仅允许受控上传 PNG / JPEG / WebP / AVIF（单张 ≤ 5 MiB），经鉴权代理访问，禁止外链与 SVG。
                </div>
              </div>

              <div className="rd-ph-card">
                <h3 className="rd-ph-card-title">
                  <ShieldCheck size={15} aria-hidden="true" />
                  <span>权威身份锚点与治理信息</span>
                </h3>
                <div className="rd-ph-kv-list">
                  <div className="rd-ph-kv-item">
                    <span className="rd-ph-kv-label">产品编码</span>
                    <span className="rd-ph-kv-val rd-ph-code-mono">{product.product_code}</span>
                  </div>
                  <div className="rd-ph-kv-item">
                    <span className="rd-ph-kv-label">权威产品线</span>
                    <span className="rd-ph-kv-val">{canonicalLineDisplay}</span>
                  </div>
                  <div className="rd-ph-kv-item">
                    <span className="rd-ph-kv-label">主档类型</span>
                    <span className="rd-ph-kv-val">{kindMeta.label}</span>
                  </div>
                  <div className="rd-ph-kv-item">
                    <span className="rd-ph-kv-label">成熟度</span>
                    <span className="rd-ph-kv-val">
                      {maturityCode ? PRODUCT_MATURITY_LABELS[maturityCode].label : '未评定'}
                    </span>
                  </div>
                  <div className="rd-ph-kv-item">
                    <span className="rd-ph-kv-label">规划产品 ID</span>
                    <span className="rd-ph-kv-val">{product.planning_product_id ?? '未绑定'}</span>
                  </div>
                  <div className="rd-ph-kv-item">
                    <span className="rd-ph-kv-label">本体实体 ID</span>
                    <span className="rd-ph-kv-val">{product.ontology_entity_id ?? '未绑定'}</span>
                  </div>
                  <div className="rd-ph-kv-item">
                    <span className="rd-ph-kv-label">主 SAP 料号</span>
                    <span className="rd-ph-kv-val">{product.primary_sap_code ?? '未绑定'}</span>
                  </div>
                  <div className="rd-ph-kv-item">
                    <span className="rd-ph-kv-label">质量健康标识</span>
                    <span className="rd-ph-kv-val">
                      {product.quality_health_override ?? '未接入 / 待核实'}
                    </span>
                  </div>
                </div>
                {productTags.length > 0 && (
                  <div className="rd-ph-meta-chips">
                    {productTags.map((tag) => (
                      <span key={tag} className="rd-ph-tag-chip">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
                {product.note && <div className="rd-ph-card-sub">{product.note}</div>}
              </div>
            </div>

            <div className="rd-ph-card">
              <div className="rd-ph-card-head">
                <h3 className="rd-ph-card-title">显式关联项目摘要</h3>
                <Button size="sm" variant="ghost" onClick={() => setActiveTab('projects')}>
                  管理绑定
                </Button>
              </div>
              {projectLinks.length === 0 ? (
                <div className="rd-ph-callout" data-tone="warn">
                  <StatusPill tone="warn">未绑定项目</StatusPill>
                  <span className="rd-ph-card-sub">
                    当前产品未关联研发项目，不会按名称猜测自动匹配。
                  </span>
                </div>
              ) : (
                <div className="rd-ph-meta-chips">
                  {projectLinks.map((link) => {
                    const matched = linkedProjects.find(
                      (p) => p.work_item_id === link.project_work_item_id,
                    );
                    return (
                      <Button
                        key={link.id}
                        size="sm"
                        variant="outline"
                        onClick={() => onOpenProject?.(link.project_work_item_id)}
                      >
                        {formatProjectDisplayName(link.project_work_item_id, matched?.name)}
                        <ExternalLink size={12} aria-hidden="true" />
                      </Button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rd-ph-card" data-overview-data-gaps="true">
              <div className="rd-ph-card-head">
                <div>
                  <h3 className="rd-ph-card-title">指标接入与数据缺口状态</h3>
                  <div className="rd-ph-card-sub">
                    {canViewBusinessFinancials
                      ? '包含经营与研发全口径接入状态；未接入指标显式标记「未接入」，不展示 mock 数值'
                      : '当前为工程角色视图，财务类指标项已自动隐藏隔离'}
                  </div>
                </div>
              </div>
              {visibleOverviewDataGaps.length === 0 ? (
                <WorkbenchEmpty message="暂无数据缺口登记项" />
              ) : (
                <Table aria-label="产品指标接入状态">
                  <thead>
                    <tr>
                      <th>指标项</th>
                      <th>来源系统</th>
                      <th>接入状态</th>
                      <th>缺口说明</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleOverviewDataGaps.map((gap) => {
                      const st = DATA_GAP_STATUS_LABELS[gap.status] ?? {
                        label: gap.status,
                        tone: 'neutral' as const,
                      };
                      return (
                        <tr key={gap.metric_key}>
                          <td>
                            <strong>{gap.metric_label}</strong>
                          </td>
                          <td>{gap.sourceSystem || '—'}</td>
                          <td>
                            <StatusPill tone={st.tone}>{st.label}</StatusPill>
                          </td>
                          <td>{gap.gapDescription || '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </Table>
              )}
            </div>
          </>
        )}

        {/* 2. Business Case (STRICT Financial RBAC Isolation) */}
        {activeTab === 'business-case' &&
          (!canViewBusinessFinancials ? (
            <div className="rd-ph-lock-banner" data-financial-locked="true" role="status">
              <h3 className="rd-ph-lock-title">
                <Lock size={16} aria-hidden="true" />
                <span>仅经营/规划/管理角色可见</span>
              </h3>
              <p className="rd-ph-lock-desc">
                商业论证（Charter P&amp;L / NPV / IRR）与上市 90 天财务实绩属于受控商业经营数据。当前账号无经营与商业财务访问权限，系统已阻断相关财务接口请求。
              </p>
            </div>
          ) : bcLoading ? (
            <WorkbenchLoading message="正在加载产品商业论证与 90 天复盘摘要…" />
          ) : (
            <>
              <div className="rd-ph-card" data-product-business-cases="true">
                <div className="rd-ph-card-head">
                  <h3 className="rd-ph-card-title">关联商业论证（Charter P&amp;L / NPV / IRR）</h3>
                  <StatusPill tone="info">共 {businessCases.length} 份方案</StatusPill>
                </div>
                {businessCases.length === 0 ? (
                  <WorkbenchEmpty message="当前产品尚未关联商业论证方案" />
                ) : (
                  <Table aria-label="产品关联商业论证">
                    <thead>
                      <tr>
                        <th>方案标题</th>
                        <th>所属项目</th>
                        <th>情景</th>
                        <th>研发投入</th>
                        <th>NPV</th>
                        <th>IRR</th>
                        <th>毛利率</th>
                        <th>状态</th>
                      </tr>
                    </thead>
                    <tbody>
                      {businessCases.map((bc) => {
                        const st = BC_STATUS_ZH[bc.status] ?? {
                          label: bc.status,
                          tone: 'neutral' as const,
                        };
                        return (
                          <tr key={bc.id}>
                            <td>
                              <strong>{bc.title}</strong>
                            </td>
                            <td className="rd-col-nowrap">{formatProjectDisplayName(bc.project_code)}</td>
                            <td>
                              <StatusPill tone="info">{SCENARIO_ZH[bc.scenario] ?? bc.scenario}</StatusPill>
                            </td>
                            <td>{formatMoneyKOrGap(bc.rd_capex_k + bc.rd_opex_k) ?? '未接入'}</td>
                            <td>{formatMoneyKOrGap(bc.npv_k) ?? '未接入'}</td>
                            <td>{formatPctOrGap(bc.irr_pct) ?? '未收回'}</td>
                            <td>{formatPctOrGap(bc.gross_margin_pct) ?? '未接入'}</td>
                            <td>
                              <StatusPill tone={st.tone}>{st.label}</StatusPill>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </Table>
                )}
              </div>

              <div className="rd-ph-card" data-product-plr-90d="true">
                <div className="rd-ph-card-head">
                  <h3 className="rd-ph-card-title">上市 90 天实绩复盘摘要</h3>
                  <StatusPill tone="neutral">严格区分实绩与未接入缺口</StatusPill>
                </div>
                {plrReviews.length === 0 ? (
                  <div className="rd-ph-callout">
                    <StatusPill tone="neutral">未接入</StatusPill>
                    <span className="rd-ph-card-sub">
                      当前产品尚无上市 90 天复盘实绩记录，未接入实绩绝不折算为 0 或填充 mock 数据。
                    </span>
                  </div>
                ) : (
                  <Table aria-label="上市90天复盘摘要">
                    <thead>
                      <tr>
                        <th>复盘窗口</th>
                        <th>实际净营收</th>
                        <th>实际毛利率</th>
                        <th>实际出货量</th>
                        <th>数据完整度</th>
                      </tr>
                    </thead>
                    <tbody>
                      {plrReviews.map((plr) => {
                        const revText = formatMoneyKOrGap(plr.actual_net_revenue_k);
                        const marginText = formatPctOrGap(plr.actual_gross_margin_pct);
                        const compMeta =
                          PLR_COMPLETENESS_ZH[plr.data_completeness_status ?? 'unconnected'] ??
                          PLR_COMPLETENESS_ZH.unconnected;
                        return (
                          <tr key={plr.id}>
                            <td>{PLR_WINDOW_ZH[plr.review_window] ?? plr.review_window}</td>
                            <td>
                              {revText ?? <StatusPill tone="neutral">未接入</StatusPill>}
                            </td>
                            <td>
                              {marginText ?? <StatusPill tone="neutral">未接入</StatusPill>}
                            </td>
                            <td>
                              {plr.actual_units !== null && plr.actual_units !== undefined ? (
                                `${plr.actual_units} 台`
                              ) : (
                                <StatusPill tone="neutral">未接入</StatusPill>
                              )}
                            </td>
                            <td>
                              <StatusPill tone={compMeta.tone}>{compMeta.label}</StatusPill>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </Table>
                )}
              </div>
            </>
          ))}

        {/* 3. Requirements */}
        {activeTab === 'requirements' && (
          <div className="rd-ph-card" data-product-requirements="true">
            <div className="rd-ph-card-head">
              <div>
                <h3 className="rd-ph-card-title">产品关联需求汇总</h3>
                <div className="rd-ph-card-sub">
                  汇总自显式绑定研发项目（{projectLinks.length} 个）及产品改进需求
                </div>
              </div>
              {reqState.status === 'loading' || reqState.status === 'idle' ? (
                <StatusPill tone="neutral">加载中…</StatusPill>
              ) : reqState.status === 'forbidden' ? (
                <StatusPill tone="warn">
                  {requirements.length > 0
                    ? `部分无权查看（已加载 ${requirements.length} 条）`
                    : '无权查看'}
                </StatusPill>
              ) : reqState.status === 'error' ? (
                <StatusPill tone="danger">
                  {requirements.length > 0
                    ? `未核实 · 加载失败（已加载 ${requirements.length} 条）`
                    : '未核实 · 加载失败'}
                </StatusPill>
              ) : (
                <StatusPill tone="info">共 {requirements.length} 条需求</StatusPill>
              )}
            </div>
            {reqState.status === 'loading' ? (
              <WorkbenchLoading message="正在汇总产品及关联项目需求…" />
            ) : (
              <>
                {reqState.status === 'forbidden' && (
                  <div className="rd-ph-callout" role="status" data-source-state="requirements:forbidden">
                    <StatusPill tone="warn">无权查看</StatusPill>
                    <span className="rd-ph-card-sub">
                      {reqState.error || '当前角色无权查看产品关联需求'}
                    </span>
                  </div>
                )}
                {reqState.status === 'error' && (
                  <div className="rd-ph-callout" role="alert" data-source-state="requirements:error">
                    <StatusPill tone="danger">未核实 · 加载失败</StatusPill>
                    <span className="rd-ph-card-sub">
                      {reqState.error || '产品关联需求加载失败'}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      data-retry-source="requirements"
                      onClick={() => setReqRetryNonce((n) => n + 1)}
                    >
                      重试
                    </Button>
                  </div>
                )}
                {requirements.length > 0 ? (
                  <Table aria-label="产品需求列表">
                    <thead>
                      <tr>
                        <th>需求标题</th>
                        <th>来源项目</th>
                        <th>优先级</th>
                        <th>状态</th>
                        <th>负责人</th>
                      </tr>
                    </thead>
                    <tbody>
                      {requirements.map((req) => {
                        const reqProjectId = req.projectId;
                        const linkedProj = reqProjectId
                          ? linkedProjects.find((p) => p.work_item_id === reqProjectId)
                          : undefined;
                        const projLabel = reqProjectId
                          ? formatProjectDisplayName(reqProjectId, linkedProj?.name)
                          : '产品直接需求';
                        return (
                          <tr key={req.id}>
                            <td>
                              <strong>{req.title}</strong>
                              {req.reqCode && !isInternalSyncCode(req.reqCode) && (
                                <div className="rd-ph-code-mono">{req.reqCode}</div>
                              )}
                            </td>
                            <td>
                              {reqProjectId && onOpenProject ? (
                                <button
                                  type="button"
                                  className="rd-ph-row-link"
                                  onClick={() => onOpenProject(reqProjectId)}
                                >
                                  {projLabel}
                                </button>
                              ) : (
                                <span>{projLabel}</span>
                              )}
                            </td>
                            <td>
                              <StatusPill tone={req.priority === 'P0' ? 'danger' : 'info'}>
                                {req.priority}
                              </StatusPill>
                            </td>
                            <td>
                              {(() => {
                                const reqSt = resolveStatusMeta(REQ_STATUS_ZH, req.status);
                                return <StatusPill tone={reqSt.tone}>{reqSt.label}</StatusPill>;
                              })()}
                            </td>
                            <td>{req.ownerName || '待分配'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </Table>
                ) : reqState.status === 'ready' ? (
                  <WorkbenchEmpty message="当前产品及显式绑定项目下暂无需求记录" />
                ) : null}
              </>
            )}
          </div>
        )}

        {/* 4. Projects (Explicit N:M Governance) */}
        {activeTab === 'projects' && (
          <ProductProjectLinksSection
            productId={product.id}
            productName={product.display_name}
            versions={versions}
            projectLinks={projectLinks}
            linkedProjects={linkedProjects}
            unlinkedProjects={unlinkedProjects}
            api={api}
            canWrite={canWrite}
            onRefresh={invalidateAndReload}
            onOpenProject={onOpenProject}
            onToast={onToast}
          />
        )}

        {/* 5. Versions */}
        {activeTab === 'versions' && (
          <ProductVersionsLedger
            productId={product.id}
            versions={versions}
            api={api}
            canWrite={canWrite}
            onRefresh={invalidateAndReload}
            onInspectVersionBom={(ver) => {
              setSelectedVersionId(String(ver.id));
              setActiveTab('bom');
            }}
            onToast={onToast}
          />
        )}

        {/* 6. BOM + Linked Drawings + Ex-Proof Guard */}
        {activeTab === 'bom' && (
          <div className="rd-ph-card" data-product-bom-tab="true">
            <div className="rd-ph-card-head">
              <div>
                <h3 className="rd-ph-card-title">
                  <Layers size={15} aria-hidden="true" />
                  <span>产品版本 BOM 与关联受控图档（只读）</span>
                </h3>
                <div className="rd-ph-card-sub">
                  按产品版本切换查看 BOM 结构、基线冻结号、电子仓图档签审状态与防爆禁替锁
                </div>
              </div>
              <div className="rd-ph-page-actions">
                {versions.length > 0 && (
                  <RdSelect
                    aria-label="选择产品版本"
                    value={selectedVersionId}
                    onValueChange={(next) => setSelectedVersionId(next)}
                    options={versions.map((v) => ({
                      value: String(v.id),
                      label: `${v.version_code} (${VERSION_TRACK_LABELS[v.version_track]?.label ?? v.version_track})`,
                    }))}
                  />
                )}
                {onNavigatePlmBom && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      onNavigatePlmBom({
                        bomKey: selectedVersion?.bom_key ?? null,
                        material: product.primary_sap_code ?? product.product_code,
                        plant: selectedVersion?.bom_plant ?? null,
                      })
                    }
                  >
                    <span>在 PLM 中打开完整 BOM</span>
                    <ExternalLink size={13} aria-hidden="true" />
                  </Button>
                )}
              </div>
            </div>

            <div className="rd-ph-kv-list">
              <div className="rd-ph-kv-item">
                <span className="rd-ph-kv-label">当前版本</span>
                <span className="rd-ph-kv-val">
                  {selectedVersion ? selectedVersion.version_code : '主料号默认视图'}
                </span>
              </div>
              <div className="rd-ph-kv-item">
                <span className="rd-ph-kv-label">BOM Key</span>
                <span className="rd-ph-kv-val rd-ph-code-mono">
                  {selectedVersion?.bom_key ?? bomData?.bom?.bomKey ?? '未关联'}
                </span>
              </div>
              <div className="rd-ph-kv-item">
                <span className="rd-ph-kv-label">冻结基线号</span>
                <span className="rd-ph-kv-val rd-ph-code-mono">
                  {selectedVersion?.frozen_baseline_no ?? '未冻结'}
                </span>
              </div>
              <div className="rd-ph-kv-item">
                <span className="rd-ph-kv-label">工厂</span>
                <span className="rd-ph-kv-val">
                  {selectedVersion?.bom_plant ?? bomData?.bom?.plant ?? '—'}
                </span>
              </div>
            </div>

            {bomLoading ? (
              <WorkbenchLoading message="正在加载 BOM 结构与批量关联图档…" />
            ) : bomError ? (
              <div className="rd-ph-callout" role="status">
                <span>{bomError}</span>
              </div>
            ) : !bomData || bomData.rows.length === 0 ? (
              <WorkbenchEmpty message="该版本暂无已同步 BOM 明细行" />
            ) : (
              <>
                {bomLinkedDocsState.status === 'forbidden' && (
                  <div className="rd-ph-callout" role="status" data-source-state="bom-linked-docs:forbidden">
                    <StatusPill tone="warn">无权查看</StatusPill>
                    <span className="rd-ph-card-sub">
                      {bomLinkedDocsState.error || '当前角色无权查看关联受控图档与防爆锁状态'}
                    </span>
                  </div>
                )}
                {bomLinkedDocsState.status === 'error' && (
                  <div className="rd-ph-callout" role="alert" data-source-state="bom-linked-docs:error">
                    <StatusPill tone="danger">未核实 · 加载失败</StatusPill>
                    <span className="rd-ph-card-sub">
                      {bomLinkedDocsState.error || '关联受控图档与防爆锁状态加载失败'}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      data-retry-source="bom-linked-docs"
                      onClick={() => setBomLinkedDocsRetryNonce((n) => n + 1)}
                    >
                      重试
                    </Button>
                  </div>
                )}
                <div className="rd-ph-fusion-wrap">
                  <Table className="rd-ph-fusion-table" aria-label="产品版本 BOM 结构与图档">
                    <thead>
                      <tr>
                        <th>物料号</th>
                        <th>物料名称</th>
                        <th>用量</th>
                        <th>关联受控图档</th>
                        <th>防爆锁状态</th>
                      </tr>
                    </thead>
                    <tbody>
                      {precomputedBomRows.map((item) => {
                        const hasConfirmedDocEntry =
                          bomLinkedDocsState.status === 'ready' &&
                          Object.prototype.hasOwnProperty.call(bomLinkedDocs, item.row.sap);
                        return (
                          <ProductBomRow
                            key={item.rowKey}
                            item={item}
                            linkedDocsStatus={bomLinkedDocsState.status}
                            hasConfirmedDocEntry={hasConfirmedDocEntry}
                            docInfo={hasConfirmedDocEntry ? bomLinkedDocs[item.row.sap] : undefined}
                            onJumpBom={handleJumpBomRow}
                          />
                        );
                      })}
                    </tbody>
                  </Table>
                </div>
              </>
            )}
          </div>
        )}

        {/* 7. Changes (ECR / ECN) */}
        {activeTab === 'changes' && (
          <div className="rd-ph-grid-2" data-product-changes-tab="true">
            <div className="rd-ph-card">
              <div className="rd-ph-card-head">
                <h3 className="rd-ph-card-title">工程变更申请（ECR）</h3>
                {ecrState.status === 'loading' || ecrState.status === 'idle' ? (
                  <StatusPill tone="neutral">加载中…</StatusPill>
                ) : ecrState.status === 'forbidden' ? (
                  <StatusPill tone="warn">无权查看</StatusPill>
                ) : ecrState.status === 'error' ? (
                  <StatusPill tone="danger">未核实 · 加载失败</StatusPill>
                ) : (
                  <StatusPill tone="info">{ecrs.length} 条</StatusPill>
                )}
              </div>
              {ecrState.status === 'loading' ? (
                <WorkbenchLoading message="正在加载产品相关 ECR…" />
              ) : ecrState.status === 'forbidden' ? (
                <div className="rd-ph-callout" role="status" data-source-state="plm-ecrs:forbidden">
                  <StatusPill tone="warn">无权查看</StatusPill>
                  <span className="rd-ph-card-sub">
                    {ecrState.error || '当前角色无权查看工程变更申请（ECR）'}
                  </span>
                </div>
              ) : ecrState.status === 'error' ? (
                <div className="rd-ph-callout" role="alert" data-source-state="plm-ecrs:error">
                  <StatusPill tone="danger">未核实 · 加载失败</StatusPill>
                  <span className="rd-ph-card-sub">
                    {ecrState.error || '工程变更申请（ECR）加载失败'}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    data-retry-source="plm-ecrs"
                    onClick={() => setEcrRetryNonce((n) => n + 1)}
                  >
                    重试
                  </Button>
                </div>
              ) : ecrs.length === 0 ? (
                <WorkbenchEmpty message="当前产品暂无关联 ECR 记录" />
              ) : (
                <Table aria-label="产品 ECR 列表">
                  <thead>
                    <tr>
                      <th>ECR 编号</th>
                      <th>变更标题</th>
                      <th>原因类型</th>
                      <th>安规影响</th>
                      <th>状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ecrs.map((e) => {
                      const ecrSt = resolveStatusMeta(CHANGE_STATUS_ZH, e.status, 'info');
                      const jumpEcr = () =>
                        navigateToPath(`/plm/plm/changes?tab=ecr&q=${encodeURIComponent(e.ecrNo)}`);
                      return (
                        <tr
                          key={e.ecrNo}
                          style={{ cursor: 'pointer' }}
                          onClick={jumpEcr}
                        >
                          <td className="rd-col-nowrap">
                            <button
                              type="button"
                              className="rd-ph-row-link rd-ph-code-mono"
                              data-jump-ecr={e.ecrNo}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                jumpEcr();
                              }}
                            >
                              <span>{e.ecrNo}</span>
                              <ExternalLink size={11} aria-hidden="true" />
                            </button>
                          </td>
                          <td>
                            <strong>{e.title}</strong>
                          </td>
                          <td>{e.reasonType}</td>
                          <td>
                            {e.safetyImpactFlag ? (
                              <StatusPill tone="danger">涉防爆/安规</StatusPill>
                            ) : (
                              <StatusPill tone="neutral">常规</StatusPill>
                            )}
                          </td>
                          <td>
                            <StatusPill tone={ecrSt.tone}>{ecrSt.label}</StatusPill>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </Table>
              )}
            </div>

            <div className="rd-ph-card">
              <div className="rd-ph-card-head">
                <h3 className="rd-ph-card-title">工程变更单（ECN）</h3>
                {ecnState.status === 'loading' || ecnState.status === 'idle' ? (
                  <StatusPill tone="neutral">加载中…</StatusPill>
                ) : ecnState.status === 'forbidden' ? (
                  <StatusPill tone="warn">无权查看</StatusPill>
                ) : ecnState.status === 'error' ? (
                  <StatusPill tone="danger">未核实 · 加载失败</StatusPill>
                ) : (
                  <StatusPill tone="info">{ecns.length} 条</StatusPill>
                )}
              </div>
              {ecnState.status === 'loading' ? (
                <WorkbenchLoading message="正在加载产品相关 ECN…" />
              ) : ecnState.status === 'forbidden' ? (
                <div className="rd-ph-callout" role="status" data-source-state="plm-ecns:forbidden">
                  <StatusPill tone="warn">无权查看</StatusPill>
                  <span className="rd-ph-card-sub">
                    {ecnState.error || '当前角色无权查看工程变更单（ECN）'}
                  </span>
                </div>
              ) : ecnState.status === 'error' ? (
                <div className="rd-ph-callout" role="alert" data-source-state="plm-ecns:error">
                  <StatusPill tone="danger">未核实 · 加载失败</StatusPill>
                  <span className="rd-ph-card-sub">
                    {ecnState.error || '工程变更单（ECN）加载失败'}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    data-retry-source="plm-ecns"
                    onClick={() => setEcnRetryNonce((n) => n + 1)}
                  >
                    重试
                  </Button>
                </div>
              ) : ecns.length === 0 ? (
                <WorkbenchEmpty message="当前产品暂无关联 ECN 记录" />
              ) : (
                <Table aria-label="产品 ECN 列表">
                  <thead>
                    <tr>
                      <th>ECN 编号</th>
                      <th>变更标题</th>
                      <th>切换方式</th>
                      <th>状态</th>
                      <th>日期</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ecns.map((e) => {
                      const ecnSt = resolveStatusMeta(CHANGE_STATUS_ZH, e.status, 'warn');
                      const jumpEcn = () =>
                        navigateToPath(`/plm/plm/changes?tab=ecn&q=${encodeURIComponent(e.id)}`);
                      return (
                        <tr
                          key={e.id}
                          style={{ cursor: 'pointer' }}
                          onClick={jumpEcn}
                        >
                          <td className="rd-col-nowrap">
                            <button
                              type="button"
                              className="rd-ph-row-link rd-ph-code-mono"
                              data-jump-ecn={e.id}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                jumpEcn();
                              }}
                            >
                              <span>{e.id}</span>
                              <ExternalLink size={11} aria-hidden="true" />
                            </button>
                          </td>
                          <td>
                            <strong>{e.title}</strong>
                          </td>
                          <td>{e.switchMode || '—'}</td>
                          <td>
                            <StatusPill tone={ecnSt.tone}>{ecnSt.label}</StatusPill>
                          </td>
                          <td>{e.date || '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </Table>
              )}
            </div>
          </div>
        )}

        {/* 8. Quality & Compliance & EOL Readiness */}
        {activeTab === 'quality' && (
          <div className="rd-ph" data-product-quality-tab="true">
            <div className="rd-ph-card">
              <div className="rd-ph-card-head">
                <h3 className="rd-ph-card-title">退市 / EOL 就绪检查</h3>
                <StatusPill tone={stageMeta.tone}>{stageMeta.label}</StatusPill>
              </div>
              <div className="rd-ph-kv-list">
                <div className="rd-ph-kv-item">
                  <span className="rd-ph-kv-label">计划 / 实际退市日期</span>
                  <span className="rd-ph-kv-val">{product.eol_date ?? '未计划退市'}</span>
                </div>
                <div className="rd-ph-kv-item">
                  <span className="rd-ph-kv-label">替代产品 ID</span>
                  <span className="rd-ph-kv-val">
                    {product.eol_replacement_product_id !== null
                      ? `#${product.eol_replacement_product_id}`
                      : '未指定'}
                  </span>
                </div>
                <div className="rd-ph-kv-item">
                  <span className="rd-ph-kv-label">未闭环质量问题</span>
                  <span className="rd-ph-kv-val">
                    {qualityIssuesState.status === 'loading' ||
                    qualityIssuesState.status === 'idle' ? (
                      '加载中…'
                    ) : qualityIssuesState.status === 'forbidden' ? (
                      <StatusPill tone="warn">无权查看</StatusPill>
                    ) : qualityIssuesState.status === 'error' ? (
                      <StatusPill tone="danger">未核实 · 加载失败</StatusPill>
                    ) : (
                      `${qualityIssues.filter((i) => i.status !== 'closed').length} 项`
                    )}
                  </span>
                </div>
                <div className="rd-ph-kv-item">
                  <span className="rd-ph-kv-label">关联项目缺陷/客诉</span>
                  <span className="rd-ph-kv-val">
                    {projectIssuesState.status === 'loading' ||
                    projectIssuesState.status === 'idle' ? (
                      '加载中…'
                    ) : projectIssuesState.status === 'forbidden' ? (
                      <StatusPill tone="warn">无权查看</StatusPill>
                    ) : projectIssuesState.status === 'error' ? (
                      <StatusPill tone="danger">未核实 · 加载失败</StatusPill>
                    ) : (
                      `${projectIssues.length} 项`
                    )}
                  </span>
                </div>
              </div>
            </div>

            <div className="rd-ph-grid-2">
              <div className="rd-ph-card">
                <div className="rd-ph-card-head">
                  <h3 className="rd-ph-card-title">产品质量问题与项目缺陷</h3>
                  {qualityIssuesState.status === 'loading' ||
                  qualityIssuesState.status === 'idle' ||
                  projectIssuesState.status === 'loading' ||
                  projectIssuesState.status === 'idle' ? (
                    <StatusPill tone="neutral">加载中…</StatusPill>
                  ) : qualityIssuesState.status === 'ready' &&
                    projectIssuesState.status === 'ready' ? (
                    <StatusPill tone="warn">
                      {qualityIssues.length + projectIssues.length} 项
                    </StatusPill>
                  ) : qualityIssuesState.status === 'forbidden' &&
                    projectIssuesState.status === 'forbidden' ? (
                    <StatusPill tone="warn">无权查看</StatusPill>
                  ) : qualityIssues.length + projectIssues.length > 0 ? (
                    <StatusPill tone="warn">
                      部分未核实（已加载 {qualityIssues.length + projectIssues.length} 项）
                    </StatusPill>
                  ) : qualityIssuesState.status === 'error' ||
                    projectIssuesState.status === 'error' ? (
                    <StatusPill tone="danger">未核实 · 加载失败</StatusPill>
                  ) : (
                    <StatusPill tone="warn">无权查看</StatusPill>
                  )}
                </div>
                {qualityIssuesState.status === 'loading' &&
                projectIssuesState.status === 'loading' ? (
                  <WorkbenchLoading message="正在加载质量问题与关联缺陷…" />
                ) : (
                  <>
                    {qualityIssuesState.status === 'forbidden' && (
                      <div
                        className="rd-ph-callout"
                        role="status"
                        data-source-state="plm-quality-issues:forbidden"
                      >
                        <StatusPill tone="warn">无权查看</StatusPill>
                        <span className="rd-ph-card-sub">
                          PLM 质量问题：{qualityIssuesState.error || '当前角色无权查看'}
                        </span>
                      </div>
                    )}
                    {qualityIssuesState.status === 'error' && (
                      <div
                        className="rd-ph-callout"
                        role="alert"
                        data-source-state="plm-quality-issues:error"
                      >
                        <StatusPill tone="danger">未核实 · 加载失败</StatusPill>
                        <span className="rd-ph-card-sub">
                          PLM 质量问题：{qualityIssuesState.error || '加载失败'}
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          data-retry-source="plm-quality-issues"
                          onClick={() => setQualityIssuesRetryNonce((n) => n + 1)}
                        >
                          重试
                        </Button>
                      </div>
                    )}
                    {projectIssuesState.status === 'forbidden' && (
                      <div
                        className="rd-ph-callout"
                        role="status"
                        data-source-state="project-issues:forbidden"
                      >
                        <StatusPill tone="warn">无权查看</StatusPill>
                        <span className="rd-ph-card-sub">
                          关联项目缺陷/客诉：{projectIssuesState.error || '当前角色无权查看'}
                        </span>
                      </div>
                    )}
                    {projectIssuesState.status === 'error' && (
                      <div
                        className="rd-ph-callout"
                        role="alert"
                        data-source-state="project-issues:error"
                      >
                        <StatusPill tone="danger">未核实 · 加载失败</StatusPill>
                        <span className="rd-ph-card-sub">
                          关联项目缺陷/客诉：{projectIssuesState.error || '加载失败'}
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          data-retry-source="project-issues"
                          onClick={() => setProjectIssuesRetryNonce((n) => n + 1)}
                        >
                          重试
                        </Button>
                      </div>
                    )}
                    {qualityIssues.length > 0 || projectIssues.length > 0 ? (
                      <Table aria-label="产品质量与缺陷列表">
                        <thead>
                          <tr>
                            <th>问题标题</th>
                            <th>来源</th>
                            <th>严重度</th>
                            <th>状态</th>
                          </tr>
                        </thead>
                        <tbody>
                          {qualityIssues.map((q) => {
                            const qSt = resolveStatusMeta(ISSUE_STATUS_ZH, q.status);
                            const jumpQuality = () => {
                              if (q.projectWorkItemId && onOpenProject) {
                                onOpenProject(q.projectWorkItemId);
                              } else {
                                navigateToPath(
                                  `/plm/plm/quality?q=${encodeURIComponent(q.issueNo || q.title)}`,
                                );
                              }
                            };
                            return (
                              <tr
                                key={`q-${q.issueNo}`}
                                style={{ cursor: 'pointer' }}
                                onClick={jumpQuality}
                              >
                                <td>
                                  <button
                                    type="button"
                                    className="rd-ph-row-link"
                                    data-jump-quality-issue={q.issueNo}
                                    onClick={(ev) => {
                                      ev.stopPropagation();
                                      jumpQuality();
                                    }}
                                  >
                                    <span>{q.title}</span>
                                    <ExternalLink size={11} aria-hidden="true" />
                                  </button>
                                  {q.issueNo && !isInternalSyncCode(q.issueNo) && (
                                    <div className="rd-ph-code-mono">{q.issueNo}</div>
                                  )}
                                </td>
                                <td>PLM 质量 ({q.stage})</td>
                                <td>
                                  <StatusPill tone={q.severity === 'S0致命' ? 'danger' : 'warn'}>
                                    {q.severity}
                                  </StatusPill>
                                </td>
                                <td>
                                  <StatusPill tone={qSt.tone}>{qSt.label}</StatusPill>
                                </td>
                              </tr>
                            );
                          })}
                          {projectIssues.map((iss) => {
                            const issSt = resolveStatusMeta(ISSUE_STATUS_ZH, iss.status);
                            const jumpIssue = () => {
                              if (iss.projectId && onOpenProject) {
                                onOpenProject(iss.projectId);
                              } else {
                                navigateToPath(
                                  `/plm/ipd/issues?q=${encodeURIComponent(iss.issueCode || iss.title)}`,
                                );
                              }
                            };
                            return (
                              <tr
                                key={`i-${iss.id}`}
                                style={{ cursor: 'pointer' }}
                                onClick={jumpIssue}
                              >
                                <td>
                                  <button
                                    type="button"
                                    className="rd-ph-row-link"
                                    data-jump-project-issue={iss.issueCode || String(iss.id)}
                                    onClick={(ev) => {
                                      ev.stopPropagation();
                                      jumpIssue();
                                    }}
                                  >
                                    <span>{iss.title}</span>
                                    <ExternalLink size={11} aria-hidden="true" />
                                  </button>
                                  {iss.issueCode && !isInternalSyncCode(iss.issueCode) && (
                                    <div className="rd-ph-code-mono">{iss.issueCode}</div>
                                  )}
                                </td>
                                <td>项目缺陷/客诉</td>
                                <td>
                                  <StatusPill tone={iss.severity === 'S0' ? 'danger' : 'warn'}>
                                    {iss.severity}
                                  </StatusPill>
                                </td>
                                <td>
                                  <StatusPill tone={issSt.tone}>{issSt.label}</StatusPill>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </Table>
                    ) : qualityIssuesState.status === 'ready' &&
                      projectIssuesState.status === 'ready' ? (
                      <WorkbenchEmpty message="当前产品暂无质量问题或关联缺陷" />
                    ) : null}
                  </>
                )}
              </div>

              <div className="rd-ph-card">
                <div className="rd-ph-card-head">
                  <h3 className="rd-ph-card-title">合规认证与防爆证书</h3>
                  {certsState.status === 'loading' || certsState.status === 'idle' ? (
                    <StatusPill tone="neutral">加载中…</StatusPill>
                  ) : certsState.status === 'forbidden' ? (
                    <StatusPill tone="warn">无权查看</StatusPill>
                  ) : certsState.status === 'error' ? (
                    <StatusPill tone="danger">未核实 · 加载失败</StatusPill>
                  ) : (
                    <StatusPill tone="info">{certs.length} 张</StatusPill>
                  )}
                </div>
                {certsState.status === 'loading' ? (
                  <WorkbenchLoading message="正在加载合规认证与防爆证书…" />
                ) : certsState.status === 'forbidden' ? (
                  <div className="rd-ph-callout" role="status" data-source-state="plm-certs:forbidden">
                    <StatusPill tone="warn">无权查看</StatusPill>
                    <span className="rd-ph-card-sub">
                      {certsState.error || '当前角色无权查看合规认证与防爆证书'}
                    </span>
                  </div>
                ) : certsState.status === 'error' ? (
                  <div className="rd-ph-callout" role="alert" data-source-state="plm-certs:error">
                    <StatusPill tone="danger">未核实 · 加载失败</StatusPill>
                    <span className="rd-ph-card-sub">
                      {certsState.error || '合规认证与防爆证书加载失败'}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      data-retry-source="plm-certs"
                      onClick={() => setCertsRetryNonce((n) => n + 1)}
                    >
                      重试
                    </Button>
                  </div>
                ) : certs.length === 0 ? (
                  <WorkbenchEmpty message="当前产品暂无登记合规证书" />
                ) : (
                  <Table aria-label="产品合规认证列表">
                    <thead>
                      <tr>
                        <th>证书类型</th>
                        <th>证书编号</th>
                        <th>发证机构</th>
                        <th>有效期</th>
                        <th>状态</th>
                      </tr>
                    </thead>
                    <tbody>
                      {certs.map((c) => (
                        <tr key={c.certNo}>
                          <td className="rd-col-nowrap">
                            <strong>{c.certType}</strong>
                          </td>
                          <td className="rd-col-nowrap">
                            <span className="rd-ph-code-mono">{c.certNo}</span>
                          </td>
                          <td>{c.authority}</td>
                          <td>{c.expiresAt}</td>
                          <td>
                            <StatusPill
                              tone={
                                c.status === 'expired'
                                  ? 'danger'
                                  : c.status === 'expiring_soon'
                                    ? 'warn'
                                    : 'ok'
                              }
                            >
                              {c.status === 'expired'
                                ? '已过期'
                                : c.status === 'expiring_soon'
                                  ? `即将到期 (${c.daysRemaining}天)`
                                  : '有效'}
                            </StatusPill>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 9. Growth Summary + One-Click Deep Link */}
        {activeTab === 'growth' && (
          <div className="rd-ph-card" data-product-growth-tab="true">
            <div className="rd-ph-card-head">
              <div>
                <h3 className="rd-ph-card-title">
                  <TrendingUp size={15} aria-hidden="true" />
                  <span>商业增长与上市准备概览</span>
                </h3>
                <div className="rd-ph-card-sub">
                  查看上市准备度、价值主张与商业实绩，一键下钻至该产品专属增长视图（保留返回路径）
                </div>
              </div>
              {onNavigateGrowth && (
                <Button
                  size="sm"
                  data-navigate-growth-deep-link="true"
                  onClick={() => onNavigateGrowth(navProductKey, 'performance')}
                >
                  <span>进入商业增长与上市复盘</span>
                  <ArrowRight size={14} aria-hidden="true" />
                </Button>
              )}
            </div>

            {growthLoading ? (
              <WorkbenchLoading message="正在加载增长与上市准备摘要…" />
            ) : (
              <>
                <div className="rd-ph-kpi-grid">
                  <div className="rd-ph-kpi-card">
                    <span className="rd-ph-kpi-label">上市计划数</span>
                    <span className="rd-ph-kpi-value">
                      {growthSummary?.launchReadiness.total ?? 0}
                    </span>
                  </div>
                  <div className="rd-ph-kpi-card">
                    <span className="rd-ph-kpi-label">上市准备度均分</span>
                    <span className="rd-ph-kpi-value">
                      {growthSummary?.launchReadiness.avg_readiness_score ?? 0}%
                    </span>
                  </div>
                  <div className="rd-ph-kpi-card">
                    <span className="rd-ph-kpi-label">已核验价值主张</span>
                    <span className="rd-ph-kpi-value">
                      {growthSummary?.valuePropositions.verified ?? 0}
                    </span>
                  </div>
                  <div className="rd-ph-kpi-card">
                    <span className="rd-ph-kpi-label">上市后直接净营收</span>
                    <span className="rd-ph-kpi-value" style={{ fontSize: 15 }}>
                      {!canViewBusinessFinancials ? (
                        <StatusPill tone="neutral">仅经营/规划/管理角色可见</StatusPill>
                      ) : (
                        formatMoneyKOrGap(
                          growthSummary?.commercialPerformance?.directProductRevenueK,
                        ) ?? <StatusPill tone="neutral">未接入</StatusPill>
                      )}
                    </span>
                  </div>
                </div>

                {!canViewBusinessFinancials && (
                  <div className="rd-ph-callout" data-financial-locked="true">
                    <span className="rd-ph-card-sub">
                      工程角色仅展示非财务的上市准备与价值主张指标；商业表现与财务盈利实绩仅对经营/规划/管理角色开放。
                    </span>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
  );

  const quickActionItems: RecordQuickActionItem[] = [
    {
      id: 'projects',
      label: '关联项目',
      icon: <FolderKanban size={15} aria-hidden="true" />,
      active: activeTab === 'projects',
      onClick: () => setActiveTab('projects'),
    },
    {
      id: 'bom',
      label: '产品 BOM',
      icon: <Layers size={15} aria-hidden="true" />,
      active: activeTab === 'bom',
      onClick: () => setActiveTab('bom'),
    },
    {
      id: 'changes',
      label: '工程变更',
      icon: <GitBranch size={15} aria-hidden="true" />,
      active: activeTab === 'changes',
      onClick: () => setActiveTab('changes'),
    },
    ...(onNavigateGrowth
      ? [
          {
            id: 'growth',
            label: '商业增长',
            icon: <TrendingUp size={15} aria-hidden="true" />,
            tone: 'accent' as const,
            onClick: () => onNavigateGrowth(navProductKey, 'performance'),
          },
        ]
      : []),
  ];

  const miniMetrics: RecordMiniMetricItem[] = [
    {
      id: 'on-sale-versions',
      label: '在售版本',
      value: onSaleVersionCount,
      tone: onSaleVersionCount > 0 ? 'ok' : 'default',
    },
    {
      id: 'in-dev-versions',
      label: '在研版本',
      value: inDevVersionCount,
      tone: inDevVersionCount > 0 ? 'accent' : 'default',
    },
  ];

  const detailProperties = [
    {
      id: 'core',
      title: '核心属性',
      content: (
        <RecordPropertyGroup
          items={[
            { id: 'line', label: '产品线', value: canonicalLineDisplay },
            ...(product.family_code
              ? [{ id: 'family', label: '产品类', value: product.family_name || product.family_code }]
              : []),
            ...(product.series_key
              ? [{ id: 'series', label: '系列', value: product.series_name || product.series_key }]
              : []),
            {
              id: 'maturity',
              label: '成熟度',
              value: maturityCode ? PRODUCT_MATURITY_LABELS[maturityCode].label : '未评定',
            },
            { id: 'owner', label: '负责角色', value: product.owner_role },
          ]}
        />
      ),
    },
    {
      id: 'anchors',
      title: '身份与锚点',
      content: (
        <RecordPropertyGroup
          items={[
            {
              id: 'sap',
              label: '主 SAP 料号',
              value: product.primary_sap_code,
              emptyText: '未绑定',
              mono: Boolean(product.primary_sap_code),
            },
            {
              id: 'planning',
              label: '规划锚点',
              value: product.planning_product_id,
              emptyText: '未绑定',
              mono: Boolean(product.planning_product_id),
            },
            {
              id: 'ontology',
              label: '本体锚点',
              value: product.ontology_entity_id,
              emptyText: '未绑定',
              mono: Boolean(product.ontology_entity_id),
            },
            {
              id: 'eol',
              label: '退市状态',
              value: product.eol_date,
              emptyText: '未计划退市',
              tabular: Boolean(product.eol_date),
            },
          ]}
        />
      ),
    },
  ];

  const lifecycleStepId = resolveProductLifecycleStepId(product.lifecycle_stage);

  const overviewFocusBanner = (() => {
    if (activeTab !== 'overview') return undefined;
    if (projectLinks.length === 0) {
      return (
        <RecordFocusBanner
          tone="warn"
          title="尚未绑定研发项目"
          description="当前产品未显式绑定研发项目，请前往项目页签完成关联，系统不会按名称自动猜测匹配。"
          actionLabel="前往绑定项目"
          onAction={() => setActiveTab('projects')}
        />
      );
    }
    if (!product.primary_sap_code) {
      return (
        <RecordFocusBanner
          tone="info"
          title="尚未绑定主 SAP 料号"
          description="绑定主 SAP 料号或产品版本 BOM 后，可查看多级 BOM、受控图档与防爆禁替锁。"
          actionLabel="查看产品 BOM"
          onAction={() => setActiveTab('bom')}
        />
      );
    }
    return undefined;
  })();

  const detailTabs: readonly RecordDetailTab[] = PRODUCT_DETAIL_TAB_GROUPS.map((group) => ({
    id: group.key,
    label: group.label,
    content: activeGroup.key === group.key ? activeGroupPanelBody : null,
  }));

  const relatedProjectItems: RecordRelatedItem[] = projectLinks.map((link) => ({
    id: String(link.id),
    code: link.project_work_item_id,
    title:
      link.link_role === 'primary_delivery'
        ? '主交付项目'
        : link.link_role === 'version_iteration'
          ? '版本迭代项目'
          : '关联研发项目',
    meta: link.note || undefined,
    onClick: onOpenProject
      ? () => onOpenProject(link.project_work_item_id)
      : () => setActiveTab('projects'),
  }));

  const relatedVersionItems: RecordRelatedItem[] = versions.slice(0, 4).map((v) => ({
    id: String(v.id),
    code: v.version_code,
    title: VERSION_TRACK_LABELS[v.version_track]?.label ?? v.version_track,
    meta: v.bom_plant ? `工厂 ${v.bom_plant}` : undefined,
    onClick: () => {
      setSelectedVersionId(String(v.id));
      setActiveTab('bom');
    },
  }));

  const relatedChangeQualityItems: RecordRelatedItem[] = [
    {
      id: 'changes-nav',
      title: '工程变更（ECR / ECN）',
      meta: product.primary_sap_code ? `主料号 ${product.primary_sap_code}` : '查看产品变更记录',
      onClick: () => setActiveTab('changes'),
    },
    {
      id: 'quality-nav',
      title: '质量与合规认证',
      meta: product.eol_date ? `退市 ${product.eol_date}` : stageMeta.label,
      onClick: () => setActiveTab('quality'),
    },
  ];

  const relatedPanel = (
    <>
      <RecordRelatedGroup
        title="关联研发项目"
        count={projectLinks.length}
        actionLabel="管理"
        onAction={() => setActiveTab('projects')}
        emptyActionLabel="绑定研发项目"
        onEmptyAction={() => setActiveTab('projects')}
        items={relatedProjectItems}
      />
      <RecordRelatedGroup
        title="版本与 BOM"
        count={versions.length}
        actionLabel="BOM"
        onAction={() => setActiveTab('bom')}
        emptyActionLabel="登记产品版本"
        onEmptyAction={() => setActiveTab('bom')}
        items={relatedVersionItems}
      />
      <RecordRelatedGroup title="变更与质量" items={relatedChangeQualityItems} />
    </>
  );

  return (
    <section
      className="rd-ph rd-ph-detail"
      data-product-detail-page={navProductKey}
      data-product-code={product.product_code}
    >
      <RecordDetailLayout
        code={product.product_code}
        copyableCode
        onCopyCode={async (code) => {
          if (typeof navigator !== 'undefined' && navigator.clipboard) {
            await navigator.clipboard.writeText(code);
          }
          onToast?.(`已复制编号 ${code}`);
        }}
        title={product.display_name}
        subtitle={canonicalLineDisplay}
        status={
          <span className="rd-ph-meta-chips">
            <StatusPill tone={kindMeta.tone}>{kindMeta.label}</StatusPill>
            <StatusPill tone={stageMeta.tone}>{stageMeta.label}</StatusPill>
            {maturityCode && (
              <StatusPill tone={PRODUCT_MATURITY_LABELS[maturityCode].tone}>
                {PRODUCT_MATURITY_LABELS[maturityCode].label}
              </StatusPill>
            )}
          </span>
        }
        actions={<RecordQuickActions items={quickActionItems} />}
        miniMetrics={miniMetrics}
        onBack={onBack}
        backLabel="产品"
        properties={detailProperties}
        lifecycleBar={
          <RecordDetailStepper
            steps={PRODUCT_LIFECYCLE_STEPS}
            currentStepId={lifecycleStepId}
            aria-label="产品生命周期阶段"
            readonly
          />
        }
        focusBanner={overviewFocusBanner}
        tabs={detailTabs}
        activeTab={activeGroup.key}
        onTabChange={(groupId) => {
          const target = PRODUCT_DETAIL_TAB_GROUPS.find((g) => g.key === groupId);
          if (target && target.key !== activeGroup.key) {
            setActiveTab(target.tabs[0]!);
          }
        }}
        rightTitle="关联与风险"
        rightCollapsible
        related={relatedPanel}
        alertCount={projectLinks.length === 0 ? 1 : 0}
      />
    </section>
  );
};
