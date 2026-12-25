import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DetailDrawer,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import { Button, StatusPill, Tabs, TabsContent, TabsList, TabsTrigger, Textarea, type WorkbenchColumn } from '@soundworkbench/workbench-kit/patterns';
import { weeklyFields, weeklyMonday, weeklyTextLimit, type Weekly, type WeeklySnapshot } from '../../shared/weekly';
import type { RdProject } from '../../shared/types';
import { errorText } from '../api/feedback';
import { fetchWeeklyBoard, fetchWeeklyHistory, updateIpdProject } from '../ipd/ipdEngineApi';
import { GroupBySelect, WEEKLY_GROUP_OPTIONS, type WeeklyGroupBy } from '../ui/listGrouping';
import { RdSelect } from '../ui/RdSelect';
import { useListPage } from '../ui/useListPage';
import type { OpenProject, ProjectRow } from './projectModel';
import {
  minWidthForColumn,
  readWeeklyColWidths,
  readWeeklyRowHeight,
  WEEKLY_ROW_HEIGHT_OPTIONS,
  WeeklyBoardTable,
  writeWeeklyColWidths,
  writeWeeklyRowHeight,
  type WeeklyRowHeight,
} from './WeeklyBoardTable';

const choices = [
  { value: 'unset', label: '未填写' }, { value: 'yes', label: '是' }, { value: 'no', label: '否' },
];
function meeting(value?: boolean | null) {
  return value == null ? 'unset' : value ? 'yes' : 'no';
}
const wrap: React.CSSProperties = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' };

function History({ id }: { id: string }) {
  const [items, setItems] = useState<WeeklySnapshot[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    fetchWeeklyHistory(id, controller.signal).then(result => {
      if (!controller.signal.aborted) setItems(result.items);
    }).catch(err => {
      if (!controller.signal.aborted) setError(errorText(err, '周会记录加载失败'));
    });
    return () => controller.abort();
  }, [id]);
  if (error) return <p role="alert">{error}</p>;
  if (!items) return <p role="status">正在加载周会记录…</p>;
  if (!items.length) return <p>暂无周会记录</p>;
  return <div className="rd-weekly-history">{items.map(item =>
    <section key={item.weekStart} aria-label={item.weekStart + ' 当周'}>
      <header>
        <StatusPill tone="neutral">{item.weekStart} 当周</StatusPill>
        <StatusPill tone={item.required ? 'info' : 'neutral'}>
          {item.required == null ? '周会未填写' : item.required ? '需要周会' : '不需要周会'}
        </StatusPill>
      </header>
      <div className="rd-weekly-columns">
        {weeklyFields.map(({ key, label }) => key !== 'required' && <div key={key}>
          <strong>{label}</strong>
          <div style={wrap}>{item[key] || '未填写'}</div>
        </div>)}
      </div>
    </section>)}</div>;
}

