import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkUiDriftFile, checkUiDriftRepo, uiDriftBaseline } from './check-ui-drift.mjs';

test('checkUiDriftRepo passes cleanly on the current repository baseline', () => {
  assert.deepEqual(checkUiDriftRepo(), []);
  assert.deepEqual(uiDriftBaseline.bareSelect, {});
  assert.deepEqual(uiDriftBaseline.cardLeftAccent, {});
  assert.equal(uiDriftBaseline.rawHttpJargon, undefined);
  assert.equal(uiDriftBaseline.nestedDrawer, undefined);
  assert.equal(uiDriftBaseline.pageTabsBudget, undefined);
  for (const [key, ceiling] of [['noAntdImport', 2], ['noEmoji', 18]]) {
    const limits = uiDriftBaseline[key] ?? {};
    assert.ok(Object.values(limits).reduce((sum, n) => sum + n, 0) <= ceiling, key);
    for (const [file, limit] of Object.entries(limits)) {
      assert.ok(Number.isInteger(limit) && limit > 0);
      const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
      const tighter = { ...uiDriftBaseline, [key]: { [file]: limit - 1 } };
      assert.equal(checkUiDriftFile(file, source, tighter).length, 1, 'remove stale allowance for ' + file);
    }
  }
  for (const key of ['browserDialog', 'fixedWideLayout']) {
    const limits = Object.values(uiDriftBaseline[key] ?? {});
    assert.ok(limits.every(n => Number.isInteger(n) && n > 0));
    assert.ok(limits.reduce((sum, n) => sum + n, 0) <= 3, key);
  }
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
  const legacyView = 'plugins/plm/src/client/components/ProjectsView.tsx';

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
  const file = 'plugins/plm/src/client/drawing-diff/DrawingOverlayCanvas.tsx';
  const oneDashed = 'const s = { border: "2px dashed var(--foreground)" };';
  const twoDashed = 'const s = { border: "2px dashed var(--foreground)", borderTop: "1px dashed var(--border)" };';

  assert.deepEqual(checkUiDriftFile(file, oneDashed), []);
  assert.equal(checkUiDriftFile(file, twoDashed)[0]?.rule, 'ui-drift/dashed-border');
});

const panel = 'plugins/hub/src/client/Panel.tsx';
const stylesheet = 'plugins/hub/src/client/panel.css';

test('browser dialogs fail, local callbacks and kit dialogs pass', () => {
  for (const name of ['confirm', 'alert', 'prompt']) {
    for (const prefix of ['', 'window.', 'window?.']) {
      const hits = checkUiDriftFile(panel, `${prefix}${name}("Continue?")`);
      assert.equal(hits[0]?.rule, 'ui-drift/browser-dialog');
      assert.match(hits[0].message, /ConfirmDangerDialog/);
    }
  }
  assert.deepEqual(checkUiDriftFile(panel, `
    // window.confirm("Continue?")
    const note = "alert()";
    function Panel({ confirm }) {
      return <ConfirmDangerDialog onConfirm={() => confirm()} />;
    }
    modal.confirm();
  `), []);
  assert.equal(checkUiDriftFile(panel, 'function run(prompt) { prompt() } prompt()')[0]?.rule, 'ui-drift/browser-dialog');
});

test('HTTP status jargon fails in text, properties and templates but status checks and friendly feedback pass', () => {
  for (const source of [
    'const msg = "403 Forbidden";',
    'const x = <p>500 Internal Server Error</p>;',
    'const x = <Notice title="HTTP 403" />;',
    'const msg = `HTTP 500: ${reason}`;',
    'const msg = "502 Bad Gateway";',
  ]) {
    assert.equal(checkUiDriftFile(panel, source)[0]?.rule, 'ui-drift/raw-http-jargon');
  }
  assert.deepEqual(checkUiDriftFile(panel, `
    /* HTTP 500 */
    console.warn("403 Forbidden");
    if (status === 403) return <p>You need permission to view this page.</p>;
  `), []);
});

test('fixed widths start at 1000px in CSS, inline styles and Tailwind, excluding queries and caps', () => {
  for (const [file, source] of [
    [stylesheet, '.box { width: 1000px; }'],
    [stylesheet, '@media (min-width: 1300px) { .box { min-width: 1100px } }'],
    [panel, 'const css = `.box { min-width: 1020px; }`;'],
    [panel, 'const x = <div style={{ minWidth: 1000 }} />;'],
    [panel, 'const x = <div style={{ width: "1200px" }} />;'],
    [panel, 'const x = <div className="md:w-[1024px]" />;'],
    [panel, 'const x = <div className="min-w-[2000px]" />;'],
  ]) {
    assert.equal(checkUiDriftFile(file, source)[0]?.rule, 'ui-drift/fixed-wide-layout', source);
  }
  assert.deepEqual(checkUiDriftFile(stylesheet, `
    /* width: 1234px; */
    @media (min-width: 1200px) { .box { width: 999px; max-width: 1500px; } }
  `), []);
  assert.deepEqual(checkUiDriftFile(panel, `
    // const old = { width: 1200 };
    const x = <div style={{ width: "100%", minWidth: 999, maxWidth: 1440 }} className="max-w-[1200px] w-[999px]" />;
  `), []);
});

