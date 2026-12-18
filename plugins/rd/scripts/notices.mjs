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
    const notices = readdirSync(dir).filter(f => /^(?:licen[cs]e(?:-MIT)?|notice|copyrightnotice)(?:[.].*)?$/i.test(f)).sort();
    if (!notices.length && name === 'isarray') {
      const license = readFileSync(join(dir, 'README.md'), 'utf8').split('## License\n')[1];
      if (!license?.includes('Permission is hereby granted')) throw new Error('Missing MIT license for ' + name);
      lines.push('', '## ' + name + ' ' + pkg.version, entry.resolved, entry.integrity, pkg.license, license);
      continue;
    }
    if (!notices.length) throw new Error('Missing license for ' + name);
    lines.push('', '## ' + name + ' ' + pkg.version, entry.resolved, entry.integrity, pkg.license);
    for (const f of notices) {
      let body = readFileSync(join(dir, f), 'utf8');
      if (name === 'jszip') body = body.split('GPL version 3')[0]; // Use the MIT option.
      if (name.startsWith('lodash.')) body = body.replace(/https?:\/\//g, '');
      lines.push(f, body);
    }
  }
  // Retain copyright holders and license terms, omit personal contact addresses.
  const notices = lines.join('\n').replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[contact omitted]');
  writeFileSync(destination, notices + '\n');
}
