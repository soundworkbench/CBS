# Ontology Workbench

Native plugin for NocoBase 2.2.57. Install the tarball through the host plugin manager alongside the R&D plugin. Open the Ontology Workbench route from a host menu or add the `OntologyWorkbenchBlock` component to a page. See the repository README for role setup and API contracts.

`ontologyWorkbench:listEntities` returns a directory page with `entity_id`, `canonical_code`, `display_name`, `entity_type`, `owner_line` and `status`. Use the boolean `includeAttributes: true` for full rows, or `getEntity360` for one entity. The default page size is 30 and `include_total` counts the full filtered result.

The browser reuses landing pages and summary counts for 20 seconds per viewer handle. Returning to an older page shows its cached data while it refreshes. Explicit refresh, writes and sign-out invalidate the cache. Search text, decision lookups, session and audit data are excluded.

## Read-only projections

The source plugin owns edits to `rd_project`, `business_case`, `hardware_baseline`, `test_station` and `failure_case`. An active `ontology_integration` role can refresh local copies through `ingestBatch`. Directory queries, crosswalks and relations use the existing ontology actions. Manual upserts and conflict decisions cannot create master records of these types.

## Confirmation policies

Register a server-side `PolicyGateEvaluator` with `const unregister = ontologyPlugin.policyGate.register(evaluator)` on the host's ontology plugin instance. Call `unregister()` when disabling the provider. Each evaluator receives its own copy of the validated action payload and actor, the action name as `actionType`, the target `entityType` and the `entityId`. For new records without an ID, the confirmation target identifies the request. Keep evaluators read-only.

Return `{ passed, violatedRules, proofHash, summary? }` synchronously or asynchronously. Use public rule identifiers and opaque proof hashes. All evaluators must pass. With no registrations, existing actions and audit entries remain unchanged. The hook covers all confirmation-capable mutations, even when tokens are optional. Batch synchronization uses its own role check.

The action audit stores `decision_trace_json.policyGate` without the optional summary. Multiple results include the individual proofs and a digest over the ordered results. A denial commits a `policyGateBlocked` entry and leaves the token pending. Evaluation errors and malformed results stop execution.

Only the confirmation owner with the active `root` role can override a denial. Supply the same top-level `ownerOverride: { reason: "Verified against the source record" }` when requesting a new confirmation and when executing it. The reason is required, trimmed and limited to 500 characters. The action audit retains the failed decision and the reason. Override never bypasses role checks, separation of duties, token validation or optimistic locking.

## Knowledge and metrics

Use POST on `ontologyWorkbench:mcp` with JSON-RPC 2.0 and protocol version `2025-03-26`. The endpoint is stateless. Each request uses the host session and current database grants. Send `initialize`, then `notifications/initialized` and `tools/list` to discover input schemas. Tool results contain JSON in a text content block.

`searchKnowledge` takes an optional `keyword`, `domain_id` and per-category `limit`. Entity domains correspond to entity types. Approved modeled knowledge takes precedence over learned knowledge with the same key across all domains. The same visibility and precedence rules apply to entity details in MCP and to feedback references. A nonempty role list requires a matching active role or root.

`proposeDraft` creates learned drafts. A different reviewer, steward or root user can call `listDrafts` and submit `reviewDraft` with `id`, `lock_version`, `action` (approve, reject or archive) and an optional `review_note`. Feedback uses the entity ID, snippet UUID or metric UUID. Health statistics count each feedback entry as a citation. The correction list includes references with at most half of citations marked useful. Both rankings show up to 20 references. The stale list includes all visible, effective approved snippets without citations.

Stewards and root can define metrics with `upsertMetricView`. Include the current `lock_version` when updating. The built-in sources count current entities by entity type, owner line or status and conflicts by entity type, state, conflict kind or assignee role. Each view can expose a subset of the source dimensions. For example, send `{"metric_code":"sample_count","dimensions":["entity_type"]}` to `queryMetric`. The response includes metric identity and rows with `dimensions` and a numeric `value`.

Server extensions can register a read-only executor through `ontologyPlugin.metricQueries.register(sourceKey, dimensionNames, executor)`. The executor receives `{ reader, actor, metric, dimensions }` and returns a promise of rows. Treat the measure specification as data. Call the returned unregister function when disabling the extension.
