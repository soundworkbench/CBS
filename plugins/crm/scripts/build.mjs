import { buildWorkbenchPlugin } from '../../../scripts/build-workbench-plugin.mjs';

await buildWorkbenchPlugin(import.meta.url, {
  scope: '.sw-crm-root',
  cssModule: '@crm/style',
  useAntd: false,
  serverExternals: ['@nocobase/*', 'pg', 'pg-native', 'node:*'],
  variables: {
    accent: '--sw-accent',
    accentSoft: '--sw-accent-soft',
    surface: '--sw-surface',
    mutedSurface: '--sw-muted-surface',
    text: '--sw-text',
    mutedText: '--sw-muted-text',
    border: '--sw-border',
  },
});
