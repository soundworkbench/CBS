import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BulkActionBar,
  FilterBar,
  InlineStatusSelect,
  RecordCollectionView,
  SavedViewsBar,
  StageKanbanBoard,
  type SavedView,
  type StageKanbanColumn,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  Button,
  CellCode,
  CellEmpty,
  CellText,
  Checkbox,
  ConfirmDangerDialog,
  Input,
  PageHeader,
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
  WorkbenchLoading,
  WorkbenchPage,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import { LEAD_STAGES, type LeadGrade, type LeadStatus } from '../shared/lead-domain';
import {
  advanceLeadStage,
  CrmApiError,
  fetchAccess,
  fetchLeadAnalytics,
  fetchLeadList,
  fetchLeadMetadata,
  fetchStageBoard,
  isAuthError,
  isPreviewSession,
  makeEventKey,
  scoreLeadAction,
  type CrmAccess,
  type LeadAnalyticsResponse,
  type LeadMetadata,
  type LeadRecord,
  type LeadView,
  type StageBoardColumnData,
} from './api';
import { InlineLeadCreateBar } from './components/InlineLeadCreateBar';
import { LeadDetailDrawer } from './components/LeadDetailDrawer';
import { LeadInsightsPanel, type DrilldownFilters } from './components/LeadInsightsPanel';
import {
  canAdvanceLead,
  formatShortDate,
  INTENT_LABELS,
  resolveScopeLabel,
  STAGE_LABELS,
  STAGE_TONES,
} from './lead-helpers';

interface FilterSnapshot {
  status?: LeadStatus;
  grade?: LeadGrade;
  source?: string;
  productLine?: string;
  keyword: string;
  overdue: boolean;
}

const EMPTY_FILTERS: FilterSnapshot = {
  keyword: '',
  overdue: false,
};

const SAVED_PRESETS: readonly [SavedView<FilterSnapshot>, ...SavedView<FilterSnapshot>[]] = [
  { id: 'all', label: '全部线索', value: EMPTY_FILTERS, isDefault: true, locked: true },
  { id: 'pending_triage', label: '待分拣', value: { ...EMPTY_FILTERS, status: 'pending_triage' }, locked: true },
  { id: 'following', label: '跟进中', value: { ...EMPTY_FILTERS, status: 'following' }, locked: true },
  { id: 'overdue', label: '超 48 工作小时', value: { ...EMPTY_FILTERS, overdue: true }, locked: true },
];

type BulkActionKind = 'advance_following' | 'close' | 'rescore';

export interface LeadsPageProps {
  onOpenBlueprint(): void;
}

