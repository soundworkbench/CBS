import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { PlanningWorkbenchView } from '../../../../plugins/planning/src/client/Workbench';
import { prefetchPlanning } from '../../../../plugins/planning/src/client/viewer';
import { useAPIClient, type APIClient } from '../nocobase-compat';
import { useViewAdapter } from './useViewAdapter';

const prefetch = (path: string, client: APIClient) => prefetchPlanning(client as never, path);

export default function PlanningView() {
  useViewAdapter('planning', prefetch);
  const apiClient = useAPIClient();
  const location = useLocation();
  const navigate = useNavigate();

  return (
    <div className="sw-planning" data-sw-view="planning">
      <PlanningWorkbenchView
        client={apiClient as never}
        location={{ pathname: location.pathname, search: location.search, hash: location.hash }}
        navigate={(path) => navigate(path)}
      />
    </div>
  );
}
