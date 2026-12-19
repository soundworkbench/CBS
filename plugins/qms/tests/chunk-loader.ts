const CHUNK_MAP: Record<string, () => Promise<unknown>> = {
  blueprint: () => import('../src/client/pages/SystemBlueprintPage'),
  capa: () => import('../src/client/pages/CapaPage'),
  dashboard: () => import('../src/client/pages/DashboardPage'),
  ncr: () => import('../src/client/pages/NcrPage'),
  scar: () => import('../src/client/pages/ScarPage'),
  training: () => import('../src/client/pages/TrainingPage'),
};

export async function loadPluginChunk(id: string): Promise<unknown> {
  const loader = CHUNK_MAP[id];
  if (!loader) throw new Error(`Unknown QMS test chunk: ${id}`);
  return loader();
}
