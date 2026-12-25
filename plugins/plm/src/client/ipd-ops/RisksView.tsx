import { useDictionary } from '../admin-config/runtime';
import { ownerFields, type Person } from './ResponsiblePersonPicker';
import { personName } from '../../shared/ipd-ops/person';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  StatusPill,
  WorkbenchPageHeader,
} from '@soundworkbench/workbench-kit/patterns';
import {
  CollectionView,
  SavedViewsBar,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionFilterValues,
  type CollectionSavedView,
  type CollectionSort,
  type CollectionSortOption,
  type CollectionViewPreset,
  type SavedView,
} from '@soundworkbench/workbench-kit';
import { deferPanel } from '../deferPanel';
import { useViewer } from '../viewer';
import { matchesCell, RiskMatrix, type RiskCell } from './RiskMatrix';
import { ChevronDown, ChevronRight, Plus } from 'lucide-react';
import {
  IPD_RISK_LEVELS,
  IPD_RISK_LEVEL_LABELS,
  IPD_RISK_STATUSES,
  IPD_RISK_STATUS_LABELS,
  type IpdDeriveResult,
  type IpdRiskCreateInput,
  type IpdRiskLevel,
  type IpdRiskListFilter,
  type IpdRiskListResponse,
  type IpdRiskRecord,
  type IpdRiskStatus,
  type IpdRiskUpdateInput,
  type IpdWorkItemLink,
  type IpdWorkItemLinksResponse,
  type RdDashboardModule,
  type RdDashboardResponse,
} from '../../shared/ipd-ops/index';
import { errorText } from '../api/feedback';
import { pages, getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { formatProjectDisplayName, isUnlinkedProjectId } from '../ui/formatFileSize';
import {
  GroupBySelect,
  groupItems,
  groupItemsByOwner,
  LIST_GROUP_OPTIONS,
  useCollapsedGroups,
  type ListGroupBy,
} from '../ui/listGrouping';
import { useListPage } from '../ui/useListPage';
import {
  convertIpdRiskToTaskApi,
  createIpdRiskApi,
  deleteIpdRiskApi,
  fetchIpdRisks,
  fetchWorkItemCloseCheck,
  updateIpdRiskApi,
} from './ipdOpsApi';
import { LedgerFooter, useIpdWave2bStyles } from './ipdWave2bStyles';
import type { IpdProjectOption } from './RequirementsView';
import { RiskDrawer } from './RiskDrawer';
import { UnclosedLinksConfirmDialog } from './UnclosedLinksConfirmDialog';
import { extractUnclosedLinksError } from './workItemLinkHelpers';

type RiskViewScope = 'all' | 'open' | 'high' | 'triggered' | 'board';

const RdSubmoduleOverviewBoard = deferPanel(() =>
  import('../components/ProjectsView').then((m) => m.RdSubmoduleOverviewBoard),
);

const RISK_LEVEL_TONE = { high: 'danger', medium: 'warn', low: 'quiet' } as const;
const RISK_STATUS_TONE: Record<IpdRiskStatus, 'danger' | 'warn' | 'info' | 'ok'> = {
  triggered: 'danger', mitigating: 'info', monitoring: 'warn', closed: 'ok',
};
const RISK_LEVEL_RANK: Record<IpdRiskLevel, number> = { high: 0, medium: 1, low: 2 };
const RISK_STATUS_RANK: Record<IpdRiskStatus, number> = { triggered: 0, mitigating: 1, monitoring: 2, closed: 3 };

const DEFAULT_VISIBLE_COLUMNS = [
  'title',
  'project',
  'riskLevel',
  'riskType',
  'mitigationPlan',
  'owner',
  'dueDate',
  'status',
  'taskAction',
] as const;
const RISK_SORT_OPTIONS: readonly CollectionSortOption<IpdRiskRecord>[] = [
  { key: 'riskLevel', label: '风险等级' }, { key: 'dueDate', label: '截止日期' },
  { key: 'status', label: '状态' }, { key: 'title', label: '风险标题' },
];

function compareRisks(a: IpdRiskRecord, b: IpdRiskRecord, sort: CollectionSort): number {
  const sign = sort.direction === 'asc' ? 1 : -1;
  if (sort.key === 'riskLevel') return sign * (RISK_LEVEL_RANK[a.riskLevel] - RISK_LEVEL_RANK[b.riskLevel]);
  if (sort.key === 'status') return sign * (RISK_STATUS_RANK[a.status] - RISK_STATUS_RANK[b.status]);
  if (sort.key === 'dueDate') {
    if (!a.dueDate || !b.dueDate) return Number(!a.dueDate) - Number(!b.dueDate);
    return sign * a.dueDate.localeCompare(b.dueDate, 'zh-CN', { numeric: true });
  }
  return sort.key === 'title' ? sign * a.title.localeCompare(b.title, 'zh-CN', { numeric: true }) : 0;
}

function matchesViewScope(item: IpdRiskRecord, scope: RiskViewScope): boolean {
  if (scope === 'open') return item.status !== 'closed';
  if (scope === 'high') return item.riskLevel === 'high' && item.status !== 'closed';
  return scope === 'triggered' ? item.status === 'triggered' : true;
}

const stopClick = (event: React.MouseEvent) => event.stopPropagation();
const projectLabelFor = (projectId: string | null | undefined, map: Map<string, string>) =>
  formatProjectDisplayName(projectId, projectId ? map.get(projectId) : undefined);

export interface RisksViewProps {
  initialRiskId?: string;
  onConvertRisk?: typeof convertIpdRiskToTaskApi;
  projectId?: string;
  projectOptions?: IpdProjectOption[];
  readOnly?: boolean;
  allowSyncedMove?: boolean;
  initialData?: IpdRiskListResponse;
  onFetchRisks?: (filter: IpdRiskListFilter) => Promise<IpdRiskListResponse>;
  onCreateRisk?: (input: IpdRiskCreateInput) => Promise<IpdRiskRecord>;
  onUpdateRisk?: (id: number, input: IpdRiskUpdateInput) => Promise<IpdRiskRecord>;
  onDeleteRisk?: (id: number, lockVersion?: number) => Promise<{ deletedId: number }>;
  onFetchDashboard?: (params: { module: RdDashboardModule; productLine?: string }) => Promise<RdDashboardResponse>;
  onNavigatePath?: (path: string) => void;
}

export function RisksView({
  initialRiskId,
  onConvertRisk = convertIpdRiskToTaskApi,
  projectId,
  projectOptions = [],
  readOnly = false,
  allowSyncedMove = !readOnly,
  initialData,
  onFetchRisks = fetchIpdRisks,
  onCreateRisk = createIpdRiskApi,
  onUpdateRisk = updateIpdRiskApi,
  onDeleteRisk = deleteIpdRiskApi,
  onFetchDashboard,
  onNavigatePath,
}: RisksViewProps) {
  useIpdWave2bStyles();
  const viewer = useViewer();
  const swrScopeKey = useSwrScopeKey();
  const useDefaultFetcher = onFetchRisks === fetchIpdRisks;
  const cacheKey = `ipd:risks:${projectId || 'all'}`;
  const initialCached = !initialData && useDefaultFetcher
    ? getCached<IpdRiskListResponse>(swrScopeKey, cacheKey)
    : undefined;
  const [data, setData] = useState<IpdRiskListResponse | null>(initialData ?? initialCached ?? null);
  const [loading, setLoading] = useState(!initialData && !initialCached);
  const hasDataRef = useRef(Boolean(initialData || initialCached));
  hasDataRef.current = Boolean(data);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [viewScope, setViewScope] = useState<RiskViewScope>('all');
  const [savedViews, setSavedViews] = useState<CollectionSavedView[]>([]);
  const [query, setQuery] = useState('');
  const [levelFilter, setLevelFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [projectFilter, setProjectFilter] = useState<string[]>(projectId ? [projectId] : []);
  const [sort, setSort] = useState<CollectionSort | null>(null);
  const [visibleColumnKeys, setVisibleColumnKeys] = useState<readonly string[]>(DEFAULT_VISIBLE_COLUMNS);
  const [density, setDensity] = useState<'comfortable' | 'compact'>('compact');
  const [groupBy, setGroupBy] = useState<ListGroupBy>('none');
  const { collapsedGroups, toggleGroup } = useCollapsedGroups(groupBy);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<IpdRiskRecord | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formProjectId, setFormProjectId] = useState(projectId ?? '');
  const types = useDictionary('risk_type');
  const [riskType, setRiskType] = useState('');
  const [cell, setCell] = useState<RiskCell>(null);
  const [probability, setProbability] = useState<IpdRiskLevel | null>(null);
  const [impact, setImpact] = useState<IpdRiskLevel | null>(null);
  const [converting, setConverting] = useState(false);
  const [formLevel, setFormLevel] = useState<IpdRiskLevel>('medium');
  const [formStatus, setFormStatus] = useState<IpdRiskStatus>('monitoring');
  const [formMitigation, setFormMitigation] = useState('');
  const [formOwner, setFormOwner] = useState<Person | null>(null);
  const [formDueDate, setFormDueDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [linkRelations, setLinkRelations] = useState<Map<number, '衍生自' | '已派生'>>(new Map());
  const [pendingClose, setPendingClose] = useState<{
    riskId: number;
    payload: IpdRiskUpdateInput;
    unclosedLinks: IpdWorkItemLink[];
  } | null>(null);

  const projectMap = useMemo(
    () => new Map(projectOptions.map((p) => [p.projectId, p.projectName || p.projectId])),
    [projectOptions],
  );
  const projectLineMap = useMemo(
    () => new Map(projectOptions.map((p) => [p.projectId, p.productLine?.trim() ?? ''])),
    [projectOptions],
  );

  const loadList = useCallback(async (forceRefresh = false) => {
    if (!hasDataRef.current) setLoading(true);
    setErrorMsg(null);
    try {
      const res = useDefaultFetcher
        ? await swrFetch(
            swrScopeKey,
            cacheKey,
            () => onFetchRisks(projectId ? { projectId } : {}),
            { forceRefresh },
          )
        : await onFetchRisks(projectId ? { projectId } : {});
      setData(res);
    } catch (err) {
      setErrorMsg(errorText(err, '加载风险列表失败'));
    } finally {
      setLoading(false);
    }
  }, [cacheKey, onFetchRisks, projectId, swrScopeKey, useDefaultFetcher]);

  useEffect(() => {
    if (!initialData) void loadList(false);
  }, [initialData, loadList]);

  const allItems = data?.items ?? [];

  const scopedBaseItems = useMemo(
    () => allItems.filter((item) => matchesViewScope(item, viewScope)),
    [allItems, viewScope],
  );

  const scopedItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return scopedBaseItems.filter((item) => {
      if (levelFilter.length && !levelFilter.includes(item.riskLevel)) return false;
      if (statusFilter.length && !statusFilter.includes(item.status)) return false;
      if (projectFilter.length && !projectFilter.includes(item.projectId ?? '')) return false;
      if (q) {
        const hay = `${item.riskCode} ${item.title} ${item.mitigationPlan} ${item.ownerName} ${projectLabelFor(item.projectId, projectMap)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [scopedBaseItems, levelFilter, statusFilter, projectFilter, query, projectMap]);

  const filteredItems = useMemo(() => scopedItems.filter(item => matchesCell(item, cell)), [scopedItems, cell]);
  const sortedItems = useMemo(
    () => (sort ? [...filteredItems].sort((a, b) => compareRisks(a, b, sort)) : filteredItems),
    [filteredItems, sort],
  );
  const filterKey = JSON.stringify({ viewScope, query, levelFilter, statusFilter, projectFilter, cell, sort });
  const { rows, offset, pagination } = useListPage(sortedItems, '风险列表分页', filterKey, 20);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [filterKey, offset]);

  const resetFilters = () => {
    setCell(null);
    setQuery('');
    setLevelFilter([]);
    setStatusFilter([]);
    if (!projectId) setProjectFilter([]);
  };

  const selectedIdStrings = useMemo(() => Array.from(selectedIds, (id) => String(id)), [selectedIds]);
  const handleSelectedIdsChange = useCallback((ids: readonly string[]) => {
    const next = new Set<number>();
    for (const raw of ids) {
      const n = Number(raw);
      if (Number.isFinite(n)) next.add(n);
    }
    setSelectedIds(next);
  }, []);

  const openCreate = () => {
    setEditing(null);
    setFormTitle('');
    setFormDesc('');
    setFormProjectId(projectId ?? projectOptions[0]?.projectId ?? '');
    setRiskType('');
    setProbability(null);
    setImpact(null);
    setFormLevel('medium');
    setFormStatus('monitoring');
    setFormMitigation('');
    setFormOwner(null);
    setFormDueDate('');
    setDrawerError(null);
    setDrawerOpen(true);
  };

  const openEdit = (item: IpdRiskRecord) => {
    setEditing(item);
    setFormTitle(item.title);
    setFormDesc(item.description);
    setFormProjectId(item.projectId ?? '');
    setRiskType(item.riskType ?? '');
    setProbability(item.probability ?? null);
    setImpact(item.impact ?? null);
    setFormLevel(item.riskLevel);
    setFormStatus(item.status);
    setFormMitigation(item.mitigationPlan);
    setFormOwner(null);
    setFormDueDate(item.dueDate ?? '');
    setDrawerError(null);
    setDrawerOpen(true);
  };

  const openedRisk = useRef<string>();
  useEffect(() => {
    if (!initialRiskId || initialRiskId === openedRisk.current) return;
    const item = data?.items.find(r => String(r.id) === initialRiskId);
    if (item) {
      openedRisk.current = initialRiskId;
      openEdit(item);
    }
  }, [data, initialRiskId]);

  const synced = editing?.sourceSystem === 'meegle';
  const isDrawerReadOnly = readOnly;
  const canMove = synced && allowSyncedMove && !editing.linkedTaskId;
  const moved = canMove && formProjectId && formProjectId !== editing.projectId;

  const submitRiskUpdate = async (riskId: number, payload: IpdRiskUpdateInput) => {
    const isClosing =
      payload.status === 'closed' &&
      Boolean(editing && editing.status !== 'closed') &&
      !payload.forceClose;
    setBusy(true);
    setDrawerError(null);
    try {
      if (isClosing) {
        try {
          const check = await fetchWorkItemCloseCheck('risk', riskId);
          if (check.hasUnclosedLinks && check.unclosedLinks.length > 0) {
            setPendingClose({ riskId, payload, unclosedLinks: check.unclosedLinks });
            return;
          }
        } catch {
          // Fall through so server-side close check enforces 409 UNCLOSED_LINKS.
        }
      }
      const updated = await onUpdateRisk(riskId, payload);
      setPendingClose(null);
      setData(prev => prev && projectId && updated.projectId !== projectId
        ? { ...prev, total: prev.total - 1, items: prev.items.filter(x => x.id !== updated.id) }
        : prev && { ...prev, items: prev.items.map(x => x.id === updated.id ? updated : x) });
      invalidateSwr('ipd:risks');
      setDrawerOpen(false);
      if (!initialData) void loadList(true);
    } catch (err) {
      const unclosed = extractUnclosedLinksError(err);
      if (unclosed && !payload.forceClose) {
        setPendingClose({ riskId, payload, unclosedLinks: unclosed });
        return;
      }
      setDrawerError(errorText(err, '保存风险失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((readOnly && !moved) || busy || converting || !formTitle.trim()) return;
    if (editing) {
      const payload: IpdRiskUpdateInput = readOnly ? { projectId: formProjectId, lockVersion: editing.lockVersion } : {
        ...(formTitle !== editing.title && { title: formTitle.trim() }),
        ...(probability !== (editing.probability ?? null) && { probability }),
        ...(impact !== (editing.impact ?? null) && { impact }),
        ...(formLevel !== editing.riskLevel && { riskLevel: formLevel }),
        ...(formMitigation !== editing.mitigationPlan && { mitigationPlan: formMitigation.trim() }),
        ...(formOwner && ownerFields(formOwner)),
        ...(riskType && riskType !== editing.riskType && { riskType }),
        ...(formDesc !== editing.description && { description: formDesc.trim() }),
        ...(formProjectId !== (editing.projectId ?? '') && { projectId: formProjectId.trim() || null }),
        ...(formStatus !== editing.status && { status: formStatus }),
        ...(formDueDate !== (editing.dueDate ?? '') && { dueDate: formDueDate || null }),
        lockVersion: editing.lockVersion,
      };
      await submitRiskUpdate(editing.id, payload);
      return;
    }
    setBusy(true);
    setDrawerError(null);
    try {
      const created = await onCreateRisk({
        title: formTitle.trim(),
        description: formDesc.trim(),
        projectId: formProjectId.trim() || null,
        ...(riskType && { riskType }),
        riskLevel: formLevel,
        probability, impact,
        status: formStatus,
        mitigationPlan: formMitigation.trim(),
        ...(formOwner && ownerFields(formOwner)),
        dueDate: formDueDate || null,
      });
      setData((prev) => prev ? { ...prev, total: prev.total + 1, items: [created, ...prev.items] } : prev);
      invalidateSwr('ipd:risks');
      setDrawerOpen(false);
      if (!initialData) void loadList(true);
    } catch (err) {
      setDrawerError(errorText(err, '保存风险失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleRiskDerived = (result: IpdDeriveResult) => {
    const updatedSource = result.source as IpdRiskRecord;
    setEditing((prev) => (prev?.id === updatedSource.id ? updatedSource : prev));
    setFormStatus(updatedSource.status);
    setData((prev) => prev && {
      ...prev,
      items: prev.items.map((x) => (x.id === updatedSource.id ? updatedSource : x)),
    });
    invalidateSwr('ipd:risks');
    pages.issues.invalidate(viewer);
    pages.tasks.invalidate(viewer);
  };

  const handleLinksLoaded = (res: IpdWorkItemLinksResponse) => {
    const map = new Map<number, '衍生自' | '已派生'>();
    for (const item of res.inboundLinks) map.set(item.linkId, '衍生自');
    for (const item of res.outboundLinks) map.set(item.linkId, '已派生');
    setLinkRelations(map);
  };

  const handleDelete = async () => {
    if (isDrawerReadOnly || synced || !editing || busy) return;
    setBusy(true);
    setDrawerError(null);
    try {
      await onDeleteRisk(editing.id, editing.lockVersion);
      setData((prev) => prev ? { ...prev, total: Math.max(0, prev.total - 1), items: prev.items.filter((x) => x.id !== editing.id) } : prev);
      setSelectedIds((prev) => {
        if (!prev.has(editing.id)) return prev;
        const next = new Set(prev);
        next.delete(editing.id);
        return next;
      });
      invalidateSwr('ipd:risks');
      setDrawerOpen(false);
      if (!initialData) void loadList(true);
    } catch (err) {
      setDrawerError(errorText(err, '删除风险失败'));
    } finally {
      setBusy(false);
    }
  };

  const projectFacetOptions = useMemo(() => {
    const ids = new Set<string>(projectOptions.map((p) => p.projectId));
    for (const item of allItems) if (item.projectId) ids.add(item.projectId);
    return Array.from(ids).map((id) => ({
      value: id,
      label: projectLabelFor(id, projectMap),
      count: scopedBaseItems.filter((item) => item.projectId === id).length,
    }));
  }, [allItems, projectMap, projectOptions, scopedBaseItems]);

  const collectionViews = useMemo<CollectionViewPreset<IpdRiskRecord>[]>(() => [
    { id: 'all', label: '全部风险', count: allItems.length },
    { id: 'open', label: '未关闭', count: allItems.filter((r) => r.status !== 'closed').length },
    { id: 'high', label: '高风险', count: allItems.filter((r) => r.riskLevel === 'high' && r.status !== 'closed').length },
    { id: 'triggered', label: '已触发', count: allItems.filter((r) => r.status === 'triggered').length },
    { id: 'board', label: '看板' },
  ], [allItems]);
  const boardPresets = useMemo<readonly [SavedView<Record<string, never>>, ...SavedView<Record<string, never>>[]]>(
    () => collectionViews.map((v) => ({ id: v.id, label: v.label, count: v.count, value: {} })) as [
      SavedView<Record<string, never>>,
      ...SavedView<Record<string, never>>[],
    ],
    [collectionViews],
  );

  const collectionFilters = useMemo<CollectionFilterDef<IpdRiskRecord>[]>(() => {
    const defs: CollectionFilterDef<IpdRiskRecord>[] = [
      {
        key: 'level', label: '风险等级', pinned: true,
        options: IPD_RISK_LEVELS.map((value) => ({
          value, label: IPD_RISK_LEVEL_LABELS[value],
          count: scopedBaseItems.filter((r) => r.riskLevel === value).length,
        })),
      },
      {
        key: 'status', label: '状态', pinned: true,
        options: IPD_RISK_STATUSES.map((value) => ({
          value, label: IPD_RISK_STATUS_LABELS[value],
          count: scopedBaseItems.filter((r) => r.status === value).length,
        })),
      },
    ];
    if (!projectId && projectFacetOptions.length > 0) {
      defs.push({ key: 'project', label: '项目', pinned: true, options: projectFacetOptions });
    }
    return defs;
  }, [projectFacetOptions, projectId, scopedBaseItems]);

  const collectionFilterValues: CollectionFilterValues = {
    ...(levelFilter.length ? { level: levelFilter } : {}),
    ...(statusFilter.length ? { status: statusFilter } : {}),
    ...(!projectId && projectFilter.length ? { project: projectFilter } : {}),
  };
  const handleCollectionFiltersChange = (next: CollectionFilterValues) => {
    setLevelFilter([...(next.level ?? [])]);
    setStatusFilter([...(next.status ?? [])]);
    if (!projectId) setProjectFilter([...(next.project ?? [])]);
  };
  const groupedRows = useMemo(() => {
    if (groupBy === 'none') return null;
    if (groupBy === 'productLine') {
      return groupItems(rows, (item) => (item.projectId ? projectLineMap.get(item.projectId) : ''), '未分类产品线');
    }
    if (groupBy === 'project') {
      return groupItems(rows, (item) => (item.projectId ? projectLabelFor(item.projectId, projectMap) : ''), '未关联项目');
    }
    return groupItemsByOwner(rows, (item) => ({ userId: item.ownerUserId, name: item.ownerName }), '待分配');
  }, [groupBy, projectLineMap, projectMap, rows]);

  const eligible = useCallback((risk: IpdRiskRecord) => !readOnly && risk.status !== 'closed'
    && !risk.linkedTaskId && !isUnlinkedProjectId(risk.projectId), [readOnly]);

  const convert = useCallback(async (items: IpdRiskRecord[]) => {
    if (busy || converting || !items.every(eligible)) return;
    setConverting(true);
    setDrawerError(null);
    setErrorMsg(null);
    try {
      for (const item of items) {
        const { risk } = await onConvertRisk({ id: item.id, projectId: item.projectId!, lockVersion: item.lockVersion });
        setData(prev => prev && { ...prev, items: prev.items.map(r => r.id === risk.id ? risk : r) });
        setEditing(prev => prev?.id === risk.id ? risk : prev);
        setSelectedIds(prev => {
          const next = new Set(prev);
          next.delete(risk.id);
          return next;
        });
        invalidateSwr('ipd:risks');
        pages.tasks.invalidate(viewer);
      }
    } catch (err) {
      const message = errorText(err, '风险转项失败');
      if (drawerOpen) setDrawerError(message);
      else setErrorMsg(message);
    } finally {
      setConverting(false);
    }
  }, [busy, converting, drawerOpen, eligible, onConvertRisk, viewer]);

  const taskAction = useCallback((risk: IpdRiskRecord, projectChanged = false) => {
    if (risk.linkedTaskCode) {
      return <a href={`/plm/ipd/tasks?taskCode=${encodeURIComponent(risk.linkedTaskCode)}`}>{risk.linkedTaskCode}</a>;
    }
    return eligible(risk) ? (
      <Button type="button" size="sm" variant="ghost" disabled={busy || converting || projectChanged}
        onClick={() => void convert([risk])}>转为处置任务</Button>
    ) : '—';
  }, [busy, convert, converting, eligible]);

  const riskColumns = useMemo<CollectionColumnOption<IpdRiskRecord>[]>(() => [
    {
      key: 'title',
      label: '风险标题',
      primary: true,
      locked: true,
      pinned: 'left',
      minWidth: 220,
      filter: 'text',
      filterValueGetter: (item) => item.title,
      render: (item) => (
        <div className="rd-cell-clamp-2" data-risk-row={item.riskCode} title={item.title} style={{ fontWeight: 500 }}>
          {item.title}
        </div>
      ),
    },
    {
      key: 'project',
      label: '所属项目',
      width: 150,
      minWidth: 120,
      filter: 'text',
      filterValueGetter: (item) => projectLabelFor(item.projectId, projectMap),
      render: (item) => <span className="rd-col-nowrap">{projectLabelFor(item.projectId, projectMap)}</span>,
    },
    {
      key: 'riskLevel',
      label: '风险等级',
      width: 100,
      minWidth: 88,
      filter: 'text',
      filterValueGetter: (item) => IPD_RISK_LEVEL_LABELS[item.riskLevel],
      render: (item) => (
        <span className="rd-col-nowrap">
          <StatusPill tone={RISK_LEVEL_TONE[item.riskLevel]}>{IPD_RISK_LEVEL_LABELS[item.riskLevel]}</StatusPill>
        </span>
      ),
    },
    {
      key: 'riskType',
      label: '风险类型',
      width: 110,
      minWidth: 96,
      filter: 'text',
      filterValueGetter: (item) => (item.riskType ? types.label(item.riskType) : ''),
      render: (item) => <span className="rd-col-nowrap">{item.riskType ? types.label(item.riskType) : '—'}</span>,
    },
    {
      key: 'mitigationPlan',
      label: '缓解措施',
      width: 240,
      minWidth: 180,
      filter: 'text',
      filterValueGetter: (item) => item.mitigationPlan || '',
      render: (item) => (
        <div className="rd-cell-clamp-2" title={item.mitigationPlan || '—'}>
          {item.mitigationPlan || '—'}
        </div>
      ),
    },
    {
      key: 'owner',
      label: '责任人',
      width: 110,
      minWidth: 96,
      filter: 'text',
      filterValueGetter: (item) => personName(item.ownerName) || '待分配',
      render: (item) => <span className="rd-col-nowrap">{personName(item.ownerName) || '待分配'}</span>,
    },
    {
      key: 'dueDate',
      label: '截止日期',
      width: 112,
      minWidth: 104,
      filter: 'date',
      filterValueGetter: (item) => item.dueDate ?? '',
      render: (item) => <span className="rd-col-nowrap">{item.dueDate || '—'}</span>,
    },
    {
      key: 'status',
      label: '状态',
      width: 100,
      minWidth: 88,
      filter: 'text',
      filterValueGetter: (item) => IPD_RISK_STATUS_LABELS[item.status],
      render: (item) => (
        <span className="rd-col-nowrap">
          <StatusPill tone={RISK_STATUS_TONE[item.status]}>{IPD_RISK_STATUS_LABELS[item.status]}</StatusPill>
        </span>
      ),
    },
    {
      key: 'taskAction',
      label: '处置任务',
      width: 130,
      minWidth: 116,
      render: (item) => <span className="rd-col-nowrap" onClick={stopClick}>{taskAction(item)}</span>,
    },
  ], [projectMap, taskAction, types]);

  const cellContextKey = cell ? (cell === 'unassessed' ? 'unassessed' : `${cell.rowId}:${cell.columnId}`) : '';

  return (
    <section className="rd-ipd-page" data-ipd-view="risks">
      <WorkbenchPageHeader
        title="项目风险"
        actions={!readOnly && (
          <Button className="cs-btn--primary" data-action="new-risk" onClick={openCreate}>
            <Plus size={14} aria-hidden />登记风险
          </Button>
        )}
      />

      {viewScope === 'board' ? (
        <div className="sw-cv">
          <div className="sw-cv-main">
            <SavedViewsBar<Record<string, never>>
              label="风险视图"
              density={density}
              presets={boardPresets}
              activeId="board"
              currentValue={{}}
              readOnly
              onChange={(view) => {
                if (view.id === 'board') return;
                setViewScope(
                  view.id === 'open' || view.id === 'high' || view.id === 'triggered' ? view.id : 'all',
                );
                setCell(null);
              }}
            />
            <RdSubmoduleOverviewBoard module="risks" onFetchDashboard={onFetchDashboard} />
          </div>
        </div>
      ) : (
      <CollectionView<IpdRiskRecord>
        label="风险"
        manual
        tableEngine="grid"
        density={density}
        gridHeight="max(480px, calc(100vh - 280px))"
        exportable
        items={rows}
        totalCount={filteredItems.length}
        getItemId={(item) => String(item.id)}
        activeId={drawerOpen && editing ? String(editing.id) : null}
        onActiveIdChange={(id) => {
          if (!id) return;
          const found = rows.find((r) => String(r.id) === id) ?? allItems.find((r) => String(r.id) === id);
          if (found) openEdit(found);
        }}
        views={collectionViews}
        defaultViewId={viewScope}
        savedViews={savedViews}
        onSavedViewsChange={setSavedViews}
        onViewChange={(view) => {
          if (view.id === 'board') {
            setViewScope('board');
            setCell(null);
            return;
          }
          const s = view.value.scope;
          setViewScope(s === 'open' || s === 'high' || s === 'triggered' ? s : 'all');
          setCell(null);
        }}
        searchable
        searchPlaceholder="搜索风险编号、标题、缓解措施或责任人…"
        search={query}
        onSearchChange={setQuery}
        filters={collectionFilters}
        filterValues={collectionFilterValues}
        onFilterValuesChange={handleCollectionFiltersChange}
        onClearAllFilters={resetFilters}
        sortOptions={RISK_SORT_OPTIONS}
        sort={sort}
        onSortChange={setSort}
        columns={riskColumns}
        visibleColumns={visibleColumnKeys}
        onVisibleColumnsChange={setVisibleColumnKeys}
        selectedIds={selectedIdStrings}
        onSelectedIdsChange={handleSelectedIdsChange}
        bulkActions={(selectedRisks) => {
          const canConvertSelection =
            !readOnly &&
            selectedRisks.length > 0 &&
            selectedRisks.every(eligible) &&
            selectedRisks.every((r) => r.projectId === selectedRisks[0]!.projectId);
          return !readOnly ? (
            <Button
              type="button"
              size="sm"
              disabled={!canConvertSelection || converting || busy}
              title="请选择同一项目中未关闭且未转项的风险"
              onClick={() => void convert(selectedRisks)}
            >
              批量转为处置任务
            </Button>
          ) : null;
        }}
        contextKey={cellContextKey}
        contextBar={<RiskMatrix items={scopedItems} selected={cell} onChange={setCell} />}
        loading={loading && !data}
        loadingMessage="正在加载风险数据…"
        error={errorMsg || undefined}
        onRetry={() => void loadList(true)}
        emptyTitle="当前筛选条件下暂无风险记录"
        actions={
          <>
            <GroupBySelect value={groupBy} onChange={setGroupBy} options={LIST_GROUP_OPTIONS} />
            <Button
              size="sm"
              variant="ghost"
              data-action="toggle-risk-density"
              aria-pressed={density === 'compact'}
              onClick={() => setDensity((d) => (d === 'compact' ? 'comfortable' : 'compact'))}
            >
              {density === 'compact' ? '紧凑行高' : '标准行高'}
            </Button>
          </>
        }
        renderers={groupedRows ? {
          list: (_items, ctx) => (
            <div data-slot="collection-grouped-list" className="rd-ledger-table-wrap">
              {groupedRows.map((group) => {
                const isCollapsed = collapsedGroups.has(group.key);
                return (
                  <div key={group.key} style={{ borderBottom: '1px solid var(--border)' }}>
                    <div
                      data-list-group-header={group.key}
                      data-collapsed={isCollapsed ? 'true' : 'false'}
                      style={{ background: 'var(--muted)', padding: '6px 12px' }}
                    >
                      <button
                        type="button"
                        aria-expanded={!isCollapsed}
                        data-group-toggle={group.key}
                        onClick={() => toggleGroup(group.key)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          width: '100%',
                          border: 0,
                          background: 'transparent',
                          padding: 0,
                          cursor: 'pointer',
                          color: 'var(--foreground)',
                          fontWeight: 600,
                          fontSize: 12.5,
                          textAlign: 'left',
                        }}
                      >
                        {isCollapsed ? <ChevronRight size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
                        <span>{group.label}</span>
                        <span
                          data-group-count={group.items.length}
                          style={{
                            fontSize: 12,
                            fontWeight: 500,
                            color: 'var(--muted-foreground)',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          ({group.items.length})
                        </span>
                      </button>
                    </div>
                    {!isCollapsed && group.items.map((item) => (
                      <div
                        key={item.id}
                        role="row"
                        data-selected={selectedIds.has(item.id)}
                        data-clickable="true"
                        onClick={(event) => {
                          const target = event.target as Element;
                          if (target.closest('button, a, input, [role="checkbox"]')) return;
                          openEdit(item);
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 12,
                          padding: '6px 12px',
                          borderTop: '1px solid var(--border)',
                          cursor: 'pointer',
                        }}
                      >
                        {ctx.columns.map((col) => (
                          <div
                            key={col.key}
                            role="gridcell"
                            style={{
                              flex: col.primary ? '1 1 200px' : `0 0 ${col.width ?? col.minWidth ?? 120}px`,
                              minWidth: col.minWidth ?? col.width ?? 76,
                              overflow: 'hidden',
                            }}
                          >
                            {col.primary ? (
                              <button
                                type="button"
                                className="sw-cv-open"
                                data-record-id={String(item.id)}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEdit(item);
                                }}
                              >
                                {col.render ? col.render(item) : String((item as any)[col.key] ?? '')}
                              </button>
                            ) : (
                              col.render ? col.render(item) : String((item as any)[col.key] ?? '')
                            )}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          ),
        } : undefined}
        footer={!errorMsg && !(loading && !data) ? (
          <LedgerFooter
            summary={`共 ${filteredItems.length} 条风险${selectedIds.size > 0 ? ` · 已选 ${selectedIds.size} 条` : ''}`}
            pagination={pagination}
          />
        ) : undefined}
      />
      )}

      <RiskDrawer
        open={drawerOpen}
        editing={editing}
        projectId={projectId}
        projectOptions={projectOptions}
        readOnly={readOnly}
        isDrawerReadOnly={isDrawerReadOnly}
        synced={synced}
        canMove={canMove}
        moved={Boolean(moved)}
        busy={busy || converting}
        taskAction={editing && taskAction(editing, formProjectId !== editing.projectId)}
        probability={probability}
        impact={impact}
        onProbabilityChange={setProbability}
        onImpactChange={setImpact}
        drawerError={drawerError}
        types={types}
        riskType={riskType}
        formTitle={formTitle}
        formLevel={formLevel}
        formStatus={formStatus}
        formProjectId={formProjectId}
        formDueDate={formDueDate}
        formOwner={formOwner}
        formMitigation={formMitigation}
        formDesc={formDesc}
        onRiskTypeChange={setRiskType}
        onTitleChange={setFormTitle}
        onLevelChange={setFormLevel}
        onStatusChange={setFormStatus}
        onProjectIdChange={setFormProjectId}
        onDueDateChange={setFormDueDate}
        onOwnerChange={setFormOwner}
        onMitigationChange={setFormMitigation}
        onDescChange={setFormDesc}
        onSave={handleSave}
        onDelete={handleDelete}
        onClose={() => setDrawerOpen(false)}
        onDerived={handleRiskDerived}
        onLinksLoaded={handleLinksLoaded}
        onNavigatePath={onNavigatePath}
      />

      {pendingClose ? (
        <UnclosedLinksConfirmDialog
          open
          entityType="risk"
          unclosedLinks={pendingClose.unclosedLinks}
          relationByLinkId={linkRelations}
          busy={busy}
          onCancel={() => setPendingClose(null)}
          onForceClose={() => {
            const { riskId, payload } = pendingClose;
            void submitRiskUpdate(riskId, { ...payload, forceClose: true });
          }}
          onNavigatePath={onNavigatePath}
        />
      ) : null}
    </section>
  );
}
