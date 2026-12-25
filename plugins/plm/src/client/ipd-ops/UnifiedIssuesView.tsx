import {
  CollectionView,
  SavedViewsBar,
  type CollectionFilterValues,
  type CollectionSort,
  type CollectionViewPreset,
  type SavedView,
} from '@soundworkbench/workbench-kit';
import { deferPanel } from '../deferPanel';
import {
  Button,
  WorkbenchPageHeader,
} from '@soundworkbench/workbench-kit/patterns';
import { useDictionary, useEnabledDefault, useLedger } from '../admin-config/runtime';
import { ownerFields, type Person } from './ResponsiblePersonPicker';
import { canEdit } from './writeback';
import { savedChoices } from '../ui/tableFilters';
import { useViewer } from '../viewer';
import { pages, invalidateSwr } from '../api/routeCache';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import {
  GroupBySelect,
  groupItems,
  groupItemsByOwner,
  LIST_GROUP_OPTIONS,
  useCollapsedGroups,
  type ListGroupBy,
} from '../ui/listGrouping';
import { pageSize, useIssueList } from './useIssueList';
import { errorText } from '../api/feedback';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  IPD_ISSUE_SEVERITIES,
  IPD_ISSUE_STATUSES,
  type IpdDeriveResult,
  type IpdIssueCreateInput,
  type IpdIssueEscalateEcrInput,
  type IpdIssueEscalateEcrResponse,
  type IpdIssueListFilter,
  type IpdIssueListResponse,
  type IpdIssueRecord,
  type IpdIssueSeverity,
  type IpdIssuePriority,
  type IpdIssueSourceType,
  type IpdIssueStatus,
  type IpdIssueUpdateInput,
  type IpdWorkItemLink,
  type IpdWorkItemLinksResponse,
  type RdDashboardModule,
  type RdDashboardResponse,
  type WorkItemDocLink,
} from '../../shared/ipd-ops/index';
import { BulkActionBar } from '../power-ux/index';
import {
  createIpdIssueApi, deleteIpdIssueApi,
  escalateIpdIssueToEcrApi,
  fetchIpdIssues,
  fetchWorkItemCloseCheck,
  updateIpdIssueApi,
} from './ipdOpsApi';
import { ComplaintDrawer, ComplaintRuleDrawer } from './ComplaintDrawers';
import { LedgerFooter, useIpdWave2bStyles } from './ipdWave2bStyles';
import {
  issueChoices,
  IssueCreateDrawer,
  IssueDetailDrawer,
  type IssueProjectOption,
} from './IssueDrawers';
import {
  buildIssueCollectionColumns,
  buildIssueCollectionFilters,
  buildIssueSortOptions,
  IssuesGroupedList,
  rebuildIssueListResponse,
  sortIssueItems,
} from './issueGridColumns';
import { UnclosedLinksConfirmDialog } from './UnclosedLinksConfirmDialog';
import { extractUnclosedLinksError } from './workItemLinkHelpers';


export type { IssueProjectOption };
export type IssuesHubSubTab = 'ALL' | 'software_bug' | 'hardware_dvt' | 'customer_complaint';

const RdSubmoduleOverviewBoard = deferPanel(() =>
  import('../components/ProjectsView').then((m) => m.RdSubmoduleOverviewBoard),
);

export interface UnifiedIssuesViewProps {
  projectId?: string;
  readOnly?: boolean;
  allowSyncedMove?: boolean;
  projectOptions?: IssueProjectOption[];
  complaintAdmin?: boolean;
  complaintId?: string;
  initialIssueId?: string;
  initialSubTab?: IssuesHubSubTab;
  initialData?: IpdIssueListResponse;
  onFetchIssues?: (filter: IpdIssueListFilter) => Promise<IpdIssueListResponse>;
  onCreateIssue?: (input: IpdIssueCreateInput) => Promise<IpdIssueRecord>;
  onUpdateIssue?: (id: number, input: IpdIssueUpdateInput) => Promise<IpdIssueRecord>;
  onEscalateToEcr?: (
    id: number,
    input: IpdIssueEscalateEcrInput,
  ) => Promise<IpdIssueEscalateEcrResponse>;
  onFetchDashboard?: (params: { module: RdDashboardModule; productLine?: string }) => Promise<RdDashboardResponse>;
  onNavigatePath?: (path: string) => void;
}

