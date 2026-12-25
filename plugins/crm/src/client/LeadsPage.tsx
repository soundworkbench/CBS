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
import { isDisposition, LEAD_GRADES, LEAD_STAGES, maskPhone, type LeadGrade, type LeadStatus } from '../shared/lead-domain';
import { isReadOnlyCrmRole } from '../shared/roles';
import {
  advanceLeadStage,
  CrmApiError,
  describeError,
  fetchAccess,
  fetchLeadAnalytics,
  fetchLeadList,
  fetchLeadMetadata,
  fetchStageBoard,
  isAuthError,
  isPreviewSession,
  makeEventKey,
  scoreLeadAction,
  softDeleteLeads,
  type CrmAccess,
  type LeadAnalyticsResponse,
  type LeadMetadata,
  type LeadRecord,
  type LeadView,
  type StageBoardColumnData,
} from './api';
import { InlineLeadCreateBar } from './components/InlineLeadCreateBar';
import { LeadDetailDrawer } from './components/LeadDetailDrawer';
import { LeadDispositionDialog, LeadDispositionMenu, type LeadDispositionKind } from './components/LeadDisposition';
import { LeadInsightsPanel, type DrilldownFilters } from './components/LeadInsightsPanel';
import {
  channelOptions,
  canAdvanceLead,
  DATE_RANGE_OPTIONS,
  dispositionsFor,
  formatOwnerLabel,
  formatProductLineLabel,
  formatShortDate,
  formatTwoLevelChannel,
  GRADE_TONES,
  INTENT_LABELS,
  matchesDateRange,
  resolveScopeLabel,
  STAGE_LABELS,
  STAGE_TONES,
  type DateRangePreset,
} from './lead-helpers';

type GradeFilterValue = LeadGrade | 'SA';

interface FilterSnapshot {
  status?: LeadStatus;
  grade?: GradeFilterValue;
  source?: string;
  productLine?: string;
  keyword: string;
  overdue: boolean;
  pendingFirstCall: boolean;
  dateRange: DateRangePreset;
  dateFrom: string;
  dateTo: string;
}

const EMPTY_FILTERS: FilterSnapshot = {
  keyword: '',
  overdue: false,
  pendingFirstCall: false,
  dateRange: '',
  dateFrom: '',
  dateTo: '',
};

const PENDING_FIRST_CALL_STATUSES: readonly LeadStatus[] = ['pending_triage', 'pending_dispatch', 'assigned'];

const SAVED_PRESETS: readonly [SavedView<FilterSnapshot>, ...SavedView<FilterSnapshot>[]] = [
  { id: 'all', label: '全部线索', value: EMPTY_FILTERS, isDefault: true, locked: true },
  { id: 'high_intent', label: 'S·A 高意向', value: { ...EMPTY_FILTERS, grade: 'SA' }, locked: true },
  { id: 'pending_first_call', label: '待首通', value: { ...EMPTY_FILTERS, pendingFirstCall: true }, locked: true },
  { id: 'my_leads', label: '我的线索', value: EMPTY_FILTERS, locked: true },
];

const VALID_DATE_RANGES = new Set<string>(['', 'today', '7d', '30d', 'quarter', 'custom']);
const VALID_STATUSES = new Set<string>(LEAD_STAGES.map(s => s.status));
const VALID_GRADES = new Set<string>([...LEAD_GRADES, 'SA']);

