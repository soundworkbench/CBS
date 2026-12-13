import { lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const POLICY_PATH = new URL('./bundle-rules.json', import.meta.url);
const RULES = JSON.parse(readFileSync(POLICY_PATH, 'utf8')).rules;
const OMIT_DIRECTORIES = new Set(['.git', '.npm-cache', 'node_modules', 'coverage']);
const CREDENTIAL_NAMES = /^(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.git-credentials|credentials(?:\..*)?|id_[a-z0-9_]+|.+\.(?:pem|p12|pfx|key))$/i;
const BINARY = /\.(?:tgz|gz|zip|png|jpe?g|gif|webp|pdf|woff2?|wasm)$/i;

export function scanText(file, content, profile = 'public') {
  const findings = [];
  const lines = [file, ...content.split(/\r?\n/)];
  for (const { id, profile: scope, pattern, flags = '', allow } of RULES) {
    if (scope && scope !== profile) continue;
    const matcher = new RegExp(pattern, flags + 'g');
    const exception = allow && new RegExp(allow, flags);
    for (const [line, value] of lines.entries()) {
      if ([...value.matchAll(matcher)].some((match) => !exception || !exception.test(match[0]))) {
        findings.push({ file, line, rule: id });
      }
    }
  }
  return findings;
}

export function scanBundle(file, content, profile = 'private') {
  const findings = scanText(file, content, profile);
  const scoped = file.endsWith('/server/index.js')
    ? content.replace(/\b(?:const|let|var) DENIED_SYNC_SECTIONS = (?:\/\* @__PURE__ \*\/ )?new Set\(\["people"\]\);/, '')
    : content;
  for (const [line, value] of scoped.split(/\r?\n/).entries()) {
    if (/(?:["'`]people["'`]|\bins_[a-z0-9_]*people[a-z0-9_]*\b|\/people(?:[/?#"'`\s]|$))/i.test(value)) {
      findings.push({ file, line: line + 1, rule: 'prohibited-sync-section' });
    }
  }
  return findings;
}

export function scanTree(root, profile = 'public') {
  const findings = [];
  function visit(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const name = entry.name;
      if (OMIT_DIRECTORIES.has(name)) continue;
      const absolute = join(directory, name);
      const file = relative(root, absolute);
      if (CREDENTIAL_NAMES.test(name)) {
        if (profile === 'public') findings.push({ file, line: 0, rule: 'credential-file' });
        continue;
      }
      if (entry.isSymbolicLink()) {
        findings.push({ file, line: 0, rule: 'symbolic-link' });
      } else if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile()) {
        if (BINARY.test(name)) {
          if (profile === 'public') findings.push({ file, line: 0, rule: 'binary-review-required' });
          continue;
        }
        const bytes = readFileSync(absolute);
        if (bytes.includes(0)) {
          findings.push({ file, line: 0, rule: 'binary-review-required' });
          continue;
        }
        const content = bytes.toString('utf8');
        const pluginBundle = /(?:^|\/)dist\/(?:client|server)\/index\.js$/.test(file);
        findings.push(...(pluginBundle ? scanBundle(file, content, profile) : scanText(file, content, profile)));
      }
    }
  }
  if (!lstatSync(root).isDirectory()) throw new Error('Scan target must be a directory');
  visit(root);
  return findings;
}

function main(argv) {
  const args = [...argv];
  const root = resolve(args.shift() ?? '.');
  let reportFile;
  if (args[0] === '--report') {
    args.shift();
    if (!args[0]) throw new Error('Expected a report path');
    reportFile = resolve(args.shift());
  }
  if (args.length) throw new Error('Usage: node scripts/scan-bundles.mjs [directory] [--report path]');
  if (reportFile) {
    const destination = relative(process.cwd(), reportFile);
    if (!destination || isAbsolute(destination) || destination.split(/[\\/]/)[0] === '..') {
      throw new Error('Report destination must be inside the current workspace');
    }
  }
  const findings = scanTree(root);
  const report = JSON.stringify({ ok: findings.length === 0, findings }, null, 2) + '\n';
  if (reportFile) writeFileSync(reportFile, report);
  console.log(report.trimEnd());
  if (findings.length) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
