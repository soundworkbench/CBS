import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it('scans local dist bundles and flags forbidden sync code and a synthetic credential', () => {
  const root = mkdtempSync(join(tmpdir(), 'insights-bundle-scan-'));
  const scanner = new URL('../scripts/scan-bundles.mjs', import.meta.url).href;
  const harness = `
    import { scanTree } from ${JSON.stringify(scanner)};
    console.log(JSON.stringify(scanTree(process.argv[1], 'private')));
  `;
  try {
    const client = join(root, 'dist/client');
    const server = join(root, 'dist/server');
    mkdirSync(client, { recursive: true });
    mkdirSync(server, { recursive: true });
    writeFileSync(join(client, 'index.js'), `require("/api/" + "people");`);
    const fakeCredential = ['fixture', 'sensitive', 'pattern'].join('-');
    const denyDeclaration = 'const DENIED_SYNC_SECTIONS = new Set(["people"]);';
    const assignment = ['const ', 'token', ' = ', JSON.stringify(fakeCredential), ';'].join('');
    writeFileSync(join(server, 'index.js'), [denyDeclaration, assignment].join('\n'));
    const scan = () => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', harness, root], { encoding: 'utf8' }));
    expect(scan()).toEqual(expect.arrayContaining([
      expect.objectContaining({ file: 'dist/client/index.js', rule: 'prohibited-sync-section' }),
      expect.objectContaining({ file: 'dist/server/index.js', rule: 'credential-assignment' }),
    ]));
    writeFileSync(join(client, 'index.js'), 'module.exports = {};');
    writeFileSync(join(server, 'index.js'), denyDeclaration);
    expect(scan()).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
