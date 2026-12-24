import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button, CollectionView, DetailDrawer, StatusPill, isRequestCancellation,
  type CollectionColumnOption, type CollectionFilterDef, type CollectionFilterValues, type CollectionSortOption,
  type StatusPillProps,
} from '@soundworkbench/workbench-kit';
import type { HostReadFn } from '../lib/nocobase-api.js';
import {
  PlmWeeklyReadError, fetchPlmWeeklyHistory, fetchPlmWeeklySnapshot, shiftUtcWeek, utcMondayFromDate,
  type PlmWeeklySnapshot, type WeeklyContent, type WeeklyProjectItem,
} from '../lib/plm-weekly-api.js';

export interface WeeklyMeetingBoardProps {
  viewerKey?: string;
  refreshTick?: number;
  onForbidden?: () => void;
  readHost?: HostReadFn;
}

interface WeeklyRow extends WeeklyProjectItem {
  activeWeekly: WeeklyContent;
}

function requiredTone(value: boolean | null): StatusPillProps['tone'] {
  if (value === true) return 'info';
  return 'neutral';
}

function renderRequiredStatus(value: boolean | null) {
  if (value === null) return <span className="hub-stage-empty">未填写</span>;
  return <StatusPill tone={requiredTone(value)}>{value ? '需要周会' : '不需要'}</StatusPill>;
}

