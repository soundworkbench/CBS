import { createContext, useContext, useSyncExternalStore } from 'react';
import type { RdShellRegistry, RdViewer } from '../shared/shell-domain';

export const ViewerContext = createContext<RdViewer | undefined>(undefined);
export const useViewer = () => useContext(ViewerContext);

const empty = () => undefined;
const noop = () => empty;

// Undefined means legacy host. A null snapshot means the shell has retired
// the previous login and hasn't verified its replacement yet.
export function useShellViewer() {
  const registry = typeof window !== 'undefined'
    ? (window as Window & { __SW_WORKBENCH_SHELL__?: RdShellRegistry }).__SW_WORKBENCH_SHELL__
    : undefined;
  const source = registry?.viewerV1;
  return useSyncExternalStore(source?.subscribe ?? noop, source?.getSnapshot ?? empty, empty);
}

export function confirmedViewer(viewer: RdViewer | null, hostId?: string): viewer is RdViewer {
  return !!viewer && !!viewer.viewerKey.trim() && !viewer.signal.aborted && viewer.isCurrent()
    && (!hostId || viewer.viewerKey === hostId) && viewer.bootstrap.viewerKey === viewer.viewerKey
    && viewer.bootstrap.domains.some(domain => domain.id === 'rd');
}

export function resolveShellRdBasePath(viewer?: RdViewer | null): string | undefined {
  const fromViewer = viewer?.bootstrap?.domains?.find((domain) => domain.id === 'rd')?.basePath;
  if (typeof fromViewer === 'string' && fromViewer.trim()) {
    return fromViewer.trim().replace(/\/+$/, '') || '/';
  }
  if (viewer === null) return undefined;
  const registry = typeof window !== 'undefined'
    ? (window as Window & { __SW_WORKBENCH_SHELL__?: RdShellRegistry }).__SW_WORKBENCH_SHELL__
    : undefined;
  const fromRegistry = registry?.getSnapshot?.().find((domain) => domain.id === 'rd')?.basePath;
  if (typeof fromRegistry === 'string' && fromRegistry.trim()) {
    return fromRegistry.trim().replace(/\/+$/, '') || '/';
  }
  return undefined;
}