function readInitialQueryState(): {
  filters: FilterSnapshot;
  savedViewId: string;
  view?: LeadView;
  leadId?: string;
} {
  try {
    if (typeof window === 'undefined' || !window.location?.search) {
      return { filters: EMPTY_FILTERS, savedViewId: 'all' };
    }
    const sp = new URLSearchParams(window.location.search);
    const statusRaw = sp.get('status') ?? '';
    const gradeRaw = sp.get('grade') ?? '';
    const dateRangeRaw = sp.get('dateRange') ?? '';
    const viewRaw = sp.get('view') ?? '';
    const filters: FilterSnapshot = {
      status: VALID_STATUSES.has(statusRaw) ? (statusRaw as LeadStatus) : undefined,
      grade: VALID_GRADES.has(gradeRaw) ? (gradeRaw as GradeFilterValue) : undefined,
      source: sp.get('source') || undefined,
      productLine: sp.get('productLine') || undefined,
      keyword: sp.get('keyword') ?? '',
      overdue: sp.get('overdue') === 'true',
      pendingFirstCall: sp.get('pendingFirstCall') === 'true',
      dateRange: VALID_DATE_RANGES.has(dateRangeRaw) ? (dateRangeRaw as DateRangePreset) : '',
      dateFrom: sp.get('dateFrom') ?? '',
      dateTo: sp.get('dateTo') ?? '',
    };
    const savedViewId = sp.get('savedView') || 'all';
    const view = viewRaw === 'personal' || viewRaw === 'management' ? viewRaw : undefined;
    const leadIdRaw = sp.get('leadId') ?? '';
    const leadId = /^[1-9]\d{0,18}$/.test(leadIdRaw) ? leadIdRaw : undefined;
    return { filters, savedViewId, view, leadId };
  } catch {
    return { filters: EMPTY_FILTERS, savedViewId: 'all' };
  }
}

