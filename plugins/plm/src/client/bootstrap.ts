import { Plugin } from '@nocobase/client';
import { loadPluginChunk } from '@soundworkbench/workbench-kit/chunk-loader';
import { deferPanel } from './deferPanel';

type Application = typeof import('./index') & { install(loader: typeof loadPluginChunk): void };

// Only the entry receives the shared loader. The application passes it to
// deferred panels without installing a global or changing the host runtime.
async function application() {
  const app = await loadPluginChunk<Application>('application');
  app.install(loadPluginChunk);
  return app;
}

export class PluginRdWorkbenchClient extends Plugin {
  async afterAdd() {}
  async beforeLoad() {}
  async load() {
    const app = await application();
    return app.PluginRdWorkbenchClient.prototype.load.call(this);
  }
}

export const RdWorkbenchApp = deferPanel(async () => (await application()).RdWorkbenchApp);
export const RdWorkbenchBlock = deferPanel(async () => (await application()).RdWorkbenchBlock.preload());
export const RdRoadmapBlock = deferPanel(async () => (await application()).RdRoadmapBlock.preload());
export const RdFlowBlock = deferPanel(async () => (await application()).RdFlowBlock.preload());
export const RdPlmBlock = deferPanel(async () => (await application()).RdPlmBlock.preload());
export const RdPlanningBlock = deferPanel(async () => (await application()).RdPlanningBlock.preload());

export default PluginRdWorkbenchClient;
