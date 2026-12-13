import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

export function includeNotices(root, packages, destination) {
  const lock = JSON.parse(readFileSync(join(root, '../../package-lock.json'))).packages;
  const lines = [
    '# Bundled dependencies and provenance',
    'Trial build only. Redistribution remains blocked pending independent source and license approval.',
    'The grid samples are original MIT-licensed boxes. Reproduce with node scripts/fixtures.mjs --write.',
    'Native CAD libraries are excluded. The host supplies approved CAD assets separately.',
  ];
  for (const folder of [...packages].sort()) {
    const dir = join(root, folder);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json')));
    const name = pkg.name;
    const entry = lock[relative(join(root, '../..'), dir)];
    if (!entry?.integrity || pkg.version !== entry.version || !entry.resolved.startsWith('https://registry.npmjs.org/'))
      throw new Error('Missing dependency provenance for ' + name);
    const notices = readdirSync(dir).filter(f => /^(?:licen[cs]e|notice|copyrightnotice)(?:[.].*)?$/i.test(f)).sort();
    if (!notices.length) throw new Error('Missing license for ' + name);
    lines.push('', '## ' + name + ' ' + pkg.version, entry.resolved, entry.integrity, pkg.license);
    for (const f of notices) lines.push(f, readFileSync(join(dir, f), 'utf8'));
  }
  writeFileSync(destination, lines.join('\n') + '\n');
}
