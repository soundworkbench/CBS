import type { APIClientLike } from '@nocobase/client';
import { createViewerCache } from '@soundworkbench/workbench-kit/viewer';
import type { NavKey } from '../components/Sidebar';
import type { RdViewer } from '../../shared/shell-domain';
import type { PlanningBundleResponse, RdSnapshotResponse } from '../../shared/types';
import { fetchPlanningBundle, fetchRdSnapshot } from './workbenchApi';
import { onSwrClear, SWR_DEFAULT_TTL_MS } from './routeCache';

const snapshots = createViewerCache<RdSnapshotResponse>();
const plans = createViewerCache<PlanningBundleResponse>();
const snapFresh = new WeakMap<RdViewer, Map<SnapshotView, number>>();
const planFresh = new WeakMap<RdViewer, number>();

type Legacy<T> = { value?: T; until: number; pending?: Promise<T> };
const legacySnaps = new Map<SnapshotView, Legacy<RdSnapshotResponse>>();
let legacyPlan: Legacy<PlanningBundleResponse> | undefined;

export type SnapshotView = 'full' | 'roadmap' | 'projects';
export interface RefreshSnapshotOptions { force?: boolean; allowSuperset?: boolean; }

export function clearLegacyOverview(): void { legacySnaps.clear(); legacyPlan = undefined; }
onSwrClear(clearLegacyOverview);

export function routeData(nav: NavKey) {
  const planning = nav === 'waist' || nav === 'ptree' || nav === 'ttree';
  const view: SnapshotView | undefined = nav === 'flow' || nav === 'projects' || nav === 'weekly' ? 'full'
    : ['tasks', 'requirements', 'risks', 'issues', 'tests', 'timesheet', 'schedule', 'reviews', 'plan-changes', 'insights', 'eng-prototypes'].includes(nav)
      ? 'projects' : undefined;
  return { view, planning };
}

export function cachedOverview(viewer?: RdViewer, view: SnapshotView = 'full') {
  const snapshot = viewer
    ? (snapshots.get(viewer, view) ?? (view !== 'full' ? snapshots.get(viewer, 'full') : undefined))
    : (legacySnaps.get(view)?.value ?? (view !== 'full' ? legacySnaps.get('full')?.value : undefined));
  const planning = viewer ? plans.get(viewer, 'planning') : legacyPlan?.value;
  if (snapshot || planning) return { snapshot, planning };
}

export function clearOverview(viewer: RdViewer) {
  snapshots.clear(viewer);
  plans.clear(viewer);
  snapFresh.delete(viewer);
  planFresh.delete(viewer);
}

async function read<T>(viewer: RdViewer | undefined, request: Promise<T>) {
  try {
    return await request;
  } catch (err) {
    const s = (err as { status?: number })?.status;
    if (viewer && (s === 401 || s === 403)) clearOverview(viewer);
    throw err;
  }
}

function legacyRun<T>(entry: Legacy<T>, load: () => Promise<T>): Promise<T> {
  const p = load().then(v => { entry.value = v; entry.until = Date.now() + SWR_DEFAULT_TTL_MS; return v; })
    .finally(() => { if (entry.pending === p) delete entry.pending; });
  entry.pending = p;
  return p;
}

export function refreshSnapshot(
  viewer?: RdViewer, client?: APIClientLike | null, invalidate = false,
  view: SnapshotView = 'full', options?: RefreshSnapshotOptions,
) {
  const force = invalidate || Boolean(options?.force);
  const superset = view !== 'full' && options?.allowSuperset !== false;
  const now = Date.now();
  if (!viewer) {
    if (invalidate) legacySnaps.clear();
    const e = legacySnaps.get(view);
    if (!force) {
      if (e?.value && e.until > now) return Promise.resolve(e.value);
      const f = superset ? legacySnaps.get('full') : undefined;
      if (f?.value && f.until > now) return Promise.resolve(f.value);
      if (e?.pending) return e.pending;
    }
    const next: Legacy<RdSnapshotResponse> = e ?? { until: 0 };
    legacySnaps.set(view, next);
    return legacyRun(next, () => fetchRdSnapshot({ client }, view));
  }
  if (invalidate) { snapshots.clear(viewer); snapFresh.delete(viewer); }
  if (!force) {
    const fm = snapFresh.get(viewer);
    const exact = snapshots.get(viewer, view);
    if (exact && (fm?.get(view) ?? 0) > now) return Promise.resolve(exact);
    if (superset) {
      const full = snapshots.get(viewer, 'full');
      if (full && (fm?.get('full') ?? 0) > now) return Promise.resolve(full);
    }
  }
  return read(viewer, snapshots.refresh(viewer, view, signal => fetchRdSnapshot({ client, signal }, view)).then(v => {
    if (viewer.isCurrent() && !viewer.signal.aborted) {
      const m = snapFresh.get(viewer) ?? new Map<SnapshotView, number>();
      m.set(view, Date.now() + SWR_DEFAULT_TTL_MS);
      snapFresh.set(viewer, m);
    }
    return v;
  }));
}

export function refreshPlanning(viewer?: RdViewer, client?: APIClientLike | null, invalidate = false) {
  const now = Date.now();
  if (!viewer) {
    if (invalidate) legacyPlan = undefined;
    if (!invalidate && legacyPlan?.value && legacyPlan.until > now) return Promise.resolve(legacyPlan.value);
    if (!invalidate && legacyPlan?.pending) return legacyPlan.pending;
    legacyPlan = legacyPlan ?? { until: 0 };
    return legacyRun(legacyPlan, () => fetchPlanningBundle(false, { client }));
  }
  if (invalidate) { plans.clear(viewer); planFresh.delete(viewer); }
  if (!invalidate) {
    const existing = plans.get(viewer, 'planning');
    if (existing && (planFresh.get(viewer) ?? 0) > now) return Promise.resolve(existing);
  }
  return read(viewer, plans.refresh(viewer, 'planning', signal => fetchPlanningBundle(false, { client, signal })).then(v => {
    if (viewer.isCurrent() && !viewer.signal.aborted) planFresh.set(viewer, Date.now() + SWR_DEFAULT_TTL_MS);
    return v;
  }));
}

export function refreshOverview(viewer?: RdViewer, client?: APIClientLike | null) {
  return Promise.all([refreshSnapshot(viewer, client), refreshPlanning(viewer, client)]);
}
