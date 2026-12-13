import type { APIClientLike } from '@nocobase/client';
import type { RdShellRegistry } from '../../shared/shell-domain';
import { confirmedViewer } from '../viewer';
import { readInitialRoute } from '../components/useWorkbenchRouter';
import { refreshPlanning, refreshSnapshot, routeData } from './overviewCache';
import { prefetchPage } from './routeCache';

export function createPrefetch(source: NonNullable<RdShellRegistry['viewerV1']>,
  client: APIClientLike | null, preload: (path: string) => Promise<unknown>) {
  return async (path: string) => {
    const viewer = source.getSnapshot();
    const pathname = path.split(/[?#]/, 1)[0].replace(/\/$/, '');
    if (!confirmedViewer(viewer) || !viewer.permissions.includes(pathname)) return;
    const { view, planning } = routeData(readInitialRoute(undefined, { pathname, hash: '' }).nav);
    await Promise.all([
      preload(pathname),
      client && view && refreshSnapshot(viewer, client, false, view),
      client && planning && refreshPlanning(viewer, client),
      client && prefetchPage(pathname, viewer, client),
    ]);
  };
}
