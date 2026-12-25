import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { ArrowUpRight, ChevronDown, Download, Layers, Sparkles, Wrench } from 'lucide-react';
import {
  CategoryTreeSidebar as PartsCategoryTree,
  CollectionView,
  type CategoryTreeNode,
  type CategoryTreeShortcut,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionFilterValues,
  type CollectionSort,
  type CollectionSortOption,
  type CollectionViewPreset,
} from '@soundworkbench/workbench-kit';
import { Button, Popover, PopoverContent, PopoverTrigger, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import type { ParamTemplateRecord } from '../../shared/parametric-lib';
import { PART_PREFERRED_GRADES, RD_PART_MASTER_EDIT_ROLES } from '../../shared/part-master/index.js';
import type {
  CatalogNode,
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

const SHORTCUT_DISPLAY_LABELS: Record<string, string> = {
  all: '全部物料',
  preferred_cbb: '优选 CBB',
  unclassified: '待清洗未归类',
};

const DEFAULT_SHORTCUTS: readonly CatalogNode[] = [
  { key: 'all', label: '全部物料', count: 0 },
  { key: 'preferred_cbb', label: '优选 CBB', count: 0 },
  { key: 'unclassified', label: '待清洗未归类', count: 0 },
];

function shortcutIcon(key: string): React.ReactNode {
  if (key === 'preferred_cbb') return <Sparkles size={14} aria-hidden="true" />;
  if (key === 'unclassified') return <Wrench size={14} aria-hidden="true" />;
  return <Layers size={14} aria-hidden="true" />;
}

function shortcutTone(key: string): CategoryTreeShortcut['tone'] {
  if (key === 'preferred_cbb') return 'ok';
  if (key === 'unclassified') return 'warn';
  return 'neutral';
}

function dedupeKeywords(entries: readonly (string | undefined | null)[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of entries) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    const lowered = trimmed.toLowerCase();
    if (seen.has(lowered)) continue;
    seen.add(lowered);
    result.push(trimmed);
  }
  return result;
}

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

const CATALOG_VIEWS: readonly CollectionViewPreset<PlmPartsUnifiedRow>[] = [
  { id: 'all', label: '全部物料', state: { filters: {} } },
  { id: 'finished', label: '整机成品', state: { filters: { productType: ['9001'] } } },
  { id: 'semifinished', label: '自制半成品', state: { filters: { productType: ['9006'] } } },
  { id: 'purchased', label: '外购元器件', state: { filters: { productType: ['9003', '9004'] } } },
  { id: 'preferred', label: '优选件', state: { filters: { preferredGrade: ['优选'] } } },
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

  // Left category tree state
  const [tree, setTree] = useState<PlmPartsCatalogTree | null>(null);
  const [expandedIds, setExpandedIds] = useState<string[] | null>(null);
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
  const [moreActionsOpen, setMoreActionsOpen] = useState<boolean>(false);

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

  const hasSubmittedFilters = useMemo(
    () =>
      debouncedSearch.length > 0 ||
      Object.values(filterValues).some((values) => values.length > 0) ||
      activeParamFilters.length > 0,
    [debouncedSearch, filterValues, activeParamFilters],
  );
  const showHitCounts = hasSubmittedFilters && queryRes?.treeCounts != null;

  const { sidebarShortcuts, sidebarNodes } = useMemo(() => {
    if (!tree) {
      return {
        sidebarShortcuts: [] as CategoryTreeShortcut[],
        sidebarNodes: [] as CategoryTreeNode[],
      };
    }
    const baseTreeCounts = tree.treeCounts ?? {};
    const hitTreeCounts = queryRes?.treeCounts;
    const baseCountFor = (node: CatalogNode): number =>
      Object.prototype.hasOwnProperty.call(baseTreeCounts, node.key)
        ? (baseTreeCounts[node.key] ?? 0)
        : (node.count ?? 0);
    const hitCountFor = (key: string): number | undefined => {
      if (!hitTreeCounts) return undefined;
      return Object.prototype.hasOwnProperty.call(hitTreeCounts, key)
        ? (hitTreeCounts[key] ?? 0)
        : 0;
    };

    const rawShortcuts = tree.shortcuts?.length ? tree.shortcuts : DEFAULT_SHORTCUTS;
    const shortcuts: CategoryTreeShortcut[] = rawShortcuts
      .filter((node) => !(node.key === 'preferred_cbb' && baseCountFor(node) === 0 && nodeKey !== 'preferred_cbb'))
      .map((node) => {
        const displayLabel = SHORTCUT_DISPLAY_LABELS[node.key] ?? node.label;
        return {
          id: node.key,
          label: displayLabel,
          icon: shortcutIcon(node.key),
          tone: shortcutTone(node.key),
          count: baseCountFor(node),
          hitCount: hitCountFor(node.key),
          keywords: dedupeKeywords([
            node.key,
            node.categoryCode,
            node.label !== displayLabel ? node.label : undefined,
          ]),
        };
      });

    const mapNode = (
      node: CatalogNode,
      extraKeywords: readonly (string | undefined)[] = [],
    ): CategoryTreeNode => ({
      id: node.key,
      label: node.label,
      count: baseCountFor(node),
      hitCount: hitCountFor(node.key),
      keywords: dedupeKeywords([node.key, node.categoryCode, ...extraKeywords]),
      ...(node.children?.length
        ? { children: node.children.map((child) => mapNode(child)) }
        : {}),
    });

    const nodes: CategoryTreeNode[] = (tree.groups ?? []).map((group) =>
      mapNode(group, [
        ...(group.productTypes ?? []),
        ...(group.productTypes ?? []).map((code) => typeLabels?.[code.toUpperCase()]),
      ]),
    );

    return { sidebarShortcuts: shortcuts, sidebarNodes: nodes };
  }, [tree, queryRes?.treeCounts, typeLabels, nodeKey]);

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

  const handleSelectNode = useCallback(
    (nextNodeKey: string) => {
      const resolved = nextNodeKey || 'all';
      if (resolved !== nodeKey) {
        setNodeKey(resolved);
        setParamDrafts({});
        setPage(1);
      }
    },
    [nodeKey],
  );

  const handleClearAllHostConditions = useCallback(() => {
    setNodeKey('all');
    setParamDrafts({});
    setPage(1);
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
      if (onSelectPartSap) {
        const hit = rows.find((r) => r.sap_code === sapCode);
        onSelectPartSap(sapCode, { hasSubBom: Boolean(hit?.has_bom) });
        return;
      }
      onOpenPartDetail?.(sapCode);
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
      align: tpl.data_type === 'number_si' ? 'right' : undefined,
      width: 120,
      minWidth: 104,
      maxWidth: 200,
      render: (row) => {
        const val = row.params?.[tpl.param_key]?.raw_display_value;
        return val ? (
          <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{val}</span>
        ) : (
          <span style={{ color: 'var(--muted-foreground)' }}>—</span>
        );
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
        pinned: 'left',
        width: 128,
        minWidth: 112,
        maxWidth: 180,
        filter: 'text',
        filterValueGetter: (row) => row.sap_code,
        render: (row) => (
          <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 500, whiteSpace: 'nowrap' }}>
            {row.sap_code}
          </span>
        ),
      },
      {
        key: 'name',
        label: '物料名称',
        sortKey: 'name',
        width: 240,
        minWidth: 200,
        maxWidth: 380,
        filter: 'text',
        filterValueGetter: (row) => row.name,
        render: (row) => (
          <span
            style={{
              display: 'block',
              width: '100%',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
            title={row.name}
          >
            {row.name}
          </span>
        ),
      },
      {
        key: 'spec',
        label: '规格型号',
        width: 220,
        minWidth: 180,
        maxWidth: 340,
        filter: 'text',
        filterValueGetter: (row) => row.spec_normalized || row.spec || row.mpn || '',
        render: (row) => {
          const text = row.spec_normalized || row.spec || row.mpn || '';
          return text ? (
            <span
              style={{
                display: 'block',
                width: '100%',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
              title={text}
            >
              {text}
            </span>
          ) : (
            <span style={{ color: 'var(--muted-foreground)' }}>—</span>
          );
        },
      },
      ...dynamicParamColumns,
      {
        key: 'product_type',
        label: 'SAP 类型',
        width: 132,
        minWidth: 112,
        maxWidth: 200,
        filter: 'text',
        filterValueGetter: (row) => {
          const meta = getSapTypeMeta(
            row.product_type ?? undefined,
            typeLabels?.[row.product_type?.toUpperCase() ?? ''],
          );
          return meta ? meta.label : (row.product_type ?? '');
        },
        render: (row) => {
          const meta = getSapTypeMeta(
            row.product_type ?? undefined,
            typeLabels?.[row.product_type?.toUpperCase() ?? ''],
          );
          return meta ? (
            <span
              style={{
                display: 'inline-block',
                maxWidth: '100%',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                verticalAlign: 'bottom',
              }}
              title={meta.label}
            >
              {meta.label}
            </span>
          ) : (
            <span style={{ color: 'var(--muted-foreground)' }}>—</span>
          );
        },
      },
      {
        key: 'preferred_grade',
        label: '优选等级',
        width: 96,
        minWidth: 84,
        maxWidth: 132,
        filter: 'text',
        filterValueGetter: (row) => row.preferred_grade || row.reuse_grade || '',
        render: (row) => {
          const grade = row.preferred_grade || row.reuse_grade;
          if (!grade) return <span style={{ color: 'var(--muted-foreground)' }}>—</span>;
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
        width: 96,
        minWidth: 84,
        maxWidth: 132,
        filter: 'text',
        filterValueGetter: (row) => row.lifecycle || '',
        render: (row) =>
          row.lifecycle ? (
            <StatusPill tone={row.lifecycle === '已停用' ? 'danger' : 'quiet'}>
              {row.lifecycle}
            </StatusPill>
          ) : (
            <span style={{ color: 'var(--muted-foreground)' }}>—</span>
          ),
      },
      {
        key: 'reuse_count',
        label: '复用次数',
        align: 'right',
        sortKey: 'reuse_count',
        width: 96,
        minWidth: 88,
        maxWidth: 128,
        filter: 'number',
        filterValueGetter: (row) => row.reuse_count ?? 0,
        render: (row) => (
          <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
            {row.reuse_count ?? 0}
          </span>
        ),
      },
      {
        key: 'updated_at',
        label: '更新时间',
        align: 'right',
        sortKey: 'updated_at',
        defaultHidden: true,
        width: 112,
        minWidth: 100,
        maxWidth: 148,
        filter: 'date',
        filterValueGetter: (row) => (row.updated_at ? row.updated_at.slice(0, 10) : null),
        render: (row) => (
          <span style={{ color: 'var(--muted-foreground)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
            {row.updated_at ? row.updated_at.slice(0, 10) : '—'}
          </span>
        ),
      },
      {
        key: 'actions',
        label: '操作',
        align: 'right',
        width: 104,
        minWidth: 92,
        maxWidth: 140,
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
            <span style={{ color: 'var(--muted-foreground)' }}>—</span>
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

  const { activeNodeLabel, activeNodeTrail } = useMemo(() => {
    const sc = tree?.shortcuts?.find((s) => s.key === nodeKey);
    if (sc) {
      const label = SHORTCUT_DISPLAY_LABELS[sc.key] ?? sc.label;
      return { activeNodeLabel: label, activeNodeTrail: label };
    }
    const findTrail = (nodes: readonly CatalogNode[], target: string): CatalogNode[] | null => {
      for (const node of nodes) {
        if (node.key === target) return [node];
        if (node.children?.length) {
          const sub = findTrail(node.children, target);
          if (sub) return [node, ...sub];
        }
      }
      return null;
    };
    const trail = findTrail(tree?.groups ?? [], nodeKey);
    if (trail?.length) {
      return {
        activeNodeLabel: trail[trail.length - 1]!.label,
        activeNodeTrail: trail.map((n) => n.label).join(' / '),
      };
    }
    const fallback = SHORTCUT_DISPLAY_LABELS[nodeKey] ?? nodeKey;
    return { activeNodeLabel: fallback, activeNodeTrail: fallback };
  }, [tree, nodeKey]);

  const contextKey = useMemo(() => `${nodeKey}:${paramFiltersKey}`, [nodeKey, paramFiltersKey]);

  const defaultExpandedIds = useMemo(
    () =>
      (tree?.groups ?? [])
        .filter((group) => (group.children?.length ?? 0) > 0)
        .slice(0, 2)
        .map((group) => group.key),
    [tree],
  );

  const sidebar = useMemo(
    () => (
      <PartsCategoryTree
        title="分类目录"
        shortcuts={sidebarShortcuts}
        nodes={sidebarNodes}
        selectedId={nodeKey}
        onSelect={(nextId) => handleSelectNode(nextId ?? 'all')}
        searchable
        searchPlaceholder="快搜分类或 SAP/IEC 编码…"
        showHitCounts={showHitCounts}
        expandedIds={expandedIds ?? defaultExpandedIds}
        onExpandedIdsChange={(next) => setExpandedIds([...next])}
        loading={treeLoading}
        error={treeError}
        onRetry={() => setTreeRetryNonce((n) => n + 1)}
      />
    ),
    [
      sidebarShortcuts,
      sidebarNodes,
      nodeKey,
      handleSelectNode,
      showHitCounts,
      expandedIds,
      defaultExpandedIds,
      treeLoading,
      treeError,
    ],
  );

  const contextBar = useMemo(() => {
    const showCategoryHint = nodeKey !== 'all';
    const showParamFilters = paramTemplates.length > 0;
    if (!showCategoryHint && !showParamFilters) return undefined;
    return (
      <div className="plm-catalog-context-bar" data-plm-catalog-context="true">
        {showCategoryHint && (
          <div
            className="plm-catalog-context-head"
            style={{
              border: 'none',
              borderRadius: 0,
              background: 'transparent',
              padding: '2px 0',
            }}
          >
            <span className="plm-catalog-context-label">
              <span style={{ color: 'var(--muted-foreground)' }}>当前分类：</span>
              <strong data-plm-active-category-label="true">{activeNodeTrail}</strong>
            </span>
            <Button
              size="sm"
              variant="ghost"
              data-plm-reset-category="true"
              onClick={() => handleSelectNode('all')}
            >
              返回全部物料
            </Button>
          </div>
        )}
        {showParamFilters && (
          <PlmPartsParamFilters
            templates={paramTemplates}
            drafts={paramDrafts}
            onChangeDraft={handleChangeParamDraft}
            onClearAll={handleClearParams}
          />
        )}
      </div>
    );
  }, [
    nodeKey,
    activeNodeTrail,
    handleSelectNode,
    paramTemplates,
    paramDrafts,
    handleChangeParamDraft,
    handleClearParams,
  ]);

  return (
    <div data-plm-parts-catalog="true" data-plm-active-node={nodeKey}>
      <CollectionView<PlmPartsUnifiedRow>
        label="物料主数据"
        manual
        views={CATALOG_VIEWS}
        defaultViewId="all"
        items={rows}
        getItemId={(row) => row.sap_code}
        totalCount={total}
        pageSize={CATALOG_PAGE_SIZE}
        offset={(page - 1) * CATALOG_PAGE_SIZE}
        contextKey={contextKey}
        onClearAllFilters={handleClearAllHostConditions}
        onPageChange={(nextOffset) => setPage(Math.floor(nextOffset / CATALOG_PAGE_SIZE) + 1)}
        sidebar={sidebar}
        sidebarCollapsible
        sidebarTitle="分类目录"
        sidebarActiveLabel={nodeKey === 'all' ? undefined : activeNodeLabel}
        sidebarActive={nodeKey !== 'all'}
        contextBar={contextBar}
        searchable
        searchPlaceholder="搜索料号 / 名称 / 规格，支持多词组合"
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
        tableEngine="grid"
        gridHeight="max(480px, calc(100vh - 290px))"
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
            {canEditPartMaster && (
              <Popover open={moreActionsOpen} onOpenChange={setMoreActionsOpen}>
                <PopoverTrigger asChild>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="更多操作"
                    title="更多操作"
                    data-plm-more-actions="true"
                  >
                    <span>更多</span>
                    <ChevronDown size={13} aria-hidden="true" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" sideOffset={6} style={{ padding: 4, minWidth: 140 }}>
                  <Button
                    size="sm"
                    variant="ghost"
                    data-plm-open-bulk-enrich="true"
                    style={{ width: '100%', justifyContent: 'flex-start' }}
                    onClick={() => {
                      setMoreActionsOpen(false);
                      setBulkImportOpen(true);
                    }}
                  >
                    批量富化导入
                  </Button>
                </PopoverContent>
              </Popover>
            )}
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
  );
}
