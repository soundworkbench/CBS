import type { ShellBootstrap } from './registration';
import { createWorkbenchRegistry, type WorkbenchRegistry } from './registry';

/** Display freshness only. Never use these client-side checks for authorization. */
export interface WorkbenchIdentityV1 {
  /** Returns null until the mounted shell and host agree. A false result is terminal. */
  readonly capture: () => (() => boolean) | null;
  /** Observes invalidation and renewed readiness. No identity data is passed. */
  readonly subscribe: (listener: () => void) => () => void;
}

type Immutable<T> = { readonly [K in keyof T]: Immutable<T[K]> };

/** Presentation only. permissions lists the routes granted by bootstrap. */
export interface WorkbenchViewer {
  readonly viewerKey: string;
  readonly roles: readonly string[];
  readonly permissions: readonly string[];
  readonly bootstrap: Immutable<ShellBootstrap>;
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
}

export interface WorkbenchViewerV1 {
  readonly getSnapshot: () => WorkbenchViewer | null;
  readonly subscribe: WorkbenchIdentityV1['subscribe'];
}

type BrowserRegistry = WorkbenchRegistry & {
  readonly identityV1?: WorkbenchIdentityV1;
  readonly viewerV1?: WorkbenchViewerV1;
};

declare global {
  interface Window {
    __SW_WORKBENCH_SHELL__?: BrowserRegistry;
  }
}

export const workbenchRegistry: BrowserRegistry = typeof window === 'undefined'
  ? createWorkbenchRegistry()
  : (window.__SW_WORKBENCH_SHELL__ ??= createWorkbenchRegistry());
