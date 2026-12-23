import React, { useLayoutEffect, useSyncExternalStore } from 'react';
import { Plugin } from '@nocobase/client';
import { workbenchRegistry } from '../shared/shell/browser-registry';
import { legacyPaths, planningDestination, planningDomain, planningPath, planningRegistration, registerPlanning } from '../shared/workbench';
import { prefetchPlanning } from './viewer';
// Chunks share the mounted provider and cache through the entry AMD module.
export { useData, DataState, Loading, usePlanningApi, errorMessage } from './api';
import type { HostApiClient } from './api';
import { installPlanningStyles, PlanningWorkbenchView, type Location } from './Workbench';

export { PlanningWorkbenchView } from './Workbench';

export const WorkbenchRegistration = planningDomain;

type Router = {
  state: { location: Location };
  subscribe(listener: () => void): () => void;
  navigate(path: string, options?: { replace: boolean }): Promise<void>;
};

function bindView(client: HostApiClient, activeRouter: () => Router | undefined) {
  function snapshot() {
    const { pathname, search, hash } = activeRouter()?.state.location ?? window.location;
    return pathname + search + hash;
  }
  function subscribe(listener: () => void) {
    const router = activeRouter();
    if (router) return router.subscribe(listener);
    window.addEventListener('popstate', listener);
    return () => window.removeEventListener('popstate', listener);
  }
  return function PlanningRoute() {
    const current = useSyncExternalStore(subscribe, snapshot, () => planningPath);
    const location = new URL(current, 'https://planning.example.org');
    const destination = planningDestination(location.pathname, location.search, location.hash);
    useLayoutEffect(() => {
      if (destination === current) return;
      const router = activeRouter();
      if (router) void router.navigate(destination, { replace: true });
      else window.location.replace(destination);
    }, [current, destination]);
    const router = activeRouter();
    return <PlanningWorkbenchView client={client} location={location} navigate={router ? (path) => { void router.navigate(path); } : undefined} />;
  };
}

export class PluginPlanningWorkbenchClient extends Plugin {
  async load() {
    installPlanningStyles();
    const { router, apiClient } = this.app;
    // The server implements these adapters for shell bootstrap and avoids duplicate search results.
    if (!workbenchRegistry.getSnapshot().some(({ id }) => id === WorkbenchRegistration.id)) {
      registerPlanning(workbenchRegistry, workbenchRegistry.supportsPrefetch
        ? planningRegistration({ prefetch: path => prefetchPlanning(apiClient, path) })
        : WorkbenchRegistration);
    }
    const Component = bindView(apiClient, () => router.router);
    this.app.addComponents?.({ PlanningWorkbenchView: Component });
    router.add('planning-workbench', { path: planningPath + '/*', Component });
    for (const path of legacyPaths) router.add('planning-legacy:' + path.slice(1), { path: path + '/*', Component });
  }
}

export default PluginPlanningWorkbenchClient;
