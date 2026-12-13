import React from 'react';
import { Alert, Button, WorkbenchPageHeader, WorkbenchPageShell, WorkbenchTabs, Toaster } from '@soundworkbench/workbench-kit';
import { RefreshCw } from 'lucide-react';
import { HUB_BASE_PATH, HUB_BUILD_PATH } from '../shared/shell-registration.js';
import type { WorkspaceMode } from '../shared/types.js';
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

const views = [
  { key: 'run', label: '经营总览', path: HUB_BASE_PATH },
  { key: 'build', label: '建设总览', path: HUB_BUILD_PATH },
] as const;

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
  const url = new URL(hostLocation ?? HUB_BASE_PATH, 'https://example.org');
  const mode = embeddedMode ?? (url.pathname === HUB_BUILD_PATH ? 'build' : 'run');
  const state = useHubData(Boolean(hostRoute), false, hostUserId ?? viewer?.viewerKey, hostLocation, viewer);
  const { authState, summary, buildData, displayAllowed, retry } = state;
  if (!displayAllowed) return null;
  if (authState.status === 'unauthenticated') return <LoginScreen />;
  if (authState.status !== 'authenticated') return <ReadStatus session phase={authState.status} retry={() => retry('session')} />;
  const missing = !summary ? 'summary' : mode === 'build' && !buildData ? 'build' : null;
  const failed = state.summaryPhase === 'failed' ? 'summary' :
    mode === 'build' && state.buildPhase === 'failed' ? 'build' : null;
  const tabs = views.filter(view => !viewer || viewer.permissions.includes(view.path));
  return <WorkbenchPageShell>
    <WorkbenchPageHeader title={mode === 'build' ? '建设总览' : '经营总览'}
      description={mode === 'build' ? '查看各模块的建设阶段。' : '按模块名称或分组查找业务。'}
      actions={<>
        {state.justUpdatedAt && <span role="status">已更新于 {state.justUpdatedAt}</span>}
        <Button variant="outline" onClick={state.refresh}><RefreshCw size={16} aria-hidden />刷新</Button>
      </>} />
    {navigateHost && !inInsetShell && tabs.length > 1 &&
      <WorkbenchTabs label="视图" items={tabs} value={mode}
        onChange={key => navigateHost(key === 'build' ? HUB_BUILD_PATH : HUB_BASE_PATH)} />}
    {missing ? <ReadStatus phase={missing === 'summary' ? state.summaryPhase : state.buildPhase}
      retry={() => retry(missing)} /> : <>
      {failed && <Alert onRetry={() => retry(failed)}>更新失败，当前显示上次加载的数据。</Alert>}
      <Catalog viewer={viewer} entries={summary!.entries} selected={url.searchParams.get('module')}
        stages={mode === 'build' ? buildData?.stages : undefined} navigateHost={navigateHost} />
    </>}
    <Toaster />
  </WorkbenchPageShell>;
}
