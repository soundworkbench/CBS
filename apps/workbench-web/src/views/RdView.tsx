import React, { useEffect } from 'react';
import { RdWorkbenchApp, preloadRoute } from '../../../../plugins/rd/src/client/components/RdWorkbenchApp';
import { readInitialRoute } from '../../../../plugins/rd/src/client/components/useWorkbenchRouter';
import { refreshPlanning, refreshSnapshot, routeData } from '../../../../plugins/rd/src/client/api/overviewCache';
import { confirmedViewer } from '../../../../plugins/rd/src/client/viewer';
import { workbenchRegistry } from '../../../../plugins/workbench-shell/src/shared/browser-registry';
import { injectAllWorkbenchApiClients } from '../../../../plugins/rd/src/client/api/injectAllApiClients';
import { useAPIClient, type APIClient } from '../nocobase-compat';
import { useViewAdapter } from './useViewAdapter';

async function prefetch(path: string, client: APIClient) {
  const viewer = workbenchRegistry.viewerV1?.getSnapshot();
  const pathname = path.split(/[?#]/, 1)[0];
  if (!viewer || !confirmedViewer(viewer) || !viewer.permissions.includes(pathname)) return;
  const { view, planning } = routeData(readInitialRoute(undefined, { pathname, hash: '' }).nav);
  await Promise.all([
    preloadRoute(pathname),
    view && refreshSnapshot(viewer, client as never, false, view),
    planning && refreshPlanning(viewer, client as never),
  ]);
}

export default function RdView() {
  useViewAdapter('rd', prefetch);
  const apiClient = useAPIClient();

  useEffect(() => {
    injectAllWorkbenchApiClients(apiClient as never);
  }, [apiClient]);

  return (
    <div className="sw-rd" data-sw-view="rd">
      <RdWorkbenchApp />
    </div>
  );
}
