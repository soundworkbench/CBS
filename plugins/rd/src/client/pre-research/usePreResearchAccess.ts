import { useEffect, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';

export interface PreResearchAccessState {
  loading: boolean;
  allowed: boolean;
}

export function usePreResearchAccess(
  apiClient: APIClientLike | null | undefined,
  enabled = true,
): PreResearchAccessState {
  const [state, setState] = useState<PreResearchAccessState>({
    loading: enabled,
    allowed: false,
  });

  useEffect(() => {
    if (!enabled) {
      setState({ loading: false, allowed: false });
      return;
    }
    let cancelled = false;
    setState((prev) => (prev.loading ? prev : { loading: true, allowed: false }));

    const check = async () => {
      try {
        let payload: unknown;
        if (apiClient && typeof apiClient.request === 'function') {
          const res = await apiClient.request({
            url: 'rdWorkbench:preResearchAccess',
            method: 'get',
          });
          payload = res?.data?.data ?? res?.data ?? res;
        } else if (typeof fetch === 'function') {
          const resp = await fetch('/api/rdWorkbench:preResearchAccess', {
            credentials: 'same-origin',
          });
          if (resp.ok) {
            const json = await resp.json();
            payload = json?.data?.data ?? json?.data ?? json;
          }
        }
        if (cancelled) return;
        const allowed = Boolean(
          payload && typeof payload === 'object' && (payload as { allowed?: unknown }).allowed === true,
        );
        setState({ loading: false, allowed });
      } catch {
        if (!cancelled) {
          setState({ loading: false, allowed: false });
        }
      }
    };

    void check();
    return () => {
      cancelled = true;
    };
  }, [apiClient, enabled]);

  return state;
}
