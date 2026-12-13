import type { ViewerScope } from '@soundworkbench/workbench-kit';

export interface InsightsViewer extends ViewerScope {
  readonly permissions: readonly string[];
  readonly bootstrap: {
    readonly viewerKey?: string;
    readonly domains: readonly { readonly id: string }[];
  };
}

export interface ViewerStore {
  getSnapshot(): InsightsViewer | null;
  subscribe(listener: () => void): () => void;
}

export function viewerStore() {
  return typeof window === 'undefined' ? undefined : window.__SW_WORKBENCH_SHELL__?.viewerV1;
}

// Sign-out can precede withdrawal of the shell snapshot. A new login gets a
// new handle even when it has the same viewerKey.
const retired = new WeakSet<InsightsViewer>();
export function retireViewer() {
  const viewer = viewerStore()?.getSnapshot();
  if (viewer) retired.add(viewer);
}

// undefined is a legacy host. A participating shell returns null while changing accounts.
export function currentViewer() {
  const viewer = viewerStore()?.getSnapshot();
  if (!viewer) return viewer;
  if (retired.has(viewer) || !viewer.viewerKey.trim() || viewer.signal.aborted || !viewer.isCurrent() ||
      viewer.bootstrap.viewerKey !== viewer.viewerKey ||
      !viewer.bootstrap.domains.some(domain => domain.id === 'insights')) return null;
  return viewer;
}

export function canPrefetch(viewer: InsightsViewer, path: string) {
  // The two direct company routes have no separate sidebar permission.
  return viewer.permissions.includes(path) ||
    ((path === '/insights/exhibitions' || path === '/insights/company-directory') &&
      viewer.permissions.includes('/insights/companies'));
}

export { landingReads, landingKeys, readParams, type ReadAction } from '../shared/landing-reads';
