import { useVisibleColumns } from '../ui/tableFilters';
import {
  Button,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkbenchFacetedFilter,
} from '@soundworkbench/workbench-kit/patterns';
import type { APIClientLike } from '@nocobase/client';
import { ChevronDown, ChevronRight, Download, FileText, Lock } from 'lucide-react';
import { EbomTreeTools, selectTreeRows } from '../ui/EbomTree';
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
import { fetchPlmParts } from './plmApi.js';
import { formatBomCategoryLabel, getSapTypeMeta, type ClientPlmBomSelection } from './plmClientTypes.js';
import { PlmBomMetaRow } from './PlmBomMetaRow.js';
import { PlmBomPicker } from './PlmBomPicker.js';
import { PlmPartsMasterTable } from './PlmBomTables.js';
import {
  PlmEbomAuxPanel,
  PlmEbomModeBar,
  type PlmEbomSourceMode,
} from './PlmEbomModeSection.js';
import {
  PlmParametricSearchMount,
  PlmPartsSubBar,
  type PlmPartsSubMode,
} from './PlmPartsSubBar.js';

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

export const BOM_TREE_BASE_LEFT = 10;
export const BOM_TREE_INDENT_STEP = 22;
export const BOM_TREE_TOGGLE_SIZE = 20;

export function bomTreeGuideX(level: number): number {
  return BOM_TREE_BASE_LEFT + Math.max(0, level) * BOM_TREE_INDENT_STEP + 9.5;
}

export function computeBomOutlineNumbers(rows: readonly PlmBomEnrichedRow[]): string[] {
  const counters: number[] = [];
  let rootCount = 0;
  return rows.map((row) => {
    const lvl = Math.max(0, row.lvl);
    if (lvl === 0) {
      counters.length = 0;
      rootCount += 1;
      return rootCount === 1 ? '0' : String(rootCount - 1);
    }
    while (counters.length < lvl - 1) counters.push(1);
    if (counters.length < lvl) counters.push(0);
    counters.length = lvl;
    counters[lvl - 1] = (counters[lvl - 1] ?? 0) + 1;
    return counters.join('.');
  });
}

export interface VisibleTreeGuidePass {
  depth: number;
  left: number;
  ownerRowKey: string;
}

export interface VisibleTreeGuideInfo {
  hasVisibleChildren: boolean;
  stemLeft: number | null;
  passThroughs: VisibleTreeGuidePass[];
  elbow: {
    depth: number;
    left: number;
    ownerRowKey: string;
  } | null;
}

