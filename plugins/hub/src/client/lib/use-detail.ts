import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useDisplayCheck } from './use-display-check.js';
import { watchRead } from './watch-read.js';

const useLifetime = typeof window === 'undefined' ? useEffect : useLayoutEffect;

// Detail reads are single-shot, including a user-requested refresh.
export function useDetail<T>(
  fetchDetail: (refresh: boolean, signal: AbortSignal) => Promise<T>,
  fallback: () => T,
  key = '',
) {
  const [result, setResult] = useState<{ data: T; current: () => boolean } | null>(null);
  const visible = useDisplayCheck(() => result == null || result.current());
  const [loading, setLoading] = useState(true);
  const pending = useRef<AbortController>();
  const load = (refresh = false) => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const { check, current, release } = watchRead(controller);
    if (controller.signal.aborted) return;
    setLoading(true);
    void fetchDetail(refresh, controller.signal).catch(fallback).then(value => {
      check();
      if (controller.signal.aborted || pending.current !== controller) return;
      setResult({ data: value, current });
      setLoading(false);
    }).finally(release);
  };
  useLifetime(() => {
    setResult(null);
    load();
    return () => pending.current?.abort();
  }, [key]);
  return { data: visible && result ? result.data : null, loading, load };
}
