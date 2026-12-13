import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

process.umask(0o022);
const root = new URL('../', import.meta.url);
mkdirSync(new URL('dist-tar/', root), { recursive: true });
execFileSync('npm', ['pack', '--ignore-scripts', '--pack-destination', 'dist-tar'], { cwd: root, stdio: 'inherit' });
