# Market Insights workbench

Market Insights (`/insights`) presents daily intelligence briefings, market signals, and public tender monitors inside the shared inset shell with alert dots and zero visual clutter.

## Sub-features

- `insights-briefings` opens `/insights` at full width with zero horizontal overflow.
- `insights-intel-nav` expands `Intelligence` to access `Market Signals` and `Public Tenders` (with alert indicator).
- `insights-switch-speed` switches from `/insights` to `/plm` or `/hub` via `TeamSwitcher` with zero loading screen and zero blank frames.

## How to get to it (user POV)

- Open `/insights` or `/insights/intel/tenders` directly in the browser.
- Choose `Insights` from the top-left `TeamSwitcher` dropdown.

## Driving it with real-browser-cli

Preconditions:

- Target instance is healthy and authenticated as a profile authorized for `/insights`.
- `real-browser-cli doctor` reports `headed: true`.
- Evidence folder `/tmp/wb-proof/insights` exists.

- **Open Insights.** Run `SESSION=$(real-browser-cli start --url "http://127.0.0.1:4179/insights" --evidence-dir "/tmp/wb-proof/insights")`. Shell displays `Market Insights Briefing`.
- **Expand nested menu and follow Tenders.** Run `real-browser-cli click --session "$SESSION" --role button --name "Intelligence"` and `real-browser-cli click --session "$SESSION" --role link --name "Public Tenders"`. URL updates to `/insights/intel/tenders` with the active child highlighted.
- **Assert layout geometry.** Run `real-browser-cli assert-layout --session "$SESSION" --min-width-ratio 0.80`. Command exits `0` with `slotCount >= 1`, `nonEmptySlots: []`, `bulletViolations: []`, and `horizontalOverflowPx: 0`.
- **Capture proof and close.** Run `real-browser-cli snapshot --session "$SESSION" --out "/tmp/wb-proof/insights/insights.aria.txt"`, `real-browser-cli shot --session "$SESSION" --out "/tmp/wb-proof/insights/insights.png"`, and `real-browser-cli close --session "$SESSION"`. Proof files remain in `/tmp/wb-proof/insights`.

## Gotchas

- Regular member profiles must not see `Insights` in `TeamSwitcher` and must receive a forbidden screen on direct navigation to `/insights`.
- In Layer 2 isolated runs, external sync jobs are disabled (`INSIGHTS_SYNC_ENABLED=false`) so verification runs remain deterministic and offline-safe.
