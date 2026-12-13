import { readFileSync } from 'node:fs';
import { buildWorkbenchPlugin } from '../../../scripts/build-workbench-plugin.mjs';
import { scanBundle } from './scan-bundles.mjs';

await buildWorkbenchPlugin(import.meta.url, {
  scope: '.cry-ins-root',
  cssModule: '@insights/style',
  useAntd: true,
  serverExternals: ['@nocobase/actions', '@nocobase/acl', '@nocobase/utils'],
  variables: {
    accent: '--ins-accent', accentSoft: '--ins-accent-soft', surface: '--ins-surface',
    mutedSurface: '--ins-soft', text: '--ins-ink', mutedText: '--ins-muted', border: '--ins-border',
  },
});

for (const file of ['dist/client/index.js', 'dist/server/index.js']) {
  const findings = scanBundle(file, readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
  if (findings.length) throw new Error(JSON.stringify(findings));
}
