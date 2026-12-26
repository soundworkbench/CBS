import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Skeleton } from '@soundworkbench/workbench-kit/patterns';
import type { RdProject } from '../../../shared/types';
import { errorText } from '../../api/feedback';
import {
  batchMarkStandupApi,
  fetchStandupBoard,
  markStandupItemApi,
  saveStandupFocusApi,
} from './standupApi';
import { StandupCollapsedProjectsBar } from './StandupCollapsedBar';
import { StandupHeaderBar } from './StandupHeaderBar';
import { StandupItemDrawer } from './StandupItemDrawer';
import { StandupProjectCard, ensureStandupStyles } from './StandupProjectCard';
import { StandupQuickTaskDrawer } from './StandupQuickTaskDrawer';
import { StandupScopeDrawer } from './StandupScopeDrawer';
import {
  isBlockedOrHighPriority,
  isDeliveryProject,
  isRecentOrDueToday,
  readStoredStandupLine,
  recomputeBoardMetrics,
  sortStandupItems,
  standupItemKey,
  writeStoredStandupLine,
  type StandupBoardData,
  type StandupItem,
  type StandupKpiFilter,
  type StandupLayout,
  type StandupMode,
  type StandupProjectCardData,
} from './standupTypes';

export interface StandupBoardProps {
  projects?: RdProject[];
  onOpenProject?: (projectId: string) => void;
}

