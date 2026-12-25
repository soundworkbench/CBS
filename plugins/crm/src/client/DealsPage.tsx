import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BulkActionBar,
  FilterBar,
  InlineStatusSelect,
  RecordCollectionView,
  SavedViewsBar,
  type SavedView,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  Button,
  CellEmpty,
  CellText,
  Checkbox,
  Input,
  PageHeader,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkbenchError,
  WorkbenchForbidden,
  WorkbenchHoverCard,
  WorkbenchLoading,
  WorkbenchPage,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import { ArrowUpDown, BarChart3, SlidersHorizontal, Star, X } from 'lucide-react';
import {
  CONTROL_LEVELS,
  isClosed,
  PRIORITY_GRADES,
  type ControlLevel,
  type DealStage,
  type PriorityGrade,
} from '../shared/deal-domain';
import { isReadOnlyCrmRole } from '../shared/roles';
import {
  advanceDeal,
  CrmApiError,
  fetchAccess,
  fetchDealBoard,
  fetchDealList,
  fetchDealMetadata,
  isAuthError,
  isPreviewSession,
  markDeal,
  starDeal,
  type CrmAccess,
  type DealBoardStage,
  type DealMetadata,
  type DealRecord,
  type LeadView,
} from './api';
import {
  computeBoardTotals,
  computePipelineSummary,
  CONTROL_LEVEL_LABELS,
  DEAL_STAGE_LABELS,
  DEAL_STAGE_TONES,
  formatDealAccountLabel,
  formatDealMoney,
  formatDealOwnerLabel,
  formatExpectedMonth,
  formatShortDue,
  hasDealAction,
  isExpectedInCurrentQuarter,
  recalculateBoardOnMove,
} from './deal-helpers';
import { formatProductLineLabel } from './lead-helpers';
import { DealBoardView } from './components/DealBoardPanel';
import { DealDetailDrawer } from './components/DealDetailDrawer';
import { DealFullDetailPanel } from './components/DealFullDetailPanel';
import { DealIndustrialView } from './components/DealIndustrialPanel';
import { DealCloseModal, DealCreateModal, DealReopenModal } from './components/DealStageModal';
import {
  DealForecastDrawer,
  formatForecastPeriodLabel,
  type ForecastDrilldownSelection,
} from './modules/deal-samples-forecast';

type DealDisplayMode = 'table' | 'board' | 'industrial';

interface DealFilterSnapshot {
  keyword: string;
  stage?: DealStage;
  controlLevel?: ControlLevel;
  priorityGrade?: PriorityGrade;
  productLine?: string;
  keyDeal: boolean;
  starred: boolean;
  stagnant: boolean;
  quarterExpected: boolean;
  reachedStage?: DealStage;
  period?: string;
}

const EMPTY_FILTERS: DealFilterSnapshot = {
  keyword: '',
  keyDeal: false,
  starred: false,
  stagnant: false,
  quarterExpected: false,
};

const SAVED_VIEWS: readonly [SavedView<DealFilterSnapshot>, ...SavedView<DealFilterSnapshot>[]] = [
  { id: 'all', label: '全部商机', value: EMPTY_FILTERS, isDefault: true, locked: true },
  { id: 'key', label: '重点攻坚', value: { ...EMPTY_FILTERS, keyDeal: true }, locked: true },
  { id: 'quarter', label: '本季预计成交', value: { ...EMPTY_FILTERS, quarterExpected: true }, locked: true },
  { id: 'stagnant', label: '停滞提醒', value: { ...EMPTY_FILTERS, stagnant: true }, locked: true },
];

const VIEW_MODE_TABS: readonly { key: DealDisplayMode; label: string }[] = [
  { key: 'table', label: '极简表格' },
  { key: 'board', label: '分阶段看板' },
  { key: 'industrial', label: '工业六步' },
];

const TABLE_COLUMNS = [
  { id: 'deal', label: '商机与客户', locked: true },
  { id: 'aiScore', label: 'AI 分', locked: false },
  { id: 'action', label: '行动与卡点', locked: false },
  { id: 'stage', label: '阶段与结单', locked: false },
  { id: 'amount', label: '预估金额', locked: false },
] as const;

type TableColumnId = (typeof TABLE_COLUMNS)[number]['id'];

export interface DealsPageProps {
  onOpenBlueprint(): void;
  onOpenAccount?(path: string): void;
}

function DealsBootShell({
  onOpenBlueprint,
  children,
}: {
  onOpenBlueprint(): void;
  children: React.ReactNode;
}) {
  return (
    <WorkbenchPage>
      <PageHeader
        title="商机"
        actions={
          <Button variant="outline" onClick={onOpenBlueprint}>
            系统蓝图
          </Button>
        }
      />
      {children}
    </WorkbenchPage>
  );
}

