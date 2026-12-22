import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { ArrowUpRight, Download, PanelLeftOpen } from 'lucide-react';
import {
  CollectionView,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionFilterValues,
  type CollectionSort,
  type CollectionSortOption,
} from '@soundworkbench/workbench-kit';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import type { ParamTemplateRecord } from '../../shared/parametric-lib';
import { PART_PREFERRED_GRADES, RD_PART_MASTER_EDIT_ROLES } from '../../shared/part-master/index.js';
import type {
  PlmPartsCatalogTree,
  PlmPartsUnifiedInput,
  PlmPartsUnifiedResponse,
  PlmPartsUnifiedRow,
} from '../../shared/plm/parts-catalog';
import { useWorkbenchRoleAccess } from '../access-control/AccessControlContext';
import { canceled, errorText } from '../api/feedback';
import { deferPanel } from '../deferPanel';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { csvCell } from './csvCell';
import { fetchPlmPartsCatalogTree, queryPlmPartsUnified } from './plmApi';
import { getSapTypeMeta, type ClientPlmBomSelection } from './plmClientTypes';
import { PlmPartsCatalogTreePanel } from './PlmPartsCatalogTree';
import {
  buildParamFilterCriteria,
  PlmPartsParamFilters,
  type ParamFilterDraft,
  type ParamFilterDraftMap,
} from './PlmPartsParamFilters';

const PartBulkImportModal = deferPanel(() =>
  import('../part-master/index.js').then((m) => m.PartBulkImportModal),
);

const CATALOG_PAGE_SIZE = 50;
const NARROW_BREAKPOINT = 960;

const LIFECYCLE_OPTIONS = [
  { value: 'WIP', label: 'WIP' },
  { value: '变更中', label: '变更中' },
  { value: '已发布', label: '已发布' },
  { value: '已停用', label: '已停用' },
];

const CLEANSING_OPTIONS = [
  { value: 'review', label: '待审草稿' },
  { value: 'external_draft', label: '待核准' },
  { value: 'pending_review', label: '待复核' },
  { value: 'conflict', label: '有冲突' },
  { value: 'pending', label: '待清洗' },
  { value: 'approved', label: '已核准' },
];

const HAS_BOM_OPTIONS = [
  { value: 'true', label: '有 BOM' },
  { value: 'false', label: '无 BOM' },
];

const FALLBACK_SAP_TYPES = ['9005', '9001', '9003', '9007', '9008', 'FERT', 'ROH'] as const;

type UnifiedSortKey = NonNullable<PlmPartsUnifiedInput['sortBy']>;

const SORT_OPTIONS: readonly CollectionSortOption<PlmPartsUnifiedRow>[] = [
  { key: 'sap_code', label: 'SAP 料号' },
  { key: 'name', label: '物料名称' },
  { key: 'reuse_count', label: '复用次数' },
  { key: 'updated_at', label: '更新时间' },
];

const SINGLE_SELECT_FILTER_KEYS = new Set(['preferredGrade', 'lifecycle', 'hasBom']);

function normalizeFilterValues(next: CollectionFilterValues): CollectionFilterValues {
  const normalized: Record<string, readonly string[]> = {};
  for (const [key, values] of Object.entries(next)) {
    if (!values || values.length === 0) continue;
    normalized[key] =
      SINGLE_SELECT_FILTER_KEYS.has(key) && values.length > 1
        ? [values[values.length - 1]!]
        : values;
  }
  return normalized;
}

function isNarrowViewport(): boolean {
  return typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth < NARROW_BREAKPOINT;
}

export interface PlmPartsCatalogViewProps {
  apiClient?: APIClientLike | null;
  selectedSap?: string | null;
  typeLabels?: Record<string, string | undefined>;
  partRequest?: React.ReactNode;
  onOpenPartDetail?: (sapCode: string) => void;
  onSelectPartSap?: (sap: string, opts?: { hasSubBom?: boolean }) => void;
  onJumpToBom?: (selection: ClientPlmBomSelection) => void;
  onToast?: (msg: string) => void;
}

