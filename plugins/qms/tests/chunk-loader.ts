const CHUNK_MAP: Record<string, () => Promise<unknown>> = {
  analytics: () => import('../src/client/pages/DashboardAnalyticsPanel'),
  blueprint: () => import('../src/client/pages/SystemBlueprintPage'),
  capa: () => import('../src/client/pages/CapaPage'),
  dashboard: () => import('../src/client/pages/DashboardPage'),
  inspections: () => import('../src/client/pages/InspectionsPage'),
  ncr: () => import('../src/client/pages/NcrPage'),
  proofs: () => import('../src/client/pages/DashboardProofsPanel'),
  rma: () => import('../src/client/pages/RmaPage'),
  scar: () => import('../src/client/pages/ScarPage'),
  'supplier-quality': () => import('../src/client/pages/SupplierQualityPage'),
  documents: () => import('../src/client/pages/DocumentsPage'),
  audits: () => import('../src/client/pages/AuditsPage'),
  training: () => import('../src/client/pages/TrainingPage'),
};

export async function loadPluginChunk(id: string): Promise<unknown> {
  const loader = CHUNK_MAP[id];
  if (!loader) throw new Error(`Unknown QMS test chunk: ${id}`);
  return loader();
}
