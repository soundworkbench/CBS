import { readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

export function includeNotices(root, packages, destination) {
  const repoRoot = join(root, '../..');
  const realRepoRoot = realpathSync(repoRoot);
  const lock = JSON.parse(readFileSync(join(repoRoot, 'package-lock.json'))).packages;
  const toRel = (base, target) => relative(base, target).split(sep).join('/');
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
    const matchesLock = v =>
      Boolean(v?.integrity) &&
      pkg.version === v.version &&
      typeof v.resolved === 'string' &&
      v.resolved.startsWith('https://registry.npmjs.org/');
    let entry = lock[toRel(repoRoot, dir)];
    if (!matchesLock(entry)) {
      try {
        const realDir = realpathSync(dir);
        const byReal = lock[toRel(realRepoRoot, realDir)] ?? lock[toRel(repoRoot, realDir)];
        if (matchesLock(byReal)) entry = byReal;
      } catch {
        // Fall through to package-lock scan when realpath is unavailable.
      }
    }
    if (!matchesLock(entry)) {
      const found = Object.entries(lock).find(
        ([k, v]) =>
          (k === 'node_modules/' + name || k.endsWith('/node_modules/' + name)) &&
          matchesLock(v),
      );
      entry = found?.[1];
    }
    if (!matchesLock(entry))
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
