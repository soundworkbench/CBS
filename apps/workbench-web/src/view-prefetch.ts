import { workbenchRegistry, type WorkbenchViewer } from '../../../plugins/workbench-shell/src/shared/browser-registry';
import { isBusinessDomain } from '../../../plugins/workbench-shell/src/shared/catalog';
import { invokePrefetch, menuLinks, pathWithin, type WorkbenchDomain } from '../../../plugins/workbench-shell/src/shared/registration';
import { preloadView } from './view-loaders';

const HOVER_DEDUP_MS = 800;
const IDLE_COOLDOWN_MS = 30_000;

// A route may leave while its reads are still serving the viewer's SWR cache.
// Keep their slots, the shell's 800 ms hover deduplication window, and the 30 s
// idle warmup cooldown across same-viewer route transitions.
interface ViewerWork {
  background: Set<Promise<void>>;
  recent: Map<string, number>;
  idleRecent: Map<string, number>;
  chunks: Set<string>;
}
const viewers = new WeakMap<WorkbenchViewer, ViewerWork>();

function activeMenu(domain: WorkbenchDomain, location: string) {
  const paths = menuLinks(domain.menus).map(link => link.path);
  const pathname = location.split(/[?#]/)[0].replace(/\/$/, '');
  return [
    location,
    location.split('#')[0],
    pathname,
    ...(pathname === '/rd' && !location.includes('#') ? ['/rd/biz/overview', '/rd/ipd/projects'] : []),
  ].find(path => path && paths.includes(path));
}

export function createViewPrefetch(viewer: WorkbenchViewer, domains: WorkbenchDomain[], location: string) {
  const valid = workbenchRegistry.identityV1?.capture();
  const allowed = domains.filter(domain => isBusinessDomain(domain) && viewer.permissions.includes(domain.basePath));
  const current = allowed.find(domain => pathWithin(location, domain.basePath));
  if (!valid || !current || viewer.signal.aborted) return;

  const work: ViewerWork = viewers.get(viewer) ?? {
    background: new Set(),
    recent: new Map(),
    idleRecent: new Map(),
    chunks: new Set(),
  };
  viewers.set(viewer, work);
  let stopped = false;
  let hoverTimer: number | undefined;
  let delay: number | undefined;
  let idle: number | undefined;
  let pendingPath: string | undefined;

  function stop() {
    stopped = true;
    window.clearTimeout(hoverTimer);
    window.clearTimeout(delay);
    if (idle !== undefined) window.cancelIdleCallback?.(idle);
    viewer.signal.removeEventListener('abort', stop);
  }
  viewer.signal.addEventListener('abort', stop, { once: true });

  const live = () => !stopped && valid() && workbenchRegistry.viewerV1?.getSnapshot() === viewer;
  const recent = (path: string) => (work.recent.get(path) ?? 0) > Date.now();
  const idleRecent = (path: string) => (work.idleRecent.get(path) ?? 0) > Date.now();

  async function chunk(id: string) {
    if (!live() || work.chunks.has(id)) return;
    work.chunks.add(id);
    try {
      await preloadView(id);
    } catch {
      work.chunks.delete(id);
    }
  }

  async function read(domain: WorkbenchDomain, path: string, mode: 'hover' | 'idle' = 'hover') {
    if (
      !live() ||
      recent(path) ||
      (mode === 'idle' && idleRecent(path)) ||
      !viewer.permissions.includes(path) ||
      !pathWithin(path, domain.basePath)
    ) {
      return;
    }
    const entry = workbenchRegistry.getSnapshot().find(item => item.id === domain.id && item.basePath === domain.basePath);
    if (!entry?.prefetch) return;
    work.recent.set(path, Infinity);
    if (mode === 'idle') work.idleRecent.set(path, Infinity);
    try {
      await invokePrefetch(entry, entry.prefetch, () => live() && workbenchRegistry.getSnapshot().includes(entry), path);
      const now = Date.now();
      work.recent.set(path, now + HOVER_DEDUP_MS);
      work.idleRecent.set(path, now + IDLE_COOLDOWN_MS);
    } catch {
      work.recent.delete(path);
      if (mode === 'idle') work.idleRecent.delete(path);
    }
  }

  function onPrefetch(path: string) {
    if (!live() || pendingPath === path) return;
    window.clearTimeout(hoverTimer);
    pendingPath = undefined;
    if (!viewer.permissions.includes(path)) return;
    const domain = allowed.find(item => item.basePath === path || menuLinks(item.menus).some(link => link.path === path));
    if (!domain) return;
    pendingPath = path;
    hoverTimer = window.setTimeout(() => {
      pendingPath = undefined;
      if (!live()) return;
      void chunk(domain.id);
      void read(domain, path, 'hover');
    }, 60);
  }

  function scheduleIdle(callback: () => void) {
    if (!live()) return;
    if (window.requestIdleCallback) idle = window.requestIdleCallback(callback);
    else delay = window.setTimeout(callback, 0);
  }

  const afterRender = () => {
    if (!live() || delay !== undefined) return;
    const active = activeMenu(current, location);
    if (active && viewer.permissions.includes(active)) {
      work.idleRecent.set(active, Date.now() + IDLE_COOLDOWN_MS);
    }
    const paths = menuLinks(current.menus)
      .map(link => link.path)
      .filter(path => path !== active && !idleRecent(path));
    const others = allowed.filter(domain => domain !== current && !work.chunks.has(domain.id));
    if (!paths.length && !others.length) return;

    const batch = () => {
      if (!live()) return;
      for (const domain of others.splice(0, 2)) {
        void chunk(domain.id);
      }
      while (paths.length && work.background.size < 2 && live()) {
        const nextPath = paths.shift()!;
        if (recent(nextPath) || idleRecent(nextPath)) continue;
        const task = read(current, nextPath, 'idle');
        work.background.add(task);
        void task.finally(() => work.background.delete(task));
      }
      if (others.length) scheduleIdle(batch);
      else if (live() && paths.length && work.background.size > 0) {
        void Promise.race(work.background).then(() => scheduleIdle(batch));
      }
    };

    delay = window.setTimeout(() => scheduleIdle(batch), 300);
  };

  return { onPrefetch, afterRender, stop };
}
