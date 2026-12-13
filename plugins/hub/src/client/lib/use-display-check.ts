import { useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import type { HubVisit } from './hub-visit.js';
import { subscribeSession } from './nocobase-api.js';

const useCommit = typeof window === 'undefined' ? useEffect : useLayoutEffect;

// A promise may resolve before the host changes accounts, yet React may
// render its queued update afterwards. Recheck the original owner on render,
// before concurrent commits and in the layout phase before paint.
export function useDisplayCheck(check: () => boolean, owner?: { current?: HubVisit }) {
  const subscribe = useCallback((notify: () => void) => {
    const unsubscribe = subscribeSession(notify);
    const visit = owner?.current;
    if (visit) (visit.observers ??= new Set()).add(notify);
    return () => {
      visit?.observers?.delete(notify);
      unsubscribe();
    };
  }, [owner]);
  const [retired, retire] = useState(false);
  const visible = useSyncExternalStore(subscribe, () => !retired && check(), () => true);
  useCommit(() => {
    if (!retired && (!visible || !check())) retire(true);
  });
  return visible;
}
