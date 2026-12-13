import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { App as HubApp } from '../../../../plugins/hub/src/client/App';
import { Loading } from '../../../../plugins/hub/src/client/components/AuthScreens';
import { documentActivation, observeDocument, subscribeDocument } from '../../../../plugins/hub/src/client/lib/hub-visit';
import { setHubApiClient } from '../../../../plugins/hub/src/client/lib/nocobase-api';
import { pageIdentity, subscribeIdentity } from '../../../../plugins/hub/src/client/lib/page-identity';
import { prefetchHub } from '../../../../plugins/hub/src/client/lib/viewer';
import { rootClasses } from '../../../../plugins/hub/src/client/presentation';
import { HUB_CSS } from '../../../../plugins/hub/src/client/styles/scoped';
import { useAPIClient, useCurrentUserContext } from '../nocobase-compat';
import { useViewAdapter } from './useViewAdapter';

let boundHubClient: unknown;

export default function HubView() {
  const apiClient = useAPIClient();
  const currentUser = useCurrentUserContext();
  const location = useLocation();
  const navigate = useNavigate();
  const userIdRef = useRef<string | number | undefined>(currentUser.data?.data?.id);
  userIdRef.current = currentUser.data?.data?.id;

  // Bind Hub's API client synchronously before HubApp's layout effects start reads
  // so sessionEpoch() does not advance mid-visit and retire displayAllowed.
  if (boundHubClient !== apiClient) {
    boundHubClient = apiClient;
    setHubApiClient(apiClient as never, undefined, () => userIdRef.current);
  }

  useViewAdapter('hub', prefetchHub);
  useEffect(() => observeDocument(), []);

  const activation = useSyncExternalStore(subscribeDocument, documentActivation, () => 0);
  const stamp = useSyncExternalStore(subscribeIdentity, pageIdentity, () => 0);

  const fullLocation = `${location.pathname}${location.search}${location.hash}`;
  const hostUserId = currentUser.data?.data?.id;

  return (
    <div className={rootClasses.inset} data-sw-view="hub">
      <style>{HUB_CSS}</style>
      {activation == null ? null : stamp == null ? (
        <Loading />
      ) : (
        <HubApp
          key={`${activation}/${stamp}`}
          hostRoute
          inInsetShell
          identityStamp={stamp}
          hostUserId={hostUserId}
          hostLocation={fullLocation}
          navigateHost={(path) => navigate(path)}
        />
      )}
    </div>
  );
}
