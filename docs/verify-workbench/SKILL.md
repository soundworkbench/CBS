---
name: verify-workbench
description: "Project-local verification skill for SoundWorkbench (web UI across Hub, Planning, Insights, and R&D workbenches plus shared shell). Use whenever an agent must prove layout geometry, unified sidebar navigation, TeamSwitcher transitions, cold-reload speed, cache hits, or role/account isolation in a real browser."
---

# Verify SoundWorkbench

This skill teaches a cold-start agent how to launch, diagnose, drive, capture proof from, and clean up SoundWorkbench across two complementary verification layers:

- **Layer 1 (Deterministic public E2E harness):** Zero-secret React 18 + real `WorkbenchShell` + scoped Tailwind v4 harness backed by Playwright (`e2e/`), identical locally and in 4-shard GitHub Actions CI.
- **Layer 2 (Isolated full-host NocoBase integration):** Disposable Postgres + NocoBase 2.2.57 container hosting all 7 built plugin tarballs (`$WORKBENCH_QA_OPS_DIR/run-all7-qa.sh`), driven by headed desktop Chrome (`real-browser-cli` and `$WORKBENCH_QA_OPS_DIR/e2e-layout-gate.mjs`).

## Launch

### Layer 1: Deterministic E2E harness (no Docker required)

Start the local harness on a dedicated port so parallel runs never collide:

```bash
export E2E_PORT=4179
node e2e/harness/server.mjs > /tmp/wb-e2e-${E2E_PORT}.log 2>&1 &
echo $! > /tmp/wb-e2e-${E2E_PORT}.pid
```

Ready condition: HTTP 200 JSON `{ "ok": true }` from `http://127.0.0.1:${E2E_PORT}/healthz`:

```bash
curl -sf "http://127.0.0.1:4179/healthz"
```

### Layer 2: Isolated 7-plugin full host (Docker + warm sanitized snapshot)

Requires `WORKBENCH_QA_OPS_DIR` pointing to the operator's reusable QA ops folder containing `run-all7-qa.sh`, `e2e-layout-gate.mjs`, and `sanitized-warm-db.sql.gz`:

```bash
"$WORKBENCH_QA_OPS_DIR/run-all7-qa.sh" \
  --tar-dir "<dir-containing-7-tgz-and-runtime>" \
  --out-dir "/tmp/wb-verify-evidence" \
  --port 13199 \
  --keep
```

Ready condition: `[ready] Isolated host UP on http://127.0.0.1:13199` in stdout and HTTP 200 from `http://127.0.0.1:13199/api/app:getInfo`. Never drive a production URL with destructive actions; always drive an isolated instance you launched.

## Doctor

Run this single read-only check before driving any journey or whenever behavior looks unexpected:

```bash
# 1. Confirm target server is up
curl -sf "http://127.0.0.1:4179/healthz"

# 2. Confirm headed desktop browser CLI is healthy (must report headed: true, never HeadlessChrome)
real-browser-cli doctor

# 3. Confirm repo guardrails and hygiene are clean
node scripts/guard-fast.mjs
node scripts/scan-hygiene.mjs
```

Expected Doctor output:
- Server responds HTTP 200 with fingerprinted `cssPath` and `jsPath`.
- `real-browser-cli doctor` returns `{"ok": true, "headed": true, ...}`.
- `guard-fast.mjs` exits `0` and `scan-hygiene.mjs` reports `findings=0`.

## Drive

### Option A: Automated 4-shard Playwright suite (Layer 1)

Run all 4 deterministic suites (layout/visual baselines, unified sidebar/TeamSwitcher, cold-reload/latency/cache/bundle budgets, role/account isolation):

```bash
npm run test:e2e
```

Run a single shard matching CI:

```bash
npm run test:e2e -- --shard=1/4
```

### Option B: Human-like interactive verification with `real-browser-cli` (Layer 1 or Layer 2)

`real-browser-cli` drives the host's headed desktop Chrome over CDP in an isolated incognito browser context (1440x900 @ 2x Retina, `Asia/Shanghai`). Prefer ARIA roles, accessible names, and stable semantic classes over fragile positional selectors:

```bash
# Start an isolated session
SESSION=$(real-browser-cli start --url "http://127.0.0.1:4179/hub" --evidence-dir "/tmp/wb-proof")

# Inspect ARIA tree and stable interactive refs (@e1, @e2, ...)
real-browser-cli snapshot --session "$SESSION" --out "/tmp/wb-proof/01-hub.aria.txt"

# Verify hard layout & speed invariants (>= 80% width, empty slot, zero bullets, 0px overflow)
real-browser-cli assert-layout --session "$SESSION" --min-width-ratio 0.80

# Open official TeamSwitcher and navigate to /plm
real-browser-cli click --session "$SESSION" --selector "button.sw-team-switcher"
real-browser-cli click --session "$SESSION" --selector '#sw-workbench-switcher a[href="/plm"]'
real-browser-cli assert-text --session "$SESSION" --contains "R&D Delivery Workspace"

# Capture 2x Retina visual proof
real-browser-cli shot --session "$SESSION" --out "/tmp/wb-proof/02-rd.png"

# Inspect load timing and warm-cache metrics
real-browser-cli perf --session "$SESSION" --out "/tmp/wb-proof/03-perf.json"

# Clean up browser session (preserves /tmp/wb-proof/*)
real-browser-cli close --session "$SESSION"
```

