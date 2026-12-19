import { useProductHubStyles } from './productHubStyles';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  Button,
  StatusPill,
  Switch,
  Table,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  WorkbenchDataCard,
  WorkbenchDataTableToolbar,
  WorkbenchEmpty,
  WorkbenchError,
  WorkbenchFacetedFilter,
  WorkbenchLoading,
  WorkbenchPageHeader,
  type WorkbenchColumn,
} from '@soundworkbench/workbench-kit/patterns';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  FolderTree,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  X,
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
import { Overlay } from '../ui/Overlay';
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
import { ProductThumbImage } from './ProductThumbImage';
import { ProductTreeSsotDrawer, type TreeSsotDrawerTarget } from './ProductTreeSsotDrawer';

import { DetailSheet } from '../components/DetailSheet';
import { ProductReconciliation } from '../components/ProductReconciliation';

export type ProductsDirectoryViewMode = 'tree' | 'list' | 'cards' | 'lifecycle' | 'issues';
export type ProductListDisplayMode = 'hierarchy' | 'flat';

function normalizeDirectoryViewMode(mode?: ProductsDirectoryViewMode): 'list' | 'cards' | 'lifecycle' | 'issues' {
  if (mode === 'cards' || mode === 'lifecycle' || mode === 'issues') return mode;
  return 'list';
}

const PRODUCT_TREE_BASE_LEFT = 10;
const PRODUCT_TREE_INDENT_STEP = 22;

function productTreeGuideX(level: number): number {
  return PRODUCT_TREE_BASE_LEFT + Math.max(0, level) * PRODUCT_TREE_INDENT_STEP + 9.5;
}

interface ProductFusionRow {
  rowKey: string;
  kind: 'line' | 'family' | 'series' | 'product';
  lvl: number;
  outline: string;
  isParent: boolean;
  isCollapsed?: boolean;
  isEmptySeries?: boolean;
  lineNode?: TreeLineNode;
  familyNode?: TreeFamilyNode;
  seriesNode?: TreeSeriesNode;
  product?: RdProductItem;
  depth?: 'line' | 'family' | 'series';
  parentLineCode?: CanonicalLineCode | '__unassigned__';
  parentFamilyCode?: string;
}

interface ProductTreeGuideInfo {
  hasVisibleChildren: boolean;
  stemLeft: number | null;
  passThroughs: Array<{ depth: number; left: number }>;
  elbow: { depth: number; left: number } | null;
}

