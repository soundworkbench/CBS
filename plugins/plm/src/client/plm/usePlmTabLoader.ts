import { canceled } from '../api/feedback';
import { errorText } from '../api/feedback';
import { useCallback, useRef, useState } from 'react';

type LoadState = { status: 'loading' | 'loaded' } | { status: 'error'; message: string };

export function usePlmTabLoader<Key extends string>() {
  const [states, setStates] = useState<Partial<Record<Key, LoadState>>>({});
  const requests = useRef(new Map<Key, { state: LoadState; promise?: Promise<void> }>());

  const load = useCallback(<T,>(
    key: Key,
    request: () => Promise<T>,
    apply: (data: T) => void,
    refresh = false,
  ) => {
    const existing = requests.current.get(key);
    if (!refresh && existing?.state.status === 'loaded') return Promise.resolve();
    if (!refresh && existing?.promise) return existing.promise;

    const entry: { state: LoadState; promise?: Promise<void> } = { state: { status: 'loading' } };
    requests.current.set(key, entry);
    setStates((prev) => ({ ...prev, [key]: entry.state }));
    entry.promise = Promise.resolve().then(request).then((data) => {
      if (requests.current.get(key) !== entry) return;
      apply(data);
      entry.state = { status: 'loaded' };
    }).catch((error: unknown) => {
      if (canceled(error)) {
        if (requests.current.get(key) === entry) {
          requests.current.delete(key);
          setStates(prev => ({ ...prev, [key]: undefined }));
        }
        return;
      }
      entry.state = { status: 'error', message: errorText(error, 'PLM 数据加载失败') };
    }).finally(() => {
      if (requests.current.get(key) !== entry) return;
      entry.promise = undefined;
      setStates((prev) => ({ ...prev, [key]: entry.state }));
    });
    return entry.promise;
  }, []);

  const invalidate = useCallback((key: Key) => {
    requests.current.delete(key);
    setStates((prev) => ({ ...prev, [key]: undefined }));
  }, []);

  return { load, invalidate, states };
}
