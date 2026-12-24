import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Checkbox,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkbenchPageHeader,
} from '@soundworkbench/workbench-kit/patterns';
import {
  CollectionView,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionFilterValues,
  type CollectionViewPreset,
} from '@soundworkbench/workbench-kit';
import { ChevronDown, ChevronRight, Plus } from 'lucide-react';
import {
  IPD_REQ_LAYERS,
  IPD_REQ_LAYER_LABELS,
  IPD_REQ_PRIORITIES,
  IPD_REQ_SOURCES,
  IPD_REQ_STATUSES,
  pendingAcceptance,
  requirementStatusLabel,
  type IpdReqPriority,
  type IpdReqStatus,
  type IpdRequirementCreateInput,
  type IpdRequirementListFilter,
  type IpdRequirementListResponse,
  type IpdRequirementRecord,
  type IpdRequirementUpdateInput,
} from '../../shared/ipd-ops/index';
import { errorText } from '../api/feedback';
import { getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { useListPage } from '../ui/useListPage';
import {
  createIpdRequirementApi,
  deleteIpdRequirementApi,
  fetchIpdRequirements,
  updateIpdRequirementApi,
} from './ipdOpsApi';
import { LedgerFooter, useIpdWave2bStyles } from './ipdWave2bStyles';
import { RequirementsDrawer } from './RequirementsDrawer';
import { computeOutlineNumbers, computeTreeGuides, TreeGuidesOverlay } from './TaskWbsTable';

export interface IpdProjectOption {
  projectId: string;
  projectName?: string;
  productLine?: string;
}

type ReqViewScope = 'all' | 'pending' | 'active' | 'acceptance' | 'released';

const REQ_COLUMNS: readonly CollectionColumnOption<IpdRequirementRecord>[] = [
  { key: 'title', label: '需求标题', primary: true, locked: true },
  { key: 'project', label: '所属项目' },
  { key: 'reqLayer', label: '层级' },
  { key: 'source', label: '来源' },
  { key: 'priority', label: '优先级' },
  { key: 'status', label: '状态' },
  { key: 'linkedTaskCount', label: '关联任务' },
  { key: 'owner', label: '负责人' },
];
const DEFAULT_VISIBLE_COLUMNS = REQ_COLUMNS.map((c) => c.key);

function matchesViewScope(item: IpdRequirementRecord, scope: ReqViewScope): boolean {
  if (scope === 'pending') return item.status === '待评审';
  if (scope === 'active') return item.status === '已规划' || item.status === '开发中' || item.status === '已验证';
  if (scope === 'acceptance') return item.status === pendingAcceptance;
  if (scope === 'released') return item.status === '已发布';
  return true;
}

const REQ_PRIORITY_TONE: Record<IpdReqPriority, 'danger' | 'warn' | 'quiet'> = {
  P0: 'danger',
  P1: 'warn',
  P2: 'quiet',
};

const REQ_STATUS_TONE: Record<IpdReqStatus, 'ok' | 'info' | 'warn' | 'quiet'> = {
  待评审: 'warn',
  已规划: 'quiet',
  开发中: 'info',
  已验证: 'info',
  pending_requester_acceptance: 'warn',
  已发布: 'ok',
};

function stopClick(event: React.MouseEvent) {
  event.stopPropagation();
}

function projectLabelFor(projectId: string | null | undefined, map: Map<string, string>): string {
  return formatProjectDisplayName(projectId, projectId ? map.get(projectId) : undefined);
}

export interface RequirementsViewProps {
  projectId?: string;
  projectOptions?: IpdProjectOption[];
  readOnly?: boolean;
  embedded?: boolean;
  initialData?: IpdRequirementListResponse;
  onFetchRequirements?: (filter: IpdRequirementListFilter) => Promise<IpdRequirementListResponse>;
  onCreateRequirement?: (input: IpdRequirementCreateInput) => Promise<IpdRequirementRecord>;
  onUpdateRequirement?: (id: number, input: IpdRequirementUpdateInput) => Promise<IpdRequirementRecord>;
  onDeleteRequirement?: (id: number, lockVersion?: number) => Promise<{ deletedId: number }>;
}

interface ReqTreeNode {
  item: IpdRequirementRecord;
  children: IpdRequirementRecord[];
}

export function RequirementsView({
  projectId,
  projectOptions = [],
  readOnly = false,
  embedded = false,
  initialData,
  onFetchRequirements = fetchIpdRequirements,
  onCreateRequirement = createIpdRequirementApi,
  onUpdateRequirement = updateIpdRequirementApi,
  onDeleteRequirement = deleteIpdRequirementApi,
}: RequirementsViewProps) {
  useIpdWave2bStyles();
  const swrScopeKey = useSwrScopeKey();
  const useDefaultFetcher = onFetchRequirements === fetchIpdRequirements;
  const cacheKey = `ipd:requirements:${projectId || 'all'}`;
  const initialCached = !initialData && useDefaultFetcher
    ? getCached<IpdRequirementListResponse>(swrScopeKey, cacheKey)
    : undefined;
  const [data, setData] = useState<IpdRequirementListResponse | null>(initialData ?? initialCached ?? null);
  const [loading, setLoading] = useState(!initialData && !initialCached);
  const hasDataRef = useRef(Boolean(initialData || initialCached));
  hasDataRef.current = Boolean(data);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [viewScope, setViewScope] = useState<ReqViewScope>('all');
  const [query, setQuery] = useState('');
  const [layerFilter, setLayerFilter] = useState<string[]>([]);
  const [sourceFilter, setSourceFilter] = useState<string[]>([]);
  const [priorityFilter, setPriorityFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [projectFilter, setProjectFilter] = useState<string[]>(projectId ? [projectId] : []);
  const [visibleColumnKeys, setVisibleColumnKeys] = useState<readonly string[]>(DEFAULT_VISIBLE_COLUMNS);
  const [collapsedIds, setCollapsedIds] = useState<Set<number>>(() => new Set());
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [hoveredRowKey, setHoveredRowKey] = useState<string | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerSession, setDrawerSession] = useState(0);
  const [editing, setEditing] = useState<IpdRequirementRecord | null>(null);

  const projectMap = useMemo(
    () => new Map(projectOptions.map((p) => [p.projectId, p.projectName || p.projectId])),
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
            () => onFetchRequirements(projectId ? { projectId } : {}),
            { forceRefresh },
          )
        : await onFetchRequirements(projectId ? { projectId } : {});
      setData(res);
    } catch (err) {
      setErrorMsg(errorText(err, '加载需求列表失败'));
    } finally {
      setLoading(false);
    }
  }, [cacheKey, onFetchRequirements, projectId, swrScopeKey, useDefaultFetcher]);

  useEffect(() => {
    if (!initialData) void loadList(false);
  }, [initialData, loadList]);

  const allItems = data?.items ?? [];

  const scopedBaseItems = useMemo(
    () => allItems.filter((item) => matchesViewScope(item, viewScope)),
    [allItems, viewScope],
  );

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return scopedBaseItems.filter((item) => {
      if (layerFilter.length && !layerFilter.includes(item.reqLayer)) return false;
      if (sourceFilter.length && !sourceFilter.includes(item.source)) return false;
      if (priorityFilter.length && !priorityFilter.includes(item.priority)) return false;
      if (statusFilter.length && !statusFilter.includes(item.status)) return false;
      if (projectFilter.length && !projectFilter.includes(item.projectId ?? '')) return false;
      if (q) {
        const hay = `${item.reqCode} ${item.title} ${item.ownerName} ${item.description} ${projectLabelFor(item.projectId, projectMap)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [scopedBaseItems, layerFilter, sourceFilter, priorityFilter, statusFilter, projectFilter, query, projectMap]);

  const roots = useMemo<ReqTreeNode[]>(() => {
    const byId = new Map(filteredItems.map((r) => [r.id, r]));
    const childMap = new Map<number, IpdRequirementRecord[]>();
    const top: IpdRequirementRecord[] = [];
    for (const item of filteredItems) {
      if (item.parentReqId && byId.has(item.parentReqId) && item.parentReqId !== item.id) {
        const list = childMap.get(item.parentReqId) ?? [];
        list.push(item);
        childMap.set(item.parentReqId, list);
      } else {
        top.push(item);
      }
    }
    return top.map((item) => ({ item, children: childMap.get(item.id) ?? [] }));
  }, [filteredItems]);

  const filterKey = JSON.stringify({ viewScope, query, layerFilter, sourceFilter, priorityFilter, statusFilter, projectFilter });
  const { rows: pagedRoots, offset, pagination } = useListPage(roots, '需求列表分页', filterKey, 20);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [filterKey, offset]);

  const visibleFlat = useMemo(() => {
    const out: Array<{ item: IpdRequirementRecord; depth: 0 | 1; childCount: number }> = [];
    for (const node of pagedRoots) {
      out.push({ item: node.item, depth: 0, childCount: node.children.length });
      if (node.children.length > 0 && !collapsedIds.has(node.item.id)) {
        for (const child of node.children) {
          out.push({ item: child, depth: 1, childCount: 0 });
        }
      }
    }
    return out;
  }, [pagedRoots, collapsedIds]);

  const outlineNos = useMemo(
    () => computeOutlineNumbers(visibleFlat.map((r) => r.depth)),
    [visibleFlat],
  );
  const guideInfos = useMemo(
    () => computeTreeGuides(visibleFlat.map((r) => ({ depth: r.depth, rowKey: String(r.item.id) }))),
    [visibleFlat],
  );

  const resetFilters = () => {
    setQuery('');
    setLayerFilter([]);
    setSourceFilter([]);
    setPriorityFilter([]);
    setStatusFilter([]);
    if (!projectId) setProjectFilter([]);
  };

  const allSelected = visibleFlat.length > 0 && visibleFlat.every((r) => selectedIds.has(r.item.id));
  const toggleSelectAll = (checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const row of visibleFlat) {
        if (checked) next.add(row.item.id);
        else next.delete(row.item.id);
      }
      return next;
    });
  };
  const toggleSelectRow = (id: number, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const openCreate = () => {
    setEditing(null);
    setDrawerSession((n) => n + 1);
    setDrawerOpen(true);
  };

  const openEdit = (item: IpdRequirementRecord) => {
    setEditing(item);
    setDrawerSession((n) => n + 1);
    setDrawerOpen(true);
  };

  const handleCreated = (created: IpdRequirementRecord) => {
    setData((prev) => prev ? { ...prev, total: prev.total + 1, items: [created, ...prev.items] } : prev);
    invalidateSwr('ipd:requirements');
    if (!initialData) void loadList(true);
  };

  const handleUpdated = (updated: IpdRequirementRecord) => {
    setData((prev) => prev ? { ...prev, items: prev.items.map((x) => (x.id === updated.id ? updated : x)) } : prev);
    invalidateSwr('ipd:requirements');
    if (!initialData) void loadList(true);
  };

  const handleDeleted = (deletedId: number) => {
    setData((prev) => prev ? { ...prev, total: Math.max(0, prev.total - 1), items: prev.items.filter((x) => x.id !== deletedId) } : prev);
    setSelectedIds((prev) => {
      if (!prev.has(deletedId)) return prev;
      const next = new Set(prev);
      next.delete(deletedId);
      return next;
    });
    invalidateSwr('ipd:requirements');
    if (!initialData) void loadList(true);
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

  const collectionViews = useMemo<CollectionViewPreset<IpdRequirementRecord>[]>(() => [
    { id: 'all', label: '全部需求', count: allItems.length },
    { id: 'pending', label: '待评审', count: allItems.filter((r) => matchesViewScope(r, 'pending')).length },
    { id: 'active', label: '进行中', count: allItems.filter((r) => matchesViewScope(r, 'active')).length },
    { id: 'acceptance', label: '待验收', count: allItems.filter((r) => matchesViewScope(r, 'acceptance')).length },
    { id: 'released', label: '已发布', count: allItems.filter((r) => matchesViewScope(r, 'released')).length },
  ], [allItems]);

  const collectionFilters = useMemo<CollectionFilterDef<IpdRequirementRecord>[]>(() => {
    const defs: CollectionFilterDef<IpdRequirementRecord>[] = [
      {
        key: 'layer',
        label: '层级',
        pinned: true,
        options: IPD_REQ_LAYERS.map((value) => ({
          value,
          label: IPD_REQ_LAYER_LABELS[value],
          count: scopedBaseItems.filter((r) => r.reqLayer === value).length,
        })),
      },
      {
        key: 'source',
        label: '来源',
        pinned: true,
        options: IPD_REQ_SOURCES.map((value) => ({
          value,
          label: value,
          count: scopedBaseItems.filter((r) => r.source === value).length,
        })),
      },
      {
        key: 'priority',
        label: '优先级',
        pinned: true,
        options: IPD_REQ_PRIORITIES.map((value) => ({
          value,
          label: value,
          count: scopedBaseItems.filter((r) => r.priority === value).length,
        })),
      },
      {
        key: 'status',
        label: '状态',
        pinned: true,
        options: IPD_REQ_STATUSES.map((value) => ({
          value,
          label: requirementStatusLabel(value),
          count: scopedBaseItems.filter((r) => r.status === value).length,
        })),
      },
    ];
    if (!projectId && projectFacetOptions.length > 0) {
      defs.push({
        key: 'project',
        label: '项目',
        pinned: true,
        searchable: true,
        options: projectFacetOptions,
      });
    }
    return defs;
  }, [projectFacetOptions, projectId, scopedBaseItems]);

  const collectionFilterValues: CollectionFilterValues = {
    ...(layerFilter.length ? { layer: layerFilter } : {}),
    ...(sourceFilter.length ? { source: sourceFilter } : {}),
    ...(priorityFilter.length ? { priority: priorityFilter } : {}),
    ...(statusFilter.length ? { status: statusFilter } : {}),
    ...(!projectId && projectFilter.length ? { project: projectFilter } : {}),
  };

  const handleCollectionFiltersChange = (next: CollectionFilterValues) => {
    setLayerFilter([...(next.layer ?? [])]);
    setSourceFilter([...(next.source ?? [])]);
    setPriorityFilter([...(next.priority ?? [])]);
    setStatusFilter([...(next.status ?? [])]);
    if (!projectId) setProjectFilter([...(next.project ?? [])]);
  };

  const visibleColumnSet = useMemo(() => new Set([...visibleColumnKeys, 'title']), [visibleColumnKeys]);
  const visibleColumns = useMemo(() => REQ_COLUMNS.filter((col) => visibleColumnSet.has(col.key)), [visibleColumnSet]);
  const visibleItems = useMemo(() => visibleFlat.map((r) => r.item), [visibleFlat]);

  return (
    <section className={embedded ? 'rd-ipd-embedded' : 'rd-ipd-page'} data-ipd-view="requirements">
      {!embedded && (
        <WorkbenchPageHeader
          title="创意需求"
          actions={!readOnly && (
            <Button className="cs-btn--primary" data-action="new-requirement" onClick={openCreate}>
              <Plus size={14} aria-hidden />
              新建需求
            </Button>
          )}
        />
      )}

      <CollectionView<IpdRequirementRecord>
        label="需求"
        manual
        items={visibleItems}
        totalCount={filteredItems.length}
        getItemId={(item) => String(item.id)}
        views={collectionViews}
        defaultViewId="all"
        savedViews={[]}
        onViewChange={(view) => {
          const s = view.value.scope ?? view.id;
          setViewScope(
            s === 'pending' || s === 'active' || s === 'acceptance' || s === 'released' ? s : 'all',
          );
        }}
        searchable
        searchPlaceholder="搜索需求编号、标题或负责人…"
        search={query}
        onSearchChange={setQuery}
        filters={collectionFilters}
        filterValues={collectionFilterValues}
        onFilterValuesChange={handleCollectionFiltersChange}
        onClearAllFilters={resetFilters}
        columns={REQ_COLUMNS}
        visibleColumns={visibleColumnKeys}
        onVisibleColumnsChange={setVisibleColumnKeys}
        loading={loading && !data}
        loadingMessage="正在加载需求数据…"
        error={errorMsg || undefined}
        onRetry={() => void loadList(true)}
        emptyTitle="当前筛选条件下暂无需求记录"
        actions={
          embedded && !readOnly ? (
            <Button className="cs-btn--primary" size="sm" data-action="new-requirement" onClick={openCreate}>
              <Plus size={14} aria-hidden />
              新建需求
            </Button>
          ) : undefined
        }
        renderers={{
          list: () => (
            <div className="rd-ledger-table-wrap">
              <Table className="rd-ledger-table" aria-label="需求列表">
                <TableHeader>
                  <TableRow>
                    <TableHead className="rd-col-check" onClick={stopClick}>
                      <Checkbox
                        aria-label="全选需求"
                        disabled={!visibleFlat.length}
                        checked={allSelected}
                        onCheckedChange={(v) => toggleSelectAll(v === true)}
                      />
                    </TableHead>
                    {visibleColumns.map((col) => (
                      <TableHead
                        key={col.key}
                        className={col.key === 'linkedTaskCount' ? 'rd-align-right' : undefined}
                      >
                        {col.label}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleFlat.map(({ item, depth, childCount }, idx) => {
                    const isCollapsed = collapsedIds.has(item.id);
                    const rowKey = String(item.id);
                    const outlineNo = outlineNos[idx] ?? String(idx + 1);
                    const guideInfo = guideInfos[idx] ?? { hasVisibleChildren: false, stemLeft: null, passThroughs: [], elbow: null };
                    const hasToggle = depth === 0 && childCount > 0;
                    const contentPadLeft = depth === 0 ? 12 : 12 + depth * 22 + 14;
                    return (
                      <TableRow key={item.id} className={depth === 1 ? 'rd-subrow' : undefined} data-req-row={item.reqCode}
                        data-req-outline={outlineNo} data-clickable="true" onClick={() => openEdit(item)}
                        onMouseEnter={() => setHoveredRowKey(rowKey)} onMouseLeave={() => setHoveredRowKey(null)}>
                        <TableCell className="rd-col-check" onClick={stopClick}>
                          <Checkbox aria-label={`选择需求 ${item.reqCode}`} data-req-select={item.id}
                            checked={selectedIds.has(item.id)} onCheckedChange={(v) => toggleSelectRow(item.id, v === true)} />
                        </TableCell>
                        {visibleColumnSet.has('title') && (
                          <TableCell className="tree-cell rd-tree-cell" style={{ paddingLeft: 0 }}>
                            <TreeGuidesOverlay guideInfo={guideInfo} depth={depth} rowKey={rowKey} hoveredRowKey={hoveredRowKey} contentPadLeft={contentPadLeft} />
                            <div className="tree-content" style={{ paddingLeft: `${contentPadLeft}px` }}>
                              {hasToggle ? (
                                <button type="button" className="rd-tree-toggle" aria-expanded={!isCollapsed}
                                  aria-label={`${isCollapsed ? '展开' : '折叠'}子需求 ${item.title}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setCollapsedIds((prev) => { const next = new Set(prev); if (next.has(item.id)) next.delete(item.id); else next.add(item.id); return next; });
                                  }}>
                                  {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                                </button>
                              ) : null}
                              <div style={{ minWidth: 0 }}>
                                <div className="rd-cell-clamp-2" title={item.title} style={{ fontWeight: 500 }}>{item.title}</div>
                                {childCount > 0 ? <div style={{ fontSize: 11.5, color: 'var(--muted-foreground)' }}>{childCount} 项子需求</div> : null}
                              </div>
                            </div>
                          </TableCell>
                        )}
                        {visibleColumnSet.has('project') && <TableCell className="rd-col-nowrap">{projectLabelFor(item.projectId, projectMap)}</TableCell>}
                        {visibleColumnSet.has('reqLayer') && <TableCell className="rd-col-nowrap">{IPD_REQ_LAYER_LABELS[item.reqLayer]}</TableCell>}
                        {visibleColumnSet.has('source') && <TableCell className="rd-col-nowrap">{item.source}</TableCell>}
                        {visibleColumnSet.has('priority') && <TableCell className="rd-col-nowrap"><StatusPill tone={REQ_PRIORITY_TONE[item.priority]}>{item.priority}</StatusPill></TableCell>}
                        {visibleColumnSet.has('status') && <TableCell className="rd-col-nowrap"><StatusPill tone={REQ_STATUS_TONE[item.status]}>{requirementStatusLabel(item.status)}</StatusPill></TableCell>}
                        {visibleColumnSet.has('linkedTaskCount') && <TableCell className="rd-col-nowrap rd-align-right">{item.linkedTaskCount}</TableCell>}
                        {visibleColumnSet.has('owner') && <TableCell className="rd-col-nowrap">{item.ownerName || '—'}</TableCell>}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          ),
        }}
        footer={!errorMsg && !(loading && !data) ? (
          <LedgerFooter
            summary={`共 ${filteredItems.length} 条需求${selectedIds.size > 0 ? ` · 已选 ${selectedIds.size} 条` : ''}`}
            pagination={pagination}
          />
        ) : undefined}
      />

      <RequirementsDrawer
        open={drawerOpen}
        sessionKey={drawerSession}
        editing={editing}
        readOnly={readOnly}
        projectId={projectId}
        projectOptions={projectOptions}
        allItems={allItems}
        onClose={() => setDrawerOpen(false)}
        onCreateRequirement={onCreateRequirement}
        onUpdateRequirement={onUpdateRequirement}
        onDeleteRequirement={onDeleteRequirement}
        onCreated={handleCreated}
        onUpdated={handleUpdated}
        onDeleted={handleDeleted}
      />
    </section>
  );
}
