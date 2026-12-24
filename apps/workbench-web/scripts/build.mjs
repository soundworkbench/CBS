import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const distDir = path.join(appRoot, 'dist');
const assetsDir = path.join(distDir, 'wb-assets');

await build({
  configFile: path.join(appRoot, 'vite.config.mjs'),
  logLevel: 'info',
});

const indexHtml = readFileSync(path.join(distDir, 'index.html'), 'utf8');
assert(indexHtml.includes('<script type="module"'), 'index.html must load ES module entry');
assert(indexHtml.includes('/wb-assets/'), 'index.html must reference /wb-assets/ to avoid NocoBase /assets/ collision');
assert(!/["']\/assets\//.test(indexHtml), 'index.html must not reference /assets/');
assert(!/requirejs|define\.amd|ant-spin/i.test(indexHtml), 'index.html must not include RequireJS or AntD');

const assetFiles = readdirSync(assetsDir).sort();
assert(assetFiles.length > 0, 'dist/wb-assets must not be empty');

const jsFiles = assetFiles.filter((file) => file.endsWith('.js'));
const cssFiles = assetFiles.filter((file) => file.endsWith('.css'));

assert(jsFiles.length >= 6, `Expected entry + 5 domain chunks in dist/wb-assets, got ${jsFiles.length}: ${jsFiles.join(', ')}`);
assert(cssFiles.length >= 1, 'Expected at least 1 hashed CSS bundle in dist/wb-assets');

const HASHED_ASSET_PATTERN = /^.+-[A-Za-z0-9_-]{8,}\.(?:js|css)$/;
for (const file of [...jsFiles, ...cssFiles]) {
  assert(HASHED_ASSET_PATTERN.test(file), `Asset filename lacks content hash: ${file}`);
}

for (const domainChunk of ['HubView', 'PlanningView', 'InsightsView', 'RdView', 'PlatformView', 'BlueprintView']) {
  assert(
    jsFiles.some((file) => file.startsWith(`${domainChunk}-`)),
    `Missing dedicated lazy chunk for ${domainChunk}. Found: ${jsFiles.join(', ')}`,
  );
}

const lucideChunks = jsFiles.filter((file) => file.startsWith('vendor-lucide-'));
assert.equal(
  lucideChunks.length,
  1,
  `Expected exactly 1 vendor-lucide chunk in dist/wb-assets, got ${lucideChunks.length}: ${jsFiles.join(', ')}`,
);

const entryChunks = jsFiles.filter((file) => file.startsWith('index-'));
assert.equal(
  entryChunks.length,
  1,
  `Expected exactly 1 index entry chunk in dist/wb-assets, got ${entryChunks.length}: ${jsFiles.join(', ')}`,
);

const ENTRY_FORBIDDEN_PATTERNS = [
  { name: 'zod (ZodParsedType)', pattern: /\bZodParsedType\b/ },
  { name: 'zod (ZodIssueCode)', pattern: /\bZodIssueCode\b/ },
  { name: 'zod (invalid_intersection_types)', pattern: /\binvalid_intersection_types\b/ },
  { name: 'zod (unrecognized_keys)', pattern: /\bunrecognized_keys\b/ },
  { name: 'zod (addIssueToContext)', pattern: /\baddIssueToContext\b/ },
  { name: 'duplicate shell CSS (.sw-shell-root[data-theme="dark"])', pattern: /\.sw-shell-root\[data-theme="dark"\]/ },
  { name: 'duplicate shell CSS (.sw-inset-sidebar{)', pattern: /\.sw-inset-sidebar\{/ },
];

const entryChunkContent = readFileSync(path.join(assetsDir, entryChunks[0]), 'utf8');
for (const { name, pattern } of ENTRY_FORBIDDEN_PATTERNS) {
  assert(!pattern.test(entryChunkContent), `Forbidden regression "${name}" found in entry chunk ${entryChunks[0]}`);
}

const entryCssChunks = cssFiles.filter((file) => file.startsWith('index-'));
assert.equal(
  entryCssChunks.length,
  1,
  `Expected exactly 1 index CSS bundle in dist/wb-assets, got ${entryCssChunks.length}: ${cssFiles.join(', ')}`,
);
const entryCssContent = readFileSync(path.join(assetsDir, entryCssChunks[0]), 'utf8');
for (const expectedPattern of [
  /\.sw-shell-root\[data-theme=["']?dark["']?\]/,
  /\.sw-shell-root\[data-theme=["']?light["']?\]/,
  /\.sw-bootstrap/,
  /max-width:\s*959px/,
  /max-width:\s*760px/,
]) {
  assert(
    expectedPattern.test(entryCssContent),
    `Expected shell style pattern ${expectedPattern} missing from ${entryCssChunks[0]}`,
  );
}

const FORBIDDEN_PATTERNS = [
  { name: 'requirejs', pattern: /\brequirejs\b/i },
  { name: 'define.amd', pattern: /\bdefine\.amd\b/ },
  { name: 'ant-spin', pattern: /\bant-spin\b/ },
  { name: '@ant-design', pattern: /@ant-design\// },
];

const summary = [];
for (const file of [...jsFiles, ...cssFiles]) {
  const fullPath = path.join(assetsDir, file);
  const content = readFileSync(fullPath, 'utf8');
  for (const { name, pattern } of FORBIDDEN_PATTERNS) {
    assert(!pattern.test(content), `Forbidden runtime artifact "${name}" found in ${file}`);
  }
  summary.push({
    file,
    bytes: statSync(fullPath).size,
  });
}

console.log('\n[workbench-web] Build & artifact assertions PASSED:');
for (const item of summary) {
  console.log(`  - ${item.file.padEnd(42)} ${(item.bytes / 1024).toFixed(1).padStart(7)} KiB`);
}
