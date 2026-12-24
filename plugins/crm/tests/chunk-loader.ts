const CHUNK_MAP: Record<string, () => Promise<unknown>> = {
  deals: () => import('../src/client/DealsPage'),
};

export async function loadPluginChunk(id: string): Promise<unknown> {
  const loader = CHUNK_MAP[id];
  if (!loader) throw new Error(`Unknown CRM test chunk: ${id}`);
  return loader();
}
