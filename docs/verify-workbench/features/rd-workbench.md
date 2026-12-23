# R&D workbench

R&D Workspace (`/plm`) hosts IPD delivery projects, gate reviews, PLM specs, and BOM baselines, and serves as the primary cold-reload stability and warm-cache performance canary.

## Sub-features

- `rd-root-auto-expand` opens `/plm` with `IPD Delivery` expanded and `Active Projects` active on first paint.
- `rd-cold-reload` survives a hard cache-bypassing reload (`Page.reload ignoreCache: true`) from first frame to steady state with zero `.rd-nav-list`, zero `#sw-inset-sidebar-slot` hijack, zero list bullets, and zero full-screen loading overlay.
- `rd-warm-cache` serves fingerprinted JS/CSS bundles from browser cache on warm reload with zero HTTP 304 revalidation bursts.

## How to get to it (user POV)

- Open `/plm` or `/plm/plm/specs` directly in the browser.
- Choose `R&D` from `TeamSwitcher` (`button.sw-team-switcher`).
- Trigger a browser reload (`Ctrl+R` / `Cmd+R` or hard reload) while on `/plm`.

## Driving it with real-browser-cli

Preconditions:

- Target instance is healthy at `http://127.0.0.1:4179` (or Layer 2 `http://127.0.0.1:13199`).
- `real-browser-cli doctor` reports `headed: true`.
- Evidence folder `/tmp/wb-proof/rd` exists.

- **Open R&D.** Run `SESSION=$(real-browser-cli start --url "http://127.0.0.1:4179/plm" --evidence-dir "/tmp/wb-proof/rd")`. `R&D Delivery Workspace` is visible and `IPD Delivery` is open.
- **Verify PLM deep link.** Run `real-browser-cli open --session "$SESSION" --url "http://127.0.0.1:4179/plm/plm/specs"`. `PLM Library` auto-expands and `Technical Specs` carries `aria-current="page"`.
- **Assert steady layout.** Run `real-browser-cli assert-layout --session "$SESSION" --min-width-ratio 0.80`. Command exits `0` with `rdNavCount: 0`, `nonEmptySlots: []`, `bulletViolations: []`, and `effectiveRatio >= 0.80`.
- **Verify warm reload speed and cache hit.** Run `real-browser-cli perf --session "$SESSION" --reload warm --out "/tmp/wb-proof/rd/perf.json"`. Output records `warmReloadMs`, `blockingLoaderSeen: 0`, and zero HTTP 304 revalidations for fingerprinted assets.
- **Capture proof and close.** Run `real-browser-cli snapshot --session "$SESSION" --out "/tmp/wb-proof/rd/rd.aria.txt"`, `real-browser-cli shot --session "$SESSION" --out "/tmp/wb-proof/rd/rd.png"`, and `real-browser-cli close --session "$SESSION"`. Artifacts survive cleanup.

## Gotchas

- Never use a soft SPA navigation to claim cold-reload coverage; cold-reload verification must execute an actual document reload (`Page.reload ignoreCache: true`) and sample early frames (`100ms`, `500ms`, `3000ms` on Layer 2).
- On Layer 2, confirm `dist/client/index.js` inside the committed `rd` tarball stays under the 384 KiB entry budget.
