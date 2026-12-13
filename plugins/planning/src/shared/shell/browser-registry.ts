import { createWorkbenchRegistry, type WorkbenchRegistry } from './registry';

declare global {
  interface Window {
    __SW_WORKBENCH_SHELL__?: WorkbenchRegistry;
  }
}

export const workbenchRegistry = typeof window === 'undefined'
  ? createWorkbenchRegistry()
  : (window.__SW_WORKBENCH_SHELL__ ??= createWorkbenchRegistry());