function writeQueryState(filters: FilterSnapshot, savedViewId: string, view: LeadView, leadId: string | null) {
  try {
    if (typeof window === 'undefined' || !window.history?.replaceState || !window.location) return;
    const current = new URLSearchParams(window.location.search);
    const managedKeys = [
      'status',
      'grade',
      'source',
      'productLine',
      'keyword',
      'overdue',
      'pendingFirstCall',
      'dateRange',
      'dateFrom',
      'dateTo',
      'savedView',
      'view',
      'leadId',
    ];
    for (const key of managedKeys) current.delete(key);

    if (filters.status) current.set('status', filters.status);
    if (filters.grade) current.set('grade', filters.grade);
    if (filters.source) current.set('source', filters.source);
    if (filters.productLine) current.set('productLine', filters.productLine);
    if (filters.keyword.trim()) current.set('keyword', filters.keyword.trim());
    if (filters.overdue) current.set('overdue', 'true');
    if (filters.pendingFirstCall) current.set('pendingFirstCall', 'true');
    if (filters.dateRange) current.set('dateRange', filters.dateRange);
    if (filters.dateRange === 'custom' && filters.dateFrom) current.set('dateFrom', filters.dateFrom);
    if (filters.dateRange === 'custom' && filters.dateTo) current.set('dateTo', filters.dateTo);
    if (savedViewId && savedViewId !== 'all') current.set('savedView', savedViewId);
    if (view !== 'personal') current.set('view', view);
    if (leadId) current.set('leadId', leadId);

    const qs = current.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash || ''}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash || ''}`;
    if (nextUrl !== currentUrl) {
      window.history.replaceState(window.history.state, '', nextUrl);
    }
  } catch {
    // Ignore history write errors in restricted environments.
  }
}

type BulkActionKind = 'advance_following' | 'close' | 'rescore';

export interface LeadsPageProps {
  onOpenBlueprint(): void;
  onOpenAccount?(path: string): void;
}

export function LeadsPage({ onOpenBlueprint, onOpenAccount }: LeadsPageProps) {
  const initialQuery = useMemo(() => readInitialQueryState(), []);

  const [metadata, setMetadata] = useState<LeadMetadata | null>(null);
  const [access, setAccess] = useState<CrmAccess | null>(null);
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [bootTick, setBootTick] = useState(0);

  const [view, setView] = useState<LeadView>(initialQuery.view ?? 'personal');
  const [displayMode, setDisplayMode] = useState<'list' | 'grid'>('list');
  const [insightsOpen, setInsightsOpen] = useState(false);
  // Default clean state: inline create bar is hidden until user clicks "+ 新建线索"
  const [createOpen, setCreateOpen] = useState(false);

  const [filters, setFilters] = useState<FilterSnapshot>(initialQuery.filters);
  const [activeSavedViewId, setActiveSavedViewId] = useState<string>(initialQuery.savedViewId);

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
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(initialQuery.leadId ?? null);
  const [checkedIds, setCheckedIds] = useState<string[]>([]);

  // Feedback banner for stage moves / bulk actions
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageNotice, setPageNotice] = useState<string | null>(null);

  // Single-record close confirmation dialog
  const [pendingClose, setPendingClose] = useState<{ lead: LeadRecord; source: 'list' | 'board' } | null>(null);
  const [closeReason, setCloseReason] = useState('');
  const [closeBusy, setCloseBusy] = useState(false);

  // Bulk confirmation dialog
  const [pendingBulk, setPendingBulk] = useState<BulkActionKind | null>(null);
  const [bulkReason, setBulkReason] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkDisposition, setBulkDisposition] = useState<LeadDispositionKind | null>(null);

  const listSeqRef = useRef(0);
  const boardSeqRef = useRef(0);
  const analyticsSeqRef = useRef(0);
  const didMountQuerySyncRef = useRef(false);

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

  // Sync filters and view to URL Query (preserves pathname & previewUserId)
  useEffect(() => {
    if (!didMountQuerySyncRef.current) {
      didMountQuerySyncRef.current = true;
      return;
    }
    writeQueryState(filters, activeSavedViewId, view, selectedLeadId);
  }, [filters, activeSavedViewId, view, selectedLeadId]);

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
        setView(prev => (meta.views.includes(prev) ? prev : (meta.views.includes('personal') ? 'personal' : (meta.views[0] ?? 'personal'))));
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

  const serverGradeParam: LeadGrade | undefined =
    filters.grade && filters.grade !== 'SA' ? filters.grade : undefined;

  // Fetch list data when in list mode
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
        grade: serverGradeParam,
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
  }, [metadata, authError, displayMode, view, filters.status, serverGradeParam, filters.source, filters.keyword, filters.overdue, refreshTick, handleAuthFailure]);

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
        grade: serverGradeParam,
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
  }, [metadata, authError, displayMode, view, filters.status, serverGradeParam, filters.source, filters.keyword, filters.overdue, refreshTick, handleAuthFailure]);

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
        grade: serverGradeParam,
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
  }, [metadata, authError, insightsOpen, view, filters.status, serverGradeParam, filters.source, filters.keyword, filters.overdue, refreshTick, handleAuthFailure]);

  const roles = metadata?.roles ?? [];
  const transitions: Partial<LeadMetadata['transitions']> = metadata?.transitions ?? {};
  const readOnly = Boolean(
    isPreviewSession() ||
    !access ||
    access.readOnly ||
    roles.every(isReadOnlyCrmRole),
  );
  const authorizedProductLines = metadata?.productLines ?? [];
  const writeDisabled = readOnly || authorizedProductLines.length === 0;
  const canUseManagementView = Boolean(metadata?.views?.includes('management'));

  const matchesClientFilters = useCallback(
    (item: LeadRecord) => {
      if (filters.productLine && item.productLine !== filters.productLine) return false;
      if (filters.grade === 'SA' && item.grade !== 'S' && item.grade !== 'A') return false;
      if (filters.pendingFirstCall && !PENDING_FIRST_CALL_STATUSES.includes(item.status)) return false;
      if (filters.dateRange && !matchesDateRange(item.createdAt, filters.dateRange, filters.dateFrom, filters.dateTo)) {
        return false;
      }
      return true;
    },
    [filters.productLine, filters.grade, filters.pendingFirstCall, filters.dateRange, filters.dateFrom, filters.dateTo],
  );

  const visibleListItems = useMemo(() => items.filter(matchesClientFilters), [items, matchesClientFilters]);

  const visibleBoardStages = useMemo(
    () =>
      boardStages.map(stage => {
        const filtered = stage.items.filter(matchesClientFilters);
        return { ...stage, count: filtered.length, items: filtered };
      }),
    [boardStages, matchesClientFilters],
  );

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
    if (filters.pendingFirstCall) count += 1;
    if (filters.dateRange) count += 1;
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

  async function handleBulkDisposition(kind: LeadDispositionKind, reason?: string) {
    const targets = checkedLeads;
    if (!targets.length || bulkBusy || writeDisabled) return;
    setBulkBusy(true);
    setPageError(null);
    setPageNotice(null);
    let succeeded = 0;
    const errors: string[] = [];
    try {
      if (kind === 'delete') {
        const result = await softDeleteLeads({
          eventKey: makeEventKey('bdelete'),
          leads: targets.map(lead => ({ leadId: lead.id, version: lead.version })),
        });
        succeeded = result.deleted.length;
        errors.push(...result.failed.map(item => describeError(item.code)));
      } else {
        for (const lead of targets) {
          try {
            await advanceLeadStage({
              leadId: lead.id,
              eventKey: makeEventKey('bexit'),
              version: lead.version,
              toStatus: kind,
              ...(reason ? { reason } : {}),
            });
            succeeded += 1;
          } catch (error) {
            errors.push(error instanceof CrmApiError ? error.message : '部分操作失败');
          }
        }
      }
    } catch (error) {
      errors.push(...targets.map(() => (error instanceof CrmApiError ? error.message : '批量操作失败，请稍后重试')));
    }
    setBulkBusy(false);
    setCheckedIds([]);
    setRefreshTick(n => n + 1);
    if (errors.length) {
      setPageError(`批量执行完成：成功 ${succeeded} 项，失败 ${errors.length} 项（${[...new Set(errors)].join('；')}）。`);
    } else {
      setPageNotice(`批量操作已完成，共处理 ${succeeded} 条线索。`);
    }
  }

  function handleLeadDeleted(lead: LeadRecord) {
    setSelectedLeadId(null);
    setCheckedIds(prev => prev.filter(id => id !== lead.id));
    setItems(prev => prev.filter(item => item.id !== lead.id));
    setPageError(null);
    setPageNotice(`已删除线索 ${lead.leadCode}，审计记录已保留。`);
    setRefreshTick(n => n + 1);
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
        { value: '', label: '全部意向' },
        { value: 'SA', label: 'S·A 高意向' },
        ...(metadata.grades ?? []).map(grade => ({ value: grade, label: `${grade} 级` })),
      ]
    : [];

  const productLineFilterOptions = metadata
    ? [
        { value: '', label: '全部产线' },
        ...authorizedProductLines.map(line => ({ value: line, label: resolveScopeLabel(line) })),
      ]
    : [];

  const channelFilterOptions = useMemo(
    () => [
      { value: '', label: '全部渠道' },
      ...channelOptions(metadata?.leadChannels, true),
    ],
    [metadata?.leadChannels],
  );

  const kanbanColumns: StageKanbanColumn[] = metadata
    ? (visibleBoardStages.length
        ? visibleBoardStages
        : LEAD_STAGES.filter(s => s.status !== 'voided').map(s => ({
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

  const checkedLeads = visibleListItems.filter(item => checkedIds.includes(item.id));
  const allVisibleChecked = visibleListItems.length > 0 && visibleListItems.every(item => checkedIds.includes(item.id));
  const ready = !authError && !bootLoading && !bootError && Boolean(metadata);
  const shownTotal = displayMode === 'grid'
    ? allBoardItems.length
    : (filters.productLine || filters.grade === 'SA' || filters.pendingFirstCall || filters.dateRange)
      ? visibleListItems.length
      : total;

  return (
    <WorkbenchPage>
      <PageHeader
        title="线索"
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
            {ready && (
              <Button
                variant="default"
                size="sm"
                aria-expanded={createOpen}
                disabled={writeDisabled}
                onClick={() => setCreateOpen(prev => !prev)}
              >
                + 新建线索
              </Button>
            )}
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
            {writeDisabled && (
              <div className="sw-crm-readonly-banner" role="status">
                {readOnly
                  ? '当前账号为只读权限，仅可查看线索，无法新建或修改。'
                  : '当前账号尚未分配可用产线，暂无法录入新线索。'}
              </div>
            )}

            {createOpen && (
              <InlineLeadCreateBar
                metadata={metadata}
                readOnly={readOnly}
                existingLeads={items}
                onCreated={() => setRefreshTick(n => n + 1)}
                onClose={() => setCreateOpen(false)}
              />
            )}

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
                if (saved.id === 'my_leads') {
                  setView('personal');
                  setInsightsOpen(false);
                }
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
                      : '当前视图下尚无线索记录，可点击右上角「+ 新建线索」录入第一条线索。'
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
                            label="时间段筛选"
                            value={filters.dateRange}
                            options={DATE_RANGE_OPTIONS}
                            onValueChange={val =>
                              setFilters(prev => ({
                                ...prev,
                                dateRange: (val || '') as DateRangePreset,
                                ...(val !== 'custom' ? { dateFrom: '', dateTo: '' } : {}),
                              }))
                            }
                          />
                          {filters.dateRange === 'custom' && (
                            <span className="sw-crm-date-custom" data-slot="custom-date-range">
                              <Input
                                type="date"
                                aria-label="开始日期"
                                value={filters.dateFrom}
                                onChange={e => setFilters(prev => ({ ...prev, dateFrom: e.target.value }))}
                              />
                              <span>至</span>
                              <Input
                                type="date"
                                aria-label="结束日期"
                                value={filters.dateTo}
                                onChange={e => setFilters(prev => ({ ...prev, dateTo: e.target.value }))}
                              />
                            </span>
                          )}
                          <Select
                            label="状态筛选"
                            value={filters.status ?? ''}
                            options={statusFilterOptions}
                            onValueChange={val =>
                              setFilters(prev => ({
                                ...prev,
                                status: (val || undefined) as LeadStatus | undefined,
                                pendingFirstCall: false,
                              }))
                            }
                          />
                          <Select
                            label="意向筛选"
                            value={filters.grade ?? ''}
                            options={gradeFilterOptions}
                            onValueChange={val =>
                              setFilters(prev => ({ ...prev, grade: (val || undefined) as GradeFilterValue | undefined }))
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
                          <Select
                            label="获知渠道筛选"
                            value={filters.source ?? ''}
                            options={channelFilterOptions}
                            onValueChange={val =>
                              setFilters(prev => ({ ...prev, source: val || undefined }))
                            }
                          />
                        </>
                      }
                    />
                  }
                  actions={
                    <span className="sw-crm-cell-sub sw-crm-num">
                      共 {shownTotal} 条
                    </span>
                  }
                  renderList={rows => (
                    <Table className="sw-crm-main-table" aria-label="销售线索列表">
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
                          <TableHead>客户与联系人</TableHead>
                          <TableHead className="sw-crm-lead-intent-col">AI 意向</TableHead>
                          <TableHead>需求与 AI 建议</TableHead>
                          <TableHead>渠道与产线</TableHead>
                          <TableHead>状态与负责人</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {rows.map(lead => {
                          const allowedTransitions = (transitions[lead.status] ?? []).filter(status => !isDisposition(status));
                          const canChangeStage =
                            !writeDisabled && canAdvanceLead(roles, lead.status) && allowedTransitions.length > 0;
                          const stageOptions = [
                            { value: lead.status, label: STAGE_LABELS[lead.status], tone: STAGE_TONES[lead.status] },
                            ...allowedTransitions.map(status => ({
                              value: status,
                              label: STAGE_LABELS[status],
                              tone: STAGE_TONES[status],
                            })),
                          ];
                          const factorTooltip = lead.factors
                            .map(f => `${f.label}：${f.reason}（${f.points}/${f.weight}）`)
                            .join('；');
                          const maskedPhone = lead.phone ? maskPhone(lead.phone) : null;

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
                                  <CellText truncate className="sw-crm-cell-primary">
                                    {lead.company}
                                    {lead.proxyPurchase && lead.terminalCompany
                                      ? `（代采 · ${lead.terminalCompany}）`
                                      : ''}
                                  </CellText>
                                  <span className="sw-crm-cell-sub sw-crm-num">
                                    {[lead.contactName || '未填联系人', maskedPhone || '未填手机号'].join(' · ')}
                                  </span>
                                </div>
                              </TableCell>
                              <TableCell className="sw-crm-lead-intent-col">
                                <div className="sw-crm-cell-stack" title={factorTooltip || undefined}>
                                  <span className="sw-crm-cell-primary sw-crm-num sw-crm-nowrap sw-crm-lead-intent-score">
                                    {lead.grade} 级 · {lead.score} 分
                                  </span>
                                  <span className="sw-crm-cell-sub">
                                    {lead.intent ? INTENT_LABELS[lead.intent] : '待评估'}
                                  </span>
                                </div>
                              </TableCell>
                              <TableCell>
                                <div className="sw-crm-cell-stack">
                                  <CellText truncate className="sw-crm-cell-primary">
                                    {lead.requirementSummary || (lead.intent ? `${INTENT_LABELS[lead.intent]}线索` : '待补充客户需求')}
                                  </CellText>
                                  <span className="sw-crm-cell-sub">
                                    建议：{lead.firstCallAdvice || lead.recommendedSolution || '首通确认应用场景与交付周期'}
                                  </span>
                                </div>
                              </TableCell>
                              <TableCell>
                                <div className="sw-crm-cell-stack">
                                  <CellText truncate className="sw-crm-cell-primary">
                                    {formatTwoLevelChannel(lead.source, lead.channelCategory, metadata.leadChannels)}
                                  </CellText>
                                  <span className="sw-crm-cell-sub">
                                    {formatProductLineLabel(lead.productLine)}
                                  </span>
                                </div>
                              </TableCell>
                              <TableCell onClick={e => e.stopPropagation()}>
                                <div className="sw-crm-cell-stack">
                                  <div className="sw-crm-inline-row">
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
                                    <span className="sw-crm-cell-sub sw-crm-num">
                                      {formatOwnerLabel(lead)}
                                    </span>
                                  </div>
                                  <div className="sw-crm-inline-row">
                                    {lead.overdue ? (
                                      <StatusPill tone="danger">超 48 工作小时</StatusPill>
                                    ) : lead.nextFollowAt ? (
                                      <span className="sw-crm-cell-sub sw-crm-num">
                                        跟进日 {formatShortDate(lead.nextFollowAt)}
                                      </span>
                                    ) : (
                                      <CellEmpty />
                                    )}
                                  </div>
                                </div>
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
                        !isDisposition(targetColumnId as LeadStatus) &&
                        (transitions[item.status]?.includes(targetColumnId as LeadStatus) ?? false)
                      }
                      getCardProps={item => ({
                        code: item.leadCode,
                        title: item.company,
                        subtitle: `${formatTwoLevelChannel(item.source, item.channelCategory, metadata.leadChannels)} · ${formatProductLineLabel(item.productLine)}`,
                        metric: `${item.score} 分`,
                        metricLabel: `${item.grade} 级`,
                        alerts: item.overdue ? [{ label: '超 48 工作小时', tone: 'danger' }] : undefined,
                        nextActivity: item.nextFollowAt
                          ? { label: `下次跟进 ${formatShortDate(item.nextFollowAt)}` }
                          : { missing: true },
                        owner: formatOwnerLabel(item),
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
                      <LeadDispositionMenu
                        label="更多批量操作"
                        trigger="···"
                        kinds={dispositionsFor(roles, checkedLeads, transitions)}
                        disabled={writeDisabled || bulkBusy}
                        onSelect={setBulkDisposition}
                      />
                    </>
                  }
                />
              </div>

              {insightsOpen && (
                <LeadInsightsPanel
                  channels={metadata.leadChannels}
                  analytics={analytics}
                  loading={analyticsLoading}
                  error={analyticsError}
                  activeFilters={{
                    status: filters.status,
                    grade: serverGradeParam,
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
            onDeleted={handleLeadDeleted}
            onOpenAccount={onOpenAccount}
          />

          <LeadDispositionDialog
            kind={bulkDisposition}
            count={checkedLeads.length}
            onCancel={() => setBulkDisposition(null)}
            onConfirm={(kind, reason) => void handleBulkDisposition(kind, reason)}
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