export function DealsPage({ onOpenBlueprint, onOpenAccount }: DealsPageProps) {
  const [metadata, setMetadata] = useState<DealMetadata | null>(null);
  const [access, setAccess] = useState<CrmAccess | null>(null);
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [bootTick, setBootTick] = useState(0);

  const [view, setView] = useState<LeadView>('personal');
  const [displayMode, setDisplayMode] = useState<DealDisplayMode>('table');
  const [filters, setFilters] = useState<DealFilterSnapshot>(EMPTY_FILTERS);
  const [activeSavedViewId, setActiveSavedViewId] = useState('all');
  const [aiSortDir, setAiSortDir] = useState<'none' | 'desc' | 'asc'>('none');
  const [visibleColumns, setVisibleColumns] = useState<TableColumnId[]>([
    'deal',
    'aiScore',
    'action',
    'stage',
    'amount',
  ]);

  // List & Board state
  const [items, setItems] = useState<DealRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [boardStages, setBoardStages] = useState<DealBoardStage[]>([]);
  const [boardLoading, setBoardLoading] = useState(false);
  const [boardError, setBoardError] = useState<string | null>(null);

  const [refreshTick, setRefreshTick] = useState(0);

  // Selection, Drawer, Full Detail & Modals
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [drawerDealId, setDrawerDealId] = useState<string | null>(null);
  const [fullDetailDealId, setFullDetailDealId] = useState<string | null>(null);
  const [forecastOpen, setForecastOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [closeModalState, setCloseModalState] = useState<{
    deal: DealRecord;
    targetStage: 'won' | 'lost';
  } | null>(null);
  const [reopenTarget, setReopenTarget] = useState<DealRecord | null>(null);

  const [pageError, setPageError] = useState<string | null>(null);
  const [pageNotice, setPageNotice] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  const listSeqRef = useRef(0);
  const boardSeqRef = useRef(0);

  const handleAuthFailure = useCallback((error: CrmApiError) => {
    setAuthError(error.message);
    setMetadata(null);
    setAccess(null);
    setItems([]);
    setBoardStages([]);
    setDrawerDealId(null);
    setFullDetailDealId(null);
    setForecastOpen(false);
    setCheckedIds([]);
  }, []);

  // Boot: load deal metadata + access
  useEffect(() => {
    const controller = new AbortController();
    setBootLoading(true);
    setBootError(null);
    setAuthError(null);

    Promise.all([
      fetchDealMetadata(controller.signal),
      fetchAccess(controller.signal).catch(error => {
        if (isAuthError(error)) throw error;
        return null;
      }),
    ])
      .then(([meta, acc]) => {
        if (controller.signal.aborted) return;
        setMetadata(meta);
        setAccess(acc);
        setView(prev =>
          meta.views.includes(prev)
            ? prev
            : meta.views.includes('personal')
              ? 'personal'
              : (meta.views[0] ?? 'personal'),
        );
      })
      .catch(error => {
        if (controller.signal.aborted) return;
        if (isAuthError(error)) {
          handleAuthFailure(error);
        } else {
          setBootError(error instanceof Error ? error.message : '加载商机配置失败');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setBootLoading(false);
      });

    return () => controller.abort();
  }, [bootTick, handleAuthFailure]);

  // Fetch list when in table or industrial mode
  useEffect(() => {
    if (!metadata || displayMode === 'board') return;
    const seq = ++listSeqRef.current;
    const controller = new AbortController();
    setListLoading(true);
    setListError(null);

    fetchDealList(
      {
        view,
        stage: filters.stage,
        controlLevel: filters.controlLevel,
        priorityGrade: filters.priorityGrade,
        productLine: filters.productLine,
        keyDeal: filters.keyDeal ? true : undefined,
        starred: filters.starred ? true : undefined,
        health: filters.stagnant ? 'stagnant' : undefined,
        keyword: filters.keyword.trim() || undefined,
        reachedStage: filters.reachedStage,
        period: filters.period,
        page: 1,
        pageSize: 50,
      },
      controller.signal,
    )
      .then(res => {
        if (controller.signal.aborted || seq !== listSeqRef.current) return;
        setItems(res.items);
        setTotal(res.total);
      })
      .catch(error => {
        if (controller.signal.aborted || seq !== listSeqRef.current) return;
        if (isAuthError(error)) {
          handleAuthFailure(error);
        } else {
          setListError(error instanceof Error ? error.message : '加载商机列表失败');
        }
      })
      .finally(() => {
        if (seq === listSeqRef.current) setListLoading(false);
      });

    return () => controller.abort();
  }, [metadata, displayMode, view, filters, refreshTick, handleAuthFailure]);

  // Fetch board when in board mode
  useEffect(() => {
    if (!metadata || displayMode !== 'board') return;
    const seq = ++boardSeqRef.current;
    const controller = new AbortController();
    setBoardLoading(true);
    setBoardError(null);

    fetchDealBoard(
      {
        view,
        stage: filters.stage,
        controlLevel: filters.controlLevel,
        priorityGrade: filters.priorityGrade,
        productLine: filters.productLine,
        keyDeal: filters.keyDeal ? true : undefined,
        starred: filters.starred ? true : undefined,
        health: filters.stagnant ? 'stagnant' : undefined,
        keyword: filters.keyword.trim() || undefined,
        reachedStage: filters.reachedStage,
        period: filters.period,
      },
      controller.signal,
    )
      .then(res => {
        if (controller.signal.aborted || seq !== boardSeqRef.current) return;
        setBoardStages(res.stages);
      })
      .catch(error => {
        if (controller.signal.aborted || seq !== boardSeqRef.current) return;
        if (isAuthError(error)) {
          handleAuthFailure(error);
        } else {
          setBoardError(error instanceof Error ? error.message : '加载商机看板失败');
        }
      })
      .finally(() => {
        if (seq === boardSeqRef.current) setBoardLoading(false);
      });

    return () => controller.abort();
  }, [metadata, displayMode, view, filters, refreshTick, handleAuthFailure]);

  const roles = access?.roles ?? [];
  const readOnly = Boolean(access?.readOnly) || isPreviewSession() || (roles.length > 0 && roles.every(isReadOnlyCrmRole));
  const canWrite = !readOnly && hasDealAction(metadata, 'deal.write');
  const canStage = !readOnly && hasDealAction(metadata, 'deal.stage');
  const canMark = !readOnly && hasDealAction(metadata, 'deal.mark');
  const canReopen = !readOnly && hasDealAction(metadata, 'deal.reopen');

  // Client-side quarter filter & AI score sort
  const displayedItems = useMemo(() => {
    let list = filters.quarterExpected
      ? items.filter(deal => isExpectedInCurrentQuarter(deal.expectedEndDate))
      : items;
    if (aiSortDir !== 'none') {
      list = [...list].sort((a, b) =>
        aiSortDir === 'desc' ? b.aiScore - a.aiScore : a.aiScore - b.aiScore,
      );
    }
    return list;
  }, [items, filters.quarterExpected, aiSortDir]);

  const allLoadedDeals = useMemo(() => {
    if (displayMode === 'board') return boardStages.flatMap(col => col.items);
    return displayedItems;
  }, [displayMode, boardStages, displayedItems]);

  const pipelineSummary = useMemo(() => {
    if (displayMode === 'board') return computeBoardTotals(boardStages);
    return computePipelineSummary(displayedItems);
  }, [displayMode, boardStages, displayedItems]);

  const drawerIndex = useMemo(
    () => (drawerDealId ? allLoadedDeals.findIndex(d => d.id === drawerDealId) : -1),
    [allLoadedDeals, drawerDealId],
  );
  const summaryDrawerDeal = useMemo(
    () => (drawerIndex >= 0 ? allLoadedDeals[drawerIndex] : null),
    [allLoadedDeals, drawerIndex],
  );

  const handleDisplayModeChange = useCallback((mode: DealDisplayMode) => {
    setDisplayMode(mode);
  }, []);

  const handleForecastDrilldown = useCallback((selection: ForecastDrilldownSelection) => {
    setFilters(prev => ({
      ...prev,
      ...(selection.reachedStage !== undefined ? { reachedStage: selection.reachedStage } : {}),
      ...(selection.period !== undefined ? { period: selection.period } : {}),
    }));
    setDisplayMode('table');
    setForecastOpen(false);
  }, []);

  const patchDealInState = useCallback((updated: DealRecord) => {
    setItems(prev => prev.map(d => (d.id === updated.id ? { ...d, ...updated } : d)));
    setBoardStages(prev =>
      prev.map(col => ({
        ...col,
        items: col.items.map(d => (d.id === updated.id ? { ...d, ...updated } : d)),
      })),
    );
  }, []);

  async function handleToggleStar(deal: DealRecord) {
    if (readOnly) return;
    const nextStarred = !deal.starred;
    // Optimistic update
    patchDealInState({ ...deal, starred: nextStarred });
    setPageError(null);
    try {
      await starDeal({ dealId: deal.id, starred: nextStarred });
    } catch (err) {
      // Rollback
      patchDealInState({ ...deal, starred: deal.starred });
      setPageError(err instanceof Error ? err.message : '更新收藏状态失败');
    }
  }

  async function handleStageChange(deal: DealRecord, toStage: DealStage) {
    if (!metadata || readOnly || !canStage) return;
    if (deal.stage === toStage) return;
    if (toStage === 'won' || toStage === 'lost') {
      setCloseModalState({ deal, targetStage: toStage });
      return;
    }

    const prevItems = items;
    const prevBoard = boardStages;
    const nextProb = metadata.settings.stageProbabilities[toStage] ?? deal.probability;
    const nextWeighted = Math.round((deal.amount * nextProb) / 100);
    const optimisticDeal: DealRecord = {
      ...deal,
      stage: toStage,
      probability: nextProb,
      weightedAmount: nextWeighted,
    };

    // Instant (<200ms) optimistic update for both table & board
    setItems(prev => prev.map(d => (d.id === deal.id ? optimisticDeal : d)));
    if (boardStages.length > 0) {
      setBoardStages(prev => recalculateBoardOnMove(prev, deal, toStage, metadata.settings));
    }
    setPageError(null);
    setPageNotice(null);

    try {
      const res = await advanceDeal({
        dealId: deal.id,
        version: deal.version,
        toStage,
      });
      patchDealInState(res.deal);
      setPageNotice(`已将「${deal.name}」推进至「${DEAL_STAGE_LABELS[toStage]}」`);
    } catch (err) {
      // Automatic rollback on 409 VERSION_CONFLICT or any stage error
      setItems(prevItems);
      setBoardStages(prevBoard);
      if (err instanceof CrmApiError && err.status === 409 && err.code === 'VERSION_CONFLICT') {
        setPageError('该商机已被他人更新，已自动回滚为最新状态，请刷新后重试');
        setRefreshTick(t => t + 1);
      } else {
        setPageError(err instanceof Error ? err.message : '阶段切换失败，已自动回滚');
      }
    }
  }

  async function handleBulkMarkKeyDeal(isKeyDeal: boolean) {
    if (!canMark || checkedIds.length === 0) return;
    setBulkBusy(true);
    setPageError(null);
    setPageNotice(null);
    try {
      const targets = items.filter(d => checkedIds.includes(d.id));
      for (const deal of targets) {
        const res = await markDeal({
          dealId: deal.id,
          version: deal.version,
          isKeyDeal,
        });
        patchDealInState(res.deal);
      }
      setCheckedIds([]);
      setPageNotice(
        isKeyDeal
          ? `已将 ${targets.length} 笔商机标记为重点攻坚`
          : `已取消 ${targets.length} 笔商机的重点攻坚标记`,
      );
    } catch (err) {
      setPageError(err instanceof Error ? err.message : '批量标记失败');
      setRefreshTick(t => t + 1);
    } finally {
      setBulkBusy(false);
    }
  }

  function toggleColumn(colId: TableColumnId) {
    if (colId === 'deal') return;
    setVisibleColumns(prev =>
      prev.includes(colId) ? prev.filter(id => id !== colId) : [...prev, colId],
    );
  }

  if (bootLoading || authError || bootError || !metadata) {
    return (
      <DealsBootShell onOpenBlueprint={onOpenBlueprint}>
        {bootLoading ? (
          <WorkbenchLoading message="正在加载商机工作台…" />
        ) : authError ? (
          <WorkbenchForbidden message={authError} />
        ) : (
          <WorkbenchError
            message={bootError ?? '无法读取商机元数据'}
            retryLabel="重试"
            onRetry={() => setBootTick(t => t + 1)}
          />
        )}
      </DealsBootShell>
    );
  }

  if (fullDetailDealId) {
    return (
      <WorkbenchPage>
        <DealFullDetailPanel
          dealId={fullDetailDealId}
          metadata={metadata}
          readOnly={readOnly}
          onBack={() => setFullDetailDealId(null)}
          onOpenAccount={onOpenAccount}
          onRequestStageChange={(deal, toStage) => void handleStageChange(deal, toStage)}
          onRequestReopen={deal => setReopenTarget(deal)}
          onDealMutated={patched => {
            if (patched) patchDealInState(patched);
            setRefreshTick(t => t + 1);
          }}
        />
        <DealCloseModal
          open={Boolean(closeModalState)}
          deal={closeModalState?.deal ?? null}
          targetStage={closeModalState?.targetStage ?? null}
          settings={metadata.settings}
          onClose={() => setCloseModalState(null)}
          onSuccess={updated => {
            patchDealInState(updated);
            setRefreshTick(t => t + 1);
          }}
          onVersionConflict={msg => {
            setPageError(msg);
            setRefreshTick(t => t + 1);
          }}
        />
        <DealReopenModal
          open={Boolean(reopenTarget)}
          deal={reopenTarget}
          onClose={() => setReopenTarget(null)}
          onSuccess={updated => {
            patchDealInState(updated);
            setRefreshTick(t => t + 1);
          }}
        />
      </WorkbenchPage>
    );
  }

  const stageFilterOptions = [
    { value: '__all__', label: '全部阶段' },
    ...metadata.stages.map(s => ({ value: s.key, label: s.label })),
  ];
  const controlFilterOptions = [
    { value: '__all__', label: '管控级别' },
    ...CONTROL_LEVELS.map(lvl => ({ value: lvl, label: CONTROL_LEVEL_LABELS[lvl] })),
  ];
  const gradeFilterOptions = [
    { value: '__all__', label: '重点标注' },
    ...PRIORITY_GRADES.map(g => ({ value: g, label: `${g} 级` })),
  ];
  const lineFilterOptions = [
    { value: '__all__', label: '全部产线' },
    ...metadata.productLines.map(code => ({ value: code, label: formatProductLineLabel(code) })),
  ];

  const allChecked =
    displayedItems.length > 0 && displayedItems.every(d => checkedIds.includes(d.id));

  return (
    <WorkbenchPage>
      <PageHeader
        title="商机"
        actions={
          <div className="sw-crm-inline-row">
            <WorkbenchTabs<DealDisplayMode>
              label="商机视图切换"
              items={VIEW_MODE_TABS}
              value={displayMode}
              onChange={handleDisplayModeChange}
            />
            {displayMode === 'table' && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setForecastOpen(true)}
              >
                <BarChart3 size={14} aria-hidden />
                <span>预测下钻</span>
              </Button>
            )}
            {displayMode === 'table' && (
              <Popover>
                <PopoverTrigger asChild>
                  <Button type="button" size="sm" variant="outline">
                    <SlidersHorizontal size={14} aria-hidden />
                    <span>自定义列</span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" aria-label="自定义列显示">
                  <div className="sw-crm-stack">
                    {TABLE_COLUMNS.map(col => (
                      <label key={col.id} className="sw-crm-checkbox-inline">
                        <Checkbox
                          checked={visibleColumns.includes(col.id)}
                          disabled={col.locked}
                          onCheckedChange={() => toggleColumn(col.id)}
                        />
                        <span>{col.label}</span>
                      </label>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
            )}
            <Button type="button" size="sm" variant="outline" onClick={onOpenBlueprint}>
              系统蓝图
            </Button>
            {canWrite && (
              <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
                + 新建商机
              </Button>
            )}
          </div>
        }
      />

      {readOnly && (
        <div className="sw-crm-readonly-banner" role="status">
          当前处于只读视图，仅可查看商机与时间轴，无法修改或推进阶段。
        </div>
      )}

      {pageError && <Alert variant="destructive">{pageError}</Alert>}
      {pageNotice && <Alert>{pageNotice}</Alert>}

      {/* 快捷视图标签 + 右侧管道总额 · 赢单加权 */}
      <div className="sw-crm-toolbar-row">
        <SavedViewsBar<DealFilterSnapshot>
          label="商机快捷视图"
          presets={SAVED_VIEWS}
          currentValue={filters}
          activeId={activeSavedViewId}
          readOnly
          onChange={sv => {
            setActiveSavedViewId(sv.id);
            setFilters(sv.value);
          }}
        />
        <div className="sw-crm-deal-pipeline-summary sw-crm-num" aria-label="管道总额与赢单加权">
          <span>
            管道总额 <strong>{formatDealMoney(pipelineSummary.totalAmount)}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            赢单加权 <strong>{formatDealMoney(pipelineSummary.weightedAmount)}</strong>
          </span>
        </div>
      </div>

      {/* 视角切换 + 筛选栏 */}
      <FilterBar
        search={filters.keyword}
        onSearchChange={keyword => setFilters(prev => ({ ...prev, keyword }))}
        searchLabel="搜索商机名称或编号"
        placeholder="搜索商机名或单号…"
        activeCount={
          (filters.keyword.trim() ? 1 : 0) +
          (filters.stage ? 1 : 0) +
          (filters.controlLevel ? 1 : 0) +
          (filters.priorityGrade ? 1 : 0) +
          (filters.productLine ? 1 : 0) +
          (filters.keyDeal ? 1 : 0) +
          (filters.starred ? 1 : 0) +
          (filters.stagnant ? 1 : 0) +
          (filters.quarterExpected ? 1 : 0) +
          (filters.reachedStage ? 1 : 0) +
          (filters.period ? 1 : 0)
        }
        quickFilters={
          filters.reachedStage || filters.period
            ? [
                ...(filters.reachedStage
                  ? [
                      {
                        id: 'drill-stage',
                        label: (
                          <>
                            <span>
                              已到达：
                              {metadata.stages.find(s => s.key === filters.reachedStage)?.label ??
                                DEAL_STAGE_LABELS[filters.reachedStage]}
                            </span>
                            <X size={12} aria-hidden />
                          </>
                        ),
                        selected: true,
                        onClick: () =>
                          setFilters(prev => ({ ...prev, reachedStage: undefined })),
                      },
                    ]
                  : []),
                ...(filters.period
                  ? [
                      {
                        id: 'drill-period',
                        label: (
                          <>
                            <span>预计结单：{formatForecastPeriodLabel(filters.period)}</span>
                            <X size={12} aria-hidden />
                          </>
                        ),
                        selected: true,
                        onClick: () => setFilters(prev => ({ ...prev, period: undefined })),
                      },
                    ]
                  : []),
              ]
            : undefined
        }
        onReset={() => {
          setFilters(EMPTY_FILTERS);
          setActiveSavedViewId('all');
        }}
        filters={
          <div className="sw-crm-inline-row">
            {metadata.views.length > 1 && (
              <Select
                label="商机数据视角"
                value={view}
                onValueChange={val => setView(val as LeadView)}
                options={[
                  { value: 'personal', label: '个人视角' },
                  { value: 'management', label: '管理视角' },
                ]}
              />
            )}
            <Select
              label="按阶段筛选"
              value={filters.stage ?? '__all__'}
              onValueChange={val =>
                setFilters(prev => ({
                  ...prev,
                  stage: val === '__all__' ? undefined : (val as DealStage),
                }))
              }
              options={stageFilterOptions}
            />
            <Select
              label="按管控级别筛选"
              value={filters.controlLevel ?? '__all__'}
              onValueChange={val =>
                setFilters(prev => ({
                  ...prev,
                  controlLevel: val === '__all__' ? undefined : (val as ControlLevel),
                }))
              }
              options={controlFilterOptions}
            />
            <Select
              label="按重点标注筛选"
              value={filters.priorityGrade ?? '__all__'}
              onValueChange={val =>
                setFilters(prev => ({
                  ...prev,
                  priorityGrade: val === '__all__' ? undefined : (val as PriorityGrade),
                }))
              }
              options={gradeFilterOptions}
            />
            <Select
              label="按产品线筛选"
              value={filters.productLine ?? '__all__'}
              onValueChange={val =>
                setFilters(prev => ({
                  ...prev,
                  productLine: val === '__all__' ? undefined : val,
                }))
              }
              options={lineFilterOptions}
            />
            <Button
              type="button"
              size="sm"
              variant={filters.starred ? 'secondary' : 'outline'}
              aria-pressed={filters.starred}
              onClick={() => setFilters(prev => ({ ...prev, starred: !prev.starred }))}
            >
              我的收藏
            </Button>
          </div>
        }
      />

      {checkedIds.length > 0 && canMark && (
        <BulkActionBar
          selectedCount={checkedIds.length}
          onClear={() => setCheckedIds([])}
          actions={
            <div className="sw-crm-inline-row">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={bulkBusy}
                onClick={() => void handleBulkMarkKeyDeal(true)}
              >
                标为重点攻坚
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={bulkBusy}
                onClick={() => void handleBulkMarkKeyDeal(false)}
              >
                取消重点标记
              </Button>
            </div>
          }
        />
      )}

      {displayMode === 'table' && (
        <RecordCollectionView<DealRecord>
          items={displayedItems}
          getItemId={deal => deal.id}
          showViewToggle={false}
          loading={listLoading}
          error={listError}
          onRetry={() => setRefreshTick(t => t + 1)}
          emptyTitle="暂无匹配商机"
          emptyDescription="可调整筛选条件，或点击右上角新建商机。"
          renderList={() => (
            <Table className="sw-crm-main-table">
              <TableHeader>
                <TableRow>
                  <TableHead>
                    <div className="sw-crm-inline-row">
                      {canMark && (
                        <Checkbox
                          aria-label="全选当前页商机"
                          checked={allChecked}
                          onCheckedChange={checked =>
                            setCheckedIds(checked === true ? displayedItems.map(d => d.id) : [])
                          }
                        />
                      )}
                      <span>商机与客户</span>
                    </div>
                  </TableHead>
                  {visibleColumns.includes('aiScore') && (
                    <TableHead className="sw-crm-deal-ai-col">
                      <button
                        type="button"
                        className="sw-crm-sort-btn"
                        aria-label="按 AI 分排序"
                        onClick={() =>
                          setAiSortDir(prev =>
                            prev === 'none' ? 'desc' : prev === 'desc' ? 'asc' : 'none',
                          )
                        }
                      >
                        <span>AI 分</span>
                        <ArrowUpDown size={12} aria-hidden />
                      </button>
                    </TableHead>
                  )}
                  {visibleColumns.includes('action') && <TableHead>行动与卡点</TableHead>}
                  {visibleColumns.includes('stage') && <TableHead>阶段与结单</TableHead>}
                  {visibleColumns.includes('amount') && <TableHead>预估金额</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {displayedItems.map(deal => {
                  const closed = isClosed(deal.stage);
                  const allowed = metadata.transitions[deal.stage] ?? [];
                  const stageOptions = [deal.stage, ...allowed]
                    .filter((val, idx, arr) => arr.indexOf(val) === idx)
                    .map(stage => ({
                      value: stage,
                      label: DEAL_STAGE_LABELS[stage],
                      tone: DEAL_STAGE_TONES[stage],
                    }));
                  const blockerCount = deal.openBlockerCount ?? 0;

                  return (
                    <TableRow
                      key={deal.id}
                      onClick={() => setDrawerDealId(deal.id)}
                      className="sw-crm-clickable-row"
                    >
                      {/* ① 商机与客户 */}
                      <TableCell>
                        <div className="sw-crm-deal-title-cell">
                          {canMark && (
                            <span onClick={e => e.stopPropagation()}>
                              <Checkbox
                                aria-label={`选择商机 ${deal.name}`}
                                checked={checkedIds.includes(deal.id)}
                                onCheckedChange={checked =>
                                  setCheckedIds(prev =>
                                    checked === true
                                      ? [...new Set([...prev, deal.id])]
                                      : prev.filter(id => id !== deal.id),
                                  )
                                }
                              />
                            </span>
                          )}
                          <button
                            type="button"
                            className="sw-crm-star-btn"
                            aria-label={deal.starred ? `取消收藏 ${deal.name}` : `收藏 ${deal.name}`}
                            aria-pressed={Boolean(deal.starred)}
                            disabled={readOnly}
                            onClick={event => {
                              event.stopPropagation();
                              void handleToggleStar(deal);
                            }}
                          >
                            <Star
                              size={14}
                              fill={deal.starred ? 'currentColor' : 'none'}
                              aria-hidden
                            />
                          </button>
                          <div className="sw-crm-cell-stack">
                            <div className="sw-crm-inline-row sw-crm-cell-primary">
                              <button
                                type="button"
                                className="sw-crm-name-link"
                                onClick={event => {
                                  event.stopPropagation();
                                  setFullDetailDealId(deal.id);
                                }}
                              >
                                {deal.name}
                              </button>
                              {deal.isKeyDeal && <StatusPill tone="warn">重点</StatusPill>}
                            </div>
                            <span className="sw-crm-cell-sub">
                              {formatDealAccountLabel(deal)} · {formatDealOwnerLabel(deal)}
                            </span>
                          </div>
                        </div>
                      </TableCell>

                      {/* ② AI 分（64px 宽可排序，悬停/点击弹出可解释因子） */}
                      {visibleColumns.includes('aiScore') && (
                        <TableCell
                          className="sw-crm-deal-ai-col"
                          onClick={event => event.stopPropagation()}
                        >
                          <WorkbenchHoverCard
                            trigger={
                              <button
                                type="button"
                                className="sw-crm-ai-score-trigger sw-crm-num"
                                aria-label={`${deal.name} AI 分 ${deal.aiScore}`}
                              >
                                {deal.aiScore}
                              </button>
                            }
                          >
                            <div className="sw-crm-stack">
                              <strong className="sw-crm-num">
                                AI 赢单评估：{deal.aiScore} 分（只读系统计算）
                              </strong>
                              <ul className="sw-crm-factor-list">
                                {deal.aiScoreFactors.map(factor => (
                                  <li key={factor.key} className="sw-crm-factor-item">
                                    <span>
                                      {factor.label}：{factor.reason}
                                    </span>
                                    <strong className="sw-crm-num sw-crm-factor-score">
                                      {factor.points}/{factor.weight}
                                    </strong>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          </WorkbenchHoverCard>
                        </TableCell>
                      )}

                      {/* ③ 行动与卡点 */}
                      {visibleColumns.includes('action') && (
                        <TableCell>
                          <div className="sw-crm-cell-stack">
                            <div className="sw-crm-inline-row">
                              {deal.nextAction ? (
                                <CellText className="sw-crm-cell-primary">{deal.nextAction}</CellText>
                              ) : (
                                <span className="sw-crm-cell-sub">待补充下一步</span>
                              )}
                              {blockerCount > 0 && (
                                <StatusPill tone="danger">卡点 {blockerCount}</StatusPill>
                              )}
                            </div>
                            {deal.nextActionDueAt && (
                              <span className="sw-crm-cell-sub sw-crm-num">
                                {formatShortDue(deal.nextActionDueAt)}
                              </span>
                            )}
                          </div>
                        </TableCell>
                      )}

                      {/* ④ 阶段与结单 */}
                      {visibleColumns.includes('stage') && (
                        <TableCell onClick={event => event.stopPropagation()}>
                          <div className="sw-crm-cell-stack">
                            <div className="sw-crm-inline-row">
                              {closed ? (
                                <>
                                  <StatusPill tone={DEAL_STAGE_TONES[deal.stage]}>
                                    {DEAL_STAGE_LABELS[deal.stage]}
                                  </StatusPill>
                                  {canReopen && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => setReopenTarget(deal)}
                                    >
                                      特批重启
                                    </Button>
                                  )}
                                </>
                              ) : (
                                <InlineStatusSelect<DealStage>
                                  label={`切换 ${deal.name} 阶段`}
                                  value={deal.stage}
                                  options={stageOptions}
                                  readOnly={!canStage}
                                  onValueChange={nextStage => void handleStageChange(deal, nextStage)}
                                />
                              )}
                            </div>
                            <span className="sw-crm-cell-sub sw-crm-nowrap sw-crm-num">
                              {deal.expectedEndDate && formatExpectedMonth(deal.expectedEndDate) !== '未定'
                                ? `预计 ${formatExpectedMonth(deal.expectedEndDate)} · 停 ${deal.health?.stageWorkdays ?? 0} 天`
                                : `停 ${deal.health?.stageWorkdays ?? 0} 天`}
                            </span>
                          </div>
                        </TableCell>
                      )}

                      {/* ⑤ 预估金额 */}
                      {visibleColumns.includes('amount') && (
                        <TableCell>
                          <div className="sw-crm-cell-stack sw-crm-num">
                            <strong className="sw-crm-cell-primary">{formatDealMoney(deal.amount)}</strong>
                            <span className="sw-crm-cell-sub">
                              加权 {formatDealMoney(deal.weightedAmount)}
                            </span>
                          </div>
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        />
      )}

      {displayMode === 'board' &&
        (boardLoading && boardStages.length === 0 ? (
          <WorkbenchLoading message="正在加载加权分阶段看板…" />
        ) : boardError ? (
          <WorkbenchError
            message={boardError}
            retryLabel="重试"
            onRetry={() => setRefreshTick(t => t + 1)}
          />
        ) : (
          <DealBoardView
            stages={boardStages}
            selectedDealId={drawerDealId}
            canStage={canStage}
            readOnly={readOnly}
            onSelectDeal={deal => setDrawerDealId(deal.id)}
            onMoveDeal={(deal, toStage) => void handleStageChange(deal, toStage)}
            onOpenForecast={() => setForecastOpen(true)}
          />
        ))}

      {displayMode === 'industrial' &&
        (listLoading && items.length === 0 ? (
          <WorkbenchLoading message="正在加载工业六步推进视图…" />
        ) : listError ? (
          <WorkbenchError
            message={listError}
            retryLabel="重试"
            onRetry={() => setRefreshTick(t => t + 1)}
          />
        ) : (
          <DealIndustrialView
            deals={displayedItems}
            settings={metadata.settings}
            blockerCountByDeal={{}}
            canWrite={canWrite}
            readOnly={readOnly}
            onSelectDeal={deal => setDrawerDealId(deal.id)}
            onDealUpdated={updated => {
              patchDealInState(updated);
              setPageNotice(`已更新「${updated.name}」工业六步节点`);
            }}
          />
        ))}

      {displayMode === 'table' && total > displayedItems.length && (
        <span className="sw-crm-cell-sub sw-crm-num">
          已展示 {displayedItems.length} / {total} 笔商机
        </span>
      )}

      {/* 720px 右半屏详情抽屉 */}
      <DealDetailDrawer
        open={Boolean(drawerDealId)}
        dealId={drawerDealId}
        summaryDeal={summaryDrawerDeal}
        metadata={metadata}
        readOnly={readOnly}
        position={
          drawerIndex >= 0
            ? { current: drawerIndex + 1, total: allLoadedDeals.length }
            : undefined
        }
        onPrev={
          drawerIndex > 0
            ? () => setDrawerDealId(allLoadedDeals[drawerIndex - 1].id)
            : undefined
        }
        onNext={
          drawerIndex >= 0 && drawerIndex < allLoadedDeals.length - 1
            ? () => setDrawerDealId(allLoadedDeals[drawerIndex + 1].id)
            : undefined
        }
        onOpenFullDetail={id => {
          setDrawerDealId(null);
          setFullDetailDealId(id);
        }}
        onRequestStageChange={(deal, toStage) => void handleStageChange(deal, toStage)}
        onRequestReopen={deal => setReopenTarget(deal)}
        onClose={() => setDrawerDealId(null)}
        onDealMutated={patched => {
          if (patched) patchDealInState(patched);
          setRefreshTick(t => t + 1);
        }}
      />

      {/* 加权预测与漏斗下钻抽屉（按需加载） */}
      <DealForecastDrawer
        open={forecastOpen}
        query={{
          view,
          stage: filters.stage,
          controlLevel: filters.controlLevel,
          priorityGrade: filters.priorityGrade,
          productLine: filters.productLine,
          keyDeal: filters.keyDeal ? true : undefined,
          starred: filters.starred ? true : undefined,
          health: filters.stagnant ? 'stagnant' : undefined,
          keyword: filters.keyword.trim() || undefined,
          reachedStage: filters.reachedStage,
          period: filters.period,
        }}
        onClose={() => setForecastOpen(false)}
        onDrilldown={handleForecastDrilldown}
      />

      {/* 新建商机弹窗 */}
      <DealCreateModal
        open={createOpen}
        metadata={metadata}
        onClose={() => setCreateOpen(false)}
        onCreated={created => {
          setItems(prev => [created, ...prev]);
          setTotal(t => t + 1);
          setPageNotice(`已创建商机「${created.name}」`);
          setRefreshTick(t => t + 1);
        }}
      />

      {/* 赢/输单结单弹窗 */}
      <DealCloseModal
        open={Boolean(closeModalState)}
        deal={closeModalState?.deal ?? null}
        targetStage={closeModalState?.targetStage ?? null}
        settings={metadata.settings}
        onClose={() => setCloseModalState(null)}
        onSuccess={updated => {
          patchDealInState(updated);
          setPageNotice(
            `已结单「${updated.name}」（${DEAL_STAGE_LABELS[updated.stage]}）`,
          );
          setRefreshTick(t => t + 1);
        }}
        onVersionConflict={msg => {
          setPageError(msg);
          setRefreshTick(t => t + 1);
        }}
      />

      {/* 特批重启弹窗 */}
      <DealReopenModal
        open={Boolean(reopenTarget)}
        deal={reopenTarget}
        onClose={() => setReopenTarget(null)}
        onSuccess={updated => {
          patchDealInState(updated);
          setPageNotice(
            `已特批重启「${updated.name}」至「${DEAL_STAGE_LABELS[updated.stage]}」`,
          );
          setRefreshTick(t => t + 1);
        }}
      />
    </WorkbenchPage>
  );
}

// The customer cockpit shares its building blocks with the deal pages and travels in the same chunk.
export { AccountFullDetailPanel } from './components/AccountFullDetailPanel';

export { PoolPage } from './PoolPage';
export { ReturnToPoolDialog } from './components/ReturnToPoolDialog';
export { TodayFocusPage } from './modules/today-focus/TodayFocusPage';

export default DealsPage;
