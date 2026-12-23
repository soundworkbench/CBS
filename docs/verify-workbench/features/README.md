# SoundWorkbench verification map

This directory is the maintained source for verifying user-facing behavior across all four SoundWorkbench domains and the shared inset shell. Read this index before driving the application, then follow the matching feature recipe.

## Baseline preconditions

- Start either Layer 1 (`node e2e/harness/server.mjs` at `http://127.0.0.1:4179`) or Layer 2 (`$WORKBENCH_QA_OPS_DIR/run-all7-qa.sh --port 13199 --keep`).
- Choose a fresh evidence directory per run (for example `/tmp/wb-proof-$RUN_ID`) so concurrent runs never overwrite artifacts.
- Confirm `real-browser-cli doctor` reports `headed: true` against the desktop Chromium CDP endpoint.
- Use only synthetic or sanitized QA profiles (`admin` / `member` on Layer 1; `qa_admin_nobase` / `qa_legacy_local` / `qa_regular_member` on Layer 2).
- Never drive a shared live production session or mutate unisolated data.

## Driving conventions

- Begin each recipe from a clean isolated browser context (`real-browser-cli start ...`).
- Prefer accessible roles, ARIA labels, `data-sw-domain`, and semantic shell handles (`button.sw-team-switcher`, `#sw-workbench-switcher`, `button.sw-settings-trigger`) over fragile DOM indices.
- Treat every command as literal and keep quoted arguments unchanged.
- Record layout invariants (`assert-layout`) and performance metrics (`perf`) alongside screenshots.
- Always run `real-browser-cli close --session "$SESSION"` on teardown and verify evidence files remain intact.

## Proof and skip reporting

- Capture both the triggering user action and the resulting visible state, not only a final screen.
- UI proof includes an ARIA snapshot (`snapshot`), structured layout/perf JSON (`assert-layout`, `perf`), and a 2x Retina viewport screenshot (`shot`).
- Report any unreachable route with the exact attempted command and unmet precondition.
- Never claim an untested entry point passed through a different route.

## Feature entry contract

Each feature file begins with an H1 title and a one-paragraph summary of user-visible behavior, followed by four H2 sections in exact order:

1. `Sub-features` — short IDs with one-line behavior descriptions.
2. `How to get to it (user POV)` — every user entry point.
3. `Driving it with real-browser-cli` — starts with `Preconditions:` and pairs each action with an exact command and observable result.
4. `Gotchas` — traps that can invalidate or confuse a verification run.

## Features

- [Business Hub workbench](./hub-workbench.md) covers `/hub` overview, scorecards, collapsible operations menu, full-width layout, and viewer-scoped drafts.
- [Strategy Planning workbench](./planning-workbench.md) covers `/planning` roadmap, multi-open sibling collapsible menus, deep-link auto-expansion, and budget views.
- [Market Insights workbench](./insights-workbench.md) covers `/insights` daily briefings, intelligence submenu navigation, alert indicators, and full-width layout.
- [R&D workbench](./rd-workbench.md) covers `/plm` IPD/PLM collapsible menus, cold-reload first-frame stability, zero legacy sidebar hijack, and warm-cache reload speed.
- [Shared shell navigation and isolation](./shell-navigation-isolation.md) covers official TeamSwitcher, light/dark theme switching, role hiding, and 0-frame account-switch clearing.
