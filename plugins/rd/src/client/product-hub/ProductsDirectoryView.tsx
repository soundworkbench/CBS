import { useProductHubStyles } from './productHubStyles';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  Button,
  StatusPill,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  WorkbenchDataTable,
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

import { ProductReconciliation } from '../components/ProductReconciliation';

export type ProductsDirectoryViewMode = 'tree' | 'list' | 'cards' | 'lifecycle' | 'issues';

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

const IDENTITY_SOURCE_LABELS: Record<RdProductRecord['identity_source'], string> = {
  merged: '权威融合',
  ontology: '本体权威',
  planning: '规划权威',
  rd_products: '研发主档',
};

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

function resolveHasImage(p: RdProductItem): boolean {
  return Boolean(resolvePrimaryImageId(p) || p.has_image || p.hasImage);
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
  initialViewMode = 'tree',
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

  const [viewMode, setViewMode] = useState<ProductsDirectoryViewMode>(initialViewMode);
  useEffect(() => setViewMode(initialViewMode), [initialViewMode]);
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
        label: `${spec.lineCode}/${spec.shortPrefix} ${spec.shortName}`,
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

      const sourceRaw = meta?.source ?? serverNode?.source;
      const sourceLabel =
        sourceRaw === 'merged'
          ? '本体/规划融合'
          : sourceRaw === 'ontology'
            ? '本体权威'
            : sourceRaw === 'planning'
              ? '规划权威'
              : '权威目录';

      result.push({
        lineCode: code,
        label: formatCanonicalLineLabel(code, meta?.displayName ?? serverNode?.displayName ?? spec.shortName),
        sourceLabel,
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

  const renderTreeModelRow = (product: RdProductItem, depth: 'line' | 'family' | 'series') => {
    const key = resolveProductKey(product);
    const kindMeta = LIFECYCLE_KIND_LABELS[product.lifecycle_kind];
    const stageMeta = LIFECYCLE_STAGE_LABELS[product.lifecycle_stage];
    const tags = resolveProductTags(product);
    const specSummary = resolveProductSpecSummary(product);
    const primaryImageId = resolvePrimaryImageId(product);
    const hasImage = resolveHasImage(product);

    return (
      <div
        key={key}
        className="rd-ph-tree-row"
        data-depth={depth}
        data-product-card={product.product_code}
      >
        <ProductThumbImage
          api={api}
          imageId={primaryImageId}
          productCode={product.product_code}
          hasImage={hasImage}
          size="thumb"
          alt={product.display_name}
        />
        <div style={{ minWidth: 0 }}>
          <div className="rd-ph-meta-chips">
            <button
              type="button"
              className="rd-ph-row-link"
              data-open-product={key}
              onClick={() => onOpenProduct(key)}
            >
              <span>{product.display_name}</span>
              <ArrowUpRight size={13} aria-hidden="true" />
            </button>
            <StatusPill tone={kindMeta.tone}>{kindMeta.label}</StatusPill>
            <StatusPill tone={stageMeta.tone}>{stageMeta.label}</StatusPill>
            {renderMaturityPill(product)}
            {tags.slice(0, 3).map((tag) => (
              <span key={tag} className="rd-ph-tag-chip">
                {tag}
              </span>
            ))}
          </div>
          <div className="rd-ph-code-mono">
            {product.product_code} · {IDENTITY_SOURCE_LABELS[product.identity_source]}
            {product.primary_sap_code ? ` · SAP ${product.primary_sap_code}` : ''}
          </div>
          {specSummary && (
            <div className="rd-ph-spec-line" data-product-spec-summary="true" title={specSummary}>
              {specSummary}
            </div>
          )}
        </div>
        <div>{renderVersionBadges(product)}</div>
        <div>{renderProjectLinkBadge(product)}</div>
        <div>{renderQualityAndEol(product)}</div>
        <div className="rd-ph-meta-chips">
          {canWrite && (
            <Button
              size="sm"
              variant="ghost"
              data-edit-product={product.product_code}
              onClick={() => setDrawerTarget({ kind: 'product', product })}
            >
              <Pencil size={12} aria-hidden="true" />
              <span>编辑</span>
            </Button>
          )}
          {canWrite && product.lifecycle_kind === 'candidate' && product.id !== null && (
            <Button
              size="sm"
              variant="outline"
              data-promote-product={product.product_code}
              onClick={() => openPromoteModal(product)}
            >
              <ShieldCheck size={13} aria-hidden="true" />
              <span>转正绑定</span>
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => onOpenProduct(key)}>
            查看详情
          </Button>
        </div>
      </div>
    );
  };

  const tableColumns: WorkbenchColumn<RdProductItem>[] = useMemo(
    () => [
      {
        key: 'product',
        header: '产品名称与编码',
        accessor: (row) => row.display_name,
        cell: (row) => (
          <div className="rd-ph-list-product-cell">
            <ProductThumbImage
              api={api}
              imageId={resolvePrimaryImageId(row)}
              productCode={row.product_code}
              hasImage={resolveHasImage(row)}
              size="thumb"
              alt={row.display_name}
            />
            <div style={{ minWidth: 0 }}>
              <button
                type="button"
                className="rd-ph-row-link"
                data-open-product={resolveProductKey(row)}
                onClick={() => onOpenProduct(resolveProductKey(row))}
              >
                <span>{row.display_name}</span>
                <ArrowUpRight size={13} aria-hidden="true" />
              </button>
              <div className="rd-ph-code-mono">
                {row.product_code}
                {row.primary_sap_code ? ` · SAP ${row.primary_sap_code}` : ''}
              </div>
            </div>
          </div>
        ),
      },
      {
        key: 'line',
        header: '产品线',
        accessor: (row) => {
          const c = resolveProductCanonicalLine(row);
          return c ? `${c}/${CANONICAL_LINE_MAP[c].shortPrefix} ${CANONICAL_LINE_MAP[c].shortName}` : '待归属候选';
        },
        cell: (row) => {
          const c = resolveProductCanonicalLine(row);
          const lineLabel = c
            ? `${c}/${CANONICAL_LINE_MAP[c].shortPrefix} ${CANONICAL_LINE_MAP[c].shortName}`
            : '待归属候选';
          return <span className="rd-col-nowrap">{lineLabel}</span>;
        },
      },
      {
        key: 'taxonomy',
        header: '分类层级',
        cell: (row) => {
          const pathParts = [row.family_name || row.family_code, row.series_name || row.series_key]
            .filter(Boolean)
            .join(' · ');
          return (
            <span className="rd-col-nowrap">
              {pathParts || IDENTITY_SOURCE_LABELS[row.identity_source]}
            </span>
          );
        },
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
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onOpenProduct(resolveProductKey(row))}
            >
              详情
            </Button>
            {canWrite && (
              <Button
                size="sm"
                variant="ghost"
                data-edit-product={row.product_code}
                onClick={() => setDrawerTarget({ kind: 'product', product: row })}
              >
                编辑
              </Button>
            )}
            {canWrite && row.lifecycle_kind === 'candidate' && row.id !== null && (
              <Button
                size="sm"
                variant="outline"
                data-promote-product={row.product_code}
                onClick={() => openPromoteModal(row)}
              >
                <ShieldCheck size={13} aria-hidden="true" />
                <span>转正绑定</span>
              </Button>
            )}
          </div>
        ),
      },
    ],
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
        onValueChange={(next) => setViewMode(next as ProductsDirectoryViewMode)}
      >
        <TabsList aria-label="产品目录视图" data-variant="pill">
          <TabsTrigger value="tree" data-products-tab="tree">
            产品树
          </TabsTrigger>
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
        <section className="rd-ph-sheet">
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
          />

          {loading ? (
            <WorkbenchLoading message="正在加载权威产品目录…" />
          ) : error ? (
            <WorkbenchError message={error} retryLabel="重试" onRetry={() => void loadData()} />
          ) : (
            <>
              {/* 1. 4-Level 5-Line Collapsible Product Tree */}
              <TabsContent value="tree">
                <div className="rd-ph-tree" data-products-view="tree">
                  {hasActiveFilters && filteredProducts.length === 0 ? (
                    <WorkbenchEmpty message="当前筛选条件下暂无产品记录" />
                  ) : (
                    treeLines.map((lineNode) => {
                      const lineCollapsed = Boolean(collapsedLines[lineNode.lineCode]);
                      const isCanonical = lineNode.lineCode !== '__unassigned__';
                      return (
                        <div
                          key={lineNode.lineCode}
                          className="rd-ph-line-group"
                          data-product-line-group={lineNode.lineCode}
                        >
                          <div className="rd-ph-line-header">
                            <button
                              type="button"
                              className="rd-ph-family-toggle"
                              aria-expanded={!lineCollapsed}
                              onClick={() =>
                                setCollapsedLines((prev) => ({
                                  ...prev,
                                  [lineNode.lineCode]: !lineCollapsed,
                                }))
                              }
                            >
                              {lineCollapsed ? (
                                <ChevronRight size={15} aria-hidden="true" />
                              ) : (
                                <ChevronDown size={15} aria-hidden="true" />
                              )}
                              <FolderTree size={14} aria-hidden="true" />
                              <span>{lineNode.label}</span>
                            </button>
                            <span className="rd-ph-line-header-right">
                              <StatusPill tone="neutral">{lineNode.sourceLabel}</StatusPill>
                              {lineNode.families.length > 0 && (
                                <StatusPill tone="neutral">
                                  {lineNode.families.length} 个产品类
                                </StatusPill>
                              )}
                              <StatusPill tone="info">{lineNode.totalCount} 款产品</StatusPill>
                              {canWrite && isCanonical && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  data-add-family-for={lineNode.lineCode}
                                  onClick={() =>
                                    setDrawerTarget({
                                      kind: 'family',
                                      lineCode: lineNode.lineCode as CanonicalLineCode,
                                    })
                                  }
                                >
                                  <Plus size={12} aria-hidden="true" />
                                  <span>产品类</span>
                                </Button>
                              )}
                            </span>
                          </div>

                          {!lineCollapsed && (
                            <div className="rd-ph-tree-children">
                              {lineNode.families.map((family) => {
                                const famKey = `${lineNode.lineCode}:${family.familyCode}`;
                                const famCollapsed = Boolean(collapsedFamilies[famKey]);
                                const famModelCount =
                                  family.directProducts.length +
                                  family.series.reduce((sum, s) => sum + s.models.length, 0);
                                return (
                                  <div
                                    key={famKey}
                                    className="rd-ph-family-group"
                                    data-product-family-group={family.familyCode}
                                  >
                                    <div className="rd-ph-family-header">
                                      <button
                                        type="button"
                                        className="rd-ph-family-toggle"
                                        aria-expanded={!famCollapsed}
                                        onClick={() =>
                                          setCollapsedFamilies((prev) => ({
                                            ...prev,
                                            [famKey]: !famCollapsed,
                                          }))
                                        }
                                      >
                                        {famCollapsed ? (
                                          <ChevronRight size={14} aria-hidden="true" />
                                        ) : (
                                          <ChevronDown size={14} aria-hidden="true" />
                                        )}
                                        <span>{family.displayName}</span>
                                        <span className="rd-ph-code-mono">{family.familyCode}</span>
                                      </button>
                                      <div className="rd-ph-node-actions">
                                        {family.series.length > 0 && (
                                          <StatusPill tone="neutral">
                                            {family.series.length} 个系列
                                          </StatusPill>
                                        )}
                                        <StatusPill tone="neutral">{famModelCount} 款</StatusPill>
                                        {canWrite && isCanonical && (
                                          <>
                                            <Button
                                              type="button"
                                              size="sm"
                                              variant="ghost"
                                              data-add-series-for={family.familyCode}
                                              onClick={() =>
                                                setDrawerTarget({
                                                  kind: 'series',
                                                  lineCode: lineNode.lineCode as CanonicalLineCode,
                                                  familyCode: family.familyCode,
                                                })
                                              }
                                            >
                                              <Plus size={12} aria-hidden="true" />
                                              <span>系列</span>
                                            </Button>
                                            <Button
                                              type="button"
                                              size="sm"
                                              variant="ghost"
                                              data-edit-family={family.familyCode}
                                              onClick={() =>
                                                setDrawerTarget({
                                                  kind: 'family',
                                                  lineCode: lineNode.lineCode as CanonicalLineCode,
                                                  family:
                                                    allFamilies.find(
                                                      (f) => f.family_code === family.familyCode,
                                                    ) ?? {
                                                      canonical_line_code: lineNode.lineCode,
                                                      family_code: family.familyCode,
                                                      display_name: family.displayName,
                                                      status: family.status ?? 'active',
                                                      note: family.note,
                                                      lock_version: family.lockVersion,
                                                    },
                                                })
                                              }
                                            >
                                              <Pencil size={12} aria-hidden="true" />
                                            </Button>
                                          </>
                                        )}
                                      </div>
                                    </div>

                                    {!famCollapsed && (
                                      <div className="rd-ph-tree-children">
                                        {/* Level 3: Optional Series (only rendered when present) */}
                                        {family.series.map((ser) => {
                                          const serKey = `${famKey}:${ser.seriesKey}`;
                                          const serCollapsed = Boolean(collapsedSeries[serKey]);
                                          return (
                                            <div
                                              key={serKey}
                                              className="rd-ph-series-group"
                                              data-product-series-group={ser.seriesKey}
                                            >
                                              <div className="rd-ph-series-header">
                                                <button
                                                  type="button"
                                                  className="rd-ph-series-toggle"
                                                  aria-expanded={!serCollapsed}
                                                  onClick={() =>
                                                    setCollapsedSeries((prev) => ({
                                                      ...prev,
                                                      [serKey]: !serCollapsed,
                                                    }))
                                                  }
                                                >
                                                  {serCollapsed ? (
                                                    <ChevronRight size={13} aria-hidden="true" />
                                                  ) : (
                                                    <ChevronDown size={13} aria-hidden="true" />
                                                  )}
                                                  <span>{ser.displayName}</span>
                                                  <span className="rd-ph-code-mono">
                                                    {ser.seriesKey}
                                                  </span>
                                                  {ser.inResearch && (
                                                    <StatusPill tone="info">在研系列</StatusPill>
                                                  )}
                                                </button>
                                                <div className="rd-ph-node-actions">
                                                  <StatusPill tone="neutral">
                                                    {ser.models.length} 款
                                                  </StatusPill>
                                                  {canWrite && isCanonical && (
                                                    <Button
                                                      type="button"
                                                      size="sm"
                                                      variant="ghost"
                                                      data-edit-series={ser.seriesKey}
                                                      onClick={() =>
                                                        setDrawerTarget({
                                                          kind: 'series',
                                                          lineCode:
                                                            lineNode.lineCode as CanonicalLineCode,
                                                          familyCode: family.familyCode,
                                                          series:
                                                            allSeries.find(
                                                              (s) => s.series_key === ser.seriesKey,
                                                            ) ?? {
                                                              canonical_line_code: lineNode.lineCode,
                                                              family_code: family.familyCode,
                                                              series_key: ser.seriesKey,
                                                              display_name: ser.displayName,
                                                              status: ser.status ?? 'active',
                                                              in_research: ser.inResearch,
                                                              note: ser.note,
                                                              lock_version: ser.lockVersion,
                                                            },
                                                        })
                                                      }
                                                    >
                                                      <Pencil size={12} aria-hidden="true" />
                                                    </Button>
                                                  )}
                                                </div>
                                              </div>
                                              {!serCollapsed && (
                                                <div className="rd-ph-tree-rows">
                                                  {ser.models.length === 0 ? (
                                                    <div className="rd-ph-empty-inline">
                                                      该系列下暂无产品型号
                                                    </div>
                                                  ) : (
                                                    ser.models.map((m) =>
                                                      renderTreeModelRow(m, 'series'),
                                                    )
                                                  )}
                                                </div>
                                              )}
                                            </div>
                                          );
                                        })}

                                        {/* Models directly under Family (without series) */}
                                        {family.directProducts.length > 0 && (
                                          <div className="rd-ph-tree-rows">
                                            {family.directProducts.map((m) =>
                                              renderTreeModelRow(m, 'family'),
                                            )}
                                          </div>
                                        )}

                                        {family.series.length === 0 &&
                                          family.directProducts.length === 0 && (
                                            <div className="rd-ph-empty-inline">
                                              该产品类下暂无型号
                                            </div>
                                          )}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}

                              {/* Models directly under Line (without family) */}
                              {lineNode.directProducts.length > 0 && (
                                <div className="rd-ph-tree-rows">
                                  {lineNode.directProducts.map((m) =>
                                    renderTreeModelRow(m, 'line'),
                                  )}
                                </div>
                              )}

                              {lineNode.families.length === 0 &&
                                lineNode.directProducts.length === 0 && (
                                  <div className="rd-ph-empty-inline">
                                    该产品线暂未录入产品类或型号
                                  </div>
                                )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}

                  {catalog && catalog.unlinkedProjects.length > 0 && (
                    <div
                      className="rd-ph-callout"
                      data-tone="warn"
                      data-unlinked-projects-callout="true"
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

              {/* 2. Standardized List Table View */}
              <TabsContent value="list">
                <div data-products-view="list">
                  <WorkbenchDataTable<RdProductItem>
                    label="产品主档清单"
                    rows={filteredProducts}
                    rowKey={(row) => resolveProductKey(row)}
                    columns={tableColumns}
                    pagination={null}
                    empty="当前筛选条件下暂无产品"
                  />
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
                        const canonical = resolveProductCanonicalLine(product);
                        const lineText = canonical
                          ? `${canonical}/${CANONICAL_LINE_MAP[canonical].shortPrefix} ${CANONICAL_LINE_MAP[canonical].shortName}`
                          : '待归属候选';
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
                          >
                            <ProductThumbImage
                              api={api}
                              imageId={resolvePrimaryImageId(product)}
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
                              <div className="rd-ph-code-mono">
                                {product.product_code}
                                {product.primary_sap_code ? ` · SAP ${product.primary_sap_code}` : ''}
                              </div>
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
                              <div className="rd-ph-meta-chips">
                                {canWrite && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    data-edit-product={product.product_code}
                                    onClick={() => setDrawerTarget({ kind: 'product', product })}
                                  >
                                    编辑
                                  </Button>
                                )}
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => onOpenProduct(key)}
                                >
                                  详情
                                </Button>
                              </div>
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
                            const canonical = resolveProductCanonicalLine(product);
                            const lineLabel = canonical
                              ? `${canonical}/${CANONICAL_LINE_MAP[canonical].shortPrefix} ${CANONICAL_LINE_MAP[canonical].shortName}`
                              : '待归属候选';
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

              <div className="rd-ph-toolbar-footer">
                <span>
                  共 {filteredProducts.length} / {allProducts.length} 款产品 · 5 条权威产品线
                  {catalog?.ontologyAvailable ? ' · 本体权威已连接' : ''}
                  {catalog?.planningAvailable ? ' · 规划权威已连接' : ''}
                </span>
                <span>财务实绩隔离：{catalog?.financialsRestricted ? '工程脱敏视图' : '经营完整视图'}</span>
              </div>
            </>
          )}
        </section>
        )}
      </Tabs>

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
                  新立项产品默认创建为候选产品，后续可通过「转正绑定」关联规划/本体权威锚点。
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
                      label: `${l.lineCode}/${l.shortPrefix} ${l.shortName}（${l.displayName}）`,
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
