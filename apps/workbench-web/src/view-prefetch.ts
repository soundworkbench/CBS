import { workbenchRegistry, type WorkbenchViewer } from '../../../plugins/workbench-shell/src/shared/browser-registry';
import { isBusinessDomain } from '../../../plugins/workbench-shell/src/shared/catalog';
import type { WorkbenchDomain } from '../../../plugins/workbench-shell/src/shared/registration';
import { invokePrefetch, menuLinks, pathWithin } from '../../../plugins/workbench-shell/src/shared/validation-lite';
import { preloadView } from './view-loaders';

export type PrefetchIntent = 'hover' | 'idle';

const HOVER_DEDUPE_MS = 800;
const IDLE_COOLDOWN_MS = 30_000;
const IDLE_START_DELAY_MS = 1_500;
const IDLE_CONCURRENCY = 1;

interface IntentEntry {
  token: symbol;
  intent: PrefetchIntent;
}

const activeIntents = new Map<string, Set<IntentEntry>>();

function enterPrefetchIntent(path: string, intent: PrefetchIntent): () => void {
  const entry: IntentEntry = { token: Symbol('prefetch-intent'), intent };
  let entries = activeIntents.get(path);
  if (!entries) {
    entries = new Set();
    activeIntents.set(path, entries);
  }
  entries.add(entry);
  return () => {
    const current = activeIntents.get(path);
    if (!current) return;
    current.delete(entry);
    if (current.size === 0) activeIntents.delete(path);
  };
}

export function getPrefetchIntent(path: string): PrefetchIntent {
  const entries = activeIntents.get(path);
  if (!entries || entries.size === 0) return 'idle';
  for (const entry of entries) {
    if (entry.intent === 'hover') return 'hover';
  }
  return 'idle';
}

// A route may leave while its reads are still serving the viewer's SWR cache.
// Keep their slots, hover deduplication (800 ms), and idle cooldown (30 s) separated across routes.
interface ViewerWork {
  background: Set<Promise<void>>;
  recent: Map<string, number>;
  idleRecent: Map<string, number>;
  chunks: Set<string>;
  activeHoverCount: number;
}
const viewers = new WeakMap<WorkbenchViewer, ViewerWork>();

