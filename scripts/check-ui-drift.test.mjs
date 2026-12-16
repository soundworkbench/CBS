import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkUiDriftFile, checkUiDriftRepo, uiDriftBaseline } from './check-ui-drift.mjs';

test('checkUiDriftRepo passes cleanly on the current repository baseline', () => {
  assert.deepEqual(checkUiDriftRepo(), []);
  assert.deepEqual(uiDriftBaseline.bareSelect, {});
  assert.deepEqual(uiDriftBaseline.cardLeftAccent, {});
});

test('bare <select> in client views fails immediately while Radix/Kit <Select> passes', () => {
  const viewFile = 'plugins/hub/src/client/NewFilterBar.tsx';
  const bad = 'export const Bar = () => <select aria-label="status"><option value="a">A</option></select>;';
  const good = 'import { Select } from "@soundworkbench/workbench-kit"; export const Bar = () => <Select label="status" options={[]} onValueChange={() => {}} />;';

  const hits = checkUiDriftFile(viewFile, bad);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].rule, 'ui-drift/bare-select');
  assert.match(hits[0].message, /WorkbenchFacetFilterBar/);
  assert.deepEqual(checkUiDriftFile(viewFile, good), []);
});

test('dashed borders fail in CSS, inline JSX styles, and Tailwind classes while solid borders pass', () => {
  const cssFile = 'plugins/hub/src/client/styles.css';
  const tsxFile = 'plugins/insights/src/client/NewPanel.tsx';

  assert.equal(checkUiDriftFile(cssFile, '.box { border: 1px dashed var(--border); }')[0]?.rule, 'ui-drift/dashed-border');
  assert.equal(checkUiDriftFile(cssFile, '.box { border-style: dashed; }')[0]?.rule, 'ui-drift/dashed-border');
  assert.equal(checkUiDriftFile(tsxFile, 'const x = <div style={{ border: "1px dashed var(--border)" }} />;')[0]?.rule, 'ui-drift/dashed-border');
  assert.equal(checkUiDriftFile(tsxFile, 'const x = <div className="border border-dashed rounded-md" />;')[0]?.rule, 'ui-drift/dashed-border');

  assert.deepEqual(checkUiDriftFile(cssFile, '.box { border: 1px solid var(--border); }'), []);
  assert.deepEqual(checkUiDriftFile(tsxFile, '/* border: 1px dashed var(--border) */\nconst x = <div style={{ border: "1px solid var(--border)" }} />;'), []);
});

test('thick left-border card accents (3px/4px+) and status-pill leading dots fail while clean cards and pure-text pills pass', () => {
  const cssFile = 'plugins/planning/src/client/styles.css';
  const tsxFile = 'plugins/planning/src/client/NewCard.tsx';

  assert.equal(checkUiDriftFile(cssFile, '.card { border-left: 4px solid var(--primary); }')[0]?.rule, 'ui-drift/card-left-accent');
  assert.equal(checkUiDriftFile(tsxFile, 'const c = <div style={{ borderLeft: "3px solid var(--primary)" }} />;')[0]?.rule, 'ui-drift/card-left-accent');
  assert.equal(checkUiDriftFile(tsxFile, 'const c = <div className="border-l-4 border-primary" />;')[0]?.rule, 'ui-drift/card-left-accent');
  assert.deepEqual(checkUiDriftFile(cssFile, '.card { border: 1px solid var(--border); border-left: 2px solid var(--border); }'), []);

  assert.equal(checkUiDriftFile(tsxFile, 'const s = <span className="sw-status-dot" />;')[0]?.rule, 'ui-drift/status-pill-dot');
  assert.equal(checkUiDriftFile(tsxFile, 'const s = <span data-status-dot="true" />;')[0]?.rule, 'ui-drift/status-pill-dot');
  assert.equal(checkUiDriftFile(tsxFile, 'const s = <StatusPill tone="ok" dot>Ready</StatusPill>;')[0]?.rule, 'ui-drift/status-pill-dot');
  assert.deepEqual(checkUiDriftFile(tsxFile, 'const s = <StatusPill tone="ok">Ready</StatusPill>;'), []);
});

test('new route views must wrap content in <WorkbenchPage> while baselined legacy views pass', () => {
  const newView = 'plugins/hub/src/client/NewFeatureView.tsx';
  const legacyView = 'plugins/rd/src/client/components/ProjectsView.tsx';

  const missingHits = checkUiDriftFile(newView, 'export function NewFeatureView() { return <div className="raw">Hello</div>; }');
  assert.equal(missingHits.length, 1);
  assert.equal(missingHits[0].rule, 'ui-drift/missing-workbench-page');

  assert.deepEqual(
    checkUiDriftFile(newView, 'import { WorkbenchPage } from "@soundworkbench/workbench-kit"; export function NewFeatureView() { return <WorkbenchPage>Hello</WorkbenchPage>; }'),
    [],
  );

  // Baselined legacy view is permitted until migrated
  assert.deepEqual(
    checkUiDriftFile(legacyView, 'export function ProjectsView() { return <div className="legacy">Hello</div>; }'),
    [],
  );
});

test('ratchet allowlists allow equal/fewer occurrences and block any increase', () => {
  const file = 'plugins/rd/src/client/drawing-diff/DrawingOverlayCanvas.tsx';
  const oneDashed = 'const s = { border: "2px dashed var(--foreground)" };';
  const twoDashed = 'const s = { border: "2px dashed var(--foreground)", borderTop: "1px dashed var(--border)" };';

  assert.deepEqual(checkUiDriftFile(file, oneDashed), []);
  assert.equal(checkUiDriftFile(file, twoDashed)[0]?.rule, 'ui-drift/dashed-border');
});
