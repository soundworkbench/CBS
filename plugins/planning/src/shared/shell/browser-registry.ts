import { createWorkbenchRegistry, type WorkbenchRegistry } from './registry';

import type { ViewerScope } from '@soundworkbench/workbench-kit';

export interface PlanningViewer extends ViewerScope {
  readonly permissions: readonly string[];
  readonly bootstrap: {
    readonly viewerKey?: string;
    readonly domains: readonly {
      readonly id: string;
      readonly basePath: string;
      readonly settings?: readonly { readonly path: string }[];
    }[];
  };
}

interface BrowserRegistry extends WorkbenchRegistry {
  readonly viewerV1?: {
    getSnapshot(): PlanningViewer | null;
    subscribe(listener: () => void): () => void;
  };
}

declare global {
  interface Window {
    __SW_WORKBENCH_SHELL__?: BrowserRegistry;
  }
}

export const workbenchRegistry: BrowserRegistry = typeof window === 'undefined'
  ? createWorkbenchRegistry()
  : (window.__SW_WORKBENCH_SHELL__ ??= { ...createWorkbenchRegistry(), supportsPrefetch: true });
