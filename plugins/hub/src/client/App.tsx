import React, { useMemo } from 'react';
import { Alert, Button, WorkbenchPageHeader, WorkbenchPageShell, WorkbenchTabs, Toaster } from '@soundworkbench/workbench-kit';
import { RefreshCw } from 'lucide-react';
import type { WorkspaceMode } from '../shared/types.js';
import { hubPage, pageEntries, views } from './presentation.js';
import { pageIdentity } from './lib/page-identity.js';
import { useHubData } from './lib/use-hub-data.js';
import { hasHub, useHubViewer, type HubViewer } from './lib/viewer.js';
import { LoginScreen, Loading, ReadStatus } from './components/AuthScreens.js';
import { Catalog } from './components/Catalog.js';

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
  const state = useHubData(Boolean(hostRoute), false, hostUserId ?? viewer?.viewerKey, hostLocation, viewer);
  const { authState, summary, buildData, displayAllowed, retry } = state;
  const entries = useMemo(() => pageEntries(summary?.entries ?? [], page), [summary, page]);
  if (!displayAllowed) return null;
  if (authState.status === 'unauthenticated') return <LoginScreen />;
  if (authState.status !== 'authenticated') return <ReadStatus session phase={authState.status} retry={() => retry('session')} />;
  const missing = !summary ? 'summary' : mode === 'build' && !buildData ? 'build' : null;
  const failed = state.summaryPhase === 'failed' ? 'summary' :
    mode === 'build' && state.buildPhase === 'failed' ? 'build' : null;
  const tabs = views.filter(view => !viewer || viewer.permissions.includes(view.path));
  const selectedEntry = selected ? entries.find(item => item.id === selected) : undefined;
  return <WorkbenchPageShell>
    <WorkbenchPageHeader title={selected ? selectedEntry?.name ?? '模块明细' : page.title}
      description={selectedEntry ? `${page.parent} · ${selectedEntry.group}` : page.description}
      actions={<>
        {state.justUpdatedAt && <span className="hub-updated" role="status">已更新于 {state.justUpdatedAt}</span>}
        <Button variant="outline" onClick={state.refresh}><RefreshCw size={16} aria-hidden />刷新</Button>
      </>} />
    {navigateHost && !inInsetShell && !page.layer && tabs.length > 1 &&
      <WorkbenchTabs label="视图" items={tabs} value={mode}
        onChange={key => navigateHost(views.find(view => view.key === key)!.path)} />}
    <div className="sw-card hub-catalog border-border" data-slot="card">
      {missing ? <ReadStatus phase={missing === 'summary' ? state.summaryPhase : state.buildPhase}
        retry={() => retry(missing)} /> : <>
        {failed && <Alert variant="destructive" onRetry={() => retry(failed)}>更新失败，当前显示上次加载的数据。</Alert>}
        <Catalog viewer={viewer} entries={entries} selected={selected} listPath={page.listPath} label={page.table}
          stages={mode === 'build' ? buildData?.stages : undefined} navigateHost={navigateHost} />
      </>}
    </div>
    <Toaster />
  </WorkbenchPageShell>;
}
