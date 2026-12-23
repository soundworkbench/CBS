const destinations = {
  vault: 'vault', branches: 'version_space', version_space: 'version_space',
  reviews: 'merge_review', merge_review: 'merge_review',
  baselines: 'history_baseline', history_baseline: 'history_baseline',
  packages: 'drawing_packages', drawing_packages: 'drawing_packages',
  release: 'history_baseline', cad: 'bridge', bridge: 'bridge',
  docs: 'doc_templates', doc_templates: 'doc_templates',
  diff: 'drawing_diff', drawing_diff: 'drawing_diff',
  security: 'vault', dlp_guard: 'vault',
} as const;

export type PlmVaultSubTab = (typeof destinations)[keyof typeof destinations];

export function vaultDestination(value?: string): PlmVaultSubTab | undefined {
  return value && Object.hasOwn(destinations, value)
    ? destinations[value as keyof typeof destinations] : undefined;
}
