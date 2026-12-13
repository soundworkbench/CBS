import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { PlanningWorkbenchView } from '../../../../plugins/planning/src/client/Workbench';
import { useAPIClient } from '../nocobase-compat';

export default function PlanningView() {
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
