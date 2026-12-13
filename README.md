# Workbench Platform

Shared NocoBase 2.2.57 foundation for domain workbenches. Phase 1 provides a shared workspace shell, OpenID Connect sign-in, and native product identity and reconciliation.

## Build and install

With pnpm 10.28.2 and Node 22 run `pnpm install --frozen-lockfile --ignore-scripts`, `npm run check:guardrails` and `npm run check:all` with Node 22. Each plugin's `dist-tar/` contains its installable CJS and named AMD/UMD release. Enable the plugins in the NocoBase plugin manager. Open `/workbench` for the shared entry point or `/platform` for the ontology workbench. Existing ontology links and embedded `OntologyWorkbenchBlock` components remain supported. See the [shell](plugins/workbench-shell/README.md) and [OIDC](plugins/auth-oidc/README.md) configuration guides.

GitHub Actions runs guardrails, typechecks, unit tests, builds, `npm run check:reproducible` and `npm run check:hygiene` on pull requests and pushes to `main`. Reproducibility installs and rebuilds the selected plugins in two independent temporary checkouts and compares their SHA-256 digests and bytes with the Git-index archives. Hygiene scans source and archive contents for credentials, personal identifiers and private deployment references, and verifies the neutral organization contract. Use `TMPDIR=/var/tmp` and `VITEST_MAX_WORKERS=2` for the same local checks.

Use the existing host role `root` for administration. Create and assign `ontology_reader` for review visibility, `ontology_steward` for intake and assignment, `ontology_reviewer` for decisions assigned to that role, and `ontology_integration` for reconciliation and intake. Assign a conflict to the steward or reviewer role and have someone other than its submitter decide it. The API rechecks current membership on each call.

## Action API

Send authenticated POST requests to `/api/ontologyWorkbench:<action>`. Read actions include `session`, `listConflicts`, `listCrosswalk`, `listAudit`, `getRdEvidence` and `previewReconciliation`. Direct ontology collection REST routes are closed. The R&D bridge accepts an allowlisted table, stable key and value and projects only selected fields. Missing source tables return an empty list.

Write actions include `submitConflict`, `applyConflictAction`, `registerModel`, `reviseModel`, `registerCrosswalk` and `registerSkuLink`. First call `issueConfirmation` with `{ operation, payload }`, show the proposed change to the caller, and submit `{ payload, confirmation }` using the returned token after confirmation. The same payload is required on both calls. Tokens expire after five minutes. Conflicts use the current statement hash and lock version. A decision can be undone by its author while their assigned role remains active.

A product model has a stable entity UUID and successive system-time revisions. The initial row ID is the stable entity UUID. A SKU link's model ID and the crosswalk's entity ID reference that stable identity. Callers supply an explicit effective interval and retrieve identity through the crosswalk. Audit entries use a chained digest. Store signed audit checkpoints in a separately controlled system if external tamper evidence is needed.

## Deployment configuration

The neutral defaults and overlay config contract live in `org/default/organization.json`.

| Variable | Default |
| --- | --- |
| `SAP_LIVE_WRITE_ENABLED` | `false` (required for this plugin) |
| `ONTOLOGY_SPLINK_WORKER_URL` | `http://127.0.0.1:18790` |
| `ONTOLOGY_SPLINK_TIMEOUT_MS` | `60000` |
| `ONTOLOGY_ACTION_REQUIRE_CONFIRMATION` | `true` |
| `ONTOLOGY_READONLY_RD_SCHEMA` | `public` |
| `ONTOLOGY_AUDIT_ANCHOR_KEY` | Unset. The exported `anchorAudit(head)` hook requires a hex-encoded key of at least 32 bytes to sign a checkpoint for external storage. |

## Plugin discovery

Each directory under `plugins/` contains one workspace named `@soundworkbench/plugin-<directory>` with typecheck, build, test and pack:tgz scripts. Shared code belongs in `packages/workbench-kit/`. Each plugin ships its own archive.

CI compares the checked-out tree with the pull request base or the previous push tip. Changes confined to plugin directories select those plugins. Root, shared, workflow and unknown paths, including deleted plugin directories, select every plugin. Initial pushes and missing comparisons also run the full suite. Static archive and hygiene checks always cover the entire tree. Run locally without `CI_BASE_SHA` to check all plugins.

### Fast local checks

Keep the pnpm store on the same filesystem as each checkout for hard links.
After warming it, use `pnpm install --offline --frozen-lockfile --ignore-scripts`.
The hoisted layout lets existing NocoBase scripts resolve dependencies. Keep
`package-lock.json` synchronized for the independent npm CI builds and overlay
assembler. Both checkouts use npm pack with lifecycle scripts disabled.
After a dependency update regenerate the npm lock and run `pnpm import`.
Never edit installed dependencies in place.

Run `npm run check:guard` before a build and again after it to verify client
metadata. Source color literals belong in theme or token files. A same-line
`// guard-allow-color: reason` records a specific exception. Use
`npm run test:affected` for changed workspaces including untracked files.
Tests that load bundles build their selected packages first. Shared paths
and an empty or uncertain change set run the complete suite. Add browser
specs under `e2e/` to activate the four Playwright shards.

### Client module contract

Load the shell before registering consumers. The host supplies React,
React DOM and the NocoBase client. Opt in to antd and the router per plugin.
The shell exposes one named AMD alias per entry in
`packages/workbench-kit/runtime.mjs`. Each alias resolves to the same shell
export. The Lucide surface is curated in `src/shared-icons.ts` in the kit.
Import the kit through its package exports. The dependency-free title helper
also runs on the sign-in page before the shell starts.

For analytics, build only the required providers with
`node scripts/build-optional-runtime.mjs grid` or
`node scripts/build-optional-runtime.mjs charts`. Serve the resulting
`dist/runtime/<group>.js` once and map its AMD names using the loader's
bundle map before loading consumers. Optional providers are separate release
assets. Consumers must never bundle the libraries. Only the shell defines UI
aliases. The CJS test host must provide the equivalent named dependencies.
Builders reject unknown externals, duplicate libraries and oversized clients.
The uncompressed client limits are 384 KiB per consumer and 768 KiB for the
shell. Grid and charts have separate 2400 and 2200 KiB limits.

See [plugin packaging](docs/plugin-packaging.md) for opt-in client chunks,
read-only assets, archive limits and reproducibility checks.
