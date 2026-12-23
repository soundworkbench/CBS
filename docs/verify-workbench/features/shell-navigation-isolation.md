# Shared shell navigation and isolation

The shared inset shell provides the official `TeamSwitcher` dropdown, Settings theme switcher, role-based domain visibility, and 0-frame screen and draft clearing on account switches.

## Sub-features

- `shell-team-switcher` displays flat business workbenches with square icon boxes and a thin separator above the enabling `Platform` domain.
- `shell-theme-toggle` toggles between `Light` and `Dark` in the Settings sheet while keeping brand primary tokens (`--sw-accent` / `--primary`) applied.
- `shell-role-isolation` hides unauthorized domains for regular members and blocks direct route access with a forbidden screen.
- `shell-zero-frame-switch` evicts previous viewer text and drafts in 0 frames upon account switch or sign-out.

## How to get to it (user POV)

- Click the top-left workspace trigger (`button.sw-team-switcher`) to open `#sw-workbench-switcher`.
- Click the top-right gear icon (`button.sw-settings-trigger`) to open the Settings sheet and toggle `Light` / `Dark`.
- Click the top-right profile avatar (`button.sw-avatar`) to inspect profile identity or sign out.

## Driving it with real-browser-cli

Preconditions:

- Target instance is healthy at `http://127.0.0.1:4179`.
- `real-browser-cli doctor` reports `headed: true`.
- Evidence folder `/tmp/wb-proof/shell` exists.

- **Open TeamSwitcher.** Start on `/hub` and open the switcher. Run `SESSION=$(real-browser-cli start --url "http://127.0.0.1:4179/hub" --evidence-dir "/tmp/wb-proof/shell")` and `real-browser-cli click --session "$SESSION" --selector "button.sw-team-switcher"`. Menu `#sw-workbench-switcher` shows `Hub`, `Insights`, `Planning`, `R&D`, a separator, and `Platform`.
- **Switch workbench and measure latency.** Run `real-browser-cli click --session "$SESSION" --selector '#sw-workbench-switcher a[href="/plm"]'`. Shell transitions to `data-sw-domain="rd"` without full-page reload or blocking loader.
- **Toggle dark theme.** Run `real-browser-cli click --session "$SESSION" --selector "button.sw-settings-trigger"`, `real-browser-cli click --session "$SESSION" --role tab --name "Dark"`, and `real-browser-cli click --session "$SESSION" --role button --name "Close"`. Document switches to `data-theme="dark"` and `.dark` class.
- **Capture dark visual proof and close.** Run `real-browser-cli shot --session "$SESSION" --out "/tmp/wb-proof/shell/rd-dark.png"` and `real-browser-cli close --session "$SESSION"`.
- **Verify member domain isolation.** Run `MEM=$(real-browser-cli start --url "http://127.0.0.1:4179/planning?profile=member" --evidence-dir "/tmp/wb-proof/shell")`, `real-browser-cli assert-visible --session "$MEM" --selector '[data-testid="forbidden-screen"]'`, and `real-browser-cli close --session "$MEM"`. Forbidden screen is shown with zero planning content leaked.

## Gotchas

- Do not rely on `localStorage` alone for account-switch tests; verify rendered DOM text and draft input values on the very next animation frame after switch.
- When verifying dark theme screenshots, close the Settings drawer first so the full inset surface and sidebar tokens are visible.