function computeProductTreeGuides(rows: ProductFusionRow[]): ProductTreeGuideInfo[] {
  const stack: Array<{ index: number; lvl: number }> = [];
  const parentOf: Array<{ index: number; lvl: number } | null> = [];
  const ancestorsOf: Array<Array<{ index: number; lvl: number }>> = [];
  const lastChildIndexOfParent = new Map<number, number>();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    while (stack.length > 0 && stack[stack.length - 1]!.lvl >= row.lvl) {
      stack.pop();
    }
    const parent = stack.length > 0 ? stack[stack.length - 1]! : null;
    parentOf.push(parent);
    ancestorsOf.push([...stack]);
    if (parent) lastChildIndexOfParent.set(parent.index, i);
    stack.push({ index: i, lvl: row.lvl });
  }

  return rows.map((row, i) => {
    const hasVisibleChildren = lastChildIndexOfParent.has(i);
    const parent = parentOf[i];
    const passThroughs: Array<{ depth: number; left: number }> = [];
    for (const anc of ancestorsOf[i]!) {
      const lastIdx = lastChildIndexOfParent.get(anc.index) ?? -1;
      if (i < lastIdx) {
        passThroughs.push({ depth: anc.lvl, left: productTreeGuideX(anc.lvl) });
      }
    }
    return {
      hasVisibleChildren,
      stemLeft: hasVisibleChildren ? productTreeGuideX(row.lvl) : null,
      passThroughs,
      elbow: parent ? { depth: parent.lvl, left: productTreeGuideX(parent.lvl) } : null,
    };
  });
}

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
  return c ? CANONICAL_LINE_MAP[c].displayName : '待归属候选';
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
  const [listDisplayMode, setListDisplayMode] = useState<ProductListDisplayMode>('hierarchy');
  const [hideEmptySeries, setHideEmptySeries] = useState(true);
  const [treeExpandDepth, setTreeExpandDepth] = useState<'line' | 'family' | 'all' | 'none'>('family');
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

  const [collapsedLines, setCollapsedLines] = useState<Record<string, boolean>>({});
  const [collapsedFamilies, setCollapsedFamilies] = useState<Record<string, boolean>>({});
  const [collapsedSeries, setCollapsedSeries] = useState<Record<string, boolean>>({});

  const applyTreeExpandDepth = useCallback((depth: 'line' | 'family' | 'all' | 'none') => {
    setTreeExpandDepth(depth);
    setCollapsedLines({});
    setCollapsedFamilies({});
    setCollapsedSeries({});
  }, []);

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
        label: spec.displayName,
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
  }, [allProducts, unassignedCount]);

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

  const fusionRows = useMemo<ProductFusionRow[]>(() => {
    const out: ProductFusionRow[] = [];
    const defaultLineCollapsed = hasActiveFilters ? false : treeExpandDepth === 'line' || treeExpandDepth === 'none';
    const defaultFamilyCollapsed = hasActiveFilters ? false : treeExpandDepth !== 'all';
    const defaultSeriesCollapsed = hasActiveFilters ? false : treeExpandDepth !== 'all';
    treeLines.forEach((lineNode, lineIdx) => {
      const lineOutline = String(lineIdx + 1);
      const lineKey = `line:${lineNode.lineCode}`;
      const lineCollapsed = collapsedLines[lineNode.lineCode] ?? defaultLineCollapsed;
      const lineHasChildren = lineNode.families.length > 0 || lineNode.directProducts.length > 0;
      out.push({
        rowKey: lineKey,
        kind: 'line',
        lvl: 0,
        outline: lineOutline,
        isParent: lineHasChildren,
        isCollapsed: lineCollapsed,
        lineNode,
      });
      if (lineCollapsed) return;

      let childSeq = 0;
      for (const family of lineNode.families) {
        childSeq += 1;
        const famOutline = `${lineOutline}.${childSeq}`;
        const famKey = `${lineNode.lineCode}:${family.familyCode}`;
        const famCollapsed = collapsedFamilies[famKey] ?? defaultFamilyCollapsed;
        const visibleSeries = hideEmptySeries
          ? family.series.filter((s) => s.models.length > 0)
          : family.series;
        const famHasChildren = visibleSeries.length > 0 || family.directProducts.length > 0;
        out.push({
          rowKey: `family:${famKey}`,
          kind: 'family',
          lvl: 1,
          outline: famOutline,
          isParent: famHasChildren,
          isCollapsed: famCollapsed,
          lineNode,
          familyNode: family,
          parentLineCode: lineNode.lineCode,
        });
        if (famCollapsed) continue;

        let famChildSeq = 0;
        for (const ser of visibleSeries) {
          famChildSeq += 1;
          const serOutline = `${famOutline}.${famChildSeq}`;
          const serKey = `${famKey}:${ser.seriesKey}`;
          const isEmpty = ser.models.length === 0;
          const serCollapsed = collapsedSeries[serKey] ?? defaultSeriesCollapsed;
          out.push({
            rowKey: `series:${serKey}`,
            kind: 'series',
            lvl: 2,
            outline: serOutline,
            isParent: !isEmpty,
            isCollapsed: serCollapsed,
            isEmptySeries: isEmpty,
            lineNode,
            familyNode: family,
            seriesNode: ser,
            parentLineCode: lineNode.lineCode,
            parentFamilyCode: family.familyCode,
          });
          if (!isEmpty && !serCollapsed) {
            ser.models.forEach((product, prodIdx) => {
              out.push({
                rowKey: `product:${resolveProductKey(product)}`,
                kind: 'product',
                lvl: 3,
                outline: `${serOutline}.${prodIdx + 1}`,
                isParent: false,
                product,
                depth: 'series',
                parentLineCode: lineNode.lineCode,
                parentFamilyCode: family.familyCode,
              });
            });
          }
        }

        for (const product of family.directProducts) {
          famChildSeq += 1;
          out.push({
            rowKey: `product:${resolveProductKey(product)}`,
            kind: 'product',
            lvl: 2,
            outline: `${famOutline}.${famChildSeq}`,
            isParent: false,
            product,
            depth: 'family',
            parentLineCode: lineNode.lineCode,
            parentFamilyCode: family.familyCode,
          });
        }
      }

      for (const product of lineNode.directProducts) {
        childSeq += 1;
        out.push({
          rowKey: `product:${resolveProductKey(product)}`,
          kind: 'product',
          lvl: 1,
          outline: `${lineOutline}.${childSeq}`,
          isParent: false,
          product,
          depth: 'line',
          parentLineCode: lineNode.lineCode,
        });
      }
    });
    return out;
  }, [treeLines, collapsedLines, collapsedFamilies, collapsedSeries, hideEmptySeries, treeExpandDepth, hasActiveFilters]);

  const fusionGuides = useMemo(() => computeProductTreeGuides(fusionRows), [fusionRows]);

  const tableColumns: WorkbenchColumn<RdProductItem>[] = useMemo(
    () => ([
      {
        key: 'product',
        header: '产品名称与编码',
        accessor: (row) => row.display_name,
        cell: (row) => (
          <div className="rd-ph-list-product-cell">
            <span className="rd-ph-fusion-thumb">
              <ProductThumbImage
                api={api}
                imageId={resolvePrimaryImageId(row)}
                imageUrl={resolvePrimaryImageUrl(row)}
                productCode={row.product_code}
                hasImage={resolveHasImage(row)}
                size="thumb"
                alt={row.display_name}
              />
            </span>
            <div style={{ minWidth: 0 }}>
              <button
                type="button"
                className="rd-ph-row-link"
                data-open-product={resolveProductKey(row)}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenProduct(resolveProductKey(row));
                }}
              >
                <span>{row.display_name}</span>
                <ArrowUpRight size={13} aria-hidden="true" />
              </button>
              {(!isInternalProductCode(row.product_code) || row.primary_sap_code) && (
                <div className="rd-ph-code-mono">
                  {!isInternalProductCode(row.product_code) && (
                    <button
                      type="button"
                      className="rd-ph-row-link"
                      style={{ fontSize: 'inherit', fontWeight: 400, color: 'inherit' }}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenProduct(resolveProductKey(row));
                      }}
                    >
                      {row.product_code}
                    </button>
                  )}
                  {row.primary_sap_code
                    ? `${!isInternalProductCode(row.product_code) ? ' · ' : ''}SAP ${row.primary_sap_code}`
                    : ''}
                </div>
              )}
            </div>
          </div>
        ),
      },
      {
        key: 'line',
        header: '产品线',
        accessor: (row) => resolveCleanLineLabel(row),
        cell: (row) => <span className="rd-col-nowrap">{resolveCleanLineLabel(row)}</span>,
      },
      {
        key: 'taxonomy',
        header: '分类层级',
        cell: (row) => <span className="rd-col-nowrap">{resolveTaxonomyLabel(row)}</span>,
      },
      {
        key: 'stage',
        header: '生命周期与成熟度',
        accessor: (row) => row.lifecycle_stage,
        cell: (row) => {
          const kindMeta = LIFECYCLE_KIND_LABELS[row.lifecycle_kind];
          const stageMeta = LIFECYCLE_STAGE_LABELS[row.lifecycle_stage];
          return (
            <div className="rd-ph-meta-chips">
              <StatusPill tone={kindMeta.tone}>{kindMeta.label}</StatusPill>
              <StatusPill tone={stageMeta.tone}>{stageMeta.label}</StatusPill>
              {renderMaturityPill(row)}
            </div>
          );
        },
      },
      {
        key: 'versions',
        header: '产品版本',
        cell: (row) => renderVersionBadges(row),
      },
      {
        key: 'projects',
        header: '绑定研发项目',
        cell: (row) => renderProjectLinkBadge(row),
      },
      {
        key: 'qualityEol',
        header: '质量与退市状态',
        cell: (row) => renderQualityAndEol(row),
      },
      {
        key: 'actions',
        header: '操作',
        cell: (row) => (
          <div className="rd-ph-meta-chips">
            {canWrite && (
              <Button
                size="sm"
                variant="ghost"
                data-edit-product={row.product_code}
                onClick={(e) => {
                  e.stopPropagation();
                  setDrawerTarget({ kind: 'product', product: row });
                }}
              >
                编辑
              </Button>
            )}
            {canWrite && row.lifecycle_kind === 'candidate' && row.id !== null && (
              <Button
                size="sm"
                variant="ghost"
                data-promote-product={row.product_code}
                onClick={(e) => {
                  e.stopPropagation();
                  openPromoteModal(row);
                }}
              >
                <ShieldCheck size={13} aria-hidden="true" />
                <span>转正绑定</span>
              </Button>
            )}
          </div>
        ),
      },
    ] satisfies WorkbenchColumn<RdProductItem>[]).filter(col => canWrite || col.key !== 'actions'),
    [api, canWrite, onOpenProduct, versionTrackStats],
  );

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
        ) : (
        <WorkbenchDataCard
          toolbar={
            <WorkbenchDataTableToolbar
              search={{
                'aria-label': '搜索产品',
                placeholder: '搜索产品名称、编码、产品类、系列、标签或 SAP 料号',
                value: query,
                onChange: (e) => setQuery(e.target.value),
              }}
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
              hasActiveFilters={hasActiveFilters}
              onReset={resetFilters}
              actions={
                viewMode === 'list' ? (
                  <div className="rd-ph-list-controls">
                    {listDisplayMode === 'hierarchy' && (
                      <>
                        <div
                          className="rd-ph-mode-seg"
                          role="group"
                          aria-label="目录展开层级"
                          data-tree-depth-controls="true"
                        >
                          <button
                            type="button"
                            aria-pressed={treeExpandDepth === 'line'}
                            data-tree-depth="line"
                            onClick={() => applyTreeExpandDepth('line')}
                          >
                            产线
                          </button>
                          <button
                            type="button"
                            aria-pressed={treeExpandDepth === 'family'}
                            data-tree-depth="family"
                            onClick={() => applyTreeExpandDepth('family')}
                          >
                            品类
                          </button>
                          <button
                            type="button"
                            aria-pressed={treeExpandDepth === 'all'}
                            data-tree-depth="all"
                            onClick={() => applyTreeExpandDepth('all')}
                          >
                            全展
                          </button>
                          <button
                            type="button"
                            aria-pressed={treeExpandDepth === 'none'}
                            data-tree-depth="none"
                            onClick={() => applyTreeExpandDepth('none')}
                          >
                            全收
                          </button>
                        </div>
                        <label className="rd-ph-hide-empty-toggle">
                          <Switch
                            checked={hideEmptySeries}
                            onCheckedChange={setHideEmptySeries}
                            aria-label="隐藏空系列"
                            data-hide-empty-series="true"
                          />
                          <span>隐藏空系列</span>
                        </label>
                      </>
                    )}
                    <div
                      className="rd-ph-mode-seg"
                      role="group"
                      aria-label="列表展示模式"
                      data-list-display-toggle="true"
                    >
                      <button
                        type="button"
                        aria-pressed={listDisplayMode === 'hierarchy'}
                        data-list-display-mode="hierarchy"
                        onClick={() => setListDisplayMode('hierarchy')}
                      >
                        层级
                      </button>
                      <button
                        type="button"
                        aria-pressed={listDisplayMode === 'flat'}
                        data-list-display-mode="flat"
                        onClick={() => setListDisplayMode('flat')}
                      >
                        平铺
                      </button>
                    </div>
                  </div>
                ) : undefined
              }
            />
          }
          footerSummary={
            !loading && !error ? (
              <span>
                共 {filteredProducts.length} / {allProducts.length} 款产品 · 5 条产品线
              </span>
            ) : undefined
          }
          footer={
            !loading && !error ? (
              <span>财务实绩隔离：{catalog?.financialsRestricted ? '工程脱敏视图' : '经营完整视图'}</span>
            ) : undefined
          }
        >
          {loading ? (
            <WorkbenchLoading message="正在加载产品目录…" />
          ) : error ? (
            <WorkbenchError message={error} retryLabel="重试" onRetry={() => void loadData()} />
          ) : (
            <>
              {/* 1. Merged List Tab: 6-Column Fusion Tree Table (Default) + Flat Table Toggle */}
              <TabsContent value="list">
                <div data-products-view="list" data-products-list-mode={listDisplayMode}>
                  {listDisplayMode === 'hierarchy' ? (
                    hasActiveFilters && filteredProducts.length === 0 ? (
                      <WorkbenchEmpty message="当前筛选条件下暂无产品记录" />
                    ) : (
                      <div className="rd-ph-fusion-wrap">
                        <Table
                          className="rd-ph-fusion-table"
                          aria-label="产品目录树表"
                          data-products-fusion-tree="true"
                        >
                          <thead>
                            <tr>
                              <th className="rd-ph-outline-head">大纲</th>
                              <th>产品目录</th>
                              <th>分类层级</th>
                              <th>状态与成熟度</th>
                              <th>版本与项目</th>
                              <th>质量与操作</th>
                            </tr>
                          </thead>
                          <tbody>
                            {fusionRows.map((row, idx) => {
                              const guide = fusionGuides[idx]!;
                              const contentPadLeft =
                                PRODUCT_TREE_BASE_LEFT + row.lvl * PRODUCT_TREE_INDENT_STEP;
                              const isProduct = row.kind === 'product' && Boolean(row.product);
                              const product = row.product;
                              const productKey = product ? resolveProductKey(product) : '';
                              const isSelected =
                                isProduct &&
                                previewProduct !== null &&
                                resolveProductKey(previewProduct) === productKey;

                                const handleToggle = (e: React.MouseEvent) => {
                                  e.stopPropagation();
                                  const nextCollapsed = !row.isCollapsed;
                                  if (row.kind === 'line' && row.lineNode) {
                                    const lc = row.lineNode.lineCode;
                                    setCollapsedLines((prev) => ({ ...prev, [lc]: nextCollapsed }));
                                  } else if (row.kind === 'family' && row.familyNode && row.parentLineCode) {
                                    const fk = `${row.parentLineCode}:${row.familyNode.familyCode}`;
                                    setCollapsedFamilies((prev) => ({ ...prev, [fk]: nextCollapsed }));
                                  } else if (
                                    row.kind === 'series' &&
                                    row.seriesNode &&
                                    row.parentLineCode &&
                                    row.parentFamilyCode
                                  ) {
                                    const sk = `${row.parentLineCode}:${row.parentFamilyCode}:${row.seriesNode.seriesKey}`;
                                    setCollapsedSeries((prev) => ({ ...prev, [sk]: nextCollapsed }));
                                  }
                                };

                              const rowClass = [
                                row.kind !== 'product' ? 'rd-ph-tree-row--group' : '',
                                row.isEmptySeries ? 'rd-ph-tree-row--empty-series' : '',
                              ]
                                .filter(Boolean)
                                .join(' ');

                              return (
                                <tr
                                  key={row.rowKey}
                                  className={rowClass || undefined}
                                  data-clickable={isProduct ? 'true' : undefined}
                                  data-selected={isSelected ? 'true' : undefined}
                                  data-product-line-group={
                                    row.kind === 'line' ? row.lineNode?.lineCode : undefined
                                  }
                                  data-product-family-group={
                                    row.kind === 'family' ? row.familyNode?.familyCode : undefined
                                  }
                                  data-product-series-group={
                                    row.kind === 'series' ? row.seriesNode?.seriesKey : undefined
                                  }
                                  data-empty-series-row={
                                    row.isEmptySeries ? row.seriesNode?.seriesKey : undefined
                                  }
                                  data-depth={row.depth}
                                  data-product-card={product?.product_code}
                                  onClick={
                                    isProduct && product
                                      ? () => setPreviewProduct(product)
                                      : undefined
                                  }
                                >
                                  <td
                                    className={`rd-ph-outline-cell${row.isParent ? ' is-parent' : ''}`}
                                  >
                                    {row.outline}
                                  </td>
                                  <td className="tree-cell">
                                    <div className="tree-guides" aria-hidden="true">
                                      {guide.passThroughs.map((pass) => (
                                        <span
                                          key={pass.depth}
                                          className="tree-guide-pass"
                                          style={{ left: `${pass.left}px` }}
                                        />
                                      ))}
                                      {guide.elbow && (
                                        <span
                                          className="tree-guide-elbow"
                                          style={{
                                            left: `${guide.elbow.left}px`,
                                            width: `${Math.max(8, contentPadLeft - guide.elbow.left)}px`,
                                          }}
                                        />
                                      )}
                                      {guide.stemLeft !== null && (
                                        <span
                                          className="tree-guide-stem"
                                          style={{ left: `${guide.stemLeft}px` }}
                                        />
                                      )}
                                    </div>
                                    <div
                                      className="tree-content"
                                      style={{ paddingLeft: `${contentPadLeft}px` }}
                                    >
                                      {row.isParent ? (
                                        <button
                                          type="button"
                                          className="rd-ph-fusion-toggle"
                                          aria-expanded={!row.isCollapsed}
                                          aria-label={row.isCollapsed ? '展开' : '折叠'}
                                          onClick={handleToggle}
                                        >
                                          {row.isCollapsed ? (
                                            <ChevronRight size={14} aria-hidden="true" />
                                          ) : (
                                            <ChevronDown size={14} aria-hidden="true" />
                                          )}
                                        </button>
                                      ) : (
                                        <span
                                          style={{
                                            width: 20,
                                            height: 20,
                                            flexShrink: 0,
                                            display: 'inline-block',
                                          }}
                                        />
                                      )}

                                      {row.kind === 'line' && row.lineNode && (
                                        <>
                                          <FolderTree size={14} aria-hidden="true" />
                                          <strong>{row.lineNode.label}</strong>
                                        </>
                                      )}

                                      {row.kind === 'family' && row.familyNode && (
                                        <span style={{ fontWeight: 600 }}>
                                          {row.familyNode.displayName}
                                        </span>
                                      )}

                                      {row.kind === 'series' && row.seriesNode && (
                                        <>
                                          <span
                                            style={{
                                              fontWeight: row.isEmptySeries ? 400 : 500,
                                              color: row.isEmptySeries
                                                ? 'var(--muted-foreground)'
                                                : 'var(--foreground)',
                                            }}
                                          >
                                            {row.seriesNode.displayName}
                                          </span>
                                          {row.seriesNode.inResearch && (
                                            <StatusPill tone="info">在研系列</StatusPill>
                                          )}
                                        </>
                                      )}

                                      {isProduct && product && (
                                        <>
                                          <span className="rd-ph-fusion-thumb">
                                            <ProductThumbImage
                                              api={api}
                                              imageId={resolvePrimaryImageId(product)}
                                              imageUrl={resolvePrimaryImageUrl(product)}
                                              productCode={product.product_code}
                                              hasImage={resolveHasImage(product)}
                                              size="thumb"
                                              alt={product.display_name}
                                            />
                                          </span>
                                          <div style={{ minWidth: 0 }}>
                                            <div className="rd-ph-meta-chips">
                                              <button
                                                type="button"
                                                className="rd-ph-row-link"
                                                data-open-product={productKey}
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  onOpenProduct(productKey);
                                                }}
                                              >
                                                <span>{product.display_name}</span>
                                                <ArrowUpRight size={13} aria-hidden="true" />
                                              </button>
                                              {!isInternalProductCode(product.product_code) && (
                                                <button
                                                  type="button"
                                                  className="rd-ph-row-link rd-ph-code-mono"
                                                  data-open-product-code={product.product_code}
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    onOpenProduct(productKey);
                                                  }}
                                                >
                                                  {product.product_code}
                                                </button>
                                              )}
                                              {product.primary_sap_code && (
                                                <span className="rd-ph-code-mono">
                                                  SAP {product.primary_sap_code}
                                                </span>
                                              )}
                                            </div>
                                            {resolveProductSpecSummary(product) && (
                                              <div
                                                className="rd-ph-spec-line"
                                                data-product-spec-summary="true"
                                                title={resolveProductSpecSummary(product)}
                                              >
                                                {resolveProductSpecSummary(product)}
                                              </div>
                                            )}
                                          </div>
                                        </>
                                      )}
                                    </div>
                                  </td>

                                  <td>
                                    {row.kind === 'line' && (
                                      <span className="rd-col-nowrap" style={{ color: 'var(--muted-foreground)' }}>
                                        产品线
                                      </span>
                                    )}
                                    {row.kind === 'family' && (
                                      <span className="rd-col-nowrap" style={{ color: 'var(--muted-foreground)' }}>
                                        产品类
                                      </span>
                                    )}
                                    {row.kind === 'series' && (
                                      <span className="rd-col-nowrap" style={{ color: 'var(--muted-foreground)' }}>
                                        产品系列
                                      </span>
                                    )}
                                    {isProduct && product && (
                                      <span className="rd-col-nowrap">
                                        {resolveTaxonomyLabel(product)}
                                      </span>
                                    )}
                                  </td>

                                  <td>
                                    {row.kind === 'line' && row.lineNode && (
                                      <div className="rd-ph-meta-chips">
                                        {row.lineNode.families.length > 0 && (
                                          <StatusPill tone="neutral">
                                            {row.lineNode.families.length} 个产品类
                                          </StatusPill>
                                        )}
                                        <StatusPill tone="info">
                                          {row.lineNode.totalCount} 款产品
                                        </StatusPill>
                                      </div>
                                    )}
                                    {row.kind === 'family' && row.familyNode && (
                                      <div className="rd-ph-meta-chips">
                                        {row.familyNode.series.length > 0 && (
                                          <StatusPill tone="neutral">
                                            {row.familyNode.series.length} 个系列
                                          </StatusPill>
                                        )}
                                        <StatusPill tone="neutral">
                                          {row.familyNode.directProducts.length +
                                            row.familyNode.series.reduce(
                                              (sum, s) => sum + s.models.length,
                                              0,
                                            )}{' '}
                                          款
                                        </StatusPill>
                                      </div>
                                    )}
                                    {row.kind === 'series' && row.seriesNode && (
                                      <StatusPill tone="neutral">
                                        {row.seriesNode.models.length} 款
                                      </StatusPill>
                                    )}
                                    {isProduct && product && (
                                      <div className="rd-ph-meta-chips">
                                        <StatusPill
                                          tone={LIFECYCLE_KIND_LABELS[product.lifecycle_kind].tone}
                                        >
                                          {LIFECYCLE_KIND_LABELS[product.lifecycle_kind].label}
                                        </StatusPill>
                                        <StatusPill
                                          tone={LIFECYCLE_STAGE_LABELS[product.lifecycle_stage].tone}
                                        >
                                          {LIFECYCLE_STAGE_LABELS[product.lifecycle_stage].label}
                                        </StatusPill>
                                        {renderMaturityPill(product)}
                                      </div>
                                    )}
                                  </td>

                                  <td>
                                    {row.isEmptySeries ? (
                                      <span
                                        style={{
                                          fontSize: 12,
                                          color: 'var(--muted-foreground)',
                                        }}
                                      >
                                        暂无产品型号
                                      </span>
                                    ) : isProduct && product ? (
                                      <div className="rd-ph-meta-chips">
                                        {renderVersionBadges(product)}
                                        {renderProjectLinkBadge(product)}
                                      </div>
                                    ) : (
                                      <span style={{ color: 'var(--muted-foreground)' }}>—</span>
                                    )}
                                  </td>

                                  <td>
                                    {row.kind === 'line' &&
                                      canWrite &&
                                      row.lineNode &&
                                      row.lineNode.lineCode !== '__unassigned__' && (
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="ghost"
                                          data-add-family-for={row.lineNode.lineCode}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setDrawerTarget({
                                              kind: 'family',
                                              lineCode: row.lineNode!.lineCode as CanonicalLineCode,
                                            });
                                          }}
                                        >
                                          <Plus size={12} aria-hidden="true" />
                                          <span>产品类</span>
                                        </Button>
                                      )}
                                    {row.kind === 'family' &&
                                      canWrite &&
                                      row.familyNode &&
                                      row.parentLineCode &&
                                      row.parentLineCode !== '__unassigned__' && (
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
                                                familyCode: row.familyNode!.familyCode,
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
                                                  allFamilies.find(
                                                    (f) =>
                                                      f.family_code === row.familyNode!.familyCode,
                                                  ) ?? {
                                                    canonical_line_code: row.parentLineCode!,
                                                    family_code: row.familyNode!.familyCode,
                                                    display_name: row.familyNode!.displayName,
                                                    status: row.familyNode!.status ?? 'active',
                                                    note: row.familyNode!.note,
                                                    lock_version: row.familyNode!.lockVersion,
                                                  },
                                              });
                                            }}
                                          >
                                            <Pencil size={12} aria-hidden="true" />
                                          </Button>
                                        </div>
                                      )}
                                    {row.kind === 'series' &&
                                      canWrite &&
                                      row.seriesNode &&
                                      row.parentLineCode &&
                                      row.parentFamilyCode &&
                                      row.parentLineCode !== '__unassigned__' && (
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
                                              familyCode: row.parentFamilyCode!,
                                              series:
                                                allSeries.find(
                                                  (s) =>
                                                    s.series_key === row.seriesNode!.seriesKey,
                                                ) ?? {
                                                  canonical_line_code: row.parentLineCode!,
                                                  family_code: row.parentFamilyCode!,
                                                  series_key: row.seriesNode!.seriesKey,
                                                  display_name: row.seriesNode!.displayName,
                                                  status: row.seriesNode!.status ?? 'active',
                                                  in_research: row.seriesNode!.inResearch,
                                                  note: row.seriesNode!.note,
                                                  lock_version: row.seriesNode!.lockVersion,
                                                },
                                            });
                                          }}
                                        >
                                          <Pencil size={12} aria-hidden="true" />
                                        </Button>
                                      )}
                                    {isProduct && product && (
                                      <div className="rd-ph-meta-chips">
                                        {renderQualityAndEol(product)}
                                        {canWrite && (
                                          <Button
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
                                        {canWrite &&
                                          product.lifecycle_kind === 'candidate' &&
                                          product.id !== null && (
                                            <Button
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
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </Table>
                      </div>
                    )
                  ) : filteredProducts.length === 0 ? (
                    <WorkbenchEmpty message="当前筛选条件下暂无产品" />
                  ) : (
                    <div className="rd-ph-fusion-wrap">
                      <Table
                        className="rd-ph-fusion-table"
                        aria-label="产品主档清单"
                        data-products-flat-table="true"
                      >
                        <thead>
                          <tr>
                            {tableColumns.map((col) => (
                              <th key={col.key}>{col.header}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {filteredProducts.map((row) => {
                            const rk = resolveProductKey(row);
                            const isSelected =
                              previewProduct !== null &&
                              resolveProductKey(previewProduct) === rk;
                            return (
                              <tr
                                key={rk}
                                data-clickable="true"
                                data-selected={isSelected ? 'true' : undefined}
                                data-product-card={row.product_code}
                                onClick={() => setPreviewProduct(row)}
                              >
                                {tableColumns.map((col) => (
                                  <td key={col.key}>{col.cell(row)}</td>
                                ))}
                              </tr>
                            );
                          })}
                        </tbody>
                      </Table>
                    </div>
                  )}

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

              {/* 3. Responsive 4:3 Controlled-Image Card View */}
              <TabsContent value="cards">
                <div data-products-view="cards">
                  {filteredProducts.length === 0 ? (
                    <WorkbenchEmpty message="当前筛选条件下暂无产品记录" />
                  ) : (
                    <div className="rd-ph-card-grid">
                      {filteredProducts.map((product) => {
                        const key = resolveProductKey(product);
                        const stageMeta = LIFECYCLE_STAGE_LABELS[product.lifecycle_stage];
                        const lineText = resolveCleanLineLabel(product);
                        const pathText = [
                          lineText,
                          product.family_name || product.family_code,
                          product.series_name || product.series_key,
                        ]
                          .filter(Boolean)
                          .join(' · ');
                        const tags = resolveProductTags(product);
                        const specSummary = resolveProductSpecSummary(product);

                        return (
                          <article
                            key={key}
                            className="rd-ph-product-tile"
                            data-product-card-tile={product.product_code}
                            style={{ cursor: 'pointer' }}
                            tabIndex={0}
                            aria-label={`预览 ${product.display_name}`}
                            onClick={(event) => {
                              if (!(event.target as Element).closest('button, a')) setPreviewProduct(product);
                            }}
                            onKeyDown={(event) => {
                              if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                                event.preventDefault();
                                setPreviewProduct(product);
                              }
                            }}
                          >
                            <ProductThumbImage
                              api={api}
                              imageId={resolvePrimaryImageId(product)}
                              imageUrl={resolvePrimaryImageUrl(product)}
                              productCode={product.product_code}
                              hasImage={resolveHasImage(product)}
                              size="card"
                              alt={product.display_name}
                            />
                            <div className="rd-ph-product-tile-body">
                              <button
                                type="button"
                                className="rd-ph-row-link"
                                data-open-product={key}
                                onClick={() => onOpenProduct(key)}
                              >
                                <span>{product.display_name}</span>
                                <ArrowUpRight size={13} aria-hidden="true" />
                              </button>
                              {(!isInternalProductCode(product.product_code) || product.primary_sap_code) && (
                                <div className="rd-ph-code-mono">
                                  {!isInternalProductCode(product.product_code) ? product.product_code : ''}
                                  {product.primary_sap_code
                                    ? `${!isInternalProductCode(product.product_code) ? ' · ' : ''}SAP ${product.primary_sap_code}`
                                    : ''}
                                </div>
                              )}
                              <div className="rd-ph-card-sub">{pathText}</div>
                              <div className="rd-ph-meta-chips">
                                <StatusPill tone={stageMeta.tone}>{stageMeta.label}</StatusPill>
                                {renderMaturityPill(product)}
                                {tags.slice(0, 2).map((tag) => (
                                  <span key={tag} className="rd-ph-tag-chip">
                                    {tag}
                                  </span>
                                ))}
                              </div>
                              {specSummary && (
                                <div className="rd-ph-spec-line" title={specSummary}>
                                  {specSummary}
                                </div>
                              )}
                            </div>
                            <div className="rd-ph-product-tile-foot">
                              {renderVersionBadges(product)}
                              {canWrite && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  data-edit-product={product.product_code}
                                  onClick={() => {
                                    setPreviewProduct(null);
                                    setDrawerTarget({ kind: 'product', product });
                                  }}
                                >
                                  编辑
                                </Button>
                              )}
                            </div>
                          </article>
                        );
                      })}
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
        </WorkbenchDataCard>
        )}
      </Tabs>

      {/* Plan B Right Quick-Preview Drawer */}
      <DetailSheet
        open={Boolean(previewProduct)}
        swapKey={previewProduct ? `product-preview:${resolveProductKey(previewProduct)}` : 'product-preview:closed'}
        title={previewProduct?.display_name ?? ''}
        subtitle={
          previewProduct
            ? `${!isInternalProductCode(previewProduct.product_code) ? `${previewProduct.product_code} · ` : ''}${resolveCleanLineLabel(previewProduct)}`
            : ''
        }
        onRequestClose={() => setPreviewProduct(null)}
        body={
          previewProduct ? (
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
          ) : null
        }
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
          ) : null
        }
      />

      {/* SSOT Tree Node & Product Metadata Maintenance Drawer */}
      {canWrite && drawerTarget && (
        <ProductTreeSsotDrawer
          api={api}
          target={drawerTarget}
          families={allFamilies}
          series={allSeries}
          onClose={() => setDrawerTarget(null)}
          onSaved={handleSsotSaved}
        />
      )}

      {/* Create Candidate Product Modal */}
      {createOpen && (
        <Overlay
          aria-label="新建候选产品"
          className="rd-ph-modal-backdrop"
          dismissOnBackdrop
          onRequestClose={() => !createBusy && setCreateOpen(false)}
        >
          <form className="rd-ph-modal" onSubmit={handleCreateSubmit}>
            <div className="rd-ph-card-head">
              <div>
                <h3 className="rd-ph-card-title">新建候选产品（Candidate）</h3>
                <div className="rd-ph-card-sub">
                  新立项产品默认创建为候选产品，后续可通过「转正绑定」关联正式产品主档。
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label="关闭弹窗"
                onClick={() => setCreateOpen(false)}
              >
                <X size={15} aria-hidden="true" />
              </Button>
            </div>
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
                      label: l.displayName,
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
        </Overlay>
      )}

      {/* Governed Candidate -> Formal Promotion Modal */}
      {promoteTarget && (
        <Overlay
          aria-label="候选产品转正绑定"
          className="rd-ph-modal-backdrop"
          dismissOnBackdrop
          onRequestClose={() => !promoteBusy && setPromoteTarget(null)}
        >
          <form className="rd-ph-modal" onSubmit={handlePromoteSubmit}>
            <div className="rd-ph-card-head">
              <div>
                <h3 className="rd-ph-card-title">候选产品转正绑定（Formal）</h3>
                <div className="rd-ph-card-sub">
                  目标产品：{promoteTarget.display_name}（{promoteTarget.product_code}）
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label="关闭弹窗"
                onClick={() => setPromoteTarget(null)}
              >
                <X size={15} aria-hidden="true" />
              </Button>
            </div>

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
        </Overlay>
      )}
    </section>
  );
};
