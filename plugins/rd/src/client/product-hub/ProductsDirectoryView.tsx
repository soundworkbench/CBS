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
  Plus,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  PRODUCT_LIFECYCLE_STAGES,
  type ProductLifecycleKind,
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
  LIFECYCLE_KIND_LABELS,
  LIFECYCLE_STAGE_LABELS,
  useProductHubApi,
  type ProductCatalogListResponse,
  type ProductLineSummary,
} from './productHubApi';

import { ProductReconciliation } from '../components/ProductReconciliation';

export type ProductsDirectoryViewMode = 'tree' | 'list' | 'lifecycle' | 'issues';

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

function resolveProductKey(p: RdProductRecord): string {
  return p.id !== null ? String(p.id) : p.product_code;
}

function resolveQualityHealthPill(product: RdProductRecord): {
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
  const [collapsedLines, setCollapsedLines] = useState<Record<string, boolean>>({});

  // Create candidate product modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [createCode, setCreateCode] = useState('');
  const [createName, setCreateName] = useState('');
  const [createLineCode, setCreateLineCode] = useState('');
  const [createStage, setCreateStage] = useState<ProductLifecycleStage>('planning');
  const [createSapCode, setCreateSapCode] = useState('');
  const [createOwnerRole, setCreateOwnerRole] = useState('产品经理');
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Promote candidate -> formal modal state
  const [promoteTarget, setPromoteTarget] = useState<RdProductRecord | null>(null);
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

  const allProducts = catalog?.items ?? [];
  const productLines = catalog?.productLines ?? [];

  const lineOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const line of productLines) {
      map.set(line.lineCode, line.displayName);
    }
    for (const p of allProducts) {
      const code = p.planning_line_code || '__unassigned__';
      if (!map.has(code)) {
        map.set(code, p.parent_line_name || (code === '__unassigned__' ? '未归属产品线' : code));
      }
    }
    return Array.from(map.entries()).map(([value, label]) => ({
      value,
      label,
      count: allProducts.filter((p) => (p.planning_line_code || '__unassigned__') === value).length,
    }));
  }, [productLines, allProducts]);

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

  const filteredProducts = useMemo(() => {
    const term = query.trim().toLowerCase();
    return allProducts.filter((item) => {
      const lineKey = item.planning_line_code || '__unassigned__';
      if (selectedLines.length > 0 && !selectedLines.includes(lineKey)) return false;
      if (selectedKinds.length > 0 && !selectedKinds.includes(item.lifecycle_kind)) return false;
      if (!matchesStageFilter(item.lifecycle_stage, selectedStages)) return false;
      if (term) {
        const hay = [
          item.product_code,
          item.display_name,
          item.planning_line_code ?? '',
          item.parent_line_name ?? '',
          item.primary_sap_code ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }, [allProducts, query, selectedLines, selectedKinds, selectedStages]);

  const hasActiveFilters = Boolean(
    query.trim() || selectedLines.length || selectedKinds.length || selectedStages.length,
  );

  const resetFilters = () => {
    setQuery('');
    setSelectedLines([]);
    setSelectedKinds([]);
    setSelectedStages([]);
  };

  // Group products by product line for Tree view
  const treeGroups = useMemo(() => {
    const lineMetaByCode = new Map<string, ProductLineSummary>(
      productLines.map((l) => [l.lineCode, l]),
    );
    const grouped = new Map<
      string,
      {
        lineCode: string;
        displayName: string;
        sourceLabel: string;
        products: RdProductRecord[];
      }
    >();

    for (const p of filteredProducts) {
      const code = p.planning_line_code || '__unassigned__';
      const existing = grouped.get(code);
      if (existing) {
        existing.products.push(p);
      } else {
        const meta = lineMetaByCode.get(code);
        grouped.set(code, {
          lineCode: code,
          displayName:
            meta?.displayName ||
            p.parent_line_name ||
            (code === '__unassigned__' ? '未归属产品线' : code),
          sourceLabel: meta
            ? meta.source === 'merged'
              ? '本体/规划融合'
              : meta.source === 'ontology'
                ? '本体权威'
                : '规划权威'
            : '待归属',
          products: [p],
        });
      }
    }
    return Array.from(grouped.values());
  }, [filteredProducts, productLines]);

  const summaryCounts = useMemo(() => {
    const formal = allProducts.filter((p) => p.lifecycle_kind === 'formal').length;
    const candidate = allProducts.filter((p) => p.lifecycle_kind === 'candidate').length;
    const unlinkedCount = catalog?.unlinkedProjects?.length ?? 0;
    return { formal, candidate, unlinkedCount };
  }, [allProducts, catalog]);

  const openPromoteModal = (product: RdProductRecord) => {
    setPromoteTarget(product);
    setPromotePlanningId(product.planning_product_id ?? '');
    setPromoteOntologyId(product.ontology_entity_id ?? '');
    setPromoteStage(
      product.lifecycle_stage === 'planning' ? 'developing' : product.lifecycle_stage,
    );
    setPromoteError(null);
  };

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
        primary_sap_code: createSapCode.trim() || null,
        owner_role: createOwnerRole.trim() || '产品经理',
      });
      setCreateOpen(false);
      setCreateCode('');
      setCreateName('');
      setCreateSapCode('');
      invalidateSwr('product:');
      invalidateSwr('biz:');
      onToast?.(`已创建候选产品 ${createName.trim()}`);
      await loadData(true);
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
      invalidateSwr('product:');
      invalidateSwr('biz:');
      onToast?.(`产品 ${promoteTarget.display_name} 已转正为正式产品`);
      await loadData(true);
    } catch (err) {
      setPromoteError(errorText(err, '候选产品转正失败'));
    } finally {
      setPromoteBusy(false);
    }
  };

  const renderVersionBadges = (product: RdProductRecord) => {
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

  const renderProjectLinkBadge = (product: RdProductRecord) => {
    const count = product.linked_project_count ?? 0;
    if (count === 0) {
      return <StatusPill tone="warn">未绑定项目</StatusPill>;
    }
    return <StatusPill tone="info">{count} 个绑定项目</StatusPill>;
  };

  const renderQualityAndEol = (product: RdProductRecord) => {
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

  const tableColumns: WorkbenchColumn<RdProductRecord>[] = useMemo(
    () => [
      {
        key: 'product',
        header: '产品名称与编码',
        accessor: (row) => row.display_name,
        cell: (row) => (
          <div>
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
        ),
      },
      {
        key: 'line',
        header: '产品线 / 权威来源',
        accessor: (row) => row.parent_line_name || row.planning_line_code || '未归属',
        cell: (row) => (
          <div>
            <div>{row.parent_line_name || row.planning_line_code || '未归属产品线'}</div>
            <div className="rd-ph-card-sub">{IDENTITY_SOURCE_LABELS[row.identity_source]}</div>
          </div>
        ),
      },
      {
        key: 'kind',
        header: '主档类型',
        accessor: (row) => row.lifecycle_kind,
        cell: (row) => {
          const meta = LIFECYCLE_KIND_LABELS[row.lifecycle_kind];
          return <StatusPill tone={meta.tone}>{meta.label}</StatusPill>;
        },
      },
      {
        key: 'stage',
        header: '生命周期',
        accessor: (row) => row.lifecycle_stage,
        cell: (row) => {
          const meta = LIFECYCLE_STAGE_LABELS[row.lifecycle_stage];
          return <StatusPill tone={meta.tone}>{meta.label}</StatusPill>;
        },
      },
      {
        key: 'versions',
        header: '在售 / 在研版本',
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
    [canWrite, onOpenProduct, versionTrackStats],
  );

  return (
    <section className="rd-ph" data-product-hub-directory="true">
      <WorkbenchPageHeader
        title="产品"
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
              placeholder: '搜索产品名称、编码、产品线或 SAP 料号',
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
              <TabsContent value="tree">
                <div className="rd-ph-tree" data-products-view="tree">
                  {treeGroups.length === 0 ? (
                    <WorkbenchEmpty message="当前筛选条件下暂无产品记录" />
                  ) : (
                    treeGroups.map((group) => {
                      const collapsed = Boolean(collapsedLines[group.lineCode]);
                      return (
                        <div
                          key={group.lineCode}
                          className="rd-ph-line-group"
                          data-product-line-group={group.lineCode}
                        >
                          <button
                            type="button"
                            className="rd-ph-line-header"
                            aria-expanded={!collapsed}
                            onClick={() =>
                              setCollapsedLines((prev) => ({
                                ...prev,
                                [group.lineCode]: !collapsed,
                              }))
                            }
                          >
                            <span className="rd-ph-line-header-left">
                              {collapsed ? (
                                <ChevronRight size={15} aria-hidden="true" />
                              ) : (
                                <ChevronDown size={15} aria-hidden="true" />
                              )}
                              <FolderTree size={14} aria-hidden="true" />
                              <span>{group.displayName}</span>
                              {group.lineCode !== '__unassigned__' && (
                                <span className="rd-ph-code-mono">{group.lineCode}</span>
                              )}
                            </span>
                            <span className="rd-ph-line-header-right">
                              <StatusPill tone="neutral">{group.sourceLabel}</StatusPill>
                              <StatusPill tone="info">{group.products.length} 款产品</StatusPill>
                            </span>
                          </button>

                          {!collapsed && (
                            <div className="rd-ph-tree-rows">
                              {group.products.map((product) => {
                                const key = resolveProductKey(product);
                                const kindMeta = LIFECYCLE_KIND_LABELS[product.lifecycle_kind];
                                const stageMeta = LIFECYCLE_STAGE_LABELS[product.lifecycle_stage];
                                return (
                                  <div
                                    key={key}
                                    className="rd-ph-tree-row"
                                    data-product-card={product.product_code}
                                  >
                                    <div>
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
                                      </div>
                                      <div className="rd-ph-code-mono">
                                        {product.product_code} · {IDENTITY_SOURCE_LABELS[product.identity_source]}
                                        {product.primary_sap_code ? ` · SAP ${product.primary_sap_code}` : ''}
                                      </div>
                                    </div>
                                    <div>{renderVersionBadges(product)}</div>
                                    <div>{renderProjectLinkBadge(product)}</div>
                                    <div>{renderQualityAndEol(product)}</div>
                                    <div className="rd-ph-meta-chips">
                                      {canWrite &&
                                        product.lifecycle_kind === 'candidate' &&
                                        product.id !== null && (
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
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => onOpenProduct(key)}
                                      >
                                        查看详情
                                      </Button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}

                  {catalog && catalog.unlinkedProjects.length > 0 && (
                    <div className="rd-ph-callout" data-tone="warn" data-unlinked-projects-callout="true">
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

              <TabsContent value="list">
                <div data-products-view="list">
                  <WorkbenchDataTable<RdProductRecord>
                    label="产品主档清单"
                    rows={filteredProducts}
                    rowKey={(row) => resolveProductKey(row)}
                    columns={tableColumns}
                    pagination={null}
                    empty="当前筛选条件下暂无产品"
                  />
                </div>
              </TabsContent>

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
                                </div>
                                <div className="rd-ph-code-mono">
                                  {product.product_code} ·{' '}
                                  {product.parent_line_name || product.planning_line_code || '未归属'}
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
                  共 {filteredProducts.length} / {allProducts.length} 款产品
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
                  onValueChange={(next) => setCreateLineCode(next)}
                  options={[
                    { value: '', label: '暂未指定产品线' },
                    ...productLines.map((l) => ({
                      value: l.lineCode,
                      label: `${l.displayName} (${l.lineCode})`,
                    })),
                  ]}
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
