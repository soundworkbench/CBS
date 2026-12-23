import React, { useEffect } from 'react';
import { RdWorkbenchApp, preloadRoute } from '../../../../plugins/plm/src/client/components/RdWorkbenchApp';
import { createPrefetch } from '../../../../plugins/plm/src/client/api/prefetch';
import { confirmedViewer } from '../../../../plugins/plm/src/client/viewer';
import { workbenchRegistry } from '../../../../plugins/workbench-shell/src/shared/browser-registry';
import { injectAllWorkbenchApiClients } from '../../../../plugins/plm/src/client/api/injectAllApiClients';
import { useAPIClient, type APIClient } from '../nocobase-compat';
import { getPrefetchIntent } from '../view-prefetch';
import { useViewAdapter } from './useViewAdapter';

async function prefetch(path: string, client: APIClient) {
  const viewerV1 = workbenchRegistry.viewerV1;
  const viewer = viewerV1?.getSnapshot();
  const pathname = path.split(/[?#]/, 1)[0].replace(/\/$/, '');
  if (!viewerV1 || !viewer || !confirmedViewer(viewer) || !viewer.permissions.includes(pathname)) return;
  const fn = createPrefetch(viewerV1, client as never, preloadRoute) as (
    path: string,
    opts?: { intent?: 'hover' | 'idle' },
  ) => Promise<void>;
  await fn(path, { intent: getPrefetchIntent(path) });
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
