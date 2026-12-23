import { useEffect, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type { RdShellRegistry, RdViewer } from '../../shared/shell-domain';
import { confirmedViewer } from '../viewer';

export interface PreResearchAccessState {
  loading: boolean;
  allowed: boolean;
}

const denied = { loading: false, allowed: false };
const checking = { loading: true, allowed: false };

async function probe(client?: APIClientLike | null) {
  try {
    const res = client?.request
      ? await client.request({ url: 'plmWorkbench:preResearchAccess', method: 'get' })
      : await fetch('/api/plmWorkbench:preResearchAccess', { credentials: 'same-origin' })
        .then(response => response.ok ? response.json() : null);
    return (res?.data?.data ?? res?.data ?? res)?.allowed === true;
  } catch {
    return false;
  }
}

type Listener = (state: PreResearchAccessState) => void;
type Source = RdShellRegistry['viewerV1'];
const bindings = new WeakMap<APIClientLike, (listener: Listener) => () => void>();

export function observePreResearchAccess(client: APIClientLike | null, source: Source, publish: Listener) {
  let revision = 0;
  let state = denied;
  let current: RdViewer | null | undefined;
  const listeners = new Set<Listener>([publish]);
  function update(next: PreResearchAccessState) {
    state = next;
    for (const listener of listeners) listener(next);
  }
  function reset() {
    ++revision;
    current = undefined;
    update(denied);
  }
  function refresh() {
    const viewer = source?.getSnapshot();
    if (source && !confirmedViewer(viewer ?? null)) return reset();
    current = viewer;
    const ticket = ++revision;
    update(checking);
    void probe(client).then(allowed => {
      if (ticket !== revision || viewer !== source?.getSnapshot() || viewer && !viewer.isCurrent()) return;
      update({ loading: false, allowed });
    });
  }
  let unsubscribe = source?.subscribe(refresh);
  window.addEventListener('auth:signOut', reset);
  window.addEventListener('auth:signIn', refresh);
  refresh();
  if (client) bindings.set(client, listener => {
    // The provider clears subscriptions when the user leaves the shell for login.
    unsubscribe?.();
    unsubscribe = source?.subscribe(refresh);
    if (!current || current !== source?.getSnapshot()) refresh();
    listeners.add(listener);
    listener(state);
    return () => { listeners.delete(listener); };
  });
  return () => {
    ++revision;
    if (client) bindings.delete(client);
    unsubscribe?.();
    window.removeEventListener('auth:signOut', reset);
    window.removeEventListener('auth:signIn', refresh);
  };
}

export function usePreResearchAccess(apiClient: APIClientLike | null): PreResearchAccessState {
  const [state, setState] = useState(checking);
  useEffect(() => {
    const subscribe = apiClient && bindings.get(apiClient);
    if (subscribe) return subscribe(setState);
    const shell = (window as Window & { __SW_WORKBENCH_SHELL__?: RdShellRegistry }).__SW_WORKBENCH_SHELL__;
    return observePreResearchAccess(apiClient, shell?.viewerV1, setState);
  }, [apiClient]);
  return state;
}
