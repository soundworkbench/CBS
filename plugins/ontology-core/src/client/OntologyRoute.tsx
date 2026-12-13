import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { OntologyWorkbenchApp } from './OntologyWorkbenchApp';
import type { WorkbenchApi } from './host-api';
import organization from '../../../../org/default/organization.json';
import { workbenchRegistry } from '../../../workbench-shell/src/shared/browser-registry';
import { registerPlatform } from './adapters';
import { entityIdForPathname, entityPath, ontologyPathnameForTab, ontologyTabForPathname, type OntologyRootTab } from './route';

const noSubscription = () => () => {};
const noViewer = () => null;
const readRegistryViewer = () => workbenchRegistry.viewerV1?.getSnapshot() ?? null;

function rootTabForViewer(viewer: unknown): OntologyRootTab {
  const domains = (viewer as { bootstrap?: { domains?: readonly { id?: string; menus?: readonly { key?: string; path?: string }[] }[] } } | null)?.bootstrap?.domains;
  const platform = domains?.find(domain => domain.id === 'platform');
  const rootMenu = platform?.menus?.find(menu => typeof menu.path === 'string' && menu.path.replace(/\/+$/, '') === '/platform');
  return rootMenu?.key === 'conflicts' ? 'conflicts' : 'entities';
}

export function OntologyRoute({ api, locale }: { api: WorkbenchApi; locale?: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const viewer = React.useSyncExternalStore(
    workbenchRegistry.viewerV1?.subscribe ?? noSubscription,
    api.viewer ?? readRegistryViewer,
    noViewer,
  );
  React.useEffect(() => registerPlatform(api, locale || organization.locale), [api, locale]);
  // The shell publishes its initial viewer in a parent layout effect. Wait for
  // that commit before choosing the root menu, but allow viewer-less embeds.
  const [committed, setCommitted] = React.useState(false);
  React.useEffect(() => { setCommitted(true); }, []);
  if (!viewer && workbenchRegistry.viewerV1 && !committed) return null;
  const defaultTab = rootTabForViewer(viewer);
  const entityId = entityIdForPathname(location.pathname);
  const tab = ontologyTabForPathname(location.pathname, defaultTab);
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
