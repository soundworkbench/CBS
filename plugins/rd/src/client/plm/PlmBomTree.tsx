import { useVisibleColumns } from '../ui/tableFilters';
import { Button, WorkbenchFacetedFilter } from '@soundworkbench/workbench-kit/patterns';
import { Download } from 'lucide-react';
import { EbomTreeTools, selectTreeRows } from '../ui/EbomTree';
import { useViewer } from '../viewer';
import { pages } from '../api/routeCache';
import { errorText } from '../api/feedback';
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  PlmBomEnrichedRow,
  PlmBomResponse,
  PlmBomSummaryCard,
  PlmPart,
  PlmPartsFilter,
  PlmPartsListResponse,
} from '../../shared/plm/index.js';
import { fetchPlmParts } from './plmApi.js';
import { getSapTypeMeta, type ClientPlmBomSelection } from './plmClientTypes.js';
import { PlmBomMetaRow } from './PlmBomMetaRow.js';
import { PlmBomPicker } from './PlmBomPicker.js';
import {
  PlmEbomGridTable,
  PlmPartsMasterTable,
} from './PlmBomTables.js';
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
export type PlmPartFilterKey = 'ALL' | 'FERT' | 'HALB' | 'HAWA' | 'ROH' | '9001' | '9002' | 'HAS_BOM' | 'SEED';

const CAD_FILTER_OPTIONS = ['ALL', 'SolidWorks', 'UG', 'Cadence', 'Altium'] as const;

const PART_FILTER_OPTIONS: Array<{ key: PlmPartFilterKey; label: string }> = [
  { key: 'ALL', label: '全部' },
  { key: 'FERT', label: 'FERT 整机成品' },
  { key: 'HALB', label: 'HALB 自制半成品' },
  { key: 'HAWA', label: 'HAWA 外购组件' },
  { key: 'ROH', label: 'ROH 原料器件' },
  { key: 'HAS_BOM', label: '含 BOM' },
  { key: 'SEED', label: 'PLM 样机' },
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
  onOpenPartDetail?: (sapCode: string) => void;
  onSelectPartSap?: (sap: string, opts?: { hasSubBom?: boolean }) => void;
  partRequest?: React.ReactNode;
  onOpenBaselineFreeze?: () => void;
  onOpenBaselineDiff?: () => void;
  onOpenCadImport?: () => void;
  onToast?: (msg: string) => void;
}

function bomRowKey(row: PlmBomEnrichedRow, index: number) {
  return `${index}:${row.lvl}:${row.sap}:${row.itemNo ?? ''}`;
}

