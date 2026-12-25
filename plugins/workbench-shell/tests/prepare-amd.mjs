import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Both AMD suites load the real client bundle. Prepare it once on a clean checkout.
export default function prepareAmd() {
  if (!existsSync(new URL('../dist/client/index.js', import.meta.url))) {
    execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/build.mjs', import.meta.url))], { stdio: 'inherit' });
  }
}