export function UnifiedIssuesView({
  projectId,
  readOnly = false,
  allowSyncedMove = !readOnly,
  projectOptions,
  complaintAdmin = false,
  complaintId,
  initialIssueId,
  initialSubTab = 'ALL',
  initialData,
  onFetchIssues = fetchIpdIssues,
  onCreateIssue = createIpdIssueApi,
  onUpdateIssue = updateIpdIssueApi,
  onEscalateToEcr = escalateIpdIssueToEcrApi,
  onFetchDashboard,
  onNavigatePath,
}: UnifiedIssuesViewProps) {
  useIpdWave2bStyles();
  const [sourceTab, setSourceTab] = useState<IssuesHubSubTab>(initialSubTab);
  const [boardActive, setBoardActive] = useState(false);
  const [viewSyncKey, setViewSyncKey] = useState(0);
  const [groupBy, setGroupBy] = useState<ListGroupBy>('none');
  const [sort, setSort] = useState<CollectionSort | null>(null);
  const { collapsedGroups, toggleGroup } = useCollapsedGroups(groupBy);
  const [complaint, setComplaint] = useState<number | 'new' | null>(null);
  const [rules, setRules] = useState(false);
  const {
    data, setData, loadIssues, loading, errorMsg, availableProjects, tabItems, lines, setLines, query,
    setQuery, severityFilter, setSeverityFilter, statusFilter, setStatusFilter, projectFilter,
    setProjectFilter, resetFilters, selectedIds, setSelectedIds, toggleSelect,
    facets, remote, currentPage, offset, rows, total, pagination,
  } = useIssueList(sourceTab, { projectId, projectOptions, initialData, onFetchIssues });
  const complaints = sourceTab === 'customer_complaint';
  const selectSourceTab = (nextTab: IssuesHubSubTab, fromViewBar = false) => {
    setLines([]);
    setSourceTab(nextTab);
    if (!fromViewBar) {
      setViewSyncKey((k) => k + 1);
    }
  };
  useEffect(() => {
    if (complaintId && /^[1-9]\d*$/.test(complaintId) && Number.isSafeInteger(Number(complaintId))) {
      selectSourceTab('customer_complaint');
      setComplaint(Number(complaintId));
    }
  }, [complaintId]);
  function closeComplaint() {
    setComplaint(null);
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (url.searchParams.has('complaintId')) {
      url.searchParams.delete('complaintId');
      window.history.replaceState(window.history.state, '', url);
    }
  }
  const viewer = useViewer();
  const showRule = complaintAdmin || viewer?.roles.includes('rd_builder');
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [drawerConflict, setDrawerConflict] = useState(false);

  const issueVisibility = useLedger('issues');
  const sources = useDictionary('issue_source');
  const [complaintColVisibility, setComplaintColVisibility] = useState<Record<string, boolean>>({});
  const [createOpen, setCreateOpen] = useState(false);
  const [newProjectId, setNewProjectId] = useState(projectId ?? '');
  const [newTitle, setNewTitle] = useState('');
  const [newSource, setNewSource] = useState<IpdIssueSourceType>('hardware_dvt');
  useEnabledDefault(sources.items, newSource, setNewSource);
  const [newPriority, setNewPriority] = useState<IpdIssuePriority>('P1');
  const [detailPriority, setDetailPriority] = useState<IpdIssuePriority>('P1');
  const [detailTitle, setDetailTitle] = useState('');
  const [newSeverity, setNewSeverity] = useState<IpdIssueSeverity>('S1');
  const [newProductCode, setNewProductCode] = useState('');
  const [newReproSteps, setNewReproSteps] = useState('');
  const [newDueDate, setNewDueDate] = useState('');
  const [newDocLinks, setNewDocLinks] = useState<WorkItemDocLink[]>([]);
  const [newOwner, setNewOwner] = useState<Person>({ name: '' });

  const [selectedIssue, setSelectedIssue] = useState<IpdIssueRecord | null>(null);
  const [detailRootCause, setDetailRootCause] = useState('');
  const [detailReproSteps, setDetailReproSteps] = useState('');
  const [detailDueDate, setDetailDueDate] = useState('');
  const [detailDocLinks, setDetailDocLinks] = useState<WorkItemDocLink[]>([]);
  const [detailAttachmentIds, setDetailAttachmentIds] = useState<string[]>([]);
  const [detailSeverity, setDetailSeverity] = useState<IpdIssueSeverity>('S1');
  const [detailOwner, setDetailOwner] = useState<Person | null>(null);
  const [busy, setBusy] = useState(false);
  const [linkRelations, setLinkRelations] = useState<Map<number, '衍生自' | '已派生'>>(new Map());
  const [pendingClose, setPendingClose] = useState<{
    nextStatus?: IpdIssueStatus;
    target?: string;
    unclosedLinks: IpdWorkItemLink[];
  } | null>(null);
  const openedIssueId = useRef<string | undefined>(undefined);
  const selectedIssueIdRef = useRef<number | null>(null);
  selectedIssueIdRef.current = selectedIssue?.id ?? null;
  useEffect(() => {
    if (projectId) setNewProjectId(projectId);
    else if (!newProjectId && availableProjects.length === 1) {
      setNewProjectId(availableProjects[0]!.projectId);
    }
  }, [availableProjects, newProjectId, projectId]);

  useEffect(() => {
    if (!initialIssueId || initialIssueId === openedIssueId.current) return;
    const found = data?.items.find((it) => String(it.id) === initialIssueId);
    if (found) {
      openedIssueId.current = initialIssueId;
      openDetail(found);
    }
  }, [data, initialIssueId]);

  const openDetail = (issue: IpdIssueRecord) => {
    const priorityWriteback = issue.sourceSystem === 'meegle' && issue.externalItemType === '11'
      && canEdit(issue, 'priority');
    if (issue.sourceType === 'customer_complaint' && !priorityWriteback) {
      setComplaint(issue.id);
      return;
    }
    selectedIssueIdRef.current = issue.id;
    setSelectedIssue(issue);
    setDetailRootCause(issue.rootCause);
    setDetailReproSteps(issue.reproSteps);
    setDetailDueDate(issue.dueDate ?? '');
    setDetailDocLinks(issue.docLinks ?? []);
    setDetailAttachmentIds(issue.attachmentIds ?? []);
    setDetailTitle(issue.title);
    setDetailPriority(issue.priority ?? 'P1');
    setDetailSeverity(issue.severity);
    setDetailOwner(null);
    setDrawerError(null);
    setDrawerConflict(false);
  };

  const applyLocalIssueUpdate = (updated: IpdIssueRecord) => {
    setSelectedIssue(updated);
    setDetailRootCause(updated.rootCause);
    setDetailReproSteps(updated.reproSteps);
    setDetailDueDate(updated.dueDate ?? '');
    setDetailDocLinks(updated.docLinks ?? []);
    setDetailAttachmentIds(updated.attachmentIds ?? []);
    setDetailTitle(updated.title);
    setDetailPriority(updated.priority ?? 'P1');
    setDetailSeverity(updated.severity);
    setDetailOwner(null);
    setData((prev) => {
      if (!prev) return prev;
      return rebuildIssueListResponse(prev.items.map((it) => (it.id === updated.id ? updated : it)), prev.createOptions);
    });
  };

  const choices = issueChoices(newSource, /^NAT-/i.test(projectId || newProjectId)
    ? undefined : data?.createOptions?.[newSource]);
  const createPriority = choices.priorities.find(value => value === newPriority) ?? choices.priorities[0];
  const createSeverity = choices.severities.find(value => value === newSeverity) ?? choices.severities[0];
  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || !newTitle.trim()) return;
    const targetProjectId = (projectId || newProjectId).trim();
    if (!targetProjectId) {
      setDrawerError('请先选择或填写所属研发项目 ID');
      return;
    }

    setBusy(true);
    setDrawerError(null);
    try {
      const created = await onCreateIssue({
        projectId: targetProjectId,
        sourceType: newSource,
        priority: createPriority,
        severity: createSeverity,
        productCode: newProductCode.trim(),
        title: newTitle.trim(),
        reproSteps: newReproSteps.trim(),
        ...(newDueDate ? { dueDate: newDueDate } : {}),
        ...(newDocLinks.length > 0 ? { docLinks: newDocLinks } : {}),
        ...(newOwner.name && newSource !== 'customer_complaint' && ownerFields(newOwner)),
      });
      setCreateOpen(false);
      setNewTitle('');
      setNewOwner({ name: '' });
      setNewProductCode('');
      setNewReproSteps('');
      setNewDueDate('');
      setNewDocLinks([]);
      if (initialData) {
        setData((prev) => rebuildIssueListResponse([created, ...(prev?.items ?? [])], prev?.createOptions));
      } else {
        await loadIssues();
      }
    } catch (err: any) {
      setDrawerError(errorText(err, '登记问题失败'));
    } finally {
      setBusy(false);
    }
  };

  const removeIssue = async (issue: IpdIssueRecord) => {
    if (readOnly || busy) return;
    setBusy(true);
    setDrawerConflict(false);
    try {
      await deleteIpdIssueApi(issue.id, issue.lockVersion);
      pages.issues.invalidate(viewer);
      setSelectedIssue(null);
      if (complaint) closeComplaint();
      setSelectedIds(prev => new Set([...prev].filter(id => id !== issue.id)));
      setData(prev => prev && rebuildIssueListResponse(prev.items.filter(i => i.id !== issue.id), prev.createOptions));
      if (!initialData) await loadIssues();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDetail = async (nextStatus?: IpdIssueStatus, target?: string, forceClose = false) => {
    if (!selectedIssue || (readOnly && !(allowSyncedMove && target && selectedIssue.sourceSystem === 'meegle'))) return;
    const isClosing = nextStatus === 'closed' && selectedIssue.status !== 'closed' && !forceClose;
    setBusy(true);
    setDrawerError(null);
    setDrawerConflict(false);
    try {
      if (isClosing) {
        try {
          const check = await fetchWorkItemCloseCheck('issue', selectedIssue.id);
          if (check.hasUnclosedLinks && check.unclosedLinks.length > 0) {
            setPendingClose({ nextStatus, target, unclosedLinks: check.unclosedLinks });
            return;
          }
        } catch {
          // Fall through so server-side close check enforces 409 UNCLOSED_LINKS.
        }
      }
      const synced = selectedIssue.sourceSystem === 'meegle';
      const dueDateChanged = detailDueDate !== (selectedIssue.dueDate ?? '');
      const docLinksChanged = JSON.stringify(detailDocLinks) !== JSON.stringify(selectedIssue.docLinks ?? []);
      const attachmentIdsChanged = JSON.stringify(detailAttachmentIds) !== JSON.stringify(selectedIssue.attachmentIds ?? []);
      const updated = await onUpdateIssue(selectedIssue.id, {
        ...(target ? { projectId: target } : !synced || (selectedIssue.writebackEnabled && selectedIssue.externalItemType !== '11') ? {
          rootCause: detailRootCause,
          ...(canEdit(selectedIssue, 'repro_steps') && { reproSteps: detailReproSteps }),
          ...(canEdit(selectedIssue, 'title') && { title: detailTitle.trim() }),
          ...(canEdit(selectedIssue, 'severity') && { severity: detailSeverity }),
        } : {}),
        ...(!target && canEdit(selectedIssue, 'priority') && { priority: detailPriority }),
        ...(!target && selectedIssue.sourceType !== 'customer_complaint' && dueDateChanged && { dueDate: detailDueDate || null }),
        ...(!target && selectedIssue.sourceType !== 'customer_complaint' && docLinksChanged && { docLinks: detailDocLinks }),
        ...(!target && selectedIssue.sourceType !== 'customer_complaint' && attachmentIdsChanged && { attachmentIds: detailAttachmentIds }),
        ...(detailOwner && selectedIssue.sourceType !== 'customer_complaint' && ownerFields(detailOwner)),
        ...(!synced && nextStatus ? { status: nextStatus } : {}),
        ...(forceClose ? { forceClose: true } : {}),
        lockVersion: selectedIssue.lockVersion,
      });
      setPendingClose(null);
      applyLocalIssueUpdate(updated);
      if (target && projectId && target !== projectId) {
        setSelectedIssue(null);
        setData(prev => prev && rebuildIssueListResponse(prev.items.filter(i => i.id !== updated.id), prev.createOptions));
      }
    } catch (err: any) {
      const unclosed = extractUnclosedLinksError(err);
      if (unclosed && !forceClose) {
        setPendingClose({ nextStatus, target, unclosedLinks: unclosed });
        return;
      }
      setDrawerError(errorText(err, '保存问题变更失败'));
      setDrawerConflict(err?.code === 'VERSION_CONFLICT' || err?.status === 409);
    } finally {
      setBusy(false);
    }
  };

  const handleIssueDerived = (result: IpdDeriveResult) => {
    const updatedSource = result.source as IpdIssueRecord;
    applyLocalIssueUpdate(updatedSource);
    pages.issues.invalidate(viewer);
    pages.tasks.invalidate(viewer);
    invalidateSwr('ipd:risks');
  };

  const handleLinksLoaded = (res: IpdWorkItemLinksResponse) => {
    const map = new Map<number, '衍生自' | '已派生'>();
    for (const item of res.inboundLinks) map.set(item.linkId, '衍生自');
    for (const item of res.outboundLinks) map.set(item.linkId, '已派生');
    setLinkRelations(map);
  };

  const handleEscalateEcr = async () => {
    if (readOnly || !selectedIssue || selectedIssue.sourceSystem === 'meegle') return;
    setBusy(true);
    setDrawerError(null);
    setDrawerConflict(false);
    try {
      const res = await onEscalateToEcr(selectedIssue.id, {
        lockVersion: selectedIssue.lockVersion,
      });
      applyLocalIssueUpdate(res.issue);
    } catch (err: any) {
      setDrawerError(errorText(err, '转 ECR 变更失败'));
      setDrawerConflict(err?.code === 'VERSION_CONFLICT' || err?.status === 409);
    } finally {
      setBusy(false);
    }
  };

  const handleReloadAfterConflict = async () => {
    setDrawerError(null);
    setDrawerConflict(false);
    await loadIssues();
    setSelectedIssue(null);
  };

  const issueViews = useMemo<readonly CollectionViewPreset<IpdIssueRecord>[]>(() => [
    { id: 'ALL', label: '全部' },
    ...sources.choices([
      { value: 'software_bug', label: '软研缺陷' },
      { value: 'hardware_dvt', label: '研发问题' },
      { value: 'customer_complaint', label: '客户投诉' },
    ], 'customer_complaint')
      .filter((o) => o.value !== 'risk')
      .map((o) => ({ id: o.value as IssuesHubSubTab, label: o.label })),
    { id: 'board', label: '看板' },
  ], [sources]);
  const boardPresets = useMemo<readonly [SavedView<Record<string, never>>, ...SavedView<Record<string, never>>[]]>(
    () => issueViews.map((v) => ({ id: v.id, label: v.label, value: {} })) as [
      SavedView<Record<string, never>>,
      ...SavedView<Record<string, never>>[],
    ],
    [issueViews],
  );

  const collectionFilters = useMemo(
    () => buildIssueCollectionFilters({
      complaints,
      showFilters: issueVisibility.filters,
      facets,
      tabItems,
      projectId,
      availableProjects,
    }),
    [availableProjects, complaints, facets, issueVisibility.filters, projectId, tabItems],
  );

  const collectionFilterValues: CollectionFilterValues = {
    ...(complaints && lines.length ? { line: lines } : {}),
    ...(severityFilter.length ? { severity: severityFilter } : {}),
    ...(statusFilter.length ? { status: statusFilter } : {}),
    ...(!projectId && projectFilter.length ? { project: projectFilter } : {}),
  };

  const handleCollectionFiltersChange = (next: CollectionFilterValues) => {
    if (complaints) setLines([...(next.line ?? [])]);
    setSeverityFilter(savedChoices(next.severity ?? [], IPD_ISSUE_SEVERITIES));
    setStatusFilter(savedChoices(next.status ?? [], IPD_ISSUE_STATUSES));
    if (!projectId) setProjectFilter([...(next.project ?? [])]);
  };

  const projectNames = useMemo(
    () => new Map(availableProjects.map((p) => [p.projectId, p.projectName])),
    [availableProjects],
  );
  const projectLines = useMemo(
    () => new Map(availableProjects.map((p) => [p.projectId, p.productLine?.trim() ?? ''])),
    [availableProjects],
  );

  const complaintCreateEnabled = sources.items?.find((o) => o.option_code === 'customer_complaint')?.enabled !== false;
  const rawTableItems = remote && currentPage?.offset !== offset ? [] : rows;

  const sortOptions = useMemo(() => buildIssueSortOptions(complaints), [complaints]);

  const tableItems = useMemo(
    () => sortIssueItems(rawTableItems, sort, sortOptions),
    [rawTableItems, sort, sortOptions],
  );

  const complaintRowNumbers = useMemo(
    () => new Map(tableItems.map((issue, index) => [issue.id, offset + index + 1])),
    [tableItems, offset],
  );

  const collectionColumns = useMemo(
    () => buildIssueCollectionColumns({
      complaints,
      readOnly,
      complaintRowNumbers,
      ledgerColumns: issueVisibility.columns,
      projectNames,
      selectedIds,
      sourceLabel: sources.label,
      onToggleSelect: toggleSelect,
    }),
    [complaints, readOnly, complaintRowNumbers, issueVisibility.columns, projectNames, selectedIds, sources, toggleSelect],
  );

  const visibleColumnKeys = useMemo(() => {
    if (complaints) {
      return collectionColumns
        .filter((c) => c.locked || complaintColVisibility[c.key] !== false)
        .map((c) => c.key);
    }
    return collectionColumns
      .filter((c) => c.locked || issueVisibility.visibility[c.key] !== false)
      .map((c) => c.key);
  }, [collectionColumns, complaintColVisibility, complaints, issueVisibility.visibility]);

  const handleVisibleColumnsChange = (keys: readonly string[]) => {
    const keySet = new Set(keys);
    const next: Record<string, boolean> = {};
    for (const col of collectionColumns) {
      if (col.key === 'select') continue;
      next[col.key] = Boolean(col.locked) || keySet.has(col.key);
    }
    if (complaints) {
      setComplaintColVisibility(next);
    } else {
      issueVisibility.change(next);
    }
  };

  const groupedItems = useMemo(() => {
    if (groupBy === 'none') return null;
    if (groupBy === 'productLine') {
      return groupItems(tableItems, (issue) => issue.productLine?.trim() || projectLines.get(issue.projectId), '未分类产品线');
    }
    if (groupBy === 'project') {
      return groupItems(
        tableItems,
        (issue) => (issue.projectId ? formatProjectDisplayName(issue.projectId, projectNames.get(issue.projectId)) : ''),
        '未关联项目',
      );
    }
    return groupItemsByOwner(tableItems, (issue) => ({ userId: issue.ownerUserId, name: issue.ownerName }), '待分配');
  }, [groupBy, tableItems, projectLines, projectNames]);

  const activeIssueId = selectedIssue
    ? String(selectedIssue.id)
    : typeof complaint === 'number'
      ? String(complaint)
      : null;

  const primaryActions = !readOnly ? (
    complaints ? (
      <>
        {showRule && <Button variant="outline" size="sm" onClick={() => setRules(true)}>每日提醒规则</Button>}
        {complaintCreateEnabled && (
          <Button size="sm" onClick={() => setComplaint('new')}>
            <Plus size={14} aria-hidden />
            登记客户投诉
          </Button>
        )}
      </>
    ) : (
      <Button
        className="cs-btn--primary"
        size={projectId ? 'sm' : undefined}
        data-action="open-new-issue"
        onClick={() => {
          setDrawerError(null);
          setCreateOpen(true);
        }}
      >
        <Plus size={14} aria-hidden />
        登记问题
      </Button>
    )
  ) : undefined;

  return (
    <section className="rd-ipd-page" data-ipd-ops-view="unified-issues">
      {!projectId && (
        <WorkbenchPageHeader
          title="问题缺陷"
          actions={primaryActions}
        />
      )}

      {!readOnly && !complaints && (
        <BulkActionBar
          entityType="issues"
          selectedIds={Array.from(selectedIds)}
          drawerOpen={Boolean(selectedIssue || createOpen || complaint || rules)}
          onClearSelection={() => setSelectedIds(new Set())}
          onCompleted={() => {
            setSelectedIds(new Set());
            if (!initialData) void loadIssues();
          }}
        />
      )}

      {boardActive ? (
        <div className="sw-cv">
          <div className="sw-cv-main">
            <SavedViewsBar<Record<string, never>>
              label="问题视图"
              density="compact"
              presets={boardPresets}
              activeId="board"
              currentValue={{}}
              readOnly
              onChange={(view) => {
                if (view.id === 'board') return;
                setBoardActive(false);
                selectSourceTab(view.id as IssuesHubSubTab);
              }}
            />
            <RdSubmoduleOverviewBoard module="issues" onFetchDashboard={onFetchDashboard} />
          </div>
        </div>
      ) : (
      <CollectionView<IpdIssueRecord>
        key={viewSyncKey}
        label="问题"
        manual
        tableEngine="grid"
        density="compact"
        gridHeight="max(460px, calc(100vh - 290px))"
        items={tableItems}
        totalCount={total}
        getItemId={(issue) => String(issue.id)}
        activeId={activeIssueId}
        onActiveIdChange={(id) => {
          if (!id) return;
          const found = tableItems.find((it) => String(it.id) === id);
          if (found) openDetail(found);
        }}
        views={issueViews}
        defaultViewId={sourceTab}
        savedViews={[]}
        onViewChange={(view) => {
          if (view.id === 'board') {
            setBoardActive(true);
            return;
          }
          setBoardActive(false);
          const nextTab = (view.value.scope ?? view.id) as IssuesHubSubTab;
          if (nextTab !== sourceTab) {
            selectSourceTab(nextTab, true);
          }
        }}
        searchable
        searchPlaceholder="搜索编号、标题、产品编码…"
        search={query}
        onSearchChange={setQuery}
        filters={collectionFilters}
        filterValues={collectionFilterValues}
        onFilterValuesChange={handleCollectionFiltersChange}
        onClearAllFilters={resetFilters}
        sortOptions={sortOptions}
        sort={sort}
        onSortChange={setSort}
        columns={collectionColumns}
        visibleColumns={visibleColumnKeys}
        onVisibleColumnsChange={handleVisibleColumnsChange}
        loading={loading && !tableItems.length}
        loadingMessage={complaints ? '正在加载客诉列表…' : '正在加载问题列表…'}
        error={errorMsg || undefined}
        onRetry={() => void loadIssues()}
        emptyTitle="当前筛选条件下暂无匹配问题记录"
        actions={
          <>
            <GroupBySelect value={groupBy} onChange={setGroupBy} options={LIST_GROUP_OPTIONS} />
            {projectId ? primaryActions : null}
          </>
        }
        renderers={groupedItems ? {
          list: (_items, ctx) => (
            <IssuesGroupedList
              groups={groupedItems}
              columns={ctx.columns}
              collapsedGroups={collapsedGroups}
              selectedIds={selectedIds}
              onToggleGroup={toggleGroup}
              onOpenDetail={openDetail}
            />
          ),
        } : undefined}
        footer={
          <LedgerFooter
            summary={`共 ${total} 条${complaints ? '客诉' : '问题'}${selectedIds.size > 0 ? ` · 已选 ${selectedIds.size} 条` : ''}`}
            pagination={<>
              {complaints && <span>共 {Math.max(1, Math.ceil(total / pageSize))} 页</span>}
              {pagination}
            </>}
          />
        }
      />
      )}

      {rules && showRule && !readOnly && <ComplaintRuleDrawer onClose={() => setRules(false)} />}
      {complaint && <ComplaintDrawer key={complaint} id={complaint} projectId={projectId} projects={availableProjects}
        readOnly={readOnly} onDelete={removeIssue} onClose={closeComplaint} onSaved={issue => {
          closeComplaint();
          if (initialData) {
            setData(prev => rebuildIssueListResponse(
              [issue, ...(prev?.items ?? []).filter(i => i.id !== issue.id)], prev?.createOptions,
            ));
          } else {
            pages.issues.invalidate(viewer);
            void loadIssues();
          }
        }} />}
      {!readOnly && <IssueCreateDrawer
        open={createOpen}
        fixedProjectId={projectId}
        availableProjects={availableProjects}
        projectId={newProjectId}
        title={newTitle}
        sourceType={newSource}
        choices={choices}
        priority={createPriority} onPriorityChange={setNewPriority}
        severity={createSeverity}
        productCode={newProductCode}
        reproSteps={newReproSteps}
        dueDate={newDueDate}
        docLinks={newDocLinks}
        owner={newOwner}
        busy={busy}
        errorMsg={drawerError}
        onProjectIdChange={setNewProjectId}
        onTitleChange={setNewTitle}
        onSourceTypeChange={value => {
          if (value !== 'customer_complaint') return setNewSource(value);
          setCreateOpen(false);
          selectSourceTab(value);
          setComplaint('new');
        }}
        onSeverityChange={setNewSeverity}
        onProductCodeChange={setNewProductCode}
        onReproStepsChange={setNewReproSteps}
        onDueDateChange={setNewDueDate}
        onDocLinksChange={setNewDocLinks}
        onOwnerChange={setNewOwner}
        onClose={() => setCreateOpen(false)}
        onSubmit={handleCreate}
      />}

      <IssueDetailDrawer
        readOnly={readOnly}
        allowSyncedMove={allowSyncedMove}
        projectOptions={availableProjects}
        issue={selectedIssue}
        projectName={selectedIssue ? availableProjects.find((p) => p.projectId === selectedIssue.projectId)?.projectName : undefined}
        rootCause={detailRootCause}
        reproSteps={detailReproSteps}
        dueDate={detailDueDate}
        docLinks={detailDocLinks}
        attachmentIds={detailAttachmentIds}
        title={detailTitle} onTitleChange={setDetailTitle}
        priority={detailPriority} onPriorityChange={setDetailPriority}
        severity={detailSeverity}
        ownerChanged={detailOwner !== null}
        localMetaChanged={Boolean(
          selectedIssue && (
            detailDueDate !== (selectedIssue.dueDate ?? '') ||
            JSON.stringify(detailDocLinks) !== JSON.stringify(selectedIssue.docLinks ?? []) ||
            JSON.stringify(detailAttachmentIds) !== JSON.stringify(selectedIssue.attachmentIds ?? [])
          ),
        )}
        owner={detailOwner ?? { name: selectedIssue?.ownerName ?? '', userId: selectedIssue?.ownerUserId,
          departmentName: selectedIssue?.ownerDepartmentName }}
        busy={busy}
        errorMsg={drawerError}
        isVersionConflict={drawerConflict}
        onRootCauseChange={setDetailRootCause}
        onReproStepsChange={setDetailReproSteps}
        onDueDateChange={setDetailDueDate}
        onDocLinksChange={selectedIssue ? (next) => {
          if (selectedIssueIdRef.current === selectedIssue.id) setDetailDocLinks(next);
        } : undefined}
        onAttachmentIdsChange={selectedIssue ? (next) => {
          if (selectedIssueIdRef.current === selectedIssue.id) setDetailAttachmentIds(next);
        } : undefined}
        onSeverityChange={setDetailSeverity}
        onOwnerChange={setDetailOwner}
        onSave={(nextStatus, target) => void handleSaveDetail(nextStatus, target)}
        onDelete={() => selectedIssue && void removeIssue(selectedIssue).catch(err =>
          setDrawerError(errorText(err, '删除问题失败')))}
        onEscalateEcr={() => void handleEscalateEcr()}
        onReload={() => void handleReloadAfterConflict()}
        onClose={() => {
          selectedIssueIdRef.current = null;
          setSelectedIssue(null);
          setDrawerError(null);
          setDrawerConflict(false);
        }}
        onDerived={handleIssueDerived}
        onLinksLoaded={handleLinksLoaded}
        onNavigatePath={onNavigatePath}
      />

      {pendingClose ? (
        <UnclosedLinksConfirmDialog
          open
          entityType="issue"
          unclosedLinks={pendingClose.unclosedLinks}
          relationByLinkId={linkRelations}
          busy={busy}
          onCancel={() => setPendingClose(null)}
          onForceClose={() => {
            const { nextStatus, target } = pendingClose;
            void handleSaveDetail(nextStatus, target, true);
          }}
          onNavigatePath={onNavigatePath}
        />
      ) : null}
    </section>
  );
}
