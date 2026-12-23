import React, { useEffect, useMemo, useState } from 'react';
import { DetailDrawer } from '@soundworkbench/workbench-kit';
import {
  Button, Checkbox, Input, Label, Select, StatusPill, Tabs, TabsContent, TabsList, TabsTrigger,
  WorkbenchDataCard, WorkbenchDataTable, WorkbenchFacetFilterBar, WorkbenchHoverCard, WorkbenchLoading,
  WorkbenchPageTabs, WorkbenchPagination, WorkbenchStatCard, WorkbenchStatGrid,
  type WorkbenchColumn,
} from '@soundworkbench/workbench-kit/patterns';
import { AlertTriangle, Database, GitBranch, Inbox, Link2, Lock, RefreshCw, Unlock } from 'lucide-react';
import { ENTITY_TYPES, type DirectoryEntity, type Entity360, type Entity360Relation, type LockedNode, type OntologyEntity, type Page, type SyncRun } from '../contracts';
import type { Session } from './conflict-action';
import { createOntologyApi, type WorkbenchApi } from './host-api';
import { pendingCount, peekPending } from './adapters';
import { countQuery, directoryQuery, latestSyncQuery, lockedEntitiesQuery } from './queries';
import { attributeLabel, formatBatchResult, formatEntityType, formatRelation, formatSelection, formatSource, formatTerm, ontologyWords } from './i18n';
import { formatOwnerLine } from './owner-lines';
import { buildEntityGraph } from './entity-graph';
import { ConflictStatus, EntityStatus, useVisibleColumns } from './TableControls';
import { AuditRows, ReadFailure, failureMessage, listAllLockedNodes, useResource } from './resources';

type EntityProps = {
  api: WorkbenchApi; session?: Session; chinese: boolean; refresh: number; retry(): void; open(id: string): void;
};

type PanoramaProps = EntityProps & { queue(): void };
type DirectoryView = 'overview' | 'list' | 'graph';

const UNASSIGNED_OWNER_KEY = '__unassigned__';