export function computeVisibleTreeGuides(
  visibleRows: Array<{ row: PlmBomEnrichedRow; rowKey: string }>,
): VisibleTreeGuideInfo[] {
  const stack: Array<{ index: number; lvl: number; rowKey: string }> = [];
  const parentOf: Array<{ index: number; lvl: number; rowKey: string } | null> = [];
  const ancestorsOf: Array<Array<{ index: number; lvl: number; rowKey: string }>> = [];
  const lastChildIndexOfParent = new Map<number, number>();

  for (let i = 0; i < visibleRows.length; i++) {
    const { row, rowKey } = visibleRows[i]!;
    while (stack.length > 0 && stack[stack.length - 1]!.lvl >= row.lvl) {
      stack.pop();
    }
    const parent = stack.length > 0 ? stack[stack.length - 1]! : null;
    parentOf.push(parent);
    ancestorsOf.push([...stack]);
    if (parent) {
      lastChildIndexOfParent.set(parent.index, i);
    }
    stack.push({ index: i, lvl: row.lvl, rowKey });
  }

  return visibleRows.map(({ row }, i) => {
    const hasVisibleChildren = lastChildIndexOfParent.has(i);
    const parent = parentOf[i];
    const passThroughs: VisibleTreeGuidePass[] = [];
    for (const anc of ancestorsOf[i]!) {
      const lastChildIdx = lastChildIndexOfParent.get(anc.index) ?? -1;
      if (i < lastChildIdx) {
        passThroughs.push({
          depth: anc.lvl,
          left: bomTreeGuideX(anc.lvl),
          ownerRowKey: anc.rowKey,
        });
      }
    }
    return {
      hasVisibleChildren,
      stemLeft: hasVisibleChildren ? bomTreeGuideX(row.lvl) : null,
      passThroughs,
      elbow: parent
        ? {
            depth: parent.lvl,
            left: bomTreeGuideX(parent.lvl),
            ownerRowKey: parent.rowKey,
          }
        : null,
    };
  });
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

export function PlmBomTree({
  bomSummaries,
  totalBomHeaders,
  bomSelection,
  bomResponse,
  bomLoading = false,
  bomError,
  onRetryBom,
  viewMode,
  ebomSourceMode: controlledEbomSourceMode,
  onChangeEbomSourceMode,
  searchQuery,
  selectedSap,
  loading = false,
  onChangeViewMode,
  onSelectBom,
  onSelectPart,
  onSelectPartSap,
  partsMode,
  cleansingMode,
  onOpenPartDetail,
  partRequest,
  onOpenBaselineFreeze,
  onOpenBaselineDiff,
  onOpenCadImport,
  onToast,
  apiClient,
  enableLinkedDocs = true,
  linkedDocsBySap,
  onOpenLinkedDoc,
  onProductTypeLabelsChange,
}: PlmBomTreeProps) {
  // Tree state
  const [internalEbomSourceMode, setInternalEbomSourceMode] = useState<PlmEbomSourceMode>('sap');
  const [localPartsMode, setPartsSubMode] = useState<PlmPartsSubMode>('master');
  const partsSubMode = partsMode ?? localPartsMode;
  const ebomSourceMode = controlledEbomSourceMode ?? internalEbomSourceMode;
  const setEbomSourceMode = useCallback(
    (next: PlmEbomSourceMode) => {
      setInternalEbomSourceMode(next);
      onChangeEbomSourceMode?.(next);
    },
    [onChangeEbomSourceMode],
  );
  const [redlineFilter, setRedlineFilter] = useState<PlmRedlineFilter>('all');
  const [cadTool, setCadTool] = useState<(typeof CAD_FILTER_OPTIONS)[number]>('ALL');
  const [lifecycle, setLifecycle] = useState<string[]>([]);
  const display = useVisibleColumns({ spec: '类别与规格', qty: '单机用量', rev: '版本', status: '受控状态',
    docs: '图档 / 合规锁', plant: '工厂 / 工具', diff: '红线差异 / SAP 状态' });
  const [bomTreeQuery, setBomTreeQuery] = useState<string>('');
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});
  const [hoveredRowKey, setHoveredRowKey] = useState<string | null>(null);
  const [activeExpandLevel, setActiveExpandLevel] = useState<'all' | 'collapsed' | 1 | 2 | null>('all');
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
    setCollapsedMap({});
    setActiveExpandLevel('all');
    setHoveredRowKey(null);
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
    if (viewMode !== 'parts' || partsSubMode === 'parametric') return;
    void loadPartsPage();
  }, [viewMode, partsSubMode, loadPartsPage]);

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

  const expandableKeys = useMemo(() => rawBomRows.flatMap((row, index) =>
    row.hasChildren ? [bomRowKey(row, index)] : []), [rawBomRows]);
  const levels = useMemo(() => new Set(rawBomRows.map(row => row.lvl)).size, [rawBomRows]);
  const minBomLevel = useMemo(
    () => (rawBomRows.length > 0 ? rawBomRows.reduce((m, r) => Math.min(m, r.lvl), Infinity) : 0),
    [rawBomRows],
  );

  const { outlineByKey, directChildCountByKey } = useMemo(() => {
    const outlines = computeBomOutlineNumbers(rawBomRows);
    const outlineMap = new Map<string, string>();
    const childCountMap = new Map<string, number>();
    const parentStack: Array<{ key: string; lvl: number }> = [];
    rawBomRows.forEach((row, idx) => {
      const key = bomRowKey(row, idx);
      outlineMap.set(key, outlines[idx] ?? String(row.lvl));
      while (parentStack.length > 0 && parentStack[parentStack.length - 1]!.lvl >= row.lvl) {
        parentStack.pop();
      }
      const parent = parentStack[parentStack.length - 1];
      if (parent) {
        childCountMap.set(parent.key, (childCountMap.get(parent.key) ?? 0) + 1);
      }
      parentStack.push({ key, lvl: row.lvl });
    });
    return { outlineByKey: outlineMap, directChildCountByKey: childCountMap };
  }, [rawBomRows]);

  const visibleBomRows = useMemo(() => selectBomRows(rawBomRows, { redlineFilter, cadTool, query, lifecycle }, collapsedMap),
    [rawBomRows, redlineFilter, cadTool, query, lifecycle, collapsedMap]);

  const visibleTreeGuides = useMemo(
    () => computeVisibleTreeGuides(visibleBomRows),
    [visibleBomRows],
  );

  const toggleNode = (rowKey: string) => {
    setActiveExpandLevel(null);
    setCollapsedMap((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }));
  };

  const expandToLevel = useCallback((targetLevel: 1 | 2) => {
    const nextCollapsed: Record<string, boolean> = {};
    rawBomRows.forEach((row, index) => {
      if (row.hasChildren && row.lvl >= minBomLevel + targetLevel) {
        nextCollapsed[bomRowKey(row, index)] = true;
      }
    });
    setCollapsedMap(nextCollapsed);
    setActiveExpandLevel(targetLevel);
  }, [minBomLevel, rawBomRows]);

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
  const canToggleTreeNodes = !lifecycle.length && redlineFilter === 'all' && !query && cadTool === 'ALL';

  const showTreeActions = canToggleTreeNodes && expandableKeys.length > 0;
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

  return (
    <>
      {viewMode === 'tree' && (
        <PlmEbomModeBar
          ebomSourceMode={ebomSourceMode}
          onChangeMode={setEbomSourceMode}
        />
      )}
      {viewMode === 'parts' && !partsMode && (
        <PlmPartsSubBar
          partsSubMode={partsSubMode}
          onChangeMode={setPartsSubMode}
        />
      )}
      <section
        className="cs-sheet-panel cs-enter border-border"
        data-plm-panel={viewMode === 'parts' ? 'parts' : 'bom'}
      >

      {viewMode === 'tree' && ebomSourceMode !== 'sap' ? (
        <PlmEbomAuxPanel
          ebomSourceMode={ebomSourceMode}
          activeProductSap={bom?.material || bomSelection.productId || ''}
          onToast={onToast}
        />
      ) : viewMode === 'parts' && partsSubMode === 'parametric' ? (
        <>
          {partRequest && <div className="rd-project-tools rd-project-toolbar">{partRequest}</div>}
          <PlmParametricSearchMount onSelectPartSap={onSelectPartSap} />
        </>
      ) : viewMode === 'tree' ? (
          <>
            <div className="rd-ebom-bar">
              <PlmBomPicker
                bomSummaries={bomSummaries}
                totalBomHeaders={totalBomHeaders}
                bomSelection={bomSelection}
                activeBomTitle={activeBomTitle}
                activeBomPlant={bom?.plant || bomSelection.plant}
                onSelect={(sel) => {
                  setCollapsedMap({});
                  onSelectBom(sel);
                }}
              />
              <div className="rd-ebom-actions">
                <EbomTreeTools query={bomTreeQuery} onChange={setBomTreeQuery} levels={levels}
                  activeLevel={activeExpandLevel}
                  onExpandLevel={showTreeActions ? expandToLevel : undefined}
                  onExpand={showTreeActions ? () => {
                    setCollapsedMap({});
                    setActiveExpandLevel('all');
                  } : undefined}
                  onCollapse={showTreeActions ? () => {
                    setCollapsedMap(Object.fromEntries(expandableKeys.map(key => [key, true])));
                    setActiveExpandLevel('collapsed');
                  } : undefined} />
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
                  options={[...new Set(rawBomRows.map(row => row.part?.lifecycle || '未知'))].map(value => ({value, label:value}))} />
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
            ) : (() => {
              const ebomHeadings = Object.entries({
                structure: 'BOM 结构与物料',
                spec: '类别与规格',
                qty: '单机用量',
                rev: '版本',
                status: '受控状态',
                docs: '图档 / 合规锁',
                plant: '工厂 / 工具',
                diff: '红线差异 / SAP 状态',
              }).filter(([key]) => display.visible(key));
              const hasActiveBom = Boolean(bom || bomSelection.productId || bomSelection.bomKey);

              return (
                <Table
                  className="rd-ebom"
                  data-plm-table="ebom"
                  data-plm-linked-docs-status={linkedDocsBySap !== undefined ? 'ready' : linkedDocsStatus}
                  aria-label="SAP EBOM 树表"
                >
                  <TableHeader>
                    <TableRow>
                      {ebomHeadings.map(([key, label]) => (
                        <TableHead
                          key={key}
                          className={key === 'qty' ? 'rd-ebom-qty-head' : undefined}
                        >
                          {label}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody onMouseLeave={() => setHoveredRowKey(null)}>
                    {visibleBomRows.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={ebomHeadings.length} className="plm-empty">
                          {!hasActiveBom && rawBomRows.length === 0
                            ? '暂无可展开的 SAP EBOM 数据，请先同步 SAP 主数据或点击上方「导入 CAD BOM」'
                            : '当前筛选条件下无匹配 EBOM 物料'}
                        </TableCell>
                      </TableRow>
                    ) : (
                      visibleBomRows.map(({ row, rowKey, match }, visibleIdx) => {
                        const part = row.part;
                        const isCollapsed = !!collapsedMap[rowKey];
                        const isSelected = selectedSap === row.sap;
                        const typeCode = (part?.productType ?? '').trim().toUpperCase();
                        const configuredTypeLabel = typeCode
                          ? bomResponse?.productTypeLabels?.[typeCode] ?? typeLabels[typeCode]
                          : undefined;
                        const categoryDisplay = formatBomCategoryLabel(
                          part?.category,
                          part?.productType,
                          configuredTypeLabel,
                        );
                        const outlineNo = outlineByKey.get(rowKey) ?? String(row.lvl);
                        const directChildCount = directChildCountByKey.get(rowKey) ?? 0;
                        const guideInfo = visibleTreeGuides[visibleIdx]!;
                        const hasToggle = Boolean(row.hasChildren && canToggleTreeNodes);
                        const contentPadLeft =
                          BOM_TREE_BASE_LEFT + row.lvl * BOM_TREE_INDENT_STEP + (hasToggle ? 0 : 2.5);
                        const elbowWidth = guideInfo.elbow
                          ? Math.max(8, contentPadLeft - guideInfo.elbow.left - 1)
                          : 0;
                        const partKind = classifyBomPartKind(row);
                        const plantOrTool = row.plant || part?.plants?.[0] || part?.tool || '—';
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
                        const openPart = () => {
                          const hasSubBom = Boolean(row.hasChildren || part?.hasBom);
                          if (part) onSelectPart(part, { hasSubBom });
                          else onSelectPartSap?.(row.sap, { hasSubBom });
                        };
                        const openPartDetailOrDrawer = (event: React.MouseEvent) => {
                          event.stopPropagation();
                          if (onOpenPartDetail) onOpenPartDetail(row.sap);
                          else openPart();
                        };

                        return (
                          <TableRow
                            key={rowKey}
                            data-selected={isSelected}
                            data-plm-bom-row={row.sap}
                            data-plm-diff={row.diff}
                            data-plm-bom-match={match}
                            data-plm-outline={outlineNo}
                            onMouseEnter={() => setHoveredRowKey(rowKey)}
                            onClick={openPart}
                          >
                            <TableCell
                              className="rd-ebom-tree-cell"
                              data-plm-tree-cell={row.sap}
                              style={{ paddingLeft: 0 }}
                            >
                              <div className="tree-guides" aria-hidden="true">
                                {guideInfo.passThroughs.map((pass) => (
                                  <span
                                    key={`pass:${pass.depth}`}
                                    className={`tree-guide-pass${hoveredRowKey === pass.ownerRowKey ? ' is-highlighted' : ''}`}
                                    data-guide-depth={pass.depth}
                                    style={{ left: `${pass.left}px` }}
                                  />
                                ))}
                                {guideInfo.elbow && (
                                  <span
                                    className={`tree-guide-elbow${
                                      hoveredRowKey === guideInfo.elbow.ownerRowKey || hoveredRowKey === rowKey
                                        ? ' is-highlighted'
                                        : ''
                                    }`}
                                    data-guide-elbow-depth={guideInfo.elbow.depth}
                                    style={{
                                      left: `${guideInfo.elbow.left}px`,
                                      width: `${elbowWidth}px`,
                                    }}
                                  />
                                )}
                                {guideInfo.hasVisibleChildren && guideInfo.stemLeft !== null && (
                                  <span
                                    className={`tree-guide-stem${hoveredRowKey === rowKey ? ' is-highlighted' : ''}`}
                                    data-guide-stem-depth={row.lvl}
                                    style={{ left: `${guideInfo.stemLeft}px` }}
                                  />
                                )}
                              </div>
                              <div className="tree-content" style={{ paddingLeft: `${contentPadLeft}px` }}>
                                {hasToggle && (
                                  <button
                                    type="button"
                                    className="rd-ebom-toggle"
                                    data-plm-tree-toggle={row.sap}
                                    aria-label={isCollapsed ? '展开子级' : '收起子级'}
                                    aria-expanded={!isCollapsed}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      toggleNode(rowKey);
                                    }}
                                  >
                                    {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                                  </button>
                                )}
                                <PartKindMicroIcon kind={partKind} />
                                <button
                                  type="button"
                                  className="rd-ebom-sap rd-part-link"
                                  data-plm-part-link="sap"
                                  title={`查看 ${row.sap} 物料详情`}
                                  onClick={openPartDetailOrDrawer}
                                >
                                  {row.sap}
                                </button>
                                <button
                                  type="button"
                                  className="rd-ebom-node-name rd-part-link"
                                  data-plm-part-link="name"
                                  title={part?.name || row.sap}
                                  onClick={openPartDetailOrDrawer}
                                >
                                  {part?.name || row.sap}
                                </button>
                                {row.hasChildren && directChildCount > 0 && (
                                  <span className="rd-ebom-count-pill" data-plm-child-count={directChildCount}>
                                    {directChildCount} 项
                                  </span>
                                )}
                              </div>
                            </TableCell>
                            {display.visible('spec') && (
                              <TableCell data-plm-bom-category-cell={row.sap}>
                                <div>{categoryDisplay}</div>
                                {part?.spec && <div className="text-xs text-muted-foreground">{part.spec}</div>}
                              </TableCell>
                            )}
                            {display.visible('qty') && (
                              <TableCell className="rd-ebom-qty-cell" data-align="right">
                                <span className="rd-ebom-qty-num">{row.qty}</span>
                                {row.unit && <span className="rd-ebom-qty-unit">{row.unit}</span>}
                              </TableCell>
                            )}
                            {display.visible('rev') && <TableCell>{part?.rev || '—'}</TableCell>}
                            {display.visible('status') && (
                              <TableCell>
                                <StatusPill tone={part?.lifecycle === '已停用' ? 'danger' : 'quiet'}>
                                  {part?.lockLabel || part?.lifecycle || '未知'}
                                </StatusPill>
                              </TableCell>
                            )}
                            {display.visible('docs') && (
                              <TableCell data-plm-bom-docs-cell={row.sap}>
                                {(() => {
                                  if (!enableLinkedDocs || !rowSap) {
                                    return <span className="text-xs text-muted-foreground">—</span>;
                                  }
                                  const isControlled = linkedDocsBySap !== undefined;
                                  const isVerified = isControlled
                                    ? Object.prototype.hasOwnProperty.call(linkedDocsBySap, rowSap)
                                    : verifiedLinkedDocSaps.has(rowSap);

                                  if (isVerified) {
                                    if (docEntry && (docEntry.hasActiveExLock || docEntry.files.length > 0 || signoff)) {
                                      return (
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
                                                else openPart();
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
                                    }
                                    return (
                                      <span className="text-xs text-muted-foreground" data-plm-docs-status="verified">
                                        —
                                      </span>
                                    );
                                  }

                                  if (isControlled) {
                                    return <span className="text-xs text-muted-foreground">—</span>;
                                  }

                                  if (linkedDocsStatus === 'loading' || linkedDocsStatus === 'idle') {
                                    return (
                                      <span className="text-xs text-muted-foreground" data-plm-docs-status="loading">
                                        加载中…
                                      </span>
                                    );
                                  }

                                  if (forbiddenLinkedDocSaps.has(rowSap) || linkedDocsStatus === 'forbidden') {
                                    return (
                                      <span data-plm-docs-status="forbidden">
                                        <StatusPill
                                          tone="warn"
                                          title={linkedDocsError || '当前角色无权查看受控图档与合规锁'}
                                        >
                                          无权查看
                                        </StatusPill>
                                      </span>
                                    );
                                  }

                                  if (failedLinkedDocSaps.has(rowSap) || linkedDocsStatus === 'error' || linkedDocsStatus === 'partial') {
                                    return (
                                      <div className="inline-flex flex-wrap items-center gap-1" data-plm-docs-status="unverified">
                                        <StatusPill
                                          tone="warn"
                                          title={linkedDocsError || '受控图档与合规锁核实未完成，请重试'}
                                        >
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

                                  return (
                                    <div className="inline-flex flex-wrap items-center gap-1" data-plm-docs-status="unverified">
                                      <StatusPill tone="warn" title="受控图档与合规锁未核实">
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
                                })()}
                              </TableCell>
                            )}
                            {display.visible('plant') && <TableCell>{plantOrTool}</TableCell>}
                            {display.visible('diff') && (
                              <TableCell>
                                {row.diff === 'same' ? part?.sapSyncStatus || '—' : (
                                  <>
                                    <StatusPill tone={row.diff === 'del' ? 'danger' : 'warn'}>
                                      {BOM_DIFF_LABELS[row.diff]}
                                    </StatusPill>
                                    <div className="text-xs text-muted-foreground">{row.diffTxt}</div>
                                  </>
                                )}
                              </TableCell>
                            )}
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              );
            })()}
          </>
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
    </>
  );
}
