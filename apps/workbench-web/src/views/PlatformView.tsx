import React, { useMemo } from 'react';
import { OntologyRoute } from '../../../../plugins/ontology-core/src/client/OntologyRoute';
import { usingHost } from '../../../../plugins/ontology-core/src/client/host-api';
import { workbenchRegistry } from '../../../../plugins/workbench-shell/src/shared/browser-registry';
import { useAPIClient } from '../nocobase-compat';
import { useRuntimeConfig } from '../runtime-config';

export default function PlatformView({ locale }: { locale?: string } = {}) {
  const apiClient = useAPIClient();
  const runtimeConfig = useRuntimeConfig();
  const effectiveLocale = locale ?? runtimeConfig.locale;
  const api = useMemo(
    () => usingHost(apiClient as never, () => workbenchRegistry.viewerV1?.getSnapshot() ?? null),
    [apiClient],
  );

  return (
    <div data-sw-view="platform">
      <OntologyRoute api={api} locale={effectiveLocale} />
    </div>
  );
}
