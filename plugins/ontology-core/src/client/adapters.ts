import { workbenchRegistry } from '../../../workbench-shell/src/shared/browser-registry';
import type { WorkbenchRegistration } from '../../../workbench-shell/src/shared/registration';
import type { Page } from '../contracts';
import { platformRegistration } from '../shell-registration';
import type { WorkbenchApi } from './host-api';
import { ontologyWords } from './i18n';
import { searchEntities } from '../search';
import { rootTabForViewer } from './route';
import { countQuery, directoryQuery, latestSyncQuery, lockedEntitiesQuery, pendingQueries } from './queries';

function sumPending(pages: Page<unknown>[]) {
  return pages.reduce((sum, page) => sum + (page?.total ?? (Array.isArray(page?.items) ? page.items.length : 0)), 0);
}

export async function pendingCount(api: WorkbenchApi) {
  return sumPending(await Promise.all(pendingQueries.map(input => api.call<Page<unknown>>('listConflicts', input))));
}

export function peekPending(api: WorkbenchApi) {
  const pages = pendingQueries.map(input => api.peek?.<Page<unknown>>('listConflicts', JSON.stringify(input)));
  if (pages.every((page): page is Page<unknown> => page !== undefined)) return sumPending(pages);
}

export function browserRegistration(api: WorkbenchApi, locale: string): WorkbenchRegistration {
  const chinese = locale.trim().toLowerCase().startsWith('zh');
  const words = ontologyWords(chinese);
  return {
    ...platformRegistration(locale),
    async searchAdapter(query) {
      return searchEntities(query, chinese, input => api.call('listEntities', input));
    },
    async pendingCountAdapter() {
      // The native shell already sums its bootstrap entry with every browser adapter.
      const viewer = workbenchRegistry.viewerV1?.getSnapshot();
      const path = '/platform/conflicts';
      if (viewer?.bootstrap.pending.items.some(item => item.path === path)) return { count: 0, items: [] };
      const count = await pendingCount(api);
      return { count, items: count ? [{ id: 'conflicts', label: words.pending, path, count }] : [] };
    },
    ...(workbenchRegistry.supportsPrefetch && {
      async prefetch(path: string) {
        const viewer = workbenchRegistry.viewerV1?.getSnapshot();
        if (!viewer?.permissions.includes(path) || viewer.signal.aborted || !viewer.isCurrent() ||
            (api.viewer && api.viewer() !== viewer)) return;
        if (path === '/platform/conflicts' || (path === '/platform' && rootTabForViewer(viewer) === 'conflicts')) {
          await api.call('listConflicts', { offset: 0 });
        } else if (path === '/platform/crosswalk') {
          await api.call('listCrosswalk', { offset: 0 });
        } else if (path === '/platform' || path === '/platform/entities') {
          await Promise.all([
            api.call('listEntities', directoryQuery), pendingCount(api),
            api.call('listCrosswalk', countQuery), api.call('listSyncRuns', latestSyncQuery),
            api.call('listLockedNodes', lockedEntitiesQuery),
          ]);
        }
      },
    }),
  };
}

export const refreshEvent = 'sw:workbench-refresh';

export function registerPlatform(api: WorkbenchApi, locale: string) {
  if (!workbenchRegistry.getSnapshot().some(entry => entry.id === 'platform')) {
    const registration = browserRegistration(api, locale);
    let unregister = workbenchRegistry.register(registration);
    if (typeof window === 'undefined') return unregister;
    // The shell recomputes browser pending adapters when registrations change.
    // Bootstrap-owned counts must be refreshed by the host itself.
    const refresh = (event: Event) => {
      if ((event as CustomEvent).detail?.domain !== 'platform') return;
      api.invalidate?.();
      unregister();
      unregister = workbenchRegistry.register(registration);
    };
    window.addEventListener(refreshEvent, refresh);
    return () => {
      window.removeEventListener(refreshEvent, refresh);
      unregister();
    };
  }
}
