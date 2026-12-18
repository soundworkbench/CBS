import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rdRoot = fileURLToPath(new URL('..', import.meta.url));
const clientRoot = path.join(rdRoot, 'src/client');
const selectCssPath = path.join(clientRoot, 'styles/select.css');
const FORMAT_SIZE_ALLOWLIST = new Set([
  'src/client/ui/formatFileSize.ts',
]);

// Matches raw byte string concatenation like `+ ' B'`, `+ " B"`, or `${...} B`
const RAW_BYTE_CONCAT_RE = /(?:\+\s*['"]\s*B['"]|\$\{[^}]*(?:size|bytes|Size|Bytes)[^}]*\}\s*B(?:\b|`))/g;
// Matches <th scope="row"> inside tbody / JSX
const TBODY_TH_ROW_RE = /<th\b[^>]*\bscope\s*=\s*["']row["']/g;

function walkFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (entry.isFile() && /\.(?:tsx?|css)$/.test(entry.name) && !/\.(?:test|spec)\./.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
}

export function checkRdTableGeometry(baseDir = rdRoot) {
  const violations = [];
  const srcClient = path.join(baseDir, 'src/client');
  const files = walkFiles(srcClient);

  for (const absPath of files) {
    const rel = path.relative(baseDir, absPath).split(path.sep).join('/');
    const text = readFileSync(absPath, 'utf8');
    const cleaned = stripComments(text);

    if (!FORMAT_SIZE_ALLOWLIST.has(rel) && /\.tsx?$/.test(rel)) {
      const rawBytes = cleaned.match(RAW_BYTE_CONCAT_RE);
      if (rawBytes?.length) {
        violations.push(`${rel}: rd-table-geometry/raw-bytes — found raw byte concatenation (${rawBytes.length}); use shared formatFileSize(bytes) from src/client/ui/formatFileSize.ts`);
      }
    }

    if (/\.tsx$/.test(rel)) {
      const thRow = cleaned.match(TBODY_TH_ROW_RE);
      if (thRow?.length) {
        violations.push(`${rel}: rd-table-geometry/tbody-th-row — found ${thRow.length} <th scope="row"> element(s); use <td> in table bodies`);
      }
    }
  }

  // Verify global CSS geometry guardrails in select.css
  const css = readFileSync(path.join(baseDir, 'src/client/styles/select.css'), 'utf8');
  if (!/\.sw-rd-root\s+table\s+th\s*\{[^}]*white-space\s*:\s*nowrap/.test(css)) {
    violations.push('src/client/styles/select.css: rd-table-geometry/th-nowrap — missing global .sw-rd-root table th { white-space: nowrap; } rule');
  }
  if (!/\.sw-rd-root\s+td\s+\[data-slot="button"\]\[data-variant="link"\]\s*\{[^}]*justify-content\s*:\s*flex-start[^}]*text-align\s*:\s*start[^}]*padding-inline\s*:\s*0/s.test(css)) {
    violations.push('src/client/styles/select.css: rd-table-geometry/cell-link-align — missing global left-aligned td link button rule');
  }
  if (!/\.sw-rd-root\s+td\s+span\.sw-status-pill\[data-tone="quiet"\]:not\(\.rd-review\)\s*\{[^}]*padding-inline\s*:\s*0/.test(css)) {
    violations.push('src/client/styles/select.css: rd-table-geometry/quiet-pill-align — missing quiet StatusPill padding-inline: 0 rule');
  }

  return violations;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const violations = checkRdTableGeometry(rdRoot);
  if (violations.length) {
    console.error(`RD UI Geometry Gate failed (${violations.length} violation(s)):`);
    for (const v of violations) console.error('  - ' + v);
    process.exit(1);
  }
  console.log('RD UI Geometry Gate passed (0 violations)');
}
