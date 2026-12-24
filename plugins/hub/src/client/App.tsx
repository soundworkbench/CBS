import React, { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import { Alert, Button, WorkbenchPageHeader, WorkbenchPageShell, WorkbenchTabs, Toaster } from '@soundworkbench/workbench-kit';
import { RefreshCw } from 'lucide-react';
import { HUB_BASE_PATH, HUB_WEEKLY_PATH } from '../shared/shell-registration.js';
import type { WorkspaceMode } from '../shared/types.js';
import { hubPage, pageEntries, views } from './presentation.js';
import { loadPluginChunk } from './lib/chunk-loader.js';
import { readHostGet } from './lib/nocobase-api.js';
import { pageIdentity } from './lib/page-identity.js';
import { useHubData } from './lib/use-hub-data.js';
import { hasHub, useHubViewer, type HubViewer } from './lib/viewer.js';
import { LoginScreen, Loading, ReadStatus } from './components/AuthScreens.js';
import { Catalog } from './components/Catalog.js';
import type { WeeklyMeetingBoardProps } from './components/WeeklyMeetingBoard.js';

let loadedWeeklyBoard: React.ComponentType<WeeklyMeetingBoardProps> | undefined;
let pendingWeeklyBoard: Promise<void> | undefined;

function preloadWeeklyBoard() {
  return pendingWeeklyBoard ??= loadPluginChunk('weekly-meeting').then(mod => {
    loadedWeeklyBoard = mod.WeeklyMeetingBoard;
  }).catch(error => {
    pendingWeeklyBoard = undefined;
    throw error;
  });
}

function LazyWeeklyMeetingBoard(props: WeeklyMeetingBoardProps) {
  const [loadError, setLoadError] = useState(false);
  const [attempt, retry] = useReducer(n => n + 1, 0);
  const Component = loadedWeeklyBoard;
  useEffect(() => {
    if (Component) return;
    let active = true;
    void preloadWeeklyBoard().then(
      () => { if (active) retry(); },
      () => { if (active) setLoadError(true); },
    );
    return () => { active = false; };
  }, [attempt, Component]);
  if (Component) return <Component {...props} />;
  if (loadError) {
    return (
      <Alert variant="destructive" onRetry={() => { setLoadError(false); retry(); }}>
        项目周会模块加载失败，请重试。
      </Alert>
    );
  }
  return <Loading />;
}

function isWeeklyLocation(location: string | undefined): boolean {
  if (!location) return false;
  const pathname = new URL(location, 'https://example.org').pathname;
  return pathname === HUB_WEEKLY_PATH || pathname.startsWith(HUB_WEEKLY_PATH + '/');
}

type Props = {
  hostRoute?: boolean; hostUserId?: number | string; embeddedMode?: WorkspaceMode;
  hostLocation?: string; navigateHost?: (path: string) => void;
  identityStamp?: number; inInsetShell?: boolean;
};

export function App(props: Props) {
  const viewer = useHubViewer();
  if (viewer === null || (props.identityStamp != null && pageIdentity() !== props.identityStamp)) return <Loading />;
  if (viewer && props.hostUserId != null && String(props.hostUserId) !== viewer.viewerKey) return <Loading />;
  if (viewer && !hasHub(viewer)) return <Alert>无权访问经营工作台</Alert>;
  // The identity stamp changes even when the next login has the same viewer key.
  return <Workspace key={JSON.stringify([props.identityStamp, viewer?.viewerKey])} {...props} viewer={viewer ?? null} />;
}

function Workspace({ hostRoute, hostUserId, hostLocation, embeddedMode, navigateHost, inInsetShell, viewer }:
  Props & { viewer: HubViewer | null }) {
  const page = useMemo(() => hubPage(viewer, hostLocation, embeddedMode), [viewer, hostLocation, embeddedMode]);
  const { mode, selected } = page;
  const weeklyRoute = !embeddedMode && isWeeklyLocation(hostLocation);
  const [weeklyOpen, setWeeklyOpen] = useState(weeklyRoute);
  const [weeklyForbidden, setWeeklyForbidden] = useState(false);
  const [weeklyRefreshTick, setWeeklyRefreshTick] = useState(0);

  useEffect(() => {
    if (weeklyRoute && !weeklyForbidden) setWeeklyOpen(true);
    else if (!weeklyRoute && hostLocation != null) setWeeklyOpen(false);
  }, [weeklyRoute, weeklyForbidden, hostLocation]);

  const handleWeeklyForbidden = useCallback(() => {
    setWeeklyForbidden(true);
    setWeeklyOpen(false);
    if (weeklyRoute && navigateHost) navigateHost(HUB_BASE_PATH);
  }, [weeklyRoute, navigateHost]);

  const openWeekly = useCallback(() => {
    if (weeklyForbidden) return;
    setWeeklyOpen(true);
    if (navigateHost && !embeddedMode) navigateHost(HUB_WEEKLY_PATH);
  }, [weeklyForbidden, navigateHost, embeddedMode]);

  const closeWeekly = useCallback(() => {
    setWeeklyOpen(false);
    if (weeklyRoute && navigateHost) navigateHost(HUB_BASE_PATH);
  }, [weeklyRoute, navigateHost]);

  const state = useHubData(Boolean(hostRoute), false, hostUserId ?? viewer?.viewerKey, hostLocation, viewer);
  const { authState, summary, buildData, displayAllowed, retry } = state;
  const entries = useMemo(() => pageEntries(summary?.entries ?? [], page), [summary, page]);
  if (!displayAllowed) return null;
  if (authState.status === 'unauthenticated') return <LoginScreen />;
  if (authState.status !== 'authenticated') return <ReadStatus session phase={authState.status} retry={() => retry('session')} />;
  const showWeekly = weeklyOpen && !weeklyForbidden;
  const missing = !showWeekly && (!summary ? 'summary' : mode === 'build' && !buildData ? 'build' : null);
  const failed = !showWeekly && (state.summaryPhase === 'failed' ? 'summary' :
    mode === 'build' && state.buildPhase === 'failed' ? 'build' : null);
  const tabs = views.filter(view => !viewer || viewer.permissions.includes(view.path));
  const handleRefresh = () => {
    if (showWeekly) setWeeklyRefreshTick(n => n + 1);
    else state.refresh();
  };
  return <WorkbenchPageShell>
    <WorkbenchPageHeader
      title={showWeekly ? '项目周会' : page.title}
      description={showWeekly ? '只读查看有权限的研发项目周会进展与历史周次快照。' : page.description}
      actions={<>
        {!showWeekly && state.justUpdatedAt && <span className="hub-updated" role="status">已更新于 {state.justUpdatedAt}</span>}
        {!weeklyForbidden && !page.layer && (
          showWeekly
            ? <Button variant="outline" onClick={closeWeekly}>返回经营总览</Button>
            : <Button variant="outline" onClick={openWeekly}>项目周会</Button>
        )}
        <Button variant="outline" onClick={handleRefresh}><RefreshCw size={16} aria-hidden />刷新</Button>
      </>} />
    {navigateHost && !inInsetShell && !page.layer && !showWeekly && tabs.length > 1 &&
      <WorkbenchTabs label="视图" items={tabs} value={mode}
        onChange={key => navigateHost(views.find(view => view.key === key)!.path)} />}
    {showWeekly ? (
      <LazyWeeklyMeetingBoard
        viewerKey={viewer?.viewerKey}
        refreshTick={weeklyRefreshTick}
        onForbidden={handleWeeklyForbidden}
        readHost={readHostGet}
      />
    ) : missing ? <ReadStatus phase={missing === 'summary' ? state.summaryPhase : state.buildPhase}
      retry={() => retry(missing)} /> : <>
      {failed && <Alert variant="destructive" onRetry={() => retry(failed)}>更新失败，当前显示上次加载的数据。</Alert>}
      <Catalog viewer={viewer} entries={entries} selected={selected} listPath={page.listPath} label={page.table}
        stages={mode === 'build' ? buildData?.stages : undefined} navigateHost={navigateHost} />
    </>}
    <Toaster />
  </WorkbenchPageShell>;
}