### Option C: Full-host layout, cold-reload, speed, and cache-hit check (Layer 2)

```bash
node "$WORKBENCH_QA_OPS_DIR/e2e-layout-gate.mjs" \
  --base-url "http://127.0.0.1:13199" \
  --out-dir "/tmp/wb-proof/layer2-admin" \
  --account "qa_admin_nobase" \
  --password "<sanitized-qa-password>" \
  --routes "/hub,/planning,/insights,/plm" \
  --cold-route "/plm" \
  --min-width-ratio "0.80" \
  --cold-samples "100,500,3000" \
  --max-warm-reload-ms "4000" \
  --max-switch-ms "1200" \
  --check-cache-hit
```

## Evidence

Store all run proof under a dedicated directory outside temporary server workspaces (for example `/tmp/wb-proof-<timestamp>/`). Proof must meet every standard below:

1. **Real user path:** Drive actual clicks, keyboard navigation, and browser reloads—never call internal React state setters to fake success.
2. **Action plus resulting state:** Capture both the interaction transcript (command + exit code + ARIA snapshot or JSON assertion output) and the resulting rendered screen (2x Retina PNG).
3. **Hard invariants recorded:** Every UI proof records `effectiveRatio >= 0.80`, `nonEmptySlots.length === 0`, `rdNavCount === 0`, `bulletViolations.length === 0`, `horizontalOverflowPx === 0`, zero blocking full-screen loader during warm reload or cross-workbench switch, and zero unauthorized domain leakage.
4. **Bundle budget proof:** Record uncompressed `dist/client/index.js` bytes for all 7 plugin tarballs (`<= 384 KiB` business plugins, `<= 768 KiB` legacy shell).
5. **No weakened journeys:** If a precondition or feature fails, record the failure and the attempted command; never skip or soften an assertion to force green.

## Cleanup

Tear down ONLY the processes, containers, and browser sessions started by this run. Never kill by generic process name (`pkill node` or `pkill chrome`), and **never delete the proof evidence directory**.

```bash
# Close real-browser-cli session (disposes incognito context + tab, keeps --evidence-dir intact)
real-browser-cli close --session "$SESSION"

# Stop Layer 1 harness by recorded PID
if [ -f "/tmp/wb-e2e-${E2E_PORT:-4179}.pid" ]; then
  kill "$(cat "/tmp/wb-e2e-${E2E_PORT:-4179}.pid")" 2>/dev/null || true
  rm -f "/tmp/wb-e2e-${E2E_PORT:-4179}.pid" "/tmp/wb-e2e-${E2E_PORT:-4179}.log"
fi

# Verify proof artifacts survived cleanup
ls -la /tmp/wb-proof/
```

For Layer 2 `--keep` runs, remove only the named containers/network printed by `run-all7-qa.sh` (`docker rm -f <APP_C> <PG_C> && docker network rm <NET>`). Without `--keep`, `run-all7-qa.sh` cleans up automatically on `EXIT` while preserving `--out-dir`.

## Helpers

- `scripts/run-e2e.mjs` — Local Playwright runner (`npm run test:e2e [-- --shard=1/4]`). Auto-discovers `@playwright/test` via `PLAYWRIGHT_DIR`, `node_modules`, or `RUNNER_TEMP/pw`.
- `e2e/harness/server.mjs` — Compiles the live `WorkbenchShell` + scoped Tailwind v4 tokens (`org/default/organization.json`) into immutable fingerprinted assets and serves all 4 business workbenches plus synthetic auth endpoints.
- `real-browser-cli` — Lightweight headed-Chrome CLI installed on the verification host (`start`, `doctor`, `open`, `snapshot`, `click`, `fill`, `press`, `wait`, `assert-text`, `assert-visible`, `assert-layout`, `perf`, `shot`, `eval`, `close`).
- `$WORKBENCH_QA_OPS_DIR/run-all7-qa.sh` — Disposable 7-plugin NocoBase 2.2.57 + Postgres 16 container orchestrator with sanitized warm DB snapshot.
- `$WORKBENCH_QA_OPS_DIR/e2e-layout-gate.mjs` — Headed 2x Retina CDP verifier covering steady full-width geometry, empty sidebar slot, zero bullets, cold-reload first-frame sampling, warm-reload speed, cross-workbench switch latency, and fingerprinted asset cache-hit ratio.

## Feature map

Read [`features/README.md`](./features/README.md) before driving individual workbench journeys.
