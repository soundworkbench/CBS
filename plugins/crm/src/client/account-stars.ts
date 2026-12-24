import { useMemo, useState, useSyncExternalStore } from 'react';
import { workbenchRegistry } from '../../../workbench-shell/src/shared/browser-registry';

const PREFIX = 'sw-crm-account-stars:';
const nobody = () => null;
const ignore = () => () => {};

/** Null when the storage cannot be read. */
function readStars(key: string): string[] | null {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(key) ?? '[]');
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return null;
  }
}

/**
 * Personal stars, kept in this browser under the confirmed member, so that two members on one device never
 * see each other's. Without a confirmed member they last as long as the page.
 */
export function useAccountStars() {
  const store = workbenchRegistry.viewerV1;
  const viewerKey = useSyncExternalStore(
    store?.subscribe ?? ignore,
    () => store?.getSnapshot()?.viewerKey?.trim() || null,
    nobody,
  );
  const key = viewerKey && PREFIX + viewerKey;
  const [draft, setDraft] = useState<{ key: string | null; ids: string[] } | null>(null);
  const saved = useMemo(() => (key ? readStars(key) : null) ?? [], [key]);
  const ids = draft && draft.key === key ? draft.ids : saved;

  function toggle(id: string) {
    // Another tab may have changed the list in the meantime.
    const current = (key ? readStars(key) : null) ?? ids;
    const next = ids.includes(id) ? current.filter(item => item !== id) : [...new Set([...current, id])];
    setDraft({ key, ids: next });
    if (!key) return;
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // A blocked or full storage leaves the star for this visit only.
    }
  }

  return { isStarred: (id: string) => ids.includes(id), toggle };
}
