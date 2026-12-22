import React, { useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import CrmClient from '../../../../plugins/crm/src/client/index';
import {
  CRM_BLUEPRINT_ALIAS,
  CRM_PAGES,
} from '../../../../plugins/crm/src/shared/shell-domain';

export type CrmRouteKey = (typeof CRM_PAGES)[number]['key'] | 'blueprint';

const CRM_SUBROUTE_ENTRIES: ReadonlyArray<readonly [string, string, CrmRouteKey]> = [
  [CRM_BLUEPRINT_ALIAS, CRM_BLUEPRINT_ALIAS, 'blueprint'],
  ...CRM_PAGES.filter((page) => page.path !== '/crm').map(
    (page): readonly [string, string, CrmRouteKey] => [page.path, page.path, page.key],
  ),
];

export function resolveCrmRoute(pathname: string): { key: CrmRouteKey; path: string } {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  for (const [basePath, routePath, key] of CRM_SUBROUTE_ENTRIES) {
    if (normalized === basePath || normalized.startsWith(`${basePath}/`)) {
      return { key, path: routePath };
    }
  }
  return { key: 'today', path: '/crm' };
}

export default function CrmView() {
  const location = useLocation();
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  const [routes, setRoutes] = useState<Map<string, React.ComponentType> | null>(null);

  useLayoutEffect(() => {
    const collected = new Map<string, React.ComponentType>();
    const client = new CrmClient();
    client.app = {
      router: {
        add(_name: string, route: { path: string; Component: React.ComponentType }) {
          collected.set(route.path, route.Component);
        },
        router: {
          navigate(to: string, options?: { replace?: boolean }) {
            navigateRef.current(to, { replace: Boolean(options?.replace) });
          },
        },
      },
    };

    void client.load().catch(() => {
      // Ignore duplicate workbenchRegistry registration when already registered by host or test.
    });
    setRoutes(collected);

    return () => {
      void client.afterDisable();
    };
  }, []);

  const resolved = resolveCrmRoute(location.pathname);
  const RouteComponent = routes?.get(resolved.path) ?? routes?.get('/crm') ?? null;

  return (
    <div data-sw-view="crm" data-crm-route={resolved.key}>
      {RouteComponent ? <RouteComponent /> : null}
    </div>
  );
}