function WeeklyEditor({ project, close, saved }: {
  project: RdProject; close: () => void; saved: (project: RdProject) => void;
}) {
  const [draft, setDraft] = useState<Partial<Weekly>>(project.weekly ?? {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const changes = Object.fromEntries(weeklyFields.flatMap(({ key }) => {
    const input = draft[key];
    const value = typeof input === 'string' ? input.trim() || null : input ?? null;
    return value === (project.weekly?.[key] ?? null) ? [] : [[key, value]];
  }));
  return <form style={{ display: 'grid', gap: 16 }} onSubmit={async event => {
    event.preventDefault();
    if (busy || !project.lockVersion || !Object.keys(changes).length) return;
    setBusy(true);
    setError('');
    try {
      const result = await updateIpdProject({
        projectId: project.id, expectedLockVersion: project.lockVersion, weekly: changes,
      });
      saved({ ...project, weekly: result.project.weekly, lockVersion: result.project.lockVersion });
    } catch (err) {
      setError(errorText(err, '周会内容保存失败，请刷新后重试'));
      setBusy(false);
    }
  }}>
    {weeklyFields.map(({ key, label }) => key === 'required'
      ? <label key={key}>{label}<RdSelect aria-label={label} disabled={busy} options={choices}
          value={meeting(draft.required)} onValueChange={v => setDraft({ ...draft, required: v === 'unset' ? null : v === 'yes' })} /></label>
      : <label key={key}>{label}<Textarea aria-label={label} disabled={busy} rows={4} maxLength={weeklyTextLimit}
          value={draft[key] ?? ''} onChange={e => setDraft({ ...draft, [key]: e.target.value })} /></label>)}
    {error && <p role="alert">{error}</p>}
    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}><Button type="button" variant="ghost" disabled={busy} onClick={close}>取消</Button>
      <Button type="submit" disabled={busy || !Object.keys(changes).length}>{busy ? '保存中…' : '保存周会'}</Button></div>
  </form>;
}

const visibilityKey = 'rd.weekly.columns.v1';

export const WEEKLY_COLLECTION_COLUMNS: readonly CollectionColumnOption<ProjectRow>[] = [
  { key: 'project', label: '项目名称', primary: true, locked: true },
  { key: 'owner', label: '负责人' },
  { key: 'stage', label: '阶段' },
  ...weeklyFields.map(({ key, label }) => ({ key, label })),
  { key: 'actions', label: '操作' },
];
const ALL_WEEKLY_COLUMN_KEYS = WEEKLY_COLLECTION_COLUMNS.map(c => c.key);

function readVisibleColumns(): string[] {
  try {
    const hidden: unknown = JSON.parse(localStorage.getItem(visibilityKey) ?? '[]');
    if (Array.isArray(hidden)) {
      const hiddenSet = new Set(hidden.filter((k): k is string => typeof k === 'string' && k !== 'project'));
      return ALL_WEEKLY_COLUMN_KEYS.filter(k => !hiddenSet.has(k));
    }
  } catch { /* Browser storage can be unavailable. */ }
  return [...ALL_WEEKLY_COLUMN_KEYS];
}

export interface WeeklyBoardProps {
  rows: ProjectRow[];
  open: OpenProject;
  filterKey: string;
  canWrite?: boolean;
  refresh?: () => void;
}

export function useWeeklyBoardController({ rows, open, filterKey, canWrite, refresh }: WeeklyBoardProps) {
  const [visibleColumns, setVisibleColumnsState] = useState<string[]>(readVisibleColumns);
  function setVisibleColumns(nextKeys: readonly string[]) {
    const normalized = ALL_WEEKLY_COLUMN_KEYS.filter(k => k === 'project' || nextKeys.includes(k));
    setVisibleColumnsState(normalized);
    try {
      const hidden = ALL_WEEKLY_COLUMN_KEYS.filter(k => k !== 'project' && !normalized.includes(k));
      localStorage.setItem(visibilityKey, JSON.stringify(hidden));
    } catch { /* The selection still applies until unmount. */ }
  }
  const [groupBy, setGroupBy] = useState<WeeklyGroupBy>('none');
  const [rowHeight, setRowHeight] = useState<WeeklyRowHeight>(readWeeklyRowHeight);
  function updateRowHeight(next: WeeklyRowHeight) {
    setRowHeight(next);
    writeWeeklyRowHeight(next);
  }
  const [colWidths, setColWidths] = useState<Record<string, number>>(readWeeklyColWidths);
  function resetColWidths() {
    setColWidths({});
    writeWeeklyColWidths({});
  }
  const handleColumnResized = useCallback((colKey: string, width: number) => {
    const clamped = Math.max(minWidthForColumn(colKey), Math.round(width));
    setColWidths(prev => {
      if (prev[colKey] === clamped) return prev;
      const next = { ...prev, [colKey]: clamped };
      writeWeeklyColWidths(next);
      return next;
    });
  }, []);
  const [filter, setFilter] = useState('all');
  const [panel, setPanel] = useState<{ project: RdProject; tab: string }>();
  const [updates, setUpdates] = useState<Map<string, RdProject>>(new Map());
  const thisWeek = weeklyMonday(Date.now());
  const [historyWeek, setHistoryWeek] = useState<string>();
  const week = historyWeek ?? thisWeek;
  const move = (delta: number) => {
    const next = weeklyMonday(Date.parse(week) + delta * 7 * 86400000);
    setHistoryWeek(next < thisWeek ? next : undefined);
  };
  const ids = JSON.stringify(rows.map(row => row.project.id));
  const [history, setHistory] = useState<{
    week: string; ids: string; items?: Map<string, Weekly>; error?: string;
  }>();
  useEffect(() => {
    if (!historyWeek) return;
    const controller = new AbortController();
    fetchWeeklyBoard(historyWeek, JSON.parse(ids), controller.signal).then(items => {
      if (!controller.signal.aborted) setHistory({ week: historyWeek, ids, items });
    }).catch(err => {
      if (!controller.signal.aborted) setHistory({ week: historyWeek, ids, error: errorText(err, '周快照加载失败') });
    });
    return () => controller.abort();
  }, [historyWeek, ids]);
  const loaded = history?.week === week && history.ids === ids ? history : undefined;
  const pending = Boolean(historyWeek && !loaded);
  const openRef = useRef(open);
  openRef.current = open;
  const stableOpen = useCallback<OpenProject>((...args) => openRef.current(...args), []);

  const current = useMemo(() => rows.map(row => {
    const saved = updates.get(row.project.id);
    return saved && (saved.lockVersion ?? 0) > (row.project.lockVersion ?? 0) ? { ...row, project: saved } : row;
  }), [rows, updates]);
  // Only the weekly cells use the selected snapshot. Project navigation and edits always use live records.
  const values = useCallback(
    (project: RdProject) => (historyWeek ? loaded?.items?.get(project.id) : project.weekly),
    [historyWeek, loaded],
  );
  const reports = useMemo(
    () => (historyWeek ? current.filter(row => values(row.project)) : current),
    [historyWeek, current, values],
  );
  const visible = useMemo(
    () => reports.filter(({ project }) => filter === 'all' || meeting(values(project)?.required) === filter),
    [reports, filter, values],
  );
  const page = useListPage(visible, '周会看板分页', filterKey + filter + week, 20);
  const close = () => setPanel(undefined);
  const editable = useCallback(
    (project: RdProject) => Boolean(canWrite && project.lockVersion && project.status !== 'archived'),
    [canWrite],
  );
  const compact = rowHeight === 'compact';

  const columns: WorkbenchColumn<ProjectRow>[] = useMemo(() => [
    { key: 'project', header: '项目名称', cell: ({ project }) => (
      <button
        type="button"
        className={compact ? 'rd-row-link rd-cell-clamp-2' : 'rd-row-link'}
        style={compact ? undefined : { ...wrap, textAlign: 'left' }}
        title={project.n}
        onClick={event => {
          event.stopPropagation();
          stableOpen(project);
        }}
      >
        {project.n}
      </button>
    ) },
    { key: 'owner', header: '负责人', cell: ({ owner }) => <span className="rd-col-nowrap">{owner || '—'}</span> },
    { key: 'stage', header: '阶段', cell: ({ project }) => <span className="rd-col-nowrap">{project.st || '—'}</span> },
    ...weeklyFields.map(({ key, label }) => ({ key, header: label, cell: ({ project }: ProjectRow) =>
      key === 'required' ? <span className="rd-col-nowrap"><StatusPill tone={values(project)?.required ? 'info' : 'neutral'}>
        {choices.find(c => c.value === meeting(values(project)?.required))?.label}</StatusPill></span>
        : (
          <div
            className={compact ? 'rd-cell-clamp-2' : undefined}
            data-weekly-text-cell={key}
            title={values(project)?.[key] || undefined}
            style={compact ? { minWidth: 116, maxWidth: 300 } : { ...wrap, minWidth: 116 }}
          >
            {values(project)?.[key] || '—'}
          </div>
        ) })),
    { key: 'actions', header: '操作', cell: ({ project }) => <div className="rd-inline-actions">
      {!historyWeek && editable(project) &&
        <Button size="sm" variant="outline" onClick={event => { event.stopPropagation(); setPanel({ project, tab: 'edit' }); }}>编辑周会</Button>}
      <Button size="sm" variant="ghost" onClick={event => { event.stopPropagation(); setPanel({ project, tab: 'history' }); }}>周会记录</Button>
    </div> },
  ], [compact, stableOpen, values, historyWeek, editable]);

  const collectionColumns: CollectionColumnOption<ProjectRow>[] = useMemo(() => columns.map(col => {
    const key = col.key;
    const isProject = key === 'project';
    const isActions = key === 'actions';
    const width = colWidths[key] ?? (isProject ? 184 : isActions ? 164 : undefined);
    const filterValueGetter: CollectionColumnOption<ProjectRow>['filterValueGetter'] = isProject
      ? row => row.project.n
      : key === 'owner'
        ? row => row.owner || ''
        : key === 'stage'
          ? row => row.project.st || ''
          : key === 'required'
            ? row => choices.find(c => c.value === meeting(values(row.project)?.required))?.label ?? ''
            : isActions
              ? undefined
              : row => String(values(row.project)?.[key as keyof Weekly] ?? '');
    return {
      key,
      label: String(col.header),
      primary: isProject,
      locked: isProject,
      pinned: isProject ? 'left' : isActions ? 'right' : undefined,
      minWidth: minWidthForColumn(key),
      ...(width != null ? { width } : {}),
      ...(!isActions ? { filter: 'text' as const, filterValueGetter } : {}),
      render: row => col.cell(row),
    };
  }), [columns, colWidths, values]);

  const toolbarActions = (
    <div className="rd-weekly-actions">
      <Button size="sm" variant="ghost" onClick={() => move(-1)}>上一周</Button>
      <strong aria-live="polite">{week} 当周</strong>
      <Button size="sm" variant="ghost" disabled={!historyWeek} onClick={() => move(1)}>下一周</Button>
      {historyWeek && <Button size="sm" variant="outline" onClick={() => setHistoryWeek(undefined)}>回到本周</Button>}
      {!pending && !(historyWeek && loaded?.error) && <StatusPill tone="info">
        需要周会 {reports.filter(row => values(row.project)?.required).length} / {reports.length}
      </StatusPill>}
      <div className="rd-weekly-filter">
        <RdSelect aria-label="筛选是否需要周会" value={filter} onValueChange={setFilter}
          options={[{ value: 'all', label: '全部' }, { value: 'yes', label: '需要周会' }, { value: 'no', label: '不需要周会' }]} />
      </div>
      <GroupBySelect value={groupBy} onChange={setGroupBy} options={WEEKLY_GROUP_OPTIONS} />
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
        <span style={{ fontSize: 12, color: 'var(--muted-foreground)', whiteSpace: 'nowrap' }}>行高</span>
        <RdSelect
          aria-label="行高"
          value={rowHeight}
          onValueChange={(next) => updateRowHeight(next as WeeklyRowHeight)}
          options={WEEKLY_ROW_HEIGHT_OPTIONS}
          style={{ minWidth: 88 }}
        />
      </div>
      <Button
        size="sm"
        variant="ghost"
        disabled={Object.keys(colWidths).length === 0}
        data-action="reset-weekly-col-widths"
        onClick={resetColWidths}
      >
        重置列宽
      </Button>
    </div>
  );

  const visibleSet = new Set(visibleColumns);
  const emptyTitle = historyWeek && !reports.length ? '该周暂无快照' : '当前筛选条件下暂无项目';
  const historyError = historyWeek && loaded?.error ? loaded.error : undefined;

  const groupedTable = (
    <WeeklyBoardTable
      rows={page.rows}
      columns={columns.filter(c => c.key === 'project' || visibleSet.has(c.key))}
      empty={emptyTitle}
      groupBy={groupBy}
      rowHeight={rowHeight}
      colWidths={colWidths}
      onColWidthsChange={setColWidths}
    />
  );

  const drawer = panel ? (
    <DetailDrawer
      open
      onOpenChange={(value) => { if (!value) close(); }}
      size="lg"
      code={panel.project.id}
      title="周会详情"
      description={`${panel.project.n} · ${panel.project.id}`}
      className="rd-weekly-sheet"
    >
      <Tabs value={panel.tab} onValueChange={tab => setPanel({ ...panel, tab })}>
        <TabsList aria-label="周会详情" data-variant="pill">
          <TabsTrigger value="edit" disabled={!editable(panel.project)}>本周编辑</TabsTrigger>
          <TabsTrigger value="history">历史周快照</TabsTrigger>
        </TabsList>
        {editable(panel.project) && <TabsContent value="edit" forceMount hidden={panel.tab !== 'edit'}>
          <WeeklyEditor project={panel.project} close={close} saved={project => {
            setUpdates(prev => new Map(prev).set(project.id, project));
            close();
            refresh?.();
          }} />
        </TabsContent>}
        <TabsContent value="history"><History id={panel.project.id} /></TabsContent>
      </Tabs>
    </DetailDrawer>
  ) : null;

  const content = (
    <>
      {historyError ? <p role="alert">{historyError}</p> : pending ?
        <p role="status">正在加载周快照…</p> : <>
      {groupedTable}
      {page.pagination}
      </>}
      {drawer}
    </>
  );

  return {
    columns: collectionColumns,
    rows: page.rows,
    totalCount: visible.length,
    visibleColumns,
    onVisibleColumnsChange: setVisibleColumns,
    onColumnResized: handleColumnResized,
    toolbarActions,
    groupBy,
    rowHeight,
    loading: pending,
    error: historyError,
    emptyTitle,
    groupedTable: groupBy !== 'none' ? groupedTable : undefined,
    footer: !historyError && !pending ? page.pagination : undefined,
    drawer,
    content,
  };
}

export function WeeklyBoard(props: WeeklyBoardProps) {
  const { toolbarActions, content } = useWeeklyBoardController(props);
  return (
    <>
      {toolbarActions}
      {content}
    </>
  );
}