export function EntityDirectory({ api, session, chinese, refresh, retry, open, queue }: PanoramaProps) {
  const [view, setView] = useState<DirectoryView>('list');
  const [preview, setPreview] = useState<string>();
  const [focusEntityId, setFocusEntityId] = useState<string>();
  const [showConflicts, setShowConflicts] = useState(true);
  const opener = React.useRef<HTMLButtonElement | null>(null);
  const words = ontologyWords(chinese);
  const ontology = useMemo(() => createOntologyApi(api), [api]);
  const isAdmin = Boolean(session?.actor?.roles?.includes('root'));
  const [filters, setFilters] = useState({ keyword: '', entity_type: '', owner_line: '', status: '' });
  const [offset, setOffset] = useState(0);
  const [selectedEntityIds, setSelectedEntityIds] = useState<string[]>([]);
  const [batchLockReason, setBatchLockReason] = useState('');
  const [batchSaving, setBatchSaving] = useState(false);
  const [batchReport, setBatchReport] = useState<{ success: number; failed: number } | null>(null);
  const [lockSyncVersion, setLockSyncVersion] = useState(0);

  function change(key: keyof typeof filters, value: string) {
    setOffset(0);
    setSelectedEntityIds([]);
    setBatchReport(null);
    setFilters(previous => ({ ...previous, [key]: value }));
  }

  function resetFilters() {
    setOffset(0);
    setSelectedEntityIds([]);
    setBatchReport(null);
    setFilters({ keyword: '', entity_type: '', owner_line: '', status: '' });
  }

  function drillDown(next: { owner_line?: string; entity_type?: string }) {
    setOffset(0);
    setSelectedEntityIds([]);
    setBatchReport(null);
    setFilters(previous => ({
      ...previous,
      ...(next.owner_line !== undefined ? { owner_line: next.owner_line } : {}),
      ...(next.entity_type !== undefined ? { entity_type: next.entity_type } : {}),
    }));
    setView('list');
  }

  const active = Object.entries(filters).flatMap(([key, value]) => value.trim() ? [[key, value.trim()]] : []);
  const page = useResource<Page<DirectoryEntity>>(api, 'listEntities',
    { ...directoryQuery, offset, ...Object.fromEntries(active) }, refresh, chinese);
  const overall = useResource<Page<DirectoryEntity>>(api, 'listEntities',
    active.length ? countQuery : null, refresh, chinese);
  const pending = useResource(api, 'pendingCount', {}, refresh, chinese, pendingCount);
  const mappings = useResource<Page<unknown>>(api, 'listCrosswalk', countQuery, refresh, chinese);
  const sync = useResource<Page<SyncRun>>(api, 'listSyncRuns', latestSyncQuery, refresh, chinese);
  const lockedPage = useResource<Page<LockedNode>>(
    api,
    'listLockedNodes',
    lockedEntitiesQuery,
    refresh + lockSyncVersion,
    chinese,
    listAllLockedNodes,
  );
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
  const entityItems = Array.isArray(page?.data?.items) ? page.data.items : null;
  const failure = [overall, pending, mappings, sync].find(result => result?.error);
  const total = (active.length ? overall : page)?.data?.total;
  const filteredTotal = page?.data?.total ?? entityItems?.length ?? 0;

  const lines = useMemo(() => {
    const collected = new Set((entityItems ?? []).flatMap(row => row.owner_line ? [row.owner_line] : []));
    if (filters.owner_line.trim()) collected.add(filters.owner_line.trim());
    return Array.from(collected);
  }, [entityItems, filters.owner_line]);

  const activeFocusId = focusEntityId ?? preview ?? entityItems?.[0]?.entity_id;
  const graphDetail = useResource<Entity360>(
    api,
    'getEntity360',
    view === 'graph' && activeFocusId ? { entity_id: activeFocusId } : null,
    refresh,
    chinese,
  );

  const selectedRows = useMemo(() => {
    if (!entityItems?.length || !selectedEntityIds.length) return [];
    const idSet = new Set(selectedEntityIds);
    return entityItems.filter(row => idSet.has(row.entity_id));
  }, [entityItems, selectedEntityIds]);

  const previewIndex = useMemo(
    () => (preview && entityItems ? entityItems.findIndex(row => row.entity_id === preview) : -1),
    [preview, entityItems],
  );
  const previewEntity = previewIndex >= 0 && entityItems ? entityItems[previewIndex] : undefined;

  async function runBatchLock(lock: boolean) {
    if (!isAdmin || batchSaving || !selectedRows.length) return;
    setBatchSaving(true);
    setBatchReport(null);
    let success = 0;
    let failed = 0;
    const reason = batchLockReason.trim() || words.batchLockDefaultReason;
    try {
      for (const row of selectedRows) {
        try {
          if (lock) {
            await ontology.setNodeLock({
              target_kind: 'entity',
              target_key: row.entity_id,
              active: true,
              lock_reason: reason,
            });
          } else {
            const matched = lockedItems.find(
              item => item.target_key.toLowerCase() === row.entity_id.toLowerCase()
                || item.target_key.toLowerCase() === row.canonical_code.toLowerCase(),
            );
            await ontology.setNodeLock({
              target_kind: 'entity',
              target_key: matched?.target_key ?? row.entity_id,
              active: false,
              ...(matched ? { lock_version: matched.lock_version } : {}),
            });
          }
          success++;
        } catch {
          failed++;
        }
      }
      setSelectedEntityIds([]);
      setBatchLockReason('');
      setBatchReport({ success, failed });
    } finally {
      // Always invalidate and re-sync lock state from server after batch operations,
      // especially when partial failures occur, to prevent frontend cache drift.
      api.invalidate?.();
      setLockSyncVersion(value => value + 1);
      retry();
      setBatchSaving(false);
    }
  }

  const baseColumns: WorkbenchColumn<DirectoryEntity>[] = [
    ...(isAdmin ? [{
      key: 'select',
      hideable: false,
      header: (
        <Checkbox
          aria-label={words.selectAllEntities}
          disabled={batchSaving || !entityItems?.length}
          checked={
            !selectedRows.length
              ? false
              : entityItems && selectedRows.length === entityItems.length
                ? true
                : 'indeterminate'
          }
          onCheckedChange={value => {
            setBatchReport(null);
            setSelectedEntityIds(value === true && entityItems ? entityItems.map(row => row.entity_id) : []);
          }}
        />
      ),
      cell: (row: DirectoryEntity) => (
        <Checkbox
          aria-label={`${words.selectRow} ${row.display_name}`}
          disabled={batchSaving}
          checked={selectedEntityIds.includes(row.entity_id)}
          onCheckedChange={value => {
            setBatchReport(null);
            setSelectedEntityIds(prev => (
              value === true
                ? (prev.includes(row.entity_id) ? prev : [...prev, row.entity_id])
                : prev.filter(item => item !== row.entity_id)
            ));
          }}
        />
      ),
    }] : []),
    {
      key: 'name',
      header: words.name,
      hideable: false,
      cell: row => {
        const ownerDisplay = formatOwnerLine(row.owner_line, chinese, { emptyLabel: words.noOwner });
        return (
          <WorkbenchHoverCard
            disabled={!!preview}
            align="start"
            trigger={
              <button type="button" aria-haspopup="dialog" data-entity={row.entity_id} className="ont-row-button" title={row.display_name}>
                <strong>{row.display_name}</strong>
              </button>
            }
          >
            <strong>{row.display_name}</strong>
            <p>{row.canonical_code} · {formatEntityType(row.entity_type, chinese)} · {ownerDisplay}</p>
          </WorkbenchHoverCard>
        );
      },
    },
    { key: 'code', header: words.code, cell: row => <span className="ont-mono" title={row.canonical_code}>{row.canonical_code}</span> },
    { key: 'type', header: words.entityType, cell: row => formatEntityType(row.entity_type, chinese) },
    {
      key: 'owner',
      header: words.owner,
      cell: row => row.owner_line
        ? formatOwnerLine(row.owner_line, chinese, { emptyLabel: words.noOwner })
        : '—',
    },
    {
      key: 'status',
      header: words.state,
      cell: row => {
        const isLocked = (row.entity_id ? lockedKeys.has(row.entity_id.toLowerCase()) : false)
          || (row.canonical_code ? lockedKeys.has(row.canonical_code.toLowerCase()) : false);
        return (
          <div className="ont-cell-summary">
            <EntityStatus status={row.status} chinese={chinese} />
            {isLocked && <StatusPill tone="warn">{words.nodeLocked}</StatusPill>}
          </div>
        );
      },
    },
  ];

  const { columns, toggle } = useVisibleColumns<DirectoryEntity>(chinese, baseColumns, batchSaving);

  // Coverage matrix for Overview view
  const matrix = useMemo(() => {
    const items = entityItems ?? [];
    const ownerKeys = new Set<string>();
    const typeKeys = new Set<string>();
    const counts = new Map<string, number>();
    const rowTotals = new Map<string, number>();
    const colTotals = new Map<string, number>();

    for (const row of items) {
      const ownerKey = row.owner_line?.trim() || UNASSIGNED_OWNER_KEY;
      const typeKey = row.entity_type;
      ownerKeys.add(ownerKey);
      typeKeys.add(typeKey);
      const cellKey = `${ownerKey}::${typeKey}`;
      counts.set(cellKey, (counts.get(cellKey) ?? 0) + 1);
      rowTotals.set(ownerKey, (rowTotals.get(ownerKey) ?? 0) + 1);
      colTotals.set(typeKey, (colTotals.get(typeKey) ?? 0) + 1);
    }

    const sortedOwners = Array.from(ownerKeys).sort((a, b) => {
      if (a === UNASSIGNED_OWNER_KEY) return 1;
      if (b === UNASSIGNED_OWNER_KEY) return -1;
      return a.localeCompare(b);
    });
    const sortedTypes = Array.from(typeKeys).sort((a, b) => a.localeCompare(b));
    return { sortedOwners, sortedTypes, counts, rowTotals, colTotals, loadedCount: items.length };
  }, [entityItems]);

  const facetLabels = {
    searchPlaceholder: chinese ? '搜索…' : 'Search…',
    emptyLabel: chinese ? '没有匹配项' : 'No matches',
    clearLabel: chinese ? '清除筛选' : 'Clear filter',
  };

  const facetItems = [
    {
      key: 'entity_type',
      title: words.entityType,
      value: filters.entity_type ? [filters.entity_type] : [],
      onChange: (next: string[]) => change('entity_type', next.at(-1) ?? ''),
      options: ENTITY_TYPES.map(value => ({ value, label: formatEntityType(value, chinese) })),
      ...facetLabels,
    },
    {
      key: 'owner_line',
      title: words.owner,
      value: filters.owner_line.trim() ? [filters.owner_line.trim()] : [],
      onChange: (next: string[]) => change('owner_line', next.at(-1) ?? ''),
      options: lines.map(value => ({
        value,
        label: formatOwnerLine(value, chinese, { emptyLabel: words.noOwner }),
      })),
      ...facetLabels,
    },
    {
      key: 'status',
      title: words.state,
      value: filters.status ? [filters.status] : [],
      onChange: (next: string[]) => change('status', next.at(-1) ?? ''),
      options: ['active', 'inactive', 'draft', 'archived'].map(value => ({
        value,
        label: formatTerm(value, chinese),
      })),
      ...facetLabels,
    },
  ];

  const loadedCount = entityItems?.length ?? 0;
  const totalForScope = total ?? filteredTotal;
  const isPartialSample = totalForScope > loadedCount;
  const matrixScopeNotice = isPartialSample
    ? (chinese
      ? `统计口径：当前矩阵基于已载入 ${loadedCount} 条实体（目录总计 ${totalForScope} 条）；点击单元格将对全量目录精确筛选。`
      : `Scope: Matrix reflects ${loadedCount} loaded of ${totalForScope} total entities; clicking a cell filters the full directory.`)
    : (chinese
      ? `统计口径：已载入全部 ${totalForScope} 条实体；${words.matrixDrillHint}。`
      : `Scope: Covers all ${totalForScope} entities; ${words.matrixDrillHint}.`);

  const graphModel = useMemo(
    () => (graphDetail?.data ? buildEntityGraph(graphDetail.data, { showConflicts, lockedKeys }) : null),
    [graphDetail?.data, showConflicts, lockedKeys],
  );

  const nodeLabelById = useMemo(() => {
    const map = new Map<string, string>();
    if (!graphModel) return map;
    for (const node of [
      ...graphModel.tiers.upstream,
      ...graphModel.tiers.focus,
      ...graphModel.tiers.downstream,
    ]) {
      map.set(node.id, node.code ? `${node.label} (${node.code})` : node.label);
    }
    return map;
  }, [graphModel]);

  return <>
    <WorkbenchStatGrid>
      <WorkbenchStatCard icon={Database} value={total ?? '—'} label={words.entityCount} />
      <WorkbenchStatCard icon={Inbox} value={pending?.data ?? peekPending(api) ?? '—'} label={words.pending} />
      <WorkbenchStatCard icon={GitBranch} value={mappings?.data?.total ?? '—'} label={words.mappings} />
      <WorkbenchStatCard icon={RefreshCw} label={words.latestSync}
        value={latest ? formatTerm(latest.status, chinese) : syncItems ? words.noSync : '—'}
        description={latest && <>{formatSource(latest.source_system, chinese)} · {new Date(latest.started_at).toLocaleString(chinese ? 'zh-CN' : 'en-US')}</>} />
    </WorkbenchStatGrid>
    {failure && <ReadFailure result={failure} retry={retry} chinese={chinese} />}

    <WorkbenchPageTabs<DirectoryView>
      label={words.viewSwitcher}
      value={view}
      onChange={setView}
      items={[
        { key: 'overview', label: words.viewOverview },
        { key: 'list', label: words.viewList, count: filteredTotal },
        { key: 'graph', label: words.viewGraph },
      ]}
    >
      {view === 'overview' && (
        <WorkbenchDataCard
          title={words.coverageMatrix}
          actions={
            <Button size="sm" variant="outline" onClick={retry}>
              <RefreshCw size={16} aria-hidden />
              {words.refresh}
            </Button>
          }
        >
          <p className="ont-scope-note" data-testid="ont-matrix-scope">{matrixScopeNotice}</p>
          {!page && <WorkbenchLoading message={words.loading} />}
          {page?.error && <ReadFailure result={page} retry={retry} chinese={chinese} />}
          {entityItems && matrix.sortedOwners.length === 0 && (
            <p className="ont-muted ont-matrix-empty">{words.matrixEmpty}</p>
          )}
          {entityItems && matrix.sortedOwners.length > 0 && (
            <div className="ont-matrix-scroll">
              <WorkbenchDataTable
                label={words.coverageMatrix}
                rows={[
                  ...matrix.sortedOwners.map(ownerKey => ({
                    key: ownerKey,
                    isTotal: false,
                    label: ownerKey === UNASSIGNED_OWNER_KEY
                      ? words.noOwner
                      : formatOwnerLine(ownerKey, chinese, { emptyLabel: words.noOwner }),
                  })),
                  { key: '__total__', isTotal: true, label: words.matrixColTotal },
                ]}
                rowKey={row => row.key}
                empty={words.matrixEmpty}
                pagination={null}
                columns={[
                  {
                    key: 'owner',
                    header: words.matrixOwnerHeader,
                    cell: row => <strong>{row.label}</strong>,
                  },
                  ...matrix.sortedTypes.map(typeKey => ({
                    key: typeKey,
                    header: formatEntityType(typeKey, chinese),
                    cell: (row: { key: string; isTotal: boolean; label: string }) => {
                      if (row.isTotal) {
                        const colTotal = matrix.colTotals.get(typeKey) ?? 0;
                        return (
                          <button
                            type="button"
                            className="ont-matrix-cell-btn ont-matrix-total-btn"
                            onClick={() => drillDown({ owner_line: '', entity_type: typeKey })}
                          >
                            {colTotal}
                          </button>
                        );
                      }
                      const count = matrix.counts.get(`${row.key}::${typeKey}`) ?? 0;
                      const isUnassigned = row.key === UNASSIGNED_OWNER_KEY;
                      return count > 0 ? (
                        <button
                          type="button"
                          className="ont-matrix-cell-btn"
                          onClick={() => drillDown({
                            owner_line: isUnassigned ? '' : row.key,
                            entity_type: typeKey,
                          })}
                        >
                          {count}
                        </button>
                      ) : (
                        <span className="ont-muted ont-num">0</span>
                      );
                    },
                  })),
                  {
                    key: 'row_total',
                    header: words.matrixRowTotal,
                    cell: row => {
                      if (row.isTotal) {
                        return <strong className="ont-num">{matrix.loadedCount}</strong>;
                      }
                      const isUnassigned = row.key === UNASSIGNED_OWNER_KEY;
                      return (
                        <button
                          type="button"
                          className="ont-matrix-cell-btn ont-matrix-total-btn"
                          onClick={() => drillDown({ owner_line: isUnassigned ? '' : row.key, entity_type: '' })}
                        >
                          {matrix.rowTotals.get(row.key) ?? 0}
                        </button>
                      );
                    },
                  },
                ]}
              />
            </div>
          )}
        </WorkbenchDataCard>
      )}

      {view === 'list' && (
        <WorkbenchDataCard
          className="ont-directory"
          aria-label={words.directory}
          toolbar={
            <WorkbenchFacetFilterBar
              aria-label={words.directory}
              search={{
                'aria-label': words.findEntity,
                placeholder: words.findEntity,
                value: filters.keyword,
                maxLength: 250,
                onChange: event => change('keyword', event.target.value),
              }}
              facets={facetItems}
              hasActiveFilters={active.length > 0}
              onReset={resetFilters}
              resetLabel={words.resetFilters}
              actions={
                <>
                  {toggle}
                  <Button size="sm" variant="outline" onClick={retry}>
                    <RefreshCw size={16} aria-hidden />
                    {words.refresh}
                  </Button>
                </>
              }
            />
          }
          footerSummary={
            entityItems ? (
              <span data-testid="ont-directory-count">
                {words.total} {filteredTotal}
                {filteredTotal > entityItems.length
                  ? (chinese ? `（当前页已载入 ${entityItems.length} 条）` : ` (${entityItems.length} loaded on page)`)
                  : ''}
              </span>
            ) : undefined
          }
          pagination={
            entityItems ? (
              <WorkbenchPagination
                label={words.pager}
                previous={words.previous}
                next={words.next}
                offset={offset}
                pageSize={30}
                nextOffset={page?.data?.nextOffset ?? null}
                onChange={nextOffset => {
                  setOffset(nextOffset);
                  setSelectedEntityIds([]);
                }}
              />
            ) : undefined
          }
        >
          {isAdmin && selectedRows.length > 0 && (
            <div className="ont-batch" aria-busy={batchSaving}>
              <strong>{formatSelection(selectedRows.length, chinese)}</strong>
              <Input
                aria-label={words.batchLockPrompt}
                placeholder={words.batchLockPrompt}
                maxLength={500}
                disabled={batchSaving}
                value={batchLockReason}
                onChange={event => setBatchLockReason(event.target.value)}
              />
              <Button size="sm" disabled={batchSaving} onClick={() => runBatchLock(true)}>
                <Lock size={14} aria-hidden />
                {words.batchLock}
              </Button>
              <Button size="sm" variant="outline" disabled={batchSaving} onClick={() => runBatchLock(false)}>
                <Unlock size={14} aria-hidden />
                {words.batchUnlock}
              </Button>
              <Button size="sm" variant="ghost" disabled={batchSaving} onClick={() => setSelectedEntityIds([])}>
                {words.clearSelection}
              </Button>
            </div>
          )}
          {batchReport && (
            <p className="ont-notice" role="status">
              {formatBatchResult(batchReport.success, batchReport.failed, chinese)}
            </p>
          )}
          {!page && <WorkbenchLoading message={words.loading} />}
          {page?.error && <ReadFailure result={page} retry={retry} chinese={chinese} />}
          {entityItems && (
            <div
              onClick={event => {
                const target = event.target as HTMLElement;
                if (target.closest('input, [role="checkbox"], [data-slot="checkbox"]')) return;
                const button = target.closest('tr')?.querySelector<HTMLButtonElement>('[data-entity]');
                if (button?.dataset.entity) {
                  opener.current = button;
                  setPreview(button.dataset.entity);
                }
              }}
            >
              <WorkbenchDataTable
                rows={entityItems}
                rowKey={row => row.entity_id}
                selected={row => selectedEntityIds.includes(row.entity_id)}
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
          title={words.graphFocus}
          actions={
            <div className="ont-graph-controls">
              {entityItems && entityItems.length > 0 && activeFocusId && (
                <Select
                  aria-label={words.graphSelectFocus}
                  label={words.graphSelectFocus}
                  value={entityItems.some(row => row.entity_id === activeFocusId) ? activeFocusId : entityItems[0]!.entity_id}
                  onValueChange={setFocusEntityId}
                  options={entityItems.map(row => ({
                    value: row.entity_id,
                    label: `${row.display_name} (${row.canonical_code})`,
                  }))}
                />
              )}
              <label className="ont-check-item">
                <Checkbox
                  checked={showConflicts}
                  onCheckedChange={value => setShowConflicts(value === true)}
                />
                <span>{words.graphToggleConflicts}</span>
              </label>
              {activeFocusId && (
                <Button size="sm" variant="outline" onClick={() => open(activeFocusId)}>
                  {words.fullscreen}
                </Button>
              )}
            </div>
          }
        >
          {!activeFocusId && <p className="ont-muted ont-matrix-empty">{words.graphNoFocus}</p>}
          {activeFocusId && !graphDetail && <WorkbenchLoading message={words.loading} />}
          {graphDetail?.error && <ReadFailure result={graphDetail} retry={retry} chinese={chinese} />}
          {graphModel && graphDetail?.data && (
            <div className="ont-graph-canvas" data-testid="ont-lineage-graph">
              <div className="ont-graph-columns">
                <section className="ont-graph-tier" aria-label={words.graphUpstream}>
                  <h3>{words.graphUpstream} ({graphModel.tiers.upstream.length})</h3>
                  {graphModel.tiers.upstream.length === 0 ? (
                    <p className="ont-muted">{words.noRelations}</p>
                  ) : (
                    <ul className="ont-graph-list">
                      {graphModel.tiers.upstream.map(node => (
                        <li key={node.id}>
                          <button
                            type="button"
                            className="ont-graph-node"
                            onClick={() => node.entityId && setFocusEntityId(node.entityId)}
                          >
                            <strong>{node.label}</strong>
                            {node.code && <code>{node.code}</code>}
                            {node.locked && <StatusPill tone="warn">{words.nodeLocked}</StatusPill>}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="ont-graph-tier ont-graph-tier-focus" aria-label={words.graphFocusNode}>
                  <h3>{words.graphFocusNode}</h3>
                  {graphModel.tiers.focus.map(node => (
                    <div key={node.id} className="ont-graph-node ont-graph-node-focus">
                      <strong>{node.label}</strong>
                      {node.code && <code>{node.code}</code>}
                      <span className="ont-muted">
                        {formatEntityType(graphDetail.data!.entity.entity_type, chinese)} ·{' '}
                        {formatOwnerLine(graphDetail.data!.entity.owner_line, chinese, { emptyLabel: words.noOwner })}
                      </span>
                      <div className="ont-cell-summary">
                        <EntityStatus status={graphDetail.data!.entity.status} chinese={chinese} />
                        {node.locked && <StatusPill tone="warn">{words.nodeLocked}</StatusPill>}
                      </div>
                    </div>
                  ))}
                </section>

                <section className="ont-graph-tier" aria-label={words.graphDownstream}>
                  <h3>{words.graphDownstream} ({graphModel.tiers.downstream.length})</h3>
                  {graphModel.tiers.downstream.length === 0 ? (
                    <p className="ont-muted">{words.noRelations}</p>
                  ) : (
                    <ul className="ont-graph-list">
                      {graphModel.tiers.downstream.map(node => (
                        <li key={node.id}>
                          <button
                            type="button"
                            className="ont-graph-node"
                            onClick={() => node.entityId && setFocusEntityId(node.entityId)}
                          >
                            <strong>{node.label}</strong>
                            {node.code && <code>{node.code}</code>}
                            {node.locked && <StatusPill tone="warn">{words.nodeLocked}</StatusPill>}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="ont-graph-tier" aria-label={words.graphMappings}>
                  <h3>{words.graphMappings} ({graphModel.tiers.crosswalk.length})</h3>
                  {graphModel.tiers.crosswalk.length === 0 ? (
                    <p className="ont-muted">{words.graphNoMappings}</p>
                  ) : (
                    <ul className="ont-graph-list">
                      {graphModel.tiers.crosswalk.map(node => {
                        const edge = graphModel.edges.find(item => item.kind === 'crosswalk' && item.to === node.id);
                        const ownerLabel = edge ? nodeLabelById.get(edge.from) : undefined;
                        return (
                          <li key={node.id} className="ont-graph-node ont-graph-node-crosswalk" data-owner-node={edge?.from}>
                            <div className="ont-cell-summary">
                              <Link2 size={14} aria-hidden />
                              <strong>{node.label}</strong>
                            </div>
                            <span className="ont-muted">
                              {formatSource(node.sourceSystem, chinese)} · {node.code}
                            </span>
                            {ownerLabel && (
                              <span className="ont-graph-edge-tag">
                                {words.graphOwnerTag}: {ownerLabel}
                              </span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </div>

              {showConflicts && (
                <section className="ont-graph-conflicts" aria-label={words.graphConflicts}>
                  <div className="ont-subheading">
                    <h3>
                      <AlertTriangle size={14} aria-hidden /> {words.graphConflicts} ({graphModel.tiers.conflict.length})
                    </h3>
                    <Button size="sm" variant="outline" onClick={queue}>{words.graphOpenConflicts}</Button>
                  </div>
                  {graphModel.tiers.conflict.length === 0 ? (
                    <p className="ont-muted">{words.graphNoConflicts}</p>
                  ) : (
                    <ul className="ont-graph-list">
                      {graphModel.tiers.conflict.map(node => (
                        <li key={node.id} className="ont-graph-node ont-graph-node-conflict">
                          {node.conflictState && <ConflictStatus state={node.conflictState} chinese={chinese} />}
                          <span>{node.label}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </div>
          )}
        </WorkbenchDataCard>
      )}
    </WorkbenchPageTabs>

    {preview && (
      <DetailDrawer
        open
        onOpenChange={next => {
          if (!next) {
            setPreview(undefined);
            if (document.activeElement === document.body) {
              opener.current?.focus({ preventScroll: true });
            }
          }
        }}
        title={words.panorama}
        code={previewEntity?.canonical_code}
        status={previewEntity ? <EntityStatus status={previewEntity.status} chinese={chinese} /> : undefined}
        onOpenFullDetail={() => open(preview)}
        fullDetailLabel={words.fullscreen}
        closeLabel={words.close}
        size="lg"
        className="ont-preview"
        onPrev={previewIndex > 0 && entityItems ? () => setPreview(entityItems[previewIndex - 1]!.entity_id) : undefined}
        onNext={
          previewIndex >= 0 && entityItems && previewIndex < entityItems.length - 1
            ? () => setPreview(entityItems[previewIndex + 1]!.entity_id)
            : undefined
        }
      >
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
      </DetailDrawer>
    )}
  </>;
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
      : (key === 'owner_line' || key === 'product_line') ? formatOwnerLine(String(value), chinese)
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
  const ownerDisplay = formatOwnerLine(entity.owner_line, chinese, { emptyLabel: words.noOwner });
  const basics = <section className="sw-card border-border ont-results">
      <div className="ont-subheading">
        <h2>{entity.display_name}</h2>
        <div className="ont-cell-summary">
          <EntityStatus status={entity.status} chinese={chinese} />
          {activeLock && <StatusPill tone="warn">{words.nodeLocked}</StatusPill>}
        </div>
      </div>
      <p><code>{entity.canonical_code}</code> · {formatEntityType(entity.entity_type, chinese)} · {ownerDisplay}</p>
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
          { key: 'urn', header: words.logicalUrn, cell: row => <span className="ont-mono" title={row.urn}>{row.urn}</span> },
          { key: 'source', header: words.source, cell: row => <span className="whitespace-nowrap">{formatSource(row.source_system, chinese)}</span> },
          { key: 'native', header: words.nativeId, cell: row => <span className="ont-mono" title={row.native_id}>{row.native_id}</span> },
          { key: 'primary', header: words.identity, cell: row => <span className="ont-compact-cell">{row.is_primary ? words.primary : words.alias}</span> },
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
