# Business Hub workbench

Business Hub is the default landing workbench (`/hub`) that surfaces executive scorecards, operational task queues, and weekly briefs inside the full-width shared inset shell.

## Sub-features

- `hub-landing` opens `/hub` with active domain indicator `hub` and full-width content (`>= 80%`).
- `hub-submenu` expands and collapses the `Operations` nested menu by clicking its full row without showing gray group headers.
- `hub-draft` preserves a viewer-scoped draft within the active session and clears it immediately on account switch.

## How to get to it (user POV)

- Open `/hub` directly in the browser address bar.
- Choose `Hub` inside the top-left `TeamSwitcher` dropdown (`button.sw-team-switcher`).
- Land on `/` or `/workbench`, which resolves to the user's default business workbench (`/hub`).

## Driving it with real-browser-cli

Preconditions:

- Target instance is healthy at `http://127.0.0.1:4179` (or Layer 2 `http://127.0.0.1:13199`).
- `real-browser-cli doctor` reports `headed: true`.
- Evidence folder `/tmp/wb-proof/hub` exists.

- **Open Hub.** Start an isolated session on `/hub`. Run `SESSION=$(real-browser-cli start --url "http://127.0.0.1:4179/hub" --evidence-dir "/tmp/wb-proof/hub")`. The shell mounts with `data-sw-domain="hub"` and displays `Business Hub Overview`.
- **Assert layout geometry.** Verify full-width content, empty `#sw-inset-sidebar-slot`, zero native list bullets, and 0px horizontal overflow. Run `real-browser-cli assert-layout --session "$SESSION" --min-width-ratio 0.80`. Command exits `0` with `"passed": true`.
- **Toggle nested menu.** Click the `Operations` row and follow `Action Queue`. Run `real-browser-cli click --session "$SESSION" --role button --name "Operations"` and `real-browser-cli click --session "$SESSION" --role link --name "Action Queue"`. URL updates to `/hub/operations/tasks` and `aria-current="page"` marks `Action Queue`.
- **Enter working draft.** Fill the viewer-scoped note field. Run `real-browser-cli fill --session "$SESSION" --selector '[data-testid="viewer-draft-input"]' --value "Q4 readiness check"`. The textarea holds `"Q4 readiness check"`.
- **Capture proof.** Save ARIA snapshot and 2x Retina screenshot. Run `real-browser-cli snapshot --session "$SESSION" --out "/tmp/wb-proof/hub/hub.aria.txt"` and `real-browser-cli shot --session "$SESSION" --out "/tmp/wb-proof/hub/hub.png"`. Both files exist and show the full-width Hub view.
- **Clean up session.** Close the isolated context. Run `real-browser-cli close --session "$SESSION"`. Browser tab closes while `/tmp/wb-proof/hub/*` remains intact.

## Gotchas

- Never assert against `#sw-inset-sidebar-slot` having menu links; the unified sidebar renders inside `.sw-sidebar-nav` and `#sw-inset-sidebar-slot` must stay empty.
- Draft state is bound to the viewer scope in memory, not persisted across hard page reloads.
