import React from 'react';
import { useLocation } from 'react-router-dom';
import { QmsRouteContainer } from '../../../../plugins/qms/src/client/index';
import { QMS_ROUTES } from '../../../../plugins/qms/src/shared/shell-domain';

export type QmsRouteKey = Exclude<keyof typeof QMS_ROUTES, 'root'>;

const QMS_SUBROUTE_ENTRIES: ReadonlyArray<readonly [string, QmsRouteKey]> = [
  [QMS_ROUTES.overview, 'overview'],
  [QMS_ROUTES.rma, 'rma'],
  [QMS_ROUTES.inspections, 'inspections'],
  [QMS_ROUTES.ncr, 'ncr'],
  [QMS_ROUTES.capa, 'capa'],
  [QMS_ROUTES.scar, 'scar'],
  [QMS_ROUTES.supplierQuality, 'supplierQuality'],
  [QMS_ROUTES.documents, 'documents'],
  [QMS_ROUTES.audits, 'audits'],
  [QMS_ROUTES.training, 'training'],
];

export function resolveQmsRoute(pathname: string): QmsRouteKey {
  const normalized = pathname.replace(/\/+$/, '');
  for (const [basePath, key] of QMS_SUBROUTE_ENTRIES) {
    if (normalized === basePath || normalized.startsWith(`${basePath}/`)) {
      return key;
    }
  }
  return 'dashboard';
}

export default function QmsView() {
  const location = useLocation();
  const route = resolveQmsRoute(location.pathname);

  return (
    <div data-sw-view="qms">
      <QmsRouteContainer route={route} />
    </div>
  );
}
