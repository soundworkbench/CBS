// Standalone and test environments import the lazy chunk directly.
// The NocoBase build substitutes __workbenchLoadPluginChunk for this module.
const chunks = {
  'weekly-meeting': () => import('../components/WeeklyMeetingBoard.js'),
};

export function loadPluginChunk<K extends keyof typeof chunks>(id: K) {
  return chunks[id]() as ReturnType<typeof chunks[K]>;
}