export function LeadsPage({ onOpenBlueprint }: LeadsPageProps) {
  const [metadata, setMetadata] = useState<LeadMetadata | null>(null);
  const [access, setAccess] = useState<CrmAccess | null>(null);
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [bootTick, setBootTick] = useState(0);

  const [view, setView] = useState<LeadView>('personal');
  const [displayMode, setDisplayMode] = useState<'list' | 'grid'>('list');
  const [insightsOpen, setInsightsOpen] = useState(false);

  const [filters, setFilters] = useState<FilterSnapshot>(EMPTY_FILTERS);
  const [activeSavedViewId, setActiveSavedViewId] = useState<string>('all');

  // List state
  const [items, setItems] = useState<LeadRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [emptyReason, setEmptyReason] = useState<'NO_DATA' | 'NO_MATCH' | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  // Kanban board state
  const [boardStages, setBoardStages] = useState<StageBoardColumnData[]>([]);
  const [boardLoading, setBoardLoading] = useState(false);
  const [boardError, setBoardError] = useState<string | null>(null);

  // Analytics state
  const [analytics, setAnalytics] = useState<LeadAnalyticsResponse | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);

  // Refresh trigger
  const [refreshTick, setRefreshTick] = useState(0);

  // Selection & drawer state
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<string[]>([]);

  // Feedback banner for stage moves / bulk actions
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageNotice, setPageNotice] = useState<string | null>(null);

  // Single-record close confirmation dialog (when closing via inline select or kanban)
  const [pendingClose, setPendingClose] = useState<{ lead: LeadRecord; source: 'list' | 'board' } | null>(null);
  const [closeReason, setCloseReason] = useState('');
  const [closeBusy, setCloseBusy] = useState(false);

  // Bulk confirmation dialog
  const [pendingBulk, setPendingBulk] = useState<BulkActionKind | null>(null);
  const [bulkReason, setBulkReason] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);

  const listSeqRef = useRef(0);
  const boardSeqRef = useRef(0);
  const analyticsSeqRef = useRef(0);

  const handleAuthFailure = useCallback((error: CrmApiError) => {
    setAuthError(error.message);
    setMetadata(null);
    setAccess(null);
    setItems([]);
    setBoardStages([]);
    setAnalytics(null);
    setSelectedLeadId(null);
    setCheckedIds([]);
  }, []);

  // Boot: fetch authorized metadata and access
  useEffect(() => {
    const controller = new AbortController();
    setBootLoading(true);
    setBootError(null);
    setAuthError(null);

    Promise.all([
      fetchLeadMetadata(controller.signal),
      fetchAccess(controller.signal).catch(error => {
        if (isAuthError(error)) throw error;
        return null;
      }),
    ])
      .then(([meta, acc]) => {
        if (controller.signal.aborted) return;
        setMetadata(meta);
        setAccess(acc);
        setView(meta.views.includes('personal') ? 'personal' : (meta.views[0] ?? 'personal'));
        setBootLoading(false);
      })
      .catch(error => {
        if (controller.signal.aborted) return;
        if (isAuthError(error)) {
          handleAuthFailure(error);
        } else {
          setBootError(error instanceof CrmApiError ? error.message : '加载工作台元数据失败');
        }
        setBootLoading(false);
      });

    return () => controller.abort();
  }, [bootTick, handleAuthFailure]);

  // Fetch list data when in list mode (or after mutations)
  useEffect(() => {
    if (!metadata || authError || displayMode !== 'list') return;
    const seq = ++listSeqRef.current;
    const controller = new AbortController();
    setListLoading(true);
    setListError(null);

    fetchLeadList(
      {
        view,
        status: filters.status,
        grade: filters.grade,
        source: filters.source,
        keyword: filters.keyword.trim() || undefined,
        overdue: filters.overdue || undefined,
        page: 1,
        pageSize: 50,
      },
      controller.signal,
    )
      .then(result => {
        if (seq !== listSeqRef.current || controller.signal.aborted) return;
        setItems(result.items);
        setTotal(result.total);
        setEmptyReason(result.emptyReason);
        setListLoading(false);
      })
      .catch(error => {
        if (seq !== listSeqRef.current || controller.signal.aborted) return;
        if (isAuthError(error)) {
          handleAuthFailure(error);
          return;
        }
        setListError(error instanceof CrmApiError ? error.message : '加载线索列表失败');
        setListLoading(false);
      });

    return () => controller.abort();
  }, [metadata, authError, displayMode, view, filters, refreshTick, handleAuthFailure]);

  // Fetch stage board data when in kanban mode
  useEffect(() => {
    if (!metadata || authError || displayMode !== 'grid') return;
    const seq = ++boardSeqRef.current;
    const controller = new AbortController();
    setBoardLoading(true);
    setBoardError(null);

    fetchStageBoard(
      {
        view,
        status: filters.status,
        grade: filters.grade,
        source: filters.source,
        keyword: filters.keyword.trim() || undefined,
        overdue: filters.overdue || undefined,
      },
      controller.signal,
    )
      .then(result => {
        if (seq !== boardSeqRef.current || controller.signal.aborted) return;
        setBoardStages(result.stages);
        setBoardLoading(false);
      })
      .catch(error => {
        if (seq !== boardSeqRef.current || controller.signal.aborted) return;
        if (isAuthError(error)) {
          handleAuthFailure(error);
          return;
        }
        setBoardError(error instanceof CrmApiError ? error.message : '加载阶段看板失败');
        setBoardLoading(false);
      });

    return () => controller.abort();
  }, [metadata, authError, displayMode, view, filters, refreshTick, handleAuthFailure]);

  // Fetch analytics when insights panel is open
  useEffect(() => {
    if (!metadata || authError || !insightsOpen) return;
    const seq = ++analyticsSeqRef.current;
    const controller = new AbortController();
    setAnalyticsLoading(true);
    setAnalyticsError(null);

    fetchLeadAnalytics(
      {
        view,
        status: filters.status,
        grade: filters.grade,
        source: filters.source,
        keyword: filters.keyword.trim() || undefined,
        overdue: filters.overdue || undefined,
      },
      controller.signal,
    )
      .then(result => {
        if (seq !== analyticsSeqRef.current || controller.signal.aborted) return;
        setAnalytics(result);
        setAnalyticsLoading(false);
      })
      .catch(error => {
        if (seq !== analyticsSeqRef.current || controller.signal.aborted) return;
        if (isAuthError(error)) {
          handleAuthFailure(error);
          return;
        }
        setAnalyticsError(error instanceof CrmApiError ? error.message : '加载洞察统计失败');
        setAnalyticsLoading(false);
      });

    return () => controller.abort();
  }, [metadata, authError, insightsOpen, view, filters, refreshTick, handleAuthFailure]);

  // Missing metadata fields degrade to empty values, which keeps the page read-only.
  const roles = metadata?.roles ?? [];
  const transitions: Partial<LeadMetadata['transitions']> = metadata?.transitions ?? {};
  const readOnly = Boolean(
    isPreviewSession() ||
    !access ||
    access.readOnly ||
    roles.every(role => role === 'crm_viewer'),
  );
  const authorizedProductLines = metadata?.productLines ?? [];
  const writeDisabled = readOnly || authorizedProductLines.length === 0;
  const canUseManagementView = Boolean(metadata?.views?.includes('management'));

  const visibleListItems = useMemo(() => {
    if (!filters.productLine) return items;
    return items.filter(item => item.productLine === filters.productLine);
  }, [items, filters.productLine]);

  const visibleBoardStages = useMemo(() => {
    if (!filters.productLine) return boardStages;
    return boardStages.map(stage => {
      const filtered = stage.items.filter(item => item.productLine === filters.productLine);
      return { ...stage, count: filtered.length, items: filtered };
    });
  }, [boardStages, filters.productLine]);

  const allBoardItems = useMemo(
    () => visibleBoardStages.flatMap(stage => stage.items),
    [visibleBoardStages],
  );

  const activeCollectionItems = displayMode === 'grid' ? allBoardItems : visibleListItems;

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (filters.keyword.trim()) count += 1;
    if (filters.status) count += 1;
    if (filters.grade) count += 1;
    if (filters.source) count += 1;
    if (filters.productLine) count += 1;
    if (filters.overdue) count += 1;
    return count;
  }, [filters]);

  const effectiveEmptyReason: 'NO_DATA' | 'NO_MATCH' =
    emptyReason === 'NO_MATCH' || activeFilterCount > 0 ? 'NO_MATCH' : 'NO_DATA';

  function handleResetFilters() {
    setFilters(EMPTY_FILTERS);
    setActiveSavedViewId('all');
    setPageError(null);
  }

  function handleDrilldown(patch: DrilldownFilters) {
    setFilters(prev => ({ ...prev, ...patch }));
    setActiveSavedViewId('all');
  }

  function handleViewChange(nextView: LeadView) {
    setView(nextView);
    setCheckedIds([]);
    setSelectedLeadId(null);
    if (nextView === 'personal') {
      setInsightsOpen(false);
    }
  }

  function applyUpdatedLead(updated: LeadRecord) {
    setItems(prev => prev.map(item => (item.id === updated.id ? updated : item)));
    setBoardStages(prev =>
      prev.map(stage => {
        const without = stage.items.filter(item => item.id !== updated.id);
        if (stage.status === updated.status) {
          return { ...stage, items: [updated, ...without], count: without.length + 1 };
        }
        return { ...stage, items: without, count: without.length };
      }),
    );
    setRefreshTick(n => n + 1);
  }

  async function executeStageAdvance(
    lead: LeadRecord,
    toStatus: LeadStatus,
    source: 'list' | 'board',
    reason?: string,
  ) {
    if (writeDisabled) return;
    setPageError(null);
    setPageNotice(null);

    if (!lead.nextFollowAt && toStatus !== 'closed') {
      setPageNotice('提示：该线索尚未填写下次跟进计划，建议在详情抽屉补充跟进时间。');
    }

    const prevBoardSnapshot = boardStages;
    if (source === 'board') {
      // Optimistically move the card to the target column.
      setBoardStages(prev =>
        prev.map(stage => {
          if (stage.status === lead.status) {
            const nextItems = stage.items.filter(item => item.id !== lead.id);
            return { ...stage, items: nextItems, count: Math.max(0, stage.count - 1) };
          }
          if (stage.status === toStatus) {
            const movedLead: LeadRecord = { ...lead, status: toStatus };
            return { ...stage, items: [movedLead, ...stage.items], count: stage.count + 1 };
          }
          return stage;
        }),
      );
    }

    try {
      const result = await advanceLeadStage({
        leadId: lead.id,
        eventKey: makeEventKey('stage'),
        version: lead.version,
        toStatus,
        ...(reason ? { reason } : {}),
      });
      applyUpdatedLead(result.lead);
    } catch (error) {
      // Roll back optimistic move immediately on 409 conflict or any failure.
      if (source === 'board') {
        setBoardStages(prevBoardSnapshot);
      }
      if (isAuthError(error)) {
        handleAuthFailure(error);
        return;
      }
      setPageError(error instanceof CrmApiError ? error.message : '阶段推进失败，已自动回滚');
    }
  }

  function handleStageSelect(lead: LeadRecord, toStatus: LeadStatus, source: 'list' | 'board') {
    if (toStatus === lead.status || writeDisabled) return;
    if (toStatus === 'closed') {
      setCloseReason('');
      setPendingClose({ lead, source });
      return;
    }
    void executeStageAdvance(lead, toStatus, source);
  }

  async function handleConfirmCloseLead() {
    if (!pendingClose) return;
    if (!closeReason.trim()) {
      setPageError('关闭线索时必须填写关闭原因');
      return;
    }
    const { lead, source } = pendingClose;
    setCloseBusy(true);
    try {
      await executeStageAdvance(lead, 'closed', source, closeReason.trim());
      setPendingClose(null);
      setCloseReason('');
    } finally {
      setCloseBusy(false);
    }
  }

  function toggleRowCheck(id: string, checked: boolean) {
    setCheckedIds(prev => (checked ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter(item => item !== id)));
  }

  function toggleAllVisible(checked: boolean) {
    if (!checked) {
      setCheckedIds([]);
      return;
    }
    setCheckedIds(visibleListItems.map(item => item.id));
  }

  async function handleConfirmBulk() {
    if (!pendingBulk || !checkedIds.length) return;
    if (pendingBulk === 'close' && !bulkReason.trim()) {
      setPageError('批量关闭线索时必须填写关闭原因');
      return;
    }

    const targets = visibleListItems.filter(item => checkedIds.includes(item.id));
    setBulkBusy(true);
    setPageError(null);
    setPageNotice(null);

    let succeeded = 0;
    let failed = 0;
    let lastError = '';

    for (const lead of targets) {
      try {
        if (pendingBulk === 'rescore') {
          await scoreLeadAction({ leadId: lead.id, eventKey: makeEventKey('bscore') });
        } else if (pendingBulk === 'advance_following') {
          await advanceLeadStage({
            leadId: lead.id,
            eventKey: makeEventKey('bstage'),
            version: lead.version,
            toStatus: 'following',
          });
        } else if (pendingBulk === 'close') {
          await advanceLeadStage({
            leadId: lead.id,
            eventKey: makeEventKey('bclose'),
            version: lead.version,
            toStatus: 'closed',
            reason: bulkReason.trim(),
          });
        }
        succeeded += 1;
      } catch (error) {
        failed += 1;
        lastError = error instanceof CrmApiError ? error.message : '部分操作失败';
      }
    }

    setBulkBusy(false);
    setPendingBulk(null);
    setBulkReason('');
    setCheckedIds([]);
    setRefreshTick(n => n + 1);

    if (failed > 0) {
      setPageError(`批量执行完成：成功 ${succeeded} 项，失败 ${failed} 项（${lastError}）。`);
    } else {
      setPageNotice(`批量操作已完成，共处理 ${succeeded} 条线索。`);
    }
  }

  // Detail drawer navigation
  const selectedIndex = selectedLeadId
    ? activeCollectionItems.findIndex(item => item.id === selectedLeadId)
    : -1;
  const selectedSummaryLead = selectedIndex >= 0 ? activeCollectionItems[selectedIndex] : null;
  const handlePrevLead = selectedIndex > 0
    ? () => setSelectedLeadId(activeCollectionItems[selectedIndex - 1].id)
    : undefined;
  const handleNextLead = selectedIndex >= 0 && selectedIndex < activeCollectionItems.length - 1
    ? () => setSelectedLeadId(activeCollectionItems[selectedIndex + 1].id)
    : undefined;

  const statusFilterOptions = metadata
    ? [
        { value: '', label: '全部状态' },
        ...(metadata.stages ?? []).map(stage => ({ value: stage.status, label: stage.label })),
      ]
    : [];

  const gradeFilterOptions = metadata
    ? [
        { value: '', label: '全部评级' },
        ...(metadata.grades ?? []).map(grade => ({ value: grade, label: `${grade} 级` })),
      ]
    : [];

  const productLineFilterOptions = metadata
    ? [
        { value: '', label: '全部授权产线' },
        ...authorizedProductLines.map(line => ({ value: line, label: resolveScopeLabel(line) })),
      ]
    : [];

  const kanbanColumns: StageKanbanColumn[] = metadata
    ? (visibleBoardStages.length
        ? visibleBoardStages
        : LEAD_STAGES.map(s => ({
            status: s.status,
            label: s.label,
            count: 0,
            transitions: transitions[s.status] ?? [],
            items: [],
          }))
      ).map(stage => ({
        id: stage.status,
        title: stage.label,
        tone: STAGE_TONES[stage.status],
        count: stage.count,
      }))
    : [];

  const allVisibleChecked = visibleListItems.length > 0 && visibleListItems.every(item => checkedIds.includes(item.id));
  const ready = !authError && !bootLoading && !bootError && Boolean(metadata);

  return (
    <WorkbenchPage>
      <PageHeader
        title="线索"
        description="从线索采集、查重到分派和转化。"
        actions={
          <div className="sw-crm-create-modes">
            {ready && canUseManagementView && (
              <WorkbenchTabs
                label="线索视角切换"
                value={view}
                onChange={handleViewChange}
                items={[
                  { key: 'personal', label: '销售视角' },
                  { key: 'management', label: '管理与市场视角' },
                ]}
              />
            )}
            {ready && canUseManagementView && (
              <Button
                variant="outline"
                size="sm"
                aria-expanded={insightsOpen}
                onClick={() => {
                  if (!insightsOpen && view !== 'management') {
                    setView('management');
                  }
                  setInsightsOpen(prev => !prev);
                }}
              >
                {insightsOpen ? '收起洞察' : '展开洞察'}
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={onOpenBlueprint}>
              系统蓝图
            </Button>
          </div>
        }
      />

      {authError ? (
        <WorkbenchForbidden message={authError} />
      ) : bootLoading ? (
        <WorkbenchLoading message="正在加载销售线索工作台…" />
      ) : bootError || !metadata ? (
        <WorkbenchError
          message={bootError ?? '无法获取销售线索配置'}
          retryLabel="重试"
          onRetry={() => setBootTick(n => n + 1)}
        />
      ) : (
        <>
          <div className="sw-crm-stack">
        <InlineLeadCreateBar
          metadata={metadata}
          readOnly={readOnly}
          onCreated={() => setRefreshTick(n => n + 1)}
        />

        {pageError && (
          <Alert variant="destructive" role="alert">
            {pageError}
          </Alert>
        )}

        {pageNotice && (
          <Alert role="status">
            {pageNotice}
          </Alert>
        )}

        <SavedViewsBar
          presets={SAVED_PRESETS}
          currentValue={filters}
          activeId={activeSavedViewId}
          readOnly={readOnly}
          onChange={saved => {
            setActiveSavedViewId(saved.id);
            setFilters(saved.value);
          }}
        />

        <div className="sw-crm-workspace" data-insights-open={insightsOpen ? 'true' : undefined}>
          <div className="sw-crm-stack">
            <RecordCollectionView
              items={activeCollectionItems}
              getItemId={item => item.id}
              viewMode={displayMode}
              onViewModeChange={mode => {
                setDisplayMode(mode);
                setCheckedIds([]);
              }}
              listLabel="列表视图"
              gridLabel="阶段看板"
              loading={displayMode === 'grid' ? boardLoading : listLoading}
              loadingMessage={displayMode === 'grid' ? '正在加载阶段看板…' : '正在加载线索列表…'}
              error={displayMode === 'grid' ? boardError : listError}
              onRetry={() => setRefreshTick(n => n + 1)}
              emptyTitle={effectiveEmptyReason === 'NO_MATCH' ? '当前筛选条件下暂无匹配线索' : '暂无线索'}
              emptyDescription={
                effectiveEmptyReason === 'NO_MATCH'
                  ? '请调整搜索词或筛选条件，或一键重置恢复全部线索。'
                  : '当前视图下尚无线索记录，可直接在上方行内表单录入第一条线索。'
              }
              emptyAction={
                effectiveEmptyReason === 'NO_MATCH' ? (
                  <Button variant="outline" size="sm" onClick={handleResetFilters}>
                    重置筛选
                  </Button>
                ) : undefined
              }
              filters={
                <FilterBar
                  search={filters.keyword}
                  onSearchChange={keyword => setFilters(prev => ({ ...prev, keyword }))}
                  searchLabel="搜索线索编号或公司名称"
                  placeholder="搜索线索编号或公司名称…"
                  activeCount={activeFilterCount}
                  onReset={handleResetFilters}
                  quickFilters={[
                    {
                      id: 'overdue',
                      label: '超 48 工作小时',
                      selected: filters.overdue,
                      onClick: () => setFilters(prev => ({ ...prev, overdue: !prev.overdue })),
                    },
                  ]}
                  filters={
                    <>
                      <Select
                        label="状态筛选"
                        value={filters.status ?? ''}
                        options={statusFilterOptions}
                        onValueChange={val =>
                          setFilters(prev => ({ ...prev, status: (val || undefined) as LeadStatus | undefined }))
                        }
                      />
                      <Select
                        label="评级筛选"
                        value={filters.grade ?? ''}
                        options={gradeFilterOptions}
                        onValueChange={val =>
                          setFilters(prev => ({ ...prev, grade: (val || undefined) as LeadGrade | undefined }))
                        }
                      />
                      <Select
                        label="产线筛选"
                        value={filters.productLine ?? ''}
                        options={productLineFilterOptions}
                        onValueChange={val =>
                          setFilters(prev => ({ ...prev, productLine: val || undefined }))
                        }
                      />
                    </>
                  }
                />
              }
              actions={
                <span className="sw-crm-cell-sub sw-crm-num">
                  共 {displayMode === 'grid' ? allBoardItems.length : total} 条
                </span>
              }
              renderList={rows => (
                <Table aria-label="销售线索列表">
                  <TableHeader>
                    <TableRow>
                      <TableHead>
                        <Checkbox
                          aria-label="全选本页线索"
                          checked={allVisibleChecked}
                          disabled={writeDisabled || rows.length === 0}
                          onCheckedChange={next => toggleAllVisible(next === true)}
                        />
                      </TableHead>
                      <TableHead>线索与公司</TableHead>
                      <TableHead>意向评分</TableHead>
                      <TableHead>下次动作</TableHead>
                      <TableHead>渠道来源</TableHead>
                      <TableHead>当前状态</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map(lead => {
                      const allowedTransitions = transitions[lead.status] ?? [];
                      const canChangeStage = !writeDisabled && canAdvanceLead(roles, lead.status) && allowedTransitions.length > 0;
                      const stageOptions = [
                        { value: lead.status, label: STAGE_LABELS[lead.status], tone: STAGE_TONES[lead.status] },
                        ...allowedTransitions.map(status => ({
                          value: status,
                          label: STAGE_LABELS[status],
                          tone: STAGE_TONES[status],
                        })),
                      ];

                      return (
                        <TableRow
                          key={lead.id}
                          data-record-id={lead.id}
                          onClick={() => setSelectedLeadId(lead.id)}
                        >
                          <TableCell onClick={e => e.stopPropagation()}>
                            <Checkbox
                              aria-label={`选择线索 ${lead.leadCode}`}
                              checked={checkedIds.includes(lead.id)}
                              disabled={writeDisabled}
                              onCheckedChange={next => toggleRowCheck(lead.id, next === true)}
                            />
                          </TableCell>
                          <TableCell>
                            <div className="sw-crm-cell-stack">
                              <CellCode>{lead.leadCode}</CellCode>
                              <CellText truncate>{lead.company}</CellText>
                              {(lead.contactName || lead.phone) && (
                                <span className="sw-crm-cell-sub sw-crm-num">
                                  {[lead.contactName, lead.phone].filter(Boolean).join(' · ')}
                                </span>
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="sw-crm-cell-stack">
                              <span className="sw-crm-num">
                                {lead.score} 分 · {lead.grade} 级
                              </span>
                              <span className="sw-crm-cell-sub">
                                {lead.intent ? INTENT_LABELS[lead.intent] : '意向待确认'}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="sw-crm-cell-stack">
                              {lead.nextFollowAt ? (
                                <span className="sw-crm-num">{formatShortDate(lead.nextFollowAt)}</span>
                              ) : (
                                <CellEmpty />
                              )}
                              {lead.overdue && <StatusPill tone="danger">超 48 工作小时</StatusPill>}
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="sw-crm-cell-stack">
                              <CellText truncate>{lead.source}</CellText>
                              <span className="sw-crm-cell-sub">
                                {resolveScopeLabel(lead.productLine)} · {resolveScopeLabel(lead.region)}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell onClick={e => e.stopPropagation()}>
                            {canChangeStage ? (
                              <InlineStatusSelect
                                label={`修改 ${lead.leadCode} 状态`}
                                value={lead.status}
                                options={stageOptions}
                                onValueChange={next => handleStageSelect(lead, next, 'list')}
                              />
                            ) : (
                              <StatusPill tone={STAGE_TONES[lead.status]}>
                                {STAGE_LABELS[lead.status]}
                              </StatusPill>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
              renderGrid={() => (
                <StageKanbanBoard
                  aria-label="线索阶段看板"
                  columns={kanbanColumns}
                  items={allBoardItems}
                  getItemId={item => item.id}
                  getColumnId={item => item.status}
                  selectedId={selectedLeadId}
                  onSelectItem={item => setSelectedLeadId(item.id)}
                  onMoveItem={
                    writeDisabled
                      ? undefined
                      : (item, targetColumnId) =>
                          handleStageSelect(item, targetColumnId as LeadStatus, 'board')
                  }
                  canMoveItem={(item, targetColumnId) =>
                    !writeDisabled &&
                    canAdvanceLead(roles, item.status) &&
                    (transitions[item.status]?.includes(targetColumnId as LeadStatus) ?? false)
                  }
                  getCardProps={item => ({
                    code: item.leadCode,
                    title: item.company,
                    subtitle: `${item.source} · ${resolveScopeLabel(item.productLine)}`,
                    metric: `${item.score} 分`,
                    metricLabel: `${item.grade} 级`,
                    alerts: item.overdue ? [{ label: '超 48 工作小时', tone: 'danger' }] : undefined,
                    nextActivity: item.nextFollowAt
                      ? { label: `下次跟进 ${formatShortDate(item.nextFollowAt)}` }
                      : { missing: true },
                    owner: `成员 #${item.ownerId}`,
                  })}
                />
              )}
            />

            <BulkActionBar
              selectedCount={checkedIds.length}
              onClear={() => setCheckedIds([])}
              drawerOpen={Boolean(selectedLeadId)}
              actions={
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={writeDisabled}
                    onClick={() => setPendingBulk('advance_following')}
                  >
                    批量推进至跟进中
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={writeDisabled}
                    onClick={() => setPendingBulk('rescore')}
                  >
                    批量重新评分
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={writeDisabled}
                    onClick={() => {
                      setBulkReason('');
                      setPendingBulk('close');
                    }}
                  >
                    批量关闭
                  </Button>
                </>
              }
            />
          </div>

          {insightsOpen && (
            <LeadInsightsPanel
              analytics={analytics}
              loading={analyticsLoading}
              error={analyticsError}
              activeFilters={{
                status: filters.status,
                grade: filters.grade,
                source: filters.source,
                overdue: filters.overdue,
              }}
              onRetry={() => setRefreshTick(n => n + 1)}
              onDrilldown={handleDrilldown}
              onResetDrilldown={handleResetFilters}
              onClose={() => setInsightsOpen(false)}
            />
          )}
        </div>
      </div>

      <LeadDetailDrawer
        open={Boolean(selectedLeadId)}
        leadId={selectedLeadId}
        summaryLead={selectedSummaryLead}
        metadata={metadata}
        readOnly={readOnly}
        position={selectedIndex >= 0 ? { current: selectedIndex + 1, total: activeCollectionItems.length } : undefined}
        onPrev={handlePrevLead}
        onNext={handleNextLead}
        onClose={() => setSelectedLeadId(null)}
        onMutated={applyUpdatedLead}
      />

      <ConfirmDangerDialog
        open={pendingClose !== null}
        onOpenChange={next => {
          if (!next) {
            setPendingClose(null);
            setCloseReason('');
          }
        }}
        title="确认关闭线索"
        description={
          <div className="sw-crm-field">
            <span className="sw-crm-field-label">请填写关闭原因（必填）</span>
            <Input
              aria-label="关闭原因"
              placeholder="如无采购预算、重复需求等"
              value={closeReason}
              onChange={e => setCloseReason(e.target.value)}
            />
          </div>
        }
        impactSummary={`即将关闭线索 ${pendingClose?.lead.leadCode ?? ''}（${pendingClose?.lead.company ?? ''}），关闭后不可再推进阶段。`}
        confirmLabel="确认关闭"
        loading={closeBusy}
        onConfirm={handleConfirmCloseLead}
      />

      <ConfirmDangerDialog
        open={pendingBulk !== null}
        onOpenChange={next => {
          if (!next) {
            setPendingBulk(null);
            setBulkReason('');
          }
        }}
        title={
          pendingBulk === 'close'
            ? '确认批量关闭线索'
            : pendingBulk === 'advance_following'
              ? '确认批量推进至跟进中'
              : '确认批量重新评分'
        }
        description={
          pendingBulk === 'close' ? (
            <div className="sw-crm-field">
              <span className="sw-crm-field-label">批量关闭原因（必填）</span>
              <Input
                aria-label="批量关闭原因"
                placeholder="输入统一关闭原因"
                value={bulkReason}
                onChange={e => setBulkReason(e.target.value)}
              />
            </div>
          ) : (
            '将按所选线索逐条调用后端接口并记录审计时间轴。'
          )
        }
        impactSummary={`本次批量操作将影响已选中的 ${checkedIds.length} 条线索。`}
        confirmLabel="确认执行"
        impactCount={checkedIds.length}
        loading={bulkBusy}
        onConfirm={handleConfirmBulk}
      />
        </>
      )}
    </WorkbenchPage>
  );
}
