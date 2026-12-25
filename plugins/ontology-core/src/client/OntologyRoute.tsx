import React from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { OntologyWorkbenchApp } from './OntologyWorkbenchApp';
import type { WorkbenchApi } from './host-api';
import organization from '../../../../org/default/organization.json';
import { workbenchRegistry } from '../../../workbench-shell/src/shared/browser-registry';
import { registerPlatform } from './adapters';
import { designSystemPath, entityIdForPathname, entityPath, isDesignSystemViewer, ontologyPathnameForTab, ontologyTabForPathname, rootTabForViewer } from './route';

const noSubscription = () => () => {};
const noViewer = () => null;
const readRegistryViewer = () => workbenchRegistry.viewerV1?.getSnapshot() ?? null;

export function OntologyRoute({ api, locale }: { api: WorkbenchApi; locale?: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const viewer = React.useSyncExternalStore(
    workbenchRegistry.viewerV1?.subscribe ?? noSubscription,
    api.viewer ?? readRegistryViewer,
    noViewer,
  );
  React.useEffect(() => registerPlatform(api, locale || organization.locale), [api, locale]);
  // During login and role changes the shell briefly has no confirmed viewer.
  if (!viewer && workbenchRegistry.viewerV1) return null;
  const defaultTab = rootTabForViewer(viewer);
  const tab = ontologyTabForPathname(location.pathname, defaultTab);
  if (isDesignSystemViewer(viewer) && location.pathname.replace(/\/+$/, '') !== designSystemPath) {
    return <Navigate replace to={designSystemPath} />;
  }
  const entityId = entityIdForPathname(location.pathname);
  const params = new URLSearchParams(location.search);
  const urn = params.get('urn') ?? '';
  const entity = params.get('entity') ?? '';
  return <OntologyWorkbenchApp key={JSON.stringify([tab, urn, entity, entityId])} api={api} initialTab={tab} locale={locale}
    entityId={entityId} navigateEntity={id => navigate(entityPath(id))}
    navigateTab={next => {
      const path = ontologyPathnameForTab(location.pathname, next, defaultTab);
      if (path && (next !== tab || entityId)) navigate(path);
    }}
    initialUrn={/^urn:[\w-]+:[!-~]+$/.test(urn) && urn.length <= 255 ? urn : ''}
    initialEntity={/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(entity) ? entity : ''} />;
}
