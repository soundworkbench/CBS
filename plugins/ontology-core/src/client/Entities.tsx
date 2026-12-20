import React, { useEffect, useMemo, useState } from 'react';
import {
  Badge, BatchActionBar, Button, Checkbox, DetailDrawer, Input, Label, StatusPill,
  Tabs, TabsContent, TabsList, TabsTrigger, WorkbenchDataCard, WorkbenchDataTable,
  WorkbenchFacetFilterBar, WorkbenchHoverCard, WorkbenchLoading, WorkbenchPageTabs,
  WorkbenchPagination, WorkbenchStatCard, WorkbenchStatGrid,
  type WorkbenchColumn, type WorkbenchFacetFilterItem,
} from '@soundworkbench/workbench-kit/patterns';
import { ArrowUpRight, Database, GitBranch, Image, Inbox, Lock, RefreshCw, Unlock } from 'lucide-react';
import {
  ENTITY_TYPES,
  type DirectoryEntity, type Entity360, type Entity360Relation, type EvidenceGrade,
  type LockedNode, type OntologyEntity, type Page, type SyncRun,
} from '../contracts';
import type { Session } from './conflict-action';
import { createOntologyApi, type WorkbenchApi } from './host-api';
import { pendingCount, peekPending } from './adapters';
import { countQuery, directoryQuery, latestSyncQuery, lockedEntitiesQuery } from './queries';
import {
  attributeLabel, formatEntityType, formatRelation, formatSelection,
  formatSource, formatTerm, ontologyWords,
} from './i18n';
import { buildOwnerLineOptions, formatOwnerLine } from './owner-lines';
import { ConflictStatus, EntityStatus, EvidenceGradePill, useVisibleColumns } from './TableControls';
import { AuditRows, ReadFailure, failureMessage, listAllLockedNodes, useResource } from './resources';

export const CORE_MATRIX_ENTITY_TYPES = [
  'product_model',
  'cbb_module',
  'rd_project',
  'business_case',
  'hardware_baseline',
  'test_station',
  'failure_case',
  'metric_definition',
  'industry_scenario',
] as const;

type DirectoryView = 'overview' | 'list' | 'graph';

type DirectoryFilters = {
  keyword: string;
  entity_types: string[];
  owner_lines: string[];
  statuses: string[];
};

const EMPTY_FILTERS: DirectoryFilters = {
  keyword: '',
  entity_types: [],
  owner_lines: [],
  statuses: [],
};

const UNASSIGNED_LINE = '__unassigned__';

type EntityProps = {
  api: WorkbenchApi; session?: Session; chinese: boolean; refresh: number; retry(): void; open(id: string): void;
};

type PanoramaProps = EntityProps & { queue(): void };

function deriveEntityEvidenceGrade(entity: DirectoryEntity, isLocked: boolean): EvidenceGrade {
  if (isLocked && entity.status === 'active') return 'constitution_proved';
  if (entity.status === 'active') return 'certified_rule';
  return 'empirical_estimate';
}

interface GraphNode {
  id: string;
  entityId?: string;
  level: 0 | 1 | 2 | 3;
  x: number;
  y: number;
  typeLabel: string;
  title: string;
  meta: string;
  hasConflict: boolean;
}

interface GraphEdge {
  id: string;
  from: string;
  to: string;
  label: string;
}

function buildLineageGraph(
  focus: DirectoryEntity,
  detail: Entity360 | undefined,
  chinese: boolean,
  words: ReturnType<typeof ontologyWords>,
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const openConflictCount = detail?.open_conflicts?.length ?? 0;

  const focusNodeId = `focus:${focus.entity_id}`;
  const incoming = (detail?.incoming_relations ?? []).slice(0, 3);
  const outgoing = (detail?.outgoing_relations ?? []).slice(0, 3);
  const crosswalks = (detail?.crosswalks ?? []).slice(0, 3);

  const stackY = (index: number, count: number) => {
    if (count <= 1) return 118;
    const gap = Math.min(92, Math.floor(220 / Math.max(count - 1, 1)));
    const start = Math.max(16, 118 - Math.floor(((count - 1) * gap) / 2));
    return start + index * gap;
  };

  if (incoming.length > 0) {
    incoming.forEach((rel, index) => {
      const id = `in:${rel.from_entity_id}:${index}`;
      nodes.push({
        id,
        entityId: rel.from_entity_id,
        level: 0,
        x: 16,
        y: stackY(index, incoming.length),
        typeLabel: words.graphLevelUpstream,
        title: rel.from_display_name || rel.from_canonical_code || words.missingEntity,
        meta: rel.from_canonical_code || formatRelation(rel.relation_type, chinese),
        hasConflict: false,
      });
      edges.push({
        id: `e:${id}:${focusNodeId}`,
        from: id,
        to: focusNodeId,
        label: formatRelation(rel.relation_type, chinese),
      });
    });
  } else {
    const lineNodeId = `line:${focus.owner_line ?? UNASSIGNED_LINE}`;
    nodes.push({
      id: lineNodeId,
      level: 0,
      x: 16,
      y: 118,
      typeLabel: words.owner,
      title: formatOwnerLine(focus.owner_line, chinese),
      meta: words.graphLevelUpstream,
      hasConflict: false,
    });
    edges.push({
      id: `e:${lineNodeId}:${focusNodeId}`,
      from: lineNodeId,
      to: focusNodeId,
      label: words.owner,
    });
  }

  nodes.push({
    id: focusNodeId,
    entityId: focus.entity_id,
    level: 1,
    x: 224,
    y: 118,
    typeLabel: formatEntityType(focus.entity_type, chinese),
    title: focus.display_name,
    meta: focus.canonical_code,
    hasConflict: openConflictCount > 0,
  });

  outgoing.forEach((rel, index) => {
    const id = `out:${rel.to_entity_id}:${index}`;
    nodes.push({
      id,
      entityId: rel.to_entity_id,
      level: 2,
      x: 432,
      y: stackY(index, outgoing.length),
      typeLabel: words.graphLevelDownstream,
      title: rel.to_display_name || rel.to_canonical_code || words.missingEntity,
      meta: rel.to_canonical_code || formatRelation(rel.relation_type, chinese),
      hasConflict: false,
    });
    edges.push({
      id: `e:${focusNodeId}:${id}`,
      from: focusNodeId,
      to: id,
      label: formatRelation(rel.relation_type, chinese),
    });
  });

  crosswalks.forEach((cw, index) => {
    const id = `cw:${cw.id}`;
    const anchor = outgoing[index] ? `out:${outgoing[index]!.to_entity_id}:${index}` : focusNodeId;
    nodes.push({
      id,
      entityId: focus.entity_id,
      level: 3,
      x: 640,
      y: stackY(index, crosswalks.length),
      typeLabel: formatSource(cw.source_system, chinese),
      title: cw.native_id,
      meta: cw.is_primary ? words.primary : words.alias,
      hasConflict: openConflictCount > 0 && index === 0,
    });
    edges.push({
      id: `e:${anchor}:${id}`,
      from: anchor,
      to: id,
      label: words.graphLevelMapping,
    });
  });

  return { nodes, edges };
}

