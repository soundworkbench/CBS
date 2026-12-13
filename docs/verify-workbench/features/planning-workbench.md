# Strategy Planning workbench

Strategy Planning (`/planning`) organizes annual roadmaps, program portfolios, milestones, and resource capacity under the unified multi-open collapsible sidebar.

## Sub-features

- `planning-multi-open` opens sibling collapsible parents (`Programs` and `Resources`) simultaneously without auto-closing each other.
- `planning-deep-link` auto-expands the matching parent menu on first paint when opening a nested child URL such as `/planning/resources/budget`.
- `planning-layout` maintains `>= 80%` main content width ratio, zero list bullets, and `0px` horizontal overflow.

## How to get to it (user POV)

- Open `/planning` or a nested route such as `/planning/resources/budget` directly.
- Choose `Planning` from the `TeamSwitcher` dropdown (`button.sw-team-switcher`).

## Driving it with real-browser-cli

Preconditions:

- Target instance is healthy and authenticated as a profile authorized for `/planning` (such as `admin`).
- `real-browser-cli doctor` reports `headed: true`.
- Evidence folder `/tmp/wb-proof/planning` exists.

- **Open Planning.** Start an isolated session on `/planning`. Run `SESSION=$(real-browser-cli start --url "http://127.0.0.1:4179/planning" --evidence-dir "/tmp/wb-proof/planning")`. Heading `Strategy Planning Workspace` is visible.
- **Verify zero group headings and multi-open.** Expand both `Programs` and `Resources`. Run `real-browser-cli click --session "$SESSION" --role button --name "Programs"` and `real-browser-cli click --session "$SESSION" --role button --name "Resources"`. Both `Portfolio Mix` and `Team Capacity` links are visible at the same time.
- **Verify deep-link auto-expansion.** Navigate directly to `/planning/resources/budget`. Run `real-browser-cli open --session "$SESSION" --url "http://127.0.0.1:4179/planning/resources/budget"`. `Resources` renders open on first paint and `Budget Plan` is active.
- **Assert layout geometry.** Run `real-browser-cli assert-layout --session "$SESSION" --min-width-ratio 0.80`. Command exits `0` with `effectiveRatio >= 0.80` and zero bullet violations.
- **Capture proof and close.** Run `real-browser-cli snapshot --session "$SESSION" --out "/tmp/wb-proof/planning/planning.aria.txt"`, `real-browser-cli shot --session "$SESSION" --out "/tmp/wb-proof/planning/planning.png"`, and `real-browser-cli close --session "$SESSION"`. Proof files survive cleanup.

## Gotchas

- Regular member profiles do not have access to `/planning`; driving `/planning` with `member` must return the forbidden state rather than planning data.
- Sidebar group metadata (`group`) is accepted in domain registrations for backward compatibility but must never render visible gray group titles.
