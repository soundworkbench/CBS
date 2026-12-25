import {
  CollectionView,
  type HierarchyTreeAttachedRow,
  type HierarchyTreeBadgeTone,
  type HierarchyTreeColumn,
  type HierarchyTreeColumnPreset,
  type HierarchyTreeNode,
  type HierarchyTreeQuickFilter,
  type HierarchyTreeViewMode,
} from '@soundworkbench/workbench-kit';
import {
  Button,
  StatusPill,
  WorkbenchFacetedFilter,
} from '@soundworkbench/workbench-kit/patterns';
import type { APIClientLike } from '@nocobase/client';
import { Box, Download, FileText, Lock, X } from 'lucide-react';
import { EbomTreeTools, selectTreeRows } from '../ui/EbomTree';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { useViewer } from '../viewer';
import { pages } from '../api/routeCache';
import { canceled, errorText } from '../api/feedback';
import { requestAction } from '../api/workbenchApi';
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  NON_CLEANSABLE_PRODUCT_TYPES,
  type PlmBomEnrichedRow,
  type PlmBomInlineSubstitute,
  type PlmBomResponse,
  type PlmBomSummaryCard,
  type PlmPart,
  type PlmPartsFilter,
  type PlmPartsListResponse,
} from '../../shared/plm/index.js';
import type { BomLinkedDocsEntry } from '../../shared/product-workbench/types';
import type { PlmBomCatalogItem } from '../../shared/plm/bom-catalog';
import type {
  SapRectificationBomAnomalies,
  SapRectificationCategory,
} from '../../shared/plm/sap-rectification';
import { fetchPlmParts, fetchSapRectificationList } from './plmApi.js';
import { formatBomCategoryLabel, getSapTypeMeta, type ClientPlmBomSelection } from './plmClientTypes.js';
import { PlmBomCatalogPane } from './PlmBomCatalogPane.js';
import { PlmBomMetaRow } from './PlmBomMetaRow.js';
import { PlmPartsMasterTable } from './PlmBomTables.js';
import {
  PlmEbomAuxPanel,
  PlmEbomModeBar,
  type PlmEbomSourceMode,
} from './PlmEbomModeSection.js';
import { PlmPartsCatalogView } from './PlmPartsCatalogPanel.js';
import type { PlmPartsSubMode } from './PlmPartsSubBar.js';

export { csvCell } from './csvCell';
export type { PlmEbomSourceMode };

export type PlmBomViewMode = 'tree' | 'parts';
export type PlmRedlineFilter = 'all' | 'changed';
export type BomLinkedDocsLoadStatus = 'idle' | 'loading' | 'ready' | 'partial' | 'forbidden' | 'error';

export const LINKED_DOCS_CHUNK_SIZE = 500;
const LINKED_DOCS_CONCURRENCY = 2;

function chunkSapCodes(sapCodes: readonly string[], chunkSize = LINKED_DOCS_CHUNK_SIZE): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < sapCodes.length; i += chunkSize) {
    chunks.push(sapCodes.slice(i, i + chunkSize));
  }
  return chunks;
}

function isForbiddenError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: unknown; code?: unknown; response?: { status?: unknown } };
  const status = Number(e.status ?? e.response?.status ?? 0);
  if (status === 403) return true;
  if (typeof e.code === 'string' && /403|FORBIDDEN/i.test(e.code)) return true;
  return false;
}

function extractLinkedDocsMap(
  data: { bySapCode?: Record<string, BomLinkedDocsEntry>; items?: BomLinkedDocsEntry[] } | null | undefined,
): Record<string, BomLinkedDocsEntry> | null {
  if (!data || typeof data !== 'object') return null;
  const hasBySapCode =
    Boolean(data.bySapCode) && typeof data.bySapCode === 'object' && !Array.isArray(data.bySapCode);
  if (hasBySapCode && Object.keys(data.bySapCode!).length > 0) {
    return data.bySapCode!;
  }
  if (Array.isArray(data.items) && data.items.length > 0) {
    const map: Record<string, BomLinkedDocsEntry> = {};
    for (const entry of data.items) {
      if (entry && typeof entry.sapCode === 'string' && entry.sapCode.trim()) {
        map[entry.sapCode.trim()] = entry;
      }
    }
    return map;
  }
  if (hasBySapCode || Array.isArray(data.items)) {
    return {};
  }
  return null;
}
const emptyFacets = { types: [] as string[], bom: [] as string[], sources: [] as string[], cleansing: [] as string[] };
const EMPTY_BOM_ROWS: readonly PlmBomEnrichedRow[] = [];

const CAD_FILTER_OPTIONS = ['ALL', 'SolidWorks', 'UG', 'Cadence', 'Altium'] as const;

const PART_FILTER_OPTIONS = [
  { key: 'FERT', label: 'FERT 整机成品' },
  { key: 'HALB', label: 'HALB 自制半成品' },
  { key: 'HAWA', label: 'HAWA 外购组件' },
  { key: 'ROH', label: 'ROH 原料器件' },
];

const PARTS_PAGE_SIZE = 50;

export interface PlmBomTreeProps {
  bomSummaries: PlmBomSummaryCard[];
  totalBomHeaders?: number;
  bomSelection: ClientPlmBomSelection;
  bomResponse: PlmBomResponse | null;
  bomLoading?: boolean;
  bomError?: string | null;
  onRetryBom?: () => void;
  viewMode: PlmBomViewMode;
  ebomSourceMode?: PlmEbomSourceMode;
  onChangeEbomSourceMode?: (mode: PlmEbomSourceMode) => void;
  searchQuery: string;
  selectedSap: string | null;
  loading?: boolean;
  onChangeViewMode: (mode: PlmBomViewMode) => void;
  onSelectBom: (selection: ClientPlmBomSelection) => void;
  onSelectPart: (part: PlmPart, opts?: { hasSubBom?: boolean }) => void;
  partsMode?: PlmPartsSubMode;
  cleansingMode?: boolean;
  onOpenPartDetail?: (sapCode: string) => void;
  onSelectPartSap?: (sap: string, opts?: { hasSubBom?: boolean }) => void;
  partRequest?: React.ReactNode;
  onOpenBaselineFreeze?: () => void;
  onOpenBaselineDiff?: () => void;
  onOpenCadImport?: () => void;
  onToast?: (msg: string) => void;
  apiClient?: APIClientLike | null;
  enableLinkedDocs?: boolean;
  linkedDocsBySap?: Record<string, BomLinkedDocsEntry>;
  onOpenLinkedDoc?: (sapCode: string, entry: BomLinkedDocsEntry) => void;
  onProductTypeLabelsChange?: (labels: Record<string, string | undefined>) => void;
  split3dOpen?: boolean;
  onToggleSplit3d?: (open: boolean) => void;
  sapAnomalies?: SapRectificationBomAnomalies | null;
  onOpenSapRectification?: () => void;
}

const BOM_SAP_ANOMALY_LABELS: Record<SapRectificationCategory, string> = {
  qty_1000x: '用量放大千倍',
  self_reference: 'BOM 自引用',
  unit_mismatch: '单位错配',
  obsolete_child_in_active_bom: '在用 BOM 挂作废子件',
  duplicate_or_single_source: '重复与高频单源',
};

const BOM_VIEW_MODES: readonly HierarchyTreeViewMode[] = ['tree', 'single', 'rollup'];
const BOM_ROLLUP_SUM_KEYS: readonly string[] = ['qty'];
const NON_CLEANSABLE_SET = new Set<string>(NON_CLEANSABLE_PRODUCT_TYPES);

export const BOM_COLUMN_PRESETS: readonly HierarchyTreeColumnPreset[] = [
  {
    id: 'engineering',
    label: '工程结构',
    columnKeys: ['sap', 'spec', 'qty', 'rev', 'status', 'docs', 'plant', 'diff'],
  },
  {
    id: 'smt',
    label: '电子 SMT',
    columnKeys: ['sap', 'refDes', 'qty', 'unit', 'mpn', 'mfrBrand', 'packageSpec', 'preferredGrade'],
  },
  {
    id: 'compliance',
    label: '图档合规',
    columnKeys: ['sap', 'rev', 'status', 'docs', 'exGuard', 'cleansing', 'plant'],
  },
  {
    id: 'cost_risk',
    label: '成本风险',
    columnKeys: ['sap', 'qty', 'unit', 'supplyRisk', 'subCount', 'reuse', 'status', 'diff'],
  },
];

function substituteBadgeTone(sub: PlmBomInlineSubstitute): HierarchyTreeBadgeTone {
  if (sub.rankLabel === '防爆禁替') return 'danger';
  if (sub.rankLabel === '优先替代') return 'ok';
  return 'info';
}

function isSingleSourceBomRow(row: PlmBomEnrichedRow): boolean {
  if (row.hasChildren) return false;
  if (row.substitutes?.some((sub) => sub.rankLabel !== '防爆禁替')) return false;
  const approvedAvl = row.part?.avl?.filter((item) => item.status === 'approved').length ?? 0;
  return approvedAvl <= 1;
}

function isUncleanedBomRow(row: PlmBomEnrichedRow): boolean {
  if (!row.part) return false;
  const status = row.part.cleansingStatus;
  if (status === 'approved') return false;
  if (
    status === 'pending' ||
    status === 'pending_review' ||
    status === 'external_draft' ||
    status === 'conflict'
  ) {
    return true;
  }
  const productType = (row.part.productType ?? '').trim().toUpperCase();
  return !NON_CLEANSABLE_SET.has(productType) && !row.part.specNormalized;
}

function formatCleansingLabel(status?: PlmPart['cleansingStatus']): string {
  if (status === 'approved') return '已核准';
  if (status === 'conflict') return '有冲突';
  if (status === 'pending_review') return '待复核';
  if (status === 'external_draft') return '待核准';
  if (status === 'pending') return '待清洗';
  return '未清洗';
}

const BOM_DIFF_LABELS = { add: '+ 新增', mod: '~ 升版', del: '- 移除' } as const;
const BOM_DIFF_STATUS_MAP: Record<
  PlmBomEnrichedRow['diff'],
  HierarchyTreeNode<BomTreeNodeData>['diffStatus']
> = {
  same: undefined,
  add: 'added',
  mod: 'changed',
  del: 'removed',
};

interface BomTreeNodeData {
  row: PlmBomEnrichedRow;
  rowKey: string;
  match?: boolean;
}