export function StandupBoard({ projects: snapshotProjects = [], onOpenProject }: StandupBoardProps) {
  const [lineCode, setLineCode] = useState<string | undefined>(() => readStoredStandupLine());
  const [board, setBoard] = useState<StandupBoardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [mode, setMode] = useState<StandupMode>('focus');
  const [layout, setLayout] = useState<StandupLayout>('single');
  const [kpiFilter, setKpiFilter] = useState<StandupKpiFilter>('all');
  const [selectedPerson, setSelectedPerson] = useState<string | null>(null);
  const [projection, setProjection] = useState(false);
  const [busyKeys, setBusyKeys] = useState<Set<string>>(() => new Set());
  const [batchBusy, setBatchBusy] = useState(false);
  const [activeItemKey, setActiveItemKey] = useState<string | null>(null);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [quickTaskOpen, setQuickTaskOpen] = useState(false);
  const loadSeqRef = useRef(0);

  const templateMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of snapshotProjects) map.set(p.id, p.tpl || '');
    return map;
  }, [snapshotProjects]);

  const loadBoard = useCallback(async (targetLine?: string, silent = false) => {
    const seq = ++loadSeqRef.current;
    if (!silent) setLoading(true);
    setError('');
    try {
      const data = await fetchStandupBoard(targetLine);
      if (seq !== loadSeqRef.current) return;
      setBoard(data);
      setLineCode(data.lineCode);
      writeStoredStandupLine(data.lineCode);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(errorText(err, '产线早会数据加载失败，请稍后重试'));
    } finally {
      if (!silent && seq === loadSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    ensureStandupStyles();
    void loadBoard(lineCode);
  }, []);

  function handleChangeLine(nextLine: string) {
    setLineCode(nextLine);
    writeStoredStandupLine(nextLine);
    setSelectedPerson(null);
    setKpiFilter('all');
    setActiveItemKey(null);
    void loadBoard(nextLine);
  }

  function handleToggleProjection() {
    setProjection(prev => {
      const next = !prev;
      try {
        if (next && document.documentElement?.requestFullscreen && !document.fullscreenElement) {
          void document.documentElement.requestFullscreen().catch(() => {});
        } else if (!next && document.fullscreenElement && document.exitFullscreen) {
          void document.exitFullscreen().catch(() => {});
        }
      } catch {
        // ignore fullscreen API errors in restricted environments
      }
      return next;
    });
  }

  async function handleSaveFocus(focusItems: string[], expectedLineCode?: string): Promise<boolean> {
    if (!board || loading) return false;
    if (expectedLineCode && expectedLineCode !== board.lineCode) return false;
    const targetLineCode = board.lineCode;
    setError('');
    try {
      const saved = await saveStandupFocusApi({
        lineCode: targetLineCode,
        lockVersion: board.settings.lockVersion,
        weekStart: board.settings.weekStart,
        focusItems,
      });
      setBoard(prev => (prev && prev.lineCode === targetLineCode ? {
        ...prev,
        settings: {
          weekStart: saved.weekStart,
          focusItems: saved.focusItems,
          pinnedProjectIds: saved.pinnedProjectIds,
          excludedProjectIds: saved.excludedProjectIds,
          lockVersion: saved.lockVersion,
        },
      } : prev));
      setNotice('本周重点已保存');
      return true;
    } catch (err) {
      setError(errorText(err, '保存本周重点失败，请刷新后重试'));
      return false;
    }
  }

  async function handleToggleMark(item: StandupItem, field: 'passedToday' | 'isMustTalk') {
    const key = standupItemKey(item);
    const nextVal = !item[field];
    setBusyKeys(prev => new Set(prev).add(key));
    setError('');
    try {
      const res = await markStandupItemApi({
        entityType: item.entityType,
        entityId: item.entityId,
        projectId: item.projectId,
        ...(field === 'passedToday' ? { passedToday: nextVal } : { isMustTalk: nextVal }),
      });
      setBoard(prev => {
        if (!prev) return prev;
        const nextProjects = prev.projects.map(project => {
          if (project.projectId !== item.projectId) return project;
          return {
            ...project,
            items: project.items.map(entry => {
              if (standupItemKey(entry) !== key) return entry;
              const reasons = entry.focusReasons.filter(r => r !== '必聊');
              if (res.isMustTalk) reasons.unshift('必聊');
              return { ...entry, isMustTalk: res.isMustTalk, passedToday: res.passedToday, focusReasons: reasons };
            }),
          };
        });
        return recomputeBoardMetrics({ ...prev, projects: nextProjects });
      });
    } catch (err) {
      setError(errorText(err, '更新标记失败，请重试'));
    } finally {
      setBusyKeys(prev => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  }

  async function handleBatchAction(action: 'clean_closed_must_talk' | 'reset_today_passed') {
    if (!board || batchBusy) return;
    setBatchBusy(true);
    setError('');
    try {
      const res = await batchMarkStandupApi({ action, lineCode: board.lineCode });
      setNotice(action === 'clean_closed_must_talk'
        ? `已清理 ${res.changed} 条已关闭必聊项`
        : `已重置 ${res.changed} 条今日已过状态`);
      await loadBoard(board.lineCode, true);
    } catch (err) {
      setError(errorText(err, '批量操作失败，请重试'));
    } finally {
      setBatchBusy(false);
    }
  }

  const allItems = useMemo(() => board?.projects.flatMap(p => p.items) ?? [], [board]);
  const blockedHighCount = useMemo(() => allItems.filter(isBlockedOrHighPriority).length, [allItems]);
  const recent24hCount = useMemo(
    () => (board ? allItems.filter(i => isRecentOrDueToday(i, board.today)).length : 0),
    [allItems, board],
  );
  const focusedProjects = useMemo(() => (board?.projects ?? []).filter(p => !p.collapsed), [board]);
  const collapsedProjects = useMemo(() => (board?.projects ?? []).filter(p => p.collapsed), [board]);

  const filterItem = useCallback((item: StandupItem): boolean => {
    if (selectedPerson && item.ownerName !== selectedPerson) return false;
    if (mode === 'must_talk' && !item.isMustTalk) return false;
    if (mode === 'focus' && !item.isMustTalk && item.focusReasons.length === 0 && !item.passedToday) return false;
    if (kpiFilter === 'pending') return !item.passedToday && item.focusReasons.length > 0;
    if (kpiFilter === 'passed') return item.passedToday;
    if (kpiFilter === 'must_talk') return item.isMustTalk;
    if (kpiFilter === 'blocked_high') return isBlockedOrHighPriority(item);
    if (kpiFilter === 'recent_24h') return board ? isRecentOrDueToday(item, board.today) : true;
    return true;
  }, [selectedPerson, mode, kpiFilter, board]);

  const displayedProjects = useMemo(() => {
    const source = mode === 'all' || selectedPerson || kpiFilter !== 'all'
      ? (board?.projects ?? [])
      : focusedProjects;
    return source
      .map(project => ({
        project,
        visibleItems: sortStandupItems(project.items.filter(filterItem)),
      }))
      .filter(({ project, visibleItems }) => {
        if (selectedPerson || kpiFilter !== 'all' || mode === 'must_talk') {
          return visibleItems.length > 0;
        }
        return !project.collapsed || visibleItems.length > 0;
      });
  }, [board, focusedProjects, mode, selectedPerson, kpiFilter, filterItem]);

  const groupedProjects = useMemo(() => {
    const rd: Array<{ project: StandupProjectCardData; visibleItems: StandupItem[] }> = [];
    const delivery: Array<{ project: StandupProjectCardData; visibleItems: StandupItem[] }> = [];
    for (const entry of displayedProjects) {
      if (isDeliveryProject(entry.project.projectName, templateMap.get(entry.project.projectId))) {
        delivery.push(entry);
      } else {
        rd.push(entry);
      }
    }
    return { rd, delivery };
  }, [displayedProjects, templateMap]);

  const flatNavItems = useMemo(
    () => displayedProjects.flatMap(entry => entry.visibleItems.map(item => ({ item, projectName: entry.project.projectName }))),
    [displayedProjects],
  );
  const activeIndex = activeItemKey ? flatNavItems.findIndex(x => standupItemKey(x.item) === activeItemKey) : -1;
  const activeEntry = activeIndex >= 0
    ? flatNavItems[activeIndex]
    : activeItemKey && board
      ? (() => {
        for (const p of board.projects) {
          const found = p.items.find(i => standupItemKey(i) === activeItemKey);
          if (found) return { item: found, projectName: p.projectName };
        }
        return null;
      })()
      : null;

  async function handleDrawerUpdated(item: StandupItem, _nextLockVersion: number, markPassedAndAdvance: boolean) {
    const currentIdx = flatNavItems.findIndex(x => standupItemKey(x.item) === standupItemKey(item));
    const nextItem = currentIdx >= 0 && currentIdx + 1 < flatNavItems.length ? flatNavItems[currentIdx + 1].item : null;
    if (markPassedAndAdvance && !item.passedToday) {
      await handleToggleMark(item, 'passedToday');
    }
    await loadBoard(board?.lineCode, true);
    if (markPassedAndAdvance) {
      setActiveItemKey(nextItem ? standupItemKey(nextItem) : null);
    }
    setNotice('事项进展已更新');
  }

  if (loading && !board) {
    return (
      <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }} aria-busy="true" aria-label="正在加载产线早会">
        <Skeleton /><Skeleton /><Skeleton />
      </section>
    );
  }

  if (!board) {
    return (
      <Alert variant="destructive" onRetry={() => void loadBoard(lineCode)}>
        {error || '无法加载产线早会看板'}
      </Alert>
    );
  }

  const currentLineLabel = board.productLines.find(l => l.code === board.lineCode)?.label ?? board.lineCode;
  const peopleNames = board.people.map(p => p.ownerName).filter(n => n && n !== '未分配');

  const containerStyle: React.CSSProperties = projection
    ? {
        minHeight: '100vh',
        background: 'var(--background)',
        padding: 16,
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
      }
    : { display: 'flex', flexDirection: 'column', gap: 14 };

  const gridClassName = layout === 'double'
    ? 'swb-standup-grid swb-standup-grid--double'
    : 'swb-standup-grid';

  function renderProjectGroup(title: string, entries: Array<{ project: StandupProjectCardData; visibleItems: StandupItem[] }>) {
    if (!entries.length) return null;
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <h3 style={{ margin: 0, fontSize: 13, fontWeight: 600, color: 'var(--muted-foreground)' }}>
          {title}（{entries.length}）
        </h3>
        <div className={gridClassName} data-standup-grid={layout}>
          {entries.map(({ project, visibleItems }) => (
            <StandupProjectCard
              key={project.projectId}
              project={project}
              visibleItems={visibleItems}
              mode={mode}
              canWrite={board!.capabilities.canWrite}
              selectedPerson={selectedPerson}
              busyKeys={busyKeys}
              onSelectPerson={setSelectedPerson}
              onTogglePassed={item => void handleToggleMark(item, 'passedToday')}
              onToggleMustTalk={item => void handleToggleMark(item, 'isMustTalk')}
              onOpenItem={item => {
                setScopeOpen(false);
                setQuickTaskOpen(false);
                setActiveItemKey(standupItemKey(item));
              }}
              onOpenProject={onOpenProject}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div
      className="swb-standup-board"
      style={containerStyle}
      data-standup-board="true"
      data-standup-projection={projection ? 'true' : 'false'}
    >
      <StandupHeaderBar
        board={board}
        loading={loading}
        currentLineLabel={currentLineLabel}
        notice={notice}
        projection={projection}
        mode={mode}
        layout={layout}
        kpiFilter={kpiFilter}
        selectedPerson={selectedPerson}
        batchBusy={batchBusy}
        totalItemCount={allItems.length}
        blockedHighCount={blockedHighCount}
        recent24hCount={recent24hCount}
        focusedCount={focusedProjects.length}
        collapsedCount={collapsedProjects.length}
        onChangeLine={handleChangeLine}
        onRefresh={() => void loadBoard(board.lineCode)}
        onToggleProjection={handleToggleProjection}
        onOpenScope={() => {
          setActiveItemKey(null);
          setQuickTaskOpen(false);
          setScopeOpen(true);
        }}
        onOpenQuickTask={() => {
          setActiveItemKey(null);
          setScopeOpen(false);
          setQuickTaskOpen(true);
        }}
        onChangeKpiFilter={setKpiFilter}
        onChangeMode={setMode}
        onChangeLayout={setLayout}
        onBatchAction={action => void handleBatchAction(action)}
        onSelectPerson={setSelectedPerson}
        onSaveFocus={handleSaveFocus}
      />

      {error && <Alert variant="destructive" onRetry={() => void loadBoard(board.lineCode)}>{error}</Alert>}

      {renderProjectGroup('研发项目', groupedProjects.rd)}
      {renderProjectGroup('交付项目', groupedProjects.delivery)}

      {groupedProjects.rd.length === 0 && groupedProjects.delivery.length === 0 && (
        <div
          style={{
            padding: 24,
            textAlign: 'center',
            border: '1px solid var(--border)',
            borderRadius: 8,
            color: 'var(--muted-foreground)',
            fontSize: 13,
          }}
        >
          当前筛选条件下暂无需要过会的聚焦项目
        </div>
      )}

      <StandupCollapsedProjectsBar
        projects={collapsedProjects}
        canWrite={board.capabilities.canWrite}
        busyKeys={busyKeys}
        onToggleMustTalk={item => void handleToggleMark(item, 'isMustTalk')}
        onOpenItem={item => {
          setScopeOpen(false);
          setQuickTaskOpen(false);
          setActiveItemKey(standupItemKey(item));
        }}
      />

      {activeEntry && (
        <StandupItemDrawer
          item={activeEntry.item}
          projectName={activeEntry.projectName}
          position={activeIndex >= 0 ? { current: activeIndex + 1, total: flatNavItems.length } : undefined}
          peopleNames={peopleNames}
          canWrite={board.capabilities.canWrite}
          onClose={() => setActiveItemKey(null)}
          onPrev={activeIndex > 0 ? () => setActiveItemKey(standupItemKey(flatNavItems[activeIndex - 1].item)) : undefined}
          onNext={activeIndex >= 0 && activeIndex + 1 < flatNavItems.length
            ? () => setActiveItemKey(standupItemKey(flatNavItems[activeIndex + 1].item))
            : undefined}
          onTogglePassed={item => handleToggleMark(item, 'passedToday')}
          onToggleMustTalk={item => handleToggleMark(item, 'isMustTalk')}
          onUpdated={handleDrawerUpdated}
        />
      )}

      {scopeOpen && !activeEntry && (
        <StandupScopeDrawer
          open
          lineCode={board.lineCode}
          lineLabel={currentLineLabel}
          settings={board.settings}
          candidates={board.candidates}
          onClose={() => setScopeOpen(false)}
          onSaved={() => loadBoard(board.lineCode, true)}
        />
      )}

      {quickTaskOpen && !activeEntry && !scopeOpen && (
        <StandupQuickTaskDrawer
          open
          projects={board.projects}
          onClose={() => setQuickTaskOpen(false)}
          onCreated={() => loadBoard(board.lineCode, true)}
        />
      )}
    </div>
  );
}
