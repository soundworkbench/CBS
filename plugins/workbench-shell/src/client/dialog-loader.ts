// The standalone web app and E2E harness import the shell sources directly.
// The NocoBase build substitutes the fingerprinted AMD loader for this module.
const dialogs = {
  admin: () => import('./AdminCenterDialog'),
  mcp: () => import('./McpAccessDialog'),
  feedback: () => import('./FeedbackDialog'),
};

export function loadPluginChunk<K extends keyof typeof dialogs>(id: K) {
  return dialogs[id]() as ReturnType<typeof dialogs[K]>;
}