export type BomPartKind = 'assembly' | 'subassembly' | 'pcba' | 'electronic' | 'mechanical';

export function classifyBomPartKind(row: PlmBomEnrichedRow): BomPartKind {
  const part = row.part;
  const code = (part?.productType ?? '').trim().toUpperCase();
  const hint = `${part?.name ?? ''} ${part?.category ?? ''} ${part?.spec ?? ''}`;
  if (row.lvl === 0 || code === 'FERT') return 'assembly';
  if (part?.shape === 'pcb' || code === '9003' || /pcba|pcb|主板|电路板|控制板|屏蔽箱/i.test(hint)) {
    return 'pcba';
  }
  if (row.hasChildren || code === 'HALB') return 'subassembly';
  if (
    code === '9005' ||
    code === 'ROH' ||
    part?.tool === 'Cadence' ||
    part?.tool === 'Altium' ||
    /电子|元器件|电阻|电容|芯片|传感器|连接器|二极管|晶体|ic\b|mos/i.test(hint)
  ) {
    return 'electronic';
  }
  return 'mechanical';
}

function PartKindMicroIcon({ kind }: { kind: BomPartKind }) {
  const paths: Record<BomPartKind, React.ReactNode> = {
    assembly: (
      <>
        <path d="M8 1.75 13.5 4.8v6.4L8 14.25 2.5 11.2V4.8L8 1.75Z" />
        <path d="M2.5 4.8 8 7.85l5.5-3.05M8 7.85v6.4" />
      </>
    ),
    subassembly: (
      <>
        <path d="M8 2.25 13.5 5.2 8 8.15 2.5 5.2 8 2.25Z" />
        <path d="M2.5 8.1 8 11.05l5.5-2.95M2.5 10.9 8 13.85l5.5-2.95" />
      </>
    ),
    pcba: (
      <>
        <rect x="3" y="3" width="10" height="10" rx="1.6" />
        <rect x="6" y="6" width="4" height="4" rx="0.6" />
        <path d="M6 1.5V3M10 1.5V3M6 13v1.5M10 13v1.5M1.5 6H3M1.5 10H3M13 6h1.5M13 10h1.5" />
      </>
    ),
    electronic: (
      <>
        <path d="M1.5 8h2.5l1.2-3 2 6 2-6 1.3 3H14.5" />
      </>
    ),
    mechanical: (
      <>
        <path d="M8 1.75 13.25 4.8v6.4L8 14.25 2.75 11.2V4.8L8 1.75Z" />
        <circle cx="8" cy="8" r="2.2" />
      </>
    ),
  };
  return (
    <span
      className={`rd-ebom-kind-icon rd-ebom-kind-icon--${kind}`}
      data-plm-part-kind={kind}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 16 16"
        width="15"
        height="15"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {paths[kind]}
      </svg>
    </span>
  );
}

function isStepModelFile(file: BomLinkedDocsEntry['files'][number]): boolean {
  const cat = String(file.fileCategory ?? '').toLowerCase();
  const name = String(file.fileName ?? '').toLowerCase();
  return (
    cat.includes('step') ||
    cat.includes('3d') ||
    cat.includes('cad') ||
    /\.(?:stp|step|igs|iges|sldprt|sldasm|prt|x_t|obj|glb)$/.test(name)
  );
}

function summarizeSignoffStatus(
  entry: BomLinkedDocsEntry,
): { key: 'released' | 'in_signoff' | 'draft'; tone: 'ok' | 'info' | 'warn'; label: string } | null {
  const { totalPackages, releasedCount, inSignoffCount, draftCount } = entry.signoffSummary;
  if (totalPackages <= 0) return null;
  if (releasedCount > 0 && inSignoffCount === 0 && draftCount === 0) {
    return { key: 'released', tone: 'ok', label: `已签发 (${releasedCount})` };
  }
  if (inSignoffCount > 0) {
    return { key: 'in_signoff', tone: 'info', label: `会签中 (${inSignoffCount})` };
  }
  return { key: 'draft', tone: 'warn', label: `图包草稿 (${draftCount || totalPackages})` };
}

function bomRowKey(row: PlmBomEnrichedRow, index: number) {
  return `${index}:${row.lvl}:${row.sap}:${row.itemNo ?? ''}`;
}

export function selectBomRows(
  rows: readonly PlmBomEnrichedRow[],
  { redlineFilter, cadTool, query, lifecycle = [] }: { redlineFilter: PlmRedlineFilter; cadTool: string; query: string; lifecycle?: string[] },
  collapsedMap: Record<string, boolean>,
) {
  const filtering = lifecycle.length > 0 || redlineFilter === 'changed' || cadTool !== 'ALL' || Boolean(query);
  const keyed = rows.map((row, idx) => ({ row, rowKey: bomRowKey(row, idx) }));
  return selectTreeRows(keyed, ({ row }) => row.lvl,
    ({ row, rowKey }) => row.hasChildren && Boolean(collapsedMap[rowKey]),
    filtering ? ({ row }) => {
      const text = `${row.sap} ${row.part?.name ?? ''} ${row.part?.spec ?? ''} ${row.diffTxt ?? ''} ${row.plant ?? ''}`;
      return (!lifecycle.length || lifecycle.includes(row.part?.lifecycle || '未知')) &&
        (redlineFilter === 'all' || row.diff !== 'same') &&
        (cadTool === 'ALL' || row.part?.tool === cadTool) && text.toLowerCase().includes(query);
    } : undefined,
  ).map(({ entry, match }) => ({ ...entry, match }));
}

function usePillThumb(depKey: string) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [rect, setRect] = useState({ left: 0, width: 0, ready: false });

  useLayoutEffect(() => {
    const sync = () => {
      const box = containerRef.current;
      if (!box) return;
      const active = box.querySelector<HTMLElement>('.cs-tab-pill[data-state="active"]');
      if (!active) return;
      setRect({ left: active.offsetLeft, width: active.offsetWidth, ready: true });
    };
    sync();
    const raf = requestAnimationFrame(sync);
    window.addEventListener('resize', sync);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', sync);
    };
  }, [depKey]);

  return { containerRef, rect };
}

interface PlmBomHierarchySectionProps {
  tableKey: string;
  nodes: HierarchyTreeNode<BomTreeNodeData>[];
  columns: HierarchyTreeColumn<BomTreeNodeData>[];
  expandedAttachedIds: readonly string[];
  quickFilters: readonly HierarchyTreeQuickFilter<BomTreeNodeData>[];
  rollupBy: (node: HierarchyTreeNode<BomTreeNodeData>) => string | null | undefined;
  selectedId: string | null;
  onSelect: (node: HierarchyTreeNode<BomTreeNodeData>) => void;
  linkedDocsStatus: BomLinkedDocsLoadStatus;
  hasActiveBom: boolean;
  rawRowCount: number;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  lifecycle: string[];
  onLifecycleChange: (values: string[]) => void;
  lifecycleOptions: Array<{ value: string; label: string }>;
}

function filterTreeByQuickFilter<T>(
  nodes: readonly HierarchyTreeNode<T>[],
  match: (node: HierarchyTreeNode<T>) => boolean,
): HierarchyTreeNode<T>[] {
  const result: HierarchyTreeNode<T>[] = [];
  for (const node of nodes) {
    const filteredChildren = node.children ? filterTreeByQuickFilter(node.children, match) : undefined;
    if (match(node) || (filteredChildren && filteredChildren.length > 0)) {
      result.push(
        filteredChildren && filteredChildren.length > 0
          ? { ...node, children: filteredChildren }
          : node.children
            ? { ...node, children: [] }
            : node,
      );
    }
  }
  return result;
}

