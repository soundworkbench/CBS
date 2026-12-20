import { createWorkbenchRegistry, type WorkbenchRegistry } from './registry';

const key = Symbol.for('soundworkbench.shell.registries');
const runtime = globalThis as typeof globalThis & { [key]?: WeakMap<object, WorkbenchRegistry> };

export function serverWorkbenchRegistry(app: { resourceManager: object }): WorkbenchRegistry {
  const registries = runtime[key] ??= new WeakMap();
  // NocoBase wraps the application in a separate proxy for each plugin.
  const keyForApp = app.resourceManager;
  let registry = registries.get(keyForApp);
  if (!registry) {
    registry = createWorkbenchRegistry();
    registries.set(keyForApp, registry);
  }
  return registry;
}

export * from './mcp-registry';
