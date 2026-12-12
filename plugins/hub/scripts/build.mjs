import { buildWorkbenchPlugin } from '../../../scripts/build-workbench-plugin.mjs';

await buildWorkbenchPlugin(import.meta.url, {
  scope: '.sw-hub', cssModule: '@hub/style',
  variables: {
    accent: '--hub-accent', accentSoft: '--hub-accent-soft', surface: '--hub-surface',
    mutedSurface: '--hub-soft', text: '--hub-ink', mutedText: '--hub-muted', border: '--hub-border',
  },
});
