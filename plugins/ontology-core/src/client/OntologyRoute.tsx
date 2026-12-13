import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { OntologyWorkbenchApp } from './OntologyWorkbenchApp';
import type { WorkbenchApi } from './host-api';
import organization from '../../../../org/default/organization.json';
import { registerPlatform } from './adapters';
import { entityIdForPathname, entityPath, ontologyPathnameForTab, ontologyTabForPathname } from './route';

export function OntologyRoute({ api, locale }: { api: WorkbenchApi; locale?: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  React.useEffect(() => registerPlatform(api, locale || organization.locale), [api, locale]);
  const entityId = entityIdForPathname(location.pathname);
  const tab = ontologyTabForPathname(location.pathname);
  const params = new URLSearchParams(location.search);
  const urn = params.get('urn') ?? '';
  const entity = params.get('entity') ?? '';
  return <OntologyWorkbenchApp key={JSON.stringify([tab, urn, entity, entityId])} api={api} initialTab={tab} locale={locale}
    entityId={entityId} navigateEntity={id => navigate(entityPath(id))}
    navigateTab={next => {
      const path = ontologyPathnameForTab(location.pathname, next);
      if (path && (next !== tab || entityId)) navigate(path);
    }}
    initialUrn={/^urn:[\w-]+:[!-~]+$/.test(urn) && urn.length <= 255 ? urn : ''}
    initialEntity={/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(entity) ? entity : ''} />;
}
