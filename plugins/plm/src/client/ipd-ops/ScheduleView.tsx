import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  CollectionView,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionFilterValues,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  StatusPill,
  WorkbenchPageHeader,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import {
  IPD_SCHEDULE_LOAD_LABELS,
  IPD_SCHEDULE_LOAD_LEVELS,
  type IpdScheduleLoadLevel,
  type IpdScheduleRow,
  type IpdScheduleWeeklyCell,
  type IpdScheduleWeeklyLoadFilter,
  type IpdScheduleWeeklyLoadResponse,
} from '../../shared/ipd-ops/index';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { errorText } from '../api/feedback';
import { getCached, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { deferPanel } from '../deferPanel';
import type { RdSubmoduleOverviewBoardProps } from '../components/RdSubmoduleOverviewBoard';
import { useListPage } from '../ui/useListPage';
import { fetchIpdScheduleWeeklyLoad } from './ipdOpsApi';
import { LedgerFooter, useIpdWave2bStyles } from './ipdWave2bStyles';
import type { IpdProjectOption } from './RequirementsView';
import { IPD_OPS_TOKENS, NEUTRAL_BORDER, RightDrawer } from './sharedStyles';

const CapacityBaselinePanel = deferPanel(() =>
  import('../capacity-baseline/index').then((m) => m.CapacityBaselinePanel),
);
const RdSubmoduleOverviewBoard = deferPanel(() =>
  import('../components/ProjectsView').then((m) => m.RdSubmoduleOverviewBoard),
);

const SCHEDULE_LOAD_TONE: Record<IpdScheduleLoadLevel, 'ok' | 'warn' | 'danger'> = {
  normal: 'ok',
  full: 'warn',
  overload: 'danger',
};

const HEAT_CELL_NUM_STYLE = {
  alignItems: 'flex-end',
  textAlign: 'right',
  fontVariantNumeric: 'tabular-nums',
} as const;

const LIST_ONLY_MODES: readonly ['list'] = ['list'];
const SCHEDULE_EXPORTABLE = { fileName: '6周排期负载表.csv' } as const;
const EMPTY_PROJECT_OPTIONS: IpdProjectOption[] = [];
const getScheduleRowId = (row: IpdScheduleRow) => row.rowKey;

function peakLevelOf(row: IpdScheduleRow): IpdScheduleLoadLevel {
  if (row.cells.some((c) => c.loadLevel === 'overload')) return 'overload';
  if (row.cells.some((c) => c.loadLevel === 'full')) return 'full';
  return 'normal';
}

const MemoScheduleGrid = React.memo(function MemoScheduleGrid({
  items,
  totalCount,
  columns,
  loading,
  search,
  onSearchChange,
  filters,
  filterValues,
  onFilterValuesChange,
  onClearAllFilters,
}: {
  items: readonly IpdScheduleRow[];
  totalCount: number;
  columns: readonly CollectionColumnOption<IpdScheduleRow>[];
  loading: boolean;
  search: string;
  onSearchChange: (next: string) => void;
  filters: readonly CollectionFilterDef<IpdScheduleRow>[];
  filterValues: CollectionFilterValues;
  onFilterValuesChange: (next: CollectionFilterValues) => void;
  onClearAllFilters: () => void;
}) {
  return (
    <CollectionView<IpdScheduleRow>
      label="6周排期负载表"
      manual
      items={items}
      getItemId={getScheduleRowId}
      totalCount={totalCount}
      columns={columns}
      modes={LIST_ONLY_MODES}
      defaultDisplayMode="list"
      tableEngine="grid"
      density="compact"
      exportable={SCHEDULE_EXPORTABLE}
      searchable
      searchPlaceholder="搜索成员、专业组或部门…"
      search={search}
      onSearchChange={onSearchChange}
      filters={filters}
      filterValues={filterValues}
      onFilterValuesChange={onFilterValuesChange}
      onClearAllFilters={onClearAllFilters}
      loading={loading}
      loadingMessage="正在加载 6 周排期负载…"
      emptyTitle="当前筛选条件下暂无排期负载记录"
    />
  );
});

export interface ScheduleViewProps {
  apiClient?: APIClientLike | null;
  projectOptions?: IpdProjectOption[];
  initialData?: IpdScheduleWeeklyLoadResponse;
  onFetchSchedule?: (filter: IpdScheduleWeeklyLoadFilter) => Promise<IpdScheduleWeeklyLoadResponse>;
  onFetchDashboard?: RdSubmoduleOverviewBoardProps['onFetchDashboard'];
}

export function ScheduleView({
  apiClient,
  projectOptions = EMPTY_PROJECT_OPTIONS,
  initialData,
  onFetchSchedule = fetchIpdScheduleWeeklyLoad,
  onFetchDashboard,
}: ScheduleViewProps) {
  useIpdWave2bStyles();
  const swrScopeKey = useSwrScopeKey();
  const useDefaultFetcher = onFetchSchedule === fetchIpdScheduleWeeklyLoad;
  const [tab, setTab] = useState<'weekly' | 'baseline' | 'board'>('weekly');
  const [groupBy, setGroupBy] = useState<'member' | 'team'>('member');
  const [projectFilter, setProjectFilter] = useState<string[]>([]);
  const [loadFilter, setLoadFilter] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const cacheKey = `ipd:schedule:${groupBy}:${projectFilter.length === 1 ? projectFilter[0] : 'all'}`;
  const initialCached = !initialData && useDefaultFetcher
    ? getCached<IpdScheduleWeeklyLoadResponse>(swrScopeKey, cacheKey)
    : undefined;
  const [data, setData] = useState<IpdScheduleWeeklyLoadResponse | null>(initialData ?? initialCached ?? null);
  const [loading, setLoading] = useState(!initialData && !initialCached);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedCell, setSelectedCell] = useState<{ row: IpdScheduleRow; cell: IpdScheduleWeeklyCell; weekLabel: string } | null>(null);
  const hasDataRef = useRef(Boolean(initialData || initialCached));
  hasDataRef.current = Boolean(data);

  const loadSchedule = useCallback(async () => {
    if (!hasDataRef.current) setLoading(true);
    setErrorMsg(null);
    try {
      const filter = {
        groupBy,
        projectId: projectFilter.length === 1 ? projectFilter[0] : undefined,
      };
      const res = useDefaultFetcher
        ? await swrFetch(swrScopeKey, cacheKey, () => onFetchSchedule(filter))
        : await onFetchSchedule(filter);
      setData(res);
    } catch (err) {
      setErrorMsg(errorText(err, '加载排期负载失败'));
    } finally {
      setLoading(false);
    }
  }, [cacheKey, groupBy, onFetchSchedule, projectFilter, swrScopeKey, useDefaultFetcher]);

  useEffect(() => {
    if (!initialData && tab === 'weekly') void loadSchedule();
  }, [initialData, loadSchedule, tab]);

  const allRows = useMemo(() => data?.rows ?? [], [data?.rows]);
  const weeks = useMemo(() => data?.weeks ?? [], [data?.weeks]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allRows.filter((row) => {
      if (loadFilter.length) {
        const hasLevel = row.cells.some((c) => loadFilter.includes(c.loadLevel));
        if (!hasLevel) return false;
      }
      if (projectFilter.length > 0) {
        const hasProj = row.cells.some((c) => c.tasks.some((t) => projectFilter.includes(t.projectId)));
        if (!hasProj) return false;
      }
      if (q) {
        const hay = `${row.label} ${row.deptName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allRows, loadFilter, projectFilter, query]);

  const filterKey = JSON.stringify({ query, loadFilter, projectFilter, groupBy });
  const { offset: pageOffset, pagination } = useListPage(
    filteredRows,
    '排期分页',
    filterKey,
    20,
  );
  const pagedRows = useMemo(
    () => filteredRows.slice(pageOffset, pageOffset + 20),
    [filteredRows, pageOffset],
  );

  const resetFilters = useCallback(() => {
    setQuery('');
    setLoadFilter([]);
    setProjectFilter([]);
  }, []);

  const collectionFilters = useMemo<readonly CollectionFilterDef<IpdScheduleRow>[]>(() => {
    const defs: CollectionFilterDef<IpdScheduleRow>[] = [
      {
        key: 'load',
        label: '负荷状态',
        pinned: true,
        options: IPD_SCHEDULE_LOAD_LEVELS.map((level) => ({
          value: level,
          label: IPD_SCHEDULE_LOAD_LABELS[level],
          count: allRows.filter((row) => row.cells.some((c) => c.loadLevel === level)).length,
        })),
      },
    ];
    if (projectOptions.length > 0) {
      defs.push({
        key: 'project',
        label: '项目',
        pinned: true,
        searchable: true,
        options: projectOptions.map((p) => ({
          value: p.projectId,
          label: formatProjectDisplayName(p.projectId, p.projectName),
          count: allRows.filter((row) =>
            row.cells.some((c) => c.tasks.some((t) => t.projectId === p.projectId)),
          ).length,
        })),
      });
    }
    return defs;
  }, [allRows, projectOptions]);

  const collectionFilterValues = useMemo<CollectionFilterValues>(
    () => ({
      ...(loadFilter.length ? { load: loadFilter } : {}),
      ...(projectFilter.length ? { project: projectFilter } : {}),
    }),
    [loadFilter, projectFilter],
  );

  const handleCollectionFiltersChange = useCallback((next: CollectionFilterValues) => {
    setLoadFilter([...(next.load ?? [])]);
    setProjectFilter([...(next.project ?? [])]);
  }, []);

  const columns = useMemo<readonly CollectionColumnOption<IpdScheduleRow>[]>(
    () => [
      {
        key: 'label',
        label: groupBy === 'team' ? '专业组' : '成员',
        primary: true,
        pinned: 'left',
        minWidth: 130,
        filter: 'text',
        filterValueGetter: (row) => row.label,
        render: (row) => (
          <span
            className="rd-col-nowrap"
            data-schedule-row={row.rowKey}
            style={{ fontWeight: 500, whiteSpace: 'nowrap' }}
          >
            {row.label}
          </span>
        ),
      },
      {
        key: 'deptName',
        label: '部门',
        minWidth: 100,
        filter: 'text',
        filterValueGetter: (row) => row.deptName || '',
        render: (row) => (
          <span style={{ color: 'var(--muted-foreground)' }}>{row.deptName || '—'}</span>
        ),
      },
      ...weeks.map<CollectionColumnOption<IpdScheduleRow>>((week) => ({
        key: `week:${week.weekKey}`,
        label: week.label,
        align: 'right',
        minWidth: 124,
        filter: 'number',
        filterValueGetter: (row) => row.cells.find((c) => c.weekKey === week.weekKey)?.utilizationPct ?? null,
        render: (row) => {
          const cell = row.cells.find((c) => c.weekKey === week.weekKey);
          if (!cell) return '—';
          return (
            <button
              type="button"
              className="rd-heat-cell"
              style={HEAT_CELL_NUM_STYLE}
              data-level={cell.loadLevel}
              data-schedule-cell={`${row.rowKey}:${cell.weekKey}`}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedCell({
                  row,
                  cell,
                  weekLabel: week.label,
                });
              }}
            >
              <span className="rd-heat-pct">
                {cell.utilizationPct}% · {IPD_SCHEDULE_LOAD_LABELS[cell.loadLevel]}
              </span>
              <span className="rd-heat-sub">
                {cell.allocatedHours}h / {cell.capacityHours}h · {cell.taskCount} 项
              </span>
            </button>
          );
        },
      })),
      {
        key: 'peak',
        label: '峰值负载',
        align: 'right',
        minWidth: 120,
        filter: 'number',
        filterValueGetter: (row) => row.peakUtilizationPct,
        render: (row) => {
          const peak = peakLevelOf(row);
          return (
            <StatusPill tone={SCHEDULE_LOAD_TONE[peak]}>
              {row.peakUtilizationPct}% · {IPD_SCHEDULE_LOAD_LABELS[peak]}
            </StatusPill>
          );
        },
      },
    ],
    [groupBy, weeks],
  );

  return (
    <section className="rd-ipd-page" data-ipd-view="schedule">
      <WorkbenchPageHeader title="人员排期" />

      <div className="rd-seg-row">
        <WorkbenchTabs<'weekly' | 'baseline' | 'board'>
          label="排期子视图"
          value={tab}
          onChange={setTab}
          items={[
            { key: 'weekly', label: '6周负载' },
            { key: 'baseline', label: '产能基线' },
            { key: 'board', label: '看板' },
          ]}
        />
        {tab === 'weekly' && (
          <WorkbenchTabs<'member' | 'team'>
            label="排期维度"
            value={groupBy}
            onChange={setGroupBy}
            items={[
              { key: 'member', label: '按成员' },
              { key: 'team', label: '按专业组' },
            ]}
          />
        )}
      </div>

      {tab === 'board' ? (
        <RdSubmoduleOverviewBoard module="capacity" onFetchDashboard={onFetchDashboard} />
      ) : tab === 'baseline' ? (
        <div data-schedule-baseline-mount="true">
          <CapacityBaselinePanel apiClient={apiClient} />
        </div>
      ) : (
        <>
          {errorMsg && <Alert variant="destructive" onRetry={loadSchedule}>{errorMsg}</Alert>}
          <div className="rd-ledger-table-wrap">
            <MemoScheduleGrid
              items={pagedRows}
              totalCount={filteredRows.length}
              columns={columns}
              loading={loading && !data}
              search={query}
              onSearchChange={setQuery}
              filters={collectionFilters}
              filterValues={collectionFilterValues}
              onFilterValuesChange={handleCollectionFiltersChange}
              onClearAllFilters={resetFilters}
            />
            <LedgerFooter
              summary={`共 ${filteredRows.length} 行排期负载`}
              pagination={pagination}
            />
          </div>
        </>
      )}

      <RightDrawer
        open={Boolean(selectedCell)}
        title={selectedCell ? `${selectedCell.row.label} · ${selectedCell.weekLabel}` : '排期任务明细'}
        subtitle={
          selectedCell
            ? `已排 ${selectedCell.cell.allocatedHours}h / 容量 ${selectedCell.cell.capacityHours}h（${selectedCell.cell.utilizationPct}% · ${IPD_SCHEDULE_LOAD_LABELS[selectedCell.cell.loadLevel]}）`
            : undefined
        }
        drawerKey="schedule-cell-drawer"
        onClose={() => setSelectedCell(null)}
      >
        {selectedCell && selectedCell.cell.tasks.length === 0 ? (
          <div style={{ fontSize: 13, color: IPD_OPS_TOKENS.textSecondary }}>该周暂无已分配的研发任务。</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {selectedCell?.cell.tasks.map((task) => (
              <div
                key={task.id}
                data-schedule-drawer-task={task.taskCode}
                style={{
                  padding: '10px 12px',
                  border: NEUTRAL_BORDER,
                  borderRadius: 8,
                  background: IPD_OPS_TOKENS.surfaceMuted,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                  <strong style={{ fontSize: 13 }}>{task.title}</strong>
                  <StatusPill tone="info">{task.allocatedHours}h</StatusPill>
                </div>
                <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>
                  {task.taskCode} · {formatProjectDisplayName(task.projectId, task.projectName)} · {task.priority}
                </div>
                <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>
                  排期：{task.plannedStart || '—'} ~ {task.plannedEnd || '—'}
                </div>
              </div>
            ))}
          </div>
        )}
      </RightDrawer>
    </section>
  );
}
