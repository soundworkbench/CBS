import { useCallback, useState, useLayoutEffect } from 'react';
import { createViewerDraftStore } from '@soundworkbench/workbench-kit/viewer';
import { useViewer } from '../viewer';

const drafts = createViewerDraftStore<object>();

// Keep committed edits in memory before paint. Only clear the version
// that was actually submitted, never a newer edit from a reopened form.
export function useDraft<T extends object>(key: string, defaults: T) {
  const viewer = useViewer();
  function read() {
    const saved = viewer && drafts.get(viewer, key) as T | undefined;
    return { key, viewer, value: saved ?? defaults, saved };
  }
  const [state, setState] = useState(read);
  if (state.key !== key || state.viewer !== viewer) setState(read());
  useLayoutEffect(() => {
    if (viewer && state.saved && state.key === key && state.viewer === viewer) {
      drafts.set(viewer, key, state.saved);
    }
  }, [viewer, state, key]);
  const update = useCallback((patch: Partial<T>) => {
    setState(previous => {
      if (previous.key !== key || previous.viewer !== viewer) return previous;
      const value = { ...previous.value, ...patch };
      return { key, viewer, value, saved: value };
    });
  }, [key, viewer]);
  const clear = useCallback((next: T) => {
    if (viewer && drafts.get(viewer, key) === state.saved) drafts.delete(viewer, key);
    setState(previous => previous === state ? { key, viewer, value: next, saved: undefined } : previous);
  }, [state, key, viewer]);
  return { value: state.value, update, clear, saved: state.saved };
}