export function selectBomRows(
  rows: PlmBomEnrichedRow[],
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
  onOpenPartDetail,
  partRequest,
  onOpenBaselineFreeze,
  onOpenBaselineDiff,
  onOpenCadImport,
  onToast,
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
  const display = useVisibleColumns({ spec: '类别与规格', qty: '单机用量', unit: '单位', rev: '版本', status: '受控状态',
    plant: '工厂 / 工具', diff: '红线差异 / SAP 状态' });
  const [bomTreeQuery, setBomTreeQuery] = useState<string>('');
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});

  // Scalable Material Master server-paginated state
  const [partsInputQuery, setPartsInputQuery] = useState<string>('');
  const [debouncedPartsQuery, setDebouncedPartsQuery] = useState<string>('');
  const [partFilter, setPartFilter] = useState<PlmPartFilterKey>('ALL');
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
    if (debouncedPartsQuery) filter.q = debouncedPartsQuery;
    if (
      partFilter === 'FERT' ||
      partFilter === 'HALB' ||
      partFilter === 'HAWA' ||
      partFilter === 'ROH' || partFilter === '9001' || partFilter === '9002'
    ) {
      filter.productType = partFilter;
    } else if (partFilter === 'HAS_BOM') {
      filter.hasBom = true;
    } else if (partFilter === 'SEED') {
      filter.dataSource = 'seed';
    }
    try {
      const first = !debouncedPartsQuery && partFilter === 'ALL' && partsPage === 1;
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
  }, [debouncedPartsQuery, partFilter, partsPage, viewer]);

  useEffect(() => {
    if (viewMode !== 'parts' || partsSubMode === 'parametric') return;
    void loadPartsPage();
  }, [viewMode, partsSubMode, loadPartsPage]);

  const query = bomTreeQuery.trim().toLowerCase();
  const rawBomRows = bomDiff?.rows ?? bomResponse?.rows ?? [];

  const diffCounts = bomDiff?.counts;
  const changedCount = diffCounts ? diffCounts.added + diffCounts.modified + diffCounts.removed : 0;

  const expandableKeys = useMemo(() => rawBomRows.flatMap((row, index) =>
    row.hasChildren ? [bomRowKey(row, index)] : []), [rawBomRows]);
  const levels = useMemo(() => new Set(rawBomRows.map(row => row.lvl)).size, [rawBomRows]);

  const visibleBomRows = useMemo(() => selectBomRows(rawBomRows, { redlineFilter, cadTool, query, lifecycle }, collapsedMap),
    [rawBomRows, redlineFilter, cadTool, query, lifecycle, collapsedMap]);

  const toggleNode = (rowKey: string) => {
    setCollapsedMap((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }));
  };

  const partItems = partsData?.items ?? [];
  const totalParts = partsData?.total ?? 0;
  const currentPage = partsData?.page ?? partsPage;
  const totalPages = Math.max(1, partsData?.totalPages ?? Math.ceil(totalParts / PARTS_PAGE_SIZE));
  const pageStart = totalParts === 0 ? 0 : (currentPage - 1) * PARTS_PAGE_SIZE + 1;
  const pageEnd = Math.min(totalParts, (currentPage - 1) * PARTS_PAGE_SIZE + partItems.length);

  const facetCounts = useMemo(() => {
    const map: Record<string, number> = {};
    const facets = partsData?.facets;
    if (facets) {
      for (const ft of facets.productTypes ?? []) {
        map[ft.code.toUpperCase()] = ft.count;
      }
      map.HAS_BOM = facets.totalBomHeaders;
      map.SEED = facets.seedParts;
      map.ALL = (facets.sapLiveParts ?? 0) + (facets.seedParts ?? 0);
    }
    return map;
  }, [partsData]);

  const typeLabels = useMemo(() => Object.fromEntries(
    (partsData?.facets?.productTypes ?? []).map(ft => [ft.code.toUpperCase(), ft.label]),
  ), [partsData]);
  const visiblePartFilterOptions = useMemo(() => {
    const options = PART_FILTER_OPTIONS.filter(opt =>
      opt.key !== 'SEED' || (facetCounts.SEED ?? 0) > 0 || partFilter === 'SEED');
    for (const key of ['9001', '9002'] as const) {
      if (facetCounts[key] || partFilter === key) {
        options.push({ key, label: getSapTypeMeta(key, typeLabels[key])!.label });
      }
    }
    return options;
  }, [facetCounts, partFilter, typeLabels]);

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
      partFilter={partFilter}
      visiblePartFilterOptions={visiblePartFilterOptions}
      facetCounts={facetCounts}
      onChangePartFilter={(key) => {
        setPartFilter(key);
        setPartsPage(1);
      }}
    />
  );

  return (
    <section
      className="cs-sheet-panel cs-enter border-border"
      data-plm-panel={viewMode === 'parts' ? 'parts' : 'bom'}
    >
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
                  onExpand={showTreeActions ? () => setCollapsedMap({}) : undefined}
                  onCollapse={showTreeActions ? () => setCollapsedMap(Object.fromEntries(
                    expandableKeys.map(key => [key, true]))) : undefined} />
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
            <PlmEbomGridTable
              visible={display.visible}
              loading={loading}
              bomLoading={bomLoading}
              bomTitle={activeBomTitle}
              bomError={bomError}
              onRetryBom={onRetryBom}
              hasActiveBom={Boolean(bom || bomSelection.productId || bomSelection.bomKey)}
              rawRowCount={rawBomRows.length}
              visibleRows={visibleBomRows}
              collapsedMap={collapsedMap}
              selectedSap={selectedSap}
              canToggleTreeNodes={canToggleTreeNodes}
              onToggleNode={toggleNode}
              onSelectPart={onSelectPart}
              onSelectPartSap={onSelectPartSap}
            />
          </>
        ) : (
          <PlmPartsMasterTable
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