export function PlmPartsCatalogView({
  apiClient,
  selectedSap = null,
  typeLabels,
  partRequest,
  onOpenPartDetail,
  onSelectPartSap,
  onJumpToBom,
  onToast,
}: PlmPartsCatalogViewProps) {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const canEditPartMaster = useWorkbenchRoleAccess(RD_PART_MASTER_EDIT_ROLES);

  // Left collapsible tree state
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(isNarrowViewport);
  const [tree, setTree] = useState<PlmPartsCatalogTree | null>(null);
  const [treeLoading, setTreeLoading] = useState<boolean>(false);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [treeRetryNonce, setTreeRetryNonce] = useState<number>(0);

  // Query state
  const [nodeKey, setNodeKey] = useState<string>('all');
  const [searchInput, setSearchInput] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [filterValues, setFilterValues] = useState<CollectionFilterValues>({});
  const [paramDrafts, setParamDrafts] = useState<ParamFilterDraftMap>({});
  const [sort, setSort] = useState<CollectionSort | null>(null);
  const [page, setPage] = useState<number>(1);
  const [queryRetryNonce, setQueryRetryNonce] = useState<number>(0);
  const [bulkImportOpen, setBulkImportOpen] = useState<boolean>(false);

  // Response state
  const [queryRes, setQueryRes] = useState<PlmPartsUnifiedResponse | null>(null);
  const [queryLoading, setQueryLoading] = useState<boolean>(false);
  const [queryError, setQueryError] = useState<string | null>(null);

  // Concurrency guards (latest request wins, never lock controls while loading)
  const treeSeqRef = useRef(0);
  const querySeqRef = useRef(0);
  const templatesRef = useRef<ParamTemplateRecord[]>([]);

  // User column visibility overrides
  const [hiddenCols, setHiddenCols] = useState<ReadonlySet<string>>(() => new Set(['updated_at']));

  // Auto-collapse on narrow viewport resize
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResize = () => {
      if (isNarrowViewport()) setSidebarCollapsed(true);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Debounce multi-word search
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (!trimmed) {
      setDebouncedSearch('');
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Load left catalog tree
  useEffect(() => {
    const ctrl = new AbortController();
    const seq = ++treeSeqRef.current;
    setTreeLoading(true);
    setTreeError(null);
    fetchPlmPartsCatalogTree(undefined, { client: apiClient, signal: ctrl.signal })
      .then((res) => {
        if (ctrl.signal.aborted || seq !== treeSeqRef.current) return;
        setTree(res);
      })
      .catch((err) => {
        if (ctrl.signal.aborted || seq !== treeSeqRef.current || canceled(err)) return;
        setTreeError(errorText(err, '分类目录加载失败'));
      })
      .finally(() => {
        if (!ctrl.signal.aborted && seq === treeSeqRef.current) {
          setTreeLoading(false);
        }
      });
    return () => ctrl.abort();
  }, [apiClient, treeRetryNonce]);

  const paramTemplates = queryRes?.paramTemplates ?? [];
  templatesRef.current = paramTemplates;

  const activeParamFilters = useMemo(
    () => buildParamFilterCriteria(templatesRef.current, paramDrafts),
    [paramDrafts, paramTemplates],
  );
  const paramFiltersKey = useMemo(() => JSON.stringify(activeParamFilters), [activeParamFilters]);

  // Execute unified query
  useEffect(() => {
    const ctrl = new AbortController();
    const seq = ++querySeqRef.current;
    setQueryLoading(true);
    setQueryError(null);

    const input: PlmPartsUnifiedInput = {
      nodeKey,
      page,
      pageSize: CATALOG_PAGE_SIZE,
      sortBy: (sort?.key as UnifiedSortKey | undefined) ?? 'sap_code',
      sortOrder: sort?.direction ?? 'asc',
      paramFilters: activeParamFilters,
    };
    if (debouncedSearch) input.q = debouncedSearch;
    const productTypes = filterValues.productType;
    if (productTypes?.length) input.productType = productTypes.join(',');
    const preferredGrade = filterValues.preferredGrade?.[0];
    if (preferredGrade) input.preferredGrade = preferredGrade;
    const lifecycleVal = filterValues.lifecycle?.[0];
    if (lifecycleVal) input.lifecycle = lifecycleVal;
    const hasBomVal = filterValues.hasBom?.[0];
    if (hasBomVal === 'true' || hasBomVal === 'false') {
      input.hasBom = hasBomVal === 'true';
    }
    const cleansing = filterValues.cleansingStatus;
    if (cleansing?.length) input.cleansingStatus = cleansing.join(',');

    queryPlmPartsUnified(input, { client: apiClient, signal: ctrl.signal })
      .then((res) => {
        if (ctrl.signal.aborted || seq !== querySeqRef.current) return;
        setQueryRes(res);
      })
      .catch((err) => {
        if (ctrl.signal.aborted || seq !== querySeqRef.current || canceled(err)) return;
        setQueryError(errorText(err, '物料目录查询失败'));
      })
      .finally(() => {
        if (!ctrl.signal.aborted && seq === querySeqRef.current) {
          setQueryLoading(false);
        }
      });

    return () => ctrl.abort();
  }, [
    apiClient,
    nodeKey,
    debouncedSearch,
    filterValues,
    paramFiltersKey,
    sort,
    page,
    queryRetryNonce,
  ]);

  const effectiveTreeCounts = useMemo<Record<string, number>>(() => {
    if (queryRes?.treeCounts) return queryRes.treeCounts;
    if (tree?.treeCounts) return tree.treeCounts;
    return {};
  }, [queryRes, tree]);

  const sapTypeOptions = useMemo(() => {
    const codes = new Set<string>();
    for (const group of tree?.groups ?? []) {
      for (const code of group.productTypes ?? []) {
        if (code.trim()) codes.add(code.trim().toUpperCase());
      }
    }
    if (codes.size === 0) {
      for (const code of FALLBACK_SAP_TYPES) codes.add(code);
    }
    for (const selected of filterValues.productType ?? []) {
      if (selected.trim()) codes.add(selected.trim().toUpperCase());
    }
    return Array.from(codes).map((code) => {
      const meta = getSapTypeMeta(code, typeLabels?.[code]);
      return { value: code, label: meta ? meta.label : code };
    });
  }, [tree, filterValues.productType, typeLabels]);

  const commonFilters = useMemo<CollectionFilterDef<PlmPartsUnifiedRow>[]>(
    () => [
      {
        key: 'productType',
        label: 'SAP 类型',
        pinned: true,
        options: sapTypeOptions,
      },
      {
        key: 'preferredGrade',
        label: '优选等级',
        pinned: true,
        options: PART_PREFERRED_GRADES.map((grade) => ({ value: grade, label: grade })),
      },
      {
        key: 'lifecycle',
        label: '生命周期',
        pinned: true,
        options: LIFECYCLE_OPTIONS,
      },
      {
        key: 'hasBom',
        label: '有 BOM',
        pinned: false,
        options: HAS_BOM_OPTIONS,
      },
      {
        key: 'cleansingStatus',
        label: '清洗状态',
        pinned: false,
        options: CLEANSING_OPTIONS,
      },
    ],
    [sapTypeOptions],
  );

  const handleSelectNode = useCallback((nextNodeKey: string) => {
    setNodeKey((prev) => {
      if (prev !== nextNodeKey) {
        setParamDrafts({});
        setPage(1);
      }
      return nextNodeKey;
    });
  }, []);

  const handleChangeParamDraft = useCallback((paramKey: string, next: ParamFilterDraft) => {
    setParamDrafts((prev) => ({ ...prev, [paramKey]: next }));
    setPage(1);
  }, []);

  const handleClearParams = useCallback(() => {
    setParamDrafts({});
    setPage(1);
  }, []);

  const handleFilterValuesChange = useCallback((next: CollectionFilterValues) => {
    setFilterValues(normalizeFilterValues(next));
    setPage(1);
  }, []);

  const handleSearchChange = useCallback((next: string) => {
    setSearchInput(next);
    setPage(1);
  }, []);

  const handleSortChange = useCallback((next: CollectionSort | null) => {
    setSort(next);
    setPage(1);
  }, []);

  const rows = queryRes?.rows ?? [];
  const total = queryRes?.total ?? 0;

  const handleOpenRow = useCallback(
    (sapCode: string) => {
      if (onOpenPartDetail) {
        onOpenPartDetail(sapCode);
        return;
      }
      const hit = rows.find((r) => r.sap_code === sapCode);
      onSelectPartSap?.(sapCode, { hasSubBom: Boolean(hit?.has_bom) });
    },
    [onOpenPartDetail, onSelectPartSap, rows],
  );

  const exportRowsCsv = useCallback(
    (targetRows: readonly PlmPartsUnifiedRow[]) => {
      if (targetRows.length === 0) {
        onToast?.('当前页暂无可导出的物料');
        return;
      }
      const headers = ['SAP 料号', '物料名称', '规格型号', 'SAP 类型', '优选等级', '生命周期', '复用次数'];
      const lines = [
        headers.map(csvCell).join(','),
        ...targetRows.map((r) =>
          [
            r.sap_code,
            r.name,
            r.spec_normalized || r.spec || r.mpn || '',
            r.product_type || '',
            r.preferred_grade || r.reuse_grade || '',
            r.lifecycle || '',
            String(r.reuse_count ?? 0),
          ]
            .map(csvCell)
            .join(','),
        ),
      ];
      const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `parts-catalog-${nodeKey}-p${page}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      onToast?.(`已导出 ${targetRows.length} 条物料`);
    },
    [nodeKey, page, onToast],
  );

  const dynamicParamColumns = useMemo<CollectionColumnOption<PlmPartsUnifiedRow>[]>(() => {
    return paramTemplates.slice(0, 4).map((tpl) => ({
      key: `param:${tpl.param_key}`,
      label: tpl.param_label,
      render: (row) => {
        const val = row.params?.[tpl.param_key]?.raw_display_value;
        return val ? <span className="rd-col-nowrap">{val}</span> : <span className="plm-muted">—</span>;
      },
    }));
  }, [paramTemplates]);

  const columns = useMemo<CollectionColumnOption<PlmPartsUnifiedRow>[]>(
    () => [
      {
        key: 'sap_code',
        label: 'SAP 料号',
        primary: true,
        sortKey: 'sap_code',
        render: (row) => <span className="plm-code rd-col-nowrap">{row.sap_code}</span>,
      },
      {
        key: 'name',
        label: '物料名称',
        sortKey: 'name',
        render: (row) => (
          <span className="rd-cell-clamp-2" title={row.name}>
            {row.name}
          </span>
        ),
      },
      {
        key: 'spec',
        label: '规格型号',
        render: (row) => {
          const text = row.spec_normalized || row.spec || row.mpn || '';
          return text ? (
            <span className="rd-cell-clamp-2" title={text}>
              {text}
            </span>
          ) : (
            <span className="plm-muted">—</span>
          );
        },
      },
      ...dynamicParamColumns,
      {
        key: 'product_type',
        label: 'SAP 类型',
        render: (row) => {
          const meta = getSapTypeMeta(
            row.product_type ?? undefined,
            typeLabels?.[row.product_type?.toUpperCase() ?? ''],
          );
          return meta ? (
            <span className={meta.className}>{meta.label}</span>
          ) : (
            <span className="plm-muted">—</span>
          );
        },
      },
      {
        key: 'preferred_grade',
        label: '优选等级',
        render: (row) => {
          const grade = row.preferred_grade || row.reuse_grade;
          if (!grade) return <span className="plm-muted">—</span>;
          const tone =
            grade === '优选' || grade === 'CBB' || grade === 'CBB 复用'
              ? 'ok'
              : grade === '停产禁选'
                ? 'danger'
                : 'quiet';
          return <StatusPill tone={tone}>{grade}</StatusPill>;
        },
      },
      {
        key: 'lifecycle',
        label: '生命周期',
        render: (row) => (
          <StatusPill tone={row.lifecycle === '已停用' ? 'danger' : 'quiet'}>
            {row.lifecycle || '—'}
          </StatusPill>
        ),
      },
      {
        key: 'reuse_count',
        label: '复用次数',
        align: 'right',
        sortKey: 'reuse_count',
        render: (row) => <span className="plm-qty rd-col-nowrap">{row.reuse_count ?? 0}</span>,
      },
      {
        key: 'updated_at',
        label: '更新时间',
        sortKey: 'updated_at',
        defaultHidden: true,
        render: (row) => (
          <span className="plm-muted rd-col-nowrap">
            {row.updated_at ? row.updated_at.slice(0, 10) : '—'}
          </span>
        ),
      },
      {
        key: 'actions',
        label: '操作',
        render: (row) =>
          row.has_bom && onJumpToBom ? (
            <Button
              size="sm"
              variant="ghost"
              data-plm-jump-bom={row.sap_code}
              title={`展开 ${row.sap_code} 的多级 EBOM`}
              onClick={(event) => {
                event.stopPropagation();
                onJumpToBom({ productId: row.sap_code, label: row.name });
              }}
            >
              有 BOM <ArrowUpRight size={12} aria-hidden="true" />
            </Button>
          ) : (
            <span className="plm-muted">—</span>
          ),
      },
    ],
    [dynamicParamColumns, typeLabels, onJumpToBom],
  );

  const visibleColumns = useMemo(
    () => columns.filter((col) => !hiddenCols.has(col.key)).map((col) => col.key),
    [columns, hiddenCols],
  );

  const handleVisibleColumnsChange = useCallback(
    (keys: readonly string[]) => {
      const shown = new Set(keys);
      const nextHidden = new Set<string>();
      for (const col of columns) {
        if (!col.primary && !shown.has(col.key)) {
          nextHidden.add(col.key);
        }
      }
      setHiddenCols(nextHidden);
    },
    [columns],
  );

  const activeNodeLabel = useMemo(() => {
    const sc = tree?.shortcuts?.find((s) => s.key === nodeKey);
    if (sc) return sc.key === 'all' ? '全部物料' : sc.label;
    for (const g of tree?.groups ?? []) {
      if (g.key === nodeKey) return g.label;
      const child = g.children.find((c) => c.key === nodeKey);
      if (child) return child.label;
    }
    return nodeKey === 'all' ? '全部物料' : nodeKey;
  }, [tree, nodeKey]);

  return (
    <div
      className={`plm-catalog-layout${sidebarCollapsed ? ' is-collapsed' : ''}`}
      data-plm-parts-catalog="true"
      data-plm-active-node={nodeKey}
    >
      {!sidebarCollapsed && (
        <PlmPartsCatalogTreePanel
          tree={tree}
          treeCounts={effectiveTreeCounts}
          selectedNodeKey={nodeKey}
          loading={treeLoading}
          error={treeError}
          onSelectNode={handleSelectNode}
          onCollapse={() => setSidebarCollapsed(true)}
          onRetry={() => setTreeRetryNonce((n) => n + 1)}
        />
      )}

      <div className="plm-catalog-main">
        {paramTemplates.length > 0 && (
          <PlmPartsParamFilters
            templates={paramTemplates}
            drafts={paramDrafts}
            onChangeDraft={handleChangeParamDraft}
            onClearAll={handleClearParams}
          />
        )}

        <CollectionView<PlmPartsUnifiedRow>
          label="物料主数据"
          manual
          items={rows}
          getItemId={(row) => row.sap_code}
          totalCount={total}
          pageSize={CATALOG_PAGE_SIZE}
          offset={(page - 1) * CATALOG_PAGE_SIZE}
          onPageChange={(nextOffset) => setPage(Math.floor(nextOffset / CATALOG_PAGE_SIZE) + 1)}
          searchable
          searchPlaceholder="搜索 SAP 料号 / 名称 / 规格，支持多词组合（如 0402 10k 1%）…"
          search={searchInput}
          onSearchChange={handleSearchChange}
          filters={commonFilters}
          filterValues={filterValues}
          onFilterValuesChange={handleFilterValuesChange}
          sortOptions={SORT_OPTIONS}
          sort={sort}
          onSortChange={handleSortChange}
          columns={columns}
          visibleColumns={visibleColumns}
          onVisibleColumnsChange={handleVisibleColumnsChange}
          activeId={selectedSap}
          onActiveIdChange={(id) => {
            if (id) handleOpenRow(id);
          }}
          loading={queryLoading}
          loadingMessage={`正在检索「${activeNodeLabel}」…`}
          error={queryError}
          onRetry={() => setQueryRetryNonce((n) => n + 1)}
          emptyTitle="暂无匹配物料"
          emptyDescription="可切换左侧分类节点、调整搜索关键词或清空筛选条件"
          density="compact"
          bulkActions={
            canEditPartMaster
              ? (selectedRows, clear) => (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      data-plm-bulk-export="true"
                      onClick={() => {
                        exportRowsCsv(selectedRows);
                        clear();
                      }}
                    >
                      导出已选 ({selectedRows.length})
                    </Button>
                    <Button
                      size="sm"
                      data-plm-bulk-enrich-selected="true"
                      onClick={() => {
                        setBulkImportOpen(true);
                        clear();
                      }}
                    >
                      批量富化 ({selectedRows.length})
                    </Button>
                  </>
                )
              : undefined
          }
          actions={
            <>
              {sidebarCollapsed && (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label="展开分类目录"
                  aria-expanded={false}
                  data-plm-catalog-expand="true"
                  onClick={() => setSidebarCollapsed(false)}
                >
                  <PanelLeftOpen size={14} aria-hidden="true" />
                  <span>分类目录</span>
                </Button>
              )}
              {canEditPartMaster && (
                <Button
                  size="sm"
                  variant="outline"
                  data-plm-open-bulk-enrich="true"
                  onClick={() => setBulkImportOpen(true)}
                >
                  批量富化导入
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                id="btnPlmExportCsv"
                onClick={() => exportRowsCsv(rows)}
              >
                <Download size={14} aria-hidden="true" />
                <span>导出 CSV</span>
              </Button>
              {partRequest}
            </>
          }
        />

        {canEditPartMaster && bulkImportOpen && (
          <PartBulkImportModal
            open={bulkImportOpen}
            onClose={() => setBulkImportOpen(false)}
            onImported={() => {
              setTreeRetryNonce((n) => n + 1);
              setQueryRetryNonce((n) => n + 1);
            }}
          />
        )}
      </div>
    </div>
  );
}
