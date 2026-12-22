import { useState, useSyncExternalStore } from 'react';
import { createViewerCache, createViewerDraftStore, type CollectionFilterValues } from '@soundworkbench/workbench-kit';
import type { WorkbenchViewer } from '../../../../workbench-shell/src/shared/browser-registry.js';
import { HUB_BASE_PATH, HUB_BUILD_PATH } from '../../shared/shell-registration.js';
import { fetchBuildOverview, fetchHubSummary, HubReadError } from './api.js';
import { matchesProfile } from './nocobase-api.js';

export type HubViewer = WorkbenchViewer;

function provider() {
  return typeof window === 'undefined' ? undefined : window.__SW_WORKBENCH_SHELL__?.viewerV1;
}

export function currentViewer() {
  const source = provider();
  if (!source) return undefined;
  const viewer = source.getSnapshot();
  if (!viewer || viewer.signal.aborted || !viewer.isCurrent() || !matchesProfile(viewer.viewerKey)) return null;
  return viewer;
}

function subscribe(notify: () => void) {
  return provider()?.subscribe(notify) ?? (() => {});
}

export function useHubViewer() {
  return useSyncExternalStore(subscribe, currentViewer, () => null);
}

export function hasHub(viewer: HubViewer) {
  return viewer.bootstrap.domains.some(domain => domain.id === 'hub' && domain.basePath === HUB_BASE_PATH);
}

export type HubDraft = {
  query: string;
  filters: CollectionFilterValues;
  columnVisibility: Record<string, boolean>;
  notes: Record<string, string>;
};

export const drafts = createViewerDraftStore<HubDraft>();
const emptyDraft: HubDraft = { query: '', filters: {}, columnVisibility: {}, notes: {} };
const draftListeners = new Set<() => void>();

function subscribeDraft(notify: () => void) {
  draftListeners.add(notify);
  return () => { draftListeners.delete(notify); };
}

function notifyDraft() {
  draftListeners.forEach(notify => notify());
}

export function useCatalogDraft(viewer: HubViewer | null) {
  const [local, setLocal] = useState(emptyDraft);
  const snapshot = () => viewer ? drafts.get(viewer, 'catalog') ?? emptyDraft : local;
  const draft = useSyncExternalStore(subscribeDraft, snapshot, () => emptyDraft);

  // Embedded views can write before their siblings render the previous change.
  function update(apply: (latest: HubDraft) => HubDraft) {
    if (!viewer) return setLocal(apply);
    if (viewer !== currentViewer()) return;
    drafts.set(viewer, 'catalog', apply(snapshot()));
    notifyDraft();
  }
  return [draft, update] as const;
}

// Only the two public projections are reusable. A route owns its subscription,
// while the viewer owns the shared transport across hover, mount and remount.
function resource<T>(path: string, fetchData: (refresh: boolean, signal?: AbortSignal) => Promise<T>) {
  const cache = createViewerCache<T>();
  // A fast hover can finish before React mounts. Let the first mount consume
  // that refresh once within the shell's 800 ms prefetch window.
  const hover = new WeakMap<HubViewer, { until: number }>();
  function clear(viewer: HubViewer) {
    hover.delete(viewer);
    cache.delete(viewer, path);
  }

  function load(viewer: HubViewer, refresh: boolean) {
    if (!viewer.permissions.includes(path)) return Promise.reject(new HubReadError(403));
    if (refresh) clear(viewer);
    return cache.refresh(viewer, path, async ownerSignal => {
      if (viewer !== currentViewer()) throw new DOMException('请求已取消', 'AbortError');
      try {
        const data = await fetchData(refresh, ownerSignal);
        if (viewer !== currentViewer()) throw new DOMException('请求已取消', 'AbortError');
        return data;
      } catch (error) {
        if (viewer === currentViewer() && error instanceof HubReadError) {
          if (error.status === 401) clearViewer(viewer);
          if (error.status === 403) clear(viewer);
        }
        throw error;
      }
    });
  }

  return {
    peek: (viewer: HubViewer) => cache.get(viewer, path),
    clear,
    async prefetch(viewer: HubViewer) {
      const ticket = { until: 0 };
      hover.set(viewer, ticket);
      await load(viewer, false);
      ticket.until = Date.now() + 800;
    },
    async read(viewer: HubViewer | null, refresh: boolean, signal: AbortSignal) {
      if (!viewer) return fetchData(refresh, signal);
      const ticket = hover.get(viewer);
      hover.delete(viewer);
      if (!refresh && ticket && ticket.until > Date.now()) {
        const value = cache.get(viewer, path);
        if (value !== undefined) return value;
      }
      return load(viewer, refresh);
    },
  };
}

export const catalog = resource(HUB_BASE_PATH, fetchHubSummary);
export const progress = resource(HUB_BUILD_PATH, fetchBuildOverview);

export function clearViewer(viewer: HubViewer) {
  catalog.clear(viewer);
  progress.clear(viewer);
  drafts.clear(viewer);
  notifyDraft();
}

export async function prefetchHub(path: string) {
  const viewer = currentViewer();
  const target = path.split(/[?#]/, 1)[0];
  if (!viewer || !hasHub(viewer) || !viewer.permissions.includes(target) ||
      (target !== HUB_BASE_PATH && target !== HUB_BUILD_PATH)) return;
  await Promise.all([catalog.prefetch(viewer), target === HUB_BUILD_PATH && progress.prefetch(viewer)]);
}