const PlmBomHierarchySection = React.memo(function PlmBomHierarchySection({
  tableKey,
  nodes,
  columns,
  expandedAttachedIds,
  quickFilters,
  rollupBy,
  selectedId,
  onSelect,
  linkedDocsStatus,
  hasActiveBom,
  rawRowCount,
  searchQuery,
  onSearchChange,
  lifecycle,
  onLifecycleChange,
  lifecycleOptions,
}: PlmBomHierarchySectionProps) {
  const [activePresetId, setActivePresetId] = useState<string>(
    () => BOM_COLUMN_PRESETS[0]?.id ?? 'engineering',
  );
  const [activeQuickFilterId, setActiveQuickFilterId] = useState<string | null>(null);

  const activeQuickFilter = useMemo(
    () => (activeQuickFilterId ? quickFilters.find((qf) => qf.id === activeQuickFilterId) ?? null : null),
    [activeQuickFilterId, quickFilters],
  );

  const effectiveColumns = useMemo(() => {
    const preset = BOM_COLUMN_PRESETS.find((p) => p.id === activePresetId);
    if (!preset) return columns;
    const byKey = new Map(columns.map((col) => [col.key, col]));
    const ordered: HierarchyTreeColumn<BomTreeNodeData>[] = [];
    for (const key of preset.columnKeys) {
      const col = byKey.get(key);
      if (col) ordered.push(col);
    }
    return ordered.length > 0 ? ordered : columns;
  }, [activePresetId, columns]);

  const visibleColumnKeys = useMemo(
    () => effectiveColumns.map((col) => col.key),
    [effectiveColumns],
  );

  const effectiveNodes = useMemo(
    () => (activeQuickFilter ? filterTreeByQuickFilter(nodes, activeQuickFilter.match) : nodes),
    [activeQuickFilter, nodes],
  );

  const { nodeById, flatItems } = useMemo(() => {
    const map = new Map<string, HierarchyTreeNode<BomTreeNodeData>>();
    const items: BomTreeNodeData[] = [];
    const visit = (list: readonly HierarchyTreeNode<BomTreeNodeData>[]) => {
      for (const node of list) {
        map.set(node.id, node);
        items.push(node.data);
        if (node.children?.length) visit(node.children);
      }
    };
    visit(effectiveNodes);
    return { nodeById: map, flatItems: items };
  }, [effectiveNodes]);

  const handleDelegatedRowClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest(
          'button, a, input, select, textarea, label, [role="button"], [role="columnheader"], .ag-header, [data-attached="true"], [data-plm-ebom-controls="true"], [data-slot="grid-tree-summary-label"], [data-slot="grid-tree-toolbar"], [data-slot="tree-focus-breadcrumb"], [data-slot="tree-column-presets"], [data-slot="tree-quick-filters"]',
        )
      ) {
        return;
      }
      const rowId = target.closest<HTMLElement>('[role="row"][row-id]')?.getAttribute('row-id');
      if (!rowId) return;
      const matched = nodeById.get(rowId);
      if (!matched) return;
      onSelect(matched);
    },
    [nodeById, onSelect],
  );

  return (
    <div
      className="rd-ebom-tree"
      data-plm-table="ebom"
      data-plm-linked-docs-status={linkedDocsStatus}
      onClick={handleDelegatedRowClick}
    >
      <div className="rd-ebom-control-bar" data-plm-ebom-controls="true">
        <div className="rd-ebom-control-primary">
          <EbomTreeTools query={searchQuery} onChange={onSearchChange} />
          <WorkbenchFacetedFilter
            title="受控状态"
            value={lifecycle}
            onChange={onLifecycleChange}
            options={lifecycleOptions}
          />
          {nodes.length > 0 && (
            <div
              role="group"
              aria-label="列视图预设"
              className="sw-rc-tree-presets"
              data-slot="tree-column-presets"
            >
              {BOM_COLUMN_PRESETS.map((preset) => (
                <Button
                  key={preset.id}
                  size="sm"
                  variant={activePresetId === preset.id ? 'secondary' : 'ghost'}
                  aria-pressed={activePresetId === preset.id}
                  onClick={() => setActivePresetId(preset.id)}
                >
                  {preset.label}
                </Button>
              ))}
            </div>
          )}
        </div>
        {nodes.length > 0 && quickFilters.length > 0 && (
          <div
            role="group"
            aria-label="快速筛选"
            className="sw-rc-tree-quick-filters"
            data-slot="tree-quick-filters"
          >
            {quickFilters.map((qf) => {
              const pressed = activeQuickFilterId === qf.id;
              return (
                <button
                  key={qf.id}
                  type="button"
                  className="sw-rc-tree-qf-chip"
                  data-slot="tree-quick-filter"
                  data-tone={qf.tone}
                  aria-pressed={pressed}
                  onClick={() =>
                    setActiveQuickFilterId((prev) => (prev === qf.id ? null : qf.id))
                  }
                >
                  <span>{qf.label}</span>
                  {qf.count != null && (
                    <span className="sw-rc-tree-qf-count">{qf.count}</span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {nodes.length === 0 ? (
        <div className="plm-empty">
          {!hasActiveBom && rawRowCount === 0
            ? '暂无可展开的 SAP EBOM 数据，请先同步 SAP 主数据或点击上方「导入 CAD BOM」'
            : '当前筛选条件下无匹配 EBOM 物料'}
        </div>
      ) : (
        <CollectionView<BomTreeNodeData>
          key={tableKey}
          label="SAP EBOM 树表"
          items={flatItems}
          getItemId={(item) => item.rowKey}
          modes={['tree']}
          defaultDisplayMode="tree"
          tableEngine="grid"
          gridHeight="max(480px, calc(100vh - 300px))"
          density="compact"
          searchable={false}
          activeId={selectedId}
          visibleColumns={visibleColumnKeys}
          tree={{
            'aria-label': 'SAP EBOM 树表',
            firstColumnLabel: 'BOM 结构与物料',
            nodes: effectiveNodes,
            columns: effectiveColumns,
            density: 'compact',
            stickyFirstColumn: true,
            focusable: true,
            showCounts: true,
            expandedAttachedIds,
            viewModes: BOM_VIEW_MODES,
            rollupBy,
            rollupSumKeys: BOM_ROLLUP_SUM_KEYS,
            columnPresets: BOM_COLUMN_PRESETS,
            quickFilters,
            defaultExpandedLevel: Infinity,
            summaryRow: true,
          }}
        />
      )}
    </div>
  );
});

export function PlmBomTree({
  bomSelection,
  bomResponse,
  bomLoading = false,
  bomError,
  onRetryBom,
  viewMode,
  ebomSourceMode: controlledEbomSourceMode,
  onChangeEbomSourceMode,
  selectedSap,
  loading = false,
  onChangeViewMode,
  onSelectBom,
  onSelectPart,
  onSelectPartSap,
  cleansingMode,
  onOpenPartDetail,
  partRequest,
  onOpenBaselineFreeze,
  onOpenBaselineDiff,
  onToast,
  apiClient,
  enableLinkedDocs = true,
  linkedDocsBySap,
  onOpenLinkedDoc,
  onProductTypeLabelsChange,
  split3dOpen: controlledSplit3dOpen,
  onToggleSplit3d,
  sapAnomalies,
  onOpenSapRectification,
}: PlmBomTreeProps) {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  // Tree state
  const [internalEbomSourceMode, setInternalEbomSourceMode] = useState<PlmEbomSourceMode>('sap');
  const [activeDraftBomId, setActiveDraftBomId] = useState<number | null>(null);
  const [ownSplit3dOpen, setOwnSplit3dOpen] = useState<boolean>(false);
  const isSplit3dOpen = controlledSplit3dOpen ?? ownSplit3dOpen;
  const setSplit3dOpen = useCallback(
    (next: boolean) => {
      setOwnSplit3dOpen(next);
      onToggleSplit3d?.(next);
    },
    [onToggleSplit3d],
  );
  const [highlighted3dSap, setHighlighted3dSap] = useState<string | null>(null);
  const [collapsedAttachedOverrides, setCollapsedAttachedOverrides] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const ebomSourceMode = controlledEbomSourceMode ?? internalEbomSourceMode;
  const setEbomSourceMode = useCallback(
    (next: PlmEbomSourceMode) => {
      setInternalEbomSourceMode(next);
      onChangeEbomSourceMode?.(next);
    },
    [onChangeEbomSourceMode],
  );
  const handleSelectFormalBom = useCallback(
    (selection: ClientPlmBomSelection) => {
      setActiveDraftBomId(null);
      onSelectBom(selection);
      if (ebomSourceMode === 'draft') {
        setEbomSourceMode('sap');
      }
    },
    [ebomSourceMode, onSelectBom, setEbomSourceMode],
  );
  const handleSelectDraftBom = useCallback(
    (item?: PlmBomCatalogItem) => {
      setActiveDraftBomId(item?.draftBomId ?? null);
      setEbomSourceMode('draft');
    },
    [setEbomSourceMode],
  );
  const [cadTool, setCadTool] = useState<(typeof CAD_FILTER_OPTIONS)[number]>('ALL');
  const [lifecycle, setLifecycle] = useState<string[]>([]);
  const [bomTreeQuery, setBomTreeQuery] = useState<string>('');
  const [fetchedLinkedDocs, setFetchedLinkedDocs] = useState<Record<string, BomLinkedDocsEntry>>({});
  const [verifiedLinkedDocSaps, setVerifiedLinkedDocSaps] = useState<ReadonlySet<string>>(() => new Set());
  const [forbiddenLinkedDocSaps, setForbiddenLinkedDocSaps] = useState<ReadonlySet<string>>(() => new Set());
  const [failedLinkedDocSaps, setFailedLinkedDocSaps] = useState<ReadonlySet<string>>(() => new Set());
  const [linkedDocsStatus, setLinkedDocsStatus] = useState<BomLinkedDocsLoadStatus>('idle');
  const [linkedDocsError, setLinkedDocsError] = useState<string | null>(null);
  const [linkedDocsRetryNonce, setLinkedDocsRetryNonce] = useState<number>(0);
  const linkedDocsReqSeqRef = useRef(0);
  const linkedDocsScopeKeyRef = useRef('');
  const fetchedLinkedDocsRef = useRef<Record<string, BomLinkedDocsEntry>>({});
  const verifiedLinkedDocSapsRef = useRef<ReadonlySet<string>>(new Set());

  // Scalable Material Master server-paginated state
  const [partsInputQuery, setPartsInputQuery] = useState<string>('');
  const [debouncedPartsQuery, setDebouncedPartsQuery] = useState<string>('');
  const [partFacets, setPartFacets] = useState(() =>
    cleansingMode ? { ...emptyFacets, cleansing: ['review', 'pending'] } : emptyFacets);
  const hasPartFacets = Object.values(partFacets).some(values => values.length > 0);
  const changeFacet = (key: keyof typeof partFacets) => (values: string[]) => {
    setPartFacets(prev => ({ ...prev, [key]: values }));
    setPartsPage(1);
  };
  const [partsPage, setPartsPage] = useState<number>(1);
  const viewer = useViewer();
  const [partsData, setPartsData] = useState<PlmPartsListResponse | null>(() => pages.parts.get(viewer) ?? null);
  const [partsLoading, setPartsLoading] = useState<boolean>(false);
  const [partsError, setPartsError] = useState<string | null>(null);
  const partsReqSeqRef = useRef(0);

  const cadPill = usePillThumb(`bom-cad:${cadTool}`);
  const bom = bomResponse?.bom ?? null;
  const canUseBom = Boolean(bom) && !bomLoading && !bomError;
  const bomDiff = bomResponse?.diffSummary ?? null;
  const isSapLiveBom = bom?.dataSource === 'sap_live' || Boolean(bom?.bomKey);

  const bomResetKey = `${bomSelection.productId}|${bomSelection.bomKey ?? ''}|${bomSelection.plant ?? ''}`;
  useEffect(() => {
    setLifecycle([]);
    setCadTool('ALL');
    setHighlighted3dSap(null);
    setCollapsedAttachedOverrides(new Set());
  }, [bomResetKey]);

  const effectiveRawPartsQuery = partsInputQuery.trim();
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedPartsQuery(effectiveRawPartsQuery);
      setPartsPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [effectiveRawPartsQuery]);

  const loadPartsPage = useCallback(async () => {
    const seq = ++partsReqSeqRef.current;
    setPartsLoading(true);
    setPartsError(null);
    const filter: PlmPartsFilter = {
      page: partsPage,
      pageSize: PARTS_PAGE_SIZE,
    };
    const { types, bom, sources, cleansing } = partFacets;
    if (cleansing.length) filter.cleansingStatus = cleansing.join(',');
    if (debouncedPartsQuery) filter.q = debouncedPartsQuery;
    if (types.length) filter.productType = types.join(',');
    else if (cleansingMode) filter.excludeProductTypes = NON_CLEANSABLE_PRODUCT_TYPES.join(',');
    if (bom.length === 1) filter.hasBom = bom[0] === 'yes';
    if (sources.length === 1) filter.dataSource = sources[0] === 'seed' ? 'seed' : 'sap_live';
    try {
      const first = !cleansingMode && !hasPartFacets && !debouncedPartsQuery && partsPage === 1;
      const res = await pages.parts.refresh(first ? viewer : undefined, () => fetchPlmParts(filter));
      if (seq !== partsReqSeqRef.current) return;
      setPartsData(res);
    } catch (err) {
      if (seq !== partsReqSeqRef.current) return;
      setPartsError(errorText(err, '物料主数据加载失败'));
    } finally {
      if (seq === partsReqSeqRef.current) {
        setPartsLoading(false);
      }
    }
  }, [cleansingMode, debouncedPartsQuery, partFacets, hasPartFacets, partsPage, viewer]);

  useEffect(() => {
    if (viewMode !== 'parts' || !cleansingMode) return;
    void loadPartsPage();
  }, [viewMode, cleansingMode, loadPartsPage]);

  const query = bomTreeQuery.trim().toLowerCase();
  const rawBomRows = bomDiff?.rows ?? bomResponse?.rows ?? EMPTY_BOM_ROWS;

  const uniqueBomSapCodes = useMemo(
    () =>
      Array.from(
        new Set(rawBomRows.map((row) => String(row.sap ?? '').trim()).filter(Boolean)),
      ),
    [rawBomRows],
  );
  const bomSapCodesKey = uniqueBomSapCodes.join('|');
  const bomLinkedDocsScopeKey = `${bomResetKey}||${bomSapCodesKey}`;

  const retryLinkedDocs = useCallback(() => {
    setLinkedDocsRetryNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    const scopeChanged = linkedDocsScopeKeyRef.current !== bomLinkedDocsScopeKey;
    linkedDocsScopeKeyRef.current = bomLinkedDocsScopeKey;
    const sapCodes = bomSapCodesKey ? bomSapCodesKey.split('|') : [];

    const resetLinkedDocsCache = () => {
      fetchedLinkedDocsRef.current = {};
      verifiedLinkedDocSapsRef.current = new Set();
      setFetchedLinkedDocs((prev) => (Object.keys(prev).length > 0 ? {} : prev));
      setVerifiedLinkedDocSaps((prev) => (prev.size > 0 ? new Set() : prev));
      setForbiddenLinkedDocSaps((prev) => (prev.size > 0 ? new Set() : prev));
      setFailedLinkedDocSaps((prev) => (prev.size > 0 ? new Set() : prev));
      setLinkedDocsError((prev) => (prev !== null ? null : prev));
    };

    if (
      viewMode !== 'tree' ||
      ebomSourceMode !== 'sap' ||
      !enableLinkedDocs ||
      linkedDocsBySap !== undefined ||
      sapCodes.length === 0
    ) {
      linkedDocsReqSeqRef.current += 1;
      resetLinkedDocsCache();
      setLinkedDocsStatus((prev) => (prev !== 'idle' ? 'idle' : prev));
      return;
    }

    const unverifiedSaps = scopeChanged
      ? sapCodes
      : sapCodes.filter((sap) => !verifiedLinkedDocSapsRef.current.has(sap));
    const isPartialRetry =
      !scopeChanged && unverifiedSaps.length > 0 && verifiedLinkedDocSapsRef.current.size > 0;

    if (!isPartialRetry) {
      resetLinkedDocsCache();
    }

    const ctrl = new AbortController();
    const seq = ++linkedDocsReqSeqRef.current;
    const scopeKey = bomLinkedDocsScopeKey;

    const accDocs: Record<string, BomLinkedDocsEntry> = isPartialRetry ? { ...fetchedLinkedDocsRef.current } : {};
    const accVerified = new Set<string>(isPartialRetry ? verifiedLinkedDocSapsRef.current : []);
    const accForbidden = new Set<string>();
    const accFailed = new Set<string>();

    const sapCodesToFetch = isPartialRetry ? unverifiedSaps : sapCodes;
    const chunks = chunkSapCodes(sapCodesToFetch, LINKED_DOCS_CHUNK_SIZE);

    setLinkedDocsStatus('loading');
    setLinkedDocsError(null);

    const isStale = () =>
      ctrl.signal.aborted || seq !== linkedDocsReqSeqRef.current || scopeKey !== linkedDocsScopeKeyRef.current;

    let nextChunkIdx = 0;
    let lastError: string | null = null;
    let forbiddenTriggered = false;
    const workerCount = Math.min(LINKED_DOCS_CONCURRENCY, chunks.length);

    const runWorker = async () => {
      while (nextChunkIdx < chunks.length) {
        if (isStale() || forbiddenTriggered) return;
        const chunk = chunks[nextChunkIdx++]!;
        try {
          const { data } = await requestAction<{
            bySapCode?: Record<string, BomLinkedDocsEntry>;
            items?: BomLinkedDocsEntry[];
          }>({
            action: 'plmBomLinkedDocs',
            method: 'POST',
            data: { sapCodes: chunk },
            client: apiClient,
            signal: ctrl.signal,
          });
          if (isStale() || forbiddenTriggered) return;
          const parsed = extractLinkedDocsMap(data);
          if (!parsed) {
            for (const sap of chunk) {
              if (!accVerified.has(sap)) accFailed.add(sap);
            }
            lastError = lastError ?? '受控图档与合规锁返回格式异常';
            continue;
          }
          for (const [rawCode, entry] of Object.entries(parsed)) {
            const code = rawCode.trim();
            if (!code) continue;
            accDocs[code] = entry;
            accVerified.add(code);
            accFailed.delete(code);
            accForbidden.delete(code);
          }
          for (const sap of chunk) {
            if (!accVerified.has(sap)) {
              accFailed.add(sap);
            }
          }
          fetchedLinkedDocsRef.current = { ...accDocs };
          verifiedLinkedDocSapsRef.current = new Set(accVerified);
        } catch (err) {
          if (isStale() || canceled(err)) return;
          if (isForbiddenError(err)) {
            forbiddenTriggered = true;
            nextChunkIdx = chunks.length;
            for (const key of Object.keys(accDocs)) {
              delete accDocs[key];
            }
            accVerified.clear();
            accFailed.clear();
            for (const sap of sapCodes) {
              accForbidden.add(sap);
            }
            fetchedLinkedDocsRef.current = {};
            verifiedLinkedDocSapsRef.current = new Set();
            setFetchedLinkedDocs({});
            setVerifiedLinkedDocSaps(new Set());
            setForbiddenLinkedDocSaps(new Set(accForbidden));
            setFailedLinkedDocSaps(new Set());
            lastError = errorText(err, '当前角色无权查看受控图档与合规锁');
          } else if (!forbiddenTriggered) {
            for (const sap of chunk) {
              if (!accVerified.has(sap)) accFailed.add(sap);
            }
            lastError = lastError ?? errorText(err, '受控图档与合规锁加载失败');
          }
        }
      }
    };

    void Promise.all(Array.from({ length: workerCount }, () => runWorker())).then(() => {
      if (isStale()) return;
      if (forbiddenTriggered) {
        const allForbidden = new Set(sapCodes);
        fetchedLinkedDocsRef.current = {};
        verifiedLinkedDocSapsRef.current = new Set();
        setFetchedLinkedDocs({});
        setVerifiedLinkedDocSaps(new Set());
        setForbiddenLinkedDocSaps(allForbidden);
        setFailedLinkedDocSaps(new Set());
        setLinkedDocsStatus('forbidden');
        setLinkedDocsError(lastError ?? '当前角色无权查看受控图档与合规锁');
        return;
      }

      let verifiedCount = 0;
      let forbiddenCount = 0;
      let failedCount = 0;
      for (const sap of sapCodes) {
        if (accVerified.has(sap)) {
          verifiedCount += 1;
        } else if (accForbidden.has(sap)) {
          forbiddenCount += 1;
        } else {
          accFailed.add(sap);
          failedCount += 1;
        }
      }

      fetchedLinkedDocsRef.current = { ...accDocs };
      verifiedLinkedDocSapsRef.current = new Set(accVerified);
      setFetchedLinkedDocs(fetchedLinkedDocsRef.current);
      setVerifiedLinkedDocSaps(verifiedLinkedDocSapsRef.current);
      setForbiddenLinkedDocSaps(new Set(accForbidden));
      setFailedLinkedDocSaps(new Set(accFailed));

      if (verifiedCount === sapCodes.length) {
        setLinkedDocsStatus('ready');
        setLinkedDocsError(null);
      } else if (verifiedCount > 0) {
        setLinkedDocsStatus('partial');
        setLinkedDocsError(lastError ?? '部分物料受控图档与合规锁未核实');
      } else if (forbiddenCount > 0 && failedCount === 0) {
        setLinkedDocsStatus('forbidden');
        setLinkedDocsError(lastError ?? '当前角色无权查看受控图档与合规锁');
      } else {
        setLinkedDocsStatus('error');
        setLinkedDocsError(lastError ?? '受控图档与合规锁加载失败');
      }
    });

    return () => ctrl.abort();
  }, [
    apiClient,
    bomLinkedDocsScopeKey,
    bomSapCodesKey,
    ebomSourceMode,
    enableLinkedDocs,
    linkedDocsBySap,
    linkedDocsRetryNonce,
    viewMode,
  ]);

  const effectiveLinkedDocs = linkedDocsBySap ?? fetchedLinkedDocs;

  const [fetchedSapAnomalies, setFetchedSapAnomalies] = useState<SapRectificationBomAnomalies | null>(null);
  useEffect(() => {
    if (sapAnomalies !== undefined || viewMode !== 'tree' || ebomSourceMode !== 'sap' || !bomResponse) {
      return;
    }
    const controller = new AbortController();
    fetchSapRectificationList(
      { status: 'open', page: 1, pageSize: 1 },
      { client: apiClient, signal: controller.signal },
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        setFetchedSapAnomalies(res?.bomAnomalies ?? null);
      })
      .catch(() => {
        // Silent fallback: SAP rectification fetch failure must never disrupt BOM rendering.
      });
    return () => controller.abort();
  }, [apiClient, bomResponse?.bom?.id, ebomSourceMode, sapAnomalies, viewMode]);

  const effectiveSapAnomalies = sapAnomalies !== undefined ? sapAnomalies : fetchedSapAnomalies;

  const getSapAnomalyHit = useCallback(
    (sapCode: string) => {
      if (!effectiveSapAnomalies) return null;
      const sap = String(sapCode ?? '').trim();
      if (!sap) return null;
      const parentHit = effectiveSapAnomalies.byParentSap?.[sap];
      const childHit = effectiveSapAnomalies.byChildSap?.[sap];
      if (!parentHit && !childHit) return null;
      const p0 = (parentHit?.p0 ?? 0) + (childHit?.p0 ?? 0);
      const p1 = (parentHit?.p1 ?? 0) + (childHit?.p1 ?? 0);
      const count = (parentHit?.count ?? 0) + (childHit?.count ?? 0);
      const categories = Array.from(
        new Set<SapRectificationCategory>([
          ...(parentHit?.categories ?? []),
          ...(childHit?.categories ?? []),
        ]),
      );
      return { p0, p1, count, categories };
    },
    [effectiveSapAnomalies],
  );

  const handleClickSapAnomaly = useCallback(
    (sapCode: string, hit: { p0: number; p1: number; count: number; categories: SapRectificationCategory[] }) => {
      const catText = hit.categories.map((c) => BOM_SAP_ANOMALY_LABELS[c] ?? c).join('、');
      onToast?.(
        `物料 ${sapCode} 命中 ${hit.count} 项 SAP 异常（P0 ${hit.p0} · P1 ${hit.p1}）：${catText}`,
      );
      onOpenSapRectification?.();
    },
    [onOpenSapRectification, onToast],
  );

  const diffCounts = bomDiff?.counts;
  const changedCount = diffCounts ? diffCounts.added + diffCounts.modified + diffCounts.removed : 0;
  const isBomFiltering = Boolean(lifecycle.length || query || cadTool !== 'ALL');

  const visibleBomRows = useMemo(
    () => selectBomRows(rawBomRows, { redlineFilter: 'all', cadTool, query, lifecycle }, {}),
    [rawBomRows, cadTool, query, lifecycle],
  );

  const openPartForRow = useCallback((row: PlmBomEnrichedRow) => {
    const hasSubBom = Boolean(row.hasChildren || row.part?.hasBom);
    if (onSelectPartSap) {
      onSelectPartSap(row.sap, { hasSubBom });
    } else if (row.part) {
      onSelectPart(row.part, { hasSubBom });
    }
  }, [onSelectPart, onSelectPartSap]);

  const handleClickSapLink = useCallback(
    (row: PlmBomEnrichedRow) => {
      if (isSplit3dOpen) {
        openPartForRow(row);
        return;
      }
      if (onOpenPartDetail) onOpenPartDetail(row.sap);
      else openPartForRow(row);
    },
    [isSplit3dOpen, onOpenPartDetail, openPartForRow],
  );

  const handleClickSubstituteSap = useCallback(
    (substituteSap: string) => {
      if (onSelectPartSap) {
        onSelectPartSap(substituteSap);
      } else if (onOpenPartDetail) {
        onOpenPartDetail(substituteSap);
      }
    },
    [onOpenPartDetail, onSelectPartSap],
  );

  const toggleAttachedRow = useCallback((rowKey: string) => {
    setCollapsedAttachedOverrides((prev) => {
      const next = new Set(prev);
      if (!next.delete(rowKey)) next.add(rowKey);
      return next;
    });
  }, []);

  const expandedAttachedIds = useMemo(
    () =>
      visibleBomRows
        .filter(({ row, rowKey }) => (row.substitutes?.length ?? 0) > 0 && !collapsedAttachedOverrides.has(rowKey))
        .map(({ rowKey }) => rowKey),
    [collapsedAttachedOverrides, visibleBomRows],
  );

  const expandedAttachedSet = useMemo(
    () => new Set(expandedAttachedIds),
    [expandedAttachedIds],
  );

  const activeHighlightSap = isSplit3dOpen ? (highlighted3dSap ?? selectedSap) : selectedSap;

  const selectedNodeId = useMemo(() => {
    if (!activeHighlightSap) return null;
    const hit = visibleBomRows.find(({ row }) => row.sap === activeHighlightSap);
    return hit ? hit.rowKey : null;
  }, [activeHighlightSap, visibleBomRows]);

  const hierarchyNodes = useMemo<HierarchyTreeNode<BomTreeNodeData>[]>(() => {
    type MutableBomNode = Omit<HierarchyTreeNode<BomTreeNodeData>, 'children'> & {
      children?: MutableBomNode[];
    };
    const roots: MutableBomNode[] = [];
    const stack: Array<{ lvl: number; node: MutableBomNode; childCount: number }> = [];
    let rootSeq = 0;

    for (const entry of visibleBomRows) {
      const { row, rowKey, match } = entry;
      const partKind = classifyBomPartKind(row);

      while (stack.length > 0 && stack[stack.length - 1]!.lvl >= row.lvl) {
        stack.pop();
      }
      const parent = stack[stack.length - 1];
      let outline: string;
      if (!parent) {
        outline = row.lvl === 0 && rootSeq === 0 ? '0' : String(rootSeq + 1);
        rootSeq += 1;
      } else {
        parent.childCount += 1;
        outline =
          parent.node.outline === '0'
            ? String(parent.childCount)
            : `${parent.node.outline}.${parent.childCount}`;
      }

      const attachedRows: HierarchyTreeAttachedRow<BomTreeNodeData>[] | undefined =
        row.substitutes && row.substitutes.length > 0
          ? row.substitutes.map((sub, subIdx) => ({
              id: `${rowKey}::sub::${sub.id ?? subIdx}:${sub.substituteSap}`,
              badge: sub.rankLabel,
              badgeTone: substituteBadgeTone(sub),
              title: sub.substituteName || sub.substituteSap,
              data: { row, rowKey, match },
              renderCells: (column) => {
                if (column.key === 'sap') {
                  return (
                    <button
                      type="button"
                      className="rd-part-link"
                      data-plm-sub-sap={sub.substituteSap}
                      style={{
                        fontVariantNumeric: 'tabular-nums',
                        whiteSpace: 'nowrap',
                      }}
                      title={`查看替代料 ${sub.substituteSap} 物料详情`}
                      onClick={(event) => {
                        event.stopPropagation();
                        handleClickSubstituteSap(sub.substituteSap);
                      }}
                    >
                      {sub.substituteSap}
                    </button>
                  );
                }
                if (column.key === 'mpn') {
                  return sub.mpn ? (
                    <span
                      style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}
                      title={sub.mpn}
                    >
                      {sub.mpn}
                    </span>
                  ) : (
                    <span style={{ color: 'var(--muted-foreground)' }}>—</span>
                  );
                }
                if (column.key === 'mfrBrand') {
                  return sub.mfrBrand ? (
                    <span style={{ whiteSpace: 'nowrap' }} title={sub.mfrBrand}>
                      {sub.mfrBrand}
                    </span>
                  ) : (
                    <span style={{ color: 'var(--muted-foreground)' }}>—</span>
                  );
                }
                if (column.key === 'preferredGrade' || column.key === 'reuse') {
                  return sub.preferredGrade ? (
                    <span style={{ whiteSpace: 'nowrap' }}>{sub.preferredGrade}</span>
                  ) : (
                    <span style={{ color: 'var(--muted-foreground)' }}>—</span>
                  );
                }
                if (column.key === 'spec') {
                  const detail = [sub.mfrBrand, sub.mpn, sub.note].filter(Boolean).join(' · ');
                  return detail ? (
                    <span
                      style={{
                        color: 'var(--muted-foreground)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        display: 'inline-block',
                        maxWidth: 200,
                      }}
                      title={detail}
                    >
                      {detail}
                    </span>
                  ) : (
                    <span style={{ color: 'var(--muted-foreground)' }}>—</span>
                  );
                }
                if (column.key === 'status' || column.key === 'exGuard') {
                  if (sub.rankLabel === '防爆禁替') {
                    return <StatusPill tone="danger">防爆禁替</StatusPill>;
                  }
                  return sub.status ? (
                    <StatusPill tone="quiet">{sub.status}</StatusPill>
                  ) : (
                    <span style={{ color: 'var(--muted-foreground)' }}>—</span>
                  );
                }
                return <span style={{ color: 'var(--muted-foreground)' }}>—</span>;
              },
            }))
          : undefined;

      const node: MutableBomNode = {
        id: rowKey,
        outline,
        title: row.part?.name || row.sap,
        icon: <PartKindMicroIcon kind={partKind} />,
        data: { row, rowKey, match },
        attachedRows,
        diffStatus: BOM_DIFF_STATUS_MAP[row.diff],
      };

      if (parent) {
        if (!parent.node.children) parent.node.children = [];
        parent.node.children.push(node);
      } else {
        roots.push(node);
      }
      stack.push({ lvl: row.lvl, node, childCount: 0 });
    }
    return roots;
  }, [handleClickSubstituteSap, visibleBomRows]);

  const partItems = partsData?.items ?? [];
  const totalParts = partsData?.total ?? 0;
  const currentPage = partsData?.page ?? partsPage;
  const totalPages = Math.max(1, partsData?.totalPages ?? Math.ceil(totalParts / PARTS_PAGE_SIZE));
  const pageStart = totalParts === 0 ? 0 : (currentPage - 1) * PARTS_PAGE_SIZE + 1;
  const pageEnd = Math.min(totalParts, (currentPage - 1) * PARTS_PAGE_SIZE + partItems.length);

  const { facetCounts, typeLabels, visiblePartFilterOptions } = useMemo(() => {
    const facets = partsData?.facets;
    const facetCounts: Record<string, number> = { SEED: facets?.seedParts ?? 0, SAP: facets?.sapLiveParts ?? 0 };
    const typeLabels: Record<string, string | undefined> = {};
    const options = new Map<string, string>();
    if (!facets?.productTypes?.length) {
      for (const { key, label } of PART_FILTER_OPTIONS) options.set(key, label);
    }
    for (const ft of facets?.productTypes ?? []) {
      const meta = getSapTypeMeta(ft.code, ft.label);
      if (!meta || options.has(meta.code)) continue;
      options.set(meta.code, meta.label);
      facetCounts[meta.code] = ft.count;
      typeLabels[meta.code] = ft.label;
    }
    for (const selected of partFacets.types) {
      const meta = getSapTypeMeta(selected);
      if (meta && !options.has(meta.code)) options.set(meta.code, meta.label);
    }
    return { facetCounts, typeLabels, visiblePartFilterOptions: Array.from(options, ([key, label]) => ({ key, label })) };
  }, [partsData, partFacets.types]);

  useEffect(() => {
    if (!onProductTypeLabelsChange || Object.keys(typeLabels).length === 0) return;
    onProductTypeLabelsChange(typeLabels);
  }, [onProductTypeLabelsChange, typeLabels]);

  // Never finish a delayed download for a different page, BOM or session.
  const exportRevision = useRef(0);
  useLayoutEffect(() => () => { exportRevision.current++; },
    [viewMode, bomResetKey, canUseBom, visibleBomRows, partsData, currentPage]);
  const handleExportCsv = async () => {
    if (viewMode === 'tree' && !canUseBom) return;
    const revision = ++exportRevision.current;
    try {
      const { exportBomCsv } = await import('./exportBomCsv');
      if (revision !== exportRevision.current) return;
      exportBomCsv({ viewMode, visibleBomRows, bomSelection, partItems, currentPage, onToast });
    } catch {
      if (revision === exportRevision.current) onToast?.('导出失败，请重试。');
    }
  };

  const activeBomTitle = bom?.productName || bomSelection.label || bomSelection.productId;
  const hasActiveBom = Boolean(bom || bomSelection.productId || bomSelection.bomKey);
  const lifecycleOptions = useMemo(
    () =>
      [...new Set(rawBomRows.map((row) => row.part?.lifecycle || '未知'))].map((value) => ({
        value,
        label: value,
      })),
    [rawBomRows],
  );
  const handleSelectHierarchyNode = useCallback(
    (node: HierarchyTreeNode<BomTreeNodeData>) => {
      const { row } = node.data;
      if (isSplit3dOpen) {
        setHighlighted3dSap(row.sap);
        return;
      }
      openPartForRow(row);
    },
    [isSplit3dOpen, openPartForRow],
  );

  const bomRollupBy = useCallback(
    (node: HierarchyTreeNode<BomTreeNodeData>) => {
      if (node.data.row.lvl === 0 && node.children && node.children.length > 0) {
        return null;
      }
      return node.data.row.sap || null;
    },
    [],
  );

  const bomQuickFilters = useMemo<HierarchyTreeQuickFilter<BomTreeNodeData>[]>(() => {
    const isControlledDocs = linkedDocsBySap !== undefined;
    const matchMissingDocs = (row: PlmBomEnrichedRow) => {
      const sap = String(row.sap ?? '').trim();
      const docEntry = sap ? effectiveLinkedDocs[sap] : undefined;
      const isVerified = enableLinkedDocs && sap
        ? (isControlledDocs
            ? Object.prototype.hasOwnProperty.call(linkedDocsBySap!, sap)
            : verifiedLinkedDocSaps.has(sap))
        : false;
      if (isVerified) {
        return (docEntry?.files.length ?? 0) === 0 && (row.part?.files?.length ?? 0) === 0;
      }
      return (row.part?.files?.length ?? 0) === 0 && (row.part?.modelFiles?.length ?? 0) === 0;
    };
    const matchExGuard = (row: PlmBomEnrichedRow) => {
      const sap = String(row.sap ?? '').trim();
      const docEntry = sap ? effectiveLinkedDocs[sap] : undefined;
      return Boolean(
        docEntry?.hasActiveExLock ||
          row.substitutes?.some((sub) => sub.rankLabel === '防爆禁替'),
      );
    };
    const matchHasSubs = (row: PlmBomEnrichedRow) =>
      Boolean(row.substitutes && row.substitutes.length > 0);

    let missingDocsCount = 0;
    let singleSourceCount = 0;
    let exGuardCount = 0;
    let hasSubsCount = 0;
    let uncleanedCount = 0;
    for (const { row } of visibleBomRows) {
      if (matchMissingDocs(row)) missingDocsCount += 1;
      if (isSingleSourceBomRow(row)) singleSourceCount += 1;
      if (matchExGuard(row)) exGuardCount += 1;
      if (matchHasSubs(row)) hasSubsCount += 1;
      if (isUncleanedBomRow(row)) uncleanedCount += 1;
    }

    const quickFilters: HierarchyTreeQuickFilter<BomTreeNodeData>[] = [
      {
        id: 'missing_docs',
        label: '缺图档',
        tone: 'warning',
        count: missingDocsCount,
        match: ({ data: { row } }) => matchMissingDocs(row),
      },
      {
        id: 'single_source',
        label: '单供风险',
        tone: 'warning',
        count: singleSourceCount,
        match: ({ data: { row } }) => isSingleSourceBomRow(row),
      },
      {
        id: 'ex_guard',
        label: '防爆禁替',
        tone: 'danger',
        count: exGuardCount,
        match: ({ data: { row } }) => matchExGuard(row),
      },
      {
        id: 'has_substitutes',
        label: '有替代料',
        tone: 'info',
        count: hasSubsCount,
        match: ({ data: { row } }) => matchHasSubs(row),
      },
      {
        id: 'uncleaned',
        label: '未清洗',
        tone: 'neutral',
        count: uncleanedCount,
        match: ({ data: { row } }) => isUncleanedBomRow(row),
      },
    ];
    if (changedCount > 0) {
      quickFilters.unshift({
        id: 'redline_changed',
        label: '红线变更',
        tone: 'warning',
        count: changedCount,
        match: ({ data: { row } }) => row.diff !== 'same',
      });
    }
    return quickFilters;
  }, [changedCount, effectiveLinkedDocs, enableLinkedDocs, linkedDocsBySap, verifiedLinkedDocSaps, visibleBomRows]);

  const ebomColumns = useMemo<HierarchyTreeColumn<BomTreeNodeData>[]>(() => {
    return [
      {
        key: 'sap',
        label: 'SAP 料号',
        render: ({ row, rowKey, match }) => {
          const subCount = row.substitutes?.length ?? 0;
          const isSubExpanded = expandedAttachedSet.has(rowKey);
          return (
            <span
              className="inline-flex items-center gap-1.5"
              data-plm-bom-row={row.sap}
              data-plm-bom-match={match}
              data-plm-diff={row.diff}
            >
              <button
                type="button"
                className="rd-part-link"
                data-plm-part-link="sap"
                style={{
                  fontVariantNumeric: 'tabular-nums',
                  whiteSpace: 'nowrap',
                }}
                title={`查看 ${row.sap} 物料详情`}
                onClick={(event) => {
                  event.stopPropagation();
                  handleClickSapLink(row);
                }}
              >
                {row.sap}
              </button>
              {subCount > 0 && (
                <button
                  type="button"
                  className="rd-ebom-sub-toggle"
                  data-plm-sub-toggle={row.sap}
                  aria-expanded={isSubExpanded}
                  title={isSubExpanded ? '收起替代料' : `展开 ${subCount} 条替代料`}
                  onClick={(event) => {
                    event.stopPropagation();
                    toggleAttachedRow(rowKey);
                  }}
                >
                  替{subCount}
                </button>
              )}
              {(() => {
                const anomaly = getSapAnomalyHit(row.sap);
                if (!anomaly) return null;
                const isP0 = anomaly.p0 > 0;
                const catText = anomaly.categories
                  .map((c) => BOM_SAP_ANOMALY_LABELS[c] ?? c)
                  .join('、');
                return (
                  <button
                    type="button"
                    data-plm-bom-sap-anomaly={row.sap}
                    data-severity={isP0 ? 'P0' : 'P1'}
                    title={`SAP 异常（P0 ${anomaly.p0} · P1 ${anomaly.p1}）：${catText}，点击查看整改清单`}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      padding: 0,
                      border: 0,
                      background: 'transparent',
                      cursor: 'pointer',
                    }}
                    onClick={(event) => {
                      event.stopPropagation();
                      handleClickSapAnomaly(row.sap, anomaly);
                    }}
                  >
                    <StatusPill tone={isP0 ? 'danger' : 'warn'}>
                      {isP0 ? 'SAP异常 P0' : 'SAP异常'}
                    </StatusPill>
                  </button>
                );
              })()}
            </span>
          );
        },
      },
      {
        key: 'spec',
        label: '类别与规格',
        render: ({ row }) => {
          const part = row.part;
          const typeCode = (part?.productType ?? '').trim().toUpperCase();
          const configuredTypeLabel = typeCode
            ? bomResponse?.productTypeLabels?.[typeCode] ?? typeLabels[typeCode]
            : undefined;
          const categoryDisplay = formatBomCategoryLabel(
            part?.category,
            part?.productType,
            configuredTypeLabel,
          );
          return (
            <div
              data-plm-bom-category-cell={row.sap}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                maxWidth: 224,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
              }}
            >
              <span
                style={{
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  maxWidth: 120,
                  flexShrink: 0,
                }}
                title={categoryDisplay}
              >
                {categoryDisplay}
              </span>
              {part?.spec && (
                <span
                  style={{
                    color: 'var(--muted-foreground)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    maxWidth: 100,
                  }}
                  title={part.spec}
                >
                  {part.spec}
                </span>
              )}
            </div>
          );
        },
      },
      {
        key: 'qty',
        label: '单机用量',
        value: ({ row }) => (typeof row.qty === 'number' && Number.isFinite(row.qty) ? row.qty : null),
        format: (value) => (
          <span className="rd-ebom-qty-cell">
            <span className="rd-ebom-qty-num">{value}</span>
          </span>
        ),
      },
      {
        key: 'unit',
        label: '单位',
        render: ({ row }) =>
          row.unit ? (
            <span style={{ whiteSpace: 'nowrap', color: 'var(--muted-foreground)' }}>{row.unit}</span>
          ) : (
            <span style={{ color: 'var(--muted-foreground)' }}>—</span>
          ),
      },
      {
        key: 'rev',
        label: '版本',
        render: ({ row }) =>
          row.part?.rev ? (
            <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
              {row.part.rev}
            </span>
          ) : (
            <span style={{ color: 'var(--muted-foreground)' }}>—</span>
          ),
      },
      {
        key: 'status',
        label: '受控状态',
        render: ({ row }) => (
          <StatusPill tone={row.part?.lifecycle === '已停用' ? 'danger' : 'quiet'}>
            {row.part?.lockLabel || row.part?.lifecycle || '未知'}
          </StatusPill>
        ),
      },
      {
        key: 'docs',
        label: '图档 / 合规锁',
        render: ({ row }) => {
          const rowSap = String(row.sap ?? '').trim();
          const docEntry = rowSap ? effectiveLinkedDocs[rowSap] : undefined;
          const stepCount = docEntry ? docEntry.files.filter(isStepModelFile).length : 0;
          const drawingCount = docEntry ? docEntry.files.length - stepCount : 0;
          const signoff = docEntry ? summarizeSignoffStatus(docEntry) : null;
          const exLockTooltip = docEntry?.exGuardLocks
            .map((lk) => [lk.certNo ? `证书 ${lk.certNo}` : null, lk.reason].filter(Boolean).join(' · '))
            .filter(Boolean)
            .join('；');
          const filesTooltip = docEntry?.files
            .map((f) => `${f.fileName} (${f.version} · ${f.lifecycle})`)
            .join('\n');

          let content: React.ReactNode;
          if (!enableLinkedDocs || !rowSap) {
            content = <span style={{ color: 'var(--muted-foreground)' }}>—</span>;
          } else {
            const isControlled = linkedDocsBySap !== undefined;
            const isVerified = isControlled
              ? Object.prototype.hasOwnProperty.call(linkedDocsBySap, rowSap)
              : verifiedLinkedDocSaps.has(rowSap);

            if (isVerified) {
              if (docEntry && (docEntry.hasActiveExLock || docEntry.files.length > 0 || signoff)) {
                content = (
                  <div className="flex flex-nowrap items-center gap-1" data-plm-docs-status="verified">
                    {docEntry.hasActiveExLock && (
                      <span data-plm-ex-lock="true">
                        <StatusPill
                          tone="danger"
                          title={exLockTooltip || '存在生效中的防爆/禁替锁定'}
                        >
                          <Lock size={11} aria-hidden="true" />
                          <span>防爆禁替锁定</span>
                        </StatusPill>
                      </span>
                    )}
                    {docEntry.files.length > 0 && (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded border border-border bg-muted px-1.5 py-0.5 text-foreground hover:bg-accent"
                        style={{ fontSize: 12, whiteSpace: 'nowrap' }}
                        data-plm-linked-docs={row.sap}
                        title={filesTooltip || undefined}
                        onClick={(event) => {
                          event.stopPropagation();
                          if (onOpenLinkedDoc) onOpenLinkedDoc(row.sap, docEntry);
                          else openPartForRow(row);
                        }}
                      >
                        <FileText size={11} aria-hidden="true" />
                        <span>
                          {[
                            stepCount > 0 ? `STEP ${stepCount}` : null,
                            drawingCount > 0 ? `图纸 ${drawingCount}` : null,
                          ]
                            .filter(Boolean)
                            .join(' / ')}
                        </span>
                      </button>
                    )}
                    {signoff && (
                      <span data-plm-signoff-status={signoff.key}>
                        <StatusPill tone={signoff.tone}>
                          {signoff.label}
                        </StatusPill>
                      </span>
                    )}
                  </div>
                );
              } else {
                content = (
                  <span style={{ color: 'var(--muted-foreground)' }} data-plm-docs-status="verified">
                    —
                  </span>
                );
              }
            } else if (isControlled) {
              content = <span style={{ color: 'var(--muted-foreground)' }}>—</span>;
            } else if (linkedDocsStatus === 'loading' || linkedDocsStatus === 'idle') {
              content = (
                <span style={{ color: 'var(--muted-foreground)' }} data-plm-docs-status="loading">
                  加载中…
                </span>
              );
            } else if (forbiddenLinkedDocSaps.has(rowSap) || linkedDocsStatus === 'forbidden') {
              content = (
                <span data-plm-docs-status="forbidden">
                  <StatusPill
                    tone="warn"
                    title={linkedDocsError || '当前角色无权查看受控图档与合规锁'}
                  >
                    无权查看
                  </StatusPill>
                </span>
              );
            } else {
              const title =
                failedLinkedDocSaps.has(rowSap) || linkedDocsStatus === 'error' || linkedDocsStatus === 'partial'
                  ? linkedDocsError || '受控图档与合规锁核实未完成，请重试'
                  : '受控图档与合规锁未核实';
              content = (
                <div className="inline-flex flex-nowrap items-center gap-1" data-plm-docs-status="unverified">
                  <StatusPill tone="warn" title={title}>
                    未核实
                  </StatusPill>
                  <button
                    type="button"
                    className="inline-flex items-center rounded border border-border bg-muted px-1.5 py-0.5 text-foreground hover:bg-accent"
                    style={{ fontSize: 12, whiteSpace: 'nowrap' }}
                    data-plm-docs-retry={row.sap}
                    onClick={(event) => {
                      event.stopPropagation();
                      retryLinkedDocs();
                    }}
                  >
                    重试
                  </button>
                </div>
              );
            }
          }

          return <div data-plm-bom-docs-cell={row.sap}>{content}</div>;
        },
      },
      {
        key: 'plant',
        label: '工厂 / 工具',
        render: ({ row }) => {
          const val = row.plant || row.part?.plants?.[0] || row.part?.tool;
          return val ? (
            <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{val}</span>
          ) : (
            <span style={{ color: 'var(--muted-foreground)' }}>—</span>
          );
        },
      },
      {
        key: 'diff',
        label: '红线差异 / SAP 状态',
        render: ({ row }) =>
          row.diff === 'same' ? (
            row.part?.sapSyncStatus ? (
              <span style={{ whiteSpace: 'nowrap' }}>{row.part.sapSyncStatus}</span>
            ) : (
              <span style={{ color: 'var(--muted-foreground)' }}>—</span>
            )
          ) : (
            <span className="inline-flex items-center gap-1.5" style={{ whiteSpace: 'nowrap' }}>
              <StatusPill tone={row.diff === 'del' ? 'danger' : 'warn'}>
                {BOM_DIFF_LABELS[row.diff]}
              </StatusPill>
              {row.diffTxt && (
                <span
                  style={{
                    color: 'var(--muted-foreground)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    maxWidth: 160,
                  }}
                  title={row.diffTxt}
                >
                  {row.diffTxt}
                </span>
              )}
            </span>
          ),
      },
      // Electronic SMT preset columns
      {
        key: 'refDes',
        label: '位号',
        render: ({ row }) =>
          row.refDes ? (
            <span
              data-plm-bom-refdes={row.sap}
              style={{
                fontVariantNumeric: 'tabular-nums',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                display: 'inline-block',
                maxWidth: 160,
              }}
              title={row.refDes}
            >
              {row.refDes}
            </span>
          ) : (
            <span style={{ color: 'var(--muted-foreground)' }}>—</span>
          ),
      },
      {
        key: 'mpn',
        label: 'MPN 制造商料号',
        render: ({ row }) =>
          row.part?.mpn ? (
            <span
              data-plm-bom-mpn={row.sap}
              style={{
                fontVariantNumeric: 'tabular-nums',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                display: 'inline-block',
                maxWidth: 180,
              }}
              title={row.part.mpn}
            >
              {row.part.mpn}
            </span>
          ) : (
            <span style={{ color: 'var(--muted-foreground)' }}>—</span>
          ),
      },
      {
        key: 'mfrBrand',
        label: '品牌 / 厂商',
        render: ({ row }) =>
          row.part?.mfrBrand ? (
            <span
              data-plm-bom-brand={row.sap}
              style={{ whiteSpace: 'nowrap' }}
              title={row.part.mfrBrand}
            >
              {row.part.mfrBrand}
            </span>
          ) : (
            <span style={{ color: 'var(--muted-foreground)' }}>—</span>
          ),
      },
      {
        key: 'packageSpec',
        label: '封装规格',
        render: ({ row }) =>
          row.part?.packageSpec ? (
            <span
              data-plm-bom-pkg={row.sap}
              style={{ whiteSpace: 'nowrap' }}
              title={row.part.packageSpec}
            >
              {row.part.packageSpec}
            </span>
          ) : (
            <span style={{ color: 'var(--muted-foreground)' }}>—</span>
          ),
      },
      {
        key: 'preferredGrade',
        label: '优选等级',
        render: ({ row }) => {
          const grade = row.part?.preferredGrade || row.part?.reuse;
          return grade ? (
            <span style={{ whiteSpace: 'nowrap' }}>{grade}</span>
          ) : (
            <span style={{ color: 'var(--muted-foreground)' }}>—</span>
          );
        },
      },
      // Compliance preset columns
      {
        key: 'exGuard',
        label: '防爆 / 禁替',
        render: ({ row }) => {
          const sap = String(row.sap ?? '').trim();
          const docEntry = sap ? effectiveLinkedDocs[sap] : undefined;
          const isExBlocked = Boolean(
            docEntry?.hasActiveExLock ||
              row.substitutes?.some((sub) => sub.rankLabel === '防爆禁替'),
          );
          if (isExBlocked) {
            return <StatusPill tone="danger">防爆禁替</StatusPill>;
          }
          if (row.substitutes && row.substitutes.length > 0) {
            return <StatusPill tone="ok">可替代 ({row.substitutes.length})</StatusPill>;
          }
          return <span style={{ color: 'var(--muted-foreground)' }}>—</span>;
        },
      },
      {
        key: 'cleansing',
        label: '清洗状态',
        render: ({ row }) => {
          const status = row.part?.cleansingStatus;
          const label = formatCleansingLabel(status);
          const tone =
            status === 'approved' ? 'ok' : status === 'conflict' ? 'danger' : 'quiet';
          return <StatusPill tone={tone}>{label}</StatusPill>;
        },
      },
      // Cost & Risk preset columns
      {
        key: 'supplyRisk',
        label: '供应风险',
        render: ({ row }) => {
          const sap = String(row.sap ?? '').trim();
          const docEntry = sap ? effectiveLinkedDocs[sap] : undefined;
          if (row.part?.lifecycle === '已停用') {
            return <StatusPill tone="danger">停产风险</StatusPill>;
          }
          if (docEntry?.hasActiveExLock || row.substitutes?.some((s) => s.rankLabel === '防爆禁替')) {
            return <StatusPill tone="danger">防爆禁替</StatusPill>;
          }
          if (isSingleSourceBomRow(row)) {
            return <StatusPill tone="warn">单供风险</StatusPill>;
          }
          if (
            (row.substitutes?.length ?? 0) > 0 ||
            (row.part?.avl?.filter((item) => item.status === 'approved').length ?? 0) >= 2
          ) {
            return <StatusPill tone="ok">多源受控</StatusPill>;
          }
          return <StatusPill tone="quiet">常规</StatusPill>;
        },
      },
      {
        key: 'subCount',
        label: '替代料',
        render: ({ row }) =>
          row.substitutes && row.substitutes.length > 0 ? (
            <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
              {row.substitutes.length} 条
            </span>
          ) : (
            <span style={{ color: 'var(--muted-foreground)' }}>—</span>
          ),
      },
      {
        key: 'reuse',
        label: '复用等级',
        render: ({ row }) =>
          row.part?.reuse ? (
            <span style={{ whiteSpace: 'nowrap' }}>{row.part.reuse}</span>
          ) : (
            <span style={{ color: 'var(--muted-foreground)' }}>—</span>
          ),
      },
    ];
  }, [
    expandedAttachedSet,
    getSapAnomalyHit,
    handleClickSapAnomaly,
    handleClickSapLink,
    toggleAttachedRow,
    bomResponse?.productTypeLabels,
    typeLabels,
    enableLinkedDocs,
    linkedDocsBySap,
    effectiveLinkedDocs,
    verifiedLinkedDocSaps,
    forbiddenLinkedDocSaps,
    failedLinkedDocSaps,
    linkedDocsStatus,
    linkedDocsError,
    onOpenLinkedDoc,
    openPartForRow,
    retryLinkedDocs,
  ]);
  const exportAction = (
    <Button size="sm" variant="outline" id="btnPlmExportCsv"
      disabled={viewMode === 'tree' && !canUseBom} onClick={handleExportCsv}>
      <Download size={14} aria-hidden="true" /> 导出 CSV
    </Button>
  );
  const filters = (
    <PlmBomMetaRow
      viewMode={viewMode}
      bom={bom}
      bomDiff={bomDiff}
      bomResponse={bomResponse}
      isSapLiveBom={isSapLiveBom}
      rawBomRowCount={rawBomRows.length}
      cadTool={cadTool}
      cadFilterOptions={CAD_FILTER_OPTIONS}
      cadPill={cadPill}
      onChangeCadTool={setCadTool}
      partFacets={partFacets}
      visiblePartFilterOptions={visiblePartFilterOptions}
      facetCounts={facetCounts}
      changeFacet={changeFacet}
    />
  );

  const active3dRow = useMemo(() => {
    if (!isSplit3dOpen) return null;
    if (highlighted3dSap) {
      return visibleBomRows.find(({ row }) => row.sap === highlighted3dSap)?.row ?? null;
    }
    return visibleBomRows[0]?.row ?? null;
  }, [highlighted3dSap, isSplit3dOpen, visibleBomRows]);

  if (viewMode === 'tree') {
    return (
      <div className="plm-bom-split-layout" data-plm-bom-layout="split">
        <PlmBomCatalogPane
          apiClient={apiClient}
          bomSelection={bomSelection}
          activeDraftBomId={activeDraftBomId}
          isDraftMode={ebomSourceMode === 'draft'}
          split3dOpen={isSplit3dOpen}
          onSelectBom={handleSelectFormalBom}
          onSelectDraft={handleSelectDraftBom}
        />
        <div className="plm-bom-split-main">
          <PlmEbomModeBar
            ebomSourceMode={ebomSourceMode}
            onChangeMode={setEbomSourceMode}
          />
          <section
            className="cs-enter min-w-0"
            data-plm-panel="bom"
          >
            {ebomSourceMode !== 'sap' ? (
              <PlmEbomAuxPanel
                ebomSourceMode={ebomSourceMode}
                activeProductSap={bom?.material || bomSelection.productId || ''}
                onToast={onToast}
              />
            ) : (
              <>
                <div className="rd-ebom-bar">
                  <div className="rd-ebom-heading">
                    <div
                      className="rd-ebom-title"
                      data-plm-active-bom-title="true"
                      title={activeBomTitle}
                    >
                      {activeBomTitle || '请选择左侧 BOM 父件'}
                    </div>
                    {filters}
                  </div>
                  <div className="rd-ebom-actions">
                    <Button
                      size="sm"
                      variant={isSplit3dOpen ? 'secondary' : 'outline'}
                      data-plm-bom-3d-toggle="true"
                      aria-pressed={isSplit3dOpen}
                      disabled={!canUseBom && rawBomRows.length === 0}
                      onClick={() => setSplit3dOpen(!isSplit3dOpen)}
                    >
                      <Box size={14} aria-hidden="true" /> 三维分屏
                    </Button>

                    {onOpenBaselineFreeze && (
                      <Button size="sm" variant="outline"
                        data-plm-drawer-trigger="true"
                        data-plm-open-baseline-freeze="true"
                        disabled={!canUseBom}
                        onClick={onOpenBaselineFreeze}
                      >
                        冻结基线
                      </Button>
                    )}

                    {onOpenBaselineDiff && (
                      <Button size="sm" variant="outline"
                        data-plm-drawer-trigger="true"
                        data-plm-open-baseline-diff="true"
                        disabled={!canUseBom}
                        onClick={onOpenBaselineDiff}
                      >
                        基线对比
                      </Button>
                    )}

                    {exportAction}
                  </div>
                </div>

                {bomError ? (
                  <div className="cs-alert cs-alert--danger" role="alert">
                    无法加载 {activeBomTitle}：{bomError}
                    <Button size="sm" variant="outline" onClick={onRetryBom}>重试</Button>
                  </div>
                ) : bomLoading || (loading && rawBomRows.length === 0) ? (
                  <div className="plm-empty" role="status">正在加载 {activeBomTitle || '多级 EBOM 结构树'}…</div>
                ) : (
                  <div className={isSplit3dOpen ? 'plm-bom-3d-split' : undefined}>
                    <div className={isSplit3dOpen ? 'plm-bom-3d-split-main' : undefined}>
                      <PlmBomHierarchySection
                        tableKey={`${bomResetKey}:${isBomFiltering ? 'filtered' : 'browse'}`}
                        nodes={hierarchyNodes}
                        columns={ebomColumns}
                        expandedAttachedIds={expandedAttachedIds}
                        quickFilters={bomQuickFilters}
                        rollupBy={bomRollupBy}
                        selectedId={selectedNodeId}
                        onSelect={handleSelectHierarchyNode}
                        linkedDocsStatus={linkedDocsBySap !== undefined ? 'ready' : linkedDocsStatus}
                        hasActiveBom={hasActiveBom}
                        rawRowCount={rawBomRows.length}
                        searchQuery={bomTreeQuery}
                        onSearchChange={setBomTreeQuery}
                        lifecycle={lifecycle}
                        onLifecycleChange={setLifecycle}
                        lifecycleOptions={lifecycleOptions}
                      />
                    </div>
                    {isSplit3dOpen && (
                      <aside
                        className="plm-bom-3d-pane"
                        data-plm-bom-3d-pane="true"
                        data-plm-3d-highlight-sap={active3dRow?.sap ?? ''}
                        aria-label="三维结构分屏联动"
                      >
                        <div className="plm-bom-3d-pane-head">
                          <span className="inline-flex items-center gap-1.5">
                            <Box size={14} aria-hidden="true" />
                            <span>三维模型联动</span>
                          </span>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label="关闭三维分屏"
                            onClick={() => setSplit3dOpen(false)}
                          >
                            <X size={14} aria-hidden="true" />
                          </Button>
                        </div>
                        <div className="plm-bom-3d-pane-stage">
                          <Box size={28} aria-hidden="true" style={{ color: 'var(--primary)' }} />
                          <div style={{ fontWeight: 600, color: 'var(--foreground)' }}>
                            {active3dRow ? active3dRow.part?.name || active3dRow.sap : '点击左侧 BOM 行高亮部件'}
                          </div>
                          {active3dRow && (
                            <div style={{ color: 'var(--muted-foreground)', fontVariantNumeric: 'tabular-nums' }}>
                              当前高亮：{active3dRow.sap}
                              {active3dRow.part?.rev ? ` · ${active3dRow.part.rev}` : ''}
                            </div>
                          )}
                        </div>
                        {active3dRow && (
                          <div className="plm-bom-3d-pane-meta">
                            <div style={{ color: 'var(--muted-foreground)' }}>
                              点击 BOM 行联动高亮；点击 SAP 料号或下方按钮查看物料详情抽屉。
                            </div>
                            <Button
                              size="sm"
                              variant="outline"
                              data-plm-3d-open-drawer={active3dRow.sap}
                              onClick={() => openPartForRow(active3dRow)}
                            >
                              查看物料详情抽屉
                            </Button>
                          </div>
                        )}
                      </aside>
                    )}
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      </div>
    );
  }

  if (!cleansingMode) {
    return (
      <div className="cs-enter" data-plm-panel="parts">
        <PlmPartsCatalogView
          apiClient={apiClient}
          selectedSap={selectedSap}
          typeLabels={typeLabels}
          partRequest={partRequest}
          onOpenPartDetail={onOpenPartDetail}
          onSelectPartSap={onSelectPartSap}
          onJumpToBom={(sel) => {
            onSelectBom(sel);
            onChangeViewMode('tree');
          }}
          onToast={onToast}
        />
      </div>
    );
  }

  return (
    <section
      className="cs-enter min-w-0"
      data-plm-panel="parts"
    >
      <PlmPartsMasterTable
        cleansingMode={cleansingMode}
        cleansing={partFacets.cleansing}
        cleansingSummary={partsData?.facets?.cleansingSummary}
        onCleansing={changeFacet('cleansing')}
        hasActiveFilters={hasPartFacets || !!partsInputQuery}
        onReset={() => {
          setPartFacets(emptyFacets);
          setPartsInputQuery('');
          setDebouncedPartsQuery('');
          setPartsPage(1);
        }}
        searchQuery={partsInputQuery}
        onSearchChange={setPartsInputQuery}
        filters={filters}
        actions={<>{exportAction}{partRequest}</>}
        typeLabels={typeLabels}
        partItems={partItems}
        partsLoading={partsLoading && !partsData}
        partsError={partsError}
        selectedSap={selectedSap}
        totalParts={totalParts}
        currentPage={currentPage}
        totalPages={totalPages}
        pageStart={pageStart}
        pageEnd={pageEnd}
        onRetry={() => void loadPartsPage()}
        onSelectPart={onSelectPart}
        onOpenPartDetail={onOpenPartDetail}
        onJumpToBom={(sel) => {
          onSelectBom(sel);
          onChangeViewMode('tree');
        }}
        onPrevPage={() => setPartsPage((prev) => Math.max(1, prev - 1))}
        onNextPage={() => setPartsPage((prev) => Math.min(totalPages, prev + 1))}
      />
    </section>
  );
}
