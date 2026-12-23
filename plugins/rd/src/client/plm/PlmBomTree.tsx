import { useVisibleColumns } from '../ui/tableFilters';
import {
  HierarchyTreeTable,
  type HierarchyTreeColumn,
  type HierarchyTreeNode,
} from '@soundworkbench/workbench-kit';
import {
  Button,
  StatusPill,
  WorkbenchFacetedFilter,
} from '@soundworkbench/workbench-kit/patterns';
import type { APIClientLike } from '@nocobase/client';
import { Download, FileText, Lock } from 'lucide-react';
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
  type PlmBomResponse,
  type PlmBomSummaryCard,
  type PlmPart,
  type PlmPartsFilter,
  type PlmPartsListResponse,
} from '../../shared/plm/index.js';
import type { BomLinkedDocsEntry } from '../../shared/product-workbench/types';
import type { PlmBomCatalogItem } from '../../shared/plm/bom-catalog';
import { fetchPlmParts } from './plmApi.js';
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
  selectedId: string | null;
  onSelect: (node: HierarchyTreeNode<BomTreeNodeData>) => void;
  linkedDocsStatus: BomLinkedDocsLoadStatus;
  hasActiveBom: boolean;
  rawRowCount: number;
}

const PlmBomHierarchySection = React.memo(function PlmBomHierarchySection({
  tableKey,
  nodes,
  columns,
  selectedId,
  onSelect,
  linkedDocsStatus,
  hasActiveBom,
  rawRowCount,
}: PlmBomHierarchySectionProps) {
  return (
    <div
      className="rd-ebom-tree"
      data-plm-table="ebom"
      data-plm-linked-docs-status={linkedDocsStatus}
    >
      {nodes.length === 0 ? (
        <div className="plm-empty">
          {!hasActiveBom && rawRowCount === 0
            ? '暂无可展开的 SAP EBOM 数据，请先同步 SAP 主数据或点击上方「导入 CAD BOM」'
            : '当前筛选条件下无匹配 EBOM 物料'}
        </div>
      ) : (
        <HierarchyTreeTable
          key={tableKey}
          aria-label="SAP EBOM 树表"
          firstColumnLabel="BOM 结构与物料"
          nodes={nodes}
          columns={columns}
          density="compact"
          showCounts
          showModeToggle
          defaultExpandedLevel={Infinity}
          selectedId={selectedId}
          onSelect={onSelect}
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
}: PlmBomTreeProps) {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  // Tree state
  const [internalEbomSourceMode, setInternalEbomSourceMode] = useState<PlmEbomSourceMode>('sap');
  const [activeDraftBomId, setActiveDraftBomId] = useState<number | null>(null);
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
  const [redlineFilter, setRedlineFilter] = useState<PlmRedlineFilter>('all');
  const [cadTool, setCadTool] = useState<(typeof CAD_FILTER_OPTIONS)[number]>('ALL');
  const [lifecycle, setLifecycle] = useState<string[]>([]);
  const display = useVisibleColumns({ spec: '类别与规格', qty: '单机用量', rev: '版本', status: '受控状态',
    docs: '图档 / 合规锁', plant: '工厂 / 工具', diff: '红线差异 / SAP 状态' });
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
    setRedlineFilter('all');
    setLifecycle([]);
    setCadTool('ALL');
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
          setFetchedLinkedDocs(fetchedLinkedDocsRef.current);
          setVerifiedLinkedDocSaps(verifiedLinkedDocSapsRef.current);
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

  const diffCounts = bomDiff?.counts;
  const changedCount = diffCounts ? diffCounts.added + diffCounts.modified + diffCounts.removed : 0;
  const levels = useMemo(() => new Set(rawBomRows.map(row => row.lvl)).size, [rawBomRows]);
  const isBomFiltering = Boolean(lifecycle.length || redlineFilter === 'changed' || query || cadTool !== 'ALL');

  const visibleBomRows = useMemo(
    () => selectBomRows(rawBomRows, { redlineFilter, cadTool, query, lifecycle }, {}),
    [rawBomRows, redlineFilter, cadTool, query, lifecycle],
  );

  const openPartForRow = useCallback((row: PlmBomEnrichedRow) => {
    const hasSubBom = Boolean(row.hasChildren || row.part?.hasBom);
    if (row.part) onSelectPart(row.part, { hasSubBom });
    else onSelectPartSap?.(row.sap, { hasSubBom });
  }, [onSelectPart, onSelectPartSap]);

  const selectedNodeId = useMemo(() => {
    if (!selectedSap) return null;
    const hit = visibleBomRows.find(({ row }) => row.sap === selectedSap);
    return hit ? hit.rowKey : null;
  }, [selectedSap, visibleBomRows]);

  const hierarchyNodes = useMemo<HierarchyTreeNode<BomTreeNodeData>[]>(() => {
    type MutableBomNode = Omit<HierarchyTreeNode<BomTreeNodeData>, 'children'> & {
      children?: MutableBomNode[];
    };
    const roots: MutableBomNode[] = [];
    const stack: Array<{ lvl: number; node: MutableBomNode }> = [];
    for (const entry of visibleBomRows) {
      const { row, rowKey, match } = entry;
      const partKind = classifyBomPartKind(row);
      const node: MutableBomNode = {
        id: rowKey,
        title: row.part?.name || row.sap,
        thumbnail: <PartKindMicroIcon kind={partKind} />,
        subtitle: (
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
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                maxWidth: '100%',
              }}
              title={`查看 ${row.sap} 物料详情`}
              onClick={(event) => {
                event.stopPropagation();
                if (onOpenPartDetail) onOpenPartDetail(row.sap);
                else openPartForRow(row);
              }}
            >
              {row.sap}
            </button>
          </span>
        ),
        data: { row, rowKey, match },
        diffStatus: BOM_DIFF_STATUS_MAP[row.diff],
      };
      while (stack.length > 0 && stack[stack.length - 1]!.lvl >= row.lvl) {
        stack.pop();
      }
      const parent = stack[stack.length - 1];
      if (parent) {
        if (!parent.node.children) parent.node.children = [];
        parent.node.children.push(node);
      } else {
        roots.push(node);
      }
      stack.push({ lvl: row.lvl, node });
    }
    return roots;
  }, [onOpenPartDetail, openPartForRow, visibleBomRows]);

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
  const showSpec = display.visible('spec');
  const showQty = display.visible('qty');
  const showRev = display.visible('rev');
  const showStatus = display.visible('status');
  const showDocs = display.visible('docs');
  const showPlant = display.visible('plant');
  const showDiff = display.visible('diff');

  const handleSelectHierarchyNode = useCallback(
    (node: HierarchyTreeNode<BomTreeNodeData>) => openPartForRow(node.data.row),
    [openPartForRow],
  );

  const ebomColumns = useMemo<HierarchyTreeColumn<BomTreeNodeData>[]>(() => {
    const cols: HierarchyTreeColumn<BomTreeNodeData>[] = [];
    if (showSpec) {
      cols.push({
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
            <div data-plm-bom-category-cell={row.sap}>
              <div
                style={{
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  maxWidth: 260,
                }}
                title={categoryDisplay}
              >
                {categoryDisplay}
              </div>
              {part?.spec && (
                <div
                  style={{
                    color: 'var(--muted-foreground)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    maxWidth: 260,
                  }}
                  title={part.spec}
                >
                  {part.spec}
                </div>
              )}
            </div>
          );
        },
      });
    }
    if (showQty) {
      cols.push({
        key: 'qty',
        label: '单机用量',
        align: 'right',
        render: ({ row }) => (
          <span className="rd-ebom-qty-cell">
            <span className="rd-ebom-qty-num">{row.qty}</span>
            {row.unit && (
              <span style={{ marginLeft: 4, color: 'var(--muted-foreground)' }}>{row.unit}</span>
            )}
          </span>
        ),
      });
    }
    if (showRev) {
      cols.push({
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
      });
    }
    if (showStatus) {
      cols.push({
        key: 'status',
        label: '受控状态',
        render: ({ row }) => (
          <StatusPill tone={row.part?.lifecycle === '已停用' ? 'danger' : 'quiet'}>
            {row.part?.lockLabel || row.part?.lifecycle || '未知'}
          </StatusPill>
        ),
      });
    }
    if (showDocs) {
      cols.push({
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
                  <div className="flex flex-wrap items-center gap-1" data-plm-docs-status="verified">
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
                        className="inline-flex items-center gap-1 rounded border border-border bg-muted px-1.5 py-0.5 text-xs text-foreground hover:bg-accent"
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
                <div className="inline-flex flex-wrap items-center gap-1" data-plm-docs-status="unverified">
                  <StatusPill tone="warn" title={title}>
                    未核实
                  </StatusPill>
                  <button
                    type="button"
                    className="inline-flex items-center rounded border border-border bg-muted px-1.5 py-0.5 text-xs text-foreground hover:bg-accent"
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
      });
    }
    if (showPlant) {
      cols.push({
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
      });
    }
    if (showDiff) {
      cols.push({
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
            <>
              <StatusPill tone={row.diff === 'del' ? 'danger' : 'warn'}>
                {BOM_DIFF_LABELS[row.diff]}
              </StatusPill>
              {row.diffTxt && (
                <div
                  style={{
                    color: 'var(--muted-foreground)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    maxWidth: 220,
                  }}
                  title={row.diffTxt}
                >
                  {row.diffTxt}
                </div>
              )}
            </>
          ),
      });
    }
    return cols;
  }, [
    showSpec,
    showQty,
    showRev,
    showStatus,
    showDocs,
    showPlant,
    showDiff,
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

  const activeBomPlant = bom?.plant || bomSelection.plant;

  if (viewMode === 'tree') {
    return (
      <div className="flex items-start gap-4" data-plm-bom-layout="split">
        <PlmBomCatalogPane
          apiClient={apiClient}
          bomSelection={bomSelection}
          activeDraftBomId={activeDraftBomId}
          isDraftMode={ebomSourceMode === 'draft'}
          onSelectBom={handleSelectFormalBom}
          onSelectDraft={handleSelectDraftBom}
        />
        <div className="min-w-0 flex-1">
          <PlmEbomModeBar
            ebomSourceMode={ebomSourceMode}
            onChangeMode={setEbomSourceMode}
          />
          <section
            className="cs-sheet-panel cs-enter border-border"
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
                  <div
                    className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground"
                    data-plm-active-bom-title="true"
                    title={activeBomTitle}
                  >
                    {activeBomTitle || '请选择左侧 BOM 父件'}
                    {activeBomPlant ? ` · ${activeBomPlant}` : ''}
                  </div>
                  <div className="rd-ebom-actions">
                    <EbomTreeTools query={bomTreeQuery} onChange={setBomTreeQuery} levels={levels} />
                    {changedCount > 0 && (
                      <div className="inline-flex" data-plm-redline-filter="true">
                        <Button size="sm" variant={redlineFilter === 'all' ? 'secondary' : 'ghost'}
                          data-plm-redline="all" aria-pressed={redlineFilter === 'all'}
                          onClick={() => setRedlineFilter('all')}>全部</Button>
                        <Button size="sm" variant={redlineFilter === 'changed' ? 'secondary' : 'ghost'}
                          data-plm-redline="changed" aria-pressed={redlineFilter === 'changed'}
                          onClick={() => setRedlineFilter('changed')}>
                          <span>红线</span><span aria-label={`${changedCount} 条变更`}> ({changedCount})</span>
                        </Button>
                      </div>
                    )}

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

                    <WorkbenchFacetedFilter title="受控状态" value={lifecycle} onChange={setLifecycle}
                      options={lifecycleOptions} />
                    {display.toggle}
                    {exportAction}
                  </div>
                </div>

                {filters}
                {bomError ? (
                  <div className="cs-alert cs-alert--danger" role="alert">
                    无法加载 {activeBomTitle}：{bomError}
                    <Button size="sm" variant="outline" onClick={onRetryBom}>重试</Button>
                  </div>
                ) : bomLoading || (loading && rawBomRows.length === 0) ? (
                  <div className="plm-empty" role="status">正在加载 {activeBomTitle || '多级 EBOM 结构树'}…</div>
                ) : (
                  <PlmBomHierarchySection
                    tableKey={`${bomResetKey}:${isBomFiltering ? 'filtered' : 'browse'}`}
                    nodes={hierarchyNodes}
                    columns={ebomColumns}
                    selectedId={selectedNodeId}
                    onSelect={handleSelectHierarchyNode}
                    linkedDocsStatus={linkedDocsBySap !== undefined ? 'ready' : linkedDocsStatus}
                    hasActiveBom={hasActiveBom}
                    rawRowCount={rawBomRows.length}
                  />
                )}
              </>
            )}
          </section>
        </div>
      </div>
    );
  }

  return (
    <section
      className="cs-sheet-panel cs-enter border-border"
      data-plm-panel="parts"
    >
      {!cleansingMode ? (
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
      ) : (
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
      )}
    </section>
  );
}
