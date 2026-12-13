import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN_ROOT = fileURLToPath(new URL('..', import.meta.url));
const PACK_ENTRIES = ['package.json', 'LICENSE', 'README.md', 'client.js', 'server.js', 'dist'];

function normalizeModes(dir) {
  chmodSync(dir, 0o700);
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      normalizeModes(full);
    } else if (entry.isFile()) {
      chmodSync(full, 0o600);
    }
  }
}

export function packDeterministic(destination, { json = false, offline = false } = {}) {
  const targetDir = path.resolve(PLUGIN_ROOT, destination);
  mkdirSync(targetDir, { recursive: true });
  const stage = mkdtempSync(path.join(tmpdir(), 'rd-pack-stage-'));
  try {
    for (const rel of PACK_ENTRIES) {
      const src = path.join(PLUGIN_ROOT, rel);
      if (!existsSync(src)) throw new Error('Missing package entry: ' + rel);
      const dst = path.join(stage, rel);
      const st = statSync(src);
      cpSync(src, dst, { recursive: st.isDirectory(), dereference: false });
    }
    normalizeModes(stage);
    const args = ['pack', '--ignore-scripts'];
    if (json) args.push('--json');
    if (offline) args.push('--offline');
    args.push('--pack-destination', targetDir);
    return execFileSync('npm', args, {
      cwd: stage,
      encoding: 'utf8',
      stdio: json ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    });
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  packDeterministic('dist-tar');
}