test('drawer nesting follows JSX descendants through fragments and expressions, excluding siblings and comments', () => {
  const nested = 'const x = <DetailDrawer><>{open && <section><DetailDrawer /></section>}</></DetailDrawer>;';
  assert.equal(checkUiDriftFile(panel, nested)[0]?.rule, 'ui-drift/nested-drawer');
  assert.deepEqual(checkUiDriftFile(panel, `
    const x = <><DetailDrawer>{/* <DetailDrawer /> */}</DetailDrawer><DetailDrawer /></>;
    const demo = "<DetailDrawer><DetailDrawer /></DetailDrawer>";
  `), []);
});

test('each new rule enforces the exact per-file limit and defaults to zero elsewhere', () => {
  for (const [key, rule, source] of [
    ['browserDialog', 'browser-dialog', 'window.alert("Oops");'],
    ['rawHttpJargon', 'raw-http-jargon', 'show("HTTP 500");'],
    ['fixedWideLayout', 'fixed-wide-layout', 'render(<div style={{ width: 1280 }} />);'],
    ['nestedDrawer', 'nested-drawer', 'render(<DetailDrawer><DetailDrawer /></DetailDrawer>);'],
    ['noAntdImport', 'no-antd-import', 'require("antd");'],
    ['noEmoji', 'no-emoji', 'render(<span>🚀</span>);'],
    ['pageTabsBudget', 'page-tabs-budget', 'render(<PageTabs items={[{label: "项目详细信息"}]} />);'],
  ]) {
    const baseline = { [key]: { [panel]: 1 } };
    assert.deepEqual(checkUiDriftFile(panel, source, baseline), []);
    assert.equal(checkUiDriftFile(panel, source.repeat(2), baseline)[0]?.rule, 'ui-drift/' + rule);
    assert.equal(checkUiDriftFile('plugins/hub/src/client/Other.tsx', source, baseline)[0]?.rule, 'ui-drift/' + rule);
  }
});

test('business clients reject direct Ant Design dependencies, excluding comments and documentation', () => {
  for (const source of [
    'import { Button } from "antd";',
    'import "@ant-design/icons";',
    'import Form = require("antd");',
    'const icons = require("@ant-design/icons");',
    'await import("antd/es/button");',
  ]) {
    assert.equal(checkUiDriftFile(panel, source)[0]?.rule, 'ui-drift/no-antd-import', source);
  }
  assert.equal(checkUiDriftFile(stylesheet, '@import "antd/dist/reset.css";')[0]?.rule, 'ui-drift/no-antd-import');
  assert.deepEqual(checkUiDriftFile(panel, `
    // import Button from "antd";
    /* require("@ant-design/icons") */
    const example = 'require("antd")';
    import "antd-mobile";
  `), []);
});

test('pictographs in JSX, TS strings, templates and CSS count while comments do not', () => {
  for (const [file, source] of [
    [panel, '<span>完成 🎉</span>'],
    [panel, '<Icon title="↗" />'],
    ['plugins/hub/src/client/text.ts', 'const label = "https://example.invalid/🚀";'],
    [panel, 'const label = `${name} 👍`;'],
    [stylesheet, '.ok::after { content: "✅"; }'],
  ]) {
    assert.equal(checkUiDriftFile(file, source)[0]?.rule, 'ui-drift/no-emoji', source);
  }
  assert.deepEqual(checkUiDriftFile(panel, '// 🎉\nconst x = <p>{/* ↗ */}完成</p>;'), []);
  assert.deepEqual(checkUiDriftFile(stylesheet, '/* 🎉 @import "antd"; */'), []);
});

test('only static top-level page tabs consume the four-item and five-Han-character budgets', () => {
  const triggers = '<TabsTrigger>概览与排期</TabsTrigger>';
  for (const source of [
    '<PageTabs items={[{}, {}, {}, {}, {}]} />',
    '<WorkbenchPageTabs items={[{ label: "项目详细信息" }] as const} />',
    `<TabsList>${triggers.repeat(5)}</TabsList>`,
    '<TabsList><TabsTrigger>项目详细信息</TabsTrigger></TabsList>',
    '<TabsList><TabsTrigger>{"项目详细信息"}</TabsTrigger></TabsList>',
  ]) {
    assert.equal(checkUiDriftFile(panel, source)[0]?.rule, 'ui-drift/page-tabs-budget', source);
  }
  for (const source of [
    '<PageTabs items={[{ label: "概览与排期", children: [{label: "项目详细信息"}] }, {}, {}, {}, ...more]} />',
    '<PageTabs items={dynamicTabs} />',
    `<TabsList>${triggers.repeat(4)}{/* ${triggers} */}{tabs.map(t => <TabsTrigger>{t.label}</TabsTrigger>)}</TabsList>`,
    '<TabsList><TabsTrigger>Settings</TabsTrigger></TabsList>',
    '/* <PageTabs items={[{}, {}, {}, {}, {}]} /> */',
  ]) assert.deepEqual(checkUiDriftFile(panel, source), [], source);
});

test('business-only rules exclude shell, tests and non-client sources', () => {
  for (const file of [
    'plugins/workbench-shell/src/client/Panel.tsx', 'plugins/hub/src/server/Panel.tsx',
    'plugins/hub/src/client/__tests__/Panel.tsx', 'plugins/hub/src/client/Panel.spec.tsx',
    'plugins/hub/src/client/Panel.test.tsx', 'plugins/hub/src/client/tests/Panel.tsx',
  ]) {
    assert.deepEqual(checkUiDriftFile(file, 'import "antd"; const x = <PageTabs items={[{label:"项目详细信息🎉"}]} />;'), []);
  }
});
