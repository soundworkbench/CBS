import React, { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { App as HubApp } from '../../../../plugins/hub/src/client/App';
import { setHubApiClient } from '../../../../plugins/hub/src/client/lib/nocobase-api';
import { useAPIClient, useCurrentUserContext } from '../nocobase-compat';

export default function HubView() {
  const apiClient = useAPIClient();
  const currentUser = useCurrentUserContext();
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    setHubApiClient(apiClient as never);
  }, [apiClient]);

  const fullLocation = `${location.pathname}${location.search}${location.hash}`;
  const hostUserId = currentUser.data?.data?.id;

  return (
    <div className="sw-hub" data-sw-view="hub">
      <HubApp
        hostRoute
        inInsetShell
        hostUserId={hostUserId}
        hostLocation={fullLocation}
        navigateHost={(path) => navigate(path)}
      />
    </div>
  );
}