function formatFetchedTime(value: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function WeeklyMeetingBoard({ viewerKey, refreshTick = 0, onForbidden, readHost }: WeeklyMeetingBoardProps) {
  const [snapshot, setSnapshot] = useState<PlmWeeklySnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [historyWeek, setHistoryWeek] = useState<string | null>(null);
  const [historyMap, setHistoryMap] = useState<Map<string, WeeklyContent> | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyReloadNonce, setHistoryReloadNonce] = useState(0);

  const [search, setSearch] = useState('');
  const [filterValues, setFilterValues] = useState<CollectionFilterValues>({});
  const [openId, setOpenId] = useState<string | null>(null);

  const onForbiddenRef = useRef(onForbidden);
  onForbiddenRef.current = onForbidden;

  // Reset all in-memory data whenever the viewer boundary changes.
  useEffect(() => {
    setSnapshot(null);
    setLoading(true);
    setError(null);
    setForbidden(false);
    setHistoryWeek(null);
    setHistoryMap(null);
    setHistoryLoading(false);
    setHistoryError(null);
    setSearch('');
    setFilterValues({});
    setOpenId(null);
  }, [viewerKey]);

  const handleForbidden = useCallback(() => {
    setForbidden(true);
    setSnapshot(null);
    setHistoryMap(null);
    setError(null);
    setHistoryError(null);
    setLoading(false);
    setHistoryLoading(false);
    onForbiddenRef.current?.();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetchPlmWeeklySnapshot(controller.signal, readHost)
      .then(data => {
        if (controller.signal.aborted) return;
        setSnapshot(data);
        setLoading(false);
      })
      .catch(err => {
        if (controller.signal.aborted || isRequestCancellation(err)) return;
        if (err instanceof PlmWeeklyReadError && err.isForbidden) {
          handleForbidden();
          return;
        }
        setLoading(false);
        setError(err instanceof Error && err.message ? err.message : '项目周会数据读取失败，请稍后重试。');
      });
    return () => controller.abort();
  }, [viewerKey, refreshTick, reloadNonce, handleForbidden, readHost]);

  const currentWeek = useMemo(
    () => utcMondayFromDate(snapshot?.today ?? Date.now()),
    [snapshot?.today],
  );
  const selectedWeek = historyWeek ?? currentWeek;
  const isHistoryWeek = historyWeek !== null;

  const projectIds = useMemo(
    () => (snapshot?.projects ?? []).map(item => item.id),
    [snapshot?.projects],
  );
  const projectIdsKey = useMemo(() => JSON.stringify(projectIds), [projectIds]);

  useEffect(() => {
    if (!historyWeek || !snapshot) {
      setHistoryMap(null);
      setHistoryLoading(false);
      setHistoryError(null);
      return;
    }
    const ids = JSON.parse(projectIdsKey) as string[];
    if (!ids.length) {
      setHistoryMap(new Map());
      setHistoryLoading(false);
      setHistoryError(null);
      return;
    }
    const controller = new AbortController();
    setHistoryLoading(true);
    setHistoryError(null);
    fetchPlmWeeklyHistory(historyWeek, ids, controller.signal, readHost)
      .then(items => {
        if (controller.signal.aborted) return;
        setHistoryMap(items);
        setHistoryLoading(false);
      })
      .catch(err => {
        if (controller.signal.aborted || isRequestCancellation(err)) return;
        if (err instanceof PlmWeeklyReadError && err.isForbidden) {
          handleForbidden();
          return;
        }
        setHistoryLoading(false);
        setHistoryError(err instanceof Error && err.message ? err.message : '历史周会快照读取失败，请稍后重试。');
      });
    return () => controller.abort();
  }, [historyWeek, snapshot, projectIdsKey, historyReloadNonce, handleForbidden, readHost]);

  const rows = useMemo<WeeklyRow[]>(() => {
    const projects = snapshot?.projects ?? [];
    if (!isHistoryWeek) {
      return projects.map(project => ({ ...project, activeWeekly: project.weekly }));
    }
    if (!historyMap) return [];
    const list: WeeklyRow[] = [];
    for (const project of projects) {
      const weekly = historyMap.get(project.id);
      if (weekly) list.push({ ...project, activeWeekly: weekly });
    }
    return list;
  }, [snapshot?.projects, isHistoryWeek, historyMap]);

  const requiredCount = useMemo(
    () => rows.filter(row => row.activeWeekly.required === true).length,
    [rows],
  );

  const stageOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows) {
      if (!row.stage) continue;
      counts.set(row.stage, (counts.get(row.stage) ?? 0) + 1);
    }
    return Array.from(counts, ([value, count]) => ({ value, label: value, count }));
  }, [rows]);

  const lineOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows) {
      if (!row.line) continue;
      counts.set(row.line, (counts.get(row.line) ?? 0) + 1);
    }
    return Array.from(counts, ([value, count]) => ({ value, label: value, count }));
  }, [rows]);

  const filters = useMemo<CollectionFilterDef<WeeklyRow>[]>(() => {
    const defs: CollectionFilterDef<WeeklyRow>[] = [
      {
        key: 'onlyRequired',
        label: '仅看需周会',
        type: 'boolean',
        pinned: true,
        getValue: row => row.activeWeekly.required === true,
      },
    ];
    if (stageOptions.length >= 2) {
      defs.push({
        key: 'stage',
        label: '当前阶段',
        pinned: true,
        options: stageOptions,
        getValue: row => row.stage,
      });
    }
    if (lineOptions.length >= 2) {
      defs.push({
        key: 'line',
        label: '产线',
        options: lineOptions,
        getValue: row => row.line,
      });
    }
    return defs;
  }, [stageOptions, lineOptions]);

  const columns = useMemo<CollectionColumnOption<WeeklyRow>[]>(() => [
    {
      key: 'name',
      label: '项目名称',
      primary: true,
      locked: true,
      render: row => (
        <button
          type="button"
          className="sw-cv-open"
          data-record-id={row.id}
          aria-haspopup="dialog"
          onClick={() => setOpenId(row.id)}
        >
          {row.name}
        </button>
      ),
    },
    {
      key: 'owner',
      label: '负责人',
      render: row => row.owner || <span className="hub-stage-empty">—</span>,
    },
    {
      key: 'stage',
      label: '当前阶段',
      render: row => (
        <span className="hub-weekly-meta">
          <span>{row.stage || '—'}</span>
          {row.line && <span>· {row.line}</span>}
          {row.overdueDays > 0 && <StatusPill tone="warn">延期 {row.overdueDays} 天</StatusPill>}
        </span>
      ),
    },
    {
      key: 'required',
      label: '需周会',
      render: row => renderRequiredStatus(row.activeWeekly.required),
    },
    {
      key: 'completed',
      label: '本周完成',
      render: row => (
        <div className="hub-weekly-clamp" title={row.activeWeekly.completed ?? undefined}>
          {row.activeWeekly.completed ?? <span className="hub-stage-empty">—</span>}
        </div>
      ),
    },
    {
      key: 'nextPlan',
      label: '下周计划',
      render: row => (
        <div className="hub-weekly-clamp" title={row.activeWeekly.nextPlan ?? undefined}>
          {row.activeWeekly.nextPlan ?? <span className="hub-stage-empty">—</span>}
        </div>
      ),
    },
    {
      key: 'risks',
      label: '核心风险',
      render: row => (
        <div className="hub-weekly-clamp" title={row.activeWeekly.risks ?? undefined}>
          {row.activeWeekly.risks ?? <span className="hub-stage-empty">—</span>}
        </div>
      ),
    },
  ], []);

  const sortOptions = useMemo<CollectionSortOption<WeeklyRow>[]>(() => [
    { key: 'name', label: '项目名称', getValue: row => row.name },
    { key: 'owner', label: '负责人', getValue: row => row.owner },
    { key: 'stage', label: '当前阶段', getValue: row => row.stage },
    { key: 'required', label: '需周会', getValue: row => (row.activeWeekly.required ? 1 : 0) },
  ], []);

  function moveWeek(delta: number) {
    const next = shiftUtcWeek(selectedWeek, delta);
    setHistoryWeek(next < currentWeek ? next : null);
    setOpenId(null);
  }

  function backToCurrentWeek() {
    setHistoryWeek(null);
    setOpenId(null);
  }

  function retryActive() {
    if (error) setReloadNonce(n => n + 1);
    else if (historyError) setHistoryReloadNonce(n => n + 1);
  }

  if (forbidden) return null;

  const activeLoading = loading || historyLoading;
  const activeError = error ?? historyError;
  const openIndex = openId ? rows.findIndex(item => item.id === openId) : -1;
  const openRow = openIndex >= 0 ? rows[openIndex] : undefined;
  const fetchedLabel = formatFetchedTime(snapshot?.fetchedAt ?? '');

  return (
    <>
      <CollectionView<WeeklyRow>
        label="项目周会"
        items={rows}
        getItemId={row => row.id}
        loading={activeLoading}
        loadingMessage={isHistoryWeek ? '正在加载历史周会快照…' : '正在加载项目周会…'}
        error={activeError}
        onRetry={retryActive}
        searchable
        searchPlaceholder="搜索项目名、负责人、阶段或周会内容"
        getSearchText={row => [
          row.id,
          row.name,
          row.owner,
          row.stage,
          row.line,
          row.activeWeekly.completed,
          row.activeWeekly.nextPlan,
          row.activeWeekly.risks,
        ].filter(Boolean).join(' ')}
        search={search}
        onSearchChange={setSearch}
        filters={filters}
        filterValues={filterValues}
        onFilterValuesChange={setFilterValues}
        sortOptions={sortOptions}
        columns={columns}
        actions={
          <div className="hub-weekly-toolbar" role="group" aria-label="周次切换">
            <Button size="sm" variant="ghost" disabled={activeLoading} onClick={() => moveWeek(-1)}>上一周</Button>
            <StatusPill tone={isHistoryWeek ? 'info' : 'neutral'}>{selectedWeek} 当周</StatusPill>
            <Button size="sm" variant="ghost" disabled={activeLoading || !isHistoryWeek} onClick={() => moveWeek(1)}>下一周</Button>
            {isHistoryWeek && (
              <Button size="sm" variant="outline" disabled={activeLoading} onClick={backToCurrentWeek}>回到本周</Button>
            )}
            {!activeLoading && !activeError && (
              <StatusPill tone="info">需周会 {requiredCount} / {rows.length}</StatusPill>
            )}
          </div>
        }
        emptyTitle={isHistoryWeek ? '该周暂无周会快照' : '暂无可见项目周会'}
        emptyDescription={
          isHistoryWeek
            ? `${selectedWeek} 当周未查询到历史周会记录，可切换其他周次查看。`
            : '当前账号暂无可查看的研发项目周会数据。'
        }
      />

      <DetailDrawer
        open={Boolean(openRow)}
        onOpenChange={open => { if (!open) setOpenId(null); }}
        title={openRow?.name ?? ''}
        code={openRow?.id}
        description={
          openRow
            ? [openRow.owner || '未指定负责人', openRow.stage, openRow.line, openRow.status].filter(Boolean).join(' · ')
            : undefined
        }
        status={openRow ? renderRequiredStatus(openRow.activeWeekly.required) : undefined}
        recordKey={openRow?.id}
        size="md"
        onPrev={openIndex > 0 ? () => setOpenId(rows[openIndex - 1]!.id) : undefined}
        onNext={openIndex >= 0 && openIndex < rows.length - 1 ? () => setOpenId(rows[openIndex + 1]!.id) : undefined}
        position={openIndex >= 0 && rows.length > 1 ? { current: openIndex + 1, total: rows.length } : undefined}
        footer={<Button variant="outline" onClick={() => setOpenId(null)}>关闭</Button>}
      >
        {openRow && (
          <div className="hub-weekly-detail">
            <div className="hub-weekly-meta">
              <StatusPill tone={isHistoryWeek ? 'info' : 'neutral'}>{selectedWeek} 当周</StatusPill>
              {openRow.overdueDays > 0 && <StatusPill tone="warn">延期 {openRow.overdueDays} 天</StatusPill>}
              {fetchedLabel && <span>同步于 {fetchedLabel}</span>}
            </div>
            <section className="hub-weekly-section">
              <div className="hub-weekly-section-label">本周完成</div>
              <p className="hub-weekly-section-body">{openRow.activeWeekly.completed ?? '暂无记录'}</p>
            </section>
            <section className="hub-weekly-section">
              <div className="hub-weekly-section-label">下周计划</div>
              <p className="hub-weekly-section-body">{openRow.activeWeekly.nextPlan ?? '暂无记录'}</p>
            </section>
            <section className="hub-weekly-section">
              <div className="hub-weekly-section-label">核心风险</div>
              <p className="hub-weekly-section-body">{openRow.activeWeekly.risks ?? '暂无记录'}</p>
            </section>
          </div>
        )}
      </DetailDrawer>
    </>
  );
}
