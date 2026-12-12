import { buildWorkbenchPlugin } from '../../../scripts/build-workbench-plugin.mjs';

await buildWorkbenchPlugin(import.meta.url, {
  scope: '.cry-ont-root',
  cssModule: '@ontology/style',
  useAntd: true, useRouter: true,
  serverExternals: ['@nocobase/actions', '@nocobase/acl', '@nocobase/utils'],
  variables: {
    accent: '--ont-accent', accentSoft: '--ont-accent-soft', surface: '--ont-surface',
    mutedSurface: '--ont-soft', text: '--ont-ink', mutedText: '--ont-muted', border: '--ont-border',
  },
});
