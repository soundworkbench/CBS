import React, { useEffect } from 'react';
import { RdWorkbenchApp } from '../../../../plugins/rd/src/client/components/RdWorkbenchApp';
import { injectAllWorkbenchApiClients } from '../../../../plugins/rd/src/client/api/injectAllApiClients';
import { useAPIClient } from '../nocobase-compat';

export default function RdView() {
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
