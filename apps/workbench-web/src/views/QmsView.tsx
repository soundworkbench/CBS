import React from 'react';
import { useLocation } from 'react-router-dom';
import { QmsRouteContainer } from '../../../../plugins/qms/src/client/index';

export type QmsRouteKey = 'overview' | 'ncr' | 'capa' | 'scar' | 'training' | 'dashboard';

export function resolveQmsRoute(pathname: string): QmsRouteKey {
  const normalized = pathname.replace(/\/+$/, '');
  if (normalized === '/qms/overview' || normalized.startsWith('/qms/overview/')) return 'overview';
  if (normalized === '/qms/ncr' || normalized.startsWith('/qms/ncr/')) return 'ncr';
  if (normalized === '/qms/capa' || normalized.startsWith('/qms/capa/')) return 'capa';
  if (normalized === '/qms/scar' || normalized.startsWith('/qms/scar/')) return 'scar';
  if (normalized === '/qms/training' || normalized.startsWith('/qms/training/')) return 'training';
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
