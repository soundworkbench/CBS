import React, { useEffect } from 'react';
import { RdWorkbenchApp, preloadRoute } from '../../../../plugins/rd/src/client/components/RdWorkbenchApp';
import { createPrefetch } from '../../../../plugins/rd/src/client/api/prefetch';
import { workbenchRegistry } from '../../../../plugins/workbench-shell/src/shared/browser-registry';
import { injectAllWorkbenchApiClients } from '../../../../plugins/rd/src/client/api/injectAllApiClients';
import { useAPIClient, type APIClient } from '../nocobase-compat';
import { useViewAdapter } from './useViewAdapter';

export async function prefetch(path: string, client: APIClient) {
  const viewerV1 = workbenchRegistry.viewerV1;
  if (!viewerV1) return;
  await createPrefetch(viewerV1, client as never, preloadRoute)(path);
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