function activeMenu(domain: WorkbenchDomain, location: string) {
  const paths = menuLinks(domain.menus).map(link => link.path);
  const pathname = location.split(/[?#]/)[0].replace(/\/$/, '');
  return [
    location,
    location.split('#')[0],
    pathname,
    ...(pathname === '/plm' && !location.includes('#') ? ['/plm/biz/overview', '/plm/ipd/projects'] : []),
    ...(pathname === '/rd' && !location.includes('#')
      ? domain.basePath === '/plm'
        ? ['/plm/biz/overview', '/plm/ipd/projects']
        : ['/rd/biz/overview', '/rd/ipd/projects']
      : []),
    ...(pathname === '/qms' && !location.includes('#') ? ['/qms/dashboard'] : []),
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
    activeHoverCount: 0,
  };
  viewers.set(viewer, work);
  let stopped = false;
  let hoverTimer: number | undefined;
  let delay: number | undefined;
  let idle: number | undefined;
  let pendingPath: string | undefined;
  let idlePaused = false;
  let resumeBatch: (() => void) | undefined;

  const live = () => !stopped && valid() && workbenchRegistry.viewerV1?.getSnapshot() === viewer;
  const isHoverActive = () => pendingPath !== undefined || work.activeHoverCount > 0;
  const isRecent = (map: Map<string, number>, path: string) => (map.get(path) ?? 0) > Date.now();

  function scheduleIdle(callback: () => void) {
    if (!live()) return;
    if (window.requestIdleCallback) idle = window.requestIdleCallback(callback);
    else delay = window.setTimeout(callback, 0);
  }

  function resumeIdleIfPaused() {
    if (!idlePaused || isHoverActive() || !live()) return;
    idlePaused = false;
    const next = resumeBatch;
    resumeBatch = undefined;
    if (next) scheduleIdle(next);
  }

  function stop() {
    stopped = true;
    pendingPath = undefined;
    idlePaused = false;
    resumeBatch = undefined;
    window.clearTimeout(hoverTimer);
    window.clearTimeout(delay);
    if (idle !== undefined) window.cancelIdleCallback?.(idle);
    viewer.signal.removeEventListener('abort', stop);
  }
  viewer.signal.addEventListener('abort', stop, { once: true });

  async function chunk(id: string) {
    if (!live() || work.chunks.has(id)) return;
    work.chunks.add(id);
    try {
      await preloadView(id);
    } catch {
      work.chunks.delete(id);
    }
  }

  async function read(domain: WorkbenchDomain, path: string, mode: PrefetchIntent) {
    const dedupeMap = mode === 'hover' ? work.recent : work.idleRecent;
    const dedupeMs = mode === 'hover' ? HOVER_DEDUPE_MS : IDLE_COOLDOWN_MS;
    if (!live() || isRecent(dedupeMap, path) || !viewer.permissions.includes(path) || !pathWithin(path, domain.basePath)) return;
    const entry = workbenchRegistry.getSnapshot().find(item => item.id === domain.id && item.basePath === domain.basePath);
    if (!entry?.prefetch) return;
    dedupeMap.set(path, Infinity);
    const releaseIntent = enterPrefetchIntent(path, mode);
    try {
      await invokePrefetch(entry, entry.prefetch, () => live() && workbenchRegistry.getSnapshot().includes(entry), path);
      dedupeMap.set(path, Date.now() + dedupeMs);
    } catch {
      dedupeMap.delete(path);
    } finally {
      releaseIntent();
    }
  }

  function onPrefetch(path: string) {
    if (!live() || pendingPath === path) return;
    window.clearTimeout(hoverTimer);
    pendingPath = undefined;
    if (!viewer.permissions.includes(path)) {
      resumeIdleIfPaused();
      return;
    }
    const domain = allowed.find(
      item =>
        item.basePath === path ||
        menuLinks(item.menus).some(link => link.path === path) ||
        (item.settings ?? []).some(setting => setting.path === path),
    );
    if (!domain) {
      resumeIdleIfPaused();
      return;
    }
    pendingPath = path;
    hoverTimer = window.setTimeout(() => {
      pendingPath = undefined;
      if (!live()) return;
      work.activeHoverCount += 1;
      void Promise.allSettled([
        chunk(domain.id),
        read(domain, path, 'hover'),
      ]).finally(() => {
        work.activeHoverCount = Math.max(0, work.activeHoverCount - 1);
        resumeIdleIfPaused();
      });
    }, 60);
  }

  const afterRender = () => {
    if (!live() || delay !== undefined) return;
    const active = activeMenu(current, location);
    const paths = menuLinks(current.menus).map(link => link.path).filter(path => path !== active);
    const others = allowed.filter(domain => domain !== current);

    const batch = () => {
      if (!live()) return;
      if (isHoverActive()) {
        idlePaused = true;
        resumeBatch = batch;
        return;
      }
      for (const domain of others.splice(0, 1)) {
        void chunk(domain.id);
      }
      while (paths.length && work.background.size < IDLE_CONCURRENCY && live()) {
        if (isHoverActive()) {
          idlePaused = true;
          resumeBatch = batch;
          return;
        }
        const task = read(current, paths.shift()!, 'idle');
        work.background.add(task);
        void task.finally(() => work.background.delete(task));
      }
      if (others.length) scheduleIdle(batch);
      else if (paths.length) {
        if (work.background.size > 0) {
          void Promise.race(work.background).then(() => scheduleIdle(batch));
        } else {
          scheduleIdle(batch);
        }
      }
    };

    delay = window.setTimeout(() => scheduleIdle(batch), IDLE_START_DELAY_MS);
  };

  return { onPrefetch, afterRender, stop };
}
