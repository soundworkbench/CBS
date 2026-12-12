# Workbench Platform

Shared NocoBase 2.2.57 foundation for domain workbenches. Phase 1 provides a shared workspace shell, OpenID Connect sign-in, and native product identity and reconciliation.

## Build and install

Run `npm ci`, `npm run check:guardrails` and `npm run check:all` with Node 22. Each plugin's `dist-tar/` contains its installable CJS and named AMD/UMD release. Enable the plugins in the NocoBase plugin manager. Open `/workbench` for the shared entry point or `/platform` for the ontology workbench. Existing ontology links and embedded `OntologyWorkbenchBlock` components remain supported. See the [shell](plugins/workbench-shell/README.md) and [OIDC](plugins/auth-oidc/README.md) configuration guides.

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
