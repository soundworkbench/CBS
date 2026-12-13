import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileScopedStyles, extractTailwindCandidates } from './build-workbench-plugin.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

test('extractTailwindCandidates preserves bracketed commas and balanced CSS variable parens', () => {
  const source = `
    export function HubCard({ active }: { active: boolean }) {
      return (
        <section className="grid gap-4 lg:grid-cols-[1fr_auto_1fr_minmax(260px,0.88fr)]">
          <button
            className={cn(
              "bg-(--hub-solid)",
              "text-(--color-x)",
              "border-(--foo)",
              active && "hover:bg-(--hub-solid)/90",
              "data-[active=true]:bg-(--hub-solid)",
              "[&>svg]:size-4",
            )}
          />
        </section>
      );
    }
  `;
  const candidates = extractTailwindCandidates(source);

  assert(candidates.has('lg:grid-cols-[1fr_auto_1fr_minmax(260px,0.88fr)]'));
  assert(candidates.has('bg-(--hub-solid)'));
  assert(candidates.has('text-(--color-x)'));
  assert(candidates.has('border-(--foo)'));
  assert(candidates.has('hover:bg-(--hub-solid)/90'));
  assert(candidates.has('data-[active=true]:bg-(--hub-solid)'));
  assert(candidates.has('[&>svg]:size-4'));
  assert(!candidates.has('bg-(--hub-solid'));
  assert(!candidates.has('lg:grid-cols-[1fr_auto_1fr_minmax(260px'));
});

test('extractTailwindCandidates handles nested brackets/parens and strips unmatched outer delimiters', () => {
  const source = [
    '(bg-(--hub-solid))',
    '((hover:bg-(--hub-solid)/90))',
    'border-(--foo)),text-(--bar);',
    'lg:grid-cols-[1fr_auto_1fr_minmax(260px,0.88fr)])',
    'bg-[color-mix(in_srgb,var(--hub-solid)_90%,transparent)]',
    'w-[calc(100%-(var(--gap)*2))]',
    'foo=bar',
    'https://example.org/bg-(--hub-solid)',
  ].join(' ');
  const candidates = extractTailwindCandidates(source);

  assert(candidates.has('bg-(--hub-solid)'));
  assert(candidates.has('hover:bg-(--hub-solid)/90'));
  assert(candidates.has('border-(--foo)'));
  assert(candidates.has('text-(--bar)'));
  assert(candidates.has('lg:grid-cols-[1fr_auto_1fr_minmax(260px,0.88fr)]'));
  assert(candidates.has('bg-[color-mix(in_srgb,var(--hub-solid)_90%,transparent)]'));
  assert(candidates.has('w-[calc(100%-(var(--gap)*2))]'));
  assert(!candidates.has('foo=bar'));
  assert(!candidates.has('https://example.org/bg-(--hub-solid)'));
});

test('compileScopedStyles emits real Tailwind CSS rules for bg-(--hub-solid) and bracketed minmax grid', async () => {
  const scratchDir = mkdtempSync(path.join(tmpdir(), 'sw-tw-candidates-'));
  try {
    writeFileSync(
      path.join(scratchDir, 'Sample.tsx'),
      `
        export function Sample() {
          return (
            <div className="grid lg:grid-cols-[1fr_auto_1fr_minmax(260px,0.88fr)]">
              <button className="bg-(--hub-solid) hover:bg-(--hub-solid)/90 text-white" />
            </div>
          );
        }
      `,
      'utf8',
    );
    const css = await compileScopedStyles({
      raw: '@import "tailwindcss/utilities.css" source(none);',
      base: repoRoot,
      scope: '.sw-hub',
      sourceDirs: [scratchDir],
    });

    assert.match(css, /background-color:\s*var\(--hub-solid\)/, 'Expected CSS rule with var(--hub-solid)');
    assert.match(css, /hover\\:bg-\\\(--hub-solid\\\)\\\/90:hover/, 'Expected hover:bg-(--hub-solid)/90 rule in output CSS');
    assert.match(
      css,
      /grid-template-columns:\s*1fr auto 1fr minmax\(260px,\s*0?\.88fr\)/,
      'Expected CSS rule with grid-template-columns containing minmax(260px, 0.88fr)',
    );
    assert.match(css, /bg-\\\(--hub-solid\\\)/, 'Expected escaped bg-(--hub-solid) selector in output CSS');
  } finally {
    rmSync(scratchDir, { recursive: true, force: true });
  }
});
