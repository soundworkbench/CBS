import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const extraArgs = process.argv.slice(2);

const candidates = [
  process.env.PLAYWRIGHT_DIR && {
    bin: path.join(process.env.PLAYWRIGHT_DIR, 'node_modules/.bin/playwright'),
    nodePath: path.join(process.env.PLAYWRIGHT_DIR, 'node_modules'),
  },
  {
    bin: path.join(root, 'node_modules/.bin/playwright'),
    nodePath: path.join(root, 'node_modules'),
  },
  process.env.RUNNER_TEMP && {
    bin: path.join(process.env.RUNNER_TEMP, 'pw/node_modules/.bin/playwright'),
    nodePath: path.join(process.env.RUNNER_TEMP, 'pw/node_modules'),
  },
].filter(Boolean);

const found = candidates.find((c) => existsSync(c.bin));
if (!found) {
  console.error(
    'Playwright CLI not found. Install @playwright/test@1.56.1 into a scratch dir and set PLAYWRIGHT_DIR, ' +
      'or run inside mcr.microsoft.com/playwright:v1.56.1-noble.',
  );
  process.exit(1);
}

const env = {
  ...process.env,
  NODE_PATH: found.nodePath + (process.env.NODE_PATH ? path.delimiter + process.env.NODE_PATH : ''),
};

try {
  execFileSync(found.bin, ['test', ...extraArgs], {
    cwd: root,
    env,
    stdio: 'inherit',
  });
} catch (error) {
  process.exit(error.status ?? 1);
}
