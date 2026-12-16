import type { APIClientLike } from '@nocobase/client';
import { createViewerCache } from '@soundworkbench/workbench-kit/viewer';
import type { NavKey } from '../components/Sidebar';
import type { RdViewer } from '../../shared/shell-domain';
import type { PlanningBundleResponse, RdSnapshotResponse } from '../../shared/types';
import { fetchPlanningBundle, fetchRdSnapshot } from './workbenchApi';

const snapshots = createViewerCache<RdSnapshotResponse>();
const plans = createViewerCache<PlanningBundleResponse>();

export type SnapshotView = 'full' | 'roadmap' | 'projects';

export function routeData(nav: NavKey) {
  const planning = nav === 'waist' || nav === 'ptree' || nav === 'ttree';
  const view: SnapshotView | undefined = nav === 'flow' || nav === 'projects' ? 'full'
    : ['tasks', 'requirements', 'risks', 'issues', 'timesheet', 'schedule', 'reviews', 'insights', 'eng-prototypes'].includes(nav)
      ? 'projects' : undefined;
  return { view, planning };
}

export function cachedOverview(viewer?: RdViewer, view: SnapshotView = 'full') {
  if (!viewer) return;
  const snapshot = snapshots.get(viewer, view) ?? (view !== 'full' ? snapshots.get(viewer, 'full') : undefined);
  const planning = plans.get(viewer, 'planning');
  if (snapshot || planning) return { snapshot, planning };
}

export function clearOverview(viewer: RdViewer) {
  snapshots.clear(viewer);
  plans.clear(viewer);
}

async function read<T>(viewer: RdViewer | undefined, request: Promise<T>) {
  try {
    return await request;
  } catch (err) {
    const status = (err as { status?: number })?.status;
    if (viewer && (status === 401 || status === 403)) clearOverview(viewer);
    throw err;
  }
}

export function refreshSnapshot(viewer?: RdViewer, client?: APIClientLike | null, invalidate = false,
  view: SnapshotView = 'full') {
  if (!viewer) return fetchRdSnapshot({ client }, view);
  if (invalidate) snapshots.clear(viewer);
  return read(viewer, snapshots.refresh(viewer, view, signal => fetchRdSnapshot({ client, signal }, view)));
}

export function refreshPlanning(viewer?: RdViewer, client?: APIClientLike | null) {
  if (!viewer) return fetchPlanningBundle(false, { client });
  return read(viewer, plans.refresh(viewer, 'planning', signal => fetchPlanningBundle(false, { client, signal })));
}

export function refreshOverview(viewer?: RdViewer, client?: APIClientLike | null) {
  return Promise.all([refreshSnapshot(viewer, client), refreshPlanning(viewer, client)]);
}
