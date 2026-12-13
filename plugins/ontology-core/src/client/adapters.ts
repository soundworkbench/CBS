import { workbenchRegistry } from '../../../workbench-shell/src/shared/browser-registry';
import type { WorkbenchRegistration } from '../../../workbench-shell/src/shared/registration';
import type { Page } from '../contracts';
import { platformRegistration } from '../shell-registration';
import type { WorkbenchApi } from './host-api';
import { ontologyWords } from './i18n';
import { searchEntities } from '../search';

export const directoryQuery = { offset: 0, include_total: true };

export async function pendingCount(api: WorkbenchApi) {
  const counts = await Promise.all(['new', 'ack', 'assigned'].map(async state => {
    const page = await api.call<Page<unknown>>('listConflicts', { state, limit: 1, include_total: true });
    return page?.total ?? (Array.isArray(page?.items) ? page.items.length : 0);
  }));
  return counts.reduce((sum, count) => sum + count, 0);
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
        if (!workbenchRegistry.viewerV1?.getSnapshot()?.permissions.includes(path)) return;
        if (path === '/platform') await api.call('listEntities', directoryQuery);
        if (path === '/platform/conflicts') await api.call('listConflicts', { offset: 0 });
        if (path === '/platform/crosswalk') await api.call('listCrosswalk', { offset: 0 });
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