export function EntityDirectory({ api, session, chinese, refresh, retry, open, queue }: PanoramaProps) {
  const words = ontologyWords(chinese);
  const ontology = useMemo(() => createOntologyApi(api), [api]);
  const [view, setView] = useState<DirectoryView>('overview');
  const [preview, setPreview] = useState<string>();
  const [filters, setFilters] = useState<DirectoryFilters>(EMPTY_FILTERS);
  const [offset, setOffset] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchSaving, setBatchSaving] = useState(false);
  const [batchNotice, setBatchNotice] = useState<{ kind: 'status' | 'alert'; text: string } | null>(null);
  const [focusEntityId, setFocusEntityId] = useState<string>();
  const [selectedGraphNodeId, setSelectedGraphNodeId] = useState<string>();
  const [conflictOverlay, setConflictOverlay] = useState(false);

  const isAdmin = Boolean(session?.actor?.roles?.includes('root'));
  const canBatch = isAdmin || Boolean(session?.actor?.roles?.includes('ontology_steward'));

  const serverFilterParams = useMemo(() => {
    const params: Record<string, string> = {};
    if (filters.keyword.trim()) params.keyword = filters.keyword.trim();
    if (filters.entity_types.length === 1) params.entity_type = filters.entity_types[0]!;
    if (filters.owner_lines.length === 1) params.owner_line = filters.owner_lines[0]!;
    if (filters.statuses.length === 1) params.status = filters.statuses[0]!;
    return params;
  }, [filters]);

  const hasActiveFilters = Boolean(
    filters.keyword.trim() ||
    filters.entity_types.length > 0 ||
    filters.owner_lines.length > 0 ||
    filters.statuses.length > 0,
  );
  const hasServerFilters = Object.keys(serverFilterParams).length > 0;

  const page = useResource<Page<DirectoryEntity>>(
    api,
    'listEntities',
    { ...directoryQuery, offset, ...serverFilterParams },
    refresh,
    chinese,
  );
  const overall = useResource<Page<DirectoryEntity>>(
    api,
    'listEntities',
    hasServerFilters ? countQuery : null,
    refresh,
    chinese,
  );
  const pending = useResource(api, 'pendingCount', {}, refresh, chinese, pendingCount);
  const mappings = useResource<Page<unknown>>(api, 'listCrosswalk', countQuery, refresh, chinese);
  const sync = useResource<Page<SyncRun>>(api, 'listSyncRuns', latestSyncQuery, refresh, chinese);
  const lockedPage = useResource<Page<LockedNode>>(api, 'listLockedNodes', lockedEntitiesQuery, refresh, chinese, listAllLockedNodes);

  const lockedItems = useMemo(
    () => (Array.isArray(lockedPage?.data?.items) ? lockedPage.data.items.filter(item => item.active) : []),
    [lockedPage?.data?.items],
  );
  const lockedKeys = useMemo(
    () => new Set(lockedItems.map(item => item.target_key.toLowerCase())),
    [lockedItems],
  );

  const syncItems = Array.isArray(sync?.data?.items) ? sync.data.items : null;
  const latest = syncItems?.[0];
  const rawEntityItems = Array.isArray(page?.data?.items) ? page.data.items : null;

  const visibleEntities = useMemo(() => {
    if (!rawEntityItems) return null;
    return rawEntityItems.filter(row => {
      if (filters.entity_types.length > 1 && !filters.entity_types.includes(row.entity_type)) return false;
      if (filters.owner_lines.length > 1 && (!row.owner_line || !filters.owner_lines.includes(row.owner_line))) return false;
      if (filters.statuses.length > 1 && !filters.statuses.includes(row.status)) return false;
      return true;
    });
  }, [rawEntityItems, filters.entity_types, filters.owner_lines, filters.statuses]);

  const activeFocusEntity = useMemo(() => {
    const list = visibleEntities ?? [];
    if (!list.length) return undefined;
    return list.find(item => item.entity_id === focusEntityId) ?? list[0];
  }, [visibleEntities, focusEntityId]);

  const graphDetail = useResource<Entity360>(
    api,
    'getEntity360',
    view === 'graph' && activeFocusEntity ? { entity_id: activeFocusEntity.entity_id } : null,
    refresh,
    chinese,
  );

  const failure = [overall, pending, mappings, sync].find(result => result?.error);
  const total = (hasServerFilters ? overall : page)?.data?.total;

  const ownerLineOptions = useMemo(() => {
    const observed = new Set<string>();
    for (const row of rawEntityItems ?? []) {
      if (row.owner_line) observed.add(row.owner_line);
    }
    for (const selected of filters.owner_lines) {
      if (selected.trim()) observed.add(selected.trim());
    }
    return buildOwnerLineOptions(observed, chinese);
  }, [rawEntityItems, filters.owner_lines, chinese]);

  function updateFilters(updater: (prev: DirectoryFilters) => DirectoryFilters) {
    setOffset(0);
    setSelectedIds([]);
    setBatchNotice(null);
    setFilters(updater);
  }

  function resetFilters() {
    setOffset(0);
    setSelectedIds([]);
    setBatchNotice(null);
    setFilters(EMPTY_FILTERS);
  }

  function drillToList(next: Partial<DirectoryFilters>) {
    setOffset(0);
    setSelectedIds([]);
    setBatchNotice(null);
    setFilters(prev => ({
      ...prev,
      owner_lines: next.owner_lines ?? [],
      entity_types: next.entity_types ?? [],
    }));
    setView('list');
  }

  const isRowLocked = (row: DirectoryEntity) =>
    (row.entity_id ? lockedKeys.has(row.entity_id.toLowerCase()) : false) ||
    (row.canonical_code ? lockedKeys.has(row.canonical_code.toLowerCase()) : false);

  const selectedRows = useMemo(() => {
    const list = visibleEntities ?? [];
    const selectedSet = new Set(selectedIds);
    return list.filter(row => selectedSet.has(row.entity_id));
  }, [visibleEntities, selectedIds]);

  const allChecked = Boolean(visibleEntities && visibleEntities.length > 0 && selectedRows.length === visibleEntities.length);
  const someChecked = selectedRows.length > 0 && !allChecked;

  async function handleBatchLock(active: boolean) {
    if (!isAdmin || batchSaving || !selectedRows.length) return;
    setBatchSaving(true);
    setBatchNotice(null);
    try {
      for (const row of selectedRows) {
        const existingLock = lockedItems.find(
          item => item.target_key.toLowerCase() === row.entity_id.toLowerCase()
            || item.target_key.toLowerCase() === row.canonical_code.toLowerCase(),
        );
        if (active && !existingLock) {
          await ontology.setNodeLock({
            target_kind: 'entity',
            target_key: row.entity_id,
            active: true,
            lock_reason: words.batchLock,
          });
        } else if (!active && existingLock) {
          await ontology.setNodeLock({
            target_kind: 'entity',
            target_key: existingLock.target_key,
            active: false,
            lock_version: existingLock.lock_version,
          });
        }
      }
      setSelectedIds([]);
      setBatchNotice({ kind: 'status', text: active ? words.batchLockDone : words.batchUnlockDone });
      retry();
    } catch (error) {
      const err = failureMessage(error, chinese, words);
      setBatchNotice({ kind: 'alert', text: err.message });
    } finally {
      setBatchSaving(false);
    }
  }

  const baseColumns: WorkbenchColumn<DirectoryEntity>[] = [
    ...(canBatch ? [{
      key: 'select',
      hideable: false,
      header: (
        <Checkbox
          aria-label={words.selectPage}
          disabled={batchSaving || !(visibleEntities && visibleEntities.length)}
          checked={allChecked ? true : someChecked ? 'indeterminate' : false}
          onCheckedChange={checked => {
            setSelectedIds(checked === true ? (visibleEntities ?? []).map(row => row.entity_id) : []);
          }}
        />
      ),
      cell: (row: DirectoryEntity) => (
        <span onClick={event => event.stopPropagation()}>
          <Checkbox
            aria-label={`${words.selectRow} ${row.display_name}`}
            disabled={batchSaving}
            checked={selectedIds.includes(row.entity_id)}
            onCheckedChange={checked => {
              setSelectedIds(prev => (
                checked === true
                  ? (prev.includes(row.entity_id) ? prev : [...prev, row.entity_id])
                  : prev.filter(item => item !== row.entity_id)
              ));
            }}
          />
        </span>
      ),
    }] : []),
    {
      key: 'name',
      header: words.name,
      hideable: false,
      cell: row => (
        <div className="ont-entity-cell">
          <span className="ont-thumb-slot" aria-hidden="true">
            <Image size={15} />
          </span>
          <div className="ont-entity-cell-text">
            <WorkbenchHoverCard
              disabled={Boolean(preview)}
              align="start"
              trigger={
                <button
                  type="button"
                  data-entity={row.entity_id}
                  data-open-full={row.entity_id}
                  className="ont-entity-link"
                  onClick={event => {
                    event.stopPropagation();
                    open(row.entity_id);
                  }}
                >
                  <strong>{row.display_name}</strong>
                  <ArrowUpRight size={13} className="ont-entity-link-icon" aria-hidden />
                </button>
              }
            >
              <strong>{row.display_name}</strong>
              <p>{row.canonical_code} · {formatEntityType(row.entity_type, chinese)} · {formatOwnerLine(row.owner_line, chinese)}</p>
            </WorkbenchHoverCard>
            <span className="ont-entity-sub">{formatEntityType(row.entity_type, chinese)} · {formatOwnerLine(row.owner_line, chinese)}</span>
          </div>
        </div>
      ),
    },
    { key: 'code', header: words.code, cell: row => <code className="ont-mono">{row.canonical_code}</code> },
    { key: 'type', header: words.entityType, cell: row => formatEntityType(row.entity_type, chinese) },
    { key: 'owner', header: words.owner, cell: row => formatOwnerLine(row.owner_line, chinese) },
    {
      key: 'status',
      header: words.governanceStatus,
      cell: row => {
        const locked = isRowLocked(row);
        return (
          <div className="ont-cell-summary">
            <EntityStatus status={row.status} chinese={chinese} />
            <EvidenceGradePill grade={deriveEntityEvidenceGrade(row, locked)} chinese={chinese} />
            {locked && <StatusPill tone="warn">{words.nodeLocked}</StatusPill>}
          </div>
        );
      },
    },
  ];

  const { columns, toggle } = useVisibleColumns<DirectoryEntity>(chinese, baseColumns);

  // Coverage Matrix aggregation (Overview view)
  const matrixCols = useMemo(() => {
    if (filters.entity_types.length > 0) {
      const matched = CORE_MATRIX_ENTITY_TYPES.filter(type => filters.entity_types.includes(type));
      if (matched.length > 0) return matched;
    }
    return [...CORE_MATRIX_ENTITY_TYPES];
  }, [filters.entity_types]);

  const matrixRows = useMemo(() => {
    const countsByLine = new Map<string, { total: number; byType: Map<string, number> }>();
    for (const row of visibleEntities ?? []) {
      const lineKey = row.owner_line?.trim() || UNASSIGNED_LINE;
      const entry = countsByLine.get(lineKey) ?? { total: 0, byType: new Map<string, number>() };
      entry.total += 1;
      entry.byType.set(row.entity_type, (entry.byType.get(row.entity_type) ?? 0) + 1);
      countsByLine.set(lineKey, entry);
    }
    const rows = Array.from(countsByLine, ([lineKey, data]) => ({
      lineKey,
      label: lineKey === UNASSIGNED_LINE ? words.noOwner : formatOwnerLine(lineKey, chinese),
      total: data.total,
      byType: data.byType,
    }));
    rows.sort((a, b) => {
      if (a.lineKey === UNASSIGNED_LINE) return 1;
      if (b.lineKey === UNASSIGNED_LINE) return -1;
      return b.total - a.total;
    });
    return rows;
  }, [visibleEntities, chinese, words.noOwner]);

  const maxLineTotal = useMemo(
    () => Math.max(1, ...matrixRows.map(row => row.total)),
    [matrixRows],
  );

  // Lineage graph model (Graph view)
  const lineage = useMemo(() => {
    if (!activeFocusEntity) return null;
    return buildLineageGraph(activeFocusEntity, graphDetail?.data, chinese, words);
  }, [activeFocusEntity, graphDetail?.data, chinese, words]);

  const activeGraphNode = useMemo(() => {
    if (!lineage || !lineage.nodes.length) return undefined;
    return lineage.nodes.find(node => node.id === selectedGraphNodeId)
      ?? lineage.nodes.find(node => node.level === 1)
      ?? lineage.nodes[0];
  }, [lineage, selectedGraphNodeId]);

  const connectedGraphNodeIds = useMemo(() => {
    const ids = new Set<string>();
    if (!activeGraphNode || !lineage) return ids;
    ids.add(activeGraphNode.id);
    for (const edge of lineage.edges) {
      if (edge.from === activeGraphNode.id || edge.to === activeGraphNode.id) {
        ids.add(edge.from);
        ids.add(edge.to);
      }
    }
    return ids;
  }, [activeGraphNode, lineage]);

  const facets: WorkbenchFacetFilterItem[] = [
    {
      key: 'owner_line',
      title: words.owner,
      value: filters.owner_lines,
      onChange: next => updateFilters(prev => ({ ...prev, owner_lines: next })),
      options: ownerLineOptions,
      searchPlaceholder: chinese ? '搜索产品线…' : 'Search product line…',
      emptyLabel: chinese ? '没有匹配项' : 'No matches',
      clearLabel: chinese ? '清除筛选' : 'Clear filter',
    },
    {
      key: 'entity_type',
      title: words.entityType,
      value: filters.entity_types,
      onChange: next => updateFilters(prev => ({ ...prev, entity_types: next })),
      options: ENTITY_TYPES.map(value => ({ value, label: formatEntityType(value, chinese) })),
      searchPlaceholder: chinese ? '搜索实体类型…' : 'Search entity type…',
      emptyLabel: chinese ? '没有匹配项' : 'No matches',
      clearLabel: chinese ? '清除筛选' : 'Clear filter',
    },
    {
      key: 'status',
      title: words.governanceStatus,
      value: filters.statuses,
      onChange: next => updateFilters(prev => ({ ...prev, statuses: next })),
      options: ['active', 'inactive', 'draft', 'archived'].map(value => ({
        value,
        label: formatTerm(value, chinese),
      })),
      searchPlaceholder: chinese ? '搜索状态…' : 'Search status…',
      emptyLabel: chinese ? '没有匹配项' : 'No matches',
      clearLabel: chinese ? '清除筛选' : 'Clear filter',
    },
  ];

  const toolbarActions = (
    <>
      {view === 'list' && toggle}
      {view === 'graph' && (
        <Button
          size="sm"
          variant={conflictOverlay ? 'default' : 'outline'}
          aria-pressed={conflictOverlay}
          onClick={() => setConflictOverlay(prev => !prev)}
        >
          {words.graphConflictOverlay}
        </Button>
      )}
      <Button size="sm" variant="outline" onClick={retry}>
        <RefreshCw size={15} aria-hidden />
        {words.refresh}
      </Button>
    </>
  );

  const filterBar = (
    <WorkbenchFacetFilterBar
      aria-label={words.directory}
      search={{
        'aria-label': words.findEntity,
        placeholder: words.findEntity,
        value: filters.keyword,
        maxLength: 250,
        onChange: event => updateFilters(prev => ({ ...prev, keyword: event.target.value })),
      }}
      facets={facets}
      hasActiveFilters={hasActiveFilters}
      onReset={resetFilters}
      resetLabel={words.resetFilters}
      actions={toolbarActions}
    />
  );

  const previewIndex = preview && visibleEntities
    ? visibleEntities.findIndex(row => row.entity_id === preview)
    : -1;
  const previewRow = previewIndex >= 0 && visibleEntities ? visibleEntities[previewIndex] : undefined;

  const matrixTemplateCols = `minmax(150px, 1.4fr) repeat(${matrixCols.length}, minmax(76px, 1fr)) minmax(72px, 0.8fr)`;

  return (
    <div className="ont-directory-root">
      <WorkbenchPageTabs<DirectoryView>
        label={words.directoryViews}
        value={view}
        onChange={next => {
          setView(next);
          setSelectedIds([]);
        }}
        items={[
          { key: 'overview', label: words.viewOverview },
          { key: 'list', label: words.viewList },
          { key: 'graph', label: words.viewGraph },
        ]}
      />

      <WorkbenchStatGrid>
        <WorkbenchStatCard icon={Database} value={total ?? '—'} label={words.entityCount} />
        <WorkbenchStatCard icon={Inbox} value={pending?.data ?? peekPending(api) ?? '—'} label={words.pending} />
        <WorkbenchStatCard icon={GitBranch} value={mappings?.data?.total ?? '—'} label={words.mappings} />
        <WorkbenchStatCard
          icon={RefreshCw}
          label={words.latestSync}
          value={latest ? formatTerm(latest.status, chinese) : syncItems ? words.noSync : '—'}
          description={
            <>
              {latest && <>{formatSource(latest.source_system, chinese)} · {new Date(latest.started_at).toLocaleString(chinese ? 'zh-CN' : 'en-US')}</>}
              {lockedKeys.size > 0 && <>{latest ? ' · ' : ''}{words.lockedCount} {lockedKeys.size}</>}
            </>
          }
        />
      </WorkbenchStatGrid>

      {failure && <ReadFailure result={failure} retry={retry} chinese={chinese} />}
      {batchNotice && (
        <p className="ont-notice" role={batchNotice.kind === 'status' ? 'status' : 'alert'}>
          {batchNotice.text}
        </p>
      )}

      {view === 'overview' && (
        <WorkbenchDataCard
          aria-label={words.viewOverview}
          className="ont-directory"
          toolbar={filterBar}
          footerSummary={
            chinese
              ? `覆盖 ${matrixRows.length} 条产品线 × ${matrixCols.length} 类核心实体`
              : `${matrixRows.length} product lines × ${matrixCols.length} core entity types`
          }
          footer={<span className="ont-muted">{words.matrixHint}</span>}
        >
          {!page && <WorkbenchLoading message={words.loading} />}
          {page?.error && <ReadFailure result={page} retry={retry} chinese={chinese} />}
          {visibleEntities && matrixRows.length === 0 && (
            <div className="ont-matrix-empty-state">
              <p className="ont-muted">{words.noEntities}</p>
              {hasActiveFilters && (
                <Button size="sm" variant="outline" onClick={resetFilters}>{words.resetFilters}</Button>
              )}
            </div>
          )}
          {visibleEntities && matrixRows.length > 0 && (
            <div className="ont-matrix-wrap">
              <div className="ont-matrix-grid" role="grid" aria-label={words.viewOverview}>
                <div
                  className="ont-matrix-row ont-matrix-head"
                  role="row"
                  style={{ gridTemplateColumns: matrixTemplateCols }}
                >
                  <div className="ont-matrix-colhead ont-matrix-sticky" role="columnheader">{words.owner}</div>
                  {matrixCols.map(typeKey => (
                    <div key={typeKey} className="ont-matrix-colhead" role="columnheader">
                      <button
                        type="button"
                        className="ont-matrix-col-btn"
                        data-matrix-type={typeKey}
                        onClick={() => drillToList({ entity_types: [typeKey] })}
                      >
                        {formatEntityType(typeKey, chinese)}
                      </button>
                    </div>
                  ))}
                  <div className="ont-matrix-colhead ont-num-col" role="columnheader">{words.matrixTotal}</div>
                </div>
                {matrixRows.map(row => {
                  const pct = Math.max(4, Math.round((row.total / maxLineTotal) * 100));
                  return (
                    <div
                      key={row.lineKey}
                      className="ont-matrix-row"
                      role="row"
                      style={{ gridTemplateColumns: matrixTemplateCols }}
                    >
                      <div className="ont-matrix-line-cell ont-matrix-sticky" role="rowheader">
                        <button
                          type="button"
                          className="ont-matrix-line-btn"
                          data-matrix-line={row.lineKey}
                          onClick={() => drillToList({
                            owner_lines: row.lineKey === UNASSIGNED_LINE ? [] : [row.lineKey],
                          })}
                        >
                          <span className="ont-matrix-line-name">{row.label}</span>
                          <span className="ont-matrix-bar" aria-hidden="true">
                            <span className="ont-matrix-bar-fill" style={{ width: `${pct}%` }} />
                          </span>
                        </button>
                      </div>
                      {matrixCols.map(typeKey => {
                        const count = row.byType.get(typeKey) ?? 0;
                        if (count === 0) {
                          return (
                            <div key={typeKey} className="ont-matrix-gridcell" role="gridcell">
                              <span className="ont-matrix-dash">—</span>
                            </div>
                          );
                        }
                        const level = count >= 20 ? '3' : count >= 5 ? '2' : '1';
                        return (
                          <div key={typeKey} className="ont-matrix-gridcell" role="gridcell">
                            <button
                              type="button"
                              className="ont-matrix-cell"
                              data-level={level}
                              data-matrix-cell={`${row.lineKey}:${typeKey}`}
                              aria-label={`${row.label} ${formatEntityType(typeKey, chinese)} ${count}`}
                              onClick={() => drillToList({
                                owner_lines: row.lineKey === UNASSIGNED_LINE ? [] : [row.lineKey],
                                entity_types: [typeKey],
                              })}
                            >
                              <span className="ont-num">{count}</span>
                            </button>
                          </div>
                        );
                      })}
                      <div className="ont-matrix-total-cell ont-num-col" role="gridcell">
                        <strong className="ont-num">{row.total}</strong>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </WorkbenchDataCard>
      )}

      {view === 'list' && (
        <WorkbenchDataCard
          aria-label={words.directory}
          className="ont-directory"
          toolbar={filterBar}
          footerSummary={visibleEntities ? `${words.total} ${page?.data?.total ?? visibleEntities.length}` : undefined}
          footer={visibleEntities && visibleEntities.length > 0 ? <span className="ont-muted">{words.listInteractionHint}</span> : undefined}
          pagination={visibleEntities ? (
            <WorkbenchPagination
              label={words.pager}
              previous={words.previous}
              next={words.next}
              offset={offset}
              pageSize={30}
              nextOffset={page?.data?.nextOffset ?? null}
              onChange={nextOffset => {
                setSelectedIds([]);
                setOffset(nextOffset);
              }}
            />
          ) : undefined}
        >
          {!page && <WorkbenchLoading message={words.loading} />}
          {page?.error && <ReadFailure result={page} retry={retry} chinese={chinese} />}
          {visibleEntities && (
            <div onClick={event => {
              const target = event.target as HTMLElement;
              if (target.closest('button, input, a, [role="checkbox"]')) return;
              const trigger = target.closest('tr')?.querySelector<HTMLButtonElement>('[data-entity]');
              if (trigger?.dataset.entity) {
                setPreview(trigger.dataset.entity);
              }
            }}>
              <WorkbenchDataTable
                rows={visibleEntities}
                rowKey={row => row.entity_id}
                selected={row => preview === row.entity_id || selectedIds.includes(row.entity_id)}
                label={words.directory}
                empty={words.noEntities}
                pagination={null}
                columns={columns}
              />
            </div>
          )}
        </WorkbenchDataCard>
      )}

      {view === 'graph' && (
        <WorkbenchDataCard
          aria-label={words.graphTitle}
          className="ont-directory"
          toolbar={filterBar}
          footerSummary={words.graphHint}
        >
          {!page && <WorkbenchLoading message={words.loading} />}
          {page?.error && <ReadFailure result={page} retry={retry} chinese={chinese} />}
          {visibleEntities && visibleEntities.length === 0 && (
            <div className="ont-matrix-empty-state">
              <p className="ont-muted">{words.graphEmpty}</p>
            </div>
          )}
          {visibleEntities && visibleEntities.length > 0 && activeFocusEntity && lineage && (
            <div className="ont-graph-split">
              <div className="ont-graph-list" role="listbox" aria-label={words.graphFocusList}>
                <div className="ont-graph-list-head">{words.graphFocusList}</div>
                {visibleEntities.slice(0, 12).map(row => {
                  const active = row.entity_id === activeFocusEntity.entity_id;
                  return (
                    <button
                      key={row.entity_id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className="ont-graph-focus-btn"
                      data-active={active ? 'true' : undefined}
                      onClick={() => {
                        setFocusEntityId(row.entity_id);
                        setSelectedGraphNodeId(undefined);
                      }}
                    >
                      <span className="ont-graph-focus-title">{row.display_name}</span>
                      <span className="ont-graph-focus-meta">
                        <span>{formatOwnerLine(row.owner_line, chinese)}</span>
                        <span className="ont-mono">{row.canonical_code}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="ont-graph-stage">
                <div className="ont-graph-stage-bar">
                  <div className="ont-graph-stage-title">
                    <strong>{activeFocusEntity.display_name}</strong>
                    <span className="ont-muted">
                      {chinese
                        ? `4 级 · ${lineage.nodes.length} 节点`
                        : `4 levels · ${lineage.nodes.length} nodes`}
                    </span>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setPreview(activeGraphNode?.entityId ?? activeFocusEntity.entity_id)}
                  >
                    {words.graphInspect}
                  </Button>
                </div>
                <div className="ont-graph-canvas">
                  <svg
                    className="ont-graph-svg"
                    viewBox="0 0 820 320"
                    role="img"
                    aria-label={words.graphTitle}
                  >
                    {lineage.edges.map(edge => {
                      const fromNode = lineage.nodes.find(n => n.id === edge.from);
                      const toNode = lineage.nodes.find(n => n.id === edge.to);
                      if (!fromNode || !toNode) return null;
                      const x1 = fromNode.x + 156;
                      const y1 = fromNode.y + 38;
                      const x2 = toNode.x;
                      const y2 = toNode.y + 38;
                      const mx = (x1 + x2) / 2;
                      const highlighted = activeGraphNode
                        ? (edge.from === activeGraphNode.id || edge.to === activeGraphNode.id)
                        : true;
                      return (
                        <g key={edge.id} className="ont-graph-edge" data-highlighted={highlighted ? 'true' : 'false'}>
                          <path d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`} />
                          <text x={mx} y={(y1 + y2) / 2 - 6} textAnchor="middle">{edge.label}</text>
                        </g>
                      );
                    })}
                    {lineage.nodes.map(node => {
                      const selected = activeGraphNode?.id === node.id;
                      const dim = activeGraphNode ? !connectedGraphNodeIds.has(node.id) : false;
                      const conflictHl = conflictOverlay && node.hasConflict;
                      return (
                        <g
                          key={node.id}
                          role="button"
                          tabIndex={0}
                          aria-label={`${node.typeLabel} ${node.title}`}
                          aria-pressed={selected}
                          className="ont-graph-node"
                          data-node-id={node.id}
                          data-selected={selected ? 'true' : undefined}
                          data-dim={dim ? 'true' : undefined}
                          data-conflict-highlight={conflictHl ? 'true' : undefined}
                          transform={`translate(${node.x}, ${node.y})`}
                          onClick={() => setSelectedGraphNodeId(node.id)}
                          onKeyDown={event => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              setSelectedGraphNodeId(node.id);
                            }
                          }}
                        >
                          <rect className="ont-graph-node-bg" width="156" height="76" rx="8" />
                          <text className="ont-graph-node-type" x="12" y="21">{node.typeLabel}</text>
                          {conflictHl && (
                            <text className="ont-graph-node-conflict" x="144" y="21" textAnchor="end">
                              {words.matrixConflictTag}
                            </text>
                          )}
                          <text className="ont-graph-node-title" x="12" y="44">
                            {node.title.length > 14 ? node.title.slice(0, 13) + '…' : node.title}
                          </text>
                          <text className="ont-graph-node-meta" x="12" y="63">
                            {node.meta.length > 18 ? node.meta.slice(0, 17) + '…' : node.meta}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>
              </div>
            </div>
          )}
        </WorkbenchDataCard>
      )}

      {canBatch && view === 'list' && (
        <BatchActionBar
          aria-label={words.batchToolbar}
          selectedCount={selectedRows.length}
          onClear={() => setSelectedIds([])}
          selectedLabel={count => formatSelection(count, chinese)}
          clearLabel={words.clearSelection}
          drawerOpen={Boolean(preview)}
          drawerWidth="lg"
          actions={isAdmin ? (
            <>
              <Button size="sm" variant="outline" disabled={batchSaving} onClick={() => handleBatchLock(true)}>
                <Lock size={13} aria-hidden />
                {words.batchLock}
              </Button>
              <Button size="sm" variant="outline" disabled={batchSaving} onClick={() => handleBatchLock(false)}>
                <Unlock size={13} aria-hidden />
                {words.batchUnlock}
              </Button>
            </>
          ) : undefined}
        />
      )}

      <DetailDrawer
        open={Boolean(preview)}
        onOpenChange={next => { if (!next) setPreview(undefined); }}
        title={previewRow?.display_name ?? words.panorama}
        code={previewRow?.canonical_code}
        status={previewRow ? <EntityStatus status={previewRow.status} chinese={chinese} /> : undefined}
        fullDetailLabel={words.fullscreen}
        closeLabel={words.close}
        onOpenFullDetail={preview ? () => open(preview) : undefined}
        size="lg"
        onPrev={previewIndex > 0 && visibleEntities
          ? () => setPreview(visibleEntities[previewIndex - 1]?.entity_id)
          : undefined}
        onNext={previewIndex >= 0 && visibleEntities && previewIndex < visibleEntities.length - 1
          ? () => setPreview(visibleEntities[previewIndex + 1]?.entity_id)
          : undefined}
      >
        {preview && (
          <EntityPanorama
            key={preview}
            id={preview}
            preview
            api={api}
            session={session}
            chinese={chinese}
            refresh={refresh}
            retry={retry}
            open={setPreview}
            queue={queue}
          />
        )}
      </DetailDrawer>
    </div>
  );
}

function Relations({ edges, incoming, chinese, open }: Pick<EntityProps, 'open' | 'chinese'> & {
  edges: Entity360Relation[]; incoming: boolean;
}) {
  const words = ontologyWords(chinese);
  const groups = new Map<string, Entity360Relation[]>();
  for (const edge of edges) {
    const group = groups.get(edge.relation_type) ?? [];
    group.push(edge);
    groups.set(edge.relation_type, group);
  }
  return <section className="sw-card border-border ont-results">
    <h2>{incoming ? words.upstream : words.downstream}</h2>
    {!groups.size && <p className="ont-muted">{words.noRelations}</p>}
    <dl className="ont-properties">{Array.from(groups, ([type, links]) => <div key={type}>
      <dt>{formatRelation(type, chinese)}</dt>
      {links.map(edge => {
        const id = incoming ? edge.from_entity_id : edge.to_entity_id;
        const name = incoming ? edge.from_display_name : edge.to_display_name;
        const code = incoming ? edge.from_canonical_code : edge.to_canonical_code;
        return <dd key={edge.id}><button className="ont-row-button" type="button" data-entity={id} onClick={() => open(id)}>
          <strong>{name || code || words.missingEntity}</strong>
          {code && name && code !== name && <span>{code}</span>}
        </button></dd>;
      })}
    </div>)}</dl>
  </section>;
}

function Attributes({ fields, chinese }: { fields: OntologyEntity['attrs_json']; chinese: boolean }) {
  const raw = Object.entries(fields);
  const visible = raw.flatMap(([key, value]) => {
    const label = attributeLabel(key, chinese);
    if (!label || value == null) return [];
    if (Array.isArray(value) && value.every(item => typeof item === 'string')) {
      return [{ key, label, text: value.join(chinese ? '、' : ', ') }];
    }
    if (typeof value === 'object') return [];
    const text = key === 'source_system' ? formatSource(String(value), chinese)
      : key === 'status' ? formatTerm(String(value), chinese)
      : key === 'owner_line' || key === 'product_line' ? formatOwnerLine(String(value), chinese)
      : String(value);
    return [{ key, label, text }];
  });
  return <>
    {visible.length > 0 && <dl className="ont-properties">{visible.map(({ key, label, text }) =>
      <div key={key}><dt>{label}</dt><dd>{text}</dd></div>)}</dl>}
    {raw.length > 0 && <details><summary>{ontologyWords(chinese).rawFields}</summary>
      <pre>{JSON.stringify(fields, null, 2)}</pre>
    </details>}
  </>;
}

export function EntityPanorama({ api, session, id, chinese, open, queue, retry, refresh, preview }: PanoramaProps & { id: string; preview?: boolean }) {
  const words = ontologyWords(chinese);
  const ontology = useMemo(() => createOntologyApi(api), [api]);
  const isAdmin = Boolean(session?.actor?.roles?.includes('root'));
  const detail = useResource<Entity360>(api, 'getEntity360', { entity_id: id }, refresh, chinese);
  const lockedPage = useResource<Page<LockedNode>>(api, 'listLockedNodes', lockedEntitiesQuery, refresh, chinese, listAllLockedNodes);
  const [localLock, setLocalLock] = useState<LockedNode | null>(null);
  const [lockFormOpen, setLockFormOpen] = useState(false);
  const [lockReason, setLockReason] = useState('');
  const [lockSaving, setLockSaving] = useState(false);
  const [lockNotice, setLockNotice] = useState<{ kind: 'status' | 'alert'; text: string } | null>(null);

  useEffect(() => {
    setLocalLock(null);
    setLockFormOpen(false);
    setLockReason('');
    setLockNotice(null);
  }, [id]);

  if (detail?.error) return <ReadFailure result={detail} retry={retry} chinese={chinese} />;
  if (!detail?.data) return <WorkbenchLoading message={words.loading} />;
  const { entity, crosswalks, incoming_relations, outgoing_relations, open_conflicts, recent_audit } = detail.data;
  const candidateKeys = new Set([
    ...(entity.entity_id ? [entity.entity_id.toLowerCase()] : []),
    ...(entity.canonical_code ? [entity.canonical_code.toLowerCase()] : []),
    ...crosswalks.flatMap(item => item.urn ? [item.urn.toLowerCase()] : []),
  ]);
  const serverLock = (Array.isArray(lockedPage?.data?.items) ? lockedPage.data.items : [])
    .find(item => item.active && candidateKeys.has(item.target_key.toLowerCase())) ?? null;
  const matchedLocalLock = localLock && candidateKeys.has(localLock.target_key.toLowerCase())
    ? localLock
    : null;
  const activeLock = matchedLocalLock
    ? (matchedLocalLock.active ? matchedLocalLock : null)
    : serverLock;

  async function handleLock(event: React.FormEvent) {
    event.preventDefault();
    if (!isAdmin || lockSaving || !lockReason.trim()) return;
    setLockSaving(true);
    setLockNotice(null);
    try {
      const targetKey = matchedLocalLock?.target_key ?? entity.entity_id;
      const saved = await ontology.setNodeLock({
        target_kind: 'entity',
        target_key: targetKey,
        active: true,
        lock_reason: lockReason.trim(),
        ...(matchedLocalLock && !matchedLocalLock.active ? { lock_version: matchedLocalLock.lock_version } : {}),
      });
      setLocalLock(saved);
      setLockFormOpen(false);
      setLockReason('');
      setLockNotice({ kind: 'status', text: words.nodeLockedNotice });
      retry();
    } catch (error) {
      const failure = failureMessage(error, chinese, words);
      setLockNotice({ kind: 'alert', text: failure.message });
    } finally {
      setLockSaving(false);
    }
  }

  async function handleUnlock() {
    if (!isAdmin || lockSaving || !activeLock) return;
    setLockSaving(true);
    setLockNotice(null);
    try {
      const saved = await ontology.setNodeLock({
        target_kind: 'entity',
        target_key: activeLock.target_key,
        active: false,
        lock_version: activeLock.lock_version,
      });
      setLocalLock(saved);
      setLockNotice({ kind: 'status', text: words.nodeUnlockedNotice });
      retry();
    } catch (error) {
      const failure = failureMessage(error, chinese, words);
      setLockNotice({ kind: 'alert', text: failure.message });
    } finally {
      setLockSaving(false);
    }
  }

  const time = (value: string) => {
    const date = new Date(value);
    return <time dateTime={value}>{Number.isNaN(date.getTime()) ? value : date.toLocaleString(chinese ? 'zh-CN' : 'en-US')}</time>;
  };
  const period = (from: string, to: string | null) => <>{time(from)} → {to ? time(to) : words.ongoing}</>;
  const basics = <section className="sw-card border-border ont-results">
      <div className="ont-subheading">
        <h2>{entity.display_name}</h2>
        <div className="ont-cell-summary">
          <EntityStatus status={entity.status} chinese={chinese} />
          <EvidenceGradePill grade={deriveEntityEvidenceGrade(entity, Boolean(activeLock))} chinese={chinese} />
          {activeLock && <StatusPill tone="warn">{words.nodeLocked}</StatusPill>}
        </div>
      </div>
      <p><code>{entity.canonical_code}</code> · {formatEntityType(entity.entity_type, chinese)} · {formatOwnerLine(entity.owner_line, chinese)}</p>
      {(activeLock || isAdmin) && (
        <div className="ont-lock-bar">
          <div className="ont-lock-bar-row">
            {activeLock ? (
              <span className="ont-muted">{words.lockReasonLabel}: {activeLock.lock_reason}</span>
            ) : (
              <span className="ont-muted">{words.lockNode}</span>
            )}
            {isAdmin && (
              activeLock ? (
                <Button size="sm" variant="outline" disabled={lockSaving} onClick={handleUnlock}>
                  {lockSaving ? words.saving : words.unlockNode}
                </Button>
              ) : !lockFormOpen ? (
                <Button size="sm" variant="outline" onClick={() => { setLockFormOpen(true); setLockNotice(null); }}>
                  {words.lockNode}
                </Button>
              ) : null
            )}
          </div>
          {isAdmin && !activeLock && lockFormOpen && (
            <form className="ont-lock-form" onSubmit={handleLock}>
              <div className="ont-field">
                <Label htmlFor="ont-entity-lock-reason">{words.lockReasonLabel}</Label>
                <Input
                  id="ont-entity-lock-reason"
                  required
                  maxLength={500}
                  placeholder={words.lockReasonPlaceholder}
                  value={lockReason}
                  onChange={event => setLockReason(event.target.value)}
                />
              </div>
              <div className="ont-actions">
                <Button size="sm" type="submit" disabled={lockSaving || !lockReason.trim()}>
                  {lockSaving ? words.saving : words.confirmLock}
                </Button>
                <Button size="sm" variant="outline" disabled={lockSaving} onClick={() => { setLockFormOpen(false); setLockReason(''); }}>
                  {words.cancel}
                </Button>
              </div>
            </form>
          )}
          {lockNotice && (
            <p className="ont-notice" role={lockNotice.kind === 'status' ? 'status' : 'alert'}>
              {lockNotice.text}
            </p>
          )}
        </div>
      )}
      <h3>{words.basics}</h3>
      <dl className="ont-properties">
        <div><dt>{words.entity} · {words.version} {entity.lock_version}</dt><dd>{entity.entity_id}</dd></div>
        <div><dt>{words.valid}</dt><dd>{period(entity.valid_at, entity.invalid_at)}</dd></div>
        <div><dt>{words.recorded}</dt><dd>{period(entity.created_at, entity.expired_at)}</dd></div>
      </dl>
      <Attributes fields={entity.attrs_json} chinese={chinese} />
    </section>;
  const mappings = <section className="sw-card border-border ont-results">
      <h2>{words.crosswalk}</h2>
      <WorkbenchDataTable label={words.crosswalk} rows={crosswalks} rowKey={row => row.id} pagination={null}
        empty={words.noIdentities} columns={[
          { key: 'urn', header: words.logicalUrn, cell: row => row.urn },
          { key: 'source', header: words.source, cell: row => <span className="whitespace-nowrap">{formatSource(row.source_system, chinese)}</span> },
          { key: 'native', header: words.nativeId, cell: row => row.native_id },
          { key: 'primary', header: words.identity, cell: row => <Badge variant={row.is_primary ? 'default' : 'outline'}>
            {row.is_primary ? words.primary : words.alias}</Badge> },
        ]} />
    </section>;
  const relations = <>
    <Relations edges={incoming_relations} incoming chinese={chinese} open={open} />
    <Relations edges={outgoing_relations} incoming={false} chinese={chinese} open={open} />
  </>;
  const pending = <section className="sw-card border-border ont-results">
      <div className="ont-subheading"><h2>{words.pending}</h2><Button size="sm" variant="outline" onClick={queue}>{words.conflicts}</Button></div>
      {open_conflicts.length === 0 && <p className="ont-muted">{words.noConflicts}</p>}
      {open_conflicts.map(row => <p key={row.id}><ConflictStatus state={row.state} chinese={chinese} /> {row.candidate_a_urn} ↔ {row.candidate_b_urn}</p>)}
    </section>;
  const audit = <section className="sw-card border-border ont-results">
      <h2>{words.recent}</h2>
      <AuditRows items={recent_audit} zh={chinese} />
    </section>;
  if (!preview) return <div className="ont-panorama">{basics}{mappings}{relations}{pending}{audit}</div>;
  const groups = [
    { key: 'properties', label: words.properties, content: <>{basics}{pending}</> },
    { key: 'relations', label: words.relations, content: relations },
    { key: 'mappings', label: words.ledger, content: mappings },
    { key: 'audit', label: words.history, content: audit },
  ];
  return <Tabs defaultValue="properties" className="ont-preview-tabs">
    <TabsList aria-label={words.panorama}>
      {groups.map(group => <TabsTrigger key={group.key} value={group.key}
        onClick={event => event.currentTarget.focus()}>{group.label}</TabsTrigger>)}
    </TabsList>
    {groups.map(group => <TabsContent className="ont-panorama" key={group.key} value={group.key}>
      {group.content}
    </TabsContent>)}
  </Tabs>;
}
