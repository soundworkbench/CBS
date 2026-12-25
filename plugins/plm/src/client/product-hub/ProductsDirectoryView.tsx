import { useProductHubStyles } from './productHubStyles';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  Button,
  CollectionView,
  DetailDrawer,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  FilterBar,
  StatusPill,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  VisualThumbnailGrid,
  WorkbenchEmpty,
  WorkbenchError,
  WorkbenchFacetedFilter,
  WorkbenchLoading,
  WorkbenchPageHeader,
  type CollectionFilterDef,
  type CollectionFilterValues,
  type HierarchyTreeColumn,
  type HierarchyTreeNode,
  type VisualAssetItem,
  type VisualAssetMetaField,
} from '@soundworkbench/workbench-kit';
import {
  ArrowUpRight,
  FolderTree,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  PRODUCT_LIFECYCLE_STAGES,
  type ProductLifecycleStage,
  type RdProductRecord,
  type RdProductVersionRecord,
} from '../../shared/product-workbench/types';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { errorText } from '../api/feedback';
import { getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { RdSelect } from '../ui/RdSelect';
import {
  CANONICAL_LINE_CODES,
  CANONICAL_LINE_MAP,
  CANONICAL_PRODUCT_LINES,
  formatCanonicalLineLabel,
  resolveClientCanonicalLineCode,
  type CanonicalLineCode,
} from './canonicalLines';
import {
  LIFECYCLE_KIND_LABELS,
  LIFECYCLE_STAGE_LABELS,
  PRODUCT_MATURITY_LABELS,
  useProductHubApi,
  type CanonicalProductFamilyTree,
  type CanonicalProductLineTree,
  type CanonicalProductSeriesTree,
  type ProductCatalogListResponse,
  type ProductLineSummary,
  type ProductMaturityCode,
  type RdProductFamilyRecord,
  type RdProductItem,
  type RdProductSeriesRecord,
} from './productHubApi';
import {
  ProductThumbImage,
  useProductImageObjectUrls,
  type ProductImageSource,
} from './ProductThumbImage';
import { ProductTreeSsotDrawer, type TreeSsotDrawerTarget } from './ProductTreeSsotDrawer';

import { ProductReconciliation } from '../components/ProductReconciliation';

export type ProductsDirectoryViewMode = 'tree' | 'list' | 'cards' | 'lifecycle' | 'issues';
export type ProductListDisplayMode = 'hierarchy' | 'flat';

function normalizeDirectoryViewMode(mode?: ProductsDirectoryViewMode): 'list' | 'cards' | 'lifecycle' | 'issues' {
  if (mode === 'cards' || mode === 'lifecycle' || mode === 'issues') return mode;
  return 'list';
}

type ProductTreeNodeData =
  | { kind: 'line'; lineNode: TreeLineNode }
  | {
      kind: 'family';
      familyNode: TreeFamilyNode;
      parentLineCode: CanonicalLineCode | '__unassigned__';
    }
  | {
      kind: 'series';
      seriesNode: TreeSeriesNode;
      parentLineCode: CanonicalLineCode | '__unassigned__';
      parentFamilyCode: string;
      isEmpty: boolean;
    }
  | {
      kind: 'product';
      product: RdProductItem;
      depth: 'line' | 'family' | 'series';
    };

export interface ProductsDirectoryViewProps {
  apiClient?: APIClientLike | null;
  reconciliation?: React.ComponentProps<typeof ProductReconciliation>;
  initialViewMode?: ProductsDirectoryViewMode;
  canWrite?: boolean;
  onOpenProduct: (productId: string) => void;
  onOpenProject?: (workItemId: string) => void;
  onToast?: (msg: string) => void;
}

const STAGE_FILTER_OPTIONS = [
  { value: 'planning', label: '规划中' },
  { value: 'developing', label: '在研' },
  { value: 'on_sale', label: '在售' },
  { value: 'eos_eol', label: '停产过渡' },
  { value: 'retired', label: '退市' },
] as const;

const MATURITY_FILTER_OPTIONS: ReadonlyArray<{ value: ProductMaturityCode; label: string }> = [
  { value: 'M1', label: 'M1 概念' },
  { value: 'M2', label: 'M2 样机' },
  { value: 'M3', label: 'M3 试产' },
  { value: 'M4', label: 'M4 量产' },
];

const LIFECYCLE_LANES: readonly {
  key: string;
  label: string;
  stages: readonly ProductLifecycleStage[];
}[] = [
  { key: 'planning', label: '规划中', stages: ['planning'] },
  { key: 'developing', label: '在研', stages: ['developing'] },
  { key: 'on_sale', label: '在售', stages: ['on_sale'] },
  { key: 'eos_eol', label: '停产过渡', stages: ['eos', 'eol'] },
  { key: 'retired', label: '退市', stages: ['retired'] },
];

function isInternalProductCode(code?: string | null): boolean {
  const raw = (code ?? '').trim();
  if (!raw) return true;
  if (raw.includes(':')) return true;
  if (/^(?:SER|PLAN)-/i.test(raw)) return true;
  if (/^[A-Z]{2,4}\.\d+(?:\.\d+)*$/i.test(raw)) return true;
  return false;
}

function resolveTaxonomyLabel(row: RdProductItem): string {
  const fam = row.family_name || (!isInternalProductCode(row.family_code) ? row.family_code : '');
  const ser = row.series_name || (!isInternalProductCode(row.series_key) ? row.series_key : '');
  const pathParts = [fam, ser].filter(Boolean).join(' · ');
  return pathParts || '待归类';
}

function resolveCleanLineLabel(p: RdProductItem): string {
  const c = resolveProductCanonicalLine(p);
  return c ? formatCanonicalLineLabel(c, p.parent_line_name) : '待归属候选';
}

function matchesStageFilter(stage: ProductLifecycleStage, selected: string[]): boolean {
  if (selected.length === 0) return true;
  if (selected.includes(stage)) return true;
  if (selected.includes('eos_eol') && (stage === 'eos' || stage === 'eol')) return true;
  return false;
}

function resolveProductKey(p: RdProductItem): string {
  return p.id !== null ? String(p.id) : p.product_code;
}

function getProductTreeItemId(item: ProductTreeNodeData): string {
  if (item.kind === 'line') return `line:${item.lineNode.lineCode}`;
  if (item.kind === 'family') return `family:${item.parentLineCode}:${item.familyNode.familyCode}`;
  if (item.kind === 'series') {
    return `series:${item.parentLineCode}:${item.parentFamilyCode}:${item.seriesNode.seriesKey}`;
  }
  return `product:${resolveProductKey(item.product)}`;
}

function resolvePrimaryImageId(p: RdProductItem): number | null {
  if (typeof p.primary_image_id === 'number' && p.primary_image_id > 0) return p.primary_image_id;
  if (typeof p.primaryImageId === 'number' && p.primaryImageId > 0) return p.primaryImageId;
  return null;
}

function resolvePrimaryImageUrl(p: RdProductItem): string | null {
  const rec = p as RdProductItem & {
    primary_image_url?: string | null;
    image_url?: string | null;
    thumbnail_url?: string | null;
  };
  const candidate = rec.primary_image_url || rec.image_url || rec.thumbnail_url || '';
  return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : null;
}

function resolveHasImage(p: RdProductItem): boolean {
  return Boolean(resolvePrimaryImageId(p) || resolvePrimaryImageUrl(p) || p.has_image || p.hasImage);
}

function resolveProductTags(p: RdProductItem): string[] {
  const raw = Array.isArray(p.tags_json) ? p.tags_json : Array.isArray(p.tags) ? p.tags : [];
  return raw.map((t) => String(t).trim()).filter(Boolean);
}

function resolveProductSpecSummary(p: RdProductItem): string {
  if (typeof p.spec_summary === 'string' && p.spec_summary.trim()) return p.spec_summary.trim();
  const rawSpecs: unknown = p.specs;
  if (typeof rawSpecs === 'string' && rawSpecs.trim()) return rawSpecs.trim();
  if (Array.isArray(rawSpecs) && rawSpecs.length > 0) {
    const parts = rawSpecs
      .filter((item) => item && item.label && Array.isArray(item.values) && item.values.length > 0)
      .slice(0, 3)
      .map((item) => `${item.label}: ${item.values.join('/')}`);
    if (parts.length > 0) return parts.join(' · ');
  } else if (rawSpecs && typeof rawSpecs === 'object') {
    const parts = Object.entries(rawSpecs as Record<string, unknown>)
      .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
      .slice(0, 3)
      .map(([k, v]) => `${k}: ${String(v)}`);
    if (parts.length > 0) return parts.join(' · ');
  }
  if (typeof p.note === 'string' && p.note.trim()) return p.note.trim();
  return '';
}

function resolveMaturityCode(p: RdProductItem): ProductMaturityCode | null {
  const raw = (p.maturity_code ?? '').trim().toUpperCase();
  if (raw === 'M1' || raw === 'M2' || raw === 'M3' || raw === 'M4') return raw;
  return null;
}

function resolveProductCanonicalLine(p: RdProductItem): CanonicalLineCode | null {
  return resolveClientCanonicalLineCode(p.planning_line_code, p.family_code, p.parent_line_name);
}

function resolveQualityHealthPill(product: RdProductItem): {
  label: string;
  tone: 'ok' | 'warn' | 'danger' | 'neutral';
} {
  const raw = (product.quality_health_override ?? '').trim().toLowerCase();
  if (!raw) return { label: '质量未接入', tone: 'neutral' };
  if (raw === 'healthy' || raw === 'ok' || raw === '正常') {
    return { label: '质量正常', tone: 'ok' };
  }
  if (raw === 'warn' || raw === 'warning' || raw === '关注') {
    return { label: '质量关注', tone: 'warn' };
  }
  if (raw === 'critical' || raw === 'risk' || raw === 'danger' || raw === '高风险') {
    return { label: '质量告警', tone: 'danger' };
  }
  return { label: product.quality_health_override!, tone: 'warn' };
}

interface TreeSeriesNode {
  seriesKey: string;
  displayName: string;
  familyCode: string;
  canonicalLineCode: string;
  status?: string;
  inResearch?: boolean;
  note?: string;
  lockVersion?: number;
  models: RdProductItem[];
}

interface TreeFamilyNode {
  familyCode: string;
  displayName: string;
  canonicalLineCode: string;
  status?: string;
  note?: string;
  lockVersion?: number;
  series: TreeSeriesNode[];
  directProducts: RdProductItem[];
}

interface TreeLineNode {
  lineCode: CanonicalLineCode | '__unassigned__';
  label: string;
  sourceLabel: string;
  families: TreeFamilyNode[];
  directProducts: RdProductItem[];
  totalCount: number;
}

export const ProductsDirectoryView: React.FC<ProductsDirectoryViewProps> = ({
  apiClient,
  initialViewMode = 'list',
  reconciliation,
  canWrite: canWriteProp,
  onOpenProduct,
  onOpenProject,
  onToast,
}) => {
  useProductHubStyles();
  const api = useProductHubApi(apiClient);
  const swrScopeKey = useSwrScopeKey();
  const { capabilities } = useWorkbenchCapabilities();
  const canWrite = canWriteProp ?? capabilities.canWriteWorkbench;

  const cachedCatalog = getCached<ProductCatalogListResponse>(swrScopeKey, 'product:catalog');
  const cachedVersions = getCached<{ items: RdProductVersionRecord[]; total: number }>(
    swrScopeKey,
    'product:versions',
  );

  const [viewMode, setViewMode] = useState<'list' | 'cards' | 'lifecycle' | 'issues'>(() =>
    normalizeDirectoryViewMode(initialViewMode),
  );
  useEffect(() => setViewMode(normalizeDirectoryViewMode(initialViewMode)), [initialViewMode]);
  const [previewProduct, setPreviewProduct] = useState<RdProductItem | null>(null);
  const [catalog, setCatalog] = useState<ProductCatalogListResponse | null>(() => cachedCatalog ?? null);
  const [versions, setVersions] = useState<RdProductVersionRecord[]>(() => cachedVersions?.items ?? []);
  const [loading, setLoading] = useState(!cachedCatalog);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasCatalogRef = useRef(Boolean(cachedCatalog));
  hasCatalogRef.current = Boolean(catalog);

  const [query, setQuery] = useState('');
  const [selectedLines, setSelectedLines] = useState<string[]>([]);
  const [selectedKinds, setSelectedKinds] = useState<string[]>([]);
  const [selectedStages, setSelectedStages] = useState<string[]>([]);
  const [selectedMaturities, setSelectedMaturities] = useState<string[]>([]);

  // SSOT Tree & Product Metadata Maintenance Drawer
  const [drawerTarget, setDrawerTarget] = useState<TreeSsotDrawerTarget | null>(null);

  // Create candidate product modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [createCode, setCreateCode] = useState('');
  const [createName, setCreateName] = useState('');
  const [createLineCode, setCreateLineCode] = useState('');
  const [createFamilyCode, setCreateFamilyCode] = useState('');
  const [createMaturity, setCreateMaturity] = useState('');
  const [createStage, setCreateStage] = useState<ProductLifecycleStage>('planning');
  const [createSapCode, setCreateSapCode] = useState('');
  const [createOwnerRole, setCreateOwnerRole] = useState('产品经理');
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Promote candidate -> formal modal state
  const [promoteTarget, setPromoteTarget] = useState<RdProductItem | null>(null);
  const [promotePlanningId, setPromotePlanningId] = useState('');
  const [promoteOntologyId, setPromoteOntologyId] = useState('');
  const [promoteStage, setPromoteStage] = useState<ProductLifecycleStage>('developing');
  const [promoteBusy, setPromoteBusy] = useState(false);
  const [promoteError, setPromoteError] = useState<string | null>(null);

  const loadData = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    else if (!hasCatalogRef.current) setLoading(true);
    setError(null);
    try {
      const [catRes, verRes] = await Promise.all([
        swrFetch(
          swrScopeKey,
          'product:catalog',
          ({ forceRefresh: force }) => api.listProductCatalog(force ? { refresh: '1' } : undefined),
          { forceRefresh },
        ),
        swrFetch(
          swrScopeKey,
          'product:versions',
          ({ forceRefresh: force }) =>
            api.listProductVersions(force ? { refresh: '1' } : undefined).catch(() => ({ items: [], total: 0 })),
          { forceRefresh },
        ),
      ]);
      setCatalog(catRes);
      setVersions(verRes.items ?? []);
    } catch (err) {
      setError(errorText(err, '无法加载产品目录数据'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [api, swrScopeKey]);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const versionTrackStats = useMemo(() => {
    const map = new Map<number, { onSale: number; inDev: number; total: number }>();
    for (const v of versions) {
      const entry = map.get(v.product_id) ?? { onSale: 0, inDev: 0, total: 0 };
      entry.total += 1;
      if (v.version_track === 'on_sale') entry.onSale += 1;
      else if (v.version_track === 'in_dev' || v.version_track === 'pilot') entry.inDev += 1;
      map.set(v.product_id, entry);
    }
    return map;
  }, [versions]);

  const allProducts = useMemo(() => catalog?.items ?? [], [catalog]);
  const rawProductLines = useMemo(() => catalog?.productLines ?? [], [catalog]);

  // Extract canonical family & series registries from both explicit lists and server tree payload
  const { allFamilies, allSeries } = useMemo(() => {
    const famMap = new Map<string, RdProductFamilyRecord>();
    const serMap = new Map<string, RdProductSeriesRecord>();

    for (const f of catalog?.families ?? []) {
      const lineCode = resolveClientCanonicalLineCode(f.canonical_line_code, f.family_code);
      if (lineCode && f.family_code) {
        famMap.set(f.family_code, { ...f, canonical_line_code: lineCode });
      }
    }
    for (const s of catalog?.series ?? []) {
      const lineCode = resolveClientCanonicalLineCode(s.canonical_line_code, s.family_code);
      if (lineCode && s.series_key) {
        serMap.set(s.series_key, { ...s, canonical_line_code: lineCode });
      }
    }
    for (const lineTree of catalog?.tree ?? []) {
      const lineCode = resolveClientCanonicalLineCode(lineTree.lineCode, null, lineTree.displayName);
      if (!lineCode) continue;
      for (const fam of lineTree.families ?? []) {
        const famCode = (fam.familyCode ?? fam.family_code ?? '').trim();
        const famName = (fam.displayName ?? fam.display_name ?? famCode).trim();
        if (famCode && !famMap.has(famCode)) {
          famMap.set(famCode, {
            id: fam.id ?? null,
            canonical_line_code: lineCode,
            family_code: famCode,
            display_name: famName || famCode,
            status: fam.status ?? 'active',
            note: fam.note,
            lock_version: fam.lockVersion ?? fam.lock_version,
          });
        }
        for (const ser of fam.series ?? []) {
          const serKey = (ser.seriesKey ?? ser.series_key ?? '').trim();
          const serName = (ser.displayName ?? ser.display_name ?? serKey).trim();
          if (serKey && !serMap.has(serKey)) {
            serMap.set(serKey, {
              id: ser.id ?? null,
              canonical_line_code: lineCode,
              family_code: famCode,
              series_key: serKey,
              display_name: serName || serKey,
              status: ser.status ?? 'active',
              in_research: ser.inResearch ?? ser.in_research,
              note: ser.note,
              lock_version: ser.lockVersion ?? ser.lock_version,
            });
          }
        }
      }
    }

    for (const p of allProducts) {
      const lineCode = resolveProductCanonicalLine(p);
      if (lineCode && p.family_code && !famMap.has(p.family_code)) {
        famMap.set(p.family_code, {
          canonical_line_code: lineCode,
          family_code: p.family_code,
          display_name: p.family_name || p.family_code,
          status: 'active',
        });
      }
      if (lineCode && p.family_code && p.series_key && !serMap.has(p.series_key)) {
        serMap.set(p.series_key, {
          canonical_line_code: lineCode,
          family_code: p.family_code,
          series_key: p.series_key,
          display_name: p.series_name || p.series_key,
          status: 'active',
        });
      }
    }

    return {
      allFamilies: Array.from(famMap.values()),
      allSeries: Array.from(serMap.values()),
    };
  }, [catalog, allProducts]);

  // Map canonical server line metadata (strictly rejecting non-product departments)
  const canonicalLineMeta = useMemo(() => {
    const map = new Map<CanonicalLineCode, ProductLineSummary>();
    for (const line of rawProductLines) {
      const canonical = resolveClientCanonicalLineCode(line.lineCode, null, line.displayName);
      if (canonical && !map.has(canonical)) {
        map.set(canonical, line);
      }
    }
    return map;
  }, [rawProductLines]);

  const unassignedCount = useMemo(
    () => allProducts.filter((p) => resolveProductCanonicalLine(p) === null).length,
    [allProducts],
  );

  // Strict 5 canonical product line filter options (zero department pollution!)
  const lineOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string; count: number }> = CANONICAL_PRODUCT_LINES.map(
      (spec) => ({
        value: spec.lineCode,
        label: formatCanonicalLineLabel(spec.lineCode, canonicalLineMeta.get(spec.lineCode)?.displayName),
        count: allProducts.filter((p) => resolveProductCanonicalLine(p) === spec.lineCode).length,
      }),
    );
    if (unassignedCount > 0) {
      opts.push({
        value: '__unassigned__',
        label: '待归属候选',
        count: unassignedCount,
      });
    }
    return opts;
  }, [allProducts, canonicalLineMeta, unassignedCount]);

  const kindOptions = useMemo(
    () =>
      (['formal', 'candidate'] as const).map((k) => ({
        value: k,
        label: LIFECYCLE_KIND_LABELS[k].label,
        count: allProducts.filter((p) => p.lifecycle_kind === k).length,
      })),
    [allProducts],
  );

  const stageOptions = useMemo(
    () =>
      STAGE_FILTER_OPTIONS.map((opt) => ({
        value: opt.value,
        label: opt.label,
        count: allProducts.filter((p) => matchesStageFilter(p.lifecycle_stage, [opt.value])).length,
      })),
    [allProducts],
  );

  const maturityOptions = useMemo(
    () =>
      MATURITY_FILTER_OPTIONS.map((opt) => ({
        value: opt.value,
        label: opt.label,
        count: allProducts.filter((p) => resolveMaturityCode(p) === opt.value).length,
      })),
    [allProducts],
  );

  const filteredProducts = useMemo(() => {
    const term = query.trim().toLowerCase();
    return allProducts.filter((item) => {
      const canonicalLine = resolveProductCanonicalLine(item);
      const lineKey = canonicalLine ?? '__unassigned__';
      if (selectedLines.length > 0 && !selectedLines.includes(lineKey)) return false;
      if (selectedKinds.length > 0 && !selectedKinds.includes(item.lifecycle_kind)) return false;
      if (!matchesStageFilter(item.lifecycle_stage, selectedStages)) return false;
      if (selectedMaturities.length > 0) {
        const m = resolveMaturityCode(item);
        if (!m || !selectedMaturities.includes(m)) return false;
      }
      if (term) {
        const lineSpec = canonicalLine ? CANONICAL_LINE_MAP[canonicalLine] : null;
        const hay = [
          item.product_code,
          item.display_name,
          canonicalLine ?? '',
          lineSpec?.shortPrefix ?? '',
          lineSpec?.shortName ?? '',
          lineSpec?.displayName ?? '',
          item.family_code ?? '',
          item.family_name ?? '',
          item.series_key ?? '',
          item.series_name ?? '',
          item.primary_sap_code ?? '',
          resolveMaturityCode(item) ?? '',
          resolveProductTags(item).join(' '),
          resolveProductSpecSummary(item),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }, [allProducts, query, selectedLines, selectedKinds, selectedStages, selectedMaturities]);

  const hasActiveFilters = Boolean(
    query.trim() ||
      selectedLines.length ||
      selectedKinds.length ||
      selectedStages.length ||
      selectedMaturities.length,
  );

  const resetFilters = () => {
    setQuery('');
    setSelectedLines([]);
    setSelectedKinds([]);
    setSelectedStages([]);
    setSelectedMaturities([]);
  };

  // Build strict 5-line 4-level collapsible hierarchy: Line -> Family -> Series? -> Model
  const treeLines = useMemo<TreeLineNode[]>(() => {
    const familyRecordMap = new Map<string, RdProductFamilyRecord>(
      allFamilies.map((f) => [f.family_code, f]),
    );
    const seriesRecordMap = new Map<string, RdProductSeriesRecord>(
      allSeries.map((s) => [s.series_key, s]),
    );

    const serverTreeByLine = new Map<CanonicalLineCode, CanonicalProductLineTree>();
    for (const node of catalog?.tree ?? []) {
      const c = resolveClientCanonicalLineCode(node.lineCode, null, node.displayName);
      if (c && !serverTreeByLine.has(c)) serverTreeByLine.set(c, node);
    }

    const byLineProducts = new Map<CanonicalLineCode | '__unassigned__', RdProductItem[]>();
    for (const code of CANONICAL_LINE_CODES) byLineProducts.set(code, []);
    byLineProducts.set('__unassigned__', []);

    for (const p of filteredProducts) {
      const c = resolveProductCanonicalLine(p) ?? '__unassigned__';
      byLineProducts.get(c)!.push(p);
    }

    const result: TreeLineNode[] = [];

    for (const code of CANONICAL_LINE_CODES) {
      const spec = CANONICAL_LINE_MAP[code];
      const meta = canonicalLineMeta.get(code);
      const serverNode = serverTreeByLine.get(code);
      const productsInLine = byLineProducts.get(code) ?? [];

      // When filtering, only keep lines with matches (or explicitly selected)
      if (hasActiveFilters && productsInLine.length === 0 && !selectedLines.includes(code)) {
        continue;
      }

      const famBuckets = new Map<string, TreeFamilyNode>();
      const directProducts: RdProductItem[] = [];

      // Seed families from registry when no active filter narrows them out
      if (!hasActiveFilters) {
        const lineFamilies = allFamilies.filter((f) => f.canonical_line_code === code);
        for (const f of lineFamilies) {
          famBuckets.set(f.family_code, {
            familyCode: f.family_code,
            displayName: f.display_name,
            canonicalLineCode: code,
            status: f.status,
            note: f.note,
            lockVersion: f.lock_version,
            series: [],
            directProducts: [],
          });
        }
        for (const s of allSeries.filter((sr) => sr.canonical_line_code === code)) {
          const fam = famBuckets.get(s.family_code);
          if (fam && !fam.series.some((existing) => existing.seriesKey === s.series_key)) {
            fam.series.push({
              seriesKey: s.series_key,
              displayName: s.display_name,
              familyCode: s.family_code,
              canonicalLineCode: code,
              status: s.status,
              inResearch: s.in_research,
              note: s.note,
              lockVersion: s.lock_version,
              models: [],
            });
          }
        }
      }

      for (const product of productsInLine) {
        const fc = (product.family_code ?? '').trim();
        if (!fc) {
          directProducts.push(product);
          continue;
        }
        let famNode = famBuckets.get(fc);
        if (!famNode) {
          const famRec = familyRecordMap.get(fc);
          famNode = {
            familyCode: fc,
            displayName: famRec?.display_name || product.family_name || fc,
            canonicalLineCode: code,
            status: famRec?.status ?? 'active',
            note: famRec?.note,
            lockVersion: famRec?.lock_version,
            series: [],
            directProducts: [],
          };
          famBuckets.set(fc, famNode);
        }

        const sk = (product.series_key ?? '').trim();
        if (!sk) {
          famNode.directProducts.push(product);
        } else {
          let serNode = famNode.series.find((s) => s.seriesKey === sk);
          if (!serNode) {
            const serRec = seriesRecordMap.get(sk);
            serNode = {
              seriesKey: sk,
              displayName: serRec?.display_name || product.series_name || sk,
              familyCode: fc,
              canonicalLineCode: code,
              status: serRec?.status ?? 'active',
              inResearch: serRec?.in_research,
              note: serRec?.note,
              lockVersion: serRec?.lock_version,
              models: [],
            };
            famNode.series.push(serNode);
          }
          serNode.models.push(product);
        }
      }

      result.push({
        lineCode: code,
        label: formatCanonicalLineLabel(code, meta?.displayName ?? serverNode?.displayName ?? spec.displayName),
        sourceLabel: '',
        families: Array.from(famBuckets.values()),
        directProducts,
        totalCount: productsInLine.length,
      });
    }

    const unassignedProducts = byLineProducts.get('__unassigned__') ?? [];
    if (unassignedProducts.length > 0) {
      result.push({
        lineCode: '__unassigned__',
        label: '待归属候选',
        sourceLabel: '待归属',
        families: [],
        directProducts: unassignedProducts,
        totalCount: unassignedProducts.length,
      });
    }

    return result;
  }, [
    allFamilies,
    allSeries,
    canonicalLineMeta,
    catalog,
    filteredProducts,
    hasActiveFilters,
    selectedLines,
  ]);

  const openPromoteModal = (product: RdProductItem) => {
    setPromoteTarget(product);
    setPromotePlanningId(product.planning_product_id ?? '');
    setPromoteOntologyId(product.ontology_entity_id ?? '');
    setPromoteStage(
      product.lifecycle_stage === 'planning' ? 'developing' : product.lifecycle_stage,
    );
    setPromoteError(null);
  };

  const handleSsotSaved = useCallback(
    async (message: string) => {
      invalidateSwr('product:');
      invalidateSwr('biz:');
      onToast?.(message);
      await loadData(true);
    },
    [loadData, onToast],
  );

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createCode.trim() || !createName.trim()) {
      setCreateError('产品编码和产品名称为必填项。');
      return;
    }
    setCreateBusy(true);
    setCreateError(null);
    try {
      await api.createProduct({
        product_code: createCode.trim(),
        display_name: createName.trim(),
        lifecycle_kind: 'candidate',
        lifecycle_stage: createStage,
        planning_line_code: createLineCode.trim() || null,
        family_code: createFamilyCode.trim() || null,
        maturity_code: (createMaturity || null) as ProductMaturityCode | null,
        primary_sap_code: createSapCode.trim() || null,
        owner_role: createOwnerRole.trim() || '产品经理',
      });
      setCreateOpen(false);
      setCreateCode('');
      setCreateName('');
      setCreateFamilyCode('');
      setCreateMaturity('');
      setCreateSapCode('');
      await handleSsotSaved(`已创建候选产品 ${createName.trim()}`);
    } catch (err) {
      setCreateError(errorText(err, '创建候选产品失败'));
    } finally {
      setCreateBusy(false);
    }
  };

  const handlePromoteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promoteTarget || promoteTarget.id === null) {
      setPromoteError('仅研发主档候选产品支持转正绑定。');
      return;
    }
    const planningId = promotePlanningId.trim();
    const ontologyId = promoteOntologyId.trim();
    if (!planningId && !ontologyId) {
      setPromoteError('转正为正式产品必须显式填写 planning_product_id 或 ontology_entity_id 权威锚点。');
      return;
    }
    setPromoteBusy(true);
    setPromoteError(null);
    try {
      await api.promoteProductFormal({
        id: promoteTarget.id,
        expected_lock_version: promoteTarget.lock_version,
        planning_product_id: planningId || null,
        ontology_entity_id: ontologyId || null,
        lifecycle_stage: promoteStage,
      });
      setPromoteTarget(null);
      await handleSsotSaved(`产品 ${promoteTarget.display_name} 已转正为正式产品`);
    } catch (err) {
      setPromoteError(errorText(err, '候选产品转正失败'));
    } finally {
      setPromoteBusy(false);
    }
  };

  const renderVersionBadges = (product: RdProductItem) => {
    const stats = product.id !== null ? versionTrackStats.get(product.id) : undefined;
    const onSale = stats?.onSale ?? 0;
    const inDev = stats?.inDev ?? 0;
    return (
      <div className="rd-ph-meta-chips">
        <StatusPill tone={onSale > 0 ? 'ok' : 'neutral'}>在售 {onSale}</StatusPill>
        <StatusPill tone={inDev > 0 ? 'info' : 'neutral'}>在研 {inDev}</StatusPill>
      </div>
    );
  };

  const renderProjectLinkBadge = (product: RdProductItem) => {
    const count = product.linked_project_count ?? 0;
    if (count === 0) {
      return <StatusPill tone="warn">未绑定项目</StatusPill>;
    }
    return <StatusPill tone="info">{count} 个绑定项目</StatusPill>;
  };

  const renderQualityAndEol = (product: RdProductItem) => {
    const qPill = resolveQualityHealthPill(product);
    const isEol =
      product.lifecycle_stage === 'eos' ||
      product.lifecycle_stage === 'eol' ||
      product.lifecycle_stage === 'retired' ||
      Boolean(product.eol_date);
    return (
      <div className="rd-ph-meta-chips">
        <StatusPill tone={qPill.tone}>{qPill.label}</StatusPill>
        {isEol && (
          <StatusPill tone={product.lifecycle_stage === 'retired' ? 'danger' : 'warn'}>
            {product.eol_date ? `退市 ${product.eol_date}` : LIFECYCLE_STAGE_LABELS[product.lifecycle_stage].label}
          </StatusPill>
        )}
      </div>
    );
  };

  const renderMaturityPill = (product: RdProductItem) => {
    const m = resolveMaturityCode(product);
    if (!m) return null;
    const meta = PRODUCT_MATURITY_LABELS[m];
    return (
      <span data-product-maturity={m}>
        <StatusPill tone={meta.tone}>{m}</StatusPill>
      </span>
    );
  };

  const hierarchyNodes = useMemo<HierarchyTreeNode<ProductTreeNodeData>[]>(() => {
    const mapProductNode = (
      product: RdProductItem,
      depth: 'line' | 'family' | 'series',
    ): HierarchyTreeNode<ProductTreeNodeData> => {
      const productKey = resolveProductKey(product);
      const specSummary = resolveProductSpecSummary(product);
      const showCode = !isInternalProductCode(product.product_code);
      const hasSubtitle = showCode || Boolean(product.primary_sap_code) || Boolean(specSummary);
      return {
        id: `product:${productKey}`,
        title: product.display_name,
        thumbnail: (
          <ProductThumbImage
            api={api}
            imageId={resolvePrimaryImageId(product)}
            imageUrl={resolvePrimaryImageUrl(product)}
            productCode={product.product_code}
            hasImage={resolveHasImage(product)}
            size="thumb"
            alt={product.display_name}
          />
        ),
        subtitle: hasSubtitle ? (
          <span className="rd-ph-meta-chips" data-product-card={product.product_code} data-depth={depth}>
            {showCode && <span className="rd-ph-code-mono">{product.product_code}</span>}
            {product.primary_sap_code && (
              <span className="rd-ph-code-mono">SAP {product.primary_sap_code}</span>
            )}
            {specSummary && (
              <span className="rd-ph-spec-line" data-product-spec-summary="true" title={specSummary}>
                {specSummary}
              </span>
            )}
          </span>
        ) : (
          <span data-product-card={product.product_code} data-depth={depth} />
        ),
        data: { kind: 'product', product, depth },
      };
    };

    return treeLines.map((lineNode): HierarchyTreeNode<ProductTreeNodeData> => ({
      id: `line:${lineNode.lineCode}`,
      title: lineNode.label,
      thumbnail: <FolderTree size={15} aria-hidden="true" />,
      data: { kind: 'line', lineNode },
      children: [
        ...lineNode.families.map((family): HierarchyTreeNode<ProductTreeNodeData> => ({
          id: `family:${lineNode.lineCode}:${family.familyCode}`,
          title: family.displayName,
          data: { kind: 'family', familyNode: family, parentLineCode: lineNode.lineCode },
          children: [
            ...family.series.map((ser): HierarchyTreeNode<ProductTreeNodeData> => ({
              id: `series:${lineNode.lineCode}:${family.familyCode}:${ser.seriesKey}`,
              title: ser.displayName,
              subtitle: ser.inResearch ? <StatusPill tone="info">在研系列</StatusPill> : undefined,
              data: {
                kind: 'series',
                seriesNode: ser,
                parentLineCode: lineNode.lineCode,
                parentFamilyCode: family.familyCode,
                isEmpty: ser.models.length === 0,
              },
              children: ser.models.map((product) => mapProductNode(product, 'series')),
            })),
            ...family.directProducts.map((product) => mapProductNode(product, 'family')),
          ],
        })),
        ...lineNode.directProducts.map((product) => mapProductNode(product, 'line')),
      ],
    }));
  }, [api, treeLines]);

  const hierarchyColumns = useMemo<HierarchyTreeColumn<ProductTreeNodeData>[]>(
    () => [
      {
        key: 'taxonomy',
        label: '分类层级',
        render: (row) => {
          if (row.kind === 'line') {
            return (
              <span
                className="rd-col-nowrap"
                style={{ color: 'var(--muted-foreground)' }}
                data-product-line-group={row.lineNode.lineCode}
              >
                产品线
              </span>
            );
          }
          if (row.kind === 'family') {
            return (
              <span
                className="rd-col-nowrap"
                style={{ color: 'var(--muted-foreground)' }}
                data-product-family-group={row.familyNode.familyCode}
              >
                产品类
              </span>
            );
          }
          if (row.kind === 'series') {
            return (
              <span
                className="rd-col-nowrap"
                style={{ color: 'var(--muted-foreground)' }}
                data-product-series-group={row.seriesNode.seriesKey}
                data-empty-series-row={row.isEmpty ? row.seriesNode.seriesKey : undefined}
              >
                产品系列
              </span>
            );
          }
          return (
            <span className="rd-col-nowrap">
              {resolveTaxonomyLabel(row.product)}
            </span>
          );
        },
      },
      {
        key: 'stage',
        label: '状态与成熟度',
        render: (row) => {
          if (row.kind === 'line') {
            return (
              <div className="rd-ph-meta-chips">
                {row.lineNode.families.length > 0 && (
                  <StatusPill tone="neutral">{row.lineNode.families.length} 个产品类</StatusPill>
                )}
                <StatusPill tone="info">{row.lineNode.totalCount} 款产品</StatusPill>
              </div>
            );
          }
          if (row.kind === 'family') {
            const total =
              row.familyNode.directProducts.length +
              row.familyNode.series.reduce((sum, s) => sum + s.models.length, 0);
            return (
              <div className="rd-ph-meta-chips">
                {row.familyNode.series.length > 0 && (
                  <StatusPill tone="neutral">{row.familyNode.series.length} 个系列</StatusPill>
                )}
                <StatusPill tone="neutral">{total} 款</StatusPill>
              </div>
            );
          }
          if (row.kind === 'series') {
            return <StatusPill tone="neutral">{row.seriesNode.models.length} 款</StatusPill>;
          }
          const { product } = row;
          return (
            <div className="rd-ph-meta-chips">
              <StatusPill tone={LIFECYCLE_KIND_LABELS[product.lifecycle_kind].tone}>
                {LIFECYCLE_KIND_LABELS[product.lifecycle_kind].label}
              </StatusPill>
              <StatusPill tone={LIFECYCLE_STAGE_LABELS[product.lifecycle_stage].tone}>
                {LIFECYCLE_STAGE_LABELS[product.lifecycle_stage].label}
              </StatusPill>
              {renderMaturityPill(product)}
            </div>
          );
        },
      },
      {
        key: 'versions',
        label: '版本与项目',
        render: (row) => {
          if (row.kind === 'series' && row.isEmpty) {
            return (
              <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>
                暂无产品型号
              </span>
            );
          }
          if (row.kind === 'product') {
            return (
              <div className="rd-ph-meta-chips">
                {renderVersionBadges(row.product)}
                {renderProjectLinkBadge(row.product)}
              </div>
            );
          }
          return <span style={{ color: 'var(--muted-foreground)' }}>—</span>;
        },
      },
      {
        key: 'qualityActions',
        label: '质量与操作',
        render: (row) => {
          if (row.kind === 'line') {
            if (!canWrite || row.lineNode.lineCode === '__unassigned__') return null;
            return (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                data-add-family-for={row.lineNode.lineCode}
                onClick={(e) => {
                  e.stopPropagation();
                  setDrawerTarget({
                    kind: 'family',
                    lineCode: row.lineNode.lineCode as CanonicalLineCode,
                  });
                }}
              >
                <Plus size={12} aria-hidden="true" />
                <span>产品类</span>
              </Button>
            );
          }
          if (row.kind === 'family') {
            if (!canWrite || row.parentLineCode === '__unassigned__') return null;
            return (
              <div className="rd-ph-meta-chips">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  data-add-series-for={row.familyNode.familyCode}
                  onClick={(e) => {
                    e.stopPropagation();
                    setDrawerTarget({
                      kind: 'series',
                      lineCode: row.parentLineCode as CanonicalLineCode,
                      familyCode: row.familyNode.familyCode,
                    });
                  }}
                >
                  <Plus size={12} aria-hidden="true" />
                  <span>系列</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  data-edit-family={row.familyNode.familyCode}
                  onClick={(e) => {
                    e.stopPropagation();
                    setDrawerTarget({
                      kind: 'family',
                      lineCode: row.parentLineCode as CanonicalLineCode,
                      family:
                        allFamilies.find((f) => f.family_code === row.familyNode.familyCode) ?? {
                          canonical_line_code: row.parentLineCode,
                          family_code: row.familyNode.familyCode,
                          display_name: row.familyNode.displayName,
                          status: row.familyNode.status ?? 'active',
                          note: row.familyNode.note,
                          lock_version: row.familyNode.lockVersion,
                        },
                    });
                  }}
                >
                  <Pencil size={12} aria-hidden="true" />
                </Button>
              </div>
            );
          }
          if (row.kind === 'series') {
            if (!canWrite || row.parentLineCode === '__unassigned__') return null;
            return (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                data-edit-series={row.seriesNode.seriesKey}
                onClick={(e) => {
                  e.stopPropagation();
                  setDrawerTarget({
                    kind: 'series',
                    lineCode: row.parentLineCode as CanonicalLineCode,
                    familyCode: row.parentFamilyCode,
                    series:
                      allSeries.find((s) => s.series_key === row.seriesNode.seriesKey) ?? {
                        canonical_line_code: row.parentLineCode,
                        family_code: row.parentFamilyCode,
                        series_key: row.seriesNode.seriesKey,
                        display_name: row.seriesNode.displayName,
                        status: row.seriesNode.status ?? 'active',
                        in_research: row.seriesNode.inResearch,
                        note: row.seriesNode.note,
                        lock_version: row.seriesNode.lockVersion,
                      },
                  });
                }}
              >
                <Pencil size={12} aria-hidden="true" />
              </Button>
            );
          }
          const { product } = row;
          const productKey = resolveProductKey(product);
          return (
            <div className="rd-ph-meta-chips">
              {renderQualityAndEol(product)}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                data-open-product={productKey}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenProduct(productKey);
                }}
              >
                <span>详情</span>
                <ArrowUpRight size={13} aria-hidden="true" />
              </Button>
              {canWrite && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  data-edit-product={product.product_code}
                  onClick={(e) => {
                    e.stopPropagation();
                    setDrawerTarget({ kind: 'product', product });
                  }}
                >
                  编辑
                </Button>
              )}
              {canWrite && product.lifecycle_kind === 'candidate' && product.id !== null && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  data-promote-product={product.product_code}
                  onClick={(e) => {
                    e.stopPropagation();
                    openPromoteModal(product);
                  }}
                >
                  <ShieldCheck size={13} aria-hidden="true" />
                  <span>转正绑定</span>
                </Button>
              )}
            </div>
          );
        },
      },
    ],
    [allFamilies, allSeries, canWrite, onOpenProduct, versionTrackStats],
  );

  const hierarchyFlatItems = useMemo<ProductTreeNodeData[]>(() => {
    const items: ProductTreeNodeData[] = [];
    const visit = (nodes: readonly HierarchyTreeNode<ProductTreeNodeData>[]) => {
      for (const node of nodes) {
        items.push(node.data);
        if (node.children && node.children.length > 0) {
          visit(node.children);
        }
      }
    };
    visit(hierarchyNodes);
    return items;
  }, [hierarchyNodes]);

  const productByTreeRowId = useMemo(() => {
    const map = new Map<string, RdProductItem>();
    for (const product of filteredProducts) {
      map.set(`product:${resolveProductKey(product)}`, product);
    }
    return map;
  }, [filteredProducts]);

  const handleDelegatedRowClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest(
          'button, a, input, select, textarea, label, [role="button"], [role="columnheader"], .ag-header, [data-slot="grid-tree-toolbar"]',
        )
      ) {
        return;
      }
      const rowId = target.closest<HTMLElement>('[role="row"][row-id]')?.getAttribute('row-id');
      if (!rowId) return;
      const product = productByTreeRowId.get(rowId);
      if (product) {
        setPreviewProduct(product);
      }
    },
    [productByTreeRowId],
  );

  const cardsContainerRef = useRef<HTMLDivElement | null>(null);

  const cardImageSources = useMemo<ProductImageSource[]>(
    () =>
      filteredProducts.map((product) => ({
        id: resolveProductKey(product),
        imageId: resolvePrimaryImageId(product),
        imageUrl: resolvePrimaryImageUrl(product),
        productCode: product.product_code,
        hasImage: resolveHasImage(product),
      })),
    [filteredProducts],
  );

  const cardThumbnailUrls = useProductImageObjectUrls(
    api,
    cardImageSources,
    cardsContainerRef,
    viewMode === 'cards' && !loading && !error,
  );

  const cardProductById = useMemo(() => {
    const map = new Map<string, RdProductItem>();
    for (const product of filteredProducts) {
      map.set(resolveProductKey(product), product);
    }
    return map;
  }, [filteredProducts]);

  const cardVisualItems = useMemo<VisualAssetItem[]>(() => {
    const selectedKey = previewProduct ? resolveProductKey(previewProduct) : null;
    return filteredProducts.map((product) => {
      const key = resolveProductKey(product);
      const stageMeta = LIFECYCLE_STAGE_LABELS[product.lifecycle_stage];
      const lineText = resolveCleanLineLabel(product);
      const taxonomyText = resolveTaxonomyLabel(product);
      const specSummary = resolveProductSpecSummary(product);
      const stats = product.id !== null ? versionTrackStats.get(product.id) : undefined;
      const activeCount = stats?.onSale ?? 0;
      const devCount = stats?.inDev ?? 0;

      const metaFields: VisualAssetMetaField[] = [{ label: lineText, value: taxonomyText }];
      if (specSummary) {
        metaFields.push({ label: '规格', value: specSummary });
      } else if (product.primary_sap_code) {
        metaFields.push({ label: 'SAP', value: product.primary_sap_code });
      }

      return {
        id: key,
        title: product.display_name,
        subtitle: !isInternalProductCode(product.product_code) ? product.product_code : undefined,
        assetKind: 'image',
        thumbnailUrl: cardThumbnailUrls[key] ?? null,
        selected: selectedKey === key,
        statusLabel: stageMeta.label,
        statusTone: stageMeta.tone,
        metaFields,
        summaryBadges: [
          { label: '在售', count: activeCount, tone: 'ok' },
          { label: '在研', count: devCount, tone: 'info' },
        ],
        onTitleClick: () => onOpenProduct(key),
        actions: canWrite ? (
          <Button
            size="sm"
            variant="ghost"
            aria-label={`编辑 ${product.display_name}`}
            data-edit-product={product.product_code}
            onClick={(event) => {
              event.stopPropagation();
              setPreviewProduct(null);
              setDrawerTarget({ kind: 'product', product });
            }}
          >
            编辑
          </Button>
        ) : undefined,
      };
    });
  }, [canWrite, cardThumbnailUrls, filteredProducts, onOpenProduct, previewProduct, versionTrackStats]);

  const activeFilterCount =
    (query.trim() ? 1 : 0) +
    selectedLines.length +
    selectedKinds.length +
    selectedStages.length +
    selectedMaturities.length;

  const directoryCollectionFilters = useMemo<CollectionFilterDef<ProductTreeNodeData>[]>(
    () => [
      { key: 'line', label: '产品线', pinned: true, options: lineOptions },
      { key: 'kind', label: '主档类型', pinned: true, options: kindOptions },
      { key: 'stage', label: '生命周期', pinned: true, options: stageOptions },
      { key: 'maturity', label: '成熟度', pinned: true, options: maturityOptions },
    ],
    [lineOptions, kindOptions, stageOptions, maturityOptions],
  );

  const directoryFilterValues = useMemo<CollectionFilterValues>(() => {
    const next: Record<string, readonly string[]> = {};
    if (selectedLines.length) next.line = selectedLines;
    if (selectedKinds.length) next.kind = selectedKinds;
    if (selectedStages.length) next.stage = selectedStages;
    if (selectedMaturities.length) next.maturity = selectedMaturities;
    return next;
  }, [selectedLines, selectedKinds, selectedStages, selectedMaturities]);

  const handleDirectoryFilterChange = useCallback((next: CollectionFilterValues) => {
    setSelectedLines([...(next.line ?? [])]);
    setSelectedKinds([...(next.kind ?? [])]);
    setSelectedStages([...(next.stage ?? [])]);
    setSelectedMaturities([...(next.maturity ?? [])]);
  }, []);

  const directoryFilterBar = (
    <FilterBar
      search={query}
      onSearchChange={setQuery}
      searchLabel="搜索产品"
      placeholder="搜索产品名称、编码、产品类、系列、标签或 SAP 料号"
      filters={
        <>
          <WorkbenchFacetedFilter
            title="产品线"
            options={lineOptions}
            value={selectedLines}
            onChange={setSelectedLines}
          />
          <WorkbenchFacetedFilter
            title="主档类型"
            options={kindOptions}
            value={selectedKinds}
            onChange={setSelectedKinds}
          />
          <WorkbenchFacetedFilter
            title="生命周期"
            options={stageOptions}
            value={selectedStages}
            onChange={setSelectedStages}
          />
          <WorkbenchFacetedFilter
            title="成熟度"
            options={maturityOptions}
            value={selectedMaturities}
            onChange={setSelectedMaturities}
          />
        </>
      }
      activeCount={activeFilterCount}
      onReset={resetFilters}
    />
  );

  const directoryFooterSummary = !loading && !error ? (
    <span>
      共 {filteredProducts.length} / {allProducts.length} 款产品 · 5 条产品线
    </span>
  ) : undefined;

  const directoryFooter = !loading && !error ? (
    <span>财务实绩隔离：{catalog?.financialsRestricted ? '工程脱敏视图' : '经营完整视图'}</span>
  ) : undefined;

  const createFamilyOptions = useMemo(() => {
    const scoped = allFamilies.filter(
      (f) => !createLineCode || f.canonical_line_code === createLineCode,
    );
    return [
      { value: '', label: '暂不指定产品类' },
      ...scoped.map((f) => ({
        value: f.family_code,
        label: `${f.display_name} (${f.family_code})`,
      })),
    ];
  }, [allFamilies, createLineCode]);

  return (
    <section className="rd-ph" data-product-hub-directory="true">
      <WorkbenchPageHeader
        title="产品目录"
        actions={
          <div className="rd-ph-page-actions">
            <Button
              size="sm"
              variant="outline"
              onClick={() => void loadData(true)}
              disabled={loading || refreshing}
            >
              <RefreshCw size={13} aria-hidden="true" />
              <span>刷新</span>
            </Button>
            {canWrite && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  data-open-tree-ssot-drawer="true"
                  onClick={() => setDrawerTarget({ kind: 'family', lineCode: 'L1' })}
                >
                  <Layers size={13} aria-hidden="true" />
                  <span>维护目录节点</span>
                </Button>
                <Button
                  size="sm"
                  data-create-candidate-product="true"
                  onClick={() => {
                    setCreateError(null);
                    setCreateOpen(true);
                  }}
                >
                  <Plus size={14} aria-hidden="true" />
                  <span>新建候选产品</span>
                </Button>
              </>
            )}
          </div>
        }
      />

      <Tabs
        className="rd-ph-tabs"
        value={viewMode}
        onValueChange={(next) => setViewMode(normalizeDirectoryViewMode(next as ProductsDirectoryViewMode))}
      >
        <TabsList aria-label="产品目录视图" data-variant="pill">
          <TabsTrigger value="list" data-products-tab="list">
            列表
          </TabsTrigger>
          <TabsTrigger value="cards" data-products-tab="cards">
            卡片
          </TabsTrigger>
          <TabsTrigger value="lifecycle" data-products-tab="lifecycle">
            生命周期
          </TabsTrigger>
          <TabsTrigger value="issues" data-products-tab="issues">数据对账</TabsTrigger>
        </TabsList>

        {viewMode === 'issues' ? (
          <TabsContent value="issues">
            <ProductReconciliation onOpenDrawer={() => {}} onToast={onToast} {...reconciliation} />
          </TabsContent>
        ) : viewMode === 'cards' ? (
          <div className="rd-ph-cards-surface" data-products-cards-surface="true">
            <div className="rd-ph-cards-toolbar">{directoryFilterBar}</div>
            {loading ? (
              <WorkbenchLoading message="正在加载产品目录…" />
            ) : error ? (
              <WorkbenchError message={error} retryLabel="重试" onRetry={() => void loadData()} />
            ) : (
              <TabsContent value="cards">
                <div ref={cardsContainerRef} data-products-view="cards">
                  <VisualThumbnailGrid
                    className="rd-ph-visual-grid"
                    aria-label="产品目录卡片视图"
                    aspectRatio="16/10"
                    statusPlacement="media-corner"
                    hideDuplicateSubtitle
                    items={cardVisualItems}
                    onSelect={(asset) => {
                      const product = cardProductById.get(asset.id);
                      if (product) setPreviewProduct(product);
                    }}
                    emptyState={<WorkbenchEmpty message="当前筛选条件下暂无产品记录" />}
                  />
                </div>
              </TabsContent>
            )}
            {!loading && !error && (
              <div className="rd-ph-cards-footer">
                <div>{directoryFooterSummary}</div>
                <div>{directoryFooter}</div>
              </div>
            )}
          </div>
        ) : (
        <div className="rd-ph-cards-surface" data-products-directory-surface="true">
          {viewMode === 'lifecycle' && (
            <div className="rd-ph-cards-toolbar">{directoryFilterBar}</div>
          )}
          {loading ? (
            <WorkbenchLoading message="正在加载产品目录…" />
          ) : error ? (
            <WorkbenchError message={error} retryLabel="重试" onRetry={() => void loadData()} />
          ) : (
            <>
              {/* 1. Shared CollectionView Tree Grid (AG Grid v37 + Unified Toolbar + Hierarchy/Flat Toggle + Empty Filter) */}
              <TabsContent value="list">
                <div data-products-view="list">
                  <div onClick={handleDelegatedRowClick}>
                    <CollectionView<ProductTreeNodeData>
                      key={hasActiveFilters ? 'filtered' : 'browse'}
                      label="产品目录树表"
                      manual
                      items={hasActiveFilters && filteredProducts.length === 0 ? [] : hierarchyFlatItems}
                      getItemId={getProductTreeItemId}
                      totalCount={filteredProducts.length}
                      modes={['tree']}
                      defaultDisplayMode="tree"
                      tableEngine="grid"
                      density="compact"
                      exportable={{ fileName: '产品目录.csv' }}
                      searchable
                      searchPlaceholder="搜索产品名称、编码、产品类、系列、标签或 SAP 料号"
                      search={query}
                      onSearchChange={setQuery}
                      filters={directoryCollectionFilters}
                      filterValues={directoryFilterValues}
                      onFilterValuesChange={handleDirectoryFilterChange}
                      onClearAllFilters={resetFilters}
                      emptyTitle="当前筛选条件下暂无产品记录"
                      activeId={previewProduct ? `product:${resolveProductKey(previewProduct)}` : null}
                      tree={{
                        'aria-label': '产品目录树表',
                        firstColumnLabel: '产品目录',
                        nodes: hasActiveFilters && filteredProducts.length === 0 ? [] : hierarchyNodes,
                        columns: hierarchyColumns,
                        density: 'compact',
                        stickyFirstColumn: true,
                        showCounts: true,
                        showModeToggle: true,
                        showEmptyFilter: true,
                        defaultExpandedLevel: hasActiveFilters ? Infinity : 2,
                      }}
                    />
                  </div>

                  {catalog && catalog.unlinkedProjects.length > 0 && (
                    <div
                      className="rd-ph-callout"
                      data-tone="warn"
                      data-unlinked-projects-callout="true"
                      style={{ margin: '12px 16px' }}
                    >
                      <div className="rd-ph-card-head">
                        <strong>
                          待显式归属研发项目（{catalog.unlinkedProjects.length} 个未绑定项目）
                        </strong>
                        <StatusPill tone="warn">严禁按名称自动猜测</StatusPill>
                      </div>
                      <div className="rd-ph-meta-chips">
                        {catalog.unlinkedProjects.slice(0, 8).map((proj) => (
                          <Button
                            key={proj.work_item_id}
                            size="sm"
                            variant="outline"
                            onClick={() => onOpenProject?.(proj.work_item_id)}
                          >
                            {proj.name} ({proj.work_item_id})
                          </Button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </TabsContent>

              {/* 4. Lifecycle Board */}
              <TabsContent value="lifecycle">
                <div className="rd-ph-lifecycle-board" data-products-view="lifecycle">
                  {LIFECYCLE_LANES.map((lane) => {
                    const laneItems = filteredProducts.filter((p) =>
                      lane.stages.includes(p.lifecycle_stage),
                    );
                    return (
                      <section
                        key={lane.key}
                        className="rd-ph-lifecycle-lane"
                        aria-label={lane.label}
                        data-lifecycle-lane={lane.key}
                      >
                        <div className="rd-ph-lane-head">
                          <span>{lane.label}</span>
                          <StatusPill tone="neutral">{laneItems.length}</StatusPill>
                        </div>
                        {laneItems.length === 0 ? (
                          <div className="rd-ph-empty-inline">暂无产品</div>
                        ) : (
                          laneItems.map((product) => {
                            const key = resolveProductKey(product);
                            const kindMeta = LIFECYCLE_KIND_LABELS[product.lifecycle_kind];
                            const lineLabel = resolveCleanLineLabel(product);
                            return (
                              <button
                                key={key}
                                type="button"
                                className="rd-ph-lane-card"
                                onClick={() => onOpenProduct(key)}
                              >
                                <div className="rd-ph-meta-chips">
                                  <strong>{product.display_name}</strong>
                                  <StatusPill tone={kindMeta.tone}>{kindMeta.label}</StatusPill>
                                  {renderMaturityPill(product)}
                                </div>
                                <div className="rd-ph-code-mono">
                                  {product.product_code} · {lineLabel}
                                </div>
                                {renderVersionBadges(product)}
                                <div className="rd-ph-meta-chips">
                                  {renderProjectLinkBadge(product)}
                                  {renderQualityAndEol(product)}
                                </div>
                              </button>
                            );
                          })
                        )}
                      </section>
                    );
                  })}
                </div>
              </TabsContent>

            </>
          )}
          {!loading && !error && (
            <div className="rd-ph-cards-footer">
              <div>{directoryFooterSummary}</div>
              <div>{directoryFooter}</div>
            </div>
          )}
        </div>
        )}
      </Tabs>

      {/* Plan B Right Quick-Preview Drawer */}
      <DetailDrawer
        open={Boolean(previewProduct)}
        onOpenChange={(next) => {
          if (!next) setPreviewProduct(null);
        }}
        recordKey={previewProduct ? `product-preview:${resolveProductKey(previewProduct)}` : 'product-preview:closed'}
        title={previewProduct?.display_name ?? ''}
        description={
          previewProduct
            ? `${!isInternalProductCode(previewProduct.product_code) ? `${previewProduct.product_code} · ` : ''}${resolveCleanLineLabel(previewProduct)}`
            : undefined
        }
        size="sm"
        nonModal
        footer={
          previewProduct ? (
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, width: '100%' }}>
              <Button variant="outline" size="sm" onClick={() => setPreviewProduct(null)}>
                关闭
              </Button>
              {canWrite && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const target = previewProduct;
                    setPreviewProduct(null);
                    setDrawerTarget({ kind: 'product', product: target });
                  }}
                >
                  编辑主档
                </Button>
              )}
              <Button
                size="sm"
                data-drawer-open-product-detail="true"
                onClick={() => {
                  const key = resolveProductKey(previewProduct);
                  setPreviewProduct(null);
                  onOpenProduct(key);
                }}
              >
                进入全屏详情
              </Button>
            </div>
          ) : undefined
        }
      >
        {previewProduct ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-product-preview-drawer="true">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <ProductThumbImage
                api={api}
                imageId={resolvePrimaryImageId(previewProduct)}
                imageUrl={resolvePrimaryImageUrl(previewProduct)}
                productCode={previewProduct.product_code}
                hasImage={resolveHasImage(previewProduct)}
                size="thumb"
                alt={previewProduct.display_name}
              />
              <div className="rd-ph-meta-chips">
                <StatusPill tone={LIFECYCLE_KIND_LABELS[previewProduct.lifecycle_kind].tone}>
                  {LIFECYCLE_KIND_LABELS[previewProduct.lifecycle_kind].label}
                </StatusPill>
                <StatusPill tone={LIFECYCLE_STAGE_LABELS[previewProduct.lifecycle_stage].tone}>
                  {LIFECYCLE_STAGE_LABELS[previewProduct.lifecycle_stage].label}
                </StatusPill>
                {renderMaturityPill(previewProduct)}
              </div>
            </div>
            <div className="rd-ph-drawer-meta-grid">
              <div className="rd-ph-drawer-kv">
                <span className="rd-ph-drawer-kv-label">产品线</span>
                <span className="rd-ph-drawer-kv-value">{resolveCleanLineLabel(previewProduct)}</span>
              </div>
              <div className="rd-ph-drawer-kv">
                <span className="rd-ph-drawer-kv-label">分类层级</span>
                <span className="rd-ph-drawer-kv-value">{resolveTaxonomyLabel(previewProduct)}</span>
              </div>
              <div className="rd-ph-drawer-kv">
                <span className="rd-ph-drawer-kv-label">主 SAP 料号</span>
                <span className="rd-ph-drawer-kv-value">{previewProduct.primary_sap_code || '—'}</span>
              </div>
              <div className="rd-ph-drawer-kv">
                <span className="rd-ph-drawer-kv-label">质量状态</span>
                <span className="rd-ph-drawer-kv-value">{renderQualityAndEol(previewProduct)}</span>
              </div>
              <div className="rd-ph-drawer-kv">
                <span className="rd-ph-drawer-kv-label">产品版本</span>
                <span className="rd-ph-drawer-kv-value">{renderVersionBadges(previewProduct)}</span>
              </div>
              <div className="rd-ph-drawer-kv">
                <span className="rd-ph-drawer-kv-label">绑定研发项目</span>
                <span className="rd-ph-drawer-kv-value">{renderProjectLinkBadge(previewProduct)}</span>
              </div>
            </div>
            {resolveProductSpecSummary(previewProduct) && (
              <div className="rd-ph-drawer-kv">
                <span className="rd-ph-drawer-kv-label">规格摘要</span>
                <span className="rd-ph-drawer-kv-value">{resolveProductSpecSummary(previewProduct)}</span>
              </div>
            )}
          </div>
        ) : null}
      </DetailDrawer>

      {/* SSOT Tree Node & Product Metadata Maintenance Drawer */}
      {canWrite && drawerTarget && (
        <ProductTreeSsotDrawer
          api={api}
          target={drawerTarget}
          families={allFamilies}
          series={allSeries}
          lineNames={canonicalLineMeta}
          onClose={() => setDrawerTarget(null)}
          onSaved={handleSsotSaved}
        />
      )}

      {/* Create Candidate Product Modal */}
      <Dialog
        open={createOpen}
        onOpenChange={(next) => {
          if (!next && !createBusy) setCreateOpen(false);
        }}
      >
        <DialogContent aria-label="新建候选产品" style={{ maxWidth: 640 }}>
          <DialogHeader>
            <DialogTitle>新建候选产品（Candidate）</DialogTitle>
            <DialogDescription>
              新立项产品默认创建为候选产品，后续可通过「转正绑定」关联正式产品主档。
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {createError && (
              <div className="rd-ph-error-box" role="alert">
                {createError}
              </div>
            )}
            <div className="rd-ph-form-grid">
              <label className="rd-ph-field">
                <span>产品编码 *</span>
                <input
                  className="rd-ph-input"
                  aria-label="产品编码"
                  placeholder="例如 PRD-2026-01"
                  value={createCode}
                  onChange={(e) => setCreateCode(e.target.value)}
                  required
                />
              </label>
              <label className="rd-ph-field">
                <span>产品名称 *</span>
                <input
                  className="rd-ph-input"
                  aria-label="产品名称"
                  placeholder="例如 便携声学检测仪二代"
                  value={createName}
                  onChange={(e) => setCreateName(e.target.value)}
                  required
                />
              </label>
              <label className="rd-ph-field">
                <span>归属产品线</span>
                <RdSelect
                  aria-label="归属产品线"
                  value={createLineCode}
                  onValueChange={(next) => {
                    setCreateLineCode(next);
                    setCreateFamilyCode('');
                  }}
                  options={[
                    { value: '', label: '暂未指定产品线' },
                    ...CANONICAL_PRODUCT_LINES.map((l) => ({
                      value: l.lineCode,
                      label: formatCanonicalLineLabel(l.lineCode, canonicalLineMeta.get(l.lineCode)?.displayName),
                    })),
                  ]}
                />
              </label>
              <label className="rd-ph-field">
                <span>归属产品类（可选）</span>
                <RdSelect
                  aria-label="归属产品类"
                  value={createFamilyCode}
                  onValueChange={setCreateFamilyCode}
                  options={createFamilyOptions}
                />
              </label>
              <label className="rd-ph-field">
                <span>初始生命周期阶段</span>
                <RdSelect
                  aria-label="初始生命周期阶段"
                  value={createStage}
                  onValueChange={(next) => setCreateStage(next as ProductLifecycleStage)}
                  options={PRODUCT_LIFECYCLE_STAGES.map((st) => ({
                    value: st,
                    label: LIFECYCLE_STAGE_LABELS[st].label,
                  }))}
                />
              </label>
              <label className="rd-ph-field">
                <span>成熟度（M1–M4）</span>
                <RdSelect
                  aria-label="成熟度"
                  value={createMaturity}
                  onValueChange={setCreateMaturity}
                  options={[
                    { value: '', label: '暂未评定' },
                    ...MATURITY_FILTER_OPTIONS,
                  ]}
                />
              </label>
              <label className="rd-ph-field">
                <span>主 SAP 料号（可选）</span>
                <input
                  className="rd-ph-input"
                  aria-label="主 SAP 料号"
                  placeholder="例如 10010023"
                  value={createSapCode}
                  onChange={(e) => setCreateSapCode(e.target.value)}
                />
              </label>
              <label className="rd-ph-field">
                <span>负责角色</span>
                <input
                  className="rd-ph-input"
                  aria-label="负责角色"
                  value={createOwnerRole}
                  onChange={(e) => setCreateOwnerRole(e.target.value)}
                />
              </label>
            </div>
            <div className="rd-ph-form-actions">
              <Button
                type="button"
                variant="outline"
                disabled={createBusy}
                onClick={() => setCreateOpen(false)}
              >
                取消
              </Button>
              <Button type="submit" disabled={createBusy} data-submit-create-product="true">
                {createBusy ? '创建中…' : '创建候选产品'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Governed Candidate -> Formal Promotion Modal */}
      <Dialog
        open={Boolean(promoteTarget)}
        onOpenChange={(next) => {
          if (!next && !promoteBusy) setPromoteTarget(null);
        }}
      >
        <DialogContent aria-label="候选产品转正绑定" style={{ maxWidth: 640 }}>
          {promoteTarget && (
            <>
              <DialogHeader>
                <DialogTitle>候选产品转正绑定（Formal）</DialogTitle>
                <DialogDescription>
                  目标产品：{promoteTarget.display_name}（{promoteTarget.product_code}）
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handlePromoteSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="rd-ph-callout" data-tone="warn">
                  <span className="rd-ph-card-sub">
                    治理约束：候选产品转正为正式产品时，必须显式绑定规划产品 ID（planning_product_id）或本体实体 ID（ontology_entity_id）至少其一，以确保权威主数据单一来源。
                  </span>
                </div>

                {promoteError && (
                  <div className="rd-ph-error-box" role="alert">
                    {promoteError}
                  </div>
                )}

                <div className="rd-ph-form-grid">
                  <label className="rd-ph-field">
                    <span>规划产品 ID (planning_product_id)</span>
                    <input
                      className="rd-ph-input"
                      aria-label="规划产品 ID"
                      placeholder="例如 PLAN-PRD-001"
                      value={promotePlanningId}
                      onChange={(e) => setPromotePlanningId(e.target.value)}
                    />
                  </label>
                  <label className="rd-ph-field">
                    <span>本体实体 ID (ontology_entity_id)</span>
                    <input
                      className="rd-ph-input"
                      aria-label="本体实体 ID"
                      placeholder="例如 ont_pm_001"
                      value={promoteOntologyId}
                      onChange={(e) => setPromoteOntologyId(e.target.value)}
                    />
                  </label>
                  <label className="rd-ph-field">
                    <span>转正后生命周期阶段</span>
                    <RdSelect
                      aria-label="转正后生命周期阶段"
                      value={promoteStage}
                      onValueChange={(next) => setPromoteStage(next as ProductLifecycleStage)}
                      options={PRODUCT_LIFECYCLE_STAGES.map((st) => ({
                        value: st,
                        label: LIFECYCLE_STAGE_LABELS[st].label,
                      }))}
                    />
                  </label>
                </div>

                <div className="rd-ph-form-actions">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={promoteBusy}
                    onClick={() => setPromoteTarget(null)}
                  >
                    取消
                  </Button>
                  <Button
                    type="submit"
                    disabled={promoteBusy}
                    data-submit-promote-formal="true"
                  >
                    {promoteBusy ? '转正中…' : '确认转正绑定'}
                  </Button>
                </div>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
};
