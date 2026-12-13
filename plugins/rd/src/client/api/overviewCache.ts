import type { APIClientLike } from '@nocobase/client';
import { createViewerCache } from '@soundworkbench/workbench-kit/viewer';
import type { RdViewer } from '../../shared/shell-domain';
import type { PlanningBundleResponse, RdSnapshotResponse } from '../../shared/types';
import { fetchPlanningBundle, fetchRdSnapshot } from './workbenchApi';

const snapshots = createViewerCache<RdSnapshotResponse>();
const plans = createViewerCache<PlanningBundleResponse>();

export function cachedOverview(viewer?: RdViewer) {
  if (!viewer) return;
  const snapshot = snapshots.get(viewer, 'snapshot');
  const planning = plans.get(viewer, 'planning');
  if (snapshot && planning) return { snapshot, planning };
}

export function clearOverview(viewer: RdViewer) {
  snapshots.clear(viewer);
  plans.clear(viewer);
}

export function refreshSnapshot(viewer?: RdViewer, client?: APIClientLike | null, invalidate = false) {
  if (!viewer) return fetchRdSnapshot();
  if (invalidate) snapshots.delete(viewer, 'snapshot');
  return snapshots.refresh(viewer, 'snapshot', signal => fetchRdSnapshot({ client, signal }));
}

export async function refreshOverview(viewer?: RdViewer, client?: APIClientLike | null) {
  try {
    return await Promise.all([
      refreshSnapshot(viewer, client),
      viewer ? plans.refresh(viewer, 'planning', signal => fetchPlanningBundle(false, { client, signal }))
        : fetchPlanningBundle(),
    ]);
  } catch (err) {
    const status = (err as { status?: number })?.status;
    if (viewer && (status === 401 || status === 403)) clearOverview(viewer);
    throw err;
  }
}
