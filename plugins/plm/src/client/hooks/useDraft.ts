import { useCallback, useState, useLayoutEffect } from 'react';
import { createViewerDraftStore } from '@soundworkbench/workbench-kit/viewer';
import { useViewer } from '../viewer';

const drafts = createViewerDraftStore<object>();

// Only forms with a known owner and flat, serializable fields opt into reload recovery.
function restore<T extends object>(key: string, defaults: T): T | undefined {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return;
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const fields = Object.entries(defaults);
    if (Object.keys(value).length === fields.length &&
        fields.every(([name, initial]) => Object.hasOwn(value, name) && typeof value[name] === typeof initial)) {
      return value;
    }
  } catch { /* Storage may be unavailable or contain an obsolete draft. */ }
}

// Keep committed edits in memory before paint. Only clear the version
// that was actually submitted, never a newer edit from a reopened form.
export function useDraft<T extends object>(key: string, defaults: T, sessionOwner?: string) {
  const viewer = useViewer();
  const active = () => !viewer || (!viewer.signal.aborted && viewer.isCurrent());
  const storageKey = sessionOwner?.trim() && (!viewer || viewer.viewerKey === sessionOwner)
    ? 'sw:rd:draft:v1:' + JSON.stringify([sessionOwner, key]) : undefined;
  function read() {
    const memory = viewer && drafts.get(viewer, key) as T | undefined;
    const saved = memory ?? (storageKey && active() ? restore(storageKey, defaults) : undefined);
    return { key, viewer, storageKey, value: saved ?? defaults, saved };
  }
  const [state, setState] = useState(read);
  if (state.key !== key || state.viewer !== viewer || state.storageKey !== storageKey) setState(read());
  useLayoutEffect(() => {
    if (!state.saved || state.key !== key || state.viewer !== viewer || state.storageKey !== storageKey || !active()) return;
    if (viewer) drafts.set(viewer, key, state.saved);
    if (storageKey) {
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(state.saved));
      } catch {
        // A stale copy must not replace a newer edit on reload after a failed write.
        try { sessionStorage.removeItem(storageKey); } catch { /* memory only */ }
      }
    }
  }, [viewer, state, key, storageKey]);
  const update = useCallback((patch: Partial<T>) => {
    setState(previous => {
      if (previous.key !== key || previous.viewer !== viewer || previous.storageKey !== storageKey) return previous;
      const value = { ...previous.value, ...patch };
      return { ...previous, value, saved: value };
    });
  }, [key, viewer, storageKey]);
  const clear = useCallback((next: T) => {
    if (active() && (!viewer || drafts.get(viewer, key) === state.saved)) {
      if (viewer) drafts.delete(viewer, key);
      if (storageKey) {
        try {
          if (sessionStorage.getItem(storageKey) === JSON.stringify(state.saved)) sessionStorage.removeItem(storageKey);
        } catch { /* memory only */ }
      }
    }
    setState(previous => previous === state ? { ...state, value: next, saved: undefined } : previous);
  }, [state, key, viewer, storageKey]);
  return { value: state.value, update, clear, saved: state.saved };
}
