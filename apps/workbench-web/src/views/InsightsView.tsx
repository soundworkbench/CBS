import React, { useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { InsightsWorkbenchView } from '../../../../plugins/insights/src/client/index';
import { getRuntime, InsightsRuntime, prefetchInsights } from '../../../../plugins/insights/src/client/api';
import { useAPIClient, type APIClient } from '../nocobase-compat';
import { useViewAdapter } from './useViewAdapter';

const prefetch = (path: string, client: APIClient) => prefetchInsights(client as never, path);

export default function InsightsView() {
  useViewAdapter('insights', prefetch);
  const apiClient = useAPIClient();
  const location = useLocation();
  const navigate = useNavigate();

  const routerAdapter = useMemo(() => {
    const listeners = new Set<() => void>();
    return {
      state: {
        location: { pathname: location.pathname, search: location.search, hash: location.hash },
      },
      subscribe(listener: () => void) {
        listeners.add(listener);
        const onPop = () => listener();
        window.addEventListener('popstate', onPop);
        return () => {
          listeners.delete(listener);
          window.removeEventListener('popstate', onPop);
        };
      },
      async navigate(path: string, options?: { replace?: boolean }) {
        navigate(path, { replace: Boolean(options?.replace) });
      },
    };
  }, [location.pathname, location.search, location.hash, navigate]);

  const runtimeValue = useMemo(() => getRuntime(apiClient as never, routerAdapter as never), [apiClient, routerAdapter]);

  return (
    <div className="sw-insights" data-sw-view="insights">
      <InsightsRuntime.Provider value={runtimeValue}>
        <InsightsWorkbenchView />
      </InsightsRuntime.Provider>
    </div>
  );
}
