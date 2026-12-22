import type { ViewerScope } from '@soundworkbench/workbench-kit';

export { workbenchRegistry } from '../../../../workbench-shell/src/shared/browser-registry';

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
